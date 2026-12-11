import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer, isFileServingAllowed } from 'vite';
import {
  ALLOW_VITE_DEV_MIDDLEWARE_ENV,
  buildViteFsDenyList,
  FrontendStartupGuardError,
  isBlockedViteRequestPath,
  isProductionStartupRequested,
  resolveFrontendServingMode,
} from './viteSecurityGuard';
import {
  checkNoEmptyCatchInSource,
  scanRepositoryNoEmptyCatch,
  verifyEslintNoEmptyConfig,
} from '../../scripts/checkNoEmptyCatch';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

function buildIsolatedServerEnv(
  tmpDir: string,
  overrides: Record<string, string | undefined>
): NodeJS.ProcessEnv {
  const emptyDotenvPath = path.join(tmpDir, '.env.empty');
  fs.writeFileSync(emptyDotenvPath, '', 'utf8');

  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (
      key.startsWith('NORTHBARN_') ||
      key.startsWith('RUNPOD_') ||
      key.startsWith('CLOUD_GPU_') ||
      key === 'HOST' ||
      key === 'NODE_ENV' ||
      key === 'K_SERVICE' ||
      key === 'DOTENV_CONFIG_PATH'
    ) {
      continue;
    }
    env[key] = value;
  }

  const merged: NodeJS.ProcessEnv = {
    ...env,
    DOTENV_CONFIG_PATH: emptyDotenvPath,
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

function spawnTsxServer(
  env: NodeJS.ProcessEnv,
  extraArgs: string[] = []
): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, [TSX_CLI, 'server.ts', ...extraArgs], {
    cwd: REPO_ROOT,
    env,
    shell: false,
  });
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Could not allocate free port')));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServerReady(
  port: number,
  child: ChildProcessWithoutNullStreams,
  getLogs: () => string,
  timeoutMs = 20000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Server exited prematurely (code=${child.exitCode}, signal=${child.signalCode}):\n${getLogs()}`
      );
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/status`);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(
    `Timed out waiting for server on port ${port}.\nLogs:\n${getLogs()}`
  );
}

async function waitForExit(
  child: ChildProcessWithoutNullStreams,
  timeoutMs = 10000
): Promise<number | null> {
  if (child.exitCode !== null) return child.exitCode;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Timed out waiting for server process to exit'));
    }, timeoutMs);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

async function stopChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

