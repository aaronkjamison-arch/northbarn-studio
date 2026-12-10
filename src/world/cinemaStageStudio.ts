import type { CinemaRigMode, WorldGenome } from './worldGenome';
import { sampleHeightAt, type HeightfieldGrid } from './terrainSolver';
import type { CinemaCameraPose } from './cinemaRig';
import {
  MAX_SAFE_FLASH_HZ,
  RUSKIN_MAX_LUMINANCE,
  SHOT_PACK_FPS,
  clampFocalLengthMm,
  clampRuskinLuminance,
  clampShotPackBpm,
  clampVaceStrength,
} from '../hub/shotPackGuardrails';

export { MAX_SAFE_FLASH_HZ, RUSKIN_MAX_LUMINANCE };

export type CinemaStageMode = 'indoor_room' | 'outdoor_world';

export type IndoorRoomPresetId =
  | 'recording_loft'
  | 'obsidian_soundstage'
  | 'cathedral_hall'
  | 'barn_workshop';

export interface IndoorRoomPreset {
  id: IndoorRoomPresetId;
  name: string;
  subtitle: string;
  widthM: number;
  depthM: number;
  heightM: number;
  wallHex: string;
  trimHex: string;
  floorHex: string;
  backdropHex: string;
  keyLightHex: string;
  fillLightHex: string;
}

export const INDOOR_ROOM_PRESETS: IndoorRoomPreset[] = [
  {
    id: 'recording_loft',
    name: 'Recording Loft',
    subtitle: 'Oak acoustic slats, mullioned twilight glass & overhead truss',
    widthM: 18,
    depthM: 14,
    heightM: 6.4,
    wallHex: '#252a34',
    trimHex: '#b9834f',
    floorHex: '#4b382a',
    backdropHex: '#182438',
    keyLightHex: '#ffd9a8',
    fillLightHex: '#7cb4e8',
  },
  {
    id: 'obsidian_soundstage',
    name: 'Soundstage',
    subtitle: 'Seamless curved cyclorama cove, polished deck & Fresnel bank',
    widthM: 20,
    depthM: 16,
    heightM: 6.8,
    wallHex: '#191d26',
    trimHex: '#4b5563',
    floorHex: '#1f2430',
    backdropHex: '#10141d',
    keyLightHex: '#f8fafc',
    fillLightHex: '#60a5fa',
  },
  {
    id: 'cathedral_hall',
    name: 'Vaulted Atrium',
    subtitle: 'Fluted stone colonnade, pointed arches & warm clerestory bays',
    widthM: 22,
    depthM: 18,
    heightM: 8.4,
    wallHex: '#525866',
    trimHex: '#c49a5b',
    floorHex: '#393e4a',
    backdropHex: '#232938',
    keyLightHex: '#ffe1ad',
    fillLightHex: '#93c5fd',
  },
  {
    id: 'barn_workshop',
    name: 'Timber Barn',
    subtitle: 'A-frame cedar rafters, iron brackets & warm lantern string rig',
    widthM: 18,
    depthM: 15,
    heightM: 6.8,
    wallHex: '#4c3426',
    trimHex: '#272b33',
    floorHex: '#35373d',
    backdropHex: '#1d1918',
    keyLightHex: '#ffc987',
    fillLightHex: '#8da9c4',
  },
];

export type CastActorSource =
  | 'custom_glb'
  | 'staged_sculpt'
  | 'mantis_automaton'
  | 'valkyrie_vtol'
  | 'kestrel_mech'
  | 'alpine_stag'
  | 'monolith_sentinel';

export interface StageCastMark {
  id: string;
  roleLabel: string;
  badgeColorHex: string;
  actorSource: CastActorSource;
  enabled: boolean;
  x: number;
  z: number;
  yawDeg: number;
  scale: number;
  motionMode: 'idle' | 'walk' | 'surge';
  customGlbName?: string;
  customGlbClipIndex?: number;
}

export type BlockingFormationId =
  | 'solo_center'
  | 'duet_conversation'
  | 'band_triangle'
  | 'dramatic_diagonal';

