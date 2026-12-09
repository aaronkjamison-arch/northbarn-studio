import type express from 'express';

export interface ParsedHostHeader {
  hostname: string;
  port: string | null;
}

export interface AllowedHostEntry {
  hostname: string;
  /** When non-null, requires an exact port match. When null, allows omitted port, 80, 443, or active port. */
  port: string | null;
}

export interface ApiHostOriginConfig {
  port: number;
  allowedHosts: AllowedHostEntry[];
  allowCloudRunSuffix: boolean;
}

export interface HostOriginValidationResult {
  ok: boolean;
  status?: 403;
  error?: string;
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const LOOPBACK_HOSTNAMES = ['127.0.0.1', 'localhost', '[::1]'] as const;
const RUNPOD_POD_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const CLOUD_RUN_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.run\.app$/;

function isValidPortString(port: string): boolean {
  if (!/^\d{1,5}$/.test(port)) return false;
  const num = Number(port);
  return Number.isInteger(num) && num >= 1 && num <= 65535;
}

/**
 * Strictly parses an HTTP Host header value into normalized lowercase hostname + optional port.
 * Rejects empty values, whitespace, path/userinfo characters, wildcards, and invalid ports.
 */
export function parseHostHeader(raw: string | undefined): ParsedHostHeader | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/[\s/?#@\\,*]/.test(trimmed)) return null;

  if (trimmed.startsWith('[')) {
    const match = /^\[([0-9a-fA-F:]+)\](?::(\d{1,5}))?$/.exec(trimmed);
    if (!match) return null;
    const ip = match[1].toLowerCase();
    const port = match[2] ?? null;
    if (port !== null && !isValidPortString(port)) return null;
    return { hostname: `[${ip}]`, port };
  }

  const match = /^([a-zA-Z0-9.-]+)(?::(\d{1,5}))?$/.exec(trimmed);
  if (!match) return null;
  const hostname = match[1].toLowerCase();
  const port = match[2] ?? null;
  if (!hostname || hostname.startsWith('.') || hostname.endsWith('.') || hostname.includes('..')) {
    return null;
  }
  if (port !== null && !isValidPortString(port)) return null;
  return { hostname, port };
}

function parseAllowlistEntry(rawEntry: string): AllowedHostEntry | null {
  const trimmed = rawEntry.trim();
  if (!trimmed || trimmed === '*') return null;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      return parseHostHeader(url.host);
    } catch {
      return null;
    }
  }

  return parseHostHeader(trimmed);
}

function addAllowedHost(
  entries: AllowedHostEntry[],
  seen: Set<string>,
  entry: AllowedHostEntry
): void {
  const key = `${entry.hostname}|${entry.port ?? ''}`;
  if (seen.has(key)) return;
  seen.add(key);
  entries.push(entry);
}

/**
 * Resolves the explicit Host allowlist for `/api/*` requests.
 * Always allows local loopback hosts (`127.0.0.1`, `localhost`, `[::1]`) on the active port,
 * plus any comma-separated entries in `NORTHBARN_ALLOWED_HOSTS`, RunPod proxy host when
 * `RUNPOD_POD_ID` is set, and Cloud Run proxy hosts when `K_SERVICE` is set.
 */
export function resolveApiHostOriginConfig(
  env: NodeJS.ProcessEnv = process.env,
  port = Number(env.PORT) || 3000
): ApiHostOriginConfig {
  const normalizedPort =
    Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 3000;
  const portStr = String(normalizedPort);
  const allowedHosts: AllowedHostEntry[] = [];
  const seen = new Set<string>();

  for (const host of LOOPBACK_HOSTNAMES) {
    addAllowedHost(allowedHosts, seen, { hostname: host, port: portStr });
    if (normalizedPort === 80 || normalizedPort === 443) {
      addAllowedHost(allowedHosts, seen, { hostname: host, port: null });
    }
  }

  const rawAllowedHosts = env.NORTHBARN_ALLOWED_HOSTS ?? '';
  for (const part of rawAllowedHosts.split(',')) {
    const parsed = parseAllowlistEntry(part);
    if (parsed) {
      addAllowedHost(allowedHosts, seen, parsed);
    }
  }

  const podId = env.RUNPOD_POD_ID?.trim();
  if (podId && RUNPOD_POD_ID_RE.test(podId)) {
    addAllowedHost(allowedHosts, seen, {
      hostname: `${podId.toLowerCase()}-${portStr}.proxy.runpod.net`,
      port: null,
    });
  }

  const isCloudRun = Boolean(env.K_SERVICE?.trim());
  if (isCloudRun) {
    const appUrl = env.APP_URL?.trim();
    if (appUrl && /^https?:\/\//i.test(appUrl)) {
      const parsedAppHost = parseAllowlistEntry(appUrl);
      if (parsedAppHost) {
        addAllowedHost(allowedHosts, seen, parsedAppHost);
      }
    }
  }

  return {
    port: normalizedPort,
    allowedHosts,
    allowCloudRunSuffix: isCloudRun,
  };
}

