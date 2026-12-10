import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { compileSurfaceNetsPart } from '../meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from '../semanticGenome';
import {
  buildCharacterForgeGlb,
  ELVEN_QUEEN_SAMPLE_SPEC,
  installHeadlessCharacterForgeApi,
  validateCharacterForgeSpec,
} from './characterForgeApi';
import { buildHumanoidRigDefinition } from './humanoidRigAndPhysics';
import {
  buildHumanoidClipsWithClothAndHair,
  retargetHumanoidClip,
} from './humanoidClipsAndGlb';
import {
  buildHeroSdfProgram,
  evaluateHeroSdfRange,
  evaluateSdfDistanceFromList,
  evaluateSdfRegionFromList,
  forgeHighResOrganicCharacterMesh,
  resolveCharacterSculptParams,
} from './organicSdfMesher';
import {
  bakeCharacterAlbedo2048,
  decodeReferenceImages,
  encodeRgbaToPngBytes,
  parseHexRgb,
  resolveReferenceCamera,
  unwrapCharacterMeshUvs,
} from './referenceTextureBaker';
import {
  DEFAULT_ELVEN_SCULPT_PARAMS,
  DEFAULT_REFERENCE_CAMERAS,
  type HumanoidClipName,
  type ReferenceImageInput,
} from './types';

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
  assert.equal(
    report.clothBackend,
    'cpu-pbd',
    `Expected truthful clothBackend === 'cpu-pbd', got ${report.clothBackend}`
  );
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

test('validateCharacterForgeSpec accepts valid matching specs and preserves overrides', () => {
  const sampleSpec = validateCharacterForgeSpec(ELVEN_QUEEN_SAMPLE_SPEC);
  assert.equal(sampleSpec.id, ELVEN_QUEEN_SAMPLE_SPEC.id);
  assert.equal(sampleSpec.targetTriangles, 60000);

  const namedElvenSpec = validateCharacterForgeSpec({
    name: 'Projected Elven Sovereign',
    targetTriangles: 44000,
    sculpt: { gownSilkHex: '#195443' },
  });
  assert.equal(namedElvenSpec.name, 'Projected Elven Sovereign');
  assert.equal(namedElvenSpec.targetTriangles, 44000);
  assert.equal(namedElvenSpec.sculpt?.gownSilkHex, '#195443');

  const humanPrincessSpec = validateCharacterForgeSpec({
    name: 'Aria',
    prompt:
      'Human princess in an emerald silk gown with auburn hair and golden circlet',
  });
  assert.equal(humanPrincessSpec.name, 'Aria');
  assert.match(humanPrincessSpec.prompt, /emerald silk gown/i);

  const crimsonPromptOnly = validateCharacterForgeSpec({
    prompt: 'Regal maiden in a crimson dress with raven black hair and braids',
  });
  assert.equal(crimsonPromptOnly.name, ELVEN_QUEEN_SAMPLE_SPEC.name);
  assert.match(crimsonPromptOnly.prompt, /crimson dress/i);
});

test('validateCharacterForgeSpec fails closed on non-matching prompts/specs with imported and TRELLIS.2 .glb guidance', () => {
  const assertRejectsWithGuidance = (
    spec: Parameters<typeof validateCharacterForgeSpec>[0],
    description: string
  ) => {
    assert.throws(
      () => validateCharacterForgeSpec(spec),
      (err: unknown) => {
        assert.ok(
          err instanceof Error,
          `${description}: expected Error instance`
        );
        assert.match(
          err.message,
          /import/i,
          `${description}: error should direct users to imported .glb assets`
        );
        assert.match(
          err.message,
          /TRELLIS\.2/i,
          `${description}: error should mention TRELLIS.2 .glb assets`
        );
        assert.match(
          err.message,
          /\.glb/i,
          `${description}: error should reference .glb assets`
        );
        return true;
      },
      `${description}: expected validateCharacterForgeSpec to throw`
    );
  };

  assertRejectsWithGuidance(
    {
      name: 'Cyberpunk Mech',
      prompt: 'Heavy bipedal cyberpunk mech with twin plasma cannons',
    },
    'cyberpunk mech'
  );
  assertRejectsWithGuidance(
    {
      name: 'HBHL Goalie',
      prompt: 'Ice hockey goalie wearing goalie pads and helmet',
    },
    'hockey goalie'
  );
  assertRejectsWithGuidance(
    {
      name: 'Crimson Wyrm',
      prompt: 'Ancient fire-breathing red dragon perched on a volcano',
    },
    'dragon creature'
  );
  assertRejectsWithGuidance(
    {
      name: 'Elven Queen',
      prompt: 'Elven queen in tactical power armor carrying a laser rifle',
    },
    'hybrid matching word + incompatible armor/weapon'
  );
  assertRejectsWithGuidance(
    {
      name: 'Cyberpunk Mech',
      prompt: ELVEN_QUEEN_SAMPLE_SPEC.prompt,
    },
    'incompatible name paired with default prompt'
  );
  assertRejectsWithGuidance(
    {
      id: 'hero_cyberpunk_mech',
    },
    'incompatible id'
  );
  assertRejectsWithGuidance(
    {
      name: 'John Doe',
    },
    'unrelated name without prompt'
  );
  assertRejectsWithGuidance(
    {
      name: 'John Doe',
      prompt: ELVEN_QUEEN_SAMPLE_SPEC.prompt,
    },
    'unrelated name paired with default sample prompt'
  );
  assertRejectsWithGuidance(
    {
      name: 'Golden Shieldmaiden',
      prompt: 'Golden Shieldmaiden in plate armor and helmet',
    },
    'canon shieldmaiden name paired with incompatible armored/helmeted prompt'
  );
  assertRejectsWithGuidance(
    {
      name: 'Dusty Traveler',
      prompt: 'A stoic wanderer walking down a quiet gravel road at sunset',
    },
    'generic non-matching prompt'
  );
  assertRejectsWithGuidance(
    {
      name: ELVEN_QUEEN_SAMPLE_SPEC.name,
      prompt: '   ',
    },
    'explicitly blank prompt'
  );
  assertRejectsWithGuidance(undefined, 'omitted spec');
  assertRejectsWithGuidance({}, 'empty object spec');
  assertRejectsWithGuidance(
    { name: '   ', prompt: '   ' },
    'whitespace-only name and prompt'
  );
  assertRejectsWithGuidance(
    { name: 'Forest Ranger' },
    'non-elven ranger keyword'
  );
  assertRejectsWithGuidance(
    { name: 'Arcane Mage' },
    'non-elven mage keyword'
  );
  assertRejectsWithGuidance(
    { name: 'Elder Wizard' },
    'non-elven wizard keyword'
  );
  assertRejectsWithGuidance(
    { name: 'Twilight Mystic' },
    'non-elven mystic keyword'
  );
  assertRejectsWithGuidance(
    { name: 'Grove Druid' },
    'non-elven druid keyword'
  );
  assertRejectsWithGuidance(
    { name: 'Field Healer' },
    'non-elven healer keyword'
  );
  assertRejectsWithGuidance(
    { name: 'Valkyrie Captain' },
    'non-elven valkyrie keyword'
  );
  assertRejectsWithGuidance(
    { name: 'Golden Shieldmaiden' },
    'non-elven shieldmaiden keyword'
  );
});

