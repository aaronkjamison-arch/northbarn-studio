/**
 * Shared zero-dependency domain validators and canonical allowlists for NorthBarn Studio.
 *
 * Enforces strict fail-closed validation across:
 * 1. Express API routes (`server.ts`)
 * 2. Local SQLite persistence (`src/hub/sqliteHubDb.ts`)
 * 3. 48 GB Cloud GPU workflow compilation & estimation (`src/cloud-gpu/cloudGpuBridge.ts`)
 * 4. Agent Pair Runtime & Task Guard (`src/agent/pairRuntime.ts`, `src/agent/taskGuard.ts`)
 */

export class DomainValidationError extends Error {
  public readonly statusCode: 400;
  public readonly field: string;
  public readonly received: unknown;
  public readonly allowedValues?: readonly string[];

  constructor(
    field: string,
    message: string,
    options?: {
      received?: unknown;
      allowedValues?: readonly string[];
    }
  ) {
    super(message);
    this.name = 'DomainValidationError';
    this.statusCode = 400;
    this.field = field;
    this.received = options?.received;
    this.allowedValues = options?.allowedValues;
  }

  public toHttpErrorBody(): {
    error: string;
    field: string;
    allowedValues?: readonly string[];
  } {
    return {
      error: this.message,
      field: this.field,
      ...(this.allowedValues ? { allowedValues: this.allowedValues } : {}),
    };
  }
}

// =========================================================================
// 1. STUDIO & PERSISTENCE CANONICAL ALLOWLISTS
// =========================================================================

export const VALID_STUDIO_IDS = ['film', 'game', 'app'] as const;
export type ValidStudioId = (typeof VALID_STUDIO_IDS)[number];
export const VALID_STUDIO_ID_SET: ReadonlySet<string> = new Set(VALID_STUDIO_IDS);

export const VALID_STUDIO_SCOPES = ['hub', 'film', 'game', 'app'] as const;
export type ValidStudioScope = (typeof VALID_STUDIO_SCOPES)[number];
export const VALID_STUDIO_SCOPE_SET: ReadonlySet<string> = new Set(VALID_STUDIO_SCOPES);

export const VALID_DIRECTOR_MODES = ['co_direct', 'one_shot'] as const;
export type ValidDirectorMode = (typeof VALID_DIRECTOR_MODES)[number];
export const VALID_DIRECTOR_MODE_SET: ReadonlySet<string> = new Set(VALID_DIRECTOR_MODES);

export const VALID_GAME_RULE_FENCES = ['standard', 'hbhl_sim', 'pure_beef'] as const;
export type ValidGameRuleFence = (typeof VALID_GAME_RULE_FENCES)[number];
export const VALID_GAME_RULE_FENCE_SET: ReadonlySet<string> = new Set(VALID_GAME_RULE_FENCES);

export const VALID_CONTINUITY_ENTITY_KINDS = [
  'character',
  'place',
  'prop',
  'vector',
  'ui_component',
] as const;
export type ValidContinuityEntityKind =
  (typeof VALID_CONTINUITY_ENTITY_KINDS)[number];
export const VALID_CONTINUITY_ENTITY_KIND_SET: ReadonlySet<string> = new Set(
  VALID_CONTINUITY_ENTITY_KINDS
);

export const VALID_MEMORY_KINDS = ['rule', 'note', 'chat_turn'] as const;
export type ValidMemoryKind = (typeof VALID_MEMORY_KINDS)[number];
export const VALID_MEMORY_KIND_SET: ReadonlySet<string> = new Set(VALID_MEMORY_KINDS);

export const VALID_MEMORY_ROLES = ['user', 'jarvis'] as const;
export type ValidMemoryRole = (typeof VALID_MEMORY_ROLES)[number];
export const VALID_MEMORY_ROLE_SET: ReadonlySet<string> = new Set(VALID_MEMORY_ROLES);

export const MIN_BEAT_NUMBER = 1;
export const MAX_BEAT_NUMBER = 96;

export const VALID_MASTER_ASPECTS = ['16:9', '9:16'] as const;
export type ValidMasterAspect = (typeof VALID_MASTER_ASPECTS)[number];
export const VALID_MASTER_ASPECT_SET: ReadonlySet<string> = new Set(
  VALID_MASTER_ASPECTS
);

const SAFE_STITCHED_MASTER_URL_RE =
  /^\/api\/film\/[a-zA-Z0-9_-]{2,80}\/master\/master-(16x9|9x16)\.mp4$/;

/**
 * Validates that a stitched master receipt URL matches the canonical relative
 * `/api/film/<safeProjectId>/master/master-(16x9|9x16).mp4` route.
 * Rejects absolute URLs, protocol-relative URLs, non-http schemes, query
 * strings, fragments, and path traversal segments.
 */
export function isSafeStitchedMasterUrl(url: unknown): url is string {
  return typeof url === 'string' && SAFE_STITCHED_MASTER_URL_RE.test(url);
}

// =========================================================================
// 2. 48 GB CLOUD GPU CANONICAL ALLOWLISTS
// =========================================================================

export const VALID_CLOUD_GPU_CARD_IDS = [
  'a40_48gb',
  'l40s_48gb',
  'rtx6000_ada_48gb',
] as const;
export type ValidCloudGpuCardId = (typeof VALID_CLOUD_GPU_CARD_IDS)[number];
export const VALID_CLOUD_GPU_CARD_ID_SET: ReadonlySet<string> = new Set(
  VALID_CLOUD_GPU_CARD_IDS
);

