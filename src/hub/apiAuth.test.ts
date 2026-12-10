import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSessionCookieHeader,
  constantTimeEqual,
  deriveSessionToken,
  extractBearerToken,
  isLoopbackHost,
  isRequestAuthenticated,
  MissingApiAuthTokenError,
  parseCookieHeader,
  resolveApiAuthConfig,
  SESSION_COOKIE_NAME,
} from './apiAuth';
import {
  isHostAllowed,
  parseHostHeader,
  resolveApiHostOriginConfig,
  validateApiRequestHostAndOrigin,
} from './apiHostOrigin';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

function buildIsolatedServerEnv(
  tmpDir: string,
  overrides: Record<string, string>
): NodeJS.ProcessEnv {
  const emptyDotenvPath = path.join(tmpDir, '.env.empty');
  fs.writeFileSync(emptyDotenvPath, '', 'utf8');
  const fixtureDistDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(fixtureDistDir, { recursive: true });
  fs.writeFileSync(
    path.join(fixtureDistDir, 'index.html'),
    '<!doctype html><html><body>NorthBarn Test Dist</body></html>',
    'utf8'
  );

  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (
      key.startsWith('NORTHBARN_') ||
      key.startsWith('RUNPOD_') ||
      key.startsWith('CLOUD_GPU_') ||
      key === 'HOST' ||
      key === 'K_SERVICE' ||
      key === 'DOTENV_CONFIG_PATH'
    ) {
      continue;
    }
    env[key] = value;
  }

  return {
    ...env,
    DOTENV_CONFIG_PATH: emptyDotenvPath,
    NORTHBARN_DIST_DIR: fixtureDistDir,
    ...overrides,
  };
}