test('buildCharacterForgeGlb and headless API fail closed instead of falling back to ELVEN_QUEEN_SAMPLE_SPEC', async () => {
  await assert.rejects(
    () =>
      buildCharacterForgeGlb({
        name: 'Space Marine',
        prompt: 'Armored space marine in futuristic exo-suit',
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /import/i);
      assert.match(err.message, /TRELLIS\.2/i);
      assert.match(err.message, /\.glb/i);
      return true;
    }
  );

  const headless = installHeadlessCharacterForgeApi();
  await assert.rejects(
    () =>
      headless.build({
        name: 'Bearded Dwarf Blacksmith',
        prompt: 'Dwarf blacksmith forging an axe at an anvil',
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /import/i);
      assert.match(err.message, /TRELLIS\.2/i);
      assert.match(err.message, /\.glb/i);
      return true;
    }
  );
});

test('Optimized SDF evaluator matches unpruned evaluateHeroSdfRange within 1e-5 distance and 100% region parity', () => {
  const params = resolveCharacterSculptParams(ELVEN_QUEEN_SAMPLE_SPEC);
  const program = buildHeroSdfProgram(params);

  // Verify precomputed AABBs and invariant buffers are populated and valid
  assert.equal(program.primitiveAabbs.length, program.primitiveCount * 6);
  assert.equal(program.primitiveAux.length, program.primitiveCount * 4);
  assert.equal(program.primitiveInvDistScale.length, program.primitiveCount);
  for (let i = 0; i < program.primitiveCount; i++) {
    const ab = i * 6;
    assert.ok(
      program.primitiveAabbs[ab]! < program.primitiveAabbs[ab + 3]!,
      `Primitive ${i} AABB minX must be < maxX`
    );
    assert.ok(
      program.primitiveAabbs[ab + 1]! < program.primitiveAabbs[ab + 4]!,
      `Primitive ${i} AABB minY must be < maxY`
    );
    assert.ok(
      program.primitiveAabbs[ab + 2]! < program.primitiveAabbs[ab + 5]!,
      `Primitive ${i} AABB minZ must be < maxZ`
    );
    assert.ok(
      program.primitiveInvDistScale[i]! >= 1,
      `Primitive ${i} invDistScale must be >= 1`
    );
  }

  const bodyIndices = new Uint16Array(program.bodyEndIndex);
  for (let i = 0; i < program.bodyEndIndex; i++) bodyIndices[i] = i;

  const headCount = program.headEndIndex - program.headStartIndex;
  const headIndices = new Uint16Array(headCount);
  for (let i = 0; i < headCount; i++) headIndices[i] = program.headStartIndex + i;

  // Representative surface and near-surface points across torso, waist sash, gown pleats, legs, arms, and articulated fingers
  const bodySamples: Array<[number, number, number]> = [
    [0, 1.07, 0.1],
    [0, 1.24, 0.12],
    [0.064, 1.225, 0.13],
    [0, 1.38, 0.08],
    [0, 0.55, 0.24],
    [0.18, 0.25, 0.22],
    [-0.22, 0.06, -0.18],
    [0.088, 0.04, 0.06],
    [0.315, 1.175, -0.02],
    [0.502, 0.956, 0.036],
    [0.54, 0.89, 0.055],
    [-0.53, 0.91, 0.02],
    [0.45, 0.7, 0.35], // far-field exterior point
  ];

  for (const [px, py, pz] of bodySamples) {
    const ref = evaluateHeroSdfRange(
      px,
      py,
      pz,
      program.primitives,
      0,
      program.bodyEndIndex
    );
    const optDist = evaluateSdfDistanceFromList(
      px,
      py,
      pz,
      program,
      bodyIndices,
      0,
      bodyIndices.length
    );
    const optReg = evaluateSdfRegionFromList(
      px,
      py,
      pz,
      program,
      bodyIndices,
      0,
      bodyIndices.length
    );
    assert.ok(
      Math.abs(optDist - ref.d) <= 1e-5,
      `Body point (${px},${py},${pz}): expected |${optDist} - ${ref.d}| <= 1e-5`
    );
    assert.equal(
      optReg,
      ref.region,
      `Body point (${px},${py},${pz}): expected region ${ref.region}, got ${optReg}`
    );
  }

  // Representative head & facial sculpt points (cranium, nose tip, cheeks, orbital sockets, eyeballs, lips, oral fissure, pointed ears)
  const headSamples: Array<[number, number, number]> = [
    [0, 1.625, 0.082],
    [0, 1.576, 0.106], // nose tip
    [0.048, 1.578, 0.072], // cheekbone
    [0.032, 1.606, 0.082], // eyeball / orbital socket
    [-0.032, 1.606, 0.075], // left eyeball
    [0, 1.552, 0.095], // upper lip
    [0, 1.5466, 0.096], // oral parting fissure
    [0, 1.5405, 0.094], // lower lip
    [0, 1.508, 0.09], // chin
    [0.112, 1.632, -0.032], // pointed ear tip
    [-0.085, 1.594, -0.002], // ear concha hollow
    [0.12, 1.7, 0.11], // exterior corner
  ];

  for (const [px, py, pz] of headSamples) {
    const ref = evaluateHeroSdfRange(
      px,
      py,
      pz,
      program.primitives,
      program.headStartIndex,
      program.headEndIndex
    );
    const optDist = evaluateSdfDistanceFromList(
      px,
      py,
      pz,
      program,
      headIndices,
      0,
      headIndices.length
    );
    const optReg = evaluateSdfRegionFromList(
      px,
      py,
      pz,
      program,
      headIndices,
      0,
      headIndices.length
    );
    assert.ok(
      Math.abs(optDist - ref.d) <= 1e-5,
      `Head point (${px},${py},${pz}): expected |${optDist} - ${ref.d}| <= 1e-5`
    );
    assert.equal(
      optReg,
      ref.region,
      `Head point (${px},${py},${pz}): expected region ${ref.region}, got ${optReg}`
    );
  }
});

