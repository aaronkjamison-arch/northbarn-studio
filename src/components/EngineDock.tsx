import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { Tab, TabList, TabPanel, Tabs } from './ui/Tabs';
import { ToggleButton } from './ui/ToggleButton';
import { StatusRegion } from './ui/StatusRegion';
import type { EcsPlayabilityAudit } from '../ecs-engine/ecsSim';
import {
  ECS_GAME_CARTRIDGES,
  computeEcsTokenEconomy,
  encodeEcsWire,
  parseEcsWireStrict,
  type EcsCameraRig,
  type EcsEffectKind,
  type EcsGameGenome,
  type EcsTriggerKind,
  type EcsWireValidationError,
} from '../ecs-engine/ecsWire';
import type {
  AiTrainingResult,
  AntiCheatRulesConfig,
  TrainedAiPolicy,
} from '../physics-engine/aiTrainer';
import type { AutoTuneReport } from '../physics-engine/physicsEngine';
import {
  GAME_TEMPLATES,
  computeGameTokenEconomy,
  encodeSpgWire,
  parseSpgWireStrict,
  type ArenaPropKind,
  type PhysicsGameGenome,
  type SpgWireValidationError,
} from '../physics-engine/spgWire';
import {
  AGE_COACHING_TIERS,
  HBHL_CLUBS,
  SIGNATURE_HBHL_PLAYS,
  encodePlayWire,
  type AgeCoachingTierId,
  type HbhlClubBlueprint,
  type HbhlPlay,
} from '../physics-engine/hbhlData';
import type {
  AiGroundTruthPacket,
  ForkedFutureBranch,
  ParallelForkReport,
  TimelineMeta,
} from '../physics-engine/timeTravelRuntime';
import type {
  CustomHeroMountScope,
  EngineCameraMode,
} from './PhysicsEngineViewport';

export type EngineDockTab =
  | 'play'
  | 'academy'
  | 'physics'
  | 'trainer'
  | 'synthesize';

export type PhysicsSubTab = 'dials' | 'timetravel';
export type EngineRuntimeMode = 'ecs' | 'hbhl';

interface EngineDockProps {
  activeTab: EngineDockTab;
  onSelectTab?: (tab: EngineDockTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  engineMode: EngineRuntimeMode;
  onChangeEngineMode: (mode: EngineRuntimeMode) => void;
  ecsGenome: EcsGameGenome;
  onReplaceEcsGenome: (next: EcsGameGenome) => void;
  onPatchEcsGenome: (updater: (prev: EcsGameGenome) => EcsGameGenome) => void;
  ecsCameraOverride: EcsCameraRig | null;
  onChangeEcsCameraOverride: (rig: EcsCameraRig | null) => void;
  ecsAudit: EcsPlayabilityAudit | null;
  onRunEcsAudit: () => void;
  onResetEcsGame: () => void;
  onSynthesizeEcs: (
    prompt: string,
    mode: 'generate' | 'mutate'
  ) => Promise<void>;
  ecsSynthesizing: boolean;
  ecsSynthError: string | null;
  lastEcsSynthMeta: { latencyMs: number; outputTokens: number } | null;
  genome: PhysicsGameGenome;
  onReplaceGenome: (next: PhysicsGameGenome) => void;
  onPatchGenome: (updater: (prev: PhysicsGameGenome) => PhysicsGameGenome) => void;
  cameraMode: EngineCameraMode;
  onChangeCameraMode: (mode: EngineCameraMode) => void;
  timeScale: number;
  onChangeTimeScale: (scale: number) => void;
  showVectors: boolean;
  onToggleVectors: () => void;
  aiDemoMode: boolean;
  onToggleAiDemo: () => void;
  onAutoTune: () => void;
  lastTuneReport: AutoTuneReport | null;
  onSynthesizeGame: (prompt: string, mode: 'generate' | 'mutate') => Promise<void>;
  synthesizing: boolean;
  synthError: string | null;
  lastSynthMeta: { latencyMs: number; outputTokens: number } | null;
  antiCheatRules: AntiCheatRulesConfig;
  onChangeAntiCheatRules: (next: AntiCheatRulesConfig) => void;
  activePolicy: TrainedAiPolicy;
  lastTrainResult: AiTrainingResult | null;
  onRunTrainer: () => void;
  customHeroScope: CustomHeroMountScope;
  customHeroName: string;
  onCycleCustomHeroScope: () => void;
  worldMounted: boolean;
  worldName: string;
  onToggleMountWorld: () => void;
  onResetMatch: () => void;
  ageTierId: AgeCoachingTierId;
  onSelectAgeTier: (tierId: AgeCoachingTierId) => void;
  activeClub: HbhlClubBlueprint;
  onSelectClub: (club: HbhlClubBlueprint) => void;
  activePlay: HbhlPlay;
  onSelectPlay: (play: HbhlPlay) => void;
  showPlaybookOverlay: boolean;
  onTogglePlaybookOverlay: () => void;
  mirrorPlayY: boolean;
  onToggleMirrorPlayY: () => void;
  physicsSubTab: PhysicsSubTab;
  onChangePhysicsSubTab: (sub: PhysicsSubTab) => void;
  timelineMeta: TimelineMeta;
  forkReport: ParallelForkReport | null;
  selectedForkId: string | null;
  groundTruthPacket: AiGroundTruthPacket | null;
  adoptedBranchBanner: string | null;
  onCaptureLiveBurst: () => void;
  onScrubFrame: (index: number) => void;
  onForkFutures: () => void;
  onSelectForkBranch: (branchId: string) => void;
  onAdoptForkBranch: (branch: ForkedFutureBranch) => void;
  onResumeFromFrame: () => void;
  onAiMutateFromTelemetry: () => void;
}

const ECS_SYNTH_EXAMPLES = [
  '6DoF starfighter dogfight in an asteroid nebula against sniper beam turrets',
  'Floating crystal sky-island 3D platformer with low gravity, sun shards, and summit warp gate',
  'Twin-stick mech dungeon crawler with chaser golems, phase kiter wisps, and healing cells',
  'Supersonic desert canyon hover-skimmer trench raid threading solar prisms',
];

const SYNTH_EXAMPLES = [
  'Low-gravity cyber hockey with pinball bumpers and 160 km/h slapshots',
  'Heavy mech sumo brawl on Mars with twin spinning sweepers and ramps',
  'Arcade rover soccer with oversized bouncy ball and turbo boost strips',
  'Zero-G thruster orb heist in an orbital neon arena',
];

export type ClipboardCopyResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Awaits navigator.clipboard.writeText and reports unavailable/rejected writes cleanly.
 */
export async function copyTextToClipboard(
  text: string,
  clipboardOverride?: { writeText?: (value: string) => Promise<void> } | null
): Promise<ClipboardCopyResult> {
  const clipboard =
    clipboardOverride !== undefined
      ? clipboardOverride
      : typeof navigator !== 'undefined'
        ? navigator.clipboard
        : undefined;
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    return {
      ok: false,
      error: 'Clipboard API is unavailable in this browser context.',
    };
  }
  try {
    await clipboard.writeText(text);
    return { ok: true };
  } catch (err) {
    const detail =
      err instanceof Error && err.message.trim().length > 0
        ? err.message
        : 'Clipboard write was rejected.';
    return { ok: false, error: detail };
  }
}

