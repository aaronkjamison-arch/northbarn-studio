/**
 * Shared pure-TypeScript shot-pack guardrail module.
 *
 * Single source of truth for numeric clamps, scene timing normalization,
 * Silent Acting consistency, and manifest validation across:
 *   - `northbarn.shotpack.v2` (`src/hub/northBarnStudioStore.ts`, `POST /api/runpod/dispatch` in `server.ts`)
 *   - `loom3d.wan22_shot_pack.v2` (`src/world/cinemaStageStudio.ts`)
 *   - Agent TaskGuard (`src/agent/taskGuard.ts`)
 *   - Cloud GPU bridge (`src/cloud-gpu/cloudGpuBridge.ts`)
 *
 * Zero runtime dependencies so both Vite browser bundles and `tsx server.ts`
 * can import this module directly without circular dependencies.
 */

export const VACE_STRENGTH_MIN = 0.55;
export const VACE_STRENGTH_MAX = 0.85;
export const VACE_STRENGTH_DEFAULT = 0.72;

export const SHOT_PACK_BPM_MIN = 60;
export const SHOT_PACK_BPM_MAX = 180;
export const SHOT_PACK_BPM_DEFAULT = 124;

/** Ruskin broad luminance ceiling (<= 0.84) & photosensitive flash rate ceiling (<= 3.0 Hz) */
export const RUSKIN_MAX_LUMINANCE = 0.84;
export const MAX_SAFE_FLASH_HZ = 3.0;
export const BEAT_FX_INTENSITY_MIN = 0;
export const BEAT_FX_INTENSITY_DEFAULT = 0.64;

export const FOCAL_LENGTH_MM_MIN = 12;
export const FOCAL_LENGTH_MM_MAX = 200;
export const FOCAL_LENGTH_MM_DEFAULT = 35;

export const SHOT_PACK_FPS = 24 as const;
export const MIN_SCENE_DURATION_SEC = 1;
export const MAX_SHOT_PACK_TIMING_SEC = 86400;
export const MAX_SHOT_PACK_FRAMES = MAX_SHOT_PACK_TIMING_SEC * SHOT_PACK_FPS;

export const MAX_PINNED_WORLD_BIBLE_REFS = 64;
export const MAX_PINNED_REF_FIELD_LENGTH = 1000;

export const SAFE_CONTROL_VIDEO_FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/;
const ANCHOR_IMAGE_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/_-]+={0,2}$/;
const CONTROL_VIDEO_DATA_URL_RE =
  /^data:video\/(?:webm|mp4)(?:;[a-zA-Z0-9.=_-]+)*;base64,[A-Za-z0-9+/_-]+={0,2}$/;
const CAMERA_RESOLUTION_RE = /^[1-9]\d*x[1-9]\d*$/;

export interface NormalizedShotPackTiming {
  startSec: number;
  endSec: number;
  durationSec: number;
  fps: 24;
  frameCount: number;
}

export interface ShotPackValidationIssue {
  field: string;
  code: string;
  message: string;
}

