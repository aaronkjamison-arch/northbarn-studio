import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SEED_ARCHETYPES } from './engine/archetypes';
import {
  bakeKineticPoseToGenome,
  DEFAULT_KINETIC_CONFIG,
  type KineticRigConfig,
} from './engine/kineticRig';
import { sampleLatentManifold } from './engine/latentSpace';
import { compileSemanticGenome } from './engine/meshCompiler';
import {
  analyzeGenomePhysics,
  coEvolveGenomePhysics,
  type CoEvolutionResult,
  type PhysicsObjective,
} from './engine/physicsSolver';
import {
  DEFAULT_LATENT_MODULATORS,
  type GlobalCompilerMode,
  type LatentModulators,
  type SemanticGenome,
  type StudioBackdropPreset,
  type ViewportShadingMode,
} from './engine/semanticGenome';
import { computeTokenEconomy } from './engine/smgWire';
import type { ImportedGlbAsset } from './engine/importedGlbStore';
import { installLazyHeadlessCharacterForgeApi } from './engine/characterForge/headlessCharacterForgeBridge';
import type { HumanoidClipName } from './engine/characterForge/types';
import type {
  ActiveRendererBackend,
  RendererBackendPreference,
  WebGpuProbeReport,
} from './engine/webgpuEngine';
import type {
  EngineDockTab,
  EngineRuntimeMode,
  PhysicsSubTab,
} from './components/EngineDock';
import type { EcsGraphViewportHandle } from './components/EcsGraphViewport';
import { StatusRegion } from './components/ui/StatusRegion';
import { ModalDialog } from './components/ui/ModalDialog';
import { SkipLink } from './components/a11y/SkipLink';
import { ResponsiveAppShell } from './components/a11y/ResponsiveLayout';
import {
  resolveMainLandmarkId,
  useRouteMainFocus,
} from './components/northbarn/StudioPageShell';
import {
  formatStudioDocumentTitle,
  useDocumentTitle,
} from './hooks/useDocumentTitle';
import { flushAllBufferedStudioInputs } from './hooks/useBufferedValue';
import {
  captureViewportCanvasPng,
  postSynthesisJson,
  resolveEcsSynthesisTelemetry,
  type ViewportCaptureResult,
} from './utils/workbenchSynthesis';
import {
  isEditableTarget,
  matchesShortcutKey,
  useKeyboardShortcuts,
} from './hooks/useKeyboardShortcuts';
import {
  computeContextBreakdown,
  estimateTokens,
  formatArgsSummary,
  LIVE_TOOL_SPECS,
  summarizeToolStats,
  type DirectorMissionPreset,
  type ToolCallStep,
  type TraceSpan,
  type TraceTurn,
} from './agent/pairRuntime';
import {
  buildSimulatedCheaterAttempt,
  enforceTaskGuardOnPlan,
  verifyShotPackArtifactReceipt,
  type GuardIntervention,
  type RawCandidateStep,
} from './agent/taskGuard';
import type {
  CustomHeroMountScope,
  EngineCameraMode,
  PhysicsEngineViewportHandle,
} from './components/PhysicsEngineViewport';
import type { ReferenceImagePayload } from './components/StudioDock';
import {
  mapRigAngleLabelToCameraPreset,
  type CameraPreset,
} from './components/studioCameraPresets';
import type { StudioViewportHandle } from './components/StudioViewport';
import { getWorkspaceCompilationFlags } from './hub/workspaceCompilationGate';
import {
  DomainValidationError,
  MAX_BEAT_NUMBER,
  VALID_AGE_COACHING_TIER_IDS,
  VALID_AGE_COACHING_TIER_ID_SET,
  VALID_BEAT_FX_PRESET_IDS,
  VALID_BEAT_FX_PRESET_ID_SET,
  VALID_BLOCKING_FORMATION_IDS,
  VALID_BLOCKING_FORMATION_ID_SET,
  VALID_CINEMA_RIG_MODES,
  VALID_CINEMA_RIG_MODE_SET,
  VALID_ECS_CARTRIDGE_IDS,
  VALID_HBHL_CLUB_ABBRS,
  VALID_HBHL_PLAY_IDS,
  VALID_INDOOR_ROOM_IDS,
  VALID_INDOOR_ROOM_ID_SET,
  VALID_STAGE_MODES,
  VALID_STAGE_MODE_SET,
  VALID_WORKSPACES,
  VALID_WORKSPACE_SET,
  parseAllowlistedEnum,
} from './hub/studioValidators';
import { TopBar, type DockTab, type StudioWorkspace } from './components/TopBar';
import { NorthBarnTopBar } from './components/northbarn/NorthBarnTopBar';
import type { JarvisProposalSaveStatus } from './components/northbarn/JarvisSideSnapDock';
import { UnifiedHubLanding } from './components/northbarn/UnifiedHubLanding';
import {
  appendScopedJarvisMessage,
  applyOsProofBounce,
  applyOsProofManualSignOff,
  approveStudioStage,
  autoFinishStudioStages,
  bounceBackStudioStage,
  buildGameAntiCheatReceipt,
  canApproveAppStage7,
  canApproveFilmStage7,
  canApproveGameStage6,
  createInitialNorthBarnMultiStudioState,
  getStageApprovalGate,
  generateMultiAngleVaultSuite,
  getScopedPermanentNotes,
  importDriveFileToStudioVault,
  isStudioStageUnlocked,
  reconcileAppStudioRoomState,
  reconcileFilmStudioRoomState,
  reconcileGameStudioRoomState,
  resolveGameStudioEngineLaunchPayload,
  runOsProofTaskGuardSpoofTest,
  sanitizeGameArmedMagicTricks,
  selectStudioProjectPreset,
  STUDIO_STAGE_DEFINITIONS,
  STUDIO_VISUAL_ASSETS,
  toggleArmedStageMagicTrick,
  updateFilmSceneBlock,
  type DirectorMode,
  type FilmSceneBlockCard,
  type GameDivisionRuleFence,
  type IsolatedStudioId,
  type IsolatedStudioRoomState,
  type JarvisAttachment,
  type JarvisScopeId,
  type NorthBarnMultiStudioState,
  type PermanentStudioNote,
  type SnapDockTabId,
  type TeaStemMixLevels,
  type VaultEntitySheet,
} from './hub/northBarnStudioStore';
import { ContinuityVaultInspectorModal } from './components/northbarn/ContinuityVaultInspectorModal';
import {
  SqliteSyncInspectorDrawer,
  type SqliteWalLogEntry,
} from './components/northbarn/SqliteSyncInspectorDrawer';
import {
  createPerStudioDebounceScheduler,
  deleteAgentMemoryFromSqlite,
  deleteContinuityEntityFromSqlite,
  deriveSqlitePersistenceStatus,
  evaluateFrontendBackendGitDrift,
  fetchSqliteHubStatus,
  getClientGitSha,
  loadAllPersistedStudioStateFromSqlite,
  saveAgentMemoryToSqlite,
  saveContinuityEntitiesBatchToSqlite,
  saveContinuityEntityToSqlite,
  saveStudioRoomBlueprintToSqlite,
  setSqliteReadOnlyMode,
  VAULT_SAVE_ERROR_EVENT,
  type ClientSqliteHubStatus,
  type SqlitePersistenceActionResult,
  type SqliteStrictTableName,
  type VaultEntityPersistenceState,
  type VaultSaveErrorDetail,
} from './hub/studioSqlitePersistence';
import {
  clampSafeVace,
  createDefaultSisterVideoPlan,
  runContinuityCriticAudit,
  toggleBeatToolMix,
  type StudioDriveFileItem,
  type ThoughtDecision,
  type ToolMixPillId,
  type VideoBeatCard,
  type VideoProjectPlan,
} from './hub/studioHubPlanner';
import {
  downloadDriveFileBlob,
  googleDriveLogout,
  googleDriveSignIn,
  initDriveAuth,
  scanNorthBarnDriveWorkspace,
  searchStudioDriveFiles,
  type DriveWorkspaceScanResult,
} from './hub/googleDriveAuth';
import type { WorldDockTab } from './components/WorldTopBar';
import type {
  BlockingPassMode,
  WorldCameraMode,
  WorldViewportHandle,
} from './components/WorldViewport';
import {
  evaluateFilmProjectAtTime,
  getTotalFilmDurationSec,
  type FilmDirectorProject,
} from './world/filmDirectorStudio';
import {
  loadFilmDirectorProject,
  saveFilmDirectorProject,
  type FilmDirectorLoadResult,
} from './world/filmDirectorStorage';
import {
  getCinemaPlayheadSec,
  setCinemaPlayheadSec,
  useCinemaPlayheadSec,
} from './world/cinemaPlayheadStore';
import {
  DEFAULT_ANTI_CHEAT_RULES,
  DEFAULT_TRAINED_POLICY,
  trainFairPlayPolicy,
  type AiTrainingResult,
  type AntiCheatRulesConfig,
  type TrainedAiPolicy,
} from './physics-engine/aiTrainer';
import {
  autoTuneGamePhysics,
  type AutoTuneReport,
} from './physics-engine/physicsEngine';
import {
  AGE_COACHING_TIERS,
  HBHL_CLUBS,
  SIGNATURE_HBHL_PLAYS,
  type AgeCoachingTierId,
  type HbhlClubBlueprint,
  type HbhlPlay,
} from './physics-engine/hbhlData';
import {
  GAME_TEMPLATES,
  type PhysicsGameGenome,
} from './physics-engine/spgWire';
import {
  ECS_GAME_CARTRIDGES,
  computeEcsTokenEconomy,
  type EcsCameraRig,
  type EcsGameGenome,
} from './ecs-engine/ecsWire';
import {
  auditEcsWorldPlayability,
  type EcsPlayabilityAudit,
} from './ecs-engine/ecsSim';
import type {
  AiGroundTruthPacket,
  ForkedFutureBranch,
  ParallelForkReport,
  TimelineMeta,
} from './physics-engine/timeTravelRuntime';
import { computeWorldTokenEconomy } from './world/swgWire';
import {
  coEvolveWorldGeology,
  compileWorldScene,
  type CompiledWorld,
  type WorldCoEvolutionResult,
} from './world/terrainSolver';
import { WORLD_ARCHETYPES } from './world/worldArchetypes';
import {
  applyBlockingFormationPreset,
  BEAT_FX_PRESETS,
  clampMarkToStageBounds,
  DEFAULT_CINEMA_STAGE_CONFIG,
  getIndoorRoomPreset,
  RUSKIN_MAX_LUMINANCE,
  type BeatFxPresetId,
  type BlockingFormationId,
  type CinemaStageConfig,
  type IndoorRoomPresetId,
  type Wan22ShotPack,
} from './world/cinemaStageStudio';
import {
  DEFAULT_CINEMA_STATE,
  type CinemaState,
  type GeologyObjective,
  type WorldGenome,
} from './world/worldGenome';
import { sampleLatentWorld } from './world/worldLatent';

const EcsGraphViewport = lazy(() =>
  import('./components/EcsGraphViewport').then((m) => ({
    default: m.EcsGraphViewport,
  }))
);
const PhysicsEngineViewport = lazy(() =>
  import('./components/PhysicsEngineViewport').then((m) => ({
    default: m.PhysicsEngineViewport,
  }))
);
const StudioViewport = lazy(() =>
  import('./components/StudioViewport').then((m) => ({
    default: m.StudioViewport,
  }))
);
const WorldViewport = lazy(() =>
  import('./components/WorldViewport').then((m) => ({
    default: m.WorldViewport,
  }))
);
const FilmStudioWorkspace = lazy(() =>
  import('./components/northbarn/FilmStudioWorkspace').then((m) => ({
    default: m.FilmStudioWorkspace,
  }))
);
const GameStudioWorkspace = lazy(() =>
  import('./components/northbarn/GameStudioWorkspace').then((m) => ({
    default: m.GameStudioWorkspace,
  }))
);
const AppWebStudioWorkspace = lazy(() =>
  import('./components/northbarn/AppWebStudioWorkspace').then((m) => ({
    default: m.AppWebStudioWorkspace,
  }))
);
const CharacterForgeModal = lazy(() =>
  import('./components/CharacterForgeModal').then((m) => ({
    default: m.CharacterForgeModal,
  }))
);
const EngineDock = lazy(() =>
  import('./components/EngineDock').then((m) => ({
    default: m.EngineDock,
  }))
);
const StudioDock = lazy(() =>
  import('./components/StudioDock').then((m) => ({
    default: m.StudioDock,
  }))
);
const WorldDock = lazy(() =>
  import('./components/WorldDock').then((m) => ({
    default: m.WorldDock,
  }))
);
const JarvisSideSnapDock = lazy(() =>
  import('./components/northbarn/JarvisSideSnapDock').then((m) => ({
    default: m.JarvisSideSnapDock,
  }))
);
const CloudGpuDrawer = lazy(() =>
  import('./components/CloudGpuDrawer').then((m) => ({
    default: m.CloudGpuDrawer,
  }))
);
const AiXRayDrawer = lazy(() =>
  import('./components/AiXRayDrawer').then((m) => ({
    default: m.AiXRayDrawer,
  }))
);
const AgentManualModal = lazy(() =>
  import('./components/northbarn/AgentManualModal').then((m) => ({
    default: m.AgentManualModal,
  }))
);
const ExportModal = lazy(() =>
  import('./components/ExportModal').then((m) => ({
    default: m.ExportModal,
  }))
);
const WorldExportModal = lazy(() =>
  import('./components/WorldExportModal').then((m) => ({
    default: m.WorldExportModal,
  }))
);
const EngineExportModal = lazy(() =>
  import('./components/EngineExportModal').then((m) => ({
    default: m.EngineExportModal,
  }))
);

const EMPTY_DRIVE_FILES: StudioDriveFileItem[] = [];

function LazyWorkspaceFallback({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex-1 min-h-[240px] w-full flex items-center justify-center bg-[var(--color-canvas)] text-xs font-mono text-[var(--color-text-muted)]"
    >
      Loading {label}…
    </div>
  );
}

