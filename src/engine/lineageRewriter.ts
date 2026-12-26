import { parseFirst, toSql, type SelectedColumn, type SelectFromStatement, type Expr } from 'pgsql-ast-parser';
import type { TableAliasRef, TableDef, ExecutionStageId } from '../types';

export interface RewrittenStepQuery {
  id: ExecutionStageId;
  order: number;
  title: string;
  shortLabel: string;
  clauseSummary: string;
  sqlPreview: string;
  rewrittenSql: string;
  isAggregate: boolean;
  isDistinctConverted: boolean;
}

export interface LineagePlan {
  supported: boolean;
  note?: string;
  aliases: TableAliasRef[];
  traceColMap: Record<string, string>; // traceColName -> alias
  hasJoin: boolean;
  hasWhere: boolean;
  hasGroupOrAgg: boolean;
  hasHaving: boolean;
  hasOrderOrLimit: boolean;
  steps: RewrittenStepQuery[];
}

const AGGREGATE_FUNCTIONS = new Set([
  'count',
  'sum',
  'avg',
  'min',
  'max',
  'array_agg',
  'string_agg',
  'json_agg',
  'jsonb_agg',
  'bool_and',
  'bool_or',
  'every',
  'bit_and',
  'bit_or',
  'stddev',
  'stddev_pop',
  'stddev_samp',
  'variance',
  'var_pop',
  'var_samp',
  'percentile_cont',
  'percentile_disc',
]);

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function exprContainsAggregate(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(exprContainsAggregate);
  const obj = node as Record<string, unknown>;
  if (obj.type === 'call') {
    const fnObj = obj.function as Record<string, unknown> | undefined;
    const fnName = typeof fnObj?.name === 'string' ? fnObj.name.toLowerCase() : '';
    if (AGGREGATE_FUNCTIONS.has(fnName)) return true;
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object' && exprContainsAggregate(val)) {
      return true;
    }
  }
  return false;
}

function cloneAst<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function makeTraceColumn(alias: string, traceColName: string, aggregated: boolean): SelectedColumn {
  const escapedAlias = quoteIdent(alias);
  const escapedTrace = quoteIdent(traceColName);
  const snippet = aggregated
    ? `SELECT COALESCE(ARRAY_AGG(DISTINCT ${escapedAlias}."_rid") FILTER (WHERE ${escapedAlias}."_rid" IS NOT NULL), ARRAY[]::int[]) AS ${escapedTrace} FROM _t`
    : `SELECT ${escapedAlias}."_rid" AS ${escapedTrace} FROM _t`;
  const parsed = parseFirst(snippet) as SelectFromStatement;
  return parsed.columns![0];
}

function expandWildcardColumns(
  columns: SelectedColumn[],
  aliases: TableAliasRef[],
  tableMap: Map<string, TableDef>,
  preferQualified: boolean
): SelectedColumn[] {
  const out: SelectedColumn[] = [];
  for (const col of columns) {
    if (col.expr.type === 'ref' && col.expr.name === '*') {
      const targetTableAlias = col.expr.table?.name;
      const targets = targetTableAlias
        ? aliases.filter((a) => a.alias.toLowerCase() === targetTableAlias.toLowerCase())
        : aliases;

      if (targets.length === 0) {
        out.push(col);
        continue;
      }

      const usedColNames = new Set<string>();
      for (const tRef of targets) {
        const tableDef = tableMap.get(tRef.tableName.toLowerCase());
        if (!tableDef) continue;
        for (const c of tableDef.columns) {
          if (c.name === '_rid') continue;
          const colBaseName = c.name;
          const needsDisambig =
            targets.length > 1 && usedColNames.has(colBaseName);
          usedColNames.add(colBaseName);
          const colExpr: Expr = {
            type: 'ref',
            table: preferQualified || targets.length > 1 ? { name: tRef.alias } : undefined,
            name: c.name,
          };
          out.push({
            expr: colExpr,
            ...(needsDisambig
              ? { alias: { name: `${tRef.alias}_${c.name}` } }
              : {}),
          });
        }
      }
    } else {
      out.push(col);
    }
  }
  return out;
}

function buildAllColumnsProjection(
  aliases: TableAliasRef[],
  tableMap: Map<string, TableDef>
): SelectedColumn[] {
  const cols: SelectedColumn[] = [];
  const seen = new Set<string>();
  for (const ref of aliases) {
    const tableDef = tableMap.get(ref.tableName.toLowerCase());
    if (!tableDef) continue;
    for (const c of tableDef.columns) {
      if (c.name === '_rid') continue;
      const aliasName = seen.has(c.name) ? `${ref.alias}_${c.name}` : undefined;
      seen.add(c.name);
      cols.push({
        expr: {
          type: 'ref',
          table: { name: ref.alias },
          name: c.name,
        },
        ...(aliasName ? { alias: { name: aliasName } } : {}),
      });
    }
  }
  return cols;
}

function cleanSql(raw: string): string {
  return raw.trim().replace(/;+\s*$/, '').trim();
}

