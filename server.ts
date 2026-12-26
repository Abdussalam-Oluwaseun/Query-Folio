import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { parse as parseSql } from 'pgsql-ast-parser';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Open Settings > Secrets to attach your API key.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function parseCellValue(rawVal: string, isNull: boolean, pgType: string): string | number | boolean | null {
  if (isNull) return null;
  const t = pgType.toLowerCase();
  if (t.includes('bool')) {
    return rawVal.toLowerCase() === 'true' || rawVal === '1' || rawVal.toLowerCase() === 't';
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
    const cleaned = rawVal.replace(/,/g, '').trim();
    const num = Number(cleaned);
    if (!Number.isNaN(num) && cleaned !== '') {
      return t.includes('int') || t.includes('serial') ? Math.trunc(num) : num;
    }
  }
  return rawVal;
}

function sanitizeIdentifier(name: string): string {
  const lowerTrimmed = name.toLowerCase().trim();
  if (lowerTrimmed === '_rid') return 'row_id';
  const cleaned = lowerTrimmed
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return 'col';
  if (/^[0-9]/.test(cleaned)) return `t_${cleaned}`;
  return cleaned;
}

function normalizePgType(rawType: string): string {
  const t = (rawType || 'TEXT').toUpperCase().trim();
  if (t.includes('SERIAL')) return 'INTEGER';
  if (t === 'INTEGER' || t === 'INT' || t === 'INT4' || t === 'MEDIUMINT') return 'INTEGER';
  if (t === 'BIGINT' || t === 'INT8') return 'BIGINT';
  if (t === 'SMALLINT' || t === 'INT2' || t === 'TINYINT') return 'SMALLINT';
  if (t.includes('VARCHAR') || t.includes('CHAR') || t === 'STRING' || t === 'TEXT' || t === 'UUID') {
    return 'TEXT';
  }
  if (t.includes('NUMERIC') || t.includes('DECIMAL')) return 'NUMERIC(12,2)';
  if (t.includes('FLOAT') || t.includes('DOUBLE') || t.includes('REAL')) return 'DOUBLE PRECISION';
  if (t.includes('BOOL')) return 'BOOLEAN';
  if (t.includes('TIMESTAMP') || t.includes('DATETIME')) return 'TIMESTAMP';
  if (t === 'DATE') return 'DATE';
  if (t.includes('JSON')) return 'JSONB';
  return 'TEXT';
}

interface ExtractedColumn {
  name: string;
  type: string;
  isPrimaryKey: boolean;
  nullable: boolean;
  references?: { table: string; column: string };
}

interface ExtractedTable {
  name: string;
  columns: ExtractedColumn[];
}

