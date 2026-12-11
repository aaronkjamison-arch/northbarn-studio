/**
 * Canonical `northbarn.shotpack.v3` contract, `northbarn.shotpack_bundle.v3`
 * multi-scene wrapper, and pure fail-closed legacy adapters.
 *
 * Unifies all four shot-pack schemas onto one strict contract:
 *   - `northbarn.shotpack.v3` (canonical)
 *   - `northbarn.shotpack.v2` (Film Studio store)
 *   - `loom3d.wan22_shot_pack.v2` (Loom 3D Cinema Stage)
 *   - `nbs.runpod-cloud48.v2` (Studio Hub Google Drive job payload)
 *
 * Zero runtime dependencies so both Vite browser bundles and `tsx server.ts`
 * can import this module directly.
 */

import {
  BEAT_FX_INTENSITY_MIN,
  FOCAL_LENGTH_MM_DEFAULT,
  FOCAL_LENGTH_MM_MAX,
  FOCAL_LENGTH_MM_MIN,
  MAX_PINNED_REF_FIELD_LENGTH,
  MAX_PINNED_WORLD_BIBLE_REFS,
  MAX_SAFE_FLASH_HZ,
  MAX_SHOT_PACK_FRAMES,
  MAX_SHOT_PACK_TIMING_SEC,
  MIN_SCENE_DURATION_SEC,
  RUSKIN_MAX_LUMINANCE,
  SHOT_PACK_BPM_DEFAULT,
  SHOT_PACK_BPM_MAX,
  SHOT_PACK_BPM_MIN,
  SHOT_PACK_FPS,
  VACE_STRENGTH_MAX,
  VACE_STRENGTH_MIN,
  clampFocalLengthMm,
  clampRuskinLuminance,
  clampShotPackBpm,
  clampVaceStrength,
  normalizeShotPackTiming,
  resolveSilentActingAllowSinging,
  validateDualMasterCameras,
  validateNorthBarnShotPackV2,
  validatePinnedWorldBibleRefs,
  validateShotPackAnchors,
  validateWan22ShotPackV2,
  type NormalizedShotPackTiming,
  type ShotPackValidationIssue,
} from './shotPackGuardrails';

export const SHOT_PACK_V3_SCHEMA = 'northbarn.shotpack.v3' as const;
export const SHOT_PACK_BUNDLE_V3_SCHEMA = 'northbarn.shotpack_bundle.v3' as const;

export type SupportedShotPackSchema =
  | 'northbarn.shotpack.v3'
  | 'northbarn.shotpack.v2'
  | 'loom3d.wan22_shot_pack.v2'
  | 'nbs.runpod-cloud48.v2';

export type CanonicalShotPackPipelineId = 'wan22_vace_48gb' | 'wan22_s2v_48gb';

export type ShotPackRunnerTarget =
  | 'runpod_pod_comfyui'
  | 'runpod_serverless'
  | 'local_shotpack_v3'
  | 'antigravity_local';

export type ShotPackSceneKey = 'clearing' | 'lantern' | 'shoreline' | 'rimlight';

export interface ShotPackCameraTransform {
  fovDeg: number;
  zMeters: number;
  yawDeg: number;
}

export interface ShotPackV3Anchors {
  rendererEngine: 'threejs_stage_v2' | 'loom3d_cinema_stage_v2';
  start_image: string | null;
  mid_image: string | null;
  end_image: string | null;
  aov_depth_normal: string | null;
  control_video_webm: string | null;
  control_video_filename: string | null;
  control_video_duration_sec: number | null;
  control_video_frames: number | null;
  control_video_byte_length: number | null;
}

export interface ShotPackV3PinnedRef {
  id: string;
  kind: string;
  name: string;
  angleLabel: string;
  continuityNotes: string;
}

export interface NorthBarnShotPackV3 {
  schemaVersion: typeof SHOT_PACK_V3_SCHEMA;
  sourceSchema: SupportedShotPackSchema;
  pipelineId: CanonicalShotPackPipelineId;
  projectId: string;
  projectTitle: string;
  songLabel: string;
  bpm: number;
  maxFlashHz: number;
  runnerTargets: ShotPackRunnerTarget[];
  beatNumber: number;
  actLabel: string;
  sceneTitle: string;
  timing: NormalizedShotPackTiming;
  lockedStyle: {
    id: string;
    title: string;
    mediumPrompt: string;
    ruskinLuminanceCap: number;
  };
  performanceRules: {
    silentActingLocked: boolean;
    allowSinging: 0 | 1;
    continuityLock: string;
  };
  spatial3DGuide: {
    sceneKey: ShotPackSceneKey;
    shotScale: string;
    cameraMove: string;
    focalLengthMm: number;
    vaceControlStrength: number;
    startCameraTransform: ShotPackCameraTransform;
    endCameraTransform: ShotPackCameraTransform;
  };
  dualMasterCameras: {
    masterA_16x9: { resolution: '3840x2160'; fovDeg: 34 };
    masterB_9x16: {
      resolution: '1080x1920';
      fovDeg: 40;
      mobileSafeBox: true;
    };
  };
  vace3DAnchors: ShotPackV3Anchors;
  pinnedWorldBibleRefs: ShotPackV3PinnedRef[];
  directorPrompt: string;
  exportedAtIso: string;
}

export interface NorthBarnShotPackBundleV3 {
  schemaVersion: typeof SHOT_PACK_BUNDLE_V3_SCHEMA;
  projectId: string;
  projectTitle: string;
  exportedAtIso: string;
  totalScenes: number;
  colorGrade?: string;
  dualMasters?: string[];
  shotPacks: NorthBarnShotPackV3[];
}

export interface ShotPackV3ValidationResult {
  valid: boolean;
  schemaVersion: SupportedShotPackSchema | 'unknown';
  violations: ShotPackValidationIssue[];
}

export interface ShotPackNormalizationResult {
  valid: boolean;
  sourceSchema: SupportedShotPackSchema | 'unknown';
  shotPack: NorthBarnShotPackV3 | null;
  violations: ShotPackValidationIssue[];
}

const VALID_SCENE_KEYS = new Set<ShotPackSceneKey>([
  'clearing',
  'lantern',
  'shoreline',
  'rimlight',
]);

const VALID_RUNNER_TARGETS = new Set<ShotPackRunnerTarget>([
  'runpod_pod_comfyui',
  'runpod_serverless',
  'local_shotpack_v3',
  'antigravity_local',
]);

const VALID_RENDERER_ENGINES = new Set<ShotPackV3Anchors['rendererEngine']>([
  'threejs_stage_v2',
  'loom3d_cinema_stage_v2',
]);

const VALID_SUPPORTED_SCHEMAS = new Set<SupportedShotPackSchema>([
  'northbarn.shotpack.v3',
  'northbarn.shotpack.v2',
  'loom3d.wan22_shot_pack.v2',
  'nbs.runpod-cloud48.v2',
]);

export const MAX_SHOT_PACK_PROMPT_LENGTH = 8000;
export const MAX_SHOT_PACK_TITLE_LENGTH = 240;
export const MAX_SHOT_PACK_ID_LENGTH = 160;
export const MAX_SHOT_PACK_ISO_LENGTH = 64;
export const MAX_RUNNER_TARGETS = 16;
const MAX_NORMALIZE_RECURSION_DEPTH = 1;

export const DEFAULT_RUNNER_TARGETS: readonly ShotPackRunnerTarget[] = [
  'runpod_pod_comfyui',
  'runpod_serverless',
  'local_shotpack_v3',
];

const DEFAULT_DUAL_MASTER_CAMERAS: NorthBarnShotPackV3['dualMasterCameras'] = {
  masterA_16x9: { resolution: '3840x2160', fovDeg: 34 },
  masterB_9x16: {
    resolution: '1080x1920',
    fovDeg: 40,
    mobileSafeBox: true,
  },
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function asSafeString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function truncateString(value: unknown, maxLength: number, fallback = ''): string {
  const str = typeof value === 'string' ? value : fallback;
  return str.length > maxLength ? str.slice(0, maxLength) : str;
}

export function parseFocalLengthMmFromText(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/(\d+(?:\.\d+)?)\s*mm\b/i);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

function asSceneKey(value: unknown): ShotPackSceneKey {
  return typeof value === 'string' && VALID_SCENE_KEYS.has(value as ShotPackSceneKey)
    ? (value as ShotPackSceneKey)
    : 'clearing';
}

function asRunnerTargets(value: unknown): ShotPackRunnerTarget[] {
  if (!Array.isArray(value)) return [...DEFAULT_RUNNER_TARGETS];
  const filtered = value
    .filter(
      (t): t is ShotPackRunnerTarget =>
        typeof t === 'string' && VALID_RUNNER_TARGETS.has(t as ShotPackRunnerTarget)
    )
    .slice(0, MAX_RUNNER_TARGETS);
  return filtered.length > 0 ? filtered : [...DEFAULT_RUNNER_TARGETS];
}

function asPositiveFiniteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function asNonNegativeIntOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

function asPositiveIntOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.max(1, Math.round(value))
    : null;
}

