/**
 * Deterministic Song-Length Clip Builder for NorthBarn Film Studio.
 *
 * Generates contiguous, beat-grid-aligned `FilmSceneBlockCard` clips covering
 * the full duration of any song (4s .. 900s, up to `MAX_BEAT_NUMBER = 96` clips)
 * while respecting Wan 2.2 VACE render duration bounds (2.0s .. 12.0s),
 * valid VACE motion adherence (`0.62 | 0.72 | 0.82`), and Silent Acting Lock.
 *
 * Zero external dependencies so both browser bundles and Node tests can import directly.
 */

import {
  STUDIO_VISUAL_ASSETS,
  type FilmSceneBlockCard,
} from './northBarnStudioStore';
import { clampShotPackBpm } from './shotPackGuardrails';
import { MAX_BEAT_NUMBER } from './studioValidators';

export type SongClipPacingMode =
  | 'auto_energy'
  | 'cinematic_breathing'
  | 'balanced_musical'
  | 'high_energy_cuts';

export interface SongClipStemEnvelopes44 {
  drums: number[];
  bass: number[];
  melodics: number[];
  vocals: number[];
}

export interface BuildSongLengthFilmScenesOptions {
  durationSec: number;
  bpm?: number;
  pacingMode?: SongClipPacingMode;
  stemEnvelopes44?: SongClipStemEnvelopes44 | null;
  storyOrConceptText?: string;
  projectTitle?: string;
  silentActingLocked?: boolean;
  existingScenes?: FilmSceneBlockCard[];
  /**
   * When true (default whenever `existingScenes` is passed), preserves existing
   * custom `title`, `directorPrompt`, and `continuityLock` per beatNumber.
   * Set to `false` when rebuilding clips to match a new song or updated story
   * blueprint so every clip gets fresh beat-matched titles & prompts while
   * still retaining any captured 3D snaps/control videos.
   */
  preserveExistingPrompts?: boolean;
  /**
   * When true, falls back to canonical *Where Starlight Falls* preset artwork
   * when an existing scene has no `paintedPreviewUrl`. Defaults to `false` so
   * non-Starlight projects keep `paintedPreviewUrl` as `''`.
   */
  useStarlightPresetPreviews?: boolean;
}

export const SONG_CLIP_MIN_DURATION_SEC = 2.0;
export const SONG_CLIP_MAX_DURATION_SEC = 12.0;
export const SONG_DURATION_MIN_SEC = 4;
export const SONG_DURATION_MAX_SEC = 900;

export const SONG_CLIP_PACING_LABELS: Record<SongClipPacingMode, string> = {
  auto_energy: 'Auto Musical Energy',
  cinematic_breathing: 'Cinematic Breathing',
  balanced_musical: 'Balanced Musical',
  high_energy_cuts: 'High-Energy Cuts',
};

export function clampBpm(rawBpm?: number): number {
  return clampShotPackBpm(
    typeof rawBpm === 'number' ? rawBpm : 120,
    120
  );
}

interface CinematographyPreset {
  shotScale: string;
  cameraMove: string;
  vaceStrength: 0.62 | 0.72 | 0.82;
  sceneKey: FilmSceneBlockCard['sceneKey'];
  previewUrl: string;
}

