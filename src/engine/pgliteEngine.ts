import { PGlite } from '@electric-sql/pglite';
import type {
  CellValue,
  LineageResult,
  QueryExecutionBundle,
  ResultRow,
  SourceRowStatus,
  StepSnapshot,
  TableAliasRef,
  TableDef,
} from '../types';
import { buildLineagePlan } from './lineageRewriter';

let dbInstance: PGlite | null = null;
let initPromise: Promise<PGlite> | null = null;
let currentSchemaSignature = '';
let dbOpQueue: Promise<void> = Promise.resolve();

function withDbLock<T>(fn: () => Promise<T>): Promise<T> {
  const result = dbOpQueue.then(fn, fn);
  dbOpQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function sqlLiteral(val: CellValue, pgType: string): string {
  if (val === null || val === undefined) return 'NULL';
  const t = pgType.toLowerCase();
  if (t.includes('bool')) {
    return val ? 'TRUE' : 'FALSE';
  }
  if (
    t.includes('int') ||
    t.includes('serial') ||
    t.includes('numeric') ||
    t.includes('decimal') ||
    t.includes('float') ||
    t.includes('double') ||
    t.includes('real')
  ) {
    const n = Number(val);
    if (Number.isFinite(n)) return String(n);
    return 'NULL';
  }
  const str = String(val).replace(/'/g, "''");
  return `'${str}'`;
}

function normalizeCellValue(val: unknown): CellValue {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'bigint') {
    return Number(val);
  }
  if (typeof val === 'number' || typeof val === 'string' || typeof val === 'boolean') {
    return val;
  }
  return JSON.stringify(val);
}

function parseTraceIds(raw: unknown): number[] {
  if (raw === null || raw === undefined) return [];
  if (typeof raw === 'number' && Number.isFinite(raw)) return [raw];
  if (typeof raw === 'bigint') return [Number(raw)];
  if (Array.isArray(raw)) {
    return raw
      .map((item) => Number(item))
      .filter((n) => Number.isFinite(n));
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[{}]/g, '').trim();
    if (!cleaned) return [];
    return cleaned
      .split(',')
      .map((p) => Number(p.trim()))
      .filter((n) => Number.isFinite(n));
  }
  return [];
}

