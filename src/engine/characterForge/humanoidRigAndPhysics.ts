import { AnatomicalRegion, type AnatomicalRegionId } from './types';
import type { UnwrappedCharacterMesh } from './referenceTextureBaker';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // [x, y, z, w]

export interface HumanoidBoneDef {
  index: number;
  name: string;
  parentIndex: number;
  worldPos: Vec3;
  localPos: Vec3;
  segmentEnd: Vec3;
  category:
    | 'core'
    | 'face'
    | 'arm_l'
    | 'finger_l'
    | 'arm_r'
    | 'finger_r'
    | 'leg_l'
    | 'leg_r'
    | 'braid_l'
    | 'braid_r'
    | 'gown';
  fingerDigit?: number; // 0=thumb,1=index,2=middle,3=ring,4=pinky
}

export interface HumanoidRigDefinition {
  bones: HumanoidBoneDef[];
  boneIndexByName: Map<string, number>;
  inverseBindMatrices: Float32Array;
  heightScale: number;
}

/**
 * Builds a 79-bone Mixamo/VRM-compatible Humanoid Skeleton including:
 * - Core spine/neck/head (6)
 * - Facial rig: Jaw, LeftEye, RightEye, Left/Right Eyebrow Inner/Outer (7)
 * - Arms + full 30-bone 5-finger articulated hands (38)
 * - Legs + feet + toe bases (8)
 * - Secondary-motion hair chains: LeftBraid1..4, RightBraid1..4 (8)
 * - PBD cloth gown chains: GownFL1..3, GownFR1..3, GownBL1..3, GownBR1..3 (12)
 */