const CINEMATOGRAPHY_PRESETS: readonly CinematographyPreset[] = [
  {
    shotScale: 'Wide Establishing (24mm)',
    cameraMove: 'Slow Anamorphic Push-In Across Horizon',
    vaceStrength: 0.82,
    sceneKey: 'clearing',
    previewUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
  },
  {
    shotScale: 'Medium Two-Shot (35mm)',
    cameraMove: 'Lateral Parallax Tracking Glide',
    vaceStrength: 0.72,
    sceneKey: 'lantern',
    previewUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
  },
  {
    shotScale: 'Emotional Close-Up (50mm)',
    cameraMove: 'Intimate 50mm Slow Dolly & Gaze Shift',
    vaceStrength: 0.62,
    sceneKey: 'rimlight',
    previewUrl: STUDIO_VISUAL_ASSETS.castAiylaSinger,
  },
  {
    shotScale: 'Dynamic Tracking Wide (28mm)',
    cameraMove: 'Low-Angle Rhythm Sweep Dolly',
    vaceStrength: 0.82,
    sceneKey: 'shoreline',
    previewUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
  },
  {
    shotScale: 'Hero Action Medium-Wide (32mm)',
    cameraMove: 'Downbeat Orbit Around Center Staging',
    vaceStrength: 0.72,
    sceneKey: 'rimlight',
    previewUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
  },
  {
    shotScale: 'Intimate Character Portrait (50mm)',
    cameraMove: 'Gentle Pedestal Lift on Subtle Gesture',
    vaceStrength: 0.62,
    sceneKey: 'lantern',
    previewUrl: STUDIO_VISUAL_ASSETS.castTwilightRanger,
  },
  {
    shotScale: 'Architectural Wide (24mm)',
    cameraMove: 'Crane Descent Over Atmospheric Landscape',
    vaceStrength: 0.82,
    sceneKey: 'clearing',
    previewUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
  },
  {
    shotScale: 'Steadicam Medium (35mm)',
    cameraMove: 'Continuous Arc Through Chiaroscuro Rim-Light',
    vaceStrength: 0.72,
    sceneKey: 'shoreline',
    previewUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
  },
];

function round3(value: number): number {
  return Number(value.toFixed(3));
}

function clampDurationSec(raw: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 180;
  }
  return round3(
    Math.min(SONG_DURATION_MAX_SEC, Math.max(SONG_DURATION_MIN_SEC, raw))
  );
}

function resolveActMeta(progress: number): {
  actLabel: string;
  sectionName: string;
  defaultEnergy: number;
} {
  if (progress < 0.22) {
    return {
      actLabel: 'Act I — Intro',
      sectionName: 'Atmospheric Opening',
      defaultEnergy: 0.22,
    };
  }
  if (progress < 0.52) {
    return {
      actLabel: 'Act II — Rising Build',
      sectionName: 'Momentum & Tension',
      defaultEnergy: 0.6,
    };
  }
  if (progress < 0.82) {
    return {
      actLabel: 'Act III — Peak Chorus',
      sectionName: 'Full-Energy Climax',
      defaultEnergy: 0.92,
    };
  }
  return {
    actLabel: 'Act IV — Resolution / Outro',
    sectionName: 'Grounded Resolve',
    defaultEnergy: 0.25,
  };
}

function sampleEnergyAtProgress(
  progress: number,
  stemEnvelopes44?: SongClipStemEnvelopes44 | null
): number {
  const clampedProgress = Math.min(1, Math.max(0, progress));
  if (
    stemEnvelopes44 &&
    Array.isArray(stemEnvelopes44.drums) &&
    stemEnvelopes44.drums.length > 0
  ) {
    const readLane = (lane?: number[]): number => {
      if (!Array.isArray(lane) || lane.length === 0) return 0;
      const idx = Math.min(
        lane.length - 1,
        Math.max(0, Math.floor(clampedProgress * lane.length))
      );
      const val = lane[idx];
      return typeof val === 'number' && Number.isFinite(val)
        ? Math.min(1, Math.max(0, val))
        : 0;
    };
    const drums = readLane(stemEnvelopes44.drums);
    const bass = readLane(stemEnvelopes44.bass);
    const melodics = readLane(stemEnvelopes44.melodics);
    const vocals = readLane(stemEnvelopes44.vocals);
    const weighted = drums * 0.45 + bass * 0.25 + melodics * 0.15 + vocals * 0.15;
    if (weighted > 0.01) {
      return Math.min(1, Math.max(0, weighted));
    }
  }
  return resolveActMeta(clampedProgress).defaultEnergy;
}

function targetClipDurationForEnergy(
  pacingMode: SongClipPacingMode,
  energy: number
): number {
  const clampedEnergy = Math.min(1, Math.max(0, energy));
  switch (pacingMode) {
    case 'cinematic_breathing':
      // Calm, lingering holds (~6.2s .. 8.8s)
      return 8.8 - clampedEnergy * 2.6;
    case 'balanced_musical':
      // Steady musical phrasing (~4.2s .. 6.2s)
      return 6.2 - clampedEnergy * 2.0;
    case 'high_energy_cuts':
      // Rapid rhythmic cuts (~2.4s .. 3.8s)
      return 3.8 - clampedEnergy * 1.4;
    case 'auto_energy':
    default:
      // Quiet intro/outro (~7.4s) -> high-energy chorus (~2.8s)
      return 7.4 - clampedEnergy * 4.6;
  }
}

