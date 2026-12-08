import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBlockingFormationPreset,
  buildWan22ShotPackManifest,
  clampMarkToStageBounds,
  DEFAULT_CINEMA_STAGE_CONFIG,
  DEFAULT_STAGE_CAST_MARKS,
  evaluateBeatFxFrame,
  evaluateStageCinemaShot,
  getIndoorRoomPreset,
  MAX_SAFE_FLASH_HZ,
  recommendWan22VaceStrength,
  RUSKIN_MAX_LUMINANCE,
} from './cinemaStageStudio';
import { WORLD_ARCHETYPES } from './worldArchetypes';
import { compileWorldScene } from './terrainSolver';
import { evaluateCinemaShot } from './cinemaRig';

test('clampMarkToStageBounds keeps indoor actors clear of architectural walls', () => {
  const room = getIndoorRoomPreset('recording_loft');
  const clamped = clampMarkToStageBounds(
    {
      ...DEFAULT_STAGE_CAST_MARKS[0],
      x: 99,
      z: -99,
      yawDeg: 270,
      scale: 4.5,
    },
    'indoor_room',
    'recording_loft'
  );

  assert.ok(Math.abs(clamped.x) <= room.widthM * 0.5 - 1.4);
  assert.ok(Math.abs(clamped.z) <= room.depthM * 0.5 - 1.4);
  assert.equal(clamped.yawDeg, -90);
  assert.equal(clamped.scale, 2.5);
});

test('applyBlockingFormationPreset places distinct multi-character marks inside room bounds', () => {
  const band = applyBlockingFormationPreset(
    DEFAULT_STAGE_CAST_MARKS,
    'band_triangle',
    'indoor_room',
    'obsidian_soundstage'
  );
  const enabled = band.filter((m) => m.enabled);
  assert.equal(enabled.length, 4);
  assert.notEqual(enabled[0].x, enabled[1].x);
  assert.notEqual(enabled[0].z, enabled[2].z);
});

test('evaluateBeatFxFrame enforces Ruskin <= 0.84 luminance cap and <= 3.0 Hz flash limiter', () => {
  const fastFrame = evaluateBeatFxFrame(
    {
      preset: 'beat_bloom',
      bpm: 240, // 4.0 Hz raw -> must sub-divide to <= 3.0 Hz
      intensity: 0.99, // above 0.84 -> must clamp to <= 0.84
      accentHex: '#f59e0b',
    },
    1.25
  );

  assert.ok(fastFrame.effectiveHz <= MAX_SAFE_FLASH_HZ);
  assert.equal(fastFrame.effectiveHz, 2.0);
  assert.ok(fastFrame.clampedIntensity <= RUSKIN_MAX_LUMINANCE);
  assert.ok(fastFrame.effectiveLuminance <= RUSKIN_MAX_LUMINANCE);
});

test('evaluateStageCinemaShot keeps indoor camera inside room walls and ceiling', () => {
  const world = WORLD_ARCHETYPES[0];
  const compiled = compileWorldScene(world);
  const room = getIndoorRoomPreset('cathedral_hall');
  const stage = {
    ...DEFAULT_CINEMA_STAGE_CONFIG,
    mode: 'indoor_room' as const,
    roomId: 'cathedral_hall' as const,
  };

  for (const rig of ['crane', 'dolly', 'orbit', 'canyon'] as const) {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const pose = evaluateStageCinemaShot(
        rig,
        t,
        stage,
        compiled.grid,
        world,
        evaluateCinemaShot
      );
      assert.ok(Math.abs(pose.position[0]) <= room.widthM * 0.5);
      assert.ok(pose.position[1] >= 0.9 && pose.position[1] <= room.heightM);
      assert.ok(pose.position[2] >= -room.depthM * 0.5 + 1.0);
    }
  }
});

test('buildWan22ShotPackManifest bundles per-actor GLB slots + continuous Depth+Normal control_video', () => {
  const world = WORLD_ARCHETYPES[0];
  const strength85 = recommendWan22VaceStrength(85, 'canyon');
  const strength24 = recommendWan22VaceStrength(24, 'crane');
  assert.equal(strength85, 0.62);
  assert.equal(strength24, 0.82);

  const customStage = {
    ...DEFAULT_CINEMA_STAGE_CONFIG,
    marks: DEFAULT_CINEMA_STAGE_CONFIG.marks.map((m) =>
      m.id === 'mark_lead'
        ? { ...m, actorSource: 'custom_glb' as const, customGlbName: 'Elven_Queen_Rig' }
        : m.id === 'mark_costar'
          ? { ...m, actorSource: 'custom_glb' as const, customGlbName: 'Ranger_King_Rig' }
          : m
    ),
  };

  const pack = buildWan22ShotPackManifest({
    world,
    stage: customStage,
    rigMode: 'crane',
    focalLengthMm: 50,
    sculptLabel: 'Neon Vocalist GLB',
    markGlbLabels: {
      mark_lead: 'Elven_Queen_Rig',
      mark_costar: 'Ranger_King_Rig',
    },
    startFrameDataUrl: 'data:image/png;base64,START',
    midFrameDataUrl: 'data:image/png;base64,MID',
    endFrameDataUrl: 'data:image/png;base64,END',
    aovDepthNormalDataUrl: 'data:image/png;base64,AOV',
    controlVideo: {
      dataUrl: 'data:video/webm;base64,WEBM_AOV_CONTROL',
      filename: 'recording_loft_control_video_aov_4s.webm',
      mimeType: 'video/webm',
      durationSec: 4,
      fps: 24,
      frameCount: 96,
      byteLength: 42800,
    },
  });

  assert.equal(pack.recommendedVaceStrength, 0.72);
  assert.equal(pack.activeCastCount, 3);
  assert.equal(pack.controlVideoDataUrl, 'data:video/webm;base64,WEBM_AOV_CONTROL');
  assert.equal(pack.controlVideoFrameCount, 96);
  assert.ok(pack.enrichedPrompt.includes('Elven_Queen_Rig (.glb)'));
  assert.ok(pack.enrichedPrompt.includes('Ranger_King_Rig (.glb)'));

  const parsed = JSON.parse(pack.manifestJson);
  assert.equal(parsed.schema, 'loom3d.wan22_shot_pack.v2');
  assert.equal(parsed.camera.temporalAovFused, true);
  assert.equal(parsed.camera.hasContinuousControlVideo, true);
  assert.equal(parsed.vaceControlInputs.control_video.pass, 'fused_depth_normal_aov');
  assert.equal(parsed.vaceControlInputs.control_video.fps, 24);
  assert.ok(parsed.anchorsIncluded.includes('control_video_aov_webm'));
  assert.equal(parsed.castFloorPlanMarks[0].hasDedicatedGlbSlot, true);
  assert.equal(parsed.castFloorPlanMarks[1].hasDedicatedGlbSlot, true);
});
