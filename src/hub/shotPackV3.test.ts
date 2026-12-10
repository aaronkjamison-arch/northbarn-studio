import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SHOT_PACK_BUNDLE_V3_SCHEMA,
  SHOT_PACK_V3_SCHEMA,
  buildNorthBarnShotPackBundleV3,
  normalizeShotPackToV3,
  sanitizeLegacyShotPackToV3,
  validateNorthBarnShotPackBundleV3,
  validateNorthBarnShotPackV3,
} from './shotPackV3';
import {
  buildRunPodAntigravityShotPack,
  createInitialNorthBarnMultiStudioState,
} from './northBarnStudioStore';
import {
  buildNorthBarnDriveJobPayload,
  createDefaultSisterVideoPlan,
} from './studioHubPlanner';
import {
  DEFAULT_CINEMA_STAGE_CONFIG,
  buildWan22ShotPackManifest,
} from '../world/cinemaStageStudio';
import { WORLD_ARCHETYPES } from '../world/worldArchetypes';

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
        // ignore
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

test('normalizeShotPackToV3 adapts northbarn.shotpack.v2, loom3d.wan22_shot_pack.v2, and nbs.runpod-cloud48.v2 into canonical northbarn.shotpack.v3', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  const v2Pack = buildRunPodAntigravityShotPack(room, room.filmScenes[0]);

  const v2Norm = normalizeShotPackToV3(v2Pack);
  assert.equal(v2Norm.valid, true);
  assert.equal(v2Norm.sourceSchema, 'northbarn.shotpack.v2');
  assert.ok(v2Norm.shotPack);
  assert.equal(v2Norm.shotPack.schemaVersion, SHOT_PACK_V3_SCHEMA);
  assert.equal(v2Norm.shotPack.pipelineId, 'wan22_vace_48gb');
  assert.equal(validateNorthBarnShotPackV3(v2Norm.shotPack).valid, true);

  // Idempotent on northbarn.shotpack.v3
  const v3Norm = normalizeShotPackToV3(v2Norm.shotPack);
  assert.equal(v3Norm.valid, true);
  assert.equal(v3Norm.sourceSchema, SHOT_PACK_V3_SCHEMA);
  assert.equal(v3Norm.shotPack?.schemaVersion, SHOT_PACK_V3_SCHEMA);

  // loom3d.wan22_shot_pack.v2
  const stage = DEFAULT_CINEMA_STAGE_CONFIG;
  const wan22Pack = buildWan22ShotPackManifest({
    world: WORLD_ARCHETYPES[0],
    stage,
    rigMode: 'crane',
    focalLengthMm: 35,
    sculptLabel: 'Aiyla',
    startFrameDataUrl: 'data:image/png;base64,' + 'A'.repeat(160),
    midFrameDataUrl: 'data:image/png;base64,' + 'B'.repeat(160),
    endFrameDataUrl: 'data:image/png;base64,' + 'C'.repeat(160),
    aovDepthNormalDataUrl: 'data:image/png;base64,' + 'D'.repeat(160),
    controlVideo: {
      dataUrl: 'data:video/webm;base64,' + 'E'.repeat(120),
      filename: 'stage_aov_4s.webm',
      mimeType: 'video/webm',
      durationSec: 4,
      fps: 24,
      frameCount: 96,
      byteLength: 48000,
    },
  });
  const loomManifest = JSON.parse(wan22Pack.manifestJson);
  const loomNorm = normalizeShotPackToV3(loomManifest);
  assert.equal(loomNorm.valid, true, JSON.stringify(loomNorm.violations));
  assert.equal(loomNorm.sourceSchema, 'loom3d.wan22_shot_pack.v2');
  assert.equal(loomNorm.shotPack?.schemaVersion, SHOT_PACK_V3_SCHEMA);
  assert.equal(loomNorm.shotPack?.vace3DAnchors.control_video_filename, 'stage_aov_4s.webm');
  assert.equal(loomNorm.shotPack?.timing.frameCount, 96);
  assert.equal(validateNorthBarnShotPackV3(loomNorm.shotPack).valid, true);

  // nbs.runpod-cloud48.v2 (including legacy film_ultra96_v2v_s2v kind)
  const plan = createDefaultSisterVideoPlan();
  const driveJob = buildNorthBarnDriveJobPayload({
    projectId: plan.projectId,
    projectTitle: plan.title,
    beat: plan.beats[1],
    shotPackManifestJson: wan22Pack.manifestJson,
  });
  assert.equal(driveJob.payload.kind, 'wan22_s2v_48gb');
  assert.equal(typeof driveJob.payload.shotPack, 'object');
  assert.equal(driveJob.payload.shotPack.schemaVersion, SHOT_PACK_V3_SCHEMA);

  const driveNorm = normalizeShotPackToV3({
    ...driveJob.payload,
    kind: 'film_ultra96_v2v_s2v',
  });
  assert.equal(driveNorm.valid, true, JSON.stringify(driveNorm.violations));
  assert.equal(driveNorm.sourceSchema, 'nbs.runpod-cloud48.v2');
  assert.equal(driveNorm.shotPack?.pipelineId, 'wan22_s2v_48gb');
  assert.equal(driveNorm.shotPack?.performanceRules.allowSinging, 1);
  assert.equal(validateNorthBarnShotPackV3(driveNorm.shotPack).valid, true);
});

