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
import * as THREE from 'three';
import * as THREE_WEBGPU from 'three/webgpu';
import { context } from 'three/tsl';
import {
  buildBeatFxRig3D,
  createFusedDepthNormalAovMaterial,
  updateBeatFxRigFrame,
} from './beatFx3D';
import { WORLD_ARCHETYPES } from './worldArchetypes';
import { compileWorldScene } from './terrainSolver';
import { evaluateCinemaShot } from './cinemaRig';
import {
  FOCAL_LENGTH_MM_MIN,
  SHOT_PACK_BPM_MAX,
  SHOT_PACK_BPM_MIN,
  validateWan22ShotPackV2,
} from '../hub/shotPackGuardrails';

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

function buildHeadlessWgslShaders(object: THREE.Object3D): {
  vertexShader: string;
  fragmentShader: string;
} {
  const mockRenderer = {
    backend: {
      isWebGPUBackend: true,
      get: () => ({}),
      hasFeature: () => false,
      isOutputOpaque: () => true,
    },
    debug: { diagnostics: { keywords: true } },
    lighting: { enabled: false },
    shadowMap: { enabled: false },
    xr: { enabled: false },
    contextNode: context(),
    library: { fromMaterial: (m: THREE.Material) => m },
    nodes: {
      getForRenderCacheKey: () => '',
      getEnvironmentNode: () => null,
      getFogNode: () => null,
      getToneMappingNode: () => null,
    },
    getRenderTarget: () => null,
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720),
    getPixelRatio: () => 1,
    toneMapping: THREE.NoToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
  };
  interface HeadlessWgslBuilder {
    camera: THREE.Camera;
    scene: THREE.Scene;
    build: () => void;
    vertexShader?: string | null;
    fragmentShader?: string | null;
  }
  const builder = new THREE_WEBGPU.WGSLNodeBuilder(
    object,
    mockRenderer as unknown as THREE_WEBGPU.WebGPURenderer
  ) as unknown as HeadlessWgslBuilder;
  builder.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
  builder.scene = new THREE.Scene();
  builder.build();
  return {
    vertexShader: String(builder.vertexShader ?? ''),
    fragmentShader: String(builder.fragmentShader ?? ''),
  };
}

