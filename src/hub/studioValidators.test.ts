import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DomainValidationError,
  VALID_CLOUD_GPU_CARD_IDS,
  VALID_CLOUD_GPU_FOLDER_TYPES,
  VALID_CLOUD_PIPELINE_IDS,
  VALID_CONTINUITY_ENTITY_KINDS,
  VALID_DIRECTOR_MODES,
  VALID_GAME_RULE_FENCES,
  VALID_MEMORY_KINDS,
  VALID_MEMORY_ROLES,
  VALID_STUDIO_IDS,
  VALID_STUDIO_SCOPES,
  VALID_VACE_MOTION_PRESET_IDS,
  parseBeatNumber,
  parseCloudGpuCardId,
  parseCloudGpuFolderType,
  parseCloudGpuSubfolder,
  parseCloudPipelineId,
  parseContinuityEntityKind,
  parseDirectorMode,
  parseGameRuleFence,
  parseMemoryKind,
  parseMemoryRole,
  parseStudioId,
  parseStudioScope,
  parseVaceMotionPresetId,
} from './studioValidators';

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

  const fixtureDistDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(fixtureDistDir, { recursive: true });
  fs.writeFileSync(
    path.join(fixtureDistDir, 'index.html'),
    '<!doctype html><html><body>NorthBarn Validator Test Dist</body></html>',
    'utf8'
  );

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
      const res = await fetch(`http://127.0.0.1:${port}/api/hub/sqlite-status`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for server on port ${port}:\n${getLogs()}`);
}

async function stopChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited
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

test('studioValidators parses all canonical allowlists and throws DomainValidationError on invalid inputs', () => {
  for (const s of VALID_STUDIO_IDS) assert.equal(parseStudioId(s), s);
  for (const s of VALID_STUDIO_SCOPES) assert.equal(parseStudioScope(s), s);
  for (const m of VALID_DIRECTOR_MODES) assert.equal(parseDirectorMode(m), m);
  for (const f of VALID_GAME_RULE_FENCES) assert.equal(parseGameRuleFence(f), f);
  for (const k of VALID_CONTINUITY_ENTITY_KINDS) assert.equal(parseContinuityEntityKind(k), k);
  for (const k of VALID_MEMORY_KINDS) assert.equal(parseMemoryKind(k), k);
  for (const r of VALID_MEMORY_ROLES) assert.equal(parseMemoryRole(r), r);
  for (const c of VALID_CLOUD_GPU_CARD_IDS) assert.equal(parseCloudGpuCardId(c), c);
  for (const p of VALID_CLOUD_PIPELINE_IDS) assert.equal(parseCloudPipelineId(p), p);
  for (const v of VALID_VACE_MOTION_PRESET_IDS) assert.equal(parseVaceMotionPresetId(v), v);
  for (const t of VALID_CLOUD_GPU_FOLDER_TYPES) assert.equal(parseCloudGpuFolderType(t), t);

  // Beat numbers 1..MAX_BEAT_NUMBER (including >12 split clips) succeed; missing, 0, >MAX, floats, and non-numbers fail closed
  for (const beat of [1, 12, 13, 24, 96]) {
    assert.equal(parseBeatNumber(beat), beat);
  }
  for (const badBeat of [undefined, null, 0, 97, -1, 1.5, '1', 'abc', Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => parseBeatNumber(badBeat),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.statusCode === 400 &&
        err.field === 'beatNumber'
    );
  }

  // Subfolder accepts undefined, '', and safe relative paths; rejects traversal/bad chars
  assert.equal(parseCloudGpuSubfolder(undefined), '');
  assert.equal(parseCloudGpuSubfolder(''), '');
  assert.equal(parseCloudGpuSubfolder('takes/shot_01'), 'takes/shot_01');
  for (const badSub of ['../secret', 'takes/../etc', '/abs/path', 'a\\b', 'has space', 'takes/', 'a//b', 'a'.repeat(81), null, 42]) {
    assert.throws(
      () => parseCloudGpuSubfolder(badSub),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.statusCode === 400 &&
        err.field === 'subfolder'
    );
  }

  // Explicit invalid enum values throw DomainValidationError with allowedValues and HTTP body
  assert.throws(
    () => parseStudioScope('music', 'studioScope', { defaultValue: 'film' }),
    (err: unknown) => {
      assert.ok(err instanceof DomainValidationError);
      assert.equal(err.statusCode, 400);
      assert.equal(err.field, 'studioScope');
      assert.deepEqual(err.allowedValues, VALID_STUDIO_SCOPES);
      const body = err.toHttpErrorBody();
      assert.equal(body.field, 'studioScope');
      assert.deepEqual(body.allowedValues, VALID_STUDIO_SCOPES);
      return true;
    }
  );
  assert.throws(() => parseStudioId('hub'), DomainValidationError);
  assert.throws(() => parseDirectorMode('auto'), DomainValidationError);
  assert.throws(() => parseGameRuleFence('arcade'), DomainValidationError);
  assert.throws(() => parseContinuityEntityKind('weapon'), DomainValidationError);
  assert.throws(() => parseMemoryKind('system'), DomainValidationError);
  assert.throws(() => parseMemoryRole('assistant'), DomainValidationError);
  assert.throws(() => parseCloudGpuCardId('rtx4090'), DomainValidationError);
  assert.throws(() => parseCloudPipelineId('unknown_pipe'), DomainValidationError);
  assert.throws(() => parseVaceMotionPresetId('ultra_lock'), DomainValidationError);
  assert.throws(() => parseCloudGpuFolderType('input'), DomainValidationError);
});

test('server.ts fails closed with HTTP 400 on invalid studioScope, beatNumber, Cloud GPU params, and SQLite enums', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-validators-http-'));
  const dbPath = path.join(tmpDir, 'northbarn-hub.db');
  const port = await getFreePort();
  let logs = '';

  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      PORT: String(port),
      NORTHBARN_DB_PATH: dbPath,
    })
  );
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });

  try {
    await waitForServerReady(port, child, () => logs);
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. POST /api/jarvis/studio-chat rejects unknown studioScope with HTTP 400 (never defaults to film)
    for (const badScope of ['music', 'admin', '', null, 123]) {
      const res = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studioScope: badScope,
          message: 'Tell me about the Mirror Pond',
        }),
      });
      assert.equal(
        res.status,
        400,
        `Expected HTTP 400 for studioScope=${JSON.stringify(badScope)}, got ${res.status}`
      );
      const body = (await res.json()) as {
        error?: string;
        field?: string;
        allowedValues?: string[];
      };
      assert.equal(body.field, 'studioScope');
      assert.deepEqual(body.allowedValues, [...VALID_STUDIO_SCOPES]);
      assert.match(body.error ?? '', /studioScope/i);
    }

    // 2. POST /api/jarvis/critic-scene requires integer beatNumber in [1, MAX_BEAT_NUMBER]
    for (const badPayload of [
      { title: 'Missing beat' },
      { beatNumber: 0, title: 'Beat 0' },
      { beatNumber: 97, title: 'Beat 97' },
      { beatNumber: 1.5, title: 'Float beat' },
      { beatNumber: '3', title: 'String beat' },
      { beatNumber: 'invalid', title: 'Non-numeric beat' },
    ]) {
      const res = await fetch(`${baseUrl}/api/jarvis/critic-scene`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(badPayload),
      });
      assert.equal(
        res.status,
        400,
        `Expected HTTP 400 for critic-scene payload=${JSON.stringify(badPayload)}, got ${res.status}`
      );
      const body = (await res.json()) as { error?: string; field?: string };
      assert.equal(body.field, 'beatNumber');
      assert.match(body.error ?? '', /beatNumber/i);
    }

    // 3. POST /api/cloud-gpu/download-output rejects invalid subfolder and folderType with HTTP 400
    for (const badDownload of [
      { filename: 'frame.png', subfolder: '../secrets', folderType: 'output' },
      { filename: 'frame.png', subfolder: '/etc/passwd', folderType: 'output' },
      { filename: 'frame.png', subfolder: 'bad\\slash', folderType: 'output' },
      { filename: 'frame.png', subfolder: '', folderType: 'input' },
      { filename: 'frame.png', subfolder: '', folderType: 'system' },
    ]) {
      const res = await fetch(`${baseUrl}/api/cloud-gpu/download-output`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(badDownload),
      });
      assert.equal(
        res.status,
        400,
        `Expected HTTP 400 for download-output payload=${JSON.stringify(badDownload)}, got ${res.status}`
      );
      const body = (await res.json()) as { error?: string; field?: string };
      assert.ok(body.field === 'subfolder' || body.field === 'folderType');
    }

    // 4. POST /api/cloud-gpu/submit rejects invalid pipelineId, vacePresetId, and cardId with HTTP 400
    const badSubmitCases: Array<{ payload: Record<string, unknown>; field: string }> = [
      {
        payload: { pipelineId: 'nonexistent_pipe', vacePresetId: 'balanced_stage' },
        field: 'pipelineId',
      },
      {
        payload: { pipelineId: 'wan22_vace_48gb', vacePresetId: 'stiff_096' },
        field: 'vacePresetId',
      },
      {
        payload: {
          pipelineId: 'wan22_vace_48gb',
          vacePresetId: 'balanced_stage',
          cardId: 'gtx1080_8gb',
        },
        field: 'cardId',
      },
    ];
    for (const tc of badSubmitCases) {
      const res = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tc.payload),
      });
      assert.equal(res.status, 400);
      const body = (await res.json()) as {
        error?: string;
        field?: string;
        allowedValues?: string[];
      };
      assert.equal(body.field, tc.field);
      assert.ok(Array.isArray(body.allowedValues) && body.allowedValues.length > 0);
    }

    // 5. SQLite HTTP routes reject invalid enums with HTTP 400 and write ZERO rows
    const badRoomRes = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ directorMode: 'autopilot', gameRuleFence: 'standard' }),
    });
    assert.equal(badRoomRes.status, 400);
    assert.equal(((await badRoomRes.json()) as { field?: string }).field, 'directorMode');

    const badFenceRes = await fetch(`${baseUrl}/api/hub/rooms/game`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameRuleFence: 'arcade_cheat' }),
    });
    assert.equal(badFenceRes.status, 400);
    assert.equal(((await badFenceRes.json()) as { field?: string }).field, 'gameRuleFence');

    const badEntityRes = await fetch(`${baseUrl}/api/hub/entities/ent_bad_kind`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studioId: 'film', kind: 'weapon', name: 'Bad Kind' }),
    });
    assert.equal(badEntityRes.status, 400);
    assert.equal(((await badEntityRes.json()) as { field?: string }).field, 'kind');

    const badMemoryRes = await fetch(`${baseUrl}/api/hub/memories/mem_bad_scope`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetScope: 'global_leak',
        kind: 'rule',
        role: 'user',
        title: 'Bad Scope',
        text: 'Must not persist',
      }),
    });
    assert.equal(badMemoryRes.status, 400);
    assert.equal(((await badMemoryRes.json()) as { field?: string }).field, 'targetScope');

    // Verify ZERO rows were written across all 3 SQLite tables
    const statusRes = await fetch(`${baseUrl}/api/hub/sqlite-status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { counts: { total: number } };
    assert.equal(statusJson.counts.total, 0);
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