export const VALID_CLOUD_PIPELINE_IDS = [
  'wan22_vace_48gb',
  'trellis2_glb_48gb',
  'wan22_s2v_48gb',
  'seedvr2_4k_48gb',
  'qwen_image_edit_style_48gb',
  'flux_kontext_style_48gb',
] as const;
export type ValidCloudPipelineId = (typeof VALID_CLOUD_PIPELINE_IDS)[number];
export const VALID_CLOUD_PIPELINE_ID_SET: ReadonlySet<string> = new Set(
  VALID_CLOUD_PIPELINE_IDS
);

export const VALID_VACE_MOTION_PRESET_IDS = [
  'closeup_acting',
  'balanced_stage',
  'wide_crane',
] as const;
export type ValidVaceMotionPresetId =
  (typeof VALID_VACE_MOTION_PRESET_IDS)[number];
export const VALID_VACE_MOTION_PRESET_ID_SET: ReadonlySet<string> = new Set(
  VALID_VACE_MOTION_PRESET_IDS
);

export const VALID_CLOUD_GPU_FOLDER_TYPES = ['output', 'temp'] as const;
export type ValidCloudGpuFolderType =
  (typeof VALID_CLOUD_GPU_FOLDER_TYPES)[number];
export const VALID_CLOUD_GPU_FOLDER_TYPE_SET: ReadonlySet<string> = new Set(
  VALID_CLOUD_GPU_FOLDER_TYPES
);

// =========================================================================
// 3. AGENT RUNTIME & TASK GUARD CANONICAL ALLOWLISTS (ALL 14 LIVE TOOLS)
// =========================================================================

export const VALID_WORKSPACES = ['engine', 'asset', 'world'] as const;
export type ValidWorkspaceId = (typeof VALID_WORKSPACES)[number];
export const VALID_WORKSPACE_SET: ReadonlySet<string> = new Set(VALID_WORKSPACES);

export const VALID_ECS_CARTRIDGE_IDS = [
  'nebula_viper_6dof',
  'skyspire_ruins',
  'iron_crypt_tactics',
  'canyon_hover_raid',
] as const;
export type ValidEcsCartridgeId = (typeof VALID_ECS_CARTRIDGE_IDS)[number];
export const VALID_ECS_CARTRIDGE_ID_SET: ReadonlySet<string> = new Set(
  VALID_ECS_CARTRIDGE_IDS
);

export const VALID_AGE_COACHING_TIER_IDS = ['u8', 'u11', 'u14', 'u18'] as const;
export type ValidAgeCoachingTierId = (typeof VALID_AGE_COACHING_TIER_IDS)[number];
export const VALID_AGE_COACHING_TIER_ID_SET: ReadonlySet<string> = new Set(
  VALID_AGE_COACHING_TIER_IDS
);

export const VALID_HBHL_PLAY_IDS = [
  'the-office',
  'chip-wrap',
  'low-switch-pop',
  'board-outlet',
  'forecheck-212',
  'royal_road_one_timer',
  'd_to_d_wheel_breakout',
  'low_corner_cycle',
  'high_slot_screen',
] as const;
export type ValidHbhlPlayId = (typeof VALID_HBHL_PLAY_IDS)[number];
export const VALID_HBHL_PLAY_ID_SET: ReadonlySet<string> = new Set(
  VALID_HBHL_PLAY_IDS
);

export const VALID_HBHL_CLUB_ABBRS = [
  'VAN',
  'VIC',
  'TOR',
  'EDM',
  'OTT',
  'WPG',
  'CGY',
  'SAS',
  'BSM',
  'VBC',
  'NWT',
  'RLC',
  'GHT',
  'SKW',
  'PNH',
  'MTP',
] as const;
export type ValidHbhlClubAbbr = (typeof VALID_HBHL_CLUB_ABBRS)[number];
export const VALID_HBHL_CLUB_ABBR_SET: ReadonlySet<string> = new Set(
  VALID_HBHL_CLUB_ABBRS
);

export const VALID_STAGE_MODES = ['indoor_room', 'outdoor_world'] as const;
export type ValidStageMode = (typeof VALID_STAGE_MODES)[number];
export const VALID_STAGE_MODE_SET: ReadonlySet<string> = new Set(VALID_STAGE_MODES);

export const VALID_INDOOR_ROOM_IDS = [
  'recording_loft',
  'obsidian_soundstage',
  'cathedral_hall',
  'barn_workshop',
] as const;
export type ValidIndoorRoomId = (typeof VALID_INDOOR_ROOM_IDS)[number];
export const VALID_INDOOR_ROOM_ID_SET: ReadonlySet<string> = new Set(
  VALID_INDOOR_ROOM_IDS
);

export const VALID_BLOCKING_FORMATION_IDS = [
  'solo_center',
  'duet_conversation',
  'band_triangle',
  'dramatic_diagonal',
] as const;
export type ValidBlockingFormationId =
  (typeof VALID_BLOCKING_FORMATION_IDS)[number];
export const VALID_BLOCKING_FORMATION_ID_SET: ReadonlySet<string> = new Set(
  VALID_BLOCKING_FORMATION_IDS
);

export const VALID_BEAT_FX_PRESET_IDS = [
  'off',
  'rain_streaks',
  'starlight_motes',
  'aurora_ribbons',
  'reflection_ripple',
  'beat_bloom',
] as const;
export type ValidBeatFxPresetId = (typeof VALID_BEAT_FX_PRESET_IDS)[number];
export const VALID_BEAT_FX_PRESET_ID_SET: ReadonlySet<string> = new Set(
  VALID_BEAT_FX_PRESET_IDS
);

export const VALID_CINEMA_RIG_MODES = ['orbit', 'crane', 'dolly', 'canyon'] as const;
export type ValidCinemaRigMode = (typeof VALID_CINEMA_RIG_MODES)[number];
export const VALID_CINEMA_RIG_MODE_SET: ReadonlySet<string> = new Set(
  VALID_CINEMA_RIG_MODES
);

