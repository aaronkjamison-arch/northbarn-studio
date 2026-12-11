import React, { useEffect, useRef, useState } from 'react';
import { Tab, TabList, TabPanel, Tabs } from './ui/Tabs';
import { ToggleButton } from './ui/ToggleButton';
import { CompactPillButton } from './ui/CompactPillButton';
import { StatusRegion } from './ui/StatusRegion';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Compass,
  Copy,
  Film,
  Gamepad2,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  Upload,
} from 'lucide-react';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import {
  applyBlockingFormationPreset,
  BEAT_FX_PRESETS,
  BLOCKING_FORMATIONS,
  clampMarkToStageBounds,
  getStageHalfBounds,
  INDOOR_ROOM_PRESETS,
  RUSKIN_MAX_LUMINANCE,
  type BeatFxPresetId,
  type BlockingFormationId,
  type CastActorSource,
  type CinemaStageConfig,
  type IndoorRoomPresetId,
  type StageCastMark,
  type Wan22ShotPack,
} from '../world/cinemaStageStudio';
import {
  computeWorldTokenEconomy,
  encodeSwgWire,
  parseSwgWireStrict,
  type SwgWireValidationError,
} from '../world/swgWire';
import type {
  CompiledWorld,
  WorldCoEvolutionResult,
} from '../world/terrainSolver';
import { WORLD_ARCHETYPES } from '../world/worldArchetypes';
import type {
  CinemaRigMode,
  CinemaState,
  GeologyObjective,
  WorldGenome,
} from '../world/worldGenome';
import { evolveWorldVariants, type WorldVariant } from '../world/worldLatent';
import { LatentWorldPad } from './LatentWorldPad';
import { Accessible2DPad } from './a11y/Accessible2DPad';
import { FilmDirectorPanel } from './FilmDirectorPanel';
import type { FilmDirectorProject } from '../world/filmDirectorStudio';
import type { BlockingPassMode } from './WorldViewport';
import type { WorldDockTab } from './WorldTopBar';

interface WorldDockProps {
  activeTab: WorldDockTab;
  onSelectTab: (tab: WorldDockTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  world: WorldGenome;
  compiled: CompiledWorld;
  isDarkSky: boolean;
  stageConfig: CinemaStageConfig;
  onChangeStageConfig: (next: CinemaStageConfig) => void;
  sculptActorLabel: string;
  markGlbSlots?: Record<string, ImportedGlbAsset>;
  onUploadMarkGlb?: (markId: string, file: File) => Promise<void>;
  onBakeSculptToMarkGlb?: (markId: string) => Promise<void>;
  onClearMarkGlb?: (markId: string) => void;
  onOpenCharacterForge?: (targetMarkId?: string) => void;
  onFocusMarkCamera?: (markId: string, view: 'face' | 'full') => void;
  latestShotPack: Wan22ShotPack | null;
  onCaptureShotPack: () => void;
  onCaptureShotPackWithControlVideo?: () => Promise<void>;
  recordingControlVideo?: boolean;
  controlVideoPct?: number;
  onSendShotPackToCloudGpu: () => void;
  onReplaceWorld: (world: WorldGenome) => void;
  onSampleLatent: (coords: [number, number]) => void;
  latentBlendSummary: string;
  onSynthesizeWorld: (prompt: string, mode: 'generate' | 'mutate') => Promise<void>;
  synthesizing: boolean;
  synthError: string | null;
  lastSynthMeta: { latencyMs: number; outputTokens: number } | null;
  showDiagnostics: boolean;
  onToggleDiagnostics: () => void;
  onCoEvolveGeology: (objective: GeologyObjective) => void;
  lastGeologyResult: WorldCoEvolutionResult | null;
  cinema: CinemaState;
  onChangeCinema: (next: CinemaState) => void;
  onToggleCinemaPlay: () => void;
  liveActors: boolean;
  onToggleLiveActors: () => void;
  onResetOverview: () => void;
  onFocusLandmark: (landmarkId: string) => void;
  onExitPlaytest: () => void;
  onSendWorldToGameEngine: () => void;
  filmProject: FilmDirectorProject;
  onChangeFilmProject: (next: FilmDirectorProject) => void;
  filmPlaying: boolean;
  onToggleFilmPlay: () => void;
  onSeekFilmPlayhead: (sec: number) => void;
  onBakeSceneToRealismOverlay: (sceneId: string) => Promise<void>;
  onExportDirectedMovie: (options: {
    scope: 'active_scene' | 'full_film';
    passMode: BlockingPassMode;
  }) => Promise<void>;
  filmStorageError?: string | null;
  filmPersistenceBlocked?: boolean;
  hasCorruptFilmBackup?: boolean;
  onExportCorruptFilmBackup?: () => void;
  onConfirmOverwriteFilmStorage?: () => void;
}

const ACTOR_SOURCE_OPTIONS: { id: CastActorSource; label: string }[] = [
  { id: 'custom_glb', label: 'Dedicated Mark .GLB Slot' },
  { id: 'staged_sculpt', label: 'Active Sculpt / Shared GLB' },
  { id: 'mantis_automaton', label: 'Mantis Automaton' },
  { id: 'kestrel_mech', label: 'Kestrel Mech' },
  { id: 'monolith_sentinel', label: 'Monolith Sentinel' },
  { id: 'valkyrie_vtol', label: 'Valkyrie VTOL' },
  { id: 'alpine_stag', label: 'Alpine Stag' },
];

export function WorldDock({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapsed,
  world,
  compiled,
  isDarkSky,
  stageConfig,
  onChangeStageConfig,
  sculptActorLabel,
  markGlbSlots,
  onUploadMarkGlb,
  onBakeSculptToMarkGlb,
  onClearMarkGlb,
  onOpenCharacterForge,
  onFocusMarkCamera,
  latestShotPack,
  onCaptureShotPack,
  onCaptureShotPackWithControlVideo,
  recordingControlVideo = false,
  controlVideoPct = 0,
  onSendShotPackToCloudGpu,
  onReplaceWorld,
  onSampleLatent,
  latentBlendSummary,
  onSynthesizeWorld,
  synthesizing,
  synthError,
  lastSynthMeta,
  showDiagnostics,
  onToggleDiagnostics,
  onCoEvolveGeology,
  lastGeologyResult,
  cinema,
  onChangeCinema,
  onToggleCinemaPlay,
  liveActors,
  onToggleLiveActors,
  onResetOverview,
  onFocusLandmark,
  onExitPlaytest,
  onSendWorldToGameEngine,
  filmProject,
  onChangeFilmProject,
  filmPlaying,
  onToggleFilmPlay,
  onSeekFilmPlayhead,
  onBakeSceneToRealismOverlay,
  onExportDirectedMovie,
  filmStorageError,
  filmPersistenceBlocked,
  hasCorruptFilmBackup,
  onExportCorruptFilmBackup,
  onConfirmOverwriteFilmStorage,
}: WorldDockProps) {
  const [prompt, setPrompt] = useState('');
  const [synthMode, setSynthMode] = useState<'generate' | 'mutate'>('generate');
  const [validationMsg, setValidationMsg] = useState<string | null>(null);
  const [variantSeed, setVariantSeed] = useState(0);
  const [variants, setVariants] = useState<WorldVariant[]>([]);
  const [latentSubView, setLatentSubView] = useState<'manifold' | 'geology' | 'wire'>(
    activeTab === 'geology' ? 'geology' : 'manifold'
  );
  const [wireDraft, setWireDraft] = useState('');
  const [wireCompileErrors, setWireCompileErrors] = useState<SwgWireValidationError[]>([]);
  const [wireCopied, setWireCopied] = useState(false);
  const [busyMarkGlbId, setBusyMarkGlbId] = useState<string | null>(null);
  const markGlbInputRef = useRef<HTMLInputElement | null>(null);

  const econ = computeWorldTokenEconomy(world, compiled.totalTriangles);

  useEffect(() => {
    setWireDraft(encodeSwgWire(world));
    setWireCompileErrors([]);
  }, [world]);

  useEffect(() => {
    if (activeTab === 'geology') {
      setLatentSubView('geology');
    }
  }, [activeTab]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) {
      setValidationMsg('Describe the world, biome, or architectural scene you want to synthesize.');
      return;
    }
    setValidationMsg(null);
    await onSynthesizeWorld(prompt.trim(), synthMode);
  };