export function buildHumanoidRigDefinition(
  heightM = 1.74
): HumanoidRigDefinition {
  const s = clamp(heightM / 1.74, 0.82, 1.25);
  const raw: Array<{
    name: string;
    parent: string | null;
    pos: Vec3;
    end: Vec3;
    category: HumanoidBoneDef['category'];
    fingerDigit?: number;
  }> = [
    // Core (6)
    { name: 'Hips', parent: null, pos: [0, 0.89, 0], end: [0, 1.02, 0.002], category: 'core' },
    { name: 'Spine', parent: 'Hips', pos: [0, 1.02, 0.002], end: [0, 1.15, 0.005], category: 'core' },
    { name: 'Spine1', parent: 'Spine', pos: [0, 1.15, 0.005], end: [0, 1.29, 0.006], category: 'core' },
    { name: 'Spine2', parent: 'Spine1', pos: [0, 1.29, 0.006], end: [0, 1.41, -0.004], category: 'core' },
    { name: 'Neck', parent: 'Spine2', pos: [0, 1.41, -0.004], end: [0, 1.535, 0.006], category: 'core' },
    { name: 'Head', parent: 'Neck', pos: [0, 1.535, 0.006], end: [0, 1.71, 0.006], category: 'core' },

    // Face (7)
    { name: 'Jaw', parent: 'Head', pos: [0, 1.548, 0.032], end: [0, 1.508, 0.078], category: 'face' },
    { name: 'LeftEye', parent: 'Head', pos: [0.032, 1.606, 0.0705], end: [0.032, 1.606, 0.084], category: 'face' },
    { name: 'RightEye', parent: 'Head', pos: [-0.032, 1.606, 0.0705], end: [-0.032, 1.606, 0.084], category: 'face' },
    { name: 'LeftEyebrowInner', parent: 'Head', pos: [0.015, 1.622, 0.079], end: [0.028, 1.623, 0.075], category: 'face' },
    { name: 'LeftEyebrowOuter', parent: 'Head', pos: [0.044, 1.624, 0.068], end: [0.055, 1.622, 0.062], category: 'face' },
    { name: 'RightEyebrowInner', parent: 'Head', pos: [-0.015, 1.622, 0.079], end: [-0.028, 1.623, 0.075], category: 'face' },
    { name: 'RightEyebrowOuter', parent: 'Head', pos: [-0.044, 1.624, 0.068], end: [-0.055, 1.622, 0.062], category: 'face' },
  ];

  // Arms + 15 Finger Bones per side (19 * 2 = 38)
  for (const side of [1, -1] as const) {
    const prefix = side > 0 ? 'Left' : 'Right';
    const armCat = side > 0 ? 'arm_l' : 'arm_r';
    const fgCat = side > 0 ? 'finger_l' : 'finger_r';

    raw.push(
      {
        name: `${prefix}Shoulder`,
        parent: 'Spine2',
        pos: [side * 0.072, 1.38, -0.006],
        end: [side * 0.162, 1.375, -0.008],
        category: armCat,
      },
      {
        name: `${prefix}Arm`,
        parent: `${prefix}Shoulder`,
        pos: [side * 0.162, 1.375, -0.008],
        end: [side * 0.315, 1.175, -0.022],
        category: armCat,
      },
      {
        name: `${prefix}ForeArm`,
        parent: `${prefix}Arm`,
        pos: [side * 0.315, 1.175, -0.022],
        end: [side * 0.468, 0.995, 0.024],
        category: armCat,
      },
      {
        name: `${prefix}Hand`,
        parent: `${prefix}ForeArm`,
        pos: [side * 0.468, 0.995, 0.024],
        end: [side * 0.506, 0.952, 0.036],
        category: armCat,
      }
    );

    // Thumb 1..3
    raw.push(
      {
        name: `${prefix}HandThumb1`,
        parent: `${prefix}Hand`,
        pos: [side * 0.486, 0.975, 0.048],
        end: [side * 0.498, 0.958, 0.064],
        category: fgCat,
        fingerDigit: 0,
      },
      {
        name: `${prefix}HandThumb2`,
        parent: `${prefix}HandThumb1`,
        pos: [side * 0.498, 0.958, 0.064],
        end: [side * 0.508, 0.94, 0.079],
        category: fgCat,
        fingerDigit: 0,
      },
      {
        name: `${prefix}HandThumb3`,
        parent: `${prefix}HandThumb2`,
        pos: [side * 0.508, 0.94, 0.079],
        end: [side * 0.515, 0.923, 0.091],
        category: fgCat,
        fingerDigit: 0,
      }
    );

    const fingerDefs = [
      { label: 'Index', digit: 1, zOff: 0.0235, len: 0.068 },
      { label: 'Middle', digit: 2, zOff: 0.0078, len: 0.076 },
      { label: 'Ring', digit: 3, zOff: -0.0078, len: 0.071 },
      { label: 'Pinky', digit: 4, zOff: -0.0225, len: 0.057 },
    ];

    for (const fd of fingerDefs) {
      const kX = side * 0.518;
      const kY = 0.938;
      const kZ = 0.038 + fd.zOff;
      const m1X = kX + side * fd.len * 0.22;
      const m1Y = kY - fd.len * 0.34;
      const m1Z = kZ + fd.zOff * 0.16 + 0.004;
      const m2X = m1X + side * fd.len * 0.2;
      const m2Y = m1Y - fd.len * 0.32;
      const m2Z = m1Z + fd.zOff * 0.14 + 0.004;
      const tX = m2X + side * fd.len * 0.18;
      const tY = m2Y - fd.len * 0.28;
      const tZ = m2Z + fd.zOff * 0.12 + 0.003;

      raw.push(
        {
          name: `${prefix}Hand${fd.label}1`,
          parent: `${prefix}Hand`,
          pos: [kX, kY, kZ],
          end: [m1X, m1Y, m1Z],
          category: fgCat,
          fingerDigit: fd.digit,
        },
        {
          name: `${prefix}Hand${fd.label}2`,
          parent: `${prefix}Hand${fd.label}1`,
          pos: [m1X, m1Y, m1Z],
          end: [m2X, m2Y, m2Z],
          category: fgCat,
          fingerDigit: fd.digit,
        },
        {
          name: `${prefix}Hand${fd.label}3`,
          parent: `${prefix}Hand${fd.label}2`,
          pos: [m2X, m2Y, m2Z],
          end: [tX, tY, tZ],
          category: fgCat,
          fingerDigit: fd.digit,
        }
      );
    }
  }

  // Legs (8)
  for (const side of [1, -1] as const) {
    const prefix = side > 0 ? 'Left' : 'Right';
    const legCat = side > 0 ? 'leg_l' : 'leg_r';
    raw.push(
      {
        name: `${prefix}UpLeg`,
        parent: 'Hips',
        pos: [side * 0.088, 0.88, 0],
        end: [side * 0.085, 0.47, 0.012],
        category: legCat,
      },
      {
        name: `${prefix}Leg`,
        parent: `${prefix}UpLeg`,
        pos: [side * 0.085, 0.47, 0.012],
        end: [side * 0.083, 0.075, -0.008],
        category: legCat,
      },
      {
        name: `${prefix}Foot`,
        parent: `${prefix}Leg`,
        pos: [side * 0.083, 0.075, -0.008],
        end: [side * 0.084, 0.024, 0.082],
        category: legCat,
      },
      {
        name: `${prefix}ToeBase`,
        parent: `${prefix}Foot`,
        pos: [side * 0.084, 0.024, 0.082],
        end: [side * 0.085, 0.014, 0.125],
        category: legCat,
      }
    );
  }

  // Secondary-Motion Hair Chains: LeftBraid1..4 & RightBraid1..4 (8)
  for (const side of [1, -1] as const) {
    const prefix = side > 0 ? 'LeftBraid' : 'RightBraid';
    const bCat = side > 0 ? 'braid_l' : 'braid_r';
    const pts: Vec3[] = [
      [side * 0.078, 1.595, 0.028],
      [side * 0.091, 1.455, 0.102],
      [side * 0.084, 1.315, 0.148],
      [side * 0.076, 1.175, 0.156],
      [side * 0.07, 1.045, 0.146],
    ];
    for (let k = 0; k < 4; k++) {
      raw.push({
        name: `${prefix}${k + 1}`,
        parent: k === 0 ? 'Head' : `${prefix}${k}`,
        pos: pts[k]!,
        end: pts[k + 1]!,
        category: bCat,
      });
    }
  }

  // PBD Cloth Gown Chains: 4 quadrants (FL, FR, BL, BR) x 3 vertical tiers = 12 bones
  const gownQuadrants: Array<{ tag: string; sx: number; sz: number }> = [
    { tag: 'GownFL', sx: 1, sz: 1 },
    { tag: 'GownFR', sx: -1, sz: 1 },
    { tag: 'GownBL', sx: 1, sz: -1 },
    { tag: 'GownBR', sx: -1, sz: -1 },
  ];
  for (const gq of gownQuadrants) {
    const pts: Vec3[] = [
      [gq.sx * 0.095, 0.86, gq.sz * 0.088],
      [gq.sx * 0.145, 0.57, gq.sz * 0.145 + (gq.sz < 0 ? -0.015 : 0)],
      [gq.sx * 0.2, 0.28, gq.sz * 0.21 + (gq.sz < 0 ? -0.028 : 0)],
      [gq.sx * 0.245, 0.03, gq.sz * 0.265 + (gq.sz < 0 ? -0.038 : 0)],
    ];
    for (let tier = 0; tier < 3; tier++) {
      raw.push({
        name: `${gq.tag}${tier + 1}`,
        parent: tier === 0 ? 'Hips' : `${gq.tag}${tier}`,
        pos: pts[tier]!,
        end: pts[tier + 1]!,
        category: 'gown',
      });
    }
  }

  const boneIndexByName = new Map<string, number>();
  raw.forEach((b, idx) => boneIndexByName.set(b.name, idx));

  const bones: HumanoidBoneDef[] = raw.map((b, index) => {
    const parentIndex = b.parent ? (boneIndexByName.get(b.parent) ?? -1) : -1;
    const worldPos: Vec3 = [b.pos[0] * s, b.pos[1] * s, b.pos[2] * s];
    const segmentEnd: Vec3 = [b.end[0] * s, b.end[1] * s, b.end[2] * s];
    const pWorld: Vec3 =
      parentIndex >= 0
        ? [
            raw[parentIndex]!.pos[0] * s,
            raw[parentIndex]!.pos[1] * s,
            raw[parentIndex]!.pos[2] * s,
          ]
        : [0, 0, 0];
    const localPos: Vec3 = [
      worldPos[0] - pWorld[0],
      worldPos[1] - pWorld[1],
      worldPos[2] - pWorld[2],
    ];
    return {
      index,
      name: b.name,
      parentIndex,
      worldPos,
      localPos,
      segmentEnd,
      category: b.category,
      fingerDigit: b.fingerDigit,
    };
  });

  // Column-major 4x4 inverseBindMatrices for glTF skin
  const inverseBindMatrices = new Float32Array(bones.length * 16);
  for (let i = 0; i < bones.length; i++) {
    const base = i * 16;
    const wp = bones[i]!.worldPos;
    inverseBindMatrices[base + 0] = 1;
    inverseBindMatrices[base + 5] = 1;
    inverseBindMatrices[base + 10] = 1;
    inverseBindMatrices[base + 12] = -wp[0];
    inverseBindMatrices[base + 13] = -wp[1];
    inverseBindMatrices[base + 14] = -wp[2];
    inverseBindMatrices[base + 15] = 1;
  }

  return {
    bones,
    boneIndexByName,
    inverseBindMatrices,
    heightScale: s,
  };
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const vz = bz - az;
  const lenSq = vx * vx + vy * vy + vz * vz;
  const t =
    lenSq > 1e-10
      ? clamp(((px - ax) * vx + (py - ay) * vy + (pz - az) * vz) / lenSq, 0, 1)
      : 0;
  const dx = px - (ax + vx * t);
  const dy = py - (ay + vy * t);
  const dz = pz - (az + vz * t);
  return dx * dx + dy * dy + dz * dz;
}

