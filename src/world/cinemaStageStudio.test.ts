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
  type StageCastMark,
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
import { WHERE_STARLIGHT_FALLS_12_BEATS } from '../hub/northBarnStudioStore';
import { SEED_ARCHETYPES } from '../engine/archetypes';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import {
  buildStageCastMarks3D,
  computeStageCastStructuralSignature,
  sanitizeStageConfigForGlbSlots,
  syncStageCastMarksPose3D,
} from './indoorStage3D';
import {
  buildBeatAdaptedStageConfig,
  createBeatCastManager,
} from './teaRide3DStageBaker';
import fs from 'node:fs';
import path from 'node:path';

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

function createMockGlbAsset(filename: string): ImportedGlbAsset {
  const root = new THREE.Group();
  root.name = `MockGlb_${filename}`;
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.6, 1.8, 0.4),
    new THREE.MeshStandardMaterial({ color: 0x99aabb })
  );
  mesh.name = 'ActorBody';
  root.add(mesh);

  const idleTrack = new THREE.NumberKeyframeTrack(
    'ActorBody.position[y]',
    [0, 1.0],
    [0, 0.05]
  );
  const walkTrack = new THREE.NumberKeyframeTrack(
    'ActorBody.position[y]',
    [0, 1.5],
    [0, 0.15]
  );
  const surgeTrack = new THREE.NumberKeyframeTrack(
    'ActorBody.position[y]',
    [0, 2.0],
    [0, 0.3]
  );

  const idleClip = new THREE.AnimationClip('Idle_Breathe', 1.0, [idleTrack]);
  const walkClip = new THREE.AnimationClip('Walk_Forward', 1.5, [walkTrack]);
  const surgeClip = new THREE.AnimationClip('Surge_Action', 2.0, [surgeTrack]);

  return {
    id: `glb_${filename}`,
    name: filename,
    filename,
    object: root,
    animations: [idleClip, walkClip, surgeClip],
    clipNames: [idleClip.name, walkClip.name, surgeClip.name],
    boneCount: 0,
    triangleCount: 12,
    widthM: 0.6,
    heightM: 1.8,
    depthM: 0.4,
  };
}

