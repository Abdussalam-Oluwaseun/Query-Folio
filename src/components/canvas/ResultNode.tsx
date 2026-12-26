import { memo } from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import { Rows3 } from 'lucide-react';
import type { CellValue, ResultRow, TableAliasRef } from '../../types';
import { buildResultRowBackground, type TableColorTheme } from '../../utils/tablePalette';
import { useCanvasHighlight } from './CanvasHighlightContext';

export interface ResultNodeData extends Record<string, unknown> {
  stageTitle: string;
  columns: string[];
  rows: ResultRow[];
  aliases: TableAliasRef[];
  themeMap: Map<string, TableColorTheme>;
}

export type ResultFlowNode = Node<ResultNodeData, 'resultNode'>;

function formatCell(val: CellValue): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val);
}

function ResultNodeComponent({ data }: NodeProps<ResultFlowNode>) {
  const { stageTitle, columns, rows, aliases, themeMap } = data;
  const {
    selection,
    pinnedTarget,
    onHoverResultRow,
    onTogglePinResultRow,
  } = useCanvasHighlight();

  const highlightedResultIndices = selection.resultIndices;
  const hasActiveSelection = selection.hasSelection;

  const visibleCols = columns.slice(0, 5);
  const hiddenCols = Math.max(0, columns.length - visibleCols.length);

  // Pick a crisp primary header color based on the first participating table
  const primaryTheme =
    aliases.length > 0 ? themeMap.get(aliases[0].tableName) : undefined;

  return (
    <div className="relative pt-4 select-none">
      {/* Schematic Zone Eyebrow */}
      <span className="absolute top-0 left-1 text-[10px] font-semibold tracking-[0.08em] text-[#7D7568]">
        QUERY RESULT
      </span>

      <div
        className="rounded-xl border-[1.75px] border-[#1E2430] bg-[#FFFFFF]"
        style={{
          minWidth: 320,
          maxWidth: 460,
          boxShadow: '3px 3px 0px #1E2430',
        }}
      >
        {/* Header Bar */}
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-7 h-7 rounded-lg border-[1.5px] border-[#1E2430] bg-[#1E2430] text-[#FFFFFF] flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Rows3 className="h-3.5 w-3.5" strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <div className="font-mono text-[14px] font-semibold text-[#1E2430] truncate">
                result
              </div>
              <div className="text-[10px] text-[#64748B] truncate leading-none mt-0.5">
                {stageTitle}
              </div>
            </div>
          </div>

          <span className="px-2.5 py-0.5 rounded-full bg-[#EDF1F7] text-[11px] font-mono tabular-nums font-medium text-[#475569] whitespace-nowrap shrink-0">
            {rows.length} row{rows.length === 1 ? '' : 's'}
            {hiddenCols > 0 ? ` · +${hiddenCols}` : ''}
          </span>
        </div>

        {rows.length === 0 ? (
          <div className="px-4 py-7 text-center text-xs text-[#64748B]">
            No output rows for this step
          </div>
        ) : (
          <>
            {/* Column Header Row tinted with source table accent */}
            <div
              className="grid px-4 pb-1.5 pt-0.5 gap-1.5"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, visibleCols.length)}, minmax(54px, 1fr))`,
              }}
            >
              {visibleCols.map((col) => (
                <div
                  key={col}
                  className="text-[9.5px] font-mono font-semibold tracking-wider truncate"
                  style={{ color: primaryTheme?.headerText ?? '#475569' }}
                  title={col}
                >
                  {col.toUpperCase()}
                </div>
              ))}
            </div>

            {/* Individual Rounded Color-Coded Result Row Capsules */}
            <div
              className="px-2.5 pb-2.5 space-y-1.5 max-h-[380px] overflow-y-auto"
              onMouseLeave={() => onHoverResultRow(null)}
            >
              {rows.map((row) => {
                const isSelected = highlightedResultIndices.has(row.resultIndex);
                const isPinnedSelf =
                  pinnedTarget?.kind === 'result' &&
                  pinnedTarget.resultIndex === row.resultIndex;
                const isDimmed = hasActiveSelection && !isSelected;

                const participatingThemes: TableColorTheme[] = [];
                for (const a of aliases) {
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
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePinResultRow(row.resultIndex);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onTogglePinResultRow(row.resultIndex);
                      }
                    }}
                    className={`nodrag relative rounded-lg px-2.5 py-1.5 cursor-pointer transition-colors duration-100 focus-visible:outline-none ${
                      isDimmed ? 'opacity-45' : 'opacity-100'
                    }`}
                    style={{
                      background: rowBg,
                      border: `1.5px solid ${
                        row.isNullPadded && isSelected ? '#C47F17' : '#1E2430'
                      }`,
                      boxShadow: isSelected
                        ? `0 0 0 1px ${row.isNullPadded ? '#C47F17' : '#1E2430'}, 0 2px 0px #1E2430`
                        : '0 1px 0px rgba(30, 36, 48, 0.85)',
                    }}
                  >
                    <Handle
                      type="target"
                      position={Position.Left}
                      id={`res-${row.resultIndex}`}
                      style={{ top: '50%', left: -3, width: 6, height: 6 }}
                    />

                    <div
                      className="grid items-center gap-1.5"
                      style={{
                        gridTemplateColumns: `repeat(${Math.max(1, visibleCols.length)}, minmax(54px, 1fr))`,
                      }}
                    >
                      {visibleCols.map((col) => {
                        const val = row.values[col];
                        const isNull = val === null || val === undefined;
                        return (
                          <div
                            key={col}
                            title={formatCell(val)}
                            className={`text-[11px] font-mono tabular-nums truncate ${
                              isNull
                                ? 'italic text-[#9A5B13]'
                                : 'text-[#1E2430]'
                            }`}
                          >
                            {formatCell(val)}
                          </div>
                        );
                      })}
                    </div>

                    {/* Small color-coded source swatch footer on multi-table or NULL-padded rows */}
                    {(participatingThemes.length > 0 || row.isNullPadded || isPinnedSelf) && (
                      <div className="mt-1 flex items-center gap-1.5">
                        {participatingThemes.map((pt) => (
                          <span
                            key={pt.id}
                            className="inline-block w-2 h-2 rounded-[3px] border border-[#1E2430]/70"
                            style={{ backgroundColor: pt.accent }}
                            aria-hidden="true"
                          />
                        ))}
                        {row.isNullPadded && (
                          <span className="text-[9px] font-sans font-semibold text-[#9A5B13]">
                            NULL pad
                          </span>
                        )}
                        {isPinnedSelf && (
                          <span className="text-[9px] font-sans font-semibold text-[#1E2430]">
                            Pinned
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export const ResultNode = memo(ResultNodeComponent);