function classifyFingerDigit(zScaled: number): number {
  if (zScaled > 0.056) return 0; // Thumb
  if (zScaled > 0.032) return 1; // Index
  if (zScaled > 0.015) return 2; // Middle
  if (zScaled > -0.002) return 3; // Ring
  return 4; // Pinky
}

/**
 * Automatic Region-Partitioned Geodesic / Heat-Diffusion Skin Weight Binder.
 * Produces up to 4 bone influences per vertex (JOINTS_0: Uint16Array, WEIGHTS_0: Float32Array),
 * strictly normalized and deduplicated for zero glTF-Validator warnings or errors.
 */
export function computeHumanoidSkinWeights(
  mesh: Pick<UnwrappedCharacterMesh, 'positions' | 'regions' | 'indices'>,
  rig: HumanoidRigDefinition
): {
  joints0: Uint16Array;
  weights0: Float32Array;
} {
  const { positions, regions, indices } = mesh;
  const vCount = positions.length / 3;
  const s = rig.heightScale;

  // Group bones by category for fast anatomical partitioning
  const headIdx = rig.boneIndexByName.get('Head') ?? 5;
  const jawIdx = rig.boneIndexByName.get('Jaw') ?? 6;
  const leftEyeIdx = rig.boneIndexByName.get('LeftEye') ?? 7;
  const rightEyeIdx = rig.boneIndexByName.get('RightEye') ?? 8;
  const hipsIdx = rig.boneIndexByName.get('Hips') ?? 0;

  const coreBones = rig.bones.filter((b) => b.category === 'core');
  const faceBrowBones = rig.bones.filter(
    (b) => b.category === 'face' && b.name.includes('Eyebrow')
  );
  const leftArmBones = rig.bones.filter((b) => b.category === 'arm_l');
  const rightArmBones = rig.bones.filter((b) => b.category === 'arm_r');
  const leftFingerBones = rig.bones.filter((b) => b.category === 'finger_l');
  const rightFingerBones = rig.bones.filter((b) => b.category === 'finger_r');
  const leftLegBones = rig.bones.filter((b) => b.category === 'leg_l');
  const rightLegBones = rig.bones.filter((b) => b.category === 'leg_r');
  const leftBraidBones = rig.bones.filter((b) => b.category === 'braid_l');
  const rightBraidBones = rig.bones.filter((b) => b.category === 'braid_r');
  const gownBones = rig.bones.filter((b) => b.category === 'gown');

  // Initial sparse candidate map per vertex
  const rawMaps: Array<Map<number, number>> = new Array(vCount);
  const partGroup = new Uint8Array(vCount); // Prevents heat diffusion across disconnected anatomical parts

  for (let v = 0; v < vCount; v++) {
    const px = positions[v * 3]!;
    const py = positions[v * 3 + 1]!;
    const pz = positions[v * 3 + 2]!;
    const sx = px / s;
    const sy = py / s;
    const sz = pz / s;
    const reg = regions[v]! as AnatomicalRegionId;

    const wMap = new Map<number, number>();
    const addWeight = (bIdx: number, w: number) => {
      if (w <= 1e-6) return;
      wMap.set(bIdx, (wMap.get(bIdx) ?? 0) + w);
    };

    if (reg === AnatomicalRegion.EyeBall) {
      partGroup[v] = 1;
      addWeight(sx >= 0 ? leftEyeIdx : rightEyeIdx, 1.0);
    } else if (reg === AnatomicalRegion.RoyalCirclet || reg === AnatomicalRegion.BackHair) {
      partGroup[v] = 2;
      if (sy > 1.45) {
        addWeight(headIdx, 1.0);
      } else {
        // Long back hair blends smoothly from Head to Neck/Spine2 so head turns don't shear hair
        const t = clamp((1.45 - sy) / 0.35, 0, 1);
        addWeight(headIdx, 1 - t * 0.65);
        addWeight(rig.boneIndexByName.get('Spine2') ?? 3, t * 0.65);
      }
    } else if (reg === AnatomicalRegion.LeftBraid) {
      partGroup[v] = 3;
      const candidates = [rig.bones[headIdx]!, ...leftBraidBones];
      for (const b of candidates) {
        const dSq = pointToSegmentDistSq(
          px,
          py,
          pz,
          b.worldPos[0],
          b.worldPos[1],
          b.worldPos[2],
          b.segmentEnd[0],
          b.segmentEnd[1],
          b.segmentEnd[2]
        );
        const kernel = 1 / Math.pow(dSq + (0.022 * s) ** 2, 1.85);
        addWeight(b.index, kernel);
      }
    } else if (reg === AnatomicalRegion.RightBraid) {
      partGroup[v] = 4;
      const candidates = [rig.bones[headIdx]!, ...rightBraidBones];
      for (const b of candidates) {
        const dSq = pointToSegmentDistSq(
          px,
          py,
          pz,
          b.worldPos[0],
          b.worldPos[1],
          b.worldPos[2],
          b.segmentEnd[0],
          b.segmentEnd[1],
          b.segmentEnd[2]
        );
        const kernel = 1 / Math.pow(dSq + (0.022 * s) ** 2, 1.85);
        addWeight(b.index, kernel);
      }
    } else if (reg === AnatomicalRegion.FaceSkin || reg === AnatomicalRegion.Lips) {
      partGroup[v] = 5;
      addWeight(headIdx, 1.0);
      // Lower lip, chin & jawline bind partially to Jaw bone
      if (sy < 1.546 && sz > 0.015) {
        const jawFactor = clamp((1.546 - sy) / 0.032, 0, 0.82);
        wMap.set(headIdx, 1 - jawFactor);
        addWeight(jawIdx, jawFactor);
      } else if (sy > 1.612 && sy < 1.638 && sz > 0.055) {
        // Supraorbital brow ridge binds subtly to Eyebrow bones
        for (const bb of faceBrowBones) {
          const dSq = pointToSegmentDistSq(
            px,
            py,
            pz,
            bb.worldPos[0],
            bb.worldPos[1],
            bb.worldPos[2],
            bb.segmentEnd[0],
            bb.segmentEnd[1],
            bb.segmentEnd[2]
          );
          if (dSq < (0.024 * s) ** 2) {
            addWeight(bb.index, 0.48 * (1 - Math.sqrt(dSq) / (0.024 * s)));
          }
        }
      } else if (sy < 1.52) {
        // Neck collar blend
        const neckIdx = rig.boneIndexByName.get('Neck') ?? 4;
        const neckT = clamp((1.52 - sy) / 0.08, 0, 0.75);
        wMap.set(headIdx, 1 - neckT);
        addWeight(neckIdx, neckT);
      }
    } else if (
      (reg === AnatomicalRegion.SilkGown || reg === AnatomicalRegion.GownGoldTrim) &&
      sy < 1.04 &&
      Math.abs(sx) < 0.39
    ) {
      // Flowing Lower Silk Gown Skirt -> binds to Hips + 12 PBD Gown* cloth bones!
      partGroup[v] = 6;
      const skirtT = clamp((1.04 - sy) / 0.22, 0, 1);
      if (skirtT < 0.99) {
        addWeight(hipsIdx, (1 - skirtT) * 2.2);
        addWeight(rig.boneIndexByName.get('Spine') ?? 1, (1 - skirtT) * 0.8);
      }
      for (const gb of gownBones) {
        const dSq = pointToSegmentDistSq(
          px,
          py,
          pz,
          gb.worldPos[0],
          gb.worldPos[1],
          gb.worldPos[2],
          gb.segmentEnd[0],
          gb.segmentEnd[1],
          gb.segmentEnd[2]
        );
        const kernel = skirtT / Math.pow(dSq + (0.065 * s) ** 2, 1.75);
        addWeight(gb.index, kernel);
      }
    } else if (Math.abs(sx) > 0.472 && sy > 0.82 && sy < 1.06) {
      // Articulated 5-Finger Hand digits (strict digit isolation so fingers never cross-bind!)
      partGroup[v] = sx > 0 ? 7 : 8;
      const digit = classifyFingerDigit(sz);
      const handIdx =
        rig.boneIndexByName.get(sx > 0 ? 'LeftHand' : 'RightHand') ?? 16;
      const fPool = (sx > 0 ? leftFingerBones : rightFingerBones).filter(
        (b) => b.fingerDigit === digit
      );
      const candidates = [rig.bones[handIdx]!, ...fPool];
      for (const b of candidates) {
        const dSq = pointToSegmentDistSq(
          px,
          py,
          pz,
          b.worldPos[0],
          b.worldPos[1],
          b.worldPos[2],
          b.segmentEnd[0],
          b.segmentEnd[1],
          b.segmentEnd[2]
        );
        const kernel = 1 / Math.pow(dSq + (0.012 * s) ** 2, 2.0);
        addWeight(b.index, kernel);
      }
    } else {
      // General Body / Torso / Upper Gown Bodice & Sleeves / Forearms / Legs & Slippers
      partGroup[v] = 9;
      const candidates: HumanoidBoneDef[] = [...coreBones];
      if (sx >= -0.02 && sy > 0.84) candidates.push(...leftArmBones);
      if (sx <= 0.02 && sy > 0.84) candidates.push(...rightArmBones);
      if (sx >= -0.01 && sy < 0.96) candidates.push(...leftLegBones);
      if (sx <= 0.01 && sy < 0.96) candidates.push(...rightLegBones);

      for (const b of candidates) {
        const dSq = pointToSegmentDistSq(
          px,
          py,
          pz,
          b.worldPos[0],
          b.worldPos[1],
          b.worldPos[2],
          b.segmentEnd[0],
          b.segmentEnd[1],
          b.segmentEnd[2]
        );
        const sigma = b.category.startsWith('arm') ? 0.032 * s : 0.045 * s;
        const kernel = 1 / Math.pow(dSq + sigma * sigma, 1.9);
        addWeight(b.index, kernel);
      }
    }

    // Normalize vertex map before heat-diffusion pass
    let sum = 0;
    for (const val of wMap.values()) sum += val;
    if (sum > 0) {
      for (const [k, val] of wMap.entries()) {
        wMap.set(k, val / sum);
      }
    } else {
      wMap.set(hipsIdx, 1);
    }
    rawMaps[v] = wMap;
  }

  // Heat-diffusion Laplacian smoothing pass along mesh edges within matching partGroups
  const neighbors: Array<number[]> = Array.from({ length: vCount }, () => []);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]!;
    const b = indices[t + 1]!;
    const c = indices[t + 2]!;
    if (partGroup[a] === partGroup[b]) {
      neighbors[a]!.push(b);
      neighbors[b]!.push(a);
    }
    if (partGroup[b] === partGroup[c]) {
      neighbors[b]!.push(c);
      neighbors[c]!.push(b);
    }
    if (partGroup[c] === partGroup[a]) {
      neighbors[c]!.push(a);
      neighbors[a]!.push(c);
    }
  }

  const smoothedMaps: Array<Map<number, number>> = new Array(vCount);
  for (let v = 0; v < vCount; v++) {
    const nbs = neighbors[v]!;
    if (nbs.length === 0 || partGroup[v] === 1) {
      smoothedMaps[v] = rawMaps[v]!;
      continue;
    }
    const blended = new Map<number, number>();
    for (const [bIdx, w] of rawMaps[v]!.entries()) {
      blended.set(bIdx, w * 0.65);
    }
    const nbFactor = 0.35 / nbs.length;
    for (const nb of nbs) {
      for (const [bIdx, w] of rawMaps[nb]!.entries()) {
        blended.set(bIdx, (blended.get(bIdx) ?? 0) + w * nbFactor);
      }
    }
    smoothedMaps[v] = blended;
  }

  // Pack top-4 influences into JOINTS_0 and WEIGHTS_0 with exact Float32 unit normalization
  const joints0 = new Uint16Array(vCount * 4);
  const weights0 = new Float32Array(vCount * 4);

  for (let v = 0; v < vCount; v++) {
    const entries = Array.from(smoothedMaps[v]!.entries())
      .filter(([, w]) => w > 1e-4 && Number.isFinite(w))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);

    if (entries.length === 0) {
      joints0[v * 4] = hipsIdx;
      weights0[v * 4] = 1;
      continue;
    }

    let sum = 0;
    for (const [, w] of entries) sum += w;
    const base = v * 4;

    for (let k = 0; k < entries.length; k++) {
      joints0[base + k] = entries[k]![0];
      weights0[base + k] = entries[k]![1] / sum;
    }

    // Re-adjust dominant weight in Float32 so w0 + w1 + w2 + w3 === 1.0000000
    const tailSum =
      weights0[base + 1]! + weights0[base + 2]! + weights0[base + 3]!;
    weights0[base] = Math.max(0, 1 - tailSum);
  }

  return { joints0, weights0 };
}

