import { useEffect, useRef, useState } from 'react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { Tab, TabList, TabPanel, Tabs } from './ui/Tabs';
import { ToggleButton } from './ui/ToggleButton';
import { CompactPillButton } from './ui/CompactPillButton';
import { StatusRegion } from './ui/StatusRegion';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  Layers,
  Loader2,
  Play,
  Plug,
  PlugZap,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  DIRECTOR_MISSION_PRESETS,
  type ContextWindowBreakdown,
  type DirectorMissionPreset,
  type ToolStatRow,
  type TraceTurn,
} from '../agent/pairRuntime';
import {
  HARD_RESTRICTION_SPECS,
  type GuardIntervention,
} from '../agent/taskGuard';

export type XRayTab = 'pair' | 'guard' | 'trace' | 'context';

interface AiXRayDrawerProps {
  open: boolean;
  onClose: () => void;
  isDarkTheme: boolean;
  paired: boolean;
  onTogglePaired: () => void;
  driving: boolean;
  activeStepLabel: string | null;
  onStopDriving: () => void;
  onRunDirectorPrompt: (prompt: string) => void;
  onRunMissionPreset: (preset: DirectorMissionPreset) => void;
  onTestCheaterCatch: () => void;
  guardHistory: GuardIntervention[];
  turns: TraceTurn[];
  onClearTurns: () => void;
  contextBreakdown: ContextWindowBreakdown;
  toolStats: ToolStatRow[];
  groundTruthSummary: string | null;
  docked?: boolean;
}

export function formatAiXRayLiveStatus(options: {
  driving: boolean;
  activeStepLabel: string | null;
  paired: boolean;
  guardCount: number;
}): string {
  if (options.driving) {
    return options.activeStepLabel || 'Driving live tools...';
  }
  if (options.paired) {
    return `5 hard cages active · ${options.guardCount} caught`;
  }
  return 'Disconnected (observe only)';
}

