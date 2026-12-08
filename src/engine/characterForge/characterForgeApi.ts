import {
  forgeHighResOrganicCharacterMesh,
  resolveCharacterSculptParams,
} from './organicSdfMesher';
import {
  bakeCharacterAlbedo2048,
  unwrapCharacterMeshUvs,
} from './referenceTextureBaker';
import {
  buildHumanoidRigDefinition,
  computeHumanoidSkinWeights,
} from './humanoidRigAndPhysics';
import {
  buildHumanoidClipsWithClothAndHair,
  packValidatedCharacterGlb,
  validateCharacterGlbBytes,
  type GlbValidationSummary,
} from './humanoidClipsAndGlb';
import type {
  CharacterForgeBuildResult,
  CharacterForgeReport,
  CharacterForgeSpec,
  HumanoidClipName,
} from './types';

export const ELVEN_QUEEN_SAMPLE_SPEC: CharacterForgeSpec = {
  id: 'hero_elven_queen',
  name: 'Elven Queen of Starlight',
  prompt:
    'Film-quality organic Elven Queen with sculpted cheekbones, distinct eyes, nose, and parted lips, pointed elven ears, twin front three-plait braids over her shoulders, filigree silver-gold circlet, articulated five-finger hands, and a long flowing midnight-teal silk gown.',
  targetTriangles: 60000,
  effectiveGridResolution: 264,
  textureSize: 2048,
  clips: ['idle', 'walk', 'kneel', 'head_turn', 'reach', 'surge'],
  sculpt: {
    heightM: 1.74,
    earPointiness: 0.92,
    eyeDepth: 0.85,
    noseProminence: 0.82,
    lipFullness: 0.82,
    fingerArticulation: 0.9,
    gownLength: 1.0,
    gownFlare: 0.86,
    gownFoldDepth: 0.85,
    twinFrontBraids: true,
    braidLengthM: 0.56,
    backHairLengthM: 0.72,
    crownCirclet: true,
    skinToneHex: '#d8a68e',
    gownSilkHex: '#174866',
    gownTrimHex: '#d4a64a',
    hairHex: '#d4bc8e',
    eyeIrisHex: '#188476',
  },
};

/**
 * End-to-end Organic Hero Character Forge pipeline:
 * 1. Adaptive 256^3+ WebGPU/CPU sparse SDF meshing + facial/hand/pleat sculpt layer + decimation to targetTriangles (default 60k)
 * 2. Automatic non-overlapping UV unwrapping + 2048^2 albedo baking with 1-4 camera-aligned reference images
 * 3. 79-bone Mixamo/VRM humanoid rig + facial bones + geodesic/heat-diffusion 4-influence skin weights
 * 4. GPU/CPU PBD silk gown cloth + pendulum twin-braid secondary motion across >= 5 retargetable clips
 * 5. Single self-contained binary .glb export validated by glTF-Validator with 0 errors
 */
