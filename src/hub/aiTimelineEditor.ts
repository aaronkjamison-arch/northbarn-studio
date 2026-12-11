import type { FilmSceneBlockCard, FilmSceneTake } from './northBarnStudioStore';
import { stripInlineBase64FromFilmScene } from './filmMediaOffload';
import type { StemLaneId } from './projectMediaStore';
import {
  DomainValidationError,
  MAX_BEAT_NUMBER,
  parseBeatNumber,
} from './studioValidators';

export const MIN_CLIP_DURATION_SEC = 1.0;
export const MAX_STITCH_CLIP_DURATION_SEC = 60;
export const MAX_STITCH_TOTAL_DURATION_SEC = 900;

export const VALID_FILM_COLOR_LOOKS = [
  'Mythic Oil Kodak 2383 Chiaroscuro (Ruskin <= 80%)',
  'Indigo Starlight & Warm Birch-Amber Split',
  'Silver Moonlight High-Contrast Chiaroscuro',
] as const;

export type ValidFilmColorLook = (typeof VALID_FILM_COLOR_LOOKS)[number];

export const DEFAULT_FILM_COLOR_LOOK: ValidFilmColorLook =
  VALID_FILM_COLOR_LOOKS[0];

export type StemEnvelopeMap = Partial<Record<StemLaneId, number[]>>;

export type AiTimelineEditOp =
  | {
      op: 'pace_to_song_energy';
      intensity?: 'gentle' | 'balanced' | 'punchy';
    }
  | {
      op: 'split_clip_at_beat';
      beatNumber: number;
      splitSec?: number;
    }
  | {
      op: 'merge_adjacent_clips';
      beatNumber: number;
    }
  | {
      op: 'nudge_cut_beats';
      beatNumber: number;
      deltaBeats: number;
      edge?: 'end' | 'start';
    }
  | {
      op: 'select_clip_take';
      beatNumber: number;
      takeIndex?: number;
      takeId?: string;
    }
  | {
      op: 'reorder_clips';
      fromBeatNumber: number;
      toBeatNumber: number;
      swap?: boolean;
    }
  | {
      op: 'set_color_look';
      colorLook: string;
    };

export const VALID_AI_TIMELINE_EDIT_OP_NAMES = [
  'pace_to_song_energy',
  'split_clip_at_beat',
  'merge_adjacent_clips',
  'nudge_cut_beats',
  'select_clip_take',
  'reorder_clips',
  'set_color_look',
] as const;