export const BLOCKING_FORMATIONS: {
  id: BlockingFormationId;
  label: string;
  summary: string;
}[] = [
  {
    id: 'solo_center',
    label: 'Solo Center',
    summary: 'Lead centered downstage with subtle rear prop anchor',
  },
  {
    id: 'duet_conversation',
    label: 'Duet Two-Shot',
    summary: 'Lead & Co-Star angled 25° toward each other across center line',
  },
  {
    id: 'band_triangle',
    label: '3-Piece Stage',
    summary: 'Lead vocal center-front, Co-Star stage-left, Backline riser rear',
  },
  {
    id: 'dramatic_diagonal',
    label: 'Depth Diagonal',
    summary: 'Layered foreground-to-background diagonal for 50mm/85mm depth',
  },
];

export const DEFAULT_STAGE_CAST_MARKS: StageCastMark[] = [
  {
    id: 'mark_lead',
    roleLabel: 'Lead',
    badgeColorHex: '#38bdf8',
    actorSource: 'staged_sculpt',
    enabled: true,
    x: -1.4,
    z: 1.2,
    yawDeg: 14,
    scale: 1.35,
    motionMode: 'idle',
  },
  {
    id: 'mark_costar',
    roleLabel: 'Co-Star',
    badgeColorHex: '#f59e0b',
    actorSource: 'kestrel_mech',
    enabled: true,
    x: 2.2,
    z: 0.4,
    yawDeg: -22,
    scale: 1.25,
    motionMode: 'idle',
  },
  {
    id: 'mark_backline',
    roleLabel: 'Backline',
    badgeColorHex: '#10b981',
    actorSource: 'monolith_sentinel',
    enabled: true,
    x: 0.2,
    z: -3.1,
    yawDeg: 0,
    scale: 1.4,
    motionMode: 'idle',
  },
  {
    id: 'mark_prop',
    roleLabel: 'Stage Prop',
    badgeColorHex: '#a78bfa',
    actorSource: 'valkyrie_vtol',
    enabled: false,
    x: -3.8,
    z: -2.4,
    yawDeg: 32,
    scale: 1.1,
    motionMode: 'idle',
  },
];

export type BeatFxPresetId =
  | 'off'
  | 'rain_streaks'
  | 'starlight_motes'
  | 'aurora_ribbons'
  | 'reflection_ripple'
  | 'beat_bloom';

export interface BeatFxPresetMeta {
  id: BeatFxPresetId;
  label: string;
  summary: string;
  defaultAccentHex: string;
}

export const BEAT_FX_PRESETS: BeatFxPresetMeta[] = [
  {
    id: 'off',
    label: 'Off',
    summary: 'Clean unaugmented 3D cinema lighting',
    defaultAccentHex: '#38bdf8',
  },
  {
    id: 'rain_streaks',
    label: 'Rain Streaks',
    summary: '60fps angled cinema rain streaks with beat shimmer',
    defaultAccentHex: '#7dd3fc',
  },
  {
    id: 'starlight_motes',
    label: 'Starlight',
    summary: '60fps harmonic drifting starlight dust',
    defaultAccentHex: '#fde68a',
  },
  {
    id: 'aurora_ribbons',
    label: 'Aurora',
    summary: '60fps overhead undulating shader ribbons',
    defaultAccentHex: '#34d399',
  },
  {
    id: 'reflection_ripple',
    label: 'Floor Ripples',
    summary: '60fps concentric beat-synced ripples around actor marks',
    defaultAccentHex: '#38bdf8',
  },
  {
    id: 'beat_bloom',
    label: 'Beat Halo',
    summary: '60fps downbeat backlight halo behind Lead mark',
    defaultAccentHex: '#f59e0b',
  },
];

/** Ruskin broad luminance ceiling (<= 0.84) & photosensitive flash rate ceiling (<= 3.0 Hz) are re-exported from shotPackGuardrails. */

export interface BeatFxState {
  preset: BeatFxPresetId;
  bpm: number; // 60..180
  intensity: number; // 0.15..0.84 (clamped to RUSKIN_MAX_LUMINANCE)
  accentHex: string;
}

export const DEFAULT_BEAT_FX_STATE: BeatFxState = {
  preset: 'starlight_motes',
  bpm: 124,
  intensity: 0.64,
  accentHex: '#fde68a',
};

export interface CinemaStageConfig {
  mode: CinemaStageMode;
  roomId: IndoorRoomPresetId;
  marks: StageCastMark[];
  selectedMarkId: string;
  beatFx: BeatFxState;
}

