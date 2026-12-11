import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_RUNNER_TARGETS,
  MAX_RUNNER_TARGETS,
  MAX_SHOT_PACK_PROMPT_LENGTH,
  SHOT_PACK_BUNDLE_V3_SCHEMA,
  SHOT_PACK_V3_SCHEMA,
  buildNorthBarnShotPackBundleV3,
  normalizeShotPackToV3,
  sanitizeLegacyShotPackToV3,
  validateNorthBarnShotPackBundleV3,
  validateNorthBarnShotPackV3,
} from './shotPackV3';
import {
  MAX_PINNED_REF_FIELD_LENGTH,
  MAX_SHOT_PACK_FRAMES,
  MAX_SHOT_PACK_TIMING_SEC,
  validateNorthBarnShotPackV2,
} from './shotPackGuardrails';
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

test('hardened builders, adapters, validator, and legacy sanitizer preserve V2-to-V3 round-trips under adversarial inputs', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  const baseScene = room.filmScenes[0];

  // 1. Extreme timings (1e20, 1e308), sub-1 frameCount, and whitespace activeStyle.id
  //    in buildRunPodAntigravityShotPack round-trip cleanly through V3 validation.
  for (const [startSec, endSec] of [
    [1e20, 1e20],
    [0, 1e308],
  ] as const) {
    const v2Extreme = buildRunPodAntigravityShotPack(
      {
        ...room,
        lockedStyleId: '   ',
        stylePacks: [
          {
            ...room.stylePacks[0],
            id: '   ',
          },
        ],
      },
      {
        ...baseScene,
        startSec,
        endSec,
        controlVideoDurationSec: 0.4,
        controlVideoFrameCount: 0.1,
      }
    );
    assert.equal(v2Extreme.lockedStyle.id, 'style_mythic_oil_chiaroscuro');
    assert.equal(v2Extreme.vace3DAnchors?.control_video_frames, 1);
    const v3Extreme = normalizeShotPackToV3(v2Extreme);
    assert.equal(v3Extreme.valid, true, JSON.stringify(v3Extreme.violations));
    assert.equal(validateNorthBarnShotPackV3(v3Extreme.shotPack).valid, true);
  }

  // 2. buildWan22ShotPackManifest guards sub-1 durationSec, fps, and frameCount from rounding to 0
  const subOneWan22 = buildWan22ShotPackManifest({
    world: WORLD_ARCHETYPES[0],
    stage: DEFAULT_CINEMA_STAGE_CONFIG,
    rigMode: 'crane',
    focalLengthMm: 35,
    sculptLabel: 'Aiyla',
    startFrameDataUrl: 'data:image/png;base64,' + 'A'.repeat(120),
    midFrameDataUrl: 'data:image/png;base64,' + 'B'.repeat(120),
    endFrameDataUrl: 'data:image/png;base64,' + 'C'.repeat(120),
    aovDepthNormalDataUrl: 'data:image/png;base64,' + 'D'.repeat(120),
    controlVideo: {
      dataUrl: 'data:video/webm;base64,' + 'E'.repeat(120),
      filename: 'sub_one.webm',
      mimeType: 'video/webm',
      durationSec: 0.001,
      fps: 0.4,
      frameCount: 0.4,
      byteLength: 1024,
    },
  });
  const subOneManifest = JSON.parse(subOneWan22.manifestJson);
  assert.equal(subOneManifest.vaceControlInputs.control_video.durationSec, 0.01);
  assert.equal(subOneManifest.vaceControlInputs.control_video.fps, 1);
  assert.equal(subOneManifest.vaceControlInputs.control_video.frameCount, 1);
  const subOneNorm = normalizeShotPackToV3(subOneManifest);
  assert.equal(subOneNorm.valid, true, JSON.stringify(subOneNorm.violations));
  assert.equal(subOneNorm.shotPack?.vace3DAnchors.control_video_frames, 1);
  assert.equal(validateNorthBarnShotPackV3(subOneNorm.shotPack).valid, true);

  // Direct fractional frameCount into strict adaptWan22ShotPackV2ToV3 fails closed (no silent coercion)
  const rawSubOneNorm = normalizeShotPackToV3({
    ...subOneManifest,
    vaceControlInputs: {
      ...subOneManifest.vaceControlInputs,
      control_video: {
        ...subOneManifest.vaceControlInputs.control_video,
        frameCount: 0.2,
      },
    },
  });
  assert.equal(rawSubOneNorm.valid, false);
  assert.equal(rawSubOneNorm.shotPack, null);
  assert.ok(
    rawSubOneNorm.violations.some(
      (v) =>
        v.field === 'vaceControlInputs.control_video.frameCount' &&
        v.code === 'invalid_control_video_frames'
    )
  );

  // 3. buildNorthBarnDriveJobPayload: safeBeatNumber consistency, custom beat metadata, and S2V sync
  const plan = createDefaultSisterVideoPlan();
  for (const badBeatNumber of [0, Number.NaN, -3]) {
    const customDriveJob = buildNorthBarnDriveJobPayload({
      projectId: plan.projectId,
      projectTitle: plan.title,
      beat: {
        ...plan.beats[1],
        beatNumber: badBeatNumber,
        bpm: 142,
        focalLengthMm: 85,
        rigMode: 'dolly',
      },
    });
    assert.ok(customDriveJob.jobId.includes('_b1_'));
    assert.equal(
      (customDriveJob.payload.beat as { beatNumber: number }).beatNumber,
      1
    );
    assert.equal(customDriveJob.payload.shotPack.beatNumber, 1);
    assert.equal(customDriveJob.payload.shotPack.bpm, 142);
    assert.equal(customDriveJob.payload.shotPack.spatial3DGuide.focalLengthMm, 85);
    assert.equal(customDriveJob.payload.shotPack.spatial3DGuide.cameraMove, 'dolly');
    const normCustom = normalizeShotPackToV3(customDriveJob.payload);
    assert.equal(normCustom.valid, true, JSON.stringify(normCustom.violations));
    assert.equal(validateNorthBarnShotPackV3(normCustom.shotPack).valid, true);
  }

  // S2V beat with loom3d.wan22_shot_pack.v2 manifest synchronizes performanceRules with pipelineId
  const s2vWithLoom = buildNorthBarnDriveJobPayload({
    projectId: plan.projectId,
    projectTitle: plan.title,
    beat: {
      ...plan.beats[1],
      beatNumber: 0,
    },
    shotPackManifestJson: subOneWan22.manifestJson,
  });
  assert.equal(s2vWithLoom.payload.kind, 'wan22_s2v_48gb');
  assert.equal(s2vWithLoom.payload.shotPack.pipelineId, 'wan22_s2v_48gb');
  assert.equal(s2vWithLoom.payload.shotPack.beatNumber, 1);
  assert.equal(s2vWithLoom.payload.shotPack.performanceRules.silentActingLocked, false);
  assert.equal(s2vWithLoom.payload.shotPack.performanceRules.allowSinging, 1);
  assert.equal(validateNorthBarnShotPackV3(s2vWithLoom.payload.shotPack).valid, true);
  const normS2vWithLoom = normalizeShotPackToV3(s2vWithLoom.payload);
  assert.equal(normS2vWithLoom.valid, true, JSON.stringify(normS2vWithLoom.violations));
  assert.equal(validateNorthBarnShotPackV3(normS2vWithLoom.shotPack).valid, true);

  // 4. validateNorthBarnShotPackV3 fails closed on S2V conflict, invalid sceneKey,
  //    fovDeg <= 0, negative/non-integer control_video_byte_length, and null dualMasterCameras
  const baseV3 = normalizeShotPackToV3(
    buildRunPodAntigravityShotPack(room, baseScene)
  ).shotPack!;

  const s2vConflictCheck = validateNorthBarnShotPackV3({
    ...baseV3,
    pipelineId: 'wan22_s2v_48gb',
    performanceRules: {
      ...baseV3.performanceRules,
      silentActingLocked: true,
      allowSinging: 0,
    },
  });
  assert.equal(s2vConflictCheck.valid, false);
  const s2vCodes = new Set(s2vConflictCheck.violations.map((v) => v.code));
  assert.ok(s2vCodes.has('s2v_silent_acting_conflict'));
  assert.ok(s2vCodes.has('s2v_allow_singing_conflict'));

  const extendedBadV3 = validateNorthBarnShotPackV3({
    ...baseV3,
    spatial3DGuide: {
      ...baseV3.spatial3DGuide,
      sceneKey: 'invalid_scene',
      startCameraTransform: { fovDeg: 0, zMeters: 5, yawDeg: 0 },
      endCameraTransform: { fovDeg: -12, zMeters: 4, yawDeg: 5 },
    },
    dualMasterCameras: null,
    vace3DAnchors: {
      ...baseV3.vace3DAnchors,
      control_video_byte_length: -5,
    },
  });
  assert.equal(extendedBadV3.valid, false);
  const extCodes = new Set(extendedBadV3.violations.map((v) => v.code));
  assert.ok(extCodes.has('invalid_scene_key'));
  assert.ok(extCodes.has('invalid_camera_fov'));
  assert.ok(extCodes.has('missing_dual_master_cameras'));
  assert.ok(extCodes.has('invalid_control_video_byte_length'));

  const floatByteLengthCheck = validateNorthBarnShotPackV3({
    ...baseV3,
    vace3DAnchors: {
      ...baseV3.vace3DAnchors,
      control_video_byte_length: 12.5,
    },
  });
  assert.equal(floatByteLengthCheck.valid, false);
  assert.ok(
    floatByteLengthCheck.violations.some(
      (v) => v.code === 'invalid_control_video_byte_length'
    )
  );

  // 5. sanitizeLegacyShotPackToV3 repairs corrupted embedded shotPack on nbs.runpod-cloud48.v2,
  //    blank-string/boolean camera transforms on northbarn.shotpack.v2, and sub-1 frames on loom3d
  const baseV2 = buildRunPodAntigravityShotPack(room, baseScene);
  const sanitizedBlankFov = sanitizeLegacyShotPackToV3({
    ...baseV2,
    bpm: '',
    spatial3DGuide: {
      ...baseV2.spatial3DGuide,
      vaceControlStrength: false,
      startCameraTransform: { fovDeg: '', zMeters: '   ', yawDeg: true },
      endCameraTransform: { fovDeg: false, zMeters: null, yawDeg: '' },
    },
  });
  assert.equal(sanitizedBlankFov.valid, true, JSON.stringify(sanitizedBlankFov.violations));
  assert.equal(sanitizedBlankFov.shotPack?.bpm, 124);
  assert.equal(sanitizedBlankFov.shotPack?.spatial3DGuide.vaceControlStrength, 0.72);
  assert.equal(sanitizedBlankFov.shotPack?.spatial3DGuide.startCameraTransform.fovDeg, 35);
  assert.equal(sanitizedBlankFov.shotPack?.spatial3DGuide.endCameraTransform.fovDeg, 34);
  assert.equal(validateNorthBarnShotPackV3(sanitizedBlankFov.shotPack).valid, true);

  const sanitizedLoomSubOne = sanitizeLegacyShotPackToV3({
    ...subOneManifest,
    vaceControlInputs: {
      ...subOneManifest.vaceControlInputs,
      control_video: {
        ...subOneManifest.vaceControlInputs.control_video,
        frameCount: 0.2,
      },
    },
  });
  assert.equal(sanitizedLoomSubOne.valid, true, JSON.stringify(sanitizedLoomSubOne.violations));
  assert.equal(sanitizedLoomSubOne.shotPack?.vace3DAnchors.control_video_frames, 1);
  assert.equal(validateNorthBarnShotPackV3(sanitizedLoomSubOne.shotPack).valid, true);

  const sanitizedCorruptCloud48 = sanitizeLegacyShotPackToV3({
    ...s2vWithLoom.payload,
    shotPack: { schemaVersion: 'northbarn.shotpack.v3', bpm: 9999, dualMasterCameras: null },
    shotPackManifest: '{bad json',
  });
  assert.equal(
    sanitizedCorruptCloud48.valid,
    true,
    JSON.stringify(sanitizedCorruptCloud48.violations)
  );
  assert.equal(validateNorthBarnShotPackV3(sanitizedCorruptCloud48.shotPack).valid, true);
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

test('validateNorthBarnShotPackV3 validates rendererEngine and adaptNorthBarnV2ToV3 fails closed on invalid sceneKey and runnerTargets', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  const baseV2 = buildRunPodAntigravityShotPack(room, room.filmScenes[0]);
  const baseV3 = normalizeShotPackToV3(baseV2).shotPack!;

  // 1. validateNorthBarnShotPackV3 rejects invalid or missing vace3DAnchors.rendererEngine
  for (const badEngine of ['unknown_engine_v1', '', null, undefined, 123]) {
    const res = validateNorthBarnShotPackV3({
      ...baseV3,
      vace3DAnchors: {
        ...baseV3.vace3DAnchors,
        rendererEngine: badEngine,
      },
    });
    assert.equal(res.valid, false);
    assert.ok(
      res.violations.some(
        (v) =>
          v.field === 'vace3DAnchors.rendererEngine' &&
          v.code === 'invalid_renderer_engine'
      ),
      `Expected invalid_renderer_engine for ${JSON.stringify(badEngine)}`
    );
  }

  for (const goodEngine of ['threejs_stage_v2', 'loom3d_cinema_stage_v2'] as const) {
    const res = validateNorthBarnShotPackV3({
      ...baseV3,
      vace3DAnchors: {
        ...baseV3.vace3DAnchors,
        rendererEngine: goodEngine,
      },
    });
    assert.equal(res.valid, true, JSON.stringify(res.violations));
  }

  // 2. adaptNorthBarnV2ToV3 (via normalizeShotPackToV3) fails closed on invalid sceneKey
  const badSceneKeyV2 = normalizeShotPackToV3({
    ...baseV2,
    spatial3DGuide: {
      ...baseV2.spatial3DGuide,
      sceneKey: 'volcano_lair',
    },
  });
  assert.equal(badSceneKeyV2.valid, false);
  assert.equal(badSceneKeyV2.shotPack, null);
  assert.ok(
    badSceneKeyV2.violations.some(
      (v) =>
        v.field === 'spatial3DGuide.sceneKey' &&
        v.code === 'invalid_scene_key'
    )
  );

  // 3. adaptNorthBarnV2ToV3 fails closed on invalid runnerTargets, but omitting runnerTargets applies defaults
  for (const badTargets of [
    ['runpod_serverless', 'rogue_runner'],
    [],
    'runpod_serverless',
    null,
  ]) {
    const res = normalizeShotPackToV3({
      ...baseV2,
      runnerTargets: badTargets,
    });
    assert.equal(res.valid, false);
    assert.equal(res.shotPack, null);
    assert.ok(
      res.violations.some(
        (v) => v.field === 'runnerTargets' && v.code === 'invalid_runner_targets'
      ),
      `Expected invalid_runner_targets for ${JSON.stringify(badTargets)}`
    );
  }

  const omittedTargetsV2 = { ...baseV2 } as Record<string, unknown>;
  delete omittedTargetsV2.runnerTargets;
  const omittedRes = normalizeShotPackToV3(omittedTargetsV2);
  assert.equal(omittedRes.valid, true, JSON.stringify(omittedRes.violations));
  assert.deepEqual(omittedRes.shotPack?.runnerTargets, [
    'runpod_pod_comfyui',
    'runpod_serverless',
    'local_shotpack_v3',
  ]);

  // 4. sanitizeLegacyShotPackToV3 keeps legacy clamping for invalid sceneKey and runnerTargets
  const sanitized = sanitizeLegacyShotPackToV3({
    ...baseV2,
    runnerTargets: ['rogue_runner'],
    spatial3DGuide: {
      ...baseV2.spatial3DGuide,
      sceneKey: 'volcano_lair',
    },
  });
  assert.equal(sanitized.valid, true, JSON.stringify(sanitized.violations));
  assert.equal(sanitized.shotPack?.spatial3DGuide.sceneKey, 'clearing');
  assert.deepEqual(sanitized.shotPack?.runnerTargets, [
    'runpod_pod_comfyui',
    'runpod_serverless',
    'local_shotpack_v3',
  ]);
});

