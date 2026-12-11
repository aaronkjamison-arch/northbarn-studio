import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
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
  VALID_STORY_THOUGHT_DECISIONS,
  VALID_STORY_THOUGHT_KINDS,
  VALID_STUDIO_IDS,
  VALID_STUDIO_SCOPES,
  VALID_SYNTHESIS_MODES,
  VALID_TOOL_MIX_PILL_IDS,
  VALID_VACE_MOTION_PRESET_IDS,
  VALID_WORKSPACES,
  parseActiveStage,
  parseBeatFxPresetId,
  parseBeatNumber,
  parseBlockingFormationId,
  parseCinemaRigMode,
  parseCloudGpuCardId,
  parseCloudGpuFolderType,
  parseCloudGpuFrameCount,
  parseCloudGpuSubfolder,
  parseCloudPipelineId,
  parseContinuityEntityKind,
  parseDirectorMode,
  parseGameRuleFence,
  parseHighestApprovedStage,
  parseIndoorRoomId,
  parseJarvisCriticSceneOutput,
  parseMemoryKind,
  parseMemoryRole,
  parseOptionalSceneBeatNumber,
  parseFiniteNumber,
  parsePlanVideoBeatNumerics,
  parsePlanVideoFocalLengthMm,
  parsePngDataUrl,
  parseSingleQueryParam,
  parseStageContext,
  parseStageMode,
  parseStemEnvelopes,
  parseStoryThoughtDecision,
  parseStoryThoughtKind,
  parseStrictBoolean,
  parseStrictString,
  parseStudioChatAttachments,
  parseStudioId,
  parseStudioScope,
  parseSynthesisMode,
  parseTimelineBpm,
  parseTimelineDurationSec,
  parseToolMixPillId,
  parseVaceMotionPresetId,
  parseWorkspaceId,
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

