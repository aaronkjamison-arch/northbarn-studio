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
export function escapeWireField(value: string): string {
  if (!value) return '';
  return value.replace(/[%\r\n|,;`]/g, (ch) => ESCAPE_MAP[ch] ?? ch);
}

/**
 * Losslessly decodes Wire DSL percent-escapes in a single pass.
 * Unescaped plain LLM output (e.g. "100% pure" or raw backticks) is preserved as-is.
 */
export function unescapeWireField(value: string): string {
  if (!value) return '';
  return value.replace(
    /%(25|0D|0A|7C|2C|3B|60)/gi,
    (match, hex: string) => UNESCAPE_MAP[hex.toUpperCase()] ?? match
  );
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
 */
export function stripWireCodeFences(raw: string): string {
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
export function splitWireLines(raw: string): string[] {
  return stripWireCodeFences(raw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * Strictly parses a finite number from a Wire field, rejecting empty/whitespace
 * strings (unlike JS Number('') === 0), NaN, and Infinity.
 */
export function parseStrictFiniteNumber(raw: string | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}
