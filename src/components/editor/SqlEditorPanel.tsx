import { useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { sql, PostgreSQL } from '@codemirror/lang-sql';
import { EditorView, keymap } from '@codemirror/view';
import { Play, Loader2 } from 'lucide-react';
import type { TableDef } from '../../types';

interface SqlEditorPanelProps {
  query: string;
  onChange: (next: string) => void;
  onRun: (sqlOverride?: string) => void;
  isRunning: boolean;
  isBootingDb: boolean;
  tables: TableDef[];
}

const blueprintEditorTheme = EditorView.theme(
  {
    '&': {
      fontSize: '13px',
      fontFamily: '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace',
      backgroundColor: '#FFFFFF',
      color: '#1E2430',
    },
    '.cm-content': {
      padding: '12px 0',
      caretColor: '#DF6441',
    },
    '.cm-line': {
      padding: '0 14px',
    },
    '.cm-gutters': {
      backgroundColor: '#F8FAFC',
      color: '#94A3B8',
      borderRight: '1px solid #E2E8F0',
      fontSize: '11px',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(223, 100, 65, 0.06)',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'rgba(223, 100, 65, 0.09)',
      color: '#DF6441',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(47, 109, 181, 0.16) !important',
    },
    '.cm-tooltip.cm-tooltip-autocomplete': {
      border: '1.5px solid #1E2430',
      backgroundColor: '#FFFFFF',
      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
      fontSize: '12px',
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
      backgroundColor: '#1E2430',
      color: '#FFFFFF',
    },
  },
  { dark: false }
);

export function SqlEditorPanel({
  query,
  onChange,
  onRun,
  isRunning,
  isBootingDb,
  tables,
}: SqlEditorPanelProps) {
  const extensions = useMemo(() => {
    const schemaMap: Record<string, string[]> = {};
    for (const t of tables) {
      schemaMap[t.name] = t.columns.map((c) => c.name);
    }

    const runShortcut = keymap.of([
      {
        key: 'Mod-Enter',
        run: () => {
          onRun();
          return true;
        },
      },
    ]);

    return [
      sql({
        dialect: PostgreSQL,
        schema: schemaMap,
        upperCaseKeywords: true,
      }),
      blueprintEditorTheme,
      EditorView.lineWrapping,
      runShortcut,
    ];
  }, [tables, onRun]);

  return (
    <section className="shrink-0 flex flex-col border-b-[1.5px] border-[#1E2430] bg-[#FFFFFF]">
      {/* Editor Header */}
      <div className="px-4 py-2.5 bg-[#F1F5F9] border-b border-[#CBD5E1] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-xs font-semibold text-[#1E2430] whitespace-nowrap">
            PostgreSQL Query
          </h2>
          <span className="text-[11px] text-[#64748B] hidden sm:inline whitespace-nowrap">
            {isBootingDb ? '· Starting database...' : '· Ctrl/⌘ + Enter'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onRun()}
          disabled={isRunning}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#DF6441] hover:bg-[#C85332] disabled:opacity-60 text-[#FFFFFF] text-xs font-semibold border-[1.5px] border-[#1E2430] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          style={{ boxShadow: '2px 2px 0px #1E2430' }}
        >
          {isRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" />
          )}
          {isRunning ? 'Running' : 'Run query'}
        </button>
      </div>

      {/* CodeMirror Surface */}
      <div className="h-[168px] overflow-hidden">
        <CodeMirror
          value={query}
          height="168px"
          placeholder="Write a PostgreSQL SELECT query and press Run..."
          extensions={extensions}
          onChange={onChange}
          basicSetup={{
            lineNumbers: true,
            highlightActiveLineGutter: true,
            highlightActiveLine: true,
            foldGutter: false,
            autocompletion: true,
            bracketMatching: true,
          }}
        />
      </div>
    </section>
  );
}