export async function buildCharacterForgeGlb(
  inputSpec?: Partial<CharacterForgeSpec>
): Promise<CharacterForgeBuildResult> {
  const t0 = performance.now();

  const spec: CharacterForgeSpec = {
    ...ELVEN_QUEEN_SAMPLE_SPEC,
    ...(inputSpec ?? {}),
    name: inputSpec?.name?.trim() || ELVEN_QUEEN_SAMPLE_SPEC.name,
    prompt: inputSpec?.prompt?.trim() || ELVEN_QUEEN_SAMPLE_SPEC.prompt,
    sculpt: {
      ...ELVEN_QUEEN_SAMPLE_SPEC.sculpt,
      ...(inputSpec?.sculpt ?? {}),
    },
  };

  const sculptParams = resolveCharacterSculptParams(spec);
  const forgedMesh = await forgeHighResOrganicCharacterMesh(spec);
  const unwrappedMesh = unwrapCharacterMeshUvs(
    forgedMesh,
    sculptParams.heightM
  );

  const albedo = await bakeCharacterAlbedo2048({
    mesh: unwrappedMesh,
    params: sculptParams,
    referenceImages: spec.referenceImages,
    textureSize: spec.textureSize ?? 2048,
  });

  const rig = buildHumanoidRigDefinition(sculptParams.heightM);
  const skinWeights = computeHumanoidSkinWeights(unwrappedMesh, rig);

  const clips = await buildHumanoidClipsWithClothAndHair({
    rig,
    requestedClips: spec.clips,
    preferCpu: spec.preferCpuBackend,
  });

  const packed = await packValidatedCharacterGlb({
    name: spec.name,
    mesh: unwrappedMesh,
    rig,
    joints0: skinWeights.joints0,
    weights0: skinWeights.weights0,
    albedoPngBytes: albedo.pngBytes,
    clips,
  });

  if (!packed.validation.valid) {
    throw new Error(
      `glTF-Validator reported ${packed.validation.numErrors} error(s): ${packed.validation.messages.slice(0, 5).join(' | ')}`
    );
  }

  const walkClip = clips.find((c) => c.name === 'walk') ?? clips[0]!;
  let totalCollisions = 0;
  for (const c of clips) totalCollisions += c.bodyCollisionsResolved;

  const compileTimeMs = Math.max(1, Math.round(performance.now() - t0));

  const report: CharacterForgeReport = {
    id:
      spec.id ||
      `char_${spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    name: spec.name,
    prompt: spec.prompt,
    meshingBackend: forgedMesh.meshingBackend,
    clothBackend: walkClip.clothBackend,
    effectiveGridResolution: forgedMesh.effectiveGridResolution,
    activeSparseBricks: forgedMesh.activeSparseBricks,
    rawExtractedTriangles: forgedMesh.rawExtractedTriangles,
    triangleCount: unwrappedMesh.indices.length / 3,
    vertexCount: unwrappedMesh.positions.length / 3,
    quadDominantRatio: forgedMesh.quadDominantRatio,
    boneCount: rig.bones.length,
    boneNames: rig.bones.map((b) => b.name),
    clipNames: clips.map((c) => c.name),
    clipCount: clips.length,
    textureWidth: albedo.width,
    textureHeight: albedo.height,
    projectedReferenceViews: albedo.projectedViews,
    facialReliefMetrics: forgedMesh.facialReliefMetrics,
    physicsMetrics: {
      walkGownMaxDisplacementM: walkClip.maxGownDisplacementM,
      walkBraidMaxSwingRad: walkClip.maxBraidSwingRad,
      bodyCollisionsResolved: totalCollisions,
    },
    gltfValidation: packed.validation,
    byteLength: packed.glbBytes.byteLength,
    compileTimeMs,
  };

  const glbBlob = new Blob([packed.glbBytes as unknown as BlobPart], {
    type: 'model/gltf-binary',
  });

  return {
    glbBlob,
    glbBytes: packed.glbBytes,
    albedoPngBytes: albedo.pngBytes,
    albedoPreviewDataUrl: albedo.previewDataUrl,
    report,
  };
}

export interface HeadlessCharacterForgeGlobal {
  build: (
    spec?: Partial<CharacterForgeSpec>
  ) => Promise<{
    glbBlob: Blob;
    report: CharacterForgeReport;
    glbBytes: Uint8Array;
    albedoPreviewDataUrl: string;
  }>;
  getElvenQueenSampleSpec: () => CharacterForgeSpec;
  validateGlb: (bytes: Uint8Array) => Promise<GlbValidationSummary>;
  mountInWorldSlot?: (
    markId: string,
    glbBlob: Blob,
    clipName?: HumanoidClipName
  ) => Promise<void>;
}

declare global {
  interface Window {
    __NBS_LOOM_CHARACTER_FORGE__?: HeadlessCharacterForgeGlobal;
  }
}

export function installHeadlessCharacterForgeApi(
  mountCallback?: HeadlessCharacterForgeGlobal['mountInWorldSlot']
): HeadlessCharacterForgeGlobal {
  const api: HeadlessCharacterForgeGlobal = {
    async build(spec?: Partial<CharacterForgeSpec>) {
      const res = await buildCharacterForgeGlb(spec);
      return {
        glbBlob: res.glbBlob,
        report: res.report,
        glbBytes: res.glbBytes,
        albedoPreviewDataUrl: res.albedoPreviewDataUrl,
      };
    },
    getElvenQueenSampleSpec() {
      return structuredClone(ELVEN_QUEEN_SAMPLE_SPEC);
    },
    validateGlb(bytes: Uint8Array) {
      return validateCharacterGlbBytes(bytes);
    },
    mountInWorldSlot: mountCallback,
  };

  if (typeof window !== 'undefined') {
    window.__NBS_LOOM_CHARACTER_FORGE__ = api;
  }

  return api;
}