export const VALID_STAGE_SLOT_ROLES = ['lead', 'support_a', 'support_b'] as const;
export type ValidStageSlotRole = (typeof VALID_STAGE_SLOT_ROLES)[number];
export const VALID_STAGE_SLOT_ROLE_SET: ReadonlySet<string> = new Set(
  VALID_STAGE_SLOT_ROLES
);

export const SIM_BURST_SECONDS_MIN = 2;
export const SIM_BURST_SECONDS_MAX = 10;
export const SIM_BURST_SECONDS_DEFAULT = 6;

export const FAIR_PLAY_GENERATIONS_MIN = 2;
export const FAIR_PLAY_GENERATIONS_MAX = 6;
export const FAIR_PLAY_GENERATIONS_DEFAULT = 4;

export const FORK_HORIZON_SEC_MIN = 1;
export const FORK_HORIZON_SEC_MAX = 6;
export const FORK_HORIZON_SEC_DEFAULT = 3;

export const ADOPT_BRANCH_INDEX_MIN = 0;
export const ADOPT_BRANCH_INDEX_MAX = 11;

// =========================================================================
// 4. STRICT FAIL-CLOSED PARSERS
// =========================================================================

function formatReceived(val: unknown): string {
  if (typeof val === 'string') return `"${val}"`;
  if (val === undefined) return 'undefined';
  if (val === null) return 'null';
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export interface EnumParseOptions<T extends string> {
  defaultValue?: T;
  normalizeUpperCase?: boolean;
}

export function parseAllowlistedEnum<T extends string>(
  raw: unknown,
  field: string,
  allowed: readonly T[],
  allowedSet: ReadonlySet<string>,
  options?: EnumParseOptions<T>
): T {
  if (raw === undefined && options?.defaultValue !== undefined) {
    return options.defaultValue;
  }
  if (typeof raw !== 'string') {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Allowed values: ${allowed.join(', ')}.`,
      { received: raw, allowedValues: allowed }
    );
  }
  const normalized = options?.normalizeUpperCase
    ? raw.trim().toUpperCase()
    : raw.trim();
  if (!allowedSet.has(normalized)) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Allowed values: ${allowed.join(', ')}.`,
      { received: raw, allowedValues: allowed }
    );
  }
  return normalized as T;
}

export function parseStudioId(
  raw: unknown,
  field = 'studioId',
  options?: EnumParseOptions<ValidStudioId>
): ValidStudioId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_STUDIO_IDS,
    VALID_STUDIO_ID_SET,
    options
  );
}

export function parseStudioScope(
  raw: unknown,
  field = 'studioScope',
  options?: EnumParseOptions<ValidStudioScope>
): ValidStudioScope {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_STUDIO_SCOPES,
    VALID_STUDIO_SCOPE_SET,
    options
  );
}

export function parseDirectorMode(
  raw: unknown,
  field = 'directorMode',
  options?: EnumParseOptions<ValidDirectorMode>
): ValidDirectorMode {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_DIRECTOR_MODES,
    VALID_DIRECTOR_MODE_SET,
    options
  );
}

export function parseGameRuleFence(
  raw: unknown,
  field = 'gameRuleFence',
  options?: EnumParseOptions<ValidGameRuleFence>
): ValidGameRuleFence {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_GAME_RULE_FENCES,
    VALID_GAME_RULE_FENCE_SET,
    options
  );
}

export function parseContinuityEntityKind(
  raw: unknown,
  field = 'kind',
  options?: EnumParseOptions<ValidContinuityEntityKind>
): ValidContinuityEntityKind {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_CONTINUITY_ENTITY_KINDS,
    VALID_CONTINUITY_ENTITY_KIND_SET,
    options
  );
}

export function parseMemoryKind(
  raw: unknown,
  field = 'kind',
  options?: EnumParseOptions<ValidMemoryKind>
): ValidMemoryKind {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_MEMORY_KINDS,
    VALID_MEMORY_KIND_SET,
    options
  );
}

export function parseMemoryRole(
  raw: unknown,
  field = 'role',
  options?: EnumParseOptions<ValidMemoryRole>
): ValidMemoryRole {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_MEMORY_ROLES,
    VALID_MEMORY_ROLE_SET,
    options
  );
}

/**
 * Requires an integer beatNumber in [1, MAX_BEAT_NUMBER].
 * Rejects missing, null, non-numeric, non-integer, and out-of-range values.
 */
export function parseBeatNumber(raw: unknown, field = 'beatNumber'): number {
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < MIN_BEAT_NUMBER ||
    raw > MAX_BEAT_NUMBER
  ) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be an integer from ${MIN_BEAT_NUMBER} to ${MAX_BEAT_NUMBER}.`,
      { received: raw }
    );
  }
  return raw;
}

export function parseMasterAspect(
  raw: unknown,
  field = 'aspect',
  options?: EnumParseOptions<ValidMasterAspect>
): ValidMasterAspect {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_MASTER_ASPECTS,
    VALID_MASTER_ASPECT_SET,
    options
  );
}

export function parseCloudGpuCardId(
  raw: unknown,
  field = 'cardId',
  options?: EnumParseOptions<ValidCloudGpuCardId>
): ValidCloudGpuCardId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_CLOUD_GPU_CARD_IDS,
    VALID_CLOUD_GPU_CARD_ID_SET,
    options
  );
}

export function parseCloudPipelineId(
  raw: unknown,
  field = 'pipelineId',
  options?: EnumParseOptions<ValidCloudPipelineId>
): ValidCloudPipelineId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_CLOUD_PIPELINE_IDS,
    VALID_CLOUD_PIPELINE_ID_SET,
    options
  );
}

export function parseVaceMotionPresetId(
  raw: unknown,
  field = 'vacePresetId',
  options?: EnumParseOptions<ValidVaceMotionPresetId>
): ValidVaceMotionPresetId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_VACE_MOTION_PRESET_IDS,
    VALID_VACE_MOTION_PRESET_ID_SET,
    options
  );
}

export function parseCloudGpuFolderType(
  raw: unknown,
  field = 'folderType',
  options?: EnumParseOptions<ValidCloudGpuFolderType>
): ValidCloudGpuFolderType {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_CLOUD_GPU_FOLDER_TYPES,
    VALID_CLOUD_GPU_FOLDER_TYPE_SET,
    options
  );
}

/**
 * Validates a ComfyUI output subfolder path fail-closed.
 * - `undefined` defaults to `''` (root output directory).
 * - Rejects non-strings, path traversal (`..`), leading/trailing slashes or backslashes,
 *   empty path segments (`//`), characters outside `[a-zA-Z0-9/_-]`, or lengths > 80.
 */
