import {
  forgeHighResOrganicCharacterMesh,
  resolveCharacterSculptParams,
} from './organicSdfMesher';
import {
  bakeCharacterAlbedo2048,
  parseHexRgb,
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
import {
  ELVEN_QUEEN_SAMPLE_SPEC,
  type CharacterForgeBuildResult,
  type CharacterForgeReport,
  type CharacterForgeSpec,
  type HumanoidClipName,
} from './types';

export { ELVEN_QUEEN_SAMPLE_SPEC };

const UNSUPPORTED_SPEC_GUIDANCE =
  'Procedural Character Forge only supports its built-in humanoid/elven silk-gown archetype and will not silently fall back to ELVEN_QUEEN_SAMPLE_SPEC. ' +
  'For other characters, creatures, props, or silhouettes, import an external .glb asset or generate one with TRELLIS.2 (.glb).';

const EXPLICIT_ELVEN_ARCHETYPE_PATTERN =
  /\b(elven|elf|elves|elfin|fae|fey|fairy|sylvan|pointed ears)\b/i;

const REGAL_FIGURE_ARCHETYPE_PATTERN =
  /\b(regal|royal|queen|princess|empress|monarch|sovereign|duchess|maiden|noblewoman|sorceress|enchantress|priestess|oracle)\b/i;

const GOWN_GARMENT_ARCHETYPE_PATTERN =
  /\b(gown|dress|silk gown|silk dress)\b/i;

const BRAID_OR_CIRCLET_ARCHETYPE_PATTERN =
  /\b(braid|braids|braided|circlet|tiara)\b/i;

function matchesSupportedArchetype(normalizedText: string): boolean {
  if (EXPLICIT_ELVEN_ARCHETYPE_PATTERN.test(normalizedText)) {
    return true;
  }
  return (
    REGAL_FIGURE_ARCHETYPE_PATTERN.test(normalizedText) &&
    GOWN_GARMENT_ARCHETYPE_PATTERN.test(normalizedText) &&
    BRAID_OR_CIRCLET_ARCHETYPE_PATTERN.test(normalizedText)
  );
}

const INCOMPATIBLE_ARCHETYPE_PATTERN =
  /\b(mech|mecha|robot|robots|robotic|android|cyborg|automaton|droid|drone|cyberpunk|sci fi|scifi|futuristic|spaceship|starship|starfighter|aircraft|vehicle|car|truck|tank|motorcycle|hovercraft|spacesuit|astronaut|exosuit|exo suit|power armor|space marine|dragon|wyvern|griffin|phoenix|wolf|dog|cat|horse|bear|lion|tiger|shark|eagle|bird|snake|serpent|spider|insect|fish|whale|dino|dinosaur|monster|beast|creature|alien|demon|devil|gargoyle|golem|zombie|skeleton|ghoul|orc|goblin|troll|ogre|dwarf|dwarven|minotaur|centaur|werewolf|hockey|goalie|skater|football|basketball|baseball|soccer|boxer|athlete|soldier|marine|trooper|commando|sniper|pilot|firefighter|police|cop|detective|cowboy|pirate|viking|samurai|ninja|knight|paladin|barbarian|gladiator|blacksmith|lumberjack|fisherman|chef|doctor|surgeon|skateboarder|guitarist|drummer|rockstar|rapper|business|businessman|tuxedo|suit|jeans|hoodie|jacket|sneakers|tactical|helmet|armor|armour|armored|armoured|plate mail|chainmail|shield|rifle|gun|blaster|weapon|beard|bearded|mustache|moustache|building|castle|house|barn|stadium|arena|chair|table|tree)\b/i;

const NUMERIC_SPEC_BOUNDS = {
  targetTriangles: [40000, 80000],
  effectiveGridResolution: [256, 384],
  textureSize: [2048, 4096],
} as const;

const NUMERIC_SCULPT_BOUNDS = {
  heightM: [1.4268, 2.175],
  earPointiness: [0, 1],
  eyeDepth: [0, 1],
  noseProminence: [0, 1],
  lipFullness: [0, 1],
  fingerArticulation: [0, 1],
  gownLength: [0, 1],
  gownFlare: [0, 1],
  gownFoldDepth: [0, 1],
  braidLengthM: [0.3, 0.85],
  backHairLengthM: [0.35, 1.0],
} as const;

const CAMERA_NUMERIC_FIELDS = [
  'yawDeg',
  'pitchDeg',
  'fovDeg',
  'offsetX',
  'offsetY',
  'scale',
] as const;

const HEX_SCULPT_FIELDS = [
  'skinToneHex',
  'gownSilkHex',
  'gownTrimHex',
  'hairHex',
  'eyeIrisHex',
] as const;

function assertFiniteNumericField(
  label: string,
  fieldName: string,
  value: unknown
): void {
  if (value !== undefined && !Number.isFinite(value)) {
    throw new Error(
      `Invalid Character Forge spec ("${label}"): "${fieldName}" must be a finite number (received ${String(value)}).`
    );
  }
}

function assertBoundedNumericField(
  label: string,
  fieldName: string,
  value: unknown,
  min: number,
  max: number
): void {
  if (value === undefined) return;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(
      `Invalid Character Forge spec ("${label}"): "${fieldName}" must be a finite number (received ${String(value)}).`
    );
  }
  if (value < min || value > max) {
    throw new Error(
      `Invalid Character Forge spec ("${label}"): "${fieldName}" must be within [${min}, ${max}] (received ${value}).`
    );
  }
}

