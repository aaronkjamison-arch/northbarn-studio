/**
 * Shared zero-dependency Wire DSL codec primitives used across all four
 * NorthBarn Studio engines (SMG, SWG, SPG, ECS) and localAiRouter validators.
 */

const ESCAPE_MAP: Record<string, string> = {
  '%': '%25',
  '\r': '%0D',
  '\n': '%0A',
  '|': '%7C',
  ',': '%2C',
  ';': '%3B',
  '`': '%60',
};

const UNESCAPE_MAP: Record<string, string> = {
  '25': '%',
  '0D': '\r',
  '0A': '\n',
  '7C': '|',
  '2C': ',',
  '3B': ';',
  '60': '`',
};

/**
 * Losslessly percent-escapes reserved Wire DSL delimiters (%, \r, \n, |, ,, ;, `)
 * in a single pass. Plain text without reserved delimiters is returned unchanged.
 */
export function escapeWireField(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'string' ? value : String(value);
  if (!str) return '';
  return str.replace(/[%\r\n|,;`]/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}

/**
 * Losslessly decodes Wire DSL percent-escapes in a single pass.
 * Unescaped plain LLM output (e.g. "100% pure" or raw backticks) is preserved as-is.
 */
export function unescapeWireField(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  return value.replace(
    /%(25|0D|0A|7C|2C|3B|60)/gi,
    (match, hex: string) => UNESCAPE_MAP[hex.toUpperCase()] ?? match
  );
}

/**
 * Decodes Wire DSL percent-escapes BEFORE trimming whitespace so escaped
 * whitespace tokens (e.g. %0A, %0D) cannot bypass empty-field checks.
 */
export function decodeTrimmedWireField(value: unknown): string {
  return unescapeWireField(value).trim();
}

/**
 * Decimal-safe numeric formatter for Wire DSLs.
 * - Guards against NaN / Infinity / -Infinity (returns '0').
 * - Strips trailing zeros ONLY after a decimal point (never truncates integer
 *   trailing zeros like 100 -> 1 or 120 -> 12).
 * - Normalizes -0 to '0'.
 * - When compactLeadingZero is true, shortens 0.x -> .x and -0.x -> -.x.
 */
export function fmtWireNumber(
  n: number,
  decimals = 2,
  compactLeadingZero = false
): string {
  if (!Number.isFinite(n)) return '0';
  const d = Math.max(0, Math.floor(decimals));

  let out: string;
  if (d === 0) {
    const rounded = Math.round(n);
    out = Object.is(rounded, -0) || rounded === 0 ? '0' : String(rounded);
  } else {
    out = n
      .toFixed(d)
      .replace(/(\.\d*?[1-9])0+$/, '$1')
      .replace(/\.0+$/, '');
    if (out === '-0' || out === '') out = '0';
  }

  if (compactLeadingZero) {
    out = out.replace(/^0\./, '.').replace(/^-0\./, '-.');
  }
  return out;
}

/**
 * Shared boolean parser for Wire DSL flags.
 * Properly handles 'false', '0', 'no', 'off' as false and 'true', '1', 'yes', 'on' as true.
 */
export function parseWireBoolean(
  raw: string | undefined,
  defaultValue: boolean
): boolean {
  if (typeof raw !== 'string') return defaultValue;
  const v = raw.trim().toLowerCase();
  if (v.length === 0) return defaultValue;
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
  return defaultValue;
}

/**
 * Strips optional outer markdown code fence lines around emitted Wire DSL text
 * without altering inline or trailing triple backticks on interior record lines.
 * Safely returns "" for null, undefined, or non-string inputs without throwing.
 */
export function stripWireCodeFences(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lines = trimmed.split(/\r?\n/);
  if (lines.length > 0 && /^```[a-zA-Z0-9_-]*[ \t]*$/.test(lines[0])) {
    lines.shift();
  }
  if (lines.length > 0 && /^[ \t]*```[ \t]*$/.test(lines[lines.length - 1])) {
    lines.pop();
  }
  return lines.join('\n').trim();
}

/**
 * Strips markdown fences and splits Wire DSL text into trimmed non-empty lines.
 */
export function splitWireLines(raw: unknown): string[] {
  return stripWireCodeFences(raw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

const STRICT_DECIMAL_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Strictly parses a finite decimal number from a Wire field, rejecting empty/whitespace
 * strings (unlike JS Number('') === 0), NaN, Infinity, and non-decimal radix literals
 * (0x..., 0o..., 0b...). Normalizes -0 to 0.
 */
export function parseStrictFiniteNumber(raw: string | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !STRICT_DECIMAL_NUMBER_RE.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return Object.is(n, -0) ? 0 : n;
}

/**
 * Structured line-level validation diagnostic shared across all strict Wire DSL parsers
 * (SMG, SWG, SPG, ECS).
 */
export interface WireValidationError {
  line: number;
  section: string;
  field: string;
  message: string;
  received?: string;
  allowedValues?: readonly string[];
}

export interface IndexedWireLine {
  lineNumber: number;
  text: string;
}

/**
 * Strips optional outer blank lines and outer markdown code fence lines while
 * preserving original 1-based source line numbers for diagnostics.
 */
export function splitIndexedWireLines(raw: unknown): IndexedWireLine[] {
  if (typeof raw !== 'string') return [];
  const rawLines = raw.split(/\r?\n/);
  let start = 0;
  let end = rawLines.length - 1;
  while (start <= end && rawLines[start].trim().length === 0) start++;
  while (end >= start && rawLines[end].trim().length === 0) end--;
  if (start > end) return [];

  if (/^```[a-zA-Z0-9_-]*[ \t]*$/.test(rawLines[start].trim())) {
    start++;
  }
  if (end >= start && /^[ \t]*```[ \t]*$/.test(rawLines[end].trim())) {
    end--;
  }

  const out: IndexedWireLine[] = [];
  for (let i = start; i <= end; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed.length > 0) {
      out.push({ lineNumber: i + 1, text: trimmed });
    }
  }
  return out;
}

/**
 * Strictly parses a Wire DSL boolean token ('0'/'1'/'false'/'true'/'no'/'yes'/'off'/'on'),
 * returning null for any unrecognized or empty value.
 */
export function parseStrictWireBoolean(raw: string | undefined): boolean | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
  return null;
}

/**
 * Validates that a Wire DSL color token is a strict 6-digit #RRGGBB hex string.
 */
export function isStrictHexColor(raw: string | undefined): boolean {
  return typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim());
}

/**
 * Validates a Wire DSL enum token against an allowlist, pushing a structured
 * WireValidationError on mismatch.
 */
export function validateWireEnum<T extends string>(
  errors: WireValidationError[],
  line: number,
  section: string,
  field: string,
  raw: string | undefined,
  allowed: readonly T[]
): T | null {
  const trimmed = (raw ?? '').trim();
  if ((allowed as readonly string[]).includes(trimmed)) {
    return trimmed as T;
  }
  errors.push({
    line,
    section,
    field,
    received: trimmed,
    allowedValues: allowed,
    message: `invalid value '${trimmed}'. Allowed: ${allowed.join(', ')}.`,
  });
  return null;
}

/**
 * Validates a finite numeric Wire DSL field within [min, max], pushing a
 * structured WireValidationError if non-finite or out of bounds.
 */
export function validateWireNumberRange(
  errors: WireValidationError[],
  line: number,
  section: string,
  field: string,
  raw: string | undefined,
  min: number,
  max: number
): number | null {
  const parsed = parseStrictFiniteNumber(raw);
  if (parsed === null) {
    errors.push({
      line,
      section,
      field,
      received: (raw ?? '').trim(),
      message: `expected finite number in [${min}, ${max}], got '${(raw ?? '').trim()}'.`,
    });
    return null;
  }
  if (parsed < min || parsed > max) {
    errors.push({
      line,
      section,
      field,
      received: String(parsed),
      message: `value ${parsed} out of range [${min}, ${max}].`,
    });
    return null;
  }
  return parsed;
}

/**
 * Validates a strict #RRGGBB hex color field, pushing a structured
 * WireValidationError on mismatch.
 */
export function validateWireHexColor(
  errors: WireValidationError[],
  line: number,
  section: string,
  field: string,
  raw: string | undefined
): string | null {
  const trimmed = (raw ?? '').trim();
  if (isStrictHexColor(trimmed)) return trimmed;
  errors.push({
    line,
    section,
    field,
    received: trimmed,
    message: `invalid hex color '${trimmed}'. Expected #RRGGBB.`,
  });
  return null;
}