function isPortAllowedForBareHostname(
  reqPort: string | null,
  activePort: number
): boolean {
  if (reqPort === null) return true;
  return reqPort === '80' || reqPort === '443' || reqPort === String(activePort);
}

export function isHostAllowed(
  parsedHost: ParsedHostHeader,
  config: ApiHostOriginConfig
): boolean {
  for (const allowed of config.allowedHosts) {
    if (allowed.hostname !== parsedHost.hostname) continue;
    if (allowed.port !== null) {
      if (parsedHost.port === allowed.port) return true;
    } else if (isPortAllowedForBareHostname(parsedHost.port, config.port)) {
      return true;
    }
  }

  if (
    config.allowCloudRunSuffix &&
    CLOUD_RUN_HOST_RE.test(parsedHost.hostname) &&
    isPortAllowedForBareHostname(parsedHost.port, config.port)
  ) {
    return true;
  }

  return false;
}

function readSingleHeader(
  value: string | string[] | undefined
): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.length === 1 ? value[0] : value.join(', ');
  }
  return undefined;
}

function resolveRequestScheme(req: {
  secure?: boolean;
  headers: Record<string, string | string[] | undefined>;
}): 'http' | 'https' {
  if (req.secure) return 'https';
  const forwardedProto = readSingleHeader(req.headers['x-forwarded-proto']);
  if (forwardedProto) {
    const first = forwardedProto.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return 'https';
    if (first === 'http') return 'http';
  }
  return 'http';
}

function buildCanonicalOrigin(
  scheme: 'http' | 'https',
  parsedHost: ParsedHostHeader
): string | null {
  const hostPart = parsedHost.port
    ? `${parsedHost.hostname}:${parsedHost.port}`
    : parsedHost.hostname;
  try {
    return new URL(`${scheme}://${hostPart}`).origin;
  } catch {
    return null;
  }
}

function parseHttpOrigin(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.origin || url.origin === 'null') return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Validates `Host`, `Origin`, `Sec-Fetch-Site`, and `Referer` on `/api/*` requests.
 * Preserves non-browser local CLI/test clients that send an allowed `Host` and omit
 * browser `Origin` / `Sec-Fetch-Site` / `Referer` headers.
 */
export function validateApiRequestHostAndOrigin(
  req: {
    method: string;
    secure?: boolean;
    headers: Record<string, string | string[] | undefined>;
  },
  config: ApiHostOriginConfig
): HostOriginValidationResult {
  const rawHost = readSingleHeader(req.headers.host);
  const parsedHost = parseHostHeader(rawHost);
  if (!parsedHost || !isHostAllowed(parsedHost, config)) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: disallowed Host header.',
    };
  }

  const scheme = resolveRequestScheme(req);
  const expectedOrigin = buildCanonicalOrigin(scheme, parsedHost);
  if (!expectedOrigin) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: invalid request host origin.',
    };
  }

  const rawOrigin = readSingleHeader(req.headers.origin);
  const hasOrigin = rawOrigin !== undefined && rawOrigin.trim().length > 0;
  if (rawOrigin !== undefined) {
    const parsedOrigin = parseHttpOrigin(rawOrigin);
    if (!parsedOrigin || parsedOrigin !== expectedOrigin) {
      return {
        ok: false,
        status: 403,
        error: 'Forbidden: cross-origin request rejected.',
      };
    }
  }

  const method = req.method.toUpperCase();
  if (STATE_CHANGING_METHODS.has(method)) {
    const rawSecFetchSite = readSingleHeader(req.headers['sec-fetch-site']);
    if (rawSecFetchSite !== undefined) {
      const normalizedSecFetchSite = rawSecFetchSite.trim().toLowerCase();
      if (normalizedSecFetchSite === 'cross-site') {
        return {
          ok: false,
          status: 403,
          error: 'Forbidden: cross-site state-changing request rejected.',
        };
      }
    }

    if (!hasOrigin) {
      const rawReferer = readSingleHeader(req.headers.referer);
      if (rawReferer !== undefined && rawReferer.trim().length > 0) {
        const parsedRefererOrigin = parseHttpOrigin(rawReferer);
        if (!parsedRefererOrigin || parsedRefererOrigin !== expectedOrigin) {
          return {
            ok: false,
            status: 403,
            error: 'Forbidden: cross-origin Referer on state-changing request rejected.',
          };
        }
      }
    }
  }

  return { ok: true };
}

/**
 * Express middleware mounted on `/api` before all `/api/*` routes.
 * Never sets wildcard CORS headers.
 */
export function createApiHostOriginMiddleware(
  config: ApiHostOriginConfig
): express.RequestHandler {
  return (req, res, next) => {
    const result = validateApiRequestHostAndOrigin(req, config);
    if (!result.ok) {
      res.status(result.status ?? 403).json({
        error: result.error ?? 'Forbidden: Host or Origin validation failed.',
      });
      return;
    }
    next();
  };
}
