import { focalLengthToVerticalFov } from './cinemaRig';
import {
  getIndoorRoomPreset,
  getStageHalfBounds,
  recommendWan22VaceStrength,
  type BeatFxPresetId,
  type CinemaStageMode,
  type IndoorRoomPresetId,
} from './cinemaStageStudio';
import { sampleHeightAt, type HeightfieldGrid } from './terrainSolver';
import type { CinemaRigMode, WorldGenome } from './worldGenome';

export type FilmVocalMode = 'silent' | 'talking' | 'singing';

export type FilmMelodyContour =
  | 'pop_hook'
  | 'ballad_sustain'
  | 'rap_staccato'
  | 'duet_harmony'
  | 'natural_speech';

export type FilmCharacterAction =
  | 'idle'
  | 'walk'
  | 'talk_gesture'
  | 'sing_perform'
  | 'turn_to_partner'
  | 'reach'
  | 'kneel'
  | 'surge';

export type FilmGazeTarget = 'camera' | 'partner' | 'path' | 'forward';

export type FilmCameraPresetId =
  | 'vocal_closeup_push'
  | 'two_shot_dolly'
  | 'chorus_crane_rise'
  | 'over_shoulder_talk'
  | 'orbit_hero_arc'
  | 'custom_keyframes';

export interface FilmActorDirection {
  markId: string;
  enabled: boolean;
  startX: number;
  startZ: number;
  startYawDeg: number;
  endX: number;
  endZ: number;
  endYawDeg: number;
  action: FilmCharacterAction;
  gazeTarget: FilmGazeTarget;
  vocalMode: FilmVocalMode;
  scriptLine: string;
  melodyContour: FilmMelodyContour;
  voicePitchHz: number;
}

export interface FilmCameraDirection {
  preset: FilmCameraPresetId;
  focusMarkId: string;
  focalLengthMm: number;
  endFocalLengthMm: number;
  startPos: [number, number, number];
  endPos: [number, number, number];
  startTarget: [number, number, number];
  endTarget: [number, number, number];
}

export interface FilmDirectorScene {
  id: string;
  title: string;
  durationSec: number;
  stageMode: CinemaStageMode;
  roomId: IndoorRoomPresetId;
  beatFxPreset: BeatFxPresetId;
  bpm: number;
  realismOverlayPrompt: string;
  camera: FilmCameraDirection;
  actors: FilmActorDirection[];
}

export interface FilmDirectorProject {
  id: string;
  title: string;
  templateId: string;
  bpm: number;
  letterbox: boolean;
  showSubtitles: boolean;
  vocalGuideAudio: boolean;
  selectedSceneId: string;
  scenes: FilmDirectorScene[];
}

export interface VisemeEvaluation {
  vocalMode: FilmVocalMode;
  isVoicing: boolean;
  jawOpen01: number;
  lipSpread01: number;
  lipPucker01: number;
  browLift01: number;
  chestBreath01: number;
  headNodRad: number;
  gestureAmp01: number;
  activeWord: string;
  currentPitchHz: number;
}

export interface EvaluatedActorFrame {
  markId: string;
  enabled: boolean;
  x: number;
  z: number;
  yawDeg: number;
  travelSpeedMps: number;
  isLocomoting: boolean;
  action: FilmCharacterAction;
  headLookYawRad: number;
  headLookPitchRad: number;
  viseme: VisemeEvaluation;
  scriptLine: string;
}

export interface EvaluatedFilmFrame {
  sceneIndex: number;
  sceneCount: number;
  scene: FilmDirectorScene;
  globalTimeSec: number;
  totalDurationSec: number;
  sceneLocalSec: number;
  sceneProgress01: number;
  cameraPosition: [number, number, number];
  cameraTarget: [number, number, number];
  focalLengthMm: number;
  fovDeg: number;
  equivalentRigMode: CinemaRigMode;
  recommendedVaceStrength: number;
  actors: Record<string, EvaluatedActorFrame>;
  activeSubtitle: {
    speakerMarkId: string;
    vocalMode: FilmVocalMode;
    line: string;
    activeWord: string;
  } | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo;
}

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

function lerpAngleDeg(aDeg: number, bDeg: number, t: number): number {
  const diff = ((((bDeg - aDeg) % 360) + 540) % 360) - 180;
  return aDeg + diff * t;
}

function wrapAngleRad(rad: number): number {
  let r = rad;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

const MELODY_SEMITONES: Record<FilmMelodyContour, number[]> = {
  pop_hook: [0, 4, 7, 9, 7, 4, 2, 0],
  ballad_sustain: [0, 2, 5, 7, 5, 4, 2, 0],
  rap_staccato: [0, 0, 2, 0, -2, 0, 3, 0],
  duet_harmony: [4, 7, 11, 12, 11, 7, 5, 4],
  natural_speech: [0, 2, 1, -1, 1, 0, -2, -3],
};

type PhonemeVisemeClass = 'open_ah' | 'wide_ee' | 'round_oo' | 'closed_mbp' | 'consonant_sz';

function classifyWordSyllableVisemes(word: string): PhonemeVisemeClass[] {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return ['open_ah'];

  const clusters: PhonemeVisemeClass[] = [];
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i]!;
    const pair = clean.slice(i, i + 2);
    if (ch === 'm' || ch === 'b' || ch === 'p') {
      clusters.push('closed_mbp');
      i += 1;
    } else if (
      pair === 'oo' ||
      pair === 'ou' ||
      pair === 'ow' ||
      pair === 'oh' ||
      pair === 'uh' ||
      ch === 'o' ||
      ch === 'u' ||
      ch === 'w'
    ) {
      clusters.push('round_oo');
      i +=
        pair === 'oo' ||
        pair === 'ou' ||
        pair === 'ow' ||
        pair === 'oh' ||
        pair === 'uh'
          ? 2
          : 1;
    } else if (
      pair === 'ee' ||
      pair === 'ea' ||
      ch === 'e' ||
      ch === 'i' ||
      ch === 'y'
    ) {
      clusters.push('wide_ee');
      i += pair === 'ee' || pair === 'ea' ? 2 : 1;
    } else if (pair === 'ah' || pair === 'ar' || ch === 'a') {
      clusters.push('open_ah');
      i += pair === 'ah' || pair === 'ar' ? 2 : 1;
    } else if (ch === 'h' && clusters.length > 0) {
      // Aspirated/silent trailing 'h' sustains the preceding vowel rather than closing into sibilant teeth
      i += 1;
    } else {
      // Collapse consecutive non-labial consonants so vowels dominate viseme readability
      if (clusters.length === 0 || clusters[clusters.length - 1] !== 'consonant_sz') {
        clusters.push('consonant_sz');
      }
      i += 1;
    }
  }

  return clusters.length > 0 ? clusters.slice(0, 5) : ['open_ah'];
}