export function parseTimelineScenesInput(
  raw: unknown,
  field = 'scenes'
): FilmSceneBlockCard[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}: expected a non-empty array of timeline scenes.`
    );
  }
  if (raw.length > MAX_BEAT_NUMBER) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}: timeline cannot exceed ${MAX_BEAT_NUMBER} clips (received ${raw.length}).`
    );
  }
  let totalDurationSec = 0;
  const scenes = raw.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new DomainValidationError(
        `${field}[${idx}]`,
        `Invalid ${field}[${idx}]: expected a scene object.`
      );
    }
    const rec = item as Partial<FilmSceneBlockCard>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) {
      throw new DomainValidationError(
        `${field}[${idx}].id`,
        `Invalid ${field}[${idx}].id: non-empty string id is required.`
      );
    }
    if (typeof rec.title !== 'string' || !rec.title.trim()) {
      throw new DomainValidationError(
        `${field}[${idx}].title`,
        `Invalid ${field}[${idx}].title: non-empty string title is required.`
      );
    }
    parseBeatNumber(rec.beatNumber, `${field}[${idx}].beatNumber`);
    if (
      typeof rec.startSec !== 'number' ||
      !Number.isFinite(rec.startSec) ||
      rec.startSec < 0
    ) {
      throw new DomainValidationError(
        `${field}[${idx}].startSec`,
        `Invalid ${field}[${idx}].startSec: finite non-negative number is required.`
      );
    }
    if (
      typeof rec.endSec !== 'number' ||
      !Number.isFinite(rec.endSec) ||
      rec.endSec <= rec.startSec
    ) {
      throw new DomainValidationError(
        `${field}[${idx}].endSec`,
        `Invalid ${field}[${idx}].endSec: must be a finite number greater than startSec.`
      );
    }
    const clipDurationSec = rec.endSec - rec.startSec;
    if (
      !Number.isFinite(clipDurationSec) ||
      clipDurationSec > MAX_STITCH_CLIP_DURATION_SEC
    ) {
      throw new DomainValidationError(
        `${field}[${idx}].endSec`,
        `Invalid ${field}[${idx}]: clip duration (${clipDurationSec.toFixed(2)}s) exceeds maximum ${MAX_STITCH_CLIP_DURATION_SEC}s.`
      );
    }
    totalDurationSec += Math.max(MIN_CLIP_DURATION_SEC, clipDurationSec);
    return rec as FilmSceneBlockCard;
  });

  if (
    !Number.isFinite(totalDurationSec) ||
    totalDurationSec > MAX_STITCH_TOTAL_DURATION_SEC
  ) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}: total timeline duration (${totalDurationSec.toFixed(2)}s) exceeds maximum ${MAX_STITCH_TOTAL_DURATION_SEC}s.`
    );
  }

  return scenes;
}

export function parseAiTimelineEditOps(
  raw: unknown,
  field = 'ops'
): AiTimelineEditOp[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 32) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}: expected 1..32 AI timeline edit operations.`
    );
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new DomainValidationError(
        `${field}[${idx}]`,
        `Invalid ${field}[${idx}]: expected an operation object.`
      );
    }
    const rec = item as Record<string, unknown>;
    const opName = rec.op;
    if (opName === 'pace_to_song_energy') {
      if (
        rec.intensity !== undefined &&
        rec.intensity !== 'gentle' &&
        rec.intensity !== 'balanced' &&
        rec.intensity !== 'punchy'
      ) {
        throw new DomainValidationError(
          `${field}[${idx}].intensity`,
          `Invalid ${field}[${idx}].intensity. Allowed values: gentle, balanced, punchy.`,
          { allowedValues: ['gentle', 'balanced', 'punchy'] }
        );
      }
      return {
        op: 'pace_to_song_energy',
        ...(rec.intensity ? { intensity: rec.intensity } : {}),
      };
    }
    if (opName === 'split_clip_at_beat') {
      const beatNumber = parseBeatNumber(
        rec.beatNumber,
        `${field}[${idx}].beatNumber`
      );
      if (
        rec.splitSec !== undefined &&
        (typeof rec.splitSec !== 'number' ||
          !Number.isFinite(rec.splitSec) ||
          rec.splitSec < 0)
      ) {
        throw new DomainValidationError(
          `${field}[${idx}].splitSec`,
          `Invalid ${field}[${idx}].splitSec: must be a finite non-negative number.`
        );
      }
      return {
        op: 'split_clip_at_beat',
        beatNumber,
        ...(typeof rec.splitSec === 'number' ? { splitSec: rec.splitSec } : {}),
      };
    }
    if (opName === 'merge_adjacent_clips') {
      return {
        op: 'merge_adjacent_clips',
        beatNumber: parseBeatNumber(
          rec.beatNumber,
          `${field}[${idx}].beatNumber`
        ),
      };
    }
    if (opName === 'nudge_cut_beats') {
      const beatNumber = parseBeatNumber(
        rec.beatNumber,
        `${field}[${idx}].beatNumber`
      );
      if (
        typeof rec.deltaBeats !== 'number' ||
        !Number.isFinite(rec.deltaBeats) ||
        rec.deltaBeats < -64 ||
        rec.deltaBeats > 64
      ) {
        throw new DomainValidationError(
          `${field}[${idx}].deltaBeats`,
          `Invalid ${field}[${idx}].deltaBeats: must be a finite number in [-64, 64].`
        );
      }
      if (
        rec.edge !== undefined &&
        rec.edge !== 'end' &&
        rec.edge !== 'start'
      ) {
        throw new DomainValidationError(
          `${field}[${idx}].edge`,
          `Invalid ${field}[${idx}].edge. Allowed values: end, start.`,
          { allowedValues: ['end', 'start'] }
        );
      }
      return {
        op: 'nudge_cut_beats',
        beatNumber,
        deltaBeats: rec.deltaBeats,
        ...(rec.edge ? { edge: rec.edge } : {}),
      };
    }
    if (opName === 'select_clip_take') {
      const beatNumber = parseBeatNumber(
        rec.beatNumber,
        `${field}[${idx}].beatNumber`
      );
      if (
        rec.takeIndex !== undefined &&
        (typeof rec.takeIndex !== 'number' ||
          !Number.isInteger(rec.takeIndex) ||
          rec.takeIndex < 1 ||
          rec.takeIndex > 8)
      ) {
        throw new DomainValidationError(
          `${field}[${idx}].takeIndex`,
          `Invalid ${field}[${idx}].takeIndex: must be an integer in 1..8.`
        );
      }
      if (rec.takeId !== undefined && typeof rec.takeId !== 'string') {
        throw new DomainValidationError(
          `${field}[${idx}].takeId`,
          `Invalid ${field}[${idx}].takeId: must be a string.`
        );
      }
      return {
        op: 'select_clip_take',
        beatNumber,
        ...(typeof rec.takeIndex === 'number'
          ? { takeIndex: rec.takeIndex }
          : {}),
        ...(typeof rec.takeId === 'string' && rec.takeId.trim()
          ? { takeId: rec.takeId.trim() }
          : {}),
      };
    }
    if (opName === 'reorder_clips') {
      return {
        op: 'reorder_clips',
        fromBeatNumber: parseBeatNumber(
          rec.fromBeatNumber,
          `${field}[${idx}].fromBeatNumber`
        ),
        toBeatNumber: parseBeatNumber(
          rec.toBeatNumber,
          `${field}[${idx}].toBeatNumber`
        ),
        ...(typeof rec.swap === 'boolean' ? { swap: rec.swap } : {}),
      };
    }
    if (opName === 'set_color_look') {
      const colorLook = parseFilmColorLook(
        rec.colorLook,
        `${field}[${idx}].colorLook`
      );
      return {
        op: 'set_color_look',
        colorLook,
      };
    }
    throw new DomainValidationError(
      `${field}[${idx}].op`,
      `Invalid ${field}[${idx}].op (${JSON.stringify(opName)}). Allowed values: ${VALID_AI_TIMELINE_EDIT_OP_NAMES.join(', ')}.`,
      { allowedValues: VALID_AI_TIMELINE_EDIT_OP_NAMES }
    );
  });
}

export interface AiTimelineEditInput {
  scenes: FilmSceneBlockCard[];
  durationSec: number;
  bpm: number;
  currentColorLook?: string;
  stemEnvelopes?: StemEnvelopeMap | null;
  ops: AiTimelineEditOp[];
}

export interface AiTimelineEditResult {
  scenes: FilmSceneBlockCard[];
  colorLook: ValidFilmColorLook;
  appliedOps: AiTimelineEditOp[];
  skippedNotes: string[];
  cutsAdjustedCount: number;
  summaryLines: string[];
}

export interface AiTimelineEditProposal {
  proposalId: string;
  direction: string;
  headline: string;
  cutsAdjustedCount: number;
  ops: AiTimelineEditOp[];
  beforeScenes: FilmSceneBlockCard[];
  afterScenes: FilmSceneBlockCard[];
  beforeColorLook: ValidFilmColorLook;
  afterColorLook: ValidFilmColorLook;
  summaryLines: string[];
  skippedNotes: string[];
  createdAtIso: string;
}

