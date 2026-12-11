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
import { downloadViewportGlb } from '../engine/viewportGlbExporter';
import type { SemanticGenome } from '../engine/semanticGenome';
import {
  buildActorVisual,
  buildArenaGroup,
  buildBallVisual,
  buildTransferredWorldBackdrop,
  computeTransferredWorldAtmosphere,
  createSurfaceTexture,
  type BuiltActorVisual,
} from '../physics-engine/arenaBuilders3D';
import { compileWorldScene } from '../world/terrainSolver';
import type { WorldGenome } from '../world/worldGenome';
import { PhysicsAudioEngine } from '../physics-engine/engineAudio';
import { ModalDialog } from './ui/ModalDialog';
import { StatusRegion } from './ui/StatusRegion';
import {
  createPhysicsSimState,
  findBestPassTarget,
  resetFaceoff,
  stepPhysicsSim,
  type MatchStats,
  type PhysicsSimState,
  type PlayerInputState,
} from '../physics-engine/physicsEngine';
import {
  AGE_COACHING_TIERS,
  hbhlFeetToArenaMeters,
  mirrorHbhlPlayY,
  type AgeCoachingTierId,
  type HbhlPlay,
} from '../physics-engine/hbhlData';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import type { TrainedAiPolicy } from '../physics-engine/aiTrainer';
import type { PhysicsGameGenome } from '../physics-engine/spgWire';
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
import {
  buildAiGroundTruthPacket,
  forkParallelFutures,
  restoreSimSnapshot,
  TimelineRecorder,
  type AiGroundTruthPacket,
  type ParallelForkReport,
  type TimelineMeta,
} from '../physics-engine/timeTravelRuntime';

export type EngineCameraMode = 'broadcast' | 'follow' | 'overhead';

export interface PhysicsEngineViewportHandle {
  startMatch: () => void;
  resetMatch: () => void;
  resetFaceoffNow: () => void;
  exportGLB: (filename: string) => Promise<void>;
  captureLiveBurst: (seconds?: number) => {
    meta: TimelineMeta;
    packet: AiGroundTruthPacket;
  };
  enterTimeTravel: () => {
    meta: TimelineMeta;
    packet: AiGroundTruthPacket;
  };
  scrubToFrame: (index: number) => {
    meta: TimelineMeta;
    packet: AiGroundTruthPacket;
  } | null;
  forkFuturesAtCurrentFrame: () => {
    report: ParallelForkReport;
    packet: AiGroundTruthPacket;
  } | null;
  selectForkBranch: (branchId: string | null) => void;
  clearForkPreview: () => void;
  resumeFromCurrentFrame: () => void;
  getGroundTruthPacket: () => AiGroundTruthPacket;
}

export type CustomHeroMountScope = 'off' | 'player' | 'team';

interface PhysicsEngineViewportProps {
  genome: PhysicsGameGenome;
  cameraMode: EngineCameraMode;
  timeScale: number;
  showVectors: boolean;
  aiDemoMode: boolean;
  activePolicy: TrainedAiPolicy;
  ageTierId: AgeCoachingTierId;
  activePlay: HbhlPlay;
  showPlaybookOverlay: boolean;
  mirrorPlayY: boolean;
  customHeroGenome: SemanticGenome | null;
  importedGlb: ImportedGlbAsset | null;
  customHeroScope: CustomHeroMountScope;
  transferredWorld: WorldGenome | null;
  onPhaseChange?: (phase: 'title' | 'playing' | 'paused' | 'gameover') => void;
  onRequestTimeTravel?: () => void;
}

interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
  color: THREE.Color;
}

// Reusable scratch math objects (zero per-frame GC inside render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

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

function formatClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

const PHYSICS_CHARACTER_MOVEMENT_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
]);

const PHYSICS_NON_CHARACTER_CONTROL_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
]);

export interface PhysicsViewportControlKeyEventLike
  extends ShortcutKeyEventLike {
  code: string;
  defaultPrevented?: boolean;
  target?: EventTarget | null;
}

export interface PhysicsViewportControlResolution {
  ram: boolean;
  switchPlayer: boolean;
  pass: boolean;
  holdCode: string | null;
}