function formatReadableSql(stmt: SelectFromStatement): string {
  try {
    return toSql
      .statement(stmt)
      .replace(/\s+/g, ' ')
      .replace(/\s+,\s*/g, ', ')
      .replace(/\s+\./g, '.')
      .replace(/\.\s+/g, '.')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .trim();
  } catch {
    return '';
  }
}

export function buildLineagePlan(rawSql: string, tables: TableDef[]): LineagePlan {
  const trimmed = cleanSql(rawSql);
  if (!trimmed) {
    return {
      supported: false,
      note: 'Write a PostgreSQL SELECT query to visualize its row lineage.',
      aliases: [],
      traceColMap: {},
      hasJoin: false,
      hasWhere: false,
      hasGroupOrAgg: false,
      hasHaving: false,
      hasOrderOrLimit: false,
      steps: [],
    };
  }

  let stmt;
  try {
    stmt = parseFirst(trimmed);
  } catch {
    // Let PGlite execute and return the authoritative PostgreSQL syntax error
    return {
      supported: false,
      note: 'Running query directly in PostgreSQL.',
      aliases: [],
      traceColMap: {},
      hasJoin: false,
      hasWhere: false,
      hasGroupOrAgg: false,
      hasHaving: false,
      hasOrderOrLimit: false,
      steps: [],
    };
  }

  if (stmt.type !== 'select') {
    return {
      supported: false,
      note: 'Row lineage traces single SELECT queries. Set operations, CTEs, and mutations still run accurately in PostgreSQL.',
      aliases: [],
      traceColMap: {},
      hasJoin: false,
      hasWhere: false,
      hasGroupOrAgg: false,
      hasHaving: false,
      hasOrderOrLimit: false,
      steps: [],
    };
  }

  const fromItems = stmt.from ?? [];
  if (fromItems.length === 0) {
    return {
      supported: false,
      note: 'Select from one or more workspace tables to trace row lineage.',
      aliases: [],
      traceColMap: {},
      hasJoin: false,
      hasWhere: false,
      hasGroupOrAgg: false,
      hasHaving: false,
      hasOrderOrLimit: false,
      steps: [],
    };
  }

  const tableMap = new Map<string, TableDef>();
  for (const t of tables) {
    tableMap.set(t.name.toLowerCase(), t);
  }

  // Extract direct table references & ensure all referenced tables exist in workspace
  const aliases: TableAliasRef[] = [];
  for (const item of fromItems) {
    if (item.type !== 'table') {
      return {
        supported: false,
        note: 'Subqueries in FROM run accurately in PostgreSQL without row-level lineage lines.',
        aliases: [],
        traceColMap: {},
        hasJoin: false,
        hasWhere: false,
        hasGroupOrAgg: false,
        hasHaving: false,
        hasOrderOrLimit: false,
        steps: [],
      };
    }
    const tableName = item.name.name;
    if (!tableMap.has(tableName.toLowerCase())) {
      // Let PGlite report unknown table error
      return {
        supported: false,
        note: `Table "${tableName}" is not in the current notebook.`,
        aliases: [],
        traceColMap: {},
        hasJoin: false,
        hasWhere: false,
        hasGroupOrAgg: false,
        hasHaving: false,
        hasOrderOrLimit: false,
        steps: [],
      };
    }
    const alias = item.name.alias || tableName;
    aliases.push({ tableName, alias });
  }

  const traceColMap: Record<string, string> = {};
  aliases.forEach((a, idx) => {
    traceColMap[`__trace_${idx}`] = a.alias;
  });

  const hasJoin = fromItems.length > 1;
  const hasWhere = Boolean(stmt.where);
  const hasExplicitGroupBy = Boolean(stmt.groupBy && stmt.groupBy.length > 0);
  const hasSelectAgg = (stmt.columns ?? []).some((c) => exprContainsAggregate(c.expr));
  const hasGroupOrAgg = hasExplicitGroupBy || hasSelectAgg;
  const hasHaving = Boolean(stmt.having);
  const hasOrderOrLimit = Boolean(
    (stmt.orderBy && stmt.orderBy.length > 0) || stmt.limit
  );

  // Check if DISTINCT can be rewritten safely using GROUP BY so trace columns don't explode rows
  const isDistinct = stmt.distinct === 'distinct';
  const baseColumns = expandWildcardColumns(
    stmt.columns ?? [],
    aliases,
    tableMap,
    hasJoin
  );

  const steps: RewrittenStepQuery[] = [];

  // Build intermediate row projection (shows all columns across joined tables up to WHERE)
  const intermediateCols = buildAllColumnsProjection(aliases, tableMap);
  const intermediateTraceCols = aliases.map((a, idx) =>
    makeTraceColumn(a.alias, `__trace_${idx}`, false)
  );

  // Step 2: FROM & JOIN (always included when query references tables)
  {
    const joinAst: SelectFromStatement = {
      type: 'select',
      from: cloneAst(fromItems),
      columns: [...cloneAst(intermediateCols), ...intermediateTraceCols],
    };
    const joinPreviewAst: SelectFromStatement = {
      type: 'select',
      from: cloneAst(fromItems),
      columns: cloneAst(intermediateCols),
    };
    steps.push({
      id: 'join',
      order: 2,
      title: hasJoin ? '02. FROM & JOIN' : '02. FROM Scan',
      shortLabel: hasJoin ? 'JOIN' : 'FROM',
      clauseSummary: hasJoin
        ? fromItems
            .slice(1)
            .map((it) => (it.type === 'table' && it.join ? it.join.type : 'JOIN'))
            .join(' + ')
        : `Scan ${aliases[0].tableName}`,
      sqlPreview: formatReadableSql(joinPreviewAst),
      rewrittenSql: toSql.statement(joinAst),
      isAggregate: false,
      isDistinctConverted: false,
    });
  }

  // Step 3: WHERE (included if WHERE clause exists)
  if (hasWhere) {
    const whereAst: SelectFromStatement = {
      type: 'select',
      from: cloneAst(fromItems),
      where: cloneAst(stmt.where),
      columns: [...cloneAst(intermediateCols), ...intermediateTraceCols],
    };
    const wherePreviewAst: SelectFromStatement = {
      type: 'select',
      from: cloneAst(fromItems),
      where: cloneAst(stmt.where),
      columns: cloneAst(intermediateCols),
    };
    steps.push({
      id: 'where',
      order: 3,
      title: '03. WHERE Filter',
      shortLabel: 'WHERE',
      clauseSummary: 'Predicate filter',
      sqlPreview: formatReadableSql(wherePreviewAst),
      rewrittenSql: toSql.statement(whereAst),
      isAggregate: false,
      isDistinctConverted: false,
    });
  }

  // Step 4: GROUP BY / HAVING (included if grouping or aggregate exists)
  if (hasGroupOrAgg) {
    const aggTraceCols = aliases.map((a, idx) =>
      makeTraceColumn(a.alias, `__trace_${idx}`, true)
    );
    const groupAst: SelectFromStatement = {
      type: 'select',
      from: cloneAst(fromItems),
      ...(stmt.where ? { where: cloneAst(stmt.where) } : {}),
      ...(stmt.groupBy ? { groupBy: cloneAst(stmt.groupBy) } : {}),
      ...(stmt.having ? { having: cloneAst(stmt.having) } : {}),
      columns: [...cloneAst(baseColumns), ...aggTraceCols],
    };
    const groupPreviewAst: SelectFromStatement = {
      type: 'select',
      from: cloneAst(fromItems),
      ...(stmt.where ? { where: cloneAst(stmt.where) } : {}),
      ...(stmt.groupBy ? { groupBy: cloneAst(stmt.groupBy) } : {}),
      ...(stmt.having ? { having: cloneAst(stmt.having) } : {}),
      columns: cloneAst(baseColumns),
    };
    steps.push({
      id: 'group',
      order: 4,
      title: hasHaving ? '04. GROUP BY & HAVING' : hasExplicitGroupBy ? '04. GROUP BY' : '04. Aggregate',
      shortLabel: 'GROUP',
      clauseSummary: hasHaving ? 'Collapse & filter groups' : hasExplicitGroupBy ? 'Collapse rows into groups' : 'Aggregate all rows',
      sqlPreview: formatReadableSql(groupPreviewAst),
      rewrittenSql: toSql.statement(groupAst),
      isAggregate: true,
      isDistinctConverted: false,
    });
  }

  // Step 5: Final SELECT / DISTINCT / ORDER BY / LIMIT
  {
    const useAggTrace = hasGroupOrAgg || isDistinct;
    const finalTraceCols = aliases.map((a, idx) =>
      makeTraceColumn(a.alias, `__trace_${idx}`, useAggTrace)
    );

    const finalAst: SelectFromStatement = cloneAst(stmt);
    finalAst.columns = [...cloneAst(baseColumns), ...finalTraceCols];

    let isDistinctConverted = false;
    if (isDistinct && !hasGroupOrAgg) {
      // Convert SELECT DISTINCT c1, c2 ... into GROUP BY c1, c2 so trace IDs aggregate cleanly
      delete finalAst.distinct;
      finalAst.groupBy = cloneAst(baseColumns).map((c) => c.expr);
      isDistinctConverted = true;
    }

    steps.push({
      id: 'final',
      order: 5,
      title: '05. SELECT Result',
      shortLabel: 'SELECT',
      clauseSummary: hasOrderOrLimit ? 'Project, sort & limit' : isDistinct ? 'Project distinct rows' : 'Project final columns',
      sqlPreview: trimmed,
      rewrittenSql: toSql.statement(finalAst),
      isAggregate: useAggTrace,
      isDistinctConverted,
    });
  }

  return {
    supported: true,
    aliases,
    traceColMap,
    hasJoin,
    hasWhere,
    hasGroupOrAgg,
    hasHaving,
    hasOrderOrLimit,
    steps,
  };
}