export function parseCloudGpuSubfolder(
  raw: unknown,
  field = 'subfolder'
): string {
  if (raw === undefined) {
    return '';
  }
  if (typeof raw !== 'string') {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be a relative subfolder string matching /^[a-zA-Z0-9/_-]{0,80}$/ without path traversal.`,
      { received: raw }
    );
  }
  if (raw === '') {
    return '';
  }
  if (
    raw.length > 80 ||
    raw.includes('..') ||
    raw.includes('\\') ||
    raw.startsWith('/') ||
    raw.endsWith('/') ||
    raw.includes('//') ||
    !/^[a-zA-Z0-9/_-]+$/.test(raw)
  ) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be a safe relative subfolder (<= 80 chars, [a-zA-Z0-9/_-], no ".." or leading "/").`,
      { received: raw }
    );
  }
  return raw;
}

// =========================================================================
// 5. ADDITIONAL ROUTE & MODEL OUTPUT CANONICAL ALLOWLISTS & PARSERS
// =========================================================================

export const VALID_SYNTHESIS_MODES = ['generate', 'mutate'] as const;
export type ValidSynthesisMode = (typeof VALID_SYNTHESIS_MODES)[number];
export const VALID_SYNTHESIS_MODE_SET: ReadonlySet<string> = new Set(
  VALID_SYNTHESIS_MODES
);

export const MIN_ACTIVE_STAGE = 1;
export const MAX_ACTIVE_STAGE = 10;
export const MIN_APPROVED_STAGE = 0;
export const MAX_APPROVED_STAGE = 10;

export const MIN_CLOUD_GPU_FRAME_COUNT = 1;
export const MAX_CLOUD_GPU_FRAME_COUNT = 241;
export const DEFAULT_CLOUD_GPU_FRAME_COUNT = 81;

export const CLOUD_GPU_PIPELINE_FRAME_COUNT_BOUNDS: Readonly<
  Partial<Record<ValidCloudPipelineId, { readonly min: number; readonly max: number }>>
> = {
  wan22_s2v_48gb: { min: 49, max: 121 },
  wan22_vace_48gb: { min: 33, max: 121 },
};

export function getCloudGpuFrameCountBounds(
  pipelineId?: ValidCloudPipelineId
): { readonly min: number; readonly max: number } {
  if (pipelineId) {
    const pipelineBounds = CLOUD_GPU_PIPELINE_FRAME_COUNT_BOUNDS[pipelineId];
    if (pipelineBounds) return pipelineBounds;
  }
  return { min: MIN_CLOUD_GPU_FRAME_COUNT, max: MAX_CLOUD_GPU_FRAME_COUNT };
}

export const MAX_PNG_DATA_URL_BYTES = 6 * 1024 * 1024;

export const MIN_TIMELINE_DURATION_SEC = 1;
export const MAX_TIMELINE_DURATION_SEC = 86400;
export const MAX_TIMELINE_BPM = 400;

export const VALID_STEM_LANE_IDS = ['drums', 'bass', 'melodics', 'vocals'] as const;
export type ValidStemLaneId = (typeof VALID_STEM_LANE_IDS)[number];
export const VALID_STEM_LANE_ID_SET: ReadonlySet<string> = new Set(
  VALID_STEM_LANE_IDS
);

export const VALID_STORY_THOUGHT_KINDS = [
  'first_trope_throwaway',
  'emotional_spine',
  'visual_motif',
  'camera_rhythm',
] as const;
export type ValidStoryThoughtKind = (typeof VALID_STORY_THOUGHT_KINDS)[number];
export const VALID_STORY_THOUGHT_KIND_SET: ReadonlySet<string> = new Set(
  VALID_STORY_THOUGHT_KINDS
);

export const VALID_STORY_THOUGHT_DECISIONS = ['keep', 'steer', 'cut'] as const;
export type ValidStoryThoughtDecision =
  (typeof VALID_STORY_THOUGHT_DECISIONS)[number];
export const VALID_STORY_THOUGHT_DECISION_SET: ReadonlySet<string> = new Set(
  VALID_STORY_THOUGHT_DECISIONS
);

export const VALID_TOOL_MIX_PILL_IDS = [
  'loom3d_cinema_stage',
  'hero_mesh_autorig',
  'beat_reactive_fx_60fps',
  'cinema_motion_vace',
  'vocal_lipsync_s2v',
  'stem_beat_map',
  'master_4k_finish',
] as const;
export type ValidToolMixPillId = (typeof VALID_TOOL_MIX_PILL_IDS)[number];
export const VALID_TOOL_MIX_PILL_ID_SET: ReadonlySet<string> = new Set(
  VALID_TOOL_MIX_PILL_IDS
);

export function parseSynthesisMode(
  raw: unknown,
  field = 'mode',
  options?: EnumParseOptions<ValidSynthesisMode>
): ValidSynthesisMode {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_SYNTHESIS_MODES,
    VALID_SYNTHESIS_MODE_SET,
    options
  );
}

