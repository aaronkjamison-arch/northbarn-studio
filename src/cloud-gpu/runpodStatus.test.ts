import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  RUNPOD_KEY_ENV_NAMES,
  RUNPOD_NOT_CONFIGURED_REASON,
  buildRunpodStatusReport,
  queryRunpodMyselfGraphql,
  resolveRunpodApiKey,
  resolveRunpodApiKeyAsync,
  scrubRunpodSecret,
  type AsyncRunpodKeyLookupDeps,
  type FetchLike,
  type RunpodKeyLookupDeps,
  type RunpodMyselfSnapshot,
} from './runpodStatus';
import { parseWorkerHeartbeat } from '../hub/googleDriveAuth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const FAKE_KEY = 'rp_FAKE_TEST_KEY_not_real_123';

function lookupDeps(
  overrides: Partial<RunpodKeyLookupDeps> & { files?: Record<string, string> } = {}
): RunpodKeyLookupDeps {
  const files = overrides.files ?? {};
  return {
    env: {},
    ppid: undefined,
    homeDir: '/scratch-home',
    joinPath: (...parts) => path.posix.join(...parts),
    fileExists: (p) => Object.prototype.hasOwnProperty.call(files, p),
    readTextFile: (p) => {
      if (!(p in files)) throw new Error(`ENOENT ${p}`);
      return files[p];
    },
    ...overrides,
  };
}

const emptySnapshot: RunpodMyselfSnapshot = {
  accountVerified: true,
  clientBalance: 12.5,
  pods: [],
  endpoints: [],
};

// ---------------------------------------------------------------------------
// Key lookup (same names, same order; nothing found = null)
// ---------------------------------------------------------------------------

test('resolveRunpodApiKey returns null when no env var, no /proc, and no CLI config file', () => {
  assert.equal(resolveRunpodApiKey(lookupDeps()), null);
});

test('resolveRunpodApiKey ignores blank env values and accepts names case-insensitively', () => {
  assert.equal(
    resolveRunpodApiKey(lookupDeps({ env: { RUNPOD_API_KEY: '   ' } })),
    null
  );
  assert.equal(
    resolveRunpodApiKey(lookupDeps({ env: { 'LOOM3D-48GB': ` ${FAKE_KEY} ` } })),
    FAKE_KEY
  );
  assert.equal(
    resolveRunpodApiKey(lookupDeps({ env: { UNRELATED_KEY: FAKE_KEY } })),
    null
  );
});

test('resolveRunpodApiKey order: env beats /proc beats CLI config file', () => {
  const files = {
    '/proc/42/environ': `PATH=/bin\0RUNPOD_API_KEY=from-proc\0`,
    '/scratch-home/.runpod/config.toml': 'api_key = "from-cli"\n',
  };
  assert.equal(
    resolveRunpodApiKey(lookupDeps({ env: { RUNPOD_KEY: 'from-env' }, ppid: 42, files })),
    'from-env'
  );
  assert.equal(resolveRunpodApiKey(lookupDeps({ ppid: 42, files })), 'from-proc');
  assert.equal(
    resolveRunpodApiKey(
      lookupDeps({ files: { '/scratch-home/.runpod/config.toml': files['/scratch-home/.runpod/config.toml'] } })
    ),
    'from-cli'
  );
});

function asyncLookupDeps(
  overrides: Partial<AsyncRunpodKeyLookupDeps> & {
    files?: Record<string, string>;
    errors?: Record<string, NodeJS.ErrnoException>;
  } = {}
): AsyncRunpodKeyLookupDeps {
  const files = overrides.files ?? {};
  const errors = overrides.errors ?? {};
  return {
    env: {},
    ppid: undefined,
    homeDir: '/scratch-home',
    joinPath: (...parts) => path.posix.join(...parts),
    readTextFile: async (p) => {
      if (p in errors) throw errors[p];
      if (!(p in files)) {
        const err = new Error(`ENOENT ${p}`) as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        throw err;
      }
      return files[p];
    },
    ...overrides,
  };
}

test('resolveRunpodApiKeyAsync returns null when no env var, /proc fails with ENOENT/EACCES, and config.toml is missing', async () => {
  const eacces = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
  eacces.code = 'EACCES';
  const result = await resolveRunpodApiKeyAsync(
    asyncLookupDeps({
      ppid: 42,
      errors: { '/proc/42/environ': eacces },
    })
  );
  assert.equal(result, null);
});

