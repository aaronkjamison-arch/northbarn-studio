import {
  AnatomicalRegion,
  DEFAULT_ELVEN_SCULPT_PARAMS,
  type AnatomicalRegionId,
  type CharacterForgeSpec,
  type CharacterSculptParams,
  type ForgedOrganicMesh,
} from './types';

function clamp(v: number, lo: number, hi: number, fallback = lo): number {
  if (!Number.isFinite(v)) {
    return fallback < lo ? lo : fallback > hi ? hi : fallback;
  }
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smin(a: number, b: number, k: number): number {
  if (k <= 1e-5) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return (a < b ? a : b) - h * h * k * 0.25;
}

function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

/**
 * Resolves full character sculpt parameters from a CharacterForgeSpec and natural-language prompt.
 */
export function resolveCharacterSculptParams(
  spec: CharacterForgeSpec
): CharacterSculptParams {
  const p = (spec.prompt || '').toLowerCase();
  const base: CharacterSculptParams = {
    ...DEFAULT_ELVEN_SCULPT_PARAMS,
  };

  if (p.includes('crimson') || p.includes('ruby')) {
    base.gownSilkHex = '#7a1c2e';
  } else if (p.includes('emerald') || p.includes('forest')) {
    base.gownSilkHex = '#195443';
  } else if (p.includes('ivory') || p.includes('pearl') || p.includes('silver')) {
    base.gownSilkHex = '#d9dfe8';
  } else if (p.includes('midnight') || p.includes('obsidian')) {
    base.gownSilkHex = '#1a253a';
  }

  if (p.includes('raven') || p.includes('black hair')) {
    base.hairHex = '#1f2129';
  } else if (p.includes('auburn') || p.includes('copper')) {
    base.hairHex = '#8c3f27';
  } else if (p.includes('golden') || p.includes('blonde')) {
    base.hairHex = '#dfc181';
  }

  if (p.includes('human') && !p.includes('elven') && !p.includes('elf')) {
    base.earPointiness = 0.12;
  }

  const overrides = spec.sculpt ?? {};
  return {
    ...base,
    ...overrides,
    heightM: clamp(
      overrides.heightM ?? base.heightM,
      1.4268,
      2.175,
      base.heightM
    ),
    earPointiness: clamp(
      overrides.earPointiness ?? base.earPointiness,
      0,
      1,
      base.earPointiness
    ),
    eyeDepth: clamp(overrides.eyeDepth ?? base.eyeDepth, 0, 1, base.eyeDepth),
    noseProminence: clamp(
      overrides.noseProminence ?? base.noseProminence,
      0,
      1,
      base.noseProminence
    ),
    lipFullness: clamp(
      overrides.lipFullness ?? base.lipFullness,
      0,
      1,
      base.lipFullness
    ),
    fingerArticulation: clamp(
      overrides.fingerArticulation ?? base.fingerArticulation,
      0,
      1,
      base.fingerArticulation
    ),
    gownLength: clamp(
      overrides.gownLength ?? base.gownLength,
      0,
      1,
      base.gownLength
    ),
    gownFlare: clamp(
      overrides.gownFlare ?? base.gownFlare,
      0,
      1,
      base.gownFlare
    ),
    gownFoldDepth: clamp(
      overrides.gownFoldDepth ?? base.gownFoldDepth,
      0,
      1,
      base.gownFoldDepth
    ),
    braidLengthM: clamp(
      overrides.braidLengthM ?? base.braidLengthM,
      0.3,
      0.85,
      base.braidLengthM
    ),
    backHairLengthM: clamp(
      overrides.backHairLengthM ?? base.backHairLengthM,
      0.35,
      1.0,
      base.backHairLengthM
    ),
  };
}

/**
 * Packed SDF Primitive format (12 floats per op, shared identically between WGSL GPU compute & CPU):
 * [0] opCode:
 *     0 = smooth-union tapered capsule (a -> b, radius ra -> rb)
 *     1 = smooth-union ellipsoid (center = a, radii = b)
 *     2 = smooth-subtract ellipsoid (center = a, radii = b)
 *     3 = flared silk gown skirt shell with harmonic + catenary pleats
 * [1] blendK
 * [2] regionId
 * [3..5] ax, ay, az
 * [6..8] bx, by, bz
 * [9] ra
 * [10] rb
 * [11] extraParam
 */
const PRIMITIVE_STRIDE = 12;
const AABB_STRIDE = 6;
const AUX_STRIDE = 4;

export interface HeroSdfProgram {
  primitives: Float32Array;
  primitiveCount: number;
  bodyEndIndex: number;
  headStartIndex: number;
  headEndIndex: number;
  params: CharacterSculptParams;
  /** Conservative per-primitive [minX, minY, minZ, maxX, maxY, maxZ] (stride 6). */
  primitiveAabbs: Float32Array;
  /** Precomputed invariant terms per primitive (stride 4):
   *  op 0: [bax, bay, baz, invBaDot]
   *  op 1/2: [invBx, invBy, invBz, minB]
   *  op 3: [invSpanY, 0, 0, 0]
   */
  primitiveAux: Float32Array;
  /** Conservative inverse distance scale (>= 1) such that d_prim >= aabbDist / invDistScale outside AABB. */
  primitiveInvDistScale: Float32Array;
}

export function buildHeroSdfProgram(
  params: CharacterSculptParams
): HeroSdfProgram {
  const ops: number[] = [];
  const scale = clamp(params.heightM / 1.74, 0.82, 1.25);

  const pushOp = (
    opCode: number,
    blendK: number,
    region: AnatomicalRegionId,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ra: number,
    rb = 0,
    extra = 0
  ) => {
    ops.push(
      opCode,
      blendK * scale,
      region,
      ax * scale,
      ay * scale,
      az * scale,
      bx * scale,
      by * scale,
      bz * scale,
      ra * scale,
      rb * scale,
      extra
    );
  };

  // =========================================================================
  // PART 1: BODY, TORSO, ARMS, ARTICULATED 5-FINGER HANDS & FLOWING SILK GOWN
  // =========================================================================
  // Pelvis, Waist, Ribcage/Bust, Neck column
  pushOp(0, 0.04, AnatomicalRegion.SilkGown, 0, 0.88, -0.005, 0, 1.06, 0.002, 0.132, 0.098);
  pushOp(0, 0.045, AnatomicalRegion.SilkGown, 0, 1.06, 0.002, 0, 1.25, 0.008, 0.098, 0.118);
  // Sculpted bust relief
  for (const s of [-1, 1]) {
    pushOp(1, 0.038, AnatomicalRegion.SilkGown, s * 0.064, 1.225, 0.072, 0.062 / scale, 0.064 / scale, 0.058 / scale, 0);
  }
  // Upper chest / collarbone decolletage (exposed skin above sweetheart neckline y > 1.31)
  pushOp(0, 0.038, AnatomicalRegion.BodySkin, 0, 1.26, 0.004, 0, 1.39, -0.006, 0.112, 0.088);
  // Clavicles
  for (const s of [-1, 1]) {
    pushOp(0, 0.025, AnatomicalRegion.BodySkin, s * 0.022, 1.375, 0.038, s * 0.155, 1.385, -0.006, 0.024, 0.032);
  }
  // Graceful slender neck
  pushOp(0, 0.032, AnatomicalRegion.BodySkin, 0, 1.37, -0.008, 0, 1.525, 0.006, 0.052, 0.045);

  // Flowing Floor-Length Silk Gown Skirt (y = 0.012..1.075) with 14 catenary pleats
  if (params.gownLength > 0.25) {
    const hemY = lerp(0.55, 0.014, clamp(params.gownLength, 0, 1));
    const hemFlare = lerp(0.22, 0.365, clamp(params.gownFlare, 0, 1));
    const foldAmp = lerp(0.004, 0.021, clamp(params.gownFoldDepth, 0, 1)) * scale;
    pushOp(
      3,
      0.035,
      AnatomicalRegion.SilkGown,
      0,
      1.075,
      0.002,
      0,
      hemY,
      -0.035,
      0.104,
      hemFlare,
      foldAmp
    );
    // Sculpted Gold Waist Sash Belt
    pushOp(1, 0.008, AnatomicalRegion.GownGoldTrim, 0, 1.068, 0.004, 0.108 / scale, 0.022 / scale, 0.098 / scale, 0);
  }

  // Legs & Feet inside/under gown hem (for proper barefoot/slipper contact & kneel silhouettes)
  for (const s of [-1, 1]) {
    const hipX = s * 0.088;
    pushOp(0, 0.03, AnatomicalRegion.BodySkin, hipX, 0.88, 0, hipX * 0.96, 0.47, 0.012, 0.072, 0.052);
    pushOp(0, 0.024, AnatomicalRegion.BodySkin, hipX * 0.96, 0.47, 0.012, hipX * 0.94, 0.075, -0.008, 0.05, 0.034);
    // Slipper / Foot grounded at y = 0
    pushOp(0, 0.018, AnatomicalRegion.GownGoldTrim, hipX * 0.94, 0.052, -0.025, hipX * 0.96, 0.024, 0.095, 0.036, 0.024);
  }

  // Arms in 38-deg A-pose + Articulated 5-Finger Hands
  for (const s of [-1, 1]) {
    const shX = s * 0.162;
    const shY = 1.375;
    const shZ = -0.008;

    const elX = s * 0.315;
    const elY = 1.175;
    const elZ = -0.022;

    const wrX = s * 0.468;
    const wrY = 0.995;
    const wrZ = 0.024;

    // Silk sleeve upper arm + flared bell cuff at elbow + slender forearm
    pushOp(0, 0.026, AnatomicalRegion.SilkGown, shX, shY, shZ, elX, elY, elZ, 0.044, 0.038);
    pushOp(0, 0.02, AnatomicalRegion.BodySkin, elX, elY, elZ, wrX, wrY, wrZ, 0.035, 0.024);

    // Palm metacarpal pad
    const palmX = s * 0.502;
    const palmY = 0.956;
    const palmZ = 0.036;
    pushOp(0, 0.014, AnatomicalRegion.BodySkin, wrX, wrY, wrZ, palmX, palmY, palmZ, 0.024, 0.025);

    // 5 Articulated Fingers (Thumb + Index, Middle, Ring, Pinky) with distinct inter-digital clefts
    const fingerSpread = lerp(0.65, 1.08, clamp(params.fingerArticulation, 0, 1));
    // Thumb
    const thBaseX = s * 0.486;
    const thBaseY = 0.975;
    const thBaseZ = 0.048;
    const thMidX = s * 0.504;
    const thMidY = 0.948;
    const thMidZ = 0.074;
    const thTipX = s * 0.514;
    const thTipY = 0.924;
    const thTipZ = 0.09;
    pushOp(0, 0.006, AnatomicalRegion.BodySkin, thBaseX, thBaseY, thBaseZ, thMidX, thMidY, thMidZ, 0.0095, 0.008);
    pushOp(0, 0.005, AnatomicalRegion.BodySkin, thMidX, thMidY, thMidZ, thTipX, thTipY, thTipZ, 0.0078, 0.0058);

    const fingerSpecs = [
      { zOff: 0.024 * fingerSpread, len: 0.068, rad: 0.0074, drop: 0.98 }, // Index
      { zOff: 0.008 * fingerSpread, len: 0.076, rad: 0.0077, drop: 1.0 },  // Middle
      { zOff: -0.008 * fingerSpread, len: 0.071, rad: 0.0073, drop: 0.99 }, // Ring
      { zOff: -0.023 * fingerSpread, len: 0.057, rad: 0.0064, drop: 0.96 }, // Pinky
    ];
    for (const fg of fingerSpecs) {
      const kX = s * 0.518;
      const kY = 0.938;
      const kZ = 0.038 + fg.zOff;
      const mX = kX + s * fg.len * 0.34;
      const mY = kY - fg.len * 0.52 * fg.drop;
      const mZ = kZ + fg.zOff * 0.28 + 0.006;
      const tX = mX + s * fg.len * 0.26;
      const tY = mY - fg.len * 0.44 * fg.drop;
      const tZ = mZ + fg.zOff * 0.22 + 0.005;
      pushOp(0, 0.0045, AnatomicalRegion.BodySkin, palmX, palmY, palmZ + fg.zOff * 0.55, kX, kY, kZ, 0.0095, fg.rad);
      pushOp(0, 0.0035, AnatomicalRegion.BodySkin, kX, kY, kZ, mX, mY, mZ, fg.rad, fg.rad * 0.84);
      pushOp(0, 0.003, AnatomicalRegion.BodySkin, mX, mY, mZ, tX, tY, tZ, fg.rad * 0.84, fg.rad * 0.62);
    }
  }

  const bodyEndIndex = ops.length / PRIMITIVE_STRIDE;

  // =========================================================================
  // PART 2: HIGH-RESOLUTION SCULPTED HEAD & FACIAL ANATOMY LAYER
  // =========================================================================
  const headStartIndex = bodyEndIndex;
  // Neck overlap anchor for watertight collar blend
  pushOp(0, 0.025, AnatomicalRegion.FaceSkin, 0, 1.435, -0.004, 0, 1.545, 0.008, 0.048, 0.046);
  // Cranium dome
  pushOp(1, 0.028, AnatomicalRegion.FaceSkin, 0, 1.625, -0.012, 0.079 / scale, 0.095 / scale, 0.094 / scale, 0);
  // Facial mask & tapered elven jawline -> chin
  pushOp(0, 0.028, AnatomicalRegion.FaceSkin, 0, 1.592, 0.022, 0, 1.508, 0.062, 0.066, 0.022);
  // Chin prominence button
  pushOp(1, 0.014, AnatomicalRegion.FaceSkin, 0, 1.508, 0.077, 0.017 / scale, 0.013 / scale, 0.015 / scale, 0);
  // Sculpted high elven cheekbones (malar eminence)
  for (const s of [-1, 1]) {
    pushOp(1, 0.022, AnatomicalRegion.FaceSkin, s * 0.052, 1.58, 0.053, 0.025 / scale, 0.022 / scale, 0.026 / scale, 0);
    // Jaw gonion angle
    pushOp(0, 0.018, AnatomicalRegion.FaceSkin, s * 0.052, 1.545, 0.012, 0, 1.507, 0.073, 0.022, 0.015);
  }

  // Supraorbital Brow Ridge
  for (const s of [-1, 1]) {
    pushOp(0, 0.009, AnatomicalRegion.FaceSkin, s * 0.012, 1.622, 0.08, s * 0.052, 1.624, 0.066, 0.0085, 0.007);
  }

  // Deepened Orbital Eye Sockets (smooth subtraction)
  const socketDepth = lerp(0.011, 0.019, clamp(params.eyeDepth, 0, 1));
  for (const s of [-1, 1]) {
    pushOp(
      2,
      0.0065,
      AnatomicalRegion.FaceSkin,
      s * 0.032,
      1.606,
      0.083,
      0.0205 / scale,
      0.014 / scale,
      socketDepth / scale,
      0
    );
  }

  // Distinct Spherical Eyeballs + Cornea Dome inside the carved sockets
  for (const s of [-1, 1]) {
    pushOp(1, 0.0025, AnatomicalRegion.EyeBall, s * 0.032, 1.606, 0.0705, 0.0128 / scale, 0.0128 / scale, 0.0128 / scale, 0);
    pushOp(1, 0.002, AnatomicalRegion.EyeBall, s * 0.032, 1.606, 0.0765, 0.0068 / scale, 0.0068 / scale, 0.0082 / scale, 0);
    // Upper & Lower Sculpted Eyelid Folds framing the palpebral fissure
    pushOp(0, 0.003, AnatomicalRegion.FaceSkin, s * 0.016, 1.609, 0.077, s * 0.048, 1.6095, 0.069, 0.0044, 0.0038);
    pushOp(0, 0.0028, AnatomicalRegion.FaceSkin, s * 0.017, 1.6005, 0.076, s * 0.047, 1.601, 0.068, 0.0036, 0.0032);
  }

  // Sculpted Nose Bridge, Pronasale Nasal Tip & Alar Nostril Wings + Nostril Cavities
  const noseOut = lerp(0.095, 0.109, clamp(params.noseProminence, 0, 1));
  pushOp(0, 0.007, AnatomicalRegion.FaceSkin, 0, 1.613, 0.079, 0, 1.576, noseOut, 0.0076, 0.0088);
  // columella under-nose support
  pushOp(0, 0.005, AnatomicalRegion.FaceSkin, 0, 1.576, noseOut, 0, 1.566, 0.086, 0.0078, 0.0062);
  for (const s of [-1, 1]) {
    // Alar wing
    pushOp(1, 0.0055, AnatomicalRegion.FaceSkin, s * 0.0125, 1.573, 0.09, 0.0076 / scale, 0.0068 / scale, 0.0085 / scale, 0);
    // Subtracted nostril cavity
    pushOp(2, 0.0022, AnatomicalRegion.FaceSkin, s * 0.0078, 1.5685, 0.093, 0.0038 / scale, 0.0032 / scale, 0.0052 / scale, 0);
  }

  // Subtracted Philtrum Dimple + Sculpted Upper Cupid's-Bow Lip, Oral Fissure Crease & Full Lower Lip
  pushOp(2, 0.0025, AnatomicalRegion.FaceSkin, 0, 1.56, 0.089, 0.0042 / scale, 0.0065 / scale, 0.0038 / scale, 0);
  const lipZ = lerp(0.088, 0.096, clamp(params.lipFullness, 0, 1));
  for (const s of [-1, 1]) {
    // Upper lip M-bow arch
    pushOp(0, 0.0035, AnatomicalRegion.Lips, s * 0.0035, 1.5525, lipZ, s * 0.022, 1.548, 0.08, 0.0058, 0.0028);
  }
  // Full lower lip cushion
  pushOp(0, 0.004, AnatomicalRegion.Lips, -0.015, 1.5405, lipZ - 0.002, 0.015, 1.5405, lipZ - 0.002, 0.0058, 0.0058);
  // Sharp oral parting fissure carved between upper and lower lip
  pushOp(2, 0.0016, AnatomicalRegion.Lips, 0, 1.5466, lipZ + 0.002, 0.02 / scale, 0.0019 / scale, 0.0065 / scale, 0);
  // Labiomental crease below lower lip
  pushOp(2, 0.0035, AnatomicalRegion.FaceSkin, 0, 1.529, 0.085, 0.016 / scale, 0.004 / scale, 0.0045 / scale, 0);

  // Pointed Elven Ears + Concha Hollow
  const earSpan = lerp(0.018, 0.048, clamp(params.earPointiness, 0, 1));
  for (const s of [-1, 1]) {
    const earBaseX = s * 0.077;
    const earBaseY = 1.592;
    const earBaseZ = -0.004;
    const earTipX = s * (0.088 + earSpan * 0.72);
    const earTipY = 1.608 + earSpan * 0.78;
    const earTipZ = -0.012 - earSpan * 0.6;
    pushOp(0, 0.006, AnatomicalRegion.FaceSkin, earBaseX, earBaseY, earBaseZ, earTipX, earTipY, earTipZ, 0.014, 0.0036);
    pushOp(0, 0.005, AnatomicalRegion.FaceSkin, earBaseX, earBaseY - 0.018, earBaseZ + 0.004, earTipX * 0.92, earTipY - 0.014, earTipZ + 0.004, 0.0105, 0.0032);
    // Carved ear concha hollow
    pushOp(2, 0.003, AnatomicalRegion.FaceSkin, s * 0.085, 1.594, -0.002, 0.005 / scale, 0.0095 / scale, 0.0065 / scale, 0);
  }

  const headEndIndex = ops.length / PRIMITIVE_STRIDE;
  const primitives = new Float32Array(ops);
  const primitiveAabbs = new Float32Array(headEndIndex * AABB_STRIDE);
  const primitiveAux = new Float32Array(headEndIndex * AUX_STRIDE);
  const primitiveInvDistScale = new Float32Array(headEndIndex);
  const aabbPad = 1e-5;

  for (let i = 0; i < headEndIndex; i++) {
    const base = i * PRIMITIVE_STRIDE;
    const aabbBase = i * AABB_STRIDE;
    const auxBase = i * AUX_STRIDE;

    const op = primitives[base]!;
    const ax = primitives[base + 3]!;
    const ay = primitives[base + 4]!;
    const az = primitives[base + 5]!;
    const bx = primitives[base + 6]!;
    const by = primitives[base + 7]!;
    const bz = primitives[base + 8]!;
    const ra = primitives[base + 9]!;
    const rb = primitives[base + 10]!;
    const extra = primitives[base + 11]!;

    if (op === 0) {
      const bax = bx - ax;
      const bay = by - ay;
      const baz = bz - az;
      const baDot = bax * bax + bay * bay + baz * baz;
      primitiveAux[auxBase] = bax;
      primitiveAux[auxBase + 1] = bay;
      primitiveAux[auxBase + 2] = baz;
      primitiveAux[auxBase + 3] = baDot > 1e-10 ? 1 / baDot : 0;

      primitiveAabbs[aabbBase] = Math.min(ax - ra, bx - rb) - aabbPad;
      primitiveAabbs[aabbBase + 1] = Math.min(ay - ra, by - rb) - aabbPad;
      primitiveAabbs[aabbBase + 2] = Math.min(az - ra, bz - rb) - aabbPad;
      primitiveAabbs[aabbBase + 3] = Math.max(ax + ra, bx + rb) + aabbPad;
      primitiveAabbs[aabbBase + 4] = Math.max(ay + ra, by + rb) + aabbPad;
      primitiveAabbs[aabbBase + 5] = Math.max(az + ra, bz + rb) + aabbPad;
      primitiveInvDistScale[i] = 1;
    } else if (op === 1 || op === 2) {
      const minB = Math.min(bx, by, bz);
      const maxB = Math.max(bx, by, bz);
      primitiveAux[auxBase] = 1 / bx;
      primitiveAux[auxBase + 1] = 1 / by;
      primitiveAux[auxBase + 2] = 1 / bz;
      primitiveAux[auxBase + 3] = minB;

      primitiveAabbs[aabbBase] = ax - bx - aabbPad;
      primitiveAabbs[aabbBase + 1] = ay - by - aabbPad;
      primitiveAabbs[aabbBase + 2] = az - bz - aabbPad;
      primitiveAabbs[aabbBase + 3] = ax + bx + aabbPad;
      primitiveAabbs[aabbBase + 4] = ay + by + aabbPad;
      primitiveAabbs[aabbBase + 5] = az + bz + aabbPad;
      primitiveInvDistScale[i] = minB > 1e-8 ? maxB / minB : 1;
    } else if (op === 3) {
      const spanY = Math.max(0.05, ay - by);
      primitiveAux[auxBase] = 1 / spanY;
      primitiveAux[auxBase + 1] = 0;
      primitiveAux[auxBase + 2] = 0;
      primitiveAux[auxBase + 3] = 0;

      const maxRx = Math.max(ra, rb * 0.94) + Math.abs(extra) * 1.5;
      const maxRz = Math.max(ra * 0.9, rb * 1.12) + Math.abs(extra) * 1.5;
      primitiveAabbs[aabbBase] = ax - maxRx - aabbPad;
      primitiveAabbs[aabbBase + 1] = Math.min(ay, by) - aabbPad;
      primitiveAabbs[aabbBase + 2] = Math.min(az, bz) - maxRz - aabbPad;
      primitiveAabbs[aabbBase + 3] = ax + maxRx + aabbPad;
      primitiveAabbs[aabbBase + 4] = Math.max(ay, by) + aabbPad;
      primitiveAabbs[aabbBase + 5] = Math.max(az, bz) + maxRz + aabbPad;
      // Conservative lower-bound factor for the radial/vertical pleated gown shell
      primitiveInvDistScale[i] = 1 / 0.45;
    }
  }

  return {
    primitives,
    primitiveCount: headEndIndex,
    bodyEndIndex,
    headStartIndex,
    headEndIndex,
    params,
    primitiveAabbs,
    primitiveAux,
    primitiveInvDistScale,
  };
}

/**
 * Evaluates the Hero SDF & winning AnatomicalRegionId over a slice of the primitive buffer [startOp, endOp).
 * Identical mathematics to WGSL_SPARSE_SDF_BRICK_SHADER.
 */
export function evaluateHeroSdfRange(
  px: number,
  py: number,
  pz: number,
  prims: Float32Array,
  startOp: number,
  endOp: number
): { d: number; region: AnatomicalRegionId } {
  let d = 1e6;
  let region: AnatomicalRegionId = AnatomicalRegion.BodySkin;

  for (let i = startOp; i < endOp; i++) {
    const base = i * PRIMITIVE_STRIDE;
    const op = prims[base]!;
    const k = prims[base + 1]!;
    const reg = prims[base + 2]! as AnatomicalRegionId;
    const ax = prims[base + 3]!;
    const ay = prims[base + 4]!;
    const az = prims[base + 5]!;
    const bx = prims[base + 6]!;
    const by = prims[base + 7]!;
    const bz = prims[base + 8]!;
    const ra = prims[base + 9]!;
    const rb = prims[base + 10]!;
    const extra = prims[base + 11]!;

    if (op === 0) {
      const pax = px - ax;
      const pay = py - ay;
      const paz = pz - az;
      const bax = bx - ax;
      const bay = by - ay;
      const baz = bz - az;
      const baDot = bax * bax + bay * bay + baz * baz;
      const h =
        baDot > 1e-10
          ? clamp((pax * bax + pay * bay + paz * baz) / baDot, 0, 1)
          : 0;
      const dx = pax - bax * h;
      const dy = pay - bay * h;
      const dz = paz - baz * h;
      const r = ra + (rb - ra) * h;
      const dc = Math.hypot(dx, dy, dz) - r;
      if (dc < d + k * 0.35) region = reg;
      d = d > 1e5 ? dc : smin(d, dc, k);
    } else if (op === 1) {
      const qx = (px - ax) / bx;
      const qy = (py - ay) / by;
      const qz = (pz - az) / bz;
      const k0 = Math.hypot(qx, qy, qz);
      const k1 = Math.hypot(qx / bx, qy / by, qz / bz);
      const de = k0 < 1e-8 ? -Math.min(bx, by, bz) : (k0 * (k0 - 1)) / Math.max(k1, 1e-6);
      if (de < d + k * 0.25) region = reg;
      d = d > 1e5 ? de : smin(d, de, k);
    } else if (op === 2) {
      const qx = (px - ax) / bx;
      const qy = (py - ay) / by;
      const qz = (pz - az) / bz;
      const k0 = Math.hypot(qx, qy, qz);
      const k1 = Math.hypot(qx / bx, qy / by, qz / bz);
      const de = k0 < 1e-8 ? -Math.min(bx, by, bz) : (k0 * (k0 - 1)) / Math.max(k1, 1e-6);
      const prev = d;
      d = smax(d, -de, k);
      if (reg === AnatomicalRegion.Lips && d > prev + 1e-4) {
        region = AnatomicalRegion.Lips;
      }
    } else if (op === 3) {
      // Flared Silk Gown Cone-Shell + 14 Harmonic Catenary Drapery Folds
      const spanY = Math.max(0.05, ay - by);
      const t = clamp((ay - py) / spanY, 0, 1);
      const zCenter = lerp(az, bz, t * t);
      const rx = lerp(ra, rb * 0.94, Math.pow(t, 0.86));
      const rz = lerp(ra * 0.9, rb * 1.12, Math.pow(t, 0.92));
      const dx = px - ax;
      const dz = pz - zCenter;
      const theta = Math.atan2(dx, dz);
      const pleat =
        extra *
        Math.pow(t, 0.82) *
        (0.62 * Math.cos(12 * theta + 0.32 * Math.sin(3 * theta)) +
          0.38 * Math.abs(Math.sin(6 * theta)) -
          0.18);
      const normRad = Math.hypot(dx / Math.max(0.02, rx), dz / Math.max(0.02, rz));
      const avgR = (rx + rz) * 0.5;
      let dRadial = (normRad - 1) * avgR - pleat;
      // Cap top at ay and bottom hem at by
      const dTop = py - ay;
      const dBot = by - py;
      dRadial = Math.max(dRadial, Math.max(dTop, dBot));
      if (dRadial < d + k * 0.35) {
        region = t > 0.965 ? AnatomicalRegion.GownGoldTrim : reg;
      }
      d = d > 1e5 ? dRadial : smin(d, dRadial, k);
    }
  }

  return { d, region };
}

/**
 * Allocation-free scalar SDF distance evaluator over a compact primitive index list.
 * Uses precomputed per-primitive AABBs (with point-to-AABB lower-bound skipping) and
 * invariant capsule/ellipsoid terms while matching `evaluateHeroSdfRange` to float precision.
 */
export function evaluateSdfDistanceFromList(
  px: number,
  py: number,
  pz: number,
  program: HeroSdfProgram,
  primIndices: Uint16Array,
  listStart: number,
  listEnd: number
): number {
  const prims = program.primitives;
  const aabbs = program.primitiveAabbs;
  const aux = program.primitiveAux;
  const invScales = program.primitiveInvDistScale;
  let d = 1e6;

  for (let idx = listStart; idx < listEnd; idx++) {
    const i = primIndices[idx]!;
    const base = i * PRIMITIVE_STRIDE;
    const op = prims[base]!;
    const k = prims[base + 1]!;

    // Point-to-AABB squared distance lower-bound skip (no Math.sqrt needed)
    if (d < 1e5) {
      const ab = i * AABB_STRIDE;
      const dxBox =
        px < aabbs[ab]!
          ? aabbs[ab]! - px
          : px > aabbs[ab + 3]!
            ? px - aabbs[ab + 3]!
            : 0;
      const dyBox =
        py < aabbs[ab + 1]!
          ? aabbs[ab + 1]! - py
          : py > aabbs[ab + 4]!
            ? py - aabbs[ab + 4]!
            : 0;
      const dzBox =
        pz < aabbs[ab + 2]!
          ? aabbs[ab + 2]! - pz
          : pz > aabbs[ab + 5]!
            ? pz - aabbs[ab + 5]!
            : 0;
      const distSq = dxBox * dxBox + dyBox * dyBox + dzBox * dzBox;
      if (distSq > 0) {
        const thresh = op === 2 ? -d + k : d + k;
        if (thresh <= 0) {
          continue;
        }
        const scaled = thresh * invScales[i]!;
        if (distSq >= scaled * scaled) {
          continue;
        }
      }
    }

    const ax = prims[base + 3]!;
    const ay = prims[base + 4]!;
    const az = prims[base + 5]!;
    const auxBase = i * AUX_STRIDE;

    if (op === 0) {
      const pax = px - ax;
      const pay = py - ay;
      const paz = pz - az;
      const bax = aux[auxBase]!;
      const bay = aux[auxBase + 1]!;
      const baz = aux[auxBase + 2]!;
      const invBaDot = aux[auxBase + 3]!;
      let h = invBaDot > 0 ? (pax * bax + pay * bay + paz * baz) * invBaDot : 0;
      if (h < 0) h = 0;
      else if (h > 1) h = 1;
      const dx = pax - bax * h;
      const dy = pay - bay * h;
      const dz = paz - baz * h;
      const ra = prims[base + 9]!;
      const rb = prims[base + 10]!;
      const dc = Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * h);
      d = d > 1e5 ? dc : smin(d, dc, k);
    } else if (op === 1) {
      const invBx = aux[auxBase]!;
      const invBy = aux[auxBase + 1]!;
      const invBz = aux[auxBase + 2]!;
      const minB = aux[auxBase + 3]!;
      const qx = (px - ax) * invBx;
      const qy = (py - ay) * invBy;
      const qz = (pz - az) * invBz;
      const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
      let de: number;
      if (k0 < 1e-8) {
        de = -minB;
      } else {
        const ux = qx * invBx;
        const uy = qy * invBy;
        const uz = qz * invBz;
        const k1 = Math.sqrt(ux * ux + uy * uy + uz * uz);
        de = (k0 * (k0 - 1)) / (k1 > 1e-6 ? k1 : 1e-6);
      }
      d = d > 1e5 ? de : smin(d, de, k);
    } else if (op === 2) {
      const invBx = aux[auxBase]!;
      const invBy = aux[auxBase + 1]!;
      const invBz = aux[auxBase + 2]!;
      const minB = aux[auxBase + 3]!;
      const qx = (px - ax) * invBx;
      const qy = (py - ay) * invBy;
      const qz = (pz - az) * invBz;
      const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
      let de: number;
      if (k0 < 1e-8) {
        de = -minB;
      } else {
        const ux = qx * invBx;
        const uy = qy * invBy;
        const uz = qz * invBz;
        const k1 = Math.sqrt(ux * ux + uy * uy + uz * uz);
        de = (k0 * (k0 - 1)) / (k1 > 1e-6 ? k1 : 1e-6);
      }
      d = smax(d, -de, k);
    } else if (op === 3) {
      const by = prims[base + 7]!;
      const dCap = py - ay > by - py ? py - ay : by - py;
      if (d < 1e5 && dCap >= d + k) {
        continue;
      }
      const bz = prims[base + 8]!;
      const ra = prims[base + 9]!;
      const rb = prims[base + 10]!;
      const extra = prims[base + 11]!;
      const invSpanY = aux[auxBase]!;
      let t = (ay - py) * invSpanY;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const zCenter = az + (bz - az) * (t * t);
      const lnT = t > 0 ? Math.log(t) : 0;
      const rx = ra + (rb * 0.94 - ra) * (t > 0 ? Math.exp(0.86 * lnT) : 0);
      const rz =
        ra * 0.9 + (rb * 1.12 - ra * 0.9) * (t > 0 ? Math.exp(0.92 * lnT) : 0);
      const dx = px - ax;
      const dz = pz - zCenter;
      const rxSafe = rx > 0.02 ? rx : 0.02;
      const rzSafe = rz > 0.02 ? rz : 0.02;
      const nx = dx / rxSafe;
      const nz = dz / rzSafe;
      const normRad = Math.sqrt(nx * nx + nz * nz);
      const avgR = (rx + rz) * 0.5;
      const baseRadial = (normRad - 1) * avgR;
      if (d < 1e5 && baseRadial - extra >= d + k) {
        continue;
      }
      const theta = Math.atan2(dx, dz);
      const pleat =
        extra *
        (t > 0 ? Math.exp(0.82 * lnT) : 0) *
        (0.62 * Math.cos(12 * theta + 0.32 * Math.sin(3 * theta)) +
          0.38 * Math.abs(Math.sin(6 * theta)) -
          0.18);
      let dRadial = baseRadial - pleat;
      if (dCap > dRadial) dRadial = dCap;
      d = d > 1e5 ? dRadial : smin(d, dRadial, k);
    }
  }

  return d;
}