export interface ShotPackValidationResult {
  valid: boolean;
  schemaVersion: 'northbarn.shotpack.v2' | 'loom3d.wan22_shot_pack.v2' | 'unknown';
  violations: ShotPackValidationIssue[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validates that a control video filename is a flat safe basename matching
 * `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$` with no `..`, `/`, or `\` characters.
 */
export function isSafeControlVideoFilename(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.includes('..') || value.includes('/') || value.includes('\\')) {
    return false;
  }
  return SAFE_CONTROL_VIDEO_FILENAME_RE.test(value);
}

/**
 * Validates that an anchor image URL is a strict base64 `data:image/(png|jpeg|webp);base64,...`
 * data URL (rejecting `javascript:`, `file://`, `http(s)://`, SVG, and malformed strings).
 */
export function isValidAnchorImageDataUrl(value: unknown): value is string {
  return typeof value === 'string' && ANCHOR_IMAGE_DATA_URL_RE.test(value);
}

/**
 * Validates that a control video URL is a strict base64 `data:video/(webm|mp4)...;base64,...`
 * data URL (rejecting `javascript:`, `file://`, `http(s)://`, and malformed strings).
 */
export function isValidControlVideoDataUrl(value: unknown): value is string {
  return typeof value === 'string' && CONTROL_VIDEO_DATA_URL_RE.test(value);
}

/**
 * Validates `vace3DAnchors` media fields (`start_image`, `mid_image`, `end_image`,
 * `aov_depth_normal`, `control_video_webm`, `control_video_filename`).
 * `null` and `undefined` remain valid for uncaptured shot packs.
 */
export function validateShotPackAnchors(
  anchors: Record<string, unknown>,
  violations: ShotPackValidationIssue[],
  fieldPrefix = 'vace3DAnchors'
): void {
  for (const imageKey of [
    'start_image',
    'mid_image',
    'end_image',
    'aov_depth_normal',
  ] as const) {
    const val = anchors[imageKey];
    if (val !== null && val !== undefined && !isValidAnchorImageDataUrl(val)) {
      violations.push({
        field: `${fieldPrefix}.${imageKey}`,
        code: 'invalid_anchor_image_url',
        message: `${fieldPrefix}.${imageKey} must be null or a valid base64 data:image/(png|jpeg|webp) URL.`,
      });
    }
  }

  const videoVal = anchors.control_video_webm;
  if (
    videoVal !== null &&
    videoVal !== undefined &&
    !isValidControlVideoDataUrl(videoVal)
  ) {
    violations.push({
      field: `${fieldPrefix}.control_video_webm`,
      code: 'invalid_control_video_url',
      message: `${fieldPrefix}.control_video_webm must be null or a valid base64 data:video/(webm|mp4) URL.`,
    });
  }

  const filenameVal = anchors.control_video_filename;
  if (
    filenameVal !== null &&
    filenameVal !== undefined &&
    !isSafeControlVideoFilename(filenameVal)
  ) {
    violations.push({
      field: `${fieldPrefix}.control_video_filename`,
      code: 'invalid_control_video_filename',
      message: `${fieldPrefix}.control_video_filename must be null or a flat safe basename matching ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$ with no "..", "/", or "\\".`,
    });
  }
}

/**
 * Validates `pinnedWorldBibleRefs` is an array of <= `MAX_PINNED_WORLD_BIBLE_REFS`
 * plain objects with bounded string fields.
 */
export function validatePinnedWorldBibleRefs(
  refs: unknown,
  violations: ShotPackValidationIssue[]
): void {
  if (!Array.isArray(refs)) {
    violations.push({
      field: 'pinnedWorldBibleRefs',
      code: 'invalid_pinned_refs',
      message: 'pinnedWorldBibleRefs must be an array.',
    });
    return;
  }

  if (refs.length > MAX_PINNED_WORLD_BIBLE_REFS) {
    violations.push({
      field: 'pinnedWorldBibleRefs',
      code: 'pinned_refs_too_many',
      message: `pinnedWorldBibleRefs must contain at most ${MAX_PINNED_WORLD_BIBLE_REFS} entries (received ${refs.length}).`,
    });
    return;
  }

  const refFields = ['id', 'kind', 'name', 'angleLabel', 'continuityNotes'] as const;
  for (let i = 0; i < refs.length; i += 1) {
    const item = refs[i];
    if (!isPlainRecord(item)) {
      violations.push({
        field: `pinnedWorldBibleRefs[${i}]`,
        code: 'invalid_pinned_ref_item',
        message: `pinnedWorldBibleRefs[${i}] must be a plain object.`,
      });
      continue;
    }
    for (const key of refFields) {
      const val = item[key];
      if (typeof val !== 'string' || val.length > MAX_PINNED_REF_FIELD_LENGTH) {
        violations.push({
          field: `pinnedWorldBibleRefs[${i}].${key}`,
          code: 'invalid_pinned_ref_item',
          message: `pinnedWorldBibleRefs[${i}].${key} must be a string with length <= ${MAX_PINNED_REF_FIELD_LENGTH}.`,
        });
      }
    }
  }
}

/**
 * Clamps Wan 2.2 VACE control strength into [0.55, 0.85] with a 0.72 fallback
 * for non-finite inputs (blocking the retired 0.96 polygon-lock trap).
 */
export function clampVaceStrength(raw: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return VACE_STRENGTH_DEFAULT;
  }
  return Number(
    Math.min(VACE_STRENGTH_MAX, Math.max(VACE_STRENGTH_MIN, raw)).toFixed(2)
  );
}

/**
 * Clamps shot-pack BPM into [60, 180] to enforce the <= 3.0 Hz photosensitive
 * flash rate ceiling (`MAX_SAFE_FLASH_HZ`).
 */
export function clampShotPackBpm(
  raw: number,
  fallback = SHOT_PACK_BPM_DEFAULT
): number {
  const safeFallback = Number.isFinite(fallback)
    ? Math.min(SHOT_PACK_BPM_MAX, Math.max(SHOT_PACK_BPM_MIN, fallback))
    : SHOT_PACK_BPM_DEFAULT;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return Number(safeFallback.toFixed(2));
  }
  return Number(
    Math.min(SHOT_PACK_BPM_MAX, Math.max(SHOT_PACK_BPM_MIN, raw)).toFixed(2)
  );
}