export function parseWorkspaceId(
  raw: unknown,
  field = 'activeWorkspace',
  options?: EnumParseOptions<ValidWorkspaceId>
): ValidWorkspaceId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_WORKSPACES,
    VALID_WORKSPACE_SET,
    options
  );
}

export interface StageNumberParseOptions {
  min?: number;
  max?: number;
  defaultValue?: number;
}

/**
 * Requires an integer stage number within [min, max].
 * Defaults ONLY when `raw === undefined` and `options.defaultValue` is provided.
 */
export function parseStageNumber(
  raw: unknown,
  field = 'activeStage',
  options?: StageNumberParseOptions
): number {
  const min = options?.min ?? MIN_ACTIVE_STAGE;
  const max = options?.max ?? MAX_ACTIVE_STAGE;
  if (raw === undefined && options?.defaultValue !== undefined) {
    return options.defaultValue;
  }
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < min ||
    raw > max
  ) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be an integer from ${min} to ${max}.`,
      { received: raw }
    );
  }
  return raw;
}

export function parseActiveStage(
  raw: unknown,
  field = 'activeStage',
  options?: { defaultValue?: number }
): number {
  return parseStageNumber(raw, field, {
    min: MIN_ACTIVE_STAGE,
    max: MAX_ACTIVE_STAGE,
    defaultValue: options?.defaultValue,
  });
}

export function parseHighestApprovedStage(
  raw: unknown,
  field = 'highestApprovedStage',
  options?: { defaultValue?: number }
): number {
  return parseStageNumber(raw, field, {
    min: MIN_APPROVED_STAGE,
    max: MAX_APPROVED_STAGE,
    defaultValue: options?.defaultValue,
  });
}

export function parseStageContext(
  raw: unknown,
  field = 'stageContext',
  options?: { defaultValue?: number }
): number {
  return parseStageNumber(raw, field, {
    min: MIN_ACTIVE_STAGE,
    max: MAX_ACTIVE_STAGE,
    defaultValue: options?.defaultValue,
  });
}

/**
 * Requires an integer Cloud GPU frameCount within the applicable bounds
 * (per-pipeline bounds when `options.pipelineId` is provided, otherwise
 * [MIN_CLOUD_GPU_FRAME_COUNT, MAX_CLOUD_GPU_FRAME_COUNT]).
 * Defaults ONLY when `raw === undefined` and `options.defaultValue` is provided.
 */
export function parseCloudGpuFrameCount(
  raw: unknown,
  field = 'frameCount',
  options?: { defaultValue?: number; pipelineId?: ValidCloudPipelineId }
): number {
  const { min, max } = getCloudGpuFrameCountBounds(options?.pipelineId);
  if (raw === undefined && options?.defaultValue !== undefined) {
    return options.defaultValue;
  }
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < min ||
    raw > max
  ) {
    const pipelineSuffix = options?.pipelineId
      ? ` for pipeline "${options.pipelineId}"`
      : '';
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be an integer from ${min} to ${max}${pipelineSuffix}.`,
      { received: raw }
    );
  }
  return raw;
}

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';
const BASE64_PAYLOAD_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Strictly validates a base64-encoded PNG data URL (`data:image/png;base64,...`)
 * and returns its decoded bytes. Rejects non-strings, non-PNG prefixes, empty or
 * malformed base64 payloads, and payloads exceeding `maxBytes`.
 */
export function parsePngDataUrl(
  raw: unknown,
  field = 'frameDataUrl',
  options?: { maxBytes?: number }
): Buffer {
  const maxBytes = options?.maxBytes ?? MAX_PNG_DATA_URL_BYTES;
  if (typeof raw !== 'string' || !raw.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}. Must be a base64-encoded PNG data URL starting with "${PNG_DATA_URL_PREFIX}".`,
      { received: typeof raw === 'string' ? raw.slice(0, 64) : raw }
    );
  }
  const b64 = raw.slice(PNG_DATA_URL_PREFIX.length).replace(/\s+/g, '');
  if (b64.length === 0 || b64.length % 4 !== 0 || !BASE64_PAYLOAD_RE.test(b64)) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}. PNG data URL contains empty or malformed base64 payload.`,
      { received: raw.slice(0, 64) }
    );
  }
  const buf = Buffer.from(b64, 'base64');
  if (buf.byteLength === 0) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}. Decoded PNG payload is empty.`,
      { received: raw.slice(0, 64) }
    );
  }
  if (buf.byteLength > maxBytes) {
    throw new DomainValidationError(
      field,
      `Invalid ${field}. Captured PNG exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`,
      { received: `${buf.byteLength} bytes` }
    );
  }
  return buf;
}

/**
 * Validates timeline durationSec (finite number in [1, MAX_TIMELINE_DURATION_SEC]).
 * Defaults ONLY when `raw === undefined` and `options.defaultValue` is provided.
 */
export function parseTimelineDurationSec(
  raw: unknown,
  field = 'durationSec',
  options?: { defaultValue?: number }
): number {
  if (raw === undefined && options?.defaultValue !== undefined) {
    return options.defaultValue;
  }
  if (
    typeof raw !== 'number' ||
    !Number.isFinite(raw) ||
    raw < MIN_TIMELINE_DURATION_SEC ||
    raw > MAX_TIMELINE_DURATION_SEC
  ) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be a finite number between ${MIN_TIMELINE_DURATION_SEC} and ${MAX_TIMELINE_DURATION_SEC}.`,
      { received: raw }
    );
  }
  return raw;
}

/**
 * Validates timeline BPM (finite number > 0 and <= MAX_TIMELINE_BPM).
 * Defaults ONLY when `raw === undefined` and `options.defaultValue` is provided.
 */