test('validateNorthBarnShotPackV3, adapters, and normalizeShotPackToV3 block timing ceilings, type confusion, unsafe anchors, oversized refs, and strip extra keys / own __proto__', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  const baseV2 = buildRunPodAntigravityShotPack(room, room.filmScenes[0]);
  const baseV3 = normalizeShotPackToV3(baseV2).shotPack!;

  // 1. Timing & frame ceiling bypasses in V3
  const ceilingV3 = validateNorthBarnShotPackV3({
    ...baseV3,
    timing: {
      startSec: 90000,
      endSec: 1090000,
      durationSec: 1000000,
      fps: 24,
      frameCount: 24_000_000,
    },
  });
  assert.equal(ceilingV3.valid, false);
  const ceilingCodes = new Set(ceilingV3.violations.map((v) => v.code));
  assert.ok(ceilingCodes.has('invalid_start_sec'));
  assert.ok(ceilingCodes.has('invalid_end_sec'));
  assert.ok(ceilingCodes.has('invalid_duration_sec'));
  assert.ok(ceilingCodes.has('invalid_frame_count'));

  // 2. Timing ceiling bypass in adaptRunPodCloud48V2ToV3
  const plan = createDefaultSisterVideoPlan();
  const driveJob = buildNorthBarnDriveJobPayload({
    projectId: plan.projectId,
    projectTitle: plan.title,
    beat: plan.beats[0],
  });
  const overCloud48 = normalizeShotPackToV3({
    ...driveJob.payload,
    shotPack: null,
    shotPackManifest: null,
    beat: {
      ...(driveJob.payload.beat as Record<string, unknown>),
      inSec: 0,
      outSec: 1000000,
    },
  });
  assert.equal(overCloud48.valid, false);
  assert.ok(overCloud48.violations.some((v) => v.code === 'invalid_end_sec'));

  // 3. Non-string & oversized string fields, invalid runnerTargets, oversized pinnedWorldBibleRefs
  const typeConfusedV3 = validateNorthBarnShotPackV3({
    ...baseV3,
    directorPrompt: 12345,
    projectId: null,
    projectTitle: 'x'.repeat(300),
    songLabel: {},
    actLabel: [],
    sceneTitle: false,
    exportedAtIso: 999999,
    runnerTargets: 'runpod_serverless',
    lockedStyle: {
      ...baseV3.lockedStyle,
      mediumPrompt: 999,
    },
    pinnedWorldBibleRefs: Array.from({ length: 65 }, (_, i) => ({
      id: `r_${i}`,
      kind: 'character',
      name: 'Aiyla',
      angleLabel: 'front',
      continuityNotes: 'ok',
    })),
    vace3DAnchors: {
      ...baseV3.vace3DAnchors,
      start_image: 'javascript:alert(1)',
      mid_image: 'file:///etc/passwd',
      end_image: 'https://evil.example.com/a.png',
      aov_depth_normal: 'http://evil.example.com/b.png',
      control_video_webm: 'https://evil.example.com/c.webm',
      control_video_filename: '../../../../etc/passwd',
    },
  });
  assert.equal(typeConfusedV3.valid, false);
  const typeFields = new Set(typeConfusedV3.violations.map((v) => v.field));
  assert.ok(typeFields.has('directorPrompt'));
  assert.ok(typeFields.has('lockedStyle.mediumPrompt'));
  assert.ok(typeFields.has('projectId'));
  assert.ok(typeFields.has('projectTitle'));
  assert.ok(typeFields.has('songLabel'));
  assert.ok(typeFields.has('actLabel'));
  assert.ok(typeFields.has('sceneTitle'));
  assert.ok(typeFields.has('exportedAtIso'));
  assert.ok(typeFields.has('runnerTargets'));
  assert.ok(typeFields.has('pinnedWorldBibleRefs'));
  assert.ok(typeFields.has('vace3DAnchors.start_image'));
  assert.ok(typeFields.has('vace3DAnchors.control_video_webm'));
  assert.ok(typeFields.has('vace3DAnchors.control_video_filename'));

  // 4. adaptNorthBarnV2ToV3 rejects negative / non-integer control video numeric metadata instead of coercing to null
  const badV2Numbers = normalizeShotPackToV3({
    ...baseV2,
    vace3DAnchors: {
      ...baseV2.vace3DAnchors,
      control_video_duration_sec: -5,
      control_video_frames: 12.5,
      control_video_byte_length: -100,
    },
  });
  assert.equal(badV2Numbers.valid, false);
  const v2NumCodes = new Set(badV2Numbers.violations.map((v) => v.code));
  assert.ok(v2NumCodes.has('invalid_control_video_duration'));
  assert.ok(v2NumCodes.has('invalid_control_video_frames'));
  assert.ok(v2NumCodes.has('invalid_control_video_byte_length'));

  // 5. normalizeShotPackToV3 reconstructs a fresh canonical V3 object, stripping extra keys and own __proto__
  const rawJsonWithProto = JSON.stringify(baseV3).replace(
    /^\{/,
    '{"__proto__":{"polluted":true},"evilExtraKey":"drop_me",'
  );
  const parsedWithProto = JSON.parse(rawJsonWithProto) as Record<string, unknown>;
  assert.equal(Object.prototype.hasOwnProperty.call(parsedWithProto, '__proto__'), true);
  assert.equal(Object.prototype.hasOwnProperty.call(parsedWithProto, 'evilExtraKey'), true);

  const canonicalNorm = normalizeShotPackToV3(parsedWithProto);
  assert.equal(canonicalNorm.valid, true, JSON.stringify(canonicalNorm.violations));
  assert.ok(canonicalNorm.shotPack);
  assert.notEqual(canonicalNorm.shotPack as unknown, parsedWithProto);
  assert.equal(
    Object.prototype.hasOwnProperty.call(canonicalNorm.shotPack, '__proto__'),
    false
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(canonicalNorm.shotPack, 'evilExtraKey'),
    false
  );
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('runnerTargets align with active RunPod runners, reject google_drive_bridge strictly, and strip it in legacy sanitization', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  const v2Pack = buildRunPodAntigravityShotPack(room, room.filmScenes[0]);
  const expectedDefaults = [
    'runpod_pod_comfyui',
    'runpod_serverless',
    'local_shotpack_v3',
  ];

  assert.deepEqual([...DEFAULT_RUNNER_TARGETS], expectedDefaults);
  assert.deepEqual(v2Pack.runnerTargets, expectedDefaults);

  // Studio Hub Drive job fallback also emits canonical DEFAULT_RUNNER_TARGETS
  const plan = createDefaultSisterVideoPlan();
  const driveFallback = buildNorthBarnDriveJobPayload({
    projectId: plan.projectId,
    projectTitle: plan.title,
    beat: plan.beats[0],
  });
  assert.deepEqual(driveFallback.payload.shotPack.runnerTargets, expectedDefaults);

  // runpod_pod_comfyui, local_shotpack_v3, and antigravity_local are accepted in V2 and V3
  const acceptedV2 = normalizeShotPackToV3({
    ...v2Pack,
    runnerTargets: ['runpod_pod_comfyui', 'antigravity_local'],
  });
  assert.equal(acceptedV2.valid, true, JSON.stringify(acceptedV2.violations));
  assert.deepEqual(acceptedV2.shotPack?.runnerTargets, [
    'runpod_pod_comfyui',
    'antigravity_local',
  ]);
  assert.equal(validateNorthBarnShotPackV3(acceptedV2.shotPack).valid, true);

  // google_drive_bridge is strictly rejected in both V2 and V3 validation
  const rejectedV2 = normalizeShotPackToV3({
    ...v2Pack,
    runnerTargets: ['runpod_serverless', 'google_drive_bridge'],
  });
  assert.equal(rejectedV2.valid, false);
  assert.ok(
    rejectedV2.violations.some(
      (v) => v.field === 'runnerTargets' && v.code === 'invalid_runner_targets'
    )
  );

  const rejectedV3 = validateNorthBarnShotPackV3({
    ...acceptedV2.shotPack!,
    runnerTargets: ['google_drive_bridge'],
  });
  assert.equal(rejectedV3.valid, false);
  assert.ok(
    rejectedV3.violations.some(
      (v) => v.field === 'runnerTargets' && v.code === 'invalid_runner_targets'
    )
  );

  // Legacy sanitization strips google_drive_bridge and falls back when nothing remains
  const strippedMixed = sanitizeLegacyShotPackToV3({
    ...v2Pack,
    runnerTargets: ['runpod_pod_comfyui', 'google_drive_bridge'],
  });
  assert.equal(strippedMixed.valid, true, JSON.stringify(strippedMixed.violations));
  assert.deepEqual(strippedMixed.shotPack?.runnerTargets, ['runpod_pod_comfyui']);

  const strippedOnlyLegacy = sanitizeLegacyShotPackToV3({
    ...v2Pack,
    runnerTargets: ['google_drive_bridge'],
  });
  assert.equal(
    strippedOnlyLegacy.valid,
    true,
    JSON.stringify(strippedOnlyLegacy.violations)
  );
  assert.deepEqual(strippedOnlyLegacy.shotPack?.runnerTargets, expectedDefaults);
});

test('V2-to-V3 preserves per-scene focal lengths, infers legacy lens/fov fallback, and validates explicit focalLengthMm fail-closed', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;

  // All 12 canonical scene presets preserve their lens focal lengths (50, 35, 24, 28, 32)
  const expectedByBeat = [50, 35, 50, 35, 24, 28, 32, 50, 32, 35, 35, 28];
  const actualByBeat = room.filmScenes.map((scene) => {
    const v2 = buildRunPodAntigravityShotPack(room, scene);
    const norm = normalizeShotPackToV3(v2);
    assert.equal(norm.valid, true, JSON.stringify(norm.violations));
    assert.equal(v2.spatial3DGuide.focalLengthMm, norm.shotPack?.spatial3DGuide.focalLengthMm);
    return norm.shotPack!.spatial3DGuide.focalLengthMm;
  });
  assert.deepEqual(actualByBeat, expectedByBeat);

  const baseV2 = buildRunPodAntigravityShotPack(room, room.filmScenes[1]);
  const legacyGuideBase = { ...baseV2.spatial3DGuide } as Record<string, unknown>;
  delete legacyGuideBase.focalLengthMm;

  // Legacy V2 without focalLengthMm parses lens from shotScale (24mm, 28mm, 32mm, 50mm)
  for (const [shotScale, expectedMm] of [
    ['Anamorphic Epic Wide (24mm)', 24],
    ['Dynamic Tracking Wide (28mm)', 28],
    ['Hero Action Medium-Wide (32mm)', 32],
    ['Emotional Close-Up (50mm)', 50],
  ] as const) {
    const norm = normalizeShotPackToV3({
      ...baseV2,
      spatial3DGuide: {
        ...legacyGuideBase,
        shotScale,
        cameraMove: 'Smooth Dolly',
      },
    });
    assert.equal(norm.valid, true, JSON.stringify(norm.violations));
    assert.equal(norm.shotPack?.spatial3DGuide.focalLengthMm, expectedMm);
  }

  // Legacy V2 falls back to cameraMove lens text, then fovDeg <= 32 -> 50, then 35 default
  const fromCameraMove = normalizeShotPackToV3({
    ...baseV2,
    spatial3DGuide: {
      ...legacyGuideBase,
      shotScale: 'Medium Portrait',
      cameraMove: 'Slow 50mm Dolly Push-In',
    },
  });
  assert.equal(fromCameraMove.valid, true, JSON.stringify(fromCameraMove.violations));
  assert.equal(fromCameraMove.shotPack?.spatial3DGuide.focalLengthMm, 50);

  const fromCloseFov = normalizeShotPackToV3({
    ...baseV2,
    spatial3DGuide: {
      ...legacyGuideBase,
      shotScale: 'Intimate Portrait',
      cameraMove: 'Subtle Breathing Hold',
      startCameraTransform: { fovDeg: 32, zMeters: 3.2, yawDeg: 0 },
    },
  });
  assert.equal(fromCloseFov.valid, true, JSON.stringify(fromCloseFov.violations));
  assert.equal(fromCloseFov.shotPack?.spatial3DGuide.focalLengthMm, 50);

  const fromDefaultFov = normalizeShotPackToV3({
    ...baseV2,
    spatial3DGuide: {
      ...legacyGuideBase,
      shotScale: 'Medium Wide',
      cameraMove: 'Dolly Push',
      startCameraTransform: { fovDeg: 35, zMeters: 6.8, yawDeg: 0 },
    },
  });
  assert.equal(fromDefaultFov.valid, true, JSON.stringify(fromDefaultFov.violations));
  assert.equal(fromDefaultFov.shotPack?.spatial3DGuide.focalLengthMm, 35);

  // adaptNorthBarnV2ToV3 fails closed on invalid or out-of-range explicit focalLengthMm
  for (const badFocal of [5, 250, Number.NaN, '50mm', null]) {
    const res = normalizeShotPackToV3({
      ...baseV2,
      spatial3DGuide: {
        ...baseV2.spatial3DGuide,
        focalLengthMm: badFocal,
      },
    });
    assert.equal(res.valid, false);
    assert.ok(
      res.violations.some(
        (v) =>
          v.field === 'spatial3DGuide.focalLengthMm' &&
          v.code === 'focal_length_out_of_bounds'
      ),
      `Expected focal_length_out_of_bounds for ${JSON.stringify(badFocal)}`
    );
  }

  // sanitizeLegacyShotPackToV3 clamps out-of-range explicit focalLengthMm
  const clampedLow = sanitizeLegacyShotPackToV3({
    ...baseV2,
    spatial3DGuide: { ...baseV2.spatial3DGuide, focalLengthMm: 4 },
  });
  assert.equal(clampedLow.valid, true, JSON.stringify(clampedLow.violations));
  assert.equal(clampedLow.shotPack?.spatial3DGuide.focalLengthMm, 12);

  const clampedHigh = sanitizeLegacyShotPackToV3({
    ...baseV2,
    spatial3DGuide: { ...baseV2.spatial3DGuide, focalLengthMm: 500 },
  });
  assert.equal(clampedHigh.valid, true, JSON.stringify(clampedHigh.violations));
  assert.equal(clampedHigh.shotPack?.spatial3DGuide.focalLengthMm, 200);
});

