import { useMemo, useState } from 'react';
import { ArrowRight, Trash2, Search, Copy } from 'lucide-react';
import type { Notebook } from '../types';
import { getTableTheme } from '../utils/tablePalette';

interface SavedNotebooksViewProps {
  notebooks: Notebook[];
  activeNotebookId: string | null;
  onOpenNotebook: (id: string) => void;
  onDuplicateNotebook: (id: string) => void;
  onDeleteNotebook: (id: string) => void;
  onNewSchema: () => void;
}

export function SavedNotebooksView({
  notebooks,
  activeNotebookId,
  onOpenNotebook,
  onDuplicateNotebook,
  onDeleteNotebook,
  onNewSchema,
}: SavedNotebooksViewProps) {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return notebooks;
    return notebooks.filter(
      (nb) =>
        nb.title.toLowerCase().includes(q) ||
        nb.domainContext.toLowerCase().includes(q) ||
        nb.tables.some((t) => t.name.toLowerCase().includes(q))
    );
  }, [notebooks, search]);

  return (
    <div className="flex-1 overflow-y-auto blueprint-grid-bg">
      <div className="max-w-5xl mx-auto px-6 py-10 space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="space-y-1.5">
            <h1 className="text-3xl font-bold tracking-tight text-[#1E2430]">
              Saved notebooks
            </h1>
            <p className="text-sm text-[#475569]">
              {notebooks.length} notebook{notebooks.length === 1 ? '' : 's'} stored locally in this browser.
            </p>
          </div>

          <div className="relative">
            <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter notebooks or tables"
              className="pl-8 pr-3 py-2 text-xs rounded-lg border-[1.5px] border-[#1E2430] bg-[#FFFFFF] text-[#1E2430] placeholder:text-[#94A3B8] focus:outline-none w-56"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <p className="text-sm text-[#475569]">
              {search
                ? `No notebooks match “${search}”.`
                : 'No saved notebooks yet. Generate your first schema to get started.'}
            </p>
            <button
              type="button"
              onClick={() => (search ? setSearch('') : onNewSchema())}
              className="text-sm font-semibold text-[#DF6441] hover:underline cursor-pointer"
            >
              {search ? 'Clear search' : 'Create a new schema'}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {filtered.map((nb, idx) => {
              const isActive = nb.id === activeNotebookId;
              const theme = getTableTheme(idx);
              const totalRows = nb.tables.reduce((sum, t) => sum + t.rows.length, 0);
              const updatedLabel = new Date(nb.updatedAt).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              });

              return (
                <article
                  key={nb.id}
                  className="rounded-xl border-[1.75px] border-[#1E2430] bg-[#FFFFFF] p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-6"
                  style={{ boxShadow: `3px 3px 0px ${isActive ? '#DF6441' : theme.accent}` }}
                >
                  <div className="space-y-1.5 max-w-2xl">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span
                        className="w-3 h-3 rounded-[3px] border border-[#1E2430]"
                        style={{ backgroundColor: theme.accent }}
                        aria-hidden="true"
                      />
                      <h2 className="text-lg font-bold text-[#1E2430]">
                        {nb.title}
                      </h2>
                      {isActive && (
                        <span className="text-xs font-semibold text-[#DF6441]">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-[#475569] leading-relaxed">
                      {nb.domainContext}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-xs font-mono text-[#64748B] tabular-nums">
                      <span>{nb.tables.length} tables</span>
                      <span>·</span>
                      <span>{totalRows} rows</span>
                      <span>·</span>
                      <span>Updated {updatedLabel}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 sm:pt-1">
                    <button
                      type="button"
                      onClick={() => onDuplicateNotebook(nb.id)}
                      title="Duplicate notebook"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#1E2430] cursor-pointer whitespace-nowrap"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteNotebook(nb.id)}
                      title="Delete notebook"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#C03532] cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenNotebook(nb.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#FFFFFF] bg-[#1E2430] hover:bg-[#2F3747] rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Open
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