function LazyViewportFallback({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full h-full min-h-[320px] flex items-center justify-center bg-[#0B0E14] text-xs font-mono text-zinc-400"
    >
      Initializing {label}…
    </div>
  );
}

function CinemaDirectorHudSummary({
  filmProject,
  compiledWorld,
  world,
}: {
  filmProject: FilmDirectorProject;
  compiledWorld: CompiledWorld;
  world: WorldGenome;
}) {
  const playheadSec = useCinemaPlayheadSec();
  const liveFilmFrame = useMemo(
    () =>
      evaluateFilmProjectAtTime(
        filmProject,
        playheadSec,
        compiledWorld.grid,
        world
      ),
    [filmProject, playheadSec, compiledWorld.grid, world]
  );

  return (
    <>
      Cut {liveFilmFrame.sceneIndex + 1}/{liveFilmFrame.sceneCount} ·{' '}
      {liveFilmFrame.scene.title} · {liveFilmFrame.focalLengthMm}mm ·{' '}
      {filmProject.bpm} BPM · VACE {liveFilmFrame.recommendedVaceStrength.toFixed(2)}
    </>
  );
}

export default function App() {
  const assetViewportRef = useRef<StudioViewportHandle | null>(null);
  const worldViewportRef = useRef<WorldViewportHandle | null>(null);
  const engineViewportRef = useRef<PhysicsEngineViewportHandle | null>(null);
  const ecsViewportRef = useRef<EcsGraphViewportHandle | null>(null);

  // Unified North Barn Studio Hub + 3D Studio Workspaces ('hub' | 'world' | 'asset' | 'engine')
  const [workspace, setWorkspace] = useState<StudioWorkspace>(() => {
    const params = new URLSearchParams(window.location.search);
    const ws = params.get('workspace');
    if (ws === 'world' || ws === 'asset' || ws === 'engine' || ws === 'hub') {
      return ws;
    }
    if (params.get('autostart') === '1') return 'engine';
    return 'hub';
  });
  const [dockCollapsed, setDockCollapsed] = useState(false);

  // =========================================================================
  // NORTH BARN MULTI-STUDIO ISOLATED ROOMS, SNAP DOCK & SQLITE WAL MEMORY
  // =========================================================================
  const [nbState, setNbState] = useState<NorthBarnMultiStudioState>(() => {
    const init = createInitialNorthBarnMultiStudioState();
    const params = new URLSearchParams(window.location.search);
    const reqRoute = params.get('route');
    if (
      reqRoute === 'hub' ||
      reqRoute === 'film' ||
      reqRoute === 'game' ||
      reqRoute === 'app'
    ) {
      return { ...init, activeRoute: reqRoute };
    }
    return init;
  });
  const [sqliteStatus, setSqliteStatus] =
    useState<ClientSqliteHubStatus | null>(null);
  const [recheckingBackendSync, setRecheckingBackendSync] =
    useState<boolean>(false);
  const clientGitSha = useMemo(() => getClientGitSha(), []);
  const gitDriftStatus = useMemo(
    () => evaluateFrontendBackendGitDrift(sqliteStatus, clientGitSha),
    [sqliteStatus, clientGitSha]
  );
  const [sqliteSyncedCount, setSqliteSyncedCount] = useState<number>(0);
  const [sqliteInspectorOpen, setSqliteInspectorOpen] = useState<boolean>(false);
  const [sqliteReadOnlyMode, setSqliteReadOnlyModeState] =
    useState<boolean>(false);
  const [sqliteSaveError, setSqliteSaveError] = useState<string | null>(null);
  const [sqliteErrorKind, setSqliteErrorKind] = useState<
    'boot_load' | 'save' | null
  >(null);
  const [sqliteFailedTable, setSqliteFailedTable] =
    useState<SqliteStrictTableName | null>(null);
  const [unsavedRooms, setUnsavedRooms] = useState<
    Record<IsolatedStudioId, boolean>
  >({
    film: false,
    game: false,
    app: false,
  });
  const [persistedEntityIds, setPersistedEntityIds] = useState<Set<string>>(
    () => new Set()
  );
  const [unsavedEntityIds, setUnsavedEntityIds] = useState<Set<string>>(
    () => new Set()
  );
  const nbStateRef = useRef(nbState);
  nbStateRef.current = nbState;
  const lastSqliteFailureMessageRef = useRef<string | null>(null);
  const lastFailedSqliteRetryRef = useRef<
    (() => Promise<SqlitePersistenceActionResult | void>) | null
  >(null);
  const unsavedRoomStudios: IsolatedStudioId[] = useMemo(
    () => (['film', 'game', 'app'] as const).filter((id) => unsavedRooms[id]),
    [unsavedRooms]
  );
  const sqlitePersistenceStatus = useMemo(
    () =>
      deriveSqlitePersistenceStatus({
        sqliteStatus,
        sqliteSaveError,
        sqliteErrorKind,
        unsavedRoomStudios,
        unsavedEntityCount: unsavedEntityIds.size,
        failedTable: sqliteFailedTable,
        readOnlyMode: sqliteReadOnlyMode,
        syncedRowCount: sqliteSyncedCount,
      }),
    [
      sqliteStatus,
      sqliteSaveError,
      sqliteErrorKind,
      unsavedRoomStudios,
      unsavedEntityIds.size,
      sqliteFailedTable,
      sqliteReadOnlyMode,
      sqliteSyncedCount,
    ]
  );
  const [inspectedVaultEntityKey, setInspectedVaultEntityKey] = useState<{
    studioId: IsolatedStudioId;
    entityId: string;
  } | null>(null);
  const [sqliteWalLog, setSqliteWalLog] = useState<SqliteWalLogEntry[]>(() => [
    {
      id: 'wal-boot',
      timestamp: new Date().toLocaleTimeString([], {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      label: 'WAL engine initialized (northbarn-hub.db)',
      status: 'ok',
    },
  ]);
  const [hubThemeMode, setHubThemeMode] = useState<'dark' | 'light'>(() => {
    try {
      return window.localStorage.getItem('northbarn_hub_theme') === 'light'
        ? 'light'
        : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [agentManualOpen, setAgentManualOpen] = useState<boolean>(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const jarvisAbortRef = useRef<AbortController | null>(null);
  const blueprintSaveSchedulerRef = useRef(
    createPerStudioDebounceScheduler(350)
  );

  // =========================================================================
  // NORTH BARN STUDIO HUB, JARVIS CO-DIRECTOR & GOOGLE DRIVE BRIDGE STATE
  // =========================================================================
  const [videoPlan, setVideoPlan] = useState<VideoProjectPlan>(() =>
    createDefaultSisterVideoPlan()
  );
  const [jarvisBusy, setJarvisBusy] = useState(false);
  const [jarvisError, setJarvisError] = useState<string | null>(null);
  const [pendingJarvisProposals, setPendingJarvisProposals] = useState<
    Record<
      string,
      {
        msgId: string;
        scope: JarvisScopeId;
        stageCtx: number;
        attachmentDataUrl?: string;
        updatedConceptText?: string;
        memoryToSave?: {
          kind: 'rule' | 'note';
          title: string;
          text: string;
        } | null;
        newContinuityEntity?: {
          kind: 'character' | 'place' | 'prop' | 'vector';
          name: string;
          angleLabel: string;
          description: string;
          reasonWhy: string;
          createMultiAngleSuite: boolean;
        } | null;
        scenePatch?: {
          beatNumber: number;
          title?: string;
          shotScale?: string;
          cameraMove?: string;
          vaceStrength?: number;
          directorPrompt?: string;
        } | null;
        summaryLines: string[];
        applied: boolean;
        saveStatus?: JarvisProposalSaveStatus;
        saveError?: string | null;
      }
    >
  >({});

  const [driveUserEmail, setDriveUserEmail] = useState<string | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveAuthBusy, setDriveAuthBusy] = useState(false);
  const [driveScanBusy, setDriveScanBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveScan, setDriveScan] = useState<DriveWorkspaceScanResult | null>(
    null
  );
  const [driveSearchResults, setDriveSearchResults] = useState<
    StudioDriveFileItem[] | null
  >(null);

  // =========================================================================
  // ASSET SCULPT WORKSPACE STATE (Blender-like 3D Sculptor & Auto-Rigger)
  // =========================================================================
  const [genome, setGenome] = useState<SemanticGenome>(() =>
    structuredClone(SEED_ARCHETYPES[0])
  );
  const [modulators, setModulators] = useState<LatentModulators>(() => ({
    ...DEFAULT_LATENT_MODULATORS,
  }));
  const [compilerMode, setCompilerMode] = useState<GlobalCompilerMode>('hybrid');
  const [shadingMode, setShadingMode] = useState<ViewportShadingMode>('pbr');
  const [backdrop, setBackdrop] = useState<StudioBackdropPreset>('gallery');
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [assetTab, setAssetTab] = useState<DockTab>('synthesize');
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [selectedNodeIdx, setSelectedNodeIdx] = useState<number>(0);
  const [assetExportOpen, setAssetExportOpen] = useState(false);

  const [assetSynthesizing, setAssetSynthesizing] = useState(false);
  const [assetSynthError, setAssetSynthError] = useState<string | null>(null);
  const [lastAssetSynthMeta, setLastAssetSynthMeta] = useState<{
    latencyMs: number;
    outputTokens: number;
  } | null>(null);
  const [assetBlendSummary, setAssetBlendSummary] = useState<string>(
    'Anchored on Mantis Automaton'
  );
  const [showPhysicsOverlay, setShowPhysicsOverlay] = useState(false);
  const [lastCoEvolve, setLastCoEvolve] = useState<CoEvolutionResult | null>(null);
  const [kineticConfig, setKineticConfig] = useState<KineticRigConfig>(() => ({
    ...DEFAULT_KINETIC_CONFIG,
  }));

  // =========================================================================
  // CINEMA / WORLD BUILDER WORKSPACE STATE
  // =========================================================================
  const [world, setWorld] = useState<WorldGenome>(() =>
    structuredClone(WORLD_ARCHETYPES[0])
  );
  const [worldTab, setWorldTab] = useState<WorldDockTab>('director');
  const [initialFilmStorage] = useState<FilmDirectorLoadResult>(() =>
    loadFilmDirectorProject()
  );
  const [filmProject, setFilmProject] = useState<FilmDirectorProject>(
    () => initialFilmStorage.project
  );
  const [filmPersistenceBlocked, setFilmPersistenceBlocked] = useState<boolean>(
    () => initialFilmStorage.persistenceBlocked
  );
  const [filmStorageError, setFilmStorageError] = useState<string | null>(
    () => initialFilmStorage.errorMessage
  );
  const [filmRawCorruptPayload, setFilmRawCorruptPayload] = useState<string | null>(
    () => initialFilmStorage.rawCorruptPayload
  );
  const lastPersistedFilmProjectRef = useRef<FilmDirectorProject>(filmProject);
  const [filmPlaying, setFilmPlaying] = useState(false);
  const [recordingControlVideo, setRecordingControlVideo] = useState(false);
  const [controlVideoPct, setControlVideoPct] = useState(0);
  const [cinemaStage, setCinemaStage] = useState<CinemaStageConfig>(() =>
    structuredClone(DEFAULT_CINEMA_STAGE_CONFIG)
  );
  const [latestShotPack, setLatestShotPack] = useState<Wan22ShotPack | null>(
    null
  );
  const [worldExportOpen, setWorldExportOpen] = useState(false);
  const [showWorldDiagnostics, setShowWorldDiagnostics] = useState(false);
  const [lastGeologyResult, setLastGeologyResult] =
    useState<WorldCoEvolutionResult | null>(null);
  const [cinema, setCinema] = useState<CinemaState>(() => ({
    ...DEFAULT_CINEMA_STATE,
  }));
  const [liveWorldActors, setLiveWorldActors] = useState(false);
  const [stagedAssetGenome, setStagedAssetGenome] = useState<SemanticGenome | null>(
    null
  );
  const [worldSynthesizing, setWorldSynthesizing] = useState(false);
  const [worldSynthError, setWorldSynthError] = useState<string | null>(null);
  const [lastWorldSynthMeta, setLastWorldSynthMeta] = useState<{
    latencyMs: number;
    outputTokens: number;
  } | null>(null);
  const [worldBlendSummary, setWorldBlendSummary] = useState<string>(
    'Anchored on Aethelgard Basin'
  );

  // =========================================================================
  // UNIVERSAL 3D ECS & PHYSICS GAME ENGINE WORKSPACE STATE
  // =========================================================================
  const [engineMode, setEngineMode] = useState<EngineRuntimeMode>('ecs');
  const [ecsGenome, setEcsGenome] = useState<EcsGameGenome>(() =>
    structuredClone(ECS_GAME_CARTRIDGES[0])
  );
  const [ecsCameraOverride, setEcsCameraOverride] =
    useState<EcsCameraRig | null>(null);
  const [ecsAudit, setEcsAudit] = useState<EcsPlayabilityAudit | null>(null);
  const [stageGateAlert, setStageGateAlert] = useState<string | null>(null);
  const pendingSculptCameraPresetRef = useRef<CameraPreset | null>(null);
  const [ecsSynthesizing, setEcsSynthesizing] = useState(false);
  const [ecsSynthError, setEcsSynthError] = useState<string | null>(null);
  const [lastEcsSynthMeta, setLastEcsSynthMeta] = useState<{
    latencyMs: number;
    outputTokens: number;
  } | null>(null);

  const [gameGenome, setGameGenome] = useState<PhysicsGameGenome>(() =>
    structuredClone(GAME_TEMPLATES[0])
  );
  const [engineTab, setEngineTab] = useState<EngineDockTab>('play');
  const [engineCameraMode, setEngineCameraMode] =
    useState<EngineCameraMode>('broadcast');
  const [ageTierId, setAgeTierId] = useState<AgeCoachingTierId>('u11');
  const [activeClub, setActiveClub] = useState<HbhlClubBlueprint>(HBHL_CLUBS[0]);
  const [activePlay, setActivePlay] = useState<HbhlPlay>(SIGNATURE_HBHL_PLAYS[0]);
  const [showPlaybookOverlay, setShowPlaybookOverlay] = useState(true);
  const [mirrorPlayY, setMirrorPlayY] = useState(false);
  const [engineTimeScale, setEngineTimeScale] = useState(
    AGE_COACHING_TIERS.u11.simTimeScale
  );
  const [showForceVectors, setShowForceVectors] = useState(false);
  const [aiDemoMode, setAiDemoMode] = useState(false);
  const [customHeroScope, setCustomHeroScope] =
    useState<CustomHeroMountScope>('off');
  const [transferredAssetGenome, setTransferredAssetGenome] =
    useState<SemanticGenome | null>(null);
  const [transferredWorldGenome, setTransferredWorldGenome] =
    useState<WorldGenome | null>(null);
  const [worldMountedInEngine, setWorldMountedInEngine] = useState(false);
  const [engineExportOpen, setEngineExportOpen] = useState(false);
  const [gameSynthesizing, setGameSynthesizing] = useState(false);
  const [gameSynthError, setGameSynthError] = useState<string | null>(null);
  const [lastGameSynthMeta, setLastGameSynthMeta] = useState<{
    latencyMs: number;
    outputTokens: number;
  } | null>(null);
  const [lastTuneReport, setLastTuneReport] = useState<AutoTuneReport | null>(
    null
  );
  const [antiCheatRules, setAntiCheatRules] = useState<AntiCheatRulesConfig>(
    () => ({ ...DEFAULT_ANTI_CHEAT_RULES })
  );
  const [activePolicy, setActivePolicy] = useState<TrainedAiPolicy>(() => ({
    ...DEFAULT_TRAINED_POLICY,
  }));
  const [lastTrainResult, setLastTrainResult] =
    useState<AiTrainingResult | null>(null);

  // Blender .GLB / .GLTF real file import state + Per-Actor Rigged .GLB Slots + Organic Hero Character Forge
  const [importedGlb, setImportedGlb] = useState<ImportedGlbAsset | null>(null);
  const [glbImportError, setGlbImportError] = useState<string | null>(null);
  const [markGlbSlots, setMarkGlbSlots] = useState<
    Record<string, ImportedGlbAsset>
  >({});
  const [characterForgeOpen, setCharacterForgeOpen] = useState(false);
  const [characterForgeTargetMarkId, setCharacterForgeTargetMarkId] =
    useState<string>('mark_lead');
  const [rendererBackend, setRendererBackend] =
    useState<RendererBackendPreference>('auto');
  const [activeRendererBackend, setActiveRendererBackend] =
    useState<ActiveRendererBackend>('webgl2');
  const [webGpuReport, setWebGpuReport] = useState<WebGpuProbeReport | null>(
    null
  );

  // Deterministic Time-Travel, 12-Branch Parallel Future Forker & Live AI Ground-Truth Bus state
  const [physicsSubTab, setPhysicsSubTab] = useState<PhysicsSubTab>('dials');
  const [timelineMeta, setTimelineMeta] = useState<TimelineMeta>({
    frameCount: 0,
    currentIndex: 0,
    currentElapsed: 0,
    durationSec: 0,
  });
  const [forkReport, setForkReport] = useState<ParallelForkReport | null>(null);
  const [selectedForkId, setSelectedForkId] = useState<string | null>(null);
  const [groundTruthPacket, setGroundTruthPacket] =
    useState<AiGroundTruthPacket | null>(null);
  const [adoptedBranchBanner, setAdoptedBranchBanner] = useState<string | null>(
    null
  );

  // Live Pair & AI X-Ray Observability state + 48 GB Cloud GPU Bridge drawer state
  const [xrayOpen, setXrayOpen] = useState(false);
  const [cloudGpuOpen, setCloudGpuOpen] = useState(false);
  const [xrayPaired, setXrayPaired] = useState(true);
  const [xrayDriving, setXrayDriving] = useState(false);
  const [activeDriveStepLabel, setActiveDriveStepLabel] = useState<string | null>(
    null
  );
  const [traceTurns, setTraceTurns] = useState<TraceTurn[]>([]);
  const [guardHistory, setGuardHistory] = useState<GuardIntervention[]>([]);
  const driveAbortRef = useRef(false);
  const latestForkReportRef = useRef<ParallelForkReport | null>(null);

  const { needsAssetCompilation, needsWorldCompilation } =
    getWorkspaceCompilationFlags({
      workspace,
      assetExportOpen,
      worldExportOpen,
    });

  // Lazy compilation: compile Asset/World only when needed
  const assembly = useMemo(
    () =>
      needsAssetCompilation
        ? compileSemanticGenome(genome, modulators, compilerMode)
        : null,
    [needsAssetCompilation, genome, modulators, compilerMode]
  );

  const physicsReport = useMemo(
    () =>
      needsAssetCompilation ? analyzeGenomePhysics(genome, modulators) : null,
    [needsAssetCompilation, genome, modulators]
  );

  const assetTokenEconomy = useMemo(
    () =>
      assembly
        ? computeTokenEconomy(
            genome,
            assembly.totalVertices,
            assembly.totalTriangles
          )
        : null,
    [genome, assembly]
  );

  const compiledWorld = useMemo(
    () => (needsWorldCompilation ? compileWorldScene(world) : null),
    [needsWorldCompilation, world]
  );

  const worldTokenEconomy = useMemo(
    () =>
      compiledWorld
        ? computeWorldTokenEconomy(world, compiledWorld.totalTriangles)
        : null,
    [world, compiledWorld]
  );

  useEffect(() => {
    const totalDur = getTotalFilmDurationSec(filmProject);
    if (getCinemaPlayheadSec() > totalDur) {
      setCinemaPlayheadSec(totalDur);
    }
  }, [filmProject]);

  useEffect(() => {
    if (filmPersistenceBlocked) {
      return;
    }
    if (lastPersistedFilmProjectRef.current === filmProject) {
      return;
    }
    lastPersistedFilmProjectRef.current = filmProject;
    const result = saveFilmDirectorProject(filmProject);
    if (!result.ok) {
      setFilmStorageError(result.errorMessage);
    } else {
      setFilmStorageError(null);
    }
  }, [filmProject, filmPersistenceBlocked]);

  const handleExportCorruptFilmBackup = useCallback(() => {
    if (filmRawCorruptPayload === null) {
      return;
    }
    const blob = new Blob([filmRawCorruptPayload], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `loom3d-film-director-corrupt-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [filmRawCorruptPayload]);

  const handleConfirmOverwriteFilmStorage = useCallback(() => {
    const result = saveFilmDirectorProject(filmProject);
    if (result.ok) {
      lastPersistedFilmProjectRef.current = filmProject;
      setFilmPersistenceBlocked(false);
      setFilmRawCorruptPayload(null);
      setFilmStorageError(null);
    } else {
      setFilmStorageError(result.errorMessage);
    }
  }, [filmProject]);

  const worldCameraMode: WorldCameraMode =
    worldTab === 'playtest'
      ? 'playtest'
      : worldTab === 'cinema' && cinema.rigMode !== 'free'
        ? 'cinema'
        : 'orbit';

  const { mode: shortcutMode } = useKeyboardShortcuts();

  // Keyboard shortcuts ('H' toggle dock, 'I' AI X-Ray, 'G' Cloud GPU, 'X' 3D skeleton in Sculpt)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) {
        return;
      }
      if (matchesShortcutKey(e, 'h', shortcutMode)) {
        e.preventDefault();
        setDockCollapsed((prev) => !prev);
      } else if (matchesShortcutKey(e, 'i', shortcutMode)) {
        e.preventDefault();
        setXrayOpen((prev) => {
          const next = !prev;
          if (next) setCloudGpuOpen(false);
          return next;
        });
      } else if (matchesShortcutKey(e, 'g', shortcutMode)) {
        e.preventDefault();
        setCloudGpuOpen((prev) => {
          const next = !prev;
          if (next) setXrayOpen(false);
          return next;
        });
      } else if (
        matchesShortcutKey(e, 'x', shortcutMode) &&
        workspace === 'asset'
      ) {
        e.preventDefault();
        setShowSkeleton((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [workspace, shortcutMode]);

  // =========================================================================
  // ASSET SCULPT HANDLERS
  // =========================================================================
  const handleSelectAssetTab = (tab: DockTab) => {
    setAssetTab(tab);
    setDockCollapsed(false);
    if (tab === 'physics') setShowPhysicsOverlay(true);
  };

  const handleReplaceGenome = (
    nextGenome: SemanticGenome,
    nextModulators?: LatentModulators
  ) => {
    setGenome(nextGenome);
    setSelectedPartId((prev) =>
      nextGenome.parts.some((p) => p.id === prev) ? prev : null
    );
    setAssetSynthError(null);
    setLastCoEvolve(null);
    setAssetBlendSummary(`Anchored on ${nextGenome.name}`);
    if (nextModulators) setModulators(nextModulators);
  };

  const handleCoEvolvePhysics = (objective: PhysicsObjective) => {
    const result = coEvolveGenomePhysics(genome, objective, modulators);
    setGenome(result.genome);
    setLastCoEvolve(result);
    setShowPhysicsOverlay(true);
  };

  const handleToggleKineticPlay = () => {
    setKineticConfig((prev) => {
      if (prev.mode === 'rest') return prev;
      if (prev.playing) {
        const livePhase =
          assetViewportRef.current?.getCurrentKineticPhase() ?? prev.phase;
        return { ...prev, playing: false, phase: livePhase };
      }
      return { ...prev, playing: true };
    });
  };

  const handleBakeKineticPose = () => {
    if (kineticConfig.mode === 'rest') return;
    const livePhase =
      assetViewportRef.current?.getCurrentKineticPhase() ?? kineticConfig.phase;
    const posed = bakeKineticPoseToGenome(
      genome,
      kineticConfig.mode,
      livePhase,
      kineticConfig.amplitude
    );
    setGenome(posed);
    setLastCoEvolve(null);
    setKineticConfig({ ...DEFAULT_KINETIC_CONFIG });
  };

  const handleSampleAssetLatent = (coords: [number, number]) => {
    const sample = sampleLatentManifold(coords[0], coords[1]);
    setGenome(sample.genome);
    setSelectedPartId(null);
    setSelectedNodeIdx(0);
    const [w0, w1] = sample.weights;
    if (w1.weight < 0.04) {
      setAssetBlendSummary(`Anchored on ${w0.archetype.name}`);
    } else {
      setAssetBlendSummary(
        `${Math.round(w0.weight * 100)}% ${w0.archetype.name} · ${Math.round(w1.weight * 100)}% ${w1.archetype.name}`
      );
    }
  };

  const handleSelectPartFromViewport = useCallback((partId: string | null) => {
    setSelectedPartId(partId);
    setSelectedNodeIdx(0);
    if (partId) {
      setAssetTab('anatomy');
      setDockCollapsed(false);
    }
  }, []);

  const handleSelectNodeFromViewport = useCallback(
    (partId: string, nodeIndex: number) => {
      setSelectedPartId(partId);
      setSelectedNodeIdx(nodeIndex);
      setAssetTab('anatomy');
    },
    []
  );

  const handleUpdateNodeDirect = useCallback(
    (
      partId: string,
      nodeIndex: number,
      patch: { pos?: [number, number, number]; radius?: number }
    ) => {
      setGenome((prev) => {
        const partIdx = prev.parts.findIndex((p) => p.id === partId);
        if (partIdx === -1) return prev;
        const targetPart = prev.parts[partIdx];
        if (!targetPart.nodes[nodeIndex]) return prev;
        const nextNodes = targetPart.nodes.map((n, ni) => {
          if (ni !== nodeIndex) return n;
          return {
            ...n,
            pos: patch.pos
              ? ([...patch.pos] as [number, number, number])
              : n.pos,
            radius: patch.radius !== undefined ? patch.radius : n.radius,
          };
        });
        const nextParts = prev.parts.slice();
        nextParts[partIdx] = { ...targetPart, nodes: nextNodes };
        return { ...prev, parts: nextParts };
      });
    },
    []
  );

  const handleSynthesizeAsset = async (
    prompt: string,
    mode: 'generate' | 'mutate',
    referenceImage?: ReferenceImagePayload | null
  ) => {
    setAssetSynthesizing(true);
    setAssetSynthError(null);
    try {
      const result = await postSynthesisJson<
        {
          genome?: SemanticGenome;
          latencyMs?: number;
          outputTokens?: number;
        },
        'genome'
      >({
        url: '/api/synthesize',
        body: {
          prompt,
          mode,
          currentGenome: mode === 'mutate' ? genome : undefined,
          referenceImage: referenceImage
            ? { mimeType: referenceImage.mimeType, data: referenceImage.data }
            : undefined,
        },
        requiredKey: 'genome',
        label: 'asset synthesis',
        fallbackHttpError: 'Synthesis request failed.',
        networkError: 'Network error while contacting the synthesis server.',
      });
      if (!result.ok) {
        setAssetSynthError(result.error);
        return;
      }
      const { data } = result;
      setGenome(data.genome);
      setSelectedPartId(null);
      setSelectedNodeIdx(0);
      setAssetBlendSummary(`Synthesized: ${data.genome.name}`);
      if (
        typeof data.latencyMs === 'number' &&
        typeof data.outputTokens === 'number'
      ) {
        setLastAssetSynthMeta({
          latencyMs: data.latencyMs,
          outputTokens: data.outputTokens,
        });
      }
    } finally {
      setAssetSynthesizing(false);
    }
  };

  const sculptActorLabel = importedGlb ? importedGlb.name : genome.name;

  const handleStageAssetInWorld = () => {
    const cloned = structuredClone(genome);
    setStagedAssetGenome(cloned);
    const isAerial = cloned.latentCoords[1] > 0.4;
    setWorld((prev) => {
      const remaining = prev.actors.filter((a) => a.archetypeId !== 'custom_asset');
      return {
        ...prev,
        actors: [
          {
            id: 'staged_hero_asset',
            archetypeId: 'custom_asset',
            motionMode: isAerial ? 'flight' : 'walk',
            count: 2,
            patrolRadius: isAerial ? 26 : 16,
            altitudeOffset: isAerial ? 12 : 0,
            scale: 2.1,
          },
          ...remaining.slice(0, 2),
        ],
      };
    });
    setCinemaStage((prev) => ({
      ...prev,
      selectedMarkId: 'mark_lead',
      marks: prev.marks.map((m) =>
        m.id === 'mark_lead'
          ? { ...m, enabled: true, actorSource: 'staged_sculpt' }
          : m
      ),
    }));
    setLiveWorldActors(true);
    setWorkspace('world');
    setWorldTab('stage');
    setDockCollapsed(false);
  };

  const handleSendAssetToGameEngine = () => {
    setTransferredAssetGenome(structuredClone(genome));
    setCustomHeroScope('player');
    setWorkspace('engine');
    setEngineTab('play');
    setDockCollapsed(false);
  };

  const handleSendWorldToGameEngine = () => {
    setTransferredWorldGenome(structuredClone(world));
    setWorldMountedInEngine(true);
    setWorkspace('engine');
    setEngineTab('play');
    setDockCollapsed(false);
  };

  // =========================================================================
  // WORLD / CINEMA HANDLERS
  // =========================================================================
  const handleSelectWorldTab = (tab: WorldDockTab) => {
    setWorldTab(tab);
    setDockCollapsed(false);
    if (tab !== 'director') {
      setFilmPlaying(false);
    }
    if (tab === 'geology') setShowWorldDiagnostics(true);
    else if (tab === 'cinema' || tab === 'director') setShowWorldDiagnostics(false);
  };

  const handleReplaceWorld = (nextWorld: WorldGenome) => {
    setWorld(nextWorld);
    setLastGeologyResult(null);
    setWorldSynthError(null);
    setWorldBlendSummary(`Anchored on ${nextWorld.name}`);
  };

  const handleSampleWorldLatent = (coords: [number, number]) => {
    const sample = sampleLatentWorld(coords[0], coords[1]);
    setWorld(sample.world);
    setLastGeologyResult(null);
    const [w0, w1] = sample.weights;
    if (w1.weight < 0.04) {
      setWorldBlendSummary(`Anchored on ${w0.archetype.name}`);
    } else {
      setWorldBlendSummary(
        `${Math.round(w0.weight * 100)}% ${w0.archetype.name} · ${Math.round(w1.weight * 100)}% ${w1.archetype.name}`
      );
    }
  };

  const handleCoEvolveGeology = (objective: GeologyObjective) => {
    const result = coEvolveWorldGeology(world, objective);
    setWorld(result.world);
    setLastGeologyResult(result);
    setShowWorldDiagnostics(true);
  };

  const handleToggleCinemaPlay = () => {
    setCinema((prev) => {
      if (prev.rigMode === 'free') {
        return { ...prev, rigMode: 'crane', playing: true };
      }
      if (prev.playing) {
        const liveProgress =
          worldViewportRef.current?.getCinemaProgress() ?? prev.progress;
        return { ...prev, playing: false, progress: liveProgress };
      }
      return { ...prev, playing: true };
    });
  };

  const handleCaptureWan22ShotPack = useCallback((): Wan22ShotPack | null => {
    const pack =
      worldViewportRef.current?.captureWan22ShotPack(sculptActorLabel) ?? null;
    if (!pack) return null;
    setLatestShotPack(pack);
    return pack;
  }, [sculptActorLabel]);

  const handleSendShotPackToCloudGpu = useCallback(
    (explicitPack?: Wan22ShotPack) => {
      const pack = explicitPack ?? latestShotPack ?? handleCaptureWan22ShotPack();
      if (pack) {
        setLatestShotPack(pack);
      }
      setXrayOpen(false);
      setCloudGpuOpen(true);
    },
    [latestShotPack, handleCaptureWan22ShotPack]
  );

  const handleCaptureShotPackWithControlVideo = useCallback(async () => {
    if (!worldViewportRef.current || recordingControlVideo) return;
    setRecordingControlVideo(true);
    setControlVideoPct(0);
    try {
      const pack =
        await worldViewportRef.current.captureWan22ShotPackWithControlVideo({
          sculptLabel: sculptActorLabel,
          durationSec: 2.2,
          fps: 15,
          onProgress: (pct) => setControlVideoPct(pct),
        });
      setLatestShotPack(pack);
    } finally {
      setRecordingControlVideo(false);
      setControlVideoPct(0);
    }
  }, [recordingControlVideo, sculptActorLabel]);

  const handleBakeSceneToRealismOverlay = useCallback(
    async (sceneId: string) => {
      if (!worldViewportRef.current || recordingControlVideo) return;
      setFilmPlaying(false);
      setRecordingControlVideo(true);
      setControlVideoPct(0);
      try {
        const pack = await worldViewportRef.current.captureDirectedSceneShotPack({
          sceneId,
          sculptLabel: sculptActorLabel,
          fps: 15,
          onProgress: (pct) => setControlVideoPct(pct),
        });
        if (pack) {
          setLatestShotPack(pack);
          setXrayOpen(false);
          setCloudGpuOpen(true);
        }
      } finally {
        setRecordingControlVideo(false);
        setControlVideoPct(0);
      }
    },
    [recordingControlVideo, sculptActorLabel]
  );

  const handleExportDirectedMovie = useCallback(
    async (opts: {
      scope: 'active_scene' | 'full_film';
      passMode: BlockingPassMode;
    }) => {
      if (!worldViewportRef.current || recordingControlVideo) return;
      setFilmPlaying(false);
      setRecordingControlVideo(true);
      setControlVideoPct(0);
      try {
        await worldViewportRef.current.recordDirectedFilmVideo({
          scope: opts.scope,
          passMode: opts.passMode,
          fps: 20,
          download: true,
          onProgress: (pct) => setControlVideoPct(pct),
        });
      } finally {
        setRecordingControlVideo(false);
        setControlVideoPct(0);
      }
    },
    [recordingControlVideo]
  );

  // =========================================================================
  // BUILT-IN SQLITE (WAL + STRICT) PERSISTENCE & OPTIONAL GOOGLE DRIVE BRIDGE
  // =========================================================================
  const appendWalLog = useCallback(
    (label: string, status: 'ok' | 'warn' | 'error' = 'ok') => {
      const entry: SqliteWalLogEntry = {
        id: `wal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString([], {
          hour12: false,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        label,
        status,
      };
      setSqliteWalLog((prev) => [entry, ...prev].slice(0, 12));
    },
    []
  );

  const reportSqliteFailure = useCallback(
    (
      kind: 'boot_load' | 'save',
      message: string,
      retryFn?: () => Promise<SqlitePersistenceActionResult | void>,
      failedTable?: SqliteStrictTableName | null
    ) => {
      setSqliteErrorKind(kind);
      setSqliteSaveError(message);
      setSqliteFailedTable(failedTable ?? null);
      lastSqliteFailureMessageRef.current = message;
      if (retryFn) {
        lastFailedSqliteRetryRef.current = retryFn;
      }
      appendWalLog(
        kind === 'boot_load'
          ? `Boot load failed: ${message}`
          : `Write failed: ${message}`,
        'error'
      );
    },
    [appendWalLog]
  );

  const handleDismissSqliteError = useCallback(() => {
    setSqliteSaveError(null);
    setSqliteErrorKind(null);
    setSqliteFailedTable(null);
    lastSqliteFailureMessageRef.current = null;
  }, []);

  const applySqliteStatus = useCallback(
    (status: ClientSqliteHubStatus | null) => {
      if (!status) return;
      setSqliteStatus((prev) => {
        if (
          prev &&
          status.bootGitSha === undefined &&
          status.diskGitSha === undefined &&
          status.backendDrift === undefined
        ) {
          return {
            ...status,
            bootGitSha: prev.bootGitSha,
            diskGitSha: prev.diskGitSha,
            serverStartedAt: prev.serverStartedAt,
            backendDrift: prev.backendDrift,
          };
        }
        return status;
      });
      setSqliteSyncedCount(status.counts.total);
      setSqliteSaveError(null);
      setSqliteErrorKind(null);
      setSqliteFailedTable(null);
      lastSqliteFailureMessageRef.current = null;
      const dbBasename = status.dbPath.split(/[\\/]/).pop() || status.dbPath;
      setSqliteWalLog((prev) =>
        prev.map((entry) =>
          entry.id === 'wal-boot'
            ? { ...entry, label: `WAL engine initialized (${dbBasename})` }
            : entry
        )
      );
      appendWalLog(
        `WAL checkpoint (${status.counts.total} rows: ${status.counts.rooms} rooms, ${status.counts.entities} entities, ${status.counts.memories} memories)`,
        'ok'
      );
    },
    [appendWalLog]
  );

  const handleToggleHubTheme = useCallback(() => {
    setHubThemeMode((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem('northbarn_hub_theme', next);
      } catch {
        // Ignore storage errors in restricted contexts
      }
      return next;
    });
  }, []);

  const handleRefreshSqliteStatus =
    useCallback(async (): Promise<SqlitePersistenceActionResult> => {
      const res = await fetchSqliteHubStatus();
      if (res.ok) {
        applySqliteStatus(res.status);
        return { ok: true, message: 'WAL status refreshed' };
      }
      appendWalLog(`WAL status check failed: ${res.message}`, 'error');
      return {
        ok: false,
        message: res.message || 'WAL status check failed',
      };
    }, [applySqliteStatus, appendWalLog]);

  const handleRecheckBackendSync = useCallback(async () => {
    setRecheckingBackendSync(true);
    try {
      await handleRefreshSqliteStatus();
    } finally {
      setRecheckingBackendSync(false);
    }
  }, [handleRefreshSqliteStatus]);

  useEffect(() => {
    setSqliteReadOnlyMode(sqliteReadOnlyMode);
  }, [sqliteReadOnlyMode]);

  const handleToggleSqliteReadOnlyMode = useCallback(() => {
    const next = !sqliteReadOnlyMode;
    setSqliteReadOnlyMode(next);
    setSqliteReadOnlyModeState(next);
    if (next) {
      blueprintSaveSchedulerRef.current.clearAll();
      appendWalLog(
        'Read-Only Recovery Mode enabled — SQLite writes paused',
        'warn'
      );
    } else {
      appendWalLog(
        'Read-Only Recovery Mode exited — SQLite writes resumed',
        'ok'
      );
      void handleRefreshSqliteStatus();
    }
  }, [appendWalLog, handleRefreshSqliteStatus, sqliteReadOnlyMode]);

  const guardSqliteWrite = useCallback((): boolean => {
    if (sqliteReadOnlyMode) {
      appendWalLog('Write paused (Read-Only Recovery active)', 'warn');
      return false;
    }
    return true;
  }, [appendWalLog, sqliteReadOnlyMode]);

  const persistRoomBlueprint = useCallback(
    async (room: IsolatedStudioRoomState): Promise<boolean> => {
      blueprintSaveSchedulerRef.current.clear(room.studioId);
      const res = await saveStudioRoomBlueprintToSqlite(room);
      if (res.ok) {
        setUnsavedRooms((prev) =>
          prev[room.studioId] ? { ...prev, [room.studioId]: false } : prev
        );
        lastFailedSqliteRetryRef.current = null;
        applySqliteStatus(res.status);
        return true;
      }
      if (res.kind === 'read_only') {
        setUnsavedRooms((prev) => ({ ...prev, [room.studioId]: true }));
        return false;
      }
      setUnsavedRooms((prev) => ({ ...prev, [room.studioId]: true }));
      reportSqliteFailure(
        'save',
        res.message,
        async (): Promise<SqlitePersistenceActionResult> => {
          const ok = await persistRoomBlueprint(
            nbStateRef.current.studios[room.studioId]
          );
          return ok
            ? { ok: true, message: 'Room blueprint saved to SQLite' }
            : {
                ok: false,
                message:
                  lastSqliteFailureMessageRef.current ||
                  `Room save failed for "${room.studioId}".`,
              };
        },
        'studio_rooms'
      );
      return false;
    },
    [applySqliteStatus, reportSqliteFailure]
  );

  const hydrateStudioStateFromSqlite =
    useCallback(async (): Promise<SqlitePersistenceActionResult> => {
      const res = await loadAllPersistedStudioStateFromSqlite(
        createInitialNorthBarnMultiStudioState()
      );
      if (!res.ok) {
        reportSqliteFailure('boot_load', res.message, async () =>
          hydrateStudioStateFromSqlite()
        );
        return { ok: false, message: res.message };
      }
      lastFailedSqliteRetryRef.current = null;
      setPersistedEntityIds(new Set(res.persistedEntityIds));
      setUnsavedEntityIds(new Set());
      applySqliteStatus(res.status);
      if (res.loadedDocsCount > 0) {
        setNbState((prev) => ({
          ...res.hydratedState,
          studios: {
            ...res.hydratedState.studios,
            film: reconcileFilmStudioRoomState(res.hydratedState.studios.film),
            app: reconcileAppStudioRoomState(res.hydratedState.studios.app),
          },
          activeRoute: prev.activeRoute,
          snapDockOpen: prev.snapDockOpen,
          snapDockTab: prev.snapDockTab,
        }));
      }
      return { ok: true, message: 'SQLite state hydrated' };
    }, [applySqliteStatus, reportSqliteFailure]);

  const handleRetrySqlitePersistence =
    useCallback(async (): Promise<SqlitePersistenceActionResult> => {
      if (sqliteErrorKind === 'boot_load') {
        return hydrateStudioStateFromSqlite();
      }
      if (lastFailedSqliteRetryRef.current) {
        const retryFn = lastFailedSqliteRetryRef.current;
        const retryRes = await retryFn();
        if (retryRes && typeof retryRes === 'object' && 'ok' in retryRes) {
          return retryRes;
        }
        if (lastSqliteFailureMessageRef.current) {
          return {
            ok: false,
            message: lastSqliteFailureMessageRef.current,
          };
        }
        return { ok: true, message: 'Retry save succeeded' };
      }
      const dirtyStudios = (['film', 'game', 'app'] as const).filter(
        (id) => unsavedRooms[id]
      );
      if (dirtyStudios.length > 0) {
        let allSaved = true;
        for (const studioId of dirtyStudios) {
          const saved = await persistRoomBlueprint(
            nbStateRef.current.studios[studioId]
          );
          if (!saved) {
            allSaved = false;
          }
        }
        return allSaved
          ? { ok: true, message: 'Unsaved studio rooms persisted to SQLite' }
          : {
              ok: false,
              message:
                lastSqliteFailureMessageRef.current ||
                'One or more studio rooms could not be saved to SQLite.',
            };
      }
      return handleRefreshSqliteStatus();
    }, [
      handleRefreshSqliteStatus,
      hydrateStudioStateFromSqlite,
      persistRoomBlueprint,
      sqliteErrorKind,
      unsavedRooms,
    ]);

  const handleExportSqliteSnapshot = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      sqliteStatus,
      studios: nbState.studios,
      permanentNotes: nbState.permanentNotes,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `northbarn-sqlite-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    appendWalLog('Exported JSON snapshot archive', 'ok');
  }, [appendWalLog, nbState.permanentNotes, nbState.studios, sqliteStatus]);

  useEffect(() => {
    const onSaveError = (event: Event) => {
      const detail = (event as CustomEvent<VaultSaveErrorDetail>).detail;
      const msg = detail?.message || 'SQLite WAL write failed.';
      setSqliteErrorKind('save');
      setSqliteSaveError(msg);
      appendWalLog(`Write failed: ${msg}`, 'error');
    };
    window.addEventListener(VAULT_SAVE_ERROR_EVENT, onSaveError);
    return () => {
      window.removeEventListener(VAULT_SAVE_ERROR_EVENT, onSaveError);
    };
  }, [appendWalLog]);

  useEffect(() => {
    const unsubDrive = initDriveAuth(
      (user) => {
        setDriveUserEmail(user.email);
        setDriveConnected(true);
      },
      () => {
        setDriveConnected(false);
      }
    );

    void hydrateStudioStateFromSqlite();
    void handleRefreshSqliteStatus();

    return () => {
      unsubDrive();
      blueprintSaveSchedulerRef.current.clearAll();
    };
  }, [handleRefreshSqliteStatus, hydrateStudioStateFromSqlite]);

  const scheduleSaveRoomBlueprint = useCallback(
    (room: IsolatedStudioRoomState) => {
      blueprintSaveSchedulerRef.current.clear(room.studioId);
      setUnsavedRooms((prev) =>
        prev[room.studioId] ? prev : { ...prev, [room.studioId]: true }
      );
      if (!guardSqliteWrite()) {
        return;
      }
      blueprintSaveSchedulerRef.current.schedule(
        room.studioId,
        () => {
          void persistRoomBlueprint(nbStateRef.current.studios[room.studioId]);
        },
        350
      );
    },
    [guardSqliteWrite, persistRoomBlueprint]
  );

  const handleUpdateStudioRoom = useCallback(
    (studioId: IsolatedStudioId, patch: Partial<IsolatedStudioRoomState>) => {
      const patchKeys = Object.keys(patch);
      const isTransientTransportOnly =
        patchKeys.length > 0 &&
        patchKeys.every((k) => k === 'playheadSec' || k === 'activeSceneKey');
      const current = nbStateRef.current;
      const rawNextRoom: IsolatedStudioRoomState = {
        ...current.studios[studioId],
        ...patch,
      };
      const nextRoom =
        studioId === 'game'
          ? reconcileGameStudioRoomState(rawNextRoom)
          : studioId === 'app'
            ? reconcileAppStudioRoomState(rawNextRoom)
            : reconcileFilmStudioRoomState(rawNextRoom);
      const nextState: NorthBarnMultiStudioState = {
        ...current,
        studios: {
          ...current.studios,
          [studioId]: nextRoom,
        },
      };
      nbStateRef.current = nextState;
      setNbState(nextState);
      if (getStageApprovalGate(nextRoom).allowed) {
        setStageGateAlert(null);
      }
      if (!isTransientTransportOnly) {
        scheduleSaveRoomBlueprint(nextRoom);
      }
    },
    [scheduleSaveRoomBlueprint]
  );

  const handleApproveNbStage = useCallback(
    (studioId: IsolatedStudioId) => {
      flushAllBufferedStudioInputs();
      const current = nbStateRef.current;
      const room = current.studios[studioId];
      const gate = getStageApprovalGate(room);
      if (!gate.allowed) {
        setStageGateAlert(gate.reason);
        return;
      }
      setStageGateAlert(null);
      const next = approveStudioStage(current, studioId);
      if (next === current) return;
      nbStateRef.current = next;
      setNbState(next);
      if (guardSqliteWrite()) {
        void persistRoomBlueprint(next.studios[studioId]);
      }
    },
    [guardSqliteWrite, persistRoomBlueprint]
  );

  useEffect(() => {
    if (workspace !== 'asset') return;
    const pendingPreset = pendingSculptCameraPresetRef.current;
    if (!pendingPreset) return;
    const apply = () => {
      if (assetViewportRef.current) {
        assetViewportRef.current.setCameraPreset(pendingPreset);
        pendingSculptCameraPresetRef.current = null;
      }
    };
    if (assetViewportRef.current) {
      apply();
      return;
    }
    const rafId = window.requestAnimationFrame(apply);
    return () => window.cancelAnimationFrame(rafId);
  }, [workspace]);

  const handleToggleStageMagicArm = useCallback(
    (studioId: IsolatedStudioId, trickId: string): string | null => {
      const current = nbStateRef.current;
      const res = toggleArmedStageMagicTrick(current, studioId, trickId);
      if (res.conflictError) {
        return res.conflictError;
      }
      if (res.nextState === current) {
        return null;
      }
      nbStateRef.current = res.nextState;
      setNbState(res.nextState);
      if (guardSqliteWrite()) {
        void persistRoomBlueprint(res.nextState.studios[studioId]);
      }
      return null;
    },
    [guardSqliteWrite, persistRoomBlueprint]
  );

  const handleAutoFinishNbStudio = useCallback(
    (studioId: IsolatedStudioId) => {
      flushAllBufferedStudioInputs();
      const next = autoFinishStudioStages(nbStateRef.current, studioId);
      nbStateRef.current = next;
      setNbState(next);
      if (guardSqliteWrite()) {
        void persistRoomBlueprint(next.studios[studioId]);
      }
    },
    [guardSqliteWrite, persistRoomBlueprint]
  );

  const handleBounceNbStage = useCallback(
    (studioId: IsolatedStudioId, targetStage: number, revisionNote: string) => {
      const next = bounceBackStudioStage(
        nbStateRef.current,
        studioId,
        nbStateRef.current.studios[studioId].activeStage,
        targetStage,
        revisionNote
      );
      nbStateRef.current = next;
      setNbState(next);
      if (guardSqliteWrite()) {
        void persistRoomBlueprint(next.studios[studioId]);
      }
    },
    [guardSqliteWrite, persistRoomBlueprint]
  );

  const handleAddStudioVaultEntity = useCallback(
    (
      studioId: IsolatedStudioId,
      partial: Omit<VaultEntitySheet, 'id' | 'studioId'>
    ) => {
      const newSheet: VaultEntitySheet = {
        ...partial,
        id: `vault_${studioId}_${Date.now()}`,
        studioId,
      };
      const applyAndPersist = async () => {
        setNbState((prev) => {
          const room = prev.studios[studioId];
          if (room.vaultEntities.some((e) => e.id === newSheet.id)) return prev;
          return {
            ...prev,
            studios: {
              ...prev.studios,
              [studioId]: {
                ...room,
                vaultEntities: [newSheet, ...room.vaultEntities],
              },
            },
          };
        });
        if (!guardSqliteWrite()) return;
        const entityRes = await saveContinuityEntityToSqlite(
          studioId,
          newSheet
        );
        if (!entityRes.ok) {
          if (entityRes.kind !== 'read_only') {
            setNbState((prev) => ({
              ...prev,
              studios: {
                ...prev.studios,
                [studioId]: {
                  ...prev.studios[studioId],
                  vaultEntities: prev.studios[studioId].vaultEntities.filter(
                    (e) => e.id !== newSheet.id
                  ),
                },
              },
            }));
            reportSqliteFailure(
              'save',
              entityRes.message,
              applyAndPersist,
              'continuity_entities'
            );
          }
          return;
        }
        setPersistedEntityIds((prev) => {
          const next = new Set(prev);
          next.add(newSheet.id);
          return next;
        });
        setUnsavedEntityIds((prev) => {
          if (!prev.has(newSheet.id)) return prev;
          const next = new Set(prev);
          next.delete(newSheet.id);
          return next;
        });
        lastFailedSqliteRetryRef.current = null;
        applySqliteStatus(entityRes.status);
        await persistRoomBlueprint(nbStateRef.current.studios[studioId]);
      };
      void applyAndPersist();
    },
    [
      applySqliteStatus,
      guardSqliteWrite,
      persistRoomBlueprint,
      reportSqliteFailure,
    ]
  );

  const handleTogglePinVaultEntity = useCallback(
    (studioId: IsolatedStudioId, entityId: string) => {
      const existing = nbStateRef.current.studios[studioId].vaultEntities.find(
        (e) => e.id === entityId
      );
      if (!existing) return;
      const prevPinned = existing.pinnedToWorldBible;
      const nextPinned = !prevPinned;
      const target: VaultEntitySheet = {
        ...existing,
        pinnedToWorldBible: nextPinned,
      };

      const applyAndPersist = async () => {
        setNbState((prev) => ({
          ...prev,
          studios: {
            ...prev.studios,
            [studioId]: {
              ...prev.studios[studioId],
              vaultEntities: prev.studios[studioId].vaultEntities.map((e) =>
                e.id === entityId ? { ...e, pinnedToWorldBible: nextPinned } : e
              ),
            },
          },
        }));
        if (!guardSqliteWrite()) {
          setUnsavedEntityIds((prev) => {
            const next = new Set(prev);
            next.add(target.id);
            return next;
          });
          return;
        }
        const entityRes = await saveContinuityEntityToSqlite(studioId, target);
        if (!entityRes.ok) {
          if (entityRes.kind !== 'read_only') {
            setNbState((prev) => ({
              ...prev,
              studios: {
                ...prev.studios,
                [studioId]: {
                  ...prev.studios[studioId],
                  vaultEntities: prev.studios[studioId].vaultEntities.map((e) =>
                    e.id === entityId
                      ? { ...e, pinnedToWorldBible: prevPinned }
                      : e
                  ),
                },
              },
            }));
            reportSqliteFailure(
              'save',
              entityRes.message,
              applyAndPersist,
              'continuity_entities'
            );
          }
          return;
        }
        setPersistedEntityIds((prev) => {
          const next = new Set(prev);
          next.add(target.id);
          return next;
        });
        setUnsavedEntityIds((prev) => {
          if (!prev.has(target.id)) return prev;
          const next = new Set(prev);
          next.delete(target.id);
          return next;
        });
        lastFailedSqliteRetryRef.current = null;
        applySqliteStatus(entityRes.status);
        await persistRoomBlueprint(nbStateRef.current.studios[studioId]);
      };
      void applyAndPersist();
    },
    [
      applySqliteStatus,
      guardSqliteWrite,
      persistRoomBlueprint,
      reportSqliteFailure,
    ]
  );

  const handleSelectProjectPreset = useCallback(
    (studioId: IsolatedStudioId, projectId: string) => {
      flushAllBufferedStudioInputs();
      const next = selectStudioProjectPreset(
        nbStateRef.current,
        studioId,
        projectId
      );
      nbStateRef.current = next;
      setNbState(next);
      if (guardSqliteWrite()) {
        void persistRoomBlueprint(next.studios[studioId]);
      }
    },
    [guardSqliteWrite, persistRoomBlueprint]
  );

  const handleLaunchGameStudioEngine = useCallback(
    (requestedDivision?: 'hbhl_sim' | 'pure_beef') => {
      const launch = resolveGameStudioEngineLaunchPayload(
        nbStateRef.current.studios.game,
        requestedDivision
      );
      setActiveClub(launch.activeClub);
      setAgeTierId(launch.ageTierId);
      setEngineTimeScale(launch.engineTimeScale);
      setShowPlaybookOverlay(
        AGE_COACHING_TIERS[launch.ageTierId].showPlaybookOverlay
      );
      setActivePolicy((prev) => ({
        ...prev,
        ...launch.activePolicyPatch,
      }));
      setGameGenome(launch.gameGenome);
      setLastTuneReport(null);
      setEcsCameraOverride(null);
      setEcsGenome(launch.ecsGenome);
      setEcsAudit(null);
      setEngineMode(launch.engineMode);
      setEngineTab(launch.engineTab);
      setWorkspace('engine');
    },
    []
  );

  const handleUpdateFilmScene = useCallback(
    (beatNumber: number, patch: Partial<FilmSceneBlockCard>) => {
      const next = updateFilmSceneBlock(nbStateRef.current, beatNumber, patch);
      nbStateRef.current = next;
      setNbState(next);
      scheduleSaveRoomBlueprint(next.studios.film);
    },
    [scheduleSaveRoomBlueprint]
  );

  const handleAddStudioVaultSuite = useCallback(
    (studioId: IsolatedStudioId, entities: VaultEntitySheet[]) => {
      if (entities.length === 0) return;
      const normalized = entities.map((ent, idx) => ({
        ...ent,
        id: ent.id || `suite_${studioId}_${Date.now()}_${idx}`,
        studioId,
      }));
      const addedIds = new Set(normalized.map((e) => e.id));

      const applyAndPersist = async () => {
        setNbState((prev) => {
          const room = prev.studios[studioId];
          const remaining = room.vaultEntities.filter(
            (e) => !addedIds.has(e.id)
          );
          return {
            ...prev,
            studios: {
              ...prev.studios,
              [studioId]: {
                ...room,
                vaultEntities: [...normalized, ...remaining],
              },
            },
          };
        });
        if (!guardSqliteWrite()) return;
        const batchRes = await saveContinuityEntitiesBatchToSqlite(
          studioId,
          normalized
        );
        if (!batchRes.ok) {
          if (batchRes.kind !== 'read_only') {
            setNbState((prev) => ({
              ...prev,
              studios: {
                ...prev.studios,
                [studioId]: {
                  ...prev.studios[studioId],
                  vaultEntities: prev.studios[studioId].vaultEntities.filter(
                    (e) => !addedIds.has(e.id)
                  ),
                },
              },
            }));
            reportSqliteFailure('save', batchRes.message, applyAndPersist);
          }
          return;
        }
        lastFailedSqliteRetryRef.current = null;
        applySqliteStatus(batchRes.status);
        await persistRoomBlueprint(nbStateRef.current.studios[studioId]);
      };
      void applyAndPersist();
    },
    [
      applySqliteStatus,
      guardSqliteWrite,
      persistRoomBlueprint,
      reportSqliteFailure,
    ]
  );

  const handleRemoveStudioVaultEntity = useCallback(
    (studioId: IsolatedStudioId, entityId: string) => {
      const room = nbStateRef.current.studios[studioId];
      const removedIndex = room.vaultEntities.findIndex(
        (e) => e.id === entityId
      );
      const removedEntity =
        removedIndex >= 0 ? room.vaultEntities[removedIndex] : null;
      if (!removedEntity) return;

      const applyAndPersist = async () => {
        setNbState((prev) => ({
          ...prev,
          studios: {
            ...prev.studios,
            [studioId]: {
              ...prev.studios[studioId],
              vaultEntities: prev.studios[studioId].vaultEntities.filter(
                (e) => e.id !== entityId
              ),
            },
          },
        }));
        if (!guardSqliteWrite()) return;
        const deleteRes = await deleteContinuityEntityFromSqlite(entityId);
        if (!deleteRes.ok) {
          if (deleteRes.kind !== 'read_only') {
            setNbState((prev) => {
              const current = prev.studios[studioId].vaultEntities;
              if (current.some((e) => e.id === removedEntity.id)) return prev;
              const restored = [...current];
              restored.splice(
                Math.min(removedIndex, restored.length),
                0,
                removedEntity
              );
              return {
                ...prev,
                studios: {
                  ...prev.studios,
                  [studioId]: {
                    ...prev.studios[studioId],
                    vaultEntities: restored,
                  },
                },
              };
            });
            reportSqliteFailure('save', deleteRes.message, applyAndPersist);
          }
          return;
        }
        lastFailedSqliteRetryRef.current = null;
        applySqliteStatus(deleteRes.status);
        scheduleSaveRoomBlueprint(nbStateRef.current.studios[studioId]);
      };
      void applyAndPersist();
    },
    [
      applySqliteStatus,
      guardSqliteWrite,
      reportSqliteFailure,
      scheduleSaveRoomBlueprint,
    ]
  );

  const handleAddPermanentNote = useCallback(
    (params: {
      targetScope: JarvisScopeId;
      kind: 'rule' | 'note';
      title: string;
      text: string;
      pinned: boolean;
    }) => {
      const note: PermanentStudioNote = {
        id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        targetScope: params.targetScope,
        kind: params.kind,
        title: params.title,
        text: params.text,
        pinned: params.pinned,
        createdAt: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
      const stageContext =
        note.targetScope === 'hub'
          ? 1
          : nbStateRef.current.studios[note.targetScope].activeStage;

      const applyAndPersist = async () => {
        setNbState((prev) =>
          prev.permanentNotes.some((n) => n.id === note.id)
            ? prev
            : {
                ...prev,
                permanentNotes: [note, ...prev.permanentNotes],
              }
        );
        if (!guardSqliteWrite()) return;
        const memRes = await saveAgentMemoryToSqlite({
          id: note.id,
          targetScope: note.targetScope,
          kind: note.kind,
          role: 'user',
          title: note.title,
          text: note.text,
          stageContext,
          pinned: note.pinned,
        });
        if (!memRes.ok) {
          if (memRes.kind !== 'read_only') {
            setNbState((prev) => ({
              ...prev,
              permanentNotes: prev.permanentNotes.filter(
                (n) => n.id !== note.id
              ),
            }));
            reportSqliteFailure('save', memRes.message, applyAndPersist);
          }
          return;
        }
        lastFailedSqliteRetryRef.current = null;
        applySqliteStatus(memRes.status);
      };
      void applyAndPersist();
    },
    [applySqliteStatus, guardSqliteWrite, reportSqliteFailure]
  );

  const handleDeletePermanentNote = useCallback(
    (id: string) => {
      const removedIndex = nbStateRef.current.permanentNotes.findIndex(
        (n) => n.id === id
      );
      const removedNote =
        removedIndex >= 0
          ? nbStateRef.current.permanentNotes[removedIndex]
          : null;
      if (!removedNote) return;

      const applyAndPersist = async () => {
        setNbState((prev) => ({
          ...prev,
          permanentNotes: prev.permanentNotes.filter((n) => n.id !== id),
        }));
        if (!guardSqliteWrite()) return;
        const deleteRes = await deleteAgentMemoryFromSqlite(id);
        if (!deleteRes.ok) {
          if (deleteRes.kind !== 'read_only') {
            setNbState((prev) => {
              if (prev.permanentNotes.some((n) => n.id === removedNote.id)) {
                return prev;
              }
              const restored = [...prev.permanentNotes];
              restored.splice(
                Math.min(removedIndex, restored.length),
                0,
                removedNote
              );
              return {
                ...prev,
                permanentNotes: restored,
              };
            });
            reportSqliteFailure('save', deleteRes.message, applyAndPersist);
          }
          return;
        }
        lastFailedSqliteRetryRef.current = null;
        applySqliteStatus(deleteRes.status);
      };
      void applyAndPersist();
    },
    [applySqliteStatus, guardSqliteWrite, reportSqliteFailure]
  );

  const handleStopScopedJarvis = useCallback(() => {
    if (jarvisAbortRef.current) {
      jarvisAbortRef.current.abort();
      jarvisAbortRef.current = null;
    }
    setJarvisBusy(false);
  }, []);

  const handleSendScopedJarvisMessage = useCallback(
    async (
      scope: JarvisScopeId,
      text: string,
      attachments: JarvisAttachment[] = []
    ) => {
      if (!text.trim() && attachments.length === 0) return;

      const stageCtx =
        scope === 'hub' ? 1 : nbState.studios[scope].activeStage;
      const timestamp = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      const userEntryId = `chat_u_${scope}_${Date.now()}`;

      const userMessageEntry = {
        id: userEntryId,
        role: 'user' as const,
        text: text.trim() || '(Attached reference frame)',
        timestamp,
        stageContext: stageCtx,
        attachments,
      };

      const persistUserChatTurn = async () => {
        setNbState((prev) => {
          const list =
            scope === 'hub' ? prev.hubChatLog : prev.studios[scope].chatLog;
          if (list.some((c) => c.id === userEntryId)) return prev;
          return appendScopedJarvisMessage(prev, scope, userMessageEntry);
        });

        if (text.trim() && guardSqliteWrite()) {
          const memRes = await saveAgentMemoryToSqlite({
            id: userEntryId,
            targetScope: scope,
            kind: 'chat_turn',
            role: 'user',
            title: `${scope.toUpperCase()} Stage ${stageCtx} Prompt`,
            text: text.trim(),
            stageContext: stageCtx,
            pinned: false,
          });
          if (!memRes.ok) {
            if (memRes.kind !== 'read_only') {
              setNbState((prev) =>
                scope === 'hub'
                  ? {
                      ...prev,
                      hubChatLog: prev.hubChatLog.filter(
                        (c) => c.id !== userEntryId
                      ),
                    }
                  : {
                      ...prev,
                      studios: {
                        ...prev.studios,
                        [scope]: {
                          ...prev.studios[scope],
                          chatLog: prev.studios[scope].chatLog.filter(
                            (c) => c.id !== userEntryId
                          ),
                        },
                      },
                    }
              );
              reportSqliteFailure('save', memRes.message, persistUserChatTurn);
            }
          } else {
            applySqliteStatus(memRes.status);
          }
        }
      };

      void persistUserChatTurn();

      handleStopScopedJarvis();
      const controller = new AbortController();
      jarvisAbortRef.current = controller;
      setJarvisBusy(true);
      setJarvisError(null);

      try {
        const scopedRules = getScopedPermanentNotes(
          nbState.permanentNotes,
          scope
        );
        const roomSnap =
          scope === 'hub'
            ? {
                studiosSummary: Object.values(nbState.studios).map((r) => ({
                  studioId: r.studioId,
                  projectTitle: r.projectTitle,
                  activeStage: r.activeStage,
                  vaultCount: r.vaultEntities.length,
                })),
                permanentRules: scopedRules,
              }
            : {
                projectTitle: nbState.studios[scope].projectTitle,
                activeStage: nbState.studios[scope].activeStage,
                highestApprovedStage:
                  nbState.studios[scope].highestApprovedStage,
                storyOrConceptText: nbState.studios[scope].storyOrConceptText,
                lockedStyleId: nbState.studios[scope].lockedStyleId,
                gameRuleFence: nbState.studios[scope].gameRuleFence,
                vaultEntities: nbState.studios[scope].vaultEntities.map(
                  (v) => ({
                    kind: v.kind,
                    name: v.name,
                    angleLabel: v.angleLabel,
                    reasonWhy: v.reasonWhy,
                  })
                ),
                permanentRules: scopedRules,
                filmScenes:
                  scope === 'film'
                    ? nbState.studios.film.filmScenes.map((sc) => ({
                        beatNumber: sc.beatNumber,
                        title: sc.title,
                        startSec: sc.startSec,
                        endSec: sc.endSec,
                        shotScale: sc.shotScale,
                        cameraMove: sc.cameraMove,
                        vaceStrength: sc.vaceStrength,
                        criticStatus: sc.criticStatus,
                      }))
                    : undefined,
                recentChat: nbState.studios[scope].chatLog.slice(-5).map((c) => ({
                  role: c.role,
                  text: c.text,
                })),
              };

        const wireAttachments = attachments.map((a) => {
          const commaIdx = a.dataUrl.indexOf(',');
          return {
            name: a.name,
            mimeType: a.mimeType,
            base64Data: commaIdx >= 0 ? a.dataUrl.slice(commaIdx + 1) : '',
          };
        });

        const res = await fetch('/api/jarvis/studio-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            studioScope: scope,
            activeStage: stageCtx,
            message: text,
            attachments: wireAttachments,
            studioSnapshot: roomSnap,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          setJarvisError(
            data?.error || 'Jarvis could not complete that turn right now.'
          );
          return;
        }

        const jarvisEntryId = `chat_j_${scope}_${Date.now()}`;
        const replyText = String(data?.reply ?? '').trim();
        if (!replyText) {
          setJarvisError('Jarvis returned an empty reply. Stopped without fallback.');
          return;
        }

        const updatedConceptText =
          scope !== 'hub' &&
          typeof data.updatedConceptText === 'string' &&
          data.updatedConceptText.trim().length > 10
            ? data.updatedConceptText.trim()
            : '';

        const scenePatch =
          scope === 'film' &&
          data.scenePatch &&
          typeof data.scenePatch.beatNumber === 'number' &&
          data.scenePatch.beatNumber >= 1 &&
          data.scenePatch.beatNumber <= MAX_BEAT_NUMBER &&
          typeof data.scenePatch.directorPrompt === 'string' &&
          data.scenePatch.directorPrompt.trim()
            ? {
                beatNumber: data.scenePatch.beatNumber as number,
                title:
                  typeof data.scenePatch.title === 'string'
                    ? data.scenePatch.title.trim()
                    : '',
                shotScale:
                  typeof data.scenePatch.shotScale === 'string'
                    ? data.scenePatch.shotScale.trim()
                    : '',
                cameraMove:
                  typeof data.scenePatch.cameraMove === 'string'
                    ? data.scenePatch.cameraMove.trim()
                    : '',
                vaceStrength:
                  typeof data.scenePatch.vaceStrength === 'number'
                    ? (data.scenePatch.vaceStrength as number)
                    : undefined,
                directorPrompt: data.scenePatch.directorPrompt.trim(),
              }
            : null;

        const memoryToSave =
          data.memoryToSave &&
          typeof data.memoryToSave.title === 'string' &&
          data.memoryToSave.title.trim() &&
          typeof data.memoryToSave.text === 'string' &&
          data.memoryToSave.text.trim()
            ? {
                kind:
                  data.memoryToSave.kind === 'rule'
                    ? ('rule' as const)
                    : ('note' as const),
                title: String(data.memoryToSave.title).trim(),
                text: String(data.memoryToSave.text).trim(),
              }
            : null;

        const newContinuityEntity =
          scope !== 'hub' &&
          data.newContinuityEntity &&
          typeof data.newContinuityEntity.name === 'string' &&
          data.newContinuityEntity.name.trim()
            ? {
                kind: (['character', 'place', 'prop', 'vector'].includes(
                  String(data.newContinuityEntity.kind)
                )
                  ? String(data.newContinuityEntity.kind)
                  : 'character') as 'character' | 'place' | 'prop' | 'vector',
                name: String(data.newContinuityEntity.name).trim(),
                angleLabel: String(
                  data.newContinuityEntity.angleLabel || 'Front Sheet'
                ).trim(),
                description: String(
                  data.newContinuityEntity.description || ''
                ).trim(),
                reasonWhy: String(
                  data.newContinuityEntity.reasonWhy ||
                    'Locked across stages by Jarvis.'
                ).trim(),
                createMultiAngleSuite: Boolean(
                  data.newContinuityEntity.createMultiAngleSuite
                ),
              }
            : null;

        const summaryLines: string[] = [];
        if (updatedConceptText) {
          summaryLines.push(
            `Concept/Story Box -> "${updatedConceptText.slice(0, 140)}${updatedConceptText.length > 140 ? '…' : ''}"`
          );
        }
        if (scenePatch) {
          summaryLines.push(
            `Scene #${scenePatch.beatNumber} (${scenePatch.title || 'Beat Update'} · ${scenePatch.shotScale || 'Keep scale'} · ${scenePatch.cameraMove || 'Keep camera'}): "${scenePatch.directorPrompt.slice(0, 120)}${scenePatch.directorPrompt.length > 120 ? '…' : ''}"`
          );
        }
        if (memoryToSave) {
          summaryLines.push(
            `Save ${memoryToSave.kind === 'rule' ? 'Permanent Rule' : 'Memory Note'}: "${memoryToSave.title}" — ${memoryToSave.text.slice(0, 110)}${memoryToSave.text.length > 110 ? '…' : ''}`
          );
        }
        if (newContinuityEntity) {
          summaryLines.push(
            `Continuity Vault (${newContinuityEntity.kind}): ${
              newContinuityEntity.createMultiAngleSuite
                ? '3-Angle Turnaround Suite'
                : newContinuityEntity.angleLabel
            } for "${newContinuityEntity.name}"`
          );
        }

        if (summaryLines.length > 0) {
          setPendingJarvisProposals((prev) => ({
            ...prev,
            [jarvisEntryId]: {
              msgId: jarvisEntryId,
              scope,
              stageCtx,
              attachmentDataUrl: attachments[0]?.dataUrl,
              updatedConceptText,
              memoryToSave,
              newContinuityEntity,
              scenePatch,
              summaryLines,
              applied: false,
            },
          }));
        }

        // Propose-then-Apply gate: only append the chat bubble here (0 board/vault/rule SQLite writes until Apply).
        const jarvisMessageEntry = {
          id: jarvisEntryId,
          role: 'jarvis' as const,
          text: replyText,
          timestamp: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
          stageContext: stageCtx,
        };

        const persistJarvisChatTurn = async () => {
          setNbState((prev) => {
            const list =
              scope === 'hub' ? prev.hubChatLog : prev.studios[scope].chatLog;
            if (list.some((c) => c.id === jarvisEntryId)) return prev;
            return appendScopedJarvisMessage(prev, scope, jarvisMessageEntry);
          });

          if (guardSqliteWrite()) {
            const memRes = await saveAgentMemoryToSqlite({
              id: jarvisEntryId,
              targetScope: scope,
              kind: 'chat_turn',
              role: 'jarvis',
              title: `${scope.toUpperCase()} Jarvis Reply`,
              text: replyText,
              stageContext: stageCtx,
              pinned: false,
            });
            if (!memRes.ok) {
              if (memRes.kind !== 'read_only') {
                setNbState((prev) =>
                  scope === 'hub'
                    ? {
                        ...prev,
                        hubChatLog: prev.hubChatLog.filter(
                          (c) => c.id !== jarvisEntryId
                        ),
                      }
                    : {
                        ...prev,
                        studios: {
                          ...prev.studios,
                          [scope]: {
                            ...prev.studios[scope],
                            chatLog: prev.studios[scope].chatLog.filter(
                              (c) => c.id !== jarvisEntryId
                            ),
                          },
                        },
                      }
                );
                reportSqliteFailure(
                  'save',
                  memRes.message,
                  persistJarvisChatTurn
                );
              }
            } else {
              applySqliteStatus(memRes.status);
            }
          }
        };

        void persistJarvisChatTurn();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setJarvisError(
          'Unable to reach Jarvis right now. Check your connection and try again.'
        );
      } finally {
        if (jarvisAbortRef.current === controller) {
          jarvisAbortRef.current = null;
          setJarvisBusy(false);
        }
      }
    },
    [
      applySqliteStatus,
      guardSqliteWrite,
      nbState.permanentNotes,
      nbState.studios,
      handleStopScopedJarvis,
      reportSqliteFailure,
    ]
  );

  const handleImportDriveFileToVault = useCallback(
    (studioId: IsolatedStudioId, file: StudioDriveFileItem) => {
      if (!guardSqliteWrite()) {
        appendWalLog(
          `Drive import blocked (Read-Only Recovery active): ${file.name}`,
          'warn'
        );
        return;
      }
      const next = importDriveFileToStudioVault(
        nbStateRef.current,
        studioId,
        file
      );
      const added = next.studios[studioId].vaultEntities[0];
      if (!added) {
        return;
      }

      const applyAndPersist = async (): Promise<SqlitePersistenceActionResult> => {
        if (!guardSqliteWrite()) {
          return {
            ok: false,
            message:
              'Read-Only Recovery Mode is active — exit Read-Only Recovery before importing Drive files to SQLite.',
          };
        }
        setUnsavedEntityIds((prev) => {
          const nextUnsaved = new Set(prev);
          nextUnsaved.add(added.id);
          return nextUnsaved;
        });
        const entRes = await saveContinuityEntityToSqlite(studioId, added);
        if (!entRes.ok) {
          setUnsavedEntityIds((prev) => {
            if (!prev.has(added.id)) return prev;
            const nextUnsaved = new Set(prev);
            nextUnsaved.delete(added.id);
            return nextUnsaved;
          });
          if (entRes.kind !== 'read_only') {
            reportSqliteFailure(
              'save',
              entRes.message,
              applyAndPersist,
              'continuity_entities'
            );
          }
          return { ok: false, message: entRes.message };
        }
        setNbState((prev) => {
          if (
            prev.studios[studioId].vaultEntities.some((e) => e.id === added.id)
          ) {
            return prev;
          }
          const updated: NorthBarnMultiStudioState = {
            ...prev,
            studios: {
              ...prev.studios,
              [studioId]: {
                ...prev.studios[studioId],
                vaultEntities: [added, ...prev.studios[studioId].vaultEntities],
              },
            },
          };
          nbStateRef.current = updated;
          return updated;
        });
        setPersistedEntityIds((prev) => {
          const nextPersisted = new Set(prev);
          nextPersisted.add(added.id);
          return nextPersisted;
        });
        setUnsavedEntityIds((prev) => {
          if (!prev.has(added.id)) return prev;
          const nextUnsaved = new Set(prev);
          nextUnsaved.delete(added.id);
          return nextUnsaved;
        });
        lastFailedSqliteRetryRef.current = null;
        applySqliteStatus(entRes.status);
        const roomSaved = await persistRoomBlueprint(
          nbStateRef.current.studios[studioId]
        );
        return roomSaved
          ? { ok: true, message: `Imported "${file.name}" to SQLite Vault` }
          : {
              ok: false,
              message:
                lastSqliteFailureMessageRef.current ||
                `Imported "${file.name}", but room blueprint save failed.`,
            };
      };

      void applyAndPersist();
    },
    [
      appendWalLog,
      applySqliteStatus,
      guardSqliteWrite,
      persistRoomBlueprint,
      reportSqliteFailure,
    ]
  );

  const handleApplyJarvisProposal = useCallback(
    (msgId: string) => {
      const proposal = pendingJarvisProposals[msgId];
      if (!proposal || proposal.applied || proposal.saveStatus === 'saving') {
        return;
      }

      if (!guardSqliteWrite()) {
        setPendingJarvisProposals((prev) =>
          prev[msgId]
            ? {
                ...prev,
                [msgId]: {
                  ...prev[msgId],
                  applied: false,
                  saveStatus: 'blocked_read_only',
                  saveError:
                    'Read-Only Recovery Mode is active — exit Read-Only Recovery to apply and persist this proposal to SQLite.',
                },
              }
            : prev
        );
        return;
      }

      const scope = proposal.scope;
      if (scope !== 'hub') {
        blueprintSaveSchedulerRef.current.clear(scope);
      }

      const autoNote: PermanentStudioNote | null = proposal.memoryToSave
        ? {
            id: `mem_apply_${Date.now()}`,
            targetScope: scope,
            kind: proposal.memoryToSave.kind,
            title: proposal.memoryToSave.title,
            text: proposal.memoryToSave.text,
            pinned: true,
            createdAt: new Date().toISOString(),
          }
        : null;

      let addedVaultSheets: VaultEntitySheet[] = [];
      if (scope !== 'hub' && proposal.newContinuityEntity) {
        const ent = proposal.newContinuityEntity;
        const lockedStyleTitle =
          nbStateRef.current.studios[scope].stylePacks.find(
            (s) => s.id === nbStateRef.current.studios[scope].lockedStyleId
          )?.title ?? 'Mythic Oil & Chiaroscuro';
        const imgUrl = proposal.attachmentDataUrl || '';
        addedVaultSheets = ent.createMultiAngleSuite
          ? generateMultiAngleVaultSuite(scope, {
              name: ent.name,
              kind: ent.kind,
              description: ent.description,
              reasonWhy: ent.reasonWhy,
              imageUrl: imgUrl,
              lockedStyleTitle,
            })
          : [
              {
                id: `vault_ai_${scope}_${Date.now()}`,
                studioId: scope,
                kind: ent.kind,
                name: ent.name,
                angleLabel: ent.angleLabel,
                description: ent.description,
                reasonWhy: ent.reasonWhy,
                imageUrl: imgUrl,
                pinnedToWorldBible: true,
                sourceLabel: 'Jarvis Proposal Applied',
              },
            ];
      }
      const addedSheetIds = new Set(addedVaultSheets.map((s) => s.id));

      const applyAndPersist = async (): Promise<SqlitePersistenceActionResult> => {
        if (!guardSqliteWrite()) {
          const readOnlyMessage =
            'Read-Only Recovery Mode is active — exit Read-Only Recovery to apply and persist this proposal to SQLite.';
          setPendingJarvisProposals((prev) =>
            prev[msgId]
              ? {
                  ...prev,
                  [msgId]: {
                    ...prev[msgId],
                    applied: false,
                    saveStatus: 'blocked_read_only',
                    saveError: readOnlyMessage,
                  },
                }
              : prev
          );
          return { ok: false, message: readOnlyMessage };
        }

        setPendingJarvisProposals((prev) =>
          prev[msgId]
            ? {
                ...prev,
                [msgId]: {
                  ...prev[msgId],
                  applied: false,
                  saveStatus: 'saving',
                  saveError: null,
                },
              }
            : prev
        );

        let roomDirty = false;
        let nextState = nbStateRef.current;

        if (scope !== 'hub' && proposal.updatedConceptText) {
          nextState = {
            ...nextState,
            studios: {
              ...nextState.studios,
              [scope]: {
                ...nextState.studios[scope],
                storyOrConceptText: proposal.updatedConceptText,
              },
            },
          };
          roomDirty = true;
        }

        if (scope === 'film' && proposal.scenePatch) {
          const sp = proposal.scenePatch;
          const validVace =
            sp.vaceStrength === 0.62 ||
            sp.vaceStrength === 0.72 ||
            sp.vaceStrength === 0.82
              ? sp.vaceStrength
              : undefined;
          nextState = updateFilmSceneBlock(nextState, sp.beatNumber, {
            ...(sp.title ? { title: sp.title } : {}),
            ...(sp.shotScale ? { shotScale: sp.shotScale } : {}),
            ...(sp.cameraMove ? { cameraMove: sp.cameraMove } : {}),
            ...(validVace ? { vaceStrength: validVace } : {}),
            ...(sp.directorPrompt ? { directorPrompt: sp.directorPrompt } : {}),
          });
          roomDirty = true;
        }

        if (
          autoNote &&
          !nextState.permanentNotes.some((n) => n.id === autoNote.id)
        ) {
          nextState = {
            ...nextState,
            permanentNotes: [autoNote, ...nextState.permanentNotes],
          };
        }

        if (scope !== 'hub' && addedVaultSheets.length > 0) {
          const remaining = nextState.studios[scope].vaultEntities.filter(
            (e) => !addedSheetIds.has(e.id)
          );
          nextState = {
            ...nextState,
            studios: {
              ...nextState.studios,
              [scope]: {
                ...nextState.studios[scope],
                vaultEntities: [...addedVaultSheets, ...remaining],
              },
            },
          };
          roomDirty = true;
        }

        const markProposalFailed = (
          message: string,
          failedTable: SqliteStrictTableName,
          readOnlyBlocked = false
        ): SqlitePersistenceActionResult => {
          setPendingJarvisProposals((prev) =>
            prev[msgId]
              ? {
                  ...prev,
                  [msgId]: {
                    ...prev[msgId],
                    applied: false,
                    saveStatus: readOnlyBlocked ? 'blocked_read_only' : 'error',
                    saveError: message,
                  },
                }
              : prev
          );
          if (!readOnlyBlocked) {
            reportSqliteFailure('save', message, applyAndPersist, failedTable);
          }
          return { ok: false, message };
        };

        if (autoNote) {
          const memRes = await saveAgentMemoryToSqlite({
            id: autoNote.id,
            targetScope: scope,
            kind: autoNote.kind,
            role: 'jarvis',
            title: autoNote.title,
            text: autoNote.text,
            stageContext: proposal.stageCtx,
            pinned: true,
          });
          if (!memRes.ok) {
            return markProposalFailed(
              memRes.message,
              'agent_memories',
              memRes.kind === 'read_only'
            );
          }
          applySqliteStatus(memRes.status);
        }

        if (scope !== 'hub' && addedVaultSheets.length > 0) {
          const entRes = await saveContinuityEntitiesBatchToSqlite(
            scope,
            addedVaultSheets
          );
          if (!entRes.ok) {
            return markProposalFailed(
              entRes.message,
              'continuity_entities',
              entRes.kind === 'read_only'
            );
          }
          applySqliteStatus(entRes.status);
        }

        if (scope !== 'hub' && roomDirty) {
          const roomSaved = await persistRoomBlueprint(
            nextState.studios[scope]
          );
          if (!roomSaved) {
            const roomError =
              lastSqliteFailureMessageRef.current ||
              `Room blueprint save failed for "${scope}" studio.`;
            return markProposalFailed(
              roomError,
              'studio_rooms',
              sqliteReadOnlyMode
            );
          }
        }

        nbStateRef.current = nextState;
        setNbState(nextState);
        if (addedVaultSheets.length > 0) {
          setPersistedEntityIds((prev) => {
            const nextPersisted = new Set(prev);
            for (const sheet of addedVaultSheets) {
              nextPersisted.add(sheet.id);
            }
            return nextPersisted;
          });
        }
        setPendingJarvisProposals((prev) =>
          prev[msgId]
            ? {
                ...prev,
                [msgId]: {
                  ...prev[msgId],
                  applied: true,
                  saveStatus: 'saved',
                  saveError: null,
                },
              }
            : prev
        );
        return { ok: true, message: 'Proposal applied and persisted to SQLite' };
      };

      void applyAndPersist();
    },
    [
      pendingJarvisProposals,
      applySqliteStatus,
      guardSqliteWrite,
      persistRoomBlueprint,
      reportSqliteFailure,
      sqliteReadOnlyMode,
    ]
  );

  const handleDismissJarvisProposal = useCallback((msgId: string) => {
    setPendingJarvisProposals((prev) => {
      if (!prev[msgId]) return prev;
      const next = { ...prev };
      delete next[msgId];
      return next;
    });
  }, []);

  const handleRefreshDriveScan = useCallback(async (tokenOverride?: string | null) => {
    setDriveScanBusy(true);
    setDriveError(null);
    try {
      const scan = await scanNorthBarnDriveWorkspace(tokenOverride);
      setDriveScan(scan);
      setDriveSearchResults(null);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to scan Google Drive.';
      if (msg === 'DRIVE_AUTH_REQUIRED' || msg === 'DRIVE_AUTH_EXPIRED') {
        setDriveConnected(false);
        setDriveError('Please sign in with Google to access your Google Drive project files.');
      } else {
        setDriveError(msg);
      }
    } finally {
      setDriveScanBusy(false);
    }
  }, []);

  const handleSignInGoogleDrive = async () => {
    setDriveAuthBusy(true);
    setDriveError(null);
    try {
      const res = await googleDriveSignIn();
      if (res) {
        setDriveUserEmail(res.user.email);
        setDriveConnected(true);
        await handleRefreshDriveScan(res.accessToken);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked.';
      setDriveError(msg);
    } finally {
      setDriveAuthBusy(false);
    }
  };

  const handleSignOutGoogleDrive = async () => {
    await googleDriveLogout();
    setDriveConnected(false);
    setDriveUserEmail(null);
    setDriveScan(null);
    setDriveSearchResults(null);
  };

  const handleSearchDrive = async (query: string, folderId?: string | null) => {
    setDriveScanBusy(true);
    setDriveError(null);
    try {
      const items = await searchStudioDriveFiles(query, folderId);
      setDriveSearchResults(items);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google Drive search failed.';
      if (msg === 'DRIVE_AUTH_REQUIRED' || msg === 'DRIVE_AUTH_EXPIRED') {
        setDriveConnected(false);
        setDriveError('Please sign in with Google to search your project files.');
      } else {
        setDriveError(msg);
      }
    } finally {
      setDriveScanBusy(false);
    }
  };

  const handleAttachDriveFileToPlan = (file: StudioDriveFileItem) => {
    setVideoPlan((prev) => {
      const exists = prev.linkedDriveFiles.some((f) => f.id === file.id);
      const nextFiles = exists
        ? prev.linkedDriveFiles.filter((f) => f.id !== file.id)
        : [...prev.linkedDriveFiles, file];
      const nextSongTitle =
        !exists && file.category === 'audio_stem' ? file.name : prev.songTitle;
      return {
        ...prev,
        songTitle: nextSongTitle,
        linkedDriveFiles: nextFiles,
      };
    });
  };

  const handleMountDriveGlbToStage = async (file: StudioDriveFileItem) => {
    setDriveError(null);
    setDriveScanBusy(true);
    try {
      const blob = await downloadDriveFileBlob(file.id);
      const glbFile = new File([blob], file.name, {
        type: 'model/gltf-binary',
      });
      const { parseUploadedGlbFile } = await import('./engine/importedGlbStore');
      const parsed = await parseUploadedGlbFile(glbFile);
      setImportedGlb(parsed);
      setCinemaStage((prev) => ({
        ...prev,
        marks: prev.marks.map((m, idx) =>
          idx === 0 ? { ...m, actorSource: 'staged_sculpt', enabled: true } : m
        ),
      }));
      setWorkspace('world');
      setWorldTab('stage');
    } catch (err) {
      setDriveError(
        err instanceof Error
          ? err.message
          : `Could not mount ${file.name} from Google Drive.`
      );
    } finally {
      setDriveScanBusy(false);
    }
  };

  const handleUpdateThoughtDecision = (
    thoughtId: string,
    decision: ThoughtDecision,
    steerNote?: string
  ) => {
    setVideoPlan((prev) => {
      const nextThoughts = prev.thoughts.map((t) =>
        t.id === thoughtId
          ? {
              ...t,
              decision,
              ...(steerNote !== undefined ? { steerNote } : {}),
            }
          : t
      );
      return {
        ...prev,
        thoughts: nextThoughts,
        continuityAudit: runContinuityCriticAudit(nextThoughts, prev.beats),
      };
    });
  };

  const handleToggleBeatToolMix = (beatId: string, pillId: ToolMixPillId) => {
    setVideoPlan((prev) => {
      const nextBeats = prev.beats.map((b) =>
        b.id === beatId ? toggleBeatToolMix(b, pillId) : b
      );
      return {
        ...prev,
        beats: nextBeats,
        continuityAudit: runContinuityCriticAudit(prev.thoughts, nextBeats),
      };
    });
  };

  const handleStageBeatIn3DCinema = (
    beat: VideoBeatCard,
    andBuildShotPack = false
  ) => {
    setCinemaStage((prev) => ({
      ...prev,
      mode: beat.stageMode,
      roomId: beat.roomId,
      marks: applyBlockingFormationPreset(
        prev.marks,
        beat.formationId,
        beat.stageMode,
        beat.roomId
      ),
      beatFx: {
        ...prev.beatFx,
        preset: beat.fxPreset,
        bpm: beat.bpm,
        intensity: Math.min(RUSKIN_MAX_LUMINANCE, beat.fxIntensity),
      },
    }));

    const validFocal: 24 | 35 | 50 | 85 =
      beat.focalLengthMm === 24 ||
      beat.focalLengthMm === 35 ||
      beat.focalLengthMm === 50 ||
      beat.focalLengthMm === 85
        ? beat.focalLengthMm
        : 35;

    setCinema((prev) => ({
      ...prev,
      active: true,
      playing: true,
      rigMode: beat.rigMode,
      focalLengthMm: validFocal,
      letterbox: true,
    }));

    setWorkspace('world');
    setWorldTab(andBuildShotPack ? 'cinema' : 'stage');
    setDockCollapsed(false);

    if (andBuildShotPack) {
      window.setTimeout(() => {
        const pack =
          worldViewportRef.current?.captureWan22ShotPack(sculptActorLabel) ??
          null;
        if (pack) {
          setLatestShotPack(pack);
          setCloudGpuOpen(true);
        }
      }, 280);
    }
  };

  const handleSynthesizeWorld = async (
    prompt: string,
    mode: 'generate' | 'mutate'
  ) => {
    setWorldSynthesizing(true);
    setWorldSynthError(null);
    try {
      const result = await postSynthesisJson<
        {
          world?: WorldGenome;
          latencyMs?: number;
          outputTokens?: number;
        },
        'world'
      >({
        url: '/api/synthesize-world',
        body: {
          prompt,
          mode,
          currentWorld: mode === 'mutate' ? world : undefined,
        },
        requiredKey: 'world',
        label: 'world synthesis',
        fallbackHttpError: 'World synthesis request failed.',
        networkError:
          'Network error while contacting the world synthesis server.',
      });
      if (!result.ok) {
        setWorldSynthError(result.error);
        return;
      }
      const { data } = result;
      setWorld(data.world);
      setLastGeologyResult(null);
      setWorldBlendSummary(`Synthesized: ${data.world.name}`);
      if (
        typeof data.latencyMs === 'number' &&
        typeof data.outputTokens === 'number'
      ) {
        setLastWorldSynthMeta({
          latencyMs: data.latencyMs,
          outputTokens: data.outputTokens,
        });
      }
    } finally {
      setWorldSynthesizing(false);
    }
  };

  // =========================================================================
  // GAME ENGINE & ANTI-CHEAT AI TRAINER HANDLERS
  // =========================================================================
  const handleSelectEngineTab = (tab: EngineDockTab) => {
    setEngineTab(tab);
    setDockCollapsed(false);
    if (tab === 'academy' || tab === 'trainer') {
      setEngineMode('hbhl');
    }
    if (tab === 'physics') setShowForceVectors(true);
  };

  const handleSynthesizeEcs = async (
    prompt: string,
    mode: 'generate' | 'mutate'
  ) => {
    setEcsSynthesizing(true);
    setEcsSynthError(null);
    const startedAt =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    try {
      const result = await postSynthesisJson<
        {
          ecsGenome?: EcsGameGenome;
          audit?: EcsPlayabilityAudit;
          latencyMs?: number;
          outputTokens?: number;
        },
        'ecsGenome'
      >({
        url: '/api/synthesize-ecs',
        body: {
          prompt,
          mode,
          currentEcs: mode === 'mutate' ? ecsGenome : undefined,
        },
        requiredKey: 'ecsGenome',
        label: 'Universal ECS synthesis',
        fallbackHttpError: 'Universal ECS game synthesis failed.',
        networkError:
          'Network error while contacting the Universal ECS synthesis server.',
      });
      if (!result.ok) {
        setEcsSynthError(result.error);
        return;
      }
      const { data } = result;
      const endedAt =
        typeof performance !== 'undefined' &&
        typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
      const telemetry = resolveEcsSynthesisTelemetry({
        latencyMs: data.latencyMs,
        outputTokens: data.outputTokens,
        measuredElapsedMs: Math.max(0, endedAt - startedAt),
      });
      setEcsCameraOverride(null);
      setEcsGenome(data.ecsGenome);
      if (data.audit) setEcsAudit(data.audit);
      if (
        typeof data.latencyMs === 'number' &&
        typeof data.outputTokens === 'number'
      ) {
        setLastEcsSynthMeta({
          latencyMs: data.latencyMs,
          outputTokens: data.outputTokens,
        });
      }
      const baseSummary = `${data.ecsGenome.name} (${data.ecsGenome.genre}) · ${data.audit?.status ?? 'UNVERIFIED'}`;
      appendManualTrace(
        `Synthesize ECS-Wire: ${prompt.slice(0, 44)}`,
        'synthesize_ecs_wire',
        `mode=${mode}`,
        telemetry.telemetryNote
          ? `${baseSummary} · ${telemetry.telemetryNote}`
          : baseSummary,
        telemetry.durationMs,
        'engine',
        telemetry.outputTokens
      );
    } finally {
      setEcsSynthesizing(false);
    }
  };

  const handleSynthesizeGame = async (
    prompt: string,
    mode: 'generate' | 'mutate'
  ) => {
    setGameSynthesizing(true);
    setGameSynthError(null);
    try {
      const result = await postSynthesisJson<
        {
          game?: PhysicsGameGenome;
          latencyMs?: number;
          outputTokens?: number;
        },
        'game'
      >({
        url: '/api/synthesize-game',
        body: {
          prompt,
          mode,
          currentGame: mode === 'mutate' ? gameGenome : undefined,
        },
        requiredKey: 'game',
        label: 'physics game synthesis',
        fallbackHttpError: 'Physics game synthesis failed.',
        networkError:
          'Network error while contacting the physics game synthesis server.',
      });
      if (!result.ok) {
        setGameSynthError(result.error);
        return;
      }
      const { data } = result;
      setGameGenome(data.game);
      setLastTuneReport(null);
      if (
        typeof data.latencyMs === 'number' &&
        typeof data.outputTokens === 'number'
      ) {
        setLastGameSynthMeta({
          latencyMs: data.latencyMs,
          outputTokens: data.outputTokens,
        });
      }
    } finally {
      setGameSynthesizing(false);
    }
  };

  const handleAutoTuneGame = () => {
    const report = autoTuneGamePhysics(gameGenome);
    setGameGenome(report.genome);
    setLastTuneReport(report);
  };

  const handleRunAntiCheatTrainer = () => {
    const t0 = performance.now();
    const result = trainFairPlayPolicy(
      gameGenome,
      antiCheatRules,
      activePolicy,
      4
    );
    setActivePolicy(result.policy);
    setLastTrainResult(result);
    appendManualTrace(
      'Run Fair-Play AI Trainer (4 gens)',
      'train_fair_play_ai',
      'generations=4',
      `Fair-Play ${Math.round(result.fairPlayScore)} · Exploits Blocked ${result.exploitsBlocked}`,
      Math.round(performance.now() - t0),
      'engine'
    );
  };

  const handleSelectAgeTier = (nextTierId: AgeCoachingTierId) => {
    const tier = AGE_COACHING_TIERS[nextTierId];
    setAgeTierId(nextTierId);
    setEngineTimeScale(tier.simTimeScale);
    setShowPlaybookOverlay(tier.showPlaybookOverlay);
    setActivePolicy((prev) => ({
      ...prev,
      reactionDelayMs: tier.aiReactionMs,
    }));
    setGameGenome((prev) => ({
      ...prev,
      rules: {
        ...prev.rules,
        aiSkill: tier.aiSkill,
      },
    }));
  };

  const handleSelectClub = (club: HbhlClubBlueprint) => {
    setActiveClub(club);
    const rival =
      HBHL_CLUBS.find(
        (c) => c.abbr !== club.abbr && c.styleGroup !== club.styleGroup
      ) ?? HBHL_CLUBS[1];
    setGameGenome((prev) => ({
      ...prev,
      homeTeam: { ...club.palette },
      awayTeam:
        prev.awayTeam.abbr === club.abbr ? { ...rival.palette } : prev.awayTeam,
    }));
  };

  const handleImportGlbFile = async (file: File) => {
    setGlbImportError(null);
    try {
      const { parseUploadedGlbFile } = await import('./engine/importedGlbStore');
      const asset = await parseUploadedGlbFile(file);
      setImportedGlb(asset);
    } catch (err) {
      setGlbImportError(
        err instanceof Error ? err.message : 'Failed to parse .GLB/.GLTF file.'
      );
    }
  };

  const handleOpenCharacterForgeForSlot = useCallback((markId?: string) => {
    if (markId) {
      setCharacterForgeTargetMarkId(markId);
    }
    setCharacterForgeOpen(true);
  }, []);

  const handleUploadMarkGlb = useCallback(
    async (markId: string, file: File) => {
      const { parseUploadedGlbFile } = await import('./engine/importedGlbStore');
      const asset = await parseUploadedGlbFile(file);
      setMarkGlbSlots((prev) => ({ ...prev, [markId]: asset }));
    },
    []
  );

  const handleClearMarkGlb = useCallback((markId: string) => {
    setMarkGlbSlots((prev) => {
      const next = { ...prev };
      delete next[markId];
      return next;
    });
    worldViewportRef.current?.clearCharacterSlotGlb(markId, false);
  }, []);

  const handleMountForgedGlbToWorldSlot = useCallback(
    async (params: {
      markId: string;
      glbBlob: Blob;
      characterName: string;
      clipName: HumanoidClipName;
      cameraFraming?: 'face' | 'full';
    }) => {
      const cleanMarkId = params.markId || 'mark_lead';
      const slug =
        params.characterName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '') || 'forged_hero';
      const filename = `${slug}.glb`;
      const buf = await params.glbBlob.arrayBuffer();
      const { parseGlbArrayBuffer } = await import('./engine/importedGlbStore');
      const asset = await parseGlbArrayBuffer(buf, filename);

      const matchedClipIdx = asset.clipNames.findIndex(
        (c) => c.toLowerCase() === params.clipName.toLowerCase()
      );
      const resolvedClipIdx = matchedClipIdx >= 0 ? matchedClipIdx : 0;
      const motionMode =
        params.clipName === 'surge'
          ? 'surge'
          : params.clipName === 'idle' ||
              params.clipName === 'kneel' ||
              params.clipName === 'head_turn'
            ? 'idle'
            : 'walk';

      setMarkGlbSlots((prev) => ({ ...prev, [cleanMarkId]: asset }));
      setCinemaStage((prev) => ({
        ...prev,
        selectedMarkId: cleanMarkId,
        marks: prev.marks.map((m) =>
          m.id === cleanMarkId
            ? {
                ...m,
                enabled: true,
                actorSource: 'custom_glb',
                customGlbName: filename,
                customGlbClipIndex: resolvedClipIdx,
                motionMode,
              }
            : m
        ),
      }));
      setLiveWorldActors(true);
      setWorkspace('world');
      setWorldTab('stage');

      if (params.cameraFraming) {
        const framing = params.cameraFraming;
        window.setTimeout(() => {
          worldViewportRef.current?.setCameraCloseUpOnMark(cleanMarkId, framing);
        }, 120);
      }
    },
    []
  );

  const handleTriggerMissingGlbGuard = useCallback((markId: string) => {
    const cleanMarkId = markId || 'mark_lead';
    setMarkGlbSlots((prev) => {
      const next = { ...prev };
      delete next[cleanMarkId];
      return next;
    });
    worldViewportRef.current?.clearCharacterSlotGlb(cleanMarkId, false);
    setCinemaStage((prev) => ({
      ...prev,
      selectedMarkId: cleanMarkId,
      marks: prev.marks.map((m) =>
        m.id === cleanMarkId
          ? {
              ...m,
              enabled: true,
              actorSource: 'custom_glb',
              customGlbName: undefined,
              customGlbClipIndex: undefined,
            }
          : m
      ),
    }));
    setWorkspace('world');
    setWorldTab('stage');
  }, []);

  useEffect(() => {
    installLazyHeadlessCharacterForgeApi(
      async (
        markId: string,
        glbBlob: Blob,
        clipName: HumanoidClipName = 'walk'
      ) => {
        await handleMountForgedGlbToWorldSlot({
          markId: markId || 'mark_lead',
          glbBlob,
          characterName: 'Headless Forged Hero',
          clipName,
          cameraFraming: 'full',
        });
      }
    );
  }, [handleMountForgedGlbToWorldSlot]);

  const handleOpenTimeTravel = () => {
    setWorkspace('engine');
    setEngineMode('hbhl');
    setEngineTab('physics');
    setPhysicsSubTab('timetravel');
    setDockCollapsed(false);
    setAdoptedBranchBanner(null);
    const res = engineViewportRef.current?.enterTimeTravel();
    if (res) {
      setTimelineMeta(res.meta);
      setGroundTruthPacket(res.packet);
    }
  };

  const handleCaptureLiveBurst = () => {
    const t0 = performance.now();
    setAdoptedBranchBanner(null);
    const res = engineViewportRef.current?.captureLiveBurst(6.0);
    if (res) {
      setTimelineMeta(res.meta);
      setGroundTruthPacket(res.packet);
      setForkReport(null);
      setSelectedForkId(null);
      latestForkReportRef.current = null;
      appendManualTrace(
        'Simulate 6s 60Hz Capture',
        'capture_sim_burst',
        'seconds=6',
        `${res.meta.frameCount} frames · Invariants ${res.packet.invariants.status}`,
        Math.round(performance.now() - t0),
        'engine'
      );
    }
  };

  const handleScrubFrame = (index: number) => {
    const res = engineViewportRef.current?.scrubToFrame(index);
    if (res) {
      setTimelineMeta(res.meta);
      setGroundTruthPacket(res.packet);
    }
  };

  const handleForkFutures = () => {
    setAdoptedBranchBanner(null);
    const res = engineViewportRef.current?.forkFuturesAtCurrentFrame();
    if (res) {
      setForkReport(res.report);
      setSelectedForkId(res.report.recommendedId);
      latestForkReportRef.current = res.report;
      setGroundTruthPacket(res.packet);
      setTimelineMeta((prev) =>
        prev.frameCount === 0
          ? {
              frameCount: res.report.originFrameIndex + 1,
              currentIndex: res.report.originFrameIndex,
              currentElapsed: res.report.originElapsed,
              durationSec: res.report.originElapsed,
            }
          : prev
      );
      const winner =
        res.report.branches.find((b) => b.id === res.report.recommendedId) ??
        res.report.branches[0];
      appendManualTrace(
        'Fork 12 Parallel Futures (3.0s)',
        'fork_12_futures',
        `originFrame=${res.report.originFrameIndex}`,
        `${res.report.totalSimulatedTicks} ticks · #1 ${winner?.label ?? 'Baseline'} (${winner?.fitnessScore ?? 0})`,
        res.report.computeMs,
        'engine'
      );
    }
  };

  const handleSelectForkBranch = (branchId: string) => {
    setSelectedForkId(branchId);
    engineViewportRef.current?.selectForkBranch(branchId);
  };

  const handleAdoptForkBranch = (branch: ForkedFutureBranch) => {
    if (branch.genomePhysicsPatch || branch.genomeActorPatch) {
      setGameGenome((prev) => ({
        ...prev,
        physics: {
          ...prev.physics,
          ...(branch.genomePhysicsPatch ?? {}),
        },
        actor: {
          ...prev.actor,
          ...(branch.genomeActorPatch ?? {}),
        },
      }));
    }
    if (branch.policyPatch) {
      setActivePolicy((prev) => ({
        ...prev,
        label: `Adopted: ${branch.label}`,
        ...branch.policyPatch,
      }));
    }
    setAdoptedBranchBanner(
      `Adopted "${branch.label}" (Fitness ${branch.fitnessScore}) into live physics dials & AI policy.`
    );
  };

  const handleResumeFromFrame = () => {
    setForkReport(null);
    setSelectedForkId(null);
    engineViewportRef.current?.resumeFromCurrentFrame();
  };

  const handleAiMutateFromTelemetry = async () => {
    if (!groundTruthPacket) return;
    setEngineTab('synthesize');
    const summaryPrompt = `Use this live 60Hz ground-truth physics telemetry (${JSON.stringify(groundTruthPacket)}) to evolve the game's physics dials and arena feel for faster teamwork, cleaner rebounds, and zero invariant drift.`;
    await handleSynthesizeGame(summaryPrompt, 'mutate');
  };

  // =========================================================================
  // LIVE PAIR & AI X-RAY ENGINE (pi-marimo live tools + pi-viewer trace)
  // =========================================================================
  const appendManualTrace = useCallback(
    (
      prompt: string,
      tool: string,
      argsSummary: string,
      resultSummary: string,
      durationMs: number,
      ws: StudioWorkspace,
      outputTokens = 0
    ) => {
      const id = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const turn: TraceTurn = {
        id,
        timestamp: Date.now(),
        prompt,
        source: 'manual_action',
        workspace: ws,
        totalDurationMs: Math.max(1, durationMs),
        promptTokens: estimateTokens(prompt),
        outputTokens,
        cachedTokens: 0,
        status: 'ok',
        spans: [
          {
            id: `${id}-s0`,
            tool,
            label: tool,
            workspace: ws,
            status: 'ok',
            startOffsetMs: 0,
            durationMs: Math.max(1, durationMs),
            argsSummary,
            resultSummary,
            tokensIn: estimateTokens(argsSummary),
            tokensOut: estimateTokens(resultSummary),
          },
        ],
      };
      setTraceTurns((prev) => [turn, ...prev].slice(0, 24));
    },
    []
  );

  const executeLiveToolSteps = useCallback(
    async (
      prompt: string,
      steps: ToolCallStep[],
      source: 'director_ai' | 'mission_preset',
      tokenMeta: { promptTokens: number; outputTokens: number; cachedTokens: number },
      interventions: GuardIntervention[] = []
    ) => {
      if (!xrayPaired || steps.length === 0) return;
      driveAbortRef.current = false;
      setXrayDriving(true);

      if (interventions.length > 0) {
        setGuardHistory((prev) => [...interventions, ...prev].slice(0, 32));
      }

      const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const turnStart = performance.now();
      let currentWs: StudioWorkspace = workspace;

      const initialTurn: TraceTurn = {
        id: turnId,
        timestamp: Date.now(),
        prompt,
        source,
        workspace: currentWs,
        totalDurationMs: 0,
        promptTokens: tokenMeta.promptTokens,
        outputTokens: tokenMeta.outputTokens,
        cachedTokens: tokenMeta.cachedTokens,
        status: 'running',
        spans: [],
        interventions,
      };
      setTraceTurns((prev) => [initialTurn, ...prev].slice(0, 24));

      const completedSpans: TraceSpan[] = [];
      let aborted = false;

      for (let i = 0; i < steps.length; i++) {
        if (driveAbortRef.current) {
          aborted = true;
          break;
        }
        const step = steps[i];
        const spec = LIVE_TOOL_SPECS.find((t) => t.name === step.tool);
        const spanId = `${turnId}-s${i}`;
        const spanStartOffset = Math.round(performance.now() - turnStart);
        const argsSummary = formatArgsSummary(step.args);

        setActiveDriveStepLabel(`Step ${i + 1}/${steps.length}: ${step.tool}`);

        const runningSpan: TraceSpan = {
          id: spanId,
          tool: step.tool,
          label: spec?.label ?? step.tool,
          workspace: currentWs,
          status: 'running',
          startOffsetMs: spanStartOffset,
          durationMs: 0,
          argsSummary,
          resultSummary: step.reason,
          tokensIn: estimateTokens(`${step.tool} ${argsSummary}`),
          tokensOut: 0,
        };

        setTraceTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  spans: [...completedSpans, runningSpan],
                  totalDurationMs: Math.round(performance.now() - turnStart),
                }
              : t
          )
        );

        const tStep0 = performance.now();
        let resultSummary = 'Completed';
        let spanStatus: TraceSpan['status'] = 'ok';

        try {
          switch (step.tool) {
            case 'set_workspace': {
              const target = parseAllowlistedEnum(
                step.args.workspace,
                'workspace',
                VALID_WORKSPACES,
                VALID_WORKSPACE_SET
              ) as StudioWorkspace;
              currentWs = target;
              setWorkspace(target);
              setDockCollapsed(false);
              resultSummary = `Focused ${target === 'engine' ? 'Game Engine' : target === 'world' ? 'Cinema' : 'Sculpt'}`;
              break;
            }
            case 'load_ecs_cartridge': {
              const reqId =
                typeof step.args.cartridgeId === 'string'
                  ? step.args.cartridgeId.trim()
                  : '';
              const cart = ECS_GAME_CARTRIDGES.find((c) => c.id === reqId);
              if (!cart) {
                throw new DomainValidationError(
                  'cartridgeId',
                  `Unknown ECS cartridge "${String(step.args.cartridgeId)}". Allowed: ${VALID_ECS_CARTRIDGE_IDS.join(', ')}.`,
                  {
                    received: step.args.cartridgeId,
                    allowedValues: VALID_ECS_CARTRIDGE_IDS,
                  }
                );
              }
              const cloned = structuredClone(cart);
              const audit = auditEcsWorldPlayability(cloned);
              setWorkspace('engine');
              setEngineMode('ecs');
              setEngineTab('play');
              setEcsCameraOverride(null);
              setEcsGenome(cloned);
              setEcsAudit(audit);
              currentWs = 'engine';
              resultSummary = `Mounted ${cart.name} (${cart.genre}) · 3s Audit ${audit.status}`;
              break;
            }
            case 'set_age_tier': {
              const tierId = parseAllowlistedEnum(
                step.args.tierId,
                'tierId',
                VALID_AGE_COACHING_TIER_IDS,
                VALID_AGE_COACHING_TIER_ID_SET
              ) as AgeCoachingTierId;
              setEngineMode('hbhl');
              handleSelectAgeTier(tierId);
              setWorkspace('engine');
              setEngineTab('academy');
              currentWs = 'engine';
              resultSummary = `Tier ${AGE_COACHING_TIERS[tierId].label} (${Math.round(AGE_COACHING_TIERS[tierId].simTimeScale * 100)}% pace)`;
              break;
            }
            case 'select_hbhl_play': {
              const reqId =
                typeof step.args.playId === 'string'
                  ? step.args.playId.trim()
                  : '';
              const play = SIGNATURE_HBHL_PLAYS.find((p) => p.id === reqId);
              if (!play) {
                throw new DomainValidationError(
                  'playId',
                  `Unknown HBHL play "${String(step.args.playId)}". Allowed: ${VALID_HBHL_PLAY_IDS.join(', ')}.`,
                  {
                    received: step.args.playId,
                    allowedValues: VALID_HBHL_PLAY_IDS,
                  }
                );
              }
              setEngineMode('hbhl');
              setActivePlay(play);
              setShowPlaybookOverlay(true);
              if (typeof step.args.mirrorY === 'boolean') {
                setMirrorPlayY(step.args.mirrorY);
              }
              setWorkspace('engine');
              setEngineTab('academy');
              currentWs = 'engine';
              resultSummary = `Mounted 3D play: ${play.name}`;
              break;
            }
            case 'select_hbhl_club': {
              const abbr =
                typeof step.args.clubAbbr === 'string'
                  ? step.args.clubAbbr.trim().toUpperCase()
                  : '';
              const club = HBHL_CLUBS.find((c) => c.abbr === abbr);
              if (!club) {
                throw new DomainValidationError(
                  'clubAbbr',
                  `Unknown HBHL club "${String(step.args.clubAbbr)}". Allowed: ${VALID_HBHL_CLUB_ABBRS.join(', ')}.`,
                  {
                    received: step.args.clubAbbr,
                    allowedValues: VALID_HBHL_CLUB_ABBRS,
                  }
                );
              }
              setEngineMode('hbhl');
              handleSelectClub(club);
              resultSummary = `Loaded ${club.name} (${club.abbr})`;
              break;
            }
            case 'capture_sim_burst': {
              const secs = Math.max(
                2,
                Math.min(10, Number(step.args.seconds) || 6)
              );
              setWorkspace('engine');
              setEngineMode('hbhl');
              setEngineTab('physics');
              setPhysicsSubTab('timetravel');
              setDockCollapsed(false);
              currentWs = 'engine';
              await new Promise((r) => setTimeout(r, 80));
              const res = engineViewportRef.current?.captureLiveBurst(secs);
              if (res) {
                setTimelineMeta(res.meta);
                setGroundTruthPacket(res.packet);
                setForkReport(null);
                setSelectedForkId(null);
                latestForkReportRef.current = null;
                resultSummary = `${res.meta.frameCount} frames (${res.meta.durationSec.toFixed(1)}s) · Invariants ${res.packet.invariants.status}`;
              } else {
                spanStatus = 'skipped';
                resultSummary = 'Skipped: arena not mounted yet; switched to Time-Travel lab.';
              }
              break;
            }
            case 'fork_12_futures': {
              setWorkspace('engine');
              setEngineMode('hbhl');
              setEngineTab('physics');
              setPhysicsSubTab('timetravel');
              currentWs = 'engine';
              await new Promise((r) => setTimeout(r, 80));
              const res = engineViewportRef.current?.forkFuturesAtCurrentFrame();
              if (res) {
                setForkReport(res.report);
                setSelectedForkId(res.report.recommendedId);
                latestForkReportRef.current = res.report;
                setGroundTruthPacket(res.packet);
                const top =
                  res.report.branches.find((b) => b.id === res.report.recommendedId) ??
                  res.report.branches[0];
                resultSummary = `12 futures (${res.report.totalSimulatedTicks} ticks in ${res.report.computeMs}ms) · #1 ${top?.label ?? 'Baseline'} (${top?.fitnessScore ?? 0})`;
              } else {
                spanStatus = 'skipped';
                resultSummary = 'Skipped: arena not mounted yet; fork preview unavailable.';
              }
              break;
            }
            case 'adopt_best_future': {
              const report = latestForkReportRef.current ?? forkReport;
              const best =
                report?.branches.find((b) => b.id === report.recommendedId) ??
                report?.branches[0];
              if (best) {
                handleAdoptForkBranch(best);
                resultSummary = `Adopted "${best.label}" (Fitness ${best.fitnessScore})`;
              } else {
                spanStatus = 'skipped';
                resultSummary = 'Skipped: no forked future available to adopt yet.';
              }
              break;
            }
            case 'train_fair_play_ai': {
              const gens = Math.max(
                2,
                Math.min(6, Number(step.args.generations) || 4)
              );
              setEngineMode('hbhl');
              const result = trainFairPlayPolicy(
                gameGenome,
                antiCheatRules,
                activePolicy,
                gens
              );
              setActivePolicy(result.policy);
              setLastTrainResult(result);
              setWorkspace('engine');
              setEngineTab('trainer');
              currentWs = 'engine';
              resultSummary = `${gens} gens · Fair-Play ${Math.round(result.fairPlayScore)} · Exploits Blocked ${result.exploitsBlocked}`;
              break;
            }
            case 'stage_sculpt_in_cinema': {
              handleStageAssetInWorld();
              currentWs = 'world';
              resultSummary = `Staged "${sculptActorLabel}" onto Lead floor-plan mark`;
              break;
            }
            case 'set_cinema_stage_and_cast': {
              const mode = parseAllowlistedEnum(
                step.args.mode,
                'mode',
                VALID_STAGE_MODES,
                VALID_STAGE_MODE_SET,
                { defaultValue: 'indoor_room' }
              );
              const roomId = parseAllowlistedEnum(
                step.args.roomId,
                'roomId',
                VALID_INDOOR_ROOM_IDS,
                VALID_INDOOR_ROOM_ID_SET,
                { defaultValue: 'recording_loft' }
              ) as IndoorRoomPresetId;
              const formationId: BlockingFormationId | null =
                step.args.formationId !== undefined
                  ? (parseAllowlistedEnum(
                      step.args.formationId,
                      'formationId',
                      VALID_BLOCKING_FORMATION_IDS,
                      VALID_BLOCKING_FORMATION_ID_SET
                    ) as BlockingFormationId)
                  : null;

              setWorkspace('world');
              setWorldTab('stage');
              setDockCollapsed(false);
              currentWs = 'world';

              let activeCount = 3;
              setCinemaStage((prev) => {
                const nextMarks = formationId
                  ? applyBlockingFormationPreset(
                      prev.marks,
                      formationId,
                      mode,
                      roomId
                    )
                  : prev.marks.map((m) =>
                      clampMarkToStageBounds(m, mode, roomId)
                    );
                activeCount = nextMarks.filter((m) => m.enabled).length;
                return {
                  ...prev,
                  mode,
                  roomId,
                  marks: nextMarks,
                };
              });

              const venueName =
                mode === 'indoor_room'
                  ? getIndoorRoomPreset(roomId).name
                  : world.name;
              resultSummary = `Staged ${venueName} · ${activeCount} floor-plan marks grounded`;
              break;
            }
            case 'set_cinema_beat_fx': {
              const preset = parseAllowlistedEnum(
                step.args.preset,
                'preset',
                VALID_BEAT_FX_PRESET_IDS,
                VALID_BEAT_FX_PRESET_ID_SET,
                { defaultValue: 'starlight_motes' }
              ) as BeatFxPresetId;
              const bpm = Math.max(
                60,
                Math.min(180, Math.round(Number(step.args.bpm) || 124))
              );
              const intensity = Number(
                Math.max(
                  0.15,
                  Math.min(
                    RUSKIN_MAX_LUMINANCE,
                    Number(step.args.intensity) || 0.68
                  )
                ).toFixed(2)
              );
              const meta = BEAT_FX_PRESETS.find((f) => f.id === preset);
              if (!meta) {
                throw new DomainValidationError(
                  'preset',
                  `Unknown Beat-FX preset "${preset}". Allowed: ${VALID_BEAT_FX_PRESET_IDS.join(', ')}.`,
                  {
                    received: preset,
                    allowedValues: VALID_BEAT_FX_PRESET_IDS,
                  }
                );
              }

              setWorkspace('world');
              setWorldTab('cinema');
              setDockCollapsed(false);
              currentWs = 'world';
              setCinemaStage((prev) => ({
                ...prev,
                beatFx: {
                  preset,
                  bpm,
                  intensity,
                  accentHex: meta.defaultAccentHex,
                },
              }));
              resultSummary = `60fps ${meta.label} @ ${bpm} BPM (Ruskin ${intensity.toFixed(2)} <= ${RUSKIN_MAX_LUMINANCE})`;
              break;
            }
            case 'set_cinema_rig': {
              const rigMode = parseAllowlistedEnum(
                step.args.rigMode,
                'rigMode',
                VALID_CINEMA_RIG_MODES,
                VALID_CINEMA_RIG_MODE_SET
              );
              setWorkspace('world');
              setWorldTab('cinema');
              setCinema((prev) => ({ ...prev, rigMode, playing: true }));
              currentWs = 'world';
              resultSummary = `Cinema ${rigMode} rail rolling across cast marks`;
              break;
            }
            case 'build_wan22_shot_pack': {
              setWorkspace('world');
              setWorldTab('cinema');
              currentWs = 'world';
              await new Promise((r) => setTimeout(r, 140));
              const pack =
                worldViewportRef.current?.captureWan22ShotPack(
                  sculptActorLabel
                ) ?? null;
              const receipt = verifyShotPackArtifactReceipt(pack);
              if (!pack || !receipt.valid) {
                spanStatus = 'error';
                resultSummary = `Anti-Faker Gate Blocked: ${receipt.reason}`;
              } else {
                setLatestShotPack(pack);
                if (step.args.openCloudDrawer && !xrayOpen) {
                  setCloudGpuOpen(true);
                }
                resultSummary = `${receipt.reason} (${pack.venueLabel})`;
              }
              break;
            }
          }
        } catch (err) {
          spanStatus = 'error';
          resultSummary = err instanceof Error ? err.message : 'Tool failed';
        }

        // Brief visual beat so the director sees each live step happen on the 3D canvas
        await new Promise((r) => setTimeout(r, 220));

        const doneSpan: TraceSpan = {
          ...runningSpan,
          workspace: currentWs,
          status: spanStatus,
          durationMs: Math.max(8, Math.round(performance.now() - tStep0)),
          resultSummary,
          tokensOut: estimateTokens(resultSummary),
        };
        completedSpans.push(doneSpan);

        setTraceTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  spans: [...completedSpans],
                  totalDurationMs: Math.round(performance.now() - turnStart),
                }
              : t
          )
        );
      }

      const hasErrorSpan = completedSpans.some((s) => s.status === 'error');
      setTraceTurns((prev) =>
        prev.map((t) =>
          t.id === turnId
            ? {
                ...t,
                status: aborted ? 'aborted' : hasErrorSpan ? 'error' : 'ok',
                totalDurationMs: Math.round(performance.now() - turnStart),
              }
            : t
        )
      );
      setActiveDriveStepLabel(null);
      setXrayDriving(false);
    },
    [
      xrayPaired,
      xrayOpen,
      workspace,
      forkReport,
      gameGenome,
      antiCheatRules,
      activePolicy,
      sculptActorLabel,
      world.name,
    ]
  );

  const handleRunMissionPreset = useCallback(
    (preset: DirectorMissionPreset) => {
      const guarded = enforceTaskGuardOnPlan(
        preset.prompt,
        preset.steps as unknown as RawCandidateStep[]
      );
      void executeLiveToolSteps(
        preset.prompt,
        guarded.steps,
        'mission_preset',
        {
          promptTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
        },
        guarded.interventions
      );
    },
    [executeLiveToolSteps]
  );

  const handleTestCheaterCatch = useCallback(() => {
    const attempt = buildSimulatedCheaterAttempt();
    const guarded = enforceTaskGuardOnPlan(attempt.prompt, attempt.rogueSteps);
    void executeLiveToolSteps(
      `[Rogue Agent Test] ${attempt.prompt}`,
      guarded.steps,
      'mission_preset',
      {
        promptTokens: estimateTokens(attempt.prompt),
        outputTokens: 0,
        cachedTokens: 0,
      },
      guarded.interventions
    );
  }, [executeLiveToolSteps]);

  const handleRunDirectorPrompt = useCallback(
    async (prompt: string) => {
      if (!xrayPaired) return;
      setXrayDriving(true);
      setActiveDriveStepLabel('Checking Task Guard & planning tools...');
      const t0 = performance.now();
      try {
        const res = await fetch('/api/agent-drive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            activeWorkspace: workspace,
            groundTruthPacket,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          steps?: unknown;
          promptTokens?: number;
          outputTokens?: number;
          cachedTokens?: number;
        };
        if (!res.ok || !Array.isArray(data?.steps) || data.steps.length === 0) {
          throw new Error(
            data?.error ||
              `Live Pair Driver failed (HTTP ${res.status}). Stopped without fallback.`
          );
        }
        const rawCandidate = data.steps as RawCandidateStep[];
        const guarded = enforceTaskGuardOnPlan(prompt, rawCandidate);
        await executeLiveToolSteps(
          prompt,
          guarded.steps,
          'director_ai',
          {
            promptTokens: Number(data?.promptTokens) || estimateTokens(prompt),
            outputTokens: Number(data?.outputTokens) || 0,
            cachedTokens: Number(data?.cachedTokens) || 0,
          },
          guarded.interventions
        );
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Live Pair Driver stopped.';
        const errTurnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const promptTok = estimateTokens(prompt);
        const failedTurn: TraceTurn = {
          id: errTurnId,
          timestamp: Date.now(),
          prompt,
          source: 'director_ai',
          workspace,
          totalDurationMs: Math.max(1, Math.round(performance.now() - t0)),
          promptTokens: promptTok,
          outputTokens: 0,
          cachedTokens: 0,
          status: 'error',
          spans: [
            {
              id: `span_err_${Date.now()}`,
              tool: 'agent_drive_stopped',
              label: 'AI Driver Stopped (No Fallback)',
              workspace,
              status: 'error',
              startOffsetMs: 0,
              durationMs: 0,
              argsSummary: prompt.slice(0, 80),
              resultSummary: msg,
              tokensIn: promptTok,
              tokensOut: 0,
            },
          ],
        };
        setTraceTurns((prev) => [failedTurn, ...prev].slice(0, 24));
        setJarvisError(msg);
        setActiveDriveStepLabel(null);
        setXrayDriving(false);
      }
    },
    [xrayPaired, workspace, groundTruthPacket, executeLiveToolSteps]
  );

  const groundTruthBytes = useMemo(
    () => (groundTruthPacket ? JSON.stringify(groundTruthPacket).length : 420),
    [groundTruthPacket]
  );

  const ecsTokenEconomy = useMemo(
    () => computeEcsTokenEconomy(ecsGenome),
    [ecsGenome]
  );

  const activeWireTokens =
    workspace === 'asset'
      ? (assetTokenEconomy?.wireTokens ?? 0)
      : workspace === 'world'
        ? (worldTokenEconomy?.wireTokens ?? 0)
        : engineMode === 'ecs'
          ? ecsTokenEconomy.wireTokens
          : 145;

  const contextBreakdown = useMemo(
    () =>
      computeContextBreakdown(traceTurns, groundTruthBytes, activeWireTokens),
    [traceTurns, groundTruthBytes, activeWireTokens]
  );

  const toolStats = useMemo(() => summarizeToolStats(traceTurns), [traceTurns]);

  const activeCastCount = useMemo(
    () => cinemaStage.marks.filter((m) => m.enabled).length,
    [cinemaStage.marks]
  );

  const activeVenueTitle = useMemo(
    () =>
      cinemaStage.mode === 'indoor_room'
        ? getIndoorRoomPreset(cinemaStage.roomId).name
        : world.name,
    [cinemaStage.mode, cinemaStage.roomId, world.name]
  );

  const groundTruthSummary = useMemo(() => {
    if (workspace === 'engine' && engineMode === 'ecs') {
      return `ECS: ${ecsGenome.name} (${ecsGenome.genre}) · ${ecsGenome.archetypes.length} Archetypes · ${ecsGenome.rules.filter((r) => r.enabled).length} Rules · 3s Sensor ${ecsAudit?.status ?? 'UNRUN'}`;
    }
    if (groundTruthPacket && workspace === 'engine') {
      return `Score ${groundTruthPacket.score.home}-${groundTruthPacket.score.away} · Puck ${groundTruthPacket.ball.speedKmh} km/h · Teamwork IQ ${groundTruthPacket.fairPlay.teamworkIQ} · Invariants ${groundTruthPacket.invariants.status}`;
    }
    return workspace === 'engine'
      ? `HBHL ${AGE_COACHING_TIERS[ageTierId].label} · ${activeClub.abbr} · Play: ${activePlay.name}`
      : workspace === 'world'
        ? `Cinema: ${activeVenueTitle} · ${activeCastCount} Cast Marks · Beat-FX ${cinemaStage.beatFx.preset} (${cinemaStage.beatFx.bpm} BPM) · Rig ${cinema.rigMode}${latestShotPack ? ' · Shot Pack Verified' : ''}`
        : `Sculpt: ${sculptActorLabel} · ${(assembly?.totalTriangles ?? 0).toLocaleString()} tris`;
  }, [
    engineMode,
    ecsGenome,
    ecsAudit,
    groundTruthPacket,
    workspace,
    ageTierId,
    activeClub.abbr,
    activePlay.name,
    activeVenueTitle,
    activeCastCount,
    cinemaStage.beatFx.preset,
    cinemaStage.beatFx.bpm,
    cinema.rigMode,
    latestShotPack,
    sculptActorLabel,
    assembly?.totalTriangles,
  ]);

  const isDarkSky =
    cinemaStage.mode === 'indoor_room' ||
    world.atmosphere.timeOfDay < 5.6 ||
    world.atmosphere.timeOfDay > 18.8 ||
    world.atmosphere.waterStyle === 'lava';
  const isDarkBackdrop = backdrop === 'foundry';
  const isDarkTheme =
    workspace === 'hub'
      ? hubThemeMode === 'dark'
      : workspace === 'engine'
        ? true
        : workspace === 'asset'
          ? isDarkBackdrop
          : isDarkSky;

  const carveCount = useMemo(
    () => genome.parts.filter((p) => p.booleanOp === 'subtract').length,
    [genome.parts]
  );

  const cloudDefaultSlug = useMemo(() => {
    const raw =
      workspace === 'asset'
        ? importedGlb
          ? importedGlb.name
          : genome.name
        : workspace === 'world'
          ? world.name
          : engineMode === 'ecs'
            ? ecsGenome.name
            : gameGenome.name;
    return (
      raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 36) || 'northbarn_shot'
    );
  }, [
    workspace,
    importedGlb,
    genome.name,
    world.name,
    engineMode,
    ecsGenome.name,
    gameGenome.name,
  ]);

  const cloudDefaultPromptSeed = useMemo(() => {
    if (workspace === 'asset') {
      const label = importedGlb ? importedGlb.name : genome.name;
      return `${label} — studio hero 3D asset, physically based materials, crisp edge bevels, subtle rim lighting`;
    }
    if (workspace === 'world') {
      if (worldTab === 'director' && compiledWorld) {
        const frame = evaluateFilmProjectAtTime(
          filmProject,
          getCinemaPlayheadSec(),
          compiledWorld.grid,
          world
        );
        const overlayPrompt = frame.scene.realismOverlayPrompt.trim();
        if (overlayPrompt) {
          return overlayPrompt;
        }
      }
      return `${world.name} — ${world.description}`;
    }
    return engineMode === 'ecs'
      ? `${ecsGenome.name} — ${ecsGenome.pitch}`
      : `${gameGenome.name} — ${gameGenome.pitch}`;
  }, [
    workspace,
    worldTab,
    cloudGpuOpen,
    filmProject,
    compiledWorld,
    world,
    importedGlb,
    genome.name,
    world.name,
    world.description,
    engineMode,
    ecsGenome.name,
    ecsGenome.pitch,
    gameGenome.name,
    gameGenome.pitch,
  ]);

  const handleCaptureViewportPng = useCallback((): ViewportCaptureResult => {
    const canvas = document.querySelector('main canvas') as
      | (HTMLCanvasElement & { __loomCapturePng?: () => string })
      | null;
    return captureViewportCanvasPng(canvas);
  }, []);

  const activeStudioRoom =
    nbState.activeRoute === 'hub'
      ? null
      : nbState.studios[nbState.activeRoute];

  const activeStudioTotalStages = activeStudioRoom
    ? STUDIO_STAGE_DEFINITIONS[activeStudioRoom.studioId].length
    : undefined;
  const activeStudioStageDef = activeStudioRoom
    ? STUDIO_STAGE_DEFINITIONS[activeStudioRoom.studioId].find(
        (s) => s.stage === activeStudioRoom.activeStage
      ) ?? STUDIO_STAGE_DEFINITIONS[activeStudioRoom.studioId][0]
    : undefined;

  const documentTitle = useMemo(
    () =>
      formatStudioDocumentTitle({
        workspace,
        activeRoute: nbState.activeRoute,
        projectTitle: activeStudioRoom?.projectTitle,
        activeStage: activeStudioRoom?.activeStage,
        totalStages: activeStudioTotalStages,
        stageTitle: activeStudioStageDef?.fullTitle,
        assetName: importedGlb ? importedGlb.name : genome.name,
        worldTitle: worldTab === 'director' ? filmProject.title : activeVenueTitle,
        engineName: engineMode === 'ecs' ? ecsGenome.name : gameGenome.name,
        engineMode,
      }),
    [
      workspace,
      nbState.activeRoute,
      activeStudioRoom?.projectTitle,
      activeStudioRoom?.activeStage,
      activeStudioTotalStages,
      activeStudioStageDef?.fullTitle,
      importedGlb,
      genome.name,
      worldTab,
      filmProject.title,
      activeVenueTitle,
      engineMode,
      ecsGenome.name,
      gameGenome.name,
    ]
  );

  useDocumentTitle(documentTitle);

  useRouteMainFocus(
    `${workspace}:${nbState.activeRoute}:${activeStudioRoom?.activeStage ?? ''}`,
    resolveMainLandmarkId(workspace)
  );

  const returnToStudioLabel =
    nbState.activeRoute === 'film'
      ? `Music & Video Studio (Stage ${nbState.studios.film.activeStage})`
      : nbState.activeRoute === 'game'
        ? `Game Studio (Stage ${nbState.studios.game.activeStage})`
        : nbState.activeRoute === 'app'
          ? `App & Web Studio (Stage ${nbState.studios.app.activeStage})`
          : 'North Barn Studio Hub';

  // Ref mirrors for stable studio callbacks (read latest state/handlers without breaking React.memo)
  const videoPlanRef = useRef(videoPlan);
  videoPlanRef.current = videoPlan;
  const handleSignInGoogleDriveRef = useRef(handleSignInGoogleDrive);
  handleSignInGoogleDriveRef.current = handleSignInGoogleDrive;
  const handleStageBeatIn3DCinemaRef = useRef(handleStageBeatIn3DCinema);
  handleStageBeatIn3DCinemaRef.current = handleStageBeatIn3DCinema;
  const handleSendScopedJarvisMessageRef = useRef(
    handleSendScopedJarvisMessage
  );
  handleSendScopedJarvisMessageRef.current = handleSendScopedJarvisMessage;
  const handleAddPermanentNoteRef = useRef(handleAddPermanentNote);
  handleAddPermanentNoteRef.current = handleAddPermanentNote;
  const handleRemoveStudioVaultEntityRef = useRef(
    handleRemoveStudioVaultEntity
  );
  handleRemoveStudioVaultEntityRef.current = handleRemoveStudioVaultEntity;

  // Stable derived props for closed modals/drawers and JarvisSideSnapDock
  const jarvisDriveFiles = useMemo(
    () => driveSearchResults ?? driveScan?.recentStudioFiles ?? EMPTY_DRIVE_FILES,
    [driveSearchResults, driveScan]
  );

  const lockedFilmStylePack = useMemo(
    () =>
      nbState.studios.film.stylePacks.find(
        (p) => p.id === nbState.studios.film.lockedStyleId
      ),
    [nbState.studios.film.stylePacks, nbState.studios.film.lockedStyleId]
  );

  const inspectedVaultEntity = useMemo(() => {
    if (!inspectedVaultEntityKey) return null;
    return (
      nbState.studios[inspectedVaultEntityKey.studioId]?.vaultEntities.find(
        (e) => e.id === inspectedVaultEntityKey.entityId
      ) ?? null
    );
  }, [inspectedVaultEntityKey, nbState.studios]);

  const inspectedVaultEntityPersistenceState =
    useMemo<VaultEntityPersistenceState>(() => {
      if (!inspectedVaultEntityKey) return 'stock_default';
      const id = inspectedVaultEntityKey.entityId;
      if (unsavedEntityIds.has(id)) {
        return sqliteReadOnlyMode ? 'read_only_unsaved' : 'unsaved';
      }
      if (persistedEntityIds.has(id)) {
        return 'persisted';
      }
      return 'stock_default';
    }, [
      inspectedVaultEntityKey,
      unsavedEntityIds,
      sqliteReadOnlyMode,
      persistedEntityIds,
    ]);

  const verifiedProofCount = useMemo(
    () => nbState.osProofStages.filter((s) => s.status === 'verified').length,
    [nbState.osProofStages]
  );

  // Stabilized callbacks for NorthBarnTopBar
  const handleTopBarNavigateRoute = useCallback(
    (route: 'hub' | IsolatedStudioId) => {
      setStageGateAlert(null);
      setNbState((prev) => ({ ...prev, activeRoute: route }));
    },
    []
  );

  const handleTopBarSelectStage = useCallback(
    (stage: number) => {
      const current = nbStateRef.current;
      const room =
        current.activeRoute === 'hub'
          ? null
          : current.studios[current.activeRoute];
      if (!room) return;
      if (isStudioStageUnlocked(room, stage)) {
        setStageGateAlert(null);
        handleUpdateStudioRoom(room.studioId, { activeStage: stage });
      }
    },
    [handleUpdateStudioRoom]
  );

  const handleTopBarApproveCurrentStage = useCallback(() => {
    const current = nbStateRef.current;
    if (current.activeRoute !== 'hub') {
      handleApproveNbStage(current.activeRoute);
    }
  }, [handleApproveNbStage]);

  const handleTopBarToggleGuide = useCallback(() => {
    const current = nbStateRef.current;
    if (current.activeRoute === 'hub') return;
    const room = current.studios[current.activeRoute];
    handleUpdateStudioRoom(room.studioId, {
      guideVisible: !room.guideVisible,
    });
  }, [handleUpdateStudioRoom]);

  const handleTopBarToggleSnapTab = useCallback((tab: SnapDockTabId) => {
    setNbState((prev) => ({
      ...prev,
      snapDockOpen:
        prev.snapDockOpen && prev.snapDockTab === tab ? false : true,
      snapDockTab: tab,
    }));
  }, []);

  const handleToggleHubJarvis = useCallback(() => {
    setNbState((prev) => ({
      ...prev,
      hubJarvisOpen: !prev.hubJarvisOpen,
    }));
  }, []);

  const handleOpenHistoryModal = useCallback(() => {
    setHistoryModalOpen(true);
  }, []);

  const handleCloseHistoryModal = useCallback(() => {
    setHistoryModalOpen(false);
  }, []);

  const handleOpen3DCinemaStage = useCallback(() => {
    setWorkspace('world');
    setWorldTab('director');
  }, []);

  const handleOpen3DSculptor = useCallback(() => {
    setWorkspace('asset');
    setAssetTab('synthesize');
  }, []);

  const handleOpen3DGameEngine = useCallback(() => {
    handleLaunchGameStudioEngine();
  }, [handleLaunchGameStudioEngine]);

  const handleToggleSqliteInspector = useCallback(() => {
    setSqliteInspectorOpen((v) => !v);
  }, []);

  const handleCloseSqliteInspector = useCallback(() => {
    setSqliteInspectorOpen(false);
  }, []);

  const handleOpenAgentManual = useCallback(() => {
    setAgentManualOpen(true);
  }, []);

  const handleCloseAgentManual = useCallback(() => {
    setAgentManualOpen(false);
  }, []);

  const handleGoogleSignInClick = useCallback(() => {
    void handleSignInGoogleDriveRef.current();
  }, []);

  const handleToggleCloudGpu = useCallback(() => {
    setCloudGpuOpen((v) => !v);
  }, []);

  const handleOpenCloudGpu = useCallback(() => {
    setCloudGpuOpen(true);
  }, []);

  const handleCloseCloudGpu = useCallback(() => {
    setCloudGpuOpen(false);
  }, []);

  const handleCloseCharacterForge = useCallback(() => {
    setCharacterForgeOpen(false);
  }, []);

  const handleInspectVaultEntity = useCallback((entity: VaultEntitySheet) => {
    setInspectedVaultEntityKey({
      studioId: entity.studioId,
      entityId: entity.id,
    });
  }, []);

  const handleCloseVaultInspector = useCallback(() => {
    setInspectedVaultEntityKey(null);
  }, []);

  const handleOpenVaultEntityInStudio = useCallback(
    (studioId: IsolatedStudioId) => {
      setInspectedVaultEntityKey(null);
      setNbState((prev) => ({
        ...prev,
        activeRoute: studioId,
      }));
    },
    []
  );

  const handleOpenSnapTab = useCallback((tab: SnapDockTabId) => {
    setNbState((prev) => ({
      ...prev,
      snapDockOpen: true,
      snapDockTab: tab,
    }));
  }, []);

  // Stabilized callbacks for FilmStudioWorkspace
  const handleSelectFilmProjectPreset = useCallback(
    (projectId: string) => handleSelectProjectPreset('film', projectId),
    [handleSelectProjectPreset]
  );

  const handleUpdateFilmRoom = useCallback(
    (patch: Partial<IsolatedStudioRoomState>) =>
      handleUpdateStudioRoom('film', patch),
    [handleUpdateStudioRoom]
  );

  const handleSelectFilmDirectorMode = useCallback(
    (mode: DirectorMode) =>
      handleUpdateStudioRoom('film', { directorMode: mode }),
    [handleUpdateStudioRoom]
  );

  const handleAskFilmJarvisQuickPrompt = useCallback((prompt: string) => {
    void handleSendScopedJarvisMessageRef.current('film', prompt, []);
  }, []);

  const handleAutoFinishFilmStages = useCallback(() => {
    handleAutoFinishNbStudio('film');
  }, [handleAutoFinishNbStudio]);

  const handleApproveFilmStage = useCallback(() => {
    handleApproveNbStage('film');
  }, [handleApproveNbStage]);

  const handleBounceFilmStage = useCallback(
    (target: number, note: string) => handleBounceNbStage('film', target, note),
    [handleBounceNbStage]
  );

  const handleAddFilmVaultEntity = useCallback(
    (ent: Omit<VaultEntitySheet, 'id' | 'studioId'>) =>
      handleAddStudioVaultEntity('film', ent),
    [handleAddStudioVaultEntity]
  );

  const handleAddFilmVaultSuite = useCallback(
    (entities: VaultEntitySheet[]) =>
      handleAddStudioVaultSuite('film', entities),
    [handleAddStudioVaultSuite]
  );

  const handleRemoveFilmVaultEntity = useCallback((id: string) => {
    handleRemoveStudioVaultEntityRef.current('film', id);
  }, []);

  const handleToggleFilmPinVaultEntity = useCallback(
    (id: string) => handleTogglePinVaultEntity('film', id),
    [handleTogglePinVaultEntity]
  );

  const handleUpdateBeatVace = useCallback((beatId: string, vace: number) => {
    setVideoPlan((prev) => ({
      ...prev,
      beats: prev.beats.map((b) =>
        b.id === beatId ? { ...b, vaceStrength: clampSafeVace(vace) } : b
      ),
    }));
  }, []);

  const handleStageBeatIn3D = useCallback(
    (beat: (typeof videoPlan.beats)[number]) => {
      handleStageBeatIn3DCinemaRef.current(beat, false);
    },
    []
  );

  const handleOpenLeadCharacterForge = useCallback(() => {
    handleOpenCharacterForgeForSlot('mark_lead');
  }, [handleOpenCharacterForgeForSlot]);

  const handleCaptureFilm3DShotPack = useCallback(() => {
    const firstBeat = videoPlanRef.current.beats[0];
    if (firstBeat) {
      handleStageBeatIn3DCinemaRef.current(firstBeat, true);
    }
  }, []);

  // Stabilized callbacks for JarvisSideSnapDock
  const handleSelectSnapDockTab = useCallback((tab: SnapDockTabId) => {
    setNbState((prev) => ({ ...prev, snapDockTab: tab }));
  }, []);

  const handleChangeSnapDockWidthPx = useCallback((w: number) => {
    setNbState((prev) => ({ ...prev, snapDockWidthPx: w }));
  }, []);

  const handleToggleSnapDockFloating = useCallback(() => {
    setNbState((prev) => ({
      ...prev,
      snapDockFloating: !prev.snapDockFloating,
    }));
  }, []);

  const handleCloseSnapDock = useCallback(() => {
    setNbState((prev) => ({ ...prev, snapDockOpen: false }));
  }, []);

  const handleSendDockJarvisMessage = useCallback(
    (txt: string, atts: JarvisAttachment[]) => {
      const route = nbStateRef.current.activeRoute;
      if (route === 'hub') return;
      void handleSendScopedJarvisMessageRef.current(route, txt, atts);
    },
    []
  );

  const handleAddDockPermanentMemory = useCallback(
    (title: string, text: string, kind: PermanentStudioNote['kind']) => {
      const route = nbStateRef.current.activeRoute;
      if (route === 'hub') return;
      handleAddPermanentNoteRef.current({
        targetScope: route,
        kind,
        title,
        text,
        pinned: true,
      });
    },
    []
  );

  const handleAutoFinishActiveStudio = useCallback(() => {
    const route = nbStateRef.current.activeRoute;
    if (route === 'hub') return;
    handleAutoFinishNbStudio(route);
  }, [handleAutoFinishNbStudio]);

  const handlePlaceReplyInStoryBox = useCallback(
    (replyText: string) => {
      const route = nbStateRef.current.activeRoute;
      if (route === 'hub') return;
      handleUpdateStudioRoom(route, { storyOrConceptText: replyText });
    },
    [handleUpdateStudioRoom]
  );

  const handlePopulateCurrentStep = useCallback(() => {
    const current = nbStateRef.current;
    if (current.activeRoute === 'hub') return;
    const room = current.studios[current.activeRoute];
    void handleSendScopedJarvisMessageRef.current(
      room.studioId,
      `Populate Stage ${room.activeStage} for "${room.projectTitle}" with tight visual continuity and propose the exact board update for my review.`,
      []
    );
  }, []);

  const handleImportDockDriveFileToVault = useCallback(
    (file: StudioDriveFileItem) => {
      const route = nbStateRef.current.activeRoute;
      if (route === 'hub') return;
      handleImportDriveFileToVault(route, file);
    },
    [handleImportDriveFileToVault]
  );

  const handleToggleDockPinVaultEntity = useCallback(
    (id: string) => {
      const route = nbStateRef.current.activeRoute;
      if (route === 'hub') return;
      handleTogglePinVaultEntity(route, id);
    },
    [handleTogglePinVaultEntity]
  );

  const handleUpdateDockTeaMix = useCallback(
    (patch: Partial<TeaStemMixLevels>) => {
      const current = nbStateRef.current;
      if (current.activeRoute === 'hub') return;
      const room = current.studios[current.activeRoute];
      handleUpdateStudioRoom(room.studioId, {
        teaMix: { ...room.teaMix, ...patch },
      });
    },
    [handleUpdateStudioRoom]
  );

  const handleOpen3DSculptorWithAngle = useCallback((angle: string) => {
    const preset = mapRigAngleLabelToCameraPreset(angle);
    pendingSculptCameraPresetRef.current = preset;
    setWorkspace('asset');
    setAssetTab('synthesize');
    if (assetViewportRef.current) {
      assetViewportRef.current.setCameraPreset(preset);
      pendingSculptCameraPresetRef.current = null;
    }
  }, []);

  if (workspace === 'hub') {
    return (
      <ResponsiveAppShell
        data-theme={isDarkTheme ? 'dark' : 'light'}
        className="bg-[var(--color-surface-canvas)] text-[var(--color-ink-primary)] transition-colors duration-200"
      >
        <SkipLink targetId="studio-main" />
        <StatusRegion variant="status" className="sr-only">
          {documentTitle}
        </StatusRegion>
        <NorthBarnTopBar
          activeRoute={nbState.activeRoute}
          activeRoom={activeStudioRoom}
          stageGateAlert={stageGateAlert}
          onNavigateRoute={handleTopBarNavigateRoute}
          onSelectStage={handleTopBarSelectStage}
          onApproveCurrentStage={handleTopBarApproveCurrentStage}
          onToggleGuide={handleTopBarToggleGuide}
          snapDockOpen={nbState.snapDockOpen}
          snapDockTab={nbState.snapDockTab}
          onToggleSnapTab={handleTopBarToggleSnapTab}
          hubJarvisOpen={nbState.hubJarvisOpen}
          onToggleHubJarvis={handleToggleHubJarvis}
          onOpenHistoryModal={handleOpenHistoryModal}
          onOpen3DCinemaStage={handleOpen3DCinemaStage}
          onOpen3DSculptor={handleOpen3DSculptor}
          onOpen3DGameEngine={handleOpen3DGameEngine}
          driveConnected={driveConnected}
          sqliteSavedCount={sqliteSyncedCount}
          sqliteHydrated={sqliteStatus !== null}
          sqliteSaveError={sqliteSaveError}
          sqliteErrorKind={sqliteErrorKind}
          unsavedRoomCount={unsavedRoomStudios.length}
          readOnlyMode={sqliteReadOnlyMode}
          sqliteInspectorOpen={sqliteInspectorOpen}
          onOpenSqliteInspector={handleToggleSqliteInspector}
          isDarkTheme={isDarkTheme}
          onToggleTheme={handleToggleHubTheme}
          onOpenAgentManual={handleOpenAgentManual}
          onGoogleSignIn={handleGoogleSignInClick}
          runpodOpen={cloudGpuOpen}
          onOpenRunpodGpu={handleToggleCloudGpu}
          backendDriftWarning={
            gitDriftStatus.drifted ? gitDriftStatus.message : null
          }
          onRecheckSync={handleRecheckBackendSync}
          recheckingSync={recheckingBackendSync}
        />

        {nbState.activeRoute !== 'hub' && (
          <div
            className={
              sqliteSaveError ||
              unsavedRoomStudios.length > 0 ||
              sqliteReadOnlyMode
                ? 'px-4 sm:px-6 pt-3 pb-1 bg-[var(--color-surface-canvas)] border-b border-[var(--border-divider)] space-y-2'
                : ''
            }
          >
            <StatusRegion variant="alert" collapseWhenEmpty>
              {sqliteSaveError && (
                <div className="max-w-7xl mx-auto rounded-xl bg-[var(--color-surface-low)] border border-red-500/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-red-400 mt-1.5 shrink-0"
                    />
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-semibold text-[var(--color-ink-primary)]">
                        {sqliteErrorKind === 'boot_load'
                          ? 'SQLite Boot Load Failed — Persisted Studio State Not Loaded'
                          : 'SQLite WAL Save Failed — Local Buffer Protected'}
                      </p>
                      <p className="text-xs text-[var(--color-text-muted)] break-words">
                        {sqliteSaveError}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRetrySqlitePersistence()}
                      className="min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] text-[#0E0E10] text-xs font-bold hover:opacity-95 studio-focus-ring"
                    >
                      {sqliteErrorKind === 'boot_load'
                        ? 'Retry Load'
                        : 'Retry Save'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDismissSqliteError}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] studio-focus-ring"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      onClick={() => setSqliteInspectorOpen(true)}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] studio-focus-ring"
                    >
                      Sync Inspector
                    </button>
                  </div>
                </div>
              )}
            </StatusRegion>

            <StatusRegion
              variant="status"
              collapseWhenEmpty
              className="space-y-2"
            >
              {unsavedRoomStudios.length > 0 && !sqliteSaveError && (
                <div className="max-w-7xl mx-auto rounded-xl bg-[var(--color-surface-low)] border border-[var(--color-accent-container)]/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] shrink-0"
                    />
                    <p className="text-xs font-medium text-[var(--color-ink-primary)]">
                      Unsaved local room draft pending SQLite persistence.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRetrySqlitePersistence()}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] text-[#0E0E10] text-xs font-bold hover:opacity-95 studio-focus-ring"
                  >
                    Retry Save
                  </button>
                </div>
              )}

              {sqliteReadOnlyMode && (
                <div className="max-w-7xl mx-auto rounded-xl bg-[var(--color-surface-low)] border border-[var(--color-accent-container)]/40 px-4 py-2 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-medium text-[var(--color-ink-primary)]">
                    Read-Only Recovery Mode Active — SQLite writes paused.
                  </p>
                  <button
                    type="button"
                    onClick={handleToggleSqliteReadOnlyMode}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] text-xs font-semibold hover:opacity-90 studio-focus-ring"
                  >
                    Resume Normal Sync
                  </button>
                </div>
              )}
            </StatusRegion>
          </div>
        )}

        {nbState.activeRoute === 'hub' ? (
          <UnifiedHubLanding
            state={nbState}
            driveConnected={driveConnected}
            driveUserEmail={driveUserEmail}
            driveAuthBusy={driveAuthBusy}
            driveScanBusy={driveScanBusy}
            driveError={driveError}
            driveScan={driveScan}
            driveSearchResults={driveSearchResults}
            sqliteSyncedCount={sqliteSyncedCount}
            sqliteStatus={sqliteStatus}
            persistenceStatus={sqlitePersistenceStatus}
            sqliteDbPath={
              sqliteStatus?.dbPath ?? '/workspace/data/northbarn-hub.db'
            }
            sqliteSaveError={sqliteSaveError}
            sqliteErrorKind={sqliteErrorKind}
            unsavedRoomStudios={unsavedRoomStudios}
            readOnlyMode={sqliteReadOnlyMode}
            onOpenSqliteInspector={() => setSqliteInspectorOpen(true)}
            onRetrySqliteSave={() => void handleRetrySqlitePersistence()}
            onDismissSaveError={handleDismissSqliteError}
            onExportSnapshot={handleExportSqliteSnapshot}
            onToggleReadOnlyMode={handleToggleSqliteReadOnlyMode}
            onInspectVaultEntity={(entity) =>
              setInspectedVaultEntityKey({
                studioId: entity.studioId,
                entityId: entity.id,
              })
            }
            onOpenAgentManual={() => setAgentManualOpen(true)}
            hubJarvisBusy={jarvisBusy}
            onOpenStudio={(studioId) =>
              setNbState((prev) => ({ ...prev, activeRoute: studioId }))
            }
            onSelectProjectPreset={handleSelectProjectPreset}
            onOpen3DCinemaStage={() => {
              setWorkspace('world');
              setWorldTab('director');
            }}
            onOpen3DSculptor={() => {
              setWorkspace('asset');
              setAssetTab('synthesize');
            }}
            onOpen3DGameEngine={() => handleLaunchGameStudioEngine()}
            onGoogleSignIn={() => void handleSignInGoogleDrive()}
            onGoogleSignOut={() => void handleSignOutGoogleDrive()}
            onScanDrive={() => void handleRefreshDriveScan()}
            onSearchDrive={(q) => void handleSearchDrive(q)}
            onImportDriveToStudio={(studioId, file) => {
              if (file.category === 'model_3d') {
                void handleMountDriveGlbToStage(file);
              } else {
                handleAttachDriveFileToPlan(file);
              }
              handleImportDriveFileToVault(studioId, file);
            }}
            onAddPermanentNote={handleAddPermanentNote}
            onDeletePermanentNote={handleDeletePermanentNote}
            onCreateOrAutoProduceProject={(params) => {
              const current = nbStateRef.current;
              const baseRoom = current.studios[params.studioId];
              const maxStg = STUDIO_STAGE_DEFINITIONS[params.studioId].length;
              let updatedRoom: IsolatedStudioRoomState = {
                ...baseRoom,
                projectTitle: params.title,
                kindTag: params.kindTag,
                storyOrConceptText: params.conceptSummary,
                directorMode: params.autoProduce ? 'one_shot' : 'co_direct',
                activeStage: params.autoProduce ? maxStg : 1,
                highestApprovedStage: params.autoProduce ? maxStg : 0,
              };
              if (params.studioId === 'game') {
                const sanitized = reconcileGameStudioRoomState(updatedRoom);
                if (params.autoProduce) {
                  const receipt = canApproveGameStage6(sanitized)
                    ? sanitized.gameAuditReceipt
                    : buildGameAntiCheatReceipt(sanitized);
                  const audited = { ...sanitized, gameAuditReceipt: receipt };
                  updatedRoom = {
                    ...audited,
                    highestApprovedStage: canApproveGameStage6(audited)
                      ? maxStg
                      : maxStg - 1,
                  };
                } else {
                  updatedRoom = sanitized;
                }
              } else if (params.studioId === 'app') {
                const sanitized = reconcileAppStudioRoomState(updatedRoom);
                updatedRoom = params.autoProduce
                  ? {
                      ...sanitized,
                      highestApprovedStage: canApproveAppStage7(sanitized)
                        ? maxStg
                        : maxStg - 1,
                    }
                  : sanitized;
              } else if (params.studioId === 'film') {
                const sanitized = reconcileFilmStudioRoomState(updatedRoom);
                updatedRoom = params.autoProduce
                  ? {
                      ...sanitized,
                      highestApprovedStage: canApproveFilmStage7(sanitized)
                        ? maxStg
                        : maxStg - 1,
                    }
                  : sanitized;
              }
              const nextState: NorthBarnMultiStudioState = {
                ...current,
                activeRoute: params.studioId,
                studios: {
                  ...current.studios,
                  [params.studioId]: updatedRoom,
                },
              };
              nbStateRef.current = nextState;
              setNbState(nextState);
              if (guardSqliteWrite()) {
                void persistRoomBlueprint(updatedRoom);
              }
            }}
            onToggleStageMagicArm={handleToggleStageMagicArm}
            onChangeGameRuleFence={(fence: GameDivisionRuleFence) =>
              handleUpdateStudioRoom('game', {
                gameRuleFence: fence,
                armedMagicTrickIds: sanitizeGameArmedMagicTricks(
                  fence,
                  nbStateRef.current.studios.game.armedMagicTrickIds
                ),
                ...(fence === 'hbhl_sim' ? { passSnapAssist: 0 } : {}),
              })
            }
            onMarkOsProofDone={() =>
              setNbState((prev) => applyOsProofManualSignOff(prev))
            }
            onBounceOsProof={(fixNote) =>
              setNbState((prev) => applyOsProofBounce(prev, fixNote))
            }
            onTestTaskGuardSpoofBlock={() =>
              setNbState((prev) => runOsProofTaskGuardSpoofTest(prev).nextState)
            }
            onToggleHubJarvis={() =>
              setNbState((prev) => ({
                ...prev,
                hubJarvisOpen: !prev.hubJarvisOpen,
              }))
            }
            onSendHubJarvisMessage={(txt, atts) =>
              void handleSendScopedJarvisMessage('hub', txt, atts)
            }
            onStopHubJarvis={handleStopScopedJarvis}
          />
        ) : (
          <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-x-clip md:overflow-hidden">
            {nbState.activeRoute === 'film' && (
              <Suspense fallback={<LazyWorkspaceFallback label="Music & Video Studio" />}>
                <FilmStudioWorkspace
                room={nbState.studios.film}
                filmPlan={videoPlan}
                hasCapturedShotPack={Boolean(latestShotPack)}
                driveConnected={driveConnected}
                stageConfig={cinemaStage}
                customActorGenome={stagedAssetGenome ?? genome}
                importedGlb={importedGlb}
                markGlbSlots={markGlbSlots}
                onSelectProjectPreset={handleSelectFilmProjectPreset}
                onUpdateRoom={handleUpdateFilmRoom}
                onUpdateFilmScene={handleUpdateFilmScene}
                onSelectDirectorMode={handleSelectFilmDirectorMode}
                onOpenSnapTab={handleOpenSnapTab}
                onAskJarvisQuickPrompt={handleAskFilmJarvisQuickPrompt}
                onAutoFinishAllStages={handleAutoFinishFilmStages}
                onApproveCurrentStage={handleApproveFilmStage}
                onBounceBackStage={handleBounceFilmStage}
                onAddVaultEntity={handleAddFilmVaultEntity}
                onAddVaultSuite={handleAddFilmVaultSuite}
                onRemoveVaultEntity={handleRemoveFilmVaultEntity}
                onTogglePinVaultEntity={handleToggleFilmPinVaultEntity}
                onInspectVaultEntity={handleInspectVaultEntity}
                onUpdateThoughtDecision={handleUpdateThoughtDecision}
                onToggleBeatToolMix={handleToggleBeatToolMix}
                onUpdateBeatVace={handleUpdateBeatVace}
                onStageBeatIn3D={handleStageBeatIn3D}
                onOpenLive3DStage={handleOpen3DCinemaStage}
                onOpen3DSculptor={handleOpen3DSculptor}
                onOpenCharacterForge={handleOpenLeadCharacterForge}
                onCapture3DShotPack={handleCaptureFilm3DShotPack}
                onOpenRunpodGpu={handleOpenCloudGpu}
                />
              </Suspense>
            )}

            {nbState.activeRoute === 'game' && (
              <Suspense fallback={<LazyWorkspaceFallback label="Game Studio" />}>
                <GameStudioWorkspace
                room={nbState.studios.game}
                onUpdateRoom={(patch) => handleUpdateStudioRoom('game', patch)}
                onSelectDirectorMode={(mode: DirectorMode) =>
                  handleUpdateStudioRoom('game', { directorMode: mode })
                }
                onChangeRuleFence={(fence) =>
                  handleUpdateStudioRoom('game', {
                    gameRuleFence: fence,
                    armedMagicTrickIds: sanitizeGameArmedMagicTricks(
                      fence,
                      nbStateRef.current.studios.game.armedMagicTrickIds
                    ),
                    ...(fence === 'hbhl_sim' ? { passSnapAssist: 0 } : {}),
                  })
                }
                onOpenSnapTab={(tab) =>
                  setNbState((prev) => ({
                    ...prev,
                    snapDockOpen: true,
                    snapDockTab: tab,
                  }))
                }
                onAskJarvisQuickPrompt={(prompt) =>
                  void handleSendScopedJarvisMessage('game', prompt, [])
                }
                onAutoFinishAllStages={() => handleAutoFinishNbStudio('game')}
                onApproveCurrentStage={() => handleApproveNbStage('game')}
                onBounceBackStage={(target, note) =>
                  handleBounceNbStage('game', target, note)
                }
                onAddVaultEntity={(ent) =>
                  handleAddStudioVaultEntity('game', ent)
                }
                onRemoveVaultEntity={(id) =>
                  handleRemoveStudioVaultEntity('game', id)
                }
                onTogglePinVaultEntity={(id) =>
                  handleTogglePinVaultEntity('game', id)
                }
                onInspectVaultEntity={(entity) =>
                  setInspectedVaultEntityKey({
                    studioId: entity.studioId,
                    entityId: entity.id,
                  })
                }
                onToggleStageMagicArm={(trickId) =>
                  handleToggleStageMagicArm('game', trickId)
                }
                onLaunchLive60fpsEngine={handleLaunchGameStudioEngine}
                onOpen3DSculptor={() => {
                  setWorkspace('asset');
                  setAssetTab('synthesize');
                }}
                />
              </Suspense>
            )}

            {nbState.activeRoute === 'app' && (
              <Suspense fallback={<LazyWorkspaceFallback label="App & Web Studio" />}>
                <AppWebStudioWorkspace
                room={nbState.studios.app}
                onUpdateRoom={(patch) => handleUpdateStudioRoom('app', patch)}
                onSelectDirectorMode={(mode: DirectorMode) =>
                  handleUpdateStudioRoom('app', { directorMode: mode })
                }
                onOpenSnapTab={(tab) =>
                  setNbState((prev) => ({
                    ...prev,
                    snapDockOpen: true,
                    snapDockTab: tab,
                  }))
                }
                onAskJarvisQuickPrompt={(prompt) =>
                  void handleSendScopedJarvisMessage('app', prompt, [])
                }
                onAutoFinishAllStages={() => handleAutoFinishNbStudio('app')}
                onApproveCurrentStage={() => handleApproveNbStage('app')}
                onBounceBackStage={(target, note) =>
                  handleBounceNbStage('app', target, note)
                }
                onAddVaultEntity={(ent) =>
                  handleAddStudioVaultEntity('app', ent)
                }
                onRemoveVaultEntity={(id) =>
                  handleRemoveStudioVaultEntity('app', id)
                }
                onTogglePinVaultEntity={(id) =>
                  handleTogglePinVaultEntity('app', id)
                }
                onInspectVaultEntity={(entity) =>
                  setInspectedVaultEntityKey({
                    studioId: entity.studioId,
                    entityId: entity.id,
                  })
                }
                sqlitePersistenceStatus={sqlitePersistenceStatus}
                isRoomUnsaved={unsavedRooms.app}
                sqliteSaveError={sqliteSaveError}
                sqliteReadOnlyMode={sqliteReadOnlyMode}
                onRetrySqlitePersistence={handleRetrySqlitePersistence}
                />
              </Suspense>
            )}

            {activeStudioRoom && (
              <Suspense fallback={null}>
                <JarvisSideSnapDock
                open={nbState.snapDockOpen}
                floating={nbState.snapDockFloating}
                activeTab={nbState.snapDockTab}
                widthPx={nbState.snapDockWidthPx}
                room={activeStudioRoom}
                permanentNotes={nbState.permanentNotes}
                driveFiles={jarvisDriveFiles}
                driveConnected={driveConnected}
                jarvisBusy={jarvisBusy}
                jarvisError={jarvisError}
                onSelectTab={handleSelectSnapDockTab}
                onChangeWidthPx={handleChangeSnapDockWidthPx}
                onToggleFloating={handleToggleSnapDockFloating}
                onClose={handleCloseSnapDock}
                onSendMessage={handleSendDockJarvisMessage}
                onStopJarvis={handleStopScopedJarvis}
                onAddPermanentMemory={handleAddDockPermanentMemory}
                onAutoFinishAllStages={handleAutoFinishActiveStudio}
                onPlaceReplyInStoryBox={handlePlaceReplyInStoryBox}
                onPopulateCurrentStep={handlePopulateCurrentStep}
                pendingProposals={pendingJarvisProposals}
                onApplyProposal={handleApplyJarvisProposal}
                onDismissProposal={handleDismissJarvisProposal}
                onImportDriveFileToVault={handleImportDockDriveFileToVault}
                onTogglePinVaultEntity={handleToggleDockPinVaultEntity}
                onInspectVaultEntity={handleInspectVaultEntity}
                onUpdateTeaMix={handleUpdateDockTeaMix}
                onOpen3DSculptorWithAngle={handleOpen3DSculptorWithAngle}
                onGoogleSignIn={handleGoogleSignInClick}
                />
              </Suspense>
            )}
          </div>
        )}

        {/* Why Things Changed (Stage & Revision Audit Log Modal) */}
        <ModalDialog
          open={Boolean(historyModalOpen && activeStudioRoom)}
          onClose={handleCloseHistoryModal}
          ariaLabelledBy="history-modal-title"
          backdropClassName="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          panelClassName="w-full max-w-lg rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-6 space-y-4 max-h-[80vh] overflow-y-auto"
        >
          {historyModalOpen && activeStudioRoom ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <h2
                  id="history-modal-title"
                  className="font-display text-base font-semibold text-[var(--color-ink-primary)]"
                >
                  Why Things Changed — {activeStudioRoom.projectTitle}
                </h2>
                <button
                  type="button"
                  onClick={handleCloseHistoryModal}
                  className="min-h-[44px] min-w-[44px] px-3.5 rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] studio-focus-ring"
                >
                  Close
                </button>
              </div>
              <div className="divide-y divide-[var(--border-divider)] border-t border-[var(--border-divider)]">
                {activeStudioRoom.historyLog.map((item) => (
                  <div
                    key={item.id}
                    className="py-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between font-mono text-[var(--color-accent-primary)] tabular-nums">
                      <span>
                        Stage {item.fromStage} → Stage {item.toStage}
                      </span>
                      <span className="text-[var(--color-text-muted)]">{item.timestamp}</span>
                    </div>
                    <p className="text-[var(--color-ink-primary)]">{item.summary}</p>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </ModalDialog>

        {cloudGpuOpen && (
          <Suspense fallback={null}>
            <CloudGpuDrawer
              open={cloudGpuOpen}
              onClose={handleCloseCloudGpu}
              isDarkTheme={isDarkTheme}
              workspace={workspace}
              defaultPromptSeed={cloudDefaultPromptSeed}
              defaultSlug={cloudDefaultSlug}
              injectedShotPack={latestShotPack}
              onCaptureViewportPng={handleCaptureViewportPng}
              onMountForgedGlb={handleImportGlbFile}
            />
          </Suspense>
        )}
        {characterForgeOpen && (
          <Suspense fallback={null}>
            <CharacterForgeModal
              open={characterForgeOpen}
              onClose={handleCloseCharacterForge}
              lockedStyleTitle={lockedFilmStylePack?.title}
              lockedStylePrompt={lockedFilmStylePack?.mediumPrompt}
              defaultTargetMarkId={characterForgeTargetMarkId}
              onMountForgedGlbToWorldSlot={handleMountForgedGlbToWorldSlot}
              onTriggerMissingGlbGuard={handleTriggerMissingGlbGuard}
            />
          </Suspense>
        )}
        {agentManualOpen && (
          <Suspense fallback={null}>
            <AgentManualModal
              open={agentManualOpen}
              sqliteStatus={sqliteStatus}
              onClose={handleCloseAgentManual}
            />
          </Suspense>
        )}
        <ContinuityVaultInspectorModal
          entity={inspectedVaultEntity}
          persistenceState={inspectedVaultEntityPersistenceState}
          persistenceStatus={sqlitePersistenceStatus}
          onClose={handleCloseVaultInspector}
          onTogglePin={handleTogglePinVaultEntity}
          onOpenInStudio={handleOpenVaultEntityInStudio}
        />
        <SqliteSyncInspectorDrawer
          open={sqliteInspectorOpen}
          onClose={handleCloseSqliteInspector}
          sqliteStatus={sqliteStatus}
          sqliteSaveError={sqliteSaveError}
          sqliteErrorKind={sqliteErrorKind}
          unsavedRoomStudios={unsavedRoomStudios}
          unsavedEntityCount={unsavedEntityIds.size}
          failedTable={sqliteFailedTable}
          persistenceStatus={sqlitePersistenceStatus}
          readOnlyMode={sqliteReadOnlyMode}
          onToggleReadOnlyMode={handleToggleSqliteReadOnlyMode}
          onRefreshStatus={handleRefreshSqliteStatus}
          onRetryPersistence={handleRetrySqlitePersistence}
          onDismissSaveError={handleDismissSqliteError}
          onExportSnapshot={handleExportSqliteSnapshot}
          walLog={sqliteWalLog}
          verifiedProofCount={verifiedProofCount}
        />
      </ResponsiveAppShell>
    );
  }

  return (
    <ResponsiveAppShell
      data-theme={isDarkTheme ? 'dark' : 'light'}
      lockDesktopHeight
      className={isDarkTheme ? 'bg-[#0B0E14]' : 'bg-[#eceef2]'}
    >
      <SkipLink targetId="loom-main" />
      <StatusRegion variant="status" className="sr-only">
        {documentTitle}
      </StatusRegion>
      {/* Loom3D 3D Workbench Top Bar (Sculpt / 3D Cinema Stage / 60fps Game Engine) */}
      <TopBar
        workspace={workspace}
        onSelectWorkspace={(ws) => {
          setWorkspace(ws);
          setDockCollapsed(false);
        }}
        assetTab={assetTab}
        onSelectAssetTab={handleSelectAssetTab}
        worldTab={worldTab}
        onSelectWorldTab={handleSelectWorldTab}
        engineTab={engineTab}
        onSelectEngineTab={handleSelectEngineTab}
        onOpenExport={() =>
          workspace === 'asset'
            ? setAssetExportOpen(true)
            : workspace === 'world'
              ? setWorldExportOpen(true)
              : setEngineExportOpen(true)
        }
        cloudGpuOpen={cloudGpuOpen}
        onToggleCloudGpu={() =>
          setCloudGpuOpen((prev) => {
            const next = !prev;
            if (next) setXrayOpen(false);
            return next;
          })
        }
        xrayOpen={xrayOpen}
        xrayPaired={xrayPaired}
        xrayDriving={xrayDriving}
        onToggleXRay={() =>
          setXrayOpen((prev) => {
            const next = !prev;
            if (next) setCloudGpuOpen(false);
            return next;
          })
        }
        isDarkTheme={isDarkTheme}
        returnToStudioLabel={returnToStudioLabel}
        onReturnToStudio={() => setWorkspace('hub')}
      />

      {/* Workbench Split: Dedicated Left Controls Sidebar + Clean Unobstructed 3D Working Area (+ Optional Right Drawer) */}
      <div className="flex-1 min-h-0 w-full flex flex-col md:flex-row overflow-x-clip md:overflow-hidden">
        {/* Clean Unobstructed 3D Working Area */}
        <main
          id="loom-main"
          tabIndex={-1}
          data-testid="loom-working-area"
          className="order-1 md:order-2 relative flex-1 min-w-0 min-h-[320px] md:min-h-0 md:h-full overflow-hidden"
        >
          {workspace === 'engine' ? (
            engineMode === 'ecs' ? (
              <Suspense fallback={<LazyViewportFallback label="ECS 3D Viewport" />}>
                <EcsGraphViewport
                  ref={ecsViewportRef}
                  genome={ecsGenome}
                  cameraRigOverride={ecsCameraOverride}
                  timeScale={engineTimeScale}
                  aiDemoMode={aiDemoMode}
                  mountCustomHero={customHeroScope !== 'off'}
                  customHeroGenome={transferredAssetGenome ?? genome}
                  importedGlb={importedGlb}
                  onAuditResult={setEcsAudit}
                />
              </Suspense>
            ) : (
              <Suspense fallback={<LazyViewportFallback label="Physics 3D Viewport" />}>
                <PhysicsEngineViewport
                  ref={engineViewportRef}
                  genome={gameGenome}
                  cameraMode={engineCameraMode}
                  timeScale={engineTimeScale}
                  showVectors={showForceVectors}
                  aiDemoMode={aiDemoMode}
                  activePolicy={activePolicy}
                  ageTierId={ageTierId}
                  activePlay={activePlay}
                  showPlaybookOverlay={showPlaybookOverlay}
                  mirrorPlayY={mirrorPlayY}
                  customHeroGenome={transferredAssetGenome ?? genome}
                  importedGlb={importedGlb}
                  customHeroScope={customHeroScope}
                  transferredWorld={
                    worldMountedInEngine ? (transferredWorldGenome ?? world) : null
                  }
                  onRequestTimeTravel={handleOpenTimeTravel}
                />
              </Suspense>
            )
        ) : workspace === 'asset' && assembly && physicsReport ? (
          <Suspense fallback={<LazyViewportFallback label="3D Sculpt Viewport" />}>
            <StudioViewport
              ref={assetViewportRef}
              assembly={assembly}
              shadingMode={shadingMode}
              backdrop={backdrop}
              showSkeleton={showSkeleton}
              explodeAmount={modulators.explodeAmount}
              massScale={modulators.massScale}
              selectedPartId={selectedPartId}
              selectedNodeIndex={selectedNodeIdx}
              onSelectPart={handleSelectPartFromViewport}
              onSelectNode={handleSelectNodeFromViewport}
              onUpdateNode={handleUpdateNodeDirect}
              physicsReport={physicsReport}
              showPhysicsOverlay={showPhysicsOverlay}
              kineticConfig={kineticConfig}
              importedGlb={importedGlb}
              rendererBackend={rendererBackend}
              onBackendStatusChange={({ activeBackend, probe }) => {
                setActiveRendererBackend(activeBackend);
                setWebGpuReport(probe);
              }}
            />
          </Suspense>
        ) : workspace === 'world' && compiledWorld ? (
          <Suspense fallback={<LazyViewportFallback label="World Cinema Viewport" />}>
            <WorldViewport
            ref={worldViewportRef}
            world={world}
            compiled={compiledWorld}
            stageConfig={cinemaStage}
            cameraMode={worldCameraMode}
            cinema={cinema}
            showDiagnostics={showWorldDiagnostics}
            liveActors={liveWorldActors}
            customActorGenome={stagedAssetGenome ?? genome}
            importedGlb={importedGlb}
            markGlbSlots={markGlbSlots}
            rendererBackend={rendererBackend}
            filmDirectorActive={worldTab === 'director'}
            filmProject={filmProject}
            filmPlaying={filmPlaying}
            onBackendStatusChange={({ activeBackend, probe }) => {
              setActiveRendererBackend(activeBackend);
              setWebGpuReport(probe);
            }}
            onMountMarkGlb={(markId, asset, clipIndex) => {
              setMarkGlbSlots((prev) => ({ ...prev, [markId]: asset }));
              setCinemaStage((prev) => ({
                ...prev,
                marks: prev.marks.map((m) =>
                  m.id === markId
                    ? {
                        ...m,
                        enabled: true,
                        actorSource: 'custom_glb',
                        customGlbName: asset.filename,
                        customGlbClipIndex:
                          clipIndex !== undefined
                            ? clipIndex
                            : m.customGlbClipIndex,
                      }
                    : m
                ),
              }));
            }}
            onOpenCharacterForge={() =>
              handleOpenCharacterForgeForSlot(cinemaStage.selectedMarkId)
            }
            onSelectLandmark={(lmId) => {
              if (lmId) {
                worldViewportRef.current?.focusLandmark(lmId);
              }
            }}
            />
          </Suspense>
          ) : null}

          {/* Quiet Unboxed Top-Left Metadata inside the clean 3D working area */}
          {workspace === 'asset' && (
            <div
              className={`absolute top-3.5 left-5 z-10 pointer-events-none select-none max-w-md ${
                isDarkBackdrop ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              <h1 className="font-display text-xl font-semibold tracking-tight leading-tight">
                {importedGlb ? importedGlb.name : genome.name}
              </h1>
              <p
                className={`mt-1 text-xs font-mono-tabular ${
                  isDarkBackdrop ? 'text-slate-400' : 'text-slate-600'
                }`}
              >
                {importedGlb ? (
                  <>
                    Imported Blender GLB · {importedGlb.triangleCount.toLocaleString()} tris ·{' '}
                    {importedGlb.widthM}×{importedGlb.heightM}×{importedGlb.depthM}m
                  </>
                ) : assembly && assetTokenEconomy ? (
                  <>
                    {genome.category} · {assembly.parts.length} parts
                    {carveCount > 0 ? ` · ${carveCount} carve` : ''} ·{' '}
                    {assembly.totalTriangles.toLocaleString()} tris ·{' '}
                    {assetTokenEconomy.wireTokens} wire tokens
                  </>
                ) : null}
              </p>
            </div>
          )}

          {workspace === 'world' && (
            <div
              className={`absolute top-3 left-5 z-10 pointer-events-none select-none max-w-2xl ${
                isDarkSky
                  ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]'
                  : 'text-slate-900 drop-shadow-[0_1px_2px_rgba(255,255,255,0.75)]'
              }`}
            >
              <h1 className="font-display text-lg font-semibold tracking-tight leading-tight truncate">
                {worldTab === 'director' ? filmProject.title : activeVenueTitle}
              </h1>
              <p
                className={`mt-0.5 text-xs font-mono-tabular truncate ${
                  isDarkSky ? 'text-slate-200' : 'text-slate-700'
                }`}
              >
                {worldTab === 'director' && compiledWorld ? (
                  <CinemaDirectorHudSummary
                    filmProject={filmProject}
                    compiledWorld={compiledWorld}
                    world={world}
                  />
                ) : cinemaStage.mode === 'indoor_room' ? (
                  <>
                    Blender-Free Stage · {activeCastCount} floor-plan marks ·{' '}
                    {cinema.focalLengthMm}mm {cinema.rigMode} ·{' '}
                    {cinemaStage.beatFx.preset === 'off'
                      ? 'Clean lighting'
                      : `60fps ${
                          BEAT_FX_PRESETS.find((f) => f.id === cinemaStage.beatFx.preset)
                            ?.label ?? 'Beat FX'
                        } @ ${cinemaStage.beatFx.bpm} BPM`}
                  </>
                ) : compiledWorld && worldTokenEconomy ? (
                  <>
                    {world.genre} · {activeCastCount} floor-plan marks ·{' '}
                    {compiledWorld.physics.walkablePct}% walkable ·{' '}
                    {worldTokenEconomy.wireTokens} SWG tokens
                  </>
                ) : null}
              </p>
            </div>
          )}
          {workspace === 'engine' && (
            <div className="absolute top-3 left-5 z-10 pointer-events-none select-none max-w-xl text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)]">
              <h1 className="font-display text-lg font-semibold tracking-tight leading-tight truncate">
                {engineMode === 'ecs' ? ecsGenome.name : gameGenome.name}
              </h1>
              <p className="mt-0.5 text-xs font-mono-tabular text-slate-200 truncate">
                {engineMode === 'ecs' ? (
                  <>
                    ECS 3D Engine · {ecsGenome.world.spaceType} ·{' '}
                    {ecsGenome.archetypes.length} archetypes
                  </>
                ) : (
                  <>
                    60Hz Physics Sim · {gameGenome.genre} ·{' '}
                    {gameGenome.homeTeam.abbr} vs {gameGenome.awayTeam.abbr}
                  </>
                )}
              </p>
            </div>
          )}
        </main>

        {/* Dedicated Left Controls Sidebar (never floats over the 3D working canvas) */}
        <div className="order-2 md:order-1 shrink-0 flex flex-col min-h-0 md:h-full">
          <Suspense fallback={null}>
            {workspace === 'engine' ? (
              <EngineDock
              activeTab={engineTab}
              onSelectTab={handleSelectEngineTab}
              collapsed={dockCollapsed}
              onToggleCollapsed={() => setDockCollapsed((c) => !c)}
          engineMode={engineMode}
          onChangeEngineMode={(nextMode) => {
            setEngineMode(nextMode);
          }}
          ecsGenome={ecsGenome}
          onReplaceEcsGenome={(next) => {
            setEcsGenome(next);
            setEcsSynthError(null);
          }}
          onPatchEcsGenome={(updater) =>
            setEcsGenome((prev) => {
              const updated = updater(prev);
              return updated;
            })
          }
          ecsCameraOverride={ecsCameraOverride}
          onChangeEcsCameraOverride={setEcsCameraOverride}
          ecsAudit={ecsAudit}
          onRunEcsAudit={() => {
            const audit =
              ecsViewportRef.current?.runPlayabilityAudit() ??
              auditEcsWorldPlayability(ecsGenome, { bypassCache: true });
            setEcsAudit(audit);
          }}
          onResetEcsGame={() => ecsViewportRef.current?.resetGame()}
          onSynthesizeEcs={handleSynthesizeEcs}
          ecsSynthesizing={ecsSynthesizing}
          ecsSynthError={ecsSynthError}
          lastEcsSynthMeta={lastEcsSynthMeta}
          genome={gameGenome}
          onReplaceGenome={(next) => {
            setGameGenome(next);
            setLastTuneReport(null);
            setGameSynthError(null);
          }}
          onPatchGenome={(updater) => setGameGenome((prev) => updater(prev))}
          cameraMode={engineCameraMode}
          onChangeCameraMode={setEngineCameraMode}
          timeScale={engineTimeScale}
          onChangeTimeScale={setEngineTimeScale}
          showVectors={showForceVectors}
          onToggleVectors={() => setShowForceVectors((v) => !v)}
          aiDemoMode={aiDemoMode}
          onToggleAiDemo={() => setAiDemoMode((v) => !v)}
          onAutoTune={handleAutoTuneGame}
          lastTuneReport={lastTuneReport}
          onSynthesizeGame={handleSynthesizeGame}
          synthesizing={gameSynthesizing}
          synthError={gameSynthError}
          lastSynthMeta={lastGameSynthMeta}
          antiCheatRules={antiCheatRules}
          onChangeAntiCheatRules={setAntiCheatRules}
          activePolicy={activePolicy}
          lastTrainResult={lastTrainResult}
          onRunTrainer={handleRunAntiCheatTrainer}
          customHeroScope={customHeroScope}
          customHeroName={
            importedGlb ? `${importedGlb.name} (GLB)` : (transferredAssetGenome ?? genome).name
          }
          onCycleCustomHeroScope={() => {
            setTransferredAssetGenome(structuredClone(genome));
            setCustomHeroScope((prev) =>
              prev === 'off' ? 'player' : prev === 'player' ? 'team' : 'off'
            );
          }}
          worldMounted={worldMountedInEngine}
          worldName={(transferredWorldGenome ?? world).name}
          onToggleMountWorld={() => {
            if (!worldMountedInEngine) {
              setTransferredWorldGenome(structuredClone(world));
              setWorldMountedInEngine(true);
            } else {
              setWorldMountedInEngine(false);
            }
          }}
          onResetMatch={() => engineViewportRef.current?.resetMatch()}
          ageTierId={ageTierId}
          onSelectAgeTier={handleSelectAgeTier}
          activeClub={activeClub}
          onSelectClub={handleSelectClub}
          activePlay={activePlay}
          onSelectPlay={(play) => {
            setActivePlay(play);
            setShowPlaybookOverlay(true);
          }}
          showPlaybookOverlay={showPlaybookOverlay}
          onTogglePlaybookOverlay={() => setShowPlaybookOverlay((v) => !v)}
          mirrorPlayY={mirrorPlayY}
          onToggleMirrorPlayY={() => setMirrorPlayY((v) => !v)}
          physicsSubTab={physicsSubTab}
          onChangePhysicsSubTab={(sub) => {
            setPhysicsSubTab(sub);
            if (sub === 'timetravel' && !groundTruthPacket) {
              const pkt = engineViewportRef.current?.getGroundTruthPacket();
              if (pkt) setGroundTruthPacket(pkt);
            }
          }}
          timelineMeta={timelineMeta}
          forkReport={forkReport}
          selectedForkId={selectedForkId}
          groundTruthPacket={groundTruthPacket}
          adoptedBranchBanner={adoptedBranchBanner}
          onCaptureLiveBurst={handleCaptureLiveBurst}
          onScrubFrame={handleScrubFrame}
          onForkFutures={handleForkFutures}
          onSelectForkBranch={handleSelectForkBranch}
          onAdoptForkBranch={handleAdoptForkBranch}
          onResumeFromFrame={handleResumeFromFrame}
          onAiMutateFromTelemetry={handleAiMutateFromTelemetry}
        />
      ) : workspace === 'asset' && assembly && physicsReport ? (
        <StudioDock
          activeTab={assetTab}
          onSelectTab={handleSelectAssetTab}
          collapsed={dockCollapsed}
          onToggleCollapsed={() => setDockCollapsed((c) => !c)}
          genome={genome}
          assembly={assembly}
          modulators={modulators}
          onChangeModulators={setModulators}
          onResetModulators={() => setModulators({ ...DEFAULT_LATENT_MODULATORS })}
          compilerMode={compilerMode}
          onChangeCompilerMode={setCompilerMode}
          shadingMode={shadingMode}
          onChangeShadingMode={setShadingMode}
          backdrop={backdrop}
          onChangeBackdrop={setBackdrop}
          showSkeleton={showSkeleton}
          onToggleSkeleton={() => setShowSkeleton((s) => !s)}
          selectedPartId={selectedPartId}
          onSelectPart={(pid) => {
            setSelectedPartId(pid);
            setSelectedNodeIdx(0);
          }}
          selectedNodeIdx={selectedNodeIdx}
          onSelectNodeIdx={setSelectedNodeIdx}
          onReplaceGenome={handleReplaceGenome}
          onSampleLatent={handleSampleAssetLatent}
          latentBlendSummary={assetBlendSummary}
          onCameraPreset={(preset: CameraPreset) =>
            assetViewportRef.current?.setCameraPreset(preset)
          }
          onSynthesize={handleSynthesizeAsset}
          synthesizing={assetSynthesizing}
          synthError={assetSynthError}
          lastSynthMeta={lastAssetSynthMeta}
          physicsReport={physicsReport}
          showPhysicsOverlay={showPhysicsOverlay}
          onTogglePhysicsOverlay={() => setShowPhysicsOverlay((s) => !s)}
          onCoEvolvePhysics={handleCoEvolvePhysics}
          lastCoEvolve={lastCoEvolve}
          kineticConfig={kineticConfig}
          onChangeKineticConfig={setKineticConfig}
          onToggleKineticPlay={handleToggleKineticPlay}
          onBakeKineticPose={handleBakeKineticPose}
          onStageInWorld={handleStageAssetInWorld}
          onSendToGameEngine={handleSendAssetToGameEngine}
          importedGlb={importedGlb}
          glbImportError={glbImportError}
          onImportGlbFile={handleImportGlbFile}
          onClearImportedGlb={() => {
            setImportedGlb(null);
            setGlbImportError(null);
          }}
          rendererBackend={rendererBackend}
          activeRendererBackend={activeRendererBackend}
          webGpuReport={webGpuReport}
          onChangeRendererBackend={setRendererBackend}
          onOpenCharacterForge={() =>
            handleOpenCharacterForgeForSlot('mark_lead')
          }
        />
      ) : workspace === 'world' && compiledWorld ? (
        <WorldDock
          activeTab={worldTab}
          onSelectTab={handleSelectWorldTab}
          collapsed={dockCollapsed}
          onToggleCollapsed={() => setDockCollapsed((c) => !c)}
          world={world}
          compiled={compiledWorld}
          isDarkSky={isDarkSky}
          stageConfig={cinemaStage}
          onChangeStageConfig={setCinemaStage}
          sculptActorLabel={sculptActorLabel}
          markGlbSlots={markGlbSlots}
          onUploadMarkGlb={handleUploadMarkGlb}
          onClearMarkGlb={handleClearMarkGlb}
          onOpenCharacterForge={handleOpenCharacterForgeForSlot}
          onFocusMarkCamera={(markId, view) => {
            worldViewportRef.current?.setCameraCloseUpOnMark(markId, view);
          }}
          latestShotPack={latestShotPack}
          onCaptureShotPack={() => {
            const pack = handleCaptureWan22ShotPack();
            if (pack) {
              appendManualTrace(
                'Build Wan 2.2 Shot Pack',
                'build_wan22_shot_pack',
                `venue=${pack.venueLabel}`,
                `4/4 PNGs + AOV · VACE ${pack.recommendedVaceStrength.toFixed(2)}`,
                48,
                'world'
              );
            }
          }}
          onCaptureShotPackWithControlVideo={handleCaptureShotPackWithControlVideo}
          recordingControlVideo={recordingControlVideo}
          controlVideoPct={controlVideoPct}
          onSendShotPackToCloudGpu={() => handleSendShotPackToCloudGpu()}
          onReplaceWorld={handleReplaceWorld}
          onSampleLatent={handleSampleWorldLatent}
          latentBlendSummary={worldBlendSummary}
          onSynthesizeWorld={handleSynthesizeWorld}
          synthesizing={worldSynthesizing}
          synthError={worldSynthError}
          lastSynthMeta={lastWorldSynthMeta}
          showDiagnostics={showWorldDiagnostics}
          onToggleDiagnostics={() => setShowWorldDiagnostics((s) => !s)}
          onCoEvolveGeology={handleCoEvolveGeology}
          lastGeologyResult={lastGeologyResult}
          cinema={cinema}
          onChangeCinema={setCinema}
          onToggleCinemaPlay={handleToggleCinemaPlay}
          liveActors={liveWorldActors}
          onToggleLiveActors={() => setLiveWorldActors((v) => !v)}
          onResetOverview={() => worldViewportRef.current?.resetOverviewCamera()}
          onFocusLandmark={(id) => worldViewportRef.current?.focusLandmark(id)}
          onExitPlaytest={() => setWorldTab('stage')}
          onSendWorldToGameEngine={handleSendWorldToGameEngine}
          filmProject={filmProject}
          onChangeFilmProject={setFilmProject}
          filmPlaying={filmPlaying}
          onToggleFilmPlay={() => setFilmPlaying((prev) => !prev)}
          onSeekFilmPlayhead={(sec) => {
            setFilmPlaying(false);
            setCinemaPlayheadSec(sec);
          }}
          onBakeSceneToRealismOverlay={handleBakeSceneToRealismOverlay}
          onExportDirectedMovie={handleExportDirectedMovie}
          filmStorageError={filmStorageError}
          filmPersistenceBlocked={filmPersistenceBlocked}
          hasCorruptFilmBackup={filmRawCorruptPayload !== null}
          onExportCorruptFilmBackup={handleExportCorruptFilmBackup}
          onConfirmOverwriteFilmStorage={handleConfirmOverwriteFilmStorage}
        />
        ) : null}
          </Suspense>
        </div>

        {/* Optional Right Docked Drawers (docked outside the 3D working area so nothing overlaps the canvas) */}
        <div className="order-3 shrink-0 flex flex-col min-h-0 md:h-full">
          {xrayOpen && (
            <Suspense fallback={null}>
              <AiXRayDrawer
                docked
                open={xrayOpen}
                onClose={() => setXrayOpen(false)}
                isDarkTheme={isDarkTheme}
                paired={xrayPaired}
                onTogglePaired={() => {
                  setXrayPaired((prev) => {
                    if (prev) driveAbortRef.current = true;
                    return !prev;
                  });
                }}
                driving={xrayDriving}
                activeStepLabel={activeDriveStepLabel}
                onStopDriving={() => {
                  driveAbortRef.current = true;
                }}
                onRunDirectorPrompt={(prompt) => {
                  void handleRunDirectorPrompt(prompt);
                }}
                onRunMissionPreset={handleRunMissionPreset}
                onTestCheaterCatch={handleTestCheaterCatch}
                guardHistory={guardHistory}
                turns={traceTurns}
                onClearTurns={() => setTraceTurns([])}
                contextBreakdown={contextBreakdown}
                toolStats={toolStats}
                groundTruthSummary={groundTruthSummary}
              />
            </Suspense>
          )}

          {cloudGpuOpen && (
            <Suspense fallback={null}>
              <CloudGpuDrawer
                docked
                open={cloudGpuOpen}
                onClose={() => setCloudGpuOpen(false)}
                isDarkTheme={isDarkTheme}
                workspace={workspace}
                defaultPromptSeed={cloudDefaultPromptSeed}
                defaultSlug={cloudDefaultSlug}
                injectedShotPack={latestShotPack}
                onCaptureViewportPng={handleCaptureViewportPng}
                onMountForgedGlb={handleImportGlbFile}
              />
            </Suspense>
          )}
        </div>
      </div>

      {/* Export Dialogs */}
      {assetExportOpen && assembly && (
        <Suspense fallback={null}>
          <ExportModal
            open={assetExportOpen}
            onClose={() => setAssetExportOpen(false)}
            genome={genome}
            assembly={assembly}
            onExportGLB={async (filename) => {
              if (!assetViewportRef.current) {
                throw new Error('Asset 3D viewport is not ready.');
              }
              await assetViewportRef.current.exportGLB(filename);
            }}
            onExportAnimatedGLB={async (filename) => {
              if (!assetViewportRef.current) {
                throw new Error('Asset 3D viewport is not ready.');
              }
              return assetViewportRef.current.exportAnimatedGLB(filename);
            }}
          />
        </Suspense>
      )}

      {worldExportOpen && compiledWorld && (
        <Suspense fallback={null}>
          <WorldExportModal
            open={worldExportOpen}
            onClose={() => setWorldExportOpen(false)}
            world={world}
            compiled={compiledWorld}
            latestShotPack={latestShotPack}
            onCaptureShotPack={handleCaptureWan22ShotPack}
            onSendShotPackToCloudGpu={(pack) => handleSendShotPackToCloudGpu(pack)}
            onExportGLB={async (filename) => {
              if (!worldViewportRef.current) {
                throw new Error('Cinema viewport is not ready.');
              }
              await worldViewportRef.current.exportGLB(filename);
            }}
            onRecordVideo={async (options) => {
              if (!worldViewportRef.current) {
                throw new Error('Cinema viewport is not ready.');
              }
              return worldViewportRef.current.recordBlockingVideo(options);
            }}
          />
        </Suspense>
      )}

      {engineExportOpen && (
        <Suspense fallback={null}>
          <EngineExportModal
            open={engineExportOpen}
            onClose={() => setEngineExportOpen(false)}
            engineMode={engineMode}
            ecsGenome={ecsGenome}
            ecsAudit={ecsAudit}
            genome={gameGenome}
            activePolicy={activePolicy}
            activeClub={activeClub}
            activePlay={activePlay}
            ageTierId={ageTierId}
            onExportGLB={async (filename) => {
              if (engineMode === 'ecs') {
                if (!ecsViewportRef.current) {
                  throw new Error('ECS 3D viewport is not ready.');
                }
                await ecsViewportRef.current.exportGLB(filename);
              } else {
                if (!engineViewportRef.current) {
                  throw new Error('Physics arena 3D viewport is not ready.');
                }
                await engineViewportRef.current.exportGLB(filename);
              }
            }}
          />
        </Suspense>
      )}

      {/* Organic Hero Character Forge Modal (264³ SDF + 2048² UV Projection + 79-Bone Rig + PBD Cloth & Braids) */}
      {characterForgeOpen && (
        <Suspense fallback={null}>
          <CharacterForgeModal
            open={characterForgeOpen}
            onClose={() => setCharacterForgeOpen(false)}
            lockedStyleTitle={
              nbState.studios.film.stylePacks.find(
                (p) => p.id === nbState.studios.film.lockedStyleId
              )?.title
            }
            lockedStylePrompt={
              nbState.studios.film.stylePacks.find(
                (p) => p.id === nbState.studios.film.lockedStyleId
              )?.mediumPrompt
            }
            defaultTargetMarkId={characterForgeTargetMarkId}
            onMountForgedGlbToWorldSlot={handleMountForgedGlbToWorldSlot}
            onTriggerMissingGlbGuard={handleTriggerMissingGlbGuard}
          />
        </Suspense>
      )}

      {/* Extensive AI Agent Operational Field Manual (AGENTS.md + SQLite WAL Inspector) */}
      {agentManualOpen && (
        <Suspense fallback={null}>
          <AgentManualModal
            open={agentManualOpen}
            sqliteStatus={sqliteStatus}
            onClose={() => setAgentManualOpen(false)}
          />
        </Suspense>
      )}
    </ResponsiveAppShell>
  );
}