test('normalizeShotPackToV3 and validateNorthBarnShotPackV3 fail closed on adversarial inputs and unknown schemas', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const baseV2 = buildRunPodAntigravityShotPack(
    state.studios.film,
    state.studios.film.filmScenes[0]
  );
  const baseV3 = normalizeShotPackToV3(baseV2).shotPack!;

  // Unknown schema, null, array
  assert.equal(normalizeShotPackToV3(null).valid, false);
  assert.equal(normalizeShotPackToV3([]).valid, false);
  const unknown = normalizeShotPackToV3({ schemaVersion: 'rogue.schema.v9' });
  assert.equal(unknown.valid, false);
  assert.equal(unknown.sourceSchema, 'unknown');
  assert.ok(unknown.violations.some((v) => v.code === 'unknown_schema'));

  // Adversarial V3: NaN, Infinity, inverted timing, VACE 0.96, BPM 260, Ruskin 0.99, flash 5.0 Hz, Silent Acting violation
  const adversarialV3 = {
    ...baseV3,
    bpm: 260,
    maxFlashHz: 5.0,
    timing: {
      startSec: Number.NaN,
      endSec: Number.POSITIVE_INFINITY,
      durationSec: -5,
      fps: 30,
      frameCount: -120,
    },
    lockedStyle: {
      ...baseV3.lockedStyle,
      id: '',
      ruskinLuminanceCap: 0.99,
    },
    performanceRules: {
      ...baseV3.performanceRules,
      silentActingLocked: true,
      allowSinging: 1,
    },
    spatial3DGuide: {
      ...baseV3.spatial3DGuide,
      focalLengthMm: Number.NaN,
      vaceControlStrength: 0.96,
      startCameraTransform: { fovDeg: Number.NaN, zMeters: 5, yawDeg: 0 },
    },
    pinnedWorldBibleRefs: null,
  };
  const check = validateNorthBarnShotPackV3(adversarialV3);
  assert.equal(check.valid, false);
  const codes = new Set(check.violations.map((v) => v.code));
  assert.ok(codes.has('bpm_out_of_bounds'));
  assert.ok(codes.has('flash_hz_out_of_bounds'));
  assert.ok(codes.has('invalid_start_sec'));
  assert.ok(codes.has('invalid_end_sec'));
  assert.ok(codes.has('invalid_fps'));
  assert.ok(codes.has('invalid_style_id'));
  assert.ok(codes.has('ruskin_luminance_out_of_bounds'));
  assert.ok(codes.has('silent_acting_lock_violation'));
  assert.ok(codes.has('focal_length_out_of_bounds'));
  assert.ok(codes.has('vace_strength_out_of_bounds'));
  assert.ok(codes.has('non_finite_camera_transform'));
  assert.ok(codes.has('invalid_pinned_refs'));

  // sanitizeLegacyShotPackToV3 clamps unsafe legacy v2 values while still failing closed on unknown schemas
  const sanitized = sanitizeLegacyShotPackToV3({
    ...baseV2,
    bpm: 260,
    timing: { startSec: 30, endSec: 10, durationSec: -20, fps: 24, frameCount: -480 },
    lockedStyle: null,
    performanceRules: { silentActingLocked: true, allowSinging: 1, continuityLock: 'lock' },
    spatial3DGuide: { ...baseV2.spatial3DGuide, vaceControlStrength: 0.96 },
    pinnedWorldBibleRefs: null,
  });
  assert.equal(sanitized.valid, true, JSON.stringify(sanitized.violations));
  assert.equal(sanitized.shotPack?.bpm, 180);
  assert.equal(sanitized.shotPack?.spatial3DGuide.vaceControlStrength, 0.85);
  assert.equal(sanitized.shotPack?.lockedStyle.ruskinLuminanceCap, 0.84);
  assert.equal(sanitized.shotPack?.performanceRules.allowSinging, 0);
  assert.equal(sanitized.shotPack?.timing.startSec, 30);
  assert.equal(sanitized.shotPack?.timing.endSec, 31);
  assert.equal(sanitizeLegacyShotPackToV3({ schema: 'unknown.v1' }).valid, false);
});