function asFiniteNumberOrDefault(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asPositiveFiniteNumberOrDefault(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function normalizePinnedRefs(value: unknown): ShotPackV3PinnedRef[] {
  if (!Array.isArray(value)) return [];
  const refs: ShotPackV3PinnedRef[] = [];
  for (const item of value) {
    if (!isPlainRecord(item)) continue;
    refs.push({
      id: asSafeString(item.id),
      kind: asSafeString(item.kind),
      name: asSafeString(item.name),
      angleLabel: asSafeString(item.angleLabel),
      continuityNotes: asSafeString(item.continuityNotes),
    });
  }
  return refs;
}

/**
 * Strictly validates a canonical `northbarn.shotpack.v3` payload (fail-closed).
 */
export function validateNorthBarnShotPackV3(
  payload: unknown
): ShotPackV3ValidationResult {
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
  if (schemaVersion !== SHOT_PACK_V3_SCHEMA) {
    violations.push({
      field: 'schemaVersion',
      code: 'invalid_schema_version',
      message: `schemaVersion must be "${SHOT_PACK_V3_SCHEMA}" (received ${JSON.stringify(schemaVersion)}).`,
    });
  }

  const pipelineId = payload.pipelineId;
  if (pipelineId !== 'wan22_vace_48gb' && pipelineId !== 'wan22_s2v_48gb') {
    violations.push({
      field: 'pipelineId',
      code: 'invalid_pipeline_id',
      message: 'pipelineId must be "wan22_vace_48gb" or "wan22_s2v_48gb".',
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

  const maxFlashHz = payload.maxFlashHz;
  if (
    typeof maxFlashHz !== 'number' ||
    !Number.isFinite(maxFlashHz) ||
    maxFlashHz <= 0 ||
    maxFlashHz > MAX_SAFE_FLASH_HZ
  ) {
    violations.push({
      field: 'maxFlashHz',
      code: 'flash_hz_out_of_bounds',
      message: `maxFlashHz must be a finite number in (0, ${MAX_SAFE_FLASH_HZ}].`,
    });
  }

  const stringFields: ReadonlyArray<{
    field: string;
    value: unknown;
    maxLength: number;
  }> = [
    { field: 'projectId', value: payload.projectId, maxLength: MAX_SHOT_PACK_ID_LENGTH },
    { field: 'projectTitle', value: payload.projectTitle, maxLength: MAX_SHOT_PACK_TITLE_LENGTH },
    { field: 'songLabel', value: payload.songLabel, maxLength: MAX_SHOT_PACK_TITLE_LENGTH },
    { field: 'actLabel', value: payload.actLabel, maxLength: MAX_SHOT_PACK_ID_LENGTH },
    { field: 'sceneTitle', value: payload.sceneTitle, maxLength: MAX_SHOT_PACK_TITLE_LENGTH },
    { field: 'directorPrompt', value: payload.directorPrompt, maxLength: MAX_SHOT_PACK_PROMPT_LENGTH },
    { field: 'exportedAtIso', value: payload.exportedAtIso, maxLength: MAX_SHOT_PACK_ISO_LENGTH },
  ];
  for (const { field, value, maxLength } of stringFields) {
    if (typeof value !== 'string' || value.length > maxLength) {
      violations.push({
        field,
        code: 'invalid_string_field',
        message: `${field} must be a string with length <= ${maxLength}.`,
      });
    }
  }

  if (
    !Array.isArray(payload.runnerTargets) ||
    payload.runnerTargets.length === 0 ||
    payload.runnerTargets.length > MAX_RUNNER_TARGETS ||
    payload.runnerTargets.some(
      (t) =>
        typeof t !== 'string' ||
        !VALID_RUNNER_TARGETS.has(t as ShotPackRunnerTarget)
    )
  ) {
    violations.push({
      field: 'runnerTargets',
      code: 'invalid_runner_targets',
      message: `runnerTargets must be a non-empty array (<= ${MAX_RUNNER_TARGETS} items) containing only: ${Array.from(VALID_RUNNER_TARGETS).join(', ')}.`,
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
    if (
      typeof lockedStyle.id !== 'string' ||
      lockedStyle.id.trim().length === 0 ||
      lockedStyle.id.length > MAX_SHOT_PACK_ID_LENGTH
    ) {
      violations.push({
        field: 'lockedStyle.id',
        code: 'invalid_style_id',
        message: `lockedStyle.id must be a non-empty string with length <= ${MAX_SHOT_PACK_ID_LENGTH}.`,
      });
    }
    if (
      typeof lockedStyle.mediumPrompt !== 'string' ||
      lockedStyle.mediumPrompt.length > MAX_SHOT_PACK_PROMPT_LENGTH
    ) {
      violations.push({
        field: 'lockedStyle.mediumPrompt',
        code: 'invalid_string_field',
        message: `lockedStyle.mediumPrompt must be a string with length <= ${MAX_SHOT_PACK_PROMPT_LENGTH}.`,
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
    if (pipelineId === 'wan22_s2v_48gb') {
      if (performanceRules.silentActingLocked === true) {
        violations.push({
          field: 'performanceRules.silentActingLocked',
          code: 's2v_silent_acting_conflict',
          message:
            'pipelineId "wan22_s2v_48gb" cannot have performanceRules.silentActingLocked set to true.',
        });
      }
      if (performanceRules.allowSinging === 0) {
        violations.push({
          field: 'performanceRules.allowSinging',
          code: 's2v_allow_singing_conflict',
          message:
            'pipelineId "wan22_s2v_48gb" requires performanceRules.allowSinging to be 1.',
        });
      }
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
    if (
      typeof spatial3DGuide.sceneKey !== 'string' ||
      !VALID_SCENE_KEYS.has(spatial3DGuide.sceneKey as ShotPackSceneKey)
    ) {
      violations.push({
        field: 'spatial3DGuide.sceneKey',
        code: 'invalid_scene_key',
        message:
          'spatial3DGuide.sceneKey must be one of: clearing, lantern, shoreline, rimlight.',
      });
    }

    const focal = spatial3DGuide.focalLengthMm;
    if (
      typeof focal !== 'number' ||
      !Number.isFinite(focal) ||
      focal < FOCAL_LENGTH_MM_MIN ||
      focal > FOCAL_LENGTH_MM_MAX
    ) {
      violations.push({
        field: 'spatial3DGuide.focalLengthMm',
        code: 'focal_length_out_of_bounds',
        message: `spatial3DGuide.focalLengthMm must be a finite number in [${FOCAL_LENGTH_MM_MIN}, ${FOCAL_LENGTH_MM_MAX}].`,
      });
    }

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
          } else if (numKey === 'fovDeg' && val <= 0) {
            violations.push({
              field: `spatial3DGuide.${transformKey}.fovDeg`,
              code: 'invalid_camera_fov',
              message: `spatial3DGuide.${transformKey}.fovDeg must be a positive finite number > 0.`,
            });
          }
        }
      }
    }
  }

  validateDualMasterCameras(payload.dualMasterCameras, violations);

  validatePinnedWorldBibleRefs(payload.pinnedWorldBibleRefs, violations);

  if (!isPlainRecord(payload.vace3DAnchors)) {
    violations.push({
      field: 'vace3DAnchors',
      code: 'missing_vace_3d_anchors',
      message: 'vace3DAnchors object is required.',
    });
  } else {
    const anchors = payload.vace3DAnchors;
    if (
      typeof anchors.rendererEngine !== 'string' ||
      !VALID_RENDERER_ENGINES.has(
        anchors.rendererEngine as ShotPackV3Anchors['rendererEngine']
      )
    ) {
      violations.push({
        field: 'vace3DAnchors.rendererEngine',
        code: 'invalid_renderer_engine',
        message: `vace3DAnchors.rendererEngine must be one of: ${Array.from(VALID_RENDERER_ENGINES).join(', ')}.`,
      });
    }
    validateShotPackAnchors(anchors, violations);
    if (
      anchors.control_video_duration_sec !== null &&
      anchors.control_video_duration_sec !== undefined &&
      (typeof anchors.control_video_duration_sec !== 'number' ||
        !Number.isFinite(anchors.control_video_duration_sec) ||
        anchors.control_video_duration_sec <= 0 ||
        anchors.control_video_duration_sec > MAX_SHOT_PACK_TIMING_SEC)
    ) {
      violations.push({
        field: 'vace3DAnchors.control_video_duration_sec',
        code: 'invalid_control_video_duration',
        message: `control_video_duration_sec must be a positive finite number <= ${MAX_SHOT_PACK_TIMING_SEC} or null.`,
      });
    }
    if (
      anchors.control_video_frames !== null &&
      anchors.control_video_frames !== undefined &&
      (typeof anchors.control_video_frames !== 'number' ||
        !Number.isFinite(anchors.control_video_frames) ||
        !Number.isInteger(anchors.control_video_frames) ||
        anchors.control_video_frames <= 0 ||
        anchors.control_video_frames > MAX_SHOT_PACK_FRAMES)
    ) {
      violations.push({
        field: 'vace3DAnchors.control_video_frames',
        code: 'invalid_control_video_frames',
        message: `control_video_frames must be a positive integer <= ${MAX_SHOT_PACK_FRAMES} or null.`,
      });
    }
    if (
      anchors.control_video_byte_length !== null &&
      anchors.control_video_byte_length !== undefined &&
      (typeof anchors.control_video_byte_length !== 'number' ||
        !Number.isFinite(anchors.control_video_byte_length) ||
        !Number.isInteger(anchors.control_video_byte_length) ||
        anchors.control_video_byte_length < 0)
    ) {
      violations.push({
        field: 'vace3DAnchors.control_video_byte_length',
        code: 'invalid_control_video_byte_length',
        message: 'control_video_byte_length must be a non-negative integer or null.',
      });
    }
  }

  return {
    valid: violations.length === 0,
    schemaVersion: schemaVersion === SHOT_PACK_V3_SCHEMA ? SHOT_PACK_V3_SCHEMA : 'unknown',
    violations,
  };
}

function finalizeAdaptedShotPackV3(
  sourceSchema: SupportedShotPackSchema,
  shotPack: NorthBarnShotPackV3
): ShotPackNormalizationResult {
  const v3Check = validateNorthBarnShotPackV3(shotPack);
  if (!v3Check.valid) {
    return {
      valid: false,
      sourceSchema,
      shotPack: null,
      violations: v3Check.violations,
    };
  }
  return {
    valid: true,
    sourceSchema,
    shotPack,
    violations: [],
  };
}

/**
 * Pure fail-closed adapter from `northbarn.shotpack.v2` to `northbarn.shotpack.v3`.
 */
export function adaptNorthBarnV2ToV3(
  payload: Record<string, unknown>
): ShotPackNormalizationResult {
  const validation = validateNorthBarnShotPackV2(payload);
  if (!validation.valid) {
    return {
      valid: false,
      sourceSchema: 'northbarn.shotpack.v2',
      shotPack: null,
      violations: validation.violations,
    };
  }

  const timing = payload.timing as NormalizedShotPackTiming;
  const lockedStyle = payload.lockedStyle as Record<string, unknown>;
  const perf = payload.performanceRules as Record<string, unknown>;
  const guide = payload.spatial3DGuide as Record<string, unknown>;
  const anchors = isPlainRecord(payload.vace3DAnchors) ? payload.vace3DAnchors : {};
  const startCam = guide.startCameraTransform as ShotPackCameraTransform;
  const endCam = guide.endCameraTransform as ShotPackCameraTransform;
  const adapterViolations: ShotPackValidationIssue[] = [];
  if (startCam.fovDeg <= 0) {
    adapterViolations.push({
      field: 'spatial3DGuide.startCameraTransform.fovDeg',
      code: 'invalid_camera_fov',
      message: 'spatial3DGuide.startCameraTransform.fovDeg must be a positive finite number > 0.',
    });
  }
  if (endCam.fovDeg <= 0) {
    adapterViolations.push({
      field: 'spatial3DGuide.endCameraTransform.fovDeg',
      code: 'invalid_camera_fov',
      message: 'spatial3DGuide.endCameraTransform.fovDeg must be a positive finite number > 0.',
    });
  }
  let validatedSceneKey: ShotPackSceneKey | null = null;
  if (
    typeof guide.sceneKey === 'string' &&
    VALID_SCENE_KEYS.has(guide.sceneKey as ShotPackSceneKey)
  ) {
    validatedSceneKey = guide.sceneKey as ShotPackSceneKey;
  } else {
    adapterViolations.push({
      field: 'spatial3DGuide.sceneKey',
      code: 'invalid_scene_key',
      message: `spatial3DGuide.sceneKey must be one of: ${Array.from(VALID_SCENE_KEYS).join(', ')}.`,
    });
  }

  let validatedFocalLengthMm: number;
  if (guide.focalLengthMm !== undefined) {
    if (
      typeof guide.focalLengthMm !== 'number' ||
      !Number.isFinite(guide.focalLengthMm) ||
      guide.focalLengthMm < FOCAL_LENGTH_MM_MIN ||
      guide.focalLengthMm > FOCAL_LENGTH_MM_MAX
    ) {
      adapterViolations.push({
        field: 'spatial3DGuide.focalLengthMm',
        code: 'focal_length_out_of_bounds',
        message: `spatial3DGuide.focalLengthMm must be a finite number in [${FOCAL_LENGTH_MM_MIN}, ${FOCAL_LENGTH_MM_MAX}].`,
      });
      validatedFocalLengthMm = FOCAL_LENGTH_MM_DEFAULT;
    } else {
      validatedFocalLengthMm = guide.focalLengthMm;
    }
  } else {
    const parsedFocal =
      parseFocalLengthMmFromText(guide.shotScale) ??
      parseFocalLengthMmFromText(guide.cameraMove);
    validatedFocalLengthMm =
      parsedFocal !== null
        ? clampFocalLengthMm(parsedFocal)
        : startCam.fovDeg <= 32
          ? 50
          : FOCAL_LENGTH_MM_DEFAULT;
  }

  let validatedRunnerTargets: ShotPackRunnerTarget[] = [...DEFAULT_RUNNER_TARGETS];
  if (payload.runnerTargets !== undefined) {
    if (
      !Array.isArray(payload.runnerTargets) ||
      payload.runnerTargets.length === 0 ||
      payload.runnerTargets.some(
        (t) =>
          typeof t !== 'string' ||
          !VALID_RUNNER_TARGETS.has(t as ShotPackRunnerTarget)
      )
    ) {
      adapterViolations.push({
        field: 'runnerTargets',
        code: 'invalid_runner_targets',
        message: `runnerTargets must be a non-empty array containing only: ${Array.from(VALID_RUNNER_TARGETS).join(', ')}.`,
      });
    } else {
      validatedRunnerTargets = payload.runnerTargets as ShotPackRunnerTarget[];
    }
  }

  if (
    anchors.control_video_duration_sec !== null &&
    anchors.control_video_duration_sec !== undefined &&
    (typeof anchors.control_video_duration_sec !== 'number' ||
      !Number.isFinite(anchors.control_video_duration_sec) ||
      anchors.control_video_duration_sec <= 0 ||
      anchors.control_video_duration_sec > MAX_SHOT_PACK_TIMING_SEC)
  ) {
    adapterViolations.push({
      field: 'vace3DAnchors.control_video_duration_sec',
      code: 'invalid_control_video_duration',
      message: `control_video_duration_sec must be a positive finite number <= ${MAX_SHOT_PACK_TIMING_SEC} or null.`,
    });
  }
  if (
    anchors.control_video_frames !== null &&
    anchors.control_video_frames !== undefined &&
    (typeof anchors.control_video_frames !== 'number' ||
      !Number.isFinite(anchors.control_video_frames) ||
      !Number.isInteger(anchors.control_video_frames) ||
      anchors.control_video_frames <= 0 ||
      anchors.control_video_frames > MAX_SHOT_PACK_FRAMES)
  ) {
    adapterViolations.push({
      field: 'vace3DAnchors.control_video_frames',
      code: 'invalid_control_video_frames',
      message: `control_video_frames must be a positive integer <= ${MAX_SHOT_PACK_FRAMES} or null.`,
    });
  }
  if (
    anchors.control_video_byte_length !== null &&
    anchors.control_video_byte_length !== undefined &&
    (typeof anchors.control_video_byte_length !== 'number' ||
      !Number.isFinite(anchors.control_video_byte_length) ||
      !Number.isInteger(anchors.control_video_byte_length) ||
      anchors.control_video_byte_length < 0)
  ) {
    adapterViolations.push({
      field: 'vace3DAnchors.control_video_byte_length',
      code: 'invalid_control_video_byte_length',
      message: 'control_video_byte_length must be a non-negative integer or null.',
    });
  }

  if (adapterViolations.length > 0 || validatedSceneKey === null) {
    return {
      valid: false,
      sourceSchema: 'northbarn.shotpack.v2',
      shotPack: null,
      violations: adapterViolations,
    };
  }
  const allowSinging = perf.allowSinging === 1 ? 1 : 0;
  const bpm = payload.bpm as number;

  const shotPack: NorthBarnShotPackV3 = {
    schemaVersion: SHOT_PACK_V3_SCHEMA,
    sourceSchema: 'northbarn.shotpack.v2',
    pipelineId: allowSinging === 1 ? 'wan22_s2v_48gb' : 'wan22_vace_48gb',
    projectId: asSafeString(payload.projectId),
    projectTitle: asSafeString(payload.projectTitle),
    songLabel: asSafeString(payload.songLabel),
    bpm,
    maxFlashHz: Number(Math.min(MAX_SAFE_FLASH_HZ, bpm / 60).toFixed(2)),
    runnerTargets: validatedRunnerTargets,
    beatNumber: payload.beatNumber as number,
    actLabel: asSafeString(payload.actLabel, 'Act I'),
    sceneTitle: asSafeString(payload.sceneTitle, `Beat ${String(payload.beatNumber)}`),
    timing: {
      startSec: timing.startSec,
      endSec: timing.endSec,
      durationSec: timing.durationSec,
      fps: SHOT_PACK_FPS,
      frameCount: timing.frameCount,
    },
    lockedStyle: {
      id: asSafeString(lockedStyle.id),
      title: asSafeString(lockedStyle.title, 'Mythic Oil & Chiaroscuro'),
      mediumPrompt: asSafeString(lockedStyle.mediumPrompt),
      ruskinLuminanceCap: lockedStyle.ruskinLuminanceCap as number,
    },
    performanceRules: {
      silentActingLocked: Boolean(perf.silentActingLocked),
      allowSinging,
      continuityLock: asSafeString(perf.continuityLock),
    },
    spatial3DGuide: {
      sceneKey: validatedSceneKey,
      shotScale: asSafeString(guide.shotScale, 'Medium Wide'),
      cameraMove: asSafeString(guide.cameraMove, 'Dolly Push'),
      focalLengthMm: validatedFocalLengthMm,
      vaceControlStrength: guide.vaceControlStrength as number,
      startCameraTransform: {
        fovDeg: startCam.fovDeg,
        zMeters: startCam.zMeters,
        yawDeg: startCam.yawDeg,
      },
      endCameraTransform: {
        fovDeg: endCam.fovDeg,
        zMeters: endCam.zMeters,
        yawDeg: endCam.yawDeg,
      },
    },
    dualMasterCameras: {
      masterA_16x9: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterA_16x9 },
      masterB_9x16: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterB_9x16 },
    },
    vace3DAnchors: {
      rendererEngine: 'threejs_stage_v2',
      start_image: asOptionalString(anchors.start_image),
      mid_image: asOptionalString(anchors.mid_image),
      end_image: asOptionalString(anchors.end_image),
      aov_depth_normal: asOptionalString(anchors.aov_depth_normal),
      control_video_webm: asOptionalString(anchors.control_video_webm),
      control_video_filename: asOptionalString(anchors.control_video_filename),
      control_video_duration_sec: asPositiveFiniteOrNull(anchors.control_video_duration_sec),
      control_video_frames: asPositiveIntOrNull(anchors.control_video_frames),
      control_video_byte_length: asNonNegativeIntOrNull(anchors.control_video_byte_length),
    },
    pinnedWorldBibleRefs: normalizePinnedRefs(payload.pinnedWorldBibleRefs),
    directorPrompt: asSafeString(payload.directorPrompt),
    exportedAtIso: asSafeString(payload.exportedAtIso, new Date().toISOString()),
  };

  return finalizeAdaptedShotPackV3('northbarn.shotpack.v2', shotPack);
}

/**
 * Pure fail-closed adapter from `loom3d.wan22_shot_pack.v2` to `northbarn.shotpack.v3`.
 */
export function adaptWan22ShotPackV2ToV3(
  payload: Record<string, unknown>
): ShotPackNormalizationResult {
  const validation = validateWan22ShotPackV2(payload);
  const violations = [...validation.violations];

  const vaceInputs = isPlainRecord(payload.vaceControlInputs)
    ? payload.vaceControlInputs
    : null;
  const controlVideo =
    vaceInputs && isPlainRecord(vaceInputs.control_video)
      ? vaceInputs.control_video
      : null;

  if (controlVideo) {
    if (
      controlVideo.durationSec !== undefined &&
      controlVideo.durationSec !== null &&
      (typeof controlVideo.durationSec !== 'number' ||
        !Number.isFinite(controlVideo.durationSec) ||
        controlVideo.durationSec <= 0 ||
        controlVideo.durationSec > MAX_SHOT_PACK_TIMING_SEC)
    ) {
      violations.push({
        field: 'vaceControlInputs.control_video.durationSec',
        code: 'invalid_control_video_duration',
        message: `control_video.durationSec must be a positive finite number <= ${MAX_SHOT_PACK_TIMING_SEC}.`,
      });
    }
    if (
      controlVideo.frameCount !== undefined &&
      controlVideo.frameCount !== null &&
      (typeof controlVideo.frameCount !== 'number' ||
        !Number.isFinite(controlVideo.frameCount) ||
        !Number.isInteger(controlVideo.frameCount) ||
        controlVideo.frameCount <= 0 ||
        controlVideo.frameCount > MAX_SHOT_PACK_FRAMES)
    ) {
      violations.push({
        field: 'vaceControlInputs.control_video.frameCount',
        code: 'invalid_control_video_frames',
        message: `control_video.frameCount must be a positive integer <= ${MAX_SHOT_PACK_FRAMES}.`,
      });
    }
    if (
      controlVideo.byteLength !== undefined &&
      controlVideo.byteLength !== null &&
      (typeof controlVideo.byteLength !== 'number' ||
        !Number.isFinite(controlVideo.byteLength) ||
        !Number.isInteger(controlVideo.byteLength) ||
        controlVideo.byteLength < 0)
    ) {
      violations.push({
        field: 'vaceControlInputs.control_video.byteLength',
        code: 'invalid_control_video_byte_length',
        message: 'control_video.byteLength must be a non-negative integer.',
      });
    }
  }

  if (violations.length > 0) {
    return {
      valid: false,
      sourceSchema: 'loom3d.wan22_shot_pack.v2',
      shotPack: null,
      violations,
    };
  }

  const camera = payload.camera as Record<string, unknown>;
  const beatFx = payload.beatFx as Record<string, unknown>;
  const venue = isPlainRecord(payload.venue) ? payload.venue : {};
  const durationSecRaw =
    controlVideo && typeof controlVideo.durationSec === 'number'
      ? Math.max(MIN_SCENE_DURATION_SEC, controlVideo.durationSec)
      : 5;
  const timing = normalizeShotPackTiming(0, durationSecRaw);
  const vaceStrength = camera.recommendedVaceStrength as number;
  const focalLengthMm = camera.focalLengthMm as number;

  const shotPack: NorthBarnShotPackV3 = {
    schemaVersion: SHOT_PACK_V3_SCHEMA,
    sourceSchema: 'loom3d.wan22_shot_pack.v2',
    pipelineId: 'wan22_vace_48gb',
    projectId: asSafeString(payload.id, 'loom3d_cinema_stage'),
    projectTitle: asSafeString(venue.venueLabel, 'Loom 3D Cinema Stage'),
    songLabel: 'Loom 3D Cinema Stage Beat-FX',
    bpm: beatFx.bpm as number,
    maxFlashHz: beatFx.maxFlashHz as number,
    runnerTargets: [...DEFAULT_RUNNER_TARGETS],
    beatNumber: 1,
    actLabel: 'Cinema Stage',
    sceneTitle: asSafeString(venue.venueLabel, 'Loom 3D Cinema Shot'),
    timing,
    lockedStyle: {
      id: 'style_loom3d_cinema_stage',
      title: 'Loom 3D Cinema Stage',
      mediumPrompt: asSafeString(
        payload.prompt,
        'Cinema stage 3D-to-paint look-dev (<= 84% Ruskin ceiling).'
      ),
      ruskinLuminanceCap: beatFx.ruskinMaxLuminance as number,
    },
    performanceRules: {
      silentActingLocked: true,
      allowSinging: 0,
      continuityLock: 'loom3d_cinema_stage_aov_lock',
    },
    spatial3DGuide: {
      sceneKey: 'clearing',
      shotScale: focalLengthMm >= 50 ? 'Close-Up' : 'Medium Wide',
      cameraMove: asSafeString(camera.rigMode, 'crane'),
      focalLengthMm,
      vaceControlStrength: vaceStrength,
      startCameraTransform: {
        fovDeg: focalLengthMm >= 50 ? 32 : 35,
        zMeters: focalLengthMm >= 50 ? 3.2 : 6.8,
        yawDeg: 0,
      },
      endCameraTransform: {
        fovDeg: focalLengthMm >= 50 ? 32 : 34,
        zMeters: focalLengthMm >= 50 ? 2.6 : 5.4,
        yawDeg: 8,
      },
    },
    dualMasterCameras: {
      masterA_16x9: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterA_16x9 },
      masterB_9x16: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterB_9x16 },
    },
    vace3DAnchors: {
      rendererEngine: 'loom3d_cinema_stage_v2',
      start_image: vaceInputs ? asOptionalString(vaceInputs.start_image) : null,
      mid_image: vaceInputs ? asOptionalString(vaceInputs.mid_reference_image) : null,
      end_image: vaceInputs ? asOptionalString(vaceInputs.end_image) : null,
      aov_depth_normal: vaceInputs
        ? asOptionalString(vaceInputs.static_aov_depth_normal)
        : null,
      control_video_webm: controlVideo ? asOptionalString(controlVideo.dataUrl) : null,
      control_video_filename: controlVideo
        ? asOptionalString(controlVideo.filename)
        : null,
      control_video_duration_sec: controlVideo
        ? asPositiveFiniteOrNull(controlVideo.durationSec)
        : null,
      control_video_frames: controlVideo
        ? asPositiveIntOrNull(controlVideo.frameCount)
        : null,
      control_video_byte_length: controlVideo
        ? asNonNegativeIntOrNull(controlVideo.byteLength)
        : null,
    },
    pinnedWorldBibleRefs: [],
    directorPrompt: asSafeString(payload.prompt),
    exportedAtIso: asSafeString(payload.createdAtIso, new Date().toISOString()),
  };

  return finalizeAdaptedShotPackV3('loom3d.wan22_shot_pack.v2', shotPack);
}

/**
 * Pure fail-closed adapter from `nbs.runpod-cloud48.v2` Drive job payload
 * to `northbarn.shotpack.v3`.
 */
export function adaptRunPodCloud48V2ToV3(
  payload: Record<string, unknown>
): ShotPackNormalizationResult {
  return adaptRunPodCloud48V2ToV3WithDepth(payload, 0);
}

function adaptRunPodCloud48V2ToV3WithDepth(
  payload: Record<string, unknown>,
  depth: number
): ShotPackNormalizationResult {
  const violations: ShotPackValidationIssue[] = [];

  if (payload.schema !== 'nbs.runpod-cloud48.v2') {
    violations.push({
      field: 'schema',
      code: 'invalid_schema_version',
      message: `schema must be "nbs.runpod-cloud48.v2" (received ${JSON.stringify(payload.schema)}).`,
    });
  }

  const beat = payload.beat;
  if (!isPlainRecord(beat)) {
    violations.push({
      field: 'beat',
      code: 'missing_beat',
      message: 'beat object is required in nbs.runpod-cloud48.v2.',
    });
    return {
      valid: false,
      sourceSchema: 'nbs.runpod-cloud48.v2',
      shotPack: null,
      violations,
    };
  }

  const beatNumber = beat.beatNumber;
  if (
    typeof beatNumber !== 'number' ||
    !Number.isFinite(beatNumber) ||
    !Number.isInteger(beatNumber) ||
    beatNumber < 1
  ) {
    violations.push({
      field: 'beat.beatNumber',
      code: 'invalid_beat_number',
      message: 'beat.beatNumber must be a finite positive integer >= 1.',
    });
  }

  const inSec = beat.inSec;
  const outSec = beat.outSec;
  const validIn =
    typeof inSec === 'number' &&
    Number.isFinite(inSec) &&
    inSec >= 0 &&
    inSec <= MAX_SHOT_PACK_TIMING_SEC;
  const validOut =
    typeof outSec === 'number' &&
    Number.isFinite(outSec) &&
    outSec <= MAX_SHOT_PACK_TIMING_SEC &&
    (validIn
      ? Number((outSec - inSec).toFixed(6)) >= MIN_SCENE_DURATION_SEC
      : outSec >= MIN_SCENE_DURATION_SEC);

  if (!validIn) {
    violations.push({
      field: 'beat.inSec',
      code: 'invalid_start_sec',
      message: `beat.inSec must be a finite number in [0, ${MAX_SHOT_PACK_TIMING_SEC}].`,
    });
  }
  if (!validOut) {
    violations.push({
      field: 'beat.outSec',
      code: 'invalid_end_sec',
      message: `beat.outSec must be a finite number in [beat.inSec + ${MIN_SCENE_DURATION_SEC}, ${MAX_SHOT_PACK_TIMING_SEC}].`,
    });
  }

  const vace = beat.vaceStrength;
  if (
    typeof vace !== 'number' ||
    !Number.isFinite(vace) ||
    vace < VACE_STRENGTH_MIN ||
    vace > VACE_STRENGTH_MAX
  ) {
    violations.push({
      field: 'beat.vaceStrength',
      code: 'vace_strength_out_of_bounds',
      message: `beat.vaceStrength must be a finite number in [${VACE_STRENGTH_MIN}, ${VACE_STRENGTH_MAX}].`,
    });
  }

  const ruskin = beat.ruskinCap;
  if (
    typeof ruskin !== 'number' ||
    !Number.isFinite(ruskin) ||
    ruskin < BEAT_FX_INTENSITY_MIN ||
    ruskin > RUSKIN_MAX_LUMINANCE
  ) {
    violations.push({
      field: 'beat.ruskinCap',
      code: 'ruskin_luminance_out_of_bounds',
      message: `beat.ruskinCap must be a finite number in [${BEAT_FX_INTENSITY_MIN}, ${RUSKIN_MAX_LUMINANCE}].`,
    });
  }

  // Validate optional embedded shotPack / shotPackManifest fail-closed
  let embeddedV3: NorthBarnShotPackV3 | null = null;
  const rawEmbedded = payload.shotPack ?? payload.shotPackManifest;
  if (rawEmbedded !== undefined && rawEmbedded !== null) {
    let parsedEmbedded: unknown = rawEmbedded;
    if (typeof rawEmbedded === 'string') {
      try {
        parsedEmbedded = JSON.parse(rawEmbedded);
      } catch {
        violations.push({
          field: 'shotPackManifest',
          code: 'invalid_embedded_manifest',
          message: 'Embedded shotPackManifest string is not valid JSON.',
        });
        parsedEmbedded = null;
      }
    }
    if (parsedEmbedded !== null) {
      if (
        parsedEmbedded === payload ||
        (isPlainRecord(parsedEmbedded) &&
          parsedEmbedded.schema === 'nbs.runpod-cloud48.v2')
      ) {
        violations.push({
          field: 'shotPackManifest',
          code: 'nested_cloud48_not_allowed',
          message:
            'Embedded shotPack / shotPackManifest cannot be a nested or circular nbs.runpod-cloud48.v2 payload.',
        });
      } else if (depth >= MAX_NORMALIZE_RECURSION_DEPTH) {
        violations.push({
          field: 'shotPackManifest',
          code: 'max_recursion_depth_exceeded',
          message:
            'Embedded shotPack / shotPackManifest exceeded maximum recursion depth.',
        });
      } else {
        const embeddedNorm = normalizeShotPackToV3WithDepth(
          parsedEmbedded,
          depth + 1
        );
        if (!embeddedNorm.valid || !embeddedNorm.shotPack) {
          for (const v of embeddedNorm.violations) {
            violations.push({
              field: `shotPackManifest.${v.field}`,
              code: v.code,
              message: v.message,
            });
          }
        } else {
          embeddedV3 = embeddedNorm.shotPack;
        }
      }
    }
  }

  if (violations.length > 0) {
    return {
      valid: false,
      sourceSchema: 'nbs.runpod-cloud48.v2',
      shotPack: null,
      violations,
    };
  }

  const toolMix = Array.isArray(beat.toolMix)
    ? beat.toolMix.filter((t): t is string => typeof t === 'string')
    : [];
  const isS2V =
    payload.kind === 'wan22_s2v_48gb' ||
    payload.kind === 'film_ultra96_v2v_s2v' ||
    toolMix.includes('vocal_lipsync_s2v');
  const pipelineId: CanonicalShotPackPipelineId = isS2V
    ? 'wan22_s2v_48gb'
    : 'wan22_vace_48gb';
  const timing = normalizeShotPackTiming(inSec as number, outSec as number);
  const silentActingLocked = !isS2V;
  const allowSinging = resolveSilentActingAllowSinging(silentActingLocked, isS2V ? 1 : 0);

  const shotPack: NorthBarnShotPackV3 = {
    schemaVersion: SHOT_PACK_V3_SCHEMA,
    sourceSchema: 'nbs.runpod-cloud48.v2',
    pipelineId,
    projectId: asSafeString(payload.projectId, embeddedV3?.projectId ?? ''),
    projectTitle: asSafeString(payload.projectTitle, embeddedV3?.projectTitle ?? ''),
    songLabel: embeddedV3?.songLabel ?? '',
    bpm: embeddedV3?.bpm ?? SHOT_PACK_BPM_DEFAULT,
    maxFlashHz: embeddedV3?.maxFlashHz ?? MAX_SAFE_FLASH_HZ,
    runnerTargets: embeddedV3?.runnerTargets ?? [...DEFAULT_RUNNER_TARGETS],
    beatNumber: beatNumber as number,
    actLabel: asSafeString(beat.sectionLabel, embeddedV3?.actLabel ?? 'Act I'),
    sceneTitle: asSafeString(
      beat.sectionLabel,
      embeddedV3?.sceneTitle ?? `Beat ${String(beatNumber)}`
    ),
    timing,
    lockedStyle: {
      id: embeddedV3?.lockedStyle.id ?? 'style_northbarn_cloud48',
      title: embeddedV3?.lockedStyle.title ?? 'NorthBarn 48GB Cloud Style',
      mediumPrompt:
        embeddedV3?.lockedStyle.mediumPrompt ??
        asSafeString(beat.plainAction, 'Grounded painted cinema (<= 84% Ruskin ceiling).'),
      ruskinLuminanceCap: ruskin as number,
    },
    performanceRules: {
      silentActingLocked,
      allowSinging,
      continuityLock:
        embeddedV3?.performanceRules.continuityLock ?? 'northbarn_cloud48_drive_lock',
    },
    spatial3DGuide: {
      sceneKey: embeddedV3?.spatial3DGuide.sceneKey ?? 'clearing',
      shotScale: embeddedV3?.spatial3DGuide.shotScale ?? 'Medium Wide',
      cameraMove: embeddedV3?.spatial3DGuide.cameraMove ?? 'crane',
      focalLengthMm: embeddedV3?.spatial3DGuide.focalLengthMm ?? FOCAL_LENGTH_MM_DEFAULT,
      vaceControlStrength: vace as number,
      startCameraTransform: embeddedV3?.spatial3DGuide.startCameraTransform ?? {
        fovDeg: 35,
        zMeters: 6.8,
        yawDeg: 0,
      },
      endCameraTransform: embeddedV3?.spatial3DGuide.endCameraTransform ?? {
        fovDeg: 34,
        zMeters: 5.4,
        yawDeg: 8,
      },
    },
    dualMasterCameras: {
      masterA_16x9: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterA_16x9 },
      masterB_9x16: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterB_9x16 },
    },
    vace3DAnchors: embeddedV3?.vace3DAnchors ?? {
      rendererEngine: 'threejs_stage_v2',
      start_image: null,
      mid_image: null,
      end_image: null,
      aov_depth_normal: null,
      control_video_webm: null,
      control_video_filename: null,
      control_video_duration_sec: null,
      control_video_frames: null,
      control_video_byte_length: null,
    },
    pinnedWorldBibleRefs: embeddedV3?.pinnedWorldBibleRefs ?? [],
    directorPrompt:
      asSafeString(beat.plainAction) || embeddedV3?.directorPrompt || '',
    exportedAtIso: asSafeString(payload.createdAt, new Date().toISOString()),
  };

  return finalizeAdaptedShotPackV3('nbs.runpod-cloud48.v2', shotPack);
}

/**
 * Reconstructs a fresh canonical `NorthBarnShotPackV3` object from a validated
 * V3 payload, stripping any unknown extra keys and own `__proto__` properties.
 */
function reconstructCanonicalShotPackV3(
  payload: Record<string, unknown>
): NorthBarnShotPackV3 {
  const timing = payload.timing as NormalizedShotPackTiming;
  const lockedStyle = payload.lockedStyle as Record<string, unknown>;
  const perf = payload.performanceRules as Record<string, unknown>;
  const guide = payload.spatial3DGuide as Record<string, unknown>;
  const startCam = guide.startCameraTransform as ShotPackCameraTransform;
  const endCam = guide.endCameraTransform as ShotPackCameraTransform;
  const anchors = payload.vace3DAnchors as Record<string, unknown>;
  const rawSourceSchema = payload.sourceSchema;
  const sourceSchema: SupportedShotPackSchema =
    typeof rawSourceSchema === 'string' &&
    VALID_SUPPORTED_SCHEMAS.has(rawSourceSchema as SupportedShotPackSchema)
      ? (rawSourceSchema as SupportedShotPackSchema)
      : SHOT_PACK_V3_SCHEMA;

  return {
    schemaVersion: SHOT_PACK_V3_SCHEMA,
    sourceSchema,
    pipelineId: payload.pipelineId as CanonicalShotPackPipelineId,
    projectId: payload.projectId as string,
    projectTitle: payload.projectTitle as string,
    songLabel: payload.songLabel as string,
    bpm: payload.bpm as number,
    maxFlashHz: payload.maxFlashHz as number,
    runnerTargets: [...(payload.runnerTargets as ShotPackRunnerTarget[])],
    beatNumber: payload.beatNumber as number,
    actLabel: payload.actLabel as string,
    sceneTitle: payload.sceneTitle as string,
    timing: {
      startSec: timing.startSec,
      endSec: timing.endSec,
      durationSec: timing.durationSec,
      fps: SHOT_PACK_FPS,
      frameCount: timing.frameCount,
    },
    lockedStyle: {
      id: lockedStyle.id as string,
      title: asSafeString(lockedStyle.title, 'Mythic Oil & Chiaroscuro'),
      mediumPrompt: lockedStyle.mediumPrompt as string,
      ruskinLuminanceCap: lockedStyle.ruskinLuminanceCap as number,
    },
    performanceRules: {
      silentActingLocked: perf.silentActingLocked as boolean,
      allowSinging: perf.allowSinging as 0 | 1,
      continuityLock: asSafeString(perf.continuityLock),
    },
    spatial3DGuide: {
      sceneKey: guide.sceneKey as ShotPackSceneKey,
      shotScale: asSafeString(guide.shotScale, 'Medium Wide'),
      cameraMove: asSafeString(guide.cameraMove, 'Dolly Push'),
      focalLengthMm: guide.focalLengthMm as number,
      vaceControlStrength: guide.vaceControlStrength as number,
      startCameraTransform: {
        fovDeg: startCam.fovDeg,
        zMeters: startCam.zMeters,
        yawDeg: startCam.yawDeg,
      },
      endCameraTransform: {
        fovDeg: endCam.fovDeg,
        zMeters: endCam.zMeters,
        yawDeg: endCam.yawDeg,
      },
    },
    dualMasterCameras: {
      masterA_16x9: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterA_16x9 },
      masterB_9x16: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterB_9x16 },
    },
    vace3DAnchors: {
      rendererEngine: anchors.rendererEngine as ShotPackV3Anchors['rendererEngine'],
      start_image: asOptionalString(anchors.start_image),
      mid_image: asOptionalString(anchors.mid_image),
      end_image: asOptionalString(anchors.end_image),
      aov_depth_normal: asOptionalString(anchors.aov_depth_normal),
      control_video_webm: asOptionalString(anchors.control_video_webm),
      control_video_filename: asOptionalString(anchors.control_video_filename),
      control_video_duration_sec:
        typeof anchors.control_video_duration_sec === 'number'
          ? anchors.control_video_duration_sec
          : null,
      control_video_frames:
        typeof anchors.control_video_frames === 'number'
          ? anchors.control_video_frames
          : null,
      control_video_byte_length:
        typeof anchors.control_video_byte_length === 'number'
          ? anchors.control_video_byte_length
          : null,
    },
    pinnedWorldBibleRefs: normalizePinnedRefs(payload.pinnedWorldBibleRefs),
    directorPrompt: payload.directorPrompt as string,
    exportedAtIso: payload.exportedAtIso as string,
  };
}