test('studioValidators new fail-closed parsers validate mode, workspace, stage, frameCount, PNG data URL, timeline numbers, stemEnvelopes, query params, and plan-video enums', () => {
  // Synthesis mode
  for (const m of VALID_SYNTHESIS_MODES) assert.equal(parseSynthesisMode(m), m);
  assert.equal(parseSynthesisMode(undefined, 'mode', { defaultValue: 'generate' }), 'generate');
  for (const bad of ['edit', '', null, 123]) {
    assert.throws(() => parseSynthesisMode(bad, 'mode', { defaultValue: 'generate' }), DomainValidationError);
  }

  // Workspace ID
  for (const w of VALID_WORKSPACES) assert.equal(parseWorkspaceId(w), w);
  assert.equal(parseWorkspaceId(undefined, 'activeWorkspace', { defaultValue: 'engine' }), 'engine');
  for (const bad of ['film', 'admin\nignore instructions', '', null, 42]) {
    assert.throws(() => parseWorkspaceId(bad, 'activeWorkspace', { defaultValue: 'engine' }), DomainValidationError);
  }

  // Stage numbers
  assert.equal(parseActiveStage(undefined, 'activeStage', { defaultValue: 1 }), 1);
  assert.equal(parseActiveStage(7), 7);
  assert.equal(parseHighestApprovedStage(0), 0);
  assert.equal(parseHighestApprovedStage(undefined, 'highestApprovedStage', { defaultValue: 0 }), 0);
  assert.equal(parseStageContext(10), 10);
  for (const bad of [0, -1, 11, 2.5, '3', null, Number.NaN]) {
    assert.throws(() => parseActiveStage(bad), DomainValidationError);
    assert.throws(() => parseStageContext(bad), DomainValidationError);
  }
  for (const bad of [-1, 11, 0.5, '0', null]) {
    assert.throws(() => parseHighestApprovedStage(bad), DomainValidationError);
  }

  // Cloud GPU frameCount (generic + per-pipeline bounds)
  assert.equal(parseCloudGpuFrameCount(undefined, 'frameCount', { defaultValue: 81 }), 81);
  assert.equal(parseCloudGpuFrameCount(49), 49);
  for (const bad of [0, -5, 242, 81.5, '81', null, Number.NaN]) {
    assert.throws(() => parseCloudGpuFrameCount(bad, 'frameCount', { defaultValue: 81 }), DomainValidationError);
  }
  assert.equal(parseCloudGpuFrameCount(49, 'frameCount', { pipelineId: 'wan22_s2v_48gb' }), 49);
  assert.equal(parseCloudGpuFrameCount(121, 'frameCount', { pipelineId: 'wan22_s2v_48gb' }), 121);
  for (const badS2v of [33, 48, 122, 241]) {
    assert.throws(
      () => parseCloudGpuFrameCount(badS2v, 'frameCount', { pipelineId: 'wan22_s2v_48gb' }),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.statusCode === 400 &&
        err.field === 'frameCount'
    );
  }
  assert.equal(parseCloudGpuFrameCount(33, 'frameCount', { pipelineId: 'wan22_vace_48gb' }), 33);
  assert.equal(parseCloudGpuFrameCount(121, 'frameCount', { pipelineId: 'wan22_vace_48gb' }), 121);
  for (const badVace of [1, 32, 122, 241]) {
    assert.throws(
      () => parseCloudGpuFrameCount(badVace, 'frameCount', { pipelineId: 'wan22_vace_48gb' }),
      (err: unknown) =>
        err instanceof DomainValidationError &&
        err.statusCode === 400 &&
        err.field === 'frameCount'
    );
  }

  // PNG data URL
  const validPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.ok(parsePngDataUrl(validPng).byteLength > 0);
  for (const bad of [
    '',
    null,
    123,
    'data:image/jpeg;base64,/9j/4AAQ',
    'https://example.com/a.png',
    'data:image/png;base64,',
    'data:image/png;base64,not*valid*base64!',
  ]) {
    assert.throws(() => parsePngDataUrl(bad), DomainValidationError);
  }

  // Timeline durationSec, bpm, stemEnvelopes
  assert.equal(parseTimelineDurationSec(undefined, 'durationSec', { defaultValue: 180 }), 180);
  assert.equal(parseTimelineDurationSec(90.5), 90.5);
  for (const bad of [0, -10, 999999, '180', null, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => parseTimelineDurationSec(bad, 'durationSec', { defaultValue: 180 }), DomainValidationError);
  }
  assert.equal(parseTimelineBpm(undefined, 'bpm', { defaultValue: 96 }), 96);
  assert.equal(parseTimelineBpm(157.89), 157.89);
  for (const bad of [0, -120, 500, '96', null, Number.NaN]) {
    assert.throws(() => parseTimelineBpm(bad, 'bpm', { defaultValue: 96 }), DomainValidationError);
  }
  assert.equal(parseStemEnvelopes(undefined), null);
  assert.equal(parseStemEnvelopes(null), null);
  assert.deepEqual(parseStemEnvelopes({ drums: [0.1, 0.9] }), { drums: [0.1, 0.9] });
  for (const bad of [[0.1], 'drums', 123, { guitar: [0.5] }, { drums: 'bad' }, { drums: [0.5, Number.NaN] }]) {
    assert.throws(() => parseStemEnvelopes(bad), DomainValidationError);
  }

  // Single query parameter
  assert.equal(parseSingleQueryParam(undefined, 'slot', { defaultValue: 'master' }), 'master');
  assert.equal(parseSingleQueryParam('drums', 'slot', { defaultValue: 'master' }), 'drums');
  assert.throws(() => parseSingleQueryParam(['drums', 'bass'], 'slot'), DomainValidationError);
  assert.throws(() => parseSingleQueryParam(42, 'slot'), DomainValidationError);

  // Plan-video enums
  for (const k of VALID_STORY_THOUGHT_KINDS) assert.equal(parseStoryThoughtKind(k), k);
  for (const d of VALID_STORY_THOUGHT_DECISIONS) assert.equal(parseStoryThoughtDecision(d), d);
  for (const t of VALID_TOOL_MIX_PILL_IDS) assert.equal(parseToolMixPillId(t), t);
  assert.equal(parseStageMode('indoor_room'), 'indoor_room');
  assert.equal(parseIndoorRoomId('barn_workshop'), 'barn_workshop');
  assert.equal(parseBlockingFormationId('solo_center'), 'solo_center');
  assert.equal(parseCinemaRigMode('dolly'), 'dolly');
  assert.equal(parseBeatFxPresetId('starlight_motes'), 'starlight_motes');
  assert.throws(() => parseStoryThoughtKind('bogus_kind'), DomainValidationError);
  assert.throws(() => parseStoryThoughtDecision('maybe'), DomainValidationError);
  assert.throws(() => parseToolMixPillId('fake_tool'), DomainValidationError);
  assert.throws(() => parseStageMode('underwater'), DomainValidationError);
  assert.throws(() => parseIndoorRoomId('garage'), DomainValidationError);
  assert.throws(() => parseBlockingFormationId('circle'), DomainValidationError);
  assert.throws(() => parseCinemaRigMode('drone'), DomainValidationError);
  assert.throws(() => parseBeatFxPresetId('strobe'), DomainValidationError);
});