test('sanitizeLegacyShotPackToV3 preserves embedded cloud48 metadata, prevents nested cloud48 recursion, and falls back on corrupt JSON', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  const embeddedV2 = buildRunPodAntigravityShotPack(room, room.filmScenes[4]);
  const legacyEmbeddedV2 = {
    ...embeddedV2,
    bpm: 158,
    runnerTargets: ['runpod_pod_comfyui', 'google_drive_bridge'],
    spatial3DGuide: {
      ...embeddedV2.spatial3DGuide,
      vaceControlStrength: 0.96,
    },
    pinnedWorldBibleRefs: Array.from({ length: 8 }, (_, idx) => ({
      id: `wb_ref_${idx + 1}`,
      kind: 'character',
      name: `Canon Ref ${idx + 1}`,
      angleLabel: 'front',
      continuityNotes: 'Locked World Bible reference',
    })),
  };

  const plan = createDefaultSisterVideoPlan();
  const baseDriveJob = buildNorthBarnDriveJobPayload({
    projectId: plan.projectId,
    projectTitle: plan.title,
    beat: plan.beats[0],
  });

  // 1. Embedded object shotPack preserves pinnedWorldBibleRefs (8), bpm (158), and focalLengthMm (24)
  const sanitizedObject = sanitizeLegacyShotPackToV3({
    ...baseDriveJob.payload,
    shotPack: legacyEmbeddedV2,
    shotPackManifest: null,
  });
  assert.equal(
    sanitizedObject.valid,
    true,
    JSON.stringify(sanitizedObject.violations)
  );
  assert.equal(sanitizedObject.shotPack?.bpm, 158);
  assert.equal(sanitizedObject.shotPack?.pinnedWorldBibleRefs.length, 8);
  assert.equal(sanitizedObject.shotPack?.spatial3DGuide.focalLengthMm, 24);
  assert.deepEqual(sanitizedObject.shotPack?.runnerTargets, ['runpod_pod_comfyui']);
  assert.equal(validateNorthBarnShotPackV3(sanitizedObject.shotPack).valid, true);

  // 2. Embedded string shotPackManifest preserves pinnedWorldBibleRefs and bpm
  const sanitizedManifestStr = sanitizeLegacyShotPackToV3({
    ...baseDriveJob.payload,
    shotPack: null,
    shotPackManifest: JSON.stringify(legacyEmbeddedV2),
  });
  assert.equal(
    sanitizedManifestStr.valid,
    true,
    JSON.stringify(sanitizedManifestStr.violations)
  );
  assert.equal(sanitizedManifestStr.shotPack?.bpm, 158);
  assert.equal(sanitizedManifestStr.shotPack?.pinnedWorldBibleRefs.length, 8);
  assert.equal(validateNorthBarnShotPackV3(sanitizedManifestStr.shotPack).valid, true);

  // 3. Nested / cyclic nbs.runpod-cloud48.v2 payloads do not recurse infinitely
  const cyclicCloud48: Record<string, unknown> = {
    ...baseDriveJob.payload,
    shotPack: null,
    shotPackManifest: null,
  };
  cyclicCloud48.shotPack = cyclicCloud48;
  cyclicCloud48.shotPackManifest = JSON.stringify({
    ...baseDriveJob.payload,
    shotPack: null,
    shotPackManifest: null,
  });
  const sanitizedCyclic = sanitizeLegacyShotPackToV3(cyclicCloud48);
  assert.equal(
    sanitizedCyclic.valid,
    true,
    JSON.stringify(sanitizedCyclic.violations)
  );
  assert.equal(sanitizedCyclic.shotPack?.pinnedWorldBibleRefs.length, 0);
  assert.equal(validateNorthBarnShotPackV3(sanitizedCyclic.shotPack).valid, true);

  // 4. Corrupt JSON in shotPackManifest falls back cleanly to top-level beat fields
  const sanitizedCorruptJson = sanitizeLegacyShotPackToV3({
    ...baseDriveJob.payload,
    shotPack: null,
    shotPackManifest: '{not-valid-json',
  });
  assert.equal(
    sanitizedCorruptJson.valid,
    true,
    JSON.stringify(sanitizedCorruptJson.violations)
  );
  assert.equal(sanitizedCorruptJson.shotPack?.bpm, 124);
  assert.equal(sanitizedCorruptJson.shotPack?.pinnedWorldBibleRefs.length, 0);
  assert.equal(
    validateNorthBarnShotPackV3(sanitizedCorruptJson.shotPack).valid,
    true
  );
});