export function EngineDock({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapsed,
  engineMode,
  onChangeEngineMode,
  ecsGenome,
  onReplaceEcsGenome,
  onPatchEcsGenome,
  ecsCameraOverride,
  onChangeEcsCameraOverride,
  ecsAudit,
  onRunEcsAudit,
  onResetEcsGame,
  onSynthesizeEcs,
  ecsSynthesizing,
  ecsSynthError,
  lastEcsSynthMeta,
  genome,
  onReplaceGenome,
  onPatchGenome,
  cameraMode,
  onChangeCameraMode,
  timeScale,
  onChangeTimeScale,
  showVectors,
  onToggleVectors,
  aiDemoMode,
  onToggleAiDemo,
  onAutoTune,
  lastTuneReport,
  onSynthesizeGame,
  synthesizing,
  synthError,
  lastSynthMeta,
  antiCheatRules,
  onChangeAntiCheatRules,
  activePolicy,
  lastTrainResult,
  onRunTrainer,
  customHeroScope,
  customHeroName,
  onCycleCustomHeroScope,
  worldMounted,
  worldName,
  onToggleMountWorld,
  onResetMatch,
  ageTierId,
  onSelectAgeTier,
  activeClub,
  onSelectClub,
  activePlay,
  onSelectPlay,
  showPlaybookOverlay,
  onTogglePlaybookOverlay,
  mirrorPlayY,
  onToggleMirrorPlayY,
  physicsSubTab,
  onChangePhysicsSubTab,
  timelineMeta,
  forkReport,
  selectedForkId,
  groundTruthPacket,
  adoptedBranchBanner,
  onCaptureLiveBurst,
  onScrubFrame,
  onForkFutures,
  onSelectForkBranch,
  onAdoptForkBranch,
  onResumeFromFrame,
  onAiMutateFromTelemetry,
}: EngineDockProps) {
  const [prompt, setPrompt] = useState('');
  const [synthMode, setSynthMode] = useState<'generate' | 'mutate'>('generate');
  const [wireDraft, setWireDraft] = useState(() => encodeSpgWire(genome));
  const [ecsWireDraft, setEcsWireDraft] = useState(() =>
    encodeEcsWire(ecsGenome)
  );
  const [wireCopied, setWireCopied] = useState(false);
  const [showSpgSource, setShowSpgSource] = useState(false);
  const [showEcsSource, setShowEcsSource] = useState(false);
  const [playWireCopied, setPlayWireCopied] = useState(false);
  const [showBusJson, setShowBusJson] = useState(false);
  const [busCopied, setBusCopied] = useState(false);
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const [ecsCompileErrors, setEcsCompileErrors] = useState<EcsWireValidationError[]>([]);
  const [spgCompileErrors, setSpgCompileErrors] = useState<SpgWireValidationError[]>([]);

  const handleVerifiedCopy = async (
    text: string,
    label: string,
    setCopiedFlag: (value: boolean) => void
  ) => {
    const result = await copyTextToClipboard(text);
    if (!result.ok) {
      setCopiedFlag(false);
      setClipboardError(`Could not copy ${label}: ${result.error}`);
      return;
    }
    setClipboardError(null);
    setCopiedFlag(true);
    setTimeout(() => setCopiedFlag(false), 1400);
  };

  // Quick live WHEN -> DO rule composer state
  const [newRuleTrigger, setNewRuleTrigger] =
    useState<EcsTriggerKind>('ON_COLLIDE');
  const [newRuleSubject, setNewRuleSubject] = useState<string>('player');
  const [newRuleTarget, setNewRuleTarget] = useState<string>('pickup');
  const [newRuleEffect, setNewRuleEffect] = useState<EcsEffectKind>('SCORE');
  const [newRuleAmount, setNewRuleAmount] = useState<number>(50);

  const selectedForkBranch = useMemo(() => {
    if (!forkReport) return null;
    const id = selectedForkId ?? forkReport.recommendedId;
    return forkReport.branches.find((b) => b.id === id) ?? forkReport.branches[0] ?? null;
  }, [forkReport, selectedForkId]);

  const encodedWire = useMemo(() => encodeSpgWire(genome), [genome]);
  const economy = useMemo(() => computeGameTokenEconomy(genome), [genome]);
  const encodedEcs = useMemo(() => encodeEcsWire(ecsGenome), [ecsGenome]);
  const ecsEconomy = useMemo(
    () => computeEcsTokenEconomy(ecsGenome),
    [ecsGenome]
  );
  const encodedPlayWire = useMemo(() => encodePlayWire(activePlay), [activePlay]);
  const currentTier = AGE_COACHING_TIERS[ageTierId];
  const ecsPlayerArch = useMemo(
    () => ecsGenome.archetypes.find((a) => a.team === 'player') ?? ecsGenome.archetypes[0],
    [ecsGenome]
  );

  useEffect(() => {
    setWireDraft(encodedWire);
    setSpgCompileErrors([]);
  }, [encodedWire]);

  useEffect(() => {
    setEcsWireDraft(encodedEcs);
    setEcsCompileErrors([]);
  }, [encodedEcs]);

  const handleSpawnProp = (kind: ArenaPropKind) => {
    onPatchGenome((prev) => {
      const idx = prev.props.length + 1;
      const spreadX = (Math.sin(idx * 2.3) * prev.arena.length) * 0.24;
      const spreadZ = (Math.cos(idx * 1.9) * prev.arena.width) * 0.26;
      return {
        ...prev,
        props: [
          ...prev.props.slice(0, 11),
          {
            id: `${kind}_${idx}`,
            kind,
            x: Number(spreadX.toFixed(1)),
            z: Number(spreadZ.toFixed(1)),
            radius: kind === 'spinner' ? 6.4 : kind === 'ramp' ? 2.6 : 1.5,
            height: kind === 'boost_pad' ? 0.12 : kind === 'ramp' ? 1.0 : 1.3,
            angle: 0,
            strength: kind === 'boost_pad' ? 17 : kind === 'ramp' ? 11 : 1.35,
          },
        ],
      };
    });
  };

  const sidebarTabs: { id: EngineDockTab; label: string }[] = [
    { id: 'play', label: 'Games' },
    { id: 'academy', label: 'Academy' },
    { id: 'physics', label: 'Physics Lab' },
    { id: 'trainer', label: 'AI Trainer' },
    { id: 'synthesize', label: 'Synthesize' },
  ];

  if (collapsed) {
    return (
      <aside
        aria-label="Physics Game Engine Controls (Collapsed)"
        className="w-full h-11 md:w-12 md:h-full border-t md:border-t-0 md:border-r border-slate-800 bg-[#121722] text-slate-100 flex md:flex-col items-center justify-between md:justify-start px-3 md:px-0 md:py-3 gap-2 shrink-0"
      >
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={false}
          aria-label="Show Engine Controls [H]"
          title="Expand Engine Controls Sidebar [H]"
          className="flex items-center gap-1.5 px-2.5 py-1.5 md:p-2 rounded-lg text-xs font-medium bg-[#1a2232] border border-slate-700 text-slate-200 hover:text-white hover:bg-[#232d42] cursor-pointer whitespace-nowrap"
        >
          <ChevronRight className="w-4 h-4" />
          <span className="md:hidden">Show Engine Controls [H]</span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Physics Game Engine Controls"
      className="w-full md:w-[396px] xl:w-[424px] h-[45vh] md:h-full border-t md:border-t-0 md:border-r border-slate-800 bg-[#121722] text-slate-100 flex flex-col overflow-hidden shrink-0"
    >
      {/* Sidebar Header */}
      <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-semibold tracking-tight truncate">
          Game Engine Controls
        </span>
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={true}
          aria-label="Hide Engine Controls [H]"
          title="Collapse Sidebar [H]"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-[#1a2232] border border-slate-700 text-slate-200 hover:text-white hover:bg-[#232d42] cursor-pointer whitespace-nowrap"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Hide [H]</span>
        </button>
      </div>

      {/* Sidebar Section Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(next) => onSelectTab?.(next as EngineDockTab)}
      >
      {onSelectTab && (
        <TabList
          aria-label="Game engine inspector sections"
          className="px-3 py-2 border-b border-slate-800/90 flex flex-wrap gap-1 shrink-0"
        >
          {sidebarTabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <Tab
                key={t.id}
                value={t.id}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-100 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {t.label}
              </Tab>
            );
          })}
        </TabList>
      )}

      <StatusRegion
        variant="alert"
        collapseWhenEmpty
        data-testid="engine-dock-clipboard-alert"
        className={
          clipboardError
            ? 'px-4 py-2 border-b border-rose-500/40 bg-rose-950/40 text-xs text-rose-200 shrink-0'
            : 'shrink-0'
        }
      >
        {clipboardError}
      </StatusRegion>

      {/* Scrollable Sidebar Controls Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        {/* TAB 1: PLAY & GAME CARTRIDGES (UNIVERSAL ECS + HBHL ARENAS) */}
        <TabPanel value="play" className="flex flex-col gap-3">
              {/* Runtime Mode Switcher: Universal Composable ECS vs. HBHL & Sports Arenas */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div
                  role="group"
                  aria-label="Game engine runtime architecture"
                  className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-800"
                >
                  <button
                    type="button"
                    onClick={() => onChangeEngineMode('ecs')}
                    aria-pressed={engineMode === 'ecs'}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      engineMode === 'ecs'
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Universal ECS (Any Genre)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeEngineMode('hbhl')}
                    aria-pressed={engineMode === 'hbhl'}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      engineMode === 'hbhl'
                        ? 'bg-emerald-400 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    HBHL &amp; Sports Arenas
                  </button>
                </div>

                {engineMode === 'ecs' && ecsAudit && (
                  <div className="flex items-center gap-2 text-[11px] font-mono-tabular text-slate-300">
                    <span
                      className={
                        ecsAudit.status === 'PASS'
                          ? 'text-emerald-400 font-semibold'
                          : 'text-amber-300 font-semibold'
                      }
                    >
                      3s Sensor {ecsAudit.status}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{ecsAudit.entityCount} Entities</span>
                    <span aria-hidden="true">·</span>
                    <span>{ecsGenome.rules.filter((r) => r.enabled).length} Graph Rules</span>
                  </div>
                )}
              </div>

              {engineMode === 'ecs' ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      role="group"
                      aria-label="ECS game cartridges"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {ECS_GAME_CARTRIDGES.map((cart) => {
                        const active = ecsGenome.id === cart.id;
                        return (
                          <ToggleButton
                            key={cart.id}
                            pressed={active}
                            onClick={() => {
                              onChangeEcsCameraOverride(null);
                              onReplaceEcsGenome(structuredClone(cart));
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
                              active
                                ? 'bg-sky-500 text-slate-950 font-semibold border-2 border-sky-300 underline underline-offset-2'
                                : 'bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white border border-transparent'
                            }`}
                          >
                            {active && <span aria-hidden="true">✓ </span>}
                            {cart.name}
                          </ToggleButton>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={onCycleCustomHeroScope}
                        aria-pressed={customHeroScope !== 'off'}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                          customHeroScope !== 'off'
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                            : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
                        }`}
                        title="Mount your Sculpt mesh or imported Blender .GLB onto the ECS player entity"
                      >
                        {customHeroScope !== 'off'
                          ? `Player Mesh: ${customHeroName}`
                          : `Mount Sculpt: ${customHeroName}`}
                      </button>
                      <button
                        type="button"
                        onClick={onToggleAiDemo}
                        aria-pressed={aiDemoMode}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                          aiDemoMode
                            ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                            : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
                        }`}
                      >
                        AI Pilot: {aiDemoMode ? 'On' : 'Off'}
                      </button>
                      <button
                        type="button"
                        onClick={onResetEcsGame}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        Reset Run
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800 text-xs">
                    <p className="text-slate-300 max-w-xl">
                      <strong className="text-sky-300">{ecsGenome.genre}:</strong>{' '}
                      {ecsGenome.pitch}
                    </p>
                    <div
                      role="group"
                      aria-label="ECS camera rig"
                      className="flex items-center gap-1.5"
                    >
                      <span className="text-slate-400 mr-1">Camera Rig:</span>
                      {(
                        [
                          ['flight_6dof', '6DoF'],
                          ['chase_3d', 'Chase'],
                          ['side_platform', 'Side'],
                          ['top_tactical', 'Tactical'],
                        ] as [EcsCameraRig, string][]
                      ).map(([rig, label]) => {
                        const activeRig =
                          ecsCameraOverride ?? ecsGenome.world.cameraRig;
                        const active = activeRig === rig;
                        return (
                          <ToggleButton
                            key={rig}
                            pressed={active}
                            onClick={() => onChangeEcsCameraOverride(rig)}
                            className={`px-2 py-1 rounded-md text-xs cursor-pointer whitespace-nowrap studio-focus-ring ${
                              active
                                ? 'bg-white text-slate-950 font-semibold border-2 border-sky-400 underline underline-offset-2'
                                : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-transparent'
                            }`}
                          >
                            {active && <span aria-hidden="true">✓ </span>}
                            {label}
                          </ToggleButton>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      role="group"
                      aria-label="Physics game templates"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {GAME_TEMPLATES.map((tmpl) => {
                        const active = genome.id === tmpl.id;
                        return (
                          <ToggleButton
                            key={tmpl.id}
                            pressed={active}
                            onClick={() => onReplaceGenome(structuredClone(tmpl))}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer studio-focus-ring ${
                              active
                                ? 'bg-emerald-400 text-slate-950 font-semibold border-2 border-emerald-200 underline underline-offset-2'
                                : 'bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white border border-transparent'
                            }`}
                          >
                            {active && <span aria-hidden="true">✓ </span>}
                            {tmpl.name}
                          </ToggleButton>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={onCycleCustomHeroScope}
                        aria-pressed={customHeroScope !== 'off'}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          customHeroScope !== 'off'
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                            : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
                        }`}
                        title="Transfer your sculpted 3D asset from the Sculpt workspace onto your player or whole team"
                      >
                        {customHeroScope === 'off'
                          ? `Import Asset: ${customHeroName}`
                          : customHeroScope === 'player'
                            ? `Asset (Player): ${customHeroName}`
                            : `Asset (Team): ${customHeroName}`}
                      </button>
                      <button
                        type="button"
                        onClick={onToggleMountWorld}
                        aria-pressed={worldMounted}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          worldMounted
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                            : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white'
                        }`}
                        title="Transfer your 3D world from the Cinema workspace to surround this playable arena"
                      >
                        {worldMounted
                          ? `World Active: ${worldName}`
                          : `Import World: ${worldName}`}
                      </button>
                      <button
                        type="button"
                        onClick={onResetMatch}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                      >
                        Reset Match
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800 text-xs">
                    <p className="text-slate-300 max-w-xl">{genome.pitch}</p>
                    <div
                      role="group"
                      aria-label="Engine camera mode"
                      className="flex items-center gap-1.5"
                    >
                      <span className="text-slate-400 mr-1">Camera:</span>
                      {(['broadcast', 'follow', 'overhead'] as EngineCameraMode[]).map(
                        (mode) => {
                          const active = cameraMode === mode;
                          return (
                            <ToggleButton
                              key={mode}
                              pressed={active}
                              onClick={() => onChangeCameraMode(mode)}
                              className={`px-2.5 py-1 rounded-md capitalize cursor-pointer studio-focus-ring ${
                                active
                                  ? 'bg-white text-slate-950 font-semibold border-2 border-sky-400 underline underline-offset-2'
                                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-transparent'
                              }`}
                            >
                              {active && <span aria-hidden="true">✓ </span>}
                              {mode}
                            </ToggleButton>
                          );
                        }
                      )}
                    </div>
                  </div>
                </>
              )}
        </TabPanel>

          {/* TAB 2: AGE-BASED HOCKEY ACADEMY & HBHL PLAYBOOK LAB */}
          <TabPanel value="academy" className="flex flex-col gap-2.5">
              {/* Row 1: Age-Based Coaching Tier Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400 mr-1">
                    Age Tier:
                  </span>
                  {(Object.keys(AGE_COACHING_TIERS) as AgeCoachingTierId[]).map(
                    (tid) => {
                      const t = AGE_COACHING_TIERS[tid];
                      const active = ageTierId === tid;
                      return (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => onSelectAgeTier(tid)}
                          aria-pressed={active}
                          className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-400 text-slate-950 font-bold'
                              : 'bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white'
                          }`}
                        >
                          {t.label}{' '}
                          <span className={active ? 'text-slate-800' : 'text-slate-400'}>
                            ({t.ages.replace('Ages ', '')})
                          </span>
                        </button>
                      );
                    }
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onTogglePlaybookOverlay}
                    aria-pressed={showPlaybookOverlay}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                      showPlaybookOverlay
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    3D Playbook: {showPlaybookOverlay ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={onToggleMirrorPlayY}
                    aria-pressed={mirrorPlayY}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                      mirrorPlayY
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    Mirror Y
                  </button>
                </div>
              </div>

              <p className="text-xs text-slate-300">
                <strong className="text-emerald-300">{currentTier.focusTitle}:</strong>{' '}
                {currentTier.description}
              </p>

              {/* Row 2: 8 HBHL Parity Clubs */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
                    HBHL Clubs:
                  </span>
                  {HBHL_CLUBS.map((club) => {
                    const selected = activeClub.abbr === club.abbr;
                    return (
                      <button
                        key={club.abbr}
                        type="button"
                        onClick={() => onSelectClub(club)}
                        aria-pressed={selected}
                        className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-mono-tabular cursor-pointer border transition-colors ${
                          selected
                            ? 'bg-white text-slate-950 border-white font-bold'
                            : 'bg-slate-800/90 text-slate-200 border-slate-700 hover:bg-slate-700'
                        }`}
                        title={`${club.name} (${club.styleGroup})`}
                      >
                        <span
                          className="w-2 h-2 rounded-xs shrink-0"
                          style={{ backgroundColor: club.palette.primary }}
                        />
                        {club.abbr}
                      </button>
                    );
                  })}
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-300">
                  {activeClub.name} · {activeClub.forecheck} / {activeClub.dzone} · Whistle-Only
                </span>
              </div>

              {/* Row 3: HBHL 3D Playbook Selector + Play-Wire Copy */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-400 mr-1">
                    Playbook:
                  </span>
                  {SIGNATURE_HBHL_PLAYS.map((play) => {
                    const selected = activePlay.id === play.id;
                    return (
                      <button
                        key={play.id}
                        type="button"
                        onClick={() => onSelectPlay(play)}
                        aria-pressed={selected}
                        className={`px-2.5 py-1 rounded-md text-xs cursor-pointer transition-colors ${
                          selected
                            ? 'bg-sky-500 text-slate-950 font-semibold'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                        }`}
                      >
                        {play.name.split(' (')[0]}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    void handleVerifiedCopy(
                      encodedPlayWire,
                      'Play-Wire DSL',
                      setPlayWireCopied
                    );
                  }}
                  className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700 text-[11px] font-mono-tabular text-sky-300 hover:bg-slate-700 cursor-pointer"
                >
                  {playWireCopied ? 'Copied Play-Wire' : 'Copy Play-Wire DSL'}
                </button>
              </div>
          </TabPanel>

          {/* TAB 5: AI GAME SYNTHESIS (UNIVERSAL ECS-WIRE + HBHL SPG-WIRE) */}
          <TabPanel value="synthesize" className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-800">
                <div
                  role="group"
                  aria-label="Synthesis target architecture"
                  className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-800"
                >
                  <button
                    type="button"
                    onClick={() => onChangeEngineMode('ecs')}
                    aria-pressed={engineMode === 'ecs'}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                      engineMode === 'ecs'
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Universal ECS-Wire (Any Genre)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeEngineMode('hbhl')}
                    aria-pressed={engineMode === 'hbhl'}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                      engineMode === 'hbhl'
                        ? 'bg-emerald-400 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    HBHL / SPG-Wire Arena
                  </button>
                </div>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  {engineMode === 'ecs'
                    ? `${ecsEconomy.compressionRatio}× smaller than Godot/Unity scripts`
                    : `${economy.compressionRatio}× smaller than arena scripts`}
                </span>
              </div>

              {engineMode === 'ecs' ? (
                <>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (prompt.trim() && !ecsSynthesizing) {
                        onSynthesizeEcs(prompt.trim(), synthMode);
                      }
                    }}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="text"
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder="Describe ANY 3D game (space fighter, sky platformer, mech dungeon, hover racer)..."
                      aria-label="Describe universal 3D ECS game to synthesize"
                      className="flex-1 min-w-[260px] px-3 py-2 rounded-lg bg-slate-900 border border-border-control text-sm font-medium text-white placeholder:font-normal placeholder:text-text-placeholder focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400"
                    />
                    <div
                      role="group"
                      aria-label="ECS synthesis mode"
                      className="flex rounded-lg bg-slate-900 border border-slate-700 p-0.5"
                    >
                      <ToggleButton
                        pressed={synthMode === 'generate'}
                        onClick={() => setSynthMode('generate')}
                        className={`px-2.5 py-1 text-xs rounded-md cursor-pointer studio-focus-ring ${
                          synthMode === 'generate'
                            ? 'bg-slate-700 text-white font-medium underline underline-offset-2'
                            : 'text-slate-400'
                        }`}
                      >
                        {synthMode === 'generate' && (
                          <span aria-hidden="true">✓ </span>
                        )}
                        New Genre
                      </ToggleButton>
                      <ToggleButton
                        pressed={synthMode === 'mutate'}
                        onClick={() => setSynthMode('mutate')}
                        className={`px-2.5 py-1 text-xs rounded-md cursor-pointer studio-focus-ring ${
                          synthMode === 'mutate'
                            ? 'bg-slate-700 text-white font-medium underline underline-offset-2'
                            : 'text-slate-400'
                        }`}
                      >
                        {synthMode === 'mutate' && (
                          <span aria-hidden="true">✓ </span>
                        )}
                        Evolve Graph
                      </ToggleButton>
                    </div>
                    <button
                      type="submit"
                      disabled={ecsSynthesizing || !prompt.trim()}
                      className="px-4 py-2 rounded-lg bg-sky-500 text-slate-950 text-xs font-bold hover:bg-sky-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      {ecsSynthesizing ? 'Synthesizing...' : 'Synthesize ECS-Wire'}
                    </button>
                    <button
                      type="button"
                      onClick={onRunEcsAudit}
                      className="px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs font-medium text-emerald-300 hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      Audit 3s Sensor
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowEcsSource((v) => !v)}
                      aria-expanded={showEcsSource}
                      className="px-2.5 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs font-mono-tabular text-sky-300 hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      ECS-Wire ({ecsEconomy.wireTokens} tok)
                    </button>
                  </form>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {ECS_SYNTH_EXAMPLES.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => setPrompt(ex)}
                        className="px-2 py-1 rounded-md bg-slate-800/70 hover:bg-slate-800 text-[11px] text-slate-300 cursor-pointer"
                      >
                        {ex}
                      </button>
                    ))}
                  </div>

                  {showEcsSource && (
                    <div className="flex flex-col gap-1.5 pt-1 border-t border-slate-800">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono-tabular text-slate-300">
                          ECS-Wire v1 · Composable Archetypes (A:), Spawners (S:) &amp; Rule Graph (G:)
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void handleVerifiedCopy(
                                ecsWireDraft,
                                'ECS-Wire',
                                setWireCopied
                              );
                            }}
                            className="px-2.5 py-1 rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                          >
                            {wireCopied ? 'Copied' : 'Copy Wire'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const parsed = parseEcsWireStrict(
                                ecsWireDraft,
                                ecsGenome.name
                              );
                              if (!parsed.ok) {
                                setEcsCompileErrors(parsed.errors);
                                return;
                              }
                              setEcsCompileErrors([]);
                              onReplaceEcsGenome(parsed.genome);
                            }}
                            className="px-3 py-1 rounded-md bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 cursor-pointer"
                          >
                            Compile ECS-Wire
                          </button>
                        </div>
                      </div>
                      <textarea
                        value={ecsWireDraft}
                        onChange={(e) => setEcsWireDraft(e.target.value)}
                        rows={4}
                        aria-label="ECS-Wire source code"
                        aria-invalid={ecsCompileErrors.length > 0}
                        className={`w-full rounded-lg bg-slate-950 border p-2 font-mono-tabular text-[11px] text-sky-200 ${
                          ecsCompileErrors.length > 0
                            ? 'border-rose-500/60 focus:border-rose-400 focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-2 focus-visible:outline-rose-400'
                            : 'border-border-control focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400'
                        }`}
                      />
                    </div>
                  )}

                  <StatusRegion
                    variant="alert"
                    className={
                      !ecsSynthError && ecsCompileErrors.length === 0
                        ? '!m-0'
                        : undefined
                    }
                  >
                    {ecsCompileErrors.length > 0 && (
                      <div
                        data-testid="ecs-wire-validation-errors"
                        className="bg-rose-950/40 border border-rose-500/30 rounded-lg p-3 flex flex-col gap-2"
                      >
                        <div className="flex items-center gap-2 text-rose-300 text-xs font-semibold">
                          <AlertTriangle
                            className="w-4 h-4 text-rose-400 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            Compile blocked: {ecsCompileErrors.length} validation{' '}
                            {ecsCompileErrors.length === 1 ? 'error' : 'errors'}
                          </span>
                        </div>
                        <div className="flex flex-col gap-1.5 text-[11px] font-mono-tabular text-rose-200/90 leading-snug">
                          {ecsCompileErrors.map((err, idx) => (
                            <div
                              key={`${err.line}-${err.section}-${err.field}-${idx}`}
                              className="bg-rose-950/50 border border-rose-500/20 rounded px-2 py-1.5"
                            >
                              {err.line > 0
                                ? `Line ${err.line} (${err.section}: ${err.field}): ${err.message}`
                                : `(${err.section}: ${err.field}): ${err.message}`}
                            </div>
                          ))}
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Active game {ecsGenome.name} was not changed.
                        </p>
                      </div>
                    )}
                    {ecsSynthError && (
                      <p role="alert" className="text-xs text-rose-400">
                        {ecsSynthError}
                      </p>
                    )}
                  </StatusRegion>
                  <StatusRegion
                    variant="status"
                    className={!lastEcsSynthMeta ? '!m-0' : undefined}
                  >
                    {lastEcsSynthMeta && (
                      <p className="text-xs font-mono-tabular text-sky-300">
                        Synthesized universal 3D ECS game in {lastEcsSynthMeta.outputTokens} ECS-Wire tokens ({lastEcsSynthMeta.latencyMs}ms).
                      </p>
                    )}
                  </StatusRegion>
                </>
              ) : (
                <>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (prompt.trim() && !synthesizing) {
                        onSynthesizeGame(prompt.trim(), synthMode);
                      }
                    }}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <input
                      type="text"
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder="Describe any 3D physics sport, hockey variant, or arena rule twist..."
                      aria-label="Describe physics game to synthesize"
                      className="flex-1 min-w-[260px] px-3 py-2 rounded-lg bg-slate-900 border border-border-control text-sm font-medium text-white placeholder:font-normal placeholder:text-text-placeholder focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400"
                    />
                    <div
                      role="group"
                      aria-label="Physics synthesis mode"
                      className="flex rounded-lg bg-slate-900 border border-slate-700 p-0.5"
                    >
                      <ToggleButton
                        pressed={synthMode === 'generate'}
                        onClick={() => setSynthMode('generate')}
                        className={`px-2.5 py-1 text-xs rounded-md cursor-pointer studio-focus-ring ${
                          synthMode === 'generate'
                            ? 'bg-slate-700 text-white font-medium underline underline-offset-2'
                            : 'text-slate-400'
                        }`}
                      >
                        {synthMode === 'generate' && (
                          <span aria-hidden="true">✓ </span>
                        )}
                        New Game
                      </ToggleButton>
                      <ToggleButton
                        pressed={synthMode === 'mutate'}
                        onClick={() => setSynthMode('mutate')}
                        className={`px-2.5 py-1 text-xs rounded-md cursor-pointer studio-focus-ring ${
                          synthMode === 'mutate'
                            ? 'bg-slate-700 text-white font-medium underline underline-offset-2'
                            : 'text-slate-400'
                        }`}
                      >
                        {synthMode === 'mutate' && (
                          <span aria-hidden="true">✓ </span>
                        )}
                        Evolve
                      </ToggleButton>
                    </div>
                    <button
                      type="submit"
                      disabled={synthesizing || !prompt.trim()}
                      className="px-4 py-2 rounded-lg bg-emerald-400 text-slate-950 text-xs font-bold hover:bg-emerald-300 disabled:opacity-40 cursor-pointer"
                    >
                      {synthesizing ? 'Synthesizing...' : 'Synthesize SPG-Wire'}
                    </button>
                    <button
                      type="button"
                      onClick={onAutoTune}
                      className="px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs font-medium text-emerald-300 hover:bg-slate-700 cursor-pointer"
                    >
                      Auto-Tune Playfeel
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSpgSource((v) => !v)}
                      aria-expanded={showSpgSource}
                      className="px-2.5 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs font-mono-tabular text-sky-300 hover:bg-slate-700 cursor-pointer"
                    >
                      SPG-Wire ({economy.wireTokens} tok)
                    </button>
                  </form>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {SYNTH_EXAMPLES.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => setPrompt(ex)}
                        className="px-2 py-1 rounded-md bg-slate-800/70 hover:bg-slate-800 text-[11px] text-slate-300 cursor-pointer"
                      >
                        {ex}
                      </button>
                    ))}
                  </div>

                  {showSpgSource && (
                    <div className="flex flex-col gap-1.5 pt-1 border-t border-slate-800">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono-tabular text-slate-300">
                          SPG-Wire v2 · {economy.compressionRatio}× smaller than engine scripts
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void handleVerifiedCopy(
                                wireDraft,
                                'SPG-Wire',
                                setWireCopied
                              );
                            }}
                            className="px-2.5 py-1 rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                          >
                            {wireCopied ? 'Copied' : 'Copy Wire'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const parsed = parseSpgWireStrict(
                                wireDraft,
                                genome.name
                              );
                              if (!parsed.ok) {
                                setSpgCompileErrors(parsed.errors);
                                return;
                              }
                              setSpgCompileErrors([]);
                              onReplaceGenome(parsed.genome);
                            }}
                            className="px-3 py-1 rounded-md bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 cursor-pointer"
                          >
                            Compile SPG-Wire
                          </button>
                        </div>
                      </div>
                      <textarea
                        value={wireDraft}
                        onChange={(e) => setWireDraft(e.target.value)}
                        rows={3}
                        aria-label="SPG-Wire source code"
                        aria-invalid={spgCompileErrors.length > 0}
                        className={`w-full rounded-lg bg-slate-950 border p-2 font-mono-tabular text-[11px] text-sky-200 ${
                          spgCompileErrors.length > 0
                            ? 'border-rose-500/60 focus:border-rose-400 focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:outline-2 focus-visible:outline-rose-400'
                            : 'border-border-control focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400'
                        }`}
                      />
                    </div>
                  )}

                  <StatusRegion
                    variant="alert"
                    className={
                      !synthError && spgCompileErrors.length === 0
                        ? '!m-0'
                        : undefined
                    }
                  >
                    {spgCompileErrors.length > 0 && (
                      <div
                        data-testid="spg-wire-validation-errors"
                        className="bg-rose-950/40 border border-rose-500/30 rounded-lg p-3 flex flex-col gap-2"
                      >
                        <div className="flex items-center gap-2 text-rose-300 text-xs font-semibold">
                          <AlertTriangle
                            className="w-4 h-4 text-rose-400 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            Compile blocked: {spgCompileErrors.length} validation{' '}
                            {spgCompileErrors.length === 1 ? 'error' : 'errors'}
                          </span>
                        </div>
                        <div className="flex flex-col gap-1.5 text-[11px] font-mono-tabular text-rose-200/90 leading-snug">
                          {spgCompileErrors.map((err, idx) => (
                            <div
                              key={`${err.line}-${err.section}-${err.field}-${idx}`}
                              className="bg-rose-950/50 border border-rose-500/20 rounded px-2 py-1.5"
                            >
                              {err.line > 0
                                ? `Line ${err.line} (${err.section}: ${err.field}): ${err.message}`
                                : `(${err.section}: ${err.field}): ${err.message}`}
                            </div>
                          ))}
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Active game {genome.name} was not changed.
                        </p>
                      </div>
                    )}
                    {synthError && (
                      <p role="alert" className="text-xs text-rose-400">
                        {synthError}
                      </p>
                    )}
                  </StatusRegion>
                  <StatusRegion
                    variant="status"
                    className={
                      !lastSynthMeta && !lastTuneReport ? '!m-0' : undefined
                    }
                  >
                    {lastSynthMeta && (
                      <p className="text-xs font-mono-tabular text-sky-300">
                        Synthesized complete physics game in {lastSynthMeta.outputTokens} SPG tokens ({lastSynthMeta.latencyMs}ms).
                      </p>
                    )}
                    {lastTuneReport && (
                      <p className="text-xs font-mono-tabular text-emerald-300">
                        {lastTuneReport.summary}
                      </p>
                    )}
                  </StatusRegion>
                </>
              )}
          </TabPanel>

          {/* TAB 3: LIVE PHYSICS LAB, ECS BEHAVIOR RULE GRAPH & HBHL TIME-TRAVEL */}
          <TabPanel value="physics">
            {engineMode === 'ecs' ? (
              <div className="flex flex-col gap-2.5">
                {/* ECS World & Controller Dials */}
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                    <span className="flex justify-between">
                      <span>World Gravity</span>
                      <span className="font-mono-tabular text-sky-300">
                        {ecsGenome.world.gravity.toFixed(1)} m/s²
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={25}
                      step={0.5}
                      value={ecsGenome.world.gravity}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        onPatchEcsGenome((prev) => ({
                          ...prev,
                          world: { ...prev.world, gravity: val },
                        }));
                      }}
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                    <span className="flex justify-between">
                      <span>Player Speed</span>
                      <span className="font-mono-tabular text-sky-300">
                        {(ecsPlayerArch?.speed ?? 16).toFixed(1)} m/s
                      </span>
                    </span>
                    <input
                      type="range"
                      min={6}
                      max={44}
                      step={0.5}
                      value={ecsPlayerArch?.speed ?? 16}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        onPatchEcsGenome((prev) => ({
                          ...prev,
                          archetypes: prev.archetypes.map((a) =>
                            a.team === 'player' ? { ...a, speed: val } : a
                          ),
                        }));
                      }}
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                    <span className="flex justify-between">
                      <span>Jump / Boost</span>
                      <span className="font-mono-tabular text-sky-300">
                        {(ecsPlayerArch?.jumpOrBoost ?? 1.6).toFixed(2)}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={1.0}
                      max={20}
                      step={0.2}
                      value={ecsPlayerArch?.jumpOrBoost ?? 1.6}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        onPatchEcsGenome((prev) => ({
                          ...prev,
                          archetypes: prev.archetypes.map((a) =>
                            a.team === 'player' ? { ...a, jumpOrBoost: val } : a
                          ),
                        }));
                      }}
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                    <span className="flex justify-between">
                      <span>Time Scale</span>
                      <span className="font-mono-tabular text-amber-300">
                        {timeScale.toFixed(2)}x
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.25}
                      max={1.6}
                      step={0.05}
                      value={timeScale}
                      onChange={(e) => onChangeTimeScale(Number(e.target.value))}
                      className="studio-slider w-full"
                    />
                  </label>
                </div>

                {/* Live WHEN -> DO Behavior Rule Graph */}
                <div className="flex flex-col gap-2 pt-2 border-t border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-200">
                      Composable Behavior Rule Graph (Click Rule to Toggle Live):
                    </span>
                    <div className="flex items-center gap-2">
                      {ecsAudit && (
                        <span
                          className={`font-mono-tabular text-[11px] ${
                            ecsAudit.status === 'PASS'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                          }`}
                        >
                          3s Sensor {ecsAudit.status}: {ecsAudit.notes[0]}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onChangeEngineMode('hbhl');
                          onChangePhysicsSubTab('timetravel');
                        }}
                        className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700 text-[11px] text-emerald-300 hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        HBHL Time-Travel Lab
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {ecsGenome.rules.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        aria-pressed={r.enabled}
                        onClick={() =>
                          onPatchEcsGenome((prev) => ({
                            ...prev,
                            rules: prev.rules.map((item) =>
                              item.id === r.id
                                ? { ...item, enabled: !item.enabled }
                                : item
                            ),
                          }))
                        }
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-mono-tabular cursor-pointer transition-colors ${
                          r.enabled
                            ? 'bg-sky-500/18 border-sky-400/60 text-sky-100'
                            : 'bg-slate-900 border-slate-800 text-slate-400 line-through'
                        }`}
                      >
                        {r.trigger}({r.subjectTag}→{r.targetTag}) ⇒ {r.effect}({r.amount})
                      </button>
                    ))}
                  </div>

                  {/* Quick + Add Rule Composer */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
                    <span className="text-slate-400 text-[11px]">WHEN</span>
                    <select
                      aria-label="New rule trigger"
                      value={newRuleTrigger}
                      onChange={(e) =>
                        setNewRuleTrigger(e.target.value as EcsTriggerKind)
                      }
                      className="px-2 py-1 rounded bg-slate-900 border border-border-control text-xs text-slate-200"
                    >
                      <option value="ON_COLLIDE">ON_COLLIDE</option>
                      <option value="ON_DESTROY">ON_DESTROY</option>
                      <option value="ON_TIMER">ON_TIMER</option>
                    </select>
                    <select
                      aria-label="New rule subject"
                      value={newRuleSubject}
                      onChange={(e) => setNewRuleSubject(e.target.value)}
                      className="px-2 py-1 rounded bg-slate-900 border border-border-control text-xs text-slate-200"
                    >
                      <option value="player">player</option>
                      <option value="projectile">projectile</option>
                      <option value="enemy">enemy</option>
                      <option value="neutral">neutral</option>
                    </select>
                    <span className="text-slate-400 text-[11px]">→</span>
                    <select
                      aria-label="New rule target"
                      value={newRuleTarget}
                      onChange={(e) => setNewRuleTarget(e.target.value)}
                      className="px-2 py-1 rounded bg-slate-900 border border-border-control text-xs text-slate-200"
                    >
                      <option value="enemy">enemy</option>
                      <option value="pickup">pickup</option>
                      <option value="hazard">hazard</option>
                      <option value="goal">goal</option>
                      <option value="any">any</option>
                    </select>
                    <span className="text-slate-400 text-[11px]">DO</span>
                    <select
                      aria-label="New rule effect"
                      value={newRuleEffect}
                      onChange={(e) =>
                        setNewRuleEffect(e.target.value as EcsEffectKind)
                      }
                      className="px-2 py-1 rounded bg-slate-900 border border-border-control text-xs text-slate-200"
                    >
                      <option value="SCORE">SCORE</option>
                      <option value="DAMAGE">DAMAGE</option>
                      <option value="HEAL">HEAL</option>
                      <option value="BOUNCE_IMPULSE">BOUNCE_IMPULSE</option>
                      <option value="SPAWN_BURST">SPAWN_BURST</option>
                      <option value="WIN_MATCH">WIN_MATCH</option>
                    </select>
                    <input
                      type="number"
                      aria-label="New rule amount"
                      value={newRuleAmount}
                      min={1}
                      max={1000}
                      onChange={(e) => setNewRuleAmount(Number(e.target.value))}
                      className="w-16 px-2 py-1 rounded bg-slate-900 border border-border-control text-xs font-mono-tabular text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onPatchEcsGenome((prev) => ({
                          ...prev,
                          rules: [
                            ...prev.rules.slice(0, 13),
                            {
                              id: `r${prev.rules.length + 1}_${Date.now().toString(36).slice(-2)}`,
                              enabled: true,
                              trigger: newRuleTrigger,
                              subjectTag: newRuleSubject,
                              targetTag: newRuleTarget,
                              effect: newRuleEffect,
                              amount: Math.max(1, newRuleAmount || 25),
                              spawnArchetypeId: 'none',
                            },
                          ],
                        }))
                      }
                      className="px-2.5 py-1 rounded-md bg-sky-500 text-slate-950 text-xs font-bold hover:bg-sky-400 cursor-pointer whitespace-nowrap"
                    >
                      + Add Rule
                    </button>
                  </div>
                </div>
              </div>
            ) : (
            <div className="flex flex-col gap-3">
              {/* Clean 2-Mode Segmented Control inside Physics Lab */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div
                  role="group"
                  aria-label="Physics lab mode"
                  className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-800"
                >
                  <button
                    type="button"
                    onClick={() => onChangePhysicsSubTab('dials')}
                    aria-pressed={physicsSubTab === 'dials'}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      physicsSubTab === 'dials'
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Physics Dials &amp; Props
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangePhysicsSubTab('timetravel')}
                    aria-pressed={physicsSubTab === 'timetravel'}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      physicsSubTab === 'timetravel'
                        ? 'bg-emerald-400 text-slate-950 font-semibold'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Time-Travel &amp; Fork Futures
                  </button>
                </div>

                {physicsSubTab === 'timetravel' && (
                  <div className="flex items-center gap-3 text-[11px] font-mono-tabular text-slate-300">
                    <span>
                      Timeline:{' '}
                      <strong className="text-white">
                        {timelineMeta.frameCount > 0
                          ? `Frame ${timelineMeta.currentIndex + 1}/${timelineMeta.frameCount} (${timelineMeta.currentElapsed.toFixed(2)}s)`
                          : 'No capture yet'}
                      </strong>
                    </span>
                    {forkReport && (
                      <span className="text-emerald-300">
                        12 Futures · {forkReport.totalSimulatedTicks.toLocaleString()} ticks in {forkReport.computeMs}ms
                      </span>
                    )}
                  </div>
                )}
              </div>

              {physicsSubTab === 'timetravel' ? (
                <div className="flex flex-col gap-2.5">
                  {/* Row 1: Deterministic 60 Hz Time-Travel Scrubber */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onCaptureLiveBurst}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs font-medium text-sky-200 hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      Simulate 6s Capture
                    </button>
                    <button
                      type="button"
                      disabled={timelineMeta.frameCount === 0}
                      onClick={() =>
                        onScrubFrame(Math.max(0, timelineMeta.currentIndex - 1))
                      }
                      aria-label="Step backward one frame"
                      className="px-2 py-1.5 rounded-md bg-slate-800 text-xs font-mono-tabular text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      -1f
                    </button>
                    <input
                      type="range"
                      aria-label="Scrub deterministic 60 Hz timeline"
                      min={0}
                      max={Math.max(0, timelineMeta.frameCount - 1)}
                      value={timelineMeta.currentIndex}
                      disabled={timelineMeta.frameCount === 0}
                      onChange={(e) => onScrubFrame(Number(e.target.value))}
                      className="studio-slider flex-1 min-w-[160px]"
                    />
                    <button
                      type="button"
                      disabled={timelineMeta.frameCount === 0}
                      onClick={() =>
                        onScrubFrame(
                          Math.min(
                            Math.max(0, timelineMeta.frameCount - 1),
                            timelineMeta.currentIndex + 1
                          )
                        )
                      }
                      aria-label="Step forward one frame"
                      className="px-2 py-1.5 rounded-md bg-slate-800 text-xs font-mono-tabular text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                    >
                      +1f
                    </button>
                    <button
                      type="button"
                      onClick={onForkFutures}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-400 text-slate-950 text-xs font-bold hover:bg-emerald-300 cursor-pointer whitespace-nowrap"
                    >
                      Fork 12 Parallel Futures
                    </button>
                    <button
                      type="button"
                      onClick={onResumeFromFrame}
                      className="px-3 py-1.5 rounded-lg bg-white text-slate-950 text-xs font-semibold hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                    >
                      Resume Live
                    </button>
                  </div>

                  {/* Row 2: 12-Branch Parallel Future Selector & Adopter */}
                  {forkReport && (
                    <div className="flex flex-col gap-2 pt-2 border-t border-slate-800">
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        {forkReport.branches.map((b) => {
                          const isSelected =
                            (selectedForkId ?? forkReport.recommendedId) === b.id;
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => onSelectForkBranch(b.id)}
                              aria-pressed={isSelected}
                              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-slate-800 border-white text-white font-semibold'
                                  : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:bg-slate-800'
                              }`}
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-xs shrink-0"
                                style={{ backgroundColor: b.color }}
                              />
                              <span>{b.label}</span>
                              <span className="font-mono-tabular text-[11px] text-slate-400">
                                {b.fitnessScore}
                              </span>
                              {b.isRecommended && (
                                <span className="text-[10px] font-bold text-emerald-400">
                                  BEST
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {selectedForkBranch && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2 text-slate-300">
                            <span className="font-semibold text-white">
                              {selectedForkBranch.label}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{selectedForkBranch.rationale}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular text-sky-300">
                              Goals {selectedForkBranch.outcome.homeGoalsDelta >= 0 ? '+' : ''}
                              {selectedForkBranch.outcome.homeGoalsDelta} / Peak{' '}
                              {selectedForkBranch.outcome.peakBallSpeedKmh} km/h / Spacing{' '}
                              {selectedForkBranch.outcome.minHomeSpacingM}m
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => onAdoptForkBranch(selectedForkBranch)}
                            className="px-3 py-1 rounded-md bg-sky-500 text-slate-950 text-xs font-bold hover:bg-sky-400 cursor-pointer whitespace-nowrap"
                          >
                            Adopt Selected Branch
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <StatusRegion
                    variant="status"
                    className={!adoptedBranchBanner ? '!m-0' : undefined}
                  >
                    {adoptedBranchBanner && (
                      <p className="text-xs font-mono-tabular text-emerald-300">
                        {adoptedBranchBanner}
                      </p>
                    )}
                  </StatusRegion>

                  {/* Row 3: Live AI Ground-Truth Bus (Structured Perception for AI Builder) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-xs">
                    <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-slate-300">
                      <span className="text-slate-400">AI Ground-Truth Bus:</span>
                      {groundTruthPacket ? (
                        <>
                          <span
                            className={
                              groundTruthPacket.invariants.status === 'PASS'
                                ? 'text-emerald-400 font-semibold'
                                : 'text-amber-300 font-semibold'
                            }
                          >
                            Invariants {groundTruthPacket.invariants.status}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Ball {groundTruthPacket.ball.speedKmh} km/h</span>
                          <span aria-hidden="true">·</span>
                          <span>Spacing {groundTruthPacket.spatial.homeSpacingM}m</span>
                          <span aria-hidden="true">·</span>
                          <span>IQ {groundTruthPacket.fairPlay.teamworkIQ}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Pass Lane{' '}
                            {groundTruthPacket.spatial.openPassDistM !== null
                              ? `${groundTruthPacket.spatial.openPassDistM}m`
                              : 'Covered'}
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-400">
                          Click Simulate 6s Capture or press T in-match to inspect live physics truth.
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!groundTruthPacket}
                        onClick={() => setShowBusJson((v) => !v)}
                        aria-expanded={showBusJson}
                        className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700 text-[11px] font-mono-tabular text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        {showBusJson ? 'Hide Bus JSON' : 'Inspect Bus JSON'}
                      </button>
                      <button
                        type="button"
                        disabled={!groundTruthPacket}
                        onClick={() => {
                          if (!groundTruthPacket) return;
                          void handleVerifiedCopy(
                            JSON.stringify(groundTruthPacket, null, 2),
                            'Bus Packet JSON',
                            setBusCopied
                          );
                        }}
                        className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700 text-[11px] font-mono-tabular text-sky-300 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        {busCopied ? 'Copied Packet' : 'Copy Bus Packet'}
                      </button>
                      <button
                        type="button"
                        disabled={!groundTruthPacket || synthesizing}
                        onClick={onAiMutateFromTelemetry}
                        className="px-2.5 py-1 rounded-md bg-sky-500/20 border border-sky-400/70 text-[11px] font-medium text-sky-200 hover:bg-sky-500/30 disabled:opacity-40 cursor-pointer"
                      >
                        {synthesizing ? 'Mutating...' : 'AI Mutate From Bus'}
                      </button>
                    </div>
                  </div>

                  {showBusJson && groundTruthPacket && (
                    <pre
                      data-testid="ground-truth-json"
                      className="max-h-28 overflow-y-auto rounded-lg bg-slate-950 border border-slate-800 p-2 font-mono-tabular text-[11px] text-emerald-200 leading-snug"
                    >
                      {JSON.stringify(groundTruthPacket, null, 2)}
                    </pre>
                  )}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                  <span className="flex justify-between">
                    <span>Gravity</span>
                    <span className="font-mono-tabular text-sky-300">
                      {genome.physics.gravity.toFixed(1)}
                    </span>
                  </span>
                  <input
                    type="range"
                    min={1.5}
                    max={16}
                    step={0.5}
                    value={genome.physics.gravity}
                    onChange={(e) =>
                      onPatchGenome((g) => ({
                        ...g,
                        physics: { ...g.physics, gravity: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                  <span className="flex justify-between">
                    <span>Glide Friction</span>
                    <span className="font-mono-tabular text-sky-300">
                      {genome.physics.glideFriction.toFixed(2)}
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.08}
                    max={1.8}
                    step={0.04}
                    value={genome.physics.glideFriction}
                    onChange={(e) =>
                      onPatchGenome((g) => ({
                        ...g,
                        physics: {
                          ...g.physics,
                          glideFriction: Number(e.target.value),
                        },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                  <span className="flex justify-between">
                    <span>Edge / Tire Grip</span>
                    <span className="font-mono-tabular text-sky-300">
                      {genome.physics.lateralGrip.toFixed(1)}
                    </span>
                  </span>
                  <input
                    type="range"
                    min={1.5}
                    max={14}
                    step={0.3}
                    value={genome.physics.lateralGrip}
                    onChange={(e) =>
                      onPatchGenome((g) => ({
                        ...g,
                        physics: {
                          ...g.physics,
                          lateralGrip: Number(e.target.value),
                        },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                  <span className="flex justify-between">
                    <span>Wall Bounce</span>
                    <span className="font-mono-tabular text-sky-300">
                      {genome.physics.wallRestitution.toFixed(2)}
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.35}
                    max={0.98}
                    step={0.02}
                    value={genome.physics.wallRestitution}
                    onChange={(e) =>
                      onPatchGenome((g) => ({
                        ...g,
                        physics: {
                          ...g.physics,
                          wallRestitution: Number(e.target.value),
                        },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                  <span className="flex justify-between">
                    <span>Power Impulse</span>
                    <span className="font-mono-tabular text-sky-300">
                      {Math.round(genome.actor.actionImpulse)}
                    </span>
                  </span>
                  <input
                    type="range"
                    min={16}
                    max={52}
                    step={1}
                    value={genome.actor.actionImpulse}
                    onChange={(e) =>
                      onPatchGenome((g) => ({
                        ...g,
                        actor: {
                          ...g.actor,
                          actionImpulse: Number(e.target.value),
                        },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                  <span className="flex justify-between">
                    <span>Time Scale</span>
                    <span className="font-mono-tabular text-amber-300">
                      {timeScale.toFixed(2)}x
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0.25}
                    max={1.5}
                    step={0.05}
                    value={timeScale}
                    onChange={(e) => onChangeTimeScale(Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </label>
              </div>

              {/* Prop Spawner + 3D Force Vector Inspector */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-slate-400 mr-1">Spawn Prop:</span>
                  {(
                    [
                      ['bumper', '+ Bumper'],
                      ['ramp', '+ Ramp'],
                      ['spinner', '+ Spinner'],
                      ['boost_pad', '+ Boost Pad'],
                      ['crate', '+ Crate'],
                    ] as [ArenaPropKind, string][]
                  ).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => handleSpawnProp(kind)}
                      className="px-2.5 py-1 rounded-md bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                  {genome.props.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onPatchGenome((g) => ({ ...g, props: [] }))
                      }
                      className="px-2 py-1 rounded-md text-rose-300 hover:bg-rose-950/50 cursor-pointer"
                    >
                      Clear ({genome.props.length})
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onToggleVectors}
                  aria-pressed={showVectors}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                    showVectors
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  3D Force Vectors: {showVectors ? 'On' : 'Off'}
                </button>
              </div>
                </>
              )}
            </div>
          )}
          </TabPanel>

          {/* TAB 4: GROUND-UP ANTI-CHEAT AI TRAINER & FAIR-PLAY GUARDRAILS */}
          <TabPanel value="trainer" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/90 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={antiCheatRules.strictPhysicsParity}
                      onChange={(e) =>
                        onChangeAntiCheatRules({
                          ...antiCheatRules,
                          strictPhysicsParity: e.target.checked,
                        })
                      }
                      className="accent-emerald-400"
                    />
                    <span>Strict Physics Parity (0% Rubber-Band)</span>
                  </label>
                  <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/90 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={antiCheatRules.banGoalCamping}
                      onChange={(e) =>
                        onChangeAntiCheatRules({
                          ...antiCheatRules,
                          banGoalCamping: e.target.checked,
                        })
                      }
                      className="accent-emerald-400"
                    />
                    <span>Ban Goal-Camping</span>
                  </label>
                  <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/90 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={antiCheatRules.banCornerStalling}
                      onChange={(e) =>
                        onChangeAntiCheatRules({
                          ...antiCheatRules,
                          banCornerStalling: e.target.checked,
                        })
                      }
                      className="accent-emerald-400"
                    />
                    <span>Ban Corner-Stalling</span>
                  </label>
                  <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/90 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={antiCheatRules.enforceTeamSpacing}
                      onChange={(e) =>
                        onChangeAntiCheatRules({
                          ...antiCheatRules,
                          enforceTeamSpacing: e.target.checked,
                        })
                      }
                      className="accent-emerald-400"
                    />
                    <span>Anti-Swarm Spacing</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleAiDemo}
                    aria-pressed={aiDemoMode}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                      aiDemoMode
                        ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    AI vs AI Audit Match: {aiDemoMode ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={onRunTrainer}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-bold hover:bg-emerald-400 cursor-pointer"
                  >
                    Train & Certify Fair-Play AI
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-800 text-xs">
                <label className="flex items-center gap-2 text-slate-300">
                  <span>Human Reaction Floor:</span>
                  <input
                    type="range"
                    min={120}
                    max={340}
                    step={10}
                    value={antiCheatRules.humanReactionFloorMs}
                    onChange={(e) =>
                      onChangeAntiCheatRules({
                        ...antiCheatRules,
                        humanReactionFloorMs: Number(e.target.value),
                      })
                    }
                    className="studio-slider w-28"
                  />
                  <span className="font-mono-tabular text-emerald-300 font-semibold">
                    {antiCheatRules.humanReactionFloorMs}ms
                  </span>
                </label>

                <div className="font-mono-tabular text-slate-300">
                  Active Policy:{' '}
                  <span className="text-white font-semibold">
                    {activePolicy.label}
                  </span>{' '}
                  · Spacing {activePolicy.spacingRadius}m · Crease Keepout{' '}
                  {activePolicy.creaseClearance}m
                </div>
              </div>

              {lastTrainResult && (
                <div className="rounded-lg bg-slate-900/95 border border-emerald-500/40 px-3 py-2 text-xs flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-emerald-300 font-semibold">
                      {lastTrainResult.summary}
                    </span>
                    <span className="font-mono-tabular text-slate-400">
                      Skill {lastTrainResult.skillScore}/100 · Integrity{' '}
                      {lastTrainResult.fairPlayScore}%
                    </span>
                  </div>
                  {lastTrainResult.violationsCaught.length > 0 && (
                    <div className="flex flex-wrap gap-2 text-[11px] text-amber-300/95">
                      {lastTrainResult.violationsCaught.map((v) => (
                        <span key={v.kind}>
                          [BLOCKED {v.kind}]: {v.detail}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
          </TabPanel>
      </div>
      </Tabs>
    </aside>
  );
}