/**
 * Evaluates the winning AnatomicalRegionId at a final projected surface vertex over a
 * compact primitive index list. Called once per extracted surface vertex.
 */
export function evaluateSdfRegionFromList(
  px: number,
  py: number,
  pz: number,
  program: HeroSdfProgram,
  primIndices: Uint16Array,
  listStart: number,
  listEnd: number
): AnatomicalRegionId {
  const prims = program.primitives;
  const aabbs = program.primitiveAabbs;
  const aux = program.primitiveAux;
  const invScales = program.primitiveInvDistScale;
  let d = 1e6;
  let region: AnatomicalRegionId = AnatomicalRegion.BodySkin;

  for (let idx = listStart; idx < listEnd; idx++) {
    const i = primIndices[idx]!;
    const base = i * PRIMITIVE_STRIDE;
    const op = prims[base]!;
    const k = prims[base + 1]!;

    if (d < 1e5) {
      const ab = i * AABB_STRIDE;
      const dxBox =
        px < aabbs[ab]!
          ? aabbs[ab]! - px
          : px > aabbs[ab + 3]!
            ? px - aabbs[ab + 3]!
            : 0;
      const dyBox =
        py < aabbs[ab + 1]!
          ? aabbs[ab + 1]! - py
          : py > aabbs[ab + 4]!
            ? py - aabbs[ab + 4]!
            : 0;
      const dzBox =
        pz < aabbs[ab + 2]!
          ? aabbs[ab + 2]! - pz
          : pz > aabbs[ab + 5]!
            ? pz - aabbs[ab + 5]!
            : 0;
      const distSq = dxBox * dxBox + dyBox * dyBox + dzBox * dzBox;
      if (distSq > 0) {
        const thresh = op === 2 ? -d + k : d + k;
        if (thresh <= 0) {
          continue;
        }
        const scaled = thresh * invScales[i]!;
        if (distSq >= scaled * scaled) {
          continue;
        }
      }
    }

    const reg = prims[base + 2]! as AnatomicalRegionId;
    const ax = prims[base + 3]!;
    const ay = prims[base + 4]!;
    const az = prims[base + 5]!;
    const auxBase = i * AUX_STRIDE;

    if (op === 0) {
      const pax = px - ax;
      const pay = py - ay;
      const paz = pz - az;
      const bax = aux[auxBase]!;
      const bay = aux[auxBase + 1]!;
      const baz = aux[auxBase + 2]!;
      const invBaDot = aux[auxBase + 3]!;
      let h = invBaDot > 0 ? (pax * bax + pay * bay + paz * baz) * invBaDot : 0;
      if (h < 0) h = 0;
      else if (h > 1) h = 1;
      const dx = pax - bax * h;
      const dy = pay - bay * h;
      const dz = paz - baz * h;
      const ra = prims[base + 9]!;
      const rb = prims[base + 10]!;
      const dc = Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * h);
      if (dc < d + k * 0.35) region = reg;
      d = d > 1e5 ? dc : smin(d, dc, k);
    } else if (op === 1) {
      const invBx = aux[auxBase]!;
      const invBy = aux[auxBase + 1]!;
      const invBz = aux[auxBase + 2]!;
      const minB = aux[auxBase + 3]!;
      const qx = (px - ax) * invBx;
      const qy = (py - ay) * invBy;
      const qz = (pz - az) * invBz;
      const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
      let de: number;
      if (k0 < 1e-8) {
        de = -minB;
      } else {
        const ux = qx * invBx;
        const uy = qy * invBy;
        const uz = qz * invBz;
        const k1 = Math.sqrt(ux * ux + uy * uy + uz * uz);
        de = (k0 * (k0 - 1)) / (k1 > 1e-6 ? k1 : 1e-6);
      }
      if (de < d + k * 0.25) region = reg;
      d = d > 1e5 ? de : smin(d, de, k);
    } else if (op === 2) {
      const invBx = aux[auxBase]!;
      const invBy = aux[auxBase + 1]!;
      const invBz = aux[auxBase + 2]!;
      const minB = aux[auxBase + 3]!;
      const qx = (px - ax) * invBx;
      const qy = (py - ay) * invBy;
      const qz = (pz - az) * invBz;
      const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
      let de: number;
      if (k0 < 1e-8) {
        de = -minB;
      } else {
        const ux = qx * invBx;
        const uy = qy * invBy;
        const uz = qz * invBz;
        const k1 = Math.sqrt(ux * ux + uy * uy + uz * uz);
        de = (k0 * (k0 - 1)) / (k1 > 1e-6 ? k1 : 1e-6);
      }
      const prev = d;
      d = smax(d, -de, k);
      if (reg === AnatomicalRegion.Lips && d > prev + 1e-4) {
        region = AnatomicalRegion.Lips;
      }
    } else if (op === 3) {
      const by = prims[base + 7]!;
      const bz = prims[base + 8]!;
      const ra = prims[base + 9]!;
      const rb = prims[base + 10]!;
      const extra = prims[base + 11]!;
      const invSpanY = aux[auxBase]!;
      let t = (ay - py) * invSpanY;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const zCenter = az + (bz - az) * (t * t);
      const rx = ra + (rb * 0.94 - ra) * Math.pow(t, 0.86);
      const rz = ra * 0.9 + (rb * 1.12 - ra * 0.9) * Math.pow(t, 0.92);
      const dx = px - ax;
      const dz = pz - zCenter;
      const theta = Math.atan2(dx, dz);
      const pleat =
        extra *
        Math.pow(t, 0.82) *
        (0.62 * Math.cos(12 * theta + 0.32 * Math.sin(3 * theta)) +
          0.38 * Math.abs(Math.sin(6 * theta)) -
          0.18);
      const rxSafe = rx > 0.02 ? rx : 0.02;
      const rzSafe = rz > 0.02 ? rz : 0.02;
      const nx = dx / rxSafe;
      const nz = dz / rzSafe;
      const normRad = Math.sqrt(nx * nx + nz * nz);
      const avgR = (rx + rz) * 0.5;
      let dRadial = (normRad - 1) * avgR - pleat;
      const dCap = py - ay > by - py ? py - ay : by - py;
      if (dCap > dRadial) dRadial = dCap;
      if (dRadial < d + k * 0.35) {
        region = t > 0.965 ? AnatomicalRegion.GownGoldTrim : reg;
      }
      d = d > 1e5 ? dRadial : smin(d, dRadial, k);
    }
  }

  return region;
}

