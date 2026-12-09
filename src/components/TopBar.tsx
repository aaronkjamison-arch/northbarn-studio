import { useEffect, useRef, useState } from 'react';
import { Cloud, Keyboard } from 'lucide-react';
import { ResponsiveTopBar } from './a11y/ResponsiveLayout';
import {
  formatShortcutBinding,
  useKeyboardShortcuts,
  type KeyboardShortcutMode,
} from '../hooks/useKeyboardShortcuts';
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
  const { mode: shortcutMode, setMode: setShortcutMode } =
    useKeyboardShortcuts();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const shortcutsPopoverRef = useRef<HTMLDivElement | null>(null);
  const shortcutRadioRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const shortcutModeOptions: { id: KeyboardShortcutMode; label: string }[] = [
    { id: 'single-key', label: 'Single Key' },
    { id: 'alt-shift', label: 'Alt+Shift' },
    { id: 'off', label: 'Off' },
  ];

  useEffect(() => {
    if (!shortcutsOpen) return;
    const activeIdx = Math.max(
      0,
      shortcutModeOptions.findIndex((opt) => opt.id === shortcutMode)
    );
    shortcutRadioRefs.current[activeIdx]?.focus();
    // Focus active radio button once when dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcutsOpen]);

  useEffect(() => {
    if (!shortcutsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShortcutsOpen(false);
        shortcutsTriggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !shortcutsPopoverRef.current?.contains(target) &&
        !shortcutsTriggerRef.current?.contains(target)
      ) {
        setShortcutsOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [shortcutsOpen]);

  const shortcutBindings: { label: string; key: string }[] = [
    { label: 'Dock', key: 'H' },
    { label: 'AI X-Ray', key: 'I' },
    { label: 'Cloud GPU', key: 'G' },
    { label: 'Skeleton', key: 'X' },
    { label: 'Time-Travel', key: 'T' },
    { label: 'Mute', key: 'M' },
    { label: 'Pause', key: 'P' },
    { label: 'Restart', key: 'R' },
  ];

  const handleRadioGroupKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const len = shortcutModeOptions.length;
    const idx = Math.max(
      0,
      shortcutModeOptions.findIndex((opt) => opt.id === shortcutMode)
    );
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % len;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + len) % len;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = len - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      const next = shortcutModeOptions[nextIdx]!.id;
      setShortcutMode(next);
      shortcutRadioRefs.current[nextIdx]?.focus();
    }
  };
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
            className="min-h-[44px] min-w-[44px] py-1.5 px-3 rounded-lg bg-[var(--color-accent-amber-bg)] hover:opacity-90 border border-[var(--color-accent-container)]/70 text-[var(--color-accent-amber-ink)] text-xs font-semibold break-words text-left cursor-pointer transition-opacity"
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
                className={`min-h-[44px] min-w-[44px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer break-words ${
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
            className={`relative min-h-[44px] min-w-[44px] py-1.5 px-2 text-xs xl:text-[13px] font-medium border-b-2 transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 rounded-t-sm ${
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

      {/* Zone 3: Shortcuts Popover + 48 GB Cloud GPU Bridge + AI X-Ray + Primary Export Action */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <div className="relative">
          <button
            ref={shortcutsTriggerRef}
            type="button"
            onClick={() => setShortcutsOpen((prev) => !prev)}
            aria-expanded={shortcutsOpen}
            aria-controls="shortcuts-popover"
            aria-haspopup="dialog"
            title="Configure keyboard shortcut mode (Single Key, Alt+Shift, or Off)"
            className={`inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              shortcutsOpen
                ? isDarkTheme
                  ? 'bg-sky-400/15 border-sky-400/60 text-sky-200'
                  : 'bg-slate-100 border-slate-400 text-slate-950'
                : isDarkTheme
                  ? 'bg-[#151a26] border-slate-700/90 text-slate-200 hover:bg-[#1d2434]'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Shortcuts</span>
          </button>

          {shortcutsOpen && (
            <div
              ref={shortcutsPopoverRef}
              id="shortcuts-popover"
              role="dialog"
              aria-label="Keyboard Shortcuts"
              className={`absolute left-0 top-12 w-72 rounded-xl border p-3 shadow-2xl z-50 ${
                isDarkTheme
                  ? 'bg-[#1a1f2b] border-slate-700 text-slate-100'
                  : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold">Keyboard Shortcuts</span>
                <span
                  className={`text-[10px] font-semibold uppercase tracking-wide ${
                    shortcutMode === 'off'
                      ? isDarkTheme
                        ? 'text-amber-400'
                        : 'text-amber-700'
                      : isDarkTheme
                        ? 'text-sky-300'
                        : 'text-blue-700'
                  }`}
                >
                  {shortcutMode === 'off'
                    ? 'Off'
                    : shortcutMode === 'alt-shift'
                      ? 'Alt+Shift'
                      : 'Active'}
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label="Keyboard shortcut mode"
                onKeyDown={handleRadioGroupKeyDown}
                className={`grid grid-cols-3 gap-1 p-1 rounded-lg border mb-3 ${
                  isDarkTheme
                    ? 'bg-[#0c0e11] border-slate-700'
                    : 'bg-slate-100 border-slate-200'
                }`}
              >
                {shortcutModeOptions.map((opt, idx) => {
                  const checked = shortcutMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      ref={(el) => {
                        shortcutRadioRefs.current[idx] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      tabIndex={checked ? 0 : -1}
                      onClick={() => setShortcutMode(opt.id)}
                      className={`min-h-[44px] min-w-[44px] py-1.5 px-2 inline-flex items-center justify-center rounded text-[11px] font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400 ${
                        checked
                          ? 'bg-sky-400 text-slate-950 font-semibold'
                          : isDarkTheme
                            ? 'text-slate-300 hover:text-white'
                            : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1">
                {shortcutBindings.map((item) => (
                  <div
                    key={item.key}
                    className={`flex items-center justify-between py-1 px-2 rounded text-xs ${
                      isDarkTheme ? 'bg-[#11151e]' : 'bg-slate-50'
                    }`}
                  >
                    <span className="text-text-muted">{item.label}</span>
                    <kbd
                      className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                        isDarkTheme
                          ? 'bg-[#0c0e11] border-slate-700 text-slate-100'
                          : 'bg-white border-slate-300 text-slate-900'
                      }`}
                    >
                      {formatShortcutBinding(item.key, shortcutMode)}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleCloudGpu}
          aria-expanded={cloudGpuOpen}
          title={`Toggle 48 GB Cloud GPU & ComfyUI Bridge (${formatShortcutBinding('g', shortcutMode)})`}
          className={`inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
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
          title={`Toggle AI X-Ray & Live Pair (${formatShortcutBinding('i', shortcutMode)})`}
          className={`inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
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
          className={`min-h-[44px] min-w-[44px] px-4 py-1.5 text-xs font-medium rounded-lg transition-colors break-words cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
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