test('resolveRunpodApiKeyAsync ignores blank env values and accepts names case-insensitively', async () => {
  assert.equal(
    await resolveRunpodApiKeyAsync(asyncLookupDeps({ env: { RUNPOD_API_KEY: '   ' } })),
    null
  );
  assert.equal(
    await resolveRunpodApiKeyAsync(asyncLookupDeps({ env: { 'LOOM3D-48GB': ` ${FAKE_KEY} ` } })),
    FAKE_KEY
  );
  assert.equal(
    await resolveRunpodApiKeyAsync(asyncLookupDeps({ env: { UNRELATED_KEY: FAKE_KEY } })),
    null
  );
});

test('resolveRunpodApiKeyAsync order: env beats /proc/<ppid> beats /proc/1 beats CLI config file', async () => {
  const files = {
    '/proc/42/environ': 'PATH=/bin\0RUNPOD_API_KEY=from-ppid\0',
    '/proc/1/environ': 'PATH=/bin\0RUNPOD_API_KEY=from-pid1\0',
    '/scratch-home/.runpod/config.toml': 'api_key = "from-cli"\n',
  };
  const eacces = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
  eacces.code = 'EACCES';

  assert.equal(
    await resolveRunpodApiKeyAsync(
      asyncLookupDeps({ env: { RUNPOD_KEY: 'from-env' }, ppid: 42, files })
    ),
    'from-env'
  );
  assert.equal(
    await resolveRunpodApiKeyAsync(asyncLookupDeps({ ppid: 42, files })),
    'from-ppid'
  );
  assert.equal(
    await resolveRunpodApiKeyAsync(
      asyncLookupDeps({ ppid: 42, files, errors: { '/proc/42/environ': eacces } })
    ),
    'from-pid1'
  );
  assert.equal(
    await resolveRunpodApiKeyAsync(
      asyncLookupDeps({
        ppid: 42,
        files: { '/scratch-home/.runpod/config.toml': files['/scratch-home/.runpod/config.toml'] },
        errors: { '/proc/42/environ': eacces, '/proc/1/environ': eacces },
      })
    ),
    'from-cli'
  );
});

test('resolveRunpodApiKeyAsync uses Windows-safe joinPath for .runpod\\config.toml', async () => {
  const winConfigPath = 'C:\\Users\\Artist\\.runpod\\config.toml';
  const result = await resolveRunpodApiKeyAsync(
    asyncLookupDeps({
      homeDir: 'C:\\Users\\Artist',
      joinPath: (...parts) => path.win32.join(...parts),
      files: { [winConfigPath]: `api_key = "${FAKE_KEY}"\r\n` },
    })
  );
  assert.equal(result, FAKE_KEY);
});

