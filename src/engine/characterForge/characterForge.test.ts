import test from 'node:test';
import assert from 'node:assert/strict';
import { compileSurfaceNetsPart } from '../meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from '../semanticGenome';
import {
  buildCharacterForgeGlb,
  ELVEN_QUEEN_SAMPLE_SPEC,
  installHeadlessCharacterForgeApi,
} from './characterForgeApi';
import { buildHumanoidRigDefinition } from './humanoidRigAndPhysics';
import {
  buildHumanoidClipsWithClothAndHair,
  retargetHumanoidClip,
} from './humanoidClipsAndGlb';
import { DEFAULT_REFERENCE_CAMERAS, type ReferenceImageInput } from './types';

function parseGlbJsonChunk(glbBytes: Uint8Array): Record<string, unknown> {
  const view = new DataView(
    glbBytes.buffer,
    glbBytes.byteOffset,
    glbBytes.byteLength
  );
  const magic = view.getUint32(0, true);
  assert.equal(magic, 0x46546c67, 'GLB header magic must be glTF');
  const version = view.getUint32(4, true);
  assert.equal(version, 2, 'GLB version must be 2');
  const jsonChunkLen = view.getUint32(12, true);
  const jsonChunkType = view.getUint32(16, true);
  assert.equal(jsonChunkType, 0x4e4f534a, 'First GLB chunk must be JSON');
  const jsonText = new TextDecoder().decode(
    glbBytes.subarray(20, 20 + jsonChunkLen)
  );
  return JSON.parse(jsonText) as Record<string, unknown>;
}

test('compileSurfaceNetsPart scales well past the legacy 44-cell grid cap', () => {
  const nodes = [
    { id: 'n0', pos: [0, 0, 0] as [number, number, number], radius: 0.22 },
    { id: 'n1', pos: [0, 0.85, 0] as [number, number, number], radius: 0.18 },
  ];
  const edges: [number, number][] = [[0, 1]];

  const coarse = compileSurfaceNetsPart(
    nodes,
    edges,
    0.08,
    DEFAULT_LATENT_MODULATORS,
    1,
    0,
    24,
    [],
    44
  );
  const fine = compileSurfaceNetsPart(
    nodes,
    edges,
    0.08,
    DEFAULT_LATENT_MODULATORS,
    1,
    0,
    92,
    [],
    148
  );

  const coarseTris = coarse.indices.length / 3;
  const fineTris = fine.indices.length / 3;
  assert.ok(
    fineTris > coarseTris * 4,
    `Expected uncapped high-res Surface Nets (${fineTris} tris) to exceed legacy 44-cap (${coarseTris} tris) by >4x`
  );
});

