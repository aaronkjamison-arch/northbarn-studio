import { Cloud } from 'lucide-react';
import { ResponsiveTopBar } from './a11y/ResponsiveLayout';
import type { EngineDockTab } from './EngineDock';
import type { WorldDockTab } from './WorldTopBar';

import type { HubSectionTab } from './StudioHubWorkspace';

export type StudioWorkspace = 'hub' | 'asset' | 'world' | 'engine';
export type DockTab = 'synthesize' | 'latent' | 'anatomy' | 'physics' | 'render';

interface TopBarProps {
  workspace: StudioWorkspace;
  onSelectWorkspace: (ws: StudioWorkspace) => void;
  hubTab: HubSectionTab;
  onSelectHubTab: (tab: HubSectionTab) => void;
  assetTab: DockTab;
  onSelectAssetTab: (tab: DockTab) => void;
  worldTab: WorldDockTab;
  onSelectWorldTab: (tab: WorldDockTab) => void;
  engineTab: EngineDockTab;
  onSelectEngineTab: (tab: EngineDockTab) => void;
  onOpenExport: () => void;
  cloudGpuOpen: boolean;
  onToggleCloudGpu: () => void;
  xrayOpen: boolean;
  xrayPaired: boolean;
  xrayDriving: boolean;
  onToggleXRay: () => void;
  isDarkTheme: boolean;
  returnToStudioLabel?: string;
  onReturnToStudio?: () => void;
}

const HUB_TABS: { id: HubSectionTab; label: string }[] = [
  { id: 'planner', label: 'Plan Video (Jarvis)' },
  { id: 'drive', label: 'Google Drive' },
  { id: 'overview', label: 'All 4 Studios' },
];

const ASSET_TABS: { id: DockTab; label: string }[] = [
  { id: 'synthesize', label: 'Synthesize' },
  { id: 'latent', label: 'Latent Space' },
  { id: 'anatomy', label: 'Anatomy' },
  { id: 'physics', label: 'Physics & Rig' },
  { id: 'render', label: 'Render' },
];

const WORLD_TABS: { id: WorldDockTab; label: string }[] = [
  { id: 'director', label: 'Film Director' },
  { id: 'stage', label: 'Stage & Cast' },
  { id: 'cinema', label: 'Camera & FX' },
  { id: 'synthesize', label: 'Synthesize' },
  { id: 'latent', label: 'World & Wire' },
  { id: 'playtest', label: 'Playtest' },
];

const ENGINE_TABS: { id: EngineDockTab; label: string }[] = [
  { id: 'play', label: 'Games' },
  { id: 'academy', label: 'Academy' },
  { id: 'physics', label: 'Physics Lab' },
  { id: 'trainer', label: 'AI Trainer' },
  { id: 'synthesize', label: 'Synthesize' },
];