/**
 * Pure fail-closed normalizer: detects the schema discriminator among all
 * supported shot-pack contracts (`northbarn.shotpack.v3`, `northbarn.shotpack.v2`,
 * `loom3d.wan22_shot_pack.v2`, `nbs.runpod-cloud48.v2`), validates all bounds and
 * structural invariants fail-closed, and returns a canonical `NorthBarnShotPackV3`.
 */
export function normalizeShotPackToV3(
  payload: unknown
): ShotPackNormalizationResult {
  return normalizeShotPackToV3WithDepth(payload, 0);
}

function normalizeShotPackToV3WithDepth(
  payload: unknown,
  depth: number
): ShotPackNormalizationResult {
  if (depth > MAX_NORMALIZE_RECURSION_DEPTH) {
    return {
      valid: false,
      sourceSchema: 'unknown',
      shotPack: null,
      violations: [
        {
          field: 'shotPack',
          code: 'max_recursion_depth_exceeded',
          message: 'Shot pack normalization exceeded maximum recursion depth.',
        },
      ],
    };
  }

  if (!isPlainRecord(payload)) {
    return {
      valid: false,
      sourceSchema: 'unknown',
      shotPack: null,
      violations: [
        {
          field: 'shotPack',
          code: 'invalid_object',
          message: 'shotPack must be a non-null JSON object.',
        },
      ],
    };
  }

  if (payload.schemaVersion === SHOT_PACK_V3_SCHEMA) {
    const check = validateNorthBarnShotPackV3(payload);
    if (!check.valid) {
      return {
        valid: false,
        sourceSchema: SHOT_PACK_V3_SCHEMA,
        shotPack: null,
        violations: check.violations,
      };
    }
    return {
      valid: true,
      sourceSchema: SHOT_PACK_V3_SCHEMA,
      shotPack: reconstructCanonicalShotPackV3(payload),
      violations: [],
    };
  }

  if (payload.schemaVersion === 'northbarn.shotpack.v2') {
    return adaptNorthBarnV2ToV3(payload);
  }

  if (payload.schema === 'loom3d.wan22_shot_pack.v2') {
    return adaptWan22ShotPackV2ToV3(payload);
  }

  if (payload.schema === 'nbs.runpod-cloud48.v2') {
    return adaptRunPodCloud48V2ToV3WithDepth(payload, depth);
  }

  return {
    valid: false,
    sourceSchema: 'unknown',
    shotPack: null,
    violations: [
      {
        field: 'schemaVersion',
        code: 'unknown_schema',
        message: `Unsupported shot-pack schema (${JSON.stringify(
          payload.schemaVersion ?? payload.schema ?? null
        )}). Expected one of: northbarn.shotpack.v3, northbarn.shotpack.v2, loom3d.wan22_shot_pack.v2, nbs.runpod-cloud48.v2.`,
      },
    ],
  };
}