/**
 * Clamps luminance and Beat-FX intensity into [0, 0.84] (`RUSKIN_MAX_LUMINANCE`).
 */
export function clampRuskinLuminance(
  raw: number,
  fallback = BEAT_FX_INTENSITY_DEFAULT
): number {
  const safeFallback = Number.isFinite(fallback)
    ? Math.min(RUSKIN_MAX_LUMINANCE, Math.max(BEAT_FX_INTENSITY_MIN, fallback))
    : BEAT_FX_INTENSITY_DEFAULT;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return Number(safeFallback.toFixed(4));
  }
  return Number(
    Math.min(RUSKIN_MAX_LUMINANCE, Math.max(BEAT_FX_INTENSITY_MIN, raw)).toFixed(4)
  );
}

/**
 * Clamps Cinema Stage camera focal length (mm) into a safe positive cinema lens
 * range [12, 200] with a 35mm fallback for non-finite inputs.
 */
export function clampFocalLengthMm(
  raw: number,
  fallback = FOCAL_LENGTH_MM_DEFAULT
): number {
  const safeFallback = Number.isFinite(fallback)
    ? Math.min(FOCAL_LENGTH_MM_MAX, Math.max(FOCAL_LENGTH_MM_MIN, fallback))
    : FOCAL_LENGTH_MM_DEFAULT;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return Number(safeFallback.toFixed(2));
  }
  return Number(
    Math.min(FOCAL_LENGTH_MM_MAX, Math.max(FOCAL_LENGTH_MM_MIN, raw)).toFixed(2)
  );
}

/**
 * Normalizes scene timing so:
 *  - `startSec` is finite and >= 0
 *  - `endSec` is finite and >= startSec + 1
 *  - `durationSec` === Number((endSec - startSec).toFixed(2))
 *  - `fps` === 24
 *  - `frameCount` === Math.round(durationSec * 24)
 */
export function normalizeShotPackTiming(
  startSecRaw: number,
  endSecRaw: number
): NormalizedShotPackTiming {
  const maxStartSec = MAX_SHOT_PACK_TIMING_SEC - MIN_SCENE_DURATION_SEC;
  const startSec =
    typeof startSecRaw === 'number' && Number.isFinite(startSecRaw) && startSecRaw >= 0
      ? Number(Math.min(maxStartSec, startSecRaw).toFixed(2))
      : 0;
  const minEndSec = Number((startSec + MIN_SCENE_DURATION_SEC).toFixed(2));
  const endSec =
    typeof endSecRaw === 'number' && Number.isFinite(endSecRaw) && endSecRaw >= minEndSec
      ? Number(Math.min(MAX_SHOT_PACK_TIMING_SEC, endSecRaw).toFixed(2))
      : minEndSec;
  const durationSec = Number((endSec - startSec).toFixed(2));
  const frameCount = Math.round(durationSec * SHOT_PACK_FPS);

  return {
    startSec,
    endSec,
    durationSec,
    fps: SHOT_PACK_FPS,
    frameCount,
  };
}

/**
 * Validates `dualMasterCameras` structure and subfields (`masterA_16x9.resolution`,
 * `masterA_16x9.fovDeg`, `masterB_9x16.resolution`, `masterB_9x16.fovDeg`,
 * `masterB_9x16.mobileSafeBox`) across V2 and V3 shot-pack validators.
 */