export function AiXRayDrawer({
  open,
  onClose,
  isDarkTheme,
  paired,
  onTogglePaired,
  driving,
  activeStepLabel,
  onStopDriving,
  onRunDirectorPrompt,
  onRunMissionPreset,
  onTestCheaterCatch,
  guardHistory,
  turns,
  onClearTurns,
  contextBreakdown,
  toolStats,
  groundTruthSummary,
  docked = false,
}: AiXRayDrawerProps) {
  const [tab, setTab] = useState<XRayTab>('pair');
  const [promptInput, setPromptInput] = useState('');
  const [expandedSpanId, setExpandedSpanId] = useState<string | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);

  const computedLiveStatus = formatAiXRayLiveStatus({
    driving,
    activeStepLabel,
    paired,
    guardCount: guardHistory.length,
  });
  const lastAnnouncedStatusRef = useRef<string>(computedLiveStatus);
  const [liveStatusText, setLiveStatusText] = useState<string>(computedLiveStatus);

  useEffect(() => {
    if (computedLiveStatus !== lastAnnouncedStatusRef.current) {
      lastAnnouncedStatusRef.current = computedLiveStatus;
      setLiveStatusText(computedLiveStatus);
    }
  }, [computedLiveStatus]);

  useDialogA11y({ open: open && !docked, onClose, containerRef: drawerRef });

  if (!open) return null;

  const latestTurn = turns[0] ?? null;

  const handleSubmitPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = promptInput.trim();
    if (!cleaned || driving || !paired) return;
    onRunDirectorPrompt(cleaned);
    setPromptInput('');
  };

  const handleExportTrace = () => {
    const payload = {
      schema: 'loom3d.pair_trace.v2',
      exportedAt: new Date().toISOString(),
      hardRestrictions: HARD_RESTRICTION_SPECS,
      caughtInterventions: guardHistory,
      context: contextBreakdown,
      toolStats,
      turns,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `loom3d-xray-trace-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const panelBg = isDarkTheme
    ? 'bg-[#0B0E14] border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';
  const cardBg = isDarkTheme
    ? 'bg-[#141924] border-slate-800/90'
    : 'bg-slate-50 border-slate-200/90';
  const mutedText = isDarkTheme ? 'text-slate-400' : 'text-slate-500';

  return (
    <aside
      ref={drawerRef}
      tabIndex={docked ? undefined : -1}
      role={docked ? undefined : 'dialog'}
      aria-modal={docked ? undefined : 'true'}
      aria-labelledby="ai-xray-drawer-title"
      className={
        docked
          ? `h-full w-full md:w-[376px] xl:w-[392px] shrink-0 border-t md:border-t-0 md:border-l flex flex-col overflow-hidden ${panelBg}`
          : `fixed top-14 right-0 bottom-0 z-30 w-[392px] max-w-[94vw] border-l shadow-2xl flex flex-col ${panelBg}`
      }
    >
      {/* Header: Live Paired Status + Disconnect toggle */}
      <div
        className={`flex items-center justify-between gap-2 px-4 py-3 border-b shrink-0 ${
          isDarkTheme ? 'border-slate-800' : 'border-slate-200'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className={`w-2 h-2 rounded-full shrink-0 ${
              driving
                ? 'bg-sky-400 animate-pulse motion-reduce:animate-none'
                : paired
                  ? 'bg-emerald-400'
                  : 'bg-slate-500'
            }`}
          />
          <div className="min-w-0">
            <h2
              id="ai-xray-drawer-title"
              className="text-xs font-semibold tracking-tight truncate"
            >
              AI X-Ray · Live Pair &amp; Task Guard
            </h2>
            <StatusRegion
              variant="status"
              as="p"
              className={`text-[11px] font-mono-tabular truncate ${mutedText}`}
            >
              {liveStatusText}
            </StatusRegion>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <ToggleButton
            pressed={paired}
            onClick={onTogglePaired}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
              paired
                ? isDarkTheme
                  ? 'bg-emerald-500/15 text-emerald-300 border-2 border-emerald-500/70 hover:bg-emerald-500/25 underline underline-offset-2'
                  : 'bg-emerald-50 text-emerald-700 border-2 border-emerald-500 hover:bg-emerald-100 underline underline-offset-2'
                : isDarkTheme
                  ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                  : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
            }`}
          >
            {paired ? (
              <PlugZap className="w-3 h-3" aria-hidden="true" />
            ) : (
              <Plug className="w-3 h-3" aria-hidden="true" />
            )}
            <span>Live Pair</span>
            {paired && <span aria-hidden="true">✓</span>}
          </ToggleButton>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI X-Ray"
            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
              isDarkTheme
                ? 'text-slate-400 hover:text-white hover:bg-slate-800'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 4-Tab Segmented Switcher */}
      <Tabs value={tab} onValueChange={(next) => setTab(next as XRayTab)}>
      <TabList
        aria-label="AI X-Ray sections"
        className={`grid grid-cols-4 gap-1 p-2 border-b shrink-0 ${
          isDarkTheme ? 'border-slate-800 bg-[#0e121a]' : 'border-slate-200 bg-slate-50'
        }`}
      >
        {(
          [
            { id: 'pair', label: 'Direct', icon: Play },
            {
              id: 'guard',
              label: guardHistory.length > 0 ? `Guard (${guardHistory.length})` : 'Guard',
              icon: ShieldCheck,
            },
            { id: 'trace', label: `Trace (${turns.length})`, icon: Activity },
            { id: 'context', label: 'Cost', icon: Layers },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <Tab
              key={item.id}
              value={item.id}
              className={`inline-flex items-center justify-center gap-1 px-1.5 py-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap truncate ${
                active
                  ? isDarkTheme
                    ? 'bg-slate-100 text-slate-950 font-semibold'
                    : 'bg-slate-900 text-white font-semibold'
                  : isDarkTheme
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3 h-3 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Tab>
          );
        })}
      </TabList>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <TabPanel value="pair" className="space-y-4">
            {/* Natural-Language Live Director Prompt */}
            <form onSubmit={handleSubmitPrompt} className="space-y-2">
              <label
                htmlFor="ai-director-prompt"
                className={`block text-[11px] font-medium uppercase tracking-wider ${mutedText}`}
              >
                Direct the AI in Plain English
              </label>
              <div className="flex gap-1.5">
                <input
                  id="ai-director-prompt"
                  type="text"
                  value={promptInput}
                  onChange={(e) => setPromptInput(e.target.value)}
                  disabled={!paired || driving}
                  placeholder={
                    paired
                      ? 'e.g. Stage Recording Loft, 60fps rain & Shot Pack...'
                      : 'Reconnect Live Pair to drive studio tools...'
                  }
                  className={`flex-1 min-w-0 px-3 py-2 text-xs font-medium rounded-lg border border-border-control placeholder:font-normal placeholder:text-text-placeholder transition-colors ${
                    isDarkTheme
                      ? 'bg-[#141924] text-slate-100 focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400'
                      : 'bg-white text-slate-900 focus:border-slate-900 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-2 focus-visible:outline-blue-600'
                  } disabled:opacity-50`}
                />
                {driving ? (
                  <button
                    type="button"
                    onClick={onStopDriving}
                    aria-label="Stop driving"
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-rose-700 text-white hover:bg-rose-800 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!paired || !promptInput.trim()}
                    className={`inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed ${
                      isDarkTheme
                        ? 'bg-sky-400 text-slate-950 hover:bg-sky-300'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    <Send className="w-3 h-3" />
                    Drive
                  </button>
                )}
              </div>
            </form>

            {/* Compact Mechanical Task Guard Banner + 1-Click Faker Catch Test */}
            <div className={`p-3 rounded-lg border space-y-2 ${cardBg}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--color-status-healthy)] shrink-0" />
                  <span>Task Guard: Hard Cages On</span>
                </div>
                <button
                  type="button"
                  disabled={!paired || driving}
                  onClick={onTestCheaterCatch}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 ${
                    isDarkTheme
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-300 hover:bg-amber-500/25'
                      : 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                  }`}
                >
                  Test Catch a Faker
                </button>
              </div>
              <p className={`text-[11px] leading-snug ${mutedText}`}>
                Replaces wordy rulebooks with mechanical bounds: blocks fake scores, clamps brightness &lt;= 0.84 &amp; VACE 0.55–0.85, and forces unfinished agents back on task.
              </p>
            </div>

            {/* Latest Live Run Feed (including Caught & Corrected Faker Interventions right above the fold!) */}
            {latestTurn && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[11px] font-medium uppercase tracking-wider ${mutedText}`}
                  >
                    Latest Run
                  </span>
                  <span className={`text-[11px] font-mono-tabular ${mutedText}`}>
                    {latestTurn.spans.filter((s) => s.status === 'ok').length}/
                    {latestTurn.spans.length} tools · {Math.round(latestTurn.totalDurationMs)}ms
                  </span>
                </div>
                <div className={`p-3 rounded-lg border space-y-2 ${cardBg}`}>
                  <p className="text-xs font-medium leading-snug">
                    {latestTurn.prompt}
                  </p>

                  {latestTurn.interventions && latestTurn.interventions.length > 0 && (
                    <div
                      className={`p-2.5 rounded-lg border space-y-1.5 ${
                        isDarkTheme
                          ? 'bg-amber-500/10 border-amber-400/35 text-amber-200'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Caught {latestTurn.interventions.length} Cheat/Fake Attempt
                          {latestTurn.interventions.length === 1 ? '' : 's'} — Put Back on Task
                        </span>
                      </div>
                      {latestTurn.interventions.map((iv) => (
                        <div key={iv.id} className="text-[11px] leading-snug pl-5">
                          <span className="font-semibold">{iv.title}:</span>{' '}
                          {iv.correctionApplied}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {latestTurn.spans.map((span) => (
                      <div
                        key={span.id}
                        className={`flex items-start justify-between gap-2 text-[11px] px-2 py-1.5 rounded ${
                          isDarkTheme ? 'bg-[#0d111a]' : 'bg-white border border-slate-200/70'
                        }`}
                      >
                        <div className="flex items-start gap-1.5 min-w-0">
                          {span.status === 'running' ? (
                            <Loader2
                              aria-hidden="true"
                              className="w-3.5 h-3.5 text-[var(--color-accent-sky)] animate-spin motion-reduce:animate-none shrink-0 mt-0.5"
                            />
                          ) : span.status === 'error' ? (
                            <AlertCircle className="w-3.5 h-3.5 text-[var(--color-status-danger)] shrink-0 mt-0.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-status-healthy)] shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <div className="font-mono-tabular font-medium truncate">
                              {span.tool}
                            </div>
                            <div className={`text-[10px] truncate ${mutedText}`}>
                              {span.resultSummary}
                            </div>
                          </div>
                        </div>
                        <span className={`font-mono-tabular text-[10px] shrink-0 ${mutedText}`}>
                          {Math.round(span.durationMs)}ms
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Instant Zero-Token Live Director Missions */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span
                  className={`text-[11px] font-medium uppercase tracking-wider ${mutedText}`}
                >
                  1-Click Live Missions
                </span>
                <span className={`text-[10px] font-mono-tabular ${mutedText}`}>
                  Watch AI drive 3D stage
                </span>
              </div>
              <div className="space-y-2">
                {DIRECTOR_MISSION_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!paired || driving}
                    onClick={() => onRunMissionPreset(preset)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${cardBg} ${
                      isDarkTheme
                        ? 'hover:border-sky-400/60 hover:bg-[#1a2232]'
                        : 'hover:border-slate-400 hover:bg-slate-100/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{preset.title}</span>
                      <span
                        className={`text-[10px] font-mono-tabular shrink-0 ${mutedText}`}
                      >
                        {preset.badge}
                      </span>
                    </div>
                    <p className={`mt-1 text-[11px] leading-snug ${mutedText}`}>
                      {preset.description}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* Live Ground-Truth Pulse */}
            {groundTruthSummary && (
              <div className={`p-3 rounded-lg border ${cardBg}`}>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                  <Cpu className="w-3.5 h-3.5 text-[var(--color-status-healthy)] shrink-0" />
                  Live 3D Ground-Truth Receipt
                </div>
                <p className={`mt-1 text-[11px] font-mono-tabular leading-relaxed ${mutedText}`}>
                  {groundTruthSummary}
                </p>
              </div>
            )}
        </TabPanel>

        <TabPanel value="guard" className="space-y-3">
            <div className={`p-3 rounded-lg border space-y-2 ${cardBg}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold">
                  5 Hard Restrictions (Not Optional Rules)
                </div>
                <button
                  type="button"
                  disabled={!paired || driving}
                  onClick={() => {
                    setTab('pair');
                    onTestCheaterCatch();
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 ${
                    isDarkTheme
                      ? 'bg-amber-500/15 border-amber-400/40 text-amber-300 hover:bg-amber-500/25'
                      : 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                  }`}
                >
                  Simulate Rogue Agent
                </button>
              </div>
              <div className="space-y-1.5 pt-1">
                {HARD_RESTRICTION_SPECS.map((spec) => (
                  <div
                    key={spec.id}
                    className={`p-2 rounded border text-[11px] ${
                      isDarkTheme
                        ? 'bg-[#0d111a] border-slate-800'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="w-3 h-3 text-[var(--color-status-healthy)] shrink-0" />
                      <span>{spec.label}</span>
                    </div>
                    <p className={`mt-0.5 pl-4.5 leading-snug ${mutedText}`}>
                      {spec.ruleSummary}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Caught Cheaters &amp; Auto-Corrections</span>
                <span className={`font-mono-tabular text-[11px] ${mutedText}`}>
                  {guardHistory.length} intercepted
                </span>
              </div>

              {guardHistory.length === 0 ? (
                <div className={`p-4 rounded-lg border text-center space-y-1 ${cardBg}`}>
                  <ShieldCheck className="w-5 h-5 mx-auto text-[var(--color-status-healthy)]" />
                  <p className="text-xs font-medium">Zero violations so far</p>
                  <p className={`text-[11px] ${mutedText}`}>
                    Click &ldquo;Simulate Rogue Agent&rdquo; above to watch Task Guard catch a lazy/cheating agent and force it to finish the real job.
                  </p>
                </div>
              ) : (
                guardHistory.map((iv) => (
                  <div
                    key={iv.id}
                    className={`p-3 rounded-lg border space-y-1 text-[11px] ${cardBg}`}
                  >
                    <div className="font-semibold flex items-center gap-1.5 text-[var(--color-accent-primary)]">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span>{iv.title}</span>
                    </div>
                    <p className={mutedText}>{iv.caughtDetail}</p>
                    <p className="font-medium text-[var(--color-status-healthy)]">
                      Fixed: {iv.correctionApplied}
                    </p>
                  </div>
                ))
              )}
            </div>
        </TabPanel>

        <TabPanel value="trace" className="space-y-3">
            <div className="flex items-center justify-between">
              <span className={`text-[11px] font-medium uppercase tracking-wider ${mutedText}`}>
                Turn &amp; Tool Waterfall
              </span>
              {turns.length > 0 && (
                <CompactPillButton
                  onClick={onClearTurns}
                  className={`text-[11px] rounded hover:underline ${mutedText}`}
                >
                  <Trash2 className="w-3 h-3" />
                  Clear
                </CompactPillButton>
              )}
            </div>

            {turns.length === 0 ? (
              <div className={`p-5 rounded-lg border text-center space-y-1.5 ${cardBg}`}>
                <Clock className={`w-5 h-5 mx-auto ${mutedText}`} />
                <p className="text-xs font-medium">No trace spans yet</p>
                <p className={`text-[11px] ${mutedText}`}>
                  Run a Live Mission, drive a prompt, or test Task Guard to inspect the execution waterfall.
                </p>
              </div>
            ) : (
              turns.map((turn) => {
                const maxMs = Math.max(1, turn.totalDurationMs);
                return (
                  <div key={turn.id} className={`p-3 rounded-lg border space-y-2.5 ${cardBg}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold leading-snug">
                          {turn.prompt}
                        </p>
                        <p className={`text-[10px] font-mono-tabular mt-0.5 ${mutedText}`}>
                          {turn.source === 'director_ai'
                            ? 'Gemini Live Driver'
                            : turn.source === 'mission_preset'
                              ? 'Local Mission (0 tok)'
                              : 'Studio Action'}{' '}
                          · {turn.spans.length} span{turn.spans.length === 1 ? '' : 's'} ·{' '}
                          {Math.round(turn.totalDurationMs)}ms
                          {turn.interventions && turn.interventions.length > 0
                            ? ` · ${turn.interventions.length} caught`
                            : ''}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-mono-tabular shrink-0 ${
                          turn.status === 'ok'
                            ? 'text-[var(--color-status-healthy)]'
                            : turn.status === 'running'
                              ? 'text-[var(--color-accent-sky)]'
                              : 'text-[var(--color-status-danger)]'
                        }`}
                      >
                        {turn.status.toUpperCase()}
                      </span>
                    </div>

                    {/* Waterfall bars */}
                    <div className="space-y-1.5">
                      {turn.spans.map((span) => {
                        const leftPct = Math.min(92, (span.startOffsetMs / maxMs) * 100);
                        const widthPct = Math.max(
                          6,
                          Math.min(100 - leftPct, (Math.max(8, span.durationMs) / maxMs) * 100)
                        );
                        const isExpanded = expandedSpanId === span.id;
                        const spanPanelId = `xray-span-detail-${span.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
                        return (
                          <div key={span.id} className="space-y-1">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-controls={isExpanded ? spanPanelId : undefined}
                              onClick={() =>
                                setExpandedSpanId(isExpanded ? null : span.id)
                              }
                              className={`w-full text-left cursor-pointer group rounded-sm studio-focus-ring ${
                                isExpanded ? 'border-l-2 border-[var(--color-accent-sky)] pl-1.5' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                                <span className="inline-flex items-center gap-1 truncate group-hover:text-[var(--color-accent-sky)] transition-colors">
                                  <span aria-hidden="true" className="shrink-0">
                                    {isExpanded ? '▾' : '▸'}
                                  </span>
                                  <span className="truncate">{span.tool}</span>
                                </span>
                                <span className={mutedText}>
                                  {Math.round(span.durationMs)}ms
                                </span>
                              </div>
                              <div
                                className={`mt-0.5 h-2 w-full rounded-sm overflow-hidden relative ${
                                  isDarkTheme ? 'bg-slate-800' : 'bg-slate-200'
                                }`}
                              >
                                <div
                                  style={{
                                    left: `${leftPct}%`,
                                    width: `${widthPct}%`,
                                  }}
                                  className={`absolute top-0 bottom-0 rounded-sm ${
                                    span.status === 'error'
                                      ? 'bg-rose-500'
                                      : span.status === 'running'
                                        ? 'bg-sky-400'
                                        : 'bg-emerald-400'
                                  }`}
                                />
                              </div>
                            </button>

                            {isExpanded && (
                              <div
                                id={spanPanelId}
                                className={`p-2 rounded text-[10px] font-mono-tabular space-y-1 ${
                                  isDarkTheme ? 'bg-[#0b101b]' : 'bg-white border border-slate-200'
                                }`}
                              >
                                <div>
                                  <span className={mutedText}>args: </span>
                                  <span>{span.argsSummary}</span>
                                </div>
                                <div>
                                  <span className={mutedText}>out: </span>
                                  <span>{span.resultSummary}</span>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
        </TabPanel>

        <TabPanel value="context" className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <div className={`p-2.5 rounded-lg border ${cardBg}`}>
                <div className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
                  Context
                </div>
                <div className="mt-0.5 text-sm font-mono-tabular font-semibold">
                  {contextBreakdown.totalTokens.toLocaleString()}
                </div>
                <div className={`text-[10px] font-mono-tabular ${mutedText}`}>
                  {contextBreakdown.utilizationPct}% of 32k
                </div>
              </div>
              <div className={`p-2.5 rounded-lg border ${cardBg}`}>
                <div className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
                  Cached
                </div>
                <div className="mt-0.5 text-sm font-mono-tabular font-semibold text-[var(--color-status-healthy)]">
                  {contextBreakdown.cachedTokens.toLocaleString()}
                </div>
                <div className={`text-[10px] font-mono-tabular ${mutedText}`}>
                  saved tokens
                </div>
              </div>
              <div className={`p-2.5 rounded-lg border ${cardBg}`}>
                <div className={`text-[10px] uppercase tracking-wider ${mutedText}`}>
                  Est. Cost
                </div>
                <div className="mt-0.5 text-sm font-mono-tabular font-semibold">
                  ${contextBreakdown.estimatedCostUsd.toFixed(4)}
                </div>
                <div className={`text-[10px] font-mono-tabular ${mutedText}`}>
                  Wire DSL mode
                </div>
              </div>
            </div>

            <div className={`p-3 rounded-lg border space-y-2.5 ${cardBg}`}>
              <div className="flex items-center justify-between text-[11px] font-semibold">
                <span>What Fills the Model Window</span>
                <span className={`font-mono-tabular ${mutedText}`}>
                  {contextBreakdown.totalTokens.toLocaleString()} tok
                </span>
              </div>
              <div
                className={`h-3 w-full rounded-md overflow-hidden flex ${
                  isDarkTheme ? 'bg-slate-800' : 'bg-slate-200'
                }`}
              >
                {contextBreakdown.buckets.map((bucket) =>
                  bucket.tokens > 0 ? (
                    <div
                      key={bucket.id}
                      style={{ width: `${Math.max(3, bucket.pct)}%` }}
                      title={`${bucket.label}: ${bucket.tokens} tokens (${bucket.pct}%)`}
                      className={`${bucket.colorClass} h-full`}
                    />
                  ) : null
                )}
              </div>
              <div className="grid grid-cols-1 gap-1.5 pt-1">
                {contextBreakdown.buckets.map((bucket) => (
                  <div
                    key={bucket.id}
                    className="flex items-center justify-between text-[11px]"
                  >
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-xs ${bucket.colorClass}`} />
                      <span>{bucket.label}</span>
                    </div>
                    <span className={`font-mono-tabular ${mutedText}`}>
                      {bucket.tokens.toLocaleString()} ({bucket.pct}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className={`p-3 rounded-lg border space-y-2 ${cardBg}`}>
              <div className="text-[11px] font-semibold">
                Tool Frequency &amp; Latency
              </div>
              {toolStats.length === 0 ? (
                <p className={`text-[11px] ${mutedText}`}>
                  No tools executed yet in this session.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {toolStats.map((row) => (
                    <div
                      key={row.tool}
                      className="flex items-center justify-between text-[11px] font-mono-tabular"
                    >
                      <span className="truncate pr-2">{row.tool}</span>
                      <span className={`shrink-0 ${mutedText}`}>
                        {row.calls}× · avg {row.avgMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleExportTrace}
              className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                isDarkTheme
                  ? 'bg-slate-800 border-slate-700 text-slate-100 hover:bg-slate-700'
                  : 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              Export Session Trace (.JSON)
            </button>
        </TabPanel>
      </div>
      </Tabs>
    </aside>
  );
}