test('Hero Character Forge CPU SDF meshing meets <= 5,000 ms runtime budget and quality-floor locks', async () => {
  const t0 = performance.now();
  const mesh = await forgeHighResOrganicCharacterMesh({
    ...ELVEN_QUEEN_SAMPLE_SPEC,
    preferCpuBackend: true,
  });
  const elapsedMs = performance.now() - t0;

  assert.ok(
    elapsedMs <= 5000,
    `Expected CPU forgeHighResOrganicCharacterMesh to finish in <= 5000 ms (AABB pruning + brick corner dedup), got ${elapsedMs.toFixed(1)} ms`
  );
  assert.ok(
    mesh.effectiveGridResolution >= 256,
    `Expected effectiveGridResolution >= 256, got ${mesh.effectiveGridResolution}`
  );
  assert.ok(
    mesh.triangleCount >= 55000 && mesh.triangleCount <= 80000,
    `Expected triangleCount in [55000, 80000], got ${mesh.triangleCount}`
  );
  assert.ok(
    mesh.quadDominantRatio > 0.5,
    `Expected quadDominantRatio > 0.5, got ${mesh.quadDominantRatio}`
  );
  assert.ok(mesh.facialReliefMetrics.noseTipOverCheekM > 0.012);
  assert.ok(mesh.facialReliefMetrics.eyeSocketDepthM > 0.004);
  assert.ok(mesh.facialReliefMetrics.lipCreaseDepthM > 0.0015);
  assert.ok(mesh.facialReliefMetrics.earHelixProminenceM > 0.01);
});

test('validateCharacterForgeSpec rejects NaN, Infinity, and -Infinity on numeric spec and sculpt fields', () => {
  const nonFiniteValues = [NaN, Infinity, -Infinity];
  const topLevelNumericFields = [
    'targetTriangles',
    'effectiveGridResolution',
    'textureSize',
  ] as const;

  for (const field of topLevelNumericFields) {
    for (const badValue of nonFiniteValues) {
      assert.throws(
        () =>
          validateCharacterForgeSpec({
            [field]: badValue,
          }),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.ok(
            err.message.includes(field),
            `Expected error message to name "${field}", got: ${err.message}`
          );
          return true;
        },
        `Expected validateCharacterForgeSpec to reject ${field}=${String(badValue)}`
      );
    }
  }

  const numericSculptFields = [
    'heightM',
    'earPointiness',
    'eyeDepth',
    'noseProminence',
    'lipFullness',
    'fingerArticulation',
    'gownLength',
    'gownFlare',
    'gownFoldDepth',
    'braidLengthM',
    'backHairLengthM',
  ] as const;

  for (const field of numericSculptFields) {
    for (const badValue of nonFiniteValues) {
      assert.throws(
        () =>
          validateCharacterForgeSpec({
            sculpt: {
              [field]: badValue,
            },
          }),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.ok(
            err.message.includes(field),
            `Expected error message to name "${field}", got: ${err.message}`
          );
          return true;
        },
        `Expected validateCharacterForgeSpec to reject sculpt.${field}=${String(badValue)}`
      );
    }
  }
});

test('resolveCharacterSculptParams guards non-finite and out-of-band numeric sculpt fields', () => {
  for (const badValue of [NaN, Infinity, -Infinity]) {
    const resolved = resolveCharacterSculptParams({
      ...ELVEN_QUEEN_SAMPLE_SPEC,
      sculpt: {
        heightM: badValue,
        earPointiness: badValue,
        eyeDepth: badValue,
        noseProminence: badValue,
        lipFullness: badValue,
        fingerArticulation: badValue,
        gownLength: badValue,
        gownFlare: badValue,
        gownFoldDepth: badValue,
        braidLengthM: badValue,
        backHairLengthM: badValue,
      },
    });
    assert.equal(resolved.heightM, DEFAULT_ELVEN_SCULPT_PARAMS.heightM);
    assert.equal(
      resolved.earPointiness,
      DEFAULT_ELVEN_SCULPT_PARAMS.earPointiness
    );
    assert.equal(resolved.eyeDepth, DEFAULT_ELVEN_SCULPT_PARAMS.eyeDepth);
    assert.equal(
      resolved.noseProminence,
      DEFAULT_ELVEN_SCULPT_PARAMS.noseProminence
    );
    assert.equal(resolved.lipFullness, DEFAULT_ELVEN_SCULPT_PARAMS.lipFullness);
    assert.equal(
      resolved.fingerArticulation,
      DEFAULT_ELVEN_SCULPT_PARAMS.fingerArticulation
    );
    assert.equal(resolved.gownLength, DEFAULT_ELVEN_SCULPT_PARAMS.gownLength);
    assert.equal(resolved.gownFlare, DEFAULT_ELVEN_SCULPT_PARAMS.gownFlare);
    assert.equal(
      resolved.gownFoldDepth,
      DEFAULT_ELVEN_SCULPT_PARAMS.gownFoldDepth
    );
    assert.equal(
      resolved.braidLengthM,
      DEFAULT_ELVEN_SCULPT_PARAMS.braidLengthM
    );
    assert.equal(
      resolved.backHairLengthM,
      DEFAULT_ELVEN_SCULPT_PARAMS.backHairLengthM
    );
  }
});