  const handleMutateZeroToken = () => {
    const next = variantSeed + 1;
    setVariantSeed(next);
    setVariants(evolveWorldVariants(world, next));
  };

  const handleCopyWire = async () => {
    try {
      await navigator.clipboard.writeText(wireDraft);
      setWireCopied(true);
      setTimeout(() => setWireCopied(false), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const panelBg = isDarkSky
    ? 'bg-[#151922] border-slate-700/85 text-slate-100'
    : 'bg-white border-slate-200/95 text-slate-900';

  const mutedText = isDarkSky ? 'text-slate-400' : 'text-slate-500';
  const subtleSurface = isDarkSky
    ? 'bg-[#1f2431] border-slate-700/80'
    : 'bg-slate-50 border-slate-200/90';

  const patchTerrain = (patch: Partial<WorldGenome['terrain']>) => {
    onReplaceWorld({ ...world, terrain: { ...world.terrain, ...patch } });
  };

  const patchAtmosphere = (patch: Partial<WorldGenome['atmosphere']>) => {
    onReplaceWorld({ ...world, atmosphere: { ...world.atmosphere, ...patch } });
  };

  const patchBiome = (patch: Partial<WorldGenome['biome']>) => {
    onReplaceWorld({ ...world, biome: { ...world.biome, ...patch } });
  };

  const selectedMark: StageCastMark =
    stageConfig.marks.find((m) => m.id === stageConfig.selectedMarkId) ??
    stageConfig.marks[0];

  const { halfWidthM, halfDepthM } = getStageHalfBounds(
    stageConfig.mode,
    stageConfig.roomId
  );

  const updateSelectedMark = (patch: Partial<StageCastMark>) => {
    const nextMarks = stageConfig.marks.map((m) =>
      m.id === selectedMark.id
        ? clampMarkToStageBounds(
            { ...m, ...patch },
            stageConfig.mode,
            stageConfig.roomId
          )
        : m
    );
    onChangeStageConfig({ ...stageConfig, marks: nextMarks });
  };

  const sidebarTabs: { id: WorldDockTab; label: string }[] = [
    { id: 'director', label: 'Film Director' },
    { id: 'stage', label: 'Stage & Cast' },
    { id: 'cinema', label: 'Camera & FX' },
    { id: 'synthesize', label: 'Synthesize' },
    { id: 'latent', label: 'World & Wire' },
    { id: 'playtest', label: 'Playtest' },
  ];

  if (collapsed) {
    return (
      <aside
        aria-label="Cinema Stage Controls (Collapsed)"
        className={`w-full h-11 md:w-12 md:h-full border-t md:border-t-0 md:border-r flex md:flex-col items-center justify-between md:justify-start px-3 md:px-0 md:py-3 gap-2 shrink-0 ${panelBg}`}
      >
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={false}
          title="Expand Cinema Stage Sidebar [H]"
          className={`flex items-center gap-1.5 px-2.5 py-1.5 md:p-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${subtleSurface}`}
        >
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
          <span className="md:sr-only">Show Controls</span>
          <span className="sr-only"> for world</span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Cinema Stage Controls"
      className={`w-full md:w-[396px] xl:w-[424px] h-[45vh] md:h-full border-t md:border-t-0 md:border-r flex flex-col overflow-hidden shrink-0 ${panelBg}`}
    >
      {/* Sidebar Header */}
      <div
        className={`px-4 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${
          isDarkSky ? 'border-slate-800' : 'border-slate-200'
        }`}
      >
        <span className="text-xs font-semibold tracking-tight truncate">
          Cinema Stage Controls
        </span>
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={true}
          aria-label="Hide world controls"
          title="Collapse Sidebar [H]"
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${subtleSurface}`}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Hide</span>
        </button>
      </div>

      {/* Sidebar Section Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(next) => onSelectTab(next as WorldDockTab)}
        valueAliases={{ geology: 'latent' }}
      >
      <TabList
        aria-label="Cinema inspector sections"
        className={`px-3 py-2 border-b flex flex-wrap gap-1 shrink-0 ${
          isDarkSky ? 'border-slate-800/90' : 'border-slate-200/90'
        }`}
      >
        {sidebarTabs.map((t) => {
          const active =
            activeTab === t.id || (t.id === 'latent' && activeTab === 'geology');
          return (
            <Tab
              key={t.id}
              value={t.id}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? isDarkSky
                    ? 'bg-slate-100 text-slate-950 font-semibold'
                    : 'bg-slate-900 text-white font-semibold'
                  : mutedText
              }`}
            >
              {t.label}
            </Tab>
          );
        })}
      </TabList>

      {/* Scrollable Sidebar Controls Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        {/* TAB -1: MULTI-SCENE FILM DIRECTOR & MUSIC VIDEO BASE -> REALISM OVERLAY */}
        <TabPanel value="director">
          <FilmDirectorPanel
            project={filmProject}
            onChangeProject={onChangeFilmProject}
            playing={filmPlaying}
            onTogglePlay={onToggleFilmPlay}
            onSeekPlayhead={onSeekFilmPlayhead}
            stageMarks={stageConfig.marks}
            markGlbSlots={markGlbSlots}
            onOpenCharacterForge={onOpenCharacterForge}
            onBakeSceneToRealismOverlay={onBakeSceneToRealismOverlay}
            onExportDirectedMovie={onExportDirectedMovie}
            recordingMovie={recordingControlVideo}
            recordingPct={controlVideoPct}
            isDarkSky={isDarkSky}
            storageError={filmStorageError}
            persistenceBlocked={filmPersistenceBlocked}
            hasCorruptBackup={hasCorruptFilmBackup}
            onExportCorruptBackup={onExportCorruptFilmBackup}
            onConfirmOverwriteStorage={onConfirmOverwriteFilmStorage}
          />
        </TabPanel>