test('Elven Queen hero build exports 40k-80k tris, >=50 bones, >=5 clips, sculpted face, cloth/braid motion, and 0 glTF-Validator errors', async () => {
  const built = await buildCharacterForgeGlb(ELVEN_QUEEN_SAMPLE_SPEC);
  const { report, glbBytes, glbBlob } = built;

  // 1. Triangle budget (40k - 80k) & 256^3+ effective SDF grid
  assert.ok(
    report.effectiveGridResolution >= 256,
    `Expected effectiveGridResolution >= 256, got ${report.effectiveGridResolution}`
  );
  assert.ok(
    report.triangleCount >= 40000 && report.triangleCount <= 80000,
    `Expected 40k-80k triangles, got ${report.triangleCount}`
  );
  assert.ok(
    report.quadDominantRatio > 0.5,
    `Expected quad-dominant extraction ratio > 0.5, got ${report.quadDominantRatio}`
  );

  // 2. Humanoid skeleton (>= 50 bones, Mixamo/VRM + facial + fingers + braids + cloth)
  assert.ok(
    report.boneCount >= 50,
    `Expected >= 50 humanoid bones, got ${report.boneCount}`
  );
  for (const requiredBone of [
    'Hips',
    'Spine',
    'Spine1',
    'Spine2',
    'Neck',
    'Head',
    'Jaw',
    'LeftEye',
    'RightEye',
    'LeftEyebrowInner',
    'RightEyebrowInner',
    'LeftArm',
    'RightHand',
    'LeftHandIndex1',
    'RightHandThumb3',
    'LeftUpLeg',
    'RightFoot',
    'LeftBraid1',
    'RightBraid4',
    'GownFL1',
    'GownBR3',
  ]) {
    assert.ok(
      report.boneNames.includes(requiredBone),
      `Missing required humanoid/face/hair/cloth bone: ${requiredBone}`
    );
  }

  // 3. Required clips: idle, walk, kneel, head_turn, reach (+ surge)
  assert.ok(
    report.clipCount >= 5,
    `Expected >= 5 animation clips, got ${report.clipCount}`
  );
  for (const requiredClip of ['idle', 'walk', 'kneel', 'head_turn', 'reach']) {
    assert.ok(
      report.clipNames.includes(requiredClip),
      `Missing required animation clip: ${requiredClip}`
    );
  }

  // 4. 2048^2 UV albedo texture
  assert.equal(report.textureWidth, 2048);
  assert.equal(report.textureHeight, 2048);
  assert.ok(built.albedoPngBytes.byteLength > 10000);

  // 5. Distinct sculpted facial features (eyes, nose, lips, pointed ears — not a smooth blob)
  const face = report.facialReliefMetrics;
  assert.ok(
    face.noseTipOverCheekM > 0.012,
    `Expected sculpted nose tip relief > 12mm over cheeks, got ${(face.noseTipOverCheekM * 1000).toFixed(2)}mm`
  );
  assert.ok(
    face.eyeSocketDepthM > 0.004,
    `Expected distinct orbital eye socket/eyeball relief > 4mm, got ${(face.eyeSocketDepthM * 1000).toFixed(2)}mm`
  );
  assert.ok(
    face.lipCreaseDepthM > 0.0015,
    `Expected distinct parted lip oral fissure > 1.5mm, got ${(face.lipCreaseDepthM * 1000).toFixed(2)}mm`
  );
  assert.ok(
    face.earHelixProminenceM > 0.01,
    `Expected sculpted pointed ear prominence > 10mm, got ${(face.earHelixProminenceM * 1000).toFixed(2)}mm`
  );

  // 6. Silk gown cloth dynamics & twin front braid secondary swing during walk clip
  assert.ok(
    report.physicsMetrics.walkGownMaxDisplacementM > 0.025,
    `Expected PBD silk gown motion > 25mm during walk, got ${report.physicsMetrics.walkGownMaxDisplacementM.toFixed(4)}m`
  );
  assert.ok(
    report.physicsMetrics.walkBraidMaxSwingRad > 0.06,
    `Expected twin braid swing > 0.06 rad during walk, got ${report.physicsMetrics.walkBraidMaxSwingRad.toFixed(4)} rad`
  );

  // Verify exported binary GLB JSON structure & non-static cloth/braid animation samplers
  const gltf = parseGlbJsonChunk(glbBytes);
  const nodes = gltf.nodes as Array<{ name: string }>;
  const animations = gltf.animations as Array<{
    name: string;
    channels: Array<{ sampler: number; target: { node: number; path: string } }>;
    samplers: Array<{ input: number; output: number }>;
  }>;
  const accessors = gltf.accessors as Array<{
    bufferView: number;
    count: number;
  }>;
  const bufferViews = gltf.bufferViews as Array<{
    byteOffset: number;
    byteLength: number;
  }>;

  // Locate BIN chunk start in GLB to inspect actual Float32 keyframe samples
  const glbDv = new DataView(
    glbBytes.buffer,
    glbBytes.byteOffset,
    glbBytes.byteLength
  );
  const jsonChunkLen = glbDv.getUint32(12, true);
  const binDataStart = 20 + jsonChunkLen + 8;

  const computeQuatTrackSpan = (accIdx: number): number => {
    const acc = accessors[accIdx]!;
    const bv = bufferViews[acc.bufferView]!;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let f = 0; f < acc.count; f++) {
      const base = binDataStart + bv.byteOffset + f * 16;
      const qx = glbDv.getFloat32(base, true);
      const qz = glbDv.getFloat32(base + 8, true);
      if (qx < minX) minX = qx;
      if (qx > maxX) maxX = qx;
      if (qz < minZ) minZ = qz;
      if (qz > maxZ) maxZ = qz;
    }
    return (maxX - minX) + (maxZ - minZ);
  };

  const walkAnim = animations.find((a) => a.name === 'walk');
  assert.ok(walkAnim, 'Exported GLB must contain walk animation');

  const gownNodeIdx = nodes.findIndex((n) => n.name === 'GownFL2');
  const braidNodeIdx = nodes.findIndex((n) => n.name === 'LeftBraid2');
  assert.ok(gownNodeIdx >= 0, 'GLB nodes must include GownFL2');
  assert.ok(braidNodeIdx >= 0, 'GLB nodes must include LeftBraid2');

  const gownChannel = walkAnim.channels.find(
    (ch) => ch.target.node === gownNodeIdx && ch.target.path === 'rotation'
  );
  const braidChannel = walkAnim.channels.find(
    (ch) => ch.target.node === braidNodeIdx && ch.target.path === 'rotation'
  );
  assert.ok(gownChannel, 'Walk clip must animate GownFL2 rotation');
  assert.ok(braidChannel, 'Walk clip must animate LeftBraid2 rotation');

  const gownRotSpan = computeQuatTrackSpan(
    walkAnim.samplers[gownChannel.sampler]!.output
  );
  const braidRotSpan = computeQuatTrackSpan(
    walkAnim.samplers[braidChannel.sampler]!.output
  );

  assert.ok(
    gownRotSpan > 0.02,
    `Expected non-static GownFL2 quaternion span in walk GLB track, got ${gownRotSpan}`
  );
  assert.ok(
    braidRotSpan > 0.03,
    `Expected non-static LeftBraid2 quaternion span in walk GLB track, got ${braidRotSpan}`
  );

  // 7. Strict glTF-Validator zero-error check
  assert.equal(
    report.gltfValidation.numErrors,
    0,
    `glTF-Validator errors: ${report.gltfValidation.messages.join('; ')}`
  );
  assert.equal(report.gltfValidation.valid, true);
  assert.equal(glbBlob.size, glbBytes.byteLength);
});