export function validateDualMasterCameras(
  dualMasterCameras: unknown,
  violations: ShotPackValidationIssue[]
): void {
  if (
    !isPlainRecord(dualMasterCameras) ||
    !isPlainRecord(dualMasterCameras.masterA_16x9) ||
    !isPlainRecord(dualMasterCameras.masterB_9x16)
  ) {
    violations.push({
      field: 'dualMasterCameras',
      code: 'missing_dual_master_cameras',
      message:
        'dualMasterCameras object with masterA_16x9 and masterB_9x16 is required.',
    });
    return;
  }

  const masterA = dualMasterCameras.masterA_16x9;
  if (
    typeof masterA.resolution !== 'string' ||
    !CAMERA_RESOLUTION_RE.test(masterA.resolution)
  ) {
    violations.push({
      field: 'dualMasterCameras.masterA_16x9.resolution',
      code: 'invalid_dual_master_camera',
      message:
        'dualMasterCameras.masterA_16x9.resolution must be a valid WxH resolution string (e.g. "3840x2160").',
    });
  }
  if (
    typeof masterA.fovDeg !== 'number' ||
    !Number.isFinite(masterA.fovDeg) ||
    masterA.fovDeg <= 0 ||
    masterA.fovDeg >= 180
  ) {
    violations.push({
      field: 'dualMasterCameras.masterA_16x9.fovDeg',
      code: 'invalid_dual_master_camera',
      message:
        'dualMasterCameras.masterA_16x9.fovDeg must be a finite number in (0, 180).',
    });
  }

  const masterB = dualMasterCameras.masterB_9x16;
  if (
    typeof masterB.resolution !== 'string' ||
    !CAMERA_RESOLUTION_RE.test(masterB.resolution)
  ) {
    violations.push({
      field: 'dualMasterCameras.masterB_9x16.resolution',
      code: 'invalid_dual_master_camera',
      message:
        'dualMasterCameras.masterB_9x16.resolution must be a valid WxH resolution string (e.g. "1080x1920").',
    });
  }
  if (
    typeof masterB.fovDeg !== 'number' ||
    !Number.isFinite(masterB.fovDeg) ||
    masterB.fovDeg <= 0 ||
    masterB.fovDeg >= 180
  ) {
    violations.push({
      field: 'dualMasterCameras.masterB_9x16.fovDeg',
      code: 'invalid_dual_master_camera',
      message:
        'dualMasterCameras.masterB_9x16.fovDeg must be a finite number in (0, 180).',
    });
  }
  if (typeof masterB.mobileSafeBox !== 'boolean') {
    violations.push({
      field: 'dualMasterCameras.masterB_9x16.mobileSafeBox',
      code: 'invalid_dual_master_camera',
      message: 'dualMasterCameras.masterB_9x16.mobileSafeBox must be a boolean.',
    });
  }
}

/**
 * Enforces Silent Acting consistency: whenever `silentActingLocked === true`,
 * `allowSinging` is forced to `0`.
 */
export function resolveSilentActingAllowSinging(
  silentActingLocked: boolean,
  requestedAllowSinging?: 0 | 1
): 0 | 1 {
  if (silentActingLocked === true) {
    return 0;
  }
  return requestedAllowSinging === 0 ? 0 : 1;
}

/**
 * Validates a `northbarn.shotpack.v2` manifest payload before serialization or
 * RunPod Serverless dispatch.
 */
