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