function splitTopLevelCommas(block: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;

  for (let i = 0; i < block.length; i++) {
    const ch = block[i];
    if (ch === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
    } else if (ch === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
    } else if (!inSingleQuote && !inDoubleQuote) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        if (current.trim()) parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
}

function formatAstDataType(dt: Record<string, unknown> | undefined): string {
  if (!dt) return 'TEXT';
  const name = String(dt.name || 'TEXT').toUpperCase();
  const config = Array.isArray(dt.config) ? dt.config : [];
  if ((name === 'NUMERIC' || name === 'DECIMAL') && config.length > 0) {
    return `NUMERIC(${config.join(',')})`;
  }
  return normalizePgType(name);
}

function extractFromSqlAst(sql: string): ExtractedTable[] {
  const ast = parseSql(sql);
  const tables: ExtractedTable[] = [];

  for (const stmt of ast) {
    if (stmt.type !== 'create table') continue;
    const tableName = sanitizeIdentifier(stmt.name.name);
    const cols: ExtractedColumn[] = [];
    const pkCols = new Set<string>();
    const fkMap = new Map<string, { table: string; column: string }>();

    const tableConstraints = Array.isArray(stmt.constraints) ? stmt.constraints : [];
    for (const c of tableConstraints) {
      if (c.type === 'primary key' && Array.isArray(c.columns)) {
        for (const pc of c.columns) {
          pkCols.add(sanitizeIdentifier(pc.name));
        }
      } else if (
        c.type === 'foreign key' &&
        Array.isArray(c.localColumns) &&
        c.localColumns.length === 1 &&
        c.foreignTable?.name &&
        Array.isArray(c.foreignColumns) &&
        c.foreignColumns.length === 1
      ) {
        fkMap.set(sanitizeIdentifier(c.localColumns[0].name), {
          table: sanitizeIdentifier(c.foreignTable.name),
          column: sanitizeIdentifier(c.foreignColumns[0].name),
        });
      }
    }

    for (const col of stmt.columns) {
      if (col.kind !== 'column') continue;
      const colName = sanitizeIdentifier(col.name.name);
      const colConstraints = Array.isArray(col.constraints) ? col.constraints : [];
      let isPrimaryKey = pkCols.has(colName);
      let notNull = false;
      let references = fkMap.get(colName);

      for (const cc of colConstraints) {
        if (cc.type === 'primary key') isPrimaryKey = true;
        else if (cc.type === 'not null') notNull = true;
        else if (
          cc.type === 'reference' &&
          cc.foreignTable?.name &&
          Array.isArray(cc.foreignColumns) &&
          cc.foreignColumns.length >= 1
        ) {
          references = {
            table: sanitizeIdentifier(cc.foreignTable.name),
            column: sanitizeIdentifier(cc.foreignColumns[0].name),
          };
        }
      }

      cols.push({
        name: colName,
        type: formatAstDataType(col.dataType as unknown as Record<string, unknown>),
        isPrimaryKey,
        nullable: isPrimaryKey ? false : !notNull,
        ...(references ? { references } : {}),
      });
    }

    if (cols.length > 0) {
      tables.push({ name: tableName, columns: cols });
    }
  }

  return tables;
}

function extractFromSqlRegex(rawInput: string): ExtractedTable[] {
  const cleaned = stripSqlComments(rawInput);
  const tables: ExtractedTable[] = [];
  const createRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:["`a-zA-Z0-9_]+\.)?["`]?([a-zA-Z_][a-zA-Z0-9_]*)["`]?\s*\(/gi;

  let match: RegExpExecArray | null;
  while ((match = createRe.exec(cleaned)) !== null) {
    const tableName = sanitizeIdentifier(match[1]);
    const openIdx = match.index + match[0].length - 1;
    let depth = 0;
    let closeIdx = -1;
    for (let i = openIdx; i < cleaned.length; i++) {
      if (cleaned[i] === '(') depth++;
      else if (cleaned[i] === ')') {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx === -1) continue;

    const body = cleaned.slice(openIdx + 1, closeIdx);
    const items = splitTopLevelCommas(body);
    const cols: ExtractedColumn[] = [];
    const pkCols = new Set<string>();
    const fkMap = new Map<string, { table: string; column: string }>();

    for (const item of items) {
      const upper = item.replace(/\s+/g, ' ').trim().toUpperCase();
      if (
        upper.startsWith('PRIMARY KEY') ||
        upper.startsWith('FOREIGN KEY') ||
        upper.startsWith('CONSTRAINT ') ||
        upper.startsWith('UNIQUE') ||
        upper.startsWith('CHECK')
      ) {
        const pkMatch = item.match(/PRIMARY\s+KEY\s*\(([^)]+)\)/i);
        if (pkMatch) {
          for (const part of pkMatch[1].split(',')) {
            pkCols.add(sanitizeIdentifier(part.replace(/["`]/g, '')));
          }
        }
        const fkMatch = item.match(
          /FOREIGN\s+KEY\s*\(\s*["`]?([a-zA-Z_][a-zA-Z0-9_]*)["`]?\s*\)\s*REFERENCES\s+(?:[a-zA-Z0-9_]+\.)?["`]?([a-zA-Z_][a-zA-Z0-9_]*)["`]?\s*\(\s*["`]?([a-zA-Z_][a-zA-Z0-9_]*)["`]?\s*\)/i
        );
        if (fkMatch) {
          fkMap.set(sanitizeIdentifier(fkMatch[1]), {
            table: sanitizeIdentifier(fkMatch[2]),
            column: sanitizeIdentifier(fkMatch[3]),
          });
        }
        continue;
      }

      const colMatch = item.match(/^["`]?([a-zA-Z_][a-zA-Z0-9_]*)["`]?\s+([a-zA-Z0-9_]+(?:\s*\([^)]*\))?)/);
      if (!colMatch) continue;
      const colName = sanitizeIdentifier(colMatch[1]);
      const colType = normalizePgType(colMatch[2]);
      const isPrimaryKey = /PRIMARY\s+KEY/i.test(item);
      const notNull = /NOT\s+NULL/i.test(item);
      const refMatch = item.match(
        /REFERENCES\s+(?:[a-zA-Z0-9_]+\.)?["`]?([a-zA-Z_][a-zA-Z0-9_]*)["`]?\s*\(\s*["`]?([a-zA-Z_][a-zA-Z0-9_]*)["`]?\s*\)/i
      );

      cols.push({
        name: colName,
        type: colType,
        isPrimaryKey,
        nullable: isPrimaryKey ? false : !notNull,
        ...(refMatch
          ? {
              references: {
                table: sanitizeIdentifier(refMatch[1]),
                column: sanitizeIdentifier(refMatch[2]),
              },
            }
          : {}),
      });
    }

    for (const c of cols) {
      if (pkCols.has(c.name)) {
        c.isPrimaryKey = true;
        c.nullable = false;
      }
      if (!c.references && fkMap.has(c.name)) {
        c.references = fkMap.get(c.name);
      }
    }

    if (cols.length > 0) {
      tables.push({ name: tableName, columns: cols });
    }
  }

  return tables;
}

function inferTypeFromJsonValue(val: unknown): string {
  if (typeof val === 'boolean') return 'BOOLEAN';
  if (typeof val === 'number') return Number.isInteger(val) ? 'INTEGER' : 'NUMERIC(12,2)';
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return 'DATE';
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(val)) return 'TIMESTAMP';
    return 'TEXT';
  }
  return 'TEXT';
}

function extractFromJson(rawInput: string): ExtractedTable[] | null {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  if (Array.isArray(obj.tables)) {
    const out: ExtractedTable[] = [];
    for (const t of obj.tables) {
      if (!t || typeof t !== 'object') continue;
      const tObj = t as Record<string, unknown>;
      const tName = sanitizeIdentifier(String(tObj.name || ''));
      if (!tName) continue;
      const rawCols = Array.isArray(tObj.columns) ? tObj.columns : [];
      const cols: ExtractedColumn[] = [];
      for (const c of rawCols) {
        if (typeof c === 'string') {
          cols.push({ name: sanitizeIdentifier(c), type: 'TEXT', isPrimaryKey: false, nullable: true });
        } else if (c && typeof c === 'object') {
          const cObj = c as Record<string, unknown>;
          const cName = sanitizeIdentifier(String(cObj.name || ''));
          if (!cName) continue;
          cols.push({
            name: cName,
            type: normalizePgType(String(cObj.type || 'TEXT')),
            isPrimaryKey: Boolean(cObj.isPrimaryKey ?? cObj.primaryKey),
            nullable: cObj.nullable !== undefined ? Boolean(cObj.nullable) : !Boolean(cObj.isPrimaryKey),
          });
        }
      }
      if (cols.length > 0) out.push({ name: tName, columns: cols });
    }
    return out.length > 0 ? out : null;
  }

  const out: ExtractedTable[] = [];
  for (const [rawTableName, def] of Object.entries(obj)) {
    const tableName = sanitizeIdentifier(rawTableName);
    if (!tableName) continue;
    if (Array.isArray(def) && def.length > 0 && def[0] && typeof def[0] === 'object' && !Array.isArray(def[0])) {
      const sample = def[0] as Record<string, unknown>;
      const cols = Object.entries(sample).map(([k, v]) => ({
        name: sanitizeIdentifier(k),
        type: inferTypeFromJsonValue(v),
        isPrimaryKey: false,
        nullable: true,
      }));
      if (cols.length > 0) out.push({ name: tableName, columns: cols });
    } else if (def && typeof def === 'object' && !Array.isArray(def)) {
      const cols = Object.entries(def as Record<string, unknown>).map(([k, v]) => ({
        name: sanitizeIdentifier(k),
        type: typeof v === 'string' ? normalizePgType(v) : inferTypeFromJsonValue(v),
        isPrimaryKey: false,
        nullable: true,
      }));
      if (cols.length > 0) out.push({ name: tableName, columns: cols });
    }
  }
  return out.length > 0 ? out : null;
}

function extractFromPlainText(rawInput: string): ExtractedTable[] | null {
  const lines = rawInput
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('--'));
  if (lines.length === 0) return null;

  const tables: ExtractedTable[] = [];
  for (const line of lines) {
    const withoutSemi = line.replace(/;+\s*$/, '').trim();
    // Match "table_name (col1 INT, col2 NUMERIC(10,2))" or "table_name: col1, col2 INT" (optional leading "table ")
    const m = withoutSemi.match(
      /^(?:table\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:\((.+)\)|:\s*(.+))$/i
    );
    if (!m) return null;
    const tableName = sanitizeIdentifier(m[1]);
    const colListRaw = (m[2] || m[3] || '').trim();
    if (!colListRaw) return null;

    // Ensure outer parens match cleanly when using parenthesized shorthand
    if (m[2] !== undefined) {
      let depth = 0;
      for (const ch of colListRaw) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        if (depth < 0) return null;
      }
      if (depth !== 0) return null;
    }

    const rawCols = splitTopLevelCommas(colListRaw);
    const cols: ExtractedColumn[] = [];
    for (const rc of rawCols) {
      const cm = rc.trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+([a-zA-Z0-9_]+(?:\s*\([^)]*\))?))?/);
      if (!cm) return null;
      // Avoid mis-parsing prose sentences after a colon (too many words with no SQL type)
      const wordCount = rc.trim().split(/\s+/).length;
      if (wordCount > 5) return null;
      cols.push({
        name: sanitizeIdentifier(cm[1]),
        type: cm[2] ? normalizePgType(cm[2]) : 'TEXT',
        isPrimaryKey: /\bpk\b|primary\s+key/i.test(rc),
        nullable: !/not\s+null|\bpk\b|primary\s+key/i.test(rc),
      });
    }
    if (cols.length === 0) return null;
    tables.push({ name: tableName, columns: cols });
  }

  return tables.length > 0 ? tables : null;
}

