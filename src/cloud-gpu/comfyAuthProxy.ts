import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { constantTimeEqual, extractBearerToken } from '../hub/apiAuth';

export const DEFAULT_COMFY_PROXY_HOST = '0.0.0.0';
export const DEFAULT_COMFY_PROXY_PORT = 8188;
export const DEFAULT_COMFY_UPSTREAM_HOST = '127.0.0.1';
export const DEFAULT_COMFY_UPSTREAM_PORT = 8189;

export class MissingComfyProxyTokenError extends Error {
  constructor() {
    super(
      'Refusing to start ComfyUI Bearer-token reverse proxy without CLOUD_GPU_AUTH_TOKEN or NORTHBARN_API_TOKEN.'
    );
    this.name = 'MissingComfyProxyTokenError';
  }
}

export interface ComfyProxyConfig {
  listenHost: string;
  listenPort: number;
  upstreamHost: string;
  upstreamPort: number;
  token: string;
  tokenSource: 'CLOUD_GPU_AUTH_TOKEN' | 'NORTHBARN_API_TOKEN';
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw || !raw.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    return fallback;
  }
  return parsed;
}

/**
 * Resolves proxy configuration from environment variables.
 * Uses CLOUD_GPU_AUTH_TOKEN if set, falling back to NORTHBARN_API_TOKEN.
 * Fails closed (throws MissingComfyProxyTokenError) if neither is configured.
 */
export function resolveComfyProxyConfig(
  env: NodeJS.ProcessEnv = process.env
): ComfyProxyConfig {
  const cloudGpuToken = env.CLOUD_GPU_AUTH_TOKEN?.trim() ?? '';
  const northbarnToken = env.NORTHBARN_API_TOKEN?.trim() ?? '';

  if (cloudGpuToken) {
    return {
      listenHost: env.COMFY_PROXY_HOST?.trim() || DEFAULT_COMFY_PROXY_HOST,
      listenPort: parsePort(env.COMFY_PROXY_PORT, DEFAULT_COMFY_PROXY_PORT),
      upstreamHost:
        env.COMFY_UPSTREAM_HOST?.trim() || DEFAULT_COMFY_UPSTREAM_HOST,
      upstreamPort: parsePort(
        env.COMFY_UPSTREAM_PORT,
        DEFAULT_COMFY_UPSTREAM_PORT
      ),
      token: cloudGpuToken,
      tokenSource: 'CLOUD_GPU_AUTH_TOKEN',
    };
  }

  if (northbarnToken) {
    return {
      listenHost: env.COMFY_PROXY_HOST?.trim() || DEFAULT_COMFY_PROXY_HOST,
      listenPort: parsePort(env.COMFY_PROXY_PORT, DEFAULT_COMFY_PROXY_PORT),
      upstreamHost:
        env.COMFY_UPSTREAM_HOST?.trim() || DEFAULT_COMFY_UPSTREAM_HOST,
      upstreamPort: parsePort(
        env.COMFY_UPSTREAM_PORT,
        DEFAULT_COMFY_UPSTREAM_PORT
      ),
      token: northbarnToken,
      tokenSource: 'NORTHBARN_API_TOKEN',
    };
  }

  throw new MissingComfyProxyTokenError();
}

export interface CreateComfyAuthProxyOptions {
  token: string;
  upstreamHost?: string;
  upstreamPort?: number;
}

/**
 * Creates a streaming node:http reverse proxy that validates
 * `Authorization: Bearer <token>` in constant time (crypto.timingSafeEqual)
 * and pipes raw request/response streams directly without body buffering.
 */
export function createComfyAuthProxyServer(
  options: CreateComfyAuthProxyOptions
): http.Server {
  const expectedToken = options.token.trim();
  if (!expectedToken) {
    throw new MissingComfyProxyTokenError();
  }

  const upstreamHost = options.upstreamHost || DEFAULT_COMFY_UPSTREAM_HOST;
  const upstreamPort = options.upstreamPort ?? DEFAULT_COMFY_UPSTREAM_PORT;

  return http.createServer((req, res) => {
    const bearer = extractBearerToken(req.headers.authorization);
    if (!bearer || !constantTimeEqual(bearer, expectedToken)) {
      // Drain incoming body stream so client sockets do not stall
      req.resume();
      res.writeHead(401, {
        'Content-Type': 'application/json',
        'WWW-Authenticate': 'Bearer realm="NorthBarn ComfyUI Proxy"',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          error:
            'Authentication required. Provide a valid Authorization: Bearer token.',
        })
      );
      return;
    }

    const forwardHeaders: http.OutgoingHttpHeaders = { ...req.headers };
    delete forwardHeaders.authorization;
    forwardHeaders.host = `${upstreamHost}:${upstreamPort}`;

    const proxyReq = http.request(
      {
        hostname: upstreamHost,
        port: upstreamPort,
        path: req.url || '/',
        method: req.method || 'GET',
        headers: forwardHeaders,
      },
      (proxyRes) => {
        proxyRes.on('error', () => {
          res.destroy();
        });
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: 'Upstream ComfyUI service is unavailable.',
          })
        );
      } else {
        res.destroy();
      }
    });

    req.on('aborted', () => {
      proxyReq.destroy();
    });

    res.on('close', () => {
      if (!res.writableEnded) {
        proxyReq.destroy();
      }
    });

    req.pipe(proxyReq);
  });
}

export async function startComfyAuthProxy(
  env: NodeJS.ProcessEnv = process.env
): Promise<{ server: http.Server; config: ComfyProxyConfig }> {
  const config = resolveComfyProxyConfig(env);
  const server = createComfyAuthProxyServer({
    token: config.token,
    upstreamHost: config.upstreamHost,
    upstreamPort: config.upstreamPort,
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.listenPort, config.listenHost, () => {
      server.off('error', reject);
      resolve();
    });
  });

  return { server, config };
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  startComfyAuthProxy(process.env)
    .then(({ config }) => {
      console.log(
        `ComfyUI Bearer-token proxy listening on http://${config.listenHost}:${config.listenPort} -> http://${config.upstreamHost}:${config.upstreamPort} (token source: ${config.tokenSource})`
      );
    })
    .catch((err: unknown) => {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to start ComfyUI Bearer-token proxy.';
      console.error(`[ComfyUI Auth Proxy] ${msg}`);
      process.exit(1);
    });
}
