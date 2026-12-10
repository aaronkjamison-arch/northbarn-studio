import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const START_POD_PATH = path.join(REPO_ROOT, 'start-pod.sh');

const SYSTEM_BASE_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

function makeExecutable(filePath: string, content: string): void {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to allocate ephemeral port')));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

function createFakeWorkspaceAndHub(
  tmpDir: string,
  options: {
    comfyMode: 'healthy' | 'exit-immediately';
    proxyMode: 'healthy-401' | 'exit-immediately';
    pipFails?: boolean;
    depsInstalled?: boolean;
    vramOutput?: string;
    includeNvidiaSmi?: boolean;
  }
): {
  binDir: string;
  workspaceDir: string;
  hubDir: string;
  comfyPidFile: string;
  proxyPidFile: string;
} {
  const binDir = path.join(tmpDir, 'bin');
  const workspaceDir = path.join(tmpDir, 'workspace');
  const hubDir = path.join(tmpDir, 'hub');
  const comfyDir = path.join(workspaceDir, 'ComfyUI');
  const comfyPidFile = path.join(tmpDir, 'comfy.pid');
  const proxyPidFile = path.join(tmpDir, 'proxy.pid');

  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-VideoHelperSuite'), {
    recursive: true,
  });
  fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-KJNodes'), {
    recursive: true,
  });
  fs.mkdirSync(path.join(comfyDir, 'custom_nodes', 'ComfyUI-SeedVR2_VideoUpscaler'), {
    recursive: true,
  });
  fs.mkdirSync(path.join(hubDir, 'node_modules', 'tsx', 'dist'), {
    recursive: true,
  });
  fs.mkdirSync(path.join(hubDir, 'src', 'cloud-gpu'), { recursive: true });

  fs.copyFileSync(START_POD_PATH, path.join(hubDir, 'start-pod.sh'));
  fs.chmodSync(path.join(hubDir, 'start-pod.sh'), 0o755);
  fs.writeFileSync(path.join(hubDir, 'package.json'), '{"name":"test-hub"}\n');
  fs.writeFileSync(path.join(hubDir, 'package-lock.json'), '{}\n');
  fs.writeFileSync(path.join(hubDir, 'requirements-pod.lock'), '# lock\n');
  fs.writeFileSync(path.join(comfyDir, 'main.py'), '# mock comfy\n');

  // Ensure node_modules is newer than package.json/package-lock.json so npm ci is skipped.
  const futureTime = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(hubDir, 'node_modules'), futureTime, futureTime);

  if (options.depsInstalled) {
    fs.writeFileSync(path.join(comfyDir, '.deps_installed'), '');
  }

  // Symlink real node into binDir so PATH works even when restricted.
  fs.symlinkSync(process.execPath, path.join(binDir, 'node'));

  if (options.includeNvidiaSmi !== false) {
    const vramOutput = options.vramOutput ?? '49140';
    makeExecutable(
      path.join(binDir, 'nvidia-smi'),
      `#!/usr/bin/env bash
if [[ "$*" == *"memory.total"* ]]; then
  printf '%s\\n' ${JSON.stringify(vramOutput)}
else
  echo "NVIDIA RTX 6000 Ada Generation"
fi
`
    );
  }

  // Mock git that satisfies sync_pinned_repo without network access.
  makeExecutable(
    path.join(binDir, 'git'),
    `#!/usr/bin/env bash
if [ "$1" = "-C" ]; then
  TARGET="$2"
  shift 2
fi
case "$1" in
  cat-file)
    exit 0
    ;;
  checkout)
    printf '%s' "$3" > "\${TARGET}/.mock_head"
    exit 0
    ;;
  rev-parse)
    cat "\${TARGET}/.mock_head"
    exit 0
    ;;
  *)
    exit 0
    ;;
esac
`
  );

  // Mock python3 for pip install, sageattention probe, and ComfyUI main.py.
  makeExecutable(
    path.join(binDir, 'python3'),
    `#!/usr/bin/env bash
if [ "$1" = "-m" ] && [ "$2" = "pip" ]; then
  ${options.pipFails ? 'echo "pip hash mismatch error" >&2; exit 1' : 'exit 0'}
fi
if [ "$1" = "-c" ]; then
  exit 1
fi
if [[ "$1" == *"main.py" ]]; then
  printf '%s' "$$" > ${JSON.stringify(comfyPidFile)}
  ${
    options.comfyMode === 'exit-immediately'
      ? `echo "FATAL: ComfyUI failed to initialize CUDA"
exit 1`
      : `PORT="\${MOCK_COMFY_PORT:-8189}"
  exec node -e '
    const http = require("node:http");
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    server.listen(Number(process.argv[1]), "127.0.0.1");
  ' "$PORT"`
  }
