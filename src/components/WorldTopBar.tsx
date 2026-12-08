export type WorldDockTab =
  | 'director'
  | 'stage'
  | 'cinema'
  | 'synthesize'
  | 'latent'
  | 'geology'
  | 'playtest';

interface WorldTopBarProps {
  activeTab: WorldDockTab;
  onSelectTab: (tab: WorldDockTab) => void;
  onOpenExport: () => void;
  isDarkSky: boolean;
}

const NAV_TABS: { id: WorldDockTab; label: string }[] = [
  { id: 'director', label: 'Film Director' },
  { id: 'stage', label: 'Stage & Cast' },
  { id: 'cinema', label: 'Camera & FX' },
  { id: 'synthesize', label: 'Synthesize' },
  { id: 'latent', label: 'World & Wire' },
  { id: 'playtest', label: 'Playtest' },
];

export function WorldTopBar({
  activeTab,
  onSelectTab,
  onOpenExport,
  isDarkSky,
}: WorldTopBarProps) {
  return (
    <header
      className={`fixed top-0 inset-x-0 z-20 flex items-center justify-between gap-8 px-6 h-14 border-b transition-colors ${
        isDarkSky
          ? 'bg-[#151820]/95 border-slate-800 text-slate-100'
          : 'bg-white/95 border-slate-200/90 text-slate-900'
      }`}
    >
      {/* Zone 1: Single-line Brand Wordmark */}
      <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
        Loom3D World
      </span>

      {/* Zone 2: 5 Clean Single-Line Navigation Links */}
      <nav aria-label="World studio workspaces" className="flex items-center gap-6">
        {NAV_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 rounded-sm ${
                isActive
                  ? isDarkSky
                    ? 'text-white'
                    : 'text-slate-950'
                  : isDarkSky
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {tab.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className={`absolute left-0 right-0 -bottom-[17px] h-0.5 ${
                    isDarkSky ? 'bg-blue-400' : 'bg-slate-900'
                  }`}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single Primary Action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onOpenExport}
          className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
            isDarkSky
              ? 'bg-white text-slate-950 hover:bg-slate-200'
              : 'bg-slate-900 text-white hover:bg-slate-800'
          }`}
        >
          Export World
        </button>
      </div>
    </header>
  );
}