const WGSL_SPARSE_SDF_BRICK_SHADER = /* wgsl */ `
struct GridParams {
  brickCount : u32,
  startOp : u32,
  endOp : u32,
  pad0 : u32,
  originX : f32,
  originY : f32,
  originZ : f32,
  cellSize : f32,
};

@group(0) @binding(0) var<uniform> grid : GridParams;
@group(0) @binding(1) var<storage, read> prims : array<f32>;
@group(0) @binding(2) var<storage, read> brickCoords : array<u32>;
@group(0) @binding(3) var<storage, read_write> brickValues : array<f32>;

fn smin_wgsl(a : f32, b : f32, k : f32) -> f32 {
  if (k <= 0.00001) {
    return min(a, b);
  }
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

fn smax_wgsl(a : f32, b : f32, k : f32) -> f32 {
  return -smin_wgsl(-a, -b, k);
}

fn eval_sdf(px : f32, py : f32, pz : f32) -> f32 {
  var d : f32 = 1000000.0;
  for (var i : u32 = grid.startOp; i < grid.endOp; i = i + 1u) {
    let base = i * 12u;
    let op = i32(prims[base]);
    let k = prims[base + 1u];
    let ax = prims[base + 3u];
    let ay = prims[base + 4u];
    let az = prims[base + 5u];
    let bx = prims[base + 6u];
    let by = prims[base + 7u];
    let bz = prims[base + 8u];
    let ra = prims[base + 9u];
    let rb = prims[base + 10u];
    let extra = prims[base + 11u];

    if (op == 0) {
      let pa = vec3<f32>(px - ax, py - ay, pz - az);
      let ba = vec3<f32>(bx - ax, by - ay, bz - az);
      let baDot = dot(ba, ba);
      var h : f32 = 0.0;
      if (baDot > 1e-10) {
        h = clamp(dot(pa, ba) / baDot, 0.0, 1.0);
      }
      let dc = length(pa - ba * h) - (ra + (rb - ra) * h);
      if (d > 100000.0) { d = dc; } else { d = smin_wgsl(d, dc, k); }
    } else if (op == 1) {
      let bVec = vec3<f32>(bx, by, bz);
      let q = (vec3<f32>(px, py, pz) - vec3<f32>(ax, ay, az)) / bVec;
      let k0 = length(q);
      let k1 = length(q / bVec);
      var de : f32 = -min(bx, min(by, bz));
      if (k0 >= 1e-7) {
        de = (k0 * (k0 - 1.0)) / max(k1, 1e-6);
      }
      if (d > 100000.0) { d = de; } else { d = smin_wgsl(d, de, k); }
    } else if (op == 2) {
      let bVec = vec3<f32>(bx, by, bz);
      let q = (vec3<f32>(px, py, pz) - vec3<f32>(ax, ay, az)) / bVec;
      let k0 = length(q);
      let k1 = length(q / bVec);
      var de : f32 = -min(bx, min(by, bz));
      if (k0 >= 1e-7) {
        de = (k0 * (k0 - 1.0)) / max(k1, 1e-6);
      }
      d = smax_wgsl(d, -de, k);
    } else if (op == 3) {
      let spanY = max(0.05, ay - by);
      let t = clamp((ay - py) / spanY, 0.0, 1.0);
      let zCenter = mix(az, bz, t * t);
      let rx = mix(ra, rb * 0.94, pow(t, 0.86));
      let rz = mix(ra * 0.9, rb * 1.12, pow(t, 0.92));
      let dx = px - ax;
      let dz = pz - zCenter;
      let theta = atan2(dx, dz);
      let pleat = extra * pow(t, 0.82) * (0.62 * cos(12.0 * theta + 0.32 * sin(3.0 * theta)) + 0.38 * abs(sin(6.0 * theta)) - 0.18);
      let normRad = length(vec2<f32>(dx / max(0.02, rx), dz / max(0.02, rz)));
      let avgR = (rx + rz) * 0.5;
      var dRadial = (normRad - 1.0) * avgR - pleat;
      dRadial = max(dRadial, max(py - ay, by - py));
      if (d > 100000.0) { d = dRadial; } else { d = smin_wgsl(d, dRadial, k); }
    }
  }
  return d;
}

// Each 5x5x5 brick corner block has 125 samples; 2 workgroups of 64 threads cover 1 brick
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
  let totalSamples = grid.brickCount * 125u;
  let idx = gid.x;
  if (idx >= totalSamples) {
    return;
  }
  let bIdx = idx / 125u;
  let local = idx % 125u;
  let lx = local % 5u;
  let ly = (local / 5u) % 5u;
  let lz = local / 25u;

  let baseCoord = bIdx * 3u;
  let gx = brickCoords[baseCoord] * 4u + lx;
  let gy = brickCoords[baseCoord + 1u] * 4u + ly;
  let gz = brickCoords[baseCoord + 2u] * 4u + lz;

  let px = grid.originX + f32(gx) * grid.cellSize;
  let py = grid.originY + f32(gy) * grid.cellSize;
  let pz = grid.originZ + f32(gz) * grid.cellSize;
  brickValues[idx] = eval_sdf(px, py, pz);
}
`;