function canApplyPrimaryKey(table: TableDef, colName: string): boolean {
  const seen = new Set<string>();
  for (const row of table.rows) {
    const val = row[colName];
    if (val === null || val === undefined || val === '') return false;
    const key = String(val);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export async function getPGlite(): Promise<PGlite> {
  if (dbInstance) return dbInstance;
  if (!initPromise) {
    initPromise = PGlite.create()
      .then((db) => {
        dbInstance = db;
        return db;
      })
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}

export async function clearDatabase(): Promise<void> {
  return withDbLock(async () => {
    currentSchemaSignature = '';
    if (!dbInstance) return;
    const existing = await dbInstance.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
    );
    for (const row of existing.rows) {
      await dbInstance.exec(`DROP TABLE IF EXISTS ${quoteIdent(row.tablename)} CASCADE`);
    }
  });
}

async function hydrateDatabaseUnsafe(tables: TableDef[]): Promise<void> {
  const sig = JSON.stringify(
    tables.map((t) => ({
      name: t.name,
      columns: t.columns.map((c) => `${c.name}:${c.type}`),
      rows: t.rows,
    }))
  );
  if (sig === currentSchemaSignature) return;

  const db = await getPGlite();

  // Drop existing public tables cleanly
  const existing = await db.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
  );
  for (const row of existing.rows) {
    await db.exec(`DROP TABLE IF EXISTS ${quoteIdent(row.tablename)} CASCADE`);
  }

  // Create tables with internal hidden _rid column
  for (const table of tables) {
    const colDefs = [
      `"_rid" INTEGER NOT NULL`,
      ...table.columns.map((c) => {
        const parts = [quoteIdent(c.name), c.type || 'TEXT'];
        if (c.isPrimaryKey && canApplyPrimaryKey(table, c.name)) {
          parts.push('PRIMARY KEY');
        }
        return parts.join(' ');
      }),
    ];
    await db.exec(`CREATE TABLE ${quoteIdent(table.name)} (${colDefs.join(', ')})`);

    if (table.rows.length > 0) {
      const colNames = ['"_rid"', ...table.columns.map((c) => quoteIdent(c.name))];
      const valueRows = table.rows.map((row, idx) => {
        const rid = Number.isFinite(row._rid) ? row._rid : idx + 1;
        const vals = [
          String(rid),
          ...table.columns.map((c) => sqlLiteral(row[c.name] ?? null, c.type)),
        ];
        return `(${vals.join(', ')})`;
      });
      await db.exec(
        `INSERT INTO ${quoteIdent(table.name)} (${colNames.join(', ')}) VALUES ${valueRows.join(', ')}`
      );
    }
  }

  currentSchemaSignature = sig;
}

export async function hydrateDatabase(tables: TableDef[]): Promise<void> {
  return withDbLock(() => hydrateDatabaseUnsafe(tables));
}

function buildIdleStatuses(tables: TableDef[], aliases: TableAliasRef[]): Record<string, Record<number, SourceRowStatus>> {
  const map: Record<string, Record<number, SourceRowStatus>> = {};
  for (const table of tables) {
    const statusMap: Record<number, SourceRowStatus> = {};
    for (const row of table.rows) {
      statusMap[row._rid] = 'idle';
    }
    map[table.name] = statusMap;
  }
  // Ensure aliases map to same baseline
  for (const a of aliases) {
    if (!map[a.tableName]) map[a.tableName] = {};
  }
  return map;
}

function computeSourceStatuses(
  tables: TableDef[],
  aliases: TableAliasRef[],
  rows: ResultRow[],
  stage: 'join' | 'where' | 'group' | 'final',
  history: {
    joinPresent?: Record<string, Set<number>>;
    wherePresent?: Record<string, Set<number>>;
    hasGroupOrAgg?: boolean;
  },
  isAggregate?: boolean
): Record<string, Record<number, SourceRowStatus>> {
  const presentNow: Record<string, Set<number>> = {};
  const nullPaddedRids: Record<string, Set<number>> = {};

  for (const a of aliases) {
    if (!presentNow[a.tableName]) presentNow[a.tableName] = new Set();
    if (!nullPaddedRids[a.tableName]) nullPaddedRids[a.tableName] = new Set();
  }

  for (const row of rows) {
    for (const a of aliases) {
      const rids = row.trace[a.alias] ?? [];
      if (rids.length === 0 && row.isNullPadded) {
        continue;
      }
      for (const rid of rids) {
        presentNow[a.tableName]?.add(rid);
        if (row.isNullPadded) {
          nullPaddedRids[a.tableName]?.add(rid);
        }
      }
    }
  }

  const statuses: Record<string, Record<number, SourceRowStatus>> = {};
  for (const table of tables) {
    const tableStatuses: Record<number, SourceRowStatus> = {};
    const isReferenced = aliases.some((a) => a.tableName === table.name);
    for (const row of table.rows) {
      if (!isReferenced) {
        tableStatuses[row._rid] = 'idle';
        continue;
      }
      const inCurrent = presentNow[table.name]?.has(row._rid) ?? false;
      const inJoin = history.joinPresent?.[table.name]?.has(row._rid) ?? false;
      const inWhere = history.wherePresent?.[table.name]?.has(row._rid) ?? false;
      const isPadOwner = nullPaddedRids[table.name]?.has(row._rid) ?? false;

      if (inCurrent) {
        if (isAggregate) {
          tableStatuses[row._rid] = 'grouped';
        } else if (isPadOwner) {
          tableStatuses[row._rid] = 'null_padded';
        } else {
          tableStatuses[row._rid] = 'matched';
        }
      } else if (stage === 'join') {
        tableStatuses[row._rid] = 'dropped_by_join';
      } else if (stage === 'where') {
        tableStatuses[row._rid] = inJoin ? 'dropped_by_where' : 'dropped_by_join';
      } else {
        if (history.joinPresent && !inJoin) {
          tableStatuses[row._rid] = 'dropped_by_join';
        } else if (history.wherePresent && !inWhere) {
          tableStatuses[row._rid] = 'dropped_by_where';
        } else if (stage === 'group' || history.hasGroupOrAgg) {
          tableStatuses[row._rid] = 'dropped_by_having';
        } else {
          tableStatuses[row._rid] = 'dropped_by_where';
        }
      }
    }
    statuses[table.name] = tableStatuses;
  }
  return statuses;
}

function presentSetFromRows(aliases: TableAliasRef[], rows: ResultRow[]): Record<string, Set<number>> {
  const present: Record<string, Set<number>> = {};
  for (const a of aliases) {
    if (!present[a.tableName]) present[a.tableName] = new Set();
  }
  for (const r of rows) {
    for (const a of aliases) {
      for (const rid of r.trace[a.alias] ?? []) {
        present[a.tableName]?.add(rid);
      }
    }
  }
  return present;
}

export async function runVisualQuery(
  rawSql: string,
  tables: TableDef[]
): Promise<QueryExecutionBundle> {
  return withDbLock(async () => {
    await hydrateDatabaseUnsafe(tables);
    const db = await getPGlite();

    const baseAliases: TableAliasRef[] = tables.map((t) => ({
      tableName: t.name,
      alias: t.name,
    }));

    const baseSnapshot: StepSnapshot = {
      id: 'base',
      order: 1,
      title: '01. Base Tables',
      shortLabel: 'Tables',
      clauseSummary: `${tables.length} source tables`,
      annotation: `${tables.reduce((sum, t) => sum + t.rows.length, 0)} total rows loaded across ${tables.length} tables.`,
      sqlPreview: tables.map((t) => `SELECT * FROM ${t.name};`).join('\n'),
      active: true,
      result: {
        columns: [],
        rows: [],
        aliases: baseAliases,
        sourceStatuses: buildIdleStatuses(tables, baseAliases),
        lineageSupported: true,
        executionMs: 0,
      },
    };

    const trimmed = rawSql.trim();
    if (!trimmed) {
      return {
        originalSql: rawSql,
        steps: [baseSnapshot],
        finalResult: baseSnapshot.result,
      };
    }

    const plan = buildLineagePlan(rawSql, tables);

  // If AST rewriting isn't supported, run directly in PGlite so every valid Postgres query still works
  if (!plan.supported) {
    const start = performance.now();
    try {
      const res = await db.query<Record<string, unknown>>(trimmed);
      const elapsed = Math.round((performance.now() - start) * 10) / 10;
      const columns = res.fields.map((f) => f.name).filter((n) => n !== '_rid');
      const rows: ResultRow[] = res.rows.map((r, idx) => {
        const values: Record<string, CellValue> = {};
        for (const col of columns) {
          values[col] = normalizeCellValue(r[col]);
        }
        return {
          resultIndex: idx,
          values,
          trace: {},
          isNullPadded: false,
        };
      });

      const directResult: LineageResult = {
        columns,
        rows,
        aliases: [],
        sourceStatuses: buildIdleStatuses(tables, []),
        lineageSupported: false,
        lineageNote: plan.note,
        executionMs: elapsed,
      };

      const finalStep: StepSnapshot = {
        id: 'final',
        order: 5,
        title: 'Result',
        shortLabel: 'Result',
        clauseSummary: `${rows.length} rows returned`,
        annotation: plan.note || 'Executed directly in PostgreSQL.',
        sqlPreview: trimmed,
        active: true,
        result: directResult,
      };

      return {
        originalSql: rawSql,
        steps: [baseSnapshot, finalStep],
        finalResult: directResult,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Query execution error.';
      const posMatch = err && typeof err === 'object' && 'position' in err ? Number((err as { position: string | number }).position) : undefined;
      return {
        originalSql: rawSql,
        steps: [baseSnapshot],
        finalResult: {
          ...baseSnapshot.result,
          error: msg,
        },
        error: msg,
        errorPosition: Number.isFinite(posMatch) ? posMatch : undefined,
      };
    }
  }

  // Execute each rewritten step progressively against PGlite
  const steps: StepSnapshot[] = [baseSnapshot];
  let joinPresent: Record<string, Set<number>> | undefined;
  let joinRowCount = 0;
  let wherePresent: Record<string, Set<number>> | undefined;
  let whereRowCount = 0;
  let finalResult: LineageResult = baseSnapshot.result;

  for (const step of plan.steps) {
    const start = performance.now();
    try {
      const res = await db.query<Record<string, unknown>>(step.rewrittenSql);
      const elapsed = Math.round((performance.now() - start) * 10) / 10;

      const traceKeys = new Set(Object.keys(plan.traceColMap));
      const columns = res.fields.map((f) => f.name).filter((n) => !traceKeys.has(n));

      const rows: ResultRow[] = res.rows.map((rawRow, idx) => {
        const values: Record<string, CellValue> = {};
        for (const col of columns) {
          values[col] = normalizeCellValue(rawRow[col]);
        }

        const trace: Record<string, number[]> = {};
        let nullBranches = 0;
        for (const [traceCol, alias] of Object.entries(plan.traceColMap)) {
          const rids = parseTraceIds(rawRow[traceCol]);
          trace[alias] = rids;
          if (rids.length === 0) nullBranches += 1;
        }

        return {
          resultIndex: idx,
          values,
          trace,
          isNullPadded: plan.hasJoin && nullBranches > 0,
        };
      });

      const currentPresent = presentSetFromRows(plan.aliases, rows);
      const refStatuses =
        step.id === 'join'
          ? computeSourceStatuses(tables, plan.aliases, rows, 'join', {}, false)
          : step.id === 'where'
            ? computeSourceStatuses(tables, plan.aliases, rows, 'where', { joinPresent }, false)
            : step.id === 'group'
              ? computeSourceStatuses(
                  tables,
                  plan.aliases,
                  rows,
                  'group',
                  { joinPresent, wherePresent, hasGroupOrAgg: true },
                  true
                )
              : computeSourceStatuses(
                  tables,
                  plan.aliases,
                  rows,
                  'final',
                  { joinPresent, wherePresent, hasGroupOrAgg: plan.hasGroupOrAgg },
                  step.isAggregate
                );

      let annotation = '';
      if (step.id === 'join') {
        joinPresent = currentPresent;
        joinRowCount = rows.length;
        const padded = rows.filter((r) => r.isNullPadded).length;
        const dropped = tables
          .filter((t) => plan.aliases.some((a) => a.tableName === t.name))
          .reduce(
            (acc, t) =>
              acc +
              Object.values(refStatuses[t.name] || {}).filter((s) => s === 'dropped_by_join').length,
            0
          );
        if (!plan.hasJoin) {
          annotation = `Scanned ${rows.length} rows from ${plan.aliases[0].tableName}.`;
        } else if (padded > 0) {
          annotation = `Produced ${rows.length} joined rows · ${padded} NULL-padded outer match${padded === 1 ? '' : 'es'}.`;
        } else if (dropped > 0) {
          annotation = `Matched ${rows.length} row pairs · ${dropped} unmatched source row${dropped === 1 ? '' : 's'} excluded.`;
        } else {
          annotation = `Matched ${rows.length} row pairs across ${plan.aliases.length} tables.`;
        }
      } else if (step.id === 'where') {
        wherePresent = currentPresent;
        whereRowCount = rows.length;
        const droppedRows = Math.max(0, joinRowCount - rows.length);
        annotation = `WHERE kept ${rows.length} of ${joinRowCount} rows · ${droppedRows} dropped by filter.`;
      } else if (step.id === 'group') {
        const inputCount = plan.hasWhere ? whereRowCount : joinRowCount;
        annotation = `Collapsed ${inputCount} input rows into ${rows.length} group${rows.length === 1 ? '' : 's'}.`;
      } else if (step.id === 'final') {
        const nullCount = rows.filter((r) => r.isNullPadded).length;
        annotation =
          step.isDistinctConverted
            ? `Returned ${rows.length} distinct row${rows.length === 1 ? '' : 's'} with grouped source lineage.`
            : nullCount > 0
              ? `Returned ${rows.length} row${rows.length === 1 ? '' : 's'} · ${nullCount} NULL-padded.`
              : `Returned ${rows.length} row${rows.length === 1 ? '' : 's'} across ${columns.length} column${columns.length === 1 ? '' : 's'}.`;
      }

      const lineageResult: LineageResult = {
        columns,
        rows,
        aliases: plan.aliases,
        sourceStatuses: refStatuses,
        lineageSupported: true,
        executionMs: elapsed,
      };

      steps.push({
        id: step.id,
        order: step.order,
        title: step.title,
        shortLabel: step.shortLabel,
        clauseSummary: step.clauseSummary,
        annotation,
        sqlPreview: step.sqlPreview,
        active: true,
        result: lineageResult,
      });

      if (step.id === 'final') {
        finalResult = lineageResult;
      }
    } catch (err: unknown) {
      // If a rewritten lineage query fails (e.g., complex alias reference or unusual Postgres syntax),
      // verify by executing the raw user query directly!
      if (step.id === 'final') {
        try {
          const fallbackStart = performance.now();
          const direct = await db.query<Record<string, unknown>>(trimmed);
          const fallbackElapsed = Math.round((performance.now() - fallbackStart) * 10) / 10;
          const columns = direct.fields.map((f) => f.name).filter((n) => n !== '_rid');
          const rows: ResultRow[] = direct.rows.map((r, idx) => {
            const values: Record<string, CellValue> = {};
            for (const c of columns) values[c] = normalizeCellValue(r[c]);
            return { resultIndex: idx, values, trace: {}, isNullPadded: false };
          });
          const fallbackRes: LineageResult = {
            columns,
            rows,
            aliases: [],
            sourceStatuses: buildIdleStatuses(tables, []),
            lineageSupported: false,
            lineageNote: 'Query executed accurately in PostgreSQL. Row-level lineage lines are unavailable for this query shape.',
            executionMs: fallbackElapsed,
          };
          return {
            originalSql: rawSql,
            steps: [
              baseSnapshot,
              {
                id: 'final',
                order: 5,
                title: 'Result',
                shortLabel: 'Result',
                clauseSummary: `${rows.length} rows`,
                annotation: fallbackRes.lineageNote!,
                sqlPreview: trimmed,
                active: true,
                result: fallbackRes,
              },
            ],
            finalResult: fallbackRes,
          };
        } catch (pgErr: unknown) {
          const msg = pgErr instanceof Error ? pgErr.message : 'Query execution error.';
          const posMatch = pgErr && typeof pgErr === 'object' && 'position' in pgErr ? Number((pgErr as { position: string | number }).position) : undefined;
          return {
            originalSql: rawSql,
            steps: [baseSnapshot],
            finalResult: {
              ...baseSnapshot.result,
              error: msg,
            },
            error: msg,
            errorPosition: Number.isFinite(posMatch) ? posMatch : undefined,
          };
        }
      }
      // If an intermediate step failed while AST rewriting, continue to final
      console.warn(`Intermediate step ${step.id} skipped:`, err);
    }
  }

  return {
    originalSql: rawSql,
    steps,
    finalResult,
  };
  });
}
