import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FOCAL_LENGTH_MM_DEFAULT,
  FOCAL_LENGTH_MM_MAX,
  FOCAL_LENGTH_MM_MIN,
  MAX_PINNED_WORLD_BIBLE_REFS,
  MAX_SAFE_FLASH_HZ,
  MAX_SHOT_PACK_FRAMES,
  MAX_SHOT_PACK_TIMING_SEC,
  RUSKIN_MAX_LUMINANCE,
  SHOT_PACK_BPM_DEFAULT,
  SHOT_PACK_BPM_MAX,
  SHOT_PACK_BPM_MIN,
  VACE_STRENGTH_DEFAULT,
  VACE_STRENGTH_MAX,
  VACE_STRENGTH_MIN,
  clampFocalLengthMm,
  clampRuskinLuminance,
  clampShotPackBpm,
  clampVaceStrength,
  isSafeControlVideoFilename,
  isValidAnchorImageDataUrl,
  isValidControlVideoDataUrl,
  normalizeShotPackTiming,
  resolveSilentActingAllowSinging,
  validateNorthBarnShotPackV2,
  validateWan22ShotPackV2,
} from './shotPackGuardrails';
import {
  buildRunPodAntigravityShotPack,
  createInitialNorthBarnMultiStudioState,
} from './northBarnStudioStore';
import { clampVaceStrength as cloudGpuClampVaceStrength } from '../cloud-gpu/cloudGpuBridge';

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
      try {
        child.kill('SIGKILL');
      } catch {
        // intentional: test child process may have already exited before SIGKILL
      }
      resolve();
    }, 5000);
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