interface MinimalWebGpuDevice {
  lost: Promise<{ reason?: string; message?: string }>;
  destroy(): void;
  createBuffer(desc: { size: number; usage: number }): {
    destroy(): void;
    mapAsync(mode: number): Promise<void>;
    getMappedRange(): ArrayBuffer;
    unmap(): void;
  };
  createShaderModule(desc: { code: string }): unknown;
  createComputePipeline(desc: {
    layout: 'auto';
    compute: { module: unknown; entryPoint: string };
  }): { getBindGroupLayout(index: number): unknown };
  createBindGroup(desc: {
    layout: unknown;
    entries: Array<{ binding: number; resource: { buffer: unknown } }>;
  }): unknown;
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(p: unknown): void;
      setBindGroup(idx: number, bg: unknown): void;
      dispatchWorkgroups(x: number): void;
      end(): void;
    };
    copyBufferToBuffer(
      src: unknown,
      sOff: number,
      dst: unknown,
      dOff: number,
      size: number
    ): void;
    finish(): unknown;
  };
  queue: {
    writeBuffer(buf: unknown, offset: number, data: ArrayBufferView): void;
    submit(cmds: unknown[]): void;
  };
}

async function tryEvaluateBricksWebGpu(
  prims: Float32Array,
  startOp: number,
  endOp: number,
  origin: [number, number, number],
  cellSize: number,
  brickCoords: Uint32Array,
  brickCount: number
): Promise<{ values: Float32Array | null; fallbackReason?: string }> {
  if (typeof navigator === 'undefined' || brickCount === 0) {
    return { values: null };
  }
  const nav = navigator as unknown as {
    gpu?: {
      requestAdapter(opts?: {
        powerPreference?: string;
      }): Promise<{
        isFallbackAdapter?: boolean;
        info?: { isFallbackAdapter?: boolean; description?: string };
        requestDevice(): Promise<MinimalWebGpuDevice>;
      } | null>;
    };
  };
  if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') {
    return { values: null };
  }

  let device: MinimalWebGpuDevice | null = null;
  try {
    const adapter = await nav.gpu.requestAdapter({
      powerPreference: 'high-performance',
    });
    if (!adapter) {
      return {
        values: null,
        fallbackReason: 'WebGPU hardware adapter unavailable',
      };
    }
    if (
      adapter.isFallbackAdapter ||
      adapter.info?.isFallbackAdapter ||
      /SwiftShader|llvmpipe|Software/i.test(adapter.info?.description ?? '')
    ) {
      return {
        values: null,
        fallbackReason: 'Software WebGPU fallback adapter rejected',
      };
    }
    device = await adapter.requestDevice();
    let deviceLost = false;
    let deviceLostMessage = '';
    device.lost.then((info) => {
      if (info.reason === 'unknown') {
        deviceLost = true;
        deviceLostMessage =
          typeof info.message === 'string' ? info.message.trim() : '';
      }
    });

    const USAGE = {
      MAP_READ: 0x0001,
      COPY_SRC: 0x0004,
      COPY_DST: 0x0008,
      UNIFORM: 0x0040,
      STORAGE: 0x0080,
    };

    const totalSamples = brickCount * 125;
    const outByteLen = totalSamples * 4;

    const uniformBytes = new ArrayBuffer(32);
    const u32 = new Uint32Array(uniformBytes, 0, 4);
    u32[0] = brickCount;
    u32[1] = startOp;
    u32[2] = endOp;
    u32[3] = 0;
    const f32 = new Float32Array(uniformBytes, 16, 4);
    f32[0] = origin[0];
    f32[1] = origin[1];
    f32[2] = origin[2];
    f32[3] = cellSize;

    const uniformBuf = device.createBuffer({
      size: 32,
      usage: USAGE.UNIFORM | USAGE.COPY_DST,
    });
    const primBuf = device.createBuffer({
      size: Math.max(16, prims.byteLength),
      usage: USAGE.STORAGE | USAGE.COPY_DST,
    });
    const coordsBuf = device.createBuffer({
      size: Math.max(16, brickCoords.byteLength),
      usage: USAGE.STORAGE | USAGE.COPY_DST,
    });
    const outBuf = device.createBuffer({
      size: Math.max(16, outByteLen),
      usage: USAGE.STORAGE | USAGE.COPY_SRC,
    });
    const readBuf = device.createBuffer({
      size: Math.max(16, outByteLen),
      usage: USAGE.MAP_READ | USAGE.COPY_DST,
    });

    device.queue.writeBuffer(uniformBuf, 0, new Uint8Array(uniformBytes));
    device.queue.writeBuffer(primBuf, 0, prims);
    device.queue.writeBuffer(coordsBuf, 0, brickCoords);

    const mod = device.createShaderModule({
      code: WGSL_SPARSE_SDF_BRICK_SHADER,
    });
    const pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: mod, entryPoint: 'main' },
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniformBuf } },
        { binding: 1, resource: { buffer: primBuf } },
        { binding: 2, resource: { buffer: coordsBuf } },
        { binding: 3, resource: { buffer: outBuf } },
      ],
    });

    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(totalSamples / 64));
    pass.end();
    enc.copyBufferToBuffer(outBuf, 0, readBuf, 0, outByteLen);
    device.queue.submit([enc.finish()]);

    await readBuf.mapAsync(0x0001);
    const result = new Float32Array(
      readBuf.getMappedRange().slice(0, outByteLen)
    );
    readBuf.unmap();

    uniformBuf.destroy();
    primBuf.destroy();
    coordsBuf.destroy();
    outBuf.destroy();
    readBuf.destroy();
    device.destroy();
    device = null;

    return deviceLost
      ? {
          values: null,
          fallbackReason:
            deviceLostMessage ||
            'WebGPU device lost during sparse SDF brick evaluation',
        }
      : { values: result };
  } catch (err) {
    try {
      device?.destroy();
    } catch {
      // intentional: best-effort WebGPU device destroy during fallback cleanup
    }
    const reason =
      err instanceof Error && err.message.trim().length > 0
        ? err.message.trim()
        : typeof err === 'string' && err.trim().length > 0
          ? err.trim()
          : 'WebGPU sparse SDF brick evaluation failed';
    return { values: null, fallbackReason: reason };
  }
}

interface SparseExtractedPatch {
  positions: Float32Array;
  normals: Float32Array;
  regions: Uint8Array;
  indices: Uint32Array;
  activeBricks: number;
  usedWebGpu: boolean;
  fallbackReason?: string;
  quadCount: number;
}

const CUBE_CORNERS: readonly [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];

const CUBE_EDGES: readonly [number, number][] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

/**
 * Evaluates a sparse 4x4x4 narrow-band brick grid (reaching effective 256^3-600^3 resolution)
 * via WebGPU WGSL Compute (or deterministic CPU Float32Array parity) and extracts a
 * feature-preserving Hermite Dual-Contouring / Surface-Nets mesh.
 */