test('computeStageCastStructuralSignature separates structural asset inputs from transient pose and beat state', () => {
  const baseMarks = DEFAULT_CINEMA_STAGE_CONFIG.marks.map((m) => ({ ...m }));
  const baseSig = computeStageCastStructuralSignature({
    marks: baseMarks,
    customActorGenome: SEED_ARCHETYPES[0],
    importedGlb: null,
    markGlbSlots: {},
    isSoftwareGl: false,
    requireCharacterGlb: false,
  });

  // Transient edits MUST NOT change the structural signature
  const transientMarks = baseMarks.map((m, idx) => ({
    ...m,
    enabled: idx % 2 === 0,
    x: m.x + 2.5,
    z: m.z - 1.25,
    yawDeg: (m.yawDeg + 45) % 180,
    motionMode: (idx === 0 ? 'surge' : 'walk') as 'idle' | 'walk' | 'surge',
  }));
  const transientSig = computeStageCastStructuralSignature({
    marks: transientMarks,
    customActorGenome: SEED_ARCHETYPES[0],
    importedGlb: null,
    markGlbSlots: {},
    isSoftwareGl: false,
    requireCharacterGlb: false,
  });
  assert.equal(
    transientSig,
    baseSig,
    'Changing enabled, x, z, yawDeg, or motionMode must not alter structural cast signature'
  );

  // Structural edits MUST change the structural signature
  const mockGlb = createMockGlbAsset('hero_lead.glb');
  const structuralVariants: Array<[string, string]> = [
    [
      'mark.id',
      computeStageCastStructuralSignature({
        marks: baseMarks.map((m, i) => (i === 0 ? { ...m, id: 'mark_alt' } : m)),
        customActorGenome: SEED_ARCHETYPES[0],
        isSoftwareGl: false,
      }),
    ],
    [
      'mark.actorSource',
      computeStageCastStructuralSignature({
        marks: baseMarks.map((m, i) =>
          i === 0 ? { ...m, actorSource: 'alpine_stag' } : m
        ),
        customActorGenome: SEED_ARCHETYPES[0],
        isSoftwareGl: false,
      }),
    ],
    [
      'mark.scale',
      computeStageCastStructuralSignature({
        marks: baseMarks.map((m, i) => (i === 0 ? { ...m, scale: 1.45 } : m)),
        customActorGenome: SEED_ARCHETYPES[0],
        isSoftwareGl: false,
      }),
    ],
    [
      'mark.badgeColorHex',
      computeStageCastStructuralSignature({
        marks: baseMarks.map((m, i) =>
          i === 0 ? { ...m, badgeColorHex: '#ff00aa' } : m
        ),
        customActorGenome: SEED_ARCHETYPES[0],
        isSoftwareGl: false,
      }),
    ],
    [
      'mark.customGlbClipIndex',
      computeStageCastStructuralSignature({
        marks: baseMarks.map((m, i) =>
          i === 0 ? { ...m, customGlbClipIndex: 0 } : m
        ),
        customActorGenome: SEED_ARCHETYPES[0],
        isSoftwareGl: false,
      }),
    ],
    [
      'customActorGenome.id',
      computeStageCastStructuralSignature({
        marks: baseMarks,
        customActorGenome: SEED_ARCHETYPES[1],
        isSoftwareGl: false,
      }),
    ],
    [
      'importedGlb.filename',
      computeStageCastStructuralSignature({
        marks: baseMarks,
        customActorGenome: SEED_ARCHETYPES[0],
        importedGlb: mockGlb,
        isSoftwareGl: false,
      }),
    ],
    [
      'markGlbSlots',
      computeStageCastStructuralSignature({
        marks: baseMarks,
        customActorGenome: SEED_ARCHETYPES[0],
        markGlbSlots: { mark_lead: mockGlb },
        isSoftwareGl: false,
      }),
    ],
    [
      'isSoftwareGl',
      computeStageCastStructuralSignature({
        marks: baseMarks,
        customActorGenome: SEED_ARCHETYPES[0],
        isSoftwareGl: true,
      }),
    ],
    [
      'requireCharacterGlb',
      computeStageCastStructuralSignature({
        marks: baseMarks,
        customActorGenome: SEED_ARCHETYPES[0],
        isSoftwareGl: false,
        requireCharacterGlb: true,
      }),
    ],
  ];

  for (const [label, sig] of structuralVariants) {
    assert.notEqual(
      sig,
      baseSig,
      `Structural input "${label}" must change cast structural signature`
    );
  }
});