fi
exit 0
`
  );

  // Mock tsx cli.mjs invoked by `node .../tsx/dist/cli.mjs .../comfyAuthProxy.ts`.
  fs.writeFileSync(
    path.join(hubDir, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    options.proxyMode === 'exit-immediately'
      ? `console.error('FATAL: ComfyUI proxy failed to bind port');
process.exit(1);
`
      : `import fs from 'node:fs';
import http from 'node:http';
fs.writeFileSync(${JSON.stringify(proxyPidFile)}, String(process.pid));
const port = Number(process.env.MOCK_PROXY_PORT || '8188');
const server = http.createServer((_req, res) => {
  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Authentication required.' }));
});
server.listen(port, '127.0.0.1');
`
  );

  // Mock npm so `npm run build` succeeds and `exec npm start` exits cleanly after stopping children.
  makeExecutable(
    path.join(binDir, 'npm'),
    `#!/usr/bin/env bash
if [ "$1" = "run" ] && [ "$2" = "build" ]; then
  exit 0
fi
if [ "$1" = "start" ]; then
  echo "MOCK_HUB_STARTED"
  exit 0
fi
exit 0
`
  );

  return { binDir, workspaceDir, hubDir, comfyPidFile, proxyPidFile };
}

test('start-pod.sh omits --highvram on main.py and never uses || true on pip install', () => {
  const script = fs.readFileSync(START_POD_PATH, 'utf8');

  const comfyLaunchMatch = script.match(/nohup python3 "\$\{COMFY_DIR\}\/main\.py"[\s\S]*?&/);
  assert.ok(comfyLaunchMatch, 'expected Headless ComfyUI launch block in start-pod.sh');
  assert.ok(
    !comfyLaunchMatch[0].includes('--highvram'),
    'start-pod.sh must never pass --highvram to ComfyUI main.py'
  );

  const pipLines = script
    .split('\n')
    .filter((line) => line.includes('pip install'));
  assert.ok(pipLines.length > 0, 'expected pip install command in start-pod.sh');
  for (const line of pipLines) {
    assert.ok(
      !line.includes('|| true'),
      `pip install must fail closed without || true: ${line}`
    );
  }
});

test('start-pod.sh fails closed with exit 1 when nvidia-smi is missing', (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX bash pod boot test requires Linux/POSIX bash');
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-startpod-novram-'));
  try {
    // Build a minimal PATH directory containing bash essentials but no nvidia-smi.
    const safeBin = path.join(tmpDir, 'safe-bin');
    fs.mkdirSync(safeBin, { recursive: true });
    for (const tool of ['dirname', 'head', 'tr', 'mkdir', 'cat']) {
      for (const dir of ['/usr/bin', '/bin']) {
        const candidate = path.join(dir, tool);
        if (fs.existsSync(candidate)) {
          fs.symlinkSync(candidate, path.join(safeBin, tool));
          break;
        }
      }
    }

    const result = spawnSync('/bin/bash', [START_POD_PATH], {
      encoding: 'utf8',
      env: {
        PATH: safeBin,
        WORKSPACE_DIR: path.join(tmpDir, 'workspace'),
        NORTHBARN_API_TOKEN: 'test-token',
      },
    });

    assert.equal(result.status, 1);
    assert.match(result.stderr, /nvidia-smi not found/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('start-pod.sh fails closed when nvidia-smi returns empty, non-numeric, or < 44000 MiB VRAM', (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX bash pod boot test requires Linux/POSIX bash');
    return;
  }
  const cases = [
    { label: 'empty output', vram: '', expectedError: /numeric GPU VRAM/i },
    { label: 'non-numeric output', vram: 'N/A', expectedError: /numeric GPU VRAM/i },
    { label: 'below 44000 MiB', vram: '24576', expectedError: /only 24576 MiB/i },
  ];

  for (const testCase of cases) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-startpod-vram-'));
    try {
      const { binDir, workspaceDir, hubDir } = createFakeWorkspaceAndHub(tmpDir, {
        comfyMode: 'healthy',
        proxyMode: 'healthy-401',
        vramOutput: testCase.vram,
      });

      const result = spawnSync('bash', [path.join(hubDir, 'start-pod.sh')], {
        encoding: 'utf8',
        env: {
          PATH: `${binDir}:${SYSTEM_BASE_PATH}`,
          WORKSPACE_DIR: workspaceDir,
          NORTHBARN_API_TOKEN: 'test-token',
        },
      });

      assert.equal(
        result.status,
        1,
        `expected exit 1 for ${testCase.label}, got ${result.status}`
      );
      assert.match(result.stderr, testCase.expectedError);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('start-pod.sh stops boot on pip install failure without writing .deps_installed', (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX bash pod boot test requires Linux/POSIX bash');
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-startpod-pip-'));
  try {
    const { binDir, workspaceDir, hubDir } = createFakeWorkspaceAndHub(tmpDir, {
      comfyMode: 'healthy',
      proxyMode: 'healthy-401',
      pipFails: true,
      depsInstalled: false,
    });

    const result = spawnSync('bash', [path.join(hubDir, 'start-pod.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${binDir}:${SYSTEM_BASE_PATH}`,
        WORKSPACE_DIR: workspaceDir,
        NORTHBARN_API_TOKEN: 'test-token',
      },
    });

    assert.notEqual(result.status, 0);
    assert.equal(
      fs.existsSync(path.join(workspaceDir, 'ComfyUI', '.deps_installed')),
      false,
      '.deps_installed must not be created when pip install fails'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('start-pod.sh exits 1 and prints comfyui.log tail when ComfyUI exits early', async (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX bash pod boot test requires Linux/POSIX bash');
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-startpod-dead-comfy-'));
  try {
    const upstreamPort = await getFreePort();
    const proxyPort = await getFreePort();
    const { binDir, workspaceDir, hubDir } = createFakeWorkspaceAndHub(tmpDir, {
      comfyMode: 'exit-immediately',
      proxyMode: 'healthy-401',
      depsInstalled: true,
    });

    const result = spawnSync('bash', [path.join(hubDir, 'start-pod.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${binDir}:${SYSTEM_BASE_PATH}`,
        WORKSPACE_DIR: workspaceDir,
        NORTHBARN_API_TOKEN: 'test-token',
        MOCK_COMFY_PORT: String(upstreamPort),
        MOCK_PROXY_PORT: String(proxyPort),
        COMFY_PROBE_URL: `http://127.0.0.1:${upstreamPort}/`,
        PROXY_PROBE_URL: `http://127.0.0.1:${proxyPort}/`,
        POD_READY_TIMEOUT_SEC: '5',
        POD_READY_POLL_INTERVAL_SEC: '0.1',
      },
    });

    assert.equal(result.status, 1);
    assert.match(result.stderr, /Headless ComfyUI.*exited before becoming ready/i);
    assert.match(result.stderr, /FATAL: ComfyUI failed to initialize CUDA/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('start-pod.sh exits 1, prints proxy log tail, and terminates surviving ComfyUI when proxy dies', async (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX bash pod boot test requires Linux/POSIX bash');
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-startpod-dead-proxy-'));
  try {
    const upstreamPort = await getFreePort();
    const proxyPort = await getFreePort();
    const { binDir, workspaceDir, hubDir, comfyPidFile } =
      createFakeWorkspaceAndHub(tmpDir, {
        comfyMode: 'healthy',
        proxyMode: 'exit-immediately',
        depsInstalled: true,
      });

    const result = spawnSync('bash', [path.join(hubDir, 'start-pod.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${binDir}:${SYSTEM_BASE_PATH}`,
        WORKSPACE_DIR: workspaceDir,
        NORTHBARN_API_TOKEN: 'test-token',
        MOCK_COMFY_PORT: String(upstreamPort),
        MOCK_PROXY_PORT: String(proxyPort),
        COMFY_PROBE_URL: `http://127.0.0.1:${upstreamPort}/`,
        PROXY_PROBE_URL: `http://127.0.0.1:${proxyPort}/`,
        POD_READY_TIMEOUT_SEC: '5',
        POD_READY_POLL_INTERVAL_SEC: '0.1',
      },
    });

    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /ComfyUI Bearer-token proxy.*exited before becoming ready/i
    );
    assert.match(result.stderr, /FATAL: ComfyUI proxy failed to bind port/);

    assert.ok(fs.existsSync(comfyPidFile), 'expected ComfyUI PID file to exist');
    const comfyPid = Number(fs.readFileSync(comfyPidFile, 'utf8').trim());
    assert.ok(Number.isInteger(comfyPid) && comfyPid > 0);
    assert.throws(
      () => process.kill(comfyPid, 0),
      'expected surviving ComfyUI process to be terminated on proxy failure'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('start-pod.sh defaults to pure headless :8188 worker mode with CLOUD_GPU_AUTH_TOKEN or NORTHBARN_API_TOKEN without starting :3000 Hub', async (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX bash pod boot test requires Linux/POSIX bash');
    return;
  }

  for (const tokenEnv of [
    { label: 'CLOUD_GPU_AUTH_TOKEN', env: { CLOUD_GPU_AUTH_TOKEN: '  cloud-gpu-secret  ' } },
    { label: 'NORTHBARN_API_TOKEN fallback', env: { NORTHBARN_API_TOKEN: '  northbarn-secret  ' } },
  ]) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-startpod-headless-'));
    try {
      const upstreamPort = await getFreePort();
      const proxyPort = await getFreePort();
      const { binDir, workspaceDir, hubDir } = createFakeWorkspaceAndHub(tmpDir, {
        comfyMode: 'healthy',
        proxyMode: 'healthy-401',
        depsInstalled: true,
      });

      const result = spawnSync('bash', [path.join(hubDir, 'start-pod.sh')], {
        encoding: 'utf8',
        env: {
          PATH: `${binDir}:${SYSTEM_BASE_PATH}`,
          WORKSPACE_DIR: workspaceDir,
          ...tokenEnv.env,
          START_POD_EXIT_AFTER_READY: '1',
          MOCK_COMFY_PORT: String(upstreamPort),
          MOCK_PROXY_PORT: String(proxyPort),
          COMFY_PROBE_URL: `http://127.0.0.1:${upstreamPort}/`,
          PROXY_PROBE_URL: `http://127.0.0.1:${proxyPort}/`,
          POD_READY_TIMEOUT_SEC: '5',
          POD_READY_POLL_INTERVAL_SEC: '0.1',
        },
      });

      assert.equal(
        result.status,
        0,
        `${tokenEnv.label} failed:\nstderr:\n${result.stderr}\nstdout:\n${result.stdout}`
      );
      assert.match(result.stdout, /Headless ComfyUI is ready/);
      assert.match(result.stdout, /ComfyUI Bearer-token proxy is ready/);
      assert.match(result.stdout, /Pure Headless 48 GB RunPod Worker ready/);
      assert.doesNotMatch(
        result.stdout,
        /MOCK_HUB_STARTED/,
        'Default headless worker mode must NOT start :3000 Hub'
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('start-pod.sh fails closed when neither CLOUD_GPU_AUTH_TOKEN nor NORTHBARN_API_TOKEN is set, or when START_POD_HOST_HUB=1 lacks NORTHBARN_API_TOKEN', (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX bash pod boot test requires Linux/POSIX bash');
    return;
  }

  const cases = [
    {
      label: 'missing both tokens',
      env: {},
      expected: /CLOUD_GPU_AUTH_TOKEN or NORTHBARN_API_TOKEN must be set/i,
    },
    {
      label: 'whitespace-only tokens',
      env: { CLOUD_GPU_AUTH_TOKEN: '   ', NORTHBARN_API_TOKEN: '\t' },
      expected: /CLOUD_GPU_AUTH_TOKEN or NORTHBARN_API_TOKEN must be set/i,
    },
    {
      label: 'START_POD_HOST_HUB=1 without NORTHBARN_API_TOKEN',
      env: { CLOUD_GPU_AUTH_TOKEN: 'only-proxy-token', START_POD_HOST_HUB: '1' },
      expected: /NORTHBARN_API_TOKEN must be set when START_POD_HOST_HUB=1/i,
    },
  ];

  for (const tc of cases) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-startpod-notoken-'));
    try {
      const { binDir, workspaceDir, hubDir } = createFakeWorkspaceAndHub(tmpDir, {
        comfyMode: 'healthy',
        proxyMode: 'healthy-401',
        depsInstalled: true,
      });
      const result = spawnSync('bash', [path.join(hubDir, 'start-pod.sh')], {
        encoding: 'utf8',
        env: {
          PATH: `${binDir}:${SYSTEM_BASE_PATH}`,
          WORKSPACE_DIR: workspaceDir,
          ...tc.env,
        },
      });
      assert.equal(result.status, 1, `Expected exit 1 for ${tc.label}`);
      assert.match(result.stderr, tc.expected);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('start-pod.sh treats HTTP 401 on proxy port as ready and reaches exec npm start when START_POD_HOST_HUB=1', async (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX bash pod boot test requires Linux/POSIX bash');
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-startpod-healthy-'));
  let comfyPid: number | null = null;
  let proxyPid: number | null = null;
  try {
    const upstreamPort = await getFreePort();
    const proxyPort = await getFreePort();
    const { binDir, workspaceDir, hubDir, comfyPidFile, proxyPidFile } =
      createFakeWorkspaceAndHub(tmpDir, {
        comfyMode: 'healthy',
        proxyMode: 'healthy-401',
        depsInstalled: true,
      });

    const result = spawnSync('bash', [path.join(hubDir, 'start-pod.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${binDir}:${SYSTEM_BASE_PATH}`,
        WORKSPACE_DIR: workspaceDir,
        NORTHBARN_API_TOKEN: 'test-token',
        START_POD_HOST_HUB: '1',
        MOCK_COMFY_PORT: String(upstreamPort),
        MOCK_PROXY_PORT: String(proxyPort),
        COMFY_PROBE_URL: `http://127.0.0.1:${upstreamPort}/`,
        PROXY_PROBE_URL: `http://127.0.0.1:${proxyPort}/`,
        POD_READY_TIMEOUT_SEC: '5',
        POD_READY_POLL_INTERVAL_SEC: '0.1',
      },
    });

    if (fs.existsSync(comfyPidFile)) {
      comfyPid = Number(fs.readFileSync(comfyPidFile, 'utf8').trim());
    }
    if (fs.existsSync(proxyPidFile)) {
      proxyPid = Number(fs.readFileSync(proxyPidFile, 'utf8').trim());
    }

    assert.equal(result.status, 0, `stderr:\n${result.stderr}\nstdout:\n${result.stdout}`);
    assert.match(result.stdout, /Headless ComfyUI is ready/);
    assert.match(result.stdout, /ComfyUI Bearer-token proxy is ready/);
    assert.match(result.stdout, /MOCK_HUB_STARTED/);
  } finally {
    for (const pid of [proxyPid, comfyPid]) {
      if (pid && Number.isInteger(pid)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // already exited
        }
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('start-pod.sh uses strict LF line endings and has no hardcoded AJ83 HF_USER default', () => {
  const raw = fs.readFileSync(START_POD_PATH, 'utf8');
  assert.equal(
    raw.includes('\r'),
    false,
    'start-pod.sh must preserve LF (\\n) line endings without CR (\\r)'
  );
  assert.doesNotMatch(
    raw,
    /AJ83/,
    'start-pod.sh must not hardcode AJ83 as a fallback HF_USER'
  );
  assert.match(
    raw,
    /^export HF_USER="\$\{HF_USER:-\}"$/m,
    'start-pod.sh must default HF_USER to empty string when unset'
  );
});