test('WebGPU beatFx3D & AOV materials emit pure WGSL NodeMaterials (zero GLSL tokens or ShaderMaterial) while preserving WebGL2 fallback', () => {
  const world = WORLD_ARCHETYPES[0];
  const compiled = compileWorldScene(world);

  const webgpuAov = createFusedDepthNormalAovMaterial(0.4, 28, 'webgpu');
  assert.equal(
    webgpuAov instanceof THREE.ShaderMaterial,
    false,
    'WebGPU AOV override material must not be a GLSL ShaderMaterial'
  );
  assert.equal(
    Boolean((webgpuAov as THREE.Material & { isNodeMaterial?: boolean }).isNodeMaterial),
    true,
    'WebGPU AOV override material must be a Three.js NodeMaterial'
  );
  const aovMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), webgpuAov);
  const aovWgsl = buildHeadlessWgslShaders(aovMesh);
  assert.ok(aovWgsl.vertexShader.includes('@vertex'));
  assert.ok(aovWgsl.fragmentShader.includes('@fragment'));
  assert.doesNotMatch(aovWgsl.vertexShader, /\bgl_[A-Za-z0-9_]+/);
  assert.doesNotMatch(aovWgsl.fragmentShader, /\bgl_[A-Za-z0-9_]+/);
  aovMesh.geometry.dispose();
  webgpuAov.dispose();

  const webglAov = createFusedDepthNormalAovMaterial(0.4, 28, 'webgl2');
  assert.equal(
    webglAov instanceof THREE.ShaderMaterial,
    true,
    'WebGL2 fallback AOV material remains ShaderMaterial'
  );
  webglAov.dispose();

  const presets = [
    'rain_streaks',
    'starlight_motes',
    'aurora_ribbons',
    'reflection_ripple',
    'beat_bloom',
  ] as const;

  const defaultSharedSpriteGeo = new THREE.Sprite().geometry;

  for (const preset of presets) {
    const stage = {
      ...DEFAULT_CINEMA_STAGE_CONFIG,
      beatFx: {
        preset,
        bpm: 128,
        intensity: 0.92,
        accentHex: '#f59e0b',
      },
    };
    const rig = buildBeatFxRig3D(stage, compiled.grid, world.terrain.waterLevel, 'webgpu');
    assert.ok(rig.uniformMaterials.length >= 1, `${preset} creates at least one material`);
    assert.ok(
      rig.uniformBindings && rig.uniformBindings.length === rig.uniformMaterials.length,
      `${preset} exposes uniform bindings for zero-alloc updates`
    );

    for (const mat of rig.uniformMaterials) {
      assert.equal(
        mat instanceof THREE.ShaderMaterial,
        false,
        `WebGPU Beat-FX preset ${preset} must not instantiate ShaderMaterial`
      );
      assert.equal(
        Boolean((mat as THREE.Material & { isNodeMaterial?: boolean }).isNodeMaterial),
        true,
        `WebGPU Beat-FX preset ${preset} must instantiate a NodeMaterial`
      );
    }

    for (const child of rig.group.children) {
      const wgsl = buildHeadlessWgslShaders(child);
      assert.ok(wgsl.vertexShader.includes('@vertex'), `${preset} compiles @vertex WGSL`);
      assert.ok(wgsl.fragmentShader.includes('@fragment'), `${preset} compiles @fragment WGSL`);
      assert.doesNotMatch(
        wgsl.vertexShader,
        /\bgl_[A-Za-z0-9_]+/,
        `${preset} vertex WGSL must not leak GLSL builtins`
      );
      assert.doesNotMatch(
        wgsl.fragmentShader,
        /\bgl_[A-Za-z0-9_]+/,
        `${preset} fragment WGSL must not leak GLSL builtins (e.g. gl_PointCoord)`
      );

      if (preset === 'starlight_motes') {
        assert.ok(
          child instanceof THREE.Sprite,
          'WebGPU starlight_motes uses instanced Sprite so sizeNode scales > 1px'
        );
        assert.ok(child.count >= 240, 'WebGPU starlight_motes sets instanced count');
        assert.notEqual(
          child.geometry,
          defaultSharedSpriteGeo,
          'WebGPU starlight_motes clones geometry so disposal never breaks shared Sprite singleton'
        );
        assert.ok(
          wgsl.vertexShader.includes('clamp('),
          'WebGPU starlight_motes compiles perspective sizeNode into @vertex WGSL'
        );
      }

      if (preset === 'rain_streaks') {
        assert.equal(
          wgsl.fragmentShader.includes('8.5'),
          false,
          'WebGPU rain_streaks interpolates vAlpha from @vertex without double-subtracting uTime in @fragment'
        );
      }
    }

    updateBeatFxRigFrame(rig, stage.beatFx, 2.5);
    for (const binding of rig.uniformBindings!) {
      assert.equal(binding.uTime.value, 2.5);
      assert.ok(binding.uLum.value > 0 && binding.uLum.value <= RUSKIN_MAX_LUMINANCE);
    }
  }

  // Verify WebGL2 fallback still returns ShaderMaterial
  const webglRig = buildBeatFxRig3D(
    {
      ...DEFAULT_CINEMA_STAGE_CONFIG,
      beatFx: { preset: 'starlight_motes', bpm: 120, intensity: 0.7, accentHex: '#38bdf8' },
    },
    compiled.grid,
    world.terrain.waterLevel,
    'webgl2'
  );
  assert.equal(webglRig.uniformMaterials[0] instanceof THREE.ShaderMaterial, true);
});

