import { useState } from 'react';
import { ArrowRight, Loader2, RefreshCw, AlertCircle, KeyRound, Link2, Plus, Trash2 } from 'lucide-react';
import type { Notebook, TableDef, CellValue } from '../types';
import { getTableTheme } from '../utils/tablePalette';

interface SchemaStudioViewProps {
  activeNotebook: Notebook | null;
  draftTrigger: number;
  onGenerateSuccess: (generated: {
    title: string;
    domainSummary: string;
    rawSchemaInput: string;
    domainContext: string;
    tables: TableDef[];
    relationships: Notebook['relationships'];
    sampleQueries: Notebook['sampleQueries'];
  }) => void;
  onUpdateActiveTables: (tables: TableDef[]) => void;
  onOpenCanvas: () => void;
}

const EXAMPLE_PROMPT = `CREATE TABLE doctors (
  id INTEGER PRIMARY KEY,
  name TEXT,
  specialty TEXT
);

CREATE TABLE appointments (
  id INTEGER PRIMARY KEY,
  doctor_id INTEGER REFERENCES doctors(id),
  patient_name TEXT,
  visit_date DATE,
  fee_usd NUMERIC(10,2),
  completed BOOLEAN
);`;

export function SchemaStudioView({
  activeNotebook,
  draftTrigger,
  onGenerateSuccess,
  onUpdateActiveTables,
  onOpenCanvas,
}: SchemaStudioViewProps) {
  const [rawInput, setRawInput] = useState(activeNotebook?.rawSchemaInput || '');
  const [domainContext, setDomainContext] = useState(activeNotebook?.domainContext || '');
  const [rowsPerTable, setRowsPerTable] = useState<number>(6);
  const [includeEdgeCases, setIncludeEdgeCases] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewTableIdx, setPreviewTableIdx] = useState(0);
  const [lastDraftTrigger, setLastDraftTrigger] = useState(draftTrigger);

  if (draftTrigger !== lastDraftTrigger) {
    setLastDraftTrigger(draftTrigger);
    setRawInput('');
    setDomainContext('');
    setErrorMsg(null);
    setPreviewTableIdx(0);
  }

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawInput.trim() && !domainContext.trim()) {
      setErrorMsg('Paste a table schema (DDL, JSON, or plain text) or describe your domain to begin.');
      return;
    }

    setErrorMsg(null);
    setIsGenerating(true);

    try {
      const res = await fetch('/api/schema/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawInput,
          domainContext,
          rowsPerTable,
          includeEdgeCases,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.error || 'Could not generate schema and mock rows. Please try again.');
        return;
      }

      setPreviewTableIdx(0);
      onGenerateSuccess({
        title: data.title,
        domainSummary: data.domainSummary,
        rawSchemaInput: rawInput,
        domainContext: domainContext || data.domainSummary,
        tables: data.tables,
        relationships: data.relationships,
        sampleQueries: data.sampleQueries,
      });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? `Network error while reaching the generator: ${err.message}`
          : 'Unable to reach the schema generator service.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCellChange = (tableIndex: number, rowRid: number, colName: string, nextRaw: string, colType: string) => {
    if (!activeNotebook) return;
    const t = colType.toLowerCase();
    let parsed: CellValue = nextRaw;
    if (nextRaw.trim() === '' || nextRaw.trim().toUpperCase() === 'NULL') {
      parsed = null;
    } else if (t.includes('bool')) {
      parsed = nextRaw.toLowerCase() === 'true' || nextRaw === '1';
    } else if (t.includes('int') || t.includes('numeric') || t.includes('double') || t.includes('float')) {
      const n = Number(nextRaw);
      parsed = Number.isFinite(n) ? n : nextRaw;
    }

    const updated = activeNotebook.tables.map((tbl, idx) => {
      if (idx !== tableIndex) return tbl;
      return {
        ...tbl,
        rows: tbl.rows.map((row) =>
          row._rid === rowRid ? { ...row, [colName]: parsed } : row
        ),
      };
    });
    onUpdateActiveTables(updated);
  };

  const handleAddRow = (tableIndex: number) => {
    if (!activeNotebook) return;
    const target = activeNotebook.tables[tableIndex];
    if (!target) return;
    const nextRid = target.rows.reduce((m, r) => Math.max(m, r._rid), 0) + 1;
    const newRow: Record<string, CellValue> = { _rid: nextRid };
    for (const col of target.columns) {
      if (col.isPrimaryKey && col.type.toLowerCase().includes('int')) {
        const maxId = target.rows.reduce((m, r) => {
          const val = Number(r[col.name]);
          return Number.isFinite(val) ? Math.max(m, val) : m;
        }, 0);
        newRow[col.name] = maxId + 1;
      } else if (col.type.toLowerCase().includes('bool')) {
        newRow[col.name] = false;
      } else {
        newRow[col.name] = null;
      }
    }
    const updated = activeNotebook.tables.map((tbl, idx) =>
      idx === tableIndex ? { ...tbl, rows: [...tbl.rows, newRow as TableDef['rows'][number]] } : tbl
    );
    onUpdateActiveTables(updated);
  };

  const handleDeleteRow = (tableIndex: number, rid: number) => {
    if (!activeNotebook) return;
    const updated = activeNotebook.tables.map((tbl, idx) =>
      idx === tableIndex
        ? { ...tbl, rows: tbl.rows.filter((r) => r._rid !== rid) }
        : tbl
    );
    onUpdateActiveTables(updated);
  };

  const tables = activeNotebook?.tables ?? [];
  const safePreviewIdx = previewTableIdx < tables.length ? previewTableIdx : 0;
  const activePreviewTable = tables[safePreviewIdx];
  const activePreviewTheme = getTableTheme(safePreviewIdx);

  return (
    <div className="flex-1 overflow-y-auto blueprint-grid-bg">
      <div className="max-w-5xl mx-auto px-6 py-10 space-y-12">
        <section className="max-w-3xl mx-auto space-y-6">
          <div className="space-y-6">
            <div className="space-y-3">
              <p className="text-[11px] font-mono font-semibold tracking-[0.08em] text-[#64748B]">
                POSTGRESQL · COLOR-CODED ROW LINEAGE
              </p>
              <h1 className="text-4xl font-bold leading-[1.12] tracking-tight text-[#1E2430] [text-wrap:balance]">
                Turn any table schema into a color-coded query map
              </h1>
              <p className="text-[15px] leading-relaxed text-[#475569] max-w-xl">
                Paste SQL DDL, JSON, or exact table definitions with domain context. Query Folio keeps only the exact tables and columns you provide and fills them with realistic sample rows.
              </p>
            </div>

            <form
              onSubmit={handleGenerate}
              className="rounded-xl border-[1.75px] border-[#1E2430] bg-[#FFFFFF] p-6 space-y-5"
              style={{ boxShadow: '4px 4px 0px #1E2430' }}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="schema-input" className="text-sm font-semibold text-[#1E2430]">
                    Table structure (exact tables & columns)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setRawInput(EXAMPLE_PROMPT);
                      setDomainContext(
                        'A neighborhood outpatient clinic scheduling patient visits across specialists. Include one doctor with zero bookings yet.'
                      );
                      setErrorMsg(null);
                    }}
                    className="text-xs font-semibold text-[#DF6441] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Insert clinic example
                  </button>
                </div>
                <textarea
                  id="schema-input"
                  value={rawInput}
                  onChange={(e) => setRawInput(e.target.value)}
                  rows={8}
                  placeholder={`CREATE TABLE users (id INT, name TEXT, plan TEXT);\nCREATE TABLE orders (id INT, user_id INT, total NUMERIC, status TEXT);\n\nOr one table per line: users (id INT, name TEXT)`}
                  className="w-full rounded-lg border-[1.5px] border-[#CBD5E1] bg-[#F8FAFC] px-4 py-3 font-mono text-[13px] leading-relaxed text-[#1E2430] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E2430] focus:bg-[#FFFFFF] resize-y"
                />
                <p className="text-[11px] text-[#64748B]">
                  Strict mode: no extra tables or columns will be added beyond what you provide.
                </p>
              </div>

              <div className="space-y-2">
                <label htmlFor="context-input" className="text-sm font-semibold text-[#1E2430]">
                  Domain context
                  <span className="ml-2 font-normal text-xs text-[#64748B]">
                    Shapes realistic names, currencies, and edge cases
                  </span>
                </label>
                <input
                  id="context-input"
                  type="text"
                  value={domainContext}
                  onChange={(e) => setDomainContext(e.target.value)}
                  placeholder="e.g., Nigerian fintech app for bill payments in NGN, with some inactive users"
                  className="w-full rounded-lg border-[1.5px] border-[#CBD5E1] bg-[#F8FAFC] px-4 py-2.5 text-sm text-[#1E2430] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E2430] focus:bg-[#FFFFFF]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex flex-wrap items-center gap-5">
                  <div className="flex items-center gap-2">
                    <label htmlFor="rows-per-table" className="text-xs font-medium text-[#475569] whitespace-nowrap">
                      Rows per table
                    </label>
                    <select
                      id="rows-per-table"
                      value={rowsPerTable}
                      onChange={(e) => setRowsPerTable(Number(e.target.value))}
                      className="rounded-md border-[1.5px] border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#1E2430] focus:outline-none focus:border-[#1E2430]"
                    >
                      <option value={4}>4 rows</option>
                      <option value={5}>5 rows</option>
                      <option value={6}>6 rows</option>
                      <option value={8}>8 rows</option>
                      <option value={10}>10 rows</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-[#1E2430] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeEdgeCases}
                      onChange={(e) => setIncludeEdgeCases(e.target.checked)}
                      className="h-4 w-4 rounded accent-[#DF6441] cursor-pointer"
                    />
                    Include unmatched rows for outer joins
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={isGenerating}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border-[1.5px] border-[#1E2430] bg-[#DF6441] hover:bg-[#C85332] disabled:opacity-60 text-[#FFFFFF] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  style={{ boxShadow: '2px 2px 0px #1E2430' }}
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Generating sample data
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-3.5 w-3.5" />
                      Generate & populate tables
                    </>
                  )}
                </button>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border-[1.5px] border-[#C03532] bg-[#C03532]/8 px-4 py-3 text-sm text-[#C03532]"
                >
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <p className="leading-snug">{errorMsg}</p>
                </div>
              )}
            </form>
          </div>
        </section>

        {/* Active Notebook Editable Color-Coded Preview */}
        {activeNotebook && activePreviewTable && (
          <section className="pt-4 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-1">
                <p className="text-[10.5px] font-mono font-semibold tracking-[0.08em] text-[#64748B]">
                  ACTIVE NOTEBOOK · EDITABLE SAMPLE DATA
                </p>
                <h2 className="text-2xl font-bold text-[#1E2430]">
                  {activeNotebook.title}
                </h2>
              </div>

              <button
                type="button"
                onClick={onOpenCanvas}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border-[1.5px] border-[#1E2430] bg-[#1E2430] hover:bg-[#2F3747] text-[#FFFFFF] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                style={{ boxShadow: '2px 2px 0px #DF6441' }}
              >
                Open Query Canvas
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2 overflow-x-auto">
                {activeNotebook.tables.map((t, idx) => {
                  const theme = getTableTheme(idx);
                  const isActive = idx === safePreviewIdx;
                  return (
                    <button
                      key={t.name}
                      type="button"
                      onClick={() => setPreviewTableIdx(idx)}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-mono whitespace-nowrap shrink-0 cursor-pointer border-[1.5px] transition-colors ${
                        isActive
                          ? 'border-[#1E2430] bg-[#FFFFFF] font-semibold text-[#1E2430]'
                          : 'border-[#CBD5E1] bg-[#FFFFFF]/70 text-[#475569] hover:border-[#1E2430]'
                      }`}
                      style={isActive ? { boxShadow: `2px 2px 0px ${theme.accent}` } : undefined}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-[3px] border border-[#1E2430]"
                        style={{ backgroundColor: theme.accent }}
                        aria-hidden="true"
                      />
                      {t.name}
                      <span className="text-[#64748B] tabular-nums">{t.rows.length}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => handleAddRow(safePreviewIdx)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-[1.5px] border-[#1E2430] bg-[#FFFFFF] hover:bg-[#FCEBE4] text-xs font-semibold text-[#1E2430] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Add row
              </button>
            </div>

            <div
              className="overflow-x-auto rounded-xl border-[1.75px] border-[#1E2430] bg-[#FFFFFF] p-4 space-y-2"
              style={{ boxShadow: `3px 3px 0px ${activePreviewTheme.accent}` }}
            >
              <div
                className="grid gap-2 px-3 pb-1"
                style={{
                  gridTemplateColumns: `repeat(${activePreviewTable.columns.length}, minmax(108px, 1fr)) 36px`,
                }}
              >
                {activePreviewTable.columns.map((col) => (
                  <div
                    key={col.name}
                    className="flex items-center gap-1 text-[10px] font-mono font-semibold tracking-wider"
                    style={{ color: activePreviewTheme.headerText }}
                    title={`${col.name} (${col.type})`}
                  >
                    {col.isPrimaryKey && <KeyRound className="h-3 w-3 shrink-0" />}
                    {col.references && <Link2 className="h-3 w-3 shrink-0 text-[#2F6DB5]" />}
                    <span className="truncate">{col.name.toUpperCase()}</span>
                  </div>
                ))}
                <span />
              </div>

              <div className="space-y-1.5">
                {activePreviewTable.rows.map((row) => (
                  <div
                    key={row._rid}
                    className="grid gap-2 items-center px-3 py-1 rounded-lg border-[1.25px] border-[#1E2430]"
                    style={{
                      gridTemplateColumns: `repeat(${activePreviewTable.columns.length}, minmax(108px, 1fr)) 36px`,
                      backgroundColor: activePreviewTheme.softBg,
                      boxShadow: '0 1px 0px rgba(30, 36, 48, 0.85)',
                    }}
                  >
                    {activePreviewTable.columns.map((col) => {
                      const val = row[col.name];
                      const displayVal = val === null || val === undefined ? '' : String(val);
                      const isNumeric =
                        col.type.toLowerCase().includes('int') ||
                        col.type.toLowerCase().includes('numeric') ||
                        col.type.toLowerCase().includes('double');
                      return (
                        <input
                          key={col.name}
                          type="text"
                          value={displayVal}
                          placeholder="NULL"
                          onChange={(e) =>
                            handleCellChange(
                              safePreviewIdx,
                              row._rid,
                              col.name,
                              e.target.value,
                              col.type
                            )
                          }
                          aria-label={`${activePreviewTable.name} row ${row._rid} ${col.name}`}
                          className={`w-full py-1 px-1.5 text-xs font-mono bg-transparent text-[#1E2430] placeholder:text-[#9A5B13] placeholder:italic rounded focus:outline-none focus:bg-[#FFFFFF]/80 ${
                            isNumeric ? 'tabular-nums' : ''
                          }`}
                        />
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => handleDeleteRow(safePreviewIdx, row._rid)}
                      title="Delete row"
                      className="p-1 text-[#64748B] hover:text-[#C03532] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