export const DEFAULT_CINEMA_STAGE_CONFIG: CinemaStageConfig = {
  mode: 'indoor_room',
  roomId: 'recording_loft',
  marks: DEFAULT_STAGE_CAST_MARKS.map((m) => ({ ...m })),
  selectedMarkId: 'mark_lead',
  beatFx: { ...DEFAULT_BEAT_FX_STATE },
};

export interface BeatFxFrameTelemetry {
  effectiveHz: number;
  beatPhase01: number;
  pulseEnvelope: number;
  clampedIntensity: number;
  effectiveLuminance: number;
}

export interface Wan22ControlVideoPayload {
  dataUrl: string;
  objectUrl?: string;
  filename: string;
  mimeType: string;
  durationSec: number;
  fps: number;
  frameCount: number;
  byteLength: number;
}

export interface Wan22ShotPack {
  id: string;
  createdAtIso: string;
  title: string;
  stageMode: CinemaStageMode;
  venueLabel: string;
  rigMode: CinemaRigMode;
  focalLengthMm: number;
  beatFxPreset: BeatFxPresetId;
  bpm: number;
  activeCastCount: number;
  recommendedVaceStrength: number;
  enrichedPrompt: string;
  startFrameDataUrl: string;
  midFrameDataUrl: string;
  endFrameDataUrl: string;
  aovDepthNormalDataUrl: string;
  controlVideoDataUrl?: string;
  controlVideoObjectUrl?: string;
  controlVideoFilename?: string;
  controlVideoDurationSec?: number;
  controlVideoFps?: number;
  controlVideoFrameCount?: number;
  controlVideoByteLength?: number;
  manifestJson: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo;
}

export function getIndoorRoomPreset(id: IndoorRoomPresetId): IndoorRoomPreset {
  const preset = INDOOR_ROOM_PRESETS.find((r) => r.id === id);
  if (!preset) {
    throw new Error(
      `Unknown indoor room preset "${String(id)}": expected one of ${INDOOR_ROOM_PRESETS.map((r) => r.id).join(', ')}.`
    );
  }
  return preset;
}

export function getStageHalfBounds(
  mode: CinemaStageMode,
  roomId: IndoorRoomPresetId
): { halfWidthM: number; halfDepthM: number } {
  if (mode === 'outdoor_world') {
    return { halfWidthM: 28, halfDepthM: 28 };
  }
  const room = getIndoorRoomPreset(roomId);
  // Keep 1.4m wall clearance so actors & props never clip into walls or moldings
  return {
    halfWidthM: Math.max(3, room.widthM * 0.5 - 1.4),
    halfDepthM: Math.max(2.5, room.depthM * 0.5 - 1.4),
  };
}

export function clampMarkToStageBounds(
  mark: StageCastMark,
  mode: CinemaStageMode,
  roomId: IndoorRoomPresetId
): StageCastMark {
  const { halfWidthM, halfDepthM } = getStageHalfBounds(mode, roomId);
  const rawYaw = Number.isFinite(mark.yawDeg) ? mark.yawDeg : 0;
  const wrappedYaw = ((((rawYaw + 180) % 360) + 360) % 360) - 180;
  return {
    ...mark,
    x: Number(clamp(mark.x, -halfWidthM, halfWidthM).toFixed(2)),
    z: Number(clamp(mark.z, -halfDepthM, halfDepthM).toFixed(2)),
    yawDeg: Math.round(wrappedYaw),
    scale: Number(clamp(mark.scale, 0.5, 2.5).toFixed(2)),
  };
}