export function resolvePhysicsViewportControlKeyDown(
  event: PhysicsViewportControlKeyEventLike,
  mode: KeyboardShortcutMode,
  activeElement?: EventTarget | null
): PhysicsViewportControlResolution {
  const empty: PhysicsViewportControlResolution = {
    ram: false,
    switchPlayer: false,
    pass: false,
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

  if (PHYSICS_NON_CHARACTER_CONTROL_CODES.has(event.code)) {
    return { ...empty, holdCode: event.code };
  }

  const ram = matchesShortcutKey(event, 'e', mode);
  const switchPlayer = matchesShortcutKey(event, 'q', mode);
  const pass = matchesShortcutKey(event, 'f', mode);
  const holdCode =
    PHYSICS_CHARACTER_MOVEMENT_CODES.has(event.code) &&
    isCharacterShortcutAllowed(event, mode)
      ? event.code
      : null;

  return { ram, switchPlayer, pass, holdCode };
}

export const PhysicsEngineViewport = forwardRef<
  PhysicsEngineViewportHandle,
  PhysicsEngineViewportProps
>(function PhysicsEngineViewport(
  {
    genome,
    cameraMode,
    timeScale,
    showVectors,
    aiDemoMode,
    activePolicy,
    ageTierId,
    activePlay,
    showPlaybookOverlay,
    mirrorPlayY,
    customHeroGenome,
    importedGlb,
    customHeroScope,
    transferredWorld,
    onPhaseChange,
    onRequestTimeTravel,
  },
  ref
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const simRef = useRef<PhysicsSimState>(createPhysicsSimState(genome, 'title'));
  const audioRef = useRef<PhysicsAudioEngine>(new PhysicsAudioEngine());
  const timelineRef = useRef<TimelineRecorder>(new TimelineRecorder());
  const scrubIndexRef = useRef<number>(0);
  const forkReportRef = useRef<ParallelForkReport | null>(null);
  const selectedForkIdRef = useRef<string | null>(null);

  // Mutable refs read inside WebGL loop so React state never tears down renderer
  const cameraModeRef = useRef<EngineCameraMode>(cameraMode);
  const timeScaleRef = useRef<number>(timeScale);
  const showVectorsRef = useRef<boolean>(showVectors);
  const aiDemoRef = useRef<boolean>(aiDemoMode);
  const activePolicyRef = useRef<TrainedAiPolicy>(activePolicy);
  const ageTierRef = useRef<AgeCoachingTierId>(ageTierId);
  const activePlayRef = useRef<HbhlPlay>(activePlay);
  const showPlaybookRef = useRef<boolean>(showPlaybookOverlay);
  const mirrorPlayRef = useRef<boolean>(mirrorPlayY);
  const customHeroRef = useRef<SemanticGenome | null>(customHeroGenome);
  const importedGlbRef = useRef<ImportedGlbAsset | null>(importedGlb);
  const { mode: shortcutMode } = useKeyboardShortcuts();
  const shortcutModeRef = useRef(shortcutMode);
  shortcutModeRef.current = shortcutMode;
  const customHeroScopeRef = useRef<CustomHeroMountScope>(customHeroScope);
  const transferredWorldRef = useRef<WorldGenome | null>(transferredWorld);
  const onPhaseChangeRef = useRef(onPhaseChange);
  const onRequestTimeTravelRef = useRef(onRequestTimeTravel);

  cameraModeRef.current = cameraMode;
  timeScaleRef.current = timeScale;
  showVectorsRef.current = showVectors;
  aiDemoRef.current = aiDemoMode;
  activePolicyRef.current = activePolicy;
  ageTierRef.current = ageTierId;
  activePlayRef.current = activePlay;
  showPlaybookRef.current = showPlaybookOverlay;
  mirrorPlayRef.current = mirrorPlayY;
  simRef.current.aiDemoMode = aiDemoMode;
  simRef.current.activePolicy = activePolicy;
  simRef.current.ageTierId = ageTierId;
  customHeroRef.current = customHeroGenome;
  importedGlbRef.current = importedGlb;
  customHeroScopeRef.current = customHeroScope;
  transferredWorldRef.current = transferredWorld;
  onPhaseChangeRef.current = onPhaseChange;
  onRequestTimeTravelRef.current = onRequestTimeTravel;

  // High-frequency HUD refs (updated directly at 60Hz with zero React re-renders)
  const clockElRef = useRef<HTMLSpanElement | null>(null);
  const speedElRef = useRef<HTMLSpanElement | null>(null);
  const chargeBarRef = useRef<HTMLDivElement | null>(null);
  const staminaBarRef = useRef<HTMLDivElement | null>(null);

  // Low-frequency discrete HUD state (only updates on score / phase / banner / mute / coach changes)
  const [phase, setPhase] = useState<'title' | 'playing' | 'paused' | 'gameover'>(
    () => {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        if (params.get('autostart') === '1') return 'playing';
      }
      return 'title';
    }
  );
  const [scores, setScores] = useState({ home: 0, away: 0 });
  const [teamworkIQ, setTeamworkIQ] = useState(0);
  const [coachTip, setCoachTip] = useState<string>(
    AGE_COACHING_TIERS[ageTierId].coachPrompts.welcome
  );
  const [bannerText, setBannerText] = useState<string>('');
  const [muted, setMuted] = useState(false);
  const [finalStats, setFinalStats] = useState<MatchStats | null>(null);
  const [timeTravelFrozen, setTimeTravelFrozen] = useState(false);

  // Scene rebuild trigger ref
  const rebuildSceneRef = useRef<((g: PhysicsGameGenome) => void) | null>(null);
  const rebuildPlaybookRef = useRef<(() => void) | null>(null);
  const rebuildGhostFuturesRef = useRef<(() => void) | null>(null);
  const exportSceneRef = useRef<((filename: string) => Promise<void>) | null>(
    null
  );
  const wakeRenderLoopRef = useRef<(() => void) | null>(null);

  // Keys & input buffer
  const keysRef = useRef<Set<string>>(new Set());
  const actionReleasedRef = useRef(false);
  const ramQueuedRef = useRef(false);
  const switchQueuedRef = useRef(false);
  const passQueuedRef = useRef(false);
  const mouseActionHeldRef = useRef(false);

  const syncPhase = useCallback(
    (next: 'title' | 'playing' | 'paused' | 'gameover') => {
      simRef.current.phase = next;
      setPhase(next);
      if (typeof document !== 'undefined') {
        document.body.dataset.state = next;
      }
      if (next === 'playing') {
        audioRef.current.unlock();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        keysRef.current.clear();
        mouseActionHeldRef.current = false;
      }
      if (next === 'gameover') {
        setFinalStats({ ...simRef.current.stats });
      }
      onPhaseChangeRef.current?.(next);
      wakeRenderLoopRef.current?.();
    },
    []
  );

  const startMatch = useCallback(() => {
    const sim = simRef.current;
    if (sim.phase === 'gameover') {
      const fresh = createPhysicsSimState(sim.genome, 'playing');
      fresh.aiDemoMode = aiDemoRef.current;
      fresh.activePolicy = activePolicyRef.current;
      fresh.ageTierId = ageTierRef.current;
      fresh.coachTip = AGE_COACHING_TIERS[ageTierRef.current].coachPrompts.welcome;
      fresh.coachTipTimer = 4.5;
      simRef.current = fresh;
      setScores({ home: 0, away: 0 });
      setTeamworkIQ(0);
      setCoachTip(fresh.coachTip);
      setBannerText('');
      setFinalStats(null);
      rebuildSceneRef.current?.(fresh.genome);
    }
    syncPhase('playing');
  }, [syncPhase]);

  const restartMatch = useCallback(() => {
    const fresh = createPhysicsSimState(simRef.current.genome, 'playing');
    fresh.aiDemoMode = aiDemoRef.current;
    fresh.activePolicy = activePolicyRef.current;
    fresh.ageTierId = ageTierRef.current;
    fresh.coachTip = AGE_COACHING_TIERS[ageTierRef.current].coachPrompts.welcome;
    fresh.coachTipTimer = 4.5;
    simRef.current = fresh;
    timelineRef.current.clear();
    forkReportRef.current = null;
    selectedForkIdRef.current = null;
    setTimeTravelFrozen(false);
    setScores({ home: 0, away: 0 });
    setTeamworkIQ(0);
    setCoachTip(fresh.coachTip);
    setBannerText('');
    setFinalStats(null);
    rebuildSceneRef.current?.(fresh.genome);
    rebuildGhostFuturesRef.current?.();
    syncPhase('playing');
  }, [syncPhase]);

  useImperativeHandle(
    ref,
    () => ({
      startMatch: () => {
        setTimeTravelFrozen(false);
        forkReportRef.current = null;
        selectedForkIdRef.current = null;
        rebuildGhostFuturesRef.current?.();
        startMatch();
      },
      resetMatch: restartMatch,
      resetFaceoffNow: () => {
        resetFaceoff(simRef.current);
        wakeRenderLoopRef.current?.();
      },
      exportGLB: async (filename: string) => {
        if (!exportSceneRef.current) {
          throw new Error('Physics arena 3D viewport scene is not initialized.');
        }
        await exportSceneRef.current(filename);
      },
      captureLiveBurst: (seconds = 6.0) => {
        const lastSnap = timelineRef.current.seedWithLiveBurst(
          simRef.current.genome,
          activePolicyRef.current,
          ageTierRef.current,
          seconds
        );
        const meta = timelineRef.current.getMeta();
        scrubIndexRef.current = meta.currentIndex;
        restoreSimSnapshot(simRef.current, lastSnap);
        forkReportRef.current = null;
        selectedForkIdRef.current = null;
        setTimeTravelFrozen(true);
        syncPhase('paused');
        rebuildGhostFuturesRef.current?.();
        wakeRenderLoopRef.current?.();
        return {
          meta,
          packet: buildAiGroundTruthPacket(simRef.current, null),
        };
      },
      enterTimeTravel: () => {
        const rec = timelineRef.current;
        if (rec.getMeta().frameCount < 10) {
          const lastSnap = rec.seedWithLiveBurst(
            simRef.current.genome,
            activePolicyRef.current,
            ageTierRef.current,
            5.0
          );
          restoreSimSnapshot(simRef.current, lastSnap);
        }
        const meta = rec.getMeta();
        scrubIndexRef.current = meta.currentIndex;
        setTimeTravelFrozen(true);
        syncPhase('paused');
        wakeRenderLoopRef.current?.();
        return {
          meta,
          packet: buildAiGroundTruthPacket(simRef.current, forkReportRef.current),
        };
      },
      scrubToFrame: (index: number) => {
        const snap = timelineRef.current.getFrame(index);
        if (!snap) return null;
        const meta = timelineRef.current.getMeta(index);
        scrubIndexRef.current = meta.currentIndex;
        restoreSimSnapshot(simRef.current, snap);
        setTimeTravelFrozen(true);
        if (simRef.current.phase !== 'paused') {
          syncPhase('paused');
        }
        setScores({
          home: snap.stats.homeScore,
          away: snap.stats.awayScore,
        });
        setTeamworkIQ(snap.teamworkIQ);
        wakeRenderLoopRef.current?.();
        return {
          meta,
          packet: buildAiGroundTruthPacket(simRef.current, forkReportRef.current),
        };
      },
      forkFuturesAtCurrentFrame: () => {
        const rec = timelineRef.current;
        let snap = rec.getFrame(scrubIndexRef.current);
        if (!snap) {
          snap = rec.seedWithLiveBurst(
            simRef.current.genome,
            activePolicyRef.current,
            ageTierRef.current,
            5.0
          );
          const meta = rec.getMeta();
          scrubIndexRef.current = meta.currentIndex;
          restoreSimSnapshot(simRef.current, snap);
        }
        setTimeTravelFrozen(true);
        if (simRef.current.phase !== 'paused') {
          syncPhase('paused');
        }
        const report = forkParallelFutures(
          snap,
          scrubIndexRef.current,
          simRef.current.genome,
          activePolicyRef.current,
          ageTierRef.current,
          3.0
        );
        forkReportRef.current = report;
        selectedForkIdRef.current = report.recommendedId;
        rebuildGhostFuturesRef.current?.();
        wakeRenderLoopRef.current?.();
        return {
          report,
          packet: buildAiGroundTruthPacket(simRef.current, report),
        };
      },
      selectForkBranch: (branchId: string | null) => {
        selectedForkIdRef.current = branchId;
        rebuildGhostFuturesRef.current?.();
        wakeRenderLoopRef.current?.();
      },
      clearForkPreview: () => {
        forkReportRef.current = null;
        selectedForkIdRef.current = null;
        rebuildGhostFuturesRef.current?.();
        wakeRenderLoopRef.current?.();
      },
      resumeFromCurrentFrame: () => {
        setTimeTravelFrozen(false);
        forkReportRef.current = null;
        selectedForkIdRef.current = null;
        rebuildGhostFuturesRef.current?.();
        syncPhase('playing');
      },
      getGroundTruthPacket: () =>
        buildAiGroundTruthPacket(simRef.current, forkReportRef.current),
    }),
    [startMatch, restartMatch, syncPhase]
  );

  // Mirror body dataset.state on mount & handle ?autostart=1
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      simRef.current.phase = 'playing';
      document.body.dataset.state = 'playing';
      setPhase('playing');
    } else {
      document.body.dataset.state = simRef.current.phase;
    }
    return () => {
      delete document.body.dataset.state;
    };
  }, []);

  // Rebuild sim & 3D arena whenever genome or customHeroGenome changes
  const prevGenomeKeyRef = useRef<string>('');
  useEffect(() => {
    const structKey = JSON.stringify({
      id: genome.id,
      arena: genome.arena,
      chassis: genome.actor.chassis,
      ballKind: genome.ball.kind,
      ballR: genome.ball.radius,
      mode: genome.rules.mode,
      teamSize: genome.rules.teamSize,
      keepers: genome.rules.includeKeepers,
      props: genome.props,
      home: genome.homeTeam,
      away: genome.awayTeam,
      hero:
        customHeroScope !== 'off'
          ? `${importedGlb?.id ?? customHeroGenome?.id ?? 'none'}_${customHeroScope}`
          : 'off',
      world: transferredWorld ? `${transferredWorld.id}_${transferredWorld.terrain.seed}` : 'none',
    });

    if (prevGenomeKeyRef.current === structKey) {
      // Live physics slider tweak! Update live sim genome seamlessly without resetting match!
      simRef.current.genome = genome;
      wakeRenderLoopRef.current?.();
      return;
    }

    prevGenomeKeyRef.current = structKey;
    const keepPhase =
      simRef.current.phase === 'playing' ? 'playing' : 'title';
    const fresh = createPhysicsSimState(genome, keepPhase);
    fresh.aiDemoMode = aiDemoRef.current;
    fresh.activePolicy = activePolicyRef.current;
    fresh.ageTierId = ageTierRef.current;
    fresh.coachTip = AGE_COACHING_TIERS[ageTierRef.current].coachPrompts.welcome;
    fresh.coachTipTimer = 4.5;
    simRef.current = fresh;
    timelineRef.current.clear();
    forkReportRef.current = null;
    selectedForkIdRef.current = null;
    setTimeTravelFrozen(false);
    setScores({ home: 0, away: 0 });
    setTeamworkIQ(0);
    setCoachTip(fresh.coachTip);
    setBannerText('');
    setFinalStats(null);
    rebuildSceneRef.current?.(genome);
    rebuildPlaybookRef.current?.();
    rebuildGhostFuturesRef.current?.();
    syncPhase(keepPhase);
  }, [genome, customHeroGenome, importedGlb, customHeroScope, transferredWorld, syncPhase]);

  // Refresh 3D HBHL Playbook overlay & coach welcome cue when Academy settings change
  useEffect(() => {
    const welcome = AGE_COACHING_TIERS[ageTierId].coachPrompts.welcome;
    simRef.current.ageTierId = ageTierId;
    simRef.current.coachTip = welcome;
    simRef.current.coachTipTimer = 4.5;
    setCoachTip(welcome);
    rebuildPlaybookRef.current?.();
    wakeRenderLoopRef.current?.();
  }, [ageTierId, activePlay, showPlaybookOverlay, mirrorPlayY]);

  // Clear held movement keys whenever shortcut mode changes so characters do not stay stuck moving
  useEffect(() => {
    keysRef.current.clear();
  }, [shortcutMode]);

  // Unified keyboard & focus-loss hygiene
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (
        isEditableTarget(e.target) ||
        isEditableTarget(document.activeElement)
      ) {
        return;
      }
      const code = e.code;

      // Never hijack widget navigation or activation keys when focus is on an interactive control
      const isWidgetNavOrActivateKey =
        code === 'Space' ||
        code === 'Enter' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'Home' ||
        code === 'End' ||
        code === 'PageUp' ||
        code === 'PageDown';
      if (
        isWidgetNavOrActivateKey &&
        (isInteractiveControlTarget(e.target) ||
          isInteractiveControlTarget(document.activeElement))
      ) {
        return;
      }

      if (simRef.current.phase === 'title') {
        if (code === 'Enter' || code === 'Space') {
          e.preventDefault();
          startMatch();
          return;
        }
      }

      const mode = shortcutModeRef.current;

      if (code === 'Escape' || matchesShortcutKey(e, 'p', mode)) {
        if (simRef.current.phase === 'playing') {
          e.preventDefault();
          syncPhase('paused');
          return;
        } else if (simRef.current.phase === 'paused') {
          e.preventDefault();
          syncPhase('playing');
          return;
        }
      }

      if (matchesShortcutKey(e, 'm', mode)) {
        const nextMuted = !audioRef.current.isMuted();
        audioRef.current.setMuted(nextMuted);
        setMuted(nextMuted);
        return;
      }

      if (matchesShortcutKey(e, 't', mode)) {
        e.preventDefault();
        onRequestTimeTravelRef.current?.();
        return;
      }

      if (matchesShortcutKey(e, 'r', mode) && simRef.current.phase !== 'title') {
        restartMatch();
        return;
      }

      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        e.preventDefault();
      }

      const control = resolvePhysicsViewportControlKeyDown(
        e,
        mode,
        document.activeElement
      );
      if (control.ram) ramQueuedRef.current = true;
      if (control.switchPlayer) switchQueuedRef.current = true;
      if (control.pass) passQueuedRef.current = true;
      if (control.holdCode) {
        keysRef.current.add(control.holdCode);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && keysRef.current.has('Space')) {
        actionReleasedRef.current = true;
      }
      keysRef.current.delete(e.code);
    };

    const clearInputs = () => {
      keysRef.current.clear();
      mouseActionHeldRef.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearInputs);
    document.addEventListener('visibilitychange', clearInputs);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearInputs);
      document.removeEventListener('visibilitychange', clearInputs);
    };
  }, [startMatch, restartMatch, syncPhase]);

  // Mount Three.js WebGLRenderer & Scene ONCE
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
    renderer.setSize(container.clientWidth || 1280, container.clientHeight || 720);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      46,
      (container.clientWidth || 1280) / Math.max(1, container.clientHeight || 720),
      0.2,
      260
    );
    (
      renderer.domElement as HTMLCanvasElement & {
        __loomCapturePng?: () => string;
      }
    ).__loomCapturePng = () => {
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/png');
    };

    // 3-Point Warm/Cool Arena Lighting Rig
    const hemiLight = new THREE.HemisphereLight('#dbeafe', '#1e293b', 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff7ed', 1.65);
    keyLight.position.set(16, 36, 22);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -36;
    keyLight.shadow.camera.right = 36;
    keyLight.shadow.camera.top = 26;
    keyLight.shadow.camera.bottom = -26;
    keyLight.shadow.camera.near = 6;
    keyLight.shadow.camera.far = 90;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#93c5fd', 0.65);
    rimLight.position.set(-24, 22, -26);
    scene.add(rimLight);

    // Dynamic Scene Containers
    const arenaRoot = new THREE.Group();
    const actorsRoot = new THREE.Group();
    const propsDynRoot = new THREE.Group();
    const vectorsRoot = new THREE.Group();
    const coachRoot = new THREE.Group();
    const playbookRoot = new THREE.Group();
    const ghostFuturesRoot = new THREE.Group();
    scene.add(
      arenaRoot,
      actorsRoot,
      propsDynRoot,
      vectorsRoot,
      coachRoot,
      playbookRoot,
      ghostFuturesRoot
    );

    // Age-Based Coaching 3D Visual Aids (Glowing Pass Lane + Teammate Target Ring + Triangle Spacing Ring)
    const passLaneMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.03, 0.22),
      new THREE.MeshBasicMaterial({
        color: '#34d399',
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      })
    );
    passLaneMesh.visible = false;
    coachRoot.add(passLaneMesh);

    const passTargetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.24, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: '#34d399',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );
    passTargetRing.visible = false;
    coachRoot.add(passTargetRing);

    const spacingRing = new THREE.Mesh(
      new THREE.RingGeometry(3.35, 3.58, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      })
    );
    spacingRing.visible = false;
    coachRoot.add(spacingRing);

    // Pooled Zero-GC InstancedMesh Particles (ice spray, sparks, goal fireworks)
    const PARTICLE_COUNT = 160;
    const particleGeo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
    const particleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const particleInst = new THREE.InstancedMesh(
      particleGeo,
      particleMat,
      PARTICLE_COUNT
    );
    particleInst.frustumCulled = false;
    scene.add(particleInst);

    const pool: PooledParticle[] = Array.from({ length: PARTICLE_COUNT }, () => ({
      active: false,
      x: 0,
      y: -50,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      maxAge: 0.5,
      size: 1,
      color: new THREE.Color('#ffffff'),
    }));
    let poolCursor = 0;

    // Physics Vector Inspector Helpers (velocity arrows + predicted ball trajectory + impulse rings)
    const trajPoints = new Float32Array(24 * 3);
    const trajGeo = new THREE.BufferGeometry();
    trajGeo.setAttribute('position', new THREE.BufferAttribute(trajPoints, 3));
    const trajLine = new THREE.Line(
      trajGeo,
      new THREE.LineBasicMaterial({ color: '#38bdf8' })
    );
    vectorsRoot.add(trajLine);

    const arrowHelpers: THREE.ArrowHelper[] = [];
    for (let i = 0; i < 12; i++) {
      const arrow = new THREE.ArrowHelper(
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(0, 0.8, 0),
        1,
        i === 0 ? 0x38bdf8 : 0xfbbf24,
        0.55,
        0.35
      );
      arrow.visible = false;
      vectorsRoot.add(arrow);
      arrowHelpers.push(arrow);
    }

    const ringPool: THREE.Mesh[] = [];
    const ringGeo = new THREE.RingGeometry(0.78, 1.0, 24).rotateX(-Math.PI / 2);
    for (let i = 0; i < 12; i++) {
      const rm = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({
          color: '#38bdf8',
          transparent: true,
          opacity: 0.7,
          depthWrite: false,
        })
      );
      rm.visible = false;
      scene.add(rm);
      ringPool.push(rm);
    }

    let actorVisuals = new Map<string, BuiltActorVisual>();
    let ballVisual: THREE.Group | null = null;
    let ballShadow: THREE.Mesh | null = null;
    let crateMeshes = new Map<string, THREE.Mesh>();
    let coreMeshes = new Map<string, THREE.Group>();
    let gateMeshes: THREE.Group[] = [];
    let spinnerMeshes = new Map<string, THREE.Group>();
    let goalLightHome: THREE.Mesh | null = null;
    let goalLightAway: THREE.Mesh | null = null;
    let currentSurfaceTex: THREE.CanvasTexture | null = null;

    const clearGroup = (grp: THREE.Group) => {
      while (grp.children.length > 0) {
        grp.remove(grp.children[0]);
      }
    };

    const rebuildScene = (g: PhysicsGameGenome) => {
      clearGroup(arenaRoot);
      clearGroup(actorsRoot);
      clearGroup(propsDynRoot);
      if (currentSurfaceTex) {
        currentSurfaceTex.dispose();
        currentSurfaceTex = null;
      }

      const mountedWorld = transferredWorldRef.current;
      if (mountedWorld) {
        const atmo = computeTransferredWorldAtmosphere(mountedWorld);
        scene.background = new THREE.Color(atmo.skyColor);
        scene.fog = new THREE.FogExp2(atmo.skyColor, atmo.fogDensity);
        keyLight.intensity = atmo.sunIntensity;
      } else {
        scene.background = new THREE.Color(g.arena.skyColor);
        scene.fog = new THREE.FogExp2(g.arena.skyColor, 0.0085);
        keyLight.intensity = 1.65;
      }

      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      currentSurfaceTex = createSurfaceTexture(g, maxAniso);
      const built = buildArenaGroup(g, currentSurfaceTex, Boolean(mountedWorld));
      arenaRoot.add(built.root);
      goalLightHome = built.goalLightHome;
      goalLightAway = built.goalLightAway;
      spinnerMeshes = built.spinnerMeshes;

      // Embed real 3D Cinema World terrain, water/lava, landmarks, and flora around the arena!
      if (mountedWorld) {
        const compiledWorld = compileWorldScene(mountedWorld);
        const worldBackdrop = buildTransferredWorldBackdrop(
          mountedWorld,
          compiledWorld,
          g.arena.length,
          g.arena.width
        );
        arenaRoot.add(worldBackdrop);
      }

      // Build Actor Visuals (with optional Sculpted 3D Asset mounted on Player or full Home Team!)
      actorVisuals = new Map();
      const scope = customHeroScopeRef.current;
      for (const a of simRef.current.actors) {
        const team = a.team === 'home' ? g.homeTeam : g.awayTeam;
        const useHero =
          Boolean(importedGlbRef.current || customHeroRef.current) &&
          ((scope === 'player' && a.isPlayer) ||
            (scope === 'team' && a.team === 'home' && a.role !== 'keeper'));
        const vis = buildActorVisual(
          g.actor.chassis,
          team,
          a.role,
          a.isPlayer,
          customHeroRef.current,
          useHero,
          importedGlbRef.current
        );
        vis.root.position.set(a.x, a.y, a.z);
        vis.root.rotation.y = -a.heading;
        actorsRoot.add(vis.root);
        actorVisuals.set(a.id, vis);
      }

      // Build Ball / Puck Visual
      ballVisual = null;
      ballShadow = null;
      if (simRef.current.ball.active) {
        ballVisual = buildBallVisual(g);
        ballVisual.position.set(
          simRef.current.ball.x,
          simRef.current.ball.y,
          simRef.current.ball.z
        );
        propsDynRoot.add(ballVisual);

        ballShadow = new THREE.Mesh(
          new THREE.CircleGeometry(g.ball.radius * 1.15, 16).rotateX(-Math.PI / 2),
          new THREE.MeshBasicMaterial({
            color: '#020617',
            transparent: true,
            opacity: 0.38,
            depthWrite: false,
          })
        );
        ballShadow.position.y = 0.02;
        propsDynRoot.add(ballShadow);
      }

      // Build Pushable Crates
      crateMeshes = new Map();
      const crateMat = new THREE.MeshStandardMaterial({
        color: '#b45309',
        roughness: 0.68,
        metalness: 0.18,
      });
      for (const cr of simRef.current.crates) {
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(cr.radius * 1.6, cr.height, cr.radius * 1.6),
          crateMat
        );
        m.position.set(cr.x, cr.y, cr.z);
        propsDynRoot.add(m);
        crateMeshes.set(cr.id, m);
      }

      // Build Collectible Energy Cores
      coreMeshes = new Map();
      for (const co of simRef.current.cores) {
        const cg = new THREE.Group();
        const crystal = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.62, 0),
          new THREE.MeshStandardMaterial({
            color: g.arena.accentColor,
            emissive: g.arena.accentColor,
            emissiveIntensity: 0.85,
            roughness: 0.15,
            metalness: 0.4,
          })
        );
        const halo = new THREE.Mesh(
          new THREE.TorusGeometry(0.85, 0.06, 8, 20).rotateX(Math.PI / 2),
          new THREE.MeshBasicMaterial({ color: g.arena.accentColor })
        );
        cg.add(crystal, halo);
        cg.position.set(co.x, co.y, co.z);
        propsDynRoot.add(cg);
        coreMeshes.set(co.id, cg);
      }

      // Build Checkpoint Racing Gates
      gateMeshes = [];
      for (const gate of simRef.current.checkpoints) {
        const gg = new THREE.Group();
        gg.position.set(gate.x, 0, gate.z);
        gg.rotation.y = -gate.angle;
        const pylonMat = new THREE.MeshStandardMaterial({
          color: g.arena.accentColor,
          emissive: g.arena.accentColor,
          emissiveIntensity: 0.45,
          roughness: 0.3,
        });
        const leftPylon = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 4.2, 10), pylonMat);
        leftPylon.position.set(0, 2.1, -gate.width * 0.5);
        const rightPylon = leftPylon.clone();
        rightPylon.position.z = gate.width * 0.5;
        const arch = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, gate.width + 0.5), pylonMat);
        arch.position.set(0, 4.2, 0);
        gg.add(leftPylon, rightPylon, arch);
        propsDynRoot.add(gg);
        gateMeshes.push(gg);
      }

      // Set initial overview camera position immediately
      camera.position.set(0, 24, g.arena.width * 1.15);
      camera.lookAt(0, 0, 0);
    };

    const rebuildPlaybookOverlay = () => {
      clearGroup(playbookRoot);
      const g = simRef.current.genome;
      if (!showPlaybookRef.current || g.rules.mode !== 'goals') return;

      const play = mirrorPlayRef.current
        ? mirrorHbhlPlayY(activePlayRef.current)
        : activePlayRef.current;

      const colorByKind = {
        Skate: '#38bdf8',
        Carry: '#60a5fa',
        Pass: '#34d399',
        Shot: '#fb7185',
      } as const;

      const coneGeo = new THREE.ConeGeometry(0.32, 0.72, 8).rotateZ(-Math.PI / 2);
      const dotGeo = new THREE.CircleGeometry(0.24, 12).rotateX(-Math.PI / 2);

      for (const mv of play.moves) {
        if (mv.path.length < 2) continue;
        const hex = colorByKind[mv.kind] ?? '#38bdf8';
        const mat = new THREE.MeshBasicMaterial({
          color: hex,
          transparent: true,
          opacity: mv.kind === 'Shot' ? 0.9 : 0.72,
          depthWrite: false,
        });

        for (let i = 0; i < mv.path.length - 1; i++) {
          const [x1, z1] = hbhlFeetToArenaMeters(
            mv.path[i][0],
            mv.path[i][1],
            g.arena.length,
            g.arena.width
          );
          const [x2, z2] = hbhlFeetToArenaMeters(
            mv.path[i + 1][0],
            mv.path[i + 1][1],
            g.arena.length,
            g.arena.width
          );
          const dx = x2 - x1;
          const dz = z2 - z1;
          const segLen = Math.hypot(dx, dz);
          if (segLen < 0.25) continue;

          const angle = Math.atan2(dz, dx);
          if (mv.kind === 'Pass') {
            // Dashed pass ribbon so kids immediately distinguish passes from skating paths
            const dashes = Math.max(2, Math.floor(segLen / 1.1));
            for (let d = 0; d < dashes; d++) {
              const t0 = (d + 0.15) / dashes;
              const t1 = (d + 0.72) / dashes;
              const mx = x1 + dx * ((t0 + t1) * 0.5);
              const mz = z1 + dz * ((t0 + t1) * 0.5);
              const dashLen = segLen * (t1 - t0);
              const dash = new THREE.Mesh(
                new THREE.BoxGeometry(dashLen, 0.028, 0.15),
                mat
              );
              dash.position.set(mx, 0.09, mz);
              dash.rotation.y = -angle;
              playbookRoot.add(dash);
            }
          } else {
            const ribbon = new THREE.Mesh(
              new THREE.BoxGeometry(segLen, 0.028, mv.kind === 'Shot' ? 0.2 : 0.15),
              mat
            );
            ribbon.position.set((x1 + x2) * 0.5, 0.085, (z1 + z2) * 0.5);
            ribbon.rotation.y = -angle;
            playbookRoot.add(ribbon);
          }

          if (i === 0) {
            const startDot = new THREE.Mesh(dotGeo, mat);
            startDot.position.set(x1, 0.092, z1);
            playbookRoot.add(startDot);
          }

          if (i === mv.path.length - 2) {
            const tip = new THREE.Mesh(coneGeo, mat);
            tip.position.set(x2, 0.12, z2);
            tip.rotation.y = -angle;
            playbookRoot.add(tip);
          }
        }
      }
    };

    const rebuildGhostFuturesOverlay = () => {
      clearGroup(ghostFuturesRoot);
      const report = forkReportRef.current;
      if (!report || report.branches.length === 0) return;

      const selectedId = selectedForkIdRef.current ?? report.recommendedId;
      const tipSphereGeo = new THREE.SphereGeometry(0.26, 12, 10);
      const smallDotGeo = new THREE.SphereGeometry(0.14, 8, 8);

      for (const branch of report.branches) {
        if (branch.ballPath.length < 2) continue;
        const isSelected = branch.id === selectedId;
        const pts = branch.ballPath.map(
          (p) => new THREE.Vector3(p.x, Math.max(0.15, p.y), p.z)
        );

        if (isSelected && pts.length >= 3) {
          // Crisp elevated 3D glowing tube ribbon for the selected / winning future branch
          const curve = new THREE.CatmullRomCurve3(pts);
          const tubeGeo = new THREE.TubeGeometry(curve, 48, 0.085, 8, false);
          const tubeMat = new THREE.MeshBasicMaterial({
            color: branch.color,
            transparent: true,
            opacity: 0.94,
            depthWrite: false,
          });
          ghostFuturesRoot.add(new THREE.Mesh(tubeGeo, tubeMat));

          const endPt = pts[pts.length - 1];
          const beacon = new THREE.Mesh(
            tipSphereGeo,
            new THREE.MeshBasicMaterial({
              color: branch.color,
              transparent: true,
              opacity: 0.96,
            })
          );
          beacon.position.copy(endPt);
          ghostFuturesRoot.add(beacon);

          const beaconRing = new THREE.Mesh(
            new THREE.RingGeometry(0.45, 0.65, 24).rotateX(-Math.PI / 2),
            new THREE.MeshBasicMaterial({
              color: branch.color,
              transparent: true,
              opacity: 0.85,
              depthWrite: false,
            })
          );
          beaconRing.position.set(endPt.x, 0.12, endPt.z);
          ghostFuturesRoot.add(beaconRing);
        } else {
          // Translucent comparison arc + terminal marker for the other 11 parallel futures
          const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
          const lineMat = new THREE.LineBasicMaterial({
            color: branch.color,
            transparent: true,
            opacity: 0.48,
          });
          ghostFuturesRoot.add(new THREE.Line(lineGeo, lineMat));

          const endPt = pts[pts.length - 1];
          const endDot = new THREE.Mesh(
            smallDotGeo,
            new THREE.MeshBasicMaterial({
              color: branch.color,
              transparent: true,
              opacity: 0.62,
            })
          );
          endDot.position.copy(endPt);
          ghostFuturesRoot.add(endDot);
        }
      }
    };

    rebuildSceneRef.current = rebuildScene;
    rebuildPlaybookRef.current = rebuildPlaybookOverlay;
    rebuildGhostFuturesRef.current = rebuildGhostFuturesOverlay;
    rebuildScene(simRef.current.genome);
    rebuildPlaybookOverlay();
    rebuildGhostFuturesOverlay();
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // GLB Exporter
    exportSceneRef.current = async (filename: string) => {
      await downloadViewportGlb([arenaRoot, actorsRoot], filename);
    };

    // ResizeObserver for crisp viewport fitting
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, entry.contentRect.width);
        const h = Math.max(1, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
      wakeRenderLoop();
    });
    ro.observe(container);

    // Mouse left/right action controls on canvas during active gameplay
    const onPointerDown = (e: PointerEvent) => {
      if (simRef.current.phase !== 'playing') return;
      audioRef.current.unlock();
      if (e.button === 0) mouseActionHeldRef.current = true;
      if (e.button === 2) ramQueuedRef.current = true;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 0 && mouseActionHeldRef.current) {
        mouseActionHeldRef.current = false;
        actionReleasedRef.current = true;
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      if (simRef.current.phase === 'playing') e.preventDefault();
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);

    // Frame Loop with Software-WebGL afterDraw() Pacing
    let frameId = 0;
    let disposed = false;
    let loopActive = false;
    let lastTime = performance.now();
    let titleOrbitAngle = 0.25;
    let lastHomeScore = -1;
    let lastAwayScore = -1;
    let lastTeamworkIQ = -1;
    let lastCoachTip = '';
    let lastCoachTipAnnouncedAt = 0;
    const COACH_TIP_ANNOUNCE_MIN_INTERVAL_MS = 1000;
    let lastBanner = '';

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function readPlayerInput(): PlayerInputState {
      const k = keysRef.current;
      let moveX = 0;
      let moveZ = 0;
      if (k.has('KeyD') || k.has('ArrowRight')) moveX += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) moveX -= 1;
      if (k.has('KeyS') || k.has('ArrowDown')) moveZ += 1;
      if (k.has('KeyW') || k.has('ArrowUp')) moveZ -= 1;

      const input: PlayerInputState = {
        moveX,
        moveZ,
        sprint: k.has('ShiftLeft') || k.has('ShiftRight'),
        actionHeld: k.has('Space') || mouseActionHeldRef.current,
        actionJustReleased: actionReleasedRef.current,
        ramPressed: ramQueuedRef.current,
        switchPressed: switchQueuedRef.current,
        passPressed: passQueuedRef.current,
      };
      actionReleasedRef.current = false;
      ramQueuedRef.current = false;
      switchQueuedRef.current = false;
      passQueuedRef.current = false;
      return input;
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const rawDt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const sim = simRef.current;
      const prevPhase = sim.phase;

      if (sim.phase === 'playing') {
        const input = readPlayerInput();
        stepPhysicsSim(sim, rawDt, input, timeScaleRef.current);
        timelineRef.current.recordTick(sim, 2);
        audioRef.current.playEvents(sim.sounds);

        if ((sim.phase as string) === 'gameover') {
          syncPhase('gameover');
        }
      }

      // Spawn pooled particles from physics bursts
      for (const b of sim.bursts) {
        for (let i = 0; i < b.count; i++) {
          const p = pool[poolCursor];
          poolCursor = (poolCursor + 1) % PARTICLE_COUNT;
          p.active = true;
          p.x = b.x;
          p.y = b.y;
          p.z = b.z;
          const ang = Math.random() * Math.PI * 2;
          const spd = b.speed * (0.4 + Math.random() * 0.8);
          p.vx = b.vx + Math.cos(ang) * spd;
          p.vy = b.vy + Math.random() * spd * 0.65;
          p.vz = b.vz + Math.sin(ang) * spd;
          p.age = 0;
          p.maxAge = 0.25 + Math.random() * 0.35;
          p.size = 0.65 + Math.random() * 0.7;
          p.color.set(b.color);
        }
      }

      // Update pooled particles in-place
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const p = pool[i];
        if (p.active) {
          p.age += rawDt;
          if (p.age >= p.maxAge) {
            p.active = false;
            _dummy.position.set(0, -100, 0);
            _dummy.scale.setScalar(0.001);
          } else {
            p.vy -= sim.genome.physics.gravity * 0.8 * rawDt;
            p.x += p.vx * rawDt;
            p.y = Math.max(0.05, p.y + p.vy * rawDt);
            p.z += p.vz * rawDt;
            const life = 1 - p.age / p.maxAge;
            _dummy.position.set(p.x, p.y, p.z);
            _dummy.scale.setScalar(p.size * life);
          }
        } else {
          _dummy.position.set(0, -100, 0);
          _dummy.scale.setScalar(0.001);
        }
        _dummy.updateMatrix();
        particleInst.setMatrixAt(i, _dummy.matrix);
        particleInst.setColorAt(i, p.color);
      }
      particleInst.instanceMatrix.needsUpdate = true;
      if (particleInst.instanceColor) particleInst.instanceColor.needsUpdate = true;

      // Sync Actors to 3D Meshes
      let playerActor = sim.actors[0];
      for (const a of sim.actors) {
        if (a.isPlayer) playerActor = a;
        const vis = actorVisuals.get(a.id);
        if (!vis) continue;
        vis.root.position.set(a.x, a.y, a.z);
        vis.bodyGroup.rotation.y = -a.heading;
        vis.bodyGroup.rotation.x = a.bankAngle;
        // Stride bob synced to distance
        const bob = Math.abs(Math.sin(a.stridePhase)) * 0.06;
        vis.bodyGroup.position.y = bob;

        // Stick windup & follow-through swing animation
        if (vis.stickPivot) {
          const swingRot =
            a.actionSwing > 0
              ? Math.sin(a.actionSwing * Math.PI) * 1.15
              : -a.charge * 0.72;
          vis.stickPivot.rotation.z = swingRot;
        }

        // Hit flash emissive feedback
        if (a.hitFlash > 0.05) {
          vis.hitMat.emissive.setHex(0xffffff);
          vis.hitMat.emissiveIntensity = a.hitFlash * 0.85;
        } else {
          vis.hitMat.emissiveIntensity = 0;
        }

        const ringMat = vis.playerRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity = a.isPlayer && !sim.aiDemoMode ? 0.85 : 0;
        vis.shadowDisc.position.y = Math.max(0.018, -a.y + 0.018);
        vis.shadowDisc.visible = !a.fallen && a.y > -0.5;
      }

      // Sync Ball / Puck
      if (ballVisual && sim.ball.active) {
        ballVisual.position.set(sim.ball.x, sim.ball.y, sim.ball.z);
        ballVisual.rotation.y += sim.ball.spinY * rawDt;
        if (sim.genome.ball.kind === 'ball') {
          ballVisual.rotation.z -= sim.ball.vx * rawDt * 0.8;
          ballVisual.rotation.x += sim.ball.vz * rawDt * 0.8;
        }
        if (ballShadow) {
          ballShadow.position.set(sim.ball.x, 0.02, sim.ball.z);
          const s = Math.max(0.4, 1 - sim.ball.y * 0.12);
          ballShadow.scale.setScalar(s);
        }
      }

      // Sync Spinners, Crates, Cores, Goal Lights
      for (const [id, mesh] of spinnerMeshes.entries()) {
        const ang = sim.spinnerAngles[id] ?? 0;
        mesh.rotation.y = -ang;
      }
      for (const cr of sim.crates) {
        const m = crateMeshes.get(cr.id);
        if (m) m.position.set(cr.x, cr.y, cr.z);
      }
      for (const co of sim.cores) {
        const m = coreMeshes.get(co.id);
        if (m) {
          m.visible = co.active;
          m.position.set(co.x, 0.85 + Math.sin(co.pulsePhase) * 0.22, co.z);
          m.rotation.y = co.pulsePhase * 0.7;
        }
      }
      if (goalLightHome) {
        const mat = goalLightHome.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity =
          sim.goalLightTimer > 0 && sim.goalLightSide === 'home'
            ? 2.2 + Math.sin(now * 0.03) * 1.2
            : 0.15;
      }
      if (goalLightAway) {
        const mat = goalLightAway.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity =
          sim.goalLightTimer > 0 && sim.goalLightSide === 'away'
            ? 2.2 + Math.sin(now * 0.03) * 1.2
            : 0.15;
      }

      // Sync Impulse Rings
      for (let i = 0; i < ringPool.length; i++) {
        const rm = ringPool[i];
        const ring = sim.impulseRings[i];
        if (ring) {
          const t = ring.age / ring.maxAge;
          rm.visible = true;
          rm.position.set(ring.x, ring.y, ring.z);
          rm.scale.setScalar(0.3 + t * ring.maxRadius);
          const mat = rm.material as THREE.MeshBasicMaterial;
          mat.color.set(ring.color);
          mat.opacity = (1 - t) * 0.85;
        } else {
          rm.visible = false;
        }
      }

      // Sync 3D Physics Force Vector Inspector
      vectorsRoot.visible = showVectorsRef.current;
      if (showVectorsRef.current) {
        let aIdx = 0;
        for (const a of sim.actors) {
          if (aIdx >= arrowHelpers.length) break;
          const arrow = arrowHelpers[aIdx++];
          const spd = Math.hypot(a.vx, a.vz);
          if (spd > 0.4 && !a.fallen) {
            arrow.visible = true;
            arrow.position.set(a.x, a.y + 1.05, a.z);
            _v1.set(a.vx / spd, 0, a.vz / spd);
            arrow.setDirection(_v1);
            arrow.setLength(Math.min(5.5, 0.7 + spd * 0.22), 0.55, 0.32);
            arrow.setColor(
              _color.set(a.isPlayer ? '#38bdf8' : a.team === 'home' ? '#60a5fa' : '#f97316')
            );
          } else {
            arrow.visible = false;
          }
        }
        for (let k = aIdx; k < arrowHelpers.length; k++) {
          arrowHelpers[k].visible = false;
        }

        // Predicted Ball Trajectory Curve
        trajLine.visible = sim.ball.active;
        if (sim.ball.active) {
          let px = sim.ball.x;
          let py = sim.ball.y;
          let pz = sim.ball.z;
          let vx = sim.ball.vx;
          let vy = sim.ball.vy;
          let vz = sim.ball.vz;
          const posArr = trajGeo.attributes.position as THREE.BufferAttribute;
          for (let i = 0; i < 24; i++) {
            posArr.setXYZ(i, px, Math.max(0.12, py), pz);
            vy -= sim.genome.physics.gravity * 0.04;
            px += vx * 0.04;
            py += vy * 0.04;
            pz += vz * 0.04;
            if (py < 0.12) {
              py = 0.12;
              vy = -vy * sim.genome.physics.objectRestitution;
            }
          }
          posArr.needsUpdate = true;
        }
      }

      // Sync Age-Based 3D Coaching Overlays (Open-Teammate Pass Lane + Triangle Spacing Ring)
      const tierCfg = AGE_COACHING_TIERS[ageTierRef.current] ?? AGE_COACHING_TIERS.u11;
      const isGoalMode = sim.genome.rules.mode === 'goals' && sim.ball.active;
      if (isGoalMode && playerActor && !playerActor.fallen && !sim.aiDemoMode) {
        spacingRing.visible = tierCfg.showSpacingRing;
        if (tierCfg.showSpacingRing) {
          spacingRing.position.set(playerActor.x, 0.06, playerActor.z);
        }

        const openMate = tierCfg.showPassLanes
          ? findBestPassTarget(sim, playerActor)
          : null;
        if (openMate) {
          const dx = openMate.x - playerActor.x;
          const dz = openMate.z - playerActor.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 1.2) {
            passLaneMesh.visible = true;
            passLaneMesh.position.set(
              (playerActor.x + openMate.x) * 0.5,
              0.075,
              (playerActor.z + openMate.z) * 0.5
            );
            passLaneMesh.scale.set(dist, 1, 1);
            passLaneMesh.rotation.y = -Math.atan2(dz, dx);

            passTargetRing.visible = true;
            passTargetRing.position.set(openMate.x, 0.075, openMate.z);
          } else {
            passLaneMesh.visible = false;
            passTargetRing.visible = false;
          }
        } else {
          passLaneMesh.visible = false;
          passTargetRing.visible = false;
        }
      } else {
        spacingRing.visible = false;
        passLaneMesh.visible = false;
        passTargetRing.visible = false;
      }

      // Camera Rig (Live Title Orbit vs Broadcast / Follow / Overhead + Trauma Shake)
      const camLambda = 1 - Math.exp(-5.5 * Math.max(rawDt, 0.016));
      const g = sim.genome;
      if (sim.phase === 'title') {
        if (!isSoftwareGl) titleOrbitAngle += rawDt * 0.22;
        const rad = Math.max(g.arena.length, g.arena.width) * 0.68;
        _v1.set(
          Math.sin(titleOrbitAngle) * rad * 0.55,
          21.5,
          Math.cos(titleOrbitAngle) * rad * 0.85
        );
        _v2.set(0, 0.5, 0);
        camera.position.lerp(_v1, isSoftwareGl ? 1 : camLambda);
        camera.lookAt(_v2);
      } else {
        const focusX = sim.ball.active
          ? sim.ball.x * 0.62 + (playerActor?.x ?? 0) * 0.38
          : (playerActor?.x ?? 0);
        const focusZ = sim.ball.active
          ? sim.ball.z * 0.62 + (playerActor?.z ?? 0) * 0.38
          : (playerActor?.z ?? 0);

        const mode = cameraModeRef.current;
        if (mode === 'follow' && playerActor) {
          const backX = -Math.cos(playerActor.heading) * 12.5;
          const backZ = -Math.sin(playerActor.heading) * 12.5;
          _v1.set(playerActor.x + backX, 8.2, playerActor.z + backZ);
          _v2.set(playerActor.x + Math.cos(playerActor.heading) * 4, 1.0, playerActor.z + Math.sin(playerActor.heading) * 4);
        } else if (mode === 'overhead') {
          _v1.set(focusX * 0.3, Math.max(32, g.arena.length * 0.72), focusZ * 0.3 + 4.5);
          _v2.set(focusX * 0.3, 0, focusZ * 0.3);
        } else {
          // Crisp Broadcast TV Hockey/Stadium Camera
          _v1.set(focusX * 0.55, 22.5, g.arena.width * 0.96 + focusZ * 0.28);
          _v2.set(focusX * 0.72, 0.4, focusZ * 0.42);
        }

        // Trauma shake
        const shake = sim.trauma * sim.trauma * 0.75;
        if (shake > 0.005) {
          _v1.x += (Math.random() - 0.5) * shake;
          _v1.y += (Math.random() - 0.5) * shake;
        }
        camera.position.lerp(_v1, camLambda);
        camera.lookAt(_v2);
      }

      // High-Frequency DOM Ref HUD Updates (0 React re-renders!)
      if (clockElRef.current) {
        clockElRef.current.textContent = formatClock(sim.timeRemaining);
      }
      if (speedElRef.current && playerActor) {
        const spd = sim.ball.active
          ? Math.max(
              Math.hypot(sim.ball.vx, sim.ball.vz),
              Math.hypot(playerActor.vx, playerActor.vz)
            )
          : Math.hypot(playerActor.vx, playerActor.vz);
        speedElRef.current.textContent = `${Math.round(spd * 3.6)}`;
      }
      if (chargeBarRef.current && playerActor) {
        chargeBarRef.current.style.transform = `scaleX(${playerActor.charge.toFixed(3)})`;
      }
      if (staminaBarRef.current && playerActor) {
        staminaBarRef.current.style.transform = `scaleX(${playerActor.stamina.toFixed(3)})`;
      }

      // Discrete React HUD updates only when values actually change
      if (
        sim.stats.homeScore !== lastHomeScore ||
        sim.stats.awayScore !== lastAwayScore
      ) {
        lastHomeScore = sim.stats.homeScore;
        lastAwayScore = sim.stats.awayScore;
        setScores({ home: lastHomeScore, away: lastAwayScore });
      }
      if (sim.teamworkIQ !== lastTeamworkIQ) {
        lastTeamworkIQ = sim.teamworkIQ;
        setTeamworkIQ(lastTeamworkIQ);
      }
      const nextCoachTip = sim.coachTipTimer > 0 ? sim.coachTip : '';
      if (nextCoachTip !== lastCoachTip) {
        const nowMs = performance.now();
        const shouldCommitTip =
          nextCoachTip === '' ||
          lastCoachTip === '' ||
          nowMs - lastCoachTipAnnouncedAt >= COACH_TIP_ANNOUNCE_MIN_INTERVAL_MS;
        if (shouldCommitTip) {
          lastCoachTip = nextCoachTip;
          if (nextCoachTip !== '') {
            lastCoachTipAnnouncedAt = nowMs;
          }
          setCoachTip(nextCoachTip);
        }
      }
      const nextBanner = sim.goalBannerTimer > 0 ? sim.goalBannerText : '';
      if (nextBanner !== lastBanner) {
        lastBanner = nextBanner;
        setBannerText(nextBanner);
      }

      renderer.render(scene, camera);

      // Software WebGL pacing: only spin continuously while playing; render on-demand in static states!
      if (sim.phase === 'playing') {
        if (isSoftwareGl) afterDraw(tick);
        else frameId = requestAnimationFrame(tick);
      } else if (!isSoftwareGl && sim.phase === 'title') {
        frameId = requestAnimationFrame(tick);
      } else {
        loopActive = false;
      }
    }

    function wakeRenderLoop() {
      if (disposed) return;
      lastTime = performance.now();
      if (!loopActive) {
        loopActive = true;
        frameId = requestAnimationFrame(tick);
      }
    }

    wakeRenderLoopRef.current = wakeRenderLoop;
    wakeRenderLoop();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      if (currentSurfaceTex) currentSurfaceTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [syncPhase]);

  const modeBadge =
    genome.rules.mode === 'goals'
      ? 'GOALS'
      : genome.rules.mode === 'knockout'
        ? 'KNOCKOUT'
        : genome.rules.mode === 'collect'
          ? 'CORES'
          : 'GATES';

  const actionLabel =
    genome.ball.kind === 'puck'
      ? 'Slapshot'
      : genome.ball.kind !== 'none'
        ? 'Power Shot'
        : 'Power Slam';

  const wonMatch =
    finalStats && finalStats.homeScore >= finalStats.awayScore;

  return (
    <div className="relative w-full h-full overflow-hidden select-none">
      {/* Isolated WebGL Canvas Container */}
      <div
        ref={mountRef}
        data-testid="physics-engine-canvas"
        className="w-full h-full"
      />

      {/* TITLE OVERLAY (Clean top-center crest + Start Match CTA with zero dock collision and unobstructed 3D arena) */}
      {phase === 'title' && (
        <div className="absolute inset-x-0 top-0 z-10 pointer-events-none flex flex-col items-center pt-4 px-6">
          <div className="flex flex-wrap items-center justify-center gap-4 px-5 py-2.5 rounded-xl bg-[#0d1320]/94 border border-slate-700/90 shadow-xl pointer-events-auto">
            <div className="flex items-center gap-3">
              <svg
                width="34"
                height="34"
                viewBox="0 0 36 36"
                fill="none"
                aria-hidden="true"
              >
                <polygon
                  points="18,2 33,10 33,26 18,34 3,26 3,10"
                  fill="#0f172a"
                  stroke={genome.arena.accentColor}
                  strokeWidth="2.2"
                />
                <circle
                  cx="18"
                  cy="18"
                  r="6"
                  fill={genome.arena.accentColor}
                />
                <path
                  d="M11 18h14M18 11v14"
                  stroke="#0f172a"
                  strokeWidth="2"
                />
              </svg>
              <div className="text-left">
                <h1 className="font-display text-xl font-bold tracking-tight text-white leading-none">
                  {genome.name}
                </h1>
                <p className="mt-1 text-xs text-slate-300 font-mono-tabular">
                  {genome.genre} · {genome.homeTeam.abbr} vs {genome.awayTeam.abbr}
                </p>
              </div>
            </div>

            <button
              type="button"
              data-start="true"
              onClick={startMatch}
              className="min-h-[44px] min-w-[44px] px-6 py-2.5 rounded-lg bg-white text-slate-950 font-display text-sm font-bold tracking-wide hover:bg-sky-100 active:scale-[0.98] transition-all motion-reduce:transition-none motion-reduce:active:scale-100 motion-reduce:scale-100 shadow-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              Start Match
            </button>
          </div>

          <p className="mt-2 px-3 py-1 rounded-md bg-[#0d1320]/82 border border-slate-700/70 text-xs font-mono-tabular text-slate-100 shadow-md">
            WASD Move · F Pass · Hold Space {actionLabel} · Shift Boost · E Check · Q Switch · P Pause
          </p>
        </div>
      )}

      {/* ACTIVE PLAYING HUD (>= 85% unobstructed viewport, solid/rgba surfaces, zero backdrop-blur) */}
      {phase !== 'title' && (
        <div className="absolute inset-0 z-10 pointer-events-none">
          {/* Top-Center Broadcast Scoreboard + Teamwork IQ Badge */}
          <div className="flex flex-col items-center gap-1.5 pt-3">
            <div className="flex items-center gap-4 px-4 py-2 rounded-lg bg-[#0d1320]/92 border border-slate-700/90 text-white shadow-lg">
              <div className="flex items-center gap-2">
                <span
                  className="w-2.5 h-6 rounded-xs"
                  style={{ backgroundColor: genome.homeTeam.primary }}
                />
                <span className="text-xs font-bold tracking-wider text-slate-200">
                  {genome.homeTeam.abbr}
                </span>
                <span
                  data-testid="score-home"
                  className="font-display text-2xl font-bold font-mono-tabular leading-none"
                >
                  {scores.home}
                </span>
              </div>

              <div className="flex flex-col items-center px-3 border-x border-slate-700/80">
                <span className="text-[10px] font-semibold tracking-widest text-sky-400">
                  {modeBadge}
                </span>
                <span
                  ref={clockElRef}
                  className="text-sm font-bold font-mono-tabular leading-tight text-white"
                >
                  {formatClock(genome.rules.matchSeconds)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span
                  data-testid="score-away"
                  className="font-display text-2xl font-bold font-mono-tabular leading-none"
                >
                  {scores.away}
                </span>
                <span className="text-xs font-bold tracking-wider text-slate-200">
                  {genome.awayTeam.abbr}
                </span>
                <span
                  className="w-2.5 h-6 rounded-xs"
                  style={{ backgroundColor: genome.awayTeam.primary }}
                />
              </div>

              {genome.rules.mode === 'goals' && (
                <div className="flex flex-col items-center pl-3 border-l border-slate-700/80">
                  <span className="text-[10px] font-semibold tracking-wider text-emerald-400">
                    TEAMWORK IQ
                  </span>
                  <span
                    data-testid="teamwork-iq"
                    className="text-sm font-bold font-mono-tabular leading-tight text-emerald-200"
                  >
                    {teamworkIQ}
                  </span>
                </div>
              )}
            </div>

            <StatusRegion variant="status" collapseWhenEmpty>
              {coachTip && genome.rules.mode === 'goals' && (
                <div
                  data-testid="coach-tip"
                  className="px-3.5 py-1 rounded-md bg-[#0d1320]/90 border border-emerald-500/45 text-xs font-medium text-emerald-200 shadow-md max-w-xl text-center"
                >
                  {coachTip}
                </div>
              )}
            </StatusRegion>
          </div>

          {/* Top-Right Compact Utility Buttons (Time-Travel, Mute, Pause, Restart) */}
          <div
            role="toolbar"
            aria-label="Simulation viewport controls"
            className="absolute top-3.5 right-5 flex items-center gap-2 pointer-events-auto"
          >
            <button
              type="button"
              onClick={() => {
                onRequestTimeTravelRef.current?.();
              }}
              className="min-h-[44px] min-w-[44px] px-3.5 py-1.5 rounded-lg bg-[#0d1320]/92 border border-sky-500/60 text-sky-200 hover:bg-slate-800 text-xs font-medium flex items-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              title={`Freeze simulation & scrub Time-Travel (${formatShortcutBinding('t', shortcutMode)})`}
            >
              <span>
                Time-Travel
                {shortcutMode !== 'off'
                  ? ` [${formatShortcutBinding('t', shortcutMode)}]`
                  : ''}
              </span>
              <span className="sr-only"> freeze and scrub simulation</span>
            </button>
            <button
              type="button"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              aria-pressed={muted}
              onClick={() => {
                const next = !muted;
                audioRef.current.setMuted(next);
                setMuted(next);
              }}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg bg-[#0d1320]/90 border border-slate-700 text-slate-100 hover:bg-slate-800 flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              title={`Mute / Unmute (${formatShortcutBinding('m', shortcutMode)})`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                {muted ? (
                  <path d="M23 9l-6 6M17 9l6 6" />
                ) : (
                  <path d="M15.5 8.5a5 5 0 010 7M19 5a9 9 0 010 14" />
                )}
              </svg>
            </button>
            <button
              type="button"
              aria-label={phase === 'paused' ? 'Resume match' : 'Pause match'}
              aria-pressed={phase === 'paused'}
              onClick={() => {
                setTimeTravelFrozen(false);
                syncPhase(phase === 'paused' ? 'playing' : 'paused');
              }}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg bg-[#0d1320]/90 border border-slate-700 text-slate-100 hover:bg-slate-800 flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              title={`Pause (${formatShortcutBinding('p', shortcutMode)})`}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Restart match"
              onClick={() => {
                restartMatch();
              }}
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg bg-[#0d1320]/90 border border-slate-700 text-slate-100 hover:bg-slate-800 flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              title={`Restart (${formatShortcutBinding('r', shortcutMode)})`}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          </div>

          {/* Goal / Score Event Banner */}
          <StatusRegion variant="status" collapseWhenEmpty>
            {bannerText && (
              <div className="absolute top-20 inset-x-0 flex justify-center">
                <div className="px-6 py-2.5 rounded-lg bg-[#0d1320]/95 border-2 border-sky-400 text-white font-display text-xl font-bold tracking-wide shadow-2xl">
                  {bannerText}
                </div>
              </div>
            )}
          </StatusRegion>

          {/* Bottom-Left Compact Telemetry Cluster (Speed + Charge + Stamina) */}
          <div className="absolute bottom-4 left-5 flex items-end gap-3 px-3.5 py-2.5 rounded-lg bg-[#0d1320]/90 border border-slate-700/80 text-white">
            <div className="flex flex-col">
              <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                KM/H
              </span>
              <span
                ref={speedElRef}
                className="font-display text-2xl font-bold font-mono-tabular leading-none text-sky-300"
              >
                0
              </span>
            </div>
            <div className="flex flex-col gap-1.5 w-28">
              <div>
                <div className="flex justify-between text-[10px] text-slate-300">
                  <span>{actionLabel}</span>
                  <span>SPC</span>
                </div>
                <div className="h-1.5 w-full bg-slate-800 rounded-xs overflow-hidden mt-0.5">
                  <div
                    ref={chargeBarRef}
                    className="h-full w-full bg-amber-400 origin-left"
                    style={{ transform: 'scaleX(0)' }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-[10px] text-slate-300">
                  <span>Boost</span>
                  <span>SHF</span>
                </div>
                <div className="h-1.5 w-full bg-slate-800 rounded-xs overflow-hidden mt-0.5">
                  <div
                    ref={staminaBarRef}
                    className="h-full w-full bg-sky-400 origin-left"
                    style={{ transform: 'scaleX(1)' }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PAUSE MODAL (hidden while Time-Travel Scrubber is inspecting the unobstructed 3D arena) */}
      <ModalDialog
        open={phase === 'paused' && !timeTravelFrozen}
        onClose={() => syncPhase('playing')}
        ariaLabel="Match paused"
        backdropClassName="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/70"
        panelClassName="w-full max-w-sm rounded-xl bg-[#121826] border border-slate-700 p-6 text-white shadow-2xl"
      >
        <h2 className="font-display text-xl font-bold">Match Paused</h2>
        <p className="mt-1 text-xs text-slate-400">
          {genome.name} · {scores.home} – {scores.away}
        </p>
        <div className="mt-5 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => syncPhase('playing')}
            className="w-full min-h-[44px] min-w-[44px] py-2.5 rounded-lg bg-white text-slate-950 text-sm font-semibold hover:bg-slate-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            Resume Match
          </button>
          <button
            type="button"
            onClick={restartMatch}
            className="w-full min-h-[44px] min-w-[44px] py-2.5 rounded-lg bg-slate-800 text-slate-100 text-sm font-medium hover:bg-slate-700 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            Restart Match
          </button>
          <button
            type="button"
            onClick={() => syncPhase('title')}
            className="w-full min-h-[44px] min-w-[44px] py-2.5 rounded-lg border border-slate-700 text-slate-300 text-sm font-medium hover:bg-slate-800/80 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            Return to Arena Preview
          </button>
        </div>
      </ModalDialog>

      {/* MATCH OVER MODAL */}
      <ModalDialog
        open={Boolean(phase === 'gameover' && finalStats)}
        onClose={() => syncPhase('title')}
        ariaLabel="Match finished"
        backdropClassName="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/75"
        panelClassName="w-full max-w-md rounded-xl bg-[#121826] border border-slate-700 p-6 text-white shadow-2xl"
      >
        {finalStats && (
          <>
            <h2 className="font-display text-2xl font-bold">
              {wonMatch ? 'Victory' : 'Final Buzzer'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {genome.homeTeam.name} {finalStats.homeScore} – {finalStats.awayScore}{' '}
              {genome.awayTeam.name}
            </p>

            <div className="mt-4 grid grid-cols-3 gap-2.5">
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Final Score
                </div>
                <div className="mt-1 font-display text-xl font-bold font-mono-tabular">
                  {finalStats.homeScore}–{finalStats.awayScore}
                </div>
              </div>
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Peak Speed
                </div>
                <div className="mt-1 font-display text-xl font-bold font-mono-tabular">
                  {finalStats.maxSpeedKmh}
                  <span className="text-xs font-normal text-slate-400 ml-0.5">
                    km/h
                  </span>
                </div>
              </div>
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-3">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  Impacts
                </div>
                <div className="mt-1 font-display text-xl font-bold font-mono-tabular">
                  {finalStats.hitsTotal}
                </div>
              </div>
            </div>

            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                data-start="true"
                onClick={restartMatch}
                className="flex-1 min-h-[44px] min-w-[44px] py-2.5 rounded-lg bg-white text-slate-950 text-sm font-semibold hover:bg-slate-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                Play Again
              </button>
              <button
                type="button"
                onClick={() => syncPhase('title')}
                className="min-h-[44px] min-w-[44px] px-4 py-2.5 rounded-lg border border-slate-700 text-slate-200 text-sm font-medium hover:bg-slate-800 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                Arena View
              </button>
            </div>
          </>
        )}
      </ModalDialog>
    </div>
  );
});