test('Direct mesher and baker calls preserve quality floors on non-finite and out-of-band inputs with 0 glTF-Validator errors', async () => {
  // Direct mesher call bypassing validateCharacterForgeSpec with NaN inputs
  const nanMesh = await forgeHighResOrganicCharacterMesh({
    ...ELVEN_QUEEN_SAMPLE_SPEC,
    targetTriangles: NaN,
    effectiveGridResolution: NaN,
    preferCpuBackend: true,
    sculpt: {
      ...ELVEN_QUEEN_SAMPLE_SPEC.sculpt,
      heightM: NaN,
      gownFoldDepth: Infinity,
      braidLengthM: -Infinity,
    },
  });

  assert.equal(nanMesh.effectiveGridResolution, 264);
  assert.ok(
    nanMesh.activeSparseBricks > 0,
    `Expected activeSparseBricks > 0 on NaN grid fallback, got ${nanMesh.activeSparseBricks}`
  );
  assert.ok(
    nanMesh.triangleCount >= 40000 && nanMesh.triangleCount <= 80000,
    `Expected triangleCount in [40000, 80000] on NaN fallback, got ${nanMesh.triangleCount}`
  );

  // Direct baker calls bypassing validateCharacterForgeSpec with non-finite and low textureSize
  const params = resolveCharacterSculptParams(ELVEN_QUEEN_SAMPLE_SPEC);
  const unwrapped = unwrapCharacterMeshUvs(nanMesh, params.heightM);

  for (const badSize of [NaN, Infinity, -Infinity]) {
    const baked = await bakeCharacterAlbedo2048({
      mesh: unwrapped,
      params,
      textureSize: badSize,
    });
    assert.equal(baked.width, 2048);
    assert.equal(baked.height, 2048);
    assert.ok(
      baked.pngBytes.byteLength > 10000,
      `Expected valid PNG bytes on textureSize=${String(badSize)}, got ${baked.pngBytes.byteLength}`
    );
  }

  const clampedSmallBake = await bakeCharacterAlbedo2048({
    mesh: unwrapped,
    params,
    textureSize: 128,
  });
  assert.equal(clampedSmallBake.width, 512);
  assert.equal(clampedSmallBake.height, 512);

  // End-to-end build with finite out-of-band targetTriangles & effectiveGridResolution
  const clampedBuild = await buildCharacterForgeGlb({
    ...ELVEN_QUEEN_SAMPLE_SPEC,
    targetTriangles: 110000,
    effectiveGridResolution: 64,
    preferCpuBackend: true,
  });
  assert.equal(clampedBuild.report.effectiveGridResolution, 256);
  assert.ok(clampedBuild.report.activeSparseBricks > 0);
  assert.ok(
    clampedBuild.report.triangleCount >= 40000 &&
      clampedBuild.report.triangleCount <= 80000,
    `Expected clamped triangleCount in [40000, 80000], got ${clampedBuild.report.triangleCount}`
  );
  assert.equal(clampedBuild.report.gltfValidation.numErrors, 0);
  assert.equal(clampedBuild.report.gltfValidation.valid, true);
});

test('buildHumanoidClipsWithClothAndHair deduplicates requestedClips and falls back to 6 distinct clips when fewer than 5 unique valid clips are supplied', async () => {
  const rig = buildHumanoidRigDefinition(1.74);

  const duplicateFallback = await buildHumanoidClipsWithClothAndHair({
    rig,
    requestedClips: ['walk', 'walk', 'walk', 'walk', 'walk'],
    preferCpu: true,
  });
  assert.equal(duplicateFallback.length, 6);
  assert.deepEqual(
    duplicateFallback.map((c) => c.name),
    ['idle', 'walk', 'kneel', 'head_turn', 'reach', 'surge']
  );

  const dedupedFive = await buildHumanoidClipsWithClothAndHair({
    rig,
    requestedClips: [
      'idle',
      'walk',
      'kneel',
      'head_turn',
      'reach',
      'walk',
      'invalid_clip' as unknown as HumanoidClipName,
    ],
    preferCpu: true,
  });
  assert.equal(dedupedFive.length, 5);
  assert.deepEqual(
    dedupedFive.map((c) => c.name),
    ['idle', 'walk', 'kneel', 'head_turn', 'reach']
  );
});

test('cloth PBD simulation truthfully reports clothBackend === cpu-pbd even when navigator.gpu is mocked', async () => {
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(
    globalThis,
    'navigator'
  );
  const mockGpu = {
    async requestAdapter() {
      return {
        isFallbackAdapter: false,
        info: { isFallbackAdapter: false, description: 'Mock Hardware GPU' },
        async requestDevice() {
          return {
            destroy() {},
            createShaderModule() {
              return {};
            },
            createComputePipeline() {
              return {};
            },
          };
        },
      };
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { ...(globalThis.navigator ?? {}), gpu: mockGpu },
  });

  try {
    const rig = buildHumanoidRigDefinition(1.74);
    const clips = await buildHumanoidClipsWithClothAndHair({
      rig,
      requestedClips: ['idle', 'walk', 'kneel', 'head_turn', 'reach'],
      preferCpu: false,
    });
    assert.ok(clips.length >= 5);
    for (const clip of clips) {
      assert.equal(
        clip.clothBackend,
        'cpu-pbd',
        `Expected clip "${clip.name}" to report clothBackend === 'cpu-pbd'`
      );
    }
  } finally {
    if (originalNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
  }
});

test('decodeReferenceImages fails closed on malformed rgbaPixels and corrupt dataUrl images', async () => {
  // 1. Malformed rgbaPixels dimensions
  await assert.rejects(
    () =>
      decodeReferenceImages([
        {
          slot: 'front',
          name: 'bad-dims.png',
          rgbaPixels: new Uint8Array(16),
          width: 0,
          height: 2,
        },
      ]),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /bad-dims\.png/);
      assert.match(err.message, /front/);
      return true;
    }
  );

  // 2. Truncated rgbaPixels buffer
  await assert.rejects(
    () =>
      decodeReferenceImages([
        {
          slot: 'side',
          name: 'short-buf.png',
          rgbaPixels: new Uint8Array(12),
          width: 2,
          height: 2,
        },
      ]),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /short-buf\.png/);
      assert.match(err.message, /side/);
      assert.match(err.message, /16/);
      return true;
    }
  );

  // 3. Missing both rgbaPixels and dataUrl
  await assert.rejects(
    () =>
      decodeReferenceImages([
        {
          slot: 'back',
          name: 'empty-ref.png',
        },
      ]),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /empty-ref\.png/);
      assert.match(err.message, /back/);
      return true;
    }
  );

  // 4. Browser Image / Canvas decode failure paths (img.onerror, missing 2D context, drawImage throw)
  const originalDocumentDesc = Object.getOwnPropertyDescriptor(
    globalThis,
    'document'
  );
  const originalImageDesc = Object.getOwnPropertyDescriptor(
    globalThis,
    'Image'
  );

  try {
    // 4a. img.onerror
    class ErrorImage {
      crossOrigin = '';
      naturalWidth = 0;
      naturalHeight = 0;
      width = 0;
      height = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: ErrorImage,
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        createElement() {
          return {
            width: 0,
            height: 0,
            getContext() {
              return null;
            },
          };
        },
      },
    });

    await assert.rejects(
      () =>
        decodeReferenceImages([
          {
            slot: 'three_quarter',
            name: 'corrupt.png',
            dataUrl: 'data:image/png;base64,NOT_VALID_PNG',
          },
        ]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /corrupt\.png/);
        assert.match(err.message, /three_quarter/);
        return true;
      }
    );

    // 4b. Missing 2D canvas context
    class LoadImage {
      crossOrigin = '';
      naturalWidth = 4;
      naturalHeight = 4;
      width = 4;
      height = 4;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: LoadImage,
    });

    await assert.rejects(
      () =>
        decodeReferenceImages([
          {
            slot: 'front',
            name: 'no-ctx.png',
            dataUrl: 'data:image/png;base64,AAAA',
          },
        ]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /no-ctx\.png/);
        assert.match(err.message, /front/);
        assert.match(err.message, /2D canvas context/i);
        return true;
      }
    );

    // 4c. drawImage throws during decode
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        createElement() {
          return {
            width: 0,
            height: 0,
            getContext() {
              return {
                drawImage() {
                  throw new Error('tainted canvas draw error');
                },
                getImageData() {
                  return { data: new Uint8ClampedArray(64) };
                },
              };
            },
          };
        },
      },
    });

    await assert.rejects(
      () =>
        decodeReferenceImages([
          {
            slot: 'back',
            name: 'tainted.png',
            dataUrl: 'data:image/png;base64,AAAA',
          },
        ]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /tainted\.png/);
        assert.match(err.message, /back/);
        assert.match(err.message, /tainted canvas draw error/);
        return true;
      }
    );
  } finally {
    if (originalDocumentDesc) {
      Object.defineProperty(globalThis, 'document', originalDocumentDesc);
    } else {
      delete (globalThis as Record<string, unknown>).document;
    }
    if (originalImageDesc) {
      Object.defineProperty(globalThis, 'Image', originalImageDesc);
    } else {
      delete (globalThis as Record<string, unknown>).Image;
    }
  }
});