export function applyBlockingFormationPreset(
  marks: StageCastMark[],
  formationId: BlockingFormationId,
  mode: CinemaStageMode,
  roomId: IndoorRoomPresetId
): StageCastMark[] {
  const scaleFactor = mode === 'outdoor_world' ? 2.4 : 1.0;
  const templates: Record<
    BlockingFormationId,
    Array<{ enabled: boolean; x: number; z: number; yawDeg: number }>
  > = {
    solo_center: [
      { enabled: true, x: 0, z: 1.1, yawDeg: 0 },
      { enabled: false, x: 2.4, z: 0.2, yawDeg: -24 },
      { enabled: false, x: 0, z: -3.0, yawDeg: 0 },
      { enabled: true, x: -2.6, z: -2.5, yawDeg: 28 },
    ],
    duet_conversation: [
      { enabled: true, x: -1.85, z: 0.9, yawDeg: 26 },
      { enabled: true, x: 1.85, z: 0.9, yawDeg: -26 },
      { enabled: false, x: 0, z: -3.2, yawDeg: 0 },
      { enabled: false, x: -3.4, z: -2.2, yawDeg: 20 },
    ],
    band_triangle: [
      { enabled: true, x: -0.2, z: 1.6, yawDeg: 6 },
      { enabled: true, x: 2.8, z: 0.3, yawDeg: -22 },
      { enabled: true, x: -2.5, z: -1.9, yawDeg: 18 },
      { enabled: true, x: 0.3, z: -3.4, yawDeg: 0 },
    ],
    dramatic_diagonal: [
      { enabled: true, x: -2.4, z: 2.4, yawDeg: 18 },
      { enabled: true, x: 0.4, z: -0.3, yawDeg: -14 },
      { enabled: true, x: 3.1, z: -3.1, yawDeg: -28 },
      { enabled: false, x: -3.4, z: -2.8, yawDeg: 35 },
    ],
  };

  if (!Object.prototype.hasOwnProperty.call(templates, formationId)) {
    throw new Error(
      `Unknown blocking formation preset "${String(formationId)}": expected one of ${Object.keys(templates).join(', ')}.`
    );
  }
  const chosen = templates[formationId];
  if (marks.length > chosen.length) {
    throw new Error(
      `Blocking formation "${formationId}" supports at most ${chosen.length} stage marks (received ${marks.length}).`
    );
  }
  return marks.map((m, idx) => {
    const slot = chosen[idx]!;
    return clampMarkToStageBounds(
      {
        ...m,
        enabled: slot.enabled,
        x: slot.x * scaleFactor,
        z: slot.z * scaleFactor,
        yawDeg: slot.yawDeg,
      },
      mode,
      roomId
    );
  });
}

/**
 * Evaluates 60fps beat-synced shader envelope while mechanically enforcing:
 * 1. Ruskin broad luminance ceiling (intensity & output luminance <= 0.84)
 * 2. Photosensitive flash limiter (effective pulse frequency <= 3.0 Hz)
 */
export function evaluateBeatFxFrame(
  state: BeatFxState,
  timeSec: number
): BeatFxFrameTelemetry {
  const safeBpm = clamp(state.bpm, 40, 300);
  const clampedIntensity = clamp(state.intensity, 0, RUSKIN_MAX_LUMINANCE);
  if (state.preset === 'off') {
    return {
      effectiveHz: 0,
      beatPhase01: 0,
      pulseEnvelope: 0,
      clampedIntensity,
      effectiveLuminance: 0,
    };
  }

  let hz = safeBpm / 60;
  // Sub-divide rapid tempos (e.g. >180 BPM) so visual pulsing never exceeds 3.0 Hz
  while (hz > MAX_SAFE_FLASH_HZ) {
    hz *= 0.5;
  }
  const safeTime = Math.max(0, Number.isFinite(timeSec) ? timeSec : 0);
  const beatPhase01 = (safeTime * hz) % 1;
  // Smooth raised-cosine downbeat envelope (never harsh square-wave strobing)
  const rawCos = 0.5 + 0.5 * Math.cos(beatPhase01 * Math.PI * 2);
  const pulseEnvelope = Number((0.35 + 0.65 * Math.pow(rawCos, 1.8)).toFixed(4));
  const effectiveLuminance = Number(
    Math.min(RUSKIN_MAX_LUMINANCE, clampedIntensity * pulseEnvelope).toFixed(4)
  );

  return {
    effectiveHz: Number(hz.toFixed(3)),
    beatPhase01: Number(beatPhase01.toFixed(4)),
    pulseEnvelope,
    clampedIntensity: Number(clampedIntensity.toFixed(4)),
    effectiveLuminance,
  };
}

/**
 * Evaluates indoor room camera rail poses framing the active floor-plan cast marks
 * while clamping camera X/Y/Z strictly inside the architectural walls & ceiling.
 */
