import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_SHA_PATTERN = /^[0-9a-f]{4,40}$/i;
const DEFAULT_GIT_TIMEOUT_MS = 2000;
const DEFAULT_DISK_SHA_CACHE_TTL_MS = 5000;

export function normalizeGitSha(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/\r?\n/g, '').trim();
  if (!trimmed || !GIT_SHA_PATTERN.test(trimmed)) return null;
  return trimmed;
}

/**
 * Synchronously captures the repository's short git HEAD SHA once at startup
 * without invoking a shell. Falls back to `null` outside a `.git` checkout or
 * when `git` is unavailable.
 */
export function resolveBootGitSha(
  cwd: string,
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS
): string | null {
  try {
    const out = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
      cwd,
      timeout: timeoutMs,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return normalizeGitSha(out);
  } catch {
    return null;
  }
}

/**
 * Asynchronously reads the repository's current on-disk short git HEAD SHA
 * without invoking a shell. Falls back to `null` outside a `.git` checkout or
 * when `git` is unavailable.
 */
export async function readDiskGitSha(
  cwd: string,
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS
): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['rev-parse', '--short=7', 'HEAD'],
      {
        cwd,
        timeout: timeoutMs,
        encoding: 'utf8',
      }
    );
    return normalizeGitSha(stdout);
  } catch {
    return null;
  }
}

export function computeBackendDrift(
  bootGitSha: string | null,
  diskGitSha: string | null
): boolean {
  return Boolean(bootGitSha && diskGitSha && bootGitSha !== diskGitSha);
}

export interface DiskGitShaResolverOptions {
  cwd: string;
  ttlMs?: number;
  now?: () => number;
  readSha?: () => Promise<string | null>;
}

/**
 * Lightweight TTL-cached resolver for the current on-disk git SHA.
 * Coalesces concurrent in-flight lookups and caches results (including `null`)
 * for `ttlMs` milliseconds (default 5000ms).
 */
export function createDiskGitShaResolver(
  options: DiskGitShaResolverOptions
): () => Promise<string | null> {
  const ttlMs = options.ttlMs ?? DEFAULT_DISK_SHA_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  const readSha = options.readSha ?? (() => readDiskGitSha(options.cwd));

  let hasCachedValue = false;
  let cachedSha: string | null = null;
  let cachedAtMs = 0;
  let inFlight: Promise<string | null> | null = null;

  return async (): Promise<string | null> => {
    const currentMs = now();
    if (hasCachedValue && currentMs - cachedAtMs < ttlMs) {
      return cachedSha;
    }
    if (inFlight) {
      return inFlight;
    }

    inFlight = Promise.resolve()
      .then(() => readSha())
      .then((sha) => normalizeGitSha(sha))
      .catch(() => null)
      .then((normalized) => {
        cachedSha = normalized;
        cachedAtMs = now();
        hasCachedValue = true;
        inFlight = null;
        return normalized;
      });

    return inFlight;
  };
}