test('shared guardrail clamps enforce VACE, BPM, Ruskin luminance, focal length, timing, and Silent Acting invariants', () => {
  // cloudGpuBridge re-exports the exact same clampVaceStrength function
  assert.equal(cloudGpuClampVaceStrength, clampVaceStrength);

  assert.equal(clampVaceStrength(0.96), VACE_STRENGTH_MAX);
  assert.equal(clampVaceStrength(0.1), VACE_STRENGTH_MIN);
  assert.equal(clampVaceStrength(Number.NaN), VACE_STRENGTH_DEFAULT);
  assert.equal(clampVaceStrength(Number.POSITIVE_INFINITY), VACE_STRENGTH_DEFAULT);
  assert.equal(clampVaceStrength(0.72), 0.72);

  assert.equal(clampShotPackBpm(260), SHOT_PACK_BPM_MAX);
  assert.equal(clampShotPackBpm(-120), SHOT_PACK_BPM_MIN);
  assert.equal(clampShotPackBpm(Number.NaN), SHOT_PACK_BPM_DEFAULT);
  assert.equal(clampShotPackBpm(158), 158);
  assert.ok(SHOT_PACK_BPM_MAX / 60 <= MAX_SAFE_FLASH_HZ);

  assert.equal(clampRuskinLuminance(0.99), RUSKIN_MAX_LUMINANCE);
  assert.equal(clampRuskinLuminance(-2.5), 0);
  assert.equal(clampRuskinLuminance(Number.NaN), 0.64);

  assert.equal(clampFocalLengthMm(-10), FOCAL_LENGTH_MM_MIN);
  assert.equal(clampFocalLengthMm(500), FOCAL_LENGTH_MM_MAX);
  assert.equal(clampFocalLengthMm(Number.NaN), FOCAL_LENGTH_MM_DEFAULT);
  assert.equal(clampFocalLengthMm(50), 50);

  assert.deepEqual(normalizeShotPackTiming(30, 10), {
    startSec: 30,
    endSec: 31,
    durationSec: 1,
    fps: 24,
    frameCount: 24,
  });
  assert.deepEqual(normalizeShotPackTiming(Number.NaN, Number.POSITIVE_INFINITY), {
    startSec: 0,
    endSec: 1,
    durationSec: 1,
    fps: 24,
    frameCount: 24,
  });

  assert.equal(resolveSilentActingAllowSinging(true, 1), 0);
  assert.equal(resolveSilentActingAllowSinging(true, 0), 0);
  assert.equal(resolveSilentActingAllowSinging(false, 1), 1);
  assert.equal(resolveSilentActingAllowSinging(false, 0), 0);

  // Regression: IEEE-754 two-decimal boundary timings (e.g. 0.14 + 1 = 1.1400000000000001)
  // normalized by normalizeShotPackTiming must always pass validateNorthBarnShotPackV2.
  const stateForTiming = createInitialNorthBarnMultiStudioState();
  for (let centisec = 0; centisec <= 3000; centisec += 1) {
    const startSec = Number((centisec / 100).toFixed(2));
    const endSec = Number((startSec + 1).toFixed(2));
    const pack = buildRunPodAntigravityShotPack(stateForTiming.studios.film, {
      ...stateForTiming.studios.film.filmScenes[0],
      startSec,
      endSec,
    });
    const check = validateNorthBarnShotPackV2(pack);
    assert.equal(
      check.valid,
      true,
      `Expected normalized timing [${startSec}, ${endSec}] to pass validation, got: ${JSON.stringify(check.violations)}`
    );
  }

  // Regression: extreme timing inputs must clamp to MAX_SHOT_PACK_TIMING_SEC
  // so durationSec never collapses to 0 and frameCount never overflows to Infinity.
  const extremeSame = normalizeShotPackTiming(1e20, 1e20);
  assert.ok(Number.isFinite(extremeSame.durationSec) && extremeSame.durationSec >= 1);
  assert.ok(
    Number.isFinite(extremeSame.frameCount) &&
      Number.isInteger(extremeSame.frameCount) &&
      extremeSame.frameCount >= 24
  );
  assert.ok(extremeSame.endSec <= MAX_SHOT_PACK_TIMING_SEC);

  const extremeEnd = normalizeShotPackTiming(0, 1e308);
  assert.equal(extremeEnd.startSec, 0);
  assert.equal(extremeEnd.endSec, MAX_SHOT_PACK_TIMING_SEC);
  assert.equal(extremeEnd.durationSec, MAX_SHOT_PACK_TIMING_SEC);
  assert.equal(extremeEnd.frameCount, MAX_SHOT_PACK_TIMING_SEC * 24);

  const extremeBoth = normalizeShotPackTiming(1e308, 1e308);
  assert.equal(extremeBoth.durationSec, 1);
  assert.equal(extremeBoth.frameCount, 24);

  const stateForExtreme = createInitialNorthBarnMultiStudioState();
  for (const [startSec, endSec] of [
    [1e20, 1e20],
    [0, 1e308],
    [MAX_SHOT_PACK_TIMING_SEC - 0.01, MAX_SHOT_PACK_TIMING_SEC],
  ] as const) {
    const pack = buildRunPodAntigravityShotPack(stateForExtreme.studios.film, {
      ...stateForExtreme.studios.film.filmScenes[0],
      startSec,
      endSec,
    });
    const check = validateNorthBarnShotPackV2(pack);
    assert.equal(
      check.valid,
      true,
      `Expected extreme timing [${startSec}, ${endSec}] to pass V2 validation, got: ${JSON.stringify(check.violations)}`
    );
  }
});