export function evaluateStageCinemaShot(
  rigMode: CinemaRigMode,
  progress: number,
  stage: CinemaStageConfig,
  grid: HeightfieldGrid,
  world: WorldGenome,
  fallbackEvaluator: (
    rig: CinemaRigMode,
    t: number,
    g: HeightfieldGrid,
    w: WorldGenome
  ) => CinemaCameraPose
): CinemaCameraPose {
  if (stage.mode === 'outdoor_world') {
    return fallbackEvaluator(rigMode, progress, grid, world);
  }

  const t = ((progress % 1) + 1) % 1;
  const room = getIndoorRoomPreset(stage.roomId);
  const activeMarks = stage.marks.filter((m) => m.enabled);
  const lead = activeMarks[0] ?? stage.marks[0] ?? DEFAULT_STAGE_CAST_MARKS[0];

  // Centroid of active cast marks for natural multi-character framing
  let cx = 0;
  let cz = 0;
  if (activeMarks.length > 0) {
    for (const m of activeMarks) {
      cx += m.x;
      cz += m.z;
    }
    cx /= activeMarks.length;
    cz /= activeMarks.length;
  }

  const maxX = room.widthM * 0.5 - 0.9;
  const minZ = -room.depthM * 0.5 + 1.1;
  const maxZ = room.depthM * 0.5 + 2.2; // front fourth-wall opening allows dolly leeway
  const maxY = room.heightM - 0.85;

  let px = cx;
  let py = 2.2;
  let pz = room.depthM * 0.48;
  let tx = cx;
  let ty = 1.45;
  let tz = cz;

  if (rigMode === 'crane') {
    const angle = -0.52 + t * 1.04;
    const dist = 7.4 - t * 1.8;
    px = cx + Math.sin(angle) * dist;
    pz = cz + Math.cos(angle) * dist;
    py = 1.6 + Math.sin(t * Math.PI) * 2.5;
    tx = cx * 0.85 + lead.x * 0.15;
    ty = 1.45 + Math.sin(t * Math.PI) * 0.25;
    tz = cz;
  } else if (rigMode === 'dolly') {
    px = cx - 4.2 + t * 8.4;
    pz = cz + 5.8 - Math.sin(t * Math.PI) * 0.8;
    py = 1.65;
    tx = cx + (t - 0.5) * 1.1;
    ty = 1.45;
    tz = cz;
  } else if (rigMode === 'orbit') {
    const theta = -0.85 + t * 1.7;
    const radius = 6.5;
    px = cx + Math.sin(theta) * radius;
    pz = cz + Math.cos(theta) * radius;
    py = 2.05 + Math.sin(t * Math.PI * 2) * 0.35;
    tx = cx;
    ty = 1.4;
    tz = cz;
  } else if (rigMode === 'canyon') {
    // Indoor Push-In Close-Up Rail toward Lead mark
    px = cx + Math.sin(t * Math.PI) * 0.8;
    pz = room.depthM * 0.52 - t * 4.2;
    py = 1.95 - t * 0.32;
    tx = lead.x;
    ty = 1.5;
    tz = lead.z;
  }

  return {
    position: [
      clamp(px, -maxX, maxX),
      clamp(py, 0.9, maxY),
      clamp(pz, minZ, maxZ),
    ],
    target: [tx, clamp(ty, 0.5, maxY - 0.4), tz],
  };
}

/**
 * Recommends optimal Wan 2.2 VACE control strength in [0.62, 0.82] from focal length & rig
 * (matching North Barn Studio's retired-0.96 clamped musical conditioning rules).
 */
export function recommendWan22VaceStrength(
  focalLengthMm: number,
  rigMode: CinemaRigMode
): number {
  if (focalLengthMm >= 85 || rigMode === 'canyon') {
    return 0.62; // Close-up micro-acting freedom
  }
  if (focalLengthMm <= 24 || rigMode === 'orbit') {
    return 0.82; // Wide architectural sweep lock
  }
  return 0.72; // Balanced 35mm/50mm stage crane or dolly take
}

export function resolveCastMarkActorLabel(
  mark: StageCastMark,
  sculptLabel: string,
  markGlbLabels?: Record<string, string>
): string {
  const perMarkGlb = markGlbLabels?.[mark.id] ?? mark.customGlbName;
  if (mark.actorSource === 'custom_glb' && perMarkGlb) {
    return `${perMarkGlb} (.glb)`;
  }
  if (perMarkGlb && mark.actorSource === 'staged_sculpt') {
    return `${perMarkGlb} (.glb)`;
  }
  if (mark.actorSource === 'staged_sculpt') {
    return sculptLabel;
  }
  return mark.actorSource.replace(/_/g, ' ');
}

