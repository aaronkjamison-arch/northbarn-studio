import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type express from 'express';

export const SESSION_COOKIE_NAME = 'northbarn_session';
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 days
const SESSION_HMAC_CONTEXT = 'northbarn-studio-session-v1';

export class MissingApiAuthTokenError extends Error {
  public readonly host: string;

  constructor(host: string, reason?: string) {
    super(
      reason ??
        `Refusing to start NorthBarn Studio Hub on non-loopback host "${host}" without NORTHBARN_API_TOKEN. Set NORTHBARN_API_TOKEN in the environment (or bind HOST=127.0.0.1 for local desktop development).`
    );
    this.name = 'MissingApiAuthTokenError';
    this.host = host;
  }
}

export interface ApiAuthConfig {
  host: string;
  isLoopback: boolean;
  authEnabled: boolean;
  token: string;
  sessionToken: string;
}

/**
 * Returns true strictly for loopback bind addresses (localhost, 127.0.0.0/8, ::1, ::ffff:127.0.0.0/8).
 */
export function isLoopbackHost(host: string): boolean {
  const cleaned = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!cleaned) return false;
  if (cleaned === 'localhost' || cleaned === '::1') return true;

  const v4 = cleaned.startsWith('::ffff:') ? cleaned.slice(7) : cleaned;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) {
    const parts = v4.split('.').map((n) => Number(n));
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return false;
    }
    return parts[0] === 127;
  }

  return false;
}

export function resolveServerHost(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.HOST?.trim() ||
    (env.RUNPOD_POD_ID || env.K_SERVICE ? '0.0.0.0' : '127.0.0.1')
  );
}

/**
 * Constant-time string comparison using fixed-length SHA-256 digests + crypto.timingSafeEqual,
 * avoiding length-mismatch RangeErrors and timing leaks.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const aDigest = createHash('sha256').update(a, 'utf8').digest();
  const bDigest = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(aDigest, bDigest);
}

/**
 * Derives the session cookie value via HMAC-SHA256 so the raw API token is never stored in cookies.
 */
export function deriveSessionToken(apiToken: string): string {
  return createHmac('sha256', apiToken)
    .update(SESSION_HMAC_CONTEXT, 'utf8')
    .digest('hex');
}

/**
 * Resolves and validates API auth configuration.
 * Fails closed (throws MissingApiAuthTokenError) whenever HOST is non-loopback
 * or NORTHBARN_REQUIRE_AUTH is enabled and NORTHBARN_API_TOKEN is missing.
 */
export function resolveApiAuthConfig(
  env: NodeJS.ProcessEnv = process.env
): ApiAuthConfig {
  const host = resolveServerHost(env);
  const isLoopback = isLoopbackHost(host);
  const token = env.NORTHBARN_API_TOKEN?.trim() ?? '';
  const requireFlag = env.NORTHBARN_REQUIRE_AUTH?.trim().toLowerCase();
  const requireAuth = requireFlag === '1' || requireFlag === 'true';

  if ((!isLoopback || requireAuth) && !token) {
    const reason = !isLoopback
      ? `Refusing to start NorthBarn Studio Hub on non-loopback host "${host}" without NORTHBARN_API_TOKEN. Set NORTHBARN_API_TOKEN in the environment (or bind HOST=127.0.0.1 for local desktop development).`
      : 'Refusing to start NorthBarn Studio Hub because NORTHBARN_REQUIRE_AUTH is enabled without NORTHBARN_API_TOKEN.';
    throw new MissingApiAuthTokenError(host, reason);
  }

  const authEnabled = token.length > 0;
  return {
    host,
    isLoopback,
    authEnabled,
    token,
    sessionToken: authEnabled ? deriveSessionToken(token) : '',
  };
}

export function parseCookieHeader(
  cookieHeader: string | undefined
): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function extractBearerToken(
  authHeader: string | undefined
): string | null {
  if (!authHeader) return null;
  const match = /^\s*Bearer\s+(.+?)\s*$/i.exec(authHeader);
  return match && match[1] ? match[1] : null;
}

export function isRequestAuthenticated(
  req: { headers: { authorization?: string; cookie?: string } },
  config: ApiAuthConfig
): boolean {
  if (!config.authEnabled) return true;

  const bearer = extractBearerToken(req.headers.authorization);
  if (bearer && constantTimeEqual(bearer, config.token)) {
    return true;
  }

  const cookies = parseCookieHeader(req.headers.cookie);
  const sessionCookie = cookies[SESSION_COOKIE_NAME];
  if (sessionCookie && constantTimeEqual(sessionCookie, config.sessionToken)) {
    return true;
  }

  return false;
}

export function buildSessionCookieHeader(
  value: string,
  options: { secure: boolean; maxAgeSec: number }
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSec))}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function isSecureRequest(req: express.Request): boolean {
  if (req.secure) return true;
  const forwardedProto = req.get('x-forwarded-proto');
  if (!forwardedProto) return false;
  const first = forwardedProto.split(',')[0]?.trim().toLowerCase();
  return first === 'https';
}

function isPublicAuthRoute(method: string, reqPath: string): boolean {
  const normalizedPath = reqPath.replace(/\/+$/, '').toLowerCase();
  const upperMethod = method.toUpperCase();
  if (upperMethod === 'GET' && normalizedPath === '/auth/status') return true;
  if (upperMethod === 'POST' && normalizedPath === '/auth/login') return true;
  if (upperMethod === 'POST' && normalizedPath === '/auth/logout') return true;
  return false;
}

/**
 * Express middleware mounted on `/api` before all `/api/*` route handlers.
 */
export function createApiAuthMiddleware(
  config: ApiAuthConfig
): express.RequestHandler {
  return (req, res, next) => {
    if (!config.authEnabled || isPublicAuthRoute(req.method, req.path)) {
      next();
      return;
    }

    if (isRequestAuthenticated(req, config)) {
      next();
      return;
    }

    res.setHeader('WWW-Authenticate', 'Bearer realm="NorthBarn Studio"');
    res.status(401).json({
      error:
        'Authentication required. Provide an Authorization: Bearer token or sign in via POST /api/auth/login.',
    });
  };
}

/**
 * Registers `/api/auth/status`, `/api/auth/login`, and `/api/auth/logout`.
 */
export function registerApiAuthRoutes(
  app: express.Express,
  config: ApiAuthConfig
): void {
  app.get('/api/auth/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      authEnabled: config.authEnabled,
      authenticated: isRequestAuthenticated(req, config),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!config.authEnabled) {
      res.json({ ok: true, authEnabled: false, authenticated: true });
      return;
    }

    const providedToken =
      typeof req.body?.token === 'string' ? req.body.token.trim() : '';

    if (!providedToken || !constantTimeEqual(providedToken, config.token)) {
      res.status(401).json({ error: 'Invalid access token.' });
      return;
    }

    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(config.sessionToken, {
        secure: isSecureRequest(req),
        maxAgeSec: SESSION_MAX_AGE_SEC,
      })
    );
    res.json({ ok: true, authEnabled: true, authenticated: true });
  });

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader('', {
        secure: isSecureRequest(req),
        maxAgeSec: 0,
      })
    );
    res.json({
      ok: true,
      authEnabled: config.authEnabled,
      authenticated: !config.authEnabled,
    });
  });
}