export interface AiTimelineUndoSnapshot {
  scenes: FilmSceneBlockCard[];
  colorLook: ValidFilmColorLook;
  savedAtIso: string;
  label: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function clampTimelineBpm(bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return 96;
  return Math.max(40, Math.min(240, bpm));
}

export function getBeatDurationSec(bpm: number): number {
  return 60 / clampTimelineBpm(bpm);
}

export function parseFilmColorLook(
  raw: unknown,
  field = 'colorLook'
): ValidFilmColorLook {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}: expected one of ${VALID_FILM_COLOR_LOOKS.join(', ')}.`,
      { received: raw, allowedValues: VALID_FILM_COLOR_LOOKS }
    );
  }
  const trimmed = raw.trim();
  for (const look of VALID_FILM_COLOR_LOOKS) {
    if (look === trimmed) {
      return look;
    }
  }
  throw new DomainValidationError(
    field,
    `Invalid ${field} (${JSON.stringify(raw)}). Allowed values: ${VALID_FILM_COLOR_LOOKS.join(', ')}.`,
    { received: raw, allowedValues: VALID_FILM_COLOR_LOOKS }
  );
}

export function resolveDirectionColorLook(
  raw: string
): ValidFilmColorLook | null {
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;

  for (const look of VALID_FILM_COLOR_LOOKS) {
    if (lower.includes(look.toLowerCase())) {
      return look;
    }
  }
  if (
    lower.includes('mythic oil') ||
    lower.includes('kodak') ||
    lower.includes('2383')
  ) {
    return VALID_FILM_COLOR_LOOKS[0];
  }
  if (lower.includes('indigo') || lower.includes('birch')) {
    return VALID_FILM_COLOR_LOOKS[1];
  }
  if (lower.includes('silver moonlight') || lower.includes('moonlight')) {
    return VALID_FILM_COLOR_LOOKS[2];
  }
  return null;
}

export function normalizeColorLook(raw?: string | null): ValidFilmColorLook {
  if (typeof raw !== 'string') return DEFAULT_FILM_COLOR_LOOK;
  const trimmed = raw.trim();
  for (const look of VALID_FILM_COLOR_LOOKS) {
    if (look.toLowerCase() === trimmed.toLowerCase()) return look;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('indigo') || lower.includes('birch') || lower.includes('split')) {
    return VALID_FILM_COLOR_LOOKS[1];
  }
  if (lower.includes('silver') || lower.includes('moonlight') || lower.includes('high-contrast')) {
    return VALID_FILM_COLOR_LOOKS[2];
  }
  return DEFAULT_FILM_COLOR_LOOK;
}

function cloneScene(scene: FilmSceneBlockCard): FilmSceneBlockCard {
  return {
    ...scene,
    ...(scene.takes ? { takes: scene.takes.map((t) => ({ ...t })) } : {}),
  };
}

/**
 * Snaps a candidate interior cut time to the nearest musical beat grid (60 / bpm),
 * constrained strictly within [minSec, maxSec].
 */
export function snapTimeToBeatGrid(
  candidateSec: number,
  bpm: number,
  minSec: number,
  maxSec: number
): number {
  const safeMin = round2(minSec);
  const safeMax = round2(maxSec);
  if (safeMax <= safeMin) return safeMin;

  const beatSec = getBeatDurationSec(bpm);
  const clamped = Math.max(safeMin, Math.min(safeMax, candidateSec));
  const nearestBeatIdx = Math.round(clamped / beatSec);
  const candidates = [
    nearestBeatIdx * beatSec,
    (nearestBeatIdx - 1) * beatSec,
    (nearestBeatIdx + 1) * beatSec,
  ]
    .map((v) => round2(v))
    .filter((v) => v >= safeMin && v <= safeMax);

  if (candidates.length === 0) {
    return round2(clamped);
  }
  let best = candidates[0]!;
  let bestDist = Math.abs(best - clamped);
  for (let i = 1; i < candidates.length; i += 1) {
    const dist = Math.abs(candidates[i]! - clamped);
    if (dist < bestDist) {
      best = candidates[i]!;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Enforces the contiguous beat-snapped timeline invariant across 0..durationSec:
 * - Zero gaps and zero overlaps (`scenes[i].startSec === scenes[i-1].endSec`)
 * - `scenes[0].startSec === 0` and `scenes[last].endSec === round2(durationSec)`
 * - Every clip has `endSec - startSec >= MIN_CLIP_DURATION_SEC` (1.0s)
 * - Interior cuts snapped to musical beat boundaries whenever room allows
 * - Sequential 1-based `beatNumber` (supports >12 clips cleanly up to MAX_BEAT_NUMBER)
 */
export function normalizeContiguousBeatTimeline(
  inputScenes: FilmSceneBlockCard[],
  rawDurationSec: number,
  rawBpm: number,
  options?: { snapInteriorCuts?: boolean }
): FilmSceneBlockCard[] {
  if (!Array.isArray(inputScenes) || inputScenes.length === 0) {
    return [];
  }

  const totalDur = round2(
    Math.max(
      MIN_CLIP_DURATION_SEC,
      Number.isFinite(rawDurationSec) && rawDurationSec > 0 ? rawDurationSec : 180
    )
  );
  const bpm = clampTimelineBpm(rawBpm);
  const snapInterior = options?.snapInteriorCuts !== false;

  const maxAllowedClips = Math.max(
    1,
    Math.min(MAX_BEAT_NUMBER, Math.floor(totalDur / MIN_CLIP_DURATION_SEC))
  );

  // Clone and trim excess clips only if totalDur cannot fit >= 1.0s per clip
  let working = inputScenes.slice(0, maxAllowedClips).map(cloneScene);

  // Compute desired positive weights from existing clip durations
  const rawDurations = working.map((sc) => {
    const span =
      Number.isFinite(sc.endSec) && Number.isFinite(sc.startSec)
        ? sc.endSec - sc.startSec
        : 0;
    return span > 0.05 ? span : totalDur / working.length;
  });
  const sumRaw = rawDurations.reduce((acc, d) => acc + d, 0) || totalDur;

  // Scale weights to totalDur while reserving MIN_CLIP_DURATION_SEC per clip.
  // If existing durations already sum to totalDur and all meet MIN_CLIP_DURATION_SEC,
  // preserve them verbatim instead of pulling toward the mean.
  const count = working.length;
  const alreadyValidDurations =
    Math.abs(sumRaw - totalDur) < 0.02 &&
    rawDurations.every((d) => d >= MIN_CLIP_DURATION_SEC - 0.001);
  const distributable = Math.max(0, totalDur - count * MIN_CLIP_DURATION_SEC);
  const scaledDurations = alreadyValidDurations
    ? rawDurations
    : rawDurations.map((d) => {
        const share = d / sumRaw;
        return MIN_CLIP_DURATION_SEC + distributable * share;
      });

  // Build cumulative interior cut points
  const cuts: number[] = [0];
  let cursor = 0;
  for (let i = 0; i < count - 1; i += 1) {
    cursor += scaledDurations[i]!;
    const minCut = round2(cuts[i]! + MIN_CLIP_DURATION_SEC);
    const maxCut = round2(totalDur - (count - 1 - i) * MIN_CLIP_DURATION_SEC);
    const nextCut = snapInterior
      ? snapTimeToBeatGrid(cursor, bpm, minCut, maxCut)
      : round2(Math.max(minCut, Math.min(maxCut, cursor)));
    cuts.push(nextCut);
  }
  cuts.push(totalDur);

  working = working.map((sc, idx) => ({
    ...sc,
    beatNumber: idx + 1,
    startSec: cuts[idx]!,
    endSec: cuts[idx + 1]!,
  }));

  return working;
}

function sampleStemEnergyAtRatio(
  envelopes: StemEnvelopeMap | null | undefined,
  ratio01: number
): { total: number; drums: number; hasRealStems: boolean } {
  if (!envelopes) {
    return { total: 0.5, drums: 0.5, hasRealStems: false };
  }
  const drumsArr = Array.isArray(envelopes.drums) ? envelopes.drums : [];
  const bassArr = Array.isArray(envelopes.bass) ? envelopes.bass : [];
  const melodicsArr = Array.isArray(envelopes.melodics)
    ? envelopes.melodics
    : [];
  const vocalsArr = Array.isArray(envelopes.vocals) ? envelopes.vocals : [];

  const hasRealStems =
    drumsArr.length > 0 ||
    bassArr.length > 0 ||
    melodicsArr.length > 0 ||
    vocalsArr.length > 0;

  if (!hasRealStems) {
    return { total: 0.5, drums: 0.5, hasRealStems: false };
  }

  const sample = (arr: number[]): number => {
    if (arr.length === 0) return 0;
    const idx = Math.max(
      0,
      Math.min(arr.length - 1, Math.floor(ratio01 * arr.length))
    );
    const val = arr[idx] ?? 0;
    return Number.isFinite(val) ? Math.max(0, Math.min(1, val)) : 0;
  };

  const drums = sample(drumsArr);
  const bass = sample(bassArr);
  const melodics = sample(melodicsArr);
  const vocals = sample(vocalsArr);

  // Emphasize drums + bass transients for cut pacing
  const total = Math.max(
    0,
    Math.min(1, drums * 0.5 + bass * 0.25 + melodics * 0.15 + vocals * 0.1)
  );
  return { total, drums, hasRealStems: true };
}

function ensureTakeSlots(
  scene: FilmSceneBlockCard,
  minCount: number
): FilmSceneTake[] {
  const existing = Array.isArray(scene.takes)
    ? scene.takes.map((t) => ({ ...t }))
    : [];
  const targetCount = Math.max(minCount, existing.length, 2);
  for (let i = existing.length; i < targetCount; i += 1) {
    const takeNum = i + 1;
    existing.push({
      id: `take-${takeNum}`,
      label: `Take ${takeNum}`,
      ...(takeNum === 1 && scene.renderedClipFile16x9
        ? { videoFileName: scene.renderedClipFile16x9, aspect: '16:9' as const }
        : {}),
    });
  }
  return existing;
}

function countSceneChanges(
  before: FilmSceneBlockCard[],
  after: FilmSceneBlockCard[],
  beforeColor: ValidFilmColorLook,
  afterColor: ValidFilmColorLook
): number {
  let changes = 0;
  const maxLen = Math.max(before.length, after.length);
  for (let i = 0; i < maxLen; i += 1) {
    const b = before[i];
    const a = after[i];
    if (!b || !a) {
      changes += 1;
      continue;
    }
    if (
      b.id !== a.id ||
      Math.abs(b.startSec - a.startSec) >= 0.01 ||
      Math.abs(b.endSec - a.endSec) >= 0.01 ||
      b.activeTakeId !== a.activeTakeId
    ) {
      changes += 1;
    }
  }
  if (beforeColor !== afterColor) {
    changes += 1;
  }
  return changes;
}

/**
 * Pure, deterministic AI timeline editing engine operating directly on `room.filmScenes`.
 * Guarantees contiguous beat-snapped clips across `0..durationSec` with `>= 1.0s` min length.
 */
export function applyAiTimelineEditOps(
  input: AiTimelineEditInput
): AiTimelineEditResult {
  const bpm = clampTimelineBpm(input.bpm);
  const totalDur = round2(
    Math.max(
      MIN_CLIP_DURATION_SEC,
      Number.isFinite(input.durationSec) && input.durationSec > 0
        ? input.durationSec
        : 180
    )
  );
  const initialColor = normalizeColorLook(input.currentColorLook);
  const baselineScenes = normalizeContiguousBeatTimeline(
    input.scenes,
    totalDur,
    bpm,
    { snapInteriorCuts: false }
  );

  let scenes = baselineScenes.map(cloneScene);
  let colorLook: ValidFilmColorLook = initialColor;
  const appliedOps: AiTimelineEditOp[] = [];
  const skippedNotes: string[] = [];
  const summaryLines: string[] = [];

  for (const op of input.ops) {
    if (op.op === 'pace_to_song_energy') {
      if (scenes.length === 0) {
        skippedNotes.push('Skipped pace_to_song_energy: timeline has no clips.');
        continue;
      }
      const intensity = op.intensity ?? 'balanced';
      const contrastPower =
        intensity === 'punchy' ? 2.1 : intensity === 'gentle' ? 0.9 : 1.5;

      let usedRealStems = false;
      const weights = scenes.map((sc, idx) => {
        const ratio =
          scenes.length <= 1 ? 0.5 : (idx + 0.5) / scenes.length;
        const sampled = sampleStemEnergyAtRatio(input.stemEnvelopes, ratio);
        if (sampled.hasRealStems) {
          usedRealStems = true;
          // Higher drum/stem energy => shorter clip duration (faster cuts)
          // Lower intro/bridge energy => longer clip hold
          const energy = Math.max(0.05, Math.min(1, sampled.total));
          const holdWeight = Math.pow(1.18 - energy * 0.85, contrastPower);
          return Math.max(0.25, holdWeight);
        }
        // Deterministic BPM musical-arc phrasing when 4-stem envelopes aren't loaded yet:
        // Hold longer on intro (first 20%) and bridge (~65-78%), cut tighter on chorus peaks
        const isIntroOrOutro = ratio < 0.2 || ratio > 0.86;
        const isBridge = ratio >= 0.62 && ratio <= 0.76;
        const baseWeight = isIntroOrOutro ? 1.45 : isBridge ? 1.3 : 0.72;
        return Math.pow(baseWeight, contrastPower * 0.7);
      });

      const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
      const distributable = Math.max(
        0,
        totalDur - scenes.length * MIN_CLIP_DURATION_SEC
      );
      let cursor = 0;
      scenes = scenes.map((sc, idx) => {
        const dur =
          MIN_CLIP_DURATION_SEC + distributable * (weights[idx]! / weightSum);
        const startSec = cursor;
        const endSec = idx === scenes.length - 1 ? totalDur : cursor + dur;
        cursor = endSec;
        return { ...sc, startSec, endSec };
      });
      scenes = normalizeContiguousBeatTimeline(scenes, totalDur, bpm, {
        snapInteriorCuts: true,
      });
      appliedOps.push(op);
      summaryLines.push(
        usedRealStems
          ? `Paced ${scenes.length} clips to real 4-stem energy (${intensity} @ ${bpm} BPM): longer holds on low-energy intros/bridges, faster cuts on drum drops.`
          : `Paced ${scenes.length} clips to ${bpm} BPM song arc (${intensity}): longer holds on intro/bridge, tighter cuts on chorus peaks.`
      );
      continue;
    }

    if (op.op === 'split_clip_at_beat') {
      const idx = scenes.findIndex((s) => s.beatNumber === op.beatNumber);
      if (idx < 0) {
        skippedNotes.push(
          `Skipped split_clip_at_beat: clip ${op.beatNumber} was not found.`
        );
        continue;
      }
      if (scenes.length >= MAX_BEAT_NUMBER) {
        skippedNotes.push(
          `Skipped split_clip_at_beat: timeline reached maximum ${MAX_BEAT_NUMBER} clips.`
        );
        continue;
      }
      const target = scenes[idx]!;
      const span = round2(target.endSec - target.startSec);
      if (span < MIN_CLIP_DURATION_SEC * 2) {
        skippedNotes.push(
          `Skipped split_clip_at_beat on Beat ${target.beatNumber}: clip (${span.toFixed(1)}s) must be at least 2.0s to split cleanly.`
        );
        continue;
      }
      const rawSplit =
        typeof op.splitSec === 'number' && Number.isFinite(op.splitSec)
          ? op.splitSec
          : target.startSec + span / 2;
      const snappedSplit = snapTimeToBeatGrid(
        rawSplit,
        bpm,
        target.startSec + MIN_CLIP_DURATION_SEC,
        target.endSec - MIN_CLIP_DURATION_SEC
      );

      const sanitizedTarget = stripInlineBase64FromFilmScene(target);
      const firstHalf: FilmSceneBlockCard = {
        ...cloneScene(sanitizedTarget),
        endSec: snappedSplit,
      };
      const suffix = `${Date.now().toString(36)}-${idx + 1}`;
      const secondHalf: FilmSceneBlockCard = {
        ...cloneScene(sanitizedTarget),
        id: `${target.id}-split-${scenes.length + 1}-${suffix.slice(-4)}`,
        title: target.title.endsWith('(Part B)')
          ? target.title
          : `${target.title} (Part B)`,
        startSec: snappedSplit,
        endSec: target.endSec,
      };
      scenes = [
        ...scenes.slice(0, idx),
        firstHalf,
        secondHalf,
        ...scenes.slice(idx + 1),
      ].map((sc, i) => ({ ...sc, beatNumber: i + 1 }));
      appliedOps.push(op);
      summaryLines.push(
        `Split Beat ${target.beatNumber} ("${target.title}") on beat at ${snappedSplit.toFixed(2)}s (${scenes.length} clips total).`
      );
      continue;
    }

    if (op.op === 'merge_adjacent_clips') {
      const idx = scenes.findIndex((s) => s.beatNumber === op.beatNumber);
      if (idx < 0 || idx >= scenes.length - 1) {
        skippedNotes.push(
          `Skipped merge_adjacent_clips: Beat ${op.beatNumber} has no following clip to merge.`
        );
        continue;
      }
      const first = scenes[idx]!;
      const second = scenes[idx + 1]!;
      const merged: FilmSceneBlockCard = {
        ...cloneScene(first),
        endSec: second.endSec,
        title: first.title.includes('+')
          ? first.title
          : `${first.title} + ${second.title}`.slice(0, 90),
      };
      scenes = [
        ...scenes.slice(0, idx),
        merged,
        ...scenes.slice(idx + 2),
      ].map((sc, i) => ({ ...sc, beatNumber: i + 1 }));
      appliedOps.push(op);
      summaryLines.push(
        `Merged Beat ${first.beatNumber} & Beat ${second.beatNumber} into ${first.startSec.toFixed(1)}s–${second.endSec.toFixed(1)}s (${scenes.length} clips total).`
      );
      continue;
    }

    if (op.op === 'nudge_cut_beats') {
      const idx = scenes.findIndex((s) => s.beatNumber === op.beatNumber);
      if (idx < 0 || scenes.length < 2) {
        skippedNotes.push(
          `Skipped nudge_cut_beats: clip ${op.beatNumber} cannot be nudged.`
        );
        continue;
      }
      const deltaBeats = Number.isFinite(op.deltaBeats) ? op.deltaBeats : 0;
      if (deltaBeats === 0) {
        skippedNotes.push('Skipped nudge_cut_beats: deltaBeats was 0.');
        continue;
      }
      const edge = op.edge ?? (idx === scenes.length - 1 ? 'start' : 'end');
      const boundaryIdx = edge === 'start' ? idx - 1 : idx;
      if (boundaryIdx < 0 || boundaryIdx >= scenes.length - 1) {
        skippedNotes.push(
          `Skipped nudge_cut_beats: Beat ${op.beatNumber} ${edge} edge is locked to song bounds.`
        );
        continue;
      }
      const left = scenes[boundaryIdx]!;
      const right = scenes[boundaryIdx + 1]!;
      const beatSec = getBeatDurationSec(bpm);
      const currentCut = left.endSec;
      const desiredCut = currentCut + deltaBeats * beatSec;
      const minCut = round2(left.startSec + MIN_CLIP_DURATION_SEC);
      const maxCut = round2(right.endSec - MIN_CLIP_DURATION_SEC);
      const nextCut = snapTimeToBeatGrid(desiredCut, bpm, minCut, maxCut);

      if (Math.abs(nextCut - currentCut) < 0.01) {
        skippedNotes.push(
          `Beat ${op.beatNumber} cut at ${currentCut.toFixed(2)}s is already at its 1.0s safety limit.`
        );
        continue;
      }

      scenes = scenes.map((sc, i) => {
        if (i === boundaryIdx) return { ...sc, endSec: nextCut };
        if (i === boundaryIdx + 1) return { ...sc, startSec: nextCut };
        return sc;
      });
      appliedOps.push(op);
      const sign = deltaBeats > 0 ? `+${deltaBeats}` : `${deltaBeats}`;
      summaryLines.push(
        `Nudged Beat ${left.beatNumber}/${right.beatNumber} cut by ${sign} beat${Math.abs(deltaBeats) === 1 ? '' : 's'} (${currentCut.toFixed(2)}s → ${nextCut.toFixed(2)}s).`
      );
      continue;
    }

    if (op.op === 'select_clip_take') {
      const idx = scenes.findIndex((s) => s.beatNumber === op.beatNumber);
      if (idx < 0) {
        skippedNotes.push(
          `Skipped select_clip_take: clip ${op.beatNumber} was not found.`
        );
        continue;
      }
      const target = scenes[idx]!;
      const requestedTakeIndex =
        typeof op.takeIndex === 'number' && Number.isInteger(op.takeIndex)
          ? Math.max(1, Math.min(8, op.takeIndex))
          : 1;
      const takes = ensureTakeSlots(target, requestedTakeIndex);
      let chosen: FilmSceneTake | undefined;
      if (op.takeId) {
        chosen = takes.find((t) => t.id === op.takeId);
        if (!chosen) {
          skippedNotes.push(
            `Skipped select_clip_take on Beat ${target.beatNumber}: takeId "${op.takeId}" was not found.`
          );
          continue;
        }
      } else {
        chosen = takes[requestedTakeIndex - 1];
        if (!chosen) {
          skippedNotes.push(
            `Skipped select_clip_take on Beat ${target.beatNumber}: take index ${requestedTakeIndex} was not found.`
          );
          continue;
        }
      }

      scenes = scenes.map((sc, i) =>
        i === idx
          ? {
              ...sc,
              takes,
              activeTakeId: chosen.id,
              ...(chosen.videoFileName
                ? chosen.aspect === '9:16'
                  ? { renderedClipFile9x16: chosen.videoFileName }
                  : { renderedClipFile16x9: chosen.videoFileName }
                : {}),
            }
          : sc
      );
      appliedOps.push(op);
      summaryLines.push(
        `Selected ${chosen.label} on Beat ${target.beatNumber} ("${target.title}").`
      );
      continue;
    }

    if (op.op === 'reorder_clips') {
      const fromIdx = scenes.findIndex(
        (s) => s.beatNumber === op.fromBeatNumber
      );
      const toIdx = scenes.findIndex((s) => s.beatNumber === op.toBeatNumber);
      if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) {
        skippedNotes.push(
          `Skipped reorder_clips: invalid move from Beat ${op.fromBeatNumber} to Beat ${op.toBeatNumber}.`
        );
        continue;
      }
      const next = scenes.map(cloneScene);
      const movedTitle = next[fromIdx]!.title;
      const targetTitle = next[toIdx]!.title;
      if (op.swap) {
        const temp = next[fromIdx]!;
        next[fromIdx] = next[toIdx]!;
        next[toIdx] = temp;
      } else {
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved!);
      }
      scenes = normalizeContiguousBeatTimeline(next, totalDur, bpm, {
        snapInteriorCuts: true,
      });
      appliedOps.push(op);
      summaryLines.push(
        op.swap
          ? `Swapped Beat ${op.fromBeatNumber} ("${movedTitle}") and Beat ${op.toBeatNumber} ("${targetTitle}") and re-locked contiguous cuts.`
          : `Reordered "${movedTitle}" from Beat ${op.fromBeatNumber} to Beat ${op.toBeatNumber} and re-locked contiguous cuts.`
      );
      continue;
    }

    if (op.op === 'set_color_look') {
      let resolvedLook: ValidFilmColorLook;
      try {
        resolvedLook = parseFilmColorLook(op.colorLook, 'colorLook');
      } catch {
        skippedNotes.push(
          `Skipped set_color_look: unknown colorLook (${JSON.stringify(op.colorLook)}). Allowed values: ${VALID_FILM_COLOR_LOOKS.join(', ')}.`
        );
        continue;
      }
      colorLook = resolvedLook;
      appliedOps.push({ op: 'set_color_look', colorLook: resolvedLook });
      summaryLines.push(`Set shared color grade to "${resolvedLook}".`);
      continue;
    }
  }

  // Final safety pass ensuring exact contiguous invariant across 0..totalDur
  const finalScenes = normalizeContiguousBeatTimeline(scenes, totalDur, bpm, {
    snapInteriorCuts: false,
  });

  const cutsAdjustedCount = countSceneChanges(
    baselineScenes,
    finalScenes,
    initialColor,
    colorLook
  );

  return {
    scenes: finalScenes,
    colorLook,
    appliedOps,
    skippedNotes,
    cutsAdjustedCount,
    summaryLines,
  };
}

/**
 * Deterministically compiles plain-English creative editor instructions into
 * structured `AiTimelineEditOp[]` actions without inventing fake outputs.
 */
export function compileDirectionToAiEditOps(
  direction: string,
  scenes: FilmSceneBlockCard[]
): AiTimelineEditOp[] {
  const clean = direction.trim();
  const lower = clean.toLowerCase();
  const ops: AiTimelineEditOp[] = [];

  // 1. Take selection: "Use Take 2 on clip 5" / "Select take 3 on beat 4"
  const takeMatch = lower.match(
    /take\s*(\d+)\s*(?:on|for)\s*(?:clip|beat|scene)\s*(\d+)/
  );
  if (takeMatch) {
    ops.push({
      op: 'select_clip_take',
      takeIndex: Number(takeMatch[1]),
      beatNumber: Number(takeMatch[2]),
    });
  } else {
    const revTakeMatch = lower.match(
      /(?:clip|beat|scene)\s*(\d+)\s*(?:to|use)?\s*take\s*(\d+)/
    );
    if (revTakeMatch) {
      ops.push({
        op: 'select_clip_take',
        beatNumber: Number(revTakeMatch[1]),
        takeIndex: Number(revTakeMatch[2]),
      });
    }
  }

  // 2. Split clip: "Split clip 3" / "Split beat 5 at 45s"
  const splitMatch = lower.match(
    /split\s*(?:clip|beat|scene)?\s*(\d+)(?:\s*(?:at|@)\s*(\d+(?:\.\d+)?)\s*s?)?/
  );
  if (splitMatch) {
    ops.push({
      op: 'split_clip_at_beat',
      beatNumber: Number(splitMatch[1]),
      ...(splitMatch[2] ? { splitSec: Number(splitMatch[2]) } : {}),
    });
  }

  // 3. Merge adjacent clips: "Merge clip 2 and 3" / "Combine beat 4"
  const mergeMatch = lower.match(
    /(?:merge|combine|join)\s*(?:clips?|beats?|scenes?)?\s*(\d+)/
  );
  if (mergeMatch) {
    ops.push({
      op: 'merge_adjacent_clips',
      beatNumber: Number(mergeMatch[1]),
    });
  }

  // 4. Reorder clips: "Move clip 4 to 2" / "Swap beat 3 and 5"
  const reorderMatch = lower.match(
    /\b(move|reorder|swap)\s*(?:clip|beat|scene)?\s*(\d+)\s*(?:to|and|with)\s*(?:clip|beat|scene)?\s*(\d+)/
  );
  if (reorderMatch) {
    ops.push({
      op: 'reorder_clips',
      fromBeatNumber: Number(reorderMatch[2]),
      toBeatNumber: Number(reorderMatch[3]),
      ...(reorderMatch[1] === 'swap' ? { swap: true } : {}),
    });
  }

  // 5. Hold longer / extend / shorten / nudge cuts
  const explicitNudge = lower.match(
    /(?:nudge|shift|extend|hold|shorten|trim)\s*(?:clip|beat|scene)\s*(\d+)\s*(?:by\s*)?([+-]?\d+)\s*beats?/
  );
  if (explicitNudge) {
    const rawDelta = Number(explicitNudge[2]);
    const isShorten =
      lower.includes('shorten') || lower.includes('trim') || rawDelta < 0;
    ops.push({
      op: 'nudge_cut_beats',
      beatNumber: Number(explicitNudge[1]),
      deltaBeats: isShorten ? -Math.abs(rawDelta) : Math.abs(rawDelta),
    });
  } else if (
    /(?:hold\s+longer|extend|linger|slower)\s+(?:on\s+)?(?:the\s+)?(?:opening|intro|first)|(?:make|hold)\s+(?:the\s+)?(?:opening|intro|first)(?:\s+(?:scene|clip|beat))?\s+longer/.test(
      lower
    )
  ) {
    ops.push({
      op: 'nudge_cut_beats',
      beatNumber: scenes[0]?.beatNumber ?? 1,
      deltaBeats: 4,
      edge: 'end',
    });
  } else if (
    /(?:hold\s+longer|extend|linger)\s+(?:on\s+)?(?:the\s+)?(?:ending|outro|finale|last)|(?:make|hold)\s+(?:the\s+)?(?:ending|outro|finale|last)(?:\s+(?:scene|clip|beat))?\s+longer/.test(
      lower
    )
  ) {
    ops.push({
      op: 'nudge_cut_beats',
      beatNumber: scenes[scenes.length - 1]?.beatNumber ?? 1,
      deltaBeats: -4,
      edge: 'start',
    });
  } else {
    const genericHold =
      lower.match(
        /(?:hold\s+longer|extend)\s+(?:on\s+)?(?:clip|beat|scene)\s*(\d+)/
      ) ??
      lower.match(
        /(?:hold|make|keep)\s+(?:clip|beat|scene)\s*(\d+)\s+longer/
      );
    if (genericHold) {
      ops.push({
        op: 'nudge_cut_beats',
        beatNumber: Number(genericHold[1]),
        deltaBeats: 2,
        edge: 'end',
      });
    }
    const genericShorten =
      lower.match(
        /(?:shorten|trim|tighten)\s+(?:clip|beat|scene)\s*(\d+)/
      ) ??
      lower.match(
        /(?:make|cut|trim)\s+(?:clip|beat|scene)\s*(\d+)\s+shorter/
      );
    if (genericShorten) {
      ops.push({
        op: 'nudge_cut_beats',
        beatNumber: Number(genericShorten[1]),
        deltaBeats: -2,
        edge: 'end',
      });
    }
  }

  // 6. Color look switching (fail-closed on unrecognized color look / color grade)
  const resolvedColorLook = resolveDirectionColorLook(clean);
  const mentionsColorLook =
    lower.includes('color look') || lower.includes('color grade');
  if (resolvedColorLook) {
    ops.push({
      op: 'set_color_look',
      colorLook: resolvedColorLook,
    });
  } else if (mentionsColorLook) {
    throw new DomainValidationError(
      'direction',
      `Unrecognized color look in direction. Allowed color looks: ${VALID_FILM_COLOR_LOOKS.join(', ')}.`,
      {
        received: clean,
        allowedValues: VALID_FILM_COLOR_LOOKS,
      }
    );
  }

  // 7. Explicit auto-edit / pace to song energy / drums / beat
  if (
    /(?:auto[- ]?edit|pace\s+to|drums?\s+hit|drum\s+drop|cut\s+faster|beat[- ]?sync|song\s+energy)/.test(
      lower
    )
  ) {
    const isPunchy =
      lower.includes('faster') ||
      lower.includes('drum') ||
      lower.includes('drop') ||
      lower.includes('punchy');
    const isGentle =
      lower.includes('slower') ||
      lower.includes('gentle') ||
      lower.includes('calm');
    ops.unshift({
      op: 'pace_to_song_energy',
      intensity: isPunchy ? 'punchy' : isGentle ? 'gentle' : 'balanced',
    });
  }

  if (ops.length === 0) {
    throw new DomainValidationError(
      'direction',
      'Unsupported timeline direction. Try commands like "Cut faster when the drums hit", "Use Take 2 on clip 5", "Split clip 3", "Merge clip 2 and 3", "Hold longer on the opening scene", "Swap beat 3 and 5", or "Set color look to Silver Moonlight".',
      { received: clean }
    );
  }

  return ops;
}

export function buildAiTimelineEditProposal(params: {
  direction: string;
  scenes: FilmSceneBlockCard[];
  durationSec: number;
  bpm: number;
  currentColorLook?: string;
  stemEnvelopes?: StemEnvelopeMap | null;
  ops?: AiTimelineEditOp[];
}): AiTimelineEditProposal {
  const beforeColorLook = normalizeColorLook(params.currentColorLook);
  const sanitizedInputScenes = Array.isArray(params.scenes)
    ? params.scenes.map(stripInlineBase64FromFilmScene)
    : [];
  const beforeScenes = normalizeContiguousBeatTimeline(
    sanitizedInputScenes,
    params.durationSec,
    params.bpm,
    { snapInteriorCuts: false }
  );
  const resolvedOps =
    Array.isArray(params.ops) && params.ops.length > 0
      ? params.ops
      : compileDirectionToAiEditOps(params.direction, beforeScenes);

  const result = applyAiTimelineEditOps({
    scenes: beforeScenes,
    durationSec: params.durationSec,
    bpm: params.bpm,
    currentColorLook: beforeColorLook,
    stemEnvelopes: params.stemEnvelopes,
    ops: resolvedOps,
  });

  const count = result.cutsAdjustedCount;
  const headline = `Pending AI Edit — ${count} cut${count === 1 ? '' : 's'} adjusted`;

  return {
    proposalId: `ai-edit-${Date.now().toString(36)}`,
    direction: params.direction.trim() || 'Auto-Edit Song to Beat',
    headline,
    cutsAdjustedCount: count,
    ops: result.appliedOps,
    beforeScenes,
    afterScenes: result.scenes,
    beforeColorLook,
    afterColorLook: result.colorLook,
    summaryLines:
      result.summaryLines.length > 0
        ? result.summaryLines
        : ['Timeline is already aligned with the requested edit.'],
    skippedNotes: result.skippedNotes,
    createdAtIso: new Date().toISOString(),
  };
}

export function createAiTimelineUndoSnapshot(
  scenes: FilmSceneBlockCard[],
  colorLook: string | undefined,
  label: string
): AiTimelineUndoSnapshot {
  return {
    scenes: scenes.map(cloneScene),
    colorLook: normalizeColorLook(colorLook),
    savedAtIso: new Date().toISOString(),
    label,
  };
}

export function restoreAiTimelineUndoSnapshot(
  snapshot: AiTimelineUndoSnapshot
): { scenes: FilmSceneBlockCard[]; colorLook: ValidFilmColorLook } {
  return {
    scenes: snapshot.scenes.map(cloneScene),
    colorLook: snapshot.colorLook,
  };
}