test('syncStageCastMarksPose3D updates pose, visibility, selection ring opacity, and rigged GLB clips in place', () => {
  const world = WORLD_ARCHETYPES[0]!;
  const compiled = compileWorldScene(world);
  const leadGlb = createMockGlbAsset('aiyla_rig.glb');

  const initialStage = {
    ...DEFAULT_CINEMA_STAGE_CONFIG,
    mode: 'indoor_room' as const,
    selectedMarkId: 'mark_lead',
    marks: DEFAULT_CINEMA_STAGE_CONFIG.marks.map((m) =>
      m.id === 'mark_lead'
        ? {
            ...m,
            actorSource: 'custom_glb' as const,
            enabled: true,
            x: 0,
            z: 0,
            yawDeg: 0,
            motionMode: 'idle' as const,
            customGlbClipIndex: undefined,
          }
        : m.id === 'mark_costar'
          ? { ...m, enabled: false, x: 1.5, z: 0.5, yawDeg: -15 }
          : { ...m }
    ),
  };

  const built = buildStageCastMarks3D(
    initialStage,
    compiled.grid,
    world.terrain.waterLevel,
    true,
    null,
    null,
    { mark_lead: leadGlb },
    true
  );

  assert.equal(built.handles.length, 4, 'includeAllMarks builds all 4 cast marks');
  const leadHandle = built.handles.find((h) => h.mark.id === 'mark_lead')!;
  const costarHandle = built.handles.find((h) => h.mark.id === 'mark_costar')!;
  assert.ok(leadHandle.ringMat, 'handle retains ringMat reference');
  assert.equal(leadHandle.ringMat.opacity, 0.92);
  assert.equal(costarHandle.ringMat?.opacity, 0.58);
  assert.equal(costarHandle.rootGroup.visible, false);
  assert.equal(leadHandle.activeClip?.name, 'Idle_Breathe');
  assert.equal(leadHandle.clipDuration, 1.0);

  const origLeadGroup = leadHandle.rootGroup;
  const origLeadRingMat = leadHandle.ringMat;

  // Update pose, selection, visibility, mode -> outdoor, and GLB motionMode -> walk
  const updatedStage = {
    ...initialStage,
    mode: 'outdoor_world' as const,
    selectedMarkId: 'mark_costar',
    marks: initialStage.marks.map((m) =>
      m.id === 'mark_lead'
        ? { ...m, x: 2.25, z: -1.75, yawDeg: 45, motionMode: 'walk' as const }
        : m.id === 'mark_costar'
          ? { ...m, enabled: true, x: -1.5, z: 1.25, yawDeg: -30 }
          : m
    ),
  };

  syncStageCastMarksPose3D(
    built.handles,
    updatedStage,
    compiled.grid,
    world.terrain.waterLevel
  );

  assert.equal(leadHandle.rootGroup, origLeadGroup, 'sync mutates existing rootGroup in place');
  assert.equal(leadHandle.ringMat, origLeadRingMat, 'sync mutates existing ringMat in place');
  assert.equal(leadHandle.rootGroup.position.x, 2.25);
  assert.equal(leadHandle.rootGroup.position.z, -1.75);
  assert.ok(Math.abs(leadHandle.rootGroup.rotation.y - (45 * Math.PI) / 180) < 1e-6);
  assert.equal(leadHandle.ringMat.opacity, 0.58);
  assert.equal(costarHandle.rootGroup.visible, true);
  assert.equal(costarHandle.ringMat?.opacity, 0.92);
  assert.equal(leadHandle.activeClip?.name, 'Walk_Forward');
  assert.equal(leadHandle.clipDuration, 1.5);
  assert.equal(
    leadHandle.mixer?.clipAction(leadGlb.animations[0]!).isRunning(),
    false,
    'previous GLB clip action is stopped'
  );
  assert.equal(
    leadHandle.mixer?.clipAction(leadGlb.animations[1]!).isRunning(),
    true,
    'new GLB clip action is playing'
  );

  // Switch again to surge
  const surgeStage = {
    ...updatedStage,
    marks: updatedStage.marks.map((m) =>
      m.id === 'mark_lead' ? { ...m, motionMode: 'surge' as const } : m
    ),
  };
  syncStageCastMarksPose3D(
    built.handles,
    surgeStage,
    compiled.grid,
    world.terrain.waterLevel
  );
  assert.equal(leadHandle.activeClip?.name, 'Surge_Action');
  assert.equal(leadHandle.clipDuration, 2.0);
});