test('buildNorthBarnShotPackBundleV3 emits versioned northbarn.shotpack_bundle.v3 and rejects invalid scenes', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  const legacyPacks = room.filmScenes.map((sc) =>
    buildRunPodAntigravityShotPack(room, sc)
  );

  const bundle = buildNorthBarnShotPackBundleV3({
    projectId: room.activeProjectId,
    projectTitle: room.projectTitle,
    colorGrade: 'Amber Chiaroscuro',
    dualMasters: ['16:9_3840x2160_fov34', '9:16_1080x1920_fov40'],
    shotPacks: legacyPacks,
  });

  assert.equal(bundle.schemaVersion, SHOT_PACK_BUNDLE_V3_SCHEMA);
  assert.equal(bundle.totalScenes, 12);
  assert.equal(bundle.shotPacks.length, 12);
  for (const pack of bundle.shotPacks) {
    assert.equal(pack.schemaVersion, SHOT_PACK_V3_SCHEMA);
  }
  assert.equal(validateNorthBarnShotPackBundleV3(bundle).valid, true);

  assert.throws(() =>
    buildNorthBarnShotPackBundleV3({
      projectId: room.activeProjectId,
      projectTitle: room.projectTitle,
      shotPacks: [{ schemaVersion: 'unknown.v0' }],
    })
  );
});

test('POST /api/runpod/dispatch and POST /api/cloud-gpu/submit validate canonical and legacy shot packs fail-closed', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'northbarn-v3-routes-'));
  const port = await getFreePort();
  const dbPath = path.join(tmpDir, 'hub.db');

  const child = spawnTsxServer(
    buildIsolatedServerEnv(tmpDir, {
      NODE_ENV: 'production',
      PORT: String(port),
      HOST: '127.0.0.1',
      NORTHBARN_DB_PATH: dbPath,
    })
  );

  try {
    await waitForServerReady(port, child);
    const baseUrl = `http://127.0.0.1:${port}`;
    const state = createInitialNorthBarnMultiStudioState();
    const v2Pack = buildRunPodAntigravityShotPack(
      state.studios.film,
      state.studios.film.filmScenes[0]
    );
    const v3Pack = normalizeShotPackToV3(v2Pack).shotPack!;

    // 1. /api/runpod/dispatch accepts northbarn.shotpack.v3
    const v3Res = await fetch(`${baseUrl}/api/runpod/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shotPack: v3Pack }),
    });
    assert.equal(v3Res.status, 200);
    const v3Body = (await v3Res.json()) as {
      mode?: string;
      schemaVersion?: string;
      sourceSchema?: string;
    };
    assert.equal(v3Body.mode, 'shotpack_export_ready');
    assert.equal(v3Body.schemaVersion, SHOT_PACK_V3_SCHEMA);
    assert.equal(v3Body.sourceSchema, SHOT_PACK_V3_SCHEMA);

    // 2. /api/runpod/dispatch accepts loom3d.wan22_shot_pack.v2 via canonical adapter
    const stage = DEFAULT_CINEMA_STAGE_CONFIG;
    const wan22 = buildWan22ShotPackManifest({
      world: WORLD_ARCHETYPES[0],
      stage,
      rigMode: 'crane',
      focalLengthMm: 35,
      sculptLabel: 'Aiyla',
      startFrameDataUrl: 'data:image/png;base64,' + 'A'.repeat(160),
      midFrameDataUrl: 'data:image/png;base64,' + 'B'.repeat(160),
      endFrameDataUrl: 'data:image/png;base64,' + 'C'.repeat(160),
      aovDepthNormalDataUrl: 'data:image/png;base64,' + 'D'.repeat(160),
    });
    const loomRes = await fetch(`${baseUrl}/api/runpod/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shotPack: JSON.parse(wan22.manifestJson) }),
    });
    assert.equal(loomRes.status, 200);
    const loomBody = (await loomRes.json()) as {
      schemaVersion?: string;
      sourceSchema?: string;
    };
    assert.equal(loomBody.schemaVersion, SHOT_PACK_V3_SCHEMA);
    assert.equal(loomBody.sourceSchema, 'loom3d.wan22_shot_pack.v2');

    // 3. /api/cloud-gpu/submit rejects invalid shotPack with HTTP 400 before contacting ComfyUI
    const badSubmit = await fetch(`${baseUrl}/api/cloud-gpu/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpointUrl: 'https://example.proxy.runpod.net',
        pipelineId: 'wan22_vace_48gb',
        shotPack: { ...v3Pack, bpm: 260 },
      }),
    });
    assert.equal(badSubmit.status, 400);
    const badSubmitJson = (await badSubmit.json()) as {
      error?: string;
      violations?: Array<{ code: string }>;
    };
    assert.ok(badSubmitJson.violations?.some((v) => v.code === 'bpm_out_of_bounds'));
  } finally {
    await stopChild(child);
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