const STRICT_WIRE_BOOLEAN_VALUES = [
  '0',
  '1',
  'false',
  'true',
  'no',
  'yes',
  'off',
  'on',
] as const;

/**
 * Validates a strict Wire DSL boolean field, pushing a structured
 * WireValidationError on mismatch.
 */
export function validateWireBoolean(
  errors: WireValidationError[],
  line: number,
  section: string,
  field: string,
  raw: string | undefined
): boolean | null {
  const parsed = parseStrictWireBoolean(raw);
  if (parsed !== null) return parsed;
  const trimmed = (raw ?? '').trim();
  errors.push({
    line,
    section,
    field,
    received: trimmed,
    allowedValues: STRICT_WIRE_BOOLEAN_VALUES,
    message: `invalid boolean '${trimmed}'. Expected 0/1 or false/true.`,
  });
  return null;
}

/**
 * Clamps a numeric value to [min, max] with bounds snapped inward to `decimals`
 * decimal places so `fmtWireNumber(result, decimals)` can never round past
 * strict [min, max] bounds. Non-finite inputs fall back to `fallback` (or `min`).
 */
export function clampWireNumberInward(
  value: number,
  min: number,
  max: number,
  decimals: number,
  fallback?: number
): number {
  const safeMin = Math.min(min, max);
  const safeMax = Math.max(min, max);
  const d = Math.max(0, Math.floor(decimals));
  const scale = 10 ** d;
  const eps = 1e-9;

  let boundMin = Math.ceil((safeMin - eps) * scale) / scale;
  let boundMax = Math.floor((safeMax + eps) * scale) / scale;
  if (boundMin > boundMax) {
    boundMin = safeMin;
    boundMax = safeMax;
  }

  const candidate = Number.isFinite(value)
    ? value
    : fallback !== undefined && Number.isFinite(fallback)
      ? fallback
      : boundMin;

  const clamped = Math.min(boundMax, Math.max(boundMin, candidate));
  return Object.is(clamped, -0) ? 0 : clamped;
}