test('Multi-view reference projection (1-4 views with camera alignment), clip retargeting, and headless API work cleanly', async () => {
  const makeSyntheticRef = (
    view: ReferenceImageInput['view'],
    r: number,
    g: number,
    b: number,
    yawOverride?: number
  ): ReferenceImageInput => {
    const w = 48;
    const h = 48;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      px[i * 4] = r;
      px[i * 4 + 1] = g;
      px[i * 4 + 2] = b;
      px[i * 4 + 3] = 255;
    }
    return {
      id: `ref_${view}`,
      view,
      width: w,
      height: h,
      rgbaPixels: px,
      camera: {
        ...DEFAULT_REFERENCE_CAMERAS[view ?? 'front'],
        yawDeg: yawOverride ?? DEFAULT_REFERENCE_CAMERAS[view ?? 'front'].yawDeg,
        scale: 1.05,
        offsetX: 0.02,
        offsetY: -0.01,
      },
    };
  };

  const headless = installHeadlessCharacterForgeApi();
  const res = await headless.build({
    name: 'Projected Elven Ranger',
    targetTriangles: 44000,
    textureSize: 2048,
    referenceImages: [
      makeSyntheticRef('front', 210, 155, 130, 0),
      makeSyntheticRef('side', 60, 130, 150, 88),
      makeSyntheticRef('back', 38, 70, 110, 180),
      makeSyntheticRef('three_quarter', 190, 165, 115, 42),
    ],
  });

  assert.deepEqual(res.report.projectedReferenceViews, [
    'front',
    'side',
    'back',
    'three_quarter',
  ]);
  assert.equal(res.report.gltfValidation.numErrors, 0);
  assert.ok(
    res.report.triangleCount >= 40000 && res.report.triangleCount <= 80000
  );

  // Verify retargeting onto a scaled humanoid rig preserves normalized rotations & scaled hips
  const sourceRig = buildHumanoidRigDefinition(1.74);
  const tallerRig = buildHumanoidRigDefinition(1.98);
  const clips = await buildHumanoidClipsWithClothAndHair({
    rig: sourceRig,
    preferCpu: true,
  });
  const walkSrc = clips.find((c) => c.name === 'walk')!;
  const retargeted = retargetHumanoidClip(walkSrc, sourceRig, tallerRig);
  assert.equal(retargeted.name, 'walk');
  assert.equal(retargeted.channels.length, walkSrc.channels.length);
  const srcHipsY = walkSrc.channels.find(
    (ch) => ch.boneName === 'Hips' && ch.path === 'translation'
  )!.values[1]!;
  const dstHipsY = retargeted.channels.find(
    (ch) => ch.boneName === 'Hips' && ch.path === 'translation'
  )!.values[1]!;
  assert.ok(
    dstHipsY > srcHipsY * 1.08,
    `Expected retargeted Hips Y (${dstHipsY}) to scale up from source (${srcHipsY})`
  );
});