export function TopBar({
  workspace,
  onSelectWorkspace,
  hubTab,
  onSelectHubTab,
  assetTab,
  onSelectAssetTab,
  worldTab,
  onSelectWorldTab,
  engineTab,
  onSelectEngineTab,
  onOpenExport,
  cloudGpuOpen,
  onToggleCloudGpu,
  xrayOpen,
  xrayPaired,
  xrayDriving,
  onToggleXRay,
  isDarkTheme,
  returnToStudioLabel,
  onReturnToStudio,
}: TopBarProps) {
  const workspaceButtons: { id: StudioWorkspace; label: string }[] = [
    { id: 'hub', label: 'Hub & Jarvis' },
    { id: 'world', label: 'Cinema' },
    { id: 'asset', label: 'Sculpt' },
    { id: 'engine', label: 'Game Engine' },
  ];

  const activeNavList =
    workspace === 'hub'
      ? HUB_TABS.map((t) => ({
          id: t.id,
          label: t.label,
          active: hubTab === t.id,
          onClick: () => onSelectHubTab(t.id),
        }))
      : workspace === 'asset'
        ? ASSET_TABS.map((t) => ({
            id: t.id,
            label: t.label,
            active: assetTab === t.id,
            onClick: () => onSelectAssetTab(t.id),
          }))
        : workspace === 'world'
          ? WORLD_TABS.map((t) => ({
              id: t.id,
              label: t.label,
              active: worldTab === t.id,
              onClick: () => onSelectWorldTab(t.id),
            }))
          : ENGINE_TABS.map((t) => ({
              id: t.id,
              label: t.label,
              active: engineTab === t.id,
              onClick: () => onSelectEngineTab(t.id),
            }));

  const exportLabel =
    workspace === 'asset'
      ? 'Export Mesh'
      : workspace === 'world' || workspace === 'hub'
        ? 'Export Movie'
        : 'Export Game';

  return (
    <ResponsiveTopBar
      className={`relative z-20 px-3 gap-x-2.5 gap-y-2 border-b transition-colors ${
        isDarkTheme
          ? 'bg-[#0B0E14] border-slate-800 text-slate-100'
          : 'bg-white border-slate-200/90 text-slate-900'
      }`}
    >
      {/* Zone 1: Return Action + Brand Wordmark + Unified Suite Switcher (Sculpt | Cinema | Game Engine) */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {onReturnToStudio && returnToStudioLabel && (
          <button
            type="button"
            onClick={onReturnToStudio}
            title={`Return to ${returnToStudioLabel}`}
            className="min-h-9 py-1.5 px-2.5 rounded-lg bg-[var(--color-accent-amber-bg)] hover:opacity-90 border border-[var(--color-accent-container)]/70 text-[var(--color-accent-amber-ink)] text-xs font-semibold break-words text-left cursor-pointer transition-opacity"
          >
            ← {returnToStudioLabel}
          </button>
        )}
        <span className="font-display text-lg font-bold tracking-tight">
          Loom3D
        </span>

        <div
          role="group"
          aria-label="Studio workspace mode"
          className={`flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg border max-w-full ${
            isDarkTheme
              ? 'bg-[#151a26] border-slate-700/80'
              : 'bg-slate-100 border-slate-200/90'
          }`}
        >
          {workspaceButtons.map((ws) => {
            const selected = workspace === ws.id;
            return (
              <button
                key={ws.id}
                type="button"
                onClick={() => onSelectWorkspace(ws.id)}
                aria-pressed={selected}
                className={`min-h-9 px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer break-words ${
                  selected
                    ? isDarkTheme
                      ? 'bg-slate-100 text-slate-950 font-semibold'
                      : 'bg-white text-slate-950 shadow-2xs font-semibold'
                    : isDarkTheme
                      ? 'text-text-muted hover:text-slate-100'
                      : 'text-text-muted hover:text-slate-900'
                }`}
              >
                {ws.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Zone 2: Clean Wrapped Navigation Links for Active Workspace */}
      <nav aria-label="Workspace sections" className="hidden xl:flex flex-wrap items-center gap-2.5 min-w-0">
        {activeNavList.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={tab.onClick}
            aria-current={tab.active ? 'page' : undefined}
            className={`relative min-h-9 py-1.5 px-1 text-xs xl:text-[13px] font-medium border-b-2 transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 rounded-t-sm ${
              tab.active
                ? isDarkTheme
                  ? 'text-white border-sky-400'
                  : 'text-slate-950 border-slate-900'
                : isDarkTheme
                  ? 'text-text-muted border-transparent hover:text-slate-100'
                  : 'text-text-muted border-transparent hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Zone 3: 48 GB Cloud GPU Bridge + AI X-Ray + Primary Export Action */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onToggleCloudGpu}
          aria-expanded={cloudGpuOpen}
          title="Toggle 48 GB Cloud GPU & ComfyUI Bridge (G)"
          className={`inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
            cloudGpuOpen
              ? isDarkTheme
                ? 'bg-sky-400/15 border-sky-400/50 text-sky-200'
                : 'bg-slate-100 border-slate-400 text-slate-950'
              : isDarkTheme
                ? 'bg-[#151a26] border-slate-700/90 text-slate-200 hover:bg-[#1d2434]'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Cloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          48 GB GPU
        </button>

        <button
          type="button"
          onClick={onToggleXRay}
          aria-expanded={xrayOpen}
          title="Toggle AI X-Ray & Live Pair (I)"
          className={`inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
            xrayOpen
              ? isDarkTheme
                ? 'bg-sky-400/15 border-sky-400/50 text-sky-200'
                : 'bg-slate-100 border-slate-400 text-slate-950'
              : isDarkTheme
                ? 'bg-[#151a26] border-slate-700/90 text-slate-200 hover:bg-[#1d2434]'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              xrayDriving
                ? 'bg-sky-400 animate-pulse motion-reduce:animate-none'
                : xrayPaired
                  ? 'bg-emerald-400'
                  : 'bg-slate-400'
            }`}
          />
          {xrayDriving ? 'AI Driving' : 'AI X-Ray'}
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          className={`min-h-9 px-4 py-1.5 text-xs font-medium rounded-lg transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
            isDarkTheme
              ? 'bg-white text-slate-950 hover:bg-slate-200'
              : 'bg-slate-900 text-white hover:bg-slate-800'
          }`}
        >
          {exportLabel}
        </button>
      </div>
    </ResponsiveTopBar>
  );
}