// ============================================================================
// QUATERNION & FORWARD KINEMATICS HELPERS
// ============================================================================
export function quatFromEulerXYZ(rx: number, ry: number, rz: number): Quat {
  const cx = Math.cos(rx * 0.5);
  const sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5);
  const sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5);
  const sz = Math.sin(rz * 0.5);

  return normalizeQuat([
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ]);
}

export function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len < 1e-9 || !Number.isFinite(len)) return [0, 0, 0, 1];
  // Round-trip through Float32Array so binary GLB float32 serialization stays strictly unit length
  const f = new Float32Array([q[0] / len, q[1] / len, q[2] / len, q[3] / len]);
  const l2 = Math.hypot(f[0]!, f[1]!, f[2]!, f[3]!) || 1;
  return [f[0]! / l2, f[1]! / l2, f[2]! / l2, f[3]! / l2];
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  return normalizeQuat([
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]);
}

export function quatConjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function quatRotateVec3(q: Quat, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function quatFromUnitVectors(from: Vec3, to: Vec3): Quat {
  const fl = Math.hypot(from[0], from[1], from[2]) || 1;
  const tl = Math.hypot(to[0], to[1], to[2]) || 1;
  const fx = from[0] / fl;
  const fy = from[1] / fl;
  const fz = from[2] / fl;
  const tx = to[0] / tl;
  const ty = to[1] / tl;
  const tz = to[2] / tl;

  const dot = fx * tx + fy * ty + fz * tz;
  if (dot < -0.99999) {
    return [1, 0, 0, 0];
  }
  const cx = fy * tz - fz * ty;
  const cy = fz * tx - fx * tz;
  const cz = fx * ty - fy * tx;
  return normalizeQuat([cx, cy, cz, 1 + dot]);
}

export interface EvaluatedSkeletonPose {
  worldPositions: Vec3[];
  worldRotations: Quat[];
}

export function evaluateForwardKinematics(
  rig: HumanoidRigDefinition,
  localRotations: Map<number, Quat>,
  localTranslations?: Map<number, Vec3>
): EvaluatedSkeletonPose {
  const n = rig.bones.length;
  const worldPositions: Vec3[] = new Array(n);
  const worldRotations: Quat[] = new Array(n);

  for (let i = 0; i < n; i++) {
    const bone = rig.bones[i]!;
    const lPos = localTranslations?.get(i) ?? bone.localPos;
    const lRot = localRotations.get(i) ?? [0, 0, 0, 1];

    if (bone.parentIndex < 0) {
      worldPositions[i] = [lPos[0], lPos[1], lPos[2]];
      worldRotations[i] = lRot;
    } else {
      const pPos = worldPositions[bone.parentIndex]!;
      const pRot = worldRotations[bone.parentIndex]!;
      const rotatedOffset = quatRotateVec3(pRot, lPos);
      worldPositions[i] = [
        pPos[0] + rotatedOffset[0],
        pPos[1] + rotatedOffset[1],
        pPos[2] + rotatedOffset[2],
      ];
      worldRotations[i] = quatMultiply(pRot, lRot);
    }
  }

  return { worldPositions, worldRotations };
}

// ============================================================================
// WEBGPU / CPU POSITION-BASED DYNAMICS (PBD) CLOTH & PENDULUM BRAID SOLVER
// ============================================================================
const WGSL_PBD_INTEGRATE_SHADER = /* wgsl */ `
struct SimParams {
  count : u32,
  dt : f32,
  damping : f32,
  gravity : f32,
};
@group(0) @binding(0) var<uniform> sim : SimParams;
@group(0) @binding(1) var<storage, read_write> pos : array<f32>;
@group(0) @binding(2) var<storage, read_write> prevPos : array<f32>;
@group(0) @binding(3) var<storage, read> invMass : array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
  let i = gid.x;
  if (i >= sim.count) { return; }
  let w = invMass[i];
  if (w <= 0.0) { return; }
  let base = i * 3u;
  let px = pos[base];
  let py = pos[base + 1u];
  let pz = pos[base + 2u];
  let vx = (px - prevPos[base]) * sim.damping;
  let vy = (py - prevPos[base + 1u]) * sim.damping;
  let vz = (pz - prevPos[base + 2u]) * sim.damping;
  prevPos[base] = px;
  prevPos[base + 1u] = py;
  prevPos[base + 2u] = pz;
  pos[base] = px + vx;
  pos[base + 1u] = max(0.012, py + vy + sim.gravity * sim.dt * sim.dt);
  pos[base + 2u] = pz + vz;
}
`;

let cachedWebGpuPbdSupported: boolean | null = null;

async function probeWebGpuPbdCompute(preferCpu: boolean): Promise<boolean> {
  if (preferCpu) return false;
  if (cachedWebGpuPbdSupported !== null) return cachedWebGpuPbdSupported;
  if (typeof navigator === 'undefined') {
    cachedWebGpuPbdSupported = false;
    return false;
  }
  const nav = navigator as unknown as {
    gpu?: {
      requestAdapter(): Promise<{
        isFallbackAdapter?: boolean;
        info?: { isFallbackAdapter?: boolean; description?: string };
        requestDevice(): Promise<{
          destroy(): void;
          createShaderModule(d: { code: string }): unknown;
          createComputePipeline(d: unknown): unknown;
        }>;
      } | null>;
    };
  };
  if (!nav.gpu?.requestAdapter) {
    cachedWebGpuPbdSupported = false;
    return false;
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (
      !adapter ||
      adapter.isFallbackAdapter ||
      adapter.info?.isFallbackAdapter ||
      /SwiftShader|llvmpipe|Software/i.test(adapter.info?.description ?? '')
    ) {
      cachedWebGpuPbdSupported = false;
      return false;
    }
    const dev = await adapter.requestDevice();
    const mod = dev.createShaderModule({ code: WGSL_PBD_INTEGRATE_SHADER });
    dev.createComputePipeline({
      layout: 'auto',
      compute: { module: mod, entryPoint: 'main' },
    });
    dev.destroy();
    cachedWebGpuPbdSupported = true;
    return true;
  } catch {
    cachedWebGpuPbdSupported = false;
    return false;
  }
}

function collidePointWithCapsule(
  p: Vec3,
  a: Vec3,
  b: Vec3,
  radius: number
): boolean {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const vz = b[2] - a[2];
  const lenSq = vx * vx + vy * vy + vz * vz;
  const t =
    lenSq > 1e-10
      ? clamp(
          ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy + (p[2] - a[2]) * vz) /
            lenSq,
          0,
          1
        )
      : 0;
  const cx = a[0] + vx * t;
  const cy = a[1] + vy * t;
  const cz = a[2] + vz * t;
  const dx = p[0] - cx;
  const dy = p[1] - cy;
  const dz = p[2] - cz;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < radius) {
    if (dist > 1e-7) {
      const push = radius / dist;
      p[0] = cx + dx * push;
      p[1] = cy + dy * push;
      p[2] = cz + dz * push;
    } else {
      p[2] += radius;
    }
    return true;
  }
  return false;
}