/**
 * Allocates a unique Wire identifier not yet present in `usedIds`, appending
 * `_2`, `_3`, ... on collision while respecting an optional `maxLen`.
 */
export function allocateUniqueWireId(
  baseId: string,
  usedIds: Set<string>,
  maxLen?: number,
  fallbackPrefix = 'id'
): string {
  const limit =
    typeof maxLen === 'number' && Number.isFinite(maxLen) && maxLen > 0
      ? Math.floor(maxLen)
      : Number.POSITIVE_INFINITY;
  const trimmed = typeof baseId === 'string' ? baseId.trim() : '';
  const fallback = fallbackPrefix.trim() || 'id';
  const normalizedBase = (trimmed || fallback).slice(0, limit);

  if (!usedIds.has(normalizedBase)) {
    usedIds.add(normalizedBase);
    return normalizedBase;
  }

  for (let suffix = 2; ; suffix += 1) {
    const suffixStr = `_${suffix}`;
    const prefixLen = Number.isFinite(limit)
      ? Math.max(0, limit - suffixStr.length)
      : normalizedBase.length;
    const candidate = `${normalizedBase.slice(0, prefixLen)}${suffixStr}`;
    if (!usedIds.has(candidate)) {
      usedIds.add(candidate);
      return candidate;
    }
  }
}