function sanitizeSilentActingText(text: string): string {
  return text
    .replace(/\b(singing lyrics|lip[- ]?sync(?:ing)?|mouthing words|belting vocals|open[- ]mouth singing)\b/gi, 'silent expressive acting')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractStoryExcerpts(storyOrConceptText?: string): string[] {
  if (!storyOrConceptText || !storyOrConceptText.trim()) {
    return [];
  }
  const chunks = storyOrConceptText
    .split(/[\n\r]+|(?<=[.!?])\s+/)
    .map((s) => s.replace(/^\[[^\]]+\]\s*/, '').trim())
    .filter((s) => s.length >= 14);
  return chunks.slice(0, 24);
}

function snapCutToBeatGrid(
  rawCutSec: number,
  beatSec: number,
  minAllowedSec: number,
  maxAllowedSec: number
): number {
  const minBeatIdx = Math.ceil((minAllowedSec - 1e-6) / beatSec);
  const maxBeatIdx = Math.floor((maxAllowedSec + 1e-6) / beatSec);

  if (minBeatIdx <= maxBeatIdx) {
    const idealBeatIdx = Math.round(rawCutSec / beatSec);
    const clampedBeatIdx = Math.min(
      maxBeatIdx,
      Math.max(minBeatIdx, idealBeatIdx)
    );
    return round3(clampedBeatIdx * beatSec);
  }

  // Fallback only if no beat falls inside [minAllowedSec, maxAllowedSec]
  return round3(
    Math.min(maxAllowedSec, Math.max(minAllowedSec, rawCutSec))
  );
}

function computeCutBoundaries(
  durationSec: number,
  bpm: number,
  pacingMode: SongClipPacingMode,
  stemEnvelopes44?: SongClipStemEnvelopes44 | null
): number[] {
  if (durationSec < 4.5) {
    return [0, durationSec];
  }

  const beatSec = 60 / bpm;
  const minAvgForCap = durationSec / MAX_BEAT_NUMBER;

  // Estimate average raw target across 16 sample points so long songs scale smoothly
  let rawSum = 0;
  const sampleCount = 16;
  for (let i = 0; i < sampleCount; i++) {
    const p = (i + 0.5) / sampleCount;
    const e = sampleEnergyAtProgress(p, stemEnvelopes44);
    rawSum += targetClipDurationForEnergy(pacingMode, e);
  }
  const avgRawTarget = rawSum / sampleCount;
  // Scale factor >= 1.0 so clip count stays comfortably <= MAX_BEAT_NUMBER
  const scaleFactor =
    avgRawTarget > 0 && minAvgForCap > avgRawTarget * 0.92
      ? (minAvgForCap * 1.06) / avgRawTarget
      : 1.0;

  const boundaries: number[] = [0];
  let cursorSec = 0;

  while (cursorSec < durationSec - 1e-6) {
    const clipsCreated = boundaries.length - 1;
    const remainingClipsBudget = MAX_BEAT_NUMBER - clipsCreated;
    const remainingSec = round3(durationSec - cursorSec);

    if (
      remainingClipsBudget <= 1 ||
      remainingSec <= SONG_CLIP_MIN_DURATION_SEC * 2
    ) {
      boundaries.push(durationSec);
      break;
    }

    const progress = cursorSec / durationSec;
    const energy = sampleEnergyAtProgress(progress, stemEnvelopes44);
    const desiredLen = Math.min(
      SONG_CLIP_MAX_DURATION_SEC,
      Math.max(
        SONG_CLIP_MIN_DURATION_SEC,
        targetClipDurationForEnergy(pacingMode, energy) * scaleFactor
      )
    );

    if (
      remainingSec <= SONG_CLIP_MAX_DURATION_SEC &&
      remainingSec <= desiredLen * 1.32
    ) {
      boundaries.push(durationSec);
      break;
    }

    // Ensure the remaining timeline after this cut can be covered within remainingClipsBudget - 1 clips
    const clipsAfterThis = remainingClipsBudget - 1;
    const minCutForBudget =
      durationSec - clipsAfterThis * SONG_CLIP_MAX_DURATION_SEC;
    const minAllowedSec = Math.max(
      cursorSec + SONG_CLIP_MIN_DURATION_SEC,
      minCutForBudget
    );
    const maxAllowedSec = Math.min(
      cursorSec + SONG_CLIP_MAX_DURATION_SEC,
      durationSec - SONG_CLIP_MIN_DURATION_SEC
    );

    if (minAllowedSec > maxAllowedSec + 1e-6) {
      boundaries.push(durationSec);
      break;
    }

    const nextCut = snapCutToBeatGrid(
      cursorSec + desiredLen,
      beatSec,
      minAllowedSec,
      maxAllowedSec
    );

    if (nextCut <= cursorSec + 1e-6 || nextCut >= durationSec - 1e-6) {
      boundaries.push(durationSec);
      break;
    }

    boundaries.push(nextCut);
    cursorSec = nextCut;
  }

  // Final safety check: guarantee exact end boundary
  if (boundaries[boundaries.length - 1] !== durationSec) {
    boundaries[boundaries.length - 1] = durationSec;
  }

  return boundaries;
}