        {/* TAB 0: BLENDER-FREE STAGE & MULTI-CHARACTER FLOOR-PLAN CAST */}
        <TabPanel value="stage" className="flex flex-col gap-3.5">
              {/* Top Row: Indoor Room vs Outdoor World + Room Presets + Blocking Formations */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    role="group"
                    aria-label="Cinema stage venue mode"
                    className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                  >
                    <ToggleButton
                      pressed={stageConfig.mode === 'indoor_room'}
                      onClick={() => {
                        const clamped = stageConfig.marks.map((m) =>
                          clampMarkToStageBounds(m, 'indoor_room', stageConfig.roomId)
                        );
                        onChangeStageConfig({
                          ...stageConfig,
                          mode: 'indoor_room',
                          marks: clamped,
                        });
                      }}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                        stageConfig.mode === 'indoor_room'
                          ? isDarkSky
                            ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                            : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                          : mutedText
                      }`}
                    >
                      {stageConfig.mode === 'indoor_room' && (
                        <span aria-hidden="true">✓ </span>
                      )}
                      Indoor Stage
                    </ToggleButton>
                    <ToggleButton
                      pressed={stageConfig.mode === 'outdoor_world'}
                      onClick={() => {
                        const clamped = stageConfig.marks.map((m) =>
                          clampMarkToStageBounds(m, 'outdoor_world', stageConfig.roomId)
                        );
                        onChangeStageConfig({
                          ...stageConfig,
                          mode: 'outdoor_world',
                          marks: clamped,
                        });
                      }}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                        stageConfig.mode === 'outdoor_world'
                          ? isDarkSky
                            ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                            : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                          : mutedText
                      }`}
                    >
                      {stageConfig.mode === 'outdoor_world' && (
                        <span aria-hidden="true">✓ </span>
                      )}
                      Outdoor World
                    </ToggleButton>
                  </div>

                  {stageConfig.mode === 'indoor_room' && (
                    <div
                      role="group"
                      aria-label="Indoor room presets"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {INDOOR_ROOM_PRESETS.map((room) => {
                        const active = stageConfig.roomId === room.id;
                        return (
                          <ToggleButton
                            key={room.id}
                            pressed={active}
                            onClick={() => {
                              const nextRoomId: IndoorRoomPresetId = room.id;
                              const clamped = stageConfig.marks.map((m) =>
                                clampMarkToStageBounds(m, 'indoor_room', nextRoomId)
                              );
                              onChangeStageConfig({
                                ...stageConfig,
                                mode: 'indoor_room',
                                roomId: nextRoomId,
                                marks: clamped,
                              });
                            }}
                            className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap transition-colors studio-focus-ring ${
                              active
                                ? isDarkSky
                                  ? 'bg-sky-400 text-slate-950 border-2 border-sky-200 font-semibold underline underline-offset-2'
                                  : 'bg-slate-900 text-white border-2 border-slate-900 font-semibold underline underline-offset-2'
                                : `${subtleSurface} hover:border-slate-500`
                            }`}
                          >
                            {active && <span aria-hidden="true">✓ </span>}
                            {room.name}
                          </ToggleButton>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 1-Click Blocking Formations */}
                <div className="flex flex-wrap items-center gap-1">
                  <span className={`text-[11px] mr-0.5 ${mutedText}`}>Blocking:</span>
                  {BLOCKING_FORMATIONS.map((form) => (
                    <button
                      key={form.id}
                      type="button"
                      onClick={() => {
                        const nextMarks = applyBlockingFormationPreset(
                          stageConfig.marks,
                          form.id as BlockingFormationId,
                          stageConfig.mode,
                          stageConfig.roomId
                        );
                        onChangeStageConfig({ ...stageConfig, marks: nextMarks });
                      }}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md border cursor-pointer whitespace-nowrap transition-colors ${subtleSurface} hover:border-sky-400`}
                    >
                      {form.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Interactive Top-Down (x, z) Floor-Plan Map + Selected Cast Mark Inspector */}
              <div className="flex flex-col gap-3.5">
                {/* Interactive 2D Top-Down Architectural Floor Plan */}
                <div className="flex items-start gap-3">
                  <div className="w-[160px] shrink-0">
                    <Accessible2DPad
                      groupLabel="Top-down architectural floor plan mark editor"
                      padLabel={`Floor plan position for ${selectedMark.roleLabel}`}
                      value={[selectedMark.x, selectedMark.z]}
                      onChange={([x, z]) =>
                        updateSelectedMark({ enabled: true, x, z })
                      }
                      xRange={[-halfWidthM, halfWidthM]}
                      yRange={[-halfDepthM, halfDepthM]}
                      xLabel="X (m)"
                      yLabel="Z (m)"
                      step={0.5}
                      fineStep={0.1}
                      largeStep={1.5}
                      precision={1}
                      invertY={false}
                      isDark={isDarkSky}
                      padTestId="world-dock-floor-plan-pad"
                      valueText={`${selectedMark.roleLabel} floor position: X ${selectedMark.x.toFixed(1)} meters, Z ${selectedMark.z.toFixed(1)} meters`}
                      padClassName={`w-[160px] h-[112px] rounded-xl border border-border-control cursor-crosshair select-none touch-none overflow-hidden ${
                        isDarkSky ? 'bg-[#0d1118]' : 'bg-slate-100'
                      }`}
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 160 112"
                        className="w-full h-full pointer-events-none"
                      >
                        {/* Room Walls (3 solid walls + open +Z camera fourth wall) */}
                        <line
                          x1="8"
                          y1="8"
                          x2="152"
                          y2="8"
                          stroke={isDarkSky ? '#64748b' : '#475569'}
                          strokeWidth="2.5"
                        />
                        <line
                          x1="8"
                          y1="8"
                          x2="8"
                          y2="102"
                          stroke={isDarkSky ? '#64748b' : '#475569'}
                          strokeWidth="2.5"
                        />
                        <line
                          x1="152"
                          y1="8"
                          x2="152"
                          y2="102"
                          stroke={isDarkSky ? '#64748b' : '#475569'}
                          strokeWidth="2.5"
                        />
                        {/* Subtle center crosshairs */}
                        <line
                          x1="80"
                          y1="10"
                          x2="80"
                          y2="100"
                          stroke={isDarkSky ? '#1e293b' : '#cbd5e1'}
                          strokeDasharray="3 3"
                        />
                        <line
                          x1="10"
                          y1="56"
                          x2="150"
                          y2="56"
                          stroke={isDarkSky ? '#1e293b' : '#cbd5e1'}
                          strokeDasharray="3 3"
                        />
                        <text
                          x="80"
                          y="106"
                          textAnchor="middle"
                          fill={isDarkSky ? '#94a3b8' : '#475569'}
                          fontSize="8"
                          fontFamily="monospace"
                        >
                          ▲ CAMERA (+Z)
                        </text>

                        {/* Cast Marks + Facing Direction Vectors */}
                        {stageConfig.marks.map((mark) => {
                          const px = 14 + ((mark.x / halfWidthM + 1) * 0.5) * 132;
                          const py = 12 + ((mark.z / halfDepthM + 1) * 0.5) * 84;
                          const yawRad = (mark.yawDeg * Math.PI) / 180;
                          // +Z faces down in top-down SVG (+Y)
                          const tipX = px + Math.sin(yawRad) * 11;
                          const tipY = py + Math.cos(yawRad) * 11;
                          const isSelected = mark.id === selectedMark.id;
                          return (
                            <g key={mark.id} opacity={mark.enabled ? 1 : 0.28}>
                              {isSelected && (
                                <circle
                                  cx={px}
                                  cy={py}
                                  r="10"
                                  fill="none"
                                  stroke={mark.badgeColorHex}
                                  strokeWidth="1.5"
                                />
                              )}
                              <line
                                x1={px}
                                y1={py}
                                x2={tipX}
                                y2={tipY}
                                stroke={mark.badgeColorHex}
                                strokeWidth="2"
                                strokeLinecap="round"
                              />
                              <circle
                                cx={px}
                                cy={py}
                                r="5.2"
                                fill={mark.badgeColorHex}
                                stroke="#0b0e14"
                                strokeWidth="1.2"
                              />
                            </g>
                          );
                        })}
                      </svg>
                    </Accessible2DPad>
                  </div>

                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="text-xs font-semibold">Floor-Plan Map</span>
                    <span className={`text-[11px] leading-snug ${mutedText}`}>
                      Click, drag, or use arrow keys on the map to place {selectedMark.roleLabel} in (x, z) space.
                    </span>
                    <span className="text-[11px] font-mono-tabular text-[var(--color-accent-sky)]">
                      x={selectedMark.x.toFixed(1)}m · z={selectedMark.z.toFixed(1)}m
                    </span>
                  </div>
                </div>

                {/* Cast Slot Selector + Actor Picker + Sliders */}
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      role="group"
                      aria-label="Cast stage marks"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {stageConfig.marks.map((mark) => {
                        const isSel = mark.id === selectedMark.id;
                        const hasDedicatedGlb = Boolean(markGlbSlots?.[mark.id]);
                        return (
                          <ToggleButton
                            key={mark.id}
                            pressed={isSel}
                            onClick={() =>
                              onChangeStageConfig({
                                ...stageConfig,
                                selectedMarkId: mark.id,
                              })
                            }
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap transition-colors studio-focus-ring ${
                              isSel
                                ? isDarkSky
                                  ? 'bg-slate-100 text-slate-950 border-2 border-slate-100 font-semibold underline underline-offset-2'
                                  : 'bg-slate-900 text-white border-2 border-slate-900 font-semibold underline underline-offset-2'
                                : subtleSurface
                            }`}
                          >
                            {isSel && <span aria-hidden="true">✓</span>}
                            <span
                              aria-hidden="true"
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: mark.badgeColorHex,
                                opacity: mark.enabled ? 1 : 0.35,
                              }}
                            />
                            <span>{mark.roleLabel}</span>
                            {hasDedicatedGlb && (
                              <span
                                className={`px-1 py-0.2 rounded text-[9px] font-mono font-bold ${
                                  isSel
                                    ? isDarkSky
                                      ? 'bg-emerald-200/70 text-emerald-900'
                                      : 'bg-emerald-500/25 text-emerald-200'
                                    : 'bg-[var(--color-status-ok-bg)] text-[var(--color-status-healthy)]'
                                }`}
                              >
                                .GLB
                              </span>
                            )}
                          </ToggleButton>
                        );
                      })}

                      <ToggleButton
                        pressed={selectedMark.enabled}
                        onClick={() =>
                          updateSelectedMark({ enabled: !selectedMark.enabled })
                        }
                        className={`px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap studio-focus-ring ${
                          selectedMark.enabled
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : subtleSurface
                        }`}
                      >
                        {selectedMark.enabled && <span aria-hidden="true">✓ </span>}
                        On Stage
                      </ToggleButton>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectTab('cinema')}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-blue-600 text-white hover:bg-blue-700 text-xs font-medium cursor-pointer whitespace-nowrap"
                    >
                      <span>Camera &amp; FX</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3 items-end">
                    <label className="flex flex-col gap-1">
                      <span className={`text-[11px] ${mutedText}`}>Actor Model</span>
                      <select
                        aria-label="Selected mark actor model"
                        value={selectedMark.actorSource}
                        onChange={(e) =>
                          updateSelectedMark({
                            actorSource: e.target.value as CastActorSource,
                          })
                        }
                        className={`h-8 px-2 text-xs rounded-lg border border-border-control ${
                          isDarkSky
                            ? 'bg-[#11141b] text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400'
                            : 'bg-white text-slate-900 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-2 focus-visible:outline-blue-600'
                        }`}
                      >
                        {ACTOR_SOURCE_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.id === 'custom_glb'
                              ? markGlbSlots?.[selectedMark.id]
                                ? `Slot .GLB: ${markGlbSlots[selectedMark.id]!.filename}`
                                : `Dedicated .GLB Slot (${selectedMark.roleLabel})`
                              : opt.id === 'staged_sculpt'
                                ? `Sculpt: ${sculptActorLabel}`
                                : opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-[11px]">
                        <span className={mutedText}>Stage Left/Right (X)</span>
                        <span className="font-mono-tabular">{selectedMark.x.toFixed(1)}m</span>
                      </div>
                      <input
                        type="range"
                        min={-halfWidthM}
                        max={halfWidthM}
                        step={0.2}
                        value={selectedMark.x}
                        onChange={(e) =>
                          updateSelectedMark({ x: Number(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-[11px]">
                        <span className={mutedText}>Up/Downstage (Z)</span>
                        <span className="font-mono-tabular">{selectedMark.z.toFixed(1)}m</span>
                      </div>
                      <input
                        type="range"
                        min={-halfDepthM}
                        max={halfDepthM}
                        step={0.2}
                        value={selectedMark.z}
                        onChange={(e) =>
                          updateSelectedMark({ z: Number(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-[11px]">
                        <span className={mutedText}>Facing Yaw</span>
                        <span className="font-mono-tabular">{selectedMark.yawDeg}°</span>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={5}
                        value={selectedMark.yawDeg}
                        onChange={(e) =>
                          updateSelectedMark({ yawDeg: Number(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </label>
                  </div>

                  {/* Per-Actor Rigged .GLB Slot Bar (Independent Rigged .GLB per Lead / Co-Star / Backline / Stage Prop) */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border ${subtleSurface}`}
                  >
                    <input
                      ref={markGlbInputRef}
                      type="file"
                      accept=".glb,.gltf"
                      className="hidden"
                      aria-label={`Upload rigged GLB for ${selectedMark.roleLabel}`}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file || !onUploadMarkGlb) return;
                        setBusyMarkGlbId(selectedMark.id);
                        try {
                          await onUploadMarkGlb(selectedMark.id, file);
                          updateSelectedMark({
                            enabled: true,
                            actorSource: 'custom_glb',
                            customGlbName: file.name,
                          });
                        } finally {
                          setBusyMarkGlbId(null);
                        }
                      }}
                    />

                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-semibold whitespace-nowrap">
                        {selectedMark.roleLabel} .GLB Slot:
                      </span>
                      {markGlbSlots?.[selectedMark.id] ? (
                        <span className="text-[11px] font-mono-tabular text-[var(--color-status-healthy)] truncate max-w-[210px]">
                          {markGlbSlots[selectedMark.id]!.filename} (
                          {markGlbSlots[selectedMark.id]!.boneCount} bones ·{' '}
                          {markGlbSlots[selectedMark.id]!.clipNames.length} clips)
                        </span>
                      ) : (
                        <span className={`text-[11px] ${mutedText}`}>
                          No dedicated .GLB mounted ({Object.keys(markGlbSlots ?? {}).length}/4 cast slots filled)
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {markGlbSlots?.[selectedMark.id] &&
                        markGlbSlots[selectedMark.id]!.clipNames.length > 0 && (
                          <select
                            aria-label={`Animation clip for ${selectedMark.roleLabel}`}
                            value={selectedMark.customGlbClipIndex ?? 0}
                            onChange={(e) =>
                              updateSelectedMark({
                                customGlbClipIndex: Number(e.target.value),
                              })
                            }
                            className={`h-7 px-1.5 text-[11px] rounded border border-border-control ${
                              isDarkSky
                                ? 'bg-[#11141b] text-slate-100'
                                : 'bg-white text-slate-900'
                            }`}
                          >
                            {markGlbSlots[selectedMark.id]!.clipNames.map(
                              (clipName, idx) => (
                                <option key={`${clipName}-${idx}`} value={idx}>
                                  Clip: {clipName}
                                </option>
                              )
                            )}
                          </select>
                        )}

                      {onUploadMarkGlb && (
                        <button
                          type="button"
                          disabled={busyMarkGlbId === selectedMark.id}
                          onClick={() => markGlbInputRef.current?.click()}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[var(--color-accent-sky)] text-[var(--color-accent-sky-on-fill)] hover:brightness-105 text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          <Upload className="w-3 h-3" />
                          <span>Upload .GLB → {selectedMark.roleLabel}</span>
                        </button>
                      )}

                      {onBakeSculptToMarkGlb && (
                        <button
                          type="button"
                          disabled={busyMarkGlbId === selectedMark.id}
                          onClick={async () => {
                            setBusyMarkGlbId(selectedMark.id);
                            try {
                              await onBakeSculptToMarkGlb(selectedMark.id);
                              updateSelectedMark({
                                enabled: true,
                                actorSource: 'custom_glb',
                              });
                            } finally {
                              setBusyMarkGlbId(null);
                            }
                          }}
                          className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md border text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                            isDarkSky
                              ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300 hover:bg-emerald-500/25'
                              : 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                          }`}
                        >
                          <span>Stamp Rigged Sculpt → {selectedMark.roleLabel}</span>
                        </button>
                      )}

                      {onOpenCharacterForge && (
                        <button
                          type="button"
                          onClick={() => onOpenCharacterForge(selectedMark.id)}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                        >
                          <span>Forge Hero .GLB</span>
                        </button>
                      )}

                      {markGlbSlots?.[selectedMark.id] && onFocusMarkCamera && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              onFocusMarkCamera(selectedMark.id, 'face')
                            }
                            className={`h-7 px-2 rounded-md border text-[11px] font-medium cursor-pointer whitespace-nowrap ${subtleSurface}`}
                          >
                            Face Close-Up
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onFocusMarkCamera(selectedMark.id, 'full')
                            }
                            className={`h-7 px-2 rounded-md border text-[11px] font-medium cursor-pointer whitespace-nowrap ${subtleSurface}`}
                          >
                            Full Shot
                          </button>
                        </>
                      )}

                      {markGlbSlots?.[selectedMark.id] && onClearMarkGlb && (
                        <button
                          type="button"
                          onClick={() => {
                            onClearMarkGlb(selectedMark.id);
                            if (selectedMark.actorSource === 'custom_glb') {
                              updateSelectedMark({
                                customGlbName: undefined,
                                customGlbClipIndex: undefined,
                              });
                            }
                          }}
                          className={`h-7 px-2 rounded-md border text-[11px] cursor-pointer ${subtleSurface}`}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
        </TabPanel>

          {/* TAB 1: CAMERA RIG, 60FPS BEAT-REACTIVE FX & 1-CLICK WAN 2.2 SHOT PACK */}
          <TabPanel value="cinema" className="flex flex-col gap-3">
              {/* Row 1: Camera Rails + Play/Pause + Lens + 2.39:1 Scope + Shot Scrub */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                    role="group"
                    aria-label="Cinema camera rig"
                  >
                    {(
                      [
                        ['free', 'Free'],
                        ['crane', 'Crane'],
                        ['dolly', 'Dolly'],
                        ['orbit', '360° Flyby'],
                        ['canyon', stageConfig.mode === 'indoor_room' ? 'Push-In' : 'Canyon'],
                      ] as [CinemaRigMode, string][]
                    ).map(([rigId, label]) => {
                      const active = cinema.rigMode === rigId;
                      return (
                        <ToggleButton
                          key={rigId}
                          pressed={active}
                          onClick={() =>
                            onChangeCinema({
                              ...cinema,
                              rigMode: rigId,
                              playing: rigId !== 'free',
                            })
                          }
                          className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors studio-focus-ring ${
                            active
                              ? isDarkSky
                                ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                                : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                              : mutedText
                          }`}
                        >
                          {active && <span aria-hidden="true">✓ </span>}
                          {label}
                        </ToggleButton>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={onToggleCinemaPlay}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 text-white hover:bg-slate-700 border border-slate-700 cursor-pointer whitespace-nowrap"
                  >
                    {cinema.playing && cinema.rigMode !== 'free' ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause Rail</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Roll Rail</span>
                      </>
                    )}
                  </button>

                  <div
                    role="group"
                    aria-label="Camera focal length"
                    className="flex items-center gap-1"
                  >
                    {([24, 35, 50, 85] as const).map((mm) => {
                      const active = cinema.focalLengthMm === mm;
                      return (
                        <ToggleButton
                          key={mm}
                          pressed={active}
                          onClick={() => onChangeCinema({ ...cinema, focalLengthMm: mm })}
                          className={`px-2 py-1 text-xs font-mono-tabular rounded-md border cursor-pointer whitespace-nowrap studio-focus-ring ${
                            active
                              ? isDarkSky
                                ? 'bg-slate-100 text-slate-950 border-2 border-slate-100 font-semibold underline underline-offset-2'
                                : 'bg-slate-900 text-white border-2 border-slate-900 font-semibold underline underline-offset-2'
                              : subtleSurface
                          }`}
                        >
                          {active && <span aria-hidden="true">✓ </span>}
                          {mm}mm
                        </ToggleButton>
                      );
                    })}
                  </div>

                  <ToggleButton
                    pressed={cinema.letterbox}
                    onClick={() =>
                      onChangeCinema({ ...cinema, letterbox: !cinema.letterbox })
                    }
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap studio-focus-ring ${
                      cinema.letterbox
                        ? isDarkSky
                          ? 'bg-slate-100 text-slate-950 border-2 border-slate-100 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white border-2 border-slate-900 font-semibold underline underline-offset-2'
                        : subtleSurface
                    }`}
                  >
                    {cinema.letterbox && <span aria-hidden="true">✓ </span>}
                    2.39:1 Scope
                  </ToggleButton>
                </div>

                {/* 1-Click Blender-Free Wan 2.2 Shot Pack + Continuous AOV control_video & 48 GB GPU Handoff */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onCaptureShotPack}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Snap Start/End PNGs</span>
                  </button>

                  {onCaptureShotPackWithControlVideo && (
                    <button
                      type="button"
                      disabled={recordingControlVideo}
                      onClick={() => void onCaptureShotPackWithControlVideo()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>
                        {recordingControlVideo
                          ? `Recording AOV ${controlVideoPct}%...`
                          : 'Record Pack + AOV control_video'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onSendShotPackToCloudGpu}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                      isDarkSky
                        ? 'bg-sky-400 text-slate-950 border-sky-400 hover:bg-sky-300'
                        : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>
                      {latestShotPack ? 'Queue Pack in 48 GB GPU' : 'Shot Pack → 48 GB GPU'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Row 2: 60fps Beat-Reactive FX Presets + BPM + Ruskin Intensity + Shot Scrub */}
              <div
                className={`flex flex-col gap-3 pt-2.5 border-t ${
                  isDarkSky ? 'border-slate-800' : 'border-slate-200'
                }`}
              >
                <div
                  role="group"
                  aria-label="Beat-reactive FX presets"
                  className="flex flex-wrap items-center gap-1"
                >
                  <span className={`text-xs font-medium mr-1 ${mutedText}`}>
                    60fps Beat FX:
                  </span>
                  {BEAT_FX_PRESETS.map((fx) => {
                    const active = stageConfig.beatFx.preset === fx.id;
                    return (
                      <ToggleButton
                        key={fx.id}
                        pressed={active}
                        onClick={() =>
                          onChangeStageConfig({
                            ...stageConfig,
                            beatFx: {
                              ...stageConfig.beatFx,
                              preset: fx.id as BeatFxPresetId,
                              accentHex: fx.defaultAccentHex,
                            },
                          })
                        }
                        className={`px-2 py-1 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap transition-colors studio-focus-ring ${
                          active
                            ? isDarkSky
                              ? 'bg-sky-400 text-slate-950 border-2 border-sky-200 font-semibold underline underline-offset-2'
                              : 'bg-slate-900 text-white border-2 border-slate-900 font-semibold underline underline-offset-2'
                            : subtleSurface
                        }`}
                      >
                        {active && <span aria-hidden="true">✓ </span>}
                        {fx.label}
                      </ToggleButton>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-[11px]">
                      <span className={mutedText}>Tempo</span>
                      <span className="font-mono-tabular">{stageConfig.beatFx.bpm} BPM</span>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={180}
                      step={2}
                      value={stageConfig.beatFx.bpm}
                      onChange={(e) =>
                        onChangeStageConfig({
                          ...stageConfig,
                          beatFx: {
                            ...stageConfig.beatFx,
                            bpm: Number(e.target.value),
                          },
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-[11px]">
                      <span className={mutedText}>Ruskin Cap</span>
                      <span className="font-mono-tabular">
                        {Math.round(stageConfig.beatFx.intensity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.15}
                      max={RUSKIN_MAX_LUMINANCE}
                      step={0.02}
                      value={stageConfig.beatFx.intensity}
                      onChange={(e) =>
                        onChangeStageConfig({
                          ...stageConfig,
                          beatFx: {
                            ...stageConfig.beatFx,
                            intensity: Math.min(
                              RUSKIN_MAX_LUMINANCE,
                              Number(e.target.value)
                            ),
                          },
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <div className="flex justify-between text-[11px]">
                      <span className={mutedText}>Shot Scrub</span>
                      <span className="font-mono-tabular">
                        {Math.round(cinema.progress * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={cinema.progress}
                      onChange={(e) =>
                        onChangeCinema({
                          ...cinema,
                          rigMode: cinema.rigMode === 'free' ? 'crane' : cinema.rigMode,
                          playing: false,
                          progress: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-full"
                    />
                  </label>
                </div>
              </div>

              {/* Compact Shot Pack + Continuous AOV control_video Status Line when captured */}
              {latestShotPack && (
                <div
                  className={`flex items-center justify-between gap-2 pt-1.5 border-t text-xs font-mono-tabular ${
                    isDarkSky
                      ? 'border-slate-800 text-emerald-300'
                      : 'border-slate-200 text-emerald-700'
                  }`}
                >
                  <span className="truncate">
                    Shot Pack Ready: {latestShotPack.title} · Start/Mid/End +{' '}
                    {latestShotPack.controlVideoDataUrl
                      ? `Continuous Depth+Normal control_video (${latestShotPack.controlVideoFrameCount ?? 0}f @ ${latestShotPack.controlVideoFps ?? 24}fps)`
                      : 'Static Depth/Normal AOV'}{' '}
                    · VACE {latestShotPack.recommendedVaceStrength.toFixed(2)}
                  </span>
                  <span className="shrink-0">
                    {latestShotPack.controlVideoDataUrl
                      ? '4 PNGs + AOV .WebM'
                      : '4/4 PNGs verified'}
                  </span>
                </div>
              )}
          </TabPanel>

          {/* TAB 2: SYNTHESIZE OUTDOOR WORLD */}
          <TabPanel value="synthesize" className="flex flex-col gap-3">
              <form
                onSubmit={handleSubmit}
                className="flex flex-wrap items-center gap-2"
              >
                <div
                  className={`flex items-center p-0.5 rounded-lg border shrink-0 ${subtleSurface}`}
                  role="group"
                  aria-label="World synthesis mode"
                >
                  <ToggleButton
                    pressed={synthMode === 'generate'}
                    onClick={() => setSynthMode('generate')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
                      synthMode === 'generate'
                        ? isDarkSky
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {synthMode === 'generate' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    New World
                  </ToggleButton>
                  <ToggleButton
                    pressed={synthMode === 'mutate'}
                    onClick={() => setSynthMode('mutate')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
                      synthMode === 'mutate'
                        ? isDarkSky
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {synthMode === 'mutate' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    Evolve Current
                  </ToggleButton>
                </div>

                <label htmlFor="world-prompt-input" className="sr-only">
                  Describe a 3D game level or film world
                </label>
                <input
                  id="world-prompt-input"
                  type="text"
                  value={prompt}
                  onChange={(e) => {
                    setPrompt(e.target.value);
                    if (validationMsg) setValidationMsg(null);
                  }}
                  placeholder={
                    synthMode === 'generate'
                      ? 'Describe an outdoor world or film location (e.g., sunken jade canyon with brass aqueducts at sunset)...'
                      : 'Describe how to evolve this world (e.g., flood the valley into a twilight archipelago)...'
                  }
                  className={`flex-1 min-w-[200px] h-9 px-3.5 text-sm font-medium rounded-lg border border-border-control placeholder:font-normal placeholder:text-text-placeholder focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    isDarkSky
                      ? 'bg-[#11141b] text-slate-100'
                      : 'bg-white text-slate-900'
                  }`}
                />

                <button
                  type="submit"
                  disabled={synthesizing}
                  onClick={() => {
                    if (stageConfig.mode !== 'outdoor_world') {
                      onChangeStageConfig({ ...stageConfig, mode: 'outdoor_world' });
                    }
                  }}
                  className="h-9 px-4 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {synthesizing ? 'Synthesizing...' : 'Synthesize'}
                </button>
              </form>

              <StatusRegion variant="alert" collapseWhenEmpty>
                {(validationMsg || synthError) && (
                  <p className="text-xs font-medium text-[var(--color-status-danger)]">
                    {validationMsg ?? synthError}
                  </p>
                )}
              </StatusRegion>

              {/* Seed Worlds + Zero-Token Mutator */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Outdoor world archetypes"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  <span className={`text-xs font-medium mr-1 ${mutedText}`}>Outdoor Worlds:</span>
                  {WORLD_ARCHETYPES.map((arch) => {
                    const isCurrent =
                      stageConfig.mode === 'outdoor_world' && world.id === arch.id;
                    return (
                      <ToggleButton
                        key={arch.id}
                        pressed={isCurrent}
                        onClick={() => {
                          setVariants([]);
                          onChangeStageConfig({
                            ...stageConfig,
                            mode: 'outdoor_world',
                          });
                          onReplaceWorld(structuredClone(arch));
                        }}
                        className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
                          isCurrent
                            ? isDarkSky
                              ? 'bg-slate-100 text-slate-950 border-2 border-slate-100 font-semibold underline underline-offset-2'
                              : 'bg-slate-900 text-white border-2 border-slate-900 font-semibold underline underline-offset-2'
                            : isDarkSky
                              ? 'bg-[#212633] border-slate-700 text-slate-200 hover:bg-[#2a3142]'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {isCurrent && <span aria-hidden="true">✓ </span>}
                        {arch.name.split(' ')[0]}
                      </ToggleButton>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onChangeStageConfig({ ...stageConfig, mode: 'outdoor_world' });
                      handleMutateZeroToken();
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      isDarkSky
                        ? 'bg-blue-500/15 border-blue-400/40 text-blue-300 hover:bg-blue-500/25'
                        : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
                    }`}
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    <span>Mutate 4 Worlds (0 Tokens)</span>
                  </button>
                  <button
                    type="button"
                    onClick={onSendWorldToGameEngine}
                    className={`flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      isDarkSky
                        ? 'bg-sky-500/15 border-sky-400/40 text-sky-300 hover:bg-sky-500/25'
                        : 'bg-sky-50 border-sky-200 text-sky-700 hover:bg-sky-100'
                    }`}
                  >
                    <Gamepad2 className="w-3.5 h-3.5" />
                    <span>Send to Game Engine</span>
                  </button>
                </div>
              </div>

              {variants.length > 0 && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  {variants.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        onChangeStageConfig({ ...stageConfig, mode: 'outdoor_world' });
                        onReplaceWorld(structuredClone(v.world));
                      }}
                      className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                        isDarkSky
                          ? 'bg-[#212633] border-slate-700 hover:border-blue-400'
                          : 'bg-slate-50 border-slate-200 hover:border-slate-900 hover:bg-white'
                      }`}
                    >
                      <div className="text-xs font-semibold truncate">{v.label}</div>
                      <div className={`text-[11px] truncate ${mutedText}`}>{v.subtitle}</div>
                    </button>
                  ))}
                </div>
              )}

              <div
                className={`flex flex-wrap items-center justify-between gap-2 pt-1 border-t text-xs font-mono-tabular ${
                  isDarkSky
                    ? 'border-slate-800 text-slate-400'
                    : 'border-slate-100 text-slate-500'
                }`}
              >
                <span>
                  SWG-Wire: {econ.wireTokens} tokens · {econ.vsJsonSavingsPct}% leaner than JSON ·{' '}
                  {econ.vsSceneCompressionX.toLocaleString()}× denser than USD/OBJ
                </span>
                <span>
                  {lastSynthMeta
                    ? `AI world synthesis: ${lastSynthMeta.outputTokens} tokens in ${(lastSynthMeta.latencyMs / 1000).toFixed(1)}s`
                    : `Local world compile: ${compiled.compileTimeMs}ms`}
                </span>
              </div>
          </TabPanel>

          {/* TAB 3: WORLD MANIFOLD, GEOLOGY & SWG-WIRE */}
          <TabPanel value="latent" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="World manifold sub-view"
                  className={`flex items-center p-0.5 rounded-lg border ${subtleSurface}`}
                >
                  <ToggleButton
                    pressed={latentSubView === 'manifold'}
                    onClick={() => {
                      onChangeStageConfig({ ...stageConfig, mode: 'outdoor_world' });
                      setLatentSubView('manifold');
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                      latentSubView === 'manifold'
                        ? isDarkSky
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {latentSubView === 'manifold' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    Biome &amp; Sliders
                  </ToggleButton>
                  <ToggleButton
                    pressed={latentSubView === 'geology'}
                    onClick={() => {
                      onChangeStageConfig({ ...stageConfig, mode: 'outdoor_world' });
                      setLatentSubView('geology');
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                      latentSubView === 'geology'
                        ? isDarkSky
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {latentSubView === 'geology' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    Geology &amp; NavMesh
                  </ToggleButton>
                  <ToggleButton
                    pressed={latentSubView === 'wire'}
                    onClick={() => setLatentSubView('wire')}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap studio-focus-ring ${
                      latentSubView === 'wire'
                        ? isDarkSky
                          ? 'bg-slate-100 text-slate-950 font-semibold underline underline-offset-2'
                          : 'bg-slate-900 text-white font-semibold underline underline-offset-2'
                        : mutedText
                    }`}
                  >
                    {latentSubView === 'wire' && (
                      <span aria-hidden="true">✓ </span>
                    )}
                    SWG-Wire
                  </ToggleButton>
                </div>

                <div className="flex items-center gap-2">
                  <ToggleButton
                    pressed={liveActors}
                    onClick={onToggleLiveActors}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap studio-focus-ring ${
                      liveActors
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : subtleSurface
                    }`}
                  >
                    {liveActors && <span aria-hidden="true">✓ </span>}
                    Outdoor Fauna
                  </ToggleButton>
                  <CompactPillButton
                    onClick={onResetOverview}
                    className={`rounded-lg text-xs font-medium hover:underline whitespace-nowrap ${mutedText}`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Camera</span>
                  </CompactPillButton>
                </div>
              </div>

              {latentSubView === 'manifold' && (
                <div className="flex flex-col gap-4">
                  <div>
                    <LatentWorldPad
                      coords={world.latentCoords}
                      onChange={(coords) => {
                        onChangeStageConfig({ ...stageConfig, mode: 'outdoor_world' });
                        onSampleLatent(coords);
                      }}
                      blendSummary={latentBlendSummary}
                      isDark={isDarkSky}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Elevation Relief</span>
                        <span className="font-mono-tabular">
                          {world.terrain.elevation.toFixed(0)}m
                        </span>
                      </div>
                      <input
                        type="range"
                        min={6}
                        max={34}
                        step={1}
                        value={world.terrain.elevation}
                        onChange={(e) => patchTerrain({ elevation: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Water / Cloud Level</span>
                        <span className="font-mono-tabular">
                          {world.terrain.waterLevel.toFixed(1)}m
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-2.5}
                        max={9.5}
                        step={0.3}
                        value={world.terrain.waterLevel}
                        onChange={(e) => patchTerrain({ waterLevel: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Terrace Strata</span>
                        <span className="font-mono-tabular">
                          {world.terrain.terraceSteps === 0
                            ? 'Smooth'
                            : `${world.terrain.terraceSteps} tiers`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={10}
                        step={1}
                        value={world.terrain.terraceSteps}
                        onChange={(e) => patchTerrain({ terraceSteps: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Ridge Sharpness</span>
                        <span className="font-mono-tabular">
                          {Math.round(world.terrain.ridgeWeight * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={world.terrain.ridgeWeight}
                        onChange={(e) => patchTerrain({ ridgeWeight: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Flora Density</span>
                        <span className="font-mono-tabular">
                          {Math.round(world.biome.floraDensity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={world.biome.floraDensity}
                        onChange={(e) => patchBiome({ floraDensity: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <div className="flex justify-between text-xs">
                        <span className={mutedText}>Time of Day</span>
                        <span className="font-mono-tabular">
                          {world.atmosphere.timeOfDay.toFixed(1)}h
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={23.9}
                        step={0.2}
                        value={world.atmosphere.timeOfDay}
                        onChange={(e) => patchAtmosphere({ timeOfDay: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </label>
                  </div>
                </div>
              )}

              {latentSubView === 'geology' && (
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-mono-tabular ${mutedText}`}>
                      Walkable {compiled.physics.walkablePct}% · Max Relief {compiled.physics.maxReliefM}m ·
                      Water {compiled.physics.waterPct}% · Vista {compiled.physics.vistaScore}/100
                    </span>
                    <ToggleButton
                      pressed={showDiagnostics}
                      onClick={onToggleDiagnostics}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer transition-colors whitespace-nowrap studio-focus-ring ${
                        showDiagnostics
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : subtleSurface
                      }`}
                    >
                      {showDiagnostics && <span aria-hidden="true">✓ </span>}
                      NavMesh Overlay
                    </ToggleButton>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        {
                          id: 'hydraulic_erosion',
                          title: 'Hydraulic Erosion',
                          desc: 'Carve water gullies & fans',
                        },
                        {
                          id: 'thermal_weathering',
                          title: 'Thermal Weathering',
                          desc: 'Relax sheer cliff slopes',
                        },
                        {
                          id: 'carve_game_paths',
                          title: 'Carve Game Paths',
                          desc: 'Link landmarks with trails',
                        },
                        {
                          id: 'tectonic_uplift',
                          title: 'Tectonic Uplift',
                          desc: 'Amplify ridges & cinema relief',
                        },
                      ] as const
                    ).map((goal) => (
                      <button
                        key={goal.id}
                        type="button"
                        onClick={() => {
                          onChangeStageConfig({ ...stageConfig, mode: 'outdoor_world' });
                          onCoEvolveGeology(goal.id);
                        }}
                        className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${subtleSurface} hover:border-blue-400`}
                      >
                        <div className="text-xs font-semibold">{goal.title}</div>
                        <div className={`text-[11px] truncate ${mutedText}`}>{goal.desc}</div>
                      </button>
                    ))}
                  </div>

                  <StatusRegion variant="status" collapseWhenEmpty>
                    {lastGeologyResult && (
                      <p className={`text-xs font-mono-tabular ${mutedText}`}>
                        Co-evolved ({lastGeologyResult.objective.replace(/_/g, ' ')}): walkable{' '}
                        {lastGeologyResult.before.walkablePct}% → {lastGeologyResult.after.walkablePct}% in{' '}
                        {lastGeologyResult.elapsedMs}ms (0 tokens)
                      </p>
                    )}
                  </StatusRegion>
                </div>
              )}

              {latentSubView === 'wire' && (
                <div className="flex flex-col gap-2">
                  <textarea
                    aria-label="SWG-Wire symbolic world genome"
                    aria-invalid={wireCompileErrors.length > 0}
                    value={wireDraft}
                    onChange={(e) => setWireDraft(e.target.value)}
                    rows={4}
                    className={`w-full rounded-xl border p-2.5 text-xs font-mono-tabular resize-none ${
                      wireCompileErrors.length > 0
                        ? 'border-rose-500/70 focus-visible:outline-2 focus-visible:outline-rose-500'
                        : 'border-border-control focus-visible:outline-2 focus-visible:outline-blue-600'
                    } ${
                      isDarkSky
                        ? 'bg-[#11141b] text-slate-200'
                        : 'bg-slate-50 text-slate-800'
                    }`}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-mono-tabular ${mutedText}`}>
                      {econ.wireTokens} tokens · compiles terrain, landmarks, flora &amp; rigged actors
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyWire}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${subtleSurface}`}
                      >
                        {wireCopied ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{wireCopied ? 'Copied' : 'Copy Wire'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const parsed = parseSwgWireStrict(wireDraft, world.name);
                          if (!parsed.ok) {
                            setWireCompileErrors(parsed.errors);
                            return;
                          }
                          setWireCompileErrors([]);
                          onChangeStageConfig({ ...stageConfig, mode: 'outdoor_world' });
                          onReplaceWorld(parsed.genome);
                        }}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 cursor-pointer whitespace-nowrap"
                      >
                        Compile World
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <StatusRegion variant="alert" collapseWhenEmpty>
                {wireCompileErrors.length > 0 && (
                  <div
                    data-testid="swg-wire-validation-errors"
                    className={`rounded-lg border p-3 flex flex-col gap-2 ${
                      isDarkSky
                        ? 'bg-rose-950/40 border-rose-500/30'
                        : 'bg-rose-50 border-rose-300'
                    }`}
                  >
                    <div
                      className={`flex items-center gap-2 text-xs font-semibold ${
                        isDarkSky ? 'text-rose-300' : 'text-rose-700'
                      }`}
                    >
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          isDarkSky ? 'text-rose-400' : 'text-rose-600'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        Compile blocked: {wireCompileErrors.length} validation{' '}
                        {wireCompileErrors.length === 1 ? 'error' : 'errors'}
                      </span>
                    </div>
                    <div
                      className={`flex flex-col gap-1.5 text-[11px] font-mono-tabular leading-snug ${
                        isDarkSky ? 'text-rose-200/90' : 'text-rose-900'
                      }`}
                    >
                      {wireCompileErrors.map((err, idx) => (
                        <div
                          key={`${err.line}-${err.section}-${err.field}-${idx}`}
                          className={`rounded border px-2 py-1.5 ${
                            isDarkSky
                              ? 'bg-rose-950/50 border-rose-500/20'
                              : 'bg-white/80 border-rose-200'
                          }`}
                        >
                          {err.line > 0
                            ? `Line ${err.line} (${err.section}: ${err.field}): ${err.message}`
                            : `(${err.section}: ${err.field}): ${err.message}`}
                        </div>
                      ))}
                    </div>
                    <p className={`text-[11px] ${mutedText}`}>
                      Active world {world.name} was not changed.
                    </p>
                  </div>
                )}
              </StatusRegion>
          </TabPanel>

          {/* TAB 4: GAME PLAYTEST WALKTHROUGH */}
          <TabPanel value="playtest" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Compass className="w-4 h-4 text-blue-500 shrink-0" />
                  <span className="font-semibold">
                    First-Person {stageConfig.mode === 'indoor_room' ? 'Stage' : 'World'} Walkthrough
                  </span>
                  <span className={mutedText}>
                    · W A S D / Arrows to walk · Shift to sprint · Drag scene to look around
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {stageConfig.mode === 'outdoor_world' && (
                    <ToggleButton
                      pressed={showDiagnostics}
                      onClick={onToggleDiagnostics}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap studio-focus-ring ${
                        showDiagnostics
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : subtleSurface
                      }`}
                    >
                      {showDiagnostics && <span aria-hidden="true">✓ </span>}
                      NavMesh
                    </ToggleButton>
                  )}
                  <button
                    type="button"
                    onClick={onExitPlaytest}
                    className="px-3 py-1 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    Exit Walkthrough
                  </button>
                </div>
              </div>

              {stageConfig.mode === 'outdoor_world' && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-xs ${mutedText}`}>Inspect Landmarks:</span>
                  {compiled.landmarks.map((lm) => (
                    <button
                      key={lm.id}
                      type="button"
                      onClick={() => {
                        onExitPlaytest();
                        onFocusLandmark(lm.id);
                      }}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${subtleSurface}`}
                    >
                      {lm.name}
                    </button>
                  ))}
                </div>
              )}
          </TabPanel>
      </div>
      </Tabs>
    </aside>
  );
}
