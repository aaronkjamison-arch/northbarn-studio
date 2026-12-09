import type { PartRole, SemanticGenome } from './semanticGenome';

export type KineticMotionMode = 'rest' | 'breathe' | 'walk' | 'flight' | 'surge';

export interface KineticRigConfig {
  mode: KineticMotionMode;
  playing: boolean;
  speed: number; // 0.3..2.2
  amplitude: number; // 0.2..1.8
  phase: number; // radians (used for manual scrubbing or live playback)
}

export const DEFAULT_KINETIC_CONFIG: KineticRigConfig = {
  mode: 'rest',
  playing: false,
  speed: 1.0,
  amplitude: 1.0,
  phase: 0,
};

export interface PartKineticMeta {
  partId: string;
  instanceId: string;
  role: PartRole;
  isMirrored: boolean;
  rootPos: [number, number, number];
  centroid: [number, number, number];
  partIndex: number;
}

export interface PartKineticTransform {
  offset: [number, number, number];
  rotation: [number, number, number]; // Euler XYZ in radians around anatomical root pivot
  scale: [number, number, number];
}

/**
 * Computes zero-weight anatomical articulation for a compiled semantic part
 * given its semantic role, side/mirror parity, root anchor, and kinetic phase.
 * Pure, deterministic, zero-allocation math safe for 60fps loops and pose baking.
 */
export function evaluatePartKineticTransform(
  meta: PartKineticMeta,
  mode: KineticMotionMode,
  phase: number,
  amplitude: number,
  assemblyCenterZ = 0
): PartKineticTransform {
  if (mode === 'rest') {
    return {
      offset: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    };
  }

  const safeAmplitude = Number.isFinite(amplitude) ? amplitude : 1.0;
  const amp = Math.max(0, Math.min(2.2, safeAmplitude));
  const sideSign = meta.rootPos[0] < -0.02 || meta.isMirrored ? -1 : 1;
  const isFront = meta.rootPos[2] >= assemblyCenterZ;
  const gaitOffset = (sideSign < 0 ? Math.PI : 0) + (isFront ? 0 : Math.PI * 0.85);

  let ox = 0;
  let oy = 0;
  let oz = 0;
  let rx = 0;
  let ry = 0;
  let rz = 0;
  let sx = 1;
  let sy = 1;
  let sz = 1;

  if (mode === 'breathe') {
    const breath = Math.sin(phase);
    const sway = Math.sin(phase * 0.5 + meta.partIndex * 0.4);
    if (meta.role === 'core') {
      oy = breath * 0.025 * amp;
      sx = 1 + breath * 0.028 * amp;
      sy = 1 + breath * 0.02 * amp;
      sz = 1 + breath * 0.025 * amp;
      rx = breath * 0.03 * amp;
    } else if (meta.role === 'sensor' || meta.role === 'crest') {
      ry = sway * 0.14 * amp;
      rx = Math.sin(phase * 1.5 + meta.partIndex) * 0.06 * amp;
    } else if (meta.role === 'appendage' || meta.role === 'armor') {
      rz = sideSign * breath * 0.09 * amp;
      oy = breath * 0.02 * amp;
    } else if (meta.role === 'engine') {
      rx = breath * 0.05 * amp;
    } else if (meta.role === 'limb') {
      oy = breath * 0.012 * amp;
      rx = -breath * 0.025 * amp;
    }
  } else if (mode === 'walk') {
    const stride = Math.sin(phase + gaitOffset);
    const lift = Math.max(0, Math.cos(phase + gaitOffset));
    const bounce = Math.abs(Math.sin(phase));

    if (meta.role === 'limb') {
      rx = stride * 0.34 * amp;
      rz = sideSign * lift * 0.09 * amp;
      oy = lift * 0.11 * amp;
      oz = stride * 0.05 * amp;
    } else if (meta.role === 'core') {
      oy = bounce * 0.055 * amp;
      rz = Math.sin(phase) * 0.045 * amp;
      ry = Math.cos(phase) * 0.055 * amp;
      rx = Math.sin(phase * 2) * 0.025 * amp;
    } else if (meta.role === 'appendage') {
      rx = -stride * 0.22 * amp;
      rz = sideSign * Math.sin(phase + 0.6) * 0.1 * amp;
      oy = bounce * 0.05 * amp;
    } else if (meta.role === 'crest' || meta.role === 'sensor') {
      oy = bounce * 0.045 * amp;
      ry = -Math.cos(phase) * 0.08 * amp;
      rx = Math.sin(phase * 2 - 0.5) * 0.05 * amp;
    } else {
      oy = bounce * 0.05 * amp;
      rz = Math.sin(phase) * 0.035 * amp;
    }
  } else if (mode === 'flight') {
    const flap = Math.sin(phase);
    const hover = Math.sin(phase - 0.65);

    if (meta.role === 'appendage' || meta.role === 'armor') {
      rz = sideSign * flap * 0.44 * amp;
      rx = Math.cos(phase) * 0.14 * amp;
      oy = hover * 0.12 * amp;
    } else if (meta.role === 'core') {
      oy = hover * 0.14 * amp + 0.12 * amp;
      rx = Math.cos(phase - 0.3) * 0.07 * amp;
      rz = Math.sin(phase * 0.5) * 0.04 * amp;
    } else if (meta.role === 'engine') {
      oy = hover * 0.13 * amp + 0.12 * amp;
      rx = -0.18 * amp + Math.sin(phase * 2) * 0.08 * amp;
    } else if (meta.role === 'limb') {
      // Tuck legs aerodynamically during flight
      oy = hover * 0.12 * amp + 0.12 * amp;
      rx = 0.28 * amp + Math.sin(phase - 0.8) * 0.08 * amp;
    } else {
      oy = hover * 0.14 * amp + 0.12 * amp;
      rx = Math.sin(phase - 0.4) * 0.09 * amp;
    }
  } else if (mode === 'surge') {
    // Non-human kinetic harmonic wave across radial/orbital assemblies
    const wave = Math.sin(phase + meta.partIndex * 0.65);
    const pulse = Math.cos(phase * 2 - meta.partIndex * 0.4);
    if (meta.role === 'core') {
      oy = Math.sin(phase) * 0.08 * amp;
      ry = Math.sin(phase * 0.5) * 0.22 * amp;
      sx = 1 + pulse * 0.04 * amp;
      sz = 1 + pulse * 0.04 * amp;
    } else {
      oy = wave * 0.09 * amp;
      ry = wave * 0.26 * amp;
      rz = sideSign * pulse * 0.22 * amp;
      rx = Math.cos(phase + meta.partIndex * 0.5) * 0.16 * amp;
    }
  }

  return {
    offset: [ox, oy, oz],
    rotation: [rx, ry, rz],
    scale: [sx, sy, sz],
  };
}