function extractStrictSchema(rawInput: string): ExtractedTable[] | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (/CREATE\s+TABLE/i.test(trimmed)) {
    try {
      const fromAst = extractFromSqlAst(stripSqlComments(trimmed));
      if (fromAst.length > 0) return fromAst;
    } catch {
      // Fallback to balanced regex parser for minor dialect differences
    }
    const fromRegex = extractFromSqlRegex(trimmed);
    if (fromRegex.length > 0) return fromRegex;
  }

  const fromJson = extractFromJson(trimmed);
  if (fromJson) return fromJson;

  const fromText = extractFromPlainText(trimmed);
  if (fromText) return fromText;

  return null;
}

const strictRowsOnlyJsonSchema = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Short editorial notebook title (2 to 5 words).',
    },
    domainSummary: {
      type: 'string',
      description: 'One concise sentence describing what this database models.',
    },
    tables: {
      type: 'array',
      description: 'Sample rows ONLY for the exact tables specified by the user. Do NOT add, remove, or rename any table.',
      items: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Exact table name from the user specification.',
          },
          description: {
            type: 'string',
            description: 'One concise sentence explaining what each row represents.',
          },
          rows: {
            type: 'array',
            description: 'Realistic sample rows containing ONLY the exact columns specified for this table.',
            items: {
              type: 'object',
              properties: {
                cells: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      column: { type: 'string' },
                      value: {
                        type: 'string',
                        description:
                          'Plain value as string (e.g. "2026-04-12", "4500.00", "true", "Adaeze Okafor"). Empty string if isNull is true.',
                      },
                      isNull: { type: 'boolean' },
                    },
                    required: ['column', 'value', 'isNull'],
                  },
                },
              },
              required: ['cells'],
            },
          },
        },
        required: ['name', 'description', 'rows'],
      },
    },
  },
  required: ['title', 'domainSummary', 'tables'],
};