test('createBeatCastManager performs 1 structural build across all 12 WHERE_STARLIGHT_FALLS_12_BEATS transitions and restores, 0 rebuilds on non-structural edits, and clean disposal on structural edits', () => {
  const scene3D = new THREE.Scene();
  let buildCount = 0;
  let syncCount = 0;
  let disposeCount = 0;

  const manager = createBeatCastManager(
    {
      stageConfig: {
        ...DEFAULT_CINEMA_STAGE_CONFIG,
        marks: DEFAULT_CINEMA_STAGE_CONFIG.marks.map((m) => ({ ...m })),
      },
      customActorGenome: SEED_ARCHETYPES[0],
      importedGlb: null,
      markGlbSlots: {},
    },
    {
      scene3D,
      isSoftwareGl: true,
      buildCast: (...args) => {
        buildCount += 1;
        return buildStageCastMarks3D(...args);
      },
      syncCast: (...args) => {
        syncCount += 1;
        syncStageCastMarksPose3D(...args);
      },
      disposeTree: (root) => {
        disposeCount += 1;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry?.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) m?.dispose();
          }
        });
      },
    }
  );

  // Simulate full 12-beat bake (Start, End, AOV + drawMasterNow restore to Beat 1 per beat)
  const masterBeat = WHERE_STARLIGHT_FALLS_12_BEATS[0]!;
  for (const beat of WHERE_STARLIGHT_FALLS_12_BEATS) {
    manager.ensureForBeat(beat); // Start
    manager.ensureForBeat(beat); // End
    manager.ensureForBeat(beat); // AOV
    // Verify visibility & pose parity against buildBeatAdaptedStageConfig
    const expectedCfg = buildBeatAdaptedStageConfig(DEFAULT_CINEMA_STAGE_CONFIG, beat);
    for (const expectedMark of expectedCfg.marks) {
      const handle = manager.getHandles().find((h) => h.mark.id === expectedMark.id);
      assert.ok(handle, `Beat ${beat.beatNumber} has handle for ${expectedMark.id}`);
      assert.equal(handle.rootGroup.visible, expectedMark.enabled);
      assert.equal(handle.rootGroup.position.x, expectedMark.x);
      assert.equal(handle.rootGroup.position.z, expectedMark.z);
    }
    manager.ensureForBeat(masterBeat); // drawMasterNow restore
  }

  assert.equal(buildCount, 1, '12-beat bake + restores must compile cast exactly once');
  assert.equal(syncCount, 12 * 4 - 1, 'all subsequent beat transitions and restores sync in place');
  assert.equal(disposeCount, 0, 'no cast disposal during beat transitions');

  // 10 non-structural edits (selectedMarkId, x, z, yawDeg, enabled, motionMode, beatFx)
  let stageCfg = {
    ...DEFAULT_CINEMA_STAGE_CONFIG,
    marks: DEFAULT_CINEMA_STAGE_CONFIG.marks.map((m) => ({ ...m })),
  };
  for (let i = 0; i < 10; i++) {
    stageCfg = {
      ...stageCfg,
      selectedMarkId: i % 2 === 0 ? 'mark_lead' : 'mark_costar',
      beatFx: {
        ...stageCfg.beatFx,
        bpm: 120 + i * 2,
        intensity: 0.4 + i * 0.03,
      },
      marks: stageCfg.marks.map((m, idx) =>
        idx === 0
          ? {
              ...m,
              x: m.x + 0.1 * i,
              z: m.z - 0.05 * i,
              yawDeg: (i * 15) % 180,
              enabled: i % 3 !== 0,
              motionMode: (['idle', 'walk', 'surge'] as const)[i % 3]!,
            }
          : m
      ),
    };
    manager.updateInputs({ stageConfig: stageCfg, customActorGenome: SEED_ARCHETYPES[0] });
    const result = manager.ensureForBeat(masterBeat);
    assert.equal(result, 'synced');
  }
  assert.equal(
    buildCount,
    1,
    '10 non-structural edits must trigger zero additional cast builds'
  );

  // Structural edits must dispose prior cast group and rebuild cleanly
  const mockGlbA = createMockGlbAsset('slot_a.glb');
  const mockGlbB = createMockGlbAsset('slot_b.glb');
  const structuralEdits: Array<() => void> = [
    () =>
      manager.updateInputs({
        stageConfig: {
          ...stageCfg,
          marks: stageCfg.marks.map((m) =>
            m.id === 'mark_lead' ? { ...m, actorSource: 'alpine_stag' as const } : m
          ),
        },
        customActorGenome: SEED_ARCHETYPES[0],
      }),
    () =>
      manager.updateInputs({
        stageConfig: {
          ...stageCfg,
          marks: stageCfg.marks.map((m) =>
            m.id === 'mark_lead' ? { ...m, scale: 1.35 } : m
          ),
        },
        customActorGenome: SEED_ARCHETYPES[0],
      }),
    () =>
      manager.updateInputs({
        stageConfig: {
          ...stageCfg,
          marks: stageCfg.marks.map((m) =>
            m.id === 'mark_lead' ? { ...m, badgeColorHex: '#22c55e' } : m
          ),
        },
        customActorGenome: SEED_ARCHETYPES[0],
      }),
    () =>
      manager.updateInputs({
        stageConfig: {
          ...stageCfg,
          marks: stageCfg.marks.map((m) =>
            m.id === 'mark_lead' ? { ...m, customGlbClipIndex: 1 } : m
          ),
        },
        customActorGenome: SEED_ARCHETYPES[0],
      }),
    () =>
      manager.updateInputs({
        stageConfig: stageCfg,
        customActorGenome: SEED_ARCHETYPES[1],
      }),
    () =>
      manager.updateInputs({
        stageConfig: stageCfg,
        importedGlb: mockGlbA,
      }),
    () =>
      manager.updateInputs({
        stageConfig: stageCfg,
        markGlbSlots: { mark_lead: mockGlbB },
      }),
  ];

  for (let i = 0; i < structuralEdits.length; i++) {
    const prevGroup = manager.getActiveGroup();
    structuralEdits[i]!();
    const res = manager.ensureForBeat(masterBeat);
    assert.equal(res, 'rebuilt');
    assert.notEqual(manager.getActiveGroup(), prevGroup);
    assert.equal(disposeCount, i + 1, 'prior cast group disposed on structural rebuild');
    assert.equal(scene3D.children.length, 1, 'scene retains only the active cast group');
  }

  manager.dispose();
  assert.equal(scene3D.children.length, 0);
  assert.equal(disposeCount, structuralEdits.length + 1);
});