export function buildWan22ShotPackManifest(params: {
  world: WorldGenome;
  stage: CinemaStageConfig;
  rigMode: CinemaRigMode;
  focalLengthMm: number;
  sculptLabel: string;
  markGlbLabels?: Record<string, string>;
  startFrameDataUrl: string;
  midFrameDataUrl: string;
  endFrameDataUrl: string;
  aovDepthNormalDataUrl: string;
  controlVideo?: Wan22ControlVideoPayload | null;
}): Wan22ShotPack {
  const {
    world,
    stage,
    rigMode,
    focalLengthMm,
    sculptLabel,
    markGlbLabels,
    startFrameDataUrl,
    midFrameDataUrl,
    endFrameDataUrl,
    aovDepthNormalDataUrl,
    controlVideo,
  } = params;

  const safeFocalLengthMm = clampFocalLengthMm(focalLengthMm);
  const safeBpm = clampShotPackBpm(stage.beatFx?.bpm);
  const safeIntensity = clampRuskinLuminance(stage.beatFx?.intensity);
  const safeBeatFxPreset = stage.beatFx?.preset ?? 'off';

  const room = getIndoorRoomPreset(stage.roomId);
  const venueLabel =
    stage.mode === 'indoor_room' ? room.name : `${world.name} (${world.genre})`;
  const activeMarks = (Array.isArray(stage.marks) ? stage.marks : []).filter(
    (m) => Boolean(m && m.enabled)
  );
  const fxMeta = BEAT_FX_PRESETS.find((f) => f.id === safeBeatFxPreset);
  if (!fxMeta) {
    throw new Error(
      `Unknown Beat FX preset "${String(safeBeatFxPreset)}": expected one of ${BEAT_FX_PRESETS.map((f) => f.id).join(', ')}.`
    );
  }
  const recommendedVaceStrength = clampVaceStrength(
    recommendWan22VaceStrength(safeFocalLengthMm, rigMode)
  );

  const safeControlVideo = controlVideo
    ? {
        ...controlVideo,
        durationSec:
          typeof controlVideo.durationSec === 'number' &&
          Number.isFinite(controlVideo.durationSec) &&
          controlVideo.durationSec > 0
            ? Math.max(0.01, Number(controlVideo.durationSec.toFixed(2)))
            : 1,
        fps:
          typeof controlVideo.fps === 'number' &&
          Number.isFinite(controlVideo.fps) &&
          controlVideo.fps > 0
            ? Math.max(1, Math.round(controlVideo.fps))
            : SHOT_PACK_FPS,
        frameCount:
          typeof controlVideo.frameCount === 'number' &&
          Number.isFinite(controlVideo.frameCount) &&
          controlVideo.frameCount > 0
            ? Math.max(1, Math.round(controlVideo.frameCount))
            : SHOT_PACK_FPS,
        byteLength:
          typeof controlVideo.byteLength === 'number' &&
          Number.isFinite(controlVideo.byteLength) &&
          controlVideo.byteLength >= 0
            ? Math.round(controlVideo.byteLength)
            : 0,
      }
    : null;

  const castSummary =
    activeMarks.length === 0
      ? 'empty architectural plate'
      : activeMarks
          .map((m) => {
            const actorName = resolveCastMarkActorLabel(
              m,
              sculptLabel,
              markGlbLabels
            );
            const mx = Number.isFinite(m.x) ? m.x : 0;
            const mz = Number.isFinite(m.z) ? m.z : 0;
            const myaw = Number.isFinite(m.yawDeg) ? m.yawDeg : 0;
            return `${m.roleLabel} (${actorName} at x=${mx}m, z=${mz}m, yaw=${myaw}°)`;
          })
          .join('; ');

  const fxClause =
    safeBeatFxPreset === 'off'
      ? 'clean natural cinema lighting'
      : `60fps ${fxMeta.label.toLowerCase()} synced at ${safeBpm} BPM (Ruskin <= 0.84 cap)`;

  const enrichedPrompt = `${venueLabel} — ${safeFocalLengthMm}mm anamorphic ${rigMode === 'free' ? 'crane' : rigMode} shot; blocking: ${castSummary}; atmosphere: ${fxClause}, physically accurate shadows, crisp cinema grain`;

  const createdAtIso = new Date().toISOString();
  const id = `shotpack_${Date.now()}`;

  const anchorsIncluded = [
    'start_0pct_png',
    'mid_50pct_png',
    'end_100pct_png',
    'aov_depth_normal_png',
  ];
  if (safeControlVideo?.dataUrl) {
    anchorsIncluded.push('control_video_aov_webm');
  }

  const manifestObj = {
    schema: 'loom3d.wan22_shot_pack.v2',
    id,
    createdAtIso,
    blenderFreePipeline: true,
    venue: {
      stageMode: stage.mode,
      roomId: stage.mode === 'indoor_room' ? stage.roomId : null,
      venueLabel,
      dimensionsM:
        stage.mode === 'indoor_room'
          ? [room.widthM, room.heightM, room.depthM]
          : [128, 34, 128],
    },
    camera: {
      rigMode: rigMode === 'free' ? 'crane' : rigMode,
      focalLengthMm: safeFocalLengthMm,
      recommendedVaceStrength,
      temporalAovFused: true,
      hasContinuousControlVideo: Boolean(safeControlVideo?.dataUrl),
    },
    vaceControlInputs: {
      start_image: startFrameDataUrl,
      end_image: endFrameDataUrl,
      mid_reference_image: midFrameDataUrl,
      static_aov_depth_normal: aovDepthNormalDataUrl,
      control_video: safeControlVideo
        ? {
            filename: safeControlVideo.filename,
            mimeType: safeControlVideo.mimeType,
            pass: 'fused_depth_normal_aov',
            durationSec: safeControlVideo.durationSec,
            fps: safeControlVideo.fps,
            frameCount: safeControlVideo.frameCount,
            byteLength: safeControlVideo.byteLength,
            vaceControlStrength: recommendedVaceStrength,
            dataUrl: safeControlVideo.dataUrl,
          }
        : null,
    },
    beatFx: {
      preset: safeBeatFxPreset,
      bpm: safeBpm,
      intensity: safeIntensity,
      ruskinMaxLuminance: RUSKIN_MAX_LUMINANCE,
      maxFlashHz: MAX_SAFE_FLASH_HZ,
    },
    castFloorPlanMarks: activeMarks.map((m) => ({
      id: m.id,
      role: m.roleLabel,
      actorSource: m.actorSource,
      actor: resolveCastMarkActorLabel(m, sculptLabel, markGlbLabels),
      hasDedicatedGlbSlot: Boolean(markGlbLabels?.[m.id] || m.actorSource === 'custom_glb'),
      x: Number.isFinite(m.x) ? m.x : 0,
      z: Number.isFinite(m.z) ? m.z : 0,
      yawDeg: Number.isFinite(m.yawDeg) ? m.yawDeg : 0,
      scale: Number.isFinite(m.scale) && m.scale > 0 ? m.scale : 1,
      motionMode: m.motionMode,
    })),
    prompt: enrichedPrompt,
    anchorsIncluded,
  };

  return {
    id,
    createdAtIso,
    title: `${venueLabel} · ${safeFocalLengthMm}mm ${rigMode === 'free' ? 'crane' : rigMode}`,
    stageMode: stage.mode,
    venueLabel,
    rigMode: rigMode === 'free' ? 'crane' : rigMode,
    focalLengthMm: safeFocalLengthMm,
    beatFxPreset: safeBeatFxPreset,
    bpm: safeBpm,
    activeCastCount: activeMarks.length,
    recommendedVaceStrength,
    enrichedPrompt,
    startFrameDataUrl,
    midFrameDataUrl,
    endFrameDataUrl,
    aovDepthNormalDataUrl,
    controlVideoDataUrl: safeControlVideo?.dataUrl,
    controlVideoObjectUrl: safeControlVideo?.objectUrl,
    controlVideoFilename: safeControlVideo?.filename,
    controlVideoDurationSec: safeControlVideo?.durationSec,
    controlVideoFps: safeControlVideo?.fps,
    controlVideoFrameCount: safeControlVideo?.frameCount,
    controlVideoByteLength: safeControlVideo?.byteLength,
    manifestJson: JSON.stringify(manifestObj, null, 2),
  };
}

/**
 * Helper to read outdoor floor height safely when staging floor-plan marks outdoors.
 */
export function resolveMarkFloorY(
  stage: CinemaStageConfig,
  x: number,
  z: number,
  grid: HeightfieldGrid,
  waterLevel: number
): number {
  if (stage.mode === 'indoor_room') {
    return 0;
  }
  return Math.max(sampleHeightAt(grid, x, z), waterLevel + 0.05);
}