/**
 * Prepends `item` to `records` while reserving capacity so the resulting array
 * never exceeds `maxCount` elements. Mutates and returns `records`.
 */
export function prependCappedRecord<T>(
  records: T[],
  item: T,
  maxCount: number
): T[] {
  const cap = Math.max(0, Math.floor(maxCount));
  if (cap === 0) {
    records.length = 0;
    return records;
  }
  if (records.length >= cap) {
    records.length = cap - 1;
  }
  records.unshift(item);
  return records;
}

/**
 * Validates exact or bounded column counts for a Wire DSL record line,
 * pushing a structured WireValidationError on mismatch.
 */
export function validateWireColumnCount(
  errors: WireValidationError[],
  line: number,
  section: string,
  actual: number,
  min: number,
  max = min,
  field = 'columns',
  unitLabel = 'pipe-delimited fields'
): boolean {
  if (actual >= min && actual <= max) return true;
  const expectedText =
    min === max
      ? `${min} ${unitLabel}`
      : min === 1
        ? `at most ${max} ${unitLabel}`
        : `${min} to ${max} ${unitLabel}`;
  errors.push({
    line,
    section,
    field,
    received: String(actual),
    message: `expected ${expectedText}, got ${actual}.`,
  });
  return false;
}

/**
 * Validates that a record count does not exceed `maxCount`, pushing a
 * structured WireValidationError on overflow.
 */
export function validateWireRecordCap(
  errors: WireValidationError[],
  line: number,
  section: string,
  count: number,
  maxCount: number,
  recordLabel: string,
  field = 'section'
): boolean {
  if (count <= maxCount) return true;
  errors.push({
    line,
    section,
    field,
    received: String(count),
    message: `too many ${recordLabel} (maximum ${maxCount}).`,
  });
  return false;
}

export const SMG_WIRE_LIMITS = {
  maxParts: 18,
  minNodesPerPart: 2,
  maxNodesPerPart: 12,
  maxNameLen: 48,
  maxCategoryLen: 28,
  maxDescriptionLen: 180,
  maxPartNameLen: 40,
  latentCoord: [-1, 1] as const,
  blendSmoothness: [0.03, 0.35] as const,
  roughness: [0.08, 0.96] as const,
  metalness: [0, 0.98] as const,
  clearcoat: [0, 1] as const,
  nodeX: [-3.5, 3.5] as const,
  nodeY: [-1.0, 4.5] as const,
  nodeZ: [-3.5, 3.5] as const,
  nodeRadius: [0.025, 1.35] as const,
  nodeAspect: [0.25, 3.0] as const,
  nodeSharpness: [0, 1] as const,
  nodeRoll: [-Math.PI * 2, Math.PI * 2] as const,
} as const;

export const SWG_WIRE_LIMITS = {
  maxLandmarks: 7,
  maxActors: 3,
  maxNameLen: 42,
  maxGenreLen: 42,
  maxDescriptionLen: 180,
  maxLandmarkNameLen: 36,
  latentCoord: [-1, 1] as const,
  seed: [1, 99999] as const,
  elevation: [6, 34] as const,
  roughness: [0.25, 0.85] as const,
  frequency: [0.011, 0.038] as const,
  ridgeWeight: [0, 1] as const,
  terraceSteps: [0, 12] as const,
  basinDepth: [0, 1] as const,
  waterLevel: [-3, 12] as const,
  erosionPasses: [0, 12] as const,
  pathCarveStrength: [0, 1] as const,
  timeOfDay: [0, 24] as const,
  sunAzimuth: [0, 360] as const,
  fogDensity: [0.002, 0.02] as const,
  floraDensity: [0.08, 1] as const,
  landmarkCoord: [-46, 46] as const,
  landmarkScale: [0.65, 2.3] as const,
  landmarkRotationY: [-Math.PI * 2, Math.PI * 2] as const,
  actorCount: [1, 4] as const,
  actorPatrolRadius: [8, 44] as const,
  actorAltitudeOffset: [0, 22] as const,
  actorScale: [0.65, 2.0] as const,
} as const;