async function extractSparseHermiteBrickSurface(options: {
  program: HeroSdfProgram;
  startOp: number;
  endOp: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  cellSize: number;
  preferCpu: boolean;
}): Promise<SparseExtractedPatch> {
  const {
    program,
    startOp,
    endOp,
    boundsMin,
    boundsMax,
    cellSize,
    preferCpu,
  } = options;
  const prims = program.primitives;
  const primAabbs = program.primitiveAabbs;
  const primInvDistScale = program.primitiveInvDistScale;

  const pad = cellSize * 3;
  const ox = boundsMin[0] - pad;
  const oy = boundsMin[1] - pad;
  const oz = boundsMin[2] - pad;

  const cellsX = Math.ceil((boundsMax[0] + pad - ox) / cellSize);
  const cellsY = Math.ceil((boundsMax[1] + pad - oy) / cellSize);
  const cellsZ = Math.ceil((boundsMax[2] + pad - oz) / cellSize);

  const bricksX = Math.ceil(cellsX / 4);
  const bricksY = Math.ceil(cellsY / 4);
  const bricksZ = Math.ceil(cellsZ / 4);

  // Coarse narrow-band occupancy pass: each 4x4x4 brick has half-diagonal sqrt(3)*(2*cellSize) = 3.464*cellSize
  const brickHalfWidth = cellSize * 2;
  const cullBand = cellSize * 4.4;
  const coarseThreshold = cullBand + brickHalfWidth * 0.45;
  const activeBrickCoordsList: number[] = [];
  const totalBricks = bricksX * bricksY * bricksZ;
  const brickLookup = new Int32Array(totalBricks).fill(-1);

  // Project each union primitive's inflated AABB into a per-brick bitmask so candidate brick centers
  // only evaluate primitives whose inflated AABBs overlap that brick.
  const invCell = 1 / cellSize;
  const fullRangeCount = endOp - startOp;
  const maskWords = Math.max(1, Math.ceil(fullRangeCount / 32));
  const coarseMasks = new Uint32Array(totalBricks * maskWords);

  for (let p = 0; p < fullRangeCount; p++) {
    const i = startOp + p;
    const base = i * PRIMITIVE_STRIDE;
    const op = prims[base]!;
    if (op === 2) continue; // Project subtractions in a second pass only onto union-occupied bricks
    const k = prims[base + 1]!;
    const margin = (coarseThreshold + k) * primInvDistScale[i]! + 1e-4;
    const ab = i * AABB_STRIDE;

    const minBx = Math.max(
      0,
      Math.floor(((primAabbs[ab]! - margin - ox) * invCell - 2) * 0.25)
    );
    const maxBx = Math.min(
      bricksX - 1,
      Math.ceil(((primAabbs[ab + 3]! + margin - ox) * invCell - 2) * 0.25)
    );
    const minBy = Math.max(
      0,
      Math.floor(((primAabbs[ab + 1]! - margin - oy) * invCell - 2) * 0.25)
    );
    const maxBy = Math.min(
      bricksY - 1,
      Math.ceil(((primAabbs[ab + 4]! + margin - oy) * invCell - 2) * 0.25)
    );
    const minBz = Math.max(
      0,
      Math.floor(((primAabbs[ab + 2]! - margin - oz) * invCell - 2) * 0.25)
    );
    const maxBz = Math.min(
      bricksZ - 1,
      Math.ceil(((primAabbs[ab + 5]! + margin - oz) * invCell - 2) * 0.25)
    );

    const wordIdx = p >>> 5;
    const bit = 1 << (p & 31);
    for (let bz = minBz; bz <= maxBz; bz++) {
      const zOff = bz * bricksY;
      for (let by = minBy; by <= maxBy; by++) {
        const rowOff = (zOff + by) * bricksX;
        for (let bx = minBx; bx <= maxBx; bx++) {
          coarseMasks[(rowOff + bx) * maskWords + wordIdx] |= bit;
        }
      }
    }
  }

  // Project subtraction ops with the same conservative margin only onto union-occupied bricks
  for (let p = 0; p < fullRangeCount; p++) {
    const i = startOp + p;
    const base = i * PRIMITIVE_STRIDE;
    const op = prims[base]!;
    if (op !== 2) continue;
    const k = prims[base + 1]!;
    const margin = (coarseThreshold + k) * primInvDistScale[i]! + 1e-4;
    const ab = i * AABB_STRIDE;

    const minBx = Math.max(
      0,
      Math.floor(((primAabbs[ab]! - margin - ox) * invCell - 2) * 0.25)
    );
    const maxBx = Math.min(
      bricksX - 1,
      Math.ceil(((primAabbs[ab + 3]! + margin - ox) * invCell - 2) * 0.25)
    );
    const minBy = Math.max(
      0,
      Math.floor(((primAabbs[ab + 1]! - margin - oy) * invCell - 2) * 0.25)
    );
    const maxBy = Math.min(
      bricksY - 1,
      Math.ceil(((primAabbs[ab + 4]! + margin - oy) * invCell - 2) * 0.25)
    );
    const minBz = Math.max(
      0,
      Math.floor(((primAabbs[ab + 2]! - margin - oz) * invCell - 2) * 0.25)
    );
    const maxBz = Math.min(
      bricksZ - 1,
      Math.ceil(((primAabbs[ab + 5]! + margin - oz) * invCell - 2) * 0.25)
    );

    const wordIdx = p >>> 5;
    const bit = 1 << (p & 31);
    for (let bz = minBz; bz <= maxBz; bz++) {
      const zOff = bz * bricksY;
      for (let by = minBy; by <= maxBy; by++) {
        const rowOff = (zOff + by) * bricksX;
        for (let bx = minBx; bx <= maxBx; bx++) {
          const maskBase = (rowOff + bx) * maskWords;
          let occupied = false;
          for (let w = 0; w < maskWords; w++) {
            if (coarseMasks[maskBase + w] !== 0) {
              occupied = true;
              break;
            }
          }
          if (occupied) {
            coarseMasks[maskBase + wordIdx] |= bit;
          }
        }
      }
    }
  }

  const activePrimBuf = new Uint16Array(fullRangeCount);

  for (let bz = 0; bz < bricksZ; bz++) {
    const cz = oz + (bz * 4 + 2) * cellSize;
    const zOff = bz * bricksY;
    for (let by = 0; by < bricksY; by++) {
      const cy = oy + (by * 4 + 2) * cellSize;
      const rowOff = (zOff + by) * bricksX;
      for (let bx = 0; bx < bricksX; bx++) {
        const key = rowOff + bx;
        const maskBase = key * maskWords;
        let activeCount = 0;
        for (let w = 0; w < maskWords; w++) {
          let word = coarseMasks[maskBase + w]! | 0;
          if (word === 0) continue;
          const wordBase = startOp + (w << 5);
          while (word !== 0) {
            const lsb = word & -word;
            const bitIdx = 31 - Math.clz32(lsb);
            activePrimBuf[activeCount++] = wordBase + bitIdx;
            word ^= lsb;
          }
        }
        if (activeCount === 0) continue;
        const cx = ox + (bx * 4 + 2) * cellSize;
        const centerEval = evaluateSdfDistanceFromList(
          cx,
          cy,
          cz,
          program,
          activePrimBuf,
          0,
          activeCount
        );
        if (Math.abs(centerEval) <= coarseThreshold) {
          const bId = activeBrickCoordsList.length / 3;
          brickLookup[key] = bId;
          activeBrickCoordsList.push(bx, by, bz);
        }
      }
    }
  }

  // Dilate 1-ring around surface-crossing bricks so cross-brick dual quads never miss an adjacent cell vertex
  const seedCount = activeBrickCoordsList.length / 3;
  for (let i = 0; i < seedCount; i++) {
    const bx = activeBrickCoordsList[i * 3]!;
    const by = activeBrickCoordsList[i * 3 + 1]!;
    const bz = activeBrickCoordsList[i * 3 + 2]!;
    for (let dz = -1; dz <= 1; dz++) {
      const nz = bz + dz;
      if (nz < 0 || nz >= bricksZ) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = by + dy;
        if (ny < 0 || ny >= bricksY) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = bx + dx;
          if (nx < 0 || nx >= bricksX) continue;
          const key = nx + bricksX * (ny + bricksY * nz);
          if (brickLookup[key] < 0) {
            const bId = activeBrickCoordsList.length / 3;
            brickLookup[key] = bId;
            activeBrickCoordsList.push(nx, ny, nz);
          }
        }
      }
    }
  }

  const brickCount = activeBrickCoordsList.length / 3;
  const brickCoords = new Uint32Array(activeBrickCoordsList);
  const eps = cellSize * 0.35;

  // Precompute conservative inflated AABBs for per-brick active primitive list construction
  const inflatedAabbs = new Float32Array(fullRangeCount * AABB_STRIDE);
  const brickQueryReach = cellSize * 1.4;
  for (let p = 0; p < fullRangeCount; p++) {
    const primIdx = startOp + p;
    const k = prims[primIdx * PRIMITIVE_STRIDE + 1]!;
    const margin =
      (k + eps + cellSize * 2) * primInvDistScale[primIdx]! + brickQueryReach;
    const ab = primIdx * AABB_STRIDE;
    const out = p * AABB_STRIDE;
    inflatedAabbs[out] = primAabbs[ab]! - margin;
    inflatedAabbs[out + 1] = primAabbs[ab + 1]! - margin;
    inflatedAabbs[out + 2] = primAabbs[ab + 2]! - margin;
    inflatedAabbs[out + 3] = primAabbs[ab + 3]! + margin;
    inflatedAabbs[out + 4] = primAabbs[ab + 4]! + margin;
    inflatedAabbs[out + 5] = primAabbs[ab + 5]! + margin;
  }

  // Build compact per-brick active primitive lists in flat typed arrays
  const brickPrimOffsets = new Int32Array(brickCount + 1);
  let primListCap = Math.max(1024, brickCount * 10);
  let brickPrimIndices = new Uint16Array(primListCap);
  let primListLen = 0;
  const brickSpan = cellSize * 4;

  for (let b = 0; b < brickCount; b++) {
    brickPrimOffsets[b] = primListLen;
    const bMinX = ox + brickCoords[b * 3]! * brickSpan;
    const bMinY = oy + brickCoords[b * 3 + 1]! * brickSpan;
    const bMinZ = oz + brickCoords[b * 3 + 2]! * brickSpan;
    const bMaxX = bMinX + brickSpan;
    const bMaxY = bMinY + brickSpan;
    const bMaxZ = bMinZ + brickSpan;

    for (let p = 0; p < fullRangeCount; p++) {
      const ia = p * AABB_STRIDE;
      if (
        bMaxX >= inflatedAabbs[ia]! &&
        bMinX <= inflatedAabbs[ia + 3]! &&
        bMaxY >= inflatedAabbs[ia + 1]! &&
        bMinY <= inflatedAabbs[ia + 4]! &&
        bMaxZ >= inflatedAabbs[ia + 2]! &&
        bMinZ <= inflatedAabbs[ia + 5]!
      ) {
        if (primListLen >= primListCap) {
          primListCap *= 2;
          const grown = new Uint16Array(primListCap);
          grown.set(brickPrimIndices);
          brickPrimIndices = grown;
        }
        brickPrimIndices[primListLen++] = startOp + p;
      }
    }
  }
  brickPrimOffsets[brickCount] = primListLen;

  let brickValues: Float32Array | null = null;
  let usedWebGpu = false;
  let fallbackReason: string | undefined;

  if (!preferCpu) {
    const gpuEval = await tryEvaluateBricksWebGpu(
      prims,
      startOp,
      endOp,
      [ox, oy, oz],
      cellSize,
      brickCoords,
      brickCount
    );
    brickValues = gpuEval.values;
    fallbackReason = gpuEval.fallbackReason;
    if (brickValues) {
      usedWebGpu = true;
    }
  }

  // Track bricks proven to have uniform sign across all 5x5x5 corners (0 = mixed/exact, 1 = all > 0, -1 = all < 0)
  const brickUniformSign = new Int8Array(brickCount);

  if (!brickValues) {
    brickValues = new Float32Array(brickCount * 125);
    const uniformBand = cellSize * 5.2;

    for (let b = 0; b < brickCount; b++) {
      const bx = brickCoords[b * 3]!;
      const by = brickCoords[b * 3 + 1]!;
      const bz = brickCoords[b * 3 + 2]!;
      const bx0 = bx * 4;
      const by0 = by * 4;
      const bz0 = bz * 4;
      const baseOut = b * 125;
      const listStart = brickPrimOffsets[b]!;
      const listEnd = brickPrimOffsets[b + 1]!;

      if (listStart === listEnd) {
        brickUniformSign[b] = 1;
        brickValues.fill(1e6, baseOut, baseOut + 125);
        continue;
      }

      // Fast-path: if brick center is strictly outside the uniform-sign band, all 125 corners share the same sign
      const centerD = evaluateSdfDistanceFromList(
        ox + (bx0 + 2) * cellSize,
        oy + (by0 + 2) * cellSize,
        oz + (bz0 + 2) * cellSize,
        program,
        brickPrimIndices,
        listStart,
        listEnd
      );
      if (centerD > uniformBand) {
        brickUniformSign[b] = 1;
        brickValues.fill(centerD, baseOut, baseOut + 125);
        continue;
      }
      if (centerD < -uniformBand) {
        brickUniformSign[b] = -1;
        brickValues.fill(centerD, baseOut, baseOut + 125);
        continue;
      }

      // Look up already-evaluated exact face-adjacent neighbor bricks once per brick for corner deduplication
      let nXm =
        bx > 0 ? brickLookup[bx - 1 + bricksX * (by + bricksY * bz)]! : -1;
      if (nXm >= b || (nXm >= 0 && brickUniformSign[nXm] !== 0)) nXm = -1;
      let nXp =
        bx + 1 < bricksX
          ? brickLookup[bx + 1 + bricksX * (by + bricksY * bz)]!
          : -1;
      if (nXp >= b || (nXp >= 0 && brickUniformSign[nXp] !== 0)) nXp = -1;
      let nYm =
        by > 0 ? brickLookup[bx + bricksX * (by - 1 + bricksY * bz)]! : -1;
      if (nYm >= b || (nYm >= 0 && brickUniformSign[nYm] !== 0)) nYm = -1;
      let nYp =
        by + 1 < bricksY
          ? brickLookup[bx + bricksX * (by + 1 + bricksY * bz)]!
          : -1;
      if (nYp >= b || (nYp >= 0 && brickUniformSign[nYp] !== 0)) nYp = -1;
      let nZm =
        bz > 0 ? brickLookup[bx + bricksX * (by + bricksY * (bz - 1))]! : -1;
      if (nZm >= b || (nZm >= 0 && brickUniformSign[nZm] !== 0)) nZm = -1;
      let nZp =
        bz + 1 < bricksZ
          ? brickLookup[bx + bricksX * (by + bricksY * (bz + 1))]!
          : -1;
      if (nZp >= b || (nZp >= 0 && brickUniformSign[nZp] !== 0)) nZp = -1;

      for (let lz = 0; lz < 5; lz++) {
        const pz = oz + (bz0 + lz) * cellSize;
        for (let ly = 0; ly < 5; ly++) {
          const py = oy + (by0 + ly) * cellSize;
          const rowOut = baseOut + 5 * (ly + 5 * lz);
          for (let lx = 0; lx < 5; lx++) {
            let cachedVal: number | undefined;
            if (lx === 0 && nXm >= 0) {
              cachedVal = brickValues[nXm * 125 + 4 + 5 * (ly + 5 * lz)];
            } else if (lx === 4 && nXp >= 0) {
              cachedVal = brickValues[nXp * 125 + 5 * (ly + 5 * lz)];
            } else if (ly === 0 && nYm >= 0) {
              cachedVal = brickValues[nYm * 125 + lx + 5 * (4 + 5 * lz)];
            } else if (ly === 4 && nYp >= 0) {
              cachedVal = brickValues[nYp * 125 + lx + 25 * lz];
            } else if (lz === 0 && nZm >= 0) {
              cachedVal = brickValues[nZm * 125 + lx + 5 * (ly + 20)];
            } else if (lz === 4 && nZp >= 0) {
              cachedVal = brickValues[nZp * 125 + lx + 5 * ly];
            }

            if (cachedVal !== undefined) {
              brickValues[rowOut + lx] = cachedVal;
            } else if (lx === 2 && ly === 2 && lz === 2) {
              brickValues[rowOut + lx] = centerD;
            } else {
              const px = ox + (bx0 + lx) * cellSize;
              brickValues[rowOut + lx] = evaluateSdfDistanceFromList(
                px,
                py,
                pz,
                program,
                brickPrimIndices,
                listStart,
                listEnd
              );
            }
          }
        }
      }
    }
  }

  // Dual vertex map: 64 cells per active brick
  const cellToVert = new Int32Array(brickCount * 64).fill(-1);
  const vertPos: number[] = [];
  const vertNormals: number[] = [];
  const vertRegions: number[] = [];
  const cornerVals = new Float32Array(8);
  const gradScratch = new Float32Array(3);
  const tetH = eps * 0.5773502691896257; // eps / sqrt(3) for 2nd-order 4-point tetrahedral gradient

  const sampleGradIntoScratch = (
    x: number,
    y: number,
    z: number,
    listStart: number,
    listEnd: number
  ): void => {
    const d1 = evaluateSdfDistanceFromList(
      x + tetH,
      y - tetH,
      z - tetH,
      program,
      brickPrimIndices,
      listStart,
      listEnd
    );
    const d2 = evaluateSdfDistanceFromList(
      x - tetH,
      y - tetH,
      z + tetH,
      program,
      brickPrimIndices,
      listStart,
      listEnd
    );
    const d3 = evaluateSdfDistanceFromList(
      x - tetH,
      y + tetH,
      z - tetH,
      program,
      brickPrimIndices,
      listStart,
      listEnd
    );
    const d4 = evaluateSdfDistanceFromList(
      x + tetH,
      y + tetH,
      z + tetH,
      program,
      brickPrimIndices,
      listStart,
      listEnd
    );
    const gx = d1 - d2 - d3 + d4;
    const gy = -d1 - d2 + d3 + d4;
    const gz = -d1 + d2 - d3 + d4;
    const len = Math.sqrt(gx * gx + gy * gy + gz * gz);
    if (len < 1e-8) {
      gradScratch[0] = 0;
      gradScratch[1] = 1;
      gradScratch[2] = 0;
    } else {
      const invLen = 1 / len;
      gradScratch[0] = gx * invLen;
      gradScratch[1] = gy * invLen;
      gradScratch[2] = gz * invLen;
    }
  };

  for (let b = 0; b < brickCount; b++) {
    if (brickUniformSign[b] !== 0) continue;
    const bx0 = brickCoords[b * 3]! * 4;
    const by0 = brickCoords[b * 3 + 1]! * 4;
    const bz0 = brickCoords[b * 3 + 2]! * 4;
    const valBase = b * 125;
    const listStart = brickPrimOffsets[b]!;
    const listEnd = brickPrimOffsets[b + 1]!;

    for (let cz = 0; cz < 4; cz++) {
      const z0Off = valBase + 25 * cz;
      const z1Off = z0Off + 25;
      for (let cy = 0; cy < 4; cy++) {
        const y0z0 = z0Off + 5 * cy;
        const y1z0 = y0z0 + 5;
        const y0z1 = z1Off + 5 * cy;
        const y1z1 = y0z1 + 5;
        for (let cx = 0; cx < 4; cx++) {
          const v0 = brickValues[y0z0 + cx]!;
          const v1 = brickValues[y0z0 + cx + 1]!;
          const v2 = brickValues[y1z0 + cx]!;
          const v3 = brickValues[y1z0 + cx + 1]!;
          const v4 = brickValues[y0z1 + cx]!;
          const v5 = brickValues[y0z1 + cx + 1]!;
          const v6 = brickValues[y1z1 + cx]!;
          const v7 = brickValues[y1z1 + cx + 1]!;
          const mask =
            (v0 < 0 ? 1 : 0) |
            (v1 < 0 ? 2 : 0) |
            (v2 < 0 ? 4 : 0) |
            (v3 < 0 ? 8 : 0) |
            (v4 < 0 ? 16 : 0) |
            (v5 < 0 ? 32 : 0) |
            (v6 < 0 ? 64 : 0) |
            (v7 < 0 ? 128 : 0);
          if (mask === 0 || mask === 255) continue;

          cornerVals[0] = v0;
          cornerVals[1] = v1;
          cornerVals[2] = v2;
          cornerVals[3] = v3;
          cornerVals[4] = v4;
          cornerVals[5] = v5;
          cornerVals[6] = v6;
          cornerVals[7] = v7;

          let sx = 0;
          let sy = 0;
          let sz = 0;
          let hits = 0;
          for (let e = 0; e < 12; e++) {
            const [c0, c1] = CUBE_EDGES[e]!;
            const v0 = cornerVals[c0]!;
            const v1 = cornerVals[c1]!;
            if ((v0 < 0) === (v1 < 0)) continue;
            const t = clamp(v0 / (v0 - v1), 0, 1);
            const p0 = CUBE_CORNERS[c0]!;
            const p1 = CUBE_CORNERS[c1]!;
            sx += p0[0] + (p1[0] - p0[0]) * t;
            sy += p0[1] + (p1[1] - p0[1]) * t;
            sz += p0[2] + (p1[2] - p0[2]) * t;
            hits++;
          }
          if (hits === 0) continue;

          let px = ox + (bx0 + cx + sx / hits) * cellSize;
          let py = oy + (by0 + cy + sy / hits) * cellSize;
          let pz = oz + (bz0 + cz + sz / hits) * cellSize;

          // Feature-Preserving Hermite Projection onto exact SDF zero-isosurface
          for (let step = 0; step < 2; step++) {
            const dist = evaluateSdfDistanceFromList(
              px,
              py,
              pz,
              program,
              brickPrimIndices,
              listStart,
              listEnd
            );
            sampleGradIntoScratch(px, py, pz, listStart, listEnd);
            const delta = clamp(dist, -cellSize * 0.48, cellSize * 0.48);
            px -= gradScratch[0]! * delta;
            py -= gradScratch[1]! * delta;
            pz -= gradScratch[2]! * delta;
          }

          const finalRegion = evaluateSdfRegionFromList(
            px,
            py,
            pz,
            program,
            brickPrimIndices,
            listStart,
            listEnd
          );
          const vid = vertPos.length / 3;
          cellToVert[b * 64 + cx + 4 * (cy + 4 * cz)] = vid;
          vertPos.push(px, py, pz);
          vertNormals.push(gradScratch[0]!, gradScratch[1]!, gradScratch[2]!);
          vertRegions.push(finalRegion);
        }
      }
    }
  }

  const lookupCellVert = (gx: number, gy: number, gz: number): number => {
    if (gx < 0 || gy < 0 || gz < 0) return -1;
    const bx = gx >> 2;
    const by = gy >> 2;
    const bz = gz >> 2;
    if (bx >= bricksX || by >= bricksY || bz >= bricksZ) return -1;
    const bId = brickLookup[bx + bricksX * (by + bricksY * bz)]!;
    if (bId < 0) return -1;
    return cellToVert[bId * 64 + (gx & 3) + 4 * ((gy & 3) + 4 * (gz & 3))]!;
  };

  const lookupSample = (
    bId: number,
    lx: number,
    ly: number,
    lz: number
  ): number => brickValues![bId * 125 + lx + 5 * (ly + 5 * lz)]!;

  const indicesList: number[] = [];
  let quadCount = 0;

  const pushQuad = (
    a: number,
    b: number,
    c: number,
    d: number,
    flip: boolean
  ) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    quadCount++;
    // Shortest diagonal split for crisp curvature-aligned quad-dominant triangulation
    const dAC =
      (vertPos[a * 3]! - vertPos[c * 3]!) ** 2 +
      (vertPos[a * 3 + 1]! - vertPos[c * 3 + 1]!) ** 2 +
      (vertPos[a * 3 + 2]! - vertPos[c * 3 + 2]!) ** 2;
    const dBD =
      (vertPos[b * 3]! - vertPos[d * 3]!) ** 2 +
      (vertPos[b * 3 + 1]! - vertPos[d * 3 + 1]!) ** 2 +
      (vertPos[b * 3 + 2]! - vertPos[d * 3 + 2]!) ** 2;

    if (dAC <= dBD) {
      if (flip) {
        indicesList.push(a, c, b, a, d, c);
      } else {
        indicesList.push(a, b, c, a, c, d);
      }
    } else {
      if (flip) {
        indicesList.push(b, d, c, b, a, d);
      } else {
        indicesList.push(b, c, d, b, d, a);
      }
    }
  };

  for (let b = 0; b < brickCount; b++) {
    if (brickUniformSign[b] !== 0) continue;
    const bx0 = brickCoords[b * 3]! * 4;
    const by0 = brickCoords[b * 3 + 1]! * 4;
    const bz0 = brickCoords[b * 3 + 2]! * 4;

    for (let lz = 0; lz < 4; lz++) {
      const gz = bz0 + lz;
      if (gz < 1) continue;
      for (let ly = 0; ly < 4; ly++) {
        const gy = by0 + ly;
        if (gy < 1) continue;
        for (let lx = 0; lx < 4; lx++) {
          const gx = bx0 + lx;
          if (gx < 1) continue;

          const v0 = lookupSample(b, lx, ly, lz);

          // +X edge
          const vx1 = lookupSample(b, lx + 1, ly, lz);
          if ((v0 < 0) !== (vx1 < 0)) {
            pushQuad(
              lookupCellVert(gx, gy - 1, gz - 1),
              lookupCellVert(gx, gy, gz - 1),
              lookupCellVert(gx, gy, gz),
              lookupCellVert(gx, gy - 1, gz),
              v0 < 0
            );
          }

          // +Y edge
          const vy1 = lookupSample(b, lx, ly + 1, lz);
          if ((v0 < 0) !== (vy1 < 0)) {
            pushQuad(
              lookupCellVert(gx - 1, gy, gz - 1),
              lookupCellVert(gx - 1, gy, gz),
              lookupCellVert(gx, gy, gz),
              lookupCellVert(gx, gy, gz - 1),
              v0 < 0
            );
          }

          // +Z edge
          const vz1 = lookupSample(b, lx, ly, lz + 1);
          if ((v0 < 0) !== (vz1 < 0)) {
            pushQuad(
              lookupCellVert(gx - 1, gy - 1, gz),
              lookupCellVert(gx, gy - 1, gz),
              lookupCellVert(gx, gy, gz),
              lookupCellVert(gx - 1, gy, gz),
              v0 < 0
            );
          }
        }
      }
    }
  }

  const positions = new Float32Array(vertPos);
  const indices = new Uint32Array(indicesList);
  const vCount = positions.length / 3;
  const normals = new Float32Array(vertNormals);

  // Feature-preserving tangential quad relaxation (slides vertices ONLY along tangent plane so creases stay sharp!)
  if (vCount > 0 && indices.length > 0) {
    const accum = new Float32Array(positions.length);
    const deg = new Uint32Array(vCount);
    for (let pass = 0; pass < 2; pass++) {
      accum.fill(0);
      deg.fill(0);
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i]!;
        const b = indices[i + 1]!;
        const c = indices[i + 2]!;
        const a3 = a * 3;
        const b3 = b * 3;
        const c3 = c * 3;
        accum[a3] += positions[b3]!;
        accum[a3 + 1] += positions[b3 + 1]!;
        accum[a3 + 2] += positions[b3 + 2]!;
        deg[a]++;
        accum[b3] += positions[c3]!;
        accum[b3 + 1] += positions[c3 + 1]!;
        accum[b3 + 2] += positions[c3 + 2]!;
        deg[b]++;
        accum[c3] += positions[a3]!;
        accum[c3 + 1] += positions[a3 + 1]!;
        accum[c3 + 2] += positions[a3 + 2]!;
        deg[c]++;
      }
      for (let i = 0; i < vCount; i++) {
        if (deg[i] === 0) continue;
        const inv = 1 / deg[i]!;
        const dx = accum[i * 3]! * inv - positions[i * 3]!;
        const dy = accum[i * 3 + 1]! * inv - positions[i * 3 + 1]!;
        const dz = accum[i * 3 + 2]! * inv - positions[i * 3 + 2]!;
        const nx = normals[i * 3]!;
        const ny = normals[i * 3 + 1]!;
        const nz = normals[i * 3 + 2]!;
        const normalComp = dx * nx + dy * ny + dz * nz;
        // Move tangentially by 0.34, keep normal height intact
        positions[i * 3] += (dx - nx * normalComp) * 0.34;
        positions[i * 3 + 1] += (dy - ny * normalComp) * 0.34;
        positions[i * 3 + 2] += (dz - nz * normalComp) * 0.34;
      }
    }
  }

  // Ensure outward triangle winding matches analytical SDF gradient normals
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i]! * 3;
    const i1 = indices[i + 1]! * 3;
    const i2 = indices[i + 2]! * 3;
    const e1x = positions[i1]! - positions[i0]!;
    const e1y = positions[i1 + 1]! - positions[i0 + 1]!;
    const e1z = positions[i1 + 2]! - positions[i0 + 2]!;
    const e2x = positions[i2]! - positions[i0]!;
    const e2y = positions[i2 + 1]! - positions[i0 + 1]!;
    const e2z = positions[i2 + 2]! - positions[i0 + 2]!;
    const fnx = e1y * e2z - e1z * e2y;
    const fny = e1z * e2x - e1x * e2z;
    const fnz = e1x * e2y - e1y * e2x;
    const anx = normals[i0]! + normals[i1]! + normals[i2]!;
    const any = normals[i0 + 1]! + normals[i1 + 1]! + normals[i2 + 1]!;
    const anz = normals[i0 + 2]! + normals[i1 + 2]! + normals[i2 + 2]!;
    if (fnx * anx + fny * any + fnz * anz < 0) {
      const tmp = indices[i + 1]!;
      indices[i + 1] = indices[i + 2]!;
      indices[i + 2] = tmp;
    }
  }

  return {
    positions,
    normals,
    regions: new Uint8Array(vertRegions),
    indices,
    activeBricks: brickCount,
    usedWebGpu,
    ...(fallbackReason ? { fallbackReason } : {}),
    quadCount,
  };
}