test('normalizeShotPackToV3 blocks circular and nested nbs.runpod-cloud48.v2 payloads without RangeError', () => {
  const plan = createDefaultSisterVideoPlan();
  const baseDriveJob = buildNorthBarnDriveJobPayload({
    projectId: plan.projectId,
    projectTitle: plan.title,
    beat: plan.beats[0],
  });

  // 1. Self-referential / circular cloud48 object via shotPack
  const circularCloud48: Record<string, unknown> = {
    ...baseDriveJob.payload,
    shotPack: null,
    shotPackManifest: null,
  };
  circularCloud48.shotPack = circularCloud48;

  const circularRes = normalizeShotPackToV3(circularCloud48);
  assert.equal(circularRes.valid, false);
  assert.equal(circularRes.shotPack, null);
  assert.equal(circularRes.sourceSchema, 'nbs.runpod-cloud48.v2');
  assert.ok(
    circularRes.violations.some((v) => v.code === 'nested_cloud48_not_allowed'),
    `Expected nested_cloud48_not_allowed, got: ${JSON.stringify(circularRes.violations)}`
  );

  // 2. Nested cloud48 object and JSON string via shotPackManifest
  const innerCloud48 = {
    ...baseDriveJob.payload,
    shotPack: null,
    shotPackManifest: null,
  };
  const nestedObjRes = normalizeShotPackToV3({
    ...baseDriveJob.payload,
    shotPack: innerCloud48,
    shotPackManifest: null,
  });
  assert.equal(nestedObjRes.valid, false);
  assert.equal(nestedObjRes.shotPack, null);
  assert.ok(
    nestedObjRes.violations.some((v) => v.code === 'nested_cloud48_not_allowed')
  );

  const nestedJsonRes = normalizeShotPackToV3({
    ...baseDriveJob.payload,
    shotPack: null,
    shotPackManifest: JSON.stringify(innerCloud48),
  });
  assert.equal(nestedJsonRes.valid, false);
  assert.equal(nestedJsonRes.shotPack, null);
  assert.ok(
    nestedJsonRes.violations.some((v) => v.code === 'nested_cloud48_not_allowed')
  );
});