interface ParsedPngSummary {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  idat: Uint8Array;
}

function parsePngStructure(png: Uint8Array): ParsedPngSummary {
  assert.ok(png.byteLength >= 33, 'PNG byte buffer too short');
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    assert.equal(png[i], sig[i], `PNG signature byte ${i} mismatch`);
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  const idatChunks: Uint8Array[] = [];
  let sawIend = false;

  while (off + 12 <= png.byteLength) {
    const len = view.getUint32(off, false);
    const type = String.fromCharCode(
      png[off + 4]!,
      png[off + 5]!,
      png[off + 6]!,
      png[off + 7]!
    );
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    assert.ok(dataEnd + 4 <= png.byteLength, `Truncated PNG chunk ${type}`);
    if (type === 'IHDR') {
      assert.equal(len, 13, 'IHDR chunk length must be 13');
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = png[dataStart + 8]!;
      colorType = png[dataStart + 9]!;
    } else if (type === 'IDAT') {
      idatChunks.push(png.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    off = dataEnd + 4;
  }

  assert.ok(sawIend, 'PNG must terminate with IEND chunk');
  const totalIdat = idatChunks.reduce((sum, ch) => sum + ch.byteLength, 0);
  const idat = new Uint8Array(totalIdat);
  let pos = 0;
  for (const ch of idatChunks) {
    idat.set(ch, pos);
    pos += ch.byteLength;
  }

  return { width, height, bitDepth, colorType, idat };
}

function unfilterPngSubScanlines(
  inflated: Uint8Array,
  width: number,
  height: number,
  channels: number
): Uint8Array {
  const rowBytes = width * channels;
  assert.equal(inflated.byteLength, (rowBytes + 1) * height);
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const srcRow = y * (rowBytes + 1);
    const dstRow = y * rowBytes;
    const filterType = inflated[srcRow]!;
    assert.equal(filterType, 1, `Expected PNG Sub filter (1) on row ${y}`);
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= channels ? out[dstRow + x - channels]! : 0;
      out[dstRow + x] = (inflated[srcRow + 1 + x]! + left) & 0xff;
    }
  }
  return out;
}