/**
 * Generates woven 3-plait twin front braids, layered back hair volume, and filigree royal elven circlet
 * as dedicated quad-dominant meshes so braids swing cleanly over the bodice on secondary bone chains.
 */
function buildHairAndCircletGeometry(params: CharacterSculptParams): {
  positions: number[];
  regions: number[];
  indices: number[];
  quadCount: number;
} {
  const scale = clamp(params.heightM / 1.74, 0.82, 1.25);
  const positions: number[] = [];
  const regions: number[] = [];
  const indices: number[] = [];
  let quadCount = 0;

  const appendTube = (
    curve: Array<[number, number, number, number, number]>, // x, y, z, rx, rz
    radialSegs: number,
    region: AnatomicalRegionId
  ) => {
    const baseVert = positions.length / 3;
    const rings = curve.length;

    for (let i = 0; i < rings; i++) {
      const [cx, cy, cz, rx, rz] = curve[i]!;
      const prev = curve[Math.max(0, i - 1)]!;
      const next = curve[Math.min(rings - 1, i + 1)]!;
      let tx = next[0] - prev[0];
      let ty = next[1] - prev[1];
      let tz = next[2] - prev[2];
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen;
      ty /= tLen;
      tz /= tLen;

      // Orthonormal ring frame
      const upRef: [number, number, number] =
        Math.abs(ty) > 0.9 ? [0, 0, 1] : [0, 1, 0];
      let bx = ty * upRef[2] - tz * upRef[1];
      let by = tz * upRef[0] - tx * upRef[2];
      let bz = tx * upRef[1] - ty * upRef[0];
      const bLen = Math.hypot(bx, by, bz) || 1;
      bx /= bLen;
      by /= bLen;
      bz /= bLen;

      const nx = by * tz - bz * ty;
      const ny = bz * tx - bx * tz;
      const nz = bx * ty - by * tx;

      for (let j = 0; j < radialSegs; j++) {
        const theta = (j / radialSegs) * Math.PI * 2;
        const c = Math.cos(theta) * rx;
        const s = Math.sin(theta) * rz;
        positions.push(
          (cx + bx * c + nx * s) * scale,
          (cy + by * c + ny * s) * scale,
          (cz + bz * c + nz * s) * scale
        );
        regions.push(region);
      }
    }

    for (let i = 0; i < rings - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const nj = (j + 1) % radialSegs;
        const a = baseVert + i * radialSegs + j;
        const b = baseVert + (i + 1) * radialSegs + j;
        const c = baseVert + (i + 1) * radialSegs + nj;
        const d = baseVert + i * radialSegs + nj;
        indices.push(a, b, c, a, c, d);
        quadCount++;
      }
    }

    // Tip & root caps
    const rootCenter = positions.length / 3;
    positions.push(
      curve[0]![0] * scale,
      curve[0]![1] * scale,
      curve[0]![2] * scale
    );
    regions.push(region);
    for (let j = 0; j < radialSegs; j++) {
      const nj = (j + 1) % radialSegs;
      indices.push(rootCenter, baseVert + nj, baseVert + j);
    }

    const tipCenter = positions.length / 3;
    const last = curve[rings - 1]!;
    positions.push(last[0] * scale, last[1] * scale, last[2] * scale);
    regions.push(region);
    const lastRing = baseVert + (rings - 1) * radialSegs;
    for (let j = 0; j < radialSegs; j++) {
      const nj = (j + 1) % radialSegs;
      indices.push(tipCenter, lastRing + j, lastRing + nj);
    }
  };

  // 1. Twin Front 3-Plait Woven Braids draping from temples over clavicles down the chest
  if (params.twinFrontBraids) {
    const braidLen = clamp(params.braidLengthM, 0.3, 0.85);
    const steps = 42;
    for (const side of [-1, 1] as const) {
      const reg =
        side < 0 ? AnatomicalRegion.LeftBraid : AnatomicalRegion.RightBraid;
      // Note: In character space facing +Z, character's Left is +X, character's Right is -X
      const charReg =
        side > 0 ? AnatomicalRegion.LeftBraid : AnatomicalRegion.RightBraid;

      for (let plait = 0; plait < 3; plait++) {
        const phase = (plait / 3) * Math.PI * 2;
        const curve: Array<[number, number, number, number, number]> = [];
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          // Path from temple (x = ±0.074, y = 1.615, z = 0.015) forward over shoulder/clavicle (y=1.40, z=0.095) down front bodice
          const baseY = 1.615 - t * braidLen;
          const shoulderBell = Math.exp(-((t - 0.32) ** 2) / 0.035);
          const chestBell = Math.exp(-((t - 0.62) ** 2) / 0.07);
          const baseX = side * (0.076 + 0.022 * shoulderBell - 0.008 * t);
          const baseZ = 0.014 + 0.092 * shoulderBell + 0.118 * chestBell + 0.055 * t;

          const taper = lerp(1.0, 0.38, Math.pow(t, 1.25));
          // True 3-strand Lissajous braid weave
          const weaveFreq = t * Math.PI * 15;
          const wx = Math.sin(weaveFreq + phase) * 0.0115 * taper;
          const wz = Math.cos(weaveFreq * 2 + phase * 2) * 0.0065 * taper;
          const r = 0.0108 * taper;
          curve.push([baseX + wx, baseY, baseZ + wz, r, r * 0.86]);
        }
        appendTube(curve, 10, reg === charReg ? charReg : charReg);
      }
    }
  }

  // 2. Crown Scalp Cap + Layered Back Hair Ribbons
  const backLen = clamp(params.backHairLengthM, 0.35, 1.0);
  const ribbonCount = 9;
  for (let rIdx = 0; rIdx < ribbonCount; rIdx++) {
    const u = rIdx / (ribbonCount - 1) - 0.5; // -0.5 .. 0.5 across back of cranium
    const angle = Math.PI + u * 1.45;
    const steps = 26;
    const curve: Array<[number, number, number, number, number]> = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const y = 1.675 - t * backLen;
      const headClear = t < 0.25 ? Math.sin((t / 0.25) * (Math.PI * 0.5)) : 1;
      const rad = lerp(0.082, 0.125 + Math.abs(u) * 0.04, headClear);
      const x = Math.sin(angle) * rad * lerp(0.85, 1.15, t);
      const z = Math.cos(angle) * rad - t * 0.055 + Math.sin(t * 9 + rIdx) * 0.006;
      const width = lerp(0.024, 0.012, t);
      const thick = lerp(0.011, 0.006, t);
      curve.push([x, y, z, width, thick]);
    }
    appendTube(curve, 8, AnatomicalRegion.BackHair);
  }

  // Parted front hairline framing waves (sweeping from center crown part to temples)
  for (const side of [-1, 1] as const) {
    const curve: Array<[number, number, number, number, number]> = [];
    for (let s = 0; s <= 16; s++) {
      const t = s / 16;
      const x = side * lerp(0.004, 0.078, Math.pow(t, 0.85));
      const y = lerp(1.695, 1.608, t * t);
      const z = lerp(0.068, 0.014, t);
      curve.push([x, y, z, lerp(0.018, 0.015, t), 0.012]);
    }
    appendTube(curve, 8, AnatomicalRegion.BackHair);
  }

  // 3. Royal Elven Filigree Circlet resting across brow & temples
  if (params.crownCirclet) {
    const circSegs = 36;
    const curve: Array<[number, number, number, number, number]> = [];
    for (let s = 0; s <= circSegs; s++) {
      const theta = (s / circSegs) * Math.PI * 2;
      const frontDip = Math.cos(theta) > 0 ? -0.012 * Math.pow(Math.cos(theta), 2) : 0;
      const spire =
        Math.cos(theta) > 0.88
          ? 0.022 * Math.pow((Math.cos(theta) - 0.88) / 0.12, 1.5)
          : 0;
      const x = Math.sin(theta) * 0.083;
      const z = Math.cos(theta) * 0.097 - 0.011;
      const y = 1.652 + frontDip + spire;
      curve.push([x, y, z, 0.0042, 0.0042]);
    }
    appendTube(curve, 8, AnatomicalRegion.RoyalCirclet);
  }

  return { positions, regions, indices, quadCount };
}

