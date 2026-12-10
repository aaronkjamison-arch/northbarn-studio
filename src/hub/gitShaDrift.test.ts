import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  computeBackendDrift,
  createDiskGitShaResolver,
  normalizeGitSha,
  readDiskGitSha,
  resolveBootGitSha,
} from './gitShaDrift';
import {
  evaluateFrontendBackendGitDrift,
  type ClientSqliteHubStatus,
} from './studioSqlitePersistence';
import { NorthBarnTopBar } from '../components/northbarn/NorthBarnTopBar';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runGit(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'NorthBarn Test',
      GIT_AUTHOR_EMAIL: 'test@northbarn.local',
      GIT_COMMITTER_NAME: 'NorthBarn Test',
      GIT_COMMITTER_EMAIL: 'test@northbarn.local',
    },
  }).trim();
}

function makeBaseStatus(
  overrides: Partial<ClientSqliteHubStatus> = {}
): ClientSqliteHubStatus {
  return {
    engine: 'node:sqlite',
    dbPath: '/tmp/northbarn-hub.db',
    runpodTargetDbPath: '/workspace/data/northbarn-hub.db',
    journalMode: 'wal',
    foreignKeysEnabled: true,
    strictTables: ['studio_rooms', 'continuity_entities', 'agent_memories'],
    counts: { rooms: 3, entities: 1, memories: 0, total: 4 },
    ...overrides,
  };
}

test('normalizeGitSha handles CRLF/LF trimming and rejects invalid strings', () => {
  assert.equal(normalizeGitSha('2315c8f\r\n'), '2315c8f');
  assert.equal(normalizeGitSha('  a1b2c3d\n'), 'a1b2c3d');
  assert.equal(normalizeGitSha(''), null);
  assert.equal(normalizeGitSha('not-a-sha'), null);
  assert.equal(normalizeGitSha(null), null);
  assert.equal(normalizeGitSha(undefined), null);
});

test('gitShaDrift detects matching SHAs (backendDrift: false) and post-pull SHA mismatch (backendDrift: true) with TTL cache', async () => {
  const repoDir = makeTempDir('northbarn-git-drift-');
  try {
    runGit(repoDir, ['init']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'initial\n', 'utf8');
    runGit(repoDir, ['add', 'README.md']);
    runGit(repoDir, ['commit', '-m', 'Initial commit']);

    const bootGitSha = resolveBootGitSha(repoDir);
    assert.ok(bootGitSha && /^[0-9a-f]{7,}$/i.test(bootGitSha));

    let fakeNow = 10_000;
    let readCalls = 0;
    const getDiskGitSha = createDiskGitShaResolver({
      cwd: repoDir,
      ttlMs: 5000,
      now: () => fakeNow,
      readSha: async () => {
        readCalls += 1;
        return readDiskGitSha(repoDir);
      },
    });

    // Matching SHAs -> backendDrift: false
    const diskSha1 = await getDiskGitSha();
    assert.equal(diskSha1, bootGitSha);
    assert.equal(computeBackendDrift(bootGitSha, diskSha1), false);
    assert.equal(readCalls, 1);

    // Simulate a git pull creating a new HEAD commit on disk
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'pulled update\n', 'utf8');
    runGit(repoDir, ['add', 'README.md']);
    runGit(repoDir, ['commit', '-m', 'Simulated git pull commit']);

    // Within 5-second TTL, cached value is returned without re-reading
    fakeNow += 2000;
    const cachedDiskSha = await getDiskGitSha();
    assert.equal(cachedDiskSha, bootGitSha);
    assert.equal(readCalls, 1);

    // After 5-second TTL expires, new on-disk SHA is detected -> backendDrift: true
    fakeNow += 4000;
    const diskSha2 = await getDiskGitSha();
    assert.ok(diskSha2 && /^[0-9a-f]{7,}$/i.test(diskSha2));
    assert.notEqual(diskSha2, bootGitSha);
    assert.equal(computeBackendDrift(bootGitSha, diskSha2), true);
    assert.equal(readCalls, 2);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('gitShaDrift falls back gracefully to null outside a .git checkout', async () => {
  const nonGitDir = makeTempDir('northbarn-nogit-');
  try {
    const bootGitSha = resolveBootGitSha(nonGitDir);
    const diskGitSha = await readDiskGitSha(nonGitDir);
    assert.equal(bootGitSha, null);
    assert.equal(diskGitSha, null);
    assert.equal(computeBackendDrift(bootGitSha, diskGitSha), false);

    const resolver = createDiskGitShaResolver({ cwd: nonGitDir, ttlMs: 5000 });
    assert.equal(await resolver(), null);
  } finally {
    fs.rmSync(nonGitDir, { recursive: true, force: true });
  }
});

test('evaluateFrontendBackendGitDrift handles matching SHAs, backendDrift, client/server mismatch, and null fallback', () => {
  const matched = evaluateFrontendBackendGitDrift(
    makeBaseStatus({
      bootGitSha: '2315c8f',
      diskGitSha: '2315c8f',
      backendDrift: false,
    }),
    '2315c8f'
  );
  assert.equal(matched.drifted, false);
  assert.equal(matched.message, null);

  const backendDrifted = evaluateFrontendBackendGitDrift(
    makeBaseStatus({
      bootGitSha: '2315c8f',
      diskGitSha: '9f8e7d6',
      backendDrift: true,
    }),
    '2315c8f'
  );
  assert.equal(backendDrifted.drifted, true);
  assert.equal(
    backendDrifted.message,
    'Backend server out of sync (running 2315c8f vs 9f8e7d6 on disk) — restart server to load latest routes.'
  );

  const clientServerMismatch = evaluateFrontendBackendGitDrift(
    makeBaseStatus({
      bootGitSha: '2315c8f',
      diskGitSha: null,
      backendDrift: false,
    }),
    'abc1234'
  );
  assert.equal(clientServerMismatch.drifted, true);
  assert.equal(
    clientServerMismatch.message,
    'Backend server out of sync (running 2315c8f vs abc1234 on disk) — restart server to load latest routes.'
  );

  const outsideGit = evaluateFrontendBackendGitDrift(
    makeBaseStatus({
      bootGitSha: null,
      diskGitSha: null,
      backendDrift: false,
    }),
    null
  );
  assert.equal(outsideGit.drifted, false);
  assert.equal(outsideGit.message, null);
});

test('NorthBarnTopBar pre-mounts alert StatusRegion and renders Dual-Theme drift banner with >=44px Recheck Sync button', () => {
  const noop = () => {};
  const baseProps = {
    activeRoute: 'hub' as const,
    activeRoom: null,
    onNavigateRoute: noop,
    onSelectStage: noop,
    onApproveCurrentStage: noop,
    onToggleGuide: noop,
    snapDockOpen: false,
    snapDockTab: 'jarvis' as const,
    onToggleSnapTab: noop,
    hubJarvisOpen: false,
    onToggleHubJarvis: noop,
    onOpenHistoryModal: noop,
    onOpen3DCinemaStage: noop,
    onOpen3DSculptor: noop,
    onOpen3DGameEngine: noop,
    driveConnected: false,
    onGoogleSignIn: noop,
  };

  // At rest (no drift): alert live region stays mounted and collapsed
  const cleanHtml = renderToStaticMarkup(
    React.createElement(NorthBarnTopBar, {
      ...baseProps,
      backendDriftWarning: null,
      onRecheckSync: noop,
    })
  );
  assert.match(cleanHtml, /role="alert"[^>]*aria-live="assertive"[^>]*!m-0/);
  assert.doesNotMatch(cleanHtml, /Backend server out of sync/);
  assert.doesNotMatch(cleanHtml, /Recheck Sync/);

  // Drift active: high-contrast Dual-Theme alert banner + >=44px Recheck Sync button with .studio-focus-ring
  const warningMsg =
    'Backend server out of sync (running 2315c8f vs 9f8e7d6 on disk) — restart server to load latest routes.';
  const driftHtml = renderToStaticMarkup(
    React.createElement(NorthBarnTopBar, {
      ...baseProps,
      backendDriftWarning: warningMsg,
      onRecheckSync: noop,
    })
  );
  assert.match(driftHtml, /role="alert"[^>]*aria-live="assertive"/);
  assert.match(driftHtml, /bg-\[var\(--color-status-danger-bg\)\]/);
  assert.match(driftHtml, /text-\[var\(--color-status-danger-ink\)\]/);
  assert.match(driftHtml, /min-h-\[44px\]/);
  assert.match(
    driftHtml,
    /Backend server out of sync \(running 2315c8f vs 9f8e7d6 on disk\) — restart server to load latest routes\./
  );
  assert.match(
    driftHtml,
    /<button[^>]*class="[^"]*min-h-\[44px\][^"]*studio-focus-ring[^"]*"[^>]*>Recheck Sync<\/button>/
  );
});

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

async function stopChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // already exited
      }
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