export function validateNorthBarnShotPackV2(
  payload: unknown
): ShotPackValidationResult {
  const violations: ShotPackValidationIssue[] = [];

  if (!isPlainRecord(payload)) {
    violations.push({
      field: 'shotPack',
      code: 'invalid_object',
      message: 'shotPack must be a non-null JSON object.',
    });
    return { valid: false, schemaVersion: 'unknown', violations };
  }

  const schemaVersion = payload.schemaVersion;
  if (schemaVersion !== 'northbarn.shotpack.v2') {
    violations.push({
      field: 'schemaVersion',
      code: 'invalid_schema_version',
      message: `schemaVersion must be "northbarn.shotpack.v2" (received ${JSON.stringify(schemaVersion)}).`,
    });
  }

  const beatNumber = payload.beatNumber;
  if (
    typeof beatNumber !== 'number' ||
    !Number.isFinite(beatNumber) ||
    !Number.isInteger(beatNumber) ||
    beatNumber < 1
  ) {
    violations.push({
      field: 'beatNumber',
      code: 'invalid_beat_number',
      message: 'beatNumber must be a finite positive integer >= 1.',
    });
  }

  const bpm = payload.bpm;
  if (
    typeof bpm !== 'number' ||
    !Number.isFinite(bpm) ||
    bpm < SHOT_PACK_BPM_MIN ||
    bpm > SHOT_PACK_BPM_MAX
  ) {
    violations.push({
      field: 'bpm',
      code: 'bpm_out_of_bounds',
      message: `bpm must be a finite number in [${SHOT_PACK_BPM_MIN}, ${SHOT_PACK_BPM_MAX}] (<= ${MAX_SAFE_FLASH_HZ.toFixed(1)} Hz flash ceiling).`,
    });
  }

  const timing = payload.timing;
  if (!isPlainRecord(timing)) {
    violations.push({
      field: 'timing',
      code: 'missing_timing',
      message: 'timing object is required.',
    });
  } else {
    const { startSec, endSec, durationSec, fps, frameCount } = timing;
    const validStart =
      typeof startSec === 'number' &&
      Number.isFinite(startSec) &&
      startSec >= 0 &&
      startSec <= MAX_SHOT_PACK_TIMING_SEC;
    const validEnd =
      typeof endSec === 'number' &&
      Number.isFinite(endSec) &&
      endSec <= MAX_SHOT_PACK_TIMING_SEC &&
      (validStart
        ? Number((endSec - startSec).toFixed(6)) >= MIN_SCENE_DURATION_SEC
        : endSec >= MIN_SCENE_DURATION_SEC);

    if (!validStart) {
      violations.push({
        field: 'timing.startSec',
        code: 'invalid_start_sec',
        message: `timing.startSec must be a finite number in [0, ${MAX_SHOT_PACK_TIMING_SEC}].`,
      });
    }
    if (!validEnd) {
      violations.push({
        field: 'timing.endSec',
        code: 'invalid_end_sec',
        message: `timing.endSec must be a finite number in [timing.startSec + ${MIN_SCENE_DURATION_SEC}, ${MAX_SHOT_PACK_TIMING_SEC}].`,
      });
    }
    if (
      typeof durationSec !== 'number' ||
      !Number.isFinite(durationSec) ||
      durationSec < MIN_SCENE_DURATION_SEC ||
      durationSec > MAX_SHOT_PACK_TIMING_SEC
    ) {
      violations.push({
        field: 'timing.durationSec',
        code: 'invalid_duration_sec',
        message: `timing.durationSec must be a finite number in [${MIN_SCENE_DURATION_SEC}, ${MAX_SHOT_PACK_TIMING_SEC}].`,
      });
    } else if (validStart && validEnd) {
      const expectedDuration = Number((endSec - startSec).toFixed(2));
      if (Math.abs(durationSec - expectedDuration) > 0.01) {
        violations.push({
          field: 'timing.durationSec',
          code: 'duration_mismatch',
          message: `timing.durationSec (${durationSec}) must equal timing.endSec - timing.startSec (${expectedDuration}).`,
        });
      }
    }

    if (fps !== SHOT_PACK_FPS) {
      violations.push({
        field: 'timing.fps',
        code: 'invalid_fps',
        message: `timing.fps must be ${SHOT_PACK_FPS}.`,
      });
    }

    if (
      typeof frameCount !== 'number' ||
      !Number.isFinite(frameCount) ||
      !Number.isInteger(frameCount) ||
      frameCount < SHOT_PACK_FPS ||
      frameCount > MAX_SHOT_PACK_FRAMES
    ) {
      violations.push({
        field: 'timing.frameCount',
        code: 'invalid_frame_count',
        message: `timing.frameCount must be a finite integer in [${SHOT_PACK_FPS}, ${MAX_SHOT_PACK_FRAMES}].`,
      });
    } else if (typeof durationSec === 'number' && Number.isFinite(durationSec)) {
      const expectedFrames = Math.round(durationSec * SHOT_PACK_FPS);
      if (frameCount !== expectedFrames) {
        violations.push({
          field: 'timing.frameCount',
          code: 'frame_count_mismatch',
          message: `timing.frameCount (${frameCount}) must equal Math.round(timing.durationSec * ${SHOT_PACK_FPS}) (${expectedFrames}).`,
        });
      }
    }
  }

  const lockedStyle = payload.lockedStyle;
  if (!isPlainRecord(lockedStyle)) {
    violations.push({
      field: 'lockedStyle',
      code: 'missing_locked_style',
      message: 'lockedStyle object is required.',
    });
  } else {
    if (typeof lockedStyle.id !== 'string' || lockedStyle.id.trim().length === 0) {
      violations.push({
        field: 'lockedStyle.id',
        code: 'invalid_style_id',
        message: 'lockedStyle.id must be a non-empty string.',
      });
    }
    const cap = lockedStyle.ruskinLuminanceCap;
    if (
      typeof cap !== 'number' ||
      !Number.isFinite(cap) ||
      cap < BEAT_FX_INTENSITY_MIN ||
      cap > RUSKIN_MAX_LUMINANCE
    ) {
      violations.push({
        field: 'lockedStyle.ruskinLuminanceCap',
        code: 'ruskin_luminance_out_of_bounds',
        message: `lockedStyle.ruskinLuminanceCap must be a finite number in [${BEAT_FX_INTENSITY_MIN}, ${RUSKIN_MAX_LUMINANCE}].`,
      });
    }
  }

  const performanceRules = payload.performanceRules;
  if (!isPlainRecord(performanceRules)) {
    violations.push({
      field: 'performanceRules',
      code: 'missing_performance_rules',
      message: 'performanceRules object is required.',
    });
  } else {
    if (typeof performanceRules.silentActingLocked !== 'boolean') {
      violations.push({
        field: 'performanceRules.silentActingLocked',
        code: 'invalid_silent_acting_locked',
        message: 'performanceRules.silentActingLocked must be a boolean.',
      });
    }
    if (performanceRules.allowSinging !== 0 && performanceRules.allowSinging !== 1) {
      violations.push({
        field: 'performanceRules.allowSinging',
        code: 'invalid_allow_singing',
        message: 'performanceRules.allowSinging must be 0 or 1.',
      });
    } else if (
      performanceRules.silentActingLocked === true &&
      performanceRules.allowSinging !== 0
    ) {
      violations.push({
        field: 'performanceRules.allowSinging',
        code: 'silent_acting_lock_violation',
        message: 'performanceRules.allowSinging must be 0 whenever silentActingLocked is true.',
      });
    }
  }

  const spatial3DGuide = payload.spatial3DGuide;
  if (!isPlainRecord(spatial3DGuide)) {
    violations.push({
      field: 'spatial3DGuide',
      code: 'missing_spatial_3d_guide',
      message: 'spatial3DGuide object is required.',
    });
  } else {
    const vace = spatial3DGuide.vaceControlStrength;
    if (
      typeof vace !== 'number' ||
      !Number.isFinite(vace) ||
      vace < VACE_STRENGTH_MIN ||
      vace > VACE_STRENGTH_MAX
    ) {
      violations.push({
        field: 'spatial3DGuide.vaceControlStrength',
        code: 'vace_strength_out_of_bounds',
        message: `spatial3DGuide.vaceControlStrength must be a finite number in [${VACE_STRENGTH_MIN}, ${VACE_STRENGTH_MAX}].`,
      });
    }

    for (const transformKey of ['startCameraTransform', 'endCameraTransform'] as const) {
      const transform = spatial3DGuide[transformKey];
      if (!isPlainRecord(transform)) {
        violations.push({
          field: `spatial3DGuide.${transformKey}`,
          code: 'missing_camera_transform',
          message: `spatial3DGuide.${transformKey} object is required.`,
        });
      } else {
        for (const numKey of ['fovDeg', 'zMeters', 'yawDeg'] as const) {
          const val = transform[numKey];
          if (typeof val !== 'number' || !Number.isFinite(val)) {
            violations.push({
              field: `spatial3DGuide.${transformKey}.${numKey}`,
              code: 'non_finite_camera_transform',
              message: `spatial3DGuide.${transformKey}.${numKey} must be a finite number.`,
            });
          }
        }
      }
    }
  }

  validateDualMasterCameras(payload.dualMasterCameras, violations);

  validatePinnedWorldBibleRefs(payload.pinnedWorldBibleRefs, violations);

  if (payload.vace3DAnchors !== undefined && payload.vace3DAnchors !== null) {
    if (!isPlainRecord(payload.vace3DAnchors)) {
      violations.push({
        field: 'vace3DAnchors',
        code: 'invalid_vace_3d_anchors',
        message: 'vace3DAnchors must be a plain object when provided.',
      });
    } else {
      validateShotPackAnchors(payload.vace3DAnchors, violations);
    }
  }

  return {
    valid: violations.length === 0,
    schemaVersion:
      schemaVersion === 'northbarn.shotpack.v2' ? 'northbarn.shotpack.v2' : 'unknown',
    violations,
  };
}