/**
 * Computes smooth area-weighted unit vertex normals and ensures ZERO NaN or zero-length vectors
 * for 100% glTF-Validator compliance.
 */
export function computeValidatedUnitNormals(
  positions: Float32Array,
  indices: Uint32Array
): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i]! * 3;
    const i1 = indices[i + 1]! * 3;
    const i2 = indices[i + 2]! * 3;

    const e1x = positions[i1]! - positions[i0]!;
    const e1y = positions[i1 + 1]! - positions[i0 + 1]!;
    const e1z = positions[i1 + 2]! - positions[i0 + 2]!;

    const e2x = positions[i2]! - positions[i0]!;
    const e2y = positions[i2 + 1]! - positions[i0 + 1]!;
    const e2z = positions[i2 + 2]! - positions[i0 + 2]!;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    normals[i0] += nx;
    normals[i0 + 1] += ny;
    normals[i0 + 2] += nz;
    normals[i1] += nx;
    normals[i1 + 1] += ny;
    normals[i1 + 2] += nz;
    normals[i2] += nx;
    normals[i2 + 1] += ny;
    normals[i2 + 2] += nz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
    if (l > 1e-9 && Number.isFinite(l)) {
      const inv = 1 / l;
      normals[i] = normals[i]! * inv;
      normals[i + 1] = normals[i + 1]! * inv;
      normals[i + 2] = normals[i + 2]! * inv;
      // Second pass float32 re-normalization
      const l2 = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
      if (l2 > 0) {
        normals[i] /= l2;
        normals[i + 1] /= l2;
        normals[i + 2] /= l2;
      }
    } else {
      normals[i] = 0;
      normals[i + 1] = 1;
      normals[i + 2] = 0;
    }
  }
  return normals;
}

/**
 * Curvature-aware quad-dominant remeshing & decimation/subdivision targeting `targetTriangles`
 * (default 60,000, preserving 100% of facial features, fingers, and braid topology while tuning
 * lower-curvature gown/torso density and removing degenerate triangles).
 */
function remeshAndDecimateToBudget(
  rawPositions: Float32Array,
  rawRegions: Uint8Array,
  rawIndices: Uint32Array,
  targetTriangles: number,
  heightScale: number
): {
  positions: Float32Array;
  regions: Uint8Array;
  indices: Uint32Array;
} {
  let pos = rawPositions;
  let reg = rawRegions;
  let idx = rawIndices;

  const currentTris = idx.length / 3;

  const stageBudgetCeiling = Math.min(targetTriangles * 1.06, 80000);

  // Case A: Raw triangles exceed target budget -> tiered progressive spatial vertex clustering
  // Tier 3 (EyeBall, Lips) always locked; Tier 2 (front FaceSkin, ear tips, fingertips) fine-clustered only in Stage 3;
  // Tier 1 (back cranium, neck, circlet, hair/braids, wrists) medium-clustered in Stage 2+;
  // Tier 0 (SilkGown, GownGoldTrim, remaining BodySkin) base-clustered in Stage 1+.
  if (currentTris > stageBudgetCeiling) {
    let clusterableVerts = 0;
    const vCount = pos.length / 3;
    const vertexTier = new Uint8Array(vCount);
    const frontFaceZ = 0.03 * heightScale;
    const earTipX = 0.072 * heightScale;
    const fingerTipX = 0.44 * heightScale;
    const wristX = 0.41 * heightScale;
    const neckY = 1.44 * heightScale;

    for (let v = 0; v < vCount; v++) {
      const r = reg[v]!;
      const x = pos[v * 3]!;
      const y = pos[v * 3 + 1]!;
      const z = pos[v * 3 + 2]!;
      const absX = Math.abs(x);

      if (r === AnatomicalRegion.EyeBall || r === AnatomicalRegion.Lips) {
        // Tier 3 (always locked): preserves eyeSocketDepthM and lipCreaseDepthM
        vertexTier[v] = 3;
      } else if (
        (r === AnatomicalRegion.FaceSkin &&
          (z > frontFaceZ || absX > earTipX)) ||
        (r === AnatomicalRegion.BodySkin && absX > fingerTipX)
      ) {
        // Tier 2 (fine clustering only): front FaceSkin, ear tips, fingertips
        vertexTier[v] = 2;
        clusterableVerts++;
      } else if (
        r === AnatomicalRegion.FaceSkin ||
        r === AnatomicalRegion.RoyalCirclet ||
        r === AnatomicalRegion.BackHair ||
        r === AnatomicalRegion.LeftBraid ||
        r === AnatomicalRegion.RightBraid ||
        (r === AnatomicalRegion.BodySkin && absX > wristX) ||
        y > neckY
      ) {
        // Tier 1 (medium clustering): back cranium, neck, circlet, hair/braids, wrists
        vertexTier[v] = 1;
        clusterableVerts++;
      } else {
        // Tier 0 (base clustering): SilkGown, GownGoldTrim, remaining BodySkin
        vertexTier[v] = 0;
        clusterableVerts++;
      }
    }

    if (clusterableVerts > 1000) {
      const remap = new Int32Array(vCount);
      let tableCap = 16;
      const minTableCap = clusterableVerts * 2;
      while (tableCap < minTableCap) {
        tableCap *= 2;
      }
      const tableMask = tableCap - 1;
      const hashKeys = new Float64Array(tableCap);
      const hashVals = new Int32Array(tableCap);
      const hashStamps = new Uint32Array(tableCap);
      let hashStamp = 0;

      const runClusterTrial = (
        tier0CellH: number,
        tier1CellH: number,
        tier2CellH: number,
        materialize: boolean
      ): {
        triCount: number;
        outPos?: Float32Array;
        outReg?: Uint8Array;
        outIdx?: Uint32Array;
      } => {
        hashStamp = (hashStamp + 1) >>> 0;
        if (hashStamp === 0) {
          hashStamps.fill(0);
          hashStamp = 1;
        }

        const invH0 = tier0CellH > 0 ? 1 / tier0CellH : 0;
        const invH1 = tier1CellH > 0 ? 1 / tier1CellH : 0;
        const invH2 = tier2CellH > 0 ? 1 / tier2CellH : 0;

        if (!materialize) {
          let nextId = 0;
          for (let v = 0; v < vCount; v++) {
            const tier = vertexTier[v]!;
            const invH =
              tier === 0 ? invH0 : tier === 1 ? invH1 : tier === 2 ? invH2 : 0;

            if (invH === 0) {
              remap[v] = nextId++;
            } else {
              const r = reg[v]!;
              const qx = Math.round(pos[v * 3]! * invH) + 2048;
              const qy = Math.round(pos[v * 3 + 1]! * invH) + 2048;
              const qz = Math.round(pos[v * 3 + 2]! * invH) + 2048;
              const key =
                (((r * 4 + tier) * 4096 + qx) * 4096 + qy) * 4096 + qz;
              let h =
                Math.imul(qx, 0x9e3779b1) ^
                Math.imul(qy, 0x85ebca77) ^
                Math.imul(qz, 0xc2b2ae3d) ^
                Math.imul((r << 2) | tier, 0x27d4eb2f);
              h ^= h >>> 16;
              let slot = h & tableMask;
              let nid = -1;
              while (hashStamps[slot] === hashStamp) {
                if (hashKeys[slot] === key) {
                  nid = hashVals[slot]!;
                  break;
                }
                slot = (slot + 1) & tableMask;
              }
              if (nid < 0) {
                nid = nextId++;
                hashStamps[slot] = hashStamp;
                hashKeys[slot] = key;
                hashVals[slot] = nid;
              }
              remap[v] = nid;
            }
          }

          let validTris = 0;
          for (let t = 0; t < idx.length; t += 3) {
            const a = remap[idx[t]!]!;
            const b = remap[idx[t + 1]!]!;
            const c = remap[idx[t + 2]!]!;
            if (a === b || b === c || a === c) continue;
            validTris++;
          }
          return { triCount: validTris };
        }

        const sumX: number[] = [];
        const sumY: number[] = [];
        const sumZ: number[] = [];
        const counts: number[] = [];
        const newRegs: number[] = [];

        for (let v = 0; v < vCount; v++) {
          const px = pos[v * 3]!;
          const py = pos[v * 3 + 1]!;
          const pz = pos[v * 3 + 2]!;
          const r = reg[v]!;
          const tier = vertexTier[v]!;
          const invH =
            tier === 0 ? invH0 : tier === 1 ? invH1 : tier === 2 ? invH2 : 0;

          if (invH === 0) {
            const nid = counts.length;
            remap[v] = nid;
            sumX.push(px);
            sumY.push(py);
            sumZ.push(pz);
            counts.push(1);
            newRegs.push(r);
          } else {
            const qx = Math.round(px * invH) + 2048;
            const qy = Math.round(py * invH) + 2048;
            const qz = Math.round(pz * invH) + 2048;
            const key =
              (((r * 4 + tier) * 4096 + qx) * 4096 + qy) * 4096 + qz;
            let h =
              Math.imul(qx, 0x9e3779b1) ^
              Math.imul(qy, 0x85ebca77) ^
              Math.imul(qz, 0xc2b2ae3d) ^
              Math.imul((r << 2) | tier, 0x27d4eb2f);
            h ^= h >>> 16;
            let slot = h & tableMask;
            let nid = -1;
            while (hashStamps[slot] === hashStamp) {
              if (hashKeys[slot] === key) {
                nid = hashVals[slot]!;
                break;
              }
              slot = (slot + 1) & tableMask;
            }
            if (nid < 0) {
              nid = counts.length;
              hashStamps[slot] = hashStamp;
              hashKeys[slot] = key;
              hashVals[slot] = nid;
              sumX.push(px);
              sumY.push(py);
              sumZ.push(pz);
              counts.push(1);
              newRegs.push(r);
            } else {
              sumX[nid] += px;
              sumY[nid] += py;
              sumZ[nid] += pz;
              counts[nid]++;
            }
            remap[v] = nid;
          }
        }

        let validTris = 0;
        const keptIdx: number[] = [];
        for (let t = 0; t < idx.length; t += 3) {
          const a = remap[idx[t]!]!;
          const b = remap[idx[t + 1]!]!;
          const c = remap[idx[t + 2]!]!;
          if (a === b || b === c || a === c) continue;
          validTris++;
          keptIdx.push(a, b, c);
        }

        const nVerts = counts.length;
        const outPos = new Float32Array(nVerts * 3);
        for (let i = 0; i < nVerts; i++) {
          const inv = 1 / counts[i]!;
          outPos[i * 3] = sumX[i]! * inv;
          outPos[i * 3 + 1] = sumY[i]! * inv;
          outPos[i * 3 + 2] = sumZ[i]! * inv;
        }
        return {
          triCount: validTris,
          outPos,
          outReg: new Uint8Array(newRegs),
          outIdx: new Uint32Array(keptIdx),
        };
      };

      const cellSizesForStage = (
        stage: 1 | 2 | 3,
        cellH: number
      ): [number, number, number] => {
        if (stage === 1) return [cellH, 0, 0];
        if (stage === 2) return [cellH, cellH * 0.55, 0];
        return [
          cellH,
          cellH * 0.55,
          Math.min(cellH * 0.25, 0.004 * heightScale),
        ];
      };

      const searchStage = (
        stage: 1 | 2 | 3
      ): {
        cellH: number;
        triCount: number;
      } => {
        let lo = 0.0045 * heightScale;
        let hi = 0.048 * heightScale;

        // Fast-check maximum coarseness before spending binary search iterations
        const [hiT0, hiT1, hiT2] = cellSizesForStage(stage, hi);
        const hiTrial = runClusterTrial(hiT0, hiT1, hiT2, false);
        if (hiTrial.triCount > stageBudgetCeiling) {
          return { cellH: hi, triCount: hiTrial.triCount };
        }

        let bestH = hi;
        let bestTriCount = hiTrial.triCount;
        let bestInEnvelopeH: number | null =
          hiTrial.triCount >= 40000 && hiTrial.triCount <= 80000 ? hi : null;
        let bestInEnvelopeTriCount = hiTrial.triCount;
        let bestInEnvelopeDiff =
          bestInEnvelopeH !== null
            ? Math.abs(hiTrial.triCount - targetTriangles)
            : Infinity;

        for (let iter = 0; iter < 8; iter++) {
          const mid = (lo + hi) * 0.5;
          const [t0, t1, t2] = cellSizesForStage(stage, mid);
          const trial = runClusterTrial(t0, t1, t2, false);
          bestH = mid;
          bestTriCount = trial.triCount;
          const inEnvelope = trial.triCount >= 40000 && trial.triCount <= 80000;
          if (inEnvelope) {
            const diff = Math.abs(trial.triCount - targetTriangles);
            if (diff < bestInEnvelopeDiff) {
              bestInEnvelopeDiff = diff;
              bestInEnvelopeH = mid;
              bestInEnvelopeTriCount = trial.triCount;
            }
          }
          if (
            inEnvelope &&
            Math.abs(trial.triCount - targetTriangles) <= targetTriangles * 0.04
          ) {
            break;
          }
          if (trial.triCount > targetTriangles || trial.triCount > 80000) {
            lo = mid;
          } else {
            hi = mid;
          }
        }

        return bestInEnvelopeH !== null
          ? { cellH: bestInEnvelopeH, triCount: bestInEnvelopeTriCount }
          : { cellH: bestH, triCount: bestTriCount };
      };

      // Progressive stages: Stage 1 (Tier 0) -> Stage 2 (Tier 0+1) -> Stage 3 (Tier 0+1+2)
      let chosenStage: 1 | 2 | 3 = 1;
      let chosen = searchStage(1);
      if (chosen.triCount > stageBudgetCeiling) {
        chosenStage = 2;
        chosen = searchStage(2);
      }
      if (chosen.triCount > stageBudgetCeiling) {
        chosenStage = 3;
        chosen = searchStage(3);
      }

      const [finalT0, finalT1, finalT2] = cellSizesForStage(
        chosenStage,
        chosen.cellH
      );
      const built = runClusterTrial(finalT0, finalT1, finalT2, true);
      if (built.outPos && built.outReg && built.outIdx) {
        pos = built.outPos;
        reg = built.outReg;
        idx = built.outIdx;
      }
    }
  } else if (currentTris < targetTriangles * 0.82) {
    // Case B: Subdivide highest-priority triangles (face first, then gown folds) by longest-edge midpoint splits
    // while maintaining manifold edge conformity via shared edge-midpoint dictionary!
    while (idx.length / 3 < targetTriangles * 0.9) {
      const curTris = idx.length / 3;
      const neededNewTris = Math.min(
        curTris * 2,
        Math.ceil((targetTriangles - curTris) / 2)
      );
      if (neededNewTris <= 0) break;

      // Mark edges to split on priority triangles
      const edgeMidMap = new Map<string, number>();
      const nextPos = Array.from(pos);
      const nextReg = Array.from(reg);

      const edgeKey = (u: number, v: number) =>
        u < v ? `${u}_${v}` : `${v}_${u}`;

      const getOrCreateMid = (u: number, v: number): number => {
        const k = edgeKey(u, v);
        const existing = edgeMidMap.get(k);
        if (existing !== undefined) return existing;
        const nid = nextReg.length;
        nextPos.push(
          (pos[u * 3]! + pos[v * 3]!) * 0.5,
          (pos[u * 3 + 1]! + pos[v * 3 + 1]!) * 0.5,
          (pos[u * 3 + 2]! + pos[v * 3 + 2]!) * 0.5
        );
        nextReg.push(reg[u]!);
        edgeMidMap.set(k, nid);
        return nid;
      };

      // Select triangles in priority order (Face/Lips/Eyes -> Hands -> Gown)
      let splitsScheduled = 0;
      for (let pass = 0; pass < 2 && splitsScheduled < neededNewTris; pass++) {
        for (
          let t = 0;
          t < idx.length && splitsScheduled < neededNewTris;
          t += 3
        ) {
          const a = idx[t]!;
          const b = idx[t + 1]!;
          const c = idx[t + 2]!;
          const r = reg[a]!;
          const isFace =
            r === AnatomicalRegion.FaceSkin ||
            r === AnatomicalRegion.Lips ||
            r === AnatomicalRegion.EyeBall;
          if (pass === 0 && !isFace) continue;
          if (pass === 1 && isFace) continue;

          getOrCreateMid(a, b);
          getOrCreateMid(b, c);
          getOrCreateMid(c, a);
          splitsScheduled += 3;
        }
      }

      if (edgeMidMap.size === 0) break;

      // Conformingly split every triangle according to how many of its 3 edges have midpoints (0, 1, 2, or 3)
      const nextIdx: number[] = [];
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t]!;
        const b = idx[t + 1]!;
        const c = idx[t + 2]!;
        const mab = edgeMidMap.get(edgeKey(a, b));
        const mbc = edgeMidMap.get(edgeKey(b, c));
        const mca = edgeMidMap.get(edgeKey(c, a));

        const count =
          (mab !== undefined ? 1 : 0) +
          (mbc !== undefined ? 1 : 0) +
          (mca !== undefined ? 1 : 0);

        if (count === 0) {
          nextIdx.push(a, b, c);
        } else if (count === 3) {
          nextIdx.push(
            a,
            mab!,
            mca!,
            mab!,
            b,
            mbc!,
            mca!,
            mbc!,
            c,
            mab!,
            mbc!,
            mca!
          );
        } else if (count === 1) {
          if (mab !== undefined) {
            nextIdx.push(a, mab, c, mab, b, c);
          } else if (mbc !== undefined) {
            nextIdx.push(b, mbc, a, mbc, c, a);
          } else {
            nextIdx.push(c, mca!, b, mca!, a, b);
          }
        } else {
          // count === 2
          if (mab === undefined) {
            nextIdx.push(c, mca!, mbc!, mca!, a, b, mca!, b, mbc!);
          } else if (mbc === undefined) {
            nextIdx.push(a, mab, mca!, mab, b, c, mab, c, mca!);
          } else {
            nextIdx.push(b, mbc, mab, mbc, c, a, mbc, a, mab);
          }
        }
      }

      pos = new Float32Array(nextPos);
      reg = new Uint8Array(nextReg);
      idx = new Uint32Array(nextIdx);
      if (idx.length / 3 >= targetTriangles * 0.88) break;
    }
  }

  // Final compaction pass: strip any zero-area degenerate triangles & compact unreferenced vertices
  const usedMap = new Int32Array(pos.length / 3).fill(-1);
  const cleanPos: number[] = [];
  const cleanReg: number[] = [];
  const cleanIdx: number[] = [];

  const mapVert = (oldId: number): number => {
    let nid = usedMap[oldId]!;
    if (nid < 0) {
      nid = cleanReg.length;
      usedMap[oldId] = nid;
      cleanPos.push(
        pos[oldId * 3]!,
        pos[oldId * 3 + 1]!,
        pos[oldId * 3 + 2]!
      );
      cleanReg.push(reg[oldId]!);
    }
    return nid;
  };

  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]!;
    const b = idx[i + 1]!;
    const c = idx[i + 2]!;
    if (a === b || b === c || a === c) continue;

    const e1x = pos[b * 3]! - pos[a * 3]!;
    const e1y = pos[b * 3 + 1]! - pos[a * 3 + 1]!;
    const e1z = pos[b * 3 + 2]! - pos[a * 3 + 2]!;
    const e2x = pos[c * 3]! - pos[a * 3]!;
    const e2y = pos[c * 3 + 1]! - pos[a * 3 + 1]!;
    const e2z = pos[c * 3 + 2]! - pos[a * 3 + 2]!;
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const doubleAreaSq = cx * cx + cy * cy + cz * cz;
    if (doubleAreaSq < 1e-16 || !Number.isFinite(doubleAreaSq)) continue;

    cleanIdx.push(mapVert(a), mapVert(b), mapVert(c));
  }

  return {
    positions: new Float32Array(cleanPos),
    regions: new Uint8Array(cleanReg),
    indices: new Uint32Array(cleanIdx),
  };
}

