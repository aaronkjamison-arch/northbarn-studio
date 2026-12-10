/**
 * DNS-pinned HTTP/HTTPS client for outbound Cloud GPU proxy requests.
 *
 * Uses Node.js built-in node:dns/promises, node:http, and node:https (zero external
 * dependencies) to prevent DNS rebinding while preserving HTTPS SNI, TLS certificate
 * verification, redirect blocking, and bounded per-request socket/timer cleanup.
 */

import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import {
  isPrivateOrReservedIp,
  validateCloudGpuEndpoint,
} from './cloudGpuBridge';
import { parseStrictContentLength } from './artifactDownload';

export class PinnedCloudGpuResponseTooLargeError extends Error {
  readonly maxResponseBytes: number;
  readonly source: 'content-length' | 'stream';

  constructor(maxResponseBytes: number, source: 'content-length' | 'stream') {
    super(`Cloud GPU response exceeded ${maxResponseBytes} byte limit.`);
    this.name = 'PinnedCloudGpuResponseTooLargeError';
    this.maxResponseBytes = maxResponseBytes;
    this.source = source;
  }
}

export interface PinnedIpAddress {
  address: string;
  family: 4 | 6;
}

export interface ResolvedCloudGpuTarget {
  normalizedOrigin: string;
  hostname: string;
  pinnedIp: PinnedIpAddress;
  isTrustedLoopbackComfy: boolean;
}

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true }
) => Promise<Array<{ address: string; family: number }>>;

export const CLOUD_GPU_DNS_CACHE_TTL_MS = 30_000;
const MAX_DNS_CACHE_ENTRIES = 64;

interface CachedDnsEntry {
  records: Array<{ address: string; family: number }>;
  expiresAt: number;
}

const defaultDnsLookupAll: DnsLookupAllFn = (hostname, options) =>
  dns.lookup(hostname, options);

let dnsCacheByLookup = new WeakMap<
  DnsLookupAllFn,
  Map<string, CachedDnsEntry>
>();

export function clearCloudGpuDnsCache(): void {
  dnsCacheByLookup = new WeakMap<DnsLookupAllFn, Map<string, CachedDnsEntry>>();
}

function getDnsCacheForLookup(
  lookupAll: DnsLookupAllFn
): Map<string, CachedDnsEntry> {
  let cache = dnsCacheByLookup.get(lookupAll);
  if (!cache) {
    cache = new Map<string, CachedDnsEntry>();
    dnsCacheByLookup.set(lookupAll, cache);
  }
  return cache;
}

function validateAndPickPinnedIp(
  hostname: string,
  records: Array<{ address: string; family: number }>
): PinnedIpAddress {
  if (!records.length) {
    throw new Error(`Could not resolve Cloud GPU host ${hostname}.`);
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(
        'Resolved Cloud GPU address is in a blocked private or local network.'
      );
    }
  }

  // Prefer validated IPv4 record on dual-stack hosts for broad container/Windows egress compatibility
  const preferred =
    records.find((rec) => rec.family === 4) ??
    records.find((rec) => rec.family === 6);

  if (!preferred || (preferred.family !== 4 && preferred.family !== 6)) {
    throw new Error(
      `Resolved Cloud GPU host ${hostname} returned an unsupported address family.`
    );
  }

  return {
    address: preferred.address,
    family: preferred.family,
  };
}

export interface ResolveCloudGpuOriginOptions {
  now?: () => number;
  ttlMs?: number;
}

