import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Columns2, Table2 } from 'lucide-react';
import type {
  HighlightTarget,
  Notebook,
  NodePosition,
  QueryExecutionBundle,
  StepSnapshot,
} from '../types';
import { hydrateDatabase, runVisualQuery } from '../engine/pgliteEngine';
import { resolveCrossTableSelection } from '../utils/tablePalette';
import { LineageCanvas } from './canvas/LineageCanvas';
import { SqlEditorPanel } from './editor/SqlEditorPanel';
import { DockedResultGrid } from './editor/DockedResultGrid';

interface QueryStudioViewProps {
  notebook: Notebook;
  onUpdateLastQuery: (sql: string) => void;
  onUpdateNodePositions: (positions: Record<string, NodePosition>) => void;
}

const EMPTY_RESULT_BASE = {
  columns: [] as string[],
  rows: [],
  aliases: [],
  sourceStatuses: {},
  lineageSupported: true,
  executionMs: 0,
};

export function QueryStudioView({
  notebook,
  onUpdateLastQuery,
  onUpdateNodePositions,
}: QueryStudioViewProps) {
  const [queryText, setQueryText] = useState(notebook.lastQuery || '');
  const [bundle, setBundle] = useState<QueryExecutionBundle | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isBootingDb, setIsBootingDb] = useState(true);
  const [dbError, setDbError] = useState<string | undefined>(undefined);
  const [hoveredTarget, setHoveredTarget] = useState<HighlightTarget | null>(null);
  const [pinnedTarget, setPinnedTarget] = useState<HighlightTarget | null>(null);
  const [mobileTab, setMobileTab] = useState<'canvas' | 'editor'>('canvas');

  const lastNotebookIdRef = useRef<string | null>(null);
  const queryRef = useRef(queryText);
  queryRef.current = queryText;

  const executeQuery = useCallback(
    async (sqlOverride?: string) => {
      const targetSql = (sqlOverride ?? queryRef.current).trim();
      setHoveredTarget(null);
      setPinnedTarget(null);
      setDbError(undefined);

      if (!targetSql) {
        setBundle(null);
        setIsRunning(false);
        onUpdateLastQuery('');
        return;
      }

      setIsRunning(true);

      try {
        const res = await runVisualQuery(targetSql, notebook.tables);
        setBundle(res);
        onUpdateLastQuery(targetSql);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unexpected query error.';
        setBundle({
          originalSql: targetSql,
          steps: [],
          finalResult: {
            columns: [],
            rows: [],
            aliases: [],
            sourceStatuses: {},
            lineageSupported: false,
            executionMs: 0,
            error: msg,
          },
          error: msg,
        });
      } finally {
        setIsBootingDb(false);
        setIsRunning(false);
      }
    },
    [notebook.tables, onUpdateLastQuery]
  );

  useEffect(() => {
    let cancelled = false;
    const isNewNotebook = lastNotebookIdRef.current !== notebook.id;
    lastNotebookIdRef.current = notebook.id;
    const nextSql = isNewNotebook ? notebook.lastQuery || '' : queryRef.current;

    if (isNewNotebook) {
      setQueryText(nextSql);
      queryRef.current = nextSql;
      setHoveredTarget(null);
      setPinnedTarget(null);
      setDbError(undefined);
    }

    if (nextSql.trim().length > 0) {
      void executeQuery(nextSql);
    } else {
      setBundle(null);
      setIsBootingDb(true);
      void hydrateDatabase(notebook.tables)
        .then(() => {
          if (!cancelled) setDbError(undefined);
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setDbError(
              err instanceof Error
                ? `Database setup failed: ${err.message}`
                : 'Database setup failed.'
            );
          }
        })
        .finally(() => {
          if (!cancelled) setIsBootingDb(false);
        });
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebook.id, notebook.tables]);

  const handleHoverSourceRow = useCallback((tableName: string, rid: number | null) => {
    if (rid === null) {
      setHoveredTarget((prev) =>
        prev?.kind === 'source' && prev.tableName === tableName ? null : prev
      );
    } else {
      setHoveredTarget((prev) =>
        prev?.kind === 'source' && prev.tableName === tableName && prev.rid === rid
          ? prev
          : { kind: 'source', tableName, rid }
      );
    }
  }, []);

  const handleTogglePinSourceRow = useCallback((tableName: string, rid: number) => {
    setPinnedTarget((prev) =>
      prev?.kind === 'source' && prev.tableName === tableName && prev.rid === rid
        ? null
        : { kind: 'source', tableName, rid }
    );
  }, []);

  const handleHoverResultRow = useCallback((resultIndex: number | null) => {
    if (resultIndex === null) {
      setHoveredTarget((prev) => (prev?.kind === 'result' ? null : prev));
    } else {
      setHoveredTarget((prev) =>
        prev?.kind === 'result' && prev.resultIndex === resultIndex
          ? prev
          : { kind: 'result', resultIndex }
      );
    }
  }, []);

  const handleTogglePinResultRow = useCallback((resultIndex: number) => {
    setPinnedTarget((prev) =>
      prev?.kind === 'result' && prev.resultIndex === resultIndex
        ? null
        : { kind: 'result', resultIndex }
    );
  }, []);

  const handleClearPin = useCallback(() => {
    setPinnedTarget(null);
  }, []);

  // Memoized so hovering rows never creates new activeStep/result references
  const fallbackStep = useMemo<StepSnapshot>(
    () => ({
      id: 'base',
      order: 1,
      title: 'Base Tables',
      shortLabel: 'Tables',
      clauseSummary: `${notebook.tables.length} tables`,
      annotation: `${notebook.tables.reduce((s, t) => s + t.rows.length, 0)} rows ready.`,
      sqlPreview: '',
      active: true,
      result: EMPTY_RESULT_BASE,
    }),
    [notebook.tables]
  );

  const activeStep = useMemo(() => {
    if (bundle?.steps && bundle.steps.length > 0) {
      return bundle.steps[bundle.steps.length - 1];
    }
    return fallbackStep;
  }, [bundle, fallbackStep]);

  const activeTarget = hoveredTarget ?? pinnedTarget;
  const selection = useMemo(
    () => resolveCrossTableSelection(activeTarget, notebook.tables, activeStep.result),
    [activeTarget, notebook.tables, activeStep.result]
  );

  const displayError = bundle?.error ?? dbError;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Subtle Notebook Context Sub-bar */}
      <div className="h-10 shrink-0 px-5 border-b border-[#CBD5E1] bg-[#F1F5F9] flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <span className="text-sm font-bold text-[#1E2430] whitespace-nowrap truncate">
            {notebook.title}
          </span>
          <span className="hidden md:inline text-xs text-[#64748B] truncate">
            {notebook.domainContext}
          </span>
        </div>

        {/* Mobile pane switcher */}
        <div className="flex lg:hidden items-center gap-1 p-0.5 rounded-md border border-[#1E2430] bg-[#FFFFFF]">
          <button
            type="button"
            onClick={() => setMobileTab('canvas')}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-sm whitespace-nowrap cursor-pointer ${
              mobileTab === 'canvas' ? 'bg-[#1E2430] text-[#FFFFFF]' : 'text-[#475569]'
            }`}
          >
            <Columns2 className="h-3 w-3" />
            Canvas
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('editor')}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-sm whitespace-nowrap cursor-pointer ${
              mobileTab === 'editor' ? 'bg-[#1E2430] text-[#FFFFFF]' : 'text-[#475569]'
            }`}
          >
            <Table2 className="h-3 w-3" />
            SQL & Results
          </button>
        </div>
      </div>

      {/* Main Split-Screen Workbench */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left Side: Movable Tables & Lineage Canvas (~62%) */}
        <div
          className={`min-h-0 lg:flex-[1.6] lg:border-r-[1.5px] border-[#1E2430] flex flex-col ${
            mobileTab === 'canvas' ? 'flex-1' : 'hidden lg:flex'
          }`}
        >
          <LineageCanvas
            notebook={notebook}
            activeStep={activeStep}
            hasRunQuery={bundle !== null}
            selection={selection}
            pinnedTarget={pinnedTarget}
            onHoverSourceRow={handleHoverSourceRow}
            onTogglePinSourceRow={handleTogglePinSourceRow}
            onHoverResultRow={handleHoverResultRow}
            onTogglePinResultRow={handleTogglePinResultRow}
            onClearPin={handleClearPin}
            onPositionsChange={onUpdateNodePositions}
          />
        </div>

        {/* Right Side: SQL Editor & Docked Result Table (~38%) */}
        <aside
          className={`min-h-0 lg:flex-1 lg:min-w-[430px] lg:max-w-[600px] flex flex-col bg-[#FFFFFF] ${
            mobileTab === 'editor' ? 'flex-1' : 'hidden lg:flex'
          }`}
        >
          <SqlEditorPanel
            query={queryText}
            onChange={setQueryText}
            onRun={executeQuery}
            isRunning={isRunning}
            isBootingDb={isBootingDb}
            tables={notebook.tables}
          />

          <DockedResultGrid
            tables={notebook.tables}
            activeStep={activeStep}
            hasRunQuery={bundle !== null}
            error={displayError}
            selection={selection}
            pinnedTarget={pinnedTarget}
            onHoverResultRow={handleHoverResultRow}
            onTogglePinResultRow={handleTogglePinResultRow}
          />
        </aside>
      </div>
    </div>
  );
}