test('GET /api/hub/sqlite-status returns bootGitSha, diskGitSha, serverStartedAt, backendDrift, and X-NorthBarn-Boot-Sha header', async () => {
  const tmpDir = makeTempDir('northbarn-status-sha-');
  const port = await getFreePort();
  const dbPath = path.join(tmpDir, 'test-hub.db');
  const distDir = path.join(tmpDir, 'dist');
  const emptyDotenv = path.join(tmpDir, '.env.empty');
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html></html>', 'utf8');
  fs.writeFileSync(emptyDotenv, '', 'utf8');

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DOTENV_CONFIG_PATH: emptyDotenv,
    NORTHBARN_DB_PATH: dbPath,
    NORTHBARN_DIST_DIR: distDir,
    NODE_ENV: 'production',
    PORT: String(port),
    HOST: '127.0.0.1',
  };

  const child = spawn(process.execPath, [TSX_CLI, 'server.ts'], {
    cwd: REPO_ROOT,
    env,
    shell: false,
  });

  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString('utf8');
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString('utf8');
  });

  try {
    const deadline = Date.now() + 20_000;
    let res: Response | null = null;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Server exited early (${child.exitCode}):\n${logs}`);
      }
      try {
        const candidate = await fetch(`http://127.0.0.1:${port}/api/hub/sqlite-status`);
        if (candidate.ok) {
          res = candidate;
          break;
        }
      } catch {
        // booting
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    assert.ok(res, `Timed out waiting for server on port ${port}:\n${logs}`);
    const body = (await res.json()) as ClientSqliteHubStatus;
    const expectedSha = resolveBootGitSha(REPO_ROOT);

    assert.equal(body.bootGitSha, expectedSha);
    assert.equal(body.diskGitSha, expectedSha);
    assert.equal(body.backendDrift, false);
    assert.equal(typeof body.serverStartedAt, 'string');
    assert.ok(!Number.isNaN(Date.parse(body.serverStartedAt ?? '')));
    if (expectedSha) {
      assert.equal(res.headers.get('x-northbarn-boot-sha'), expectedSha);
    }
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