/**
 * Sanitizing legacy importer: clamps unsafe numeric values (VACE, BPM, Ruskin,
 * focal length, inverted/non-finite timing, Silent Acting) on recognized legacy
 * v2 payloads when importing older files from disk or Google Drive. Still
 * fails closed on unknown schemas or non-object inputs.
 */
export function sanitizeLegacyShotPackToV3(
  payload: unknown
): ShotPackNormalizationResult {
  if (!isPlainRecord(payload)) {
    return normalizeShotPackToV3(payload);
  }

  if (payload.schemaVersion === 'northbarn.shotpack.v2') {
    const rawTiming = isPlainRecord(payload.timing) ? payload.timing : {};
    const timing = normalizeShotPackTiming(
      asFiniteNumberOrDefault(rawTiming.startSec, Number.NaN),
      asFiniteNumberOrDefault(rawTiming.endSec, Number.NaN)
    );
    const rawStyle = isPlainRecord(payload.lockedStyle) ? payload.lockedStyle : {};
    const rawPerf = isPlainRecord(payload.performanceRules)
      ? payload.performanceRules
      : {};
    const rawGuide = isPlainRecord(payload.spatial3DGuide)
      ? payload.spatial3DGuide
      : {};
    const rawStartCam = isPlainRecord(rawGuide.startCameraTransform)
      ? rawGuide.startCameraTransform
      : {};
    const rawEndCam = isPlainRecord(rawGuide.endCameraTransform)
      ? rawGuide.endCameraTransform
      : {};
    const silentActingLocked =
      typeof rawPerf.silentActingLocked === 'boolean'
        ? rawPerf.silentActingLocked
        : true;
    const allowSinging = resolveSilentActingAllowSinging(
      silentActingLocked,
      rawPerf.allowSinging === 1 ? 1 : 0
    );
    const beatNumber =
      typeof payload.beatNumber === 'number' &&
      Number.isFinite(payload.beatNumber) &&
      payload.beatNumber >= 1
        ? Math.round(payload.beatNumber)
        : 1;

    const rawDualCameraViolations: ShotPackValidationIssue[] = [];
    validateDualMasterCameras(payload.dualMasterCameras, rawDualCameraViolations);
    const safeDualMasterCameras =
      rawDualCameraViolations.length === 0
        ? payload.dualMasterCameras
        : {
            masterA_16x9: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterA_16x9 },
            masterB_9x16: { ...DEFAULT_DUAL_MASTER_CAMERAS.masterB_9x16 },
          };

    const rawAnchors = isPlainRecord(payload.vace3DAnchors)
      ? payload.vace3DAnchors
      : null;
    const sanitizedAnchors = rawAnchors
      ? {
          ...rawAnchors,
          control_video_duration_sec:
            typeof rawAnchors.control_video_duration_sec === 'number' &&
            Number.isFinite(rawAnchors.control_video_duration_sec) &&
            rawAnchors.control_video_duration_sec > 0
              ? Math.min(
                  MAX_SHOT_PACK_TIMING_SEC,
                  rawAnchors.control_video_duration_sec
                )
              : null,
          control_video_frames:
            typeof rawAnchors.control_video_frames === 'number' &&
            Number.isFinite(rawAnchors.control_video_frames) &&
            rawAnchors.control_video_frames > 0
              ? Math.min(
                  MAX_SHOT_PACK_FRAMES,
                  Math.max(1, Math.round(rawAnchors.control_video_frames))
                )
              : null,
          control_video_byte_length:
            typeof rawAnchors.control_video_byte_length === 'number' &&
            Number.isFinite(rawAnchors.control_video_byte_length) &&
            rawAnchors.control_video_byte_length >= 0
              ? Math.round(rawAnchors.control_video_byte_length)
              : null,
        }
      : payload.vace3DAnchors;

    const rawStyleId =
      typeof rawStyle.id === 'string' ? rawStyle.id.trim() : '';
    const safeStyleId =
      rawStyleId.length > 0
        ? rawStyleId.slice(0, MAX_SHOT_PACK_ID_LENGTH)
        : 'style_mythic_oil_chiaroscuro';

    const sanitizedPinnedRefs = Array.isArray(payload.pinnedWorldBibleRefs)
      ? payload.pinnedWorldBibleRefs
          .filter((item): item is Record<string, unknown> => isPlainRecord(item))
          .slice(0, MAX_PINNED_WORLD_BIBLE_REFS)
          .map((item) => ({
            id: truncateString(item.id, MAX_PINNED_REF_FIELD_LENGTH),
            kind: truncateString(item.kind, MAX_PINNED_REF_FIELD_LENGTH),
            name: truncateString(item.name, MAX_PINNED_REF_FIELD_LENGTH),
            angleLabel: truncateString(item.angleLabel, MAX_PINNED_REF_FIELD_LENGTH),
            continuityNotes: truncateString(
              item.continuityNotes,
              MAX_PINNED_REF_FIELD_LENGTH
            ),
          }))
      : [];

    return adaptNorthBarnV2ToV3({
      ...payload,
      projectId: truncateString(payload.projectId, MAX_SHOT_PACK_ID_LENGTH),
      projectTitle: truncateString(payload.projectTitle, MAX_SHOT_PACK_TITLE_LENGTH),
      songLabel: truncateString(payload.songLabel, MAX_SHOT_PACK_TITLE_LENGTH),
      actLabel: truncateString(payload.actLabel, MAX_SHOT_PACK_ID_LENGTH, 'Act I'),
      sceneTitle: truncateString(
        payload.sceneTitle,
        MAX_SHOT_PACK_TITLE_LENGTH,
        `Beat ${beatNumber}`
      ),
      directorPrompt: truncateString(
        payload.directorPrompt,
        MAX_SHOT_PACK_PROMPT_LENGTH
      ),
      exportedAtIso: truncateString(
        payload.exportedAtIso,
        MAX_SHOT_PACK_ISO_LENGTH,
        new Date().toISOString()
      ),
      beatNumber,
      bpm: clampShotPackBpm(asFiniteNumberOrDefault(payload.bpm, Number.NaN)),
      runnerTargets: asRunnerTargets(payload.runnerTargets),
      timing,
      lockedStyle: {
        ...rawStyle,
        id: safeStyleId,
        mediumPrompt: truncateString(
          rawStyle.mediumPrompt,
          MAX_SHOT_PACK_PROMPT_LENGTH
        ),
        ruskinLuminanceCap: clampRuskinLuminance(
          asFiniteNumberOrDefault(rawStyle.ruskinLuminanceCap, Number.NaN),
          RUSKIN_MAX_LUMINANCE
        ),
      },
      performanceRules: {
        ...rawPerf,
        silentActingLocked,
        allowSinging,
      },
      spatial3DGuide: {
        ...rawGuide,
        sceneKey: asSceneKey(rawGuide.sceneKey),
        ...(rawGuide.focalLengthMm !== undefined
          ? {
              focalLengthMm: clampFocalLengthMm(
                asFiniteNumberOrDefault(rawGuide.focalLengthMm, Number.NaN)
              ),
            }
          : {}),
        vaceControlStrength: clampVaceStrength(
          asFiniteNumberOrDefault(rawGuide.vaceControlStrength, Number.NaN)
        ),
        startCameraTransform: {
          fovDeg: asPositiveFiniteNumberOrDefault(rawStartCam.fovDeg, 35),
          zMeters: asFiniteNumberOrDefault(rawStartCam.zMeters, 6.8),
          yawDeg: asFiniteNumberOrDefault(rawStartCam.yawDeg, 0),
        },
        endCameraTransform: {
          fovDeg: asPositiveFiniteNumberOrDefault(rawEndCam.fovDeg, 34),
          zMeters: asFiniteNumberOrDefault(rawEndCam.zMeters, 5.4),
          yawDeg: asFiniteNumberOrDefault(rawEndCam.yawDeg, 8),
        },
      },
      dualMasterCameras: safeDualMasterCameras,
      vace3DAnchors: sanitizedAnchors,
      pinnedWorldBibleRefs: sanitizedPinnedRefs,
    });
  }

  if (payload.schema === 'loom3d.wan22_shot_pack.v2') {
    const rawCamera = isPlainRecord(payload.camera) ? payload.camera : {};
    const rawBeatFx = isPlainRecord(payload.beatFx) ? payload.beatFx : {};
    const rawVenue = isPlainRecord(payload.venue) ? payload.venue : {};
    const rawVaceInputs = isPlainRecord(payload.vaceControlInputs)
      ? payload.vaceControlInputs
      : {};
    const rawCv = isPlainRecord(rawVaceInputs.control_video)
      ? rawVaceInputs.control_video
      : null;
    const clampedVace = clampVaceStrength(
      asFiniteNumberOrDefault(rawCamera.recommendedVaceStrength, Number.NaN)
    );
    const rawFlash = asFiniteNumberOrDefault(rawBeatFx.maxFlashHz, Number.NaN);
    const clampedFlash =
      Number.isFinite(rawFlash) && rawFlash > 0
        ? Math.min(MAX_SAFE_FLASH_HZ, rawFlash)
        : MAX_SAFE_FLASH_HZ;

    return adaptWan22ShotPackV2ToV3({
      ...payload,
      id: truncateString(payload.id, MAX_SHOT_PACK_ID_LENGTH, 'loom3d_cinema_stage'),
      venue: {
        ...rawVenue,
        venueLabel: truncateString(
          rawVenue.venueLabel,
          MAX_SHOT_PACK_TITLE_LENGTH,
          'Loom 3D Cinema Stage'
        ),
      },
      prompt: truncateString(payload.prompt, MAX_SHOT_PACK_PROMPT_LENGTH),
      createdAtIso: truncateString(
        payload.createdAtIso,
        MAX_SHOT_PACK_ISO_LENGTH,
        new Date().toISOString()
      ),
      camera: {
        ...rawCamera,
        focalLengthMm: clampFocalLengthMm(
          asFiniteNumberOrDefault(rawCamera.focalLengthMm, Number.NaN)
        ),
        recommendedVaceStrength: clampedVace,
      },
      beatFx: {
        ...rawBeatFx,
        bpm: clampShotPackBpm(asFiniteNumberOrDefault(rawBeatFx.bpm, Number.NaN)),
        intensity: clampRuskinLuminance(
          asFiniteNumberOrDefault(rawBeatFx.intensity, Number.NaN)
        ),
        ruskinMaxLuminance: clampRuskinLuminance(
          asFiniteNumberOrDefault(rawBeatFx.ruskinMaxLuminance, Number.NaN),
          RUSKIN_MAX_LUMINANCE
        ),
        maxFlashHz: clampedFlash,
      },
      vaceControlInputs: {
        ...rawVaceInputs,
        control_video: rawCv
          ? {
              ...rawCv,
              vaceControlStrength: clampVaceStrength(
                asFiniteNumberOrDefault(rawCv.vaceControlStrength, clampedVace)
              ),
              durationSec:
                typeof rawCv.durationSec === 'number' &&
                Number.isFinite(rawCv.durationSec) &&
                rawCv.durationSec > 0
                  ? Math.min(MAX_SHOT_PACK_TIMING_SEC, rawCv.durationSec)
                  : 1,
              frameCount:
                typeof rawCv.frameCount === 'number' &&
                Number.isFinite(rawCv.frameCount) &&
                rawCv.frameCount > 0
                  ? Math.min(
                      MAX_SHOT_PACK_FRAMES,
                      Math.max(1, Math.round(rawCv.frameCount))
                    )
                  : SHOT_PACK_FPS,
              byteLength:
                typeof rawCv.byteLength === 'number' &&
                Number.isFinite(rawCv.byteLength) &&
                rawCv.byteLength >= 0
                  ? Math.round(rawCv.byteLength)
                  : null,
            }
          : null,
      },
    });
  }

  if (payload.schema === 'nbs.runpod-cloud48.v2') {
    const rawBeat = isPlainRecord(payload.beat) ? payload.beat : {};
    const timing = normalizeShotPackTiming(
      asFiniteNumberOrDefault(rawBeat.inSec, Number.NaN),
      asFiniteNumberOrDefault(rawBeat.outSec, Number.NaN)
    );
    const beatNumber =
      typeof rawBeat.beatNumber === 'number' &&
      Number.isFinite(rawBeat.beatNumber) &&
      rawBeat.beatNumber >= 1
        ? Math.round(rawBeat.beatNumber)
        : 1;
    const sanitizedEmbedded = sanitizeEmbeddedCloud48ShotPack(payload);
    return adaptRunPodCloud48V2ToV3({
      ...payload,
      projectId: truncateString(
        payload.projectId,
        MAX_SHOT_PACK_ID_LENGTH,
        sanitizedEmbedded?.projectId ?? ''
      ),
      projectTitle: truncateString(
        payload.projectTitle,
        MAX_SHOT_PACK_TITLE_LENGTH,
        sanitizedEmbedded?.projectTitle ?? ''
      ),
      createdAt: truncateString(
        payload.createdAt,
        MAX_SHOT_PACK_ISO_LENGTH,
        new Date().toISOString()
      ),
      beat: {
        ...rawBeat,
        beatNumber,
        sectionLabel: truncateString(
          rawBeat.sectionLabel,
          MAX_SHOT_PACK_ID_LENGTH,
          sanitizedEmbedded?.actLabel ?? 'Act I'
        ),
        plainAction: truncateString(
          rawBeat.plainAction,
          MAX_SHOT_PACK_PROMPT_LENGTH
        ),
        inSec: timing.startSec,
        outSec: timing.endSec,
        vaceStrength: clampVaceStrength(
          asFiniteNumberOrDefault(rawBeat.vaceStrength, Number.NaN)
        ),
        ruskinCap: clampRuskinLuminance(
          asFiniteNumberOrDefault(rawBeat.ruskinCap, Number.NaN),
          RUSKIN_MAX_LUMINANCE
        ),
      },
      shotPack: sanitizedEmbedded,
      shotPackManifest: null,
    });
  }

  return normalizeShotPackToV3(payload);
}

