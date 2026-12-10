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
