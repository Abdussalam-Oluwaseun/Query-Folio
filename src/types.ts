export type CellValue = string | number | boolean | null;

export interface ForeignKeyRef {
  table: string;
  column: string;
}

export interface ColumnDef {
  name: string;
  type: string;
  isPrimaryKey?: boolean;
  nullable?: boolean;
  references?: ForeignKeyRef;
}

export interface DataRow {
  _rid: number;
  [column: string]: CellValue;
}

export interface TableDef {
  name: string;
  description: string;
  columns: ColumnDef[];
  rows: DataRow[];
}

export interface RelationshipDef {
  id: string;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
}

export interface SampleQuery {
  id: string;
  label: string;
  concept: string;
  sql: string;
}

export interface NodePosition {
  x: number;
  y: number;
}

export interface Notebook {
  id: string;
  title: string;
  domainContext: string;
  rawSchemaInput: string;
  createdAt: string;
  updatedAt: string;
  tables: TableDef[];
  relationships: RelationshipDef[];
  sampleQueries: SampleQuery[];
  lastQuery: string;
  nodePositions: Record<string, NodePosition>;
}

export type SourceRowStatus =
  | 'idle'
  | 'matched'
  | 'grouped'
  | 'null_padded'
  | 'dropped_by_join'
  | 'dropped_by_where'
  | 'dropped_by_having';

export interface TableAliasRef {
  tableName: string;
  alias: string;
}

export interface ResultRow {
  resultIndex: number;
  values: Record<string, CellValue>;
  /**
   * Maps each table alias in the query to the contributing _rid(s).
   * Null or empty array indicates NULL-padded outer-join branch.
   */
  trace: Record<string, number[]>;
  isNullPadded: boolean;
}

export interface LineageResult {
  columns: string[];
  rows: ResultRow[];
  aliases: TableAliasRef[];
  sourceStatuses: Record<string, Record<number, SourceRowStatus>>;
  lineageSupported: boolean;
  lineageNote?: string;
  executionMs: number;
  error?: string;
}

export type ExecutionStageId = 'base' | 'join' | 'where' | 'group' | 'final';

export interface StepSnapshot {
  id: ExecutionStageId;
  order: number;
  title: string;
  shortLabel: string;
  clauseSummary: string;
  annotation: string;
  sqlPreview: string;
  active: boolean;
  result: LineageResult;
}

export interface QueryExecutionBundle {
  originalSql: string;
  steps: StepSnapshot[];
  finalResult: LineageResult;
  error?: string;
  errorPosition?: number;
}

export type ActiveView = 'schema' | 'studio' | 'saved';

export type HighlightTarget =
  | { kind: 'result'; resultIndex: number }
  | { kind: 'source'; tableName: string; rid: number };

