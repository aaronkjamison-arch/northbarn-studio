import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import * as THREE_WEBGPU from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { downloadViewportGlb } from '../engine/viewportGlbExporter';
import { StatusRegion } from './ui/StatusRegion';
import {
  buildBeatFxRig3D,
  createFusedDepthNormalAovMaterial,
  updateBeatFxRigFrame,
  type BeatFxRigHandle,
} from '../world/beatFx3D';
import {
  evaluateCinemaShot,
  focalLengthToVerticalFov,
  sampleCinemaRailPoints,
} from '../world/cinemaRig';
import {
  buildWan22ShotPackManifest,
  DEFAULT_CINEMA_STAGE_CONFIG,
  evaluateStageCinemaShot,
  getIndoorRoomPreset,
  resolveMarkFloorY,
  type CinemaStageConfig,
  type Wan22ShotPack,
} from '../world/cinemaStageStudio';
import { FilmDirectorAudioEngine } from '../world/filmDirectorAudio';
import {
  getCinemaPlayheadSec,
  setCinemaPlayheadSec,
  subscribeCinemaPlayhead,
  useCinemaActiveSceneIndex,
} from '../world/cinemaPlayheadStore';
import {
  createDefaultMusicVideoFilmProject,
  evaluateFilmProjectAtTime,
  getSceneStartOffsetSec,
  getTotalFilmDurationSec,
  type FilmDirectorProject,
} from '../world/filmDirectorStudio';
import {
  buildIndoorStageRoom,
  buildStageCastMarks3D,
  computeStageCastStructuralSignature,
  createStageFloorTexture,
  sanitizeStageConfigForGlbSlots,
  syncStageCastMarksPose3D,
  updateStageCastActorsFrame,
  type StageMarkActorHandle,
} from '../world/indoorStage3D';
import {
  sampleHeightAt,
  sampleSlopeDegAt,
  type CompiledWorld,
} from '../world/terrainSolver';
import type { CinemaState, WorldGenome } from '../world/worldGenome';
import {
  buildCompositeLandmark,
  buildInstancedFloraGroup,
  buildInstancedRocks,
  buildLivingWorldActors,
  updateLivingActorFrame,
  type LivingActorHandle,
} from '../world/worldProps3D';

import {
  parseGlbArrayBuffer,
  type ImportedGlbAsset,
} from '../engine/importedGlbStore';
import type { SemanticGenome } from '../engine/semanticGenome';
import {
  buildWebGpuFallbackProbeReport,
  formatWebGpuInitFallbackReason,
  probeWebGpuHardware,
  type ActiveRendererBackend,
  type RendererBackendPreference,
  type WebGpuProbeReport,
} from '../engine/webgpuEngine';
import {
  isEditableTarget,
  isInteractiveControlTarget,
  useKeyboardShortcuts,
  type KeyboardShortcutMode,
} from '../hooks/useKeyboardShortcuts';
import {
  applyOrbitUpdate,
  useOrbitCameraKeyboard,
  type SelectableViewportItem,
} from '../hooks/useOrbitCameraKeyboard';
import { ViewportCameraControls } from './a11y/ViewportCameraControls';

const PLAYTEST_LETTER_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
const PLAYTEST_ARROW_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
const PLAYTEST_MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight']);

export interface PlaytestKeyEventLike {
  code: string;
  altKey?: boolean;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  defaultPrevented?: boolean;
  target?: EventTarget | null;
}

export function shouldAcceptPlaytestKeyDown(
  event: PlaytestKeyEventLike,
  shortcutMode: KeyboardShortcutMode,
  activeElement?: EventTarget | null
): boolean {
  if (event.defaultPrevented) return false;
  if (
    isEditableTarget(event.target ?? null) ||
    isEditableTarget(activeElement ?? null)
  ) {
    return false;
  }
  if (
    isInteractiveControlTarget(event.target ?? null) ||
    isInteractiveControlTarget(activeElement ?? null)
  ) {
    return false;
  }

  if (PLAYTEST_LETTER_CODES.has(event.code)) {
    if (event.ctrlKey || event.metaKey) return false;
    if (shortcutMode === 'off') return false;
    if (shortcutMode === 'alt-shift') {
      return Boolean(event.altKey && event.shiftKey);
    }
    return !event.altKey;
  }

  if (
    PLAYTEST_ARROW_CODES.has(event.code) ||
    PLAYTEST_MODIFIER_CODES.has(event.code)
  ) {
    return true;
  }

  return false;
}

export type WorldCameraMode = 'orbit' | 'cinema' | 'playtest';
export type BlockingPassMode =
  | 'pbr'
  | 'aov_depth_normal'
  | 'depth_blocking'
  | 'clay_blocking';

export interface RecordBlockingVideoOptions {
  filename: string;
  durationSec: number;
  passMode: BlockingPassMode;
  fps?: number;
  download?: boolean;
  onProgress?: (pct: number) => void;
}

export interface RecordedBlockingVideoResult {
  blob: Blob;
  dataUrl: string;
  objectUrl: string;
  filename: string;
  byteLength: number;
  durationSec: number;
  fps: number;
  frameCount: number;
  mimeType: string;
}

export interface WorldViewportHandle {
  resetOverviewCamera: () => void;
  focusLandmark: (landmarkId: string) => void;
  setCameraCloseUpOnMark: (
    markId: string,
    view?: 'face' | 'full'
  ) => boolean;
  loadCharacterSlotGlb: (
    markId: string,
    glbSource: Blob | ArrayBuffer | Uint8Array | null | undefined,
    options?: { name?: string; clipName?: string }
  ) => Promise<ImportedGlbAsset>;
  clearCharacterSlotGlb: (markId: string, requireGlb?: boolean) => void;
  getActiveRendererBackend: () => ActiveRendererBackend;
  getCinemaProgress: () => number;
  exportGLB: (filename: string) => Promise<void>;
  recordBlockingVideo: (
    options: RecordBlockingVideoOptions
  ) => Promise<RecordedBlockingVideoResult>;
  captureWan22ShotPack: (sculptLabel: string) => Wan22ShotPack;
  captureWan22ShotPackWithControlVideo: (options: {
    sculptLabel: string;
    durationSec?: number;
    fps?: number;
    downloadControlVideo?: boolean;
    onProgress?: (pct: number) => void;
  }) => Promise<Wan22ShotPack>;
  captureDirectedSceneShotPack: (options: {
    sceneId: string;
    sculptLabel: string;
    fps?: number;
    onProgress?: (pct: number) => void;
  }) => Promise<Wan22ShotPack>;
  recordDirectedFilmVideo: (options: {
    scope: 'active_scene' | 'full_film';
    passMode: BlockingPassMode;
    fps?: number;
    download?: boolean;
    onProgress?: (pct: number) => void;
  }) => Promise<RecordedBlockingVideoResult>;
}

interface WorldViewportProps {
  world: WorldGenome;
  compiled: CompiledWorld;
  stageConfig?: CinemaStageConfig;
  filmDirectorActive?: boolean;
  filmProject?: FilmDirectorProject | null;
  filmPlaying?: boolean;
  cameraMode: WorldCameraMode;
  cinema: CinemaState;
  showDiagnostics: boolean;
  liveActors: boolean;
  customActorGenome?: SemanticGenome | null;
  importedGlb?: ImportedGlbAsset | null;
  markGlbSlots?: Record<string, ImportedGlbAsset>;
  requireCharacterGlb?: boolean;
  rendererBackend?: RendererBackendPreference;
  onBackendStatusChange?: (status: {
    activeBackend: ActiveRendererBackend;
    probe: WebGpuProbeReport;
  }) => void;
  onMountMarkGlb?: (
    markId: string,
    asset: ImportedGlbAsset,
    clipIndex?: number
  ) => void;
  onOpenCharacterForge?: () => void;
  onSelectLandmark: (landmarkId: string | null) => void;
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createTerrainBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.floor(105 + rand() * 46);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  return tex;
}

function createSkyGradientTexture(
  zenithHex: string,
  horizonHex: string,
  fogHex: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, zenithHex);
  grad.addColorStop(0.46, horizonHex);
  grad.addColorStop(0.56, fogHex);
  grad.addColorStop(1.0, fogHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function disposeObjectTree(root: THREE.Object3D): void {
  while (root.children.length > 0) {
    const child = root.children.pop()!;
    child.traverse((obj) => {
      const m = obj as THREE.Mesh | THREE.Line | THREE.Points;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
        else m.material.dispose();
      }
    });
  }
}

// Reusable scratch vectors (zero per-frame GC)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();
const _moveForward = new THREE.Vector3();
const _moveRight = new THREE.Vector3();
const _dummy = new THREE.Object3D();