test('normalizeShotPackToV3 enforces post-adaptation V3 validation and loom3d fail-closed numeric checks', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const room = state.studios.film;
  const baseV2 = buildRunPodAntigravityShotPack(room, room.filmScenes[0]);

  // 1. V2 with 17 runnerTargets fails closed
  const tooManyTargetsV2 = normalizeShotPackToV3({
    ...baseV2,
    runnerTargets: Array.from(
      { length: MAX_RUNNER_TARGETS + 1 },
      () => 'runpod_serverless'
    ),
  });
  assert.equal(tooManyTargetsV2.valid, false);
  assert.equal(tooManyTargetsV2.shotPack, null);
  assert.ok(
    tooManyTargetsV2.violations.some(
      (v) => v.field === 'runnerTargets' && v.code === 'invalid_runner_targets'
    )
  );

  // 2. V2 with prompt > 8000 chars fails closed
  const longPromptV2 = normalizeShotPackToV3({
    ...baseV2,
    directorPrompt: 'A'.repeat(MAX_SHOT_PACK_PROMPT_LENGTH + 1),
  });
  assert.equal(longPromptV2.valid, false);
  assert.equal(longPromptV2.shotPack, null);
  assert.ok(
    longPromptV2.violations.some(
      (v) => v.field === 'directorPrompt' && v.code === 'invalid_string_field'
    )
  );

  // 3. loom3d with prompt > 8000 chars, negative/NaN byteLength, or fractional frameCount fails closed
  const wan22Pack = buildWan22ShotPackManifest({
    world: WORLD_ARCHETYPES[0],
    stage: DEFAULT_CINEMA_STAGE_CONFIG,
    rigMode: 'crane',
    focalLengthMm: 35,
    sculptLabel: 'Aiyla',
    startFrameDataUrl: 'data:image/png;base64,' + 'A'.repeat(120),
    midFrameDataUrl: 'data:image/png;base64,' + 'B'.repeat(120),
    endFrameDataUrl: 'data:image/png;base64,' + 'C'.repeat(120),
    aovDepthNormalDataUrl: 'data:image/png;base64,' + 'D'.repeat(120),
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
  const baseLoom = JSON.parse(wan22Pack.manifestJson) as Record<string, unknown>;

  const longPromptLoom = normalizeShotPackToV3({
    ...baseLoom,
    prompt: 'B'.repeat(MAX_SHOT_PACK_PROMPT_LENGTH + 1),
  });
  assert.equal(longPromptLoom.valid, false);
  assert.equal(longPromptLoom.shotPack, null);
  assert.ok(
    longPromptLoom.violations.some((v) => v.code === 'invalid_string_field')
  );

  for (const badByteLength of [-1, Number.NaN, Number.POSITIVE_INFINITY, 12.5]) {
    const res = normalizeShotPackToV3({
      ...baseLoom,
      vaceControlInputs: {
        ...(baseLoom.vaceControlInputs as Record<string, unknown>),
        control_video: {
          ...((baseLoom.vaceControlInputs as Record<string, unknown>)
            .control_video as Record<string, unknown>),
          byteLength: badByteLength,
        },
      },
    });
    assert.equal(res.valid, false, `Expected failure for byteLength=${String(badByteLength)}`);
    assert.equal(res.shotPack, null);
    assert.ok(
      res.violations.some((v) => v.code === 'invalid_control_video_byte_length')
    );
  }

  for (const badFrameCount of [0.5, 24.7]) {
    const res = normalizeShotPackToV3({
      ...baseLoom,
      vaceControlInputs: {
        ...(baseLoom.vaceControlInputs as Record<string, unknown>),
        control_video: {
          ...((baseLoom.vaceControlInputs as Record<string, unknown>)
            .control_video as Record<string, unknown>),
          frameCount: badFrameCount,
        },
      },
    });
    assert.equal(res.valid, false, `Expected failure for frameCount=${String(badFrameCount)}`);
    assert.equal(res.shotPack, null);
    assert.ok(
      res.violations.some((v) => v.code === 'invalid_control_video_frames')
    );
  }

  // 4. cloud48 with oversized plainAction (> 8000 chars) fails closed
  const plan = createDefaultSisterVideoPlan();
  const baseDriveJob = buildNorthBarnDriveJobPayload({
    projectId: plan.projectId,
    projectTitle: plan.title,
    beat: plan.beats[0],
  });
  const longPromptCloud48 = normalizeShotPackToV3({
    ...baseDriveJob.payload,
    shotPack: null,
    shotPackManifest: null,
    beat: {
      ...(baseDriveJob.payload.beat as Record<string, unknown>),
      plainAction: 'C'.repeat(MAX_SHOT_PACK_PROMPT_LENGTH + 1),
    },
  });
  assert.equal(longPromptCloud48.valid, false);
  assert.equal(longPromptCloud48.shotPack, null);
  assert.ok(
    longPromptCloud48.violations.some((v) => v.code === 'invalid_string_field')
  );
});

test('validateNorthBarnShotPackV2 and validateNorthBarnShotPackV3 reject empty, missing, or malformed dualMasterCameras subfields', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const baseV2 = buildRunPodAntigravityShotPack(
    state.studios.film,
    state.studios.film.filmScenes[0]
  );
  const baseV3 = normalizeShotPackToV3(baseV2).shotPack!;

  const malformedCameras = [
    { masterA_16x9: {}, masterB_9x16: {} },
    {
      masterA_16x9: { resolution: '3840x2160', fovDeg: Number.NaN },
      masterB_9x16: { resolution: '1080x1920', fovDeg: 40, mobileSafeBox: true },
    },
    {
      masterA_16x9: { resolution: 'invalid', fovDeg: 34 },
      masterB_9x16: { resolution: '1080x1920', fovDeg: 40, mobileSafeBox: 'yes' },
    },
    {
      masterA_16x9: { resolution: '3840x2160', fovDeg: 34 },
      masterB_9x16: { resolution: '1080x1920', fovDeg: -5, mobileSafeBox: true },
    },
  ];

  for (const dualMasterCameras of malformedCameras) {
    const v2Check = validateNorthBarnShotPackV2({ ...baseV2, dualMasterCameras });
    assert.equal(v2Check.valid, false);
    assert.ok(
      v2Check.violations.some((v) => v.code === 'invalid_dual_master_camera'),
      `Expected V2 invalid_dual_master_camera for ${JSON.stringify(dualMasterCameras)}`
    );

    const v3Check = validateNorthBarnShotPackV3({ ...baseV3, dualMasterCameras });
    assert.equal(v3Check.valid, false);
    assert.ok(
      v3Check.violations.some((v) => v.code === 'invalid_dual_master_camera'),
      `Expected V3 invalid_dual_master_camera for ${JSON.stringify(dualMasterCameras)}`
    );
  }
});