const schemaResponseJsonSchema = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Short, warm editorial notebook title (2 to 5 words).',
    },
    domainSummary: {
      type: 'string',
      description: 'One concise sentence describing what this database models.',
    },
    tables: {
      type: 'array',
      description: 'ONLY the exact tables explicitly specified by the user. Never add extra, helper, lookup, or normalized tables.',
      items: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Exact lowercase snake_case SQL table name.',
          },
          description: {
            type: 'string',
            description: 'One concise sentence explaining what each row represents.',
          },
          columns: {
            type: 'array',
            description: 'ONLY the exact columns explicitly specified by the user. Never add id, created_at, updated_at, or any extra column.',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Exact lowercase snake_case column name.' },
                type: {
                  type: 'string',
                  description:
                    'PostgreSQL type: INTEGER, BIGINT, NUMERIC(12,2), DOUBLE PRECISION, TEXT, BOOLEAN, DATE, or TIMESTAMP.',
                },
                isPrimaryKey: { type: 'boolean' },
                nullable: { type: 'boolean' },
                referencesTable: {
                  type: 'string',
                  description: 'Target table name if explicitly a foreign key, otherwise empty string.',
                },
                referencesColumn: {
                  type: 'string',
                  description: 'Target column name if explicitly a foreign key, otherwise empty string.',
                },
              },
              required: [
                'name',
                'type',
                'isPrimaryKey',
                'nullable',
                'referencesTable',
                'referencesColumn',
              ],
            },
          },
          rows: {
            type: 'array',
            description: 'Realistic, relationally consistent sample rows.',
            items: {
              type: 'object',
              properties: {
                cells: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      column: { type: 'string' },
                      value: {
                        type: 'string',
                        description:
                          'Plain value as string (e.g. "2026-04-12", "4500.00", "true", "Adaeze Okafor"). Empty string if isNull is true.',
                      },
                      isNull: { type: 'boolean' },
                    },
                    required: ['column', 'value', 'isNull'],
                  },
                },
              },
              required: ['cells'],
            },
          },
        },
        required: ['name', 'description', 'columns', 'rows'],
      },
    },
  },
  required: ['title', 'domainSummary', 'tables'],
};