function normalizeSpecText(text: string): string {
  return text.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function readOptionalStringField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function assertOptionalStringField(
  label: string,
  fieldName: 'id' | 'name' | 'prompt',
  value: unknown
): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') {
    const received =
      value === null
        ? 'null'
        : Array.isArray(value)
          ? 'array'
          : typeof value;
    throw new Error(
      `Invalid Character Forge spec ("${label}"): "${fieldName}" must be a string (received ${received}).`
    );
  }
  return value.trim();
}

/**
 * Validates that a CharacterForgeSpec matches the procedural humanoid/elven
 * silk-gown archetype supported by the built-in SDF mesher.
 * Fails closed with actionable guidance to use imported or TRELLIS.2 .glb
 * assets instead of silently falling back to ELVEN_QUEEN_SAMPLE_SPEC.
 */
export function validateCharacterForgeSpec(
  inputSpec?: Partial<CharacterForgeSpec>
): CharacterForgeSpec {
  if (
    inputSpec === undefined ||
    inputSpec === null ||
    typeof inputSpec !== 'object' ||
    Array.isArray(inputSpec)
  ) {
    const reason =
      inputSpec === undefined
        ? 'a spec is required; pass ELVEN_QUEEN_SAMPLE_SPEC explicitly for the sample character.'
        : 'a spec object is required; pass ELVEN_QUEEN_SAMPLE_SPEC explicitly for the sample character.';
    throw new Error(
      `Unsupported Character Forge spec ("(missing spec)"): ${reason} ${UNSUPPORTED_SPEC_GUIDANCE}`
    );
  }

  const hasExplicitPrompt =
    Object.prototype.hasOwnProperty.call(inputSpec, 'prompt') &&
    inputSpec.prompt !== undefined;

  const fallbackLabel =
    readOptionalStringField(inputSpec.name) ||
    readOptionalStringField(inputSpec.prompt) ||
    readOptionalStringField(inputSpec.id) ||
    '(blank spec)';

  const rawId = assertOptionalStringField(fallbackLabel, 'id', inputSpec.id);
  const rawName = assertOptionalStringField(
    fallbackLabel,
    'name',
    inputSpec.name
  );
  const rawPrompt = assertOptionalStringField(
    fallbackLabel,
    'prompt',
    inputSpec.prompt
  );

  const normalizedId = normalizeSpecText(rawId);
  const normalizedName = normalizeSpecText(rawName);
  const normalizedPrompt = normalizeSpecText(rawPrompt);

  const label = rawName || rawPrompt || rawId || '(blank spec)';

  if (hasExplicitPrompt && normalizedPrompt.length === 0) {
    throw new Error(
      `Unsupported Character Forge spec ("${label}"): prompt cannot be blank. ${UNSUPPORTED_SPEC_GUIDANCE}`
    );
  }

  for (const fieldText of [normalizedId, normalizedName, normalizedPrompt]) {
    if (!fieldText) continue;
    const incompatible = fieldText.match(INCOMPATIBLE_ARCHETYPE_PATTERN);
    if (incompatible) {
      throw new Error(
        `Unsupported Character Forge spec ("${label}"): "${incompatible[0]}" is outside the built-in humanoid/elven silk-gown archetype. ${UNSUPPORTED_SPEC_GUIDANCE}`
      );
    }
  }

  for (const [field, [min, max]] of Object.entries(NUMERIC_SPEC_BOUNDS) as Array<
    [keyof typeof NUMERIC_SPEC_BOUNDS, readonly [number, number]]
  >) {
    assertBoundedNumericField(label, field, inputSpec[field], min, max);
  }
  if (inputSpec.textureSize !== undefined) {
    const textureSize = inputSpec.textureSize;
    if (
      !Number.isInteger(textureSize) ||
      (textureSize & (textureSize - 1)) !== 0
    ) {
      throw new Error(
        `Invalid Character Forge spec ("${label}"): "textureSize" must be an integer power of two (received ${textureSize}).`
      );
    }
  }
  if (inputSpec.sculpt) {
    for (const [field, [min, max]] of Object.entries(
      NUMERIC_SCULPT_BOUNDS
    ) as Array<
      [keyof typeof NUMERIC_SCULPT_BOUNDS, readonly [number, number]]
    >) {
      assertBoundedNumericField(
        label,
        `sculpt.${field}`,
        inputSpec.sculpt[field],
        min,
        max
      );
    }
    for (const field of HEX_SCULPT_FIELDS) {
      const hexValue = inputSpec.sculpt[field];
      if (hexValue !== undefined) {
        try {
          parseHexRgb(hexValue);
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          throw new Error(
            `Invalid Character Forge spec ("${label}"): "sculpt.${field}" ${detail}`
          );
        }
      }
    }
  }
  if (inputSpec.referenceImages !== undefined) {
    if (!Array.isArray(inputSpec.referenceImages)) {
      throw new Error(
        `Invalid Character Forge spec ("${label}"): "referenceImages" must be an array.`
      );
    }
    for (let i = 0; i < inputSpec.referenceImages.length; i++) {
      const refImg = inputSpec.referenceImages[i];
      if (
        refImg === null ||
        typeof refImg !== 'object' ||
        Array.isArray(refImg)
      ) {
        throw new Error(
          `Invalid Character Forge spec ("${label}"): "referenceImages[${i}]" must be an object.`
        );
      }
      if (refImg.camera === undefined) {
        continue;
      }
      if (
        refImg.camera === null ||
        typeof refImg.camera !== 'object' ||
        Array.isArray(refImg.camera)
      ) {
        throw new Error(
          `Invalid Character Forge spec ("${label}"): "referenceImages[${i}].camera" must be an object.`
        );
      }
      for (const field of CAMERA_NUMERIC_FIELDS) {
        assertFiniteNumericField(
          label,
          `referenceImages[${i}].camera.${field}`,
          refImg.camera[field]
        );
      }
    }
  }

  if (rawName.length === 0 && rawPrompt.length === 0) {
    throw new Error(
      `Unsupported Character Forge spec ("${label}"): name or prompt is required; pass ELVEN_QUEEN_SAMPLE_SPEC explicitly for the sample character. ${UNSUPPORTED_SPEC_GUIDANCE}`
    );
  }

  const defaultNameLower = ELVEN_QUEEN_SAMPLE_SPEC.name.toLowerCase();
  const defaultPromptLower = ELVEN_QUEEN_SAMPLE_SPEC.prompt.toLowerCase();
  const hasCustomName =
    rawName.length > 0 && rawName.toLowerCase() !== defaultNameLower;
  const hasCustomPrompt =
    rawPrompt.length > 0 && rawPrompt.toLowerCase() !== defaultPromptLower;

  if (hasCustomPrompt && !matchesSupportedArchetype(normalizedPrompt)) {
    throw new Error(
      `Unsupported Character Forge spec ("${label}"): prompt does not match the built-in humanoid/elven silk-gown archetype. ${UNSUPPORTED_SPEC_GUIDANCE}`
    );
  }

  if (
    !hasCustomPrompt &&
    hasCustomName &&
    !matchesSupportedArchetype(normalizedName)
  ) {
    throw new Error(
      `Unsupported Character Forge spec ("${label}"): character name does not match the built-in humanoid/elven silk-gown archetype. ${UNSUPPORTED_SPEC_GUIDANCE}`
    );
  }

  return {
    ...ELVEN_QUEEN_SAMPLE_SPEC,
    ...(inputSpec ?? {}),
    name: rawName || ELVEN_QUEEN_SAMPLE_SPEC.name,
    prompt: rawPrompt || ELVEN_QUEEN_SAMPLE_SPEC.prompt,
    sculpt: {
      ...ELVEN_QUEEN_SAMPLE_SPEC.sculpt,
      ...(inputSpec?.sculpt ?? {}),
    },
  };
}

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

  const spec = validateCharacterForgeSpec(inputSpec);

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
    includePreview: spec.includePreview,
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
    ...(forgedMesh.meshingFallbackReason
      ? { meshingFallbackReason: forgedMesh.meshingFallbackReason }
      : {}),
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