test('validateNorthBarnShotPackV2 and validateWan22ShotPackV2 catch all out-of-bounds and structural violations', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const validPack = buildRunPodAntigravityShotPack(
    state.studios.film,
    state.studios.film.filmScenes[0]
  );
  assert.equal(validateNorthBarnShotPackV2(validPack).valid, true);

  const badPack = {
    ...validPack,
    bpm: 260,
    timing: { startSec: 30, endSec: 10, durationSec: -20, fps: 30, frameCount: -480 },
    lockedStyle: { ...validPack.lockedStyle, ruskinLuminanceCap: 0.99 },
    performanceRules: { ...validPack.performanceRules, silentActingLocked: true, allowSinging: 1 },
    spatial3DGuide: { ...validPack.spatial3DGuide, vaceControlStrength: 0.96 },
    pinnedWorldBibleRefs: null,
  };
  const badRes = validateNorthBarnShotPackV2(badPack);
  assert.equal(badRes.valid, false);
  const codes = new Set(badRes.violations.map((v) => v.code));
  assert.ok(codes.has('bpm_out_of_bounds'));
  assert.ok(codes.has('invalid_end_sec'));
  assert.ok(codes.has('invalid_fps'));
  assert.ok(codes.has('ruskin_luminance_out_of_bounds'));
  assert.ok(codes.has('silent_acting_lock_violation'));
  assert.ok(codes.has('vace_strength_out_of_bounds'));
  assert.ok(codes.has('invalid_pinned_refs'));

  const badWan22 = validateWan22ShotPackV2({
    schema: 'loom3d.wan22_shot_pack.v2',
    camera: { focalLengthMm: -10, recommendedVaceStrength: 0.96 },
    beatFx: { bpm: 260, intensity: -2.5, ruskinMaxLuminance: 0.95, maxFlashHz: 5.0 },
  });
  assert.equal(badWan22.valid, false);
  const wanCodes = new Set(badWan22.violations.map((v) => v.code));
  assert.ok(wanCodes.has('focal_length_out_of_bounds'));
  assert.ok(wanCodes.has('vace_strength_out_of_bounds'));
  assert.ok(wanCodes.has('bpm_out_of_bounds'));
  assert.ok(wanCodes.has('intensity_out_of_bounds'));
  assert.ok(wanCodes.has('ruskin_luminance_out_of_bounds'));
  assert.ok(wanCodes.has('flash_hz_out_of_bounds'));
});

