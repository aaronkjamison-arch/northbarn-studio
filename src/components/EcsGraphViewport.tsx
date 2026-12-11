import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import type { SemanticGenome } from '../engine/semanticGenome';
import { downloadViewportGlb } from '../engine/viewportGlbExporter';
import { EcsAudioEngine } from '../ecs-engine/ecsAudio';
import {
  buildEcsArchetypeGroup,
  buildEcsEnvironmentGroup,
  createEcsArchetypeAssetCache,
  disposeEcsObject3D,
  getEcsArchetypeCacheKey,
  type EcsFlashBinding,
} from '../ecs-engine/ecsBuilders3D';
import {
  auditEcsWorldPlayability,
  createEcsSimState,
  getPlayerEntity,
  rebuildEcsRuleIndex,
  stepEcsSim,
  type EcsEndSummary,
  type EcsInputState,
  type EcsPlayabilityAudit,
  type EcsSimState,
} from '../ecs-engine/ecsSim';
import type { EcsCameraRig, EcsGameGenome } from '../ecs-engine/ecsWire';
import { ModalDialog } from './ui/ModalDialog';
import {
  formatShortcutBinding,
  isCharacterShortcutAllowed,
  isEditableTarget,
  isInteractiveControlTarget,
  matchesShortcutKey,
  useKeyboardShortcuts,
  type KeyboardShortcutMode,
  type ShortcutKeyEventLike,
} from '../hooks/useKeyboardShortcuts';

export interface EcsGraphViewportHandle {
  startGame: () => void;
  resetGame: () => void;
  runPlayabilityAudit: () => EcsPlayabilityAudit;
  exportGLB: (filename: string) => Promise<void>;
}

const ECS_OVERLAY_DARK_SURFACE_LUMINANCE = 0.009;
const ECS_ACCENT_MIN_CONTRAST = 4.5;

function srgbChannelLuminance(byte: number): number {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function rgbRelativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelLuminance(r) +
    0.7152 * srgbChannelLuminance(g) +
    0.0722 * srgbChannelLuminance(b)
  );
}

/**
 * Ensures dynamic ECS accent colors achieve >= 4.5:1 WCAG 2.2 AA contrast
 * both as text on dark HUD overlays (#0a0f1c / #0f172a) and as button fills
 * behind `text-slate-950` (#020617).
 */
export function ensureAccessibleEcsAccent(
  hex: string,
  fallback = '#38bdf8'
): string {
  const trimmed = hex.trim().replace(/^#/, '');
  const expanded =
    trimmed.length === 3 && /^[0-9a-fA-F]{3}$/.test(trimmed)
      ? trimmed
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : trimmed;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return fallback;
  }

  const r = parseInt(expanded.slice(0, 2), 16);
  const g = parseInt(expanded.slice(2, 4), 16);
  const b = parseInt(expanded.slice(4, 6), 16);

  const contrastAt = (mix: number): number => {
    const mr = Math.round(r + (255 - r) * mix);
    const mg = Math.round(g + (255 - g) * mix);
    const mb = Math.round(b + (255 - b) * mix);
    const lum = rgbRelativeLuminance(mr, mg, mb);
    return (lum + 0.05) / (ECS_OVERLAY_DARK_SURFACE_LUMINANCE + 0.05);
  };

  if (contrastAt(0) >= ECS_ACCENT_MIN_CONTRAST) {
    return `#${expanded.toLowerCase()}`;
  }

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 10; i += 1) {
    const mid = (lo + hi) / 2;
    if (contrastAt(mid) >= ECS_ACCENT_MIN_CONTRAST) {
      hi = mid;
    } else {
      lo = mid;
    }
  }

  const mr = Math.round(r + (255 - r) * hi);
  const mg = Math.round(g + (255 - g) * hi);
  const mb = Math.round(b + (255 - b) * hi);
  return `#${mr.toString(16).padStart(2, '0')}${mg.toString(16).padStart(2, '0')}${mb.toString(16).padStart(2, '0')}`;
}

interface EcsGraphViewportProps {
  genome: EcsGameGenome;
  cameraRigOverride?: EcsCameraRig | null;
  timeScale: number;
  aiDemoMode: boolean;
  mountCustomHero: boolean;
  customHeroGenome: SemanticGenome | null;
  importedGlb: ImportedGlbAsset | null;
  onPhaseChange?: (phase: EcsSimState['phase']) => void;
  onAuditResult?: (audit: EcsPlayabilityAudit) => void;
}

interface HudSnapshot {
  phase: EcsSimState['phase'];
  hp: number;
  maxHp: number;
  ghostHp: number;
  energy: number;
  score: number;
  bestScore: number;
  combo: number;
  timeRemaining: number;
  hostilesCleared: number;
  liveHostiles: number;
  totalRuleFires: number;
  endSummary: EcsEndSummary | null;
}

const isSoftwareGl = (() => {
  if (typeof document === 'undefined') return false;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
})();

const PARTICLE_POOL_SIZE = 96;
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _camDesired = new THREE.Vector3();
const _lookDesired = new THREE.Vector3();
const _rayPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8);
const _rayHit = new THREE.Vector3();
const _ndc = new THREE.Vector2();

const ECS_CHARACTER_HELD_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyF',
]);

const ECS_NON_CHARACTER_CONTROL_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
]);

export interface EcsViewportControlKeyEventLike extends ShortcutKeyEventLike {
  code: string;
  defaultPrevented?: boolean;
  target?: EventTarget | null;
}

export interface EcsViewportControlResolution {
  jumpJustPressed: boolean;
  dashJustPressed: boolean;
  holdCode: string | null;
}

export function resolveEcsViewportControlKeyDown(
  event: EcsViewportControlKeyEventLike,
  mode: KeyboardShortcutMode,
  keysHeld: ReadonlySet<string>,
  activeElement?: EventTarget | null
): EcsViewportControlResolution {
  const empty: EcsViewportControlResolution = {
    jumpJustPressed: false,
    dashJustPressed: false,
    holdCode: null,
  };
  if (event.defaultPrevented) return empty;
  if (
    isEditableTarget(event.target ?? null) ||
    isEditableTarget(activeElement ?? null)
  ) {
    return empty;
  }
  if (
    isInteractiveControlTarget(event.target ?? null) ||
    isInteractiveControlTarget(activeElement ?? null)
  ) {
    return empty;
  }

  if (ECS_NON_CHARACTER_CONTROL_CODES.has(event.code)) {
    return {
      jumpJustPressed: event.code === 'Space' && !keysHeld.has('Space'),
      dashJustPressed: false,
      holdCode: event.code,
    };
  }

  if (matchesShortcutKey(event, 'e', mode)) {
    return {
      jumpJustPressed: false,
      dashJustPressed: !keysHeld.has('KeyE'),
      holdCode: 'KeyE',
    };
  }

  if (
    ECS_CHARACTER_HELD_CODES.has(event.code) &&
    isCharacterShortcutAllowed(event, mode)
  ) {
    return {
      jumpJustPressed: false,
      dashJustPressed: false,
      holdCode: event.code,
    };
  }

  return empty;
}

