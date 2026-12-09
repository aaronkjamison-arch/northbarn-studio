import type express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { ApiAuthConfig } from './apiAuth';

export const ALLOW_VITE_DEV_MIDDLEWARE_ENV =
  'NORTHBARN_ALLOW_VITE_DEV_MIDDLEWARE';

/**
 * Vite 8 default server.fs.deny entries. Because Vite replaces (rather than
 * merges) server.fs.deny when configured, we preserve these defaults alongside
 * NorthBarn's project-specific deny rules.
 */
export const VITE_DEFAULT_FS_DENY_PATTERNS: readonly string[] = [
  '.env',
  '.env.*',
  '*.{crt,pem,key,p12,pfx,cer,der}',
  '.npmrc',
  '.yarnrc.yml',
  '**/.git/**',
];

/**
 * Project-wide patterns always denied in Vite dev middleware regardless of
 * directory depth.
 */
export const NORTHBARN_GLOBAL_FS_DENY_PATTERNS: readonly string[] = [
  '**/server.ts',
  '**/start-pod.sh',
  '**/scripts/**',
  '**/*.db',
  '**/*.db-wal',
  '**/*.db-shm',
  '**/*.sqlite*',
];

function toPosixNormalized(inputPath: string): string {
  const replaced = inputPath.replace(/\\/g, '/').replace(/\/+/g, '/');
  return replaced.length > 1 ? replaced.replace(/\/+$/, '') : replaced;
}

/**
 * Builds the full Vite `server.fs.deny` list for `vite.config.ts`.
 *
 * Root `data/` is anchored to `projectRoot` (`<root>/data/**` and `<root>/data`)
 * so SQLite databases, WAL/SHM journals, and uploaded media under `./data/` are
 * always blocked while frontend modules under `src/data/` (such as
 * `src/data/northbarnCatalog.ts`) continue to load cleanly during `npm run dev`.
 */
export function buildViteFsDenyList(projectRoot: string): string[] {
  const rootPosix = toPosixNormalized(path.resolve(projectRoot));
  return [
    ...VITE_DEFAULT_FS_DENY_PATTERNS,
    `${rootPosix}/data/**`,
    `${rootPosix}/data`,
    `${rootPosix}/package.json`,
    ...NORTHBARN_GLOBAL_FS_DENY_PATTERNS,
  ];
}

function stripLeadingSlashBeforeDrive(posixPath: string): string {
  return posixPath.replace(/^\/([a-z]:\/)/i, '$1');
}

function hasBlockedDatabaseOrSecretBasename(lowerPosixPath: string): boolean {
  const segments = lowerPosixPath.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  const base = segments[segments.length - 1];

  if (
    base.endsWith('.db') ||
    base.endsWith('.db-wal') ||
    base.endsWith('.db-shm') ||
    /\.sqlite[^/]*$/i.test(base)
  ) {
    return true;
  }

  if (base === '.env' || base.startsWith('.env.')) {
    return true;
  }

  if (segments.includes('.git')) {
    return true;
  }

  return false;
}

function isBlockedRootRelativePath(normalizedLowerPath: string): boolean {
  const withLeadingSlash = normalizedLowerPath.startsWith('/')
    ? normalizedLowerPath
    : `/${normalizedLowerPath}`;
  const trimmed =
    withLeadingSlash.length > 1
      ? withLeadingSlash.replace(/\/+$/, '')
      : withLeadingSlash;

  if (
    trimmed === '/data' ||
    trimmed.startsWith('/data/') ||
    trimmed === '/server.ts' ||
    trimmed === '/start-pod.sh' ||
    trimmed === '/scripts' ||
    trimmed.startsWith('/scripts/') ||
    trimmed === '/package.json'
  ) {
    return true;
  }

  return hasBlockedDatabaseOrSecretBasename(trimmed);
}