function referenceProceduralAlbedoPixel(
  px: number,
  py: number,
  size: number,
  skinRgb: [number, number, number],
  silkRgb: [number, number, number],
  trimRgb: [number, number, number],
  hairRgb: [number, number, number],
  irisRgb: [number, number, number]
): [number, number, number] {
  const clamp = (v: number, lo: number, hi: number) =>
    v < lo ? lo : v > hi ? hi : v;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const u = px / (size - 1);
  const v = py / (size - 1);

  if (v < 0.5 && u < 0.5) {
    if (v < 0.155 && u > 0.36) {
      const isLeft = u < 0.428;
      const cu = isLeft ? 0.395 : 0.46;
      const cv = 0.085;
      const dx = (u - cu) / 0.024;
      const dy = (v - cv) / 0.048;
      const rad = Math.hypot(dx, dy);
      let r: number;
      let g: number;
      let b: number;
      if (rad < 0.27) {
        r = 12;
        g = 15;
        b = 20;
      } else if (rad < 0.68) {
        const ang = Math.atan2(dy, dx);
        const fiber = 0.86 + 0.18 * Math.sin(ang * 26) * Math.cos(rad * 18);
        const limbal = rad > 0.56 ? lerp(1, 0.28, (rad - 0.56) / 0.12) : 1;
        r = clamp(Math.round(irisRgb[0] * fiber * limbal), 0, 255);
        g = clamp(Math.round(irisRgb[1] * fiber * limbal), 0, 255);
        b = clamp(Math.round(irisRgb[2] * fiber * limbal), 0, 255);
      } else {
        const shade = clamp(0.96 - rad * 0.14, 0.72, 0.94);
        r = Math.round(232 * shade);
        g = Math.round(226 * shade);
        b = Math.round(222 * shade);
      }
      if (Math.hypot(dx + 0.16, dy + 0.17) < 0.085) {
        r = 252;
        g = 253;
        b = 255;
      }
      return [r, g, b];
    }
    const faceCenterDist = Math.abs(u - 0.25);
    const cheekBlush =
      Math.exp(-(((u - 0.195) / 0.042) ** 2 + ((v - 0.315) / 0.042) ** 2)) +
      Math.exp(-(((u - 0.305) / 0.042) ** 2 + ((v - 0.315) / 0.042) ** 2));
    const browMask =
      Math.exp(
        -(
          ((u - 0.214) / 0.024) ** 2 +
          ((v - (0.268 - (u - 0.205) * 0.18)) / 0.0065) ** 2
        )
      ) +
      Math.exp(
        -(
          ((u - 0.286) / 0.024) ** 2 +
          ((v - (0.268 + (u - 0.295) * 0.18)) / 0.0065) ** 2
        )
      );
    const lashMask =
      Math.exp(-(((u - 0.218) / 0.018) ** 2 + ((v - 0.289) / 0.005) ** 2)) +
      Math.exp(-(((u - 0.282) / 0.018) ** 2 + ((v - 0.289) / 0.005) ** 2));
    const browDark = clamp(browMask * 0.52 + lashMask * 0.62, 0, 0.72);
    const poreMicro =
      0.985 + 0.015 * Math.sin(px * 0.37) * Math.cos(py * 0.41);
    const baseR = clamp(
      Math.round((skinRgb[0] + cheekBlush * 16) * poreMicro),
      0,
      255
    );
    const baseG = clamp(
      Math.round((skinRgb[1] - cheekBlush * 12 - faceCenterDist * 6) * poreMicro),
      0,
      255
    );
    const baseB = clamp(
      Math.round((skinRgb[2] - cheekBlush * 10) * poreMicro),
      0,
      255
    );
    const browR = Math.round(hairRgb[0] * 0.42);
    const browG = Math.round(hairRgb[1] * 0.36);
    const browB = Math.round(hairRgb[2] * 0.3);
    return [
      clamp(Math.round(lerp(baseR, browR, browDark)), 0, 255),
      clamp(Math.round(lerp(baseG, browG, browDark)), 0, 255),
      clamp(Math.round(lerp(baseB, browB, browDark)), 0, 255),
    ];
  }
  if (v < 0.5 && u >= 0.5) {
    const grad = 0.96 + 0.04 * (1 - v * 2);
    return [
      clamp(Math.round(skinRgb[0] * grad), 0, 255),
      clamp(Math.round(skinRgb[1] * grad), 0, 255),
      clamp(Math.round(skinRgb[2] * grad), 0, 255),
    ];
  }
  if (v >= 0.5 && u < 0.58) {
    if (v > 0.955 || (v > 0.64 && v < 0.662)) {
      const fil = 0.88 + 0.16 * Math.sin(u * 260) * Math.sin(v * 340);
      return [
        clamp(Math.round(trimRgb[0] * fil), 0, 255),
        clamp(Math.round(trimRgb[1] * fil), 0, 255),
        clamp(Math.round(trimRgb[2] * fil), 0, 255),
      ];
    }
    const weave =
      0.95 +
      0.05 * Math.sin(u * 420) * Math.cos(v * 420) +
      0.07 * Math.sin(u * 44);
    return [
      clamp(Math.round(silkRgb[0] * weave), 0, 255),
      clamp(Math.round(silkRgb[1] * weave), 0, 255),
      clamp(Math.round(silkRgb[2] * weave), 0, 255),
    ];
  }
  if (v < 0.565) {
    const sheen = 0.92 + 0.14 * Math.cos(u * 90);
    return [
      clamp(Math.round(trimRgb[0] * sheen), 0, 255),
      clamp(Math.round(trimRgb[1] * sheen), 0, 255),
      clamp(Math.round(trimRgb[2] * sheen), 0, 255),
    ];
  }
  const strand =
    0.86 +
    0.14 * Math.sin(u * 620 + Math.sin(v * 85) * 2.4) +
    0.07 * Math.cos(v * 95);
  return [
    clamp(Math.round(hairRgb[0] * strand), 0, 255),
    clamp(Math.round(hairRgb[1] * strand), 0, 255),
    clamp(Math.round(hairRgb[2] * strand), 0, 255),
  ];
}

test('bakeCharacterAlbedo2048 preserves exact 8-bit RGB parity and opaque alpha=255 across all UV charts', async () => {
  const params = resolveCharacterSculptParams(ELVEN_QUEEN_SAMPLE_SPEC);
  const emptyMesh = {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    regions: new Uint8Array(0),
    uvs: new Float32Array(0),
    indices: new Uint32Array(0),
  };

  const skinRgb = parseHexRgb(params.skinToneHex);
  const silkRgb = parseHexRgb(params.gownSilkHex);
  const trimRgb = parseHexRgb(params.gownTrimHex);
  const hairRgb = parseHexRgb(params.hairHex);
  const irisRgb = parseHexRgb(params.eyeIrisHex);

  // Full-grid exact parity check at 512x512 (262,144 pixels covering every chart & boundary)
  const size512 = 512;
  const baked512 = await bakeCharacterAlbedo2048({
    mesh: emptyMesh,
    params,
    textureSize: size512,
    includePreview: false,
  });
  assert.equal(baked512.width, size512);
  assert.equal(baked512.height, size512);
  assert.equal(baked512.rgbaPixels.byteLength, size512 * size512 * 4);

  for (let py = 0; py < size512; py++) {
    for (let px = 0; px < size512; px++) {
      const [expR, expG, expB] = referenceProceduralAlbedoPixel(
        px,
        py,
        size512,
        skinRgb,
        silkRgb,
        trimRgb,
        hairRgb,
        irisRgb
      );
      const off = (py * size512 + px) * 4;
      assert.equal(
        baked512.rgbaPixels[off],
        expR,
        `512x512 R mismatch at (${px},${py})`
      );
      assert.equal(
        baked512.rgbaPixels[off + 1],
        expG,
        `512x512 G mismatch at (${px},${py})`
      );
      assert.equal(
        baked512.rgbaPixels[off + 2],
        expB,
        `512x512 B mismatch at (${px},${py})`
      );
      assert.equal(
        baked512.rgbaPixels[off + 3],
        255,
        `512x512 alpha must remain 255 at (${px},${py})`
      );
    }
  }

  // Strided + boundary parity check at full 2048x2048 hero resolution
  const size2048 = 2048;
  const baked2048 = await bakeCharacterAlbedo2048({
    mesh: emptyMesh,
    params,
    textureSize: size2048,
    includePreview: false,
  });
  for (let py = 0; py < size2048; py += 17) {
    for (let px = 0; px < size2048; px += 17) {
      const [expR, expG, expB] = referenceProceduralAlbedoPixel(
        px,
        py,
        size2048,
        skinRgb,
        silkRgb,
        trimRgb,
        hairRgb,
        irisRgb
      );
      const off = (py * size2048 + px) * 4;
      assert.equal(baked2048.rgbaPixels[off], expR);
      assert.equal(baked2048.rgbaPixels[off + 1], expG);
      assert.equal(baked2048.rgbaPixels[off + 2], expB);
      assert.equal(baked2048.rgbaPixels[off + 3], 255);
    }
  }
});