test('resolveRunpodApiKeyAsync fails closed to not_configured with scratch HOME/USERPROFILE and cleared RunPod env vars', async () => {
  const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-runpod-home-'));
  const cleanEnv: Record<string, string | undefined> = {
    HOME: scratchHome,
    USERPROFILE: scratchHome,
  };
  for (const name of RUNPOD_KEY_ENV_NAMES) {
    cleanEnv[name] = undefined;
    cleanEnv[name.toUpperCase()] = undefined;
  }

  try {
    const missingKey = await resolveRunpodApiKeyAsync({
      env: cleanEnv,
      ppid: undefined,
      homeDir: scratchHome,
      joinPath: path.join,
      readTextFile: async (p) => {
        if (p.startsWith('/proc/')) {
          const err = new Error(`ENOENT ${p}`) as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        return fsPromises.readFile(p, 'utf8');
      },
    });
    assert.equal(missingKey, null);

    const report = await buildRunpodStatusReport({
      apiKey: missingKey,
      envEndpointId: '',
      hasComfyUrl: false,
      query: async () => emptySnapshot,
    });
    assert.equal(report.state, 'not_configured');
    assert.equal(report.hasApiKey, false);

    // Verify reading a real config.toml inside scratchHome works asynchronously
    const runpodDir = path.join(scratchHome, '.runpod');
    fs.mkdirSync(runpodDir, { recursive: true });
    fs.writeFileSync(
      path.join(runpodDir, 'config.toml'),
      `api_key = "${FAKE_KEY}"\n`,
      'utf8'
    );
    const loadedKey = await resolveRunpodApiKeyAsync({
      env: cleanEnv,
      ppid: undefined,
      homeDir: scratchHome,
      joinPath: path.join,
      readTextFile: async (p) => {
        if (p.startsWith('/proc/')) {
          const err = new Error(`ENOENT ${p}`) as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        return fsPromises.readFile(p, 'utf8');
      },
    });
    assert.equal(loadedKey, FAKE_KEY);
  } finally {
    fs.rmSync(scratchHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// ---------------------------------------------------------------------------
// The three honest states
// ---------------------------------------------------------------------------

test('state not_configured: no key -> honest reason, zero counts, never queries RunPod', async () => {
  let queried = false;
  const report = await buildRunpodStatusReport({
    apiKey: null,
    envEndpointId: '',
    hasComfyUrl: false,
    query: async () => {
      queried = true;
      return emptySnapshot;
    },
  });
  assert.equal(queried, false);
  assert.equal(report.state, 'not_configured');
  assert.equal(report.reason, RUNPOD_NOT_CONFIGURED_REASON);
  assert.match(report.reason, /RUNPOD_API_KEY/);
  assert.equal(report.hasApiKey, false);
  assert.equal(report.configured, false);
  assert.equal(report.runningPodsCount, 0);
  assert.equal(report.clientBalance, null);
});

test('state unreachable: key present but query fails -> real reason, not "connected", key never leaks', async () => {
  const report = await buildRunpodStatusReport({
    apiKey: FAKE_KEY,
    envEndpointId: 'ep-from-env-1234',
    hasComfyUrl: false,
    query: async () => {
      throw new Error(`fetch failed (echo ${FAKE_KEY})`);
    },
  });
  assert.equal(report.state, 'unreachable');
  assert.equal(report.hasApiKey, true);
  assert.equal(report.configured, false, 'an env endpoint id must not make an unreachable RunPod look configured');
  assert.equal(report.runningPodsCount, 0);
  assert.match(report.reason, /could not be reached: fetch failed/);
  assert.equal(JSON.stringify(report).includes(FAKE_KEY), false);
});

test('state connected: counts come only from the RunPod snapshot', async () => {
  const report = await buildRunpodStatusReport({
    apiKey: FAKE_KEY,
    hasComfyUrl: true,
    query: async () => ({
      accountVerified: true,
      clientBalance: 4.2,
      pods: [
        { id: 'podA1', name: 'a', desiredStatus: 'RUNNING', gpuDisplayName: 'L40S', costPerHr: 0.8, comfyProxyUrl: null },
        { id: 'podB2', name: 'b', desiredStatus: 'EXITED', gpuDisplayName: 'A40', costPerHr: 0.3, comfyProxyUrl: null },
      ],
      endpoints: [],
    }),
  });
  assert.equal(report.state, 'connected');
  assert.equal(report.totalPodsCount, 2);
  assert.equal(report.runningPodsCount, 1);
  assert.equal(report.serverlessEndpointsCount, 0);
  assert.equal(report.configured, true);
  assert.equal(report.clientBalance, 4.2);
  assert.match(report.reason, /2 pod\(s\), 1 running/);
  assert.equal(JSON.stringify(report).includes(FAKE_KEY), false);
});

test('state connected with 0 pods and 0 endpoints is connected but not configured', async () => {
  const report = await buildRunpodStatusReport({
    apiKey: FAKE_KEY,
    hasComfyUrl: false,
    query: async () => emptySnapshot,
  });
  assert.equal(report.state, 'connected');
  assert.equal(report.configured, false);
});

// ---------------------------------------------------------------------------
// GraphQL query with an injected fake fetch (no real network)
// ---------------------------------------------------------------------------

function fakeFetch(status: number, body: unknown): FetchLike {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

test('queryRunpodMyselfGraphql: HTTP 401 -> throws with the status (feeds unreachable)', async () => {
  await assert.rejects(
    queryRunpodMyselfGraphql(FAKE_KEY, 1000, fakeFetch(401, {})),
    /HTTP 401/
  );
});

test('queryRunpodMyselfGraphql: GraphQL errors and empty profile throw', async () => {
  await assert.rejects(
    queryRunpodMyselfGraphql(FAKE_KEY, 1000, fakeFetch(200, { errors: [{ message: 'Unauthorized' }] })),
    /Unauthorized/
  );
  await assert.rejects(
    queryRunpodMyselfGraphql(FAKE_KEY, 1000, fakeFetch(200, { data: { myself: null } })),
    /empty profile/
  );
});

test('queryRunpodMyselfGraphql: network failure propagates; unreachable report keeps the reason', async () => {
  const failing: FetchLike = async () => {
    throw new Error('getaddrinfo ENOTFOUND api.runpod.io');
  };
  const report = await buildRunpodStatusReport({
    apiKey: FAKE_KEY,
    hasComfyUrl: false,
    query: (key) => queryRunpodMyselfGraphql(key, 1000, failing),
  });
  assert.equal(report.state, 'unreachable');
  assert.match(report.reason, /ENOTFOUND/);
});

test('queryRunpodMyselfGraphql: normalizes pods without inventing GPU names', async () => {
  const snap = await queryRunpodMyselfGraphql(
    FAKE_KEY,
    1000,
    fakeFetch(200, {
      data: {
        myself: {
          id: 'user1',
          clientBalance: 3.456,
          pods: [
            { id: 'podXYZ1', name: 'comfy', desiredStatus: 'RUNNING', costPerHr: 0.79, machine: {} },
            { id: 'bad id!', name: 'skip' },
          ],
          endpoints: [{ id: 'ep12345', name: 'wan', gpuIds: 'L40S', workersMax: 1 }],
        },
      },
    })
  );
  assert.equal(snap.accountVerified, true);
  assert.equal(snap.clientBalance, 3.46);
  assert.equal(snap.pods.length, 1);
  assert.equal(snap.pods[0].gpuDisplayName, 'GPU not reported');
  assert.equal(snap.pods[0].comfyProxyUrl, 'https://podXYZ1-8188.proxy.runpod.net');
  assert.equal(snap.endpoints.length, 1);
});

test('scrubRunpodSecret removes the key from text', () => {
  assert.equal(scrubRunpodSecret(`bad ${FAKE_KEY} x`, FAKE_KEY), 'bad [redacted] x');
  assert.equal(scrubRunpodSecret('plain', null), 'plain');
});

test('POST /api/runpod/dispatch in server.ts scrubs RunPod API key before logging or returning catch errors', () => {
  const serverSource = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
  const routeStart = serverSource.indexOf("app.post('/api/runpod/dispatch'");
  assert.ok(routeStart >= 0, 'server.ts must define POST /api/runpod/dispatch');
  const routeEnd = serverSource.indexOf('// BUILT-IN SQLITE', routeStart);
  assert.ok(routeEnd > routeStart, 'Could not locate end of POST /api/runpod/dispatch handler');
  const routeBlock = serverSource.slice(routeStart, routeEnd);

  // apiKey must be declared outside try so catch can scrub with it
  assert.match(routeBlock, /let\s+apiKey\s*:\s*string\s*\|\s*null\s*=\s*null/);

  const catchIdx = routeBlock.indexOf('} catch (err: unknown) {');
  assert.ok(catchIdx >= 0, 'POST /api/runpod/dispatch must have a catch block');
  const catchBlock = routeBlock.slice(catchIdx);

  assert.match(catchBlock, /scrubRunpodSecret\([^)]*,\s*apiKey\)/);
  assert.doesNotMatch(
    catchBlock,
    /console\.error\([^)]*,\s*err\s*\)/,
    'catch block must not log raw err object without scrubbing'
  );
  assert.match(
    catchBlock,
    /console\.error\(\s*'\[Loom3D \/api\/runpod\/dispatch error\]'\s*,\s*safeMsg\s*\)/
  );
  assert.match(catchBlock, /res\.status\(502\)\.json\(\{\s*error:\s*safeMsg\s*\}\)/);
});

test('POST /api/runpod/dispatch propagates queryRunpodMyselfGraphql errors and never fabricates rp_ job IDs', () => {
  const serverSource = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
  const routeStart = serverSource.indexOf("app.post('/api/runpod/dispatch'");
  assert.ok(routeStart >= 0, 'server.ts must define POST /api/runpod/dispatch');
  const routeEnd = serverSource.indexOf('// BUILT-IN SQLITE', routeStart);
  assert.ok(routeEnd > routeStart, 'Could not locate end of POST /api/runpod/dispatch handler');
  const routeBlock = serverSource.slice(routeStart, routeEnd);

  // queryRunpodMyselfGraphql must not be wrapped in an inner catch block that falls back to idle 200
  const gqlIdx = routeBlock.indexOf('queryRunpodMyselfGraphql(apiKey');
  assert.ok(gqlIdx >= 0, 'POST /api/runpod/dispatch must call queryRunpodMyselfGraphql');
  const idleIdx = routeBlock.indexOf('runpod_api_connected_idle');
  assert.ok(idleIdx > gqlIdx, 'Expected runpod_api_connected_idle check after GraphQL lookup');
  const betweenGqlAndIdle = routeBlock.slice(gqlIdx, idleIdx);
  assert.doesNotMatch(
    betweenGqlAndIdle,
    /\bcatch\b/,
    'queryRunpodMyselfGraphql errors must propagate to outer 502 catch instead of falling back to idle'
  );

  // /run response must never fabricate rp_${Date.now()} or swallow non-JSON into {}
  assert.doesNotMatch(
    routeBlock,
    /rp_\$\{Date\.now\(\)\}/,
    'POST /api/runpod/dispatch must never fabricate synthetic rp_ job IDs'
  );
  assert.doesNotMatch(
    routeBlock,
    /rpRes\.json\(\)\.catch\(\(\)\s*=>\s*\(\{\}\)\)/,
    'POST /api/runpod/dispatch must not silently turn non-JSON /run responses into {}'
  );
  assert.match(
    routeBlock,
    /if\s*\(\s*!rpJson\s*\|\|\s*!jobId\s*\)\s*\{\s*res\.status\(502\)\.json\(/,
    'POST /api/runpod/dispatch must return HTTP 502 when /run omits a valid job id'
  );
});

// ---------------------------------------------------------------------------
// Drive worker heartbeat: no invented GPU name, size, or ready flag
// ---------------------------------------------------------------------------

test('parseWorkerHeartbeat leaves unreported fields undefined and comfyReady false', () => {
  const hb = parseWorkerHeartbeat({}, '2026-12-08T00:00:00Z');
  assert.equal(hb.gpuName, undefined);
  assert.equal(hb.totalVramMib, undefined);
  assert.equal(hb.freeVramMib, undefined);
  assert.equal(hb.comfyReady, false);
  assert.equal(hb.updatedAt, '2026-12-08T00:00:00Z');
});

test('parseWorkerHeartbeat keeps real reported values', () => {
  const hb = parseWorkerHeartbeat({
    gpu: 'NVIDIA L40S',
    total_vram_mib: 46068,
    freeVramMib: 40000,
    comfy_ready: true,
    activeJob: 'job_1',
    updatedAt: '2026-12-08T01:00:00Z',
  });
  assert.equal(hb.gpuName, 'NVIDIA L40S');
  assert.equal(hb.totalVramMib, 46068);
  assert.equal(hb.freeVramMib, 40000);
  assert.equal(hb.comfyReady, true);
  assert.equal(hb.activeJob, 'job_1');
});

test('buildRunpodStatusReport treats stale RUNPOD_ENDPOINT_ID with 0 endpoints and 0 running pods as configured: false', async () => {
  const staleReport = await buildRunpodStatusReport({
    apiKey: FAKE_KEY,
    envEndpointId: 'ep-stale-deleted-9999',
    hasComfyUrl: false,
    query: async () => emptySnapshot,
  });
  assert.equal(staleReport.state, 'connected');
  assert.equal(staleReport.configured, false);
  assert.equal(staleReport.hasEndpointId, false);
  assert.equal(staleReport.serverlessEndpointsCount, 0);
  assert.equal(staleReport.runningPodsCount, 0);
  assert.match(staleReport.reason, /RUNPOD_ENDPOINT_ID not found in live endpoints/);

  const liveReport = await buildRunpodStatusReport({
    apiKey: FAKE_KEY,
    envEndpointId: 'ep-live-1234',
    hasComfyUrl: false,
    query: async () => ({
      accountVerified: true,
      clientBalance: 10,
      pods: [],
      endpoints: [
        { id: 'ep-live-1234', name: 'wan-prod', gpuIds: 'L40S', workersMax: 1 },
      ],
    }),
  });
  assert.equal(liveReport.state, 'connected');
  assert.equal(liveReport.configured, true);
  assert.equal(liveReport.hasEndpointId, true);
  assert.equal(liveReport.serverlessEndpointsCount, 1);
  assert.doesNotMatch(liveReport.reason, /RUNPOD_ENDPOINT_ID not found/);
});