function sanitizeEmbeddedCloud48ShotPack(
  payload: Record<string, unknown>
): NorthBarnShotPackV3 | null {
  for (const candidate of [payload.shotPack, payload.shotPackManifest]) {
    if (candidate === undefined || candidate === null) continue;
    let parsed: unknown = candidate;
    if (typeof candidate === 'string') {
      try {
        parsed = JSON.parse(candidate);
      } catch {
        continue;
      }
    }
    if (!isPlainRecord(parsed)) continue;
    // Guard against infinite recursion on nested nbs.runpod-cloud48.v2 payloads.
    if (parsed.schema === 'nbs.runpod-cloud48.v2') continue;
    const sanitized = sanitizeLegacyShotPackToV3(parsed);
    if (sanitized.valid && sanitized.shotPack) {
      return sanitized.shotPack;
    }
  }
  return null;
}

/**
 * Builds a versioned `northbarn.shotpack_bundle.v3` multi-scene wrapper.
 * Normalizes every included scene shot pack to `northbarn.shotpack.v3` and
 * fails closed if any scene fails validation.
 */
export function buildNorthBarnShotPackBundleV3(params: {
  projectId: string;
  projectTitle: string;
  shotPacks: unknown[];
  colorGrade?: string;
  dualMasters?: string[];
  exportedAtIso?: string;
}): NorthBarnShotPackBundleV3 {
  if (!Array.isArray(params.shotPacks)) {
    throw new Error('northbarn.shotpack_bundle.v3 requires a shotPacks array.');
  }
  const canonicalPacks: NorthBarnShotPackV3[] = [];
  for (let i = 0; i < params.shotPacks.length; i += 1) {
    const norm = normalizeShotPackToV3(params.shotPacks[i]);
    if (!norm.valid || !norm.shotPack) {
      throw new Error(
        `Invalid shot pack at index ${i}: ${norm.violations
          .map((v) => `${v.field}: ${v.message}`)
          .join('; ')}`
      );
    }
    canonicalPacks.push(norm.shotPack);
  }

  return {
    schemaVersion: SHOT_PACK_BUNDLE_V3_SCHEMA,
    projectId: asSafeString(params.projectId),
    projectTitle: asSafeString(params.projectTitle),
    exportedAtIso: params.exportedAtIso ?? new Date().toISOString(),
    totalScenes: canonicalPacks.length,
    ...(params.colorGrade ? { colorGrade: params.colorGrade } : {}),
    ...(Array.isArray(params.dualMasters) ? { dualMasters: [...params.dualMasters] } : {}),
    shotPacks: canonicalPacks,
  };
}