test('buildWan22ShotPackManifest sanitizes out-of-range, negative, and NaN bpm/intensity/focalLengthMm with zero null numeric JSON fields', () => {
  const world = WORLD_ARCHETYPES[0];

  const highAndNanPack = buildWan22ShotPackManifest({
    world,
    stage: {
      ...DEFAULT_CINEMA_STAGE_CONFIG,
      beatFx: {
        preset: 'beat_bloom',
        bpm: 260,
        intensity: Number.NaN,
        accentHex: '#f59e0b',
      },
    },
    rigMode: 'crane',
    focalLengthMm: -10,
    sculptLabel: 'Hero Rig',
    startFrameDataUrl: 'data:image/png;base64,START',
    midFrameDataUrl: 'data:image/png;base64,MID',
    endFrameDataUrl: 'data:image/png;base64,END',
    aovDepthNormalDataUrl: 'data:image/png;base64,AOV',
  });

  assert.equal(highAndNanPack.bpm, SHOT_PACK_BPM_MAX);
  assert.equal(highAndNanPack.focalLengthMm, FOCAL_LENGTH_MM_MIN);
  const parsedHigh = JSON.parse(highAndNanPack.manifestJson);
  assert.equal(parsedHigh.beatFx.bpm, SHOT_PACK_BPM_MAX);
  assert.equal(typeof parsedHigh.beatFx.intensity, 'number');
  assert.ok(
    parsedHigh.beatFx.intensity >= 0 && parsedHigh.beatFx.intensity <= RUSKIN_MAX_LUMINANCE
  );
  assert.equal(parsedHigh.camera.focalLengthMm, FOCAL_LENGTH_MM_MIN);
  assert.equal(validateWan22ShotPackV2(parsedHigh).valid, true);

  const lowAndNegPack = buildWan22ShotPackManifest({
    world,
    stage: {
      ...DEFAULT_CINEMA_STAGE_CONFIG,
      beatFx: {
        preset: 'starlight_motes',
        bpm: -50,
        intensity: -2.5,
        accentHex: '#fde68a',
      },
    },
    rigMode: 'dolly',
    focalLengthMm: Number.POSITIVE_INFINITY,
    sculptLabel: 'Hero Rig',
    startFrameDataUrl: 'data:image/png;base64,START',
    midFrameDataUrl: 'data:image/png;base64,MID',
    endFrameDataUrl: 'data:image/png;base64,END',
    aovDepthNormalDataUrl: 'data:image/png;base64,AOV',
  });

  assert.equal(lowAndNegPack.bpm, SHOT_PACK_BPM_MIN);
  const parsedLow = JSON.parse(lowAndNegPack.manifestJson);
  assert.equal(parsedLow.beatFx.bpm, SHOT_PACK_BPM_MIN);
  assert.equal(parsedLow.beatFx.intensity, 0);
  assert.equal(typeof parsedLow.camera.focalLengthMm, 'number');
  assert.ok(parsedLow.camera.focalLengthMm >= FOCAL_LENGTH_MM_MIN);
  assert.equal(validateWan22ShotPackV2(parsedLow).valid, true);
});

test('cinemaStageStudio fails closed on unknown room, formation, excess marks, and Beat FX presets', () => {
  assert.throws(
    () => getIndoorRoomPreset('nonexistent_room' as unknown as 'recording_loft'),
    /Unknown indoor room preset "nonexistent_room"/i
  );

  assert.throws(
    () =>
      applyBlockingFormationPreset(
        DEFAULT_STAGE_CAST_MARKS,
        'nonexistent_formation' as unknown as 'band_triangle',
        'indoor_room',
        'recording_loft'
      ),
    /Unknown blocking formation preset "nonexistent_formation"/i
  );

  assert.throws(
    () =>
      applyBlockingFormationPreset(
        DEFAULT_STAGE_CAST_MARKS,
        'toString' as unknown as 'band_triangle',
        'indoor_room',
        'recording_loft'
      ),
    /Unknown blocking formation preset "toString"/i
  );

  const fiveMarks = [
    ...DEFAULT_STAGE_CAST_MARKS,
    { ...DEFAULT_STAGE_CAST_MARKS[0]!, id: 'extra_mark_5', roleLabel: 'Extra' },
  ];
  assert.throws(
    () =>
      applyBlockingFormationPreset(
        fiveMarks,
        'band_triangle',
        'indoor_room',
        'recording_loft'
      ),
    /supports at most 4 stage marks \(received 5\)/i
  );

  assert.throws(
    () =>
      buildWan22ShotPackManifest({
        world: WORLD_ARCHETYPES[0]!,
        stage: {
          ...DEFAULT_CINEMA_STAGE_CONFIG,
          beatFx: {
            ...DEFAULT_CINEMA_STAGE_CONFIG.beatFx,
            preset: 'laser_strobe' as unknown as 'off',
          },
        },
        rigMode: 'orbit',
        focalLengthMm: 35,
        sculptLabel: 'Hero Rig',
        startFrameDataUrl: 'data:image/png;base64,START',
        midFrameDataUrl: 'data:image/png;base64,MID',
        endFrameDataUrl: 'data:image/png;base64,END',
        aovDepthNormalDataUrl: 'data:image/png;base64,AOV',
      }),
    /Unknown Beat FX preset "laser_strobe"/i
  );
});