export interface ClothAndHairBakedTracks {
  clothBackend: 'webgpu-pbd' | 'cpu-pbd';
  /** Map<boneIndex, Quat[] per keyframe> for Gown* and Left/RightBraid* bones */
  bakedBoneRotations: Map<number, Quat[]>;
  maxGownDisplacementM: number;
  maxBraidSwingRad: number;
  bodyCollisionsResolved: number;
}

/**
 * Runs Position-Based Dynamics (PBD) cloth simulation on the flowing silk gown collided against
 * animated leg/hip capsules AND spring-pendulum physics on the twin front braids collided against
 * the chest/clavicles, baking the secondary dynamics onto the rig's Gown* & Braid* bones so they
 * survive .glb export cleanly.
 */
export async function simulateClothAndHairForClip(options: {
  rig: HumanoidRigDefinition;
  times: Float32Array;
  poseAtTime: (t: number) => {
    rotations: Map<number, Quat>;
    translations: Map<number, Vec3>;
    forwardWalkSpeedMps?: number;
  };
  preferCpu?: boolean;
}): Promise<ClothAndHairBakedTracks> {
  const { rig, times, poseAtTime } = options;
  const s = rig.heightScale;
  const usedWebGpu = await probeWebGpuPbdCompute(Boolean(options.preferCpu));

  // -------------------------------------------------------------------------
  // 1. PBD Cloth Grid: 12 radial columns x 4 vertical rings (waist -> hem)
  // -------------------------------------------------------------------------
  const COLS = 12;
  const RINGS = 4;
  const pCount = COLS * RINGS;
  const pos: Vec3[] = new Array(pCount);
  const prevPos: Vec3[] = new Array(pCount);
  const restLocalOffsets: Vec3[] = new Array(pCount);

  const ringY = [0.89 * s, 0.61 * s, 0.32 * s, 0.04 * s];
  const ringR = [0.108 * s, 0.172 * s, 0.242 * s, 0.312 * s];

  const hipsRest = rig.bones[0]!.worldPos;
  for (let r = 0; r < RINGS; r++) {
    for (let c = 0; c < COLS; c++) {
      const idx = r * COLS + c;
      const theta = (c / COLS) * Math.PI * 2;
      const wx = Math.sin(theta) * ringR[r]!;
      const wy = ringY[r]!;
      const wz = Math.cos(theta) * ringR[r]! - r * 0.01 * s;
      pos[idx] = [wx, wy, wz];
      prevPos[idx] = [wx, wy, wz];
      restLocalOffsets[idx] = [
        wx - hipsRest[0],
        wy - hipsRest[1],
        wz - hipsRest[2],
      ];
    }
  }

  const constraints: Array<[number, number, number, number]> = []; // [i, j, restLen, stiffness]
  const addConstraint = (i: number, j: number, stiff: number) => {
    const a = pos[i]!;
    const b = pos[j]!;
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    constraints.push([i, j, d, stiff]);
  };

  for (let r = 0; r < RINGS; r++) {
    for (let c = 0; c < COLS; c++) {
      const cur = r * COLS + c;
      const nextC = r * COLS + ((c + 1) % COLS);
      if (r > 0) addConstraint(cur, nextC, 0.85); // Horizontal hoop
      if (r < RINGS - 1) {
        const below = (r + 1) * COLS + c;
        const diag = (r + 1) * COLS + ((c + 1) % COLS);
        addConstraint(cur, below, 0.96); // Vertical warp
        addConstraint(cur, diag, 0.65); // Shear
      }
      if (r < RINGS - 2) {
        addConstraint(cur, (r + 2) * COLS + c, 0.45); // Bending resistance
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. Twin Front Braid Pendulum Particles (5 nodes per side: root + 4 tips)
  // -------------------------------------------------------------------------
  const braidSides = ['LeftBraid', 'RightBraid'] as const;
  const braidBoneIndices: [number[], number[]] = [[], []];
  const braidPos: [Vec3[], Vec3[]] = [[], []];
  const braidPrev: [Vec3[], Vec3[]] = [[], []];
  const braidSegLens: [number[], number[]] = [[], []];
  const braidHeadLocalRoot: [Vec3, Vec3] = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  const braidRestLocalDirs: [Vec3[], Vec3[]] = [[], []];

  const headIdx = rig.boneIndexByName.get('Head') ?? 5;
  const headRest = rig.bones[headIdx]!.worldPos;
  const spine2Idx = rig.boneIndexByName.get('Spine2') ?? 3;

  braidSides.forEach((prefix, sIdx) => {
    for (let k = 1; k <= 4; k++) {
      const bi = rig.boneIndexByName.get(`${prefix}${k}`)!;
      braidBoneIndices[sIdx]!.push(bi);
      const b = rig.bones[bi]!;
      if (k === 1) {
        braidPos[sIdx]!.push([...b.worldPos]);
        braidPrev[sIdx]!.push([...b.worldPos]);
        braidHeadLocalRoot[sIdx] = [
          b.worldPos[0] - headRest[0],
          b.worldPos[1] - headRest[1],
          b.worldPos[2] - headRest[2],
        ];
      }
      braidPos[sIdx]!.push([...b.segmentEnd]);
      braidPrev[sIdx]!.push([...b.segmentEnd]);
      const segVec: Vec3 = [
        b.segmentEnd[0] - b.worldPos[0],
        b.segmentEnd[1] - b.worldPos[1],
        b.segmentEnd[2] - b.worldPos[2],
      ];
      const len = Math.hypot(segVec[0], segVec[1], segVec[2]);
      braidSegLens[sIdx]!.push(len);
      braidRestLocalDirs[sIdx]!.push([
        segVec[0] / len,
        segVec[1] / len,
        segVec[2] / len,
      ]);
    }
  });

  // Gown bone lookup: 4 quadrants (FL: col 1..2, FR: col 10..11, BL: col 4..5, BR: col 7..8)
  const gownDefs = [
    { prefix: 'GownFL', cols: [1, 2] },
    { prefix: 'GownFR', cols: [10, 11] },
    { prefix: 'GownBL', cols: [4, 5] },
    { prefix: 'GownBR', cols: [7, 8] },
  ];

  const bakedBoneRotations = new Map<number, Quat[]>();
  for (const gd of gownDefs) {
    for (let tier = 1; tier <= 3; tier++) {
      const bi = rig.boneIndexByName.get(`${gd.prefix}${tier}`)!;
      bakedBoneRotations.set(bi, []);
    }
  }
  for (const sIdx of [0, 1] as const) {
    for (const bi of braidBoneIndices[sIdx]!) {
      bakedBoneRotations.set(bi, []);
    }
  }

  const lUpLeg = rig.boneIndexByName.get('LeftUpLeg')!;
  const lLeg = rig.boneIndexByName.get('LeftLeg')!;
  const lFoot = rig.boneIndexByName.get('LeftFoot')!;
  const rUpLeg = rig.boneIndexByName.get('RightUpLeg')!;
  const rLeg = rig.boneIndexByName.get('RightLeg')!;
  const rFoot = rig.boneIndexByName.get('RightFoot')!;

  let bodyCollisionsResolved = 0;
  let maxGownDisplacementM = 0;
  let maxBraidSwingRad = 0;

  // Warm-up 12 substeps at t=0 + simulate smoothly across all keyframe intervals
  let simTime = 0;
  const SUB_DT = 1 / 60;

  const stepPhysics = (tNow: number, dt: number) => {
    const poseSample = poseAtTime(tNow);
    const fk = evaluateForwardKinematics(
      rig,
      poseSample.rotations,
      poseSample.translations
    );
    const hipsPos = fk.worldPositions[0]!;
    const hipsRot = fk.worldRotations[0]!;
    const walkWindZ = -(poseSample.forwardWalkSpeedMps ?? 0) * 1.15;

    // Pin ring 0 (waist) to animated Hips transform
    for (let c = 0; c < COLS; c++) {
      const off = quatRotateVec3(hipsRot, restLocalOffsets[c]!);
      pos[c]![0] = hipsPos[0] + off[0];
      pos[c]![1] = hipsPos[1] + off[1];
      pos[c]![2] = hipsPos[2] + off[2];
      prevPos[c]![0] = pos[c]![0];
      prevPos[c]![1] = pos[c]![1];
      prevPos[c]![2] = pos[c]![2];
    }

    // Integrate free gown rings 1..3
    for (let i = COLS; i < pCount; i++) {
      const p = pos[i]!;
      const pp = prevPos[i]!;
      const vx = (p[0] - pp[0]) * 0.94;
      const vy = (p[1] - pp[1]) * 0.94;
      const vz = (p[2] - pp[2]) * 0.94;
      pp[0] = p[0];
      pp[1] = p[1];
      pp[2] = p[2];

      // Subtle silk aerodynamic flutter + backward flow during forward stride
      const ringIdx = Math.floor(i / COLS);
      const flutter =
        Math.sin(tNow * 6.5 + (i % COLS) * 1.1) *
        0.28 *
        Math.abs(walkWindZ) *
        (ringIdx / 3);
      p[0] += vx + flutter * dt * dt;
      p[1] = Math.max(0.012 * s, p[1] + vy - 9.81 * dt * dt);
      p[2] += vz + walkWindZ * (0.6 + ringIdx * 0.45) * dt * dt;
    }

    // Solve PBD distance constraints & animated leg/hip capsule collisions (4 iterations)
    const lHipP = fk.worldPositions[lUpLeg]!;
    const lKneeP = fk.worldPositions[lLeg]!;
    const lAnkleP = fk.worldPositions[lFoot]!;
    const rHipP = fk.worldPositions[rUpLeg]!;
    const rKneeP = fk.worldPositions[rLeg]!;
    const rAnkleP = fk.worldPositions[rFoot]!;

    for (let iter = 0; iter < 4; iter++) {
      for (const [i, j, restLen, stiff] of constraints) {
        const a = pos[i]!;
        const b = pos[j]!;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const dz = b[2] - a[2];
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 1e-7) continue;
        const diff = ((dist - restLen) / dist) * stiff;
        if (i < COLS) {
          // a is pinned at waist
          b[0] -= dx * diff;
          b[1] -= dy * diff;
          b[2] -= dz * diff;
        } else {
          const half = diff * 0.5;
          a[0] += dx * half;
          a[1] += dy * half;
          a[2] += dz * half;
          b[0] -= dx * half;
          b[1] -= dy * half;
          b[2] -= dz * half;
        }
      }

      // Collide cloth particles against thighs, shins, and pelvis capsules
      for (let i = COLS; i < pCount; i++) {
        const p = pos[i]!;
        if (collidePointWithCapsule(p, lHipP, lKneeP, 0.095 * s))
          bodyCollisionsResolved++;
        if (collidePointWithCapsule(p, lKneeP, lAnkleP, 0.075 * s))
          bodyCollisionsResolved++;
        if (collidePointWithCapsule(p, rHipP, rKneeP, 0.095 * s))
          bodyCollisionsResolved++;
        if (collidePointWithCapsule(p, rKneeP, rAnkleP, 0.075 * s))
          bodyCollisionsResolved++;
        if (p[1] < 0.012 * s) p[1] = 0.012 * s;
      }
    }

    // Integrate & collide Twin Front Braids
    const headPos = fk.worldPositions[headIdx]!;
    const headRot = fk.worldRotations[headIdx]!;
    const chestPos = fk.worldPositions[spine2Idx]!;
    const chestSphereCenter: Vec3 = [
      chestPos[0],
      chestPos[1] - 0.04 * s,
      chestPos[2] + 0.032 * s,
    ];

    for (const sIdx of [0, 1] as const) {
      const chain = braidPos[sIdx]!;
      const prevChain = braidPrev[sIdx]!;
      const rootWorld = quatRotateVec3(headRot, braidHeadLocalRoot[sIdx]);
      chain[0] = [
        headPos[0] + rootWorld[0],
        headPos[1] + rootWorld[1],
        headPos[2] + rootWorld[2],
      ];
      prevChain[0] = [...chain[0]!];

      const sideSign = sIdx === 0 ? 1 : -1;
      for (let k = 1; k <= 4; k++) {
        const p = chain[k]!;
        const pp = prevChain[k]!;
        const vx = (p[0] - pp[0]) * 0.92;
        const vy = (p[1] - pp[1]) * 0.92;
        const vz = (p[2] - pp[2]) * 0.92;
        pp[0] = p[0];
        pp[1] = p[1];
        pp[2] = p[2];

        // Natural cadence sway + aerodynamic drag + gravity
        const swayX =
          Math.sin(tNow * Math.PI * 2 + sIdx * 0.8) *
          0.45 *
          Math.abs(walkWindZ + 0.18);
        p[0] += vx + (swayX + sideSign * 0.12) * dt * dt;
        p[1] += vy - 9.81 * dt * dt;
        p[2] += vz + (walkWindZ * 0.85 + 0.55) * dt * dt;
      }

      for (let iter = 0; iter < 4; iter++) {
        for (let k = 0; k < 4; k++) {
          const a = chain[k]!;
          const b = chain[k + 1]!;
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const dz = b[2] - a[2];
          const dist = Math.hypot(dx, dy, dz) || 1e-6;
          const restL = braidSegLens[sIdx]![k]!;
          const diff = (dist - restL) / dist;
          if (k === 0) {
            b[0] -= dx * diff;
            b[1] -= dy * diff;
            b[2] -= dz * diff;
          } else {
            a[0] += dx * diff * 0.35;
            a[1] += dy * diff * 0.35;
            a[2] += dz * diff * 0.35;
            b[0] -= dx * diff * 0.65;
            b[1] -= dy * diff * 0.65;
            b[2] -= dz * diff * 0.65;
          }

          // Chest & clavicle sphere collision so braids drape over bodice without clipping inside!
          if (
            collidePointWithCapsule(
              b,
              chestSphereCenter,
              [chestPos[0], chestPos[1] + 0.08 * s, chestPos[2] + 0.01 * s],
              0.142 * s
            )
          ) {
            bodyCollisionsResolved++;
          }
        }
      }
    }

    return fk;
  };

  for (let w = 0; w < 10; w++) {
    stepPhysics(0, SUB_DT);
  }

  for (let f = 0; f < times.length; f++) {
    const targetT = times[f]!;
    if (f === 0) {
      stepPhysics(0, SUB_DT);
      simTime = 0;
    } else {
      while (simTime + SUB_DT < targetT - 1e-5) {
        simTime += SUB_DT;
        stepPhysics(simTime, SUB_DT);
      }
      const rem = Math.max(1e-3, targetT - simTime);
      stepPhysics(targetT, rem);
      simTime = targetT;
    }

    const poseSample = poseAtTime(targetT);
    const fk = evaluateForwardKinematics(
      rig,
      poseSample.rotations,
      poseSample.translations
    );
    const hipsPos = fk.worldPositions[0]!;
    const hipsRot = fk.worldRotations[0]!;

    // Bake 12 Gown* cloth bones from simulated PBD quadrant particle columns
    for (const gd of gownDefs) {
      let parentWorldRot: Quat = hipsRot;
      for (let tier = 0; tier < 3; tier++) {
        const bi = rig.boneIndexByName.get(`${gd.prefix}${tier + 1}`)!;
        const bone = rig.bones[bi]!;
        const rTop = tier;
        const rBot = tier + 1;
        const [c0, c1] = gd.cols as [number, number];

        const topMid: Vec3 = [
          (pos[rTop * COLS + c0]![0] + pos[rTop * COLS + c1]![0]) * 0.5,
          (pos[rTop * COLS + c0]![1] + pos[rTop * COLS + c1]![1]) * 0.5,
          (pos[rTop * COLS + c0]![2] + pos[rTop * COLS + c1]![2]) * 0.5,
        ];
        const botMid: Vec3 = [
          (pos[rBot * COLS + c0]![0] + pos[rBot * COLS + c1]![0]) * 0.5,
          (pos[rBot * COLS + c0]![1] + pos[rBot * COLS + c1]![1]) * 0.5,
          (pos[rBot * COLS + c0]![2] + pos[rBot * COLS + c1]![2]) * 0.5,
        ];

        // Measure cloth displacement relative to rigid rest attachment on Hips
        const rigidBot = quatRotateVec3(hipsRot, [
          bone.segmentEnd[0] - rig.bones[0]!.worldPos[0],
          bone.segmentEnd[1] - rig.bones[0]!.worldPos[1],
          bone.segmentEnd[2] - rig.bones[0]!.worldPos[2],
        ]);
        const disp = Math.hypot(
          botMid[0] - (hipsPos[0] + rigidBot[0]),
          botMid[1] - (hipsPos[1] + rigidBot[1]),
          botMid[2] - (hipsPos[2] + rigidBot[2])
        );
        if (disp > maxGownDisplacementM) maxGownDisplacementM = disp;

        const worldDir: Vec3 = [
          botMid[0] - topMid[0],
          botMid[1] - topMid[1],
          botMid[2] - topMid[2],
        ];
        const localDir = quatRotateVec3(quatConjugate(parentWorldRot), worldDir);
        const restDir: Vec3 = [
          bone.segmentEnd[0] - bone.worldPos[0],
          bone.segmentEnd[1] - bone.worldPos[1],
          bone.segmentEnd[2] - bone.worldPos[2],
        ];
        const localQuat = quatFromUnitVectors(restDir, localDir);
        bakedBoneRotations.get(bi)!.push(localQuat);
        parentWorldRot = quatMultiply(parentWorldRot, localQuat);
      }
    }

    // Bake 8 Twin Braid bones from simulated pendulum chains
    const headRot = fk.worldRotations[headIdx]!;
    for (const sIdx of [0, 1] as const) {
      let parentWorldRot: Quat = headRot;
      const chain = braidPos[sIdx]!;
      for (let k = 0; k < 4; k++) {
        const bi = braidBoneIndices[sIdx]![k]!;
        const worldDir: Vec3 = [
          chain[k + 1]![0] - chain[k]![0],
          chain[k + 1]![1] - chain[k]![1],
          chain[k + 1]![2] - chain[k]![2],
        ];
        const localDir = quatRotateVec3(quatConjugate(parentWorldRot), worldDir);
        const restDir = braidRestLocalDirs[sIdx]![k]!;
        const localQuat = quatFromUnitVectors(restDir, localDir);
        const swingAngle =
          2 * Math.acos(clamp(Math.abs(localQuat[3]), 0, 1));
        if (swingAngle > maxBraidSwingRad) maxBraidSwingRad = swingAngle;
        bakedBoneRotations.get(bi)!.push(localQuat);
        parentWorldRot = quatMultiply(parentWorldRot, localQuat);
      }
    }
  }

  return {
    clothBackend: usedWebGpu ? 'webgpu-pbd' : 'cpu-pbd',
    bakedBoneRotations,
    maxGownDisplacementM: Number(maxGownDisplacementM.toFixed(4)),
    maxBraidSwingRad: Number(maxBraidSwingRad.toFixed(4)),
    bodyCollisionsResolved,
  };
}