/**
 * Validates a `northbarn.shotpack_bundle.v3` multi-scene wrapper fail-closed.
 */
export function validateNorthBarnShotPackBundleV3(payload: unknown): {
  valid: boolean;
  violations: ShotPackValidationIssue[];
} {
  const violations: ShotPackValidationIssue[] = [];
  if (!isPlainRecord(payload)) {
    violations.push({
      field: 'bundle',
      code: 'invalid_object',
      message: 'Bundle must be a non-null JSON object.',
    });
    return { valid: false, violations };
  }
  if (payload.schemaVersion !== SHOT_PACK_BUNDLE_V3_SCHEMA) {
    violations.push({
      field: 'schemaVersion',
      code: 'invalid_schema_version',
      message: `schemaVersion must be "${SHOT_PACK_BUNDLE_V3_SCHEMA}".`,
    });
  }
  if (!Array.isArray(payload.shotPacks)) {
    violations.push({
      field: 'shotPacks',
      code: 'invalid_shot_packs',
      message: 'shotPacks must be an array.',
    });
  } else {
    if (payload.totalScenes !== payload.shotPacks.length) {
      violations.push({
        field: 'totalScenes',
        code: 'scene_count_mismatch',
        message: `totalScenes (${String(payload.totalScenes)}) must equal shotPacks.length (${payload.shotPacks.length}).`,
      });
    }
    payload.shotPacks.forEach((pack, idx) => {
      const check = validateNorthBarnShotPackV3(pack);
      if (!check.valid) {
        for (const v of check.violations) {
          violations.push({
            field: `shotPacks[${idx}].${v.field}`,
            code: v.code,
            message: v.message,
          });
        }
      }
    });
  }
  return { valid: violations.length === 0, violations };
}