/**
 * Measures real 3D geometric relief across the sculpted face mesh to verify distinct
 * nose bridge/tip, recessed orbital eye sockets/eyelids, lip parting crease, and pointed ears.
 */
export function measureFacialReliefMetrics(
  positions: Float32Array,
  regions: Uint8Array,
  heightM: number
): ForgedOrganicMesh['facialReliefMetrics'] {
  const s = clamp(heightM / 1.74, 0.82, 1.25);
  let maxNoseZ = -Infinity;
  let sumCheekZ = 0;
  let cheekCount = 0;
  let minSocketZ = Infinity;
  let maxBrowZ = -Infinity;
  let maxLipZ = -Infinity;
  let minLipFissureZ = Infinity;
  let maxEarX = 0;
  let maxTempleX = 0;

  const vCount = positions.length / 3;
  for (let i = 0; i < vCount; i++) {
    const r = regions[i]!;
    if (
      r !== AnatomicalRegion.FaceSkin &&
      r !== AnatomicalRegion.EyeBall &&
      r !== AnatomicalRegion.Lips
    ) {
      continue;
    }
    const x = positions[i * 3]! / s;
    const y = positions[i * 3 + 1]! / s;
    const z = positions[i * 3 + 2]! / s;
    const ax = Math.abs(x);

    if (z > 0.04) {
      // Nose tip band
      if (ax < 0.01 && y > 1.568 && y < 1.588) {
        if (z > maxNoseZ) maxNoseZ = z;
      }
      // Mid-cheek plane
      if (ax > 0.036 && ax < 0.056 && y > 1.56 && y < 1.586) {
        sumCheekZ += z;
        cheekCount++;
      }
      // Supraorbital brow vs orbital socket recess
      if (ax > 0.02 && ax < 0.045 && y > 1.618 && y < 1.632) {
        if (z > maxBrowZ) maxBrowZ = z;
      }
      if (r === AnatomicalRegion.FaceSkin && ax > 0.022 && ax < 0.044 && y > 1.602 && y < 1.615) {
        if (z < minSocketZ) minSocketZ = z;
      }
      // Lip peaks vs oral parting crease
      if (ax < 0.012 && y > 1.537 && y < 1.556) {
        if (z > maxLipZ) maxLipZ = z;
      }
      if (ax < 0.014 && y > 1.545 && y < 1.5485) {
        if (z < minLipFissureZ) minLipFissureZ = z;
      }
    }

    if (y > 1.585 && y < 1.648 && z < 0.02 && z > -0.055) {
      if (ax > maxEarX) maxEarX = ax;
    }
    if (y > 1.63 && y < 1.66 && z > 0.01 && z < 0.04) {
      if (ax > maxTempleX) maxTempleX = ax;
    }
  }

  const avgCheekZ = cheekCount > 0 ? sumCheekZ / cheekCount : 0.075;
  const noseTipOverCheekM = Number(
    (Math.max(0, maxNoseZ - avgCheekZ) * s).toFixed(4)
  );
  const eyeSocketDepthM = Number(
    (Math.max(0, maxBrowZ - minSocketZ) * s).toFixed(4)
  );
  const lipCreaseDepthM = Number(
    (Math.max(0, maxLipZ - minLipFissureZ) * s).toFixed(4)
  );
  const earHelixProminenceM = Number(
    (Math.max(0, maxEarX - Math.max(0.074, maxTempleX)) * s).toFixed(4)
  );

  return {
    noseTipOverCheekM,
    eyeSocketDepthM,
    lipCreaseDepthM,
    earHelixProminenceM,
  };
}

/**
 * Forges a high-resolution organic hero character mesh using two-tier adaptive sparse brick SDF
 * evaluation (effective 264^3 body + 560^3-equivalent face sculpt band) with WebGPU WGSL Compute
 * and CPU Float32Array parity, followed by quad-dominant feature-preserving remeshing to targetTriangles.
 */
export async function forgeHighResOrganicCharacterMesh(
  spec: CharacterForgeSpec
): Promise<ForgedOrganicMesh> {
  const params = resolveCharacterSculptParams(spec);
  const targetTriangles = clamp(
    Math.round(spec.targetTriangles ?? 60000),
    40000,
    80000,
    60000
  );
  const requestedGrid = clamp(
    Math.round(spec.effectiveGridResolution ?? 264),
    256,
    384,
    264
  );
  const scale = clamp(params.heightM / 1.74, 0.82, 1.25, 1);
  const preferCpu = Boolean(spec.preferCpuBackend);

  const program = buildHeroSdfProgram(params);

  // Body voxel size at >=256^3 across character height
  const bodyCellSize = (1.76 * scale) / requestedGrid;
  // Adaptive fine sub-brick voxel size on the head & facial sculpt band (~2.9 mm)
  const headCellSize = (0.82 * scale) / requestedGrid;

  const [bodyPatch, headPatch] = await Promise.all([
    extractSparseHermiteBrickSurface({
      program,
      startOp: 0,
      endOp: program.bodyEndIndex,
      boundsMin: [-0.58 * scale, -0.005 * scale, -0.45 * scale],
      boundsMax: [0.58 * scale, 1.52 * scale, 0.39 * scale],
      cellSize: bodyCellSize,
      preferCpu,
    }),
    extractSparseHermiteBrickSurface({
      program,
      startOp: program.headStartIndex,
      endOp: program.headEndIndex,
      boundsMin: [-0.145 * scale, 1.445 * scale, -0.145 * scale],
      boundsMax: [0.145 * scale, 1.74 * scale, 0.135 * scale],
      cellSize: headCellSize,
      preferCpu,
    }),
  ]);

  const hairGeo = buildHairAndCircletGeometry(params);

  // Merge Body + High-Res Sculpted Head + Woven Twin Braids / Back Hair / Circlet
  const bodyVerts = bodyPatch.positions.length / 3;
  const headVerts = headPatch.positions.length / 3;
  const hairVerts = hairGeo.positions.length / 3;
  const totalRawVerts = bodyVerts + headVerts + hairVerts;

  const mergedPos = new Float32Array(totalRawVerts * 3);
  mergedPos.set(bodyPatch.positions, 0);
  mergedPos.set(headPatch.positions, bodyVerts * 3);
  mergedPos.set(hairGeo.positions, (bodyVerts + headVerts) * 3);

  const mergedReg = new Uint8Array(totalRawVerts);
  mergedReg.set(bodyPatch.regions, 0);
  mergedReg.set(headPatch.regions, bodyVerts);
  mergedReg.set(hairGeo.regions, bodyVerts + headVerts);

  const totalRawIdx =
    bodyPatch.indices.length +
    headPatch.indices.length +
    hairGeo.indices.length;
  const mergedIdx = new Uint32Array(totalRawIdx);
  mergedIdx.set(bodyPatch.indices, 0);

  let offset = bodyPatch.indices.length;
  for (let i = 0; i < headPatch.indices.length; i++) {
    mergedIdx[offset + i] = headPatch.indices[i]! + bodyVerts;
  }
  offset += headPatch.indices.length;
  const hairVertOffset = bodyVerts + headVerts;
  for (let i = 0; i < hairGeo.indices.length; i++) {
    mergedIdx[offset + i] = hairGeo.indices[i]! + hairVertOffset;
  }

  const rawExtractedTriangles = mergedIdx.length / 3;
  const totalQuads =
    bodyPatch.quadCount + headPatch.quadCount + hairGeo.quadCount;
  const quadDominantRatio = Number(
    clamp((totalQuads * 2) / Math.max(1, rawExtractedTriangles), 0, 1).toFixed(3)
  );

  // Ground bottom-most vertex flush at y = 0.0000
  let minY = Infinity;
  for (let i = 1; i < mergedPos.length; i += 3) {
    if (mergedPos[i]! < minY) minY = mergedPos[i]!;
  }
  if (Number.isFinite(minY) && Math.abs(minY) > 1e-6) {
    for (let i = 1; i < mergedPos.length; i += 3) {
      mergedPos[i] -= minY;
    }
  }

  const remeshed = remeshAndDecimateToBudget(
    mergedPos,
    mergedReg,
    mergedIdx,
    targetTriangles,
    scale
  );
  const normals = computeValidatedUnitNormals(
    remeshed.positions,
    remeshed.indices
  );
  const facialReliefMetrics = measureFacialReliefMetrics(
    remeshed.positions,
    remeshed.regions,
    params.heightM
  );

  const usedWebGpu = bodyPatch.usedWebGpu || headPatch.usedWebGpu;
  const meshingFallbackReason =
    bodyPatch.fallbackReason ?? headPatch.fallbackReason;

  return {
    positions: remeshed.positions,
    normals,
    regions: remeshed.regions,
    indices: remeshed.indices,
    vertexCount: remeshed.positions.length / 3,
    triangleCount: remeshed.indices.length / 3,
    rawExtractedTriangles,
    quadDominantRatio,
    effectiveGridResolution: requestedGrid,
    activeSparseBricks: bodyPatch.activeBricks + headPatch.activeBricks,
    meshingBackend: usedWebGpu ? 'webgpu-compute-256' : 'cpu-sparse-256',
    ...(meshingFallbackReason ? { meshingFallbackReason } : {}),
    facialReliefMetrics,
  };
}