function spawnTsxServer(env: NodeJS.ProcessEnv): ChildProcessWithoutNullStreams {
  return spawn(process.execPath, [TSX_CLI, 'server.ts'], {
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
  timeoutMs = 15000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited prematurely with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/status`);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for server on port ${port}`);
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

test('isLoopbackHost and resolveApiAuthConfig enforce fail-closed non-loopback policy', () => {
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('127.0.0.42'), true);
  assert.equal(isLoopbackHost('localhost'), true);
  assert.equal(isLoopbackHost('::1'), true);
  assert.equal(isLoopbackHost('[::1]'), true);
  assert.equal(isLoopbackHost('::ffff:127.0.0.1'), true);

  assert.equal(isLoopbackHost('0.0.0.0'), false);
  assert.equal(isLoopbackHost('::'), false);
  assert.equal(isLoopbackHost('192.168.1.25'), false);
  assert.equal(isLoopbackHost('10.0.0.5'), false);
  assert.equal(isLoopbackHost(''), false);

  // Default local loopback without token -> auth disabled
  const localNoAuth = resolveApiAuthConfig({});
  assert.equal(localNoAuth.host, '127.0.0.1');
  assert.equal(localNoAuth.isLoopback, true);
  assert.equal(localNoAuth.authEnabled, false);

  // Local loopback with token -> auth enabled (opt-in)
  const localWithAuth = resolveApiAuthConfig({
    NORTHBARN_API_TOKEN: 'local-opt-in-secret',
  });
  assert.equal(localWithAuth.host, '127.0.0.1');
  assert.equal(localWithAuth.authEnabled, true);
  assert.notEqual(localWithAuth.sessionToken, 'local-opt-in-secret');

  // Non-loopback (RunPod, Cloud Run, or explicit 0.0.0.0) without token -> throws fail-closed error
  assert.throws(
    () => resolveApiAuthConfig({ RUNPOD_POD_ID: 'testpod123' }),
    MissingApiAuthTokenError
  );
  assert.throws(
    () => resolveApiAuthConfig({ K_SERVICE: 'northbarn-hub' }),
    MissingApiAuthTokenError
  );
  assert.throws(
    () => resolveApiAuthConfig({ HOST: '0.0.0.0' }),
    MissingApiAuthTokenError
  );
  assert.throws(
    () => resolveApiAuthConfig({ HOST: '127.0.0.1', NORTHBARN_REQUIRE_AUTH: '1' }),
    MissingApiAuthTokenError
  );
});

test('constantTimeEqual, bearer extraction, and HttpOnly SameSite=Strict cookie helpers work accurately', () => {
  assert.equal(constantTimeEqual('secret-abc', 'secret-abc'), true);
  assert.equal(constantTimeEqual('secret-abc', 'secret-abd'), false);
  assert.equal(constantTimeEqual('short', 'much-longer-secret'), false);

  assert.equal(extractBearerToken('Bearer my-token-123'), 'my-token-123');
  assert.equal(extractBearerToken('bearer   my-token-123  '), 'my-token-123');
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken(undefined), null);

  const parsed = parseCookieHeader(`foo=bar; ${SESSION_COOKIE_NAME}=abc123; baz=1`);
  assert.equal(parsed[SESSION_COOKIE_NAME], 'abc123');

  const config = resolveApiAuthConfig({
    HOST: '0.0.0.0',
    NORTHBARN_API_TOKEN: 'unit-secret-token',
  });
  assert.equal(
    isRequestAuthenticated(
      { headers: { authorization: 'Bearer unit-secret-token' } },
      config
    ),
    true
  );
  assert.equal(
    isRequestAuthenticated(
      { headers: { authorization: 'Bearer wrong-token' } },
      config
    ),
    false
  );
  assert.equal(
    isRequestAuthenticated(
      {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${deriveSessionToken('unit-secret-token')}`,
        },
      },
      config
    ),
    true
  );
  // Raw token placed directly in cookie must NOT be accepted
  assert.equal(
    isRequestAuthenticated(
      {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=unit-secret-token`,
        },
      },
      config
    ),
    false
  );

  const cookieHeader = buildSessionCookieHeader('sessval', {
    secure: true,
    maxAgeSec: 3600,
  });
  assert.ok(cookieHeader.includes(`${SESSION_COOKIE_NAME}=sessval`));
  assert.ok(cookieHeader.includes('HttpOnly'));
  assert.ok(cookieHeader.includes('SameSite=Strict'));
  assert.ok(cookieHeader.includes('Secure'));
});

