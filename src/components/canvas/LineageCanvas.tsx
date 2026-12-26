import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  useNodesState,
  useEdgesState,
  useReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { LayoutGrid, Eye, EyeOff, Maximize2, Waypoints } from 'lucide-react';
import type { HighlightTarget, Notebook, NodePosition, StepSnapshot } from '../../types';
import { TableNode, type TableFlowNode } from './TableNode';
import { ResultNode, type ResultFlowNode } from './ResultNode';
import {
  computeAutoLayout,
  hasOverlappingPositions,
} from '../../store/notebookStore';
import {
  getTableThemeMap,
  type CrossTableSelection,
} from '../../utils/tablePalette';
import { CanvasHighlightContext } from './CanvasHighlightContext';

interface LineageCanvasProps {
  notebook: Notebook;
  activeStep: StepSnapshot;
  hasRunQuery: boolean;
  selection: CrossTableSelection;
  pinnedTarget: HighlightTarget | null;
  onHoverSourceRow: (tableName: string, rid: number | null) => void;
  onTogglePinSourceRow: (tableName: string, rid: number) => void;
  onHoverResultRow: (idx: number | null) => void;
  onTogglePinResultRow: (idx: number) => void;
  onClearPin: () => void;
  onPositionsChange: (positions: Record<string, NodePosition>) => void;
}

const NODE_TYPES = {
  tableNode: TableNode,
  resultNode: ResultNode,
};