test('missing-slot suppression keeps custom_glb and requireCharacterGlb marks hidden across both build and in-place pose sync', () => {
  const world = WORLD_ARCHETYPES[0]!;
  const compiled = compileWorldScene(world);

  // Case 1: actorSource === 'custom_glb' without assigned slot
  const customGlbStage = {
    ...DEFAULT_CINEMA_STAGE_CONFIG,
    marks: DEFAULT_CINEMA_STAGE_CONFIG.marks.map((m) =>
      m.id === 'mark_lead'
        ? { ...m, actorSource: 'custom_glb' as const, enabled: true }
        : { ...m, enabled: true }
    ),
  };
  const sanitizedCustom = sanitizeStageConfigForGlbSlots(customGlbStage, {}, false);
  const builtCustom = buildStageCastMarks3D(
    sanitizedCustom,
    compiled.grid,
    world.terrain.waterLevel,
    true,
    null,
    null,
    {},
    true
  );
  const leadCustom = builtCustom.handles.find((h) => h.mark.id === 'mark_lead');
  assert.equal(
    leadCustom,
    undefined,
    'missing custom_glb mark must skip mesh compilation even when includeAllMarks is true'
  );
  assert.ok(
    builtCustom.unresolvedMarks.some(
      (u) => u.markId === 'mark_lead' && u.reason === 'missing_custom_glb' && u.enabled === false
    ),
    'missing custom_glb mark must be reported in unresolvedMarks'
  );

  // Re-sync with moved position & enabled: true in unsanitized config
  const movedCustom = {
    ...customGlbStage,
    marks: customGlbStage.marks.map((m) =>
      m.id === 'mark_lead' ? { ...m, enabled: true, x: 3.0, z: -2.0 } : m
    ),
  };
  syncStageCastMarksPose3D(
    builtCustom.handles,
    sanitizeStageConfigForGlbSlots(movedCustom, {}, false),
    compiled.grid,
    world.terrain.waterLevel
  );
  assert.equal(
    builtCustom.handles.find((h) => h.mark.id === 'mark_lead'),
    undefined,
    'missing custom_glb remains uncompiled after pose sync'
  );

  // Case 2: requireCharacterGlb === true with no assigned slot GLB
  const sanitizedStrict = sanitizeStageConfigForGlbSlots(
    DEFAULT_CINEMA_STAGE_CONFIG,
    {},
    true
  );
  const builtStrict = buildStageCastMarks3D(
    sanitizedStrict,
    compiled.grid,
    world.terrain.waterLevel,
    true,
    null,
    null,
    {},
    true
  );
  for (const h of builtStrict.handles) {
    assert.equal(h.rootGroup.visible, false, `strict GLB mark ${h.mark.id} hidden after initial build`);
  }
  syncStageCastMarksPose3D(
    builtStrict.handles,
    sanitizeStageConfigForGlbSlots(DEFAULT_CINEMA_STAGE_CONFIG, {}, true),
    compiled.grid,
    world.terrain.waterLevel
  );
  for (const h of builtStrict.handles) {
    assert.equal(h.rootGroup.visible, false, `strict GLB mark ${h.mark.id} stays hidden after pose sync`);
  }
});

test('WorldViewport splits structural cast build from lightweight pose sync and excludes beatFx from cast effects', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WorldViewport.tsx'),
    'utf8'
  );
  assert.ok(src.includes('computeStageCastStructuralSignature('));
  assert.ok(src.includes('sanitizeStageConfigForGlbSlots('));
  assert.ok(src.includes('syncStageCastMarksPose3D('));
  assert.ok(
    src.includes('}, [activeBackendState, castStructuralSignature]);'),
    'Structural cast build effect must depend only on activeBackendState and castStructuralSignature'
  );
  const poseEffectIdx = src.indexOf('syncStageCastMarksPose3D(');
  const fxEffectIdx = src.indexOf('buildBeatFxRig3D(');
  assert.ok(poseEffectIdx > 0 && fxEffectIdx > poseEffectIdx);
  const poseEffectSlice = src.slice(poseEffectIdx, fxEffectIdx);
  assert.ok(
    !poseEffectSlice.includes('stageConfig.beatFx') &&
      !poseEffectSlice.includes('effectiveBeatFx.preset'),
    'Cast pose sync effect must not depend on beatFx changes'
  );
});