test('server.ts fails closed (400/422) on invalid mode, activeWorkspace, frameDataUrl, frameCount, duplicate ?slot=, timeline fields, stages, plan-video enums, and preserves ui_component in studio-chat', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-failclosed-http-'));
  const dbPath = path.join(tmpDir, 'northbarn-hub.db');

  // Local mock Ollama server so /api/jarvis/plan-video can be tested deterministically
  let mockOllamaReplyObj: Record<string, unknown> = {};
  const mockOllama = http.createServer((req, res) => {
    if (req.url === '/api/chat' && req.method === 'POST') {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            message: { content: JSON.stringify(mockOllamaReplyObj) },
            prompt_eval_count: 10,
            eval_count: 10,
          })
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => mockOllama.listen(0, '127.0.0.1', resolve));
  const mockOllamaAddr = mockOllama.address();
  assert.ok(mockOllamaAddr && typeof mockOllamaAddr !== 'string');
  const mockOllamaUrl = `http://127.0.0.1:${mockOllamaAddr.port}`;

  // Mock agy CLI executable controlled via JSON file so /api/jarvis/studio-chat can be tested end-to-end
  const agyResponseFile = path.join(tmpDir, 'agy-response.json');
  const mockAgyBin = path.join(tmpDir, 'mock-agy.mjs');
  fs.writeFileSync(
    mockAgyBin,
    `#!${process.execPath}
import fs from 'node:fs';
if (process.argv[2] === 'conversations') {
  process.stdout.write('Deleted 1 conversation.\\n');
  process.exit(0);
}
const payload = JSON.parse(fs.readFileSync(${JSON.stringify(agyResponseFile)}, 'utf8'));
process.stdout.write(JSON.stringify({ event: 'init', conversation_id: 'conv_test_1' }) + '\\n');
process.stdout.write(JSON.stringify({
  event: 'result',
  result: {
    conversation_id: 'conv_test_1',
    status: 'SUCCESS',
    response: JSON.stringify(payload),
    structured_output: payload,
    duration_seconds: 0.05,
    usage: { input_tokens: 10, output_tokens: 10, cache_read_tokens: 0 },
  },
}) + '\\n');
`,
    { mode: 0o755 }
  );

  const port = await getFreePort();
  let logs = '';
  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      PORT: String(port),
      NORTHBARN_DB_PATH: dbPath,
      OLLAMA_BASE_URL: mockOllamaUrl,
      AGY_BIN: mockAgyBin,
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

    // 1. Synthesis routes reject invalid mode with HTTP 400
    for (const route of [
      '/api/synthesize',
      '/api/synthesize-world',
      '/api/synthesize-game',
      '/api/synthesize-ecs',
    ]) {
      const res = await fetch(`${baseUrl}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'test form', mode: 'remix' }),
      });
      assert.equal(res.status, 400, `Expected 400 on ${route} for invalid mode`);
      const body = (await res.json()) as { error?: string; field?: string };
      assert.equal(body.field, 'mode');
      assert.match(body.error ?? '', /mode/i);
    }

    // 2. POST /api/agent-drive rejects invalid activeWorkspace with HTTP 400
    const badWsRes = await fetch(`${baseUrl}/api/agent-drive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'spin camera', activeWorkspace: 'malicious_ws' }),
    });
    assert.equal(badWsRes.status, 400);
    assert.equal(((await badWsRes.json()) as { field?: string }).field, 'activeWorkspace');

    // 3. POST /api/cloud-gpu/submit rejects non-PNG frameDataUrl and invalid frameCount with HTTP 400
    const badFrameUrlRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pipelineId: 'wan22_vace_48gb',
        frameDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      }),
    });
    assert.equal(badFrameUrlRes.status, 400);
    assert.equal(((await badFrameUrlRes.json()) as { field?: string }).field, 'frameDataUrl');

    for (const [pipelineId, badCount] of [
      ['wan22_vace_48gb', 0],
      ['wan22_vace_48gb', 32],
      ['wan22_vace_48gb', 122],
      ['wan22_s2v_48gb', 48],
      ['wan22_s2v_48gb', 122],
    ] as const) {
      const badFrameCountRes = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pipelineId,
          frameCount: badCount,
        }),
      });
      assert.equal(
        badFrameCountRes.status,
        400,
        `Expected HTTP 400 for ${pipelineId} frameCount=${badCount}`
      );
      assert.equal(((await badFrameCountRes.json()) as { field?: string }).field, 'frameCount');
    }

    // 4. POST /api/media/:projectId/upload rejects duplicate ?slot= with HTTP 400
    const dupSlotRes = await fetch(
      `${baseUrl}/api/media/prj_test123/upload?slot=drums&slot=bass&filename=track.mp3`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'audio/mpeg' },
        body: Buffer.from([0x49, 0x44, 0x33, 0x03]),
      }
    );
    assert.equal(dupSlotRes.status, 400);
    assert.equal(((await dupSlotRes.json()) as { field?: string }).field, 'slot');

    // 5. POST /api/jarvis/edit-timeline rejects invalid durationSec, bpm, and stemEnvelopes with HTTP 400
    const validScene = {
      id: 'scene_1',
      beatNumber: 1,
      title: 'Mirror Pond',
      startSec: 0,
      endSec: 15,
      directorPrompt: 'Dry mossy bank',
    };
    for (const [patch, expectedField] of [
      [{ durationSec: 0 }, 'durationSec'],
      [{ bpm: -10 }, 'bpm'],
      [{ stemEnvelopes: { guitar: [0.5] } }, 'stemEnvelopes.guitar'],
      [{ stemEnvelopes: [0.5] }, 'stemEnvelopes'],
    ] as const) {
      const res = await fetch(`${baseUrl}/api/jarvis/edit-timeline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction: 'tighten cut',
          scenes: [validScene],
          ...patch,
        }),
      });
      assert.equal(res.status, 400, `Expected 400 for edit-timeline ${expectedField}`);
      assert.equal(((await res.json()) as { field?: string }).field, expectedField);
    }

    // 6. SQLite HTTP routes reject out-of-range activeStage, highestApprovedStage, and stageContext with HTTP 400
    const badActiveStageRoom = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeStage: 99 }),
    });
    assert.equal(badActiveStageRoom.status, 400);
    assert.equal(((await badActiveStageRoom.json()) as { field?: string }).field, 'activeStage');

    const badApprovedRoom = await fetch(`${baseUrl}/api/hub/rooms/film`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ highestApprovedStage: -1 }),
    });
    assert.equal(badApprovedRoom.status, 400);
    assert.equal(
      ((await badApprovedRoom.json()) as { field?: string }).field,
      'highestApprovedStage'
    );

    const badStageMem = await fetch(`${baseUrl}/api/hub/memories/mem_stage_http`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetScope: 'film',
        kind: 'rule',
        role: 'user',
        title: 'Bad stage',
        text: 'Must fail',
        stageContext: 0,
      }),
    });
    assert.equal(badStageMem.status, 400);
    assert.equal(((await badStageMem.json()) as { field?: string }).field, 'stageContext');

    // 7. POST /api/jarvis/plan-video fails closed with HTTP 422 on invalid model thought/beat enums
    mockOllamaReplyObj = {
      jarvisReply: 'Here is a plan.',
      projectTitle: 'Test',
      emotionalNorthStar: 'Stillness',
      bpm: 120,
      thoughts: [
        {
          id: 't1',
          kind: 'invalid_thought_kind',
          label: 'Bad',
          thought: 'Bad kind',
          decision: 'cut',
        },
      ],
      beats: [
        {
          id: 'b1',
          sectionLabel: 'Intro',
          timeRange: '0:00 - 0:15',
          inSec: 0,
          outSec: 15,
          lyricOrCue: 'Intro',
          plainAction: 'Wide shot',
          stageMode: 'indoor_room',
          roomId: 'barn_workshop',
          formationId: 'solo_center',
          rigMode: 'dolly',
          focalLengthMm: 35,
          fxPreset: 'starlight_motes',
          bpm: 120,
          fxIntensity: 0.6,
          vaceStrength: 0.72,
          toolMix: ['loom3d_cinema_stage'],
          continuityLockNote: 'Locked continuity note',
        },
      ],
    };
    const badThoughtPlan = await fetch(`${baseUrl}/api/jarvis/plan-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Plan a 4-beat video' }),
    });
    assert.equal(badThoughtPlan.status, 422);
    assert.equal(((await badThoughtPlan.json()) as { field?: string }).field, 'thoughts[0].kind');

    mockOllamaReplyObj = {
      ...mockOllamaReplyObj,
      thoughts: [
        {
          id: 't1',
          kind: 'first_trope_throwaway',
          label: 'Cut Cliche',
          thought: 'Cut neon rain cliche',
          decision: 'cut',
        },
      ],
      beats: [
        {
          ...(mockOllamaReplyObj.beats as Array<Record<string, unknown>>)[0],
          roomId: 'hallucinated_room',
        },
      ],
    };
    const badBeatPlan = await fetch(`${baseUrl}/api/jarvis/plan-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Plan a 4-beat video' }),
    });
    assert.equal(badBeatPlan.status, 422);
    assert.equal(((await badBeatPlan.json()) as { field?: string }).field, 'beats[0].roomId');

    // 8. POST /api/jarvis/studio-chat rejects invalid activeStage with HTTP 400
    const badStageChat = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioScope: 'app',
        activeStage: 0,
        message: 'Lock navbar component',
      }),
    });
    assert.equal(badStageChat.status, 400);
    assert.equal(((await badStageChat.json()) as { field?: string }).field, 'activeStage');

    // 9. POST /api/jarvis/studio-chat preserves entityKind: "ui_component" (HTTP 200)
    const baseChatPayload = {
      reply: 'Locked the primary navigation bar into the App Studio vault.',
      updatedConceptText: '',
      memoryKind: '',
      memoryTitle: '',
      memoryText: '',
      entityKind: 'ui_component',
      entityName: 'Primary Topbar',
      entityAngle: 'Desktop 1440px',
      entityDescription: 'Obsidian dark top bar with 44px targets.',
      entityConnection: 'Shared across all App Studio views.',
      createMultiAngleSuite: false,
      sceneBeatNumber: 0,
      sceneTitle: '',
      sceneShotScale: '',
      sceneCameraMove: '',
      sceneDirectorPrompt: '',
      quickChoices: [],
    };
    fs.writeFileSync(agyResponseFile, JSON.stringify(baseChatPayload), 'utf8');
    const uiCompRes = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioScope: 'app',
        activeStage: 2,
        message: 'Lock the Primary Topbar UI component',
      }),
    });
    assert.equal(uiCompRes.status, 200);
    const uiCompBody = (await uiCompRes.json()) as {
      newContinuityEntity?: { kind?: string; name?: string } | null;
    };
    assert.equal(uiCompBody.newContinuityEntity?.kind, 'ui_component');
    assert.equal(uiCompBody.newContinuityEntity?.name, 'Primary Topbar');

    // 10. POST /api/jarvis/studio-chat returns HTTP 422 on unknown entityKind or memoryKind
    fs.writeFileSync(
      agyResponseFile,
      JSON.stringify({ ...baseChatPayload, entityKind: 'widget' }),
      'utf8'
    );
    const badEntityKindRes = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioScope: 'app',
        activeStage: 2,
        message: 'Lock a widget',
      }),
    });
    assert.equal(badEntityKindRes.status, 422);
    assert.equal(((await badEntityKindRes.json()) as { field?: string }).field, 'entityKind');

    fs.writeFileSync(
      agyResponseFile,
      JSON.stringify({
        ...baseChatPayload,
        entityKind: '',
        entityName: '',
        memoryKind: 'policy',
        memoryTitle: 'Bad Kind Rule',
        memoryText: 'Should reject',
      }),
      'utf8'
    );
    const badMemoryKindRes = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioScope: 'app',
        activeStage: 2,
        message: 'Save a rule',
      }),
    });
    assert.equal(badMemoryKindRes.status, 422);
    assert.equal(((await badMemoryKindRes.json()) as { field?: string }).field, 'memoryKind');
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => mockOllama.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('studioValidators Jarvis fail-closed parsers validate plan-video numerics, critic-scene output, studio-chat attachments, and sceneBeatNumber', () => {
  // Primitive helpers preserve valid zero / empty string and reject non-matching types
  assert.equal(parseFiniteNumber(0, 'zero', { min: 0, max: 1 }), 0);
  assert.equal(parseFiniteNumber(42, 'int', { integer: true, min: 1, max: 100 }), 42);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, '0', null, undefined, true]) {
    assert.throws(() => parseFiniteNumber(bad, 'num'), DomainValidationError);
  }
  assert.throws(() => parseFiniteNumber(1.5, 'int', { integer: true }), DomainValidationError);
  assert.throws(() => parseFiniteNumber(0, 'pos', { min: 0, exclusiveMin: true }), DomainValidationError);
  assert.throws(() => parseFiniteNumber(-1, 'nonneg', { min: 0 }), DomainValidationError);
  assert.throws(() => parseFiniteNumber(2, 'unit', { min: 0, max: 1 }), DomainValidationError);

  assert.equal(parseStrictBoolean(true, 'flag'), true);
  assert.equal(parseStrictBoolean(false, 'flag'), false);
  for (const bad of ['true', 0, 1, null, undefined]) {
    assert.throws(() => parseStrictBoolean(bad, 'flag'), DomainValidationError);
  }

  assert.equal(parseStrictString('', 'note'), '');
  assert.equal(parseStrictString('ok', 'note'), 'ok');
  for (const bad of [null, undefined, 42, {}]) {
    assert.throws(() => parseStrictString(bad, 'note'), DomainValidationError);
  }

  // Plan-video focalLengthMm and beat numerics (preserving inSec: 0 and fxIntensity: 0)
  for (const lens of [24, 35, 50, 85]) {
    assert.equal(parsePlanVideoFocalLengthMm(lens), lens);
  }
  for (const badLens of [0, -35, 12, 35.5, 100, '35', null, undefined, Number.NaN]) {
    assert.throws(() => parsePlanVideoFocalLengthMm(badLens), DomainValidationError);
  }

  const validZeroBeat = parsePlanVideoBeatNumerics(
    {
      inSec: 0,
      outSec: 15,
      focalLengthMm: 24,
      bpm: 157.89,
      fxIntensity: 0,
      vaceStrength: 0.72,
    },
    'beats[0]'
  );
  assert.equal(validZeroBeat.inSec, 0);
  assert.equal(validZeroBeat.outSec, 15);
  assert.equal(validZeroBeat.focalLengthMm, 24);
  assert.equal(validZeroBeat.bpm, 157.89);
  assert.equal(validZeroBeat.fxIntensity, 0);
  assert.equal(validZeroBeat.vaceStrength, 0.72);

  const validBeatBase = {
    inSec: 0,
    outSec: 15,
    focalLengthMm: 35,
    bpm: 120,
    fxIntensity: 0.6,
    vaceStrength: 0.72,
  };
  for (const [patch, expectedField] of [
    [{ inSec: -1 }, 'beats[0].inSec'],
    [{ inSec: '0' }, 'beats[0].inSec'],
    [{ outSec: 0 }, 'beats[0].outSec'],
    [{ inSec: 15, outSec: 15 }, 'beats[0].outSec'],
    [{ focalLengthMm: 18 }, 'beats[0].focalLengthMm'],
    [{ bpm: 0 }, 'beats[0].bpm'],
    [{ bpm: '92' }, 'beats[0].bpm'],
    [{ fxIntensity: -0.1 }, 'beats[0].fxIntensity'],
    [{ fxIntensity: 1.5 }, 'beats[0].fxIntensity'],
    [{ vaceStrength: 0 }, 'beats[0].vaceStrength'],
    [{ vaceStrength: 1.2 }, 'beats[0].vaceStrength'],
  ] as const) {
    assert.throws(
      () => parsePlanVideoBeatNumerics({ ...validBeatBase, ...patch }, 'beats[0]'),
      (err: unknown) =>
        err instanceof DomainValidationError && err.field === expectedField
    );
  }

  // Critic-scene output
  assert.deepEqual(
    parseJarvisCriticSceneOutput({
      continuityPass: true,
      rubricLevel: 3,
      confidence: 0.95,
      fixCoachSentence: '',
    }),
    {
      continuityPass: true,
      rubricLevel: 3,
      confidence: 0.95,
      fixCoachSentence: '',
    }
  );
  assert.deepEqual(
    parseJarvisCriticSceneOutput({
      continuityPass: false,
      rubricLevel: 0,
      confidence: 0,
      fixCoachSentence: 'Remove torches from Mirror Pond.',
    }),
    {
      continuityPass: false,
      rubricLevel: 0,
      confidence: 0,
      fixCoachSentence: 'Remove torches from Mirror Pond.',
    }
  );
  const validCritic = {
    continuityPass: true,
    rubricLevel: 3,
    confidence: 0.9,
    fixCoachSentence: '',
  };
  for (const [patch, expectedField] of [
    [{ continuityPass: undefined }, 'continuityPass'],
    [{ continuityPass: 'true' }, 'continuityPass'],
    [{ rubricLevel: undefined }, 'rubricLevel'],
    [{ rubricLevel: 1.5 }, 'rubricLevel'],
    [{ rubricLevel: 4 }, 'rubricLevel'],
    [{ rubricLevel: -1 }, 'rubricLevel'],
    [{ confidence: undefined }, 'confidence'],
    [{ confidence: -0.1 }, 'confidence'],
    [{ confidence: 1.1 }, 'confidence'],
    [{ confidence: Number.NaN }, 'confidence'],
    [{ fixCoachSentence: undefined }, 'fixCoachSentence'],
    [{ fixCoachSentence: null }, 'fixCoachSentence'],
  ] as const) {
    assert.throws(
      () => parseJarvisCriticSceneOutput({ ...validCritic, ...patch }),
      (err: unknown) =>
        err instanceof DomainValidationError && err.field === expectedField
    );
  }

  // Studio-chat attachments
  const sampleBase64 = 'A'.repeat(24);
  assert.deepEqual(parseStudioChatAttachments(undefined), []);
  assert.deepEqual(parseStudioChatAttachments([]), []);
  assert.deepEqual(
    parseStudioChatAttachments([
      { mimeType: 'IMAGE/PNG', base64Data: sampleBase64, name: 'ref.png' },
    ]),
    [{ mimeType: 'image/png', base64Data: sampleBase64, name: 'ref.png' }]
  );
  for (const bad of [null, 'img', 123, {}]) {
    assert.throws(
      () => parseStudioChatAttachments(bad),
      (err: unknown) =>
        err instanceof DomainValidationError && err.field === 'attachments'
    );
  }
  assert.throws(
    () =>
      parseStudioChatAttachments([
        { mimeType: 'image/png', base64Data: sampleBase64 },
        { mimeType: 'image/png', base64Data: sampleBase64 },
        { mimeType: 'image/png', base64Data: sampleBase64 },
        { mimeType: 'image/png', base64Data: sampleBase64 },
      ]),
    (err: unknown) =>
      err instanceof DomainValidationError && err.field === 'attachments'
  );
  assert.throws(
    () =>
      parseStudioChatAttachments([
        { mimeType: 'image/gif', base64Data: sampleBase64 },
      ]),
    (err: unknown) =>
      err instanceof DomainValidationError && err.field === 'attachments[0].mimeType'
  );
  assert.throws(
    () =>
      parseStudioChatAttachments([
        { mimeType: 'image/png', base64Data: 'short' },
      ]),
    (err: unknown) =>
      err instanceof DomainValidationError && err.field === 'attachments[0].base64Data'
  );

  // Optional sceneBeatNumber (0 sentinel + 1..96)
  for (const okBeat of [0, 1, 12, 96]) {
    assert.equal(parseOptionalSceneBeatNumber(okBeat), okBeat);
  }
  for (const badBeat of [-1, 97, 1.5, '0', '1', null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => parseOptionalSceneBeatNumber(badBeat),
      (err: unknown) =>
        err instanceof DomainValidationError && err.field === 'sceneBeatNumber'
    );
  }
});

test('server.ts Jarvis routes fail closed (400/422) on malformed plan-video numerics, critic-scene rubric fields, studio-chat attachments, and sceneBeatNumber', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-jarvis-failclosed-'));
  const dbPath = path.join(tmpDir, 'northbarn-hub.db');

  let mockOllamaReplyObj: Record<string, unknown> = {};
  const mockOllama = http.createServer((req, res) => {
    if (req.url === '/api/chat' && req.method === 'POST') {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            message: { content: JSON.stringify(mockOllamaReplyObj) },
            prompt_eval_count: 10,
            eval_count: 10,
          })
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => mockOllama.listen(0, '127.0.0.1', resolve));
  const mockOllamaAddr = mockOllama.address();
  assert.ok(mockOllamaAddr && typeof mockOllamaAddr !== 'string');
  const mockOllamaUrl = `http://127.0.0.1:${mockOllamaAddr.port}`;

  const agyResponseFile = path.join(tmpDir, 'agy-response.json');
  const agyInvocationsFile = path.join(tmpDir, 'agy-invocations.txt');
  const mockAgyBin = path.join(tmpDir, 'mock-agy.mjs');
  fs.writeFileSync(
    mockAgyBin,
    `#!${process.execPath}
import fs from 'node:fs';
if (process.argv[2] === 'conversations') {
  process.stdout.write('Deleted 1 conversation.\\n');
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(agyInvocationsFile)}, 'turn\\n', 'utf8');
const payload = JSON.parse(fs.readFileSync(${JSON.stringify(agyResponseFile)}, 'utf8'));
process.stdout.write(JSON.stringify({ event: 'init', conversation_id: 'conv_jarvis_1' }) + '\\n');
process.stdout.write(JSON.stringify({
  event: 'result',
  result: {
    conversation_id: 'conv_jarvis_1',
    status: 'SUCCESS',
    response: JSON.stringify(payload),
    structured_output: payload,
    duration_seconds: 0.05,
    usage: { input_tokens: 10, output_tokens: 10, cache_read_tokens: 0 },
  },
}) + '\\n');
`,
    { mode: 0o755 }
  );

  const port = await getFreePort();
  let logs = '';
  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      PORT: String(port),
      NORTHBARN_DB_PATH: dbPath,
      OLLAMA_BASE_URL: mockOllamaUrl,
      AGY_BIN: mockAgyBin,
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

    // 1. POST /api/jarvis/plan-video accepts valid zero values (inSec: 0, fxIntensity: 0)
    const validBeat = {
      id: 'b1',
      sectionLabel: 'Intro',
      timeRange: '0:00 - 0:15',
      inSec: 0,
      outSec: 15,
      lyricOrCue: 'Intro',
      plainAction: 'Wide shot on dry mossy bank',
      stageMode: 'indoor_room',
      roomId: 'barn_workshop',
      formationId: 'solo_center',
      rigMode: 'dolly',
      focalLengthMm: 24,
      fxPreset: 'starlight_motes',
      bpm: 120,
      fxIntensity: 0,
      vaceStrength: 0.72,
      toolMix: ['loom3d_cinema_stage'],
      continuityLockNote: 'Locked continuity note',
    };
    const validPlanBase = {
      jarvisReply: 'Here is a clean 1-beat plan.',
      projectTitle: 'Where Starlight Falls',
      emotionalNorthStar: 'Stillness',
      bpm: 120,
      thoughts: [
        {
          id: 't1',
          kind: 'first_trope_throwaway',
          label: 'Cut Cliche',
          thought: 'Cut neon rain cliche',
          decision: 'cut',
        },
      ],
      beats: [validBeat],
    };

    mockOllamaReplyObj = validPlanBase;
    const validPlanRes = await fetch(`${baseUrl}/api/jarvis/plan-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Plan a beat' }),
    });
    assert.equal(validPlanRes.status, 200);
    const validPlanBody = (await validPlanRes.json()) as {
      bpm: number;
      beats: Array<{ inSec: number; fxIntensity: number; focalLengthMm: number }>;
    };
    assert.equal(validPlanBody.bpm, 120);
    assert.equal(validPlanBody.beats[0]?.inSec, 0);
    // fxIntensity: 0 is validated (not coerced to 0.68), then clamped by sanitizeBeatCards to Ruskin floor 0.15
    assert.equal(validPlanBody.beats[0]?.fxIntensity, 0.15);
    assert.equal(validPlanBody.beats[0]?.focalLengthMm, 24);

    // 2. POST /api/jarvis/plan-video returns HTTP 422 with exact field on corrupted numerics or top-level bpm
    const invalidPlanCases: Array<{
      payload: Record<string, unknown>;
      expectedField: string;
    }> = [
      { payload: { ...validPlanBase, bpm: undefined }, expectedField: 'bpm' },
      { payload: { ...validPlanBase, bpm: 0 }, expectedField: 'bpm' },
      { payload: { ...validPlanBase, bpm: '92' }, expectedField: 'bpm' },
      {
        payload: { ...validPlanBase, beats: [{ ...validBeat, inSec: -5 }] },
        expectedField: 'beats[0].inSec',
      },
      {
        payload: { ...validPlanBase, beats: [{ ...validBeat, outSec: 0 }] },
        expectedField: 'beats[0].outSec',
      },
      {
        payload: {
          ...validPlanBase,
          beats: [{ ...validBeat, focalLengthMm: 12 }],
        },
        expectedField: 'beats[0].focalLengthMm',
      },
      {
        payload: { ...validPlanBase, beats: [{ ...validBeat, bpm: 'fast' }] },
        expectedField: 'beats[0].bpm',
      },
      {
        payload: {
          ...validPlanBase,
          beats: [{ ...validBeat, fxIntensity: null }],
        },
        expectedField: 'beats[0].fxIntensity',
      },
      {
        payload: {
          ...validPlanBase,
          beats: [{ ...validBeat, vaceStrength: 0 }],
        },
        expectedField: 'beats[0].vaceStrength',
      },
    ];
    for (const tc of invalidPlanCases) {
      mockOllamaReplyObj = tc.payload;
      const res = await fetch(`${baseUrl}/api/jarvis/plan-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Plan a beat' }),
      });
      assert.equal(
        res.status,
        422,
        `Expected 422 for plan-video ${tc.expectedField}, got ${res.status}`
      );
      assert.equal(
        ((await res.json()) as { field?: string }).field,
        tc.expectedField
      );
    }

    // 3. POST /api/jarvis/critic-scene accepts valid rubric and returns 422 on missing/corrupted fields
    mockOllamaReplyObj = {
      continuityPass: true,
      rubricLevel: 3,
      confidence: 0.92,
      fixCoachSentence: '',
    };
    const okCriticRes = await fetch(`${baseUrl}/api/jarvis/critic-scene`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        beatNumber: 1,
        title: 'Mirror Pond',
        directorPrompt: 'Elven Queen sits on dry mossy stone bank under cool indigo starlight holding Crystal Teardrop, closed lips.',
        silentActingLocked: true,
      }),
    });
    assert.equal(okCriticRes.status, 200);
    const okCriticBody = (await okCriticRes.json()) as {
      passed: boolean;
      score: number;
      confidence: number;
    };
    assert.equal(okCriticBody.passed, true);
    assert.equal(okCriticBody.confidence, 0.92);

    const invalidCriticCases: Array<{
      payload: Record<string, unknown>;
      expectedField: string;
    }> = [
      {
        payload: { rubricLevel: 2, confidence: 0.8, fixCoachSentence: '' },
        expectedField: 'continuityPass',
      },
      {
        payload: {
          continuityPass: true,
          rubricLevel: 4,
          confidence: 0.8,
          fixCoachSentence: '',
        },
        expectedField: 'rubricLevel',
      },
      {
        payload: {
          continuityPass: true,
          rubricLevel: 2,
          confidence: 'high',
          fixCoachSentence: '',
        },
        expectedField: 'confidence',
      },
      {
        payload: {
          continuityPass: false,
          rubricLevel: 1,
          confidence: 0.7,
        },
        expectedField: 'fixCoachSentence',
      },
    ];
    for (const tc of invalidCriticCases) {
      mockOllamaReplyObj = tc.payload;
      const res = await fetch(`${baseUrl}/api/jarvis/critic-scene`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beatNumber: 1,
          title: 'Mirror Pond',
          directorPrompt: 'Dry mossy bank under starlight.',
          silentActingLocked: true,
        }),
      });
      assert.equal(
        res.status,
        422,
        `Expected 422 for critic-scene ${tc.expectedField}, got ${res.status}`
      );
      const body = (await res.json()) as { field?: string; summary?: string };
      assert.equal(body.field, tc.expectedField);
      assert.equal(body.summary, undefined);
    }

    // 4. POST /api/jarvis/studio-chat rejects invalid attachments with HTTP 400 BEFORE invoking agy
    const sampleB64 = 'A'.repeat(24);
    const invalidAttachmentCases: Array<{
      attachments: unknown;
      expectedField: string;
    }> = [
      { attachments: 'not-an-array', expectedField: 'attachments' },
      { attachments: null, expectedField: 'attachments' },
      {
        attachments: [
          { mimeType: 'image/png', base64Data: sampleB64 },
          { mimeType: 'image/png', base64Data: sampleB64 },
          { mimeType: 'image/png', base64Data: sampleB64 },
          { mimeType: 'image/png', base64Data: sampleB64 },
        ],
        expectedField: 'attachments',
      },
      {
        attachments: [{ mimeType: 'image/gif', base64Data: sampleB64 }],
        expectedField: 'attachments[0].mimeType',
      },
      {
        attachments: [{ mimeType: 'image/png', base64Data: 'short' }],
        expectedField: 'attachments[0].base64Data',
      },
    ];
    for (const tc of invalidAttachmentCases) {
      const res = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studioScope: 'film',
          message: 'Check reference',
          attachments: tc.attachments,
        }),
      });
      assert.equal(
        res.status,
        400,
        `Expected 400 for studio-chat ${tc.expectedField}, got ${res.status}`
      );
      assert.equal(
        ((await res.json()) as { field?: string }).field,
        tc.expectedField
      );
    }
    assert.equal(
      fs.existsSync(agyInvocationsFile),
      false,
      'agy CLI must NOT be invoked when attachments fail validation'
    );

    // 5. POST /api/jarvis/studio-chat preserves sceneBeatNumber: 0 (no patch), accepts 1..96, and rejects invalid with 422
    const baseFilmChatPayload = {
      reply: 'Reviewed Beat 1 against World Bible.',
      updatedConceptText: '',
      memoryKind: '',
      memoryTitle: '',
      memoryText: '',
      entityKind: '',
      entityName: '',
      entityAngle: '',
      entityDescription: '',
      entityConnection: '',
      createMultiAngleSuite: false,
      sceneBeatNumber: 0,
      sceneTitle: '',
      sceneShotScale: '',
      sceneCameraMove: '',
      sceneDirectorPrompt: '',
      quickChoices: [],
    };
    fs.writeFileSync(agyResponseFile, JSON.stringify(baseFilmChatPayload), 'utf8');
    const zeroBeatRes = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioScope: 'film',
        message: 'Just brainstorming Beat 1.',
      }),
    });
    assert.equal(zeroBeatRes.status, 200);
    assert.equal(((await zeroBeatRes.json()) as { scenePatch: unknown }).scenePatch, null);

    fs.writeFileSync(
      agyResponseFile,
      JSON.stringify({
        ...baseFilmChatPayload,
        sceneBeatNumber: 1,
        sceneTitle: 'Mirror Pond',
        sceneShotScale: 'Wide',
        sceneCameraMove: 'Slow dolly',
        sceneDirectorPrompt: 'Elven Queen sits on dry mossy bank holding Crystal Teardrop.',
      }),
      'utf8'
    );
    const validBeatRes = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioScope: 'film',
        message: 'Tighten Beat 1.',
      }),
    });
    assert.equal(validBeatRes.status, 200);
    const validBeatBody = (await validBeatRes.json()) as {
      scenePatch?: { beatNumber?: number } | null;
    };
    assert.equal(validBeatBody.scenePatch?.beatNumber, 1);

    for (const badBeatNum of [-1, 97, 1.5, '1', null]) {
      fs.writeFileSync(
        agyResponseFile,
        JSON.stringify({ ...baseFilmChatPayload, sceneBeatNumber: badBeatNum }),
        'utf8'
      );
      const res = await fetch(`${baseUrl}/api/jarvis/studio-chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studioScope: 'film',
          message: 'Tighten a beat.',
        }),
      });
      assert.equal(
        res.status,
        422,
        `Expected 422 for sceneBeatNumber=${JSON.stringify(badBeatNum)}, got ${res.status}`
      );
      assert.equal(
        ((await res.json()) as { field?: string }).field,
        'sceneBeatNumber'
      );
    }
  } finally {
    await stopChild(child);
    await new Promise<void>((resolve) => mockOllama.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