test('sanitizeLegacyShotPackToV3 clamps extreme loom3d control_video bounds, slices runnerTargets, and truncates oversized strings', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const baseV2 = buildRunPodAntigravityShotPack(
    state.studios.film,
    state.studios.film.filmScenes[0]
  );

  // 1. Legacy V2 with 25 runnerTargets, oversized strings, and empty dualMasterCameras
  const sanitizedV2 = sanitizeLegacyShotPackToV3({
    ...baseV2,
    projectId: 'P'.repeat(500),
    projectTitle: 'T'.repeat(500),
    directorPrompt: 'D'.repeat(MAX_SHOT_PACK_PROMPT_LENGTH + 500),
    runnerTargets: Array.from({ length: 25 }, () => 'runpod_serverless'),
    dualMasterCameras: { masterA_16x9: {}, masterB_9x16: {} },
  });
  assert.equal(sanitizedV2.valid, true, JSON.stringify(sanitizedV2.violations));
  assert.ok(sanitizedV2.shotPack);
  assert.equal(sanitizedV2.shotPack.runnerTargets.length, MAX_RUNNER_TARGETS);
  assert.equal(sanitizedV2.shotPack.directorPrompt.length, MAX_SHOT_PACK_PROMPT_LENGTH);
  assert.equal(validateNorthBarnShotPackV3(sanitizedV2.shotPack).valid, true);

  // 2. Legacy loom3d with extreme control_video duration/frameCount, negative byteLength, and oversized prompt
  const wan22Pack = buildWan22ShotPackManifest({
    world: WORLD_ARCHETYPES[0],
    stage: DEFAULT_CINEMA_STAGE_CONFIG,
    rigMode: 'crane',
    focalLengthMm: 35,
    sculptLabel: 'Aiyla',
    startFrameDataUrl: 'data:image/png;base64,' + 'A'.repeat(120),
    midFrameDataUrl: 'data:image/png;base64,' + 'B'.repeat(120),
    endFrameDataUrl: 'data:image/png;base64,' + 'C'.repeat(120),
    aovDepthNormalDataUrl: 'data:image/png;base64,' + 'D'.repeat(120),
    controlVideo: {
      dataUrl: 'data:video/webm;base64,' + 'E'.repeat(120),
      filename: 'extreme.webm',
      mimeType: 'video/webm',
      durationSec: 4,
      fps: 24,
      frameCount: 96,
      byteLength: 48000,
    },
  });
  const baseLoom = JSON.parse(wan22Pack.manifestJson) as Record<string, unknown>;
  const sanitizedLoom = sanitizeLegacyShotPackToV3({
    ...baseLoom,
    prompt: 'L'.repeat(MAX_SHOT_PACK_PROMPT_LENGTH + 500),
    vaceControlInputs: {
      ...(baseLoom.vaceControlInputs as Record<string, unknown>),
      control_video: {
        ...((baseLoom.vaceControlInputs as Record<string, unknown>)
          .control_video as Record<string, unknown>),
        durationSec: MAX_SHOT_PACK_TIMING_SEC * 10,
        frameCount: MAX_SHOT_PACK_FRAMES * 10,
        byteLength: -999,
      },
    },
  });
  assert.equal(sanitizedLoom.valid, true, JSON.stringify(sanitizedLoom.violations));
  assert.ok(sanitizedLoom.shotPack);
  assert.equal(
    sanitizedLoom.shotPack.vace3DAnchors.control_video_duration_sec,
    MAX_SHOT_PACK_TIMING_SEC
  );
  assert.equal(
    sanitizedLoom.shotPack.vace3DAnchors.control_video_frames,
    MAX_SHOT_PACK_FRAMES
  );
  assert.equal(sanitizedLoom.shotPack.vace3DAnchors.control_video_byte_length, null);
  assert.equal(
    sanitizedLoom.shotPack.directorPrompt.length,
    MAX_SHOT_PACK_PROMPT_LENGTH
  );
  assert.equal(validateNorthBarnShotPackV3(sanitizedLoom.shotPack).valid, true);
});