/**
 * Pure deterministic phoneme-to-viseme skeletal lip-sync & vocal phrasing solver.
 * Drives rigged jaw, lip spread/pucker, eyebrows, ribcage breathing, head emphasis, and guide pitch.
 */
export function evaluateScriptVisemeAtProgress(params: {
  vocalMode: FilmVocalMode;
  scriptLine: string;
  melodyContour: FilmMelodyContour;
  basePitchHz: number;
  progress01: number;
  sceneLocalSec: number;
  bpm: number;
}): VisemeEvaluation {
  const {
    vocalMode,
    scriptLine,
    melodyContour,
    basePitchHz,
    progress01,
    sceneLocalSec,
    bpm,
  } = params;

  const trimmed = scriptLine.trim();
  if (vocalMode === 'silent' || !trimmed) {
    const idleBreath = 0.2 + 0.15 * Math.sin(sceneLocalSec * 1.8);
    return {
      vocalMode: 'silent',
      isVoicing: false,
      jawOpen01: 0,
      lipSpread01: 0,
      lipPucker01: 0,
      browLift01: 0,
      chestBreath01: Number(idleBreath.toFixed(3)),
      headNodRad: 0,
      gestureAmp01: 0,
      activeWord: '',
      currentPitchHz: 0,
    };
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  // Leave subtle 6% lead-in and 8% tail breath so lines don't clip abruptly at scene cuts
  const phraseStart = 0.05;
  const phraseEnd = 0.93;
  if (progress01 < phraseStart || progress01 > phraseEnd || words.length === 0) {
    const preInhale = progress01 < phraseStart ? smoothstep01(progress01 / phraseStart) * 0.65 : 0.22;
    return {
      vocalMode,
      isVoicing: false,
      jawOpen01: 0.03,
      lipSpread01: 0.05,
      lipPucker01: 0,
      browLift01: vocalMode === 'singing' ? 0.15 : 0.05,
      chestBreath01: Number(preInhale.toFixed(3)),
      headNodRad: 0,
      gestureAmp01: 0.2,
      activeWord: '',
      currentPitchHz: 0,
    };
  }

  const phraseU = clamp((progress01 - phraseStart) / (phraseEnd - phraseStart), 0, 0.9999);
  const wordFloat = phraseU * words.length;
  const wordIdx = Math.min(words.length - 1, Math.floor(wordFloat));
  const wordLocalU = wordFloat - wordIdx;
  const activeWord = words[wordIdx] ?? '';

  // Conversational speech has slightly crisper inter-word micro-gaps than legato singing
  const gapThreshold = vocalMode === 'talking' ? 0.86 : 0.95;
  if (wordLocalU > gapThreshold) {
    return {
      vocalMode,
      isVoicing: false,
      jawOpen01: vocalMode === 'singing' ? 0.14 : 0.04,
      lipSpread01: 0.1,
      lipPucker01: 0.05,
      browLift01: vocalMode === 'singing' ? 0.25 : 0.12,
      chestBreath01: 0.45,
      headNodRad: 0.02,
      gestureAmp01: vocalMode === 'singing' ? 0.55 : 0.35,
      activeWord,
      currentPitchHz: 0,
    };
  }

  const syllables = classifyWordSyllableVisemes(activeWord);
  const sylU = clamp(wordLocalU / gapThreshold, 0, 0.9999);
  const sylFloat = sylU * syllables.length;
  const sylIdx = Math.min(syllables.length - 1, Math.floor(sylFloat));
  const withinSyl = sylFloat - sylIdx;
  const visemeClass = syllables[sylIdx] ?? 'open_ah';

  // Smooth syllable attack-sustain-release envelope
  const attackRelease =
    vocalMode === 'singing'
      ? Math.sin(Math.min(1, withinSyl * 1.25) * Math.PI * 0.82 + 0.18)
      : Math.sin(withinSyl * Math.PI);

  const beatHz = clamp(bpm / 60, 0.8, 3.2);
  const vibrato =
    vocalMode === 'singing'
      ? 0.09 * Math.sin(sceneLocalSec * Math.PI * 2 * 5.4)
      : 0.03 * Math.sin(sceneLocalSec * Math.PI * 2 * 3.1);

  let rawJaw = 0.42;
  let lipSpread = 0.25;
  let lipPucker = 0.1;

  switch (visemeClass) {
    case 'open_ah':
      rawJaw = vocalMode === 'singing' ? 0.86 : 0.64;
      lipSpread = 0.36;
      lipPucker = 0.08;
      break;
    case 'wide_ee':
      rawJaw = vocalMode === 'singing' ? 0.54 : 0.42;
      lipSpread = 0.88;
      lipPucker = 0.04;
      break;
    case 'round_oo':
      rawJaw = vocalMode === 'singing' ? 0.62 : 0.46;
      lipSpread = 0.08;
      lipPucker = 0.9;
      break;
    case 'closed_mbp':
      rawJaw = 0.03;
      lipSpread = 0.14;
      lipPucker = 0.25;
      break;
    case 'consonant_sz':
      rawJaw = 0.24;
      lipSpread = 0.52;
      lipPucker = 0.14;
      break;
  }

  const env = clamp(0.28 + 0.72 * attackRelease, 0, 1);
  const jawOpen01 =
    visemeClass === 'closed_mbp'
      ? 0.02
      : clamp(rawJaw * env + vibrato, 0.04, 1);

  const contour = MELODY_SEMITONES[melodyContour] ?? MELODY_SEMITONES.pop_hook;
  const noteStep = contour[wordIdx % contour.length] ?? 0;
  const vibratoSemis =
    vocalMode === 'singing' ? 0.16 * Math.sin(sceneLocalSec * Math.PI * 2 * 5.5) : 0;
  const safeBaseHz = clamp(basePitchHz || 220, 85, 660);
  const currentPitchHz = Number(
    (safeBaseHz * Math.pow(2, (noteStep + vibratoSemis) / 12)).toFixed(2)
  );

  const browLift01 = clamp(
    (vocalMode === 'singing' ? 0.48 : 0.28) +
      0.28 * Math.sin(sceneLocalSec * beatHz * Math.PI),
    0,
    1
  );
  const chestBreath01 = clamp(
    (vocalMode === 'singing' ? 0.62 : 0.36) +
      0.25 * Math.sin(sceneLocalSec * beatHz * Math.PI * 0.5),
    0,
    1
  );
  const headNodRad =
    (vocalMode === 'singing' ? 0.09 : 0.065) *
    Math.sin(sceneLocalSec * beatHz * Math.PI * 2);

  return {
    vocalMode,
    isVoicing: true,
    jawOpen01: Number(jawOpen01.toFixed(3)),
    lipSpread01: Number(clamp(lipSpread * env, 0, 1).toFixed(3)),
    lipPucker01: Number(clamp(lipPucker * env, 0, 1).toFixed(3)),
    browLift01: Number(browLift01.toFixed(3)),
    chestBreath01: Number(chestBreath01.toFixed(3)),
    headNodRad: Number(headNodRad.toFixed(4)),
    gestureAmp01: vocalMode === 'singing' ? 0.88 : 0.62,
    activeWord,
    currentPitchHz,
  };
}

export function getTotalFilmDurationSec(project: FilmDirectorProject): number {
  if (!project.scenes || project.scenes.length === 0) return 4;
  const sum = project.scenes.reduce(
    (acc, s) => acc + clamp(s.durationSec, 1.5, 30),
    0
  );
  return Number(Math.max(1.5, sum).toFixed(2));
}

export function getSceneStartOffsetSec(
  project: FilmDirectorProject,
  sceneId: string
): number {
  let acc = 0;
  for (const s of project.scenes) {
    if (s.id === sceneId) return Number(acc.toFixed(2));
    acc += clamp(s.durationSec, 1.5, 30);
  }
  return 0;
}

function resolveEquivalentRigMode(preset: FilmCameraPresetId): CinemaRigMode {
  switch (preset) {
    case 'vocal_closeup_push':
    case 'over_shoulder_talk':
      return 'canyon';
    case 'two_shot_dolly':
      return 'dolly';
    case 'orbit_hero_arc':
      return 'orbit';
    case 'chorus_crane_rise':
    case 'custom_keyframes':
    default:
      return 'crane';
  }
}

/**
 * Evaluates the complete multi-scene 3D film state (active scene cut, camera lens & rail position,
 * actor waypoint movements, gaze-lock head turns, and skeletal phoneme-to-viseme lip-sync) at `globalTimeSec`.
 */
export function evaluateFilmProjectAtTime(
  project: FilmDirectorProject,
  globalTimeSec: number,
  grid?: HeightfieldGrid,
  world?: WorldGenome
): EvaluatedFilmFrame {
  const scenes =
    project.scenes.length > 0
      ? project.scenes
      : createDefaultMusicVideoFilmProject().scenes;
  const totalDurationSec = getTotalFilmDurationSec({ ...project, scenes });
  const clampedGlobal = clamp(globalTimeSec, 0, totalDurationSec);

  let chosenIndex = scenes.length - 1;
  let running = 0;
  let sceneLocalSec = 0;

  for (let i = 0; i < scenes.length; i++) {
    const dur = clamp(scenes[i]!.durationSec, 1.5, 30);
    if (clampedGlobal <= running + dur || i === scenes.length - 1) {
      chosenIndex = i;
      sceneLocalSec = clamp(clampedGlobal - running, 0, dur);
      break;
    }
    running += dur;
  }

  const scene = scenes[chosenIndex]!;
  const sceneDur = clamp(scene.durationSec, 1.5, 30);
  const sceneProgress01 = clamp(sceneLocalSec / sceneDur, 0, 1);
  const easedT = smoothstep01(sceneProgress01);
  const { halfWidthM, halfDepthM } = getStageHalfBounds(
    scene.stageMode,
    scene.roomId
  );

  // 1. Evaluate all actor floor positions & visemes first (so camera presets can track moving actors!)
  const rawActors: Record<string, EvaluatedActorFrame> = {};
  let primarySubtitle: EvaluatedFilmFrame['activeSubtitle'] = null;

  for (const act of scene.actors) {
    const sx = clamp(act.startX, -halfWidthM, halfWidthM);
    const sz = clamp(act.startZ, -halfDepthM, halfDepthM);
    const ex = clamp(act.endX, -halfWidthM, halfWidthM);
    const ez = clamp(act.endZ, -halfDepthM, halfDepthM);

    const x = sx + (ex - sx) * easedT;
    const z = sz + (ez - sz) * easedT;
    const distM = Math.hypot(ex - sx, ez - sz);
    // Instantaneous smoothstep derivative = 6*t*(1-t)
    const speedDeriv = 6 * sceneProgress01 * (1 - sceneProgress01);
    const travelSpeedMps =
      distM > 0.08 ? (distM / sceneDur) * Math.max(0.25, speedDeriv) : 0;
    const isLocomoting =
      act.enabled &&
      distM > 0.22 &&
      sceneProgress01 > 0.03 &&
      sceneProgress01 < 0.97;

    let yawDeg = lerpAngleDeg(act.startYawDeg, act.endYawDeg, easedT);
    if (act.gazeTarget === 'path' && distM > 0.25) {
      yawDeg = (Math.atan2(ex - sx, ez - sz) * 180) / Math.PI;
    }

    const viseme = evaluateScriptVisemeAtProgress({
      vocalMode: act.enabled ? act.vocalMode : 'silent',
      scriptLine: act.scriptLine,
      melodyContour: act.melodyContour,
      basePitchHz: act.voicePitchHz,
      progress01: sceneProgress01,
      sceneLocalSec,
      bpm: scene.bpm || project.bpm,
    });

    if (
      act.enabled &&
      act.vocalMode !== 'silent' &&
      act.scriptLine.trim() &&
      (!primarySubtitle || viseme.isVoicing)
    ) {
      if (!primarySubtitle || act.markId === scene.camera.focusMarkId) {
        primarySubtitle = {
          speakerMarkId: act.markId,
          vocalMode: act.vocalMode,
          line: act.scriptLine.trim(),
          activeWord: viseme.activeWord,
        };
      }
    }

    rawActors[act.markId] = {
      markId: act.markId,
      enabled: act.enabled,
      x: Number(x.toFixed(3)),
      z: Number(z.toFixed(3)),
      yawDeg: Number(yawDeg.toFixed(2)),
      travelSpeedMps: Number(travelSpeedMps.toFixed(3)),
      isLocomoting,
      action: isLocomoting && act.action === 'idle' ? 'walk' : act.action,
      headLookYawRad: 0,
      headLookPitchRad: 0,
      viseme,
      scriptLine: act.scriptLine,
    };
  }

  // 2. Evaluate Scene Camera Pose (Preset Tracking OR Custom Start->End Keyframes)
  const focusActor =
    rawActors[scene.camera.focusMarkId] ??
    rawActors['mark_lead'] ??
    Object.values(rawActors).find((a) => a.enabled);
  const partnerActor =
    Object.values(rawActors).find(
      (a) => a.enabled && a.markId !== (focusActor?.markId ?? 'mark_lead')
    ) ?? focusActor;

  const focusX = focusActor ? focusActor.x : 0;
  const focusZ = focusActor ? focusActor.z : 0.8;
  const focusFloorY =
    scene.stageMode === 'outdoor_world' && grid && world
      ? Math.max(sampleHeightAt(grid, focusX, focusZ), world.terrain.waterLevel + 0.05)
      : 0;

  let camPos: [number, number, number] = [0, 1.8, 5.2];
  let camTarget: [number, number, number] = [focusX, focusFloorY + 1.48, focusZ];

  const cam = scene.camera;
  if (cam.preset === 'vocal_closeup_push') {
    const yawRad = ((focusActor?.yawDeg ?? 0) * Math.PI) / 180;
    const dist = 5.6 - easedT * 0.9;
    const sweepAngle = yawRad + (-0.16 + easedT * 0.32);
    camPos = [
      focusX + Math.sin(sweepAngle) * dist,
      focusFloorY + 2.22 - easedT * 0.08,
      focusZ + Math.cos(sweepAngle) * dist,
    ];
    camTarget = [focusX, focusFloorY + 2.08, focusZ];
  } else if (cam.preset === 'two_shot_dolly') {
    const pX = partnerActor ? partnerActor.x : focusX + 1.5;
    const pZ = partnerActor ? partnerActor.z : focusZ;
    const midX = (focusX + pX) * 0.5;
    const midZ = (focusZ + pZ) * 0.5;
    const spread = Math.max(1.6, Math.hypot(pX - focusX, pZ - focusZ));
    camPos = [
      midX - 1.35 + easedT * 2.7,
      focusFloorY + 1.62,
      midZ + Math.max(3.6, spread * 1.45) - easedT * 0.45,
    ];
    camTarget = [midX, focusFloorY + 1.44, midZ];
  } else if (cam.preset === 'over_shoulder_talk') {
    const listenerX = partnerActor ? partnerActor.x : focusX + 1.6;
    const listenerZ = partnerActor ? partnerActor.z : focusZ + 0.8;
    const dx = focusX - listenerX;
    const dz = focusZ - listenerZ;
    const len = Math.max(0.5, Math.hypot(dx, dz));
    const nx = dx / len;
    const nz = dz / len;
    // Perp right offset over listener's shoulder looking directly at speaking focusActor
    const perpX = -nz;
    const perpZ = nx;
    camPos = [
      listenerX - nx * 0.85 + perpX * (0.55 + easedT * 0.18),
      focusFloorY + 1.64,
      listenerZ - nz * 0.85 + perpZ * (0.55 + easedT * 0.18),
    ];
    camTarget = [focusX, focusFloorY + 1.52, focusZ];
  } else if (cam.preset === 'chorus_crane_rise') {
    const activeList = Object.values(rawActors).filter((a) => a.enabled);
    const cx =
      activeList.length > 0
        ? activeList.reduce((s, a) => s + a.x, 0) / activeList.length
        : 0;
    const cz =
      activeList.length > 0
        ? activeList.reduce((s, a) => s + a.z, 0) / activeList.length
        : 0;
    const angle = -0.48 + easedT * 0.96;
    const dist = 6.9 - easedT * 1.1;
    camPos = [
      cx + Math.sin(angle) * dist,
      focusFloorY + 1.65 + easedT * 2.15,
      cz + Math.cos(angle) * dist,
    ];
    camTarget = [cx, focusFloorY + 1.42 + easedT * 0.18, cz];
  } else if (cam.preset === 'orbit_hero_arc') {
    const theta = -0.82 + easedT * 1.64;
    const radius = 4.8 - easedT * 0.4;
    camPos = [
      focusX + Math.sin(theta) * radius,
      focusFloorY + 1.78 + Math.sin(easedT * Math.PI) * 0.28,
      focusZ + Math.cos(theta) * radius,
    ];
    camTarget = [focusX, focusFloorY + 1.46, focusZ];
  } else {
    // 'custom_keyframes' — Exact user-authored Start->End camera & look-target coordinates
    camPos = [
      cam.startPos[0] + (cam.endPos[0] - cam.startPos[0]) * easedT,
      cam.startPos[1] + (cam.endPos[1] - cam.startPos[1]) * easedT,
      cam.startPos[2] + (cam.endPos[2] - cam.startPos[2]) * easedT,
    ];
    camTarget = [
      cam.startTarget[0] + (cam.endTarget[0] - cam.startTarget[0]) * easedT,
      cam.startTarget[1] + (cam.endTarget[1] - cam.startTarget[1]) * easedT,
      cam.startTarget[2] + (cam.endTarget[2] - cam.startTarget[2]) * easedT,
    ];
  }

  // Clamp camera safely inside architectural walls or above outdoor terrain
  if (scene.stageMode === 'indoor_room') {
    const room = getIndoorRoomPreset(scene.roomId);
    const maxX = room.widthM * 0.5 - 0.85;
    const minZ = -room.depthM * 0.5 + 0.95;
    const maxZ = room.depthM * 0.5 + 2.4;
    const maxY = room.heightM - 0.75;
    camPos = [
      Number(clamp(camPos[0], -maxX, maxX).toFixed(3)),
      Number(clamp(camPos[1], 0.85, maxY).toFixed(3)),
      Number(clamp(camPos[2], minZ, maxZ).toFixed(3)),
    ];
  } else if (grid && world) {
    const groundAtCam = Math.max(
      sampleHeightAt(grid, camPos[0], camPos[2]),
      world.terrain.waterLevel
    );
    camPos = [
      Number(camPos[0].toFixed(3)),
      Number(Math.max(camPos[1], groundAtCam + 1.35).toFixed(3)),
      Number(camPos[2].toFixed(3)),
    ];
  }

  // 3. Resolve Actor Gaze-Lock Head Yaw/Pitch relative to body yaw (Camera eye-contact vs Partner eye-contact)
  for (const act of scene.actors) {
    const frame = rawActors[act.markId];
    if (!frame || !frame.enabled) continue;
    const bodyYawRad = (frame.yawDeg * Math.PI) / 180;

    let gx = frame.x + Math.sin(bodyYawRad) * 3;
    let gy = focusFloorY + 1.55;
    let gz = frame.z + Math.cos(bodyYawRad) * 3;

    if (act.gazeTarget === 'camera') {
      gx = camPos[0];
      gy = camPos[1];
      gz = camPos[2];
    } else if (act.gazeTarget === 'partner') {
      const other = Object.values(rawActors).find(
        (o) => o.enabled && o.markId !== act.markId
      );
      if (other) {
        gx = other.x;
        gy = focusFloorY + 1.55;
        gz = other.z;
      }
    }

    const worldGazeYaw = Math.atan2(gx - frame.x, gz - frame.z);
    const relYaw = clamp(wrapAngleRad(worldGazeYaw - bodyYawRad), -0.72, 0.72);
    const horizDist = Math.max(0.6, Math.hypot(gx - frame.x, gz - frame.z));
    const relPitch = clamp(
      Math.atan2(gy - (focusFloorY + 1.55), horizDist),
      -0.38,
      0.38
    );

    frame.headLookYawRad = Number(relYaw.toFixed(4));
    frame.headLookPitchRad = Number((-relPitch + frame.viseme.headNodRad).toFixed(4));
  }

  const startFocal = clamp(cam.focalLengthMm || 35, 16, 135);
  const endFocal = clamp(cam.endFocalLengthMm || startFocal, 16, 135);
  const focalLengthMm = Number(
    (startFocal + (endFocal - startFocal) * easedT).toFixed(1)
  );
  const fovDeg = Number(focalLengthToVerticalFov(focalLengthMm).toFixed(2));
  const equivalentRigMode = resolveEquivalentRigMode(cam.preset);
  const recommendedVaceStrength = recommendWan22VaceStrength(
    Math.round(focalLengthMm),
    equivalentRigMode
  );

  return {
    sceneIndex: chosenIndex,
    sceneCount: scenes.length,
    scene,
    globalTimeSec: Number(clampedGlobal.toFixed(3)),
    totalDurationSec,
    sceneLocalSec: Number(sceneLocalSec.toFixed(3)),
    sceneProgress01: Number(sceneProgress01.toFixed(4)),
    cameraPosition: camPos,
    cameraTarget: [
      Number(camTarget[0].toFixed(3)),
      Number(camTarget[1].toFixed(3)),
      Number(camTarget[2].toFixed(3)),
    ],
    focalLengthMm,
    fovDeg,
    equivalentRigMode,
    recommendedVaceStrength,
    actors: rawActors,
    activeSubtitle: primarySubtitle,
  };
}

/**
 * Starter Template 1: Multi-Cut AI Pop Music Video Base -> Realism Overlay
 * ("I'm Here For It"-style vocal close-ups, walking two-shot call & response, and wide chorus band crane).
 */
export function createDefaultMusicVideoFilmProject(): FilmDirectorProject {
  return {
    id: 'film_ai_pop_mv_v1',
    title: 'Electric Frame — 3D Music Video Base',
    templateId: 'ai_pop_music_video',
    bpm: 124,
    letterbox: true,
    showSubtitles: true,
    vocalGuideAudio: false,
    selectedSceneId: 'scene_mv_1',
    scenes: [
      {
        id: 'scene_mv_1',
        title: 'Scene 1 · Verse Vocal Close-Up (85mm)',
        durationSec: 4.0,
        stageMode: 'indoor_room',
        roomId: 'recording_loft',
        beatFxPreset: 'starlight_motes',
        bpm: 124,
        realismOverlayPrompt:
          'Photorealistic cinema music video close-up, expressive singer in warm oak recording loft, natural skin pores, studio softbox catchlights in eyes, anamorphic 85mm shallow depth of field, 24fps film grain',
        camera: {
          preset: 'vocal_closeup_push',
          focusMarkId: 'mark_lead',
          focalLengthMm: 85,
          endFocalLengthMm: 85,
          startPos: [-1.1, 1.58, 3.6],
          endPos: [-1.25, 1.53, 2.85],
          startTarget: [-1.3, 1.54, 1.1],
          endTarget: [-1.3, 1.54, 1.2],
        },
        actors: [
          {
            markId: 'mark_lead',
            enabled: true,
            startX: -1.3,
            startZ: 1.0,
            startYawDeg: 10,
            endX: -1.25,
            endZ: 1.25,
            endYawDeg: 6,
            action: 'sing_perform',
            gazeTarget: 'camera',
            vocalMode: 'singing',
            scriptLine: 'Step out the static every frame locked in light',
            melodyContour: 'pop_hook',
            voicePitchHz: 246.94,
          },
          {
            markId: 'mark_costar',
            enabled: true,
            startX: 1.9,
            startZ: 0.2,
            startYawDeg: -24,
            endX: 1.85,
            endZ: 0.35,
            endYawDeg: -20,
            action: 'idle',
            gazeTarget: 'partner',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'duet_harmony',
            voicePitchHz: 185.0,
          },
          {
            markId: 'mark_backline',
            enabled: false,
            startX: 0,
            startZ: -2.8,
            startYawDeg: 0,
            endX: 0,
            endZ: -2.8,
            endYawDeg: 0,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'pop_hook',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_prop',
            enabled: false,
            startX: -3.2,
            startZ: -2.2,
            startYawDeg: 28,
            endX: -3.2,
            endZ: -2.2,
            endYawDeg: 28,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'pop_hook',
            voicePitchHz: 196.0,
          },
        ],
      },
      {
        id: 'scene_mv_2',
        title: 'Scene 2 · Walking Duet Call & Response (50mm)',
        durationSec: 4.5,
        stageMode: 'indoor_room',
        roomId: 'recording_loft',
        beatFxPreset: 'reflection_ripple',
        bpm: 124,
        realismOverlayPrompt:
          'Cinematic two-shot tracking dolly in studio loft, two performers walking downstage together in conversation and song, natural fabric motion, warm tungsten key light and cool twilight glass rim',
        camera: {
          preset: 'two_shot_dolly',
          focusMarkId: 'mark_costar',
          focalLengthMm: 50,
          endFocalLengthMm: 50,
          startPos: [-1.2, 1.62, 5.2],
          endPos: [1.2, 1.62, 4.7],
          startTarget: [0.1, 1.45, 0.4],
          endTarget: [0.1, 1.45, 1.6],
        },
        actors: [
          {
            markId: 'mark_lead',
            enabled: true,
            startX: -1.65,
            startZ: -0.6,
            startYawDeg: 18,
            endX: -1.15,
            endZ: 1.75,
            endYawDeg: 24,
            action: 'walk',
            gazeTarget: 'partner',
            vocalMode: 'singing',
            scriptLine: 'We block the bones first then let cinema move',
            melodyContour: 'duet_harmony',
            voicePitchHz: 261.63,
          },
          {
            markId: 'mark_costar',
            enabled: true,
            startX: 1.75,
            startZ: -0.5,
            startYawDeg: -18,
            endX: 1.25,
            endZ: 1.7,
            endYawDeg: -26,
            action: 'talk_gesture',
            gazeTarget: 'camera',
            vocalMode: 'talking',
            scriptLine: 'No random drift here every step hits the mark',
            melodyContour: 'rap_staccato',
            voicePitchHz: 164.81,
          },
          {
            markId: 'mark_backline',
            enabled: false,
            startX: 0,
            startZ: -2.8,
            startYawDeg: 0,
            endX: 0,
            endZ: -2.8,
            endYawDeg: 0,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'pop_hook',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_prop',
            enabled: false,
            startX: -3.2,
            startZ: -2.2,
            startYawDeg: 28,
            endX: -3.2,
            endZ: -2.2,
            endYawDeg: 28,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'pop_hook',
            voicePitchHz: 196.0,
          },
        ],
      },
      {
        id: 'scene_mv_3',
        title: 'Scene 3 · Full-Stage Chorus Crane (24mm)',
        durationSec: 5.0,
        stageMode: 'indoor_room',
        roomId: 'obsidian_soundstage',
        beatFxPreset: 'beat_bloom',
        bpm: 124,
        realismOverlayPrompt:
          'Wide 24mm anamorphic concert soundstage crane shot, three performers on polished obsidian cyclorama floor, dramatic volumetric fresnel backlight, synchronized choreography, photorealistic live-action music video',
        camera: {
          preset: 'chorus_crane_rise',
          focusMarkId: 'mark_lead',
          focalLengthMm: 24,
          endFocalLengthMm: 35,
          startPos: [-2.8, 1.65, 6.2],
          endPos: [2.6, 3.6, 5.2],
          startTarget: [0, 1.42, 0],
          endTarget: [0, 1.55, 0],
        },
        actors: [
          {
            markId: 'mark_lead',
            enabled: true,
            startX: -0.2,
            startZ: 1.2,
            startYawDeg: 0,
            endX: 0.0,
            endZ: 1.85,
            endYawDeg: 0,
            action: 'sing_perform',
            gazeTarget: 'camera',
            vocalMode: 'singing',
            scriptLine: 'I am here for the vision real motion underneath',
            melodyContour: 'pop_hook',
            voicePitchHz: 293.66,
          },
          {
            markId: 'mark_costar',
            enabled: true,
            startX: 2.6,
            startZ: 0.1,
            startYawDeg: -18,
            endX: 2.2,
            endZ: 0.85,
            endYawDeg: -14,
            action: 'sing_perform',
            gazeTarget: 'camera',
            vocalMode: 'singing',
            scriptLine: 'I am here for the vision real motion underneath',
            melodyContour: 'duet_harmony',
            voicePitchHz: 220.0,
          },
          {
            markId: 'mark_backline',
            enabled: true,
            startX: -2.5,
            startZ: -1.6,
            startYawDeg: 14,
            endX: -2.1,
            endZ: -1.1,
            endYawDeg: 10,
            action: 'surge',
            gazeTarget: 'camera',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'pop_hook',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_prop',
            enabled: false,
            startX: 0.2,
            startZ: -3.2,
            startYawDeg: 0,
            endX: 0.2,
            endZ: -3.2,
            endYawDeg: 0,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'pop_hook',
            voicePitchHz: 196.0,
          },
        ],
      },
      {
        id: 'scene_mv_4',
        title: 'Scene 4 · Vaulted Finale Orbit (35mm)',
        durationSec: 4.0,
        stageMode: 'indoor_room',
        roomId: 'cathedral_hall',
        beatFxPreset: 'aurora_ribbons',
        bpm: 124,
        realismOverlayPrompt:
          '35mm cinema orbit shot inside fluted stone vaulted atrium, golden clerestory shafts, two singers center frame in emotional final chorus pose, Kodak Vision3 500T film realism',
        camera: {
          preset: 'orbit_hero_arc',
          focusMarkId: 'mark_lead',
          focalLengthMm: 35,
          endFocalLengthMm: 50,
          startPos: [-3.4, 1.85, 4.2],
          endPos: [3.4, 1.95, 3.9],
          startTarget: [0, 1.46, 0.8],
          endTarget: [0, 1.48, 0.8],
        },
        actors: [
          {
            markId: 'mark_lead',
            enabled: true,
            startX: -0.95,
            startZ: 0.85,
            startYawDeg: 16,
            endX: -0.75,
            endZ: 0.95,
            endYawDeg: 22,
            action: 'reach',
            gazeTarget: 'camera',
            vocalMode: 'singing',
            scriptLine: 'Hold the final frame now roll the realism pass',
            melodyContour: 'ballad_sustain',
            voicePitchHz: 261.63,
          },
          {
            markId: 'mark_costar',
            enabled: true,
            startX: 0.95,
            startZ: 0.85,
            startYawDeg: -16,
            endX: 0.75,
            endZ: 0.95,
            endYawDeg: -22,
            action: 'sing_perform',
            gazeTarget: 'partner',
            vocalMode: 'singing',
            scriptLine: 'Hold the final frame now roll the realism pass',
            melodyContour: 'duet_harmony',
            voicePitchHz: 196.0,
          },
          {
            markId: 'mark_backline',
            enabled: false,
            startX: 0,
            startZ: -2.8,
            startYawDeg: 0,
            endX: 0,
            endZ: -2.8,
            endYawDeg: 0,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'pop_hook',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_prop',
            enabled: false,
            startX: -3.2,
            startZ: -2.2,
            startYawDeg: 28,
            endX: -3.2,
            endZ: -2.2,
            endYawDeg: 28,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'pop_hook',
            voicePitchHz: 196.0,
          },
        ],
      },
    ],
  };
}

/**
 * Starter Template 2: Dramatic Narrative Shot / Reverse-Shot Dialogue Cut
 */
export function createDialogueSceneFilmProject(): FilmDirectorProject {
  return {
    id: 'film_dialogue_cut_v1',
    title: 'Midnight Workshop — Dialogue Scene Cut',
    templateId: 'narrative_dialogue',
    bpm: 96,
    letterbox: true,
    showSubtitles: true,
    vocalGuideAudio: false,
    selectedSceneId: 'scene_dlg_1',
    scenes: [
      {
        id: 'scene_dlg_1',
        title: 'Shot 1 · Establishing Walk-In (35mm)',
        durationSec: 4.0,
        stageMode: 'indoor_room',
        roomId: 'barn_workshop',
        beatFxPreset: 'off',
        bpm: 96,
        realismOverlayPrompt:
          '35mm cinema establishing two-shot inside warm cedar timber barn workshop, string lanterns overhead, two characters walking toward center mark, realistic atmospheric dust motes',
        camera: {
          preset: 'two_shot_dolly',
          focusMarkId: 'mark_lead',
          focalLengthMm: 35,
          endFocalLengthMm: 35,
          startPos: [-1.4, 1.7, 5.4],
          endPos: [0.8, 1.65, 4.8],
          startTarget: [0, 1.45, 0.5],
          endTarget: [0, 1.45, 0.9],
        },
        actors: [
          {
            markId: 'mark_lead',
            enabled: true,
            startX: -2.6,
            startZ: -0.4,
            startYawDeg: 42,
            endX: -1.15,
            endZ: 0.9,
            endYawDeg: 32,
            action: 'walk',
            gazeTarget: 'partner',
            vocalMode: 'talking',
            scriptLine: 'You brought the blueprint before the storm hit the ridge',
            melodyContour: 'natural_speech',
            voicePitchHz: 196.0,
          },
          {
            markId: 'mark_costar',
            enabled: true,
            startX: 1.5,
            startZ: 0.85,
            startYawDeg: -32,
            endX: 1.25,
            endZ: 0.9,
            endYawDeg: -34,
            action: 'turn_to_partner',
            gazeTarget: 'partner',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_backline',
            enabled: false,
            startX: 0,
            startZ: -2.8,
            startYawDeg: 0,
            endX: 0,
            endZ: -2.8,
            endYawDeg: 0,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_prop',
            enabled: false,
            startX: -3.2,
            startZ: -2.2,
            startYawDeg: 20,
            endX: -3.2,
            endZ: -2.2,
            endYawDeg: 20,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 196.0,
          },
        ],
      },
      {
        id: 'scene_dlg_2',
        title: 'Shot 2 · Co-Star Over-Shoulder Reply (50mm)',
        durationSec: 4.0,
        stageMode: 'indoor_room',
        roomId: 'barn_workshop',
        beatFxPreset: 'off',
        bpm: 96,
        realismOverlayPrompt:
          '50mm over-the-shoulder cinema dialogue shot, foreground shoulder silhouette in soft bokeh, crisp focus on speaker gesturing naturally in warm lantern key light',
        camera: {
          preset: 'over_shoulder_talk',
          focusMarkId: 'mark_costar',
          focalLengthMm: 50,
          endFocalLengthMm: 50,
          startPos: [-1.7, 1.64, 1.35],
          endPos: [-1.55, 1.64, 1.45],
          startTarget: [1.25, 1.52, 0.9],
          endTarget: [1.25, 1.52, 0.9],
        },
        actors: [
          {
            markId: 'mark_lead',
            enabled: true,
            startX: -1.15,
            startZ: 0.9,
            startYawDeg: 34,
            endX: -1.15,
            endZ: 0.9,
            endYawDeg: 34,
            action: 'idle',
            gazeTarget: 'partner',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 196.0,
          },
          {
            markId: 'mark_costar',
            enabled: true,
            startX: 1.25,
            startZ: 0.9,
            startYawDeg: -34,
            endX: 1.15,
            endZ: 0.92,
            endYawDeg: -36,
            action: 'talk_gesture',
            gazeTarget: 'partner',
            vocalMode: 'talking',
            scriptLine: 'Every camera rail and actor mark is already locked in place',
            melodyContour: 'natural_speech',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_backline',
            enabled: false,
            startX: 0,
            startZ: -2.8,
            startYawDeg: 0,
            endX: 0,
            endZ: -2.8,
            endYawDeg: 0,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_prop',
            enabled: false,
            startX: -3.2,
            startZ: -2.2,
            startYawDeg: 20,
            endX: -3.2,
            endZ: -2.2,
            endYawDeg: 20,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 196.0,
          },
        ],
      },
      {
        id: 'scene_dlg_3',
        title: 'Shot 3 · Lead Close-Up Decision (85mm)',
        durationSec: 3.5,
        stageMode: 'indoor_room',
        roomId: 'barn_workshop',
        beatFxPreset: 'starlight_motes',
        bpm: 96,
        realismOverlayPrompt:
          '85mm dramatic close-up push-in on lead character looking toward camera, subtle golden rim light, natural facial expression and lip synchronization',
        camera: {
          preset: 'vocal_closeup_push',
          focusMarkId: 'mark_lead',
          focalLengthMm: 85,
          endFocalLengthMm: 85,
          startPos: [-0.8, 1.58, 3.1],
          endPos: [-0.95, 1.54, 2.55],
          startTarget: [-1.15, 1.54, 0.9],
          endTarget: [-1.15, 1.54, 0.9],
        },
        actors: [
          {
            markId: 'mark_lead',
            enabled: true,
            startX: -1.15,
            startZ: 0.9,
            startYawDeg: 28,
            endX: -1.1,
            endZ: 1.05,
            endYawDeg: 8,
            action: 'reach',
            gazeTarget: 'camera',
            vocalMode: 'talking',
            scriptLine: 'Then light the stage and roll scene one',
            melodyContour: 'natural_speech',
            voicePitchHz: 196.0,
          },
          {
            markId: 'mark_costar',
            enabled: true,
            startX: 1.15,
            startZ: 0.92,
            startYawDeg: -36,
            endX: 1.15,
            endZ: 0.92,
            endYawDeg: -36,
            action: 'idle',
            gazeTarget: 'partner',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_backline',
            enabled: false,
            startX: 0,
            startZ: -2.8,
            startYawDeg: 0,
            endX: 0,
            endZ: -2.8,
            endYawDeg: 0,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 146.83,
          },
          {
            markId: 'mark_prop',
            enabled: false,
            startX: -3.2,
            startZ: -2.2,
            startYawDeg: 20,
            endX: -3.2,
            endZ: -2.2,
            endYawDeg: 20,
            action: 'idle',
            gazeTarget: 'forward',
            vocalMode: 'silent',
            scriptLine: '',
            melodyContour: 'natural_speech',
            voicePitchHz: 196.0,
          },
        ],
      },
    ],
  };
}

export function duplicateFilmScene(
  project: FilmDirectorProject,
  sceneId: string
): FilmDirectorProject {
  const idx = project.scenes.findIndex((s) => s.id === sceneId);
  const source = project.scenes[idx] ?? project.scenes[project.scenes.length - 1];
  if (!source) return project;

  const newId = `scene_${Date.now()}_${Math.floor(Math.random() * 999)}`;
  const copy: FilmDirectorScene = {
    ...structuredClone(source),
    id: newId,
    title: `Scene ${project.scenes.length + 1} · ${source.title.replace(/^Scene \d+\s*·\s*|^Shot \d+\s*·\s*/i, '')}`,
  };
  const nextScenes = [...project.scenes];
  nextScenes.splice(idx + 1, 0, copy);
  return {
    ...project,
    selectedSceneId: newId,
    scenes: nextScenes,
  };
}
