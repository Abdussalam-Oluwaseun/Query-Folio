/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { ActiveView, Notebook, NodePosition, TableDef } from './types';
import {
  computeAutoLayout,
  createNotebookId,
  loadActiveNotebookId,
  loadNotebooks,
  saveActiveNotebookId,
  saveNotebooks,
} from './store/notebookStore';
import { clearDatabase } from './engine/pgliteEngine';
import { TopBar } from './components/TopBar';
import { SchemaStudioView } from './components/SchemaStudioView';
import { QueryStudioView } from './components/QueryStudioView';
import { SavedNotebooksView } from './components/SavedNotebooksView';

export default function App() {
  const [notebooks, setNotebooks] = useState<Notebook[]>(() => loadNotebooks());
  const [activeId, setActiveId] = useState<string | null>(() =>
    loadActiveNotebookId(loadNotebooks())
  );
  const [activeView, setActiveView] = useState<ActiveView>(() => {
    const saved = loadNotebooks();
    return loadActiveNotebookId(saved) ? 'studio' : 'schema';
  });
  const [draftTrigger, setDraftTrigger] = useState(0);

  // Persist notebooks and active selection to localStorage
  useEffect(() => {
    saveNotebooks(notebooks);
  }, [notebooks]);

  useEffect(() => {
    saveActiveNotebookId(activeId);
  }, [activeId]);

  const activeNotebook = useMemo(() => {
    if (!activeId) return null;
    return notebooks.find((n) => n.id === activeId) ?? null;
  }, [notebooks, activeId]);

  const handleNewSchema = useCallback(() => {
    setActiveId(null);
    setDraftTrigger((n) => n + 1);
    setActiveView('schema');
    void clearDatabase();
  }, []);

  const handleGenerateSuccess = useCallback(
    (generated: {
      title: string;
      domainSummary: string;
      rawSchemaInput: string;
      domainContext: string;
      tables: TableDef[];
      relationships: Notebook['relationships'];
      sampleQueries: Notebook['sampleQueries'];
    }) => {
      const now = new Date().toISOString();
      const newId = createNotebookId();
      const newNotebook: Notebook = {
        id: newId,
        title: generated.title,
        domainContext: generated.domainContext || generated.domainSummary,
        rawSchemaInput: generated.rawSchemaInput,
        createdAt: now,
        updatedAt: now,
        tables: generated.tables,
        relationships: generated.relationships,
        sampleQueries: generated.sampleQueries,
        lastQuery: '',
        nodePositions: computeAutoLayout(generated.tables),
      };

      setNotebooks((prev) => [newNotebook, ...prev]);
      setActiveId(newId);
    },
    []
  );

  const handleUpdateActiveTables = useCallback(
    (tables: TableDef[]) => {
      if (!activeNotebook) return;
      const now = new Date().toISOString();
      const targetId = activeNotebook.id;
      setNotebooks((prev) =>
        prev.map((nb) =>
          nb.id === targetId ? { ...nb, tables, updatedAt: now } : nb
        )
      );
    },
    [activeNotebook]
  );

  const handleUpdateLastQuery = useCallback(
    (sql: string) => {
      if (!activeNotebook) return;
      const targetId = activeNotebook.id;
      setNotebooks((prev) =>
        prev.map((nb) =>
          nb.id === targetId && nb.lastQuery !== sql
            ? { ...nb, lastQuery: sql, updatedAt: new Date().toISOString() }
            : nb
        )
      );
    },
    [activeNotebook]
  );

  const handleUpdateNodePositions = useCallback(
    (positions: Record<string, NodePosition>) => {
      if (!activeNotebook) return;
      const targetId = activeNotebook.id;
      setNotebooks((prev) =>
        prev.map((nb) =>
          nb.id === targetId ? { ...nb, nodePositions: positions } : nb
        )
      );
    },
    [activeNotebook]
  );

  const handleOpenNotebook = useCallback((id: string) => {
    setActiveId(id);
    setActiveView('studio');
  }, []);

  const handleDuplicateNotebook = useCallback((id: string) => {
    setNotebooks((prev) => {
      const source = prev.find((n) => n.id === id);
      if (!source) return prev;
      const now = new Date().toISOString();
      const copy: Notebook = {
        ...JSON.parse(JSON.stringify(source)),
        id: createNotebookId(),
        title: `${source.title} (Copy)`,
        createdAt: now,
        updatedAt: now,
      };
      return [copy, ...prev];
    });
  }, []);

  const handleDeleteNotebook = useCallback(
    (id: string) => {
      setNotebooks((prev) => {
        const next = prev.filter((n) => n.id !== id);
        if (id === activeId) {
          setActiveId(next[0]?.id ?? null);
        }
        if (next.length === 0) {
          setActiveView('schema');
        }
        return next;
      });
    },
    [activeId]
  );

  return (
    <div className="h-screen flex flex-col bg-[#F8FAFC] text-[#1E2430] overflow-hidden">
      <TopBar
        activeView={activeView}
        onNavigate={setActiveView}
        onNewSchema={handleNewSchema}
      />

      {activeView === 'schema' && (
        <SchemaStudioView
          activeNotebook={activeNotebook}
          draftTrigger={draftTrigger}
          onGenerateSuccess={handleGenerateSuccess}
          onUpdateActiveTables={handleUpdateActiveTables}
          onOpenCanvas={() => setActiveView('studio')}
        />
      )}

      {activeView === 'studio' &&
        (activeNotebook ? (
          <QueryStudioView
            notebook={activeNotebook}
            onUpdateLastQuery={handleUpdateLastQuery}
            onUpdateNodePositions={handleUpdateNodePositions}
          />
        ) : (
          <main className="flex-1 blueprint-grid-bg flex items-center justify-center p-6">
            <div
              className="max-w-md w-full rounded-xl border-[1.75px] border-[#1E2430] bg-[#FFFFFF] p-8 text-center space-y-4"
              style={{ boxShadow: '4px 4px 0px #1E2430' }}
            >
              <h1 className="text-xl font-bold text-[#1E2430]">
                No schema loaded yet
              </h1>
              <p className="text-sm text-[#475569] leading-relaxed">
                Paste a table structure and domain context in Schema Studio to generate sample rows and start tracing queries.
              </p>
              <button
                type="button"
                onClick={handleNewSchema}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border-[1.5px] border-[#1E2430] bg-[#DF6441] hover:bg-[#C85332] text-[#FFFFFF] text-sm font-semibold transition-colors cursor-pointer"
                style={{ boxShadow: '2px 2px 0px #1E2430' }}
              >
                Open Schema Studio
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </main>
        ))}

      {activeView === 'saved' && (
        <SavedNotebooksView
          notebooks={notebooks}
          activeNotebookId={activeNotebook?.id ?? null}
          onOpenNotebook={handleOpenNotebook}
          onDuplicateNotebook={handleDuplicateNotebook}
          onDeleteNotebook={handleDeleteNotebook}
          onNewSchema={handleNewSchema}
        />
      )}
    </div>
  );
}