function GenreEmblemSvg({
  spaceType,
  accentColor,
}: {
  spaceType: EcsGameGenome['world']['spaceType'];
  accentColor: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      className="w-14 h-14 shrink-0"
      aria-hidden="true"
    >
      <polygon
        points="32,4 58,18 58,46 32,60 6,46 6,18"
        fill="#0b1120"
        stroke={accentColor}
        strokeWidth="2.5"
      />
      <polygon
        points="32,10 52,21 52,43 32,54 12,43 12,21"
        fill="none"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="1.2"
      />
      {spaceType === 'void_space' ? (
        <path
          d="M32 15 L44 43 L32 37 L20 43 Z M32 23 L32 35"
          fill={accentColor}
          stroke="#f8fafc"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      ) : spaceType === 'sky_islands' ? (
        <path
          d="M18 30 L46 30 L39 43 L32 49 L25 43 Z M26 22 L32 14 L38 22 Z"
          fill={accentColor}
          stroke="#f8fafc"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      ) : spaceType === 'canyon_corridor' ? (
        <path
          d="M16 42 L28 18 L32 28 L36 18 L48 42 L38 38 L32 45 L26 38 Z"
          fill={accentColor}
          stroke="#f8fafc"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M22 20 H42 V36 L32 46 L22 36 Z M27 27 H37"
          fill={accentColor}
          stroke="#f8fafc"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export const EcsGraphViewport = forwardRef<
  EcsGraphViewportHandle,
  EcsGraphViewportProps
>(function EcsGraphViewport(
  {
    genome,
    cameraRigOverride = null,
    timeScale,
    aiDemoMode,
    mountCustomHero,
    customHeroGenome,
    importedGlb,
    onPhaseChange,
    onAuditResult,
  },
  ref
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<EcsAudioEngine | null>(null);
  if (!audioRef.current) {
    audioRef.current = new EcsAudioEngine();
  }

  const initialAutostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const simRef = useRef<EcsSimState>(
    createEcsSimState(genome, initialAutostart ? 'playing' : 'title', 0)
  );

  // Latest React props in refs so 60Hz loop never tears down WebGLRenderer
  const genomeRef = useRef(genome);
  genomeRef.current = genome;
  const cameraOverrideRef = useRef(cameraRigOverride);
  cameraOverrideRef.current = cameraRigOverride;
  const timeScaleRef = useRef(timeScale);
  timeScaleRef.current = timeScale;
  const aiDemoRef = useRef(aiDemoMode);
  aiDemoRef.current = aiDemoMode;
  const onPhaseChangeRef = useRef(onPhaseChange);
  onPhaseChangeRef.current = onPhaseChange;
  const onAuditResultRef = useRef(onAuditResult);
  onAuditResultRef.current = onAuditResult;
  const { mode: shortcutMode } = useKeyboardShortcuts();
  const shortcutModeRef = useRef(shortcutMode);
  shortcutModeRef.current = shortcutMode;

  const customMountRef = useRef({
    mountCustomHero,
    customHeroGenome,
    importedGlb,
  });
  customMountRef.current = {
    mountCustomHero,
    customHeroGenome,
    importedGlb,
  };

  // Input state refs (cleared on blur / visibilitychange / phase transitions / shortcutMode changes)
  const keysHeldRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    keysHeldRef.current.clear();
  }, [shortcutMode]);
  const jumpJustPressedRef = useRef(false);
  const jumpJustReleasedRef = useRef(false);
  const dashJustPressedRef = useRef(false);
  const mouseFireHeldRef = useRef(false);
  const pointerWorldRef = useRef<{ x: number | null; z: number | null }>({
    x: null,
    z: null,
  });
  const pointerClientRef = useRef<{ x: number; y: number } | null>(null);

  // Rebuild trigger counter when genome structure or custom hero changes
  const sceneRebuildRef = useRef<(() => void) | null>(null);
  const sceneExportGroupRef = useRef<THREE.Group | null>(null);

  const [muted, setMuted] = useState(false);
  const [hud, setHud] = useState<HudSnapshot>(() => {
    const s = simRef.current;
    const p = getPlayerEntity(s);
    return {
      phase: s.phase,
      hp: p?.hp ?? 100,
      maxHp: p?.maxHp ?? 100,
      ghostHp: p?.hp ?? 100,
      energy: 100,
      score: 0,
      bestScore: 0,
      combo: 1,
      timeRemaining: s.timeRemaining,
      hostilesCleared: 0,
      liveHostiles: s.entities.filter((e) => e.team === 'enemy').length,
      totalRuleFires: 0,
      endSummary: null,
    };
  });
  const ghostHpRef = useRef(100);

  const syncBodyPhase = useCallback((nextPhase: EcsSimState['phase']) => {
    if (typeof document !== 'undefined') {
      document.body.dataset.state = nextPhase;
    }
    onPhaseChangeRef.current?.(nextPhase);
  }, []);

  const clearHeldInputs = useCallback(() => {
    keysHeldRef.current.clear();
    jumpJustPressedRef.current = false;
    jumpJustReleasedRef.current = false;
    dashJustPressedRef.current = false;
    mouseFireHeldRef.current = false;
  }, []);

  const startOrRestartGame = useCallback(
    (targetPhase: 'playing' | 'title' = 'playing') => {
      audioRef.current?.unlock();
      clearHeldInputs();
      if (typeof document !== 'undefined') {
        (document.activeElement as HTMLElement | null)?.blur?.();
      }
      const prevBest = simRef.current.bestScore;
      simRef.current = createEcsSimState(
        genomeRef.current,
        targetPhase,
        prevBest
      );
      simRef.current.aiDemoMode = aiDemoRef.current;
      const p = getPlayerEntity(simRef.current);
      ghostHpRef.current = p?.hp ?? 100;
      sceneRebuildRef.current?.();
      syncBodyPhase(targetPhase);
      setHud({
        phase: targetPhase,
        hp: p?.hp ?? 100,
        maxHp: p?.maxHp ?? 100,
        ghostHp: p?.hp ?? 100,
        energy: 100,
        score: 0,
        bestScore: prevBest,
        combo: 1,
        timeRemaining: simRef.current.timeRemaining,
        hostilesCleared: 0,
        liveHostiles: simRef.current.entities.filter((e) => e.team === 'enemy')
          .length,
        totalRuleFires: 0,
        endSummary: null,
      });
    },
    [clearHeldInputs, syncBodyPhase]
  );

  const togglePause = useCallback(() => {
    const s = simRef.current;
    if (s.phase === 'playing') {
      s.phase = 'paused';
      clearHeldInputs();
      syncBodyPhase('paused');
      setHud((prev) => ({ ...prev, phase: 'paused' }));
    } else if (s.phase === 'paused') {
      s.phase = 'playing';
      clearHeldInputs();
      syncBodyPhase('playing');
      setHud((prev) => ({ ...prev, phase: 'playing' }));
    }
  }, [clearHeldInputs, syncBodyPhase]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      audioRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const runPlayabilityAudit = useCallback((): EcsPlayabilityAudit => {
    const audit = auditEcsWorldPlayability(genomeRef.current, {
      bypassCache: true,
    });
    onAuditResultRef.current?.(audit);
    return audit;
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      startGame: () => startOrRestartGame('playing'),
      resetGame: () =>
        startOrRestartGame(
          simRef.current.phase === 'title' ? 'title' : 'playing'
        ),
      runPlayabilityAudit,
      exportGLB: async (filename: string) => {
        const root = sceneExportGroupRef.current;
        if (!root) {
          throw new Error('ECS 3D viewport scene is not initialized.');
        }
        await downloadViewportGlb([root], filename);
      },
    }),
    [runPlayabilityAudit, startOrRestartGame]
  );

  // Sync live world/rule/dial edits or full cartridge switches
  const prevGenomeIdRef = useRef(genome.id);
  useEffect(() => {
    simRef.current.aiDemoMode = aiDemoMode;
  }, [aiDemoMode]);

  useEffect(() => {
    const audit = auditEcsWorldPlayability(genome);
    onAuditResultRef.current?.(audit);

    if (prevGenomeIdRef.current !== genome.id) {
      prevGenomeIdRef.current = genome.id;
      const keepPlaying = simRef.current.phase === 'playing';
      startOrRestartGame(keepPlaying ? 'playing' : 'title');
    } else {
      // Live dial or rule toggle patch without resetting active player position!
      simRef.current.genome = genome;
      simRef.current.archetypeMap.clear();
      for (const a of genome.archetypes) {
        simRef.current.archetypeMap.set(a.id, a);
      }
      rebuildEcsRuleIndex(simRef.current);
      sceneRebuildRef.current?.();
    }
  }, [genome, startOrRestartGame]);

  useEffect(() => {
    sceneRebuildRef.current?.();
  }, [mountCustomHero, customHeroGenome, importedGlb]);

  // Initial body dataset state
  useEffect(() => {
    syncBodyPhase(simRef.current.phase);
  }, [syncBodyPhase]);

  // Single-mount Three.js WebGLRenderer & deterministic simulation loop
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(
      isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initRect = container.getBoundingClientRect();
    const initW = Math.max(320, initRect.width || window.innerWidth);
    const initH = Math.max(240, initRect.height || window.innerHeight);
    renderer.setSize(initW, initH);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(68, initW / initH, 0.25, 340);
    camera.position.set(0, 14, 26);
    (
      renderer.domElement as HTMLCanvasElement & {
        __loomCapturePng?: () => string;
      }
    ).__loomCapturePng = () => {
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/png');
    };

    // Warm/Cool 3-Point Studio & World Rig
    const hemiLight = new THREE.HemisphereLight('#93c5fd', '#1e293b', 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff3db', 2.15);
    keyLight.position.set(28, 46, 24);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 160;
    const d = 56;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 0.72);
    rimLight.position.set(-30, 18, -28);
    scene.add(rimLight);

    // Exportable world root (environment + dynamic entities)
    const worldRoot = new THREE.Group();
    worldRoot.name = 'Loom3D_ECS_World';
    scene.add(worldRoot);
    sceneExportGroupRef.current = worldRoot;

    let envGroup: THREE.Group | null = null;
    const entityRoot = new THREE.Group();
    entityRoot.name = 'ECS_Entities';
    worldRoot.add(entityRoot);

    const archetypeAssetCache = createEcsArchetypeAssetCache();
    const entityVisuals = new Map<
      number,
      {
        archKey: string;
        group: THREE.Group;
        flashBindings: EcsFlashBinding[];
        ownedDisposable: boolean;
        flashing: boolean;
      }
    >();

    const detachEntityVisual = (vis: {
      group: THREE.Group;
      ownedDisposable: boolean;
    }) => {
      entityRoot.remove(vis.group);
      if (vis.ownedDisposable) {
        disposeEcsObject3D(vis.group);
      }
    };

    // Pre-allocated enemy laser telegraph lines (crowd token cap <= 4)
    const telegraphLines: THREE.Line[] = [];
    for (let i = 0; i < 4; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]);
      const mat = new THREE.LineBasicMaterial({
        color: '#fb7185',
        transparent: true,
        opacity: 0.85,
      });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      scene.add(line);
      telegraphLines.push(line);
    }

    // Zero-GC Pooled Particle Ring Buffer (96 instances)
    const partGeo = new THREE.OctahedronGeometry(0.24, 0);
    const partMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const particleMesh = new THREE.InstancedMesh(
      partGeo,
      partMat,
      PARTICLE_POOL_SIZE
    );
    particleMesh.frustumCulled = false;
    particleMesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(PARTICLE_POOL_SIZE * 3),
      3
    );
    const partX = new Float32Array(PARTICLE_POOL_SIZE);
    const partY = new Float32Array(PARTICLE_POOL_SIZE);
    const partZ = new Float32Array(PARTICLE_POOL_SIZE);
    const partVx = new Float32Array(PARTICLE_POOL_SIZE);
    const partVy = new Float32Array(PARTICLE_POOL_SIZE);
    const partVz = new Float32Array(PARTICLE_POOL_SIZE);
    const partLife = new Float32Array(PARTICLE_POOL_SIZE);
    const partMaxLife = new Float32Array(PARTICLE_POOL_SIZE);
    let partCursor = 0;

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      _dummy.position.set(0, -999, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      particleMesh.setMatrixAt(i, _dummy.matrix);
      particleMesh.setColorAt(i, _color.set('#ffffff'));
    }
    scene.add(particleMesh);

    let activeEnvironmentKey = '';
    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const rebuildEnvironmentIfNeeded = (force = false) => {
      const w = simRef.current.genome.world;
      const key = `${w.spaceType}|${w.boundX}|${w.boundZ}|${w.skyColor}|${w.groundColor}|${w.accentColor}|${customMountRef.current.mountCustomHero}|${customMountRef.current.importedGlb?.id ?? ''}|${customMountRef.current.customHeroGenome?.id ?? ''}`;
      if (!force && key === activeEnvironmentKey) return;
      activeEnvironmentKey = key;

      scene.background = new THREE.Color(w.skyColor);
      const fogDensity =
        w.spaceType === 'void_space'
          ? 0.0042
          : w.spaceType === 'canyon_corridor'
            ? 0.0068
            : 0.0055;
      scene.fog = new THREE.FogExp2(w.skyColor, fogDensity);
      rimLight.color.set(w.accentColor);

      if (envGroup) {
        worldRoot.remove(envGroup);
        disposeEcsObject3D(envGroup);
        envGroup = null;
      }
      envGroup = buildEcsEnvironmentGroup(w, maxAniso);
      worldRoot.add(envGroup);

      // Clear cached entity visuals so custom hero or updated palette rebuilds cleanly
      for (const vis of entityVisuals.values()) {
        detachEntityVisual(vis);
      }
      entityVisuals.clear();
      archetypeAssetCache.clear();
    };

    sceneRebuildRef.current = () => rebuildEnvironmentIfNeeded(true);
    rebuildEnvironmentIfNeeded(true);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Live ResizeObserver for responsive canvas + accurate screen-to-world aiming
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, entry.contentRect.width);
        const h = Math.max(240, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    const raycaster = new THREE.Raycaster();
    const updateAimWorldFromPointer = () => {
      const pt = pointerClientRef.current;
      if (!pt) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      _ndc.x = ((pt.x - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((pt.y - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_ndc, camera);
      if (raycaster.ray.intersectPlane(_rayPlane, _rayHit)) {
        pointerWorldRef.current.x = _rayHit.x;
        pointerWorldRef.current.z = _rayHit.z;
      }
    };

    // Keyboard & mouse listeners on window/canvas
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (
        isEditableTarget(e.target) ||
        isEditableTarget(document.activeElement)
      ) {
        return;
      }

      // Never hijack widget navigation or activation keys when focus is on an interactive control
      const isWidgetNavOrActivateKey =
        e.code === 'Space' ||
        e.code === 'Enter' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'Home' ||
        e.code === 'End' ||
        e.code === 'PageUp' ||
        e.code === 'PageDown';
      if (
        isWidgetNavOrActivateKey &&
        (isInteractiveControlTarget(e.target) ||
          isInteractiveControlTarget(document.activeElement))
      ) {
        return;
      }

      const phase = simRef.current.phase;
      if (phase === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        startOrRestartGame('playing');
        return;
      }
      const mode = shortcutModeRef.current;
      if (e.code === 'Escape' || matchesShortcutKey(e, 'p', mode)) {
        if (phase === 'playing' || phase === 'paused') {
          e.preventDefault();
          togglePause();
          return;
        }
      }
      if (matchesShortcutKey(e, 'm', mode)) {
        toggleMute();
        return;
      }
      if (
        matchesShortcutKey(e, 'r', mode) &&
        (phase === 'playing' || phase === 'gameover')
      ) {
        startOrRestartGame('playing');
        return;
      }

      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      const control = resolveEcsViewportControlKeyDown(
        e,
        mode,
        keysHeldRef.current,
        document.activeElement
      );
      if (control.jumpJustPressed) {
        jumpJustPressedRef.current = true;
      }
      if (control.dashJustPressed) {
        dashJustPressedRef.current = true;
      }
      if (control.holdCode) {
        keysHeldRef.current.add(control.holdCode);
        audioRef.current?.unlock();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && keysHeldRef.current.has('Space')) {
        jumpJustReleasedRef.current = true;
      }
      keysHeldRef.current.delete(e.code);
    };

    const onPointerMove = (e: PointerEvent) => {
      pointerClientRef.current = { x: e.clientX, y: e.clientY };
    };
    const onPointerDown = (e: PointerEvent) => {
      audioRef.current?.unlock();
      pointerClientRef.current = { x: e.clientX, y: e.clientY };
      if (e.button === 0) mouseFireHeldRef.current = true;
      if (e.button === 2) dashJustPressedRef.current = true;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 0) mouseFireHeldRef.current = false;
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    const onBlurOrHide = () => clearHeldInputs();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlurOrHide);
    document.addEventListener('visibilitychange', onBlurOrHide);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let titleOrbitAngle = 0.4;
    let hudSyncAccum = 0;
    const camLookCurrent = new THREE.Vector3(0, 2, 0);

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (sync && state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function spawnParticleBurst(
      x: number,
      y: number,
      z: number,
      hexColor: string,
      count: number,
      speed: number
    ) {
      _color.set(hexColor);
      const n = Math.min(20, count);
      for (let i = 0; i < n; i++) {
        const idx = partCursor;
        partCursor = (partCursor + 1) % PARTICLE_POOL_SIZE;
        const ang = (i / n) * Math.PI * 2 + idx * 0.37;
        const elev = ((i % 5) - 2) * 0.35;
        const spd = speed * (0.55 + (i % 4) * 0.22);
        partX[idx] = x;
        partY[idx] = y;
        partZ[idx] = z;
        partVx[idx] = Math.cos(ang) * spd;
        partVy[idx] = elev * spd + 1.8;
        partVz[idx] = Math.sin(ang) * spd;
        partLife[idx] = 0.42;
        partMaxLife[idx] = 0.42;
        particleMesh.setColorAt(idx, _color);
      }
      if (particleMesh.instanceColor) {
        particleMesh.instanceColor.needsUpdate = true;
      }
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const rawDt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      rebuildEnvironmentIfNeeded(false);

      const sim = simRef.current;
      const keys = keysHeldRef.current;
      const moveX =
        (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const moveZ =
        (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);

      const activeRig =
        cameraOverrideRef.current ?? sim.genome.world.cameraRig;
      if (activeRig === 'top_tactical') {
        updateAimWorldFromPointer();
      } else {
        pointerWorldRef.current.x = null;
        pointerWorldRef.current.z = null;
      }

      const input: EcsInputState = {
        moveX,
        moveZ,
        jumpOrFireHeld: keys.has('Space'),
        jumpOrFireJustPressed: jumpJustPressedRef.current,
        jumpOrFireJustReleased: jumpJustReleasedRef.current,
        fireSecondaryHeld: mouseFireHeldRef.current || keys.has('KeyF'),
        boostHeld: keys.has('ShiftLeft') || keys.has('ShiftRight'),
        dashJustPressed: dashJustPressedRef.current,
        aimWorldX: pointerWorldRef.current.x,
        aimWorldZ: pointerWorldRef.current.z,
      };
      jumpJustPressedRef.current = false;
      jumpJustReleasedRef.current = false;
      dashJustPressedRef.current = false;

      const prevPhase = sim.phase;
      stepEcsSim(sim, rawDt, input, timeScaleRef.current);

      if (sim.phase !== prevPhase) {
        syncBodyPhase(sim.phase);
      }

      if (sim.sounds.length > 0) {
        audioRef.current?.playEvents(sim.sounds);
      }
      for (const b of sim.bursts) {
        spawnParticleBurst(b.x, b.y, b.z, b.color, b.count, b.speed);
      }

      // Sync 3D meshes with live ECS entities
      const liveUids = new Set<number>();
      let telegraphIdx = 0;

      for (const ent of sim.entities) {
        liveUids.add(ent.uid);
        const arch = sim.archetypeMap.get(ent.archetypeId);
        if (!arch) continue;

        const archKey = getEcsArchetypeCacheKey(
          arch,
          sim.genome.world.spaceType
        );
        let vis = entityVisuals.get(ent.uid);
        if (!vis || vis.archKey !== archKey) {
          if (vis) detachEntityVisual(vis);
          const built = buildEcsArchetypeGroup(
            arch,
            sim.genome.world.spaceType,
            {
              mountCustomOnPlayer: customMountRef.current.mountCustomHero,
              customSculpt: customMountRef.current.customHeroGenome,
              importedGlb: customMountRef.current.importedGlb,
              assetCache: archetypeAssetCache,
            }
          );
          entityRoot.add(built.group);
          vis = {
            archKey,
            group: built.group,
            flashBindings: built.flashBindings,
            ownedDisposable: built.ownedDisposable,
            flashing: false,
          };
          entityVisuals.set(ent.uid, vis);
        }

        const bobY =
          (arch.silhouette === 'platform_hero' ||
            arch.silhouette === 'mech_walker') &&
          ent.grounded
            ? Math.abs(Math.sin(ent.gaitPhase)) * 0.12
            : arch.team === 'pickup'
              ? Math.sin(now * 0.0035 + ent.uid) * 0.18
              : 0;

        vis.group.position.set(ent.x, ent.y + bobY, ent.z);
        vis.group.rotation.set(ent.roll, -ent.yaw, ent.pitch, 'YZX');

        // Squash-and-stretch + KO shrink transition
        const koScale =
          ent.koTimer > 0 ? Math.max(0.2, ent.koTimer / 0.26) : 1.0;
        const sy = ent.squashY * koScale;
        const sxz = (1 / Math.sqrt(Math.max(0.5, ent.squashY))) * koScale;
        vis.group.scale.set(sxz, sy, sxz);

        // Hit flash feedback (per-mesh material swap so shared cached materials stay isolated)
        const shouldFlash = ent.hitFlashTimer > 0;
        if (shouldFlash !== vis.flashing) {
          vis.flashing = shouldFlash;
          for (const binding of vis.flashBindings) {
            binding.mesh.material = shouldFlash
              ? binding.flashMaterial
              : binding.normalMaterial;
          }
        }

        // Enemy windup telegraph beam
        if (
          ent.team === 'enemy' &&
          ent.telegraphTimer > 0 &&
          telegraphIdx < telegraphLines.length
        ) {
          const line = telegraphLines[telegraphIdx++];
          const posAttr = line.geometry.getAttribute(
            'position'
          ) as THREE.BufferAttribute;
          posAttr.setXYZ(0, ent.x, ent.y + ent.height * 0.65, ent.z);
          posAttr.setXYZ(
            1,
            ent.telegraphTargetX,
            ent.telegraphTargetY,
            ent.telegraphTargetZ
          );
          posAttr.needsUpdate = true;
          line.visible = true;
        }
      }

      for (let i = telegraphIdx; i < telegraphLines.length; i++) {
        telegraphLines[i].visible = false;
      }

      // Remove despawned entity meshes
      for (const [uid, vis] of entityVisuals.entries()) {
        if (!liveUids.has(uid)) {
          detachEntityVisual(vis);
          entityVisuals.delete(uid);
        }
      }

      // Update pooled particles in-place
      let anyParticleUpdated = false;
      for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
        if (partLife[i] > 0) {
          anyParticleUpdated = true;
          partLife[i] -= rawDt;
          if (partLife[i] <= 0) {
            _dummy.position.set(0, -999, 0);
            _dummy.scale.setScalar(0.001);
          } else {
            partX[i] += partVx[i] * rawDt;
            partY[i] += partVy[i] * rawDt;
            partZ[i] += partVz[i] * rawDt;
            partVy[i] -= sim.genome.world.gravity * 0.35 * rawDt;
            const frac = partLife[i] / Math.max(0.05, partMaxLife[i]);
            _dummy.position.set(partX[i], partY[i], partZ[i]);
            _dummy.scale.setScalar(0.45 + frac * 1.15);
          }
          _dummy.updateMatrix();
          particleMesh.setMatrixAt(i, _dummy.matrix);
        }
      }
      if (anyParticleUpdated) {
        particleMesh.instanceMatrix.needsUpdate = true;
      }

      // Camera framing + exponential damping
      const player = getPlayerEntity(sim);
      const damp = 1 - Math.exp(-7.5 * rawDt);

      if (sim.phase === 'title') {
        // Live World Camera Tour over the spawned 3D genre stage
        titleOrbitAngle += rawDt * 0.24;
        const focusX = player?.x ?? 0;
        const focusY = (player?.y ?? 2) + 1.5;
        const focusZ =
          sim.genome.world.spaceType === 'canyon_corridor'
            ? (player?.z ?? 32) - 12
            : player?.z ?? 0;
        const orbitR =
          sim.genome.world.spaceType === 'void_space' ? 24 : 21;
        _camDesired.set(
          focusX + Math.cos(titleOrbitAngle) * orbitR,
          focusY + 9.5,
          focusZ + Math.sin(titleOrbitAngle) * orbitR
        );
        _lookDesired.set(focusX, focusY, focusZ);
        camera.position.lerp(_camDesired, damp);
        camLookCurrent.lerp(_lookDesired, damp);
        camera.lookAt(camLookCurrent);
      } else if (player) {
        if (activeRig === 'flight_6dof') {
          const cosP = Math.cos(player.pitch);
          const fx = Math.cos(player.yaw) * cosP;
          const fy = Math.sin(player.pitch);
          const fz = Math.sin(player.yaw) * cosP;
          _camDesired.set(
            player.x - fx * 12.5,
            player.y - fy * 8.5 + 4.2,
            player.z - fz * 12.5
          );
          _lookDesired.set(
            player.x + fx * 18,
            player.y + fy * 14 + 0.6,
            player.z + fz * 18
          );
          const targetFov = input.boostHeld ? 79 : 68;
          if (Math.abs(camera.fov - targetFov) > 0.15) {
            camera.fov += (targetFov - camera.fov) * damp;
            camera.updateProjectionMatrix();
          }
        } else if (activeRig === 'top_tactical') {
          _camDesired.set(player.x, player.y + 24, player.z + 13.5);
          _lookDesired.set(player.x, player.y + 0.8, player.z - 1.2);
        } else if (activeRig === 'side_platform') {
          _camDesired.set(player.x + 1.5, player.y + 6.5, player.z + 18.5);
          _lookDesired.set(player.x, player.y + 1.6, player.z);
        } else {
          // chase_3d (Platformer & Canyon Hover-Raid)
          if (sim.genome.world.spaceType === 'canyon_corridor') {
            _camDesired.set(player.x * 0.75, player.y + 5.2, player.z + 11.5);
            _lookDesired.set(player.x * 0.85, player.y + 1.2, player.z - 18);
          } else {
            _camDesired.set(player.x, player.y + 6.8, player.z + 13.8);
            _lookDesired.set(player.x, player.y + 1.6, player.z - 3.0);
          }
        }

        camera.position.lerp(_camDesired, damp);
        camLookCurrent.lerp(_lookDesired, 1 - Math.exp(-11 * rawDt));

        // Decaying trauma^2 impact shake
        if (sim.trauma > 0.01) {
          const shake = sim.trauma * sim.trauma * 0.45;
          camera.position.x += Math.sin(now * 0.07) * shake;
          camera.position.y += Math.cos(now * 0.09) * shake;
        }
        camera.lookAt(camLookCurrent);
      }

      // Throttled HUD React snapshot (~10 Hz + immediate on phase change)
      const hpNow = player?.hp ?? 0;
      if (hpNow < ghostHpRef.current) {
        ghostHpRef.current += (hpNow - ghostHpRef.current) * Math.min(1, rawDt * 3.2);
      } else {
        ghostHpRef.current = hpNow;
      }

      hudSyncAccum += rawDt;
      if (hudSyncAccum >= 0.1 || sim.phase !== prevPhase) {
        hudSyncAccum = 0;
        let hostiles = 0;
        for (const e of sim.entities) {
          if (e.team === 'enemy' && e.koTimer <= 0) hostiles += 1;
        }
        setHud({
          phase: sim.phase,
          hp: Math.round(hpNow),
          maxHp: Math.round(player?.maxHp ?? 100),
          ghostHp: Math.round(ghostHpRef.current),
          energy: Math.round(sim.playerEnergy),
          score: Math.round(sim.score),
          bestScore: Math.round(sim.bestScore),
          combo: sim.combo,
          timeRemaining: Math.ceil(sim.timeRemaining),
          hostilesCleared: sim.hostilesCleared,
          liveHostiles: hostiles,
          totalRuleFires: sim.totalRuleFires,
          endSummary: sim.endSummary,
        });
      }

      renderer.render(scene, camera);
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlurOrHide);
      document.removeEventListener('visibilitychange', onBlurOrHide);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      for (const vis of entityVisuals.values()) {
        detachEntityVisual(vis);
      }
      entityVisuals.clear();
      archetypeAssetCache.dispose();
      if (envGroup) {
        worldRoot.remove(envGroup);
        disposeEcsObject3D(envGroup);
        envGroup = null;
      }
      for (const line of telegraphLines) {
        scene.remove(line);
        disposeEcsObject3D(line);
      }
      telegraphLines.length = 0;
      if (sceneExportGroupRef.current === worldRoot) {
        sceneExportGroupRef.current = null;
      }
      scene.environment = null;
      envRT.dispose();
      partGeo.dispose();
      partMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [clearHeldInputs, startOrRestartGame, syncBodyPhase, toggleMute, togglePause]);

  const activeRig = cameraRigOverride ?? genome.world.cameraRig;
  const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const ghostPct = Math.max(
    hpPct,
    Math.min(100, (hud.ghostHp / Math.max(1, hud.maxHp)) * 100)
  );
  const showCenterReticle =
    hud.phase === 'playing' &&
    (activeRig === 'flight_6dof' ||
      genome.world.spaceType === 'canyon_corridor');

  const objectiveText =
    genome.world.winRule === 'score_target'
      ? `Target ${genome.world.winTarget} pts`
      : genome.world.winRule === 'clear_hostiles'
        ? `Clear ${hud.hostilesCleared}/${genome.world.winTarget} Hostiles`
        : genome.world.winRule === 'reach_goal'
          ? 'Reach Warp Gate'
          : 'Survive Timer';

  const mins = Math.floor(hud.timeRemaining / 60);
  const secs = String(hud.timeRemaining % 60).padStart(2, '0');
  const accessibleAccentColor = ensureAccessibleEcsAccent(
    genome.world.accentColor
  );

  return (
    <div className="relative w-full h-full overflow-hidden select-none">
      {/* Isolated WebGL Mount Container */}
      <div
        ref={mountRef}
        data-testid="ecs-webgl-canvas"
        className="w-full h-full"
      />

      {/* Critical Low-HP Peripheral Vignette */}
      {hud.phase === 'playing' && hpPct <= 30 && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            boxShadow: 'inset 0 0 90px rgba(225, 29, 72, 0.42)',
          }}
        />
      )}

      {/* Center Reticle for 6DoF Flight & Canyon Trench Shooters */}
      {showCenterReticle && (
        <div
          aria-hidden="true"
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none z-10"
        >
          <svg viewBox="0 0 48 48" className="w-10 h-10 opacity-80">
            <circle
              cx="24"
              cy="24"
              r="14"
              fill="none"
              stroke={accessibleAccentColor}
              strokeWidth="1.4"
              strokeDasharray="6 5"
            />
            <circle cx="24" cy="24" r="2" fill="#ffffff" />
            <path
              d="M6 24 H13 M35 24 H42 M24 6 V13 M24 35 V42"
              stroke="#f8fafc"
              strokeWidth="1.4"
            />
          </svg>
        </div>
      )}

      {/* =================================================================== */}
      {/* TITLE SCREEN OVERLAY (Live 3D World Flyover + Bespoke SVG Lockup)   */}
      {/* =================================================================== */}
      {hud.phase === 'title' && (
        <div className="absolute inset-0 z-10 pointer-events-none flex flex-col justify-between p-6 md:p-10">
          <div
            className="pointer-events-auto max-w-md rounded-xl p-6 border"
            style={{
              backgroundColor: 'rgba(10, 15, 28, 0.88)',
              borderColor: 'rgba(148, 163, 184, 0.24)',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.55)',
            }}
          >
            <div className="flex items-center gap-3.5">
              <GenreEmblemSvg
                spaceType={genome.world.spaceType}
                accentColor={accessibleAccentColor}
              />
              <div>
                <div
                  className="text-xs font-medium tracking-wide"
                  style={{ color: accessibleAccentColor }}
                >
                  {genome.genre} · {genome.archetypes.length} Archetypes ·{' '}
                  {genome.rules.filter((r) => r.enabled).length} Rules
                </div>
                <h1 className="font-display text-2xl md:text-3xl font-bold text-white tracking-tight leading-tight">
                  {genome.name}
                </h1>
              </div>
            </div>

            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              {genome.pitch}
            </p>

            <div className="mt-5 flex items-center gap-3">
              <button
                type="button"
                data-start="true"
                onClick={() => startOrRestartGame('playing')}
                className="min-h-[44px] min-w-[44px] px-5 py-2.5 rounded-lg text-sm font-bold text-slate-950 cursor-pointer transition-transform active:scale-98 motion-reduce:transition-none motion-reduce:active:scale-100 motion-reduce:scale-100"
                style={{ backgroundColor: accessibleAccentColor }}
              >
                Start Game
              </button>
              <span className="text-xs font-mono-tabular text-slate-400">
                {objectiveText}
              </span>
            </div>

            <div className="mt-3.5 pt-2.5 border-t border-slate-800/80 text-[11px] font-mono text-slate-400 leading-relaxed">
              {genome.controlsHint}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* ACTIVE PLAYING HUD (<= 3 Perimeter Clusters, >= 85% Clear Viewport) */}
      {/* =================================================================== */}
      {hud.phase !== 'title' && (
        <div className="absolute inset-x-0 top-3.5 z-10 px-5 pointer-events-none flex items-start justify-between gap-4">
          {/* Cluster 1 (Top-Left): Vitality Sockets + Trailing Ghost Bar + Boost */}
          <div
            className="px-3.5 py-2.5 rounded-lg border flex flex-col gap-1.5 min-w-[200px]"
            style={{
              backgroundColor: 'rgba(10, 15, 28, 0.86)',
              borderColor: 'rgba(148, 163, 184, 0.22)',
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold tracking-wider uppercase text-slate-400">
                  HP
                </span>
                {/* 5 Discrete SVG Vitality Sockets (Full / Damaged / Empty) */}
                <div className="flex items-center gap-1" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((idx) => {
                    const segLow = idx * 20;
                    const segHigh = (idx + 1) * 20;
                    const state =
                      hpPct >= segHigh
                        ? 'full'
                        : hpPct > segLow
                          ? 'cracked'
                          : 'empty';
                    return (
                      <svg
                        key={idx}
                        viewBox="0 0 16 16"
                        className="w-3.5 h-3.5"
                      >
                        <polygon
                          points="8,1 15,5 15,11 8,15 1,11 1,5"
                          fill={
                            state === 'full'
                              ? '#10b981'
                              : state === 'cracked'
                                ? '#f59e0b'
                                : 'rgba(15,23,42,0.9)'
                          }
                          stroke="#e2e8f0"
                          strokeOpacity={state === 'empty' ? 0.25 : 0.75}
                          strokeWidth="1.4"
                        />
                      </svg>
                    );
                  })}
                </div>
              </div>
              <span className="font-mono-tabular text-sm font-bold text-white">
                {hud.hp}
              </span>
            </div>

            {/* Continuous Health Bar with Delayed Ghost Drain */}
            <div className="relative h-1.5 w-full rounded-xs bg-slate-900 overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-rose-400/70 transition-[width] duration-150"
                style={{ width: `${ghostPct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-emerald-400"
                style={{ width: `${hpPct}%` }}
              />
            </div>

            {/* Boost / Afterburner Meter */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[10px] font-bold tracking-wider uppercase text-slate-400">
                BOOST
              </span>
              <div className="h-1 flex-1 rounded-xs bg-slate-900 overflow-hidden">
                <div
                  className="h-full"
                  style={{
                    width: `${hud.energy}%`,
                    backgroundColor: accessibleAccentColor,
                  }}
                />
              </div>
              <span className="font-mono-tabular text-[11px] text-slate-300">
                {hud.energy}
              </span>
            </div>
          </div>

          {/* Cluster 2 (Top-Center): Hero Score, Objective & Timer */}
          <div
            className="px-4 py-2 rounded-lg border flex items-center gap-5"
            style={{
              backgroundColor: 'rgba(10, 15, 28, 0.86)',
              borderColor: 'rgba(148, 163, 184, 0.22)',
            }}
          >
            <div className="flex flex-col">
              <span className="text-[10px] font-bold tracking-wider uppercase text-slate-400">
                SCORE {hud.combo > 1 ? `· x${hud.combo}` : ''}
              </span>
              <span className="font-mono-tabular text-2xl font-bold text-white leading-none mt-0.5">
                {hud.score}
              </span>
            </div>
            <div className="h-7 w-px bg-slate-800" />
            <div className="flex flex-col">
              <span className="text-[10px] font-bold tracking-wider uppercase text-slate-400">
                OBJECTIVE
              </span>
              <span
                className="text-xs font-semibold mt-0.5 whitespace-nowrap"
                style={{ color: accessibleAccentColor }}
              >
                {objectiveText}
              </span>
            </div>
            <div className="h-7 w-px bg-slate-800" />
            <div className="flex flex-col items-end">
              <span className="text-[10px] font-bold tracking-wider uppercase text-slate-400">
                TIME
              </span>
              <span className="font-mono-tabular text-lg font-bold text-slate-100 leading-none mt-0.5">
                {mins}:{secs}
              </span>
            </div>
          </div>

          {/* Cluster 3 (Top-Right): Square SVG Utility Controls (Mute, Pause, Restart) */}
          <div
            role="toolbar"
            aria-label="ECS viewport controls"
            className="flex items-center gap-1.5 pointer-events-auto"
          >
            <button
              type="button"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              aria-pressed={muted}
              onClick={() => {
                toggleMute();
              }}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg border border-slate-700/80 bg-[#0b1120]/90 text-slate-200 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              title={`Mute / Unmute (${formatShortcutBinding('m', shortcutMode)})`}
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                {muted ? (
                  <path d="M22 9l-6 6M16 9l6 6" />
                ) : (
                  <path d="M15.5 8.5a5 5 0 010 7M19 5a10 10 0 010 14" />
                )}
              </svg>
            </button>

            <button
              type="button"
              aria-label={hud.phase === 'paused' ? 'Resume game' : 'Pause game'}
              aria-pressed={hud.phase === 'paused'}
              onClick={() => {
                togglePause();
              }}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg border border-slate-700/80 bg-[#0b1120]/90 text-slate-200 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              title={`Pause / Resume (${formatShortcutBinding('p', shortcutMode)})`}
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor" aria-hidden="true">
                {hud.phase === 'paused' ? (
                  <polygon points="7,5 19,12 7,19" />
                ) : (
                  <>
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                  </>
                )}
              </svg>
            </button>

            <button
              type="button"
              aria-label="Restart game"
              onClick={() => {
                startOrRestartGame('playing');
              }}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg border border-slate-700/80 bg-[#0b1120]/90 text-slate-200 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              title={`Restart Run (${formatShortcutBinding('r', shortcutMode)})`}
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SINGLE FOCUSED PAUSE MODAL CARD                                     */}
      {/* =================================================================== */}
      <ModalDialog
        open={hud.phase === 'paused'}
        onClose={togglePause}
        ariaLabel="Game Paused"
        backdropClassName="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/65 p-4"
        panelClassName="w-full max-w-sm rounded-xl bg-[#0e1526] border border-slate-700 p-6 text-slate-100 shadow-2xl"
      >
        <h2 className="font-display text-xl font-bold text-white">
          Simulation Paused
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          {genome.name} · {genome.genre}
        </p>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-slate-900/90 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Score</div>
            <div className="font-mono-tabular text-base font-bold text-white">
              {hud.score}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/90 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Cleared</div>
            <div className="font-mono-tabular text-base font-bold text-white">
              {hud.hostilesCleared}
            </div>
          </div>
          <div className="rounded-lg bg-slate-900/90 p-2.5">
            <div className="text-[10px] uppercase text-slate-400">Rules Fired</div>
            <div className="font-mono-tabular text-base font-bold text-sky-300">
              {hud.totalRuleFires}
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center gap-2">
          <button
            type="button"
            onClick={togglePause}
            className="flex-1 min-h-[44px] min-w-[44px] py-2 px-4 rounded-lg text-xs font-bold text-slate-950 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            style={{ backgroundColor: accessibleAccentColor }}
          >
            Resume
          </button>
          <button
            type="button"
            onClick={() => startOrRestartGame('playing')}
            className="min-h-[44px] min-w-[44px] py-2 px-3.5 rounded-lg bg-slate-800 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            Restart
          </button>
          <button
            type="button"
            onClick={() => startOrRestartGame('title')}
            className="min-h-[44px] min-w-[44px] py-2 px-3.5 rounded-lg bg-slate-800 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            Title
          </button>
        </div>
      </ModalDialog>

      {/* =================================================================== */}
      {/* SINGLE FOCUSED VICTORY / GAME OVER MODAL CARD                       */}
      {/* =================================================================== */}
      <ModalDialog
        open={Boolean(hud.phase === 'gameover' && hud.endSummary)}
        onClose={() => startOrRestartGame('title')}
        ariaLabel={
          hud.endSummary?.outcome === 'victory' ? 'Victory' : 'Game Over'
        }
        backdropClassName="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/70 p-4"
        panelClassName="w-full max-w-md rounded-xl bg-[#0e1526] border border-slate-700 p-6 text-slate-100 shadow-2xl"
      >
        {hud.endSummary && (
          <>
            <div
              className="text-xs font-semibold uppercase tracking-wider"
              style={{
                color:
                  hud.endSummary.outcome === 'victory' ? '#34d399' : '#fb7185',
              }}
            >
              {hud.endSummary.outcome === 'victory'
                ? 'Objective Complete'
                : 'Run Terminated'}
            </div>
            <h2 className="mt-1 font-display text-2xl font-bold text-white">
              {hud.endSummary.reason}
            </h2>

            <div className="mt-4 grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-lg bg-slate-900/90 p-3">
                <div className="text-[10px] uppercase text-slate-400">
                  Score / Best
                </div>
                <div className="font-mono-tabular text-base font-bold text-white mt-0.5">
                  {hud.endSummary.score}{' '}
                  <span className="text-xs text-slate-400">
                    / {hud.endSummary.bestScore}
                  </span>
                </div>
              </div>
              <div className="rounded-lg bg-slate-900/90 p-3">
                <div className="text-[10px] uppercase text-slate-400">
                  {hud.endSummary.outcome === 'victory'
                    ? 'Clear Time'
                    : 'Hostiles Cleared'}
                </div>
                <div className="font-mono-tabular text-base font-bold text-white mt-0.5">
                  {hud.endSummary.outcome === 'victory'
                    ? `${Math.round(hud.endSummary.elapsedSec)}s`
                    : hud.endSummary.hostilesCleared}
                </div>
              </div>
              <div className="rounded-lg bg-slate-900/90 p-3">
                <div className="text-[10px] uppercase text-slate-400">
                  Graph Rules
                </div>
                <div className="font-mono-tabular text-base font-bold text-sky-300 mt-0.5">
                  {hud.endSummary.rulesTriggered}
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center gap-2.5">
              <button
                type="button"
                data-start="true"
                onClick={() => startOrRestartGame('playing')}
                className="flex-1 min-h-[44px] min-w-[44px] py-2.5 px-4 rounded-lg text-sm font-bold text-slate-950 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                style={{ backgroundColor: accessibleAccentColor }}
              >
                {hud.endSummary.outcome === 'victory'
                  ? 'Play Again'
                  : 'Try Again'}
              </button>
              <button
                type="button"
                onClick={() => startOrRestartGame('title')}
                className="min-h-[44px] min-w-[44px] py-2.5 px-4 rounded-lg bg-slate-800 text-sm font-medium text-slate-200 hover:bg-slate-700 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                Title Screen
              </button>
            </div>
          </>
        )}
      </ModalDialog>
    </div>
  );
});