function isBlockedFsTargetPath(
  rawFsTarget: string,
  normalizedLowerProjectRoot: string
): boolean {
  const normalizedTarget = stripLeadingSlashBeforeDrive(
    path.posix
      .normalize(rawFsTarget.replace(/\\/g, '/').replace(/\/+/g, '/'))
      .toLowerCase()
  );

  // If the /@fs/ target resolves inside the project root, enforce the exact
  // root-relative policy (so <root>/data/* is blocked while <root>/src/data/*
  // remains allowed).
  if (normalizedTarget === normalizedLowerProjectRoot) {
    return false;
  }
  if (normalizedTarget.startsWith(`${normalizedLowerProjectRoot}/`)) {
    const relativePath = `/${normalizedTarget.slice(
      normalizedLowerProjectRoot.length + 1
    )}`;
    return isBlockedRootRelativePath(relativePath);
  }

  // For any /@fs/ path outside the project root, block sensitive segments and
  // files defensively (Vite's server.fs.strict also blocks out-of-root access).
  if (
    normalizedTarget === '/data' ||
    normalizedTarget.endsWith('/data') ||
    normalizedTarget.includes('/data/') ||
    normalizedTarget === '/scripts' ||
    normalizedTarget.endsWith('/scripts') ||
    normalizedTarget.includes('/scripts/') ||
    normalizedTarget.endsWith('/server.ts') ||
    normalizedTarget.endsWith('/start-pod.sh') ||
    normalizedTarget.endsWith('/package.json')
  ) {
    return true;
  }

  return hasBlockedDatabaseOrSecretBasename(normalizedTarget);
}

function checkNormalizedCandidate(
  candidate: string,
  normalizedLowerProjectRoot: string
): boolean {
  if (candidate.includes('\0')) {
    return true;
  }

  const slashNormalized = candidate.replace(/\\/g, '/').replace(/\/+/g, '/');
  const posixNormalized = path.posix.normalize(
    slashNormalized.startsWith('/') ? slashNormalized : `/${slashNormalized}`
  );
  const lower = posixNormalized.toLowerCase();

  if (lower === '/@fs' || lower.startsWith('/@fs/')) {
    const fsTarget = posixNormalized.slice(4) || '/';
    return isBlockedFsTargetPath(fsTarget, normalizedLowerProjectRoot);
  }

  return isBlockedRootRelativePath(lower);
}

/**
 * Returns true if the incoming HTTP request URL targets a sensitive local path
 * that must never be served by Vite dev middleware (including URL-encoded,
 * double-encoded, backslash, traversal, case-varied, and Vite `/@fs/` variants).
 *
 * Fails closed (returns true) on malformed percent-encoding or null bytes.
 */
export function isBlockedViteRequestPath(
  rawUrl: string,
  projectRoot: string
): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return false;
  }

  const queryOrHashIdx = rawUrl.search(/[?#]/);
  const pathPart =
    queryOrHashIdx >= 0 ? rawUrl.slice(0, queryOrHashIdx) : rawUrl;

  if (pathPart.includes('\0') || /%00/i.test(pathPart)) {
    return true;
  }

  const normalizedLowerProjectRoot = stripLeadingSlashBeforeDrive(
    toPosixNormalized(path.resolve(projectRoot)).toLowerCase()
  );

  // Evaluate raw path and up to 3 iterative percent-decodings so single- and
  // multi-encoded bypass attempts are caught at every layer.
  let current = pathPart;
  for (let pass = 0; pass < 4; pass++) {
    if (checkNormalizedCandidate(current, normalizedLowerProjectRoot)) {
      return true;
    }

    if (!current.includes('%')) {
      break;
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      // Malformed percent-encoding: fail closed.
      return true;
    }

    if (decoded === current) {
      break;
    }
    current = decoded;
  }

  return false;
}

/**
 * Express guard middleware mounted immediately before `app.use(vite.middlewares)`
 * to reject sensitive paths with HTTP 403 before Vite touches the filesystem.
 */
export function createPreVitePathGuardMiddleware(
  projectRoot: string
): express.RequestHandler {
  return (req, res, next) => {
    const originalUrl = req.originalUrl || req.url || '';
    const currentUrl = req.url || '';

    if (
      isBlockedViteRequestPath(originalUrl, projectRoot) ||
      (currentUrl !== originalUrl &&
        isBlockedViteRequestPath(currentUrl, projectRoot))
    ) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(403).type('text/plain; charset=utf-8').send('Forbidden');
      return;
    }

    next();
  };
}