test('buildRunPodAntigravityShotPack handles null scene, oversized vault refs, invalid sceneKey, traversal filename, and empty anchor URLs without throwing', () => {
  const state = createInitialNorthBarnMultiStudioState();
  const baseRoom = state.studios.film;
  const baseScene = baseRoom.filmScenes[0];

  // 1. Null scene never throws and emits valid V2 + V3 manifest
  const nullScenePack = buildRunPodAntigravityShotPack(
    baseRoom,
    null as unknown as typeof baseScene
  );
  assert.equal(validateNorthBarnShotPackV2(nullScenePack).valid, true);
  const nullSceneV3 = normalizeShotPackToV3(nullScenePack);
  assert.equal(nullSceneV3.valid, true, JSON.stringify(nullSceneV3.violations));
  assert.equal(validateNorthBarnShotPackV3(nullSceneV3.shotPack).valid, true);

  // 2. Oversized vault descriptions, invalid sceneKey, traversal filename, empty start3DSnapUrl, extreme control video bounds
  const hostileRoom = {
    ...baseRoom,
    activeProjectId: 'P'.repeat(500),
    projectTitle: 'T'.repeat(500),
    songLabel: 'S'.repeat(500),
    vaultEntities: [
      {
        ...baseRoom.vaultEntities[0],
        pinnedToWorldBible: true,
        description: 'X'.repeat(MAX_PINNED_REF_FIELD_LENGTH + 500),
      },
    ],
  };
  const hostileScene = {
    ...baseScene,
    sceneKey: 'volcano_lair' as unknown as typeof baseScene.sceneKey,
    directorPrompt: 'D'.repeat(MAX_SHOT_PACK_PROMPT_LENGTH + 500),
    start3DSnapUrl: '',
    end3DSnapUrl: 'javascript:alert(1)',
    aov3DSnapUrl: 'https://evil.example.com/aov.png',
    controlVideoDataUrl: 'file:///tmp/evil.webm',
    controlVideoFilename: '../../../../etc/passwd',
    controlVideoDurationSec: MAX_SHOT_PACK_TIMING_SEC * 5,
    controlVideoFrameCount: MAX_SHOT_PACK_FRAMES * 5,
  };

  const hardenedPack = buildRunPodAntigravityShotPack(hostileRoom, hostileScene);
  assert.equal(hardenedPack.spatial3DGuide.sceneKey, 'clearing');
  assert.equal(hardenedPack.vace3DAnchors?.start_image, null);
  assert.equal(hardenedPack.vace3DAnchors?.end_image, null);
  assert.equal(hardenedPack.vace3DAnchors?.aov_depth_normal, null);
  assert.equal(hardenedPack.vace3DAnchors?.control_video_webm, null);
  assert.equal(hardenedPack.vace3DAnchors?.control_video_filename, null);
  assert.equal(
    hardenedPack.vace3DAnchors?.control_video_duration_sec,
    MAX_SHOT_PACK_TIMING_SEC
  );
  assert.equal(
    hardenedPack.vace3DAnchors?.control_video_frames,
    MAX_SHOT_PACK_FRAMES
  );
  assert.equal(
    hardenedPack.pinnedWorldBibleRefs[0]?.continuityNotes.length,
    MAX_PINNED_REF_FIELD_LENGTH
  );

  const v2Res = validateNorthBarnShotPackV2(hardenedPack);
  assert.equal(v2Res.valid, true, JSON.stringify(v2Res.violations));
  const v3Res = normalizeShotPackToV3(hardenedPack);
  assert.equal(v3Res.valid, true, JSON.stringify(v3Res.violations));
  assert.equal(validateNorthBarnShotPackV3(v3Res.shotPack).valid, true);
});