test('server.ts fails closed on startup when RUNPOD_POD_ID is set without NORTHBARN_API_TOKEN', async () => {
  const port = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-auth-failclosed-'));
  const dbPath = path.join(tmpDir, 'hub.db');

  try {
    const child = spawnTsxServer(
      buildIsolatedServerEnv(tmpDir, {
        NODE_ENV: 'production',
        PORT: String(port),
        RUNPOD_POD_ID: 'testpod123',
        NORTHBARN_DB_PATH: dbPath,
      })
    );

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Expected server.ts to exit immediately without NORTHBARN_API_TOKEN'));
      }, 10000);
      child.once('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });

    assert.notEqual(exitCode, 0);
    assert.match(stderr, /NORTHBARN_API_TOKEN/);
    assert.match(stderr, /0\.0\.0\.0/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server.ts enforces 401 on /api/* when auth is enabled and accepts valid Bearer token and login session cookie', async () => {
  const port = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-auth-protected-'));
  const dbPath = path.join(tmpDir, 'hub.db');
  const secretToken = 'nb-test-secret-token-9f8e7d6c5b4a';

  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      PORT: String(port),
      RUNPOD_POD_ID: 'testpod123',
      NORTHBARN_API_TOKEN: secretToken,
      NORTHBARN_DB_PATH: dbPath,
    })
  );

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  try {
    await waitForServerReady(port, child);
    const baseUrl = `http://127.0.0.1:${port}`;

    // Auth status reports authEnabled=true, authenticated=false
    const statusRes = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(statusRes.status, 200);
    assert.deepEqual(await statusRes.json(), {
      authEnabled: true,
      authenticated: false,
    });

    // Unauthenticated PUT /api/hub/rooms/film and GET /api/hub/state return 401
    const unauthPut = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectTitle: 'UNAUTH_CANARY_MARKER' }),
    });
    assert.equal(unauthPut.status, 401);

    const unauthGet = await fetch(`${baseUrl}/api/hub/state`);
    assert.equal(unauthGet.status, 401);

    // Invalid Bearer token returns 401 and never leaks configured token
    const badBearer = await fetch(`${baseUrl}/api/hub/state`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(badBearer.status, 401);
    const badBearerText = await badBearer.text();
    assert.equal(badBearerText.includes(secretToken), false);

    // Valid Bearer token succeeds on PUT and GET
    const bearerPut = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secretToken}`,
      },
      body: JSON.stringify({ projectTitle: 'BEARER_AUTH_PROJECT' }),
    });
    assert.equal(bearerPut.status, 200);

    const bearerGet = await fetch(`${baseUrl}/api/hub/state`, {
      headers: { Authorization: `Bearer ${secretToken}` },
    });
    assert.equal(bearerGet.status, 200);
    const stateAfterBearer = (await bearerGet.json()) as {
      rooms: Array<{ studioId: string; projectTitle: string }>;
    };
    assert.equal(
      stateAfterBearer.rooms.some((r) => r.projectTitle === 'UNAUTH_CANARY_MARKER'),
      false
    );
    assert.equal(
      stateAfterBearer.rooms.some((r) => r.projectTitle === 'BEARER_AUTH_PROJECT'),
      true
    );

    // Invalid login returns 401 and sets no cookie
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.headers.get('set-cookie'), null);

    // Valid login sets HttpOnly, SameSite=Strict session cookie (without raw token)
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: secretToken }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') ?? '';
    assert.ok(setCookie.includes(`${SESSION_COOKIE_NAME}=`));
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Strict'));
    assert.equal(setCookie.includes(secretToken), false);

    const cookiePair = setCookie.split(';')[0];

    // Authenticated requests with session cookie succeed
    const cookieStatus = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Cookie: cookiePair },
    });
    assert.deepEqual(await cookieStatus.json(), {
      authEnabled: true,
      authenticated: true,
    });

    const cookieGet = await fetch(`${baseUrl}/api/hub/state`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(cookieGet.status, 200);

    const cookiePut = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookiePair,
      },
      body: JSON.stringify({ projectTitle: 'COOKIE_AUTH_PROJECT' }),
    });
    assert.equal(cookiePut.status, 200);

    // Logout clears session cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    assert.equal(logoutRes.status, 200);
    const clearCookie = logoutRes.headers.get('set-cookie') ?? '';
    assert.ok(clearCookie.includes(`${SESSION_COOKIE_NAME}=`));
    assert.ok(clearCookie.includes('Max-Age=0'));

    // Never log the configured token or session cookie value in stdout/stderr
    assert.equal(stdout.includes(secretToken), false);
    assert.equal(stderr.includes(secretToken), false);
    assert.equal(stdout.includes(deriveSessionToken(secretToken)), false);
    assert.equal(stderr.includes(deriveSessionToken(secretToken)), false);
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('server.ts preserves zero-friction local 127.0.0.1 development when no NORTHBARN_API_TOKEN is set', async () => {
  const port = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-auth-local-'));
  const dbPath = path.join(tmpDir, 'hub.db');

  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      NORTHBARN_DB_PATH: dbPath,
    })
  );

  try {
    await waitForServerReady(port, child);
    const baseUrl = `http://127.0.0.1:${port}`;

    const statusRes = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(statusRes.status, 200);
    assert.deepEqual(await statusRes.json(), {
      authEnabled: false,
      authenticated: true,
    });

    const stateRes = await fetch(`${baseUrl}/api/hub/state`);
    assert.equal(stateRes.status, 200);
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('start-pod.sh validates CLOUD_GPU_AUTH_TOKEN / NORTHBARN_API_TOKEN fail-fast, pins upstream dependencies, defaults to headless :8188 worker mode, and gates :3000 Hub behind START_POD_HOST_HUB=1', () => {
  const scriptPath = path.join(REPO_ROOT, 'start-pod.sh');
  const script = fs.readFileSync(scriptPath, 'utf8');

  // Preserve LF line endings
  assert.equal(script.includes('\r\n'), false);

  // Fail-fast CLOUD_GPU_AUTH_TOKEN / NORTHBARN_API_TOKEN validation right after VRAM check and before downloading/cloning/installing/launching
  const vramCheckIdx = script.indexOf('nvidia-smi');
  const cloudTokenIdx = script.indexOf('CLOUD_GPU_AUTH_TOKEN');
  const tokenCheckIdx = script.indexOf('NORTHBARN_API_TOKEN');
  const curlIdx = script.indexOf('curl ');
  const gitCloneIdx = script.indexOf('git clone');
  const comfyLaunchIdx = script.indexOf('main.py');
  const npmCiIdx = script.indexOf('npm ci');
  assert.ok(vramCheckIdx >= 0);
  assert.ok(cloudTokenIdx > vramCheckIdx);
  assert.ok(tokenCheckIdx > cloudTokenIdx);
  assert.ok(curlIdx > tokenCheckIdx);
  assert.ok(tokenCheckIdx < gitCloneIdx);
  assert.ok(tokenCheckIdx < comfyLaunchIdx);
  assert.ok(tokenCheckIdx < npmCiIdx);

  // Zero hardcoded AJ83 fallback
  assert.equal(script.includes('AJ83'), false);
  assert.equal(script.includes('export HF_USER="${HF_USER:-}"'), true);

  // No unverified curl | bash or NodeSource setup script
  assert.equal(/curl[^\n|]*\|\s*(?:ba)?sh/i.test(script), false);
  assert.equal(script.includes('deb.nodesource.com/setup_'), false);

  // Pinned, SHA-256-verified official Node.js 22 LTS tarball
  assert.match(script, /NODE_VERSION="22\.\d+\.\d+"/);
  assert.match(script, /NODE_SHA256_X64="[0-9a-f]{64}"/);
  assert.match(script, /NODE_SHA256_ARM64="[0-9a-f]{64}"/);
  assert.equal(script.includes('sha256sum -c -'), true);

  // Pinned 40-hex commit SHAs for ComfyUI and all three custom nodes with detached checkout + HEAD verification
  assert.match(script, /COMFYUI_COMMIT="[0-9a-f]{40}"/);
  assert.match(script, /VHS_COMMIT="[0-9a-f]{40}"/);
  assert.match(script, /KJNODES_COMMIT="[0-9a-f]{40}"/);
  assert.match(script, /SEEDVR2_COMMIT="[0-9a-f]{40}"/);
  assert.equal(script.includes('checkout --detach'), true);
  assert.equal(script.includes('rev-parse HEAD'), true);

  // Lockfile and hash enforcement for npm and pip
  assert.equal(script.includes('npm ci'), true);
  assert.equal(script.includes('npm install'), false);
  assert.equal(
    script.includes('python3 -m pip install --no-cache-dir --require-hashes -r "${POD_REQUIREMENTS_LOCK}"'),
    true
  );
  assert.equal(/pip install[^\n]*\|\|\s*true/.test(script), false);

  const lockfilePath = path.join(REPO_ROOT, 'requirements-pod.lock');
  assert.equal(fs.existsSync(lockfilePath), true);
  const lockfile = fs.readFileSync(lockfilePath, 'utf8');
  assert.match(lockfile, /--hash=sha256:[0-9a-f]{64}/);

  // ComfyUI bound strictly to 127.0.0.1:8189 and --highvram omitted
  assert.equal(script.includes('--listen 127.0.0.1'), true);
  assert.equal(script.includes('--port 8189'), true);
  assert.equal(script.includes('--listen 0.0.0.0'), false);
  assert.equal(script.includes('--highvram \\\n'), false);
  assert.equal(
    script.includes('export CLOUD_GPU_COMFY_URL="http://127.0.0.1:8189"'),
    true
  );

  // Starts the :8188 -> :8189 Bearer-token reverse proxy and gates :3000 Hub behind START_POD_HOST_HUB=1
  assert.equal(script.includes('src/cloud-gpu/comfyAuthProxy.ts'), true);
  assert.equal(script.includes('0.0.0.0:8188 -> 127.0.0.1:8189'), true);
  assert.match(script, /if \[ "\$\{START_POD_HOST_HUB\}" = "1" \]; then[\s\S]*?npm run build[\s\S]*?exec npm start/);
});

async function rawHttpRequest(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
}): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  bodyText: string;
}> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            bodyText: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

test('resolveApiHostOriginConfig and validateApiRequestHostAndOrigin enforce loopback, NORTHBARN_ALLOWED_HOSTS, RunPod/Cloud Run, Origin, Sec-Fetch-Site, and Referer rules', () => {
  const localConfig = resolveApiHostOriginConfig({}, 3000);

  // Allowed loopback hosts on active port
  assert.equal(
    isHostAllowed(parseHostHeader('127.0.0.1:3000')!, localConfig),
    true
  );
  assert.equal(
    isHostAllowed(parseHostHeader('localhost:3000')!, localConfig),
    true
  );
  assert.equal(
    isHostAllowed(parseHostHeader('[::1]:3000')!, localConfig),
    true
  );

  // Wrong port or foreign host rejected
  assert.equal(
    isHostAllowed(parseHostHeader('127.0.0.1:4000')!, localConfig),
    false
  );
  assert.equal(
    isHostAllowed(parseHostHeader('rebind.example:3000')!, localConfig),
    false
  );
  assert.equal(parseHostHeader('evil.example/path'), null);
  assert.equal(parseHostHeader('evil.example:99999'), null);
  assert.equal(parseHostHeader('*'), null);

  // NORTHBARN_ALLOWED_HOSTS supports comma-separated hosts/URLs and ignores wildcards
  const customConfig = resolveApiHostOriginConfig(
    {
      NORTHBARN_ALLOWED_HOSTS:
        'studio.internal:3000, https://hub.northbarn.example, *, bad host',
    },
    3000
  );
  assert.equal(
    isHostAllowed(parseHostHeader('studio.internal:3000')!, customConfig),
    true
  );
  assert.equal(
    isHostAllowed(parseHostHeader('studio.internal:4000')!, customConfig),
    false
  );
  assert.equal(
    isHostAllowed(parseHostHeader('hub.northbarn.example')!, customConfig),
    true
  );
  assert.equal(
    isHostAllowed(parseHostHeader('hub.northbarn.example:443')!, customConfig),
    true
  );
  assert.equal(
    isHostAllowed(parseHostHeader('unlisted.example')!, customConfig),
    false
  );

  // RunPod & Cloud Run proxy hosts allowed without allowing foreign hosts
  const runpodConfig = resolveApiHostOriginConfig(
    { RUNPOD_POD_ID: 'podAbc123' },
    3000
  );
  assert.equal(
    isHostAllowed(
      parseHostHeader('podabc123-3000.proxy.runpod.net')!,
      runpodConfig
    ),
    true
  );
  assert.equal(
    isHostAllowed(parseHostHeader('rebind.example:3000')!, runpodConfig),
    false
  );

  const cloudRunConfig = resolveApiHostOriginConfig(
    {
      K_SERVICE: 'northbarn-studio',
      APP_URL: 'https://custom-hub.example.com',
    },
    8080
  );
  assert.equal(
    isHostAllowed(
      parseHostHeader('northbarn-studio-abc123-uc.a.run.app')!,
      cloudRunConfig
    ),
    true
  );
  assert.equal(
    isHostAllowed(parseHostHeader('custom-hub.example.com')!, cloudRunConfig),
    true
  );
  assert.equal(
    isHostAllowed(parseHostHeader('rebind.example:8080')!, cloudRunConfig),
    false
  );

  // Non-browser request (allowed Host, no Origin / Sec-Fetch-Site / Referer) is preserved
  assert.equal(
    validateApiRequestHostAndOrigin(
      { method: 'POST', headers: { host: '127.0.0.1:3000' } },
      localConfig
    ).ok,
    true
  );

  // Same-origin browser request succeeds
  assert.equal(
    validateApiRequestHostAndOrigin(
      {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3000',
          origin: 'http://127.0.0.1:3000',
          'sec-fetch-site': 'same-origin',
        },
      },
      localConfig
    ).ok,
    true
  );

  // Reverse-proxied HTTPS request matches Origin via x-forwarded-proto
  assert.equal(
    validateApiRequestHostAndOrigin(
      {
        method: 'POST',
        headers: {
          host: 'podabc123-3000.proxy.runpod.net',
          origin: 'https://podabc123-3000.proxy.runpod.net',
          'x-forwarded-proto': 'https',
          'sec-fetch-site': 'same-origin',
        },
      },
      runpodConfig
    ).ok,
    true
  );

  // Mismatched Origin (host or scheme) or Origin: null rejected with 403
  assert.equal(
    validateApiRequestHostAndOrigin(
      {
        method: 'GET',
        headers: {
          host: '127.0.0.1:3000',
          origin: 'https://untrusted.example',
        },
      },
      localConfig
    ).status,
    403
  );
  assert.equal(
    validateApiRequestHostAndOrigin(
      {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3000',
          origin: 'https://127.0.0.1:3000',
        },
      },
      localConfig
    ).status,
    403
  );
  assert.equal(
    validateApiRequestHostAndOrigin(
      {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3000',
          origin: 'null',
        },
      },
      localConfig
    ).status,
    403
  );

  // State-changing Sec-Fetch-Site: cross-site rejected with 403
  assert.equal(
    validateApiRequestHostAndOrigin(
      {
        method: 'DELETE',
        headers: {
          host: '127.0.0.1:3000',
          'sec-fetch-site': 'cross-site',
        },
      },
      localConfig
    ).status,
    403
  );

  // State-changing request without Origin but with cross-origin Referer rejected with 403
  assert.equal(
    validateApiRequestHostAndOrigin(
      {
        method: 'PUT',
        headers: {
          host: '127.0.0.1:3000',
          referer: 'https://evil.example/page',
        },
      },
      localConfig
    ).status,
    403
  );

  // State-changing request without Origin but with same-origin Referer allowed
  assert.equal(
    validateApiRequestHostAndOrigin(
      {
        method: 'PUT',
        headers: {
          host: '127.0.0.1:3000',
          referer: 'http://127.0.0.1:3000/studio',
        },
      },
      localConfig
    ).ok,
    true
  );
});

test('server.ts enforces Host/Origin/CSRF validation on /api/* and returns HTTP 415 for non-image vault uploads', async () => {
  const port = await getFreePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-host-origin-'));
  const dbPath = path.join(tmpDir, 'hub.db');
  const vaultFilmDir = path.join(tmpDir, 'media', 'vault', 'film');

  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      NORTHBARN_DB_PATH: dbPath,
      NORTHBARN_ALLOWED_HOSTS: `studio.internal:${port},proxy.example.com`,
    })
  );

  try {
    await waitForServerReady(port, child);

    // 1. Allowed loopback hosts (127.0.0.1, localhost, [::1]) and NORTHBARN_ALLOWED_HOSTS succeed for non-browser CLI requests
    for (const allowedHost of [
      `127.0.0.1:${port}`,
      `localhost:${port}`,
      `[::1]:${port}`,
      `studio.internal:${port}`,
      'proxy.example.com',
    ]) {
      const res = await rawHttpRequest({
        port,
        method: 'GET',
        path: '/api/hub/sqlite-status',
        headers: { Host: allowedHost },
      });
      assert.equal(res.status, 200, `Expected 200 for allowed Host ${allowedHost}`);
      assert.notEqual(res.headers['access-control-allow-origin'], '*');
    }

    // 2. Foreign Host header rejected with HTTP 403 JSON on GET and POST
    const foreignGet = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/api/hub/sqlite-status',
      headers: { Host: `rebind.example:${port}` },
    });
    assert.equal(foreignGet.status, 403);
    assert.match(foreignGet.headers['content-type'] ?? '', /application\/json/);

    const pngMarker = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const foreignUpload = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/vault/images/upload?studioId=film',
      headers: {
        Host: `rebind.example:${port}`,
        Origin: 'https://untrusted.example',
        'Content-Type': 'text/plain',
      },
      body: pngMarker,
    });
    assert.equal(foreignUpload.status, 403);
    assert.equal(fs.existsSync(vaultFilmDir), false);

    // 3. Cross-origin Origin header rejected with HTTP 403 JSON
    const crossOriginGet = await rawHttpRequest({
      port,
      method: 'GET',
      path: '/api/hub/sqlite-status',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: 'https://untrusted.example',
      },
    });
    assert.equal(crossOriginGet.status, 403);

    const crossOriginPost = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/vault/images/upload?studioId=film',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: 'https://untrusted.example',
        'Content-Type': 'text/plain',
      },
      body: pngMarker,
    });
    assert.equal(crossOriginPost.status, 403);
    assert.equal(fs.existsSync(vaultFilmDir), false);

    // 4. Sec-Fetch-Site: cross-site and absent-Origin mismatched Referer rejected with HTTP 403 on state-changing requests
    const crossSitePut = await rawHttpRequest({
      port,
      method: 'PUT',
      path: '/api/hub/rooms/film',
      headers: {
        Host: `127.0.0.1:${port}`,
        'Sec-Fetch-Site': 'cross-site',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ projectTitle: 'CSRF_BLOCKED' }),
    });
    assert.equal(crossSitePut.status, 403);

    const foreignRefererPut = await rawHttpRequest({
      port,
      method: 'PUT',
      path: '/api/hub/rooms/film',
      headers: {
        Host: `127.0.0.1:${port}`,
        Referer: 'https://evil.example/form',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ projectTitle: 'REFERER_BLOCKED' }),
    });
    assert.equal(foreignRefererPut.status, 403);

    // 5. text/plain on POST /api/vault/images/upload rejected with HTTP 415 and writes no file
    const textPlainUpload = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/vault/images/upload?studioId=film',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        'Content-Type': 'text/plain',
      },
      body: pngMarker,
    });
    assert.equal(textPlainUpload.status, 415);
    assert.match(textPlainUpload.headers['content-type'] ?? '', /application\/json/);
    assert.equal(fs.existsSync(vaultFilmDir), false);

    // 6. Same-origin image/png upload succeeds with HTTP 200 and saves the PNG file
    const validPngUpload = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/vault/images/upload?studioId=film',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'image/png',
      },
      body: pngMarker,
    });
    assert.equal(validPngUpload.status, 200);
    const uploadJson = JSON.parse(validPngUpload.bodyText) as {
      ok: boolean;
      image?: { url?: string; fileName?: string };
    };
    assert.equal(uploadJson.ok, true);
    assert.ok(uploadJson.image?.fileName);
    assert.equal(
      fs.existsSync(path.join(vaultFilmDir, uploadJson.image!.fileName!)),
      true
    );
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