export const SPG_WIRE_LIMITS = {
  maxProps: 12,
  maxPropIdLen: 16,
  maxIdLen: 36,
  maxNameLen: 44,
  maxGenreLen: 32,
  maxPitchLen: 220,
  maxTeamNameLen: 26,
  maxTeamAbbrLen: 3,
  arenaLength: [30, 68] as const,
  arenaWidth: [20, 44] as const,
  maxCornerRadius: 14.5,
  floatingMinCornerRatio: 0.35,
  maxCornerRatio: 0.44,
  propCoordRatio: 0.42,
  wallHeight: [0.5, 3.2] as const,
  goalLineOffset: [0, 6.5] as const,
  goalWidth: [0, 8.5] as const,
  goalDepth: [0, 3.2] as const,
  goalHeight: [0, 3.8] as const,
  gravity: [1.5, 18] as const,
  glideFriction: [0.08, 2.4] as const,
  lateralGrip: [1.2, 16] as const,
  objectDrag: [0.04, 1.4] as const,
  wallRestitution: [0.3, 0.98] as const,
  objectRestitution: [0.1, 0.92] as const,
  actorMass: [0.6, 2.8] as const,
  actorMaxSpeed: [10, 28] as const,
  actorAcceleration: [16, 62] as const,
  actorBoostMultiplier: [1.15, 1.85] as const,
  actorTurnRate: [4.0, 14] as const,
  actorActionImpulse: [12, 54] as const,
  actorQuickImpulse: [8, 34] as const,
  actorRamImpulse: [8, 32] as const,
  ballRadius: [0.28, 1.45] as const,
  ballMass: [0.15, 1.4] as const,
  ballMagneticCarry: [0, 0.95] as const,
  ballLiftFactor: [0, 0.9] as const,
  teamSize: [1, 3] as const,
  matchSeconds: [45, 240] as const,
  scoreTarget: [0, 20] as const,
  aiSkill: [0.3, 1.0] as const,
  aiAggression: [0.2, 1.0] as const,
  propRadiusMin: 0.7,
  propRadiusMaxDefault: 4.2,
  propRadiusMaxSpinner: 10,
  propHeight: [0.1, 3.0] as const,
  propStrength: [0.2, 24] as const,
} as const;

export const ECS_WIRE_LIMITS = {
  maxArchetypes: 12,
  maxSpawners: 12,
  maxRules: 14,
  maxArchetypeIdLen: 24,
  maxArchetypeNameLen: 28,
  maxSpawnerIdLen: 20,
  maxRuleIdLen: 16,
  maxTagLen: 24,
  maxIdLen: 36,
  maxNameLen: 44,
  maxGenreLen: 34,
  maxPitchLen: 220,
  maxControlsHintLen: 120,
  gravity: [0, 26] as const,
  boundX: [18, 120] as const,
  boundY: [12, 70] as const,
  boundZ: [18, 140] as const,
  winTarget: [1, 5000] as const,
  timeLimitSec: [40, 240] as const,
  radius: [0.25, 8.0] as const,
  height: [0.25, 8.0] as const,
  mass: [0.1, 15.0] as const,
  drag: [0, 8.0] as const,
  restitution: [0, 1.2] as const,
  speed: [0, 75] as const,
  jumpOrBoost: [0, 26] as const,
  fireCooldown: [0.1, 4.0] as const,
  hp: [1, 999] as const,
  spawnCount: [1, 28] as const,
  spreadRadius: [0, 110] as const,
  baseY: [-10, 32] as const,
  respawnSec: [0, 30] as const,
  ruleAmount: [0, 2000] as const,
} as const;