export async function resolveSafeCloudGpuOriginWithLookup(
  rawUrl: unknown,
  configuredEnvUrl: string | undefined,
  lookupAll: DnsLookupAllFn = defaultDnsLookupAll,
  options: ResolveCloudGpuOriginOptions = {}
): Promise<ResolvedCloudGpuTarget> {
  const input = typeof rawUrl === 'string' ? rawUrl : '';
  const check = validateCloudGpuEndpoint(input, configuredEnvUrl);
  if (!check.ok || !check.normalizedOrigin || !check.hostname) {
    throw new Error(check.error || 'Invalid Cloud GPU endpoint URL.');
  }

  if (check.isTrustedLoopbackComfy) {
    return {
      normalizedOrigin: check.normalizedOrigin,
      hostname: '127.0.0.1',
      pinnedIp: { address: '127.0.0.1', family: 4 },
      isTrustedLoopbackComfy: true,
    };
  }

  const nowFn = options.now ?? Date.now;
  const ttlMs = Math.max(0, options.ttlMs ?? CLOUD_GPU_DNS_CACHE_TTL_MS);
  const cacheKey = check.hostname.trim().toLowerCase().replace(/\.+$/, '');
  const cache = getDnsCacheForLookup(lookupAll);
  const now = nowFn();

  const cached = cache.get(cacheKey);
  if (cached) {
    if (cached.expiresAt > now) {
      try {
        const pinnedIp = validateAndPickPinnedIp(check.hostname, cached.records);
        return {
          normalizedOrigin: check.normalizedOrigin,
          hostname: check.hostname,
          pinnedIp,
          isTrustedLoopbackComfy: false,
        };
      } catch (err) {
        cache.delete(cacheKey);
        throw err;
      }
    }
    cache.delete(cacheKey);
  }

  const records = await lookupAll(check.hostname, { all: true });
  const pinnedIp = validateAndPickPinnedIp(check.hostname, records);

  if (ttlMs > 0) {
    // Evict expired entries and cap cache size before inserting
    for (const [k, entry] of cache.entries()) {
      if (entry.expiresAt <= now) {
        cache.delete(k);
      }
    }
    while (cache.size >= MAX_DNS_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
    cache.set(cacheKey, {
      records: records.map((rec) => ({
        address: rec.address,
        family: rec.family,
      })),
      expiresAt: now + ttlMs,
    });
  }

  return {
    normalizedOrigin: check.normalizedOrigin,
    hostname: check.hostname,
    pinnedIp,
    isTrustedLoopbackComfy: false,
  };
}

/**
 * Returns a net.LookupFunction that always resolves exclusively to the validated
 * pinned IP address without querying system DNS again (blocking DNS rebinding).
 */
export function createPinnedLookup(
  expectedHostname: string,
  pinnedIp: PinnedIpAddress
): net.LookupFunction {
  const normalizedExpected = expectedHostname.trim().toLowerCase().replace(/\.+$/, '');
  return (hostname, options, callback) => {
    const normalizedActual = hostname.trim().toLowerCase().replace(/\.+$/, '');
    if (normalizedActual !== normalizedExpected) {
      callback(
        new Error(
          `Pinned DNS lookup rejected unexpected hostname "${hostname}".`
        ),
        '',
        4
      );
      return;
    }

    if (options && typeof options === 'object' && options.all) {
      const cb = callback as unknown as (
        err: NodeJS.ErrnoException | null,
        addresses: Array<{ address: string; family: number }>
      ) => void;
      cb(null, [{ address: pinnedIp.address, family: pinnedIp.family }]);
      return;
    }

    callback(null, pinnedIp.address, pinnedIp.family);
  };
}

export interface PinnedCloudGpuFetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string | Buffer | FormData;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export interface PinnedCloudGpuResponse {
  ok: boolean;
  status: number;
  headers: Headers;
  json: <T = unknown>() => Promise<T>;
  text: () => Promise<string>;
  buffer: () => Promise<Buffer>;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export interface PinnedCloudGpuStreamResponse {
  ok: boolean;
  status: number;
  headers: Headers;
  declaredLength: number | null;
  stream: http.IncomingMessage;
  abort: (reason?: Error) => void;
  cleanup: () => void;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RESPONSE_BYTES = 128 * 1024 * 1024;
const MAX_POOLED_AGENTS = 16;
const AGENT_IDLE_EVICT_MS = 60_000;
const AGENT_SWEEP_INTERVAL_MS = 30_000;

interface PooledAgentEntry {
  key: string;
  agent: http.Agent | https.Agent;
  inFlightCount: number;
  lastUsedAt: number;
}

const pooledAgents = new Map<string, PooledAgentEntry>();
let agentSweepTimer: ReturnType<typeof setInterval> | null = null;

function stopAgentSweepTimerIfEmpty(): void {
  if (pooledAgents.size === 0 && agentSweepTimer !== null) {
    clearInterval(agentSweepTimer);
    agentSweepTimer = null;
  }
}

export function evictIdlePinnedCloudGpuAgents(
  now = Date.now(),
  idleTtlMs = AGENT_IDLE_EVICT_MS
): number {
  let evicted = 0;
  for (const [key, entry] of pooledAgents.entries()) {
    if (entry.inFlightCount === 0 && now - entry.lastUsedAt >= idleTtlMs) {
      entry.agent.destroy();
      pooledAgents.delete(key);
      evicted += 1;
    }
  }
  stopAgentSweepTimerIfEmpty();
  return evicted;
}

function ensureAgentSweepTimer(): void {
  if (agentSweepTimer !== null) return;
  agentSweepTimer = setInterval(() => {
    evictIdlePinnedCloudGpuAgents();
  }, AGENT_SWEEP_INTERVAL_MS);
  agentSweepTimer.unref?.();
}

export function destroyPooledCloudGpuAgents(): void {
  for (const entry of pooledAgents.values()) {
    entry.agent.destroy();
  }
  pooledAgents.clear();
  stopAgentSweepTimerIfEmpty();
}

export function getPinnedCloudGpuAgentPoolSize(): number {
  return pooledAgents.size;
}

function acquirePinnedAgent(
  poolKey: string,
  isHttps: boolean,
  pooled: boolean
): { agent: http.Agent | https.Agent; release: () => void } {
  if (!pooled) {
    const oneShot = isHttps
      ? new https.Agent({ keepAlive: false, maxSockets: 1 })
      : new http.Agent({ keepAlive: false, maxSockets: 1 });
    return {
      agent: oneShot,
      release: () => {
        oneShot.destroy();
      },
    };
  }

  const now = Date.now();
  evictIdlePinnedCloudGpuAgents(now);

  const existing = pooledAgents.get(poolKey);
  if (existing) {
    existing.inFlightCount += 1;
    existing.lastUsedAt = now;
    // Refresh LRU order
    pooledAgents.delete(poolKey);
    pooledAgents.set(poolKey, existing);
    return {
      agent: existing.agent,
      release: () => {
        existing.inFlightCount = Math.max(0, existing.inFlightCount - 1);
        existing.lastUsedAt = Date.now();
      },
    };
  }

  // Enforce bounded pool size by evicting the oldest idle agent
  if (pooledAgents.size >= MAX_POOLED_AGENTS) {
    let evictedIdle = false;
    for (const [key, entry] of pooledAgents.entries()) {
      if (entry.inFlightCount === 0) {
        entry.agent.destroy();
        pooledAgents.delete(key);
        evictedIdle = true;
        break;
      }
    }
    if (!evictedIdle) {
      // All pooled slots are actively in-flight; fall back to a one-shot agent
      const fallback = isHttps
        ? new https.Agent({ keepAlive: false, maxSockets: 1 })
        : new http.Agent({ keepAlive: false, maxSockets: 1 });
      return {
        agent: fallback,
        release: () => {
          fallback.destroy();
        },
      };
    }
  }

  const agentOptions: http.AgentOptions = {
    keepAlive: true,
    keepAliveMsecs: 15_000,
    maxSockets: 6,
    maxFreeSockets: 2,
    scheduling: 'lifo',
  };
  const created = isHttps
    ? new https.Agent(agentOptions)
    : new http.Agent(agentOptions);
  const entry: PooledAgentEntry = {
    key: poolKey,
    agent: created,
    inFlightCount: 1,
    lastUsedAt: now,
  };
  pooledAgents.set(poolKey, entry);
  ensureAgentSweepTimer();

  return {
    agent: created,
    release: () => {
      entry.inFlightCount = Math.max(0, entry.inFlightCount - 1);
      entry.lastUsedAt = Date.now();
    },
  };
}

interface PreparedPinnedCloudGpuRequest {
  isHttps: boolean;
  timeoutMs: number;
  maxResponseBytes: number;
  bodyBuffer: Buffer | null;
  releaseAgent: () => void;
  reqOptions: https.RequestOptions;
}

async function preparePinnedCloudGpuRequest(
  target: ResolvedCloudGpuTarget,
  pathAndQuery: string,
  options: PinnedCloudGpuFetchOptions = {},
  pooled = false
): Promise<PreparedPinnedCloudGpuRequest> {
  const url = new URL(pathAndQuery, target.normalizedOrigin);
  if (url.origin !== target.normalizedOrigin) {
    throw new Error('Outbound Cloud GPU request path attempted to change origin.');
  }

  const isHttps = url.protocol === 'https:';
  if (!isHttps && !target.isTrustedLoopbackComfy) {
    throw new Error('Non-HTTPS Cloud GPU requests are only permitted for trusted same-pod loopback.');
  }

  const method = options.method ?? 'GET';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const headers: Record<string, string> = { ...(options.headers ?? {}) };

  let bodyBuffer: Buffer | null = null;
  if (typeof options.body === 'string') {
    bodyBuffer = Buffer.from(options.body, 'utf8');
  } else if (Buffer.isBuffer(options.body)) {
    bodyBuffer = options.body;
  } else if (typeof FormData !== 'undefined' && options.body instanceof FormData) {
    const encoded = new Response(options.body);
    const contentType = encoded.headers.get('content-type');
    if (contentType) {
      headers['Content-Type'] = contentType;
    }
    bodyBuffer = Buffer.from(await encoded.arrayBuffer());
  }

  if (bodyBuffer !== null) {
    headers['Content-Length'] = String(bodyBuffer.byteLength);
  }

  const pinnedLookup = createPinnedLookup(target.hostname, target.pinnedIp);
  const poolKey = `${url.protocol}|${target.normalizedOrigin}|${target.pinnedIp.family}|${target.pinnedIp.address}`;
  const { agent, release: releaseAgent } = acquirePinnedAgent(
    poolKey,
    isHttps,
    pooled
  );

  const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
  const reqOptions: https.RequestOptions = {
    protocol: url.protocol,
    hostname: url.hostname,
    port,
    path: `${url.pathname}${url.search}`,
    method,
    headers,
    agent,
    lookup: pinnedLookup,
    ...(isHttps
      ? {
          servername: target.hostname,
          rejectUnauthorized: true,
        }
      : {}),
  };

  return {
    isHttps,
    timeoutMs,
    maxResponseBytes,
    bodyBuffer,
    releaseAgent,
    reqOptions,
  };
}

async function openPinnedCloudGpuStreamInternal(
  target: ResolvedCloudGpuTarget,
  pathAndQuery: string,
  options: PinnedCloudGpuFetchOptions = {},
  pooled = false
): Promise<PinnedCloudGpuStreamResponse> {
  const {
    isHttps,
    timeoutMs,
    maxResponseBytes,
    bodyBuffer,
    releaseAgent,
    reqOptions,
  } = await preparePinnedCloudGpuRequest(target, pathAndQuery, options, pooled);

  return await new Promise<PinnedCloudGpuStreamResponse>((resolve, reject) => {
    let settled = false;
    let cleanedUp = false;
    let activeRes: http.IncomingMessage | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clearRequestTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      clearRequestTimer();
      releaseAgent();
    };

    const destroyUpstream = (reason?: Error) => {
      if (activeRes && !activeRes.destroyed) {
        if (reason && activeRes.listenerCount('error') > 0) {
          activeRes.destroy(reason);
        } else {
          activeRes.destroy();
        }
      }
      if (!req.destroyed) {
        req.destroy();
      }
    };

    const abort = (reason?: Error) => {
      destroyUpstream(reason);
      cleanup();
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const req = isHttps
      ? https.request(reqOptions)
      : http.request(reqOptions);

    timer = setTimeout(() => {
      const timeoutErr = new Error(
        `Cloud GPU request timed out after ${timeoutMs}ms.`
      );
      if (!settled) {
        req.destroy(timeoutErr);
        fail(timeoutErr);
        return;
      }
      destroyUpstream(timeoutErr);
      cleanup();
    }, timeoutMs);

    req.on('error', (err) => {
      const normalized = err instanceof Error ? err : new Error(String(err));
      if (!settled) {
        fail(normalized);
        return;
      }
      destroyUpstream(normalized);
      cleanup();
    });

    req.on('response', (res) => {
      activeRes = res;
      const status = res.statusCode ?? 0;

      // Mirror fetch(..., { redirect: 'error' }) — never follow redirects on Cloud GPU proxy calls
      if (status >= 300 && status < 400) {
        res.destroy();
        req.destroy();
        fail(
          new Error(
            `Redirect responses (HTTP ${status}) are blocked for Cloud GPU requests.`
          )
        );
        return;
      }

      const responseHeaders = new Headers();
      for (const [key, val] of Object.entries(res.headers)) {
        if (typeof val === 'string') {
          responseHeaders.set(key, val);
        } else if (Array.isArray(val)) {
          for (const item of val) {
            responseHeaders.append(key, item);
          }
        }
      }

      const declaredLength = parseStrictContentLength(
        responseHeaders.get('content-length')
      );
      if (declaredLength !== null && declaredLength > maxResponseBytes) {
        res.destroy();
        req.destroy();
        fail(
          new PinnedCloudGpuResponseTooLargeError(
            maxResponseBytes,
            'content-length'
          )
        );
        return;
      }

      res.once('close', cleanup);

      settled = true;
      resolve({
        ok: status >= 200 && status < 300,
        status,
        headers: responseHeaders,
        declaredLength,
        stream: res,
        abort,
        cleanup,
      });
    });

    if (bodyBuffer !== null) {
      req.end(bodyBuffer);
    } else {
      req.end();
    }
  });
}

export async function openPinnedCloudGpuStream(
  target: ResolvedCloudGpuTarget,
  pathAndQuery: string,
  options: PinnedCloudGpuFetchOptions = {}
): Promise<PinnedCloudGpuStreamResponse> {
  return openPinnedCloudGpuStreamInternal(target, pathAndQuery, options, false);
}

export async function fetchPinnedCloudGpu(
  target: ResolvedCloudGpuTarget,
  pathAndQuery: string,
  options: PinnedCloudGpuFetchOptions = {}
): Promise<PinnedCloudGpuResponse> {
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const streamRes = await openPinnedCloudGpuStreamInternal(
    target,
    pathAndQuery,
    options,
    true
  );

  return await new Promise<PinnedCloudGpuResponse>((resolve, reject) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      streamRes.cleanup();
      reject(err);
    };

    const finish = (response: PinnedCloudGpuResponse) => {
      if (settled) return;
      settled = true;
      streamRes.cleanup();
      resolve(response);
    };

    streamRes.stream.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxResponseBytes) {
        streamRes.abort();
        fail(
          new PinnedCloudGpuResponseTooLargeError(maxResponseBytes, 'stream')
        );
        return;
      }
      chunks.push(buf);
    });

    streamRes.stream.on('error', (err) => {
      fail(err instanceof Error ? err : new Error(String(err)));
    });

    streamRes.stream.on('end', () => {
      if (settled) return;
      const payload = Buffer.concat(chunks, totalBytes);
      finish({
        ok: streamRes.ok,
        status: streamRes.status,
        headers: streamRes.headers,
        json: async <T = unknown>() => JSON.parse(payload.toString('utf8')) as T,
        text: async () => payload.toString('utf8'),
        buffer: async () => payload,
        arrayBuffer: async () => {
          const copy = new Uint8Array(payload.byteLength);
          copy.set(payload);
          return copy.buffer;
        },
      });
    });

    streamRes.stream.on('close', () => {
      if (!settled) {
        fail(new Error('Cloud GPU response stream closed unexpectedly.'));
      }
    });
  });
}