const app = express();
app.use(express.json({ limit: '1mb' }));

app.post('/api/schema/generate', async (req, res) => {
  try {
    const body = req.body ?? {};
    const rawInput = typeof body.rawInput === 'string' ? body.rawInput.trim() : '';
    const domainContext = typeof body.domainContext === 'string' ? body.domainContext.trim() : '';
    const rowsPerTableRaw = Number(body.rowsPerTable);
    const rowsPerTable = Number.isFinite(rowsPerTableRaw)
      ? Math.min(10, Math.max(4, Math.round(rowsPerTableRaw)))
      : 6;
    const includeEdgeCases = Boolean(body.includeEdgeCases);

    if (!rawInput && !domainContext) {
      res.status(400).json({
        error: 'Please paste a table schema, DDL, JSON snippet, or describe the tables you want to explore.',
      });
      return;
    }

    const ai = getGeminiClient();

    const extractedTables = extractStrictSchema(rawInput);

    const systemInstruction = extractedTables
      ? `You are a strict synthetic sample-data generator for PostgreSQL.
The user provided an exact database schema. Your ONLY job is to generate realistic sample rows for the exact tables and columns listed below.

ABSOLUTE STRICT RULES:
1. Return data for EVERY listed table and NO other tables. Never create, invent, split, normalize, or add any extra table.
2. Inside each table, emit cell values for ONLY the exact columns listed for that table. Never add id, created_at, updated_at, _rid, or any unrequested column.
3. Generate exactly ${rowsPerTable} rows per table.
4. Keep foreign key values consistent with actual values in the referenced table so joins match accurately.
5. ${
          includeEdgeCases
            ? 'Where foreign keys exist, intentionally include 1–2 unmatched parent values AND varied numeric/status values plus 1–2 nullable cells (only for columns marked nullable).'
            : 'Keep relationships mostly complete and balanced across tables.'
        }
6. Never emit NULL for columns marked NOT NULL or PRIMARY KEY.
7. Make values faithful to the domain context (dates in YYYY-MM-DD format, timestamps in YYYY-MM-DD HH:MM:SS format).`
      : `You are a strict PostgreSQL schema interpreter and synthetic data generator.

ABSOLUTE STRICT RULES:
1. Include ONLY the exact tables and columns explicitly provided or named by the user.
2. NEVER invent, normalize, split, or add any additional tables (no junction tables, lookup tables, audit tables, or unrequested related entities). If the user gave 1 table, output ONLY that 1 table.
3. NEVER invent or add any additional columns (do NOT add id, created_at, updated_at, status, or _rid unless the user explicitly specified them).
4. Use valid PostgreSQL column types only: INTEGER, BIGINT, NUMERIC(12,2), DOUBLE PRECISION, TEXT, BOOLEAN, DATE, TIMESTAMP.
5. Generate exactly ${rowsPerTable} rows per table.
6. ${
          includeEdgeCases
            ? 'Where relationships exist between the user-specified tables, include 1–2 unmatched parent rows and varied values (only setting NULL on nullable columns).'
            : 'Keep values balanced and consistent.'
        }
7. Make values faithful to the domain context (dates in YYYY-MM-DD format, timestamps in YYYY-MM-DD HH:MM:SS format).`;

    const promptText = extractedTables
      ? [
          'EXACT SCHEMA (do NOT add, remove, or rename any table or column):',
          ...extractedTables.map((t) => {
            const colsDesc = t.columns
              .map((c) => {
                const flags = [
                  c.isPrimaryKey ? 'PRIMARY KEY' : null,
                  !c.nullable && !c.isPrimaryKey ? 'NOT NULL' : null,
                  c.references ? `REFERENCES ${c.references.table}(${c.references.column})` : null,
                ]
                  .filter(Boolean)
                  .join(' ');
                return `  - ${c.name}: ${c.type}${flags ? ` (${flags})` : ''}`;
              })
              .join('\n');
            return `Table "${t.name}":\n${colsDesc}`;
          }),
          domainContext ? `\nDomain context:\n${domainContext}` : '',
          `\nRows per table: ${rowsPerTable}`,
          `Include unmatched/NULL edge cases: ${includeEdgeCases ? 'Yes' : 'No'}`,
        ]
          .filter(Boolean)
          .join('\n')
      : [
          rawInput
            ? `User table input (preserve EXACT table and column names only):\n${rawInput}`
            : '',
          domainContext ? `\nDomain context:\n${domainContext}` : '',
          `\nRows per table: ${rowsPerTable}`,
          `Include unmatched/NULL edge cases: ${includeEdgeCases ? 'Yes' : 'No'}`,
        ]
          .filter(Boolean)
          .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptText,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: extractedTables ? strictRowsOnlyJsonSchema : schemaResponseJsonSchema,
      },
    });

    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      res.status(502).json({
        error: 'The AI service returned an empty response. Please try generating again.',
      });
      return;
    }

    const parsed = JSON.parse(jsonText);
    const rawTables = Array.isArray(parsed.tables) ? parsed.tables : [];

    let tables: Array<{
      name: string;
      description: string;
      columns: ExtractedColumn[];
      rows: Array<Record<string, string | number | boolean | null>>;
    }>;

    if (extractedTables) {
      // HARD ENFORCEMENT: Output ONLY the exact extracted tables and exact extracted columns.
      const aiTableByName = new Map<string, Record<string, unknown>>();
      for (const rt of rawTables) {
        if (!rt || typeof rt !== 'object') continue;
        const rec = rt as Record<string, unknown>;
        const safeName = sanitizeIdentifier(String(rec.name || ''));
        if (safeName && !aiTableByName.has(safeName)) {
          aiTableByName.set(safeName, rec);
        }
      }

      tables = extractedTables.map((spec) => {
        const aiTable = aiTableByName.get(spec.name);
        const colTypeMap = new Map<string, string>();
        for (const col of spec.columns) {
          colTypeMap.set(col.name, col.type);
        }

        const rawRows = aiTable && Array.isArray(aiTable.rows) ? aiTable.rows : [];
        const rows = rawRows.slice(0, rowsPerTable).map((rr: unknown, rIdx: number) => {
          const rowObj: Record<string, string | number | boolean | null> = {};
          for (const col of spec.columns) {
            rowObj[col.name] = null;
          }
          if (rr && typeof rr === 'object') {
            const cells = Array.isArray((rr as Record<string, unknown>).cells)
              ? ((rr as Record<string, unknown>).cells as Array<Record<string, unknown>>)
              : [];
            for (const cell of cells) {
              const colName = sanitizeIdentifier(String(cell?.column || ''));
              if (colTypeMap.has(colName)) {
                rowObj[colName] = parseCellValue(
                  String(cell?.value ?? ''),
                  Boolean(cell?.isNull),
                  colTypeMap.get(colName) || 'TEXT'
                );
              }
            }
          }
          return { _rid: rIdx + 1, ...rowObj };
        });

        return {
          name: spec.name,
          description: aiTable ? String(aiTable.description || '').trim() : '',
          columns: spec.columns,
          rows,
        };
      });
    } else {
      if (rawTables.length === 0) {
        res.status(422).json({
          error: 'Could not extract any tables from your input. Try specifying table names and columns.',
        });
        return;
      }

      const tableNameMap = new Map<string, string>();
      for (const rt of rawTables) {
        const safe = sanitizeIdentifier(String(rt.name || 'table'));
        tableNameMap.set(String(rt.name || '').toLowerCase(), safe);
      }

      tables = rawTables.map((rt: Record<string, unknown>, tIdx: number) => {
        const name = sanitizeIdentifier(String(rt.name || `table_${tIdx + 1}`));
        const rawCols = Array.isArray(rt.columns) ? rt.columns : [];
        const columns: ExtractedColumn[] = rawCols.map((rc: Record<string, unknown>) => {
          const colName = sanitizeIdentifier(String(rc.name || 'col'));
          const type = normalizePgType(String(rc.type || 'TEXT'));
          const refTableRaw = String(rc.referencesTable || '').trim().toLowerCase();
          const refColRaw = String(rc.referencesColumn || '').trim();
          const referencesTable =
            refTableRaw && tableNameMap.has(refTableRaw) ? tableNameMap.get(refTableRaw) : undefined;
          const referencesColumn =
            referencesTable && refColRaw ? sanitizeIdentifier(refColRaw) : undefined;
          return {
            name: colName,
            type,
            isPrimaryKey: Boolean(rc.isPrimaryKey),
            nullable: Boolean(rc.nullable),
            ...(referencesTable && referencesColumn
              ? { references: { table: referencesTable, column: referencesColumn } }
              : {}),
          };
        });

        const colTypeMap = new Map<string, string>();
        columns.forEach((c) => colTypeMap.set(c.name, c.type));

        const rawRows = Array.isArray(rt.rows) ? rt.rows : [];
        const rows = rawRows.slice(0, rowsPerTable).map((rr: Record<string, unknown>, rIdx: number) => {
          const rowObj: Record<string, string | number | boolean | null> = {};
          const cells = Array.isArray(rr.cells) ? rr.cells : [];
          for (const col of columns) {
            rowObj[col.name] = null;
          }
          for (const cell of cells) {
            const cObj = cell as Record<string, unknown>;
            const colName = sanitizeIdentifier(String(cObj.column || ''));
            if (colTypeMap.has(colName)) {
              rowObj[colName] = parseCellValue(
                String(cObj.value ?? ''),
                Boolean(cObj.isNull),
                colTypeMap.get(colName) || 'TEXT'
              );
            }
          }
          return { _rid: rIdx + 1, ...rowObj };
        });

        return {
          name,
          description: String(rt.description || '').trim(),
          columns,
          rows,
        };
      });
    }

    const relationships: Array<{
      id: string;
      fromTable: string;
      fromColumn: string;
      toTable: string;
      toColumn: string;
    }> = [];

    for (const table of tables) {
      for (const col of table.columns) {
        if (col.references) {
          const targetExists = tables.some(
            (t) =>
              t.name === col.references!.table &&
              t.columns.some((tc) => tc.name === col.references!.column)
          );
          if (targetExists) {
            relationships.push({
              id: `${table.name}.${col.name}->${col.references.table}.${col.references.column}`,
              fromTable: table.name,
              fromColumn: col.name,
              toTable: col.references.table,
              toColumn: col.references.column,
            });
          }
        }
      }
    }

    res.json({
      title: String(parsed.title || 'Untitled Notebook').trim(),
      domainSummary: String(parsed.domainSummary || domainContext || '').trim(),
      tables,
      relationships,
      sampleQueries: [],
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unexpected server error while generating schema.';
    const status = message.includes('GEMINI_API_KEY')
      ? 401
      : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : 500;
    console.error('[/api/schema/generate] Error:', message);
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Query Folio server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