export function parseTimelineBpm(
  raw: unknown,
  field = 'bpm',
  options?: { defaultValue?: number }
): number {
  if (raw === undefined && options?.defaultValue !== undefined) {
    return options.defaultValue;
  }
  if (
    typeof raw !== 'number' ||
    !Number.isFinite(raw) ||
    raw <= 0 ||
    raw > MAX_TIMELINE_BPM
  ) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be a finite number greater than 0 and <= ${MAX_TIMELINE_BPM}.`,
      { received: raw }
    );
  }
  return raw;
}

/**
 * Validates optional stemEnvelopes map for timeline editing.
 * - `undefined` or `null` returns `null`.
 * - Rejects non-plain objects, arrays, unknown stem lane keys, non-array lane values,
 *   and non-finite numeric entries.
 */
export function parseStemEnvelopes(
  raw: unknown,
  field = 'stemEnvelopes'
): Partial<Record<ValidStemLaneId, number[]>> | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Expected an object mapping stem lanes (${VALID_STEM_LANE_IDS.join(', ')}) to finite number arrays.`,
      { received: raw, allowedValues: VALID_STEM_LANE_IDS }
    );
  }
  const result: Partial<Record<ValidStemLaneId, number[]>> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_STEM_LANE_ID_SET.has(key)) {
      throw new DomainValidationError(
        `${field}.${key}`,
        `Invalid stem lane "${key}" in ${field}. Allowed lanes: ${VALID_STEM_LANE_IDS.join(', ')}.`,
        { received: key, allowedValues: VALID_STEM_LANE_IDS }
      );
    }
    if (val === undefined) continue;
    if (!Array.isArray(val)) {
      throw new DomainValidationError(
        `${field}.${key}`,
        `Invalid ${field}.${key}. Expected an array of finite numbers.`,
        { received: val }
      );
    }
    for (let i = 0; i < val.length; i += 1) {
      const sample = val[i];
      if (typeof sample !== 'number' || !Number.isFinite(sample)) {
        throw new DomainValidationError(
          `${field}.${key}[${i}]`,
          `Invalid ${field}.${key}[${i}] (${formatReceived(sample)}). Expected a finite number.`,
          { received: sample }
        );
      }
    }
    result[key as ValidStemLaneId] = val as number[];
  }
  return result;
}

/**
 * Validates an Express query parameter is a single string (never a duplicate array).
 * Defaults ONLY when `raw === undefined` and `options.defaultValue` is provided.
 */
export function parseSingleQueryParam(
  raw: unknown,
  field: string,
  options: { defaultValue: string }
): string;
export function parseSingleQueryParam(
  raw: unknown,
  field: string,
  options?: { defaultValue?: undefined }
): string | undefined;
export function parseSingleQueryParam(
  raw: unknown,
  field: string,
  options?: { defaultValue?: string }
): string | undefined {
  if (raw === undefined) {
    return options?.defaultValue;
  }
  if (Array.isArray(raw)) {
    throw new DomainValidationError(
      field,
      `Duplicate query parameter "${field}" is not allowed.`,
      { received: raw }
    );
  }
  if (typeof raw !== 'string') {
    throw new DomainValidationError(
      field,
      `Invalid query parameter "${field}" (${formatReceived(raw)}). Expected a single string value.`,
      { received: raw }
    );
  }
  return raw;
}

export function parseStoryThoughtKind(
  raw: unknown,
  field = 'kind',
  options?: EnumParseOptions<ValidStoryThoughtKind>
): ValidStoryThoughtKind {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_STORY_THOUGHT_KINDS,
    VALID_STORY_THOUGHT_KIND_SET,
    options
  );
}

export function parseStoryThoughtDecision(
  raw: unknown,
  field = 'decision',
  options?: EnumParseOptions<ValidStoryThoughtDecision>
): ValidStoryThoughtDecision {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_STORY_THOUGHT_DECISIONS,
    VALID_STORY_THOUGHT_DECISION_SET,
    options
  );
}

export function parseToolMixPillId(
  raw: unknown,
  field = 'toolMix',
  options?: EnumParseOptions<ValidToolMixPillId>
): ValidToolMixPillId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_TOOL_MIX_PILL_IDS,
    VALID_TOOL_MIX_PILL_ID_SET,
    options
  );
}

export function parseStageMode(
  raw: unknown,
  field = 'stageMode',
  options?: EnumParseOptions<ValidStageMode>
): ValidStageMode {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_STAGE_MODES,
    VALID_STAGE_MODE_SET,
    options
  );
}

export function parseIndoorRoomId(
  raw: unknown,
  field = 'roomId',
  options?: EnumParseOptions<ValidIndoorRoomId>
): ValidIndoorRoomId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_INDOOR_ROOM_IDS,
    VALID_INDOOR_ROOM_ID_SET,
    options
  );
}

export function parseBlockingFormationId(
  raw: unknown,
  field = 'formationId',
  options?: EnumParseOptions<ValidBlockingFormationId>
): ValidBlockingFormationId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_BLOCKING_FORMATION_IDS,
    VALID_BLOCKING_FORMATION_ID_SET,
    options
  );
}

export function parseCinemaRigMode(
  raw: unknown,
  field = 'rigMode',
  options?: EnumParseOptions<ValidCinemaRigMode>
): ValidCinemaRigMode {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_CINEMA_RIG_MODES,
    VALID_CINEMA_RIG_MODE_SET,
    options
  );
}

export function parseBeatFxPresetId(
  raw: unknown,
  field = 'fxPreset',
  options?: EnumParseOptions<ValidBeatFxPresetId>
): ValidBeatFxPresetId {
  return parseAllowlistedEnum(
    raw,
    field,
    VALID_BEAT_FX_PRESET_IDS,
    VALID_BEAT_FX_PRESET_ID_SET,
    options
  );
}