/**
 * Validates a `loom3d.wan22_shot_pack.v2` Cinema Stage manifest payload.
 */
export function validateWan22ShotPackV2(
  payload: unknown
): ShotPackValidationResult {
  const violations: ShotPackValidationIssue[] = [];

  if (!isPlainRecord(payload)) {
    violations.push({
      field: 'manifest',
      code: 'invalid_object',
      message: 'Wan 2.2 shot pack manifest must be a non-null JSON object.',
    });
    return { valid: false, schemaVersion: 'unknown', violations };
  }

  const schema = payload.schema;
  if (schema !== 'loom3d.wan22_shot_pack.v2') {
    violations.push({
      field: 'schema',
      code: 'invalid_schema_version',
      message: `schema must be "loom3d.wan22_shot_pack.v2" (received ${JSON.stringify(schema)}).`,
    });
  }

  const camera = payload.camera;
  if (!isPlainRecord(camera)) {
    violations.push({
      field: 'camera',
      code: 'missing_camera',
      message: 'camera object is required.',
    });
  } else {
    const focal = camera.focalLengthMm;
    if (
      typeof focal !== 'number' ||
      !Number.isFinite(focal) ||
      focal < FOCAL_LENGTH_MM_MIN ||
      focal > FOCAL_LENGTH_MM_MAX
    ) {
      violations.push({
        field: 'camera.focalLengthMm',
        code: 'focal_length_out_of_bounds',
        message: `camera.focalLengthMm must be a finite number in [${FOCAL_LENGTH_MM_MIN}, ${FOCAL_LENGTH_MM_MAX}].`,
      });
    }

    const vace = camera.recommendedVaceStrength;
    if (
      typeof vace !== 'number' ||
      !Number.isFinite(vace) ||
      vace < VACE_STRENGTH_MIN ||
      vace > VACE_STRENGTH_MAX
    ) {
      violations.push({
        field: 'camera.recommendedVaceStrength',
        code: 'vace_strength_out_of_bounds',
        message: `camera.recommendedVaceStrength must be a finite number in [${VACE_STRENGTH_MIN}, ${VACE_STRENGTH_MAX}].`,
      });
    }
  }

  const beatFx = payload.beatFx;
  if (!isPlainRecord(beatFx)) {
    violations.push({
      field: 'beatFx',
      code: 'missing_beat_fx',
      message: 'beatFx object is required.',
    });
  } else {
    const bpm = beatFx.bpm;
    if (
      typeof bpm !== 'number' ||
      !Number.isFinite(bpm) ||
      bpm < SHOT_PACK_BPM_MIN ||
      bpm > SHOT_PACK_BPM_MAX
    ) {
      violations.push({
        field: 'beatFx.bpm',
        code: 'bpm_out_of_bounds',
        message: `beatFx.bpm must be a finite number in [${SHOT_PACK_BPM_MIN}, ${SHOT_PACK_BPM_MAX}].`,
      });
    }

    const intensity = beatFx.intensity;
    if (
      typeof intensity !== 'number' ||
      !Number.isFinite(intensity) ||
      intensity < BEAT_FX_INTENSITY_MIN ||
      intensity > RUSKIN_MAX_LUMINANCE
    ) {
      violations.push({
        field: 'beatFx.intensity',
        code: 'intensity_out_of_bounds',
        message: `beatFx.intensity must be a finite number in [${BEAT_FX_INTENSITY_MIN}, ${RUSKIN_MAX_LUMINANCE}].`,
      });
    }

    const ruskin = beatFx.ruskinMaxLuminance;
    if (
      typeof ruskin !== 'number' ||
      !Number.isFinite(ruskin) ||
      ruskin < BEAT_FX_INTENSITY_MIN ||
      ruskin > RUSKIN_MAX_LUMINANCE
    ) {
      violations.push({
        field: 'beatFx.ruskinMaxLuminance',
        code: 'ruskin_luminance_out_of_bounds',
        message: `beatFx.ruskinMaxLuminance must be a finite number in [${BEAT_FX_INTENSITY_MIN}, ${RUSKIN_MAX_LUMINANCE}].`,
      });
    }

    const maxFlashHz = beatFx.maxFlashHz;
    if (
      typeof maxFlashHz !== 'number' ||
      !Number.isFinite(maxFlashHz) ||
      maxFlashHz <= 0 ||
      maxFlashHz > MAX_SAFE_FLASH_HZ
    ) {
      violations.push({
        field: 'beatFx.maxFlashHz',
        code: 'flash_hz_out_of_bounds',
        message: `beatFx.maxFlashHz must be a finite number in (0, ${MAX_SAFE_FLASH_HZ}].`,
      });
    }
  }

  const vaceInputs = payload.vaceControlInputs;
  if (isPlainRecord(vaceInputs)) {
    for (const imageKey of [
      'start_image',
      'mid_reference_image',
      'end_image',
      'static_aov_depth_normal',
    ] as const) {
      const val = vaceInputs[imageKey];
      if (val !== null && val !== undefined && !isValidAnchorImageDataUrl(val)) {
        violations.push({
          field: `vaceControlInputs.${imageKey}`,
          code: 'invalid_anchor_image_url',
          message: `vaceControlInputs.${imageKey} must be null or a valid base64 data:image/(png|jpeg|webp) URL.`,
        });
      }
    }

    if (vaceInputs.control_video !== null && vaceInputs.control_video !== undefined) {
      const cv = vaceInputs.control_video;
      if (!isPlainRecord(cv)) {
        violations.push({
          field: 'vaceControlInputs.control_video',
          code: 'invalid_control_video',
          message: 'vaceControlInputs.control_video must be an object or null.',
        });
      } else {
        const cvVace = cv.vaceControlStrength;
        if (
          typeof cvVace !== 'number' ||
          !Number.isFinite(cvVace) ||
          cvVace < VACE_STRENGTH_MIN ||
          cvVace > VACE_STRENGTH_MAX
        ) {
          violations.push({
            field: 'vaceControlInputs.control_video.vaceControlStrength',
            code: 'vace_strength_out_of_bounds',
            message: `control_video.vaceControlStrength must be a finite number in [${VACE_STRENGTH_MIN}, ${VACE_STRENGTH_MAX}].`,
          });
        }
        if (
          cv.dataUrl !== null &&
          cv.dataUrl !== undefined &&
          !isValidControlVideoDataUrl(cv.dataUrl)
        ) {
          violations.push({
            field: 'vaceControlInputs.control_video.dataUrl',
            code: 'invalid_control_video_url',
            message:
              'vaceControlInputs.control_video.dataUrl must be null or a valid base64 data:video/(webm|mp4) URL.',
          });
        }
        if (
          cv.filename !== null &&
          cv.filename !== undefined &&
          !isSafeControlVideoFilename(cv.filename)
        ) {
          violations.push({
            field: 'vaceControlInputs.control_video.filename',
            code: 'invalid_control_video_filename',
            message:
              'vaceControlInputs.control_video.filename must be null or a flat safe basename matching ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$ with no "..", "/", or "\\".',
          });
        }
      }
    }
  }

  return {
    valid: violations.length === 0,
    schemaVersion:
      schema === 'loom3d.wan22_shot_pack.v2' ? 'loom3d.wan22_shot_pack.v2' : 'unknown',
    violations,
  };
}
