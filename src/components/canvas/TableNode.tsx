import { memo } from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import { KeyRound, Link2, Table2 } from 'lucide-react';
import type { TableDef, SourceRowStatus, CellValue } from '../../types';
import type { TableColorTheme } from '../../utils/tablePalette';
import { useCanvasHighlight } from './CanvasHighlightContext';

export interface TableNodeData extends Record<string, unknown> {
  table: TableDef;
  alias?: string;
  rowStatuses: Record<number, SourceRowStatus>;
  isReferenced: boolean;
  theme: TableColorTheme;
}

export type TableFlowNode = Node<TableNodeData, 'tableNode'>;

const EMPTY_SET = new Set<number>();

function formatCell(val: CellValue): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val);
}

function statusShortLabel(status: SourceRowStatus): string | null {
  switch (status) {
    case 'dropped_by_join':
      return 'Unmatched';
    case 'dropped_by_where':
      return 'Filtered';
    case 'dropped_by_having':
      return 'Dropped';
    case 'null_padded':
      return 'NULL pad';
    case 'grouped':
      return 'Grouped';
    default:
      return null;
  }
}

function TableNodeComponent({ data }: NodeProps<TableFlowNode>) {
  const { table, alias, rowStatuses, isReferenced, theme } = data;
  const {
    selection,
    pinnedTarget,
    onHoverSourceRow,
    onTogglePinSourceRow,
  } = useCanvasHighlight();

  const highlightedRids = selection.ridsByTable[table.name] ?? EMPTY_SET;
  const hasActiveSelection = selection.hasSelection;

  const visibleCols = table.columns.slice(0, 5);
  const hiddenColCount = Math.max(0, table.columns.length - visibleCols.length);

  return (
    <div className="relative pt-4 select-none">
      {/* Schematic Zone Eyebrow */}
      <span className="absolute top-0 left-1 text-[10px] font-semibold tracking-[0.08em] text-[#7D7568]">
        DATABASE
      </span>

      {/* Outer Card with crisp dark outline & colored offset shadow */}
      <div
        className={`rounded-xl border-[1.75px] border-[#1E2430] bg-[#FFFFFF] transition-opacity duration-200 ${
          isReferenced ? 'opacity-100' : 'opacity-70'
        }`}
        style={{
          minWidth: 320,
          maxWidth: 460,
          boxShadow: `3px 3px 0px ${isReferenced ? theme.accent : '#94A3B8'}`,
        }}
      >
        {/* Header Bar */}
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-7 h-7 rounded-lg border-[1.5px] border-[#1E2430] flex items-center justify-center shrink-0 text-[#FFFFFF]"
              style={{ backgroundColor: theme.accent }}
              aria-hidden="true"
            >
              <Table2 className="h-3.5 w-3.5" strokeWidth={2.2} />
            </span>
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="font-mono text-[14px] font-semibold text-[#1E2430] truncate">
                {table.name}
              </span>
              {alias && alias !== table.name && (
                <span className="font-mono text-[11px] font-medium text-[#64748B] shrink-0">
                  as {alias}
                </span>
              )}
            </div>
          </div>

          <span className="px-2.5 py-0.5 rounded-full bg-[#EDF1F7] text-[11px] font-mono tabular-nums font-medium text-[#475569] whitespace-nowrap shrink-0">
            {table.rows.length} row{table.rows.length === 1 ? '' : 's'}
            {hiddenColCount > 0 ? ` · +${hiddenColCount}` : ''}
          </span>
        </div>

        {/* Column Header Row */}
        <div
          className="grid px-4 pb-1.5 pt-0.5 gap-1.5"
          style={{
            gridTemplateColumns: `repeat(${visibleCols.length}, minmax(54px, 1fr))`,
          }}
        >
          {visibleCols.map((col) => (
            <div
              key={col.name}
              className="min-w-0 flex items-center gap-1 text-[9.5px] font-mono font-semibold tracking-wider text-[#64748B]"
              title={`${col.name} (${col.type})`}
            >
              {col.isPrimaryKey && (
                <KeyRound
                  className="h-2.5 w-2.5 shrink-0"
                  style={{ color: theme.accent }}
                  aria-hidden="true"
                />
              )}
              {col.references && (
                <Link2 className="h-2.5 w-2.5 shrink-0 text-[#2F6DB5]" aria-hidden="true" />
              )}
              <span className="truncate">{col.name.toUpperCase()}</span>
            </div>
          ))}
        </div>

        {/* Individual Rounded Color-Coded Row Capsules */}
        <div
          className="px-2.5 pb-2.5 space-y-1.5"
          onMouseLeave={() => onHoverSourceRow(table.name, null)}
        >
          {table.rows.map((row) => {
            const status = rowStatuses[row._rid] ?? 'idle';
            const isHighlighted = highlightedRids.has(row._rid);
            const isPinnedSelf =
              pinnedTarget?.kind === 'source' &&
              pinnedTarget.tableName === table.name &&
              pinnedTarget.rid === row._rid;
            const isDropped =
              status === 'dropped_by_join' ||
              status === 'dropped_by_where' ||
              status === 'dropped_by_having';
            const isNullPad = status === 'null_padded';
            const label = statusShortLabel(status);

            const fillColor = isHighlighted
              ? isNullPad
                ? '#FDECC8'
                : theme.activeBg
              : isDropped
                ? '#F8FAFC'
                : isNullPad
                  ? '#FEF6E4'
                  : theme.softBg;

            const borderColor = isHighlighted
              ? '#1E2430'
              : isDropped
                ? '#CBD5E1'
                : isNullPad
                  ? '#C47F17'
                  : '#1E2430';

            const opacityClass = hasActiveSelection
              ? isHighlighted
                ? 'opacity-100'
                : 'opacity-45'
              : isDropped
                ? 'opacity-55'
                : 'opacity-100';

            return (
              <div
                key={row._rid}
                role="button"
                tabIndex={0}
                onMouseEnter={() => onHoverSourceRow(table.name, row._rid)}
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePinSourceRow(table.name, row._rid);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onTogglePinSourceRow(table.name, row._rid);
                  }
                }}
                className={`nodrag relative rounded-lg px-2.5 py-1.5 cursor-pointer transition-colors duration-100 focus-visible:outline-none ${opacityClass}`}
                style={{
                  backgroundColor: fillColor,
                  border: `1.5px solid ${borderColor}`,
                  boxShadow: isHighlighted
                    ? `0 0 0 1px ${borderColor}, 0 2px 0px ${isNullPad ? '#C47F17' : theme.accent}`
                    : isDropped
                      ? 'none'
                      : `0 1px 0px rgba(30, 36, 48, 0.85)`,
                }}
              >
                {/* Row-level React Flow connector anchors */}
                <Handle
                  type="target"
                  position={Position.Left}
                  id={`l-${row._rid}`}
                  style={{ top: '50%', left: -3, width: 6, height: 6 }}
                />
                <Handle
                  type="source"
                  position={Position.Right}
                  id={`r-${row._rid}`}
                  style={{ top: '50%', right: -3, width: 6, height: 6 }}
                />

                <div
                  className="grid items-center gap-1.5"
                  style={{
                    gridTemplateColumns: `repeat(${visibleCols.length}, minmax(54px, 1fr))`,
                  }}
                >
                  {visibleCols.map((col) => {
                    const raw = row[col.name];
                    const isNull = raw === null || raw === undefined;
                    const isNumeric =
                      col.type.toLowerCase().includes('int') ||
                      col.type.toLowerCase().includes('numeric') ||
                      col.type.toLowerCase().includes('double');

                    return (
                      <div
                        key={col.name}
                        title={formatCell(raw)}
                        className={`text-[11px] font-mono truncate ${
                          isNumeric ? 'tabular-nums' : ''
                        } ${
                          isNull
                            ? 'italic text-[#9A5B13]'
                            : isDropped
                              ? 'line-through text-[#64748B]'
                              : 'text-[#1E2430]'
                        }`}
                      >
                        {formatCell(raw)}
                      </div>
                    );
                  })}
                </div>

                {(label || isPinnedSelf) && (
                  <div className="mt-0.5 flex items-center gap-2 text-[9px] font-sans font-semibold tracking-wide">
                    {label && (
                      <span
                        className={
                          isDropped
                            ? 'text-[#64748B]'
                            : isNullPad
                              ? 'text-[#9A5B13]'
                              : ''
                        }
                        style={
                          !isDropped && !isNullPad ? { color: theme.headerText } : undefined
                        }
                      >
                        {label}
                      </span>
                    )}
                    {isPinnedSelf && (
                      <span style={{ color: theme.accent }}>Pinned</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export const TableNode = memo(TableNodeComponent);