// =========================================================================
// 6. JARVIS AI ROUTE FAIL-CLOSED VALIDATORS
// =========================================================================

export const VALID_FOCAL_LENGTH_MM = [24, 35, 50, 85] as const;
export type ValidFocalLengthMm = (typeof VALID_FOCAL_LENGTH_MM)[number];
export const VALID_FOCAL_LENGTH_MM_SET: ReadonlySet<number> = new Set(
  VALID_FOCAL_LENGTH_MM
);

export const MIN_CRITIC_RUBRIC_LEVEL = 0;
export const MAX_CRITIC_RUBRIC_LEVEL = 3;

export const MAX_STUDIO_CHAT_ATTACHMENTS = 3;
export const MIN_ATTACHMENT_BASE64_LENGTH = 17;

export const VALID_ATTACHMENT_IMAGE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
] as const;
export type ValidAttachmentImageMime =
  (typeof VALID_ATTACHMENT_IMAGE_MIMES)[number];
export const VALID_ATTACHMENT_IMAGE_MIME_SET: ReadonlySet<string> = new Set(
  VALID_ATTACHMENT_IMAGE_MIMES
);

export interface FiniteNumberParseOptions {
  min?: number;
  max?: number;
  integer?: boolean;
  exclusiveMin?: boolean;
}

/**
 * Strictly requires a finite JavaScript number (never coerces strings/null/undefined).
 * Preserves valid zero values (`0`) when within bounds.
 */
export function parseFiniteNumber(
  raw: unknown,
  field: string,
  options?: FiniteNumberParseOptions
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be a finite number.`,
      { received: raw }
    );
  }
  if (options?.integer && !Number.isInteger(raw)) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be an integer.`,
      { received: raw }
    );
  }
  if (options?.min !== undefined) {
    const tooSmall = options.exclusiveMin
      ? raw <= options.min
      : raw < options.min;
    if (tooSmall) {
      const bound = options.exclusiveMin
        ? `greater than ${options.min}`
        : `>= ${options.min}`;
      throw new DomainValidationError(
        field,
        `Invalid ${field} (${formatReceived(raw)}). Must be ${bound}.`,
        { received: raw }
      );
    }
  }
  if (options?.max !== undefined && raw > options.max) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be <= ${options.max}.`,
      { received: raw }
    );
  }
  return raw;
}

/**
 * Strictly requires a JavaScript boolean (`true` or `false`).
 */
export function parseStrictBoolean(raw: unknown, field: string): boolean {
  if (typeof raw !== 'boolean') {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be a boolean.`,
      { received: raw }
    );
  }
  return raw;
}

/**
 * Strictly requires a JavaScript string (empty string `""` is allowed).
 */
export function parseStrictString(raw: unknown, field: string): string {
  if (typeof raw !== 'string') {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be a string.`,
      { received: raw }
    );
  }
  return raw;
}

/**
 * Validates a canonical plan-video lens focal length (`24`, `35`, `50`, or `85`).
 */
export function parsePlanVideoFocalLengthMm(
  raw: unknown,
  field = 'focalLengthMm'
): ValidFocalLengthMm {
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    !VALID_FOCAL_LENGTH_MM_SET.has(raw)
  ) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Allowed values: ${VALID_FOCAL_LENGTH_MM.join(', ')}.`,
      {
        received: raw,
        allowedValues: VALID_FOCAL_LENGTH_MM.map(String),
      }
    );
  }
  return raw as ValidFocalLengthMm;
}

export interface ValidatedPlanVideoBeatNumerics {
  inSec: number;
  outSec: number;
  focalLengthMm: ValidFocalLengthMm;
  bpm: number;
  fxIntensity: number;
  vaceStrength: number;
}

/**
 * Validates all numeric fields of a Jarvis `plan-video` beat fail-closed.
 * Preserves valid zero values (`inSec: 0`, `fxIntensity: 0`) and rejects
 * missing, non-numeric, non-finite, or out-of-domain values with exact field paths.
 */
export function parsePlanVideoBeatNumerics(
  raw: unknown,
  fieldPrefix: string
): ValidatedPlanVideoBeatNumerics {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DomainValidationError(
      fieldPrefix,
      `Invalid ${fieldPrefix} (${formatReceived(raw)}). Expected a beat object.`,
      { received: raw }
    );
  }
  const beat = raw as Record<string, unknown>;
  const inSec = parseFiniteNumber(beat.inSec, `${fieldPrefix}.inSec`, {
    min: 0,
    max: MAX_TIMELINE_DURATION_SEC,
  });
  const outSec = parseFiniteNumber(beat.outSec, `${fieldPrefix}.outSec`, {
    min: 0,
    exclusiveMin: true,
    max: MAX_TIMELINE_DURATION_SEC,
  });
  if (outSec <= inSec) {
    throw new DomainValidationError(
      `${fieldPrefix}.outSec`,
      `Invalid ${fieldPrefix}.outSec (${formatReceived(outSec)}). Must be greater than ${fieldPrefix}.inSec (${inSec}).`,
      { received: outSec }
    );
  }
  const focalLengthMm = parsePlanVideoFocalLengthMm(
    beat.focalLengthMm,
    `${fieldPrefix}.focalLengthMm`
  );
  const bpm = parseTimelineBpm(beat.bpm, `${fieldPrefix}.bpm`);
  const fxIntensity = parseFiniteNumber(
    beat.fxIntensity,
    `${fieldPrefix}.fxIntensity`,
    {
      min: 0,
      max: 1,
    }
  );
  const vaceStrength = parseFiniteNumber(
    beat.vaceStrength,
    `${fieldPrefix}.vaceStrength`,
    {
      min: 0,
      exclusiveMin: true,
      max: 1,
    }
  );

  return {
    inSec,
    outSec,
    focalLengthMm,
    bpm,
    fxIntensity,
    vaceStrength,
  };
}

