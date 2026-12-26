import type { ActiveView } from '../types';

interface TopBarProps {
  activeView: ActiveView;
  onNavigate: (view: ActiveView) => void;
  onNewSchema: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveView; label: string }> = [
  { id: 'schema', label: 'Schema Studio' },
  { id: 'studio', label: 'Query Canvas' },
  { id: 'saved', label: 'Saved Notebooks' },
];

export function TopBar({ activeView, onNavigate, onNewSchema }: TopBarProps) {
  return (
    <header className="h-14 shrink-0 border-b-[1.5px] border-[#1E2430] bg-[#FFFFFF] px-6 flex items-center justify-between gap-8">
      <button
        type="button"
        onClick={() => onNavigate('studio')}
        className="text-[17px] font-bold tracking-tight text-[#1E2430] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DF6441]/40 rounded-sm"
      >
        Query Folio
      </button>

      <nav className="flex items-center gap-7" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`relative h-14 flex items-center text-sm whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DF6441]/40 ${
                isActive
                  ? 'font-semibold text-[#1E2430]'
                  : 'font-medium text-[#5A6475] hover:text-[#1E2430]'
              }`}
            >
              {item.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-0 right-0 h-[3px] bg-[#DF6441]"
                />
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onNewSchema}
          className="px-4 py-2 text-xs font-semibold text-[#FFFFFF] bg-[#1E2430] hover:bg-[#2F3747] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DF6441]/50"
          style={{ boxShadow: '2px 2px 0px #DF6441' }}
        >
          New Schema
        </button>
      </div>
    </header>
  );
}
