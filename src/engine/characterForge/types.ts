export type ReferenceViewSlot = 'front' | 'side' | 'back' | 'three_quarter';

export interface ReferenceCameraAlignment {
  yawDeg: number;
  pitchDeg: number;
  fovDeg: number;
  offsetX: number;
  offsetY: number;
  scale: number;
}

export interface CharacterReferenceImageInput {
  id?: string;
  slot?: ReferenceViewSlot;
  view?: ReferenceViewSlot;
  name?: string;
  dataUrl?: string;
  rgbaPixels?: Uint8Array | Uint8ClampedArray;
  width?: number;
  height?: number;
  camera?: Partial<ReferenceCameraAlignment>;
}

export type ReferenceImageInput = CharacterReferenceImageInput;

export interface CharacterSculptParams {
  heightM: number;
  earPointiness: number;
  eyeDepth: number;
  noseProminence: number;
  lipFullness: number;
  fingerArticulation: number;
  gownLength: number;
  gownFlare: number;
  gownFoldDepth: number;
  twinFrontBraids: boolean;
  braidLengthM: number;
  backHairLengthM: number;
  crownCirclet: boolean;
  skinToneHex: string;
  gownSilkHex: string;
  gownTrimHex: string;
  hairHex: string;
  eyeIrisHex: string;
}

export type HumanoidClipName =
  | 'idle'
  | 'walk'
  | 'kneel'
  | 'head_turn'
  | 'reach'
  | 'surge';

export interface CharacterForgeSpec {
  id?: string;
  name: string;
  prompt: string;
  targetTriangles?: number;
  effectiveGridResolution?: number;
  textureSize?: number;
  includePreview?: boolean;
  preferCpuBackend?: boolean;
  sculpt?: Partial<CharacterSculptParams>;
  referenceImages?: CharacterReferenceImageInput[];
  clips?: HumanoidClipName[];
}

export const AnatomicalRegion = {
  BodySkin: 0,
  FaceSkin: 1,
  EyeBall: 2,
  Lips: 3,
  SilkGown: 4,
  GownGoldTrim: 5,
  LeftBraid: 6,
  RightBraid: 7,
  BackHair: 8,
  RoyalCirclet: 9,
} as const;

export type AnatomicalRegionId =
  (typeof AnatomicalRegion)[keyof typeof AnatomicalRegion];

export interface ForgedOrganicMesh {
  positions: Float32Array;
  normals: Float32Array;
  regions: Uint8Array;
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
  rawExtractedTriangles: number;
  quadDominantRatio: number;
  effectiveGridResolution: number;
  activeSparseBricks: number;
  meshingBackend: 'webgpu-compute-256' | 'cpu-sparse-256';
  meshingFallbackReason?: string;
  facialReliefMetrics: {
    noseTipOverCheekM: number;
    eyeSocketDepthM: number;
    lipCreaseDepthM: number;
    earHelixProminenceM: number;
  };
}

export interface CharacterForgeReport {
  id: string;
  name: string;
  prompt: string;
  meshingBackend: 'webgpu-compute-256' | 'cpu-sparse-256';
  meshingFallbackReason?: string;
  clothBackend: 'webgpu-pbd' | 'cpu-pbd';
  effectiveGridResolution: number;
  activeSparseBricks: number;
  rawExtractedTriangles: number;
  triangleCount: number;
  vertexCount: number;
  quadDominantRatio: number;
  boneCount: number;
  boneNames: string[];
  clipNames: string[];
  clipCount: number;
  textureWidth: number;
  textureHeight: number;
  projectedReferenceViews: ReferenceViewSlot[];
  facialReliefMetrics: {
    noseTipOverCheekM: number;
    eyeSocketDepthM: number;
    lipCreaseDepthM: number;
    earHelixProminenceM: number;
  };
  physicsMetrics: {
    walkGownMaxDisplacementM: number;
    walkBraidMaxSwingRad: number;
    bodyCollisionsResolved: number;
  };
  gltfValidation: {
    valid: boolean;
    numErrors: number;
    numWarnings: number;
    messages: string[];
  };
  byteLength: number;
  compileTimeMs: number;
}

export interface CharacterForgeBuildResult {
  glbBlob: Blob;
  glbBytes: Uint8Array;
  albedoPngBytes: Uint8Array;
  albedoPreviewDataUrl: string;
  report: CharacterForgeReport;
}

export const DEFAULT_REFERENCE_CAMERAS: Record<
  ReferenceViewSlot,
  ReferenceCameraAlignment
> = {
  front: {
    yawDeg: 0,
    pitchDeg: 0,
    fovDeg: 26,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
  },
  side: {
    yawDeg: 90,
    pitchDeg: 0,
    fovDeg: 26,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
  },
  back: {
    yawDeg: 180,
    pitchDeg: 0,
    fovDeg: 26,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
  },
  three_quarter: {
    yawDeg: 38,
    pitchDeg: 4,
    fovDeg: 28,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
  },
};

export const DEFAULT_ELVEN_SCULPT_PARAMS: CharacterSculptParams = {
  heightM: 1.74,
  earPointiness: 0.9,
  eyeDepth: 0.82,
  noseProminence: 0.8,
  lipFullness: 0.8,
  fingerArticulation: 0.88,
  gownLength: 1.0,
  gownFlare: 0.84,
  gownFoldDepth: 0.82,
  twinFrontBraids: true,
  braidLengthM: 0.56,
  backHairLengthM: 0.7,
  crownCirclet: true,
  skinToneHex: '#d8a68e',
  gownSilkHex: '#174866',
  gownTrimHex: '#d4a64a',
  hairHex: '#d4bc8e',
  eyeIrisHex: '#188476',
};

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
