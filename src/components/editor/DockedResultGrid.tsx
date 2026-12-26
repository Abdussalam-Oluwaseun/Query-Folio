import { Download, AlertCircle, Info, Rows3 } from 'lucide-react';
import type { CellValue, HighlightTarget, StepSnapshot, TableDef } from '../../types';
import {
  buildResultRowBackground,
  getTableThemeMap,
  type CrossTableSelection,
  type TableColorTheme,
} from '../../utils/tablePalette';

interface DockedResultGridProps {
  tables: TableDef[];
  activeStep: StepSnapshot;
  hasRunQuery?: boolean;
  error?: string;
  selection: CrossTableSelection;
  pinnedTarget: HighlightTarget | null;
  onHoverResultRow: (idx: number | null) => void;
  onTogglePinResultRow: (idx: number) => void;
}

function formatCell(val: CellValue): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val);
}

function csvEscape(val: CellValue): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function DockedResultGrid({
  tables,
  activeStep,
  hasRunQuery = true,
  error,
  selection,
  pinnedTarget,
  onHoverResultRow,
  onTogglePinResultRow,
}: DockedResultGridProps) {
  const { result } = activeStep;
  const isBase = activeStep.id === 'base';
  const themeMap = getTableThemeMap(tables);
  const primaryTheme =
    result.aliases.length > 0 ? themeMap.get(result.aliases[0].tableName) : undefined;

  const handleExportCsv = () => {
    if (result.columns.length === 0) return;
    const header = result.columns.map(csvEscape).join(',');
    const lines = result.rows.map((r) =>
      result.columns.map((c) => csvEscape(r.values[c])).join(',')
    );
    const blob = new Blob([[header, ...lines].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `query-folio-${activeStep.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-[#FFFFFF]">
      {/* Header Bar */}
      <div className="px-4 py-2.5 bg-[#F4F1EA] border-b border-[#D9D2C5] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-5 h-5 rounded-md bg-[#1E2430] text-[#FFFFFF] flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <Rows3 className="h-3 w-3" />
          </span>
          <h3 className="text-xs font-mono font-semibold text-[#1E2430] whitespace-nowrap">
            {isBase ? 'overview' : 'result'}
          </h3>
          {!error && !isBase && (
            <span className="px-2 py-0.5 rounded-full bg-[#E6E0D5] text-[10px] font-mono tabular-nums font-medium text-[#475569] truncate">
              {result.rows.length} row{result.rows.length === 1 ? '' : 's'}
              {result.executionMs > 0 ? ` · ${result.executionMs}ms` : ''}
            </span>
          )}
        </div>

        {!error && !isBase && result.rows.length > 0 && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#475569] hover:text-[#1E2430] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="h-3 w-3" />
            CSV
          </button>
        )}
      </div>

      {/* Lineage Note */}
      {!error && result.lineageNote && (
        <div className="px-4 py-2 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-start gap-2 text-[11px] text-[#475569]">
          <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[#2F6DB5]" />
          <span>{result.lineageNote}</span>
        </div>
      )}

      {/* Body with Color-Coded Rounded Row Capsules */}
      <div className="flex-1 overflow-auto p-3">
        {error ? (
          <div role="alert" className="p-1">
            <div className="flex items-start gap-2.5 rounded-lg border-[1.5px] border-[#C03532] bg-[#C03532]/8 px-4 py-3 text-xs text-[#C03532]">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">PostgreSQL error</p>
                <p className="font-mono leading-relaxed break-words">{error}</p>
              </div>
            </div>
          </div>
        ) : isBase ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-sm font-semibold text-[#1E2430]">
              {hasRunQuery ? 'No rows loaded' : 'Ready to run a query'}
            </p>
            <p className="text-xs text-[#64748B] max-w-xs mx-auto leading-relaxed">
              {hasRunQuery
                ? 'Hover any row inside the canvas tables to highlight matching records.'
                : 'Write a PostgreSQL query above and press Run to see matching rows and lineage lines.'}
            </p>
          </div>
        ) : result.rows.length === 0 ? (
          <div className="p-6 text-center space-y-1">
            <p className="text-sm font-semibold text-[#1E2430]">Zero rows returned</p>
            <p className="text-xs text-[#64748B]">
              No records matched this query. Try relaxing your filter or using a LEFT JOIN.
            </p>
          </div>
        ) : (
          <div
            className="min-w-fit space-y-1.5"
            onMouseLeave={() => onHoverResultRow(null)}
          >
            {/* Column Headers tinted with source table color */}
            <div
              className="grid gap-2 px-3 pb-1 items-center"
              style={{
                gridTemplateColumns: `28px repeat(${result.columns.length}, minmax(76px, 1fr))${
                  result.lineageSupported ? ' 64px' : ''
                }`,
              }}
            >
              <span className="text-[9.5px] font-mono font-semibold text-[#94A3B8]">#</span>
              {result.columns.map((col) => (
                <span
                  key={col}
                  className="text-[9.5px] font-mono font-semibold tracking-wider truncate"
                  style={{ color: primaryTheme?.headerText ?? '#475569' }}
                  title={col}
                >
                  {col.toUpperCase()}
                </span>
              ))}
              {result.lineageSupported && (
                <span className="text-[9.5px] font-mono font-semibold tracking-wider text-[#94A3B8] text-right">
                  TABLES
                </span>
              )}
            </div>

            {/* Individual Color-Coded Rounded Row Strips */}
            {result.rows.map((row) => {
              const isSelected = selection.resultIndices.has(row.resultIndex);
              const isPinnedSelf =
                pinnedTarget?.kind === 'result' &&
                pinnedTarget.resultIndex === row.resultIndex;
              const isDimmed = selection.hasSelection && !isSelected;

              const participatingThemes: TableColorTheme[] = [];
              for (const a of result.aliases) {
                if ((row.trace[a.alias] ?? []).length > 0) {
                  const t = themeMap.get(a.tableName);
                  if (t && !participatingThemes.some((pt) => pt.id === t.id)) {
                    participatingThemes.push(t);
                  }
                }
              }

              const rowBg = buildResultRowBackground(
                participatingThemes,
                isSelected,
                row.isNullPadded
              );

              return (
                <div
                  key={row.resultIndex}
                  role="button"
                  tabIndex={0}
                  onMouseEnter={() => onHoverResultRow(row.resultIndex)}
                  onClick={() => onTogglePinResultRow(row.resultIndex)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onTogglePinResultRow(row.resultIndex);
                    }
                  }}
                  className={`grid gap-2 items-center px-3 py-2 rounded-lg cursor-pointer transition-colors duration-100 focus-visible:outline-none ${
                    isDimmed ? 'opacity-45' : 'opacity-100'
                  }`}
                  style={{
                    gridTemplateColumns: `28px repeat(${result.columns.length}, minmax(76px, 1fr))${
                      result.lineageSupported ? ' 64px' : ''
                    }`,
                    background: rowBg,
                    border: `1.5px solid ${
                      row.isNullPadded && isSelected ? '#C47F17' : '#1E2430'
                    }`,
                    boxShadow: isSelected
                      ? `0 0 0 1px ${row.isNullPadded ? '#C47F17' : '#1E2430'}, 0 2px 0px #1E2430`
                      : '0 1px 0px rgba(30, 36, 48, 0.85)',
                  }}
                >
                  <span className="text-[10.5px] font-mono tabular-nums text-[#475569]">
                    {row.resultIndex + 1}
                  </span>
                  {result.columns.map((col) => {
                    const val = row.values[col];
                    const isNull = val === null || val === undefined;
                    const isNum = typeof val === 'number';
                    return (
                      <span
                        key={col}
                        title={formatCell(val)}
                        className={`text-[11.5px] font-mono truncate ${
                          isNum ? 'tabular-nums' : ''
                        } ${
                          isNull
                            ? 'italic text-[#9A5B13]'
                            : 'text-[#1E2430]'
                        }`}
                      >
                        {formatCell(val)}
                      </span>
                    );
                  })}
                  {result.lineageSupported && (
                    <span className="flex items-center justify-end gap-1">
                      {participatingThemes.map((pt) => (
                        <span
                          key={pt.id}
                          title={pt.id}
                          className="inline-block w-2.5 h-2.5 rounded-[3px] border border-[#1E2430]"
                          style={{ backgroundColor: pt.accent }}
                        />
                      ))}
                      {row.isNullPadded && (
                        <span className="text-[9px] font-sans font-bold text-[#9A5B13]">
                          ∅
                        </span>
                      )}
                      {isPinnedSelf && (
                        <span className="text-[9px] font-sans font-bold text-[#1E2430]">
                          •
                        </span>
                      )}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