export const WorldViewport = forwardRef<WorldViewportHandle, WorldViewportProps>(
  function WorldViewport(
    {
      world,
      compiled,
      stageConfig = DEFAULT_CINEMA_STAGE_CONFIG,
      filmDirectorActive = false,
      filmProject = null,
      filmPlaying = false,
      cameraMode,
      cinema,
      showDiagnostics,
      liveActors,
      customActorGenome,
      importedGlb,
      markGlbSlots,
      requireCharacterGlb = false,
      rendererBackend = 'auto',
      onBackendStatusChange,
      onMountMarkGlb,
      onOpenCharacterForge,
      onSelectLandmark,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const subtitleTextRef = useRef<HTMLSpanElement | null>(null);
    const subtitleSpeakerRef = useRef<HTMLSpanElement | null>(null);
    const subtitleBoxRef = useRef<HTMLDivElement | null>(null);
    const timecodeRef = useRef<HTMLSpanElement | null>(null);
    const audioEngineRef = useRef<FilmDirectorAudioEngine | null>(null);
    const [contextLost, setContextLost] = useState(false);
    const [activeBackendState, setActiveBackendState] =
      useState<ActiveRendererBackend>('webgl2');
    const [isSoftwareRendererState, setIsSoftwareRendererState] =
      useState<boolean>(false);
    const [webGpuFallback, setWebGpuFallback] = useState<{
      forBackend: RendererBackendPreference;
      reason: string;
    } | null>(null);
    const webGpuFallbackReason =
      webGpuFallback?.forBackend === rendererBackend
        ? webGpuFallback.reason
        : null;
    const webGpuFallbackForced = webGpuFallbackReason !== null;
    const [localMarkGlbSlots, setLocalMarkGlbSlots] = useState<
      Record<string, ImportedGlbAsset>
    >({});
    const [manualGlbError, setManualGlbError] = useState<string | null>(null);
    const [selectedLandmarkId, setSelectedLandmarkId] = useState<string | null>(
      null
    );
    const manualInspectOverrideRef = useRef(false);
    const cameraHelpId = useId();

    const effectiveMarkGlbSlots = useMemo(
      () => ({
        ...localMarkGlbSlots,
        ...(markGlbSlots ?? {}),
      }),
      [localMarkGlbSlots, markGlbSlots]
    );

    const missingGlbMarks = stageConfig.marks.filter(
      (m) =>
        m.enabled &&
        (m.actorSource === 'custom_glb' || requireCharacterGlb) &&
        !effectiveMarkGlbSlots[m.id]
    );

    const characterGlbError =
      manualGlbError ??
      (missingGlbMarks.length > 0
        ? `CHARACTER_GLB_REQUIRED: Missing rigged .glb for ${missingGlbMarks
            .map((m) => `${m.roleLabel} (${m.id})`)
            .join(', ')}. Placeholder and default archetype fallbacks are disabled.`
        : null);

    const activeDirectorSceneIndex = useCinemaActiveSceneIndex(
      filmDirectorActive ? filmProject : null
    );
    const activeDirectorScenes =
      filmDirectorActive && filmProject
        ? filmProject.scenes.length > 0
          ? filmProject.scenes
          : createDefaultMusicVideoFilmProject().scenes
        : null;
    const activeDirectorScene = activeDirectorScenes
      ? (activeDirectorScenes[activeDirectorSceneIndex] ??
        activeDirectorScenes[0] ??
        null)
      : null;

    const initialOverlayFrame = useMemo(
      () =>
        filmDirectorActive && filmProject
          ? evaluateFilmProjectAtTime(
              filmProject,
              getCinemaPlayheadSec(),
              compiled.grid,
              world
            )
          : null,
      [
        filmDirectorActive,
        filmProject,
        activeDirectorSceneIndex,
        compiled.grid,
        world,
      ]
    );

    const effectiveStageMode = activeDirectorScene
      ? activeDirectorScene.stageMode
      : stageConfig.mode;
    const effectiveRoomId = activeDirectorScene
      ? activeDirectorScene.roomId
      : stageConfig.roomId;
    const effectiveBeatFx = activeDirectorScene
      ? {
          ...stageConfig.beatFx,
          preset: activeDirectorScene.beatFxPreset,
          bpm: activeDirectorScene.bpm,
        }
      : stageConfig.beatFx;

    const worldRef = useRef(world);
    worldRef.current = world;
    const compiledRef = useRef(compiled);
    compiledRef.current = compiled;
    const stageRef = useRef(stageConfig);
    stageRef.current = stageConfig;
    const filmDirectorActiveRef = useRef(filmDirectorActive);
    filmDirectorActiveRef.current = filmDirectorActive;
    const filmProjectRef = useRef(filmProject);
    filmProjectRef.current = filmProject;
    const filmPlayingRef = useRef(filmPlaying);
    filmPlayingRef.current = filmPlaying;
    const cameraModeRef = useRef(cameraMode);
    cameraModeRef.current = cameraMode;
    const { mode: shortcutMode } = useKeyboardShortcuts();
    const shortcutModeRef = useRef(shortcutMode);
    shortcutModeRef.current = shortcutMode;
    const cinemaRef = useRef(cinema);
    cinemaRef.current = cinema;
    const liveActorsRef = useRef(liveActors);
    liveActorsRef.current = liveActors;
    const markGlbSlotsRef = useRef(effectiveMarkGlbSlots);
    markGlbSlotsRef.current = effectiveMarkGlbSlots;
    const onBackendStatusRef = useRef(onBackendStatusChange);
    onBackendStatusRef.current = onBackendStatusChange;
    const onMountMarkGlbRef = useRef(onMountMarkGlb);
    onMountMarkGlbRef.current = onMountMarkGlb;
    const onSelectLandmarkRef = useRef(onSelectLandmark);
    onSelectLandmarkRef.current = onSelectLandmark;

    const effectiveStageModeRef = useRef(effectiveStageMode);
    effectiveStageModeRef.current = effectiveStageMode;
    const effectiveRoomIdRef = useRef(effectiveRoomId);
    effectiveRoomIdRef.current = effectiveRoomId;
    const effectiveBeatFxRef = useRef(effectiveBeatFx);
    effectiveBeatFxRef.current = effectiveBeatFx;
    const customActorGenomeRef = useRef(customActorGenome);
    customActorGenomeRef.current = customActorGenome;
    const importedGlbRef = useRef(importedGlb);
    importedGlbRef.current = importedGlb;
    const requireCharacterGlbRef = useRef(requireCharacterGlb);
    requireCharacterGlbRef.current = requireCharacterGlb;

    const castStructuralSignature = useMemo(
      () =>
        computeStageCastStructuralSignature({
          marks: stageConfig.marks,
          customActorGenome: requireCharacterGlb ? null : customActorGenome,
          importedGlb,
          markGlbSlots: effectiveMarkGlbSlots,
          isSoftwareGl: isSoftwareRendererState,
          requireCharacterGlb,
        }),
      [
        stageConfig.marks,
        customActorGenome,
        importedGlb,
        effectiveMarkGlbSlots,
        isSoftwareRendererState,
        requireCharacterGlb,
      ]
    );

    const castPoseSignature = useMemo(() => {
      const markPoseKey = stageConfig.marks
        .map((m) => {
          const hasSlot = Boolean(effectiveMarkGlbSlots[m.id]);
          return `${m.id}:${m.enabled ? 1 : 0}:${m.x}:${m.z}:${m.yawDeg}:${m.motionMode}:${
            typeof m.customGlbClipIndex === 'number'
              ? m.customGlbClipIndex
              : 'auto'
          }:${hasSlot ? 1 : 0}`;
        })
        .join(',');
      return `${stageConfig.selectedMarkId}::${effectiveStageMode}::${effectiveRoomId}::${
        requireCharacterGlb ? 1 : 0
      }::${markPoseKey}`;
    }, [
      stageConfig.marks,
      stageConfig.selectedMarkId,
      effectiveStageMode,
      effectiveRoomId,
      effectiveMarkGlbSlots,
      requireCharacterGlb,
    ]);

    const ctxRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer | THREE_WEBGPU.WebGPURenderer;
      activeBackend: ActiveRendererBackend;
      controls: OrbitControls;
      worldGroup: THREE.Group;
      castGroup: THREE.Group;
      fxGroup: THREE.Group;
      diagGroup: THREE.Group;
      skyMesh: THREE.Mesh;
      sunLight: THREE.DirectionalLight;
      hemiLight: THREE.HemisphereLight;
      rimLight: THREE.DirectionalLight;
      bumpTex: THREE.CanvasTexture;
      plankTex: THREE.CanvasTexture;
      slateTex: THREE.CanvasTexture;
      skyTex: THREE.CanvasTexture | null;
      isSoftwareGl: boolean;
      actorHandles: LivingActorHandle[];
      castMarkHandles: StageMarkActorHandle[];
      beatFxHandle: BeatFxRigHandle | null;
      landmarkPickables: THREE.Object3D[];
      requestRender: () => void;
      resetOverviewCamera: (snapImmediate?: boolean) => void;
      focusLandmark: (landmarkId: string, snapImmediate?: boolean) => void;
      enterManualInspect: () => void;
      cinemaProgress: number;
      filmPlayheadSec: number;
      lastHudSyncMs: number;
      worldTimeSec: number;
      lastStageKey: string;
      lastCastStructuralSig: string;
      // Playtest FPS state
      playerPos: THREE.Vector3;
      playerYaw: number;
      playerPitch: number;
      keys: Set<string>;
    } | null>(null);

    useEffect(() => {
      if (!audioEngineRef.current) {
        audioEngineRef.current = new FilmDirectorAudioEngine();
      }
      return () => {
        audioEngineRef.current?.dispose();
        audioEngineRef.current = null;
      };
    }, []);

    // Subscribe to external playhead seeks without triggering seek feedback loops during playback
    useEffect(() => {
      return subscribeCinemaPlayhead(() => {
        const ctx = ctxRef.current;
        if (!ctx) return;
        const nextSec = getCinemaPlayheadSec();
        if (
          !filmPlayingRef.current ||
          Math.abs(ctx.filmPlayheadSec - nextSec) > 0.25
        ) {
          ctx.filmPlayheadSec = nextSec;
          ctx.requestRender();
        }
      });
    }, []);

    // Keep internal 60fps playhead clamped and audio silenced on pause or tab exit
    useEffect(() => {
      const ctx = ctxRef.current;
      if (!ctx) return;
      const totalDur = filmProject ? getTotalFilmDurationSec(filmProject) : 0;
      const storeSec = getCinemaPlayheadSec();
      const clampedSec =
        filmProject && totalDur > 0 ? Math.min(storeSec, totalDur) : storeSec;
      if (!filmPlaying || Math.abs(ctx.filmPlayheadSec - clampedSec) > 0.25) {
        ctx.filmPlayheadSec = clampedSec;
      }
      if (!filmPlaying || !filmDirectorActive) {
        audioEngineRef.current?.silence();
      }
      ctx.requestRender();
    }, [filmPlaying, filmDirectorActive, filmProject]);

    // Initialize WebGPURenderer or WebGLRenderer & world studio
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareGl();
      setIsSoftwareRendererState(isSoftwareGl);
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);

      const canAttemptWebGpu =
        !isSoftwareGl &&
        !webGpuFallbackForced &&
        rendererBackend !== 'webgl2' &&
        typeof navigator !== 'undefined' &&
        'gpu' in navigator;

      let activeBackend: ActiveRendererBackend = 'webgl2';
      let webgpuReady = false;

      const renderer: THREE.WebGLRenderer | THREE_WEBGPU.WebGPURenderer =
        canAttemptWebGpu
          ? new THREE_WEBGPU.WebGPURenderer({ antialias: true })
          : new THREE.WebGLRenderer({
              antialias: !isSoftwareGl,
              powerPreference: 'high-performance',
            });

      if (renderer instanceof THREE_WEBGPU.WebGPURenderer) {
        activeBackend = 'webgpu';
      } else {
        webgpuReady = true;
      }
      setActiveBackendState(activeBackend);

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
      );
      renderer.setSize(width, height);
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.setAttribute('aria-label', '3D World Creation Viewport');
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(worldRef.current.atmosphere.fogColor);
      scene.fog = new THREE.FogExp2(
        worldRef.current.atmosphere.fogColor,
        worldRef.current.atmosphere.fogDensity
      );

      // Studio PBR Environment reflection map on every device
      let envRT: THREE.RenderTarget | null = null;
      if (renderer instanceof THREE.WebGLRenderer) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
        scene.environment = envRT.texture;
        pmrem.dispose();
      }

      // Procedural Sky Dome (zero external 404s)
      const skyGeo = new THREE.SphereGeometry(240, 24, 16);
      const initialSkyTex = createSkyGradientTexture(
        worldRef.current.atmosphere.skyZenith,
        worldRef.current.atmosphere.skyHorizon,
        worldRef.current.atmosphere.fogColor
      );
      const skyMat = new THREE.MeshBasicMaterial({
        map: initialSkyTex,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      });
      const skyMesh = new THREE.Mesh(skyGeo, skyMat);
      scene.add(skyMesh);

      const camera = new THREE.PerspectiveCamera(42, width / height, 0.08, 340);
      camera.position.set(4.6, 2.8, 9.8);
      (
        renderer.domElement as HTMLCanvasElement & {
          __loomCapturePng?: () => string;
        }
      ).__loomCapturePng = () => {
        if (!webgpuReady) return '';
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/png');
      };

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 1.45, -0.4);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.07;
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.minDistance = 0.42;
      controls.maxDistance = 120;
      controls.update();

      // 3-Point Warm/Cool World & Soundstage Lighting Rig
      const sunLight = new THREE.DirectionalLight(0xffe7bf, 2.5);
      sunLight.position.set(45, 52, 34);
      sunLight.castShadow = !isSoftwareGl;
      sunLight.shadow.mapSize.set(1024, 1024);
      sunLight.shadow.camera.near = 1;
      sunLight.shadow.camera.far = 180;
      sunLight.shadow.camera.left = -40;
      sunLight.shadow.camera.right = 40;
      sunLight.shadow.camera.top = 40;
      sunLight.shadow.camera.bottom = -40;
      sunLight.shadow.bias = -0.0005;
      sunLight.shadow.normalBias = 0.03;
      scene.add(sunLight);

      const hemiLight = new THREE.HemisphereLight(0x9ec5eb, 0x5c5346, 0.95);
      scene.add(hemiLight);

      const rimLight = new THREE.DirectionalLight(0xc4ddff, 0.7);
      rimLight.position.set(-28, 18, -26);
      scene.add(rimLight);

      const maxAniso =
        renderer instanceof THREE.WebGLRenderer
          ? renderer.capabilities.getMaxAnisotropy()
          : 4;
      const bumpTex = createTerrainBumpTexture();
      bumpTex.anisotropy = Math.min(4, maxAniso);
      const plankTex = createStageFloorTexture('plank', maxAniso);
      const slateTex = createStageFloorTexture('slate', maxAniso);

      const worldGroup = new THREE.Group();
      worldGroup.name = 'Loom3D_WorldRoot';
      scene.add(worldGroup);

      const castGroup = new THREE.Group();
      castGroup.name = 'Loom3D_CastMarksRoot';
      scene.add(castGroup);

      const fxGroup = new THREE.Group();
      fxGroup.name = 'Loom3D_BeatFxRoot';
      scene.add(fxGroup);

      const diagGroup = new THREE.Group();
      diagGroup.name = 'Loom3D_WorldDiagnostics';
      scene.add(diagGroup);

      let frameId = 0;
      let disposed = false;
      let renderBusy = false;
      let renderDirty = false;
      let camAnimActive = false;
      let lastTime = performance.now();

      function afterDraw(cb: () => void) {
        if (disposed) return;
        if (!(renderer instanceof THREE.WebGLRenderer)) {
          frameId = window.setTimeout(cb, 16);
          return;
        }
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (!gl || typeof gl.fenceSync !== 'function') {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      function requestRender() {
        if (disposed) return;
        if (!webgpuReady) {
          renderDirty = true;
          return;
        }
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame(() => {
          if (disposed) return;
          renderDirty = false;
          const now = performance.now();
          const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
          lastTime = now;

          const ctx = ctxRef.current;
          let needsMore = false;

          if (ctx) {
            const mode = cameraModeRef.current;
            const cin = cinemaRef.current;
            const comp = compiledRef.current;
            const curWorld = worldRef.current;
            const stg = stageRef.current;

            const directorOn =
              filmDirectorActiveRef.current && filmProjectRef.current !== null;
            const directorProj = filmProjectRef.current;

            if (directorOn && directorProj && filmPlayingRef.current) {
              const totalDur = getTotalFilmDurationSec(directorProj);
              ctx.filmPlayheadSec = (ctx.filmPlayheadSec + dt) % totalDur;
              needsMore = true;
              if (now - ctx.lastHudSyncMs > 85) {
                ctx.lastHudSyncMs = now;
                setCinemaPlayheadSec(
                  Number(ctx.filmPlayheadSec.toFixed(2))
                );
              }
            }

            const dirFrame =
              directorOn && directorProj
                ? evaluateFilmProjectAtTime(
                    directorProj,
                    ctx.filmPlayheadSec,
                    comp.grid,
                    curWorld
                  )
                : null;

            const activeStageMode = dirFrame
              ? dirFrame.scene.stageMode
              : stg.mode;
            const activeRoomId = dirFrame ? dirFrame.scene.roomId : stg.roomId;
            const activeBeatFx = dirFrame
              ? {
                  ...stg.beatFx,
                  preset: dirFrame.scene.beatFxPreset,
                  bpm: dirFrame.scene.bpm,
                }
              : stg.beatFx;

            const fxActive = activeBeatFx.preset !== 'off';
            const hasAnimatedCastGlb = ctx.castMarkHandles.some(
              (h) => h.mixer !== null
            );
            const shouldAdvanceClock =
              fxActive ||
              hasAnimatedCastGlb ||
              liveActorsRef.current ||
              (directorOn && filmPlayingRef.current) ||
              (mode === 'cinema' && cin.playing) ||
              mode === 'playtest';

            if (shouldAdvanceClock) {
              ctx.worldTimeSec += dt;
              needsMore = true;
            }

            if (activeStageMode === 'outdoor_world') {
              for (const actor of ctx.actorHandles) {
                updateLivingActorFrame(
                  actor,
                  ctx.worldTimeSec,
                  (x, z) => sampleHeightAt(comp.grid, x, z),
                  curWorld.terrain.waterLevel
                );
              }
            }

            const animClockSec = dirFrame
              ? ctx.filmPlayheadSec
              : ctx.worldTimeSec;

            updateStageCastActorsFrame(
              ctx.castMarkHandles,
              animClockSec,
              activeBeatFx.bpm,
              dirFrame ? dirFrame.actors : null,
              (x, z) =>
                resolveMarkFloorY(
                  { ...stg, mode: activeStageMode, roomId: activeRoomId },
                  x,
                  z,
                  comp.grid,
                  curWorld.terrain.waterLevel
                )
            );

            updateBeatFxRigFrame(
              ctx.beatFxHandle,
              activeBeatFx,
              animClockSec
            );

            if (dirFrame && directorProj && !manualInspectOverrideRef.current) {
              audioEngineRef.current?.updateFrame(
                dirFrame,
                Boolean(filmPlayingRef.current && directorProj.vocalGuideAudio)
              );

              if (Math.abs(camera.fov - dirFrame.fovDeg) > 0.15) {
                camera.fov = dirFrame.fovDeg;
                camera.updateProjectionMatrix();
              }
              camera.position.set(
                dirFrame.cameraPosition[0],
                dirFrame.cameraPosition[1],
                dirFrame.cameraPosition[2]
              );
              camera.lookAt(
                dirFrame.cameraTarget[0],
                dirFrame.cameraTarget[1],
                dirFrame.cameraTarget[2]
              );

              // Direct DOM update for 60fps timecode & karaoke/dialogue subtitle (zero 60Hz React re-renders!)
              if (timecodeRef.current) {
                timecodeRef.current.textContent = `CUT ${dirFrame.sceneIndex + 1}/${dirFrame.sceneCount} · ${dirFrame.scene.title} · ${dirFrame.globalTimeSec.toFixed(1)}s / ${dirFrame.totalDurationSec.toFixed(1)}s`;
              }
              if (
                subtitleBoxRef.current &&
                subtitleSpeakerRef.current &&
                subtitleTextRef.current
              ) {
                if (directorProj.showSubtitles && dirFrame.activeSubtitle) {
                  const sub = dirFrame.activeSubtitle;
                  const roleLabel =
                    stg.marks.find((m) => m.id === sub.speakerMarkId)
                      ?.roleLabel ?? 'Actor';
                  subtitleBoxRef.current.style.display = 'flex';
                  subtitleSpeakerRef.current.textContent =
                    sub.vocalMode === 'singing'
                      ? `♪ ${roleLabel}`
                      : `${roleLabel}:`;
                  subtitleTextRef.current.textContent = sub.line;
                } else {
                  subtitleBoxRef.current.style.display = 'none';
                }
              }
            } else if (
              mode === 'cinema' &&
              cin.rigMode !== 'free' &&
              !manualInspectOverrideRef.current
            ) {
              if (cin.playing) {
                ctx.cinemaProgress = (ctx.cinemaProgress + dt * 0.055) % 1;
                needsMore = true;
              } else {
                ctx.cinemaProgress = cin.progress;
              }
              const pose = evaluateStageCinemaShot(
                cin.rigMode,
                ctx.cinemaProgress,
                stg,
                comp.grid,
                curWorld,
                evaluateCinemaShot
              );
              camera.position.set(
                pose.position[0],
                pose.position[1],
                pose.position[2]
              );
              camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
            } else if (mode === 'playtest') {
              const keys = ctx.keys;
              const forwardInput =
                (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
                (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
              const strafeInput =
                (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
                (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);

              if (stg.mode === 'indoor_room') {
                const room = getIndoorRoomPreset(stg.roomId);
                if (forwardInput !== 0 || strafeInput !== 0) {
                  const sprint =
                    keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1.55 : 1.0;
                  const speed = 6.2 * sprint * dt;
                  _moveForward.set(Math.sin(ctx.playerYaw), 0, Math.cos(ctx.playerYaw));
                  _moveRight.set(-Math.cos(ctx.playerYaw), 0, Math.sin(ctx.playerYaw));
                  ctx.playerPos.x = THREE.MathUtils.clamp(
                    ctx.playerPos.x +
                      (_moveForward.x * forwardInput + _moveRight.x * strafeInput) *
                        speed,
                    -room.widthM * 0.5 + 0.9,
                    room.widthM * 0.5 - 0.9
                  );
                  ctx.playerPos.z = THREE.MathUtils.clamp(
                    ctx.playerPos.z +
                      (_moveForward.z * forwardInput + _moveRight.z * strafeInput) *
                        speed,
                    -room.depthM * 0.5 + 1.0,
                    room.depthM * 0.5 + 1.6
                  );
                  needsMore = true;
                }
                ctx.playerPos.y = 1.72;
              } else {
                if (forwardInput !== 0 || strafeInput !== 0) {
                  const sprint =
                    keys.has('ShiftLeft') || keys.has('ShiftRight') ? 1.75 : 1.0;
                  const speed = 11.5 * sprint * dt;
                  _moveForward.set(Math.sin(ctx.playerYaw), 0, Math.cos(ctx.playerYaw));
                  _moveRight.set(-Math.cos(ctx.playerYaw), 0, Math.sin(ctx.playerYaw));

                  const nextX = THREE.MathUtils.clamp(
                    ctx.playerPos.x +
                      (_moveForward.x * forwardInput + _moveRight.x * strafeInput) *
                        speed,
                    -62,
                    62
                  );
                  const nextZ = THREE.MathUtils.clamp(
                    ctx.playerPos.z +
                      (_moveForward.z * forwardInput + _moveRight.z * strafeInput) *
                        speed,
                    -62,
                    62
                  );
                  const nextH = sampleHeightAt(comp.grid, nextX, nextZ);
                  const nextSlope = sampleSlopeDegAt(comp.grid, nextX, nextZ);
                  if (nextH > curWorld.terrain.waterLevel - 0.15 && nextSlope < 38) {
                    ctx.playerPos.x = nextX;
                    ctx.playerPos.z = nextZ;
                  }
                  needsMore = true;
                }
                const groundHere = Math.max(
                  sampleHeightAt(comp.grid, ctx.playerPos.x, ctx.playerPos.z),
                  curWorld.terrain.waterLevel + 0.2
                );
                ctx.playerPos.y = groundHere + 1.85;
              }

              camera.position.copy(ctx.playerPos);
              const lookX =
                ctx.playerPos.x +
                Math.sin(ctx.playerYaw) * Math.cos(ctx.playerPitch) * 10;
              const lookY = ctx.playerPos.y + Math.sin(ctx.playerPitch) * 10;
              const lookZ =
                ctx.playerPos.z +
                Math.cos(ctx.playerYaw) * Math.cos(ctx.playerPitch) * 10;
              camera.lookAt(lookX, lookY, lookZ);
            } else {
              // Studio Orbit Mode
              if (camAnimActive) {
                if (isSoftwareGl) {
                  camera.position.copy(_camGoalPos);
                  controls.target.copy(_camGoalTarget);
                  camAnimActive = false;
                } else {
                  const alpha = 1 - Math.exp(-7.5 * dt);
                  camera.position.lerp(_camGoalPos, alpha);
                  controls.target.lerp(_camGoalTarget, alpha);
                  if (
                    camera.position.distanceTo(_camGoalPos) < 0.08 &&
                    controls.target.distanceTo(_camGoalTarget) < 0.08
                  ) {
                    camera.position.copy(_camGoalPos);
                    controls.target.copy(_camGoalTarget);
                    camAnimActive = false;
                  } else {
                    needsMore = true;
                  }
                }
              }
              controls.update();
            }
          }

          renderer.render(scene, camera);

          const done = () => {
            renderBusy = false;
            if (disposed) return;
            if (renderDirty || needsMore) {
              requestRender();
            }
          };

          if (isSoftwareGl) afterDraw(done);
          else done();
        });
      }

      function enterManualInspect() {
        camAnimActive = false;
        if (
          (cameraModeRef.current === 'cinema' || filmDirectorActiveRef.current) &&
          !manualInspectOverrideRef.current
        ) {
          manualInspectOverrideRef.current = true;
          controls.enabled = true;
          const dist = camera.position.distanceTo(controls.target);
          if (dist < 0.5 || dist > 120) {
            const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
              camera.quaternion
            );
            controls.target.copy(camera.position).addScaledVector(forward, 8);
          }
          controls.update();
        }
      }

      function resetOverviewCamera(snapImmediate = false) {
        const stg = stageRef.current;
        if (stg.mode === 'indoor_room') {
          const room = getIndoorRoomPreset(stg.roomId);
          _camGoalPos.set(3.8, 2.55, room.depthM * 0.56);
          _camGoalTarget.set(0, 1.38, -0.6);
        } else {
          const comp = compiledRef.current;
          const hero = comp.landmarks[0] ?? { x: 0, y: 8, z: -14, scale: 1.4 };
          _camGoalPos.set(hero.x + 28, Math.max(hero.y + 18, 22), hero.z + 46);
          _camGoalTarget.set(hero.x, hero.y + 3.2, hero.z);
        }
        if (snapImmediate || isSoftwareGl) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          camAnimActive = false;
          applyOrbitUpdate(controls, snapImmediate);
        } else {
          camAnimActive = true;
        }
        requestRender();
      }

      function focusLandmark(landmarkId: string, snapImmediate = false) {
        const lm = compiledRef.current.landmarks.find((l) => l.id === landmarkId);
        if (!lm) return;
        _camGoalPos.set(
          lm.x + 18 * lm.scale,
          lm.y + 11 * lm.scale,
          lm.z + 22 * lm.scale
        );
        _camGoalTarget.set(lm.x, lm.y + 4.5 * lm.scale, lm.z);
        if (snapImmediate || isSoftwareGl) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          camAnimActive = false;
          applyOrbitUpdate(controls, snapImmediate);
        } else {
          camAnimActive = true;
        }
        requestRender();
      }

      controls.addEventListener('start', () => {
        camAnimActive = false;
      });
      controls.addEventListener('change', () => {
        if (
          cameraModeRef.current === 'orbit' ||
          manualInspectOverrideRef.current
        ) {
          requestRender();
        }
      });

      const raycaster = new THREE.Raycaster();
      let pointerDown = false;
      let pointerDownX = 0;
      let pointerDownY = 0;
      let lastDragX = 0;
      let lastDragY = 0;

      const onPointerDown = (e: PointerEvent) => {
        pointerDown = true;
        pointerDownX = e.clientX;
        pointerDownY = e.clientY;
        lastDragX = e.clientX;
        lastDragY = e.clientY;
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!pointerDown || cameraModeRef.current !== 'playtest') return;
        const ctx = ctxRef.current;
        if (!ctx) return;
        const dx = e.clientX - lastDragX;
        const dy = e.clientY - lastDragY;
        lastDragX = e.clientX;
        lastDragY = e.clientY;
        ctx.playerYaw -= dx * 0.0055;
        ctx.playerPitch = THREE.MathUtils.clamp(
          ctx.playerPitch - dy * 0.004,
          -0.65,
          0.72
        );
        requestRender();
      };

      const onPointerUp = (e: PointerEvent) => {
        pointerDown = false;
        if (cameraModeRef.current !== 'orbit') return;
        if (Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 6) {
          return;
        }
        const ctx = ctxRef.current;
        if (!ctx || ctx.landmarkPickables.length === 0) return;
        const rect = renderer.domElement.getBoundingClientRect();
        _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(_rayMouse, camera);
        const hits = raycaster.intersectObjects(ctx.landmarkPickables, true);
        if (hits.length > 0) {
          const lmId = hits[0].object.userData?.landmarkId as string | undefined;
          setSelectedLandmarkId(lmId ?? null);
          onSelectLandmarkRef.current(lmId ?? null);
        } else {
          setSelectedLandmarkId(null);
          onSelectLandmarkRef.current(null);
        }
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (cameraModeRef.current !== 'playtest') return;
        if (
          !shouldAcceptPlaytestKeyDown(
            e,
            shortcutModeRef.current,
            typeof document !== 'undefined' ? document.activeElement : null
          )
        ) {
          return;
        }
        ctxRef.current?.keys.add(e.code);
        requestRender();
      };

      const onKeyUp = (e: KeyboardEvent) => {
        ctxRef.current?.keys.delete(e.code);
      };

      const clearPlaytestKeys = () => {
        ctxRef.current?.keys.clear();
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', clearPlaytestKeys);
      document.addEventListener('visibilitychange', clearPlaytestKeys);

      const onContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const onContextRestored = () => {
        setContextLost(false);
        requestRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', onContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

      const resizeObserver = new ResizeObserver(() => {
        if (!container || disposed) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      });
      resizeObserver.observe(container);

      const [sx, sy, sz] = compiledRef.current.spawnPos;
      ctxRef.current = {
        scene,
        camera,
        renderer,
        activeBackend,
        controls,
        worldGroup,
        castGroup,
        fxGroup,
        diagGroup,
        skyMesh,
        sunLight,
        hemiLight,
        rimLight,
        bumpTex,
        plankTex,
        slateTex,
        skyTex: initialSkyTex,
        isSoftwareGl,
        actorHandles: [],
        castMarkHandles: [],
        beatFxHandle: null,
        landmarkPickables: [],
        requestRender,
        resetOverviewCamera,
        focusLandmark,
        enterManualInspect,
        cinemaProgress: cinemaRef.current.progress,
        filmPlayheadSec: getCinemaPlayheadSec(),
        lastHudSyncMs: 0,
        worldTimeSec: 0,
        lastStageKey: '',
        lastCastStructuralSig: '',
        playerPos: new THREE.Vector3(sx, sy + 1.85, sz),
        playerYaw: compiledRef.current.spawnYaw,
        playerPitch: 0.04,
        keys: new Set<string>(),
      };

      void probeWebGpuHardware(isSoftwareGl).then(async (probe) => {
        if (disposed) return;
        if (renderer instanceof THREE_WEBGPU.WebGPURenderer) {
          try {
            await renderer.init();
            if (disposed) return;
            const gpuPmrem = new THREE_WEBGPU.PMREMGenerator(renderer);
            envRT = gpuPmrem.fromScene(new RoomEnvironment(), 0.04);
            scene.environment = envRT.texture;
            gpuPmrem.dispose();
            webgpuReady = true;
            setActiveBackendState('webgpu');
            onBackendStatusRef.current?.({ activeBackend: 'webgpu', probe });
            requestRender();
          } catch (err) {
            if (!disposed) {
              setWebGpuFallback({
                forBackend: rendererBackend,
                reason: formatWebGpuInitFallbackReason(err),
              });
            }
          }
        } else {
          const reportedProbe = webGpuFallbackReason
            ? buildWebGpuFallbackProbeReport(probe, webGpuFallbackReason)
            : probe;
          setActiveBackendState('webgl2');
          onBackendStatusRef.current?.({
            activeBackend: 'webgl2',
            probe: reportedProbe,
          });
        }
      });

      if (!isSoftwareGl && renderer instanceof THREE.WebGLRenderer) {
        renderer.compile(scene, camera);
      }
      requestRender();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', clearPlaytestKeys);
        document.removeEventListener('visibilitychange', clearPlaytestKeys);
        renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
        controls.dispose();
        envRT?.dispose();
        bumpTex.dispose();
        plankTex.dispose();
        slateTex.dispose();
        ctxRef.current?.skyTex?.dispose();
        skyGeo.dispose();
        skyMat.dispose();
        disposeObjectTree(worldGroup);
        disposeObjectTree(castGroup);
        disposeObjectTree(fxGroup);
        disposeObjectTree(diagGroup);
        void Promise.resolve(renderer.dispose()).catch(() => {
          // intentional: best-effort renderer cleanup on viewport unmount
        });
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        ctxRef.current = null;
      };
    }, [rendererBackend, webGpuFallbackForced, webGpuFallbackReason]);

    // Rebuild 3D Stage Set (Indoor Architectural Room OR Outdoor Terrain World)
    useEffect(() => {
      const ctx = ctxRef.current;
      if (!ctx) return;

      disposeObjectTree(ctx.worldGroup);
      ctx.actorHandles = [];
      ctx.landmarkPickables = [];

      const stageKey = `${effectiveStageMode}:${effectiveRoomId}`;
      const stageSwitched = ctx.lastStageKey !== stageKey;
      ctx.lastStageKey = stageKey;

      if (effectiveStageMode === 'indoor_room') {
        const floorTex =
          effectiveRoomId === 'recording_loft' ||
          effectiveRoomId === 'barn_workshop'
            ? ctx.plankTex
            : ctx.slateTex;
        const roomGroup = buildIndoorStageRoom(
          effectiveRoomId,
          floorTex,
          ctx.isSoftwareGl
        );
        ctx.worldGroup.add(roomGroup);

        const room = getIndoorRoomPreset(effectiveRoomId);
        ctx.playerPos.set(0, 1.72, room.depthM * 0.42);
        ctx.playerYaw = Math.PI;
        ctx.playerPitch = -0.02;

        if (stageSwitched && !filmDirectorActiveRef.current) {
          ctx.camera.position.set(3.8, 2.55, room.depthM * 0.56);
          ctx.controls.target.set(0, 1.38, -0.6);
          ctx.controls.update();
        }
        ctx.requestRender();
        return;
      }

      // Outdoor Terrain World Mode
      const terrainGeo = new THREE.BufferGeometry();
      terrainGeo.setAttribute('position', new THREE.BufferAttribute(compiled.positions, 3));
      terrainGeo.setAttribute('normal', new THREE.BufferAttribute(compiled.normals, 3));
      terrainGeo.setAttribute('color', new THREE.BufferAttribute(compiled.colors, 3));
      terrainGeo.setAttribute('uv', new THREE.BufferAttribute(compiled.uvs, 2));
      terrainGeo.setIndex(new THREE.BufferAttribute(compiled.indices, 1));
      terrainGeo.computeBoundingSphere();

      const terrainMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.9,
        metalness: 0.04,
        bumpMap: ctx.bumpTex,
        bumpScale: 0.075,
      });
      const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
      terrainMesh.name = 'World_Terrain';
      terrainMesh.receiveShadow = !ctx.isSoftwareGl;
      ctx.worldGroup.add(terrainMesh);

      const waterGeo = new THREE.PlaneGeometry(
        compiled.grid.size * 1.65,
        compiled.grid.size * 1.65,
        1,
        1
      );
      waterGeo.rotateX(-Math.PI / 2);
      const wStyle = world.atmosphere.waterStyle;
      const waterMat =
        wStyle === 'lava'
          ? new THREE.MeshStandardMaterial({
              color: new THREE.Color(world.atmosphere.waterColor),
              emissive: new THREE.Color(world.atmosphere.waterColor),
              emissiveIntensity: 0.85,
              roughness: 0.42,
              metalness: 0.1,
            })
          : wStyle === 'cloud_sea'
            ? new THREE.MeshStandardMaterial({
                color: new THREE.Color(world.atmosphere.waterColor),
                roughness: 0.96,
                metalness: 0.0,
                transparent: true,
                opacity: 0.86,
              })
            : wStyle === 'glacier_ice'
              ? new THREE.MeshPhysicalMaterial({
                  color: new THREE.Color(world.atmosphere.waterColor),
                  roughness: 0.18,
                  metalness: 0.12,
                  clearcoat: 0.85,
                  bumpMap: ctx.bumpTex,
                  bumpScale: 0.015,
                })
              : new THREE.MeshPhysicalMaterial({
                  color: new THREE.Color(world.atmosphere.waterColor),
                  roughness: 0.14,
                  metalness: 0.18,
                  clearcoat: 0.9,
                  transparent: true,
                  opacity: 0.84,
                  bumpMap: ctx.bumpTex,
                  bumpScale: 0.02,
                });

      const waterMesh = new THREE.Mesh(waterGeo, waterMat);
      waterMesh.name = 'World_WaterPlane';
      waterMesh.position.y = world.terrain.waterLevel;
      waterMesh.receiveShadow = !ctx.isSoftwareGl;
      ctx.worldGroup.add(waterMesh);

      for (const lm of compiled.landmarks) {
        const lmGroup = buildCompositeLandmark(
          lm,
          world.biome,
          ctx.bumpTex,
          ctx.isSoftwareGl
        );
        ctx.worldGroup.add(lmGroup);
        ctx.landmarkPickables.push(lmGroup);
      }

      const floraGroup = buildInstancedFloraGroup(
        compiled.flora,
        world.biome,
        ctx.isSoftwareGl
      );
      ctx.worldGroup.add(floraGroup);

      const rocksMesh = buildInstancedRocks(
        compiled.rocks,
        world.biome.rockColor,
        ctx.bumpTex,
        ctx.isSoftwareGl
      );
      if (rocksMesh) ctx.worldGroup.add(rocksMesh);

      const filteredOutdoorActors = requireCharacterGlb && !importedGlb
        ? compiled.actors.filter((a) => a.archetypeId !== 'custom_asset')
        : compiled.actors;

      const actorHandles = buildLivingWorldActors(
        filteredOutdoorActors,
        ctx.isSoftwareGl,
        requireCharacterGlb ? null : customActorGenome,
        importedGlb
      );
      for (const h of actorHandles) {
        updateLivingActorFrame(
          h,
          ctx.worldTimeSec,
          (x, z) => sampleHeightAt(compiled.grid, x, z),
          world.terrain.waterLevel
        );
        ctx.worldGroup.add(h.rootGroup);
      }
      ctx.actorHandles = actorHandles;

      ctx.playerPos.set(
        compiled.spawnPos[0],
        compiled.spawnPos[1] + 1.85,
        compiled.spawnPos[2]
      );
      ctx.playerYaw = compiled.spawnYaw;
      ctx.playerPitch = 0.04;

      if (stageSwitched) {
        const hero = compiled.landmarks[0] ?? { x: 0, y: 8, z: -14, scale: 1.4 };
        ctx.camera.position.set(hero.x + 28, Math.max(hero.y + 18, 22), hero.z + 46);
        ctx.controls.target.set(hero.x, hero.y + 3.2, hero.z);
        ctx.controls.update();
      }

      ctx.requestRender();
    }, [
      activeBackendState,
      effectiveStageMode,
      effectiveRoomId,
      compiled,
      world.biome,
      world.atmosphere.waterColor,
      world.atmosphere.waterStyle,
      world.terrain.waterLevel,
      customActorGenome,
      importedGlb,
      requireCharacterGlb,
    ]);

    // 1. Structural Cast Identity Build: disposes and rebuilds meshes ONLY when structural inputs or backend change
    useEffect(() => {
      const ctx = ctxRef.current;
      if (!ctx) return;

      const mergedSlots = markGlbSlotsRef.current;
      const reqGlb = requireCharacterGlbRef.current;
      const currentStage = stageRef.current;
      const effectiveGenome = reqGlb ? null : customActorGenomeRef.current;

      const structuralSig = computeStageCastStructuralSignature({
        marks: currentStage.marks,
        customActorGenome: effectiveGenome,
        importedGlb: importedGlbRef.current,
        markGlbSlots: mergedSlots,
        isSoftwareGl: ctx.isSoftwareGl,
        requireCharacterGlb: reqGlb,
      });

      if (
        ctx.lastCastStructuralSig === structuralSig &&
        ctx.castGroup.children.length > 0
      ) {
        return;
      }
      ctx.lastCastStructuralSig = structuralSig;

      const sanitizedStageConfig = sanitizeStageConfigForGlbSlots(
        {
          ...currentStage,
          mode: effectiveStageModeRef.current,
          roomId: effectiveRoomIdRef.current,
        },
        mergedSlots,
        reqGlb
      );

      disposeObjectTree(ctx.castGroup);
      const { group, handles } = buildStageCastMarks3D(
        sanitizedStageConfig,
        compiledRef.current.grid,
        worldRef.current.terrain.waterLevel,
        ctx.isSoftwareGl,
        effectiveGenome,
        importedGlbRef.current,
        mergedSlots,
        true
      );
      ctx.castGroup.add(group);
      ctx.castMarkHandles = handles;
      ctx.requestRender();
    }, [activeBackendState, castStructuralSignature]);

    // 2. Lightweight In-Place Pose, Visibility, Selection Ring & GLB Clip Sync (never touches castGroup on beatFx-only edits)
    useEffect(() => {
      const ctx = ctxRef.current;
      if (!ctx || ctx.castMarkHandles.length === 0) return;

      const sanitizedStageConfig = sanitizeStageConfigForGlbSlots(
        {
          ...stageRef.current,
          mode: effectiveStageMode,
          roomId: effectiveRoomId,
        },
        markGlbSlotsRef.current,
        requireCharacterGlb
      );

      syncStageCastMarksPose3D(
        ctx.castMarkHandles,
        sanitizedStageConfig,
        compiled.grid,
        world.terrain.waterLevel
      );

      const initialDirFrame =
        filmDirectorActive && filmProject
          ? evaluateFilmProjectAtTime(
              filmProject,
              getCinemaPlayheadSec(),
              compiled.grid,
              worldRef.current
            )
          : null;
      updateStageCastActorsFrame(
        ctx.castMarkHandles,
        ctx.worldTimeSec,
        effectiveBeatFxRef.current.bpm,
        initialDirFrame ? initialDirFrame.actors : null,
        (x, z) =>
          resolveMarkFloorY(
            sanitizedStageConfig,
            x,
            z,
            compiled.grid,
            world.terrain.waterLevel
          )
      );
      ctx.requestRender();
    }, [
      activeBackendState,
      castStructuralSignature,
      castPoseSignature,
      compiled.grid,
      world.terrain.waterLevel,
      filmDirectorActive,
      filmProject,
    ]);

    // Sync Live 60fps Beat-Reactive GLSL Shader / Particle FX Rig
    useEffect(() => {
      const ctx = ctxRef.current;
      if (!ctx) return;

      const effectiveStage: CinemaStageConfig = {
        ...stageConfig,
        mode: effectiveStageMode,
        roomId: effectiveRoomId,
        beatFx: effectiveBeatFx,
      };

      const materialBackend =
        ctx.renderer instanceof THREE_WEBGPU.WebGPURenderer ? 'webgpu' : 'webgl2';

      disposeObjectTree(ctx.fxGroup);
      const handle = buildBeatFxRig3D(
        effectiveStage,
        compiled.grid,
        world.terrain.waterLevel,
        materialBackend
      );
      updateBeatFxRigFrame(handle, effectiveBeatFx, ctx.worldTimeSec);
      ctx.fxGroup.add(handle.group);
      ctx.beatFxHandle = handle;
      ctx.requestRender();
    }, [
      activeBackendState,
      effectiveStageMode,
      effectiveRoomId,
      stageConfig.marks,
      effectiveBeatFx.preset,
      effectiveBeatFx.accentHex,
      compiled.grid,
      world.terrain.waterLevel,
    ]);

    // Sync Lighting & Atmosphere (Indoor Studio Rig vs Outdoor Solar Time-of-Day)
    useEffect(() => {
      const ctx = ctxRef.current;
      if (!ctx) return;

      if (effectiveStageMode === 'indoor_room') {
        const room = getIndoorRoomPreset(effectiveRoomId);
        ctx.skyMesh.visible = false;
        ctx.scene.background = new THREE.Color(room.backdropHex);
        ctx.scene.fog = new THREE.FogExp2(room.backdropHex, 0.014);

        ctx.sunLight.position.set(5.5, room.heightM + 2.5, 8.5);
        ctx.sunLight.color.set(room.keyLightHex);
        ctx.sunLight.intensity = 2.35;

        ctx.hemiLight.color.set(room.fillLightHex);
        ctx.hemiLight.groundColor.set(room.floorHex);
        ctx.hemiLight.intensity = 1.05;

        ctx.rimLight.position.set(-6.5, room.heightM - 0.8, -room.depthM * 0.45);
        ctx.rimLight.color.set(room.fillLightHex);
        ctx.rimLight.intensity = 1.15;

        ctx.requestRender();
        return;
      }

      ctx.skyMesh.visible = true;
      const atm = world.atmosphere;
      const dayPhase = ((atm.timeOfDay - 6) / 12) * Math.PI;
      const elevRad = Math.sin(dayPhase) * 1.15;
      const isNight = atm.timeOfDay < 5.4 || atm.timeOfDay > 19.6;
      const isGolden =
        (atm.timeOfDay >= 5.4 && atm.timeOfDay <= 8.2) ||
        (atm.timeOfDay >= 16.4 && atm.timeOfDay <= 19.6);

      const azRad = (atm.sunAzimuth * Math.PI) / 180;
      const sunDist = 80;
      const sunY = Math.max(12, Math.sin(Math.max(0.18, elevRad)) * sunDist);
      const horiz = Math.cos(Math.max(0.18, elevRad)) * sunDist;
      ctx.sunLight.position.set(
        Math.sin(azRad) * horiz,
        sunY,
        Math.cos(azRad) * horiz
      );

      const sunColor = new THREE.Color(atm.sunColor);
      if (isNight) {
        sunColor.lerp(new THREE.Color('#84a9e0'), 0.65);
        ctx.sunLight.intensity = 1.25;
        ctx.hemiLight.intensity = 0.65;
      } else if (isGolden) {
        sunColor.lerp(new THREE.Color('#ffad66'), 0.35);
        ctx.sunLight.intensity = 2.65;
        ctx.hemiLight.intensity = 0.85;
      } else {
        ctx.sunLight.intensity = 2.45;
        ctx.hemiLight.intensity = 1.0;
      }
      ctx.sunLight.color.copy(sunColor);

      const zenith = new THREE.Color(atm.skyZenith);
      const horizon = new THREE.Color(atm.skyHorizon);
      const fogCol = new THREE.Color(atm.fogColor);

      if (isNight) {
        zenith.multiplyScalar(0.32);
        horizon.multiplyScalar(0.38);
        fogCol.multiplyScalar(0.36);
      } else if (isGolden) {
        horizon.lerp(new THREE.Color('#f0b580'), 0.25);
        fogCol.lerp(new THREE.Color('#e3ae80'), 0.2);
      }

      ctx.hemiLight.color.copy(zenith).lerp(new THREE.Color('#ffffff'), 0.35);
      ctx.hemiLight.groundColor.set(world.biome.midland).multiplyScalar(0.65);

      ctx.scene.background = fogCol.clone();
      ctx.scene.fog = new THREE.FogExp2(fogCol.getHex(), atm.fogDensity);

      const nextSkyTex = createSkyGradientTexture(
        `#${zenith.getHexString()}`,
        `#${horizon.getHexString()}`,
        `#${fogCol.getHexString()}`
      );
      const skyMat = ctx.skyMesh.material as THREE.MeshBasicMaterial;
      skyMat.map = nextSkyTex;
      skyMat.needsUpdate = true;
      ctx.skyTex?.dispose();
      ctx.skyTex = nextSkyTex;

      ctx.requestRender();
    }, [
      effectiveStageMode,
      effectiveRoomId,
      world.atmosphere,
      world.biome.midland,
    ]);

    // Sync 3D World Diagnostic Overlay (Outdoor NavMesh, Drainage & Cinema Rail)
    useEffect(() => {
      const ctx = ctxRef.current;
      if (!ctx) return;
      disposeObjectTree(ctx.diagGroup);

      if (!showDiagnostics || effectiveStageMode === 'indoor_room') {
        ctx.requestRender();
        return;
      }

      const step = 6;
      const pts: { x: number; y: number; z: number; walkable: boolean }[] = [];
      for (let z = -48; z <= 48; z += step) {
        for (let x = -48; x <= 48; x += step) {
          const y = sampleHeightAt(compiled.grid, x, z);
          if (y <= world.terrain.waterLevel + 0.15) continue;
          const slope = sampleSlopeDegAt(compiled.grid, x, z);
          pts.push({ x, y: y + 0.28, z, walkable: slope <= 26 });
        }
      }

      if (pts.length > 0) {
        const tileGeo = new THREE.RingGeometry(0.65, 1.15, 6);
        tileGeo.rotateX(-Math.PI / 2);
        const tileMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        });
        const inst = new THREE.InstancedMesh(tileGeo, tileMat, pts.length);
        const cWalk = new THREE.Color(0x10b981);
        const cCliff = new THREE.Color(0xf59e0b);

        pts.forEach((p, idx) => {
          _dummy.position.set(p.x, p.y, p.z);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.setScalar(1);
          _dummy.updateMatrix();
          inst.setMatrixAt(idx, _dummy.matrix);
          inst.setColorAt(idx, p.walkable ? cWalk : cCliff);
        });
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.computeBoundingSphere();
        inst.renderOrder = 3;
        ctx.diagGroup.add(inst);
      }

      const flowMat = new THREE.LineBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.9,
      });
      for (const path of compiled.physics.drainagePaths) {
        const lineGeo = new THREE.BufferGeometry().setFromPoints(
          path.map(([x, y, z]) => new THREE.Vector3(x, y + 0.15, z))
        );
        const line = new THREE.Line(lineGeo, flowMat);
        line.renderOrder = 4;
        ctx.diagGroup.add(line);
      }

      const railPts = sampleCinemaRailPoints(cinema.rigMode, compiled.grid, world);
      if (railPts.length > 2) {
        const railGeo = new THREE.BufferGeometry().setFromPoints(
          railPts.map(([x, y, z]) => new THREE.Vector3(x, y, z))
        );
        const railLine = new THREE.Line(
          railGeo,
          new THREE.LineBasicMaterial({
            color: 0xfbbf24,
            transparent: true,
            opacity: 0.92,
          })
        );
        railLine.renderOrder = 5;
        ctx.diagGroup.add(railLine);
      }

      ctx.requestRender();
    }, [showDiagnostics, effectiveStageMode, compiled, world, cinema.rigMode]);

    // Sync Camera Mode, Cinema Lens Focal Length & OrbitControls enablement
    useEffect(() => {
      const ctx = ctxRef.current;
      if (!ctx) return;

      manualInspectOverrideRef.current = false;
      ctx.controls.enabled = cameraMode === 'orbit' && !filmDirectorActive;
      const targetFov = activeDirectorScene
        ? focalLengthToVerticalFov(activeDirectorScene.camera.focalLengthMm)
        : cameraMode === 'cinema'
          ? focalLengthToVerticalFov(cinema.focalLengthMm)
          : cameraMode === 'playtest'
            ? 62
            : 42;

      if (Math.abs(ctx.camera.fov - targetFov) > 0.2) {
        ctx.camera.fov = targetFov;
        ctx.camera.updateProjectionMatrix();
      }
      ctx.requestRender();
    }, [cameraMode, cinema, liveActors, filmDirectorActive, filmPlaying, activeDirectorScene?.camera.focalLengthMm]);

    useImperativeHandle(
      ref,
      () => {
        const viewportHandle: WorldViewportHandle = {
          resetOverviewCamera() {
            ctxRef.current?.resetOverviewCamera();
          },
        focusLandmark(landmarkId: string) {
          ctxRef.current?.focusLandmark(landmarkId);
        },
        setCameraCloseUpOnMark(
          markId: string,
          view: 'face' | 'full' = 'face'
        ): boolean {
          const ctx = ctxRef.current;
          if (!ctx) return false;
          const handle =
            ctx.castMarkHandles.find((h) => h.mark.id === markId) ??
            ctx.castMarkHandles[0];
          if (!handle) return false;

          handle.rootGroup.updateWorldMatrix(true, true);
          const box = new THREE.Box3().setFromObject(handle.actorPivot);
          if (box.isEmpty()) return false;

          const centerX = (box.min.x + box.max.x) * 0.5;
          const centerZ = (box.min.z + box.max.z) * 0.5;
          const totalH = Math.max(1.1, box.max.y - box.min.y);
          const yawRad = (handle.mark.yawDeg * Math.PI) / 180;

          if (view === 'face') {
            const faceY = box.min.y + totalH * 0.892;
            const dist = Math.max(0.56, totalH * 0.31);
            const camAngle = yawRad + 0.14;
            ctx.camera.position.set(
              centerX + Math.sin(camAngle) * dist,
              faceY + totalH * 0.012,
              centerZ + Math.cos(camAngle) * dist
            );
            ctx.controls.target.set(centerX, faceY, centerZ);
          } else {
            const midY = box.min.y + totalH * 0.52;
            const dist = Math.max(1.9, totalH * 1.48);
            const camAngle = yawRad + 0.22;
            ctx.camera.position.set(
              centerX + Math.sin(camAngle) * dist,
              midY + totalH * 0.12,
              centerZ + Math.cos(camAngle) * dist
            );
            ctx.controls.target.set(centerX, midY, centerZ);
          }
          ctx.controls.update();
          ctx.requestRender();
          return true;
        },
        async loadCharacterSlotGlb(
          markId: string,
          glbSource: Blob | ArrayBuffer | Uint8Array | null | undefined,
          options?: { name?: string; clipName?: string }
        ): Promise<ImportedGlbAsset> {
          if (!glbSource) {
            const msg = `CHARACTER_GLB_REQUIRED: Missing rigged .glb binary for character slot "${markId}".`;
            setManualGlbError(msg);
            throw new Error('CHARACTER_GLB_REQUIRED');
          }
          let arrayBuffer: ArrayBuffer;
          if (glbSource instanceof Blob) {
            arrayBuffer = await glbSource.arrayBuffer();
          } else if (glbSource instanceof Uint8Array) {
            arrayBuffer = glbSource.buffer.slice(
              glbSource.byteOffset,
              glbSource.byteOffset + glbSource.byteLength
            ) as ArrayBuffer;
          } else {
            arrayBuffer = glbSource;
          }

          if (!arrayBuffer || arrayBuffer.byteLength === 0) {
            const msg = `CHARACTER_GLB_REQUIRED: Empty .glb binary provided for character slot "${markId}".`;
            setManualGlbError(msg);
            throw new Error('CHARACTER_GLB_REQUIRED');
          }

          const filename = options?.name
            ? options.name.endsWith('.glb')
              ? options.name
              : `${options.name}.glb`
            : `${markId}_hero.glb`;
          const asset = await parseGlbArrayBuffer(arrayBuffer, filename);

          let resolvedClipIdx: number | undefined;
          if (options?.clipName && asset.clipNames.length > 0) {
            const exactIdx = asset.clipNames.findIndex(
              (n) => n.toLowerCase() === options.clipName!.toLowerCase()
            );
            if (exactIdx >= 0) {
              resolvedClipIdx = exactIdx;
            }
          } else if (asset.clipNames.length > 0) {
            const walkIdx = asset.clipNames.findIndex((n) =>
              /walk/i.test(n)
            );
            if (walkIdx >= 0) resolvedClipIdx = walkIdx;
          }

          setManualGlbError(null);
          setLocalMarkGlbSlots((prev) => ({ ...prev, [markId]: asset }));
          onMountMarkGlbRef.current?.(markId, asset, resolvedClipIdx);
          ctxRef.current?.requestRender();
          return asset;
        },
        clearCharacterSlotGlb(markId: string, requireGlb = false) {
          setLocalMarkGlbSlots((prev) => {
            const next = { ...prev };
            delete next[markId];
            return next;
          });
          if (requireGlb) {
            setManualGlbError(
              `CHARACTER_GLB_REQUIRED: Character slot "${markId}" requires a rigged .glb file.`
            );
          } else {
            setManualGlbError(null);
          }
          ctxRef.current?.requestRender();
        },
        getActiveRendererBackend() {
          return ctxRef.current?.activeBackend ?? activeBackendState;
        },
        getCinemaProgress() {
          return ctxRef.current?.cinemaProgress ?? cinemaRef.current.progress;
        },
        async exportGLB(filename: string) {
          const ctx = ctxRef.current;
          if (!ctx) {
            throw new Error('Cinema viewport is not initialized.');
          }
          await downloadViewportGlb([ctx.worldGroup, ctx.castGroup], filename);
        },
        captureWan22ShotPack(sculptLabel: string): Wan22ShotPack {
          const ctx = ctxRef.current;
          if (!ctx) {
            throw new Error('Cinema viewport is not initialized.');
          }

          const stg = stageRef.current;
          const w = worldRef.current;
          const comp = compiledRef.current;
          const cin = cinemaRef.current;
          const activeRig = cin.rigMode === 'free' ? 'crane' : cin.rigMode;

          const prevCamPos = ctx.camera.position.clone();
          const prevCamQuat = ctx.camera.quaternion.clone();
          const prevFov = ctx.camera.fov;
          const prevOverride = ctx.scene.overrideMaterial;
          const prevSkyVis = ctx.skyMesh.visible;
          const prevFxVis = ctx.fxGroup.visible;
          const prevDiagVis = ctx.diagGroup.visible;
          const prevBg = ctx.scene.background;
          const prevFog = ctx.scene.fog;

          ctx.diagGroup.visible = false;
          ctx.camera.fov = focalLengthToVerticalFov(cin.focalLengthMm || 35);
          ctx.camera.updateProjectionMatrix();

          const renderPosePng = (t: number): string => {
            const pose = evaluateStageCinemaShot(
              activeRig,
              t,
              stg,
              comp.grid,
              w,
              evaluateCinemaShot
            );
            ctx.camera.position.set(
              pose.position[0],
              pose.position[1],
              pose.position[2]
            );
            ctx.camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
            updateStageCastActorsFrame(
              ctx.castMarkHandles,
              ctx.worldTimeSec + t * 4,
              stg.beatFx.bpm
            );
            updateBeatFxRigFrame(
              ctx.beatFxHandle,
              stg.beatFx,
              ctx.worldTimeSec + t * 4
            );
            ctx.renderer.render(ctx.scene, ctx.camera);
            return ctx.renderer.domElement.toDataURL('image/png');
          };

          const startFrameDataUrl = renderPosePng(0.02);
          const midFrameDataUrl = renderPosePng(0.5);
          const endFrameDataUrl = renderPosePng(0.98);

          const aovMat = createFusedDepthNormalAovMaterial(
            0.4,
            stg.mode === 'indoor_room' ? 24 : 95,
            ctx.renderer instanceof THREE_WEBGPU.WebGPURenderer ? 'webgpu' : 'webgl2'
          );
          ctx.fxGroup.visible = false;
          ctx.skyMesh.visible = false;
          ctx.scene.overrideMaterial = aovMat;
          ctx.scene.background = new THREE.Color('#14141f');
          ctx.scene.fog = null;
          const aovDepthNormalDataUrl = renderPosePng(0.5);
          aovMat.dispose();

          ctx.scene.overrideMaterial = prevOverride;
          ctx.skyMesh.visible = prevSkyVis;
          ctx.fxGroup.visible = prevFxVis;
          ctx.diagGroup.visible = prevDiagVis;
          ctx.scene.background = prevBg;
          ctx.scene.fog = prevFog;
          ctx.camera.position.copy(prevCamPos);
          ctx.camera.quaternion.copy(prevCamQuat);
          ctx.camera.fov = prevFov;
          ctx.camera.updateProjectionMatrix();
          ctx.requestRender();

          const markGlbLabels = Object.fromEntries(
            Object.entries(markGlbSlotsRef.current ?? {}).map(([id, asset]) => [
              id,
              asset.name,
            ])
          );

          return buildWan22ShotPackManifest({
            world: w,
            stage: stg,
            rigMode: activeRig,
            focalLengthMm: cin.focalLengthMm || 35,
            sculptLabel,
            markGlbLabels,
            startFrameDataUrl,
            midFrameDataUrl,
            endFrameDataUrl,
            aovDepthNormalDataUrl,
          });
        },
        async recordBlockingVideo({
          filename,
          durationSec,
          passMode,
          fps = 24,
          download = true,
          onProgress,
        }: RecordBlockingVideoOptions): Promise<RecordedBlockingVideoResult> {
          const ctx = ctxRef.current;
          if (!ctx) {
            throw new Error('Cinema viewport is not initialized.');
          }
          const canvas = ctx.renderer.domElement;
          if (
            typeof canvas.captureStream !== 'function' ||
            typeof MediaRecorder === 'undefined'
          ) {
            throw new Error(
              'MediaRecorder / captureStream is not supported in this browser.'
            );
          }

          const mimeCandidates = [
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm',
          ];
          const mimeType =
            mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

          const stream = canvas.captureStream(fps);
          const recorder = mimeType
            ? new MediaRecorder(stream, {
                mimeType,
                videoBitsPerSecond: 6_000_000,
              })
            : new MediaRecorder(stream);

          const chunks: BlobPart[] = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };

          const stg = stageRef.current;
          const prevCamPos = ctx.camera.position.clone();
          const prevCamQuat = ctx.camera.quaternion.clone();
          const prevFov = ctx.camera.fov;
          const prevOverride = ctx.scene.overrideMaterial;
          const prevSkyVis = ctx.skyMesh.visible;
          const prevFxVis = ctx.fxGroup.visible;
          const prevBg = ctx.scene.background;
          const prevFog = ctx.scene.fog;
          const prevDiagVis = ctx.diagGroup.visible;

          let tempMat: THREE.Material | null = null;
          ctx.diagGroup.visible = false;
          if (passMode === 'aov_depth_normal') {
            tempMat = createFusedDepthNormalAovMaterial(
              0.4,
              stg.mode === 'indoor_room' ? 24 : 95,
              ctx.renderer instanceof THREE_WEBGPU.WebGPURenderer ? 'webgpu' : 'webgl2'
            );
            ctx.scene.overrideMaterial = tempMat;
            ctx.fxGroup.visible = false;
            ctx.skyMesh.visible = false;
            ctx.scene.background = new THREE.Color('#14141f');
            ctx.scene.fog = null;
          } else if (passMode === 'clay_blocking') {
            tempMat = new THREE.MeshStandardMaterial({
              color: '#d4d8df',
              roughness: 0.78,
              metalness: 0.04,
            });
            ctx.scene.overrideMaterial = tempMat;
            ctx.fxGroup.visible = false;
            ctx.skyMesh.visible = false;
            ctx.scene.background = new THREE.Color('#8c94a3');
            ctx.scene.fog = null;
          } else if (passMode === 'depth_blocking') {
            tempMat = new THREE.MeshDepthMaterial();
            ctx.scene.overrideMaterial = tempMat;
            ctx.fxGroup.visible = false;
            ctx.skyMesh.visible = false;
            ctx.scene.background = new THREE.Color('#000000');
            ctx.scene.fog = null;
          }

          const activeRig =
            cinemaRef.current.rigMode === 'free'
              ? 'crane'
              : cinemaRef.current.rigMode;
          ctx.camera.fov = focalLengthToVerticalFov(
            cinemaRef.current.focalLengthMm || 35
          );
          ctx.camera.updateProjectionMatrix();

          const stopPromise = new Promise<Blob>((resolve) => {
            recorder.onstop = () => {
              resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
            };
          });

          const baseTimeSec = ctx.worldTimeSec;
          let frameCount = 0;
          recorder.start(100);
          const startMs = performance.now();
          const totalMs = Math.max(1000, durationSec * 1000);
          const w = worldRef.current;
          const comp = compiledRef.current;

          await new Promise<void>((resolve) => {
            const renderStep = () => {
              const elapsedMs = performance.now() - startMs;
              const t = Math.min(1, elapsedMs / totalMs);
              // Map [0..1] onto [0.02..0.98] so Frame 0 & Last Frame lock identically to Start/End anchor PNGs
              const railT = 0.02 + t * 0.96;
              onProgress?.(Math.round(t * 100));

              const shot = evaluateStageCinemaShot(
                activeRig,
                railT,
                stg,
                comp.grid,
                w,
                evaluateCinemaShot
              );
              ctx.camera.position.set(
                shot.position[0],
                shot.position[1],
                shot.position[2]
              );
              ctx.camera.lookAt(shot.target[0], shot.target[1], shot.target[2]);

              const frameSec = baseTimeSec + railT * 4;
              if (stg.mode === 'outdoor_world') {
                for (const h of ctx.actorHandles) {
                  updateLivingActorFrame(
                    h,
                    frameSec,
                    (x, z) => sampleHeightAt(comp.grid, x, z),
                    w.terrain.waterLevel
                  );
                }
              }
              updateStageCastActorsFrame(
                ctx.castMarkHandles,
                frameSec,
                stg.beatFx.bpm
              );
              updateBeatFxRigFrame(ctx.beatFxHandle, stg.beatFx, frameSec);

              ctx.renderer.render(ctx.scene, ctx.camera);
              frameCount += 1;

              if (elapsedMs < totalMs) {
                requestAnimationFrame(renderStep);
              } else {
                resolve();
              }
            };
            requestAnimationFrame(renderStep);
          });

          recorder.stop();
          const blob = await stopPromise;
          stream.getTracks().forEach((tr) => tr.stop());

          ctx.scene.overrideMaterial = prevOverride;
          ctx.skyMesh.visible = prevSkyVis;
          ctx.fxGroup.visible = prevFxVis;
          ctx.scene.background = prevBg;
          ctx.scene.fog = prevFog;
          ctx.diagGroup.visible = prevDiagVis;
          ctx.camera.position.copy(prevCamPos);
          ctx.camera.quaternion.copy(prevCamQuat);
          ctx.camera.fov = prevFov;
          ctx.camera.updateProjectionMatrix();
          tempMat?.dispose();
          ctx.requestRender();

          const cleanFilename = filename.endsWith('.webm')
            ? filename
            : `${filename}.webm`;
          const objectUrl = URL.createObjectURL(blob);
          if (download) {
            const a = document.createElement('a');
            a.href = objectUrl;
            a.download = cleanFilename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }

          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () =>
              reject(new Error('Failed to encode control_video WebM blob.'));
            reader.readAsDataURL(blob);
          });

          return {
            blob,
            dataUrl,
            objectUrl,
            filename: cleanFilename,
            byteLength: blob.size,
            durationSec,
            fps,
            frameCount: Math.max(frameCount, Math.round(durationSec * fps)),
            mimeType: mimeType || 'video/webm',
          };
        },
        async captureWan22ShotPackWithControlVideo({
          sculptLabel,
          durationSec = 4,
          fps = 24,
          downloadControlVideo = false,
          onProgress,
        }) {
          // 1. Capture exact Start (0.02), Mid (0.50), End (0.98) RGB frames + static Depth+Normal reference
          const basePack = viewportHandle.captureWan22ShotPack(sculptLabel);
          const slug =
            basePack.venueLabel
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_')
              .replace(/^_|_$/g, '') || 'loom3d_stage';

          // 2. Sweep the identical [0.02..0.98] rail while recording continuous Fused Depth+Normal AOV control_video
          const recorded = await viewportHandle.recordBlockingVideo({
            filename: `${slug}_control_video_aov_${durationSec}s.webm`,
            durationSec,
            passMode: 'aov_depth_normal',
            fps,
            download: downloadControlVideo,
            onProgress,
          });

          const markGlbLabels = Object.fromEntries(
            Object.entries(markGlbSlotsRef.current ?? {}).map(([id, asset]) => [
              id,
              asset.name,
            ])
          );
          const activeRig =
            cinemaRef.current.rigMode === 'free'
              ? 'crane'
              : cinemaRef.current.rigMode;

          return buildWan22ShotPackManifest({
            world: worldRef.current,
            stage: stageRef.current,
            rigMode: activeRig,
            focalLengthMm: cinemaRef.current.focalLengthMm || 35,
            sculptLabel,
            markGlbLabels,
            startFrameDataUrl: basePack.startFrameDataUrl,
            midFrameDataUrl: basePack.midFrameDataUrl,
            endFrameDataUrl: basePack.endFrameDataUrl,
            aovDepthNormalDataUrl: basePack.aovDepthNormalDataUrl,
            controlVideo: {
              dataUrl: recorded.dataUrl,
              objectUrl: recorded.objectUrl,
              filename: recorded.filename,
              mimeType: recorded.mimeType,
              durationSec: recorded.durationSec,
              fps: recorded.fps,
              frameCount: recorded.frameCount,
              byteLength: recorded.byteLength,
            },
          });
        },
        async recordDirectedFilmVideo({
          scope,
          passMode,
          fps = 24,
          download = true,
          onProgress,
        }) {
          const ctx = ctxRef.current;
          const proj = filmProjectRef.current;
          if (!ctx || !proj || proj.scenes.length === 0) {
            throw new Error('Film Director project is not initialized.');
          }

          const canvas = ctx.renderer.domElement;
          if (
            typeof canvas.captureStream !== 'function' ||
            typeof MediaRecorder === 'undefined'
          ) {
            throw new Error('MediaRecorder WebM capture is unavailable.');
          }

          const activeScene =
            proj.scenes.find((s) => s.id === proj.selectedSceneId) ??
            proj.scenes[0]!;
          const startGlobalSec =
            scope === 'active_scene'
              ? getSceneStartOffsetSec(proj, activeScene.id)
              : 0;
          const durationSec =
            scope === 'active_scene'
              ? Math.max(1.5, activeScene.durationSec)
              : getTotalFilmDurationSec(proj);

          const stream = canvas.captureStream(fps);
          if (passMode === 'pbr' && proj.vocalGuideAudio) {
            const audioTrack = audioEngineRef.current?.getAudioStreamTrack();
            if (audioTrack) {
              stream.addTrack(audioTrack);
            }
          }

          const mimeCandidates = [
            'video/webm;codecs=vp9',
            'video/webm;codecs=vp8',
            'video/webm',
          ];
          const mimeType =
            mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
          const recorder = mimeType
            ? new MediaRecorder(stream, {
                mimeType,
                videoBitsPerSecond: 6_000_000,
              })
            : new MediaRecorder(stream);

          const chunks: BlobPart[] = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };

          const prevCamPos = ctx.camera.position.clone();
          const prevCamQuat = ctx.camera.quaternion.clone();
          const prevFov = ctx.camera.fov;
          const prevOverride = ctx.scene.overrideMaterial;
          const prevSkyVis = ctx.skyMesh.visible;
          const prevFxVis = ctx.fxGroup.visible;
          const prevBg = ctx.scene.background;
          const prevFog = ctx.scene.fog;
          const prevDiagVis = ctx.diagGroup.visible;

          let tempMat: THREE.Material | null = null;
          ctx.diagGroup.visible = false;
          if (passMode === 'aov_depth_normal') {
            tempMat = createFusedDepthNormalAovMaterial(
              0.4,
              28,
              ctx.renderer instanceof THREE_WEBGPU.WebGPURenderer ? 'webgpu' : 'webgl2'
            );
            ctx.scene.overrideMaterial = tempMat;
            ctx.fxGroup.visible = false;
            ctx.skyMesh.visible = false;
            ctx.scene.background = new THREE.Color('#14141f');
            ctx.scene.fog = null;
          } else if (passMode === 'clay_blocking') {
            tempMat = new THREE.MeshStandardMaterial({
              color: '#d4d8df',
              roughness: 0.78,
              metalness: 0.04,
            });
            ctx.scene.overrideMaterial = tempMat;
            ctx.fxGroup.visible = false;
            ctx.skyMesh.visible = false;
            ctx.scene.background = new THREE.Color('#8c94a3');
            ctx.scene.fog = null;
          }

          const stopPromise = new Promise<Blob>((resolve) => {
            recorder.onstop = () =>
              resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
          });

          let recordedRoomKey = '';
          const w = worldRef.current;
          const comp = compiledRef.current;
          const stg = stageRef.current;

          const ensureRoomForCut = (
            cutMode: 'indoor_room' | 'outdoor_world',
            cutRoomId: typeof stg.roomId
          ) => {
            const key = `${cutMode}:${cutRoomId}`;
            if (key === recordedRoomKey) return;
            recordedRoomKey = key;
            if (cutMode === 'indoor_room') {
              disposeObjectTree(ctx.worldGroup);
              const floorTex =
                cutRoomId === 'recording_loft' || cutRoomId === 'barn_workshop'
                  ? ctx.plankTex
                  : ctx.slateTex;
              ctx.worldGroup.add(
                buildIndoorStageRoom(cutRoomId, floorTex, ctx.isSoftwareGl)
              );
              if (passMode === 'pbr') {
                const room = getIndoorRoomPreset(cutRoomId);
                ctx.skyMesh.visible = false;
                ctx.scene.background = new THREE.Color(room.backdropHex);
                ctx.scene.fog = new THREE.FogExp2(room.backdropHex, 0.014);
                ctx.sunLight.color.set(room.keyLightHex);
                ctx.hemiLight.color.set(room.fillLightHex);
                ctx.hemiLight.groundColor.set(room.floorHex);
                ctx.rimLight.color.set(room.fillLightHex);
              }
            }
          };

          let frameCount = 0;
          recorder.start(100);
          const startMs = performance.now();
          const totalMs = Math.max(1000, durationSec * 1000);

          await new Promise<void>((resolve) => {
            const step = () => {
              const elapsedMs = performance.now() - startMs;
              const u = Math.min(1, elapsedMs / totalMs);
              const sampleSec = startGlobalSec + u * durationSec * 0.995;
              onProgress?.(Math.round(u * 100));

              const frame = evaluateFilmProjectAtTime(
                proj,
                sampleSec,
                comp.grid,
                w
              );
              ensureRoomForCut(frame.scene.stageMode, frame.scene.roomId);

              ctx.camera.fov = frame.fovDeg;
              ctx.camera.updateProjectionMatrix();
              ctx.camera.position.set(
                frame.cameraPosition[0],
                frame.cameraPosition[1],
                frame.cameraPosition[2]
              );
              ctx.camera.lookAt(
                frame.cameraTarget[0],
                frame.cameraTarget[1],
                frame.cameraTarget[2]
              );

              updateStageCastActorsFrame(
                ctx.castMarkHandles,
                sampleSec,
                frame.scene.bpm,
                frame.actors,
                (x, z) =>
                  resolveMarkFloorY(
                    {
                      ...stg,
                      mode: frame.scene.stageMode,
                      roomId: frame.scene.roomId,
                    },
                    x,
                    z,
                    comp.grid,
                    w.terrain.waterLevel
                  )
              );
              if (passMode === 'pbr') {
                updateBeatFxRigFrame(
                  ctx.beatFxHandle,
                  {
                    ...stg.beatFx,
                    preset: frame.scene.beatFxPreset,
                    bpm: frame.scene.bpm,
                  },
                  sampleSec
                );
                audioEngineRef.current?.updateFrame(
                  frame,
                  Boolean(proj.vocalGuideAudio)
                );
              }

              ctx.renderer.render(ctx.scene, ctx.camera);
              frameCount += 1;

              if (elapsedMs < totalMs) {
                requestAnimationFrame(step);
              } else {
                resolve();
              }
            };
            requestAnimationFrame(step);
          });

          audioEngineRef.current?.silence();
          recorder.stop();
          const blob = await stopPromise;
          stream.getTracks().forEach((tr) => {
            if (tr.kind === 'video') tr.stop();
          });

          ctx.lastStageKey = ''; // Force clean restore of current editor room
          ctx.scene.overrideMaterial = prevOverride;
          ctx.skyMesh.visible = prevSkyVis;
          ctx.fxGroup.visible = prevFxVis;
          ctx.scene.background = prevBg;
          ctx.scene.fog = prevFog;
          ctx.diagGroup.visible = prevDiagVis;
          ctx.camera.position.copy(prevCamPos);
          ctx.camera.quaternion.copy(prevCamQuat);
          ctx.camera.fov = prevFov;
          ctx.camera.updateProjectionMatrix();
          tempMat?.dispose();
          ctx.requestRender();

          const slug =
            (scope === 'active_scene' ? activeScene.title : proj.title)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_')
              .replace(/^_|_$/g, '') || 'loom3d_film';
          const cleanFilename = `${slug}_${passMode}.webm`;
          const objectUrl = URL.createObjectURL(blob);
          if (download) {
            const a = document.createElement('a');
            a.href = objectUrl;
            a.download = cleanFilename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }

          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () =>
              reject(new Error('Failed to encode directed film WebM.'));
            reader.readAsDataURL(blob);
          });

          return {
            blob,
            dataUrl,
            objectUrl,
            filename: cleanFilename,
            byteLength: blob.size,
            durationSec,
            fps,
            frameCount: Math.max(frameCount, Math.round(durationSec * fps)),
            mimeType: mimeType || 'video/webm',
          };
        },
        async captureDirectedSceneShotPack({
          sceneId,
          sculptLabel,
          fps = 24,
          onProgress,
        }) {
          const ctx = ctxRef.current;
          const proj = filmProjectRef.current;
          if (!ctx || !proj) {
            throw new Error('Film Director project is not initialized.');
          }
          const scene =
            proj.scenes.find((s) => s.id === sceneId) ?? proj.scenes[0]!;
          const sceneStart = getSceneStartOffsetSec(proj, scene.id);
          const dur = Math.max(1.5, scene.durationSec);
          const w = worldRef.current;
          const comp = compiledRef.current;
          const stg = stageRef.current;

          const prevCamPos = ctx.camera.position.clone();
          const prevCamQuat = ctx.camera.quaternion.clone();
          const prevFov = ctx.camera.fov;
          const prevOverride = ctx.scene.overrideMaterial;
          const prevSkyVis = ctx.skyMesh.visible;
          const prevFxVis = ctx.fxGroup.visible;
          const prevDiagVis = ctx.diagGroup.visible;
          const prevBg = ctx.scene.background;
          const prevFog = ctx.scene.fog;

          ctx.diagGroup.visible = false;

          const snapAtFraction = (u: number): string => {
            const sampleSec = sceneStart + u * dur;
            const frame = evaluateFilmProjectAtTime(
              proj,
              sampleSec,
              comp.grid,
              w
            );
            ctx.camera.fov = frame.fovDeg;
            ctx.camera.updateProjectionMatrix();
            ctx.camera.position.set(
              frame.cameraPosition[0],
              frame.cameraPosition[1],
              frame.cameraPosition[2]
            );
            ctx.camera.lookAt(
              frame.cameraTarget[0],
              frame.cameraTarget[1],
              frame.cameraTarget[2]
            );
            updateStageCastActorsFrame(
              ctx.castMarkHandles,
              sampleSec,
              frame.scene.bpm,
              frame.actors,
              (x, z) =>
                resolveMarkFloorY(
                  {
                    ...stg,
                    mode: frame.scene.stageMode,
                    roomId: frame.scene.roomId,
                  },
                  x,
                  z,
                  comp.grid,
                  w.terrain.waterLevel
                )
            );
            ctx.renderer.render(ctx.scene, ctx.camera);
            return ctx.renderer.domElement.toDataURL('image/png');
          };

          const startFrameDataUrl = snapAtFraction(0.04);
          const midFrameDataUrl = snapAtFraction(0.5);
          const endFrameDataUrl = snapAtFraction(0.96);

          const aovMat = createFusedDepthNormalAovMaterial(
            0.4,
            28,
            ctx.renderer instanceof THREE_WEBGPU.WebGPURenderer ? 'webgpu' : 'webgl2'
          );
          ctx.fxGroup.visible = false;
          ctx.skyMesh.visible = false;
          ctx.scene.overrideMaterial = aovMat;
          ctx.scene.background = new THREE.Color('#14141f');
          ctx.scene.fog = null;
          const aovDepthNormalDataUrl = snapAtFraction(0.5);
          aovMat.dispose();

          ctx.scene.overrideMaterial = prevOverride;
          ctx.skyMesh.visible = prevSkyVis;
          ctx.fxGroup.visible = prevFxVis;
          ctx.diagGroup.visible = prevDiagVis;
          ctx.scene.background = prevBg;
          ctx.scene.fog = prevFog;
          ctx.camera.position.copy(prevCamPos);
          ctx.camera.quaternion.copy(prevCamQuat);
          ctx.camera.fov = prevFov;
          ctx.camera.updateProjectionMatrix();

          const recordedAov = await viewportHandle.recordDirectedFilmVideo({
            scope: 'active_scene',
            passMode: 'aov_depth_normal',
            fps,
            download: false,
            onProgress,
          });

          const midEval = evaluateFilmProjectAtTime(
            proj,
            sceneStart + dur * 0.5,
            comp.grid,
            w
          );
          const stageForManifest: CinemaStageConfig = {
            ...stg,
            mode: scene.stageMode,
            roomId: scene.roomId,
            beatFx: {
              ...stg.beatFx,
              preset: scene.beatFxPreset,
              bpm: scene.bpm,
            },
            marks: stg.marks.map((m) => {
              const a = midEval.actors[m.id];
              return a
                ? {
                    ...m,
                    enabled: a.enabled,
                    x: Number(a.x.toFixed(2)),
                    z: Number(a.z.toFixed(2)),
                    yawDeg: Math.round(a.yawDeg),
                  }
                : m;
            }),
          };

          const markGlbLabels = Object.fromEntries(
            Object.entries(markGlbSlotsRef.current ?? {}).map(([id, asset]) => [
              id,
              asset.name,
            ])
          );

          const pack = buildWan22ShotPackManifest({
            world: w,
            stage: stageForManifest,
            rigMode: midEval.equivalentRigMode,
            focalLengthMm: Math.round(scene.camera.focalLengthMm),
            sculptLabel,
            markGlbLabels,
            startFrameDataUrl,
            midFrameDataUrl,
            endFrameDataUrl,
            aovDepthNormalDataUrl,
            controlVideo: {
              dataUrl: recordedAov.dataUrl,
              objectUrl: recordedAov.objectUrl,
              filename: recordedAov.filename,
              mimeType: recordedAov.mimeType,
              durationSec: recordedAov.durationSec,
              fps: recordedAov.fps,
              frameCount: recordedAov.frameCount,
              byteLength: recordedAov.byteLength,
            },
          });

          const lyricLines = scene.actors
            .filter((a) => a.enabled && a.vocalMode !== 'silent' && a.scriptLine.trim())
            .map((a) => `${a.vocalMode}: "${a.scriptLine.trim()}"`)
            .join(' | ');

          const enrichedPrompt = `${scene.realismOverlayPrompt.trim()}${
            lyricLines ? ` — vocal lip-sync performance (${lyricLines})` : ''
          } — ${pack.enrichedPrompt}`;

          return {
            ...pack,
            title: scene.title,
            enrichedPrompt,
          };
        },
        };
        return viewportHandle;
      },
      [activeBackendState]
    );

    const selectableLandmarks = useMemo<SelectableViewportItem[]>(
      () => compiled.landmarks.map((lm) => ({ id: lm.id, label: lm.name })),
      [compiled.landmarks]
    );

    const getWorldCamera = useCallback(
      () => ctxRef.current?.camera ?? null,
      []
    );
    const getWorldControls = useCallback(
      () => ctxRef.current?.controls ?? null,
      []
    );
    const requestWorldRender = useCallback(() => {
      ctxRef.current?.requestRender();
    }, []);
    const handleBeforeWorldCameraStep = useCallback(() => {
      ctxRef.current?.enterManualInspect();
    }, []);
    const handleResetWorldView = useCallback(
      ({ prefersReducedMotion }: { prefersReducedMotion: boolean }) => {
        ctxRef.current?.enterManualInspect();
        ctxRef.current?.resetOverviewCamera(prefersReducedMotion);
      },
      []
    );
    const handleSelectWorldLandmark = useCallback(
      (item: SelectableViewportItem) => {
        setSelectedLandmarkId(item.id);
        onSelectLandmarkRef.current(item.id);
        ctxRef.current?.enterManualInspect();
        ctxRef.current?.focusLandmark(item.id, cameraControlsReducedRef.current);
      },
      []
    );

    const cameraControls = useOrbitCameraKeyboard({
      getCamera: getWorldCamera,
      getControls: getWorldControls,
      requestRender: requestWorldRender,
      enabled: cameraMode !== 'playtest',
      defaultPosition: [4.6, 2.8, 9.8],
      defaultTarget: [0, 1.45, -0.4],
      onBeforeCameraStep: handleBeforeWorldCameraStep,
      onResetView: handleResetWorldView,
      items: selectableLandmarks,
      activeItemId: selectedLandmarkId,
      itemNoun: 'landmark',
      onSelectItem: handleSelectWorldLandmark,
    });
    const cameraControlsReducedRef = useRef(cameraControls.prefersReducedMotion);
    cameraControlsReducedRef.current = cameraControls.prefersReducedMotion;

    const enabledCastCount = stageConfig.marks.filter((m) => m.enabled).length;
    const mountedGlbSlotCount = Object.keys(effectiveMarkGlbSlots).length;
    const backendLabel =
      activeBackendState === 'webgpu'
        ? 'WebGPU'
        : isSoftwareRendererState
          ? 'WebGL2 · Software'
          : 'WebGL2';

    return (
      <div
        className="relative w-full h-full select-none overflow-hidden"
        data-testid="world-viewport"
        data-renderer-backend={activeBackendState}
        data-character-glb-error={characterGlbError ? 'CHARACTER_GLB_REQUIRED' : ''}
        data-mounted-glb-slots={mountedGlbSlotCount}
        data-mode={cameraMode}
        data-stage-mode={stageConfig.mode}
        data-room={stageConfig.roomId}
        data-beat-fx={stageConfig.beatFx.preset}
        data-cast-count={enabledCastCount}
        data-triangles={compiled.totalTriangles}
      >
        <div
          ref={mountRef}
          tabIndex={0}
          role="region"
          aria-roledescription="3D viewport"
          aria-label="3D Cinema and World viewport"
          aria-describedby={cameraMode !== 'playtest' ? cameraHelpId : undefined}
          onKeyDown={cameraControls.onKeyDown}
          className="w-full h-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-sky-400"
        />

        {cameraMode !== 'playtest' && (
          <ViewportCameraControls
            viewportLabel="3D Cinema and World"
            actions={cameraControls.actions}
            statusMessage={cameraControls.statusMessage}
            helpId={cameraHelpId}
            items={selectableLandmarks}
            activeItem={cameraControls.activeItem}
            itemNoun="landmark"
            isDark={true}
          />
        )}

        {/* Active 3D Renderer Path Readout */}
        <div
          data-testid="world-renderer-backend-readout"
          className="pointer-events-none absolute top-3.5 right-4 z-20 px-2.5 py-1 rounded-md bg-slate-950/90 border border-slate-700/80 text-[11px] font-mono-tabular text-slate-200"
        >
          Renderer: {backendLabel}
          {mountedGlbSlotCount > 0
            ? ` · ${mountedGlbSlotCount} Rigged .GLB Active`
            : ''}
        </div>

        {/* Strict CHARACTER_GLB_REQUIRED Alert (zero placeholder / zero seed archetype fallback) */}
        <StatusRegion variant="alert" collapseWhenEmpty>
          {characterGlbError && (
            <div
              data-testid="character-glb-required-error"
              className="absolute top-12 left-1/2 -translate-x-1/2 z-30 w-[min(600px,calc(100%-32px))] rounded-xl bg-slate-950/95 border-2 border-red-500/85 px-4 py-3.5 text-slate-100 shadow-xl"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <p className="text-xs font-mono-tabular font-bold tracking-wide text-red-400">
                    CHARACTER_GLB_REQUIRED
                  </p>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    {characterGlbError}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onOpenCharacterForge && (
                    <button
                      type="button"
                      onClick={onOpenCharacterForge}
                      className="h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Forge Hero .GLB
                    </button>
                  )}
                  {manualGlbError && (
                    <button
                      type="button"
                      onClick={() => setManualGlbError(null)}
                      aria-label="Dismiss CHARACTER_GLB_REQUIRED alert"
                      className="h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </StatusRegion>

        {/* Optional 2.39:1 Anamorphic Film Letterbox Mask (Cinema Director & Film Director Mode) */}
        {((cameraMode === 'cinema' && cinema.letterbox) ||
          (filmDirectorActive && filmProject?.letterbox)) && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 inset-x-0 h-[8vh] bg-black z-10 transition-opacity"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 inset-x-0 h-[8vh] bg-black z-10 transition-opacity"
            />
          </>
        )}

        {/* Film Director Live Timecode & Lyric/Dialogue Subtitle Overlay (confined strictly inside working area) */}
        {filmDirectorActive && initialOverlayFrame && (
          <>
            <div
              data-testid="film-director-timecode-hud"
              className="pointer-events-none absolute bottom-3 right-4 z-20 px-3 py-1 rounded-md bg-slate-950/90 border border-slate-700/80 text-[11px] font-mono-tabular text-sky-300"
            >
              <span ref={timecodeRef}>
                CUT {initialOverlayFrame.sceneIndex + 1}/
                {initialOverlayFrame.sceneCount} ·{' '}
                {initialOverlayFrame.scene.title} ·{' '}
                {initialOverlayFrame.globalTimeSec.toFixed(1)}s /{' '}
                {initialOverlayFrame.totalDurationSec.toFixed(1)}s
              </span>
            </div>

            <div
              ref={subtitleBoxRef}
              data-testid="film-director-subtitle-hud"
              style={{
                display:
                  filmProject?.showSubtitles &&
                  initialOverlayFrame.activeSubtitle
                    ? 'flex'
                    : 'none',
              }}
              className={`pointer-events-none absolute ${
                cameraMode !== 'playtest' ? 'bottom-28' : 'bottom-12'
              } left-1/2 -translate-x-1/2 z-20 max-w-[min(680px,calc(100%-40px))] px-4 py-2 rounded-xl bg-slate-950/92 border border-slate-700/85 text-white shadow-xl items-center gap-2.5`}
            >
              <span
                ref={subtitleSpeakerRef}
                className="text-xs font-bold tracking-wide text-amber-300 whitespace-nowrap"
              >
                {initialOverlayFrame.activeSubtitle
                  ? initialOverlayFrame.activeSubtitle.vocalMode === 'singing'
                    ? `♪ ${
                        stageConfig.marks.find(
                          (m) =>
                            m.id ===
                            initialOverlayFrame.activeSubtitle?.speakerMarkId
                        )?.roleLabel ?? 'Lead'
                      }`
                    : `${
                        stageConfig.marks.find(
                          (m) =>
                            m.id ===
                            initialOverlayFrame.activeSubtitle?.speakerMarkId
                        )?.roleLabel ?? 'Lead'
                      }:`
                  : ''}
              </span>
              <span
                ref={subtitleTextRef}
                className="text-sm font-medium text-slate-100 leading-snug"
              >
                {initialOverlayFrame.activeSubtitle?.line ?? ''}
              </span>
            </div>
          </>
        )}

        {/* Quiet First-Person Crosshair Reticle in Game Playtest Mode */}
        {cameraMode === 'playtest' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center z-10"
          >
            <div className="w-2 h-2 rounded-full border border-white/80 bg-black/25" />
          </div>
        )}

        <StatusRegion variant="alert" collapseWhenEmpty>
          {contextLost && (
            <div className="absolute inset-0 flex items-center justify-center bg-slate-900/90 text-white z-30">
              <div className="max-w-sm text-center px-6 py-5 bg-slate-950 border border-slate-800 rounded-xl">
                <p className="font-display text-base font-semibold">
                  WebGL Context Paused
                </p>
                <p className="mt-1 text-sm text-slate-400">
                  The 3D cinema canvas is recovering its graphics context.
                </p>
              </div>
            </div>
          )}
        </StatusRegion>
      </div>
    );
  }
);