export interface ValidatedJarvisCriticSceneOutput {
  continuityPass: boolean;
  rubricLevel: number;
  confidence: number;
  fixCoachSentence: string;
}

/**
 * Validates the LLM JSON payload returned for `POST /api/jarvis/critic-scene`.
 * Requires boolean `continuityPass`, integer `rubricLevel` in `0..3`,
 * finite `confidence` in `0..1`, and string `fixCoachSentence`.
 */
export function parseJarvisCriticSceneOutput(
  raw: unknown
): ValidatedJarvisCriticSceneOutput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DomainValidationError(
      'criticOutput',
      `Invalid critic output (${formatReceived(raw)}). Expected a JSON object.`,
      { received: raw }
    );
  }
  const obj = raw as Record<string, unknown>;
  const continuityPass = parseStrictBoolean(
    obj.continuityPass,
    'continuityPass'
  );
  const rubricLevel = parseFiniteNumber(obj.rubricLevel, 'rubricLevel', {
    integer: true,
    min: MIN_CRITIC_RUBRIC_LEVEL,
    max: MAX_CRITIC_RUBRIC_LEVEL,
  });
  const confidence = parseFiniteNumber(obj.confidence, 'confidence', {
    min: 0,
    max: 1,
  });
  const fixCoachSentence = parseStrictString(
    obj.fixCoachSentence,
    'fixCoachSentence'
  );
  return {
    continuityPass,
    rubricLevel,
    confidence,
    fixCoachSentence,
  };
}

export interface ValidatedStudioChatAttachment {
  mimeType: ValidAttachmentImageMime;
  base64Data: string;
  name?: string;
}

/**
 * Validates the `attachments` array for `POST /api/jarvis/studio-chat` fail-closed.
 * - `undefined` returns `[]`.
 * - Rejects non-arrays, arrays exceeding 3 items, non-object items,
 *   missing/unsupported `mimeType`, missing/short `base64Data`, or non-string `name`.
 */
export function parseStudioChatAttachments(
  raw: unknown,
  field = 'attachments'
): ValidatedStudioChatAttachment[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Expected an array of up to ${MAX_STUDIO_CHAT_ATTACHMENTS} image attachments.`,
      { received: raw }
    );
  }
  if (raw.length > MAX_STUDIO_CHAT_ATTACHMENTS) {
    throw new DomainValidationError(
      field,
      `Too many ${field} (${raw.length}). Maximum allowed is ${MAX_STUDIO_CHAT_ATTACHMENTS}.`,
      { received: raw.length }
    );
  }

  const parsed: ValidatedStudioChatAttachment[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    const itemField = `${field}[${i}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new DomainValidationError(
        itemField,
        `Invalid ${itemField} (${formatReceived(item)}). Expected an image attachment object.`,
        { received: item }
      );
    }
    const obj = item as Record<string, unknown>;
    if (typeof obj.mimeType !== 'string') {
      throw new DomainValidationError(
        `${itemField}.mimeType`,
        `Invalid ${itemField}.mimeType (${formatReceived(obj.mimeType)}). Allowed values: ${VALID_ATTACHMENT_IMAGE_MIMES.join(', ')}.`,
        {
          received: obj.mimeType,
          allowedValues: VALID_ATTACHMENT_IMAGE_MIMES,
        }
      );
    }
    const normalizedMime = obj.mimeType.trim().toLowerCase();
    if (!VALID_ATTACHMENT_IMAGE_MIME_SET.has(normalizedMime)) {
      throw new DomainValidationError(
        `${itemField}.mimeType`,
        `Invalid ${itemField}.mimeType (${formatReceived(obj.mimeType)}). Allowed values: ${VALID_ATTACHMENT_IMAGE_MIMES.join(', ')}.`,
        {
          received: obj.mimeType,
          allowedValues: VALID_ATTACHMENT_IMAGE_MIMES,
        }
      );
    }
    if (
      typeof obj.base64Data !== 'string' ||
      obj.base64Data.trim().length < MIN_ATTACHMENT_BASE64_LENGTH
    ) {
      throw new DomainValidationError(
        `${itemField}.base64Data`,
        `Invalid ${itemField}.base64Data. Must be a non-empty base64 string of at least ${MIN_ATTACHMENT_BASE64_LENGTH} characters.`,
        {
          received:
            typeof obj.base64Data === 'string'
              ? `${obj.base64Data.length} chars`
              : obj.base64Data,
        }
      );
    }
    if (obj.name !== undefined && typeof obj.name !== 'string') {
      throw new DomainValidationError(
        `${itemField}.name`,
        `Invalid ${itemField}.name (${formatReceived(obj.name)}). Expected a string.`,
        { received: obj.name }
      );
    }
    parsed.push({
      mimeType: normalizedMime as ValidAttachmentImageMime,
      base64Data: obj.base64Data,
      name: obj.name,
    });
  }
  return parsed;
}

/**
 * Validates `sceneBeatNumber` returned by `POST /api/jarvis/studio-chat`.
 * Allows `0` as the explicit no-patch sentinel, or an integer in `1..MAX_BEAT_NUMBER`.
 * Rejects non-integers, negative numbers, values > MAX_BEAT_NUMBER, and non-numbers.
 */
export function parseOptionalSceneBeatNumber(
  raw: unknown,
  field = 'sceneBeatNumber'
): number {
  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < 0 ||
    raw > MAX_BEAT_NUMBER
  ) {
    throw new DomainValidationError(
      field,
      `Invalid ${field} (${formatReceived(raw)}). Must be an integer from 0 to ${MAX_BEAT_NUMBER}.`,
      { received: raw }
    );
  }
  return raw;
}