function LineageCanvasInner({
  notebook,
  activeStep,
  hasRunQuery,
  selection,
  pinnedTarget,
  onHoverSourceRow,
  onTogglePinSourceRow,
  onHoverResultRow,
  onTogglePinResultRow,
  onClearPin,
  onPositionsChange,
}: LineageCanvasProps) {
  const { fitView } = useReactFlow();
  const [showResultNode, setShowResultNode] = useState(true);
  const [showAllThreads, setShowAllThreads] = useState(false);

  const result = activeStep.result;
  const isBaseStep = activeStep.id === 'base';
  const showCanvasResult =
    hasRunQuery &&
    showResultNode &&
    !isBaseStep &&
    result.lineageSupported &&
    result.columns.length > 0;

  const aliasByTable = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of result.aliases) {
      if (!map.has(a.tableName)) map.set(a.tableName, a.alias);
    }
    return map;
  }, [result.aliases]);

  const themeMap = useMemo(
    () => getTableThemeMap(notebook.tables),
    [notebook.tables]
  );

  // Resolve guaranteed non-overlapping positions whenever legacy/saved coordinates collide
  const resolvedPositions = useMemo(() => {
    const overlapping = hasOverlappingPositions(notebook.tables, notebook.nodePositions, {
      includeResult: showCanvasResult,
      resultRowCount: result.rows.length,
    });
    if (overlapping) {
      return computeAutoLayout(notebook.tables, result.rows.length);
    }
    return notebook.nodePositions;
  }, [notebook.tables, notebook.nodePositions, showCanvasResult, result.rows.length]);

  const highlightContextValue = useMemo(
    () => ({
      selection,
      pinnedTarget,
      onHoverSourceRow,
      onTogglePinSourceRow,
      onHoverResultRow,
      onTogglePinResultRow,
    }),
    [
      selection,
      pinnedTarget,
      onHoverSourceRow,
      onTogglePinSourceRow,
      onHoverResultRow,
      onTogglePinResultRow,
    ]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const nodesRef = useRef<Node[]>(nodes);
  nodesRef.current = nodes;
  const lastFittedNotebookRef = useRef<string | null>(null);

  useEffect(() => {
    const nextNodes: Array<TableFlowNode | ResultFlowNode> = notebook.tables.map((table) => {
      const pos = resolvedPositions[table.name] ?? { x: 48, y: 84 };
      const isReferenced =
        !hasRunQuery || isBaseStep
          ? true
          : result.aliases.some((a) => a.tableName === table.name);
      const theme = themeMap.get(table.name)!;

      return {
        id: table.name,
        type: 'tableNode',
        position: pos,
        data: {
          table,
          alias: !hasRunQuery || isBaseStep ? undefined : aliasByTable.get(table.name),
          rowStatuses: hasRunQuery ? result.sourceStatuses[table.name] ?? {} : {},
          isReferenced,
          theme,
        },
      };
    });

    if (showCanvasResult) {
      const resPos = resolvedPositions['__result__'] ?? { x: 960, y: 84 };
      nextNodes.push({
        id: '__result__',
        type: 'resultNode',
        position: resPos,
        data: {
          stageTitle: 'Query Result',
          columns: result.columns,
          rows: result.rows,
          aliases: result.aliases,
          themeMap,
        },
      });
    }

    setNodes((prev) => {
      const prevPosMap = new Map(prev.map((n) => [n.id, n.position]));
      return nextNodes.map((n) => ({
        ...n,
        position: resolvedPositions[n.id] ?? prevPosMap.get(n.id) ?? n.position,
      }));
    });
  }, [
    notebook.tables,
    resolvedPositions,
    hasRunQuery,
    isBaseStep,
    result,
    aliasByTable,
    themeMap,
    showCanvasResult,
    setNodes,
  ]);

  // Refit viewport once per notebook load after positions resolve
  useEffect(() => {
    if (lastFittedNotebookRef.current === notebook.id) return;
    lastFittedNotebookRef.current = notebook.id;
    const raf = window.requestAnimationFrame(() => {
      fitView({ padding: 0.14, duration: 240 });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [notebook.id, fitView]);

  // Build crisp SVG lineage curves only after a query runs
  useEffect(() => {
    if (!hasRunQuery || isBaseStep || !result.lineageSupported) {
      setEdges((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    const nextEdges: Edge[] = [];
    const isFocused = selection.hasSelection;
    const rowsToDraw = isFocused
      ? result.rows.filter((r) => selection.resultIndices.has(r.resultIndex))
      : showAllThreads
        ? result.rows
        : result.rows.slice(0, 6);

    const seenEdgeKeys = new Set<string>();
    const nodePosX = new Map<string, number>();
    for (const t of notebook.tables) {
      nodePosX.set(t.name, resolvedPositions[t.name]?.x ?? 0);
    }

    for (const resRow of rowsToDraw) {
      const activeAliases = result.aliases
        .map((a) => ({ ...a, rids: resRow.trace[a.alias] ?? [] }))
        .filter((a) => a.rids.length > 0);

      const sortedAliases = [...activeAliases].sort(
        (a, b) => (nodePosX.get(a.tableName) ?? 0) - (nodePosX.get(b.tableName) ?? 0)
      );

      for (let i = 0; i < sortedAliases.length - 1; i++) {
        const left = sortedAliases[i];
        const right = sortedAliases[i + 1];
        const leftTheme = themeMap.get(left.tableName);
        const strokeColor = resRow.isNullPadded
          ? '#C47F17'
          : leftTheme?.accent ?? '#1E2430';

        for (const lRid of left.rids) {
          for (const rRid of right.rids) {
            const key = `${left.tableName}:${lRid}->${right.tableName}:${rRid}:${resRow.resultIndex}`;
            if (seenEdgeKeys.has(key)) continue;
            seenEdgeKeys.add(key);

            nextEdges.push({
              id: key,
              source: left.tableName,
              target: right.tableName,
              sourceHandle: `r-${lRid}`,
              targetHandle: `l-${rRid}`,
              type: 'default',
              selectable: false,
              focusable: false,
              interactionWidth: 0,
              className: isFocused ? 'lineage-edge-animated' : undefined,
              style: {
                stroke: strokeColor,
                strokeWidth: isFocused ? 2.5 : 1.5,
                opacity: isFocused ? 0.96 : showAllThreads ? 0.34 : 0.44,
                pointerEvents: 'none',
              },
            });
          }
        }
      }

      if (showCanvasResult) {
        const tablesToConnect = isFocused
          ? sortedAliases
          : sortedAliases.length > 0
            ? [sortedAliases[sortedAliases.length - 1]]
            : [];

        for (const src of tablesToConnect) {
          const srcTheme = themeMap.get(src.tableName);
          for (const rid of src.rids) {
            const key = `${src.tableName}:${rid}->res:${resRow.resultIndex}`;
            if (seenEdgeKeys.has(key)) continue;
            seenEdgeKeys.add(key);

            nextEdges.push({
              id: key,
              source: src.tableName,
              target: '__result__',
              sourceHandle: `r-${rid}`,
              targetHandle: `res-${resRow.resultIndex}`,
              type: 'default',
              selectable: false,
              focusable: false,
              interactionWidth: 0,
              className: isFocused ? 'lineage-edge-animated' : undefined,
              style: {
                stroke: resRow.isNullPadded
                  ? '#C47F17'
                  : srcTheme?.accent ?? '#1E2430',
                strokeWidth: isFocused ? 2.5 : 1.4,
                opacity: isFocused ? 0.94 : showAllThreads ? 0.3 : 0.38,
                pointerEvents: 'none',
              },
            });
          }
        }
      }
    }

    setEdges(nextEdges);
  }, [
    hasRunQuery,
    isBaseStep,
    notebook.tables,
    resolvedPositions,
    result,
    selection,
    showAllThreads,
    showCanvasResult,
    themeMap,
    setEdges,
  ]);

  const handleNodeDragStop = useCallback(() => {
    const nextPositions: Record<string, NodePosition> = {
      ...resolvedPositions,
    };
    for (const n of nodesRef.current) {
      nextPositions[n.id] = {
        x: Math.round(n.position.x),
        y: Math.round(n.position.y),
      };
    }
    onPositionsChange(nextPositions);
  }, [resolvedPositions, onPositionsChange]);

  const handleAutoLayout = useCallback(() => {
    const layout = computeAutoLayout(notebook.tables, result.rows.length);
    onPositionsChange(layout);
    setNodes((prev) =>
      prev.map((n) => ({
        ...n,
        position: layout[n.id] ?? n.position,
      }))
    );
    window.requestAnimationFrame(() => {
      fitView({ padding: 0.14, duration: 280 });
    });
  }, [notebook.tables, result.rows.length, onPositionsChange, setNodes, fitView]);

  const handleFitView = useCallback(() => {
    fitView({ padding: 0.16, duration: 240 });
  }, [fitView]);

  return (
    <div
      className="relative flex-1 h-full bg-[#F7F5F0] overflow-hidden"
      style={{
        backgroundImage:
          'radial-gradient(ellipse at center, transparent 58%, rgba(168, 155, 134, 0.18) 100%)',
      }}
    >
      {/* Top Toolbar + Color-Coded Legend Swatches */}
      <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-3 pointer-events-none">
        <div
          className="pointer-events-auto flex items-center gap-1 p-1 rounded-lg border-[1.5px] border-[#1E2430] bg-[#FFFDF9]/95"
          style={{ boxShadow: '2px 2px 0px #1E2430' }}
        >
          <button
            type="button"
            onClick={handleAutoLayout}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#1E2430] hover:bg-[#EFEBE2] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[#5A6475]" />
            Auto layout
          </button>
          <button
            type="button"
            onClick={() => setShowResultNode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showResultNode
                ? 'bg-[#1E2430] text-[#FFFFFF]'
                : 'text-[#5A6475] hover:bg-[#EFEBE2]'
            } ${!hasRunQuery ? 'opacity-60' : ''}`}
          >
            {showResultNode ? (
              <Eye className="h-3.5 w-3.5" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" />
            )}
            Result node
          </button>
          <button
            type="button"
            onClick={() => setShowAllThreads((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showAllThreads
                ? 'bg-[#DF6441]/15 text-[#9C3B1F]'
                : 'text-[#5A6475] hover:bg-[#EFEBE2]'
            } ${!hasRunQuery ? 'opacity-60' : ''}`}
          >
            <Waypoints className="h-3.5 w-3.5" />
            All threads
          </button>
          <button
            type="button"
            onClick={handleFitView}
            title="Fit tables in view"
            className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-[#5A6475] hover:bg-[#EFEBE2] hover:text-[#1E2430] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Crisp color-swatch legend */}
        <div
          className="pointer-events-auto hidden md:flex items-center gap-3 px-3 py-1.5 rounded-lg border-[1.5px] border-[#1E2430] bg-[#FFFDF9]/95 text-[11px] font-mono text-[#1E2430]"
          style={{ boxShadow: '2px 2px 0px #1E2430' }}
        >
          {notebook.tables.map((t) => {
            const theme = themeMap.get(t.name)!;
            return (
              <span key={t.name} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className="inline-block w-3 h-3 rounded-[3px] border-[1.5px] border-[#1E2430]"
                  style={{ backgroundColor: theme.accent }}
                  aria-hidden="true"
                />
                {t.name}
              </span>
            );
          })}
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[#5E584E]">
            <span
              className="inline-block w-3 h-3 rounded-[3px] border-[1.5px] border-[#1E2430] bg-[#FFFFFF]"
              aria-hidden="true"
            />
            {hasRunQuery ? 'hover any row' : 'run query to trace'}
          </span>
        </div>
      </div>

      {/* Active Pinned Highlight Bar */}
      {pinnedTarget !== null && (
        <div
          className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex items-center gap-3 px-3.5 py-1.5 rounded-lg border-[1.5px] border-[#1E2430] bg-[#FFFDF9]/95 text-xs font-mono text-[#1E2430]"
          style={{ boxShadow: '2px 2px 0px #1E2430' }}
        >
          <span>{selection.label}</span>
          <button
            type="button"
            onClick={onClearPin}
            className="font-sans font-semibold text-[#DF6441] hover:underline cursor-pointer"
          >
            Clear
          </button>
        </div>
      )}

      <CanvasHighlightContext.Provider value={highlightContextValue}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onNodeDragStop={handleNodeDragStop}
          onEdgesChange={onEdgesChange}
          onPaneClick={() => {
            if (pinnedTarget !== null) onClearPin();
          }}
          fitView
          fitViewOptions={{ padding: 0.16 }}
          minZoom={0.35}
          maxZoom={1.6}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={22}
            size={1.45}
            color="#CFC8BA"
          />
          <Controls
            showInteractive={false}
            className="!border-[1.5px] !border-[#1E2430] !bg-[#FFFDF9] !shadow-none !rounded-lg overflow-hidden"
          />
        </ReactFlow>
      </CanvasHighlightContext.Provider>
    </div>
  );
}

export function LineageCanvas(props: LineageCanvasProps) {
  return (
    <ReactFlowProvider>
      <LineageCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