test('POST /api/runpod/dispatch rejects malformed/out-of-bounds shotPack with HTTP 400 before calling RunPod and accepts canonical 12-scene manifests', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-dispatch-guard-'));
  const port = await getFreePort();
  const dbPath = path.join(tmpDir, 'hub.db');

  // Start server WITH a dummy RUNPOD_API_KEY + RUNPOD_ENDPOINT_ID to prove invalid payloads
  // fail fast with HTTP 400 BEFORE any RunPod API request is attempted.
  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      PORT: String(port),
      HOST: '127.0.0.1',
      NORTHBARN_DB_PATH: dbPath,
      RUNPOD_API_KEY: 'rp_test_never_called_key',
      RUNPOD_ENDPOINT_ID: 'ep_test_never_called',
    })
  );

  try {
    await waitForServerReady(port, child);
    const baseUrl = `http://127.0.0.1:${port}`;
    const state = createInitialNorthBarnMultiStudioState();
    const canonicalBeat1 = buildRunPodAntigravityShotPack(
      state.studios.film,
      state.studios.film.filmScenes[0]
    );

    // 1. Missing shotPack -> 400
    const missingRes = await fetch(`${baseUrl}/api/runpod/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingRes.status, 400);
    const missingJson = (await missingRes.json()) as { error: string; violations: unknown[] };
    assert.ok(Array.isArray(missingJson.violations) && missingJson.violations.length > 0);

    // 2. Out-of-bounds VACE (0.96), BPM (260), inverted timing, Silent Acting violation -> 400
    const tamperedPack = {
      ...canonicalBeat1,
      bpm: 260,
      timing: { startSec: 30, endSec: 10, durationSec: 1, fps: 24, frameCount: 24 },
      performanceRules: { ...canonicalBeat1.performanceRules, silentActingLocked: true, allowSinging: 1 },
      spatial3DGuide: { ...canonicalBeat1.spatial3DGuide, vaceControlStrength: 0.96 },
    };
    const tamperedRes = await fetch(`${baseUrl}/api/runpod/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shotPack: tamperedPack }),
    });
    assert.equal(tamperedRes.status, 400);
    const tamperedJson = (await tamperedRes.json()) as {
      error: string;
      violations: Array<{ field: string; code: string }>;
    };
    assert.ok(tamperedJson.violations.some((v) => v.code === 'vace_strength_out_of_bounds'));
    assert.ok(tamperedJson.violations.some((v) => v.code === 'bpm_out_of_bounds'));
    assert.ok(tamperedJson.violations.some((v) => v.code === 'silent_acting_lock_violation'));
    assert.ok(tamperedJson.violations.some((v) => v.code === 'invalid_end_sec'));
    // Must never leak API key in 400 response
    assert.equal(JSON.stringify(tamperedJson).includes('rp_test_never_called_key'), false);
  } finally {
    await stopChild(child);
  }

  // Now verify all 12 canonical scenes pass server dispatch validation (no RUNPOD_API_KEY -> 200 export ready)
  const port2 = await getFreePort();
  const child2 = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      PORT: String(port2),
      HOST: '127.0.0.1',
      NORTHBARN_DB_PATH: dbPath,
    })
  );

  try {
    await waitForServerReady(port2, child2);
    const baseUrl2 = `http://127.0.0.1:${port2}`;
    const state = createInitialNorthBarnMultiStudioState();

    for (const scene of state.studios.film.filmScenes) {
      const shotPack = buildRunPodAntigravityShotPack(state.studios.film, scene);
      const res = await fetch(`${baseUrl2}/api/runpod/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shotPack }),
      });
      assert.equal(
        res.status,
        200,
        `Expected HTTP 200 for canonical beat ${scene.beatNumber}, got ${res.status}`
      );
      const body = (await res.json()) as { mode?: string };
      assert.equal(body.mode, 'shotpack_export_ready');
    }
  } finally {
    await stopChild(child2);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shared anchor validators and V2 shot pack guardrails reject timing/frame ceilings, unsafe anchor URLs, path traversal filenames, and oversized pinnedWorldBibleRefs', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const validPack = buildRunPodAntigravityShotPack(
    state.studios.film,
    state.studios.film.filmScenes[0]
  );

  // 1. Direct helper checks
  assert.equal(isSafeControlVideoFilename('beat01_aov.webm'), true);
  assert.equal(isSafeControlVideoFilename('A.b-c_1.mp4'), true);
  for (const badName of [
    '../../../../etc/passwd',
    '../secret.webm',
    'dir/file.webm',
    'dir\\file.webm',
    'foo..bar.webm',
    '.hidden.webm',
    '-leading-dash.webm',
    '',
    'a'.repeat(121),
    123,
  ]) {
    assert.equal(
      isSafeControlVideoFilename(badName),
      false,
      `Expected unsafe control_video_filename to be rejected: ${JSON.stringify(badName)}`
    );
  }

  assert.equal(isValidAnchorImageDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isValidAnchorImageDataUrl('data:image/jpeg;base64,/9j/4AAQ'), true);
  assert.equal(isValidAnchorImageDataUrl('data:image/webp;base64,UklGRh4='), true);
  for (const badImg of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'http://evil.example.com/a.png',
    'https://evil.example.com/a.png',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'data:image/png;base64,',
    'data:image/png;base64,not*valid*base64!',
    '',
    42,
  ]) {
    assert.equal(
      isValidAnchorImageDataUrl(badImg),
      false,
      `Expected unsafe anchor image URL to be rejected: ${JSON.stringify(badImg)}`
    );
  }

  assert.equal(isValidControlVideoDataUrl('data:video/webm;base64,GkXfo59C'), true);
  assert.equal(
    isValidControlVideoDataUrl('data:video/webm;codecs=vp9;base64,GkXfo59C'),
    true
  );
  assert.equal(isValidControlVideoDataUrl('data:video/mp4;base64,AAAAIGZ0eXA='), true);
  for (const badVid of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'http://evil.example.com/a.webm',
    'https://evil.example.com/a.mp4',
    'data:video/webm;base64,',
    'data:image/png;base64,AAAA',
    '',
  ]) {
    assert.equal(
      isValidControlVideoDataUrl(badVid),
      false,
      `Expected unsafe control video URL to be rejected: ${JSON.stringify(badVid)}`
    );
  }

  // 2. Timing & frame ceiling bypasses in V2
  const overTimingV2 = validateNorthBarnShotPackV2({
    ...validPack,
    timing: {
      startSec: MAX_SHOT_PACK_TIMING_SEC + 1,
      endSec: MAX_SHOT_PACK_TIMING_SEC + 1000001,
      durationSec: 1000000,
      fps: 24,
      frameCount: 24_000_000,
    },
  });
  assert.equal(overTimingV2.valid, false);
  const overCodes = new Set(overTimingV2.violations.map((v) => v.code));
  assert.ok(overCodes.has('invalid_start_sec'));
  assert.ok(overCodes.has('invalid_end_sec'));
  assert.ok(overCodes.has('invalid_duration_sec'));
  assert.ok(overCodes.has('invalid_frame_count'));

  const exactCeilingV2 = validateNorthBarnShotPackV2({
    ...validPack,
    timing: {
      startSec: 0,
      endSec: MAX_SHOT_PACK_TIMING_SEC,
      durationSec: MAX_SHOT_PACK_TIMING_SEC,
      fps: 24,
      frameCount: MAX_SHOT_PACK_FRAMES,
    },
  });
  assert.equal(exactCeilingV2.valid, true, JSON.stringify(exactCeilingV2.violations));

  // 3. Adversarial anchor URLs & path traversal filename in V2
  const badAnchorsV2 = validateNorthBarnShotPackV2({
    ...validPack,
    vace3DAnchors: {
      ...validPack.vace3DAnchors,
      start_image: 'javascript:alert(1)',
      mid_image: 'file:///etc/passwd',
      end_image: 'http://evil.example.com/end.png',
      aov_depth_normal: 'https://evil.example.com/aov.png',
      control_video_webm: 'file:///tmp/evil.webm',
      control_video_filename: '../../../../etc/passwd',
    },
  });
  assert.equal(badAnchorsV2.valid, false);
  const anchorCodes = new Set(badAnchorsV2.violations.map((v) => v.code));
  assert.ok(anchorCodes.has('invalid_anchor_image_url'));
  assert.ok(anchorCodes.has('invalid_control_video_url'));
  assert.ok(anchorCodes.has('invalid_control_video_filename'));

  // 4. Oversized & malformed pinnedWorldBibleRefs
  const oversizedRefs = Array.from(
    { length: MAX_PINNED_WORLD_BIBLE_REFS + 1 },
    (_, i) => ({
      id: `ref_${i}`,
      kind: 'character',
      name: `Hero ${i}`,
      angleLabel: 'front',
      continuityNotes: 'locked',
    })
  );
  const tooManyRes = validateNorthBarnShotPackV2({
    ...validPack,
    pinnedWorldBibleRefs: oversizedRefs,
  });
  assert.equal(tooManyRes.valid, false);
  assert.ok(tooManyRes.violations.some((v) => v.code === 'pinned_refs_too_many'));

  const malformedRefsRes = validateNorthBarnShotPackV2({
    ...validPack,
    pinnedWorldBibleRefs: [
      'not-an-object',
      { id: 123, kind: 'character', name: 'Hero', angleLabel: 'front', continuityNotes: 'ok' },
    ],
  });
  assert.equal(malformedRefsRes.valid, false);
  assert.ok(
    malformedRefsRes.violations.some((v) => v.code === 'invalid_pinned_ref_item')
  );

  // 5. Wan22 V2 also rejects unsafe anchor URLs & path traversal filename
  const badWan22Anchors = validateWan22ShotPackV2({
    schema: 'loom3d.wan22_shot_pack.v2',
    camera: { focalLengthMm: 35, recommendedVaceStrength: 0.72 },
    beatFx: { bpm: 124, intensity: 0.64, ruskinMaxLuminance: 0.84, maxFlashHz: 3.0 },
    vaceControlInputs: {
      start_image: 'https://evil.example.com/start.png',
      control_video: {
        vaceControlStrength: 0.72,
        dataUrl: 'javascript:alert(1)',
        filename: '../../../../etc/passwd',
      },
    },
  });
  assert.equal(badWan22Anchors.valid, false);
  const wanAnchorCodes = new Set(badWan22Anchors.violations.map((v) => v.code));
  assert.ok(wanAnchorCodes.has('invalid_anchor_image_url'));
  assert.ok(wanAnchorCodes.has('invalid_control_video_url'));
  assert.ok(wanAnchorCodes.has('invalid_control_video_filename'));
});