test('buildStageCastMarks3D skips missing custom_glb, missing staged_sculpt, and unknown actorSource without substituting stock meshes', () => {
  const world = WORLD_ARCHETYPES[0]!;
  const compiled = compileWorldScene(world);
  const leadGlb = createMockGlbAsset('hero_lead.glb');

  const warnings: unknown[][] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    const stageWithUnresolved = {
      ...DEFAULT_CINEMA_STAGE_CONFIG,
      marks: [
        {
          ...DEFAULT_STAGE_CAST_MARKS[0]!,
          id: 'mark_missing_glb_enabled',
          actorSource: 'custom_glb' as const,
          customGlbName: 'Missing_Hero.glb',
          enabled: true,
        },
        {
          ...DEFAULT_STAGE_CAST_MARKS[0]!,
          id: 'mark_missing_glb_disabled',
          actorSource: 'custom_glb' as const,
          customGlbName: 'Disabled_Hero.glb',
          enabled: false,
        },
        {
          ...DEFAULT_STAGE_CAST_MARKS[0]!,
          id: 'mark_missing_sculpt',
          actorSource: 'staged_sculpt' as const,
          enabled: true,
        },
        {
          ...DEFAULT_STAGE_CAST_MARKS[1]!,
          id: 'mark_unknown_source',
          actorSource: 'mystery_actor' as unknown as StageCastMark['actorSource'],
          enabled: true,
        },
        {
          ...DEFAULT_STAGE_CAST_MARKS[1]!,
          id: 'mark_valid_alias',
          actorSource: 'kestrel_mech' as const,
          enabled: true,
        },
        {
          ...DEFAULT_STAGE_CAST_MARKS[0]!,
          id: 'mark_valid_glb',
          actorSource: 'custom_glb' as const,
          enabled: true,
        },
      ],
    };

    const built = buildStageCastMarks3D(
      stageWithUnresolved,
      compiled.grid,
      world.terrain.waterLevel,
      true,
      null,
      null,
      { mark_valid_glb: leadGlb },
      true
    );

    assert.deepEqual(
      built.handles.map((h) => h.mark.id),
      ['mark_valid_alias', 'mark_valid_glb'],
      'only valid resolved marks compile into handles'
    );
    assert.equal(built.group.children.length, 2, 'only valid resolved marks are added to scene group');
    assert.deepEqual(
      built.unresolvedMarks.map((u) => ({
        markId: u.markId,
        reason: u.reason,
        enabled: u.enabled,
      })),
      [
        { markId: 'mark_missing_glb_enabled', reason: 'missing_custom_glb', enabled: true },
        { markId: 'mark_missing_glb_disabled', reason: 'missing_custom_glb', enabled: false },
        { markId: 'mark_missing_sculpt', reason: 'missing_staged_sculpt', enabled: true },
        { markId: 'mark_unknown_source', reason: 'unknown_actor_source', enabled: true },
      ]
    );
    assert.equal(warnings.length, 4, 'each unresolved mark emits a console.warn diagnostic');

    // Valid staged_sculpt with customActorGenome still compiles cleanly
    const validSculptStage = {
      ...DEFAULT_CINEMA_STAGE_CONFIG,
      marks: [
        {
          ...DEFAULT_STAGE_CAST_MARKS[0]!,
          id: 'mark_valid_sculpt',
          actorSource: 'staged_sculpt' as const,
          enabled: true,
        },
      ],
    };
    const builtSculpt = buildStageCastMarks3D(
      validSculptStage,
      compiled.grid,
      world.terrain.waterLevel,
      true,
      SEED_ARCHETYPES[2],
      null,
      {},
      true
    );
    assert.equal(builtSculpt.handles.length, 1);
    assert.equal(builtSculpt.unresolvedMarks.length, 0);
  } finally {
    console.warn = origWarn;
  }
});