test('encodeRgbaToPngBytes supports deterministic opaqueRgb (color type 2) and default RGBA (color type 6) with lossless round-trip', async () => {
  const width = 19;
  const height = 13;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      rgba[i] = (x * 13 + y * 7) & 0xff;
      rgba[i + 1] = (x * 5 + y * 19 + 40) & 0xff;
      rgba[i + 2] = (x * 11 + y * 3 + 90) & 0xff;
      rgba[i + 3] = (x * 17 + y * 23) & 0xff;
    }
  }

  // Default (omitted options): RGBA color type 6
  const rgbaPng1 = await encodeRgbaToPngBytes(rgba, width, height);
  const rgbaPng2 = await encodeRgbaToPngBytes(rgba, width, height);
  assert.deepEqual(
    rgbaPng1,
    rgbaPng2,
    'Default RGBA PNG encoding must be deterministic'
  );
  const parsedRgba = parsePngStructure(rgbaPng1);
  assert.equal(parsedRgba.width, width);
  assert.equal(parsedRgba.height, height);
  assert.equal(parsedRgba.bitDepth, 8);
  assert.equal(parsedRgba.colorType, 6);
  const decodedRgba = unfilterPngSubScanlines(
    inflateSync(parsedRgba.idat),
    width,
    height,
    4
  );
  assert.deepEqual(decodedRgba, rgba);

  // opaqueRgb: true -> RGB color type 2
  const rgbPng1 = await encodeRgbaToPngBytes(rgba, width, height, {
    opaqueRgb: true,
  });
  const rgbPng2 = await encodeRgbaToPngBytes(rgba, width, height, {
    opaqueRgb: true,
  });
  assert.deepEqual(
    rgbPng1,
    rgbPng2,
    'opaqueRgb PNG encoding must be deterministic'
  );
  const parsedRgb = parsePngStructure(rgbPng1);
  assert.equal(parsedRgb.width, width);
  assert.equal(parsedRgb.height, height);
  assert.equal(parsedRgb.bitDepth, 8);
  assert.equal(parsedRgb.colorType, 2);
  const decodedRgb = unfilterPngSubScanlines(
    inflateSync(parsedRgb.idat),
    width,
    height,
    3
  );
  const expectedRgb = new Uint8Array(width * height * 3);
  for (let p = 0; p < width * height; p++) {
    expectedRgb[p * 3] = rgba[p * 4]!;
    expectedRgb[p * 3 + 1] = rgba[p * 4 + 1]!;
    expectedRgb[p * 3 + 2] = rgba[p * 4 + 2]!;
  }
  assert.deepEqual(decodedRgb, expectedRgb);
});

test('includePreview defaults to true and skips 512x512 preview encoding when false while keeping valid color-type-2 albedo PNG and 0 glTF-Validator errors', async () => {
  const params = resolveCharacterSculptParams(ELVEN_QUEEN_SAMPLE_SPEC);
  const emptyMesh = {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    regions: new Uint8Array(0),
    uvs: new Float32Array(0),
    indices: new Uint32Array(0),
  };

  // Direct bakeCharacterAlbedo2048: default includePreview (true) vs false
  const withPreview = await bakeCharacterAlbedo2048({
    mesh: emptyMesh,
    params,
    textureSize: 512,
  });
  assert.ok(
    withPreview.previewDataUrl.startsWith('data:image/png;base64,'),
    'Default bakeCharacterAlbedo2048 must return a PNG preview DataURL'
  );
  const prevBytes = Uint8Array.from(
    Buffer.from(
      withPreview.previewDataUrl.slice('data:image/png;base64,'.length),
      'base64'
    )
  );
  const parsedPrev = parsePngStructure(prevBytes);
  assert.equal(parsedPrev.width, 512);
  assert.equal(parsedPrev.height, 512);
  assert.equal(parsedPrev.colorType, 2);

  const withoutPreview = await bakeCharacterAlbedo2048({
    mesh: emptyMesh,
    params,
    textureSize: 512,
    includePreview: false,
  });
  assert.equal(withoutPreview.previewDataUrl, '');
  assert.deepEqual(
    withoutPreview.pngBytes,
    withPreview.pngBytes,
    'Skipping preview must produce identical main albedo PNG bytes'
  );
  assert.deepEqual(withoutPreview.rgbaPixels, withPreview.rgbaPixels);

  // End-to-end buildCharacterForgeGlb with includePreview: false
  const builtNoPreview = await buildCharacterForgeGlb({
    ...ELVEN_QUEEN_SAMPLE_SPEC,
    preferCpuBackend: true,
    includePreview: false,
  });
  assert.equal(builtNoPreview.albedoPreviewDataUrl, '');
  const parsedHeroPng = parsePngStructure(builtNoPreview.albedoPngBytes);
  assert.equal(parsedHeroPng.width, 2048);
  assert.equal(parsedHeroPng.height, 2048);
  assert.equal(parsedHeroPng.colorType, 2);
  assert.equal(builtNoPreview.report.textureWidth, 2048);
  assert.equal(builtNoPreview.report.textureHeight, 2048);
  assert.ok(builtNoPreview.report.effectiveGridResolution >= 256);
  assert.ok(
    builtNoPreview.report.triangleCount >= 55000 &&
      builtNoPreview.report.triangleCount <= 80000
  );
  assert.equal(builtNoPreview.report.boneCount, 79);
  assert.equal(builtNoPreview.report.clipCount, 6);
  assert.equal(builtNoPreview.report.gltfValidation.numErrors, 0);
  assert.equal(builtNoPreview.report.gltfValidation.valid, true);
});