export class FrontendStartupGuardError extends Error {
  public readonly code:
    | 'MISSING_PRODUCTION_DIST'
    | 'VITE_DEV_BLOCKED_FOR_PROTECTED_SERVER';

  constructor(
    code:
      | 'MISSING_PRODUCTION_DIST'
      | 'VITE_DEV_BLOCKED_FOR_PROTECTED_SERVER',
    message: string
  ) {
    super(message);
    this.name = 'FrontendStartupGuardError';
    this.code = code;
  }
}

export type FrontendServingMode = 'static' | 'vite-dev';

export interface FrontendServingResolution {
  mode: FrontendServingMode;
  distDir: string;
  distIndexPath: string;
  isProduction: boolean;
}

function isTruthyFlag(value: string | undefined): boolean {
  if (!value) return false;
  const cleaned = value.trim().toLowerCase();
  return cleaned === '1' || cleaned === 'true' || cleaned === 'yes';
}

export function isProductionStartupRequested(
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv
): boolean {
  if (env.NODE_ENV?.trim().toLowerCase() === 'production') {
    return true;
  }
  return argv.includes('--production') || argv.includes('--prod');
}

/**
 * Resolves whether `server.ts` should serve built static files from `dist/` or
 * mount Vite dev middleware, failing closed whenever:
 * 1. Production mode (`NODE_ENV=production` or `--production`) is active and
 *    `dist/index.html` is missing.
 * 2. Auth is enabled (`authConfig.authEnabled`) or the bind host is non-loopback
 *    (`!authConfig.isLoopback`), `dist/index.html` is missing, and the explicit
 *    dev opt-in (`NORTHBARN_ALLOW_VITE_DEV_MIDDLEWARE=1`) is not set.
 */
export function resolveFrontendServingMode(options: {
  env?: NodeJS.ProcessEnv;
  argv?: readonly string[];
  authConfig: Pick<ApiAuthConfig, 'authEnabled' | 'host' | 'isLoopback'>;
  distDir: string;
}): FrontendServingResolution {
  const env = options.env ?? process.env;
  const argv = options.argv ?? process.argv;
  const distDir = path.resolve(options.distDir);
  const distIndexPath = path.join(distDir, 'index.html');
  const hasBuiltDist = fs.existsSync(distIndexPath);
  const isProduction = isProductionStartupRequested(env, argv);
  const allowViteDevOptIn = isTruthyFlag(env[ALLOW_VITE_DEV_MIDDLEWARE_ENV]);

  if (isProduction) {
    if (!hasBuiltDist) {
      throw new FrontendStartupGuardError(
        'MISSING_PRODUCTION_DIST',
        `Refusing to start NorthBarn Studio Hub in production mode because "${distIndexPath}" does not exist. Run "npm run build" first (or use "npm run dev" on 127.0.0.1 for local Vite development).`
      );
    }
    return {
      mode: 'static',
      distDir,
      distIndexPath,
      isProduction: true,
    };
  }

  const requiresProtectedServing =
    options.authConfig.authEnabled || !options.authConfig.isLoopback;

  if (requiresProtectedServing && !allowViteDevOptIn) {
    if (hasBuiltDist) {
      return {
        mode: 'static',
        distDir,
        distIndexPath,
        isProduction: false,
      };
    }

    const reason = !options.authConfig.isLoopback
      ? `non-loopback host "${options.authConfig.host}"`
      : 'API authentication is enabled';

    throw new FrontendStartupGuardError(
      'VITE_DEV_BLOCKED_FOR_PROTECTED_SERVER',
      `Refusing to fall back to Vite dev middleware because ${reason} and "${distIndexPath}" is missing. Run "npm run build" to serve built static assets, or explicitly set ${ALLOW_VITE_DEV_MIDDLEWARE_ENV}=1 for guarded Vite development.`
    );
  }

  return {
    mode: 'vite-dev',
    distDir,
    distIndexPath,
    isProduction: false,
  };
}