function rawHttpGet(
  port: number,
  rawPath: string
): Promise<{ status: number; bodyText: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path: rawPath,
        headers: { Host: `127.0.0.1:${port}` },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('vite.config.ts server.fs.deny blocks SQLite state, uploaded media, backend source, and scripts while allowing src/ and src/data/', async () => {
  const denyList = buildViteFsDenyList(REPO_ROOT);
  for (const requiredPattern of [
    '**/server.ts',
    '**/start-pod.sh',
    '**/scripts/**',
    '**/*.db',
    '**/*.db-wal',
    '**/*.db-shm',
    '**/*.sqlite*',
    '.env',
    '.env.*',
    '**/.git/**',
  ]) {
    assert.ok(
      denyList.includes(requiredPattern),
      `Expected server.fs.deny to include ${requiredPattern}`
    );
  }

  const vite = await createViteServer({
    root: REPO_ROOT,
    configFile: path.join(REPO_ROOT, 'vite.config.ts'),
    server: { middlewareMode: true },
    appType: 'spa',
    logLevel: 'silent',
  });

  try {
    const rootPosix = REPO_ROOT.replace(/\\/g, '/');

    // Denied sensitive project files
    for (const blockedRel of [
      'data/northbarn-hub.db',
      'data/northbarn-hub.db-wal',
      'data/northbarn-hub.db-shm',
      'data/media/vault/film/sample.png',
      'server.ts',
      'start-pod.sh',
      'scripts/bench.ts',
      'package.json',
      '.env',
      '.env.local',
      '.git/config',
      'scratch.sqlite3',
    ]) {
      const fullPath = `${rootPosix}/${blockedRel}`;
      assert.equal(
        isFileServingAllowed(fullPath, vite),
        false,
        `Expected Vite server.fs.deny to block ${blockedRel}`
      );
    }

    // Allowed frontend files (including src/data/northbarnCatalog.ts)
    for (const allowedRel of [
      'index.html',
      'src/App.tsx',
      'src/main.tsx',
      'src/data/northbarnCatalog.ts',
    ]) {
      const fullPath = `${rootPosix}/${allowedRel}`;
      assert.equal(
        isFileServingAllowed(fullPath, vite),
        true,
        `Expected Vite dev server to allow ${allowedRel}`
      );
    }
  } finally {
    await vite.close();
  }
});

test('isBlockedViteRequestPath rejects direct, query-string, URL-encoded, traversal, backslash, and /@fs/ sensitive paths while allowing frontend routes', () => {
  const rootPosix = REPO_ROOT.replace(/\\/g, '/');
  const fsPrefix = rootPosix.startsWith('/') ? `/@fs${rootPosix}` : `/@fs/${rootPosix}`;

  const blockedUrls = [
    '/data',
    '/data/',
    '/data/northbarn-hub.db',
    '/data/northbarn-hub.db?raw',
    '/data/northbarn-hub.db-wal',
    '/data/northbarn-hub.db-shm',
    '/data/media/vault/film/secret.png',
    '/server.ts',
    '/server.ts?import',
    '/SERVER.TS',
    '/start-pod.sh',
    '/scripts',
    '/scripts/',
    '/scripts/bench.ts',
    '/package.json',
    '/anything.sqlite',
    '/anything.sqlite3-wal',
    '/.env',
    '/.env.local',
    '/.git/HEAD',
    // Single & double URL encoding
    '/%64ata/northbarn-hub.db',
    '/%2564ata/northbarn-hub.db',
    '/%73erver.ts',
    '/scripts/%62ench.ts',
    '/%73tart-pod.sh',
    // Traversal & backslash variants
    '/src/../server.ts',
    '/src/../data/northbarn-hub.db',
    '/\\data\\northbarn-hub.db',
    '//data//northbarn-hub.db',
    // Malformed percent encoding & null byte -> fail closed
    '/%E0%A4%A',
    '/src/App.tsx%00.png',
    // Vite /@fs/ variants (including encoded /%40fs/ and Windows-style drive paths)
    `${fsPrefix}/data/northbarn-hub.db`,
    `${fsPrefix}/data/northbarn-hub.db-wal`,
    `${fsPrefix}/data/media/vault/film/img.png`,
    `${fsPrefix}/server.ts`,
    `${fsPrefix}/server.ts?raw`,
    `${fsPrefix}/start-pod.sh`,
    `${fsPrefix}/scripts/bench.ts`,
    `${fsPrefix}/src/../server.ts`,
    `/%40fs${rootPosix.startsWith('/') ? rootPosix : `/${rootPosix}`}/server.ts`,
    '/@fs/workspace/data/northbarn-hub.db',
    '/@fs/C:/Users/dev/northbarn-studio/data/northbarn-hub.db',
    '/@fs/C%3A/Users/dev/northbarn-studio/server.ts',
  ];

  for (const url of blockedUrls) {
    assert.equal(
      isBlockedViteRequestPath(url, REPO_ROOT),
      true,
      `Expected pre-Vite guard to block: ${url}`
    );
  }

  const allowedUrls = [
    '/',
    '/index.html',
    '/src/App.tsx',
    '/src/main.tsx?t=12345',
    '/src/data/northbarnCatalog.ts',
    '/@vite/client',
    '/@react-refresh',
    `${fsPrefix}/src/App.tsx`,
    `${fsPrefix}/src/data/northbarnCatalog.ts`,
  ];

  for (const url of allowedUrls) {
    assert.equal(
      isBlockedViteRequestPath(url, REPO_ROOT),
      false,
      `Expected pre-Vite guard to allow: ${url}`
    );
  }
});

test('resolveFrontendServingMode enforces production fail-closed and blocks unguarded Vite fallback for auth-enabled or non-loopback servers', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-mode-'));
  const missingDist = path.join(tmpDir, 'missing-dist');
  const builtDist = path.join(tmpDir, 'built-dist');
  fs.mkdirSync(builtDist, { recursive: true });
  fs.writeFileSync(path.join(builtDist, 'index.html'), '<html></html>', 'utf8');

  try {
    assert.equal(isProductionStartupRequested({ NODE_ENV: 'production' }, []), true);
    assert.equal(isProductionStartupRequested({}, ['node', 'server.ts', '--production']), true);
    assert.equal(isProductionStartupRequested({}, ['node', 'server.ts']), false);

    // 1. Production mode with missing dist/index.html -> fails closed
    assert.throws(
      () =>
        resolveFrontendServingMode({
          env: { NODE_ENV: 'production' },
          argv: ['node', 'server.ts'],
          authConfig: { authEnabled: false, host: '127.0.0.1', isLoopback: true },
          distDir: missingDist,
        }),
      (err: unknown) =>
        err instanceof FrontendStartupGuardError &&
        err.code === 'MISSING_PRODUCTION_DIST' &&
        err.message.includes('npm run build')
    );

    // 2. --production CLI flag with missing dist/index.html -> fails closed
    assert.throws(
      () =>
        resolveFrontendServingMode({
          env: {},
          argv: ['node', 'server.ts', '--production'],
          authConfig: { authEnabled: false, host: '127.0.0.1', isLoopback: true },
          distDir: missingDist,
        }),
      (err: unknown) =>
        err instanceof FrontendStartupGuardError &&
        err.code === 'MISSING_PRODUCTION_DIST'
    );

    // 3. Production mode with built dist/index.html -> static mode
    const prodStatic = resolveFrontendServingMode({
      env: { NODE_ENV: 'production' },
      argv: ['node', 'server.ts'],
      authConfig: { authEnabled: true, host: '0.0.0.0', isLoopback: false },
      distDir: builtDist,
    });
    assert.equal(prodStatic.mode, 'static');
    assert.equal(prodStatic.isProduction, true);

    // 4. Non-production with authEnabled and missing dist -> fails closed (no Vite fallback)
    assert.throws(
      () =>
        resolveFrontendServingMode({
          env: {},
          argv: ['node', 'server.ts'],
          authConfig: { authEnabled: true, host: '127.0.0.1', isLoopback: true },
          distDir: missingDist,
        }),
      (err: unknown) =>
        err instanceof FrontendStartupGuardError &&
        err.code === 'VITE_DEV_BLOCKED_FOR_PROTECTED_SERVER'
    );

    // 5. Non-production with non-loopback host and built dist -> static (no Vite fallback)
    const protectedStatic = resolveFrontendServingMode({
      env: {},
      argv: ['node', 'server.ts'],
      authConfig: { authEnabled: true, host: '0.0.0.0', isLoopback: false },
      distDir: builtDist,
    });
    assert.equal(protectedStatic.mode, 'static');

    // 6. Non-production with authEnabled + explicit opt-in -> guarded vite-dev
    const optedInDev = resolveFrontendServingMode({
      env: { [ALLOW_VITE_DEV_MIDDLEWARE_ENV]: '1' },
      argv: ['node', 'server.ts'],
      authConfig: { authEnabled: true, host: '127.0.0.1', isLoopback: true },
      distDir: missingDist,
    });
    assert.equal(optedInDev.mode, 'vite-dev');

    // 7. Non-production loopback without auth -> guarded vite-dev
    const localDev = resolveFrontendServingMode({
      env: {},
      argv: ['node', 'server.ts'],
      authConfig: { authEnabled: false, host: '127.0.0.1', isLoopback: true },
      distDir: missingDist,
    });
    assert.equal(localDev.mode, 'vite-dev');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('package.json start script invokes server.ts in production mode without cross-env', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')
  ) as {
    scripts: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  assert.equal(pkg.scripts.start, 'tsx server.ts --production');
  assert.equal(pkg.scripts.dev, 'tsx server.ts');
  assert.equal(pkg.dependencies?.['cross-env'], undefined);
  assert.equal(pkg.devDependencies?.['cross-env'], undefined);
});

test('server.ts --production and auth-enabled dev startup fail closed when dist/index.html is missing', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-failclosed-'));
  const missingDistDir = path.join(tmpDir, 'nonexistent-dist');
  const dbPath = path.join(tmpDir, 'hub.db');

  try {
    // 1. npm start equivalent (`tsx server.ts --production`) fails closed when dist/index.html is missing
    const prodPort = await getFreePort();
    const prodChild = spawnTsxServer(
      buildIsolatedServerEnv(tmpDir, {
        HOST: '127.0.0.1',
        PORT: String(prodPort),
        NORTHBARN_DB_PATH: dbPath,
        NORTHBARN_DIST_DIR: missingDistDir,
      }),
      ['--production']
    );
    let prodStderr = '';
    prodChild.stderr.on('data', (chunk) => {
      prodStderr += chunk.toString();
    });
    const prodCode = await waitForExit(prodChild);
    assert.notEqual(prodCode, 0);
    assert.match(prodStderr, /index\.html/);
    assert.match(prodStderr, /npm run build/);

    // 2. Non-production startup with NORTHBARN_REQUIRE_AUTH=1 + token fails closed without opt-in when dist is missing
    const authPort = await getFreePort();
    const authChild = spawnTsxServer(
      buildIsolatedServerEnv(tmpDir, {
        HOST: '127.0.0.1',
        PORT: String(authPort),
        NORTHBARN_REQUIRE_AUTH: '1',
        NORTHBARN_API_TOKEN: 'nb-startup-guard-test-token',
        NORTHBARN_DB_PATH: dbPath,
        NORTHBARN_DIST_DIR: missingDistDir,
      })
    );
    let authStderr = '';
    authChild.stderr.on('data', (chunk) => {
      authStderr += chunk.toString();
    });
    const authCode = await waitForExit(authChild);
    assert.notEqual(authCode, 0);
    assert.match(authStderr, /Vite dev middleware/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server.ts guarded Vite dev middleware enforces 401 on /api/* when auth is active, blocks sensitive paths with 403, and serves frontend assets', async () => {
  const port = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-vite-guard-'));
  const dbPath = path.join(tmpDir, 'hub.db');
  const secretToken = 'nb-vite-guard-secret-token-12345';

  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      HOST: '127.0.0.1',
      PORT: String(port),
      NORTHBARN_REQUIRE_AUTH: '1',
      NORTHBARN_API_TOKEN: secretToken,
      [ALLOW_VITE_DEV_MIDDLEWARE_ENV]: '1',
      NORTHBARN_DB_PATH: dbPath,
      DISABLE_HMR: 'true',
    })
  );

  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });

  try {
    await waitForServerReady(port, child, () => logs);

    // 1. API auth remains active (401 without token)
    const unauthApi = await rawHttpGet(port, '/api/hub/state');
    assert.equal(unauthApi.status, 401);

    // 2. Sensitive paths (direct, encoded, traversal, and /@fs/) are rejected with 403
    const rootPosix = REPO_ROOT.replace(/\\/g, '/');
    const fsPrefix = rootPosix.startsWith('/') ? `/@fs${rootPosix}` : `/@fs/${rootPosix}`;

    for (const blockedPath of [
      '/data',
      '/data/northbarn-hub.db',
      '/data/northbarn-hub.db-wal',
      '/data/media/vault/film/test.png',
      '/server.ts',
      '/server.ts?raw',
      '/start-pod.sh',
      '/scripts/bench.ts',
      '/%64ata/northbarn-hub.db',
      '/%73erver.ts',
      `${fsPrefix}/data/northbarn-hub.db`,
      `${fsPrefix}/server.ts`,
      `${fsPrefix}/start-pod.sh`,
      `${fsPrefix}/scripts/bench.ts`,
    ]) {
      const res = await rawHttpGet(port, blockedPath);
      assert.equal(
        res.status,
        403,
        `Expected HTTP 403 for blocked path ${blockedPath}, got ${res.status}`
      );
    }

    // 3. Frontend SPA, src/App.tsx, and src/data/northbarnCatalog.ts continue to serve cleanly
    const indexRes = await rawHttpGet(port, '/');
    assert.equal(indexRes.status, 200);
    assert.match(indexRes.bodyText, /<html/i);

    const catalogRes = await rawHttpGet(port, '/src/data/northbarnCatalog.ts');
    assert.equal(catalogRes.status, 200);
    assert.ok(catalogRes.bodyText.length > 100);
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('no-empty-catch guardrail rejects empty catch blocks, bare ignore comments, and empty promise catches', () => {
  const badSamples: Array<{ code: string; expectedRule: string }> = [
    {
      code: 'try { doWork(); } catch {}',
      expectedRule: 'no-empty',
    },
    {
      code: 'try { doWork(); } catch (err) {}',
      expectedRule: 'no-empty',
    },
    {
      code: 'try { doWork(); } catch {\n  // ignore\n}',
      expectedRule: 'no-empty-catch-comment',
    },
    {
      code: 'Promise.resolve().catch(() => {});',
      expectedRule: 'no-empty-promise-catch',
    },
    {
      code: 'Promise.resolve().catch(function () {});',
      expectedRule: 'no-empty-promise-catch',
    },
  ];

  for (const sample of badSamples) {
    const violations = checkNoEmptyCatchInSource('fixture.ts', sample.code);
    assert.equal(
      violations.length,
      1,
      `Expected exactly 1 violation for sample: ${sample.code}`
    );
    assert.equal(violations[0].rule, sample.expectedRule);
  }

  const goodSource = [
    'try { doWork(); } catch (err) { console.error(err); }',
    'try { localStorage.setItem("k", "v"); } catch {',
    '  // intentional: localStorage unavailable in private browsing',
    '}',
    'Promise.resolve().catch(() => {',
    '  // intentional: best-effort cleanup',
    '});',
  ].join('\n');
  assert.deepEqual(checkNoEmptyCatchInSource('good.ts', goodSource), []);
});

test('no-empty-catch guardrail confirms eslint.config.mjs and full repository pass with 0 violations', async () => {
  const configResult = await verifyEslintNoEmptyConfig(REPO_ROOT);
  assert.equal(configResult.ok, true, configResult.error);

  const repoViolations = scanRepositoryNoEmptyCatch(REPO_ROOT);
  assert.deepEqual(
    repoViolations,
    [],
    `Expected 0 empty catch violations across repository, found:\n${repoViolations
      .map((v) => `${v.file}:${v.line}:${v.column} [${v.rule}] ${v.message}`)
      .join('\n')}`
  );
});