test('Tiered spatial clustering keeps 256..384 grids and 42k..78k budgets within [40k, 80k], <=10% tracking, facial relief floors, and 0 glTF-Validator errors', async () => {
  const gridResolutions = [256, 296, 320, 384] as const;
  const targetBudgets = [42000, 60000, 78000] as const;

  for (const effectiveGridResolution of gridResolutions) {
    for (const targetTriangles of targetBudgets) {
      const built = await buildCharacterForgeGlb({
        ...ELVEN_QUEEN_SAMPLE_SPEC,
        effectiveGridResolution,
        targetTriangles,
        preferCpuBackend: true,
        includePreview: false,
        clips: ['idle'],
      });
      const { report } = built;
      const label = `grid=${effectiveGridResolution}, target=${targetTriangles}`;

      assert.equal(
        report.effectiveGridResolution,
        effectiveGridResolution,
        `${label}: expected effectiveGridResolution=${effectiveGridResolution}, got ${report.effectiveGridResolution}`
      );
      assert.ok(
        report.triangleCount >= 40000 && report.triangleCount <= 80000,
        `${label}: expected triangleCount in [40000, 80000], got ${report.triangleCount}`
      );
      const maxTrackingDelta = targetTriangles * 0.1;
      assert.ok(
        Math.abs(report.triangleCount - targetTriangles) <= maxTrackingDelta,
        `${label}: expected triangleCount (${report.triangleCount}) within 10% of ${targetTriangles} (delta=${Math.abs(report.triangleCount - targetTriangles)})`
      );

      const face = report.facialReliefMetrics;
      assert.ok(
        face.noseTipOverCheekM > 0.012,
        `${label}: expected noseTipOverCheekM > 0.012, got ${face.noseTipOverCheekM}`
      );
      assert.ok(
        face.eyeSocketDepthM > 0.004,
        `${label}: expected eyeSocketDepthM > 0.004, got ${face.eyeSocketDepthM}`
      );
      assert.ok(
        face.lipCreaseDepthM > 0.0015,
        `${label}: expected lipCreaseDepthM > 0.0015, got ${face.lipCreaseDepthM}`
      );
      assert.ok(
        face.earHelixProminenceM > 0.01,
        `${label}: expected earHelixProminenceM > 0.01, got ${face.earHelixProminenceM}`
      );

      assert.equal(
        report.gltfValidation.numErrors,
        0,
        `${label}: expected 0 glTF-Validator errors, got ${report.gltfValidation.numErrors}: ${report.gltfValidation.messages.join('; ')}`
      );
      assert.equal(
        report.gltfValidation.valid,
        true,
        `${label}: expected valid glTF-Validator result`
      );
      assert.equal(
        report.meshingFallbackReason,
        undefined,
        `${label}: explicit preferCpuBackend: true must not populate meshingFallbackReason`
      );
      assert.ok(
        report.quadDominantRatio >= 0 && report.quadDominantRatio <= 1,
        `${label}: quadDominantRatio must be in [0, 1], got ${report.quadDominantRatio}`
      );
    }
  }
});

test('validateCharacterForgeSpec rejects generic single-word prompts and invalid sculpt hex colors', () => {
  for (const genericPrompt of [
    'queen',
    'lady',
    'dress',
    'robe',
    'silk',
    'A modern lady in a red dress',
    'A silk robe on a hanger',
  ]) {
    assert.throws(
      () =>
        validateCharacterForgeSpec({
          name: 'Generic Prompt Test',
          prompt: genericPrompt,
        }),
      /Unsupported Character Forge spec/i,
      `Expected generic prompt "${genericPrompt}" to be rejected`
    );
  }

  for (const badHex of ['', '#12', '#1234', '#1234567', '#gggggg', 'not-a-hex']) {
    assert.throws(
      () => parseHexRgb(badHex),
      /Invalid hex color/i,
      `Expected parseHexRgb("${badHex}") to throw`
    );
    assert.throws(
      () =>
        validateCharacterForgeSpec({
          ...ELVEN_QUEEN_SAMPLE_SPEC,
          sculpt: {
            ...ELVEN_QUEEN_SAMPLE_SPEC.sculpt,
            gownSilkHex: badHex,
          },
        }),
      /sculpt\.gownSilkHex/i,
      `Expected validateCharacterForgeSpec to reject invalid gownSilkHex "${badHex}"`
    );
  }

  assert.deepEqual(parseHexRgb('#abc'), [0xaa, 0xbb, 0xcc]);
  assert.deepEqual(parseHexRgb('174866'), [0x17, 0x48, 0x66]);
});

test('resolveReferenceCamera fails closed on unknown or prototype view slots', () => {
  for (const badSlot of ['top', 'bottom', 'toString', 'constructor', '']) {
    assert.throws(
      () =>
        resolveReferenceCamera(
          badSlot as unknown as keyof typeof DEFAULT_REFERENCE_CAMERAS
        ),
      /Unknown reference view slot/i,
      `Expected resolveReferenceCamera("${badSlot}") to throw`
    );
  }
  const front = resolveReferenceCamera('front');
  assert.equal(front.yawDeg, DEFAULT_REFERENCE_CAMERAS.front.yawDeg);
});

test('forgeHighResOrganicCharacterMesh surfaces WebGPU fallbackReason on GPU error and omits it for preferCpuBackend', async () => {
  const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        gpu: {
          async requestAdapter() {
            throw new Error('Synthetic WebGPU adapter init failure');
          },
        },
      },
    });

    const gpuFailureMesh = await forgeHighResOrganicCharacterMesh({
      ...ELVEN_QUEEN_SAMPLE_SPEC,
      effectiveGridResolution: 256,
      targetTriangles: 44000,
      preferCpuBackend: false,
    });
    assert.equal(gpuFailureMesh.meshingBackend, 'cpu-sparse-256');
    assert.equal(
      gpuFailureMesh.meshingFallbackReason,
      'Synthetic WebGPU adapter init failure'
    );
    assert.ok(
      gpuFailureMesh.quadDominantRatio >= 0 &&
        gpuFailureMesh.quadDominantRatio <= 1,
      `Expected raw quadDominantRatio in [0, 1], got ${gpuFailureMesh.quadDominantRatio}`
    );

    const explicitCpuMesh = await forgeHighResOrganicCharacterMesh({
      ...ELVEN_QUEEN_SAMPLE_SPEC,
      effectiveGridResolution: 256,
      targetTriangles: 44000,
      preferCpuBackend: true,
    });
    assert.equal(explicitCpuMesh.meshingBackend, 'cpu-sparse-256');
    assert.equal(
      explicitCpuMesh.meshingFallbackReason,
      undefined,
      'Intentional preferCpuBackend: true must not record an error fallbackReason'
    );
  } finally {
    if (origDescriptor) {
      Object.defineProperty(globalThis, 'navigator', origDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
});