function applyEulerXYZ(
  v: [number, number, number],
  rot: [number, number, number]
): [number, number, number] {
  let [x, y, z] = v;
  const [rx, ry, rz] = rot;

  if (Math.abs(rx) > 1e-6) {
    const c = Math.cos(rx);
    const s = Math.sin(rx);
    const ny = y * c - z * s;
    const nz = y * s + z * c;
    y = ny;
    z = nz;
  }
  if (Math.abs(ry) > 1e-6) {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const nx = x * c + z * s;
    const nz = -x * s + z * c;
    x = nx;
    z = nz;
  }
  if (Math.abs(rz) > 1e-6) {
    const c = Math.cos(rz);
    const s = Math.sin(rz);
    const nx = x * c - y * s;
    const ny = x * s + y * c;
    x = nx;
    y = ny;
  }
  return [x, y, z];
}

/**
 * Bakes the current articulated kinetic pose permanently into the SemanticGenome's
 * node coordinates so the user can export the posed 3D mesh or re-run physics on it.
 */
export function bakeKineticPoseToGenome(
  genome: SemanticGenome,
  mode: KineticMotionMode,
  phase: number,
  amplitude: number
): SemanticGenome {
  if (mode === 'rest') return structuredClone(genome);

  const baked = structuredClone(genome);
  // Estimate Z center across all nodes
  let sumZ = 0;
  let count = 0;
  for (const p of baked.parts) {
    for (const n of p.nodes) {
      sumZ += n.pos[2];
      count++;
    }
  }
  const centerZ = count > 0 ? sumZ / count : 0;

  baked.parts.forEach((part, pIdx) => {
    if (part.nodes.length === 0) return;
    const root = part.nodes[0].pos;
    const meta: PartKineticMeta = {
      partId: part.id,
      instanceId: part.id,
      role: part.role,
      isMirrored: false,
      rootPos: [root[0], root[1], root[2]],
      centroid: [root[0], root[1], root[2]],
      partIndex: pIdx,
    };
    const xf = evaluatePartKineticTransform(meta, mode, phase, amplitude, centerZ);

    part.nodes.forEach((n) => {
      const rel: [number, number, number] = [
        (n.pos[0] - root[0]) * xf.scale[0],
        (n.pos[1] - root[1]) * xf.scale[1],
        (n.pos[2] - root[2]) * xf.scale[2],
      ];
      const rotRel = applyEulerXYZ(rel, xf.rotation);
      n.pos = [
        Number((root[0] + rotRel[0] + xf.offset[0]).toFixed(3)),
        Number((root[1] + rotRel[1] + xf.offset[1]).toFixed(3)),
        Number((root[2] + rotRel[2] + xf.offset[2]).toFixed(3)),
      ];
    });
  });

  baked.name = `${genome.name.split(' ')[0]} Posed`;
  return baked;
}