/**
 * Builds deterministic, beat-grid-aligned `FilmSceneBlockCard` clips spanning
 * `0 .. durationSec` for any song length (4s .. 900s, capped at `MAX_BEAT_NUMBER = 96`).
 */
export function buildSongLengthFilmScenes(
  options: BuildSongLengthFilmScenesOptions
): FilmSceneBlockCard[] {
  const durationSec = clampDurationSec(options.durationSec);
  const bpm = clampBpm(options.bpm);
  const pacingMode: SongClipPacingMode = options.pacingMode ?? 'auto_energy';
  const silentActingLocked = options.silentActingLocked ?? true;
  const preserveExistingPrompts = options.preserveExistingPrompts ?? true;
  const useStarlightPresetPreviews =
    options.useStarlightPresetPreviews === true;
  const projectTitle =
    options.projectTitle?.trim() || 'Untitled Music Video';
  const storyExcerpts = extractStoryExcerpts(options.storyOrConceptText);
  const existingByBeat = new Map<number, FilmSceneBlockCard>();
  if (Array.isArray(options.existingScenes)) {
    for (const sc of options.existingScenes) {
      existingByBeat.set(sc.beatNumber, sc);
    }
  }

  const boundaries = computeCutBoundaries(
    durationSec,
    bpm,
    pacingMode,
    options.stemEnvelopes44
  );

  const totalClips = boundaries.length - 1;
  const scenes: FilmSceneBlockCard[] = [];

  for (let i = 0; i < totalClips; i++) {
    const beatNumber = i + 1;
    const startSec = boundaries[i];
    const endSec = boundaries[i + 1];
    const midProgress = ((startSec + endSec) * 0.5) / durationSec;
    const actMeta = resolveActMeta(midProgress);
    const energy = sampleEnergyAtProgress(midProgress, options.stemEnvelopes44);
    const existing = existingByBeat.get(beatNumber);

    // Pick cinematography preset; bias close-ups for quieter/intimate moments and wides for peaks
    const presetBaseIdx =
      energy >= 0.78
        ? (i * 2 + 3) % CINEMATOGRAPHY_PRESETS.length
        : energy <= 0.3
          ? (i * 2) % CINEMATOGRAPHY_PRESETS.length
          : i % CINEMATOGRAPHY_PRESETS.length;
    const preset = CINEMATOGRAPHY_PRESETS[presetBaseIdx];

    const excerpt =
      storyExcerpts.length > 0
        ? storyExcerpts[i % storyExcerpts.length]
        : `${projectTitle} — ${actMeta.sectionName.toLowerCase()} visual beat synced to ${bpm} BPM.`;

    const silentClause = silentActingLocked
      ? 'Silent acting with closed lips and expressive eyes (zero lip-sync).'
      : 'Expressive cinematic performance aligned to the musical phrasing.';

    const generatedPrompt = sanitizeSilentActingText(
      `${actMeta.sectionName}: ${excerpt} ${preset.cameraMove}. ${silentClause}`
    );

    const directorPrompt =
      preserveExistingPrompts && existing?.directorPrompt?.trim()
        ? silentActingLocked
          ? sanitizeSilentActingText(existing.directorPrompt)
          : existing.directorPrompt.trim()
        : generatedPrompt;

    const continuityLock =
      preserveExistingPrompts && existing?.continuityLock?.trim()
        ? existing.continuityLock.trim()
        : `${projectTitle} · ${actMeta.actLabel} · Ruskin <= 84% · ${
            silentActingLocked ? 'Silent Acting Locked' : 'Performance Open'
          }`;

    const title =
      preserveExistingPrompts && existing?.title?.trim()
        ? existing.title.trim()
        : `${actMeta.sectionName} #${beatNumber}`;

    scenes.push({
      id: existing?.id || `scene_beat_${beatNumber}`,
      beatNumber,
      actLabel: actMeta.actLabel,
      title,
      startSec,
      endSec,
      shotScale: existing?.shotScale || preset.shotScale,
      cameraMove: existing?.cameraMove || preset.cameraMove,
      vaceStrength: existing?.vaceStrength ?? preset.vaceStrength,
      directorPrompt,
      continuityLock,
      paintedPreviewUrl:
        (existing?.paintedPreviewUrl?.trim()
          ? existing.paintedPreviewUrl
          : '') || (useStarlightPresetPreviews ? preset.previewUrl : ''),
      sceneKey: existing?.sceneKey ?? preset.sceneKey,
      criticScore: existing?.criticScore ?? null,
      criticStatus: existing?.criticStatus ?? 'unverified',
      criticNote:
        existing?.criticNote ||
        'Pending Blind Continuity Critic audit — stage 3D anchors and run critic to verify.',
      ...(existing?.runpodJobId ? { runpodJobId: existing.runpodJobId } : {}),
      ...(existing?.start3DSnapUrl
        ? { start3DSnapUrl: existing.start3DSnapUrl }
        : {}),
      ...(existing?.end3DSnapUrl ? { end3DSnapUrl: existing.end3DSnapUrl } : {}),
      ...(existing?.aov3DSnapUrl ? { aov3DSnapUrl: existing.aov3DSnapUrl } : {}),
      ...(existing?.controlVideoDataUrl
        ? { controlVideoDataUrl: existing.controlVideoDataUrl }
        : {}),
      ...(existing?.controlVideoFilename
        ? { controlVideoFilename: existing.controlVideoFilename }
        : {}),
      ...(existing?.controlVideoDurationSec !== undefined
        ? { controlVideoDurationSec: existing.controlVideoDurationSec }
        : {}),
      ...(existing?.controlVideoFrameCount !== undefined
        ? { controlVideoFrameCount: existing.controlVideoFrameCount }
        : {}),
      ...(existing?.start3DSnapUrl9x16
        ? { start3DSnapUrl9x16: existing.start3DSnapUrl9x16 }
        : {}),
      ...(existing?.end3DSnapUrl9x16
        ? { end3DSnapUrl9x16: existing.end3DSnapUrl9x16 }
        : {}),
      ...(existing?.aov3DSnapUrl9x16
        ? { aov3DSnapUrl9x16: existing.aov3DSnapUrl9x16 }
        : {}),
      ...(existing?.controlVideoDataUrl9x16
        ? { controlVideoDataUrl9x16: existing.controlVideoDataUrl9x16 }
        : {}),
      ...(existing?.controlVideoFilename9x16
        ? { controlVideoFilename9x16: existing.controlVideoFilename9x16 }
        : {}),
      ...(existing?.controlVideoDurationSec9x16 !== undefined
        ? { controlVideoDurationSec9x16: existing.controlVideoDurationSec9x16 }
        : {}),
      ...(existing?.controlVideoFrameCount9x16 !== undefined
        ? { controlVideoFrameCount9x16: existing.controlVideoFrameCount9x16 }
        : {}),
      ...(existing?.takes ? { takes: existing.takes } : {}),
      ...(existing?.activeTakeId ? { activeTakeId: existing.activeTakeId } : {}),
      ...(existing?.renderedClipFile16x9
        ? { renderedClipFile16x9: existing.renderedClipFile16x9 }
        : {}),
      ...(existing?.renderedClipFile9x16
        ? { renderedClipFile9x16: existing.renderedClipFile9x16 }
        : {}),
    });
  }

  return scenes;
}
