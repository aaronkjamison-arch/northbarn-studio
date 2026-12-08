import type {
  CrossSectionType,
  GlobalCompilerMode,
  LatentModulators,
  PartRole,
  SemanticGenome,
  SemanticMaterial,
  SemanticNode,
  SemanticPart,
} from './semanticGenome';
import { DEFAULT_LATENT_MODULATORS } from './semanticGenome';

export interface CompiledPartMesh {
  partId: string;
  instanceId: string;
  name: string;
  role: PartRole;
  isMirrored: boolean;
  material: SemanticMaterial;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  centroid: [number, number, number];
  rootPos: [number, number, number];
  explodeOffset: [number, number, number];
  vertexCount: number;
  triangleCount: number;
}

export interface CompiledSkeletonNode {
  partId: string;
  nodeId: string;
  nodeIndex: number;
  isMirrored: boolean;
  isCutter?: boolean;
  pos: [number, number, number];
  radius: number;
}

export interface CompiledSkeletonBone {
  partId: string;
  isMirrored: boolean;
  isCutter?: boolean;
  a: [number, number, number];
  b: [number, number, number];
  radiusA: number;
  radiusB: number;
}

export interface CompiledCutterGuide {
  partId: string;
  instanceId: string;
  name: string;
  isMirrored: boolean;
  positions: Float32Array;
  indices: Uint32Array;
}

export interface CompiledAssembly {
  parts: CompiledPartMesh[];
  cutterGuides: CompiledCutterGuide[];
  skeletonNodes: CompiledSkeletonNode[];
  skeletonBones: CompiledSkeletonBone[];
  totalVertices: number;
  totalTriangles: number;
  groundShiftY: number;
  bounds: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
    center: [number, number, number];
  };
  compileTimeMs: number;
}

type Vec3 = [number, number, number];

function vAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function vSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function vScale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function vDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function vCross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function vLen(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
function vNorm(a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const l = vLen(a);
  if (l < 1e-8) return fallback;
  return [a[0] / l, a[1] / l, a[2] / l];
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function rotateY(v: Vec3, angle: number): Vec3 {
  if (Math.abs(angle) < 1e-7) return [v[0], v[1], v[2]];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/**
 * Applies continuous non-Euclidean helical torsion around the Y axis.
 */
function applyHelicalField(p: Vec3, helicalTwist: number): Vec3 {
  if (Math.abs(helicalTwist) < 1e-4) return p;
  const angle = (p[1] - 0.5) * helicalTwist * 0.72;
  return rotateY(p, angle);
}

/**
 * Evaluates a 2D cross-section contour (x, y) at angle theta in [0, 2*PI).
 */
function sampleCrossSection(
  profile: CrossSectionType,
  theta: number,
  aspect: number,
  sharpness: number,
  organicHardness: number
): [number, number] {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const effSharp = clamp(sharpness + organicHardness * 0.45, 0, 1);

  let px = c;
  let py = s;

  switch (profile) {
    case 'circle':
      px = c;
      py = s;
      break;
    case 'oval':
      px = c;
      py = s * 0.78;
      break;
    case 'box': {
      const n = lerp(2.2, 7.5, effSharp);
      const exp = 2 / n;
      px = Math.sign(c) * Math.pow(Math.abs(c), exp);
      py = Math.sign(s) * Math.pow(Math.abs(s), exp);
      break;
    }
    case 'hex': {
      const k = 6;
      const sector = (Math.PI * 2) / k;
      const local = (((theta % sector) + sector) % sector) - sector * 0.5;
      const rHex = Math.cos(sector * 0.5) / Math.max(0.2, Math.cos(local));
      const r = lerp(1.0, rHex, 0.45 + effSharp * 0.55);
      px = c * r;
      py = s * r;
      break;
    }
    case 'diamond': {
      const n = lerp(1.7, 1.08, effSharp);
      const exp = 2 / n;
      px = Math.sign(c) * Math.pow(Math.abs(c), exp) * 1.1;
      py = Math.sign(s) * Math.pow(Math.abs(s), exp) * 0.95;
      break;
    }
    case 'airfoil': {
      const u = (c + 1) * 0.5;
      const thickness = Math.pow(Math.max(0, u), 0.55) * (1 - 0.52 * u) * 1.38;
      px = c * 1.18;
      py = Math.sign(s) * Math.pow(Math.abs(s), 0.75) * thickness * 0.62;
      break;
    }
    case 'crescent': {
      const bend = 0.38 * (c * c - 0.5);
      px = c * 1.1;
      py = s * 0.58 + bend;
      break;
    }
  }

  if (organicHardness < 0) {
    const soft = -organicHardness * 0.55;
    px = lerp(px, c, soft);
    py = lerp(py, s, soft);
  }

  const clampedAspect = clamp(aspect, 0.3, 3.2);
  return [px * Math.sqrt(clampedAspect), py / Math.sqrt(clampedAspect)];
}

function catmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const t2 = t * t;
  const t3 = t2 * t;
  const out: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    out[i] =
      0.5 *
      (2 * p1[i] +
        (-p0[i] + p2[i]) * t +
        (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 +
        (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3);
  }
  return out;
}

function computeSmoothNormals(
  positions: Float32Array,
  indices: Uint32Array
): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;

    const ax = positions[i0];
    const ay = positions[i0 + 1];
    const az = positions[i0 + 2];

    const e1x = positions[i1] - ax;
    const e1y = positions[i1 + 1] - ay;
    const e1z = positions[i1 + 2] - az;

    const e2x = positions[i2] - ax;
    const e2y = positions[i2 + 1] - ay;
    const e2z = positions[i2 + 2] - az;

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
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (l > 1e-8) {
      normals[i] /= l;
      normals[i + 1] /= l;
      normals[i + 2] /= l;
    } else {
      normals[i] = 0;
      normals[i + 1] = 1;
      normals[i + 2] = 0;
    }
  }
  return normals;
}

/**
 * Generates golden-angle recursive phyllotaxis sub-branches from terminal appendage/crest parts
 * without burning any extra LLM tokens.
 */
function expandFractalParts(
  parts: SemanticPart[],
  fractalDepth: number
): SemanticPart[] {
  if (fractalDepth <= 0) return parts;
  const out: SemanticPart[] = [...parts];
  const goldenAngle = 2.399963229728653; // 137.508 deg in radians
  const branchRoles = new Set<PartRole>(['appendage', 'crest', 'sensor', 'limb']);

  let frontier = parts.filter((p) => branchRoles.has(p.role) && p.nodes.length >= 2);

  for (let level = 1; level <= Math.min(2, Math.round(fractalDepth)); level++) {
    const nextFrontier: SemanticPart[] = [];
    const branchCount = level === 1 ? 2 : 1;

    for (let pi = 0; pi < frontier.length && out.length < 28; pi++) {
      const src = frontier[pi];
      const tip = src.nodes[src.nodes.length - 1];
      const prev = src.nodes[src.nodes.length - 2];
      const dir = vNorm(vSub(tip.pos, prev.pos), [0, 1, 0]);
      const segLen = Math.max(0.18, vLen(vSub(tip.pos, prev.pos)) * 0.62);

      for (let b = 0; b < branchCount; b++) {
        const yaw = goldenAngle * (b + 1 + level * 2);
        const spreadDir = vNorm([
          dir[0] * 0.65 + Math.cos(yaw) * 0.52,
          dir[1] * 0.72 + 0.34,
          dir[2] * 0.65 + Math.sin(yaw) * 0.52,
        ]);
        const midPos = vAdd(tip.pos, vScale(spreadDir, segLen * 0.52));
        const endPos = vAdd(
          tip.pos,
          vScale(
            vNorm([spreadDir[0], spreadDir[1] + 0.2, spreadDir[2]]),
            segLen
          )
        );
        const child: SemanticPart = {
          id: `${src.id}_f${level}_${b}`,
          name: `${src.name} Sprout`,
          role: 'crest',
          mirrorX: src.mirrorX,
          topology: 'loft',
          blendSmoothness: src.blendSmoothness * 0.8,
          material: { ...src.material },
          nodes: [
            {
              id: `fn0`,
              pos: [...tip.pos] as Vec3,
              radius: Math.max(0.016, tip.radius * 0.85),
              aspect: tip.aspect ?? 1,
              profile: tip.profile ?? 'airfoil',
              sharpness: tip.sharpness ?? 0.4,
            },
            {
              id: `fn1`,
              pos: midPos,
              radius: Math.max(0.013, tip.radius * 0.58),
              aspect: tip.aspect ?? 1,
              profile: tip.profile ?? 'airfoil',
              sharpness: tip.sharpness ?? 0.5,
            },
            {
              id: `fn2`,
              pos: endPos,
              radius: Math.max(0.008, tip.radius * 0.24),
              aspect: 1,
              profile: 'diamond',
              sharpness: 0.7,
            },
          ],
        };
        out.push(child);
        nextFrontier.push(child);
      }
    }
    frontier = nextFrontier;
  }

  return out;
}

/**
 * Generates a watertight parallel-transport lofted quad-flow mesh for a node chain.
 */
function compileLoftPart(
  nodes: SemanticNode[],
  modulators: LatentModulators,
  mirrorSign: 1 | -1,
  radialAngle = 0
): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  const radialSegs = modulators.organicHardness > 0.55 ? 12 : 18;
  const subStepsPerSeg = 6;
  const capRings = 3;

  interface SpineSample {
    pos: Vec3;
    radius: number;
    aspect: number;
    roll: number;
    profile: CrossSectionType;
    sharpness: number;
    u: number;
  }

  const xformed = nodes.map((n, idx) => ({
    ...n,
    pos: [n.pos[0], n.pos[1], n.pos[2]] as Vec3,
    radius: Math.max(0.015, n.radius * modulators.massScale),
    aspect: n.aspect ?? 1.0,
    roll: (n.roll ?? 0) + modulators.helicalTwist * 0.25 * idx,
    profile: (n.profile ?? 'circle') as CrossSectionType,
    sharpness: n.sharpness ?? 0.2,
  }));

  const samples: SpineSample[] = [];
  const segCount = xformed.length - 1;
  for (let s = 0; s < segCount; s++) {
    const n0 = xformed[Math.max(0, s - 1)];
    const n1 = xformed[s];
    const n2 = xformed[s + 1];
    const n3 = xformed[Math.min(xformed.length - 1, s + 2)];

    const steps = s === segCount - 1 ? subStepsPerSeg + 1 : subStepsPerSeg;
    for (let k = 0; k < steps; k++) {
      const t = k / subStepsPerSeg;
      const u = (s + t) / segCount;
      const pos = catmullRom(n0.pos, n1.pos, n2.pos, n3.pos, t);
      const radius = lerp(n1.radius, n2.radius, t);
      const aspect = lerp(n1.aspect, n2.aspect, t);
      const roll = lerp(n1.roll, n2.roll, t);
      const sharpness = lerp(n1.sharpness, n2.sharpness, t);
      const profile = t < 0.5 ? n1.profile : n2.profile;
      samples.push({ pos, radius, aspect, roll, profile, sharpness, u });
    }
  }

  const tangents: Vec3[] = [];
  for (let i = 0; i < samples.length; i++) {
    const prev = samples[Math.max(0, i - 1)].pos;
    const next = samples[Math.min(samples.length - 1, i + 1)].pos;
    tangents.push(vNorm(vSub(next, prev), [0, 1, 0]));
  }

  const normalsFrame: Vec3[] = [];
  const binormalsFrame: Vec3[] = [];

  const t0 = tangents[0];
  const refUp: Vec3 = Math.abs(t0[1]) < 0.88 ? [0, 1, 0] : [0, 0, 1];
  let curB = vNorm(vCross(t0, refUp), [1, 0, 0]);
  let curN = vNorm(vCross(curB, t0), [0, 0, 1]);
  normalsFrame.push(curN);
  binormalsFrame.push(curB);

  for (let i = 1; i < samples.length; i++) {
    const prevT = tangents[i - 1];
    const currT = tangents[i];
    const axis = vCross(prevT, currT);
    const axisLen = vLen(axis);
    if (axisLen > 1e-6) {
      const k = vScale(axis, 1 / axisLen);
      const angle = Math.acos(clamp(vDot(prevT, currT), -1, 1));
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const dotKN = vDot(k, curN);
      const crossKN = vCross(k, curN);
      curN = vNorm(
        [
          curN[0] * cosA + crossKN[0] * sinA + k[0] * dotKN * (1 - cosA),
          curN[1] * cosA + crossKN[1] * sinA + k[1] * dotKN * (1 - cosA),
          curN[2] * cosA + crossKN[2] * sinA + k[2] * dotKN * (1 - cosA),
        ],
        curN
      );
    }
    curN = vNorm(vSub(curN, vScale(currT, vDot(curN, currT))), curN);
    curB = vNorm(vCross(currT, curN), curB);
    normalsFrame.push(curN);
    binormalsFrame.push(curB);
  }

  interface RingSpec {
    center: Vec3;
    right: Vec3;
    up: Vec3;
    radiusScale: number;
    sample: SpineSample;
  }

  const rings: RingSpec[] = [];

  const getBasis = (idx: number, roll: number): [Vec3, Vec3] => {
    const n = normalsFrame[idx];
    const b = binormalsFrame[idx];
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const right: Vec3 = [
      b[0] * cr + n[0] * sr,
      b[1] * cr + n[1] * sr,
      b[2] * cr + n[2] * sr,
    ];
    const up: Vec3 = [
      -b[0] * sr + n[0] * cr,
      -b[1] * sr + n[1] * cr,
      -b[2] * sr + n[2] * cr,
    ];
    return [right, up];
  };

  const startS = samples[0];
  const startT = tangents[0];
  const [startR, startU] = getBasis(0, startS.roll);
  const startCapDepth =
    startS.radius * lerp(0.75, 0.25, clamp((modulators.organicHardness + 1) * 0.5, 0, 1));
  for (let c = capRings; c >= 1; c--) {
    const phi = (c / capRings) * (Math.PI * 0.5);
    const rScale = Math.max(0.02, Math.cos(phi));
    const offset = Math.sin(phi) * startCapDepth;
    rings.push({
      center: vSub(startS.pos, vScale(startT, offset)),
      right: startR,
      up: startU,
      radiusScale: rScale,
      sample: startS,
    });
  }

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const [right, up] = getBasis(i, s.roll);
    rings.push({
      center: s.pos,
      right,
      up,
      radiusScale: 1.0,
      sample: s,
    });
  }

  const lastIdx = samples.length - 1;
  const endS = samples[lastIdx];
  const endT = tangents[lastIdx];
  const [endR, endU] = getBasis(lastIdx, endS.roll);
  const endCapDepth =
    endS.radius * lerp(0.75, 0.25, clamp((modulators.organicHardness + 1) * 0.5, 0, 1));
  for (let c = 1; c <= capRings; c++) {
    const phi = (c / capRings) * (Math.PI * 0.5);
    const rScale = Math.max(0.02, Math.cos(phi));
    const offset = Math.sin(phi) * endCapDepth;
    rings.push({
      center: vAdd(endS.pos, vScale(endT, offset)),
      right: endR,
      up: endU,
      radiusScale: rScale,
      sample: endS,
    });
  }

  const ringCount = rings.length;
  const cols = radialSegs + 1;
  const vertCount = ringCount * cols + 2;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let r = 0; r < ringCount; r++) {
    const ring = rings[r];
    const s = ring.sample;
    const rad = s.radius * ring.radiusScale;
    const harmonicAmp = modulators.harmonicAmp * 0.22 * ring.radiusScale;

    for (let j = 0; j <= radialSegs; j++) {
      const vFrac = j / radialSegs;
      const theta = vFrac * Math.PI * 2;
      const [cx, cy] = sampleCrossSection(
        s.profile,
        theta,
        s.aspect,
        s.sharpness,
        modulators.organicHardness
      );
      const eigen =
        harmonicAmp > 0.001
          ? 1 +
            harmonicAmp *
              (Math.sin(s.u * Math.PI * 8) * Math.cos(theta * 3) * 0.6 +
                Math.cos(theta * 5 - s.u * Math.PI * 6) * 0.4)
          : 1;
      const x =
        ring.center[0] +
        (ring.right[0] * cx + ring.up[0] * cy) * rad * eigen;
      const y =
        ring.center[1] +
        (ring.right[1] * cx + ring.up[1] * cy) * rad * eigen;
      const z =
        ring.center[2] +
        (ring.right[2] * cx + ring.up[2] * cy) * rad * eigen;

      const vi = r * cols + j;
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = y;
      positions[vi * 3 + 2] = z;
      uvs[vi * 2] = s.u;
      uvs[vi * 2 + 1] = vFrac;
    }
  }

  const startPoleIdx = ringCount * cols;
  const endPoleIdx = startPoleIdx + 1;
  const pStart = vSub(startS.pos, vScale(startT, startCapDepth));
  const pEnd = vAdd(endS.pos, vScale(endT, endCapDepth));

  positions[startPoleIdx * 3] = pStart[0];
  positions[startPoleIdx * 3 + 1] = pStart[1];
  positions[startPoleIdx * 3 + 2] = pStart[2];
  uvs[startPoleIdx * 2] = 0;
  uvs[startPoleIdx * 2 + 1] = 0.5;

  positions[endPoleIdx * 3] = pEnd[0];
  positions[endPoleIdx * 3 + 1] = pEnd[1];
  positions[endPoleIdx * 3 + 2] = pEnd[2];
  uvs[endPoleIdx * 2] = 1;
  uvs[endPoleIdx * 2 + 1] = 0.5;

  // Apply exact bilateral X-reflection, asymmetry tension, radial fold & helical torsion
  for (let i = 0; i < vertCount; i++) {
    let x = positions[i * 3] * mirrorSign;
    let y = positions[i * 3 + 1];
    let z = positions[i * 3 + 2];
    if (modulators.symmetryBreak > 0.001) {
      const wave = Math.sin(y * 2.4 + z * 1.3) * modulators.symmetryBreak * 0.11;
      x += wave;
      if (mirrorSign < 0) {
        y += wave * 0.3;
        z -= wave * 0.35;
      }
    }
    const warped = applyHelicalField(rotateY([x, y, z], radialAngle), modulators.helicalTwist);
    positions[i * 3] = warped[0];
    positions[i * 3 + 1] = warped[1];
    positions[i * 3 + 2] = warped[2];
  }

  const idxList: number[] = [];
  const pushTri = (a: number, b: number, c: number) => {
    if (mirrorSign < 0) {
      idxList.push(a, c, b);
    } else {
      idxList.push(a, b, c);
    }
  };

  for (let r = 0; r < ringCount - 1; r++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = r * cols + j;
      const b = (r + 1) * cols + j;
      const c = (r + 1) * cols + (j + 1);
      const d = r * cols + (j + 1);
      pushTri(a, c, b);
      pushTri(a, d, c);
    }
  }

  for (let j = 0; j < radialSegs; j++) {
    pushTri(startPoleIdx, j, j + 1);
  }
  const lastRingOffset = (ringCount - 1) * cols;
  for (let j = 0; j < radialSegs; j++) {
    pushTri(endPoleIdx, lastRingOffset + j + 1, lastRingOffset + j);
  }

  const indices = new Uint32Array(idxList);
  const normals = computeSmoothNormals(positions, indices);
  return { positions, normals, uvs, indices };
}

interface SdfCapsule {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  ra: number;
  rb: number;
  aspect: number;
  blendK?: number;
}

interface CutterCapsuleSet {
  capsules: SdfCapsule[];
  min: Vec3;
  max: Vec3;
  blendK: number;
}

function smin(a: number, b: number, k: number): number {
  if (k <= 1e-5) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0.0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Smooth CSG subtraction: carves b out of a with fillet radius k */
function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

function aabbIntersects(
  aMin: Vec3,
  aMax: Vec3,
  bMin: Vec3,
  bMax: Vec3
): boolean {
  return (
    aMin[0] <= bMax[0] &&
    aMax[0] >= bMin[0] &&
    aMin[1] <= bMax[1] &&
    aMax[1] >= bMin[1] &&
    aMin[2] <= bMax[2] &&
    aMax[2] >= bMin[2]
  );
}

function sdTaperedCapsule(
  px: number,
  py: number,
  pz: number,
  cap: SdfCapsule
): number {
  const pax = px - cap.ax;
  const pay = py - cap.ay;
  const paz = pz - cap.az;
  const bax = cap.bx - cap.ax;
  const bay = cap.by - cap.ay;
  const baz = cap.bz - cap.az;
  const baDot = bax * bax + bay * bay + baz * baz;
  const h = baDot > 1e-8 ? clamp((pax * bax + pay * bay + paz * baz) / baDot, 0, 1) : 0;
  const dx = (pax - bax * h) / Math.sqrt(cap.aspect);
  const dy = (pay - bay * h) * Math.sqrt(cap.aspect);
  const dz = paz - baz * h;
  const r = cap.ra + (cap.rb - cap.ra) * h;
  return Math.hypot(dx, dy, dz) - r;
}

/**
 * Compiles a smooth watertight quad-derived mesh from a Signed Distance Field
 * using Naive Surface Nets + analytical gradient normals + Taubin smoothing.
 */
export function compileSurfaceNetsPart(
  nodes: SemanticNode[],
  edges: [number, number][],
  blendK: number,
  modulators: LatentModulators,
  mirrorSign: 1 | -1,
  radialAngle = 0,
  resolution = 26,
  activeCutters: CutterCapsuleSet[] = [],
  maxGridAxis = Math.max(64, Math.min(264, Math.ceil(resolution * 1.65)))
): { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  const capsules: SdfCapsule[] = [];
  const xformed = nodes.map((n, idx) => {
    const symWave =
      modulators.symmetryBreak > 0.001
        ? Math.sin(idx * 1.45 + n.pos[1] * 2.1) * modulators.symmetryBreak * 0.12
        : 0;
    const basePos: Vec3 = [
      n.pos[0] * mirrorSign + symWave,
      n.pos[1] + (mirrorSign < 0 ? symWave * 0.35 : 0),
      n.pos[2] + (mirrorSign < 0 ? -symWave * 0.45 : symWave * 0.25),
    ];
    const twisted = applyHelicalField(rotateY(basePos, radialAngle), modulators.helicalTwist);
    return {
      x: twisted[0],
      y: twisted[1],
      z: twisted[2],
      r: Math.max(0.025, n.radius * modulators.massScale),
      aspect: clamp(n.aspect ?? 1.0, 0.45, 2.6),
    };
  });

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const [ia, ib] of edges) {
    const a = xformed[ia];
    const b = xformed[ib];
    if (!a || !b) continue;
    const cap: SdfCapsule = {
      ax: a.x,
      ay: a.y,
      az: a.z,
      bx: b.x,
      by: b.y,
      bz: b.z,
      ra: a.r,
      rb: b.r,
      aspect: (a.aspect + b.aspect) * 0.5,
    };
    capsules.push(cap);
    const padA = a.r * Math.max(1.2, Math.sqrt(a.aspect)) + blendK * 1.3;
    const padB = b.r * Math.max(1.2, Math.sqrt(b.aspect)) + blendK * 1.3;
    minX = Math.min(minX, a.x - padA, b.x - padB);
    minY = Math.min(minY, a.y - padA, b.y - padB);
    minZ = Math.min(minZ, a.z - padA, b.z - padB);
    maxX = Math.max(maxX, a.x + padA, b.x + padB);
    maxY = Math.max(maxY, a.y + padA, b.y + padB);
    maxZ = Math.max(maxZ, a.z + padA, b.z + padB);
  }

  const effK = clamp(blendK * (1 - modulators.organicHardness * 0.55), 0.02, 0.42);
  const eigenAmp = modulators.harmonicAmp * 0.045;

  const evalSdf = (x: number, y: number, z: number): number => {
    let d = 1e6;
    for (let i = 0; i < capsules.length; i++) {
      const dc = sdTaperedCapsule(x, y, z, capsules[i]);
      d = i === 0 ? dc : smin(d, dc, effK);
    }
    if (eigenAmp > 0.0005) {
      d +=
        eigenAmp *
        (Math.sin(x * 14) * Math.cos(y * 14) + Math.sin(z * 14) * Math.cos(x * 10)) *
        0.55;
    }
    // Apply smooth CSG boolean subtraction for any intersecting negative carve volumes
    for (let c = 0; c < activeCutters.length; c++) {
      const cutter = activeCutters[c];
      let dCut = 1e6;
      for (let j = 0; j < cutter.capsules.length; j++) {
        const dc = sdTaperedCapsule(x, y, z, cutter.capsules[j]);
        dCut = j === 0 ? dc : smin(dCut, dc, cutter.blendK);
      }
      const filletK = clamp(cutter.blendK * 0.55, 0.015, 0.08);
      d = smax(d, -dCut, filletK);
    }
    return d;
  };

  const sx = Math.max(0.1, maxX - minX);
  const sy = Math.max(0.1, maxY - minY);
  const sz = Math.max(0.1, maxZ - minZ);
  const maxSpan = Math.max(sx, sy, sz);
  const cellSize = maxSpan / resolution;
  const pad = cellSize * 2.2;
  minX -= pad;
  minY -= pad;
  minZ -= pad;
  maxX += pad;
  maxY += pad;
  maxZ += pad;

  const safeCap = Math.max(12, Math.min(320, Math.round(maxGridAxis)));
  const nx = Math.min(safeCap, Math.max(8, Math.ceil((maxX - minX) / cellSize) + 1));
  const ny = Math.min(safeCap, Math.max(8, Math.ceil((maxY - minY) / cellSize) + 1));
  const nz = Math.min(safeCap, Math.max(8, Math.ceil((maxZ - minZ) / cellSize) + 1));

  const dx = (maxX - minX) / (nx - 1);
  const dy = (maxY - minY) / (ny - 1);
  const dz = (maxZ - minZ) / (nz - 1);

  const gridIdx = (ix: number, iy: number, iz: number) => ix + nx * (iy + ny * iz);
  const field = new Float32Array(nx * ny * nz);

  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * dz;
    for (let iy = 0; iy < ny; iy++) {
      const y = minY + iy * dy;
      for (let ix = 0; ix < nx; ix++) {
        const x = minX + ix * dx;
        field[gridIdx(ix, iy, iz)] = evalSdf(x, y, z);
      }
    }
  }

  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const vertPos: number[] = [];

  const CUBE_CORNERS: [number, number, number][] = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ];
  const CUBE_EDGES: [number, number][] = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  const cornerVals = new Float32Array(8);
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const [ox, oy, oz] = CUBE_CORNERS[c];
          const val = field[gridIdx(ix + ox, iy + oy, iz + oz)];
          cornerVals[c] = val;
          if (val < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let sumX = 0;
        let sumY = 0;
        let sumZ = 0;
        let hits = 0;

        for (let e = 0; e < 12; e++) {
          const [c0, c1] = CUBE_EDGES[e];
          const v0 = cornerVals[c0];
          const v1 = cornerVals[c1];
          if ((v0 < 0) === (v1 < 0)) continue;
          const t = clamp(v0 / (v0 - v1), 0, 1);
          const p0 = CUBE_CORNERS[c0];
          const p1 = CUBE_CORNERS[c1];
          sumX += p0[0] + (p1[0] - p0[0]) * t;
          sumY += p0[1] + (p1[1] - p0[1]) * t;
          sumZ += p0[2] + (p1[2] - p0[2]) * t;
          hits++;
        }

        if (hits > 0) {
          const vid = vertPos.length / 3;
          cellVert[gridIdx(ix, iy, iz)] = vid;
          vertPos.push(
            minX + (ix + sumX / hits) * dx,
            minY + (iy + sumY / hits) * dy,
            minZ + (iz + sumZ / hits) * dz
          );
        }
      }
    }
  }

  const indicesList: number[] = [];
  const pushQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) {
      indicesList.push(a, c, b, a, d, c);
    } else {
      indicesList.push(a, b, c, a, c, d);
    }
  };

  for (let iz = 1; iz < nz - 1; iz++) {
    for (let iy = 1; iy < ny - 1; iy++) {
      for (let ix = 1; ix < nx - 1; ix++) {
        const v0 = field[gridIdx(ix, iy, iz)];
        if (ix < nx - 1) {
          const v1 = field[gridIdx(ix + 1, iy, iz)];
          if ((v0 < 0) !== (v1 < 0)) {
            pushQuad(
              cellVert[gridIdx(ix, iy - 1, iz - 1)],
              cellVert[gridIdx(ix, iy, iz - 1)],
              cellVert[gridIdx(ix, iy, iz)],
              cellVert[gridIdx(ix, iy - 1, iz)],
              v0 < 0
            );
          }
        }
        if (iy < ny - 1) {
          const v1 = field[gridIdx(ix, iy + 1, iz)];
          if ((v0 < 0) !== (v1 < 0)) {
            pushQuad(
              cellVert[gridIdx(ix - 1, iy, iz - 1)],
              cellVert[gridIdx(ix - 1, iy, iz)],
              cellVert[gridIdx(ix, iy, iz)],
              cellVert[gridIdx(ix, iy, iz - 1)],
              v0 < 0
            );
          }
        }
        if (iz < nz - 1) {
          const v1 = field[gridIdx(ix, iy, iz + 1)];
          if ((v0 < 0) !== (v1 < 0)) {
            pushQuad(
              cellVert[gridIdx(ix - 1, iy - 1, iz)],
              cellVert[gridIdx(ix, iy - 1, iz)],
              cellVert[gridIdx(ix, iy, iz)],
              cellVert[gridIdx(ix - 1, iy, iz)],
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
  if (vCount > 0 && indices.length > 0) {
    const accum = new Float32Array(positions.length);
    const deg = new Uint32Array(vCount);

    const smoothStep = (factor: number) => {
      accum.fill(0);
      deg.fill(0);
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i];
        const b = indices[i + 1];
        const c = indices[i + 2];
        const pairs: [number, number][] = [[a, b], [b, c], [c, a]];
        for (const [u, v] of pairs) {
          accum[u * 3] += positions[v * 3];
          accum[u * 3 + 1] += positions[v * 3 + 1];
          accum[u * 3 + 2] += positions[v * 3 + 2];
          deg[u]++;
          accum[v * 3] += positions[u * 3];
          accum[v * 3 + 1] += positions[u * 3 + 1];
          accum[v * 3 + 2] += positions[u * 3 + 2];
          deg[v]++;
        }
      }
      for (let i = 0; i < vCount; i++) {
        if (deg[i] === 0) continue;
        const inv = 1 / deg[i];
        positions[i * 3] += (accum[i * 3] * inv - positions[i * 3]) * factor;
        positions[i * 3 + 1] += (accum[i * 3 + 1] * inv - positions[i * 3 + 1]) * factor;
        positions[i * 3 + 2] += (accum[i * 3 + 2] * inv - positions[i * 3 + 2]) * factor;
      }
    };

    smoothStep(0.45);
    smoothStep(-0.42);
    smoothStep(0.32);
  }

  const eps = Math.min(dx, dy, dz) * 0.45;
  const normals = new Float32Array(positions.length);
  const uvs = new Float32Array(vCount * 2);
  for (let i = 0; i < vCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const gx = evalSdf(x + eps, y, z) - evalSdf(x - eps, y, z);
    const gy = evalSdf(x, y + eps, z) - evalSdf(x, y - eps, z);
    const gz = evalSdf(x, y, z + eps) - evalSdf(x, y, z - eps);
    const l = Math.hypot(gx, gy, gz);
    if (l > 1e-7) {
      normals[i * 3] = gx / l;
      normals[i * 3 + 1] = gy / l;
      normals[i * 3 + 2] = gz / l;
    } else {
      normals[i * 3] = 0;
      normals[i * 3 + 1] = 1;
      normals[i * 3 + 2] = 0;
    }
    uvs[i * 2] = (x - minX) / Math.max(0.01, maxX - minX);
    uvs[i * 2 + 1] = (y - minY) / Math.max(0.01, maxY - minY);
  }

  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    const e1x = positions[i1] - positions[i0];
    const e1y = positions[i1 + 1] - positions[i0 + 1];
    const e1z = positions[i1 + 2] - positions[i0 + 2];
    const e2x = positions[i2] - positions[i0];
    const e2y = positions[i2 + 1] - positions[i0 + 1];
    const e2z = positions[i2 + 2] - positions[i0 + 2];
    const fnx = e1y * e2z - e1z * e2y;
    const fny = e1z * e2x - e1x * e2z;
    const fnz = e1x * e2y - e1y * e2x;
    const avgNx = normals[i0] + normals[i1] + normals[i2];
    const avgNy = normals[i0 + 1] + normals[i1 + 1] + normals[i2 + 1];
    const avgNz = normals[i0 + 2] + normals[i1 + 2] + normals[i2 + 2];
    if (fnx * avgNx + fny * avgNy + fnz * avgNz < 0) {
      const tmp = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = tmp;
    }
  }

  return { positions, normals, uvs, indices };
}

function getPartEdges(part: SemanticPart): [number, number][] {
  if (part.edges && part.edges.length > 0) return part.edges;
  const edges: [number, number][] = [];
  for (let i = 0; i < part.nodes.length - 1; i++) {
    edges.push([i, i + 1]);
  }
  return edges;
}

/**
 * Compiles a complete SemanticGenome into grounded, watertight 3D part meshes
 * with Morphogenetic Field Operators (C_n radial symmetry, helical torsion,
 * harmonic eigen-fields, recursive phyllotaxis branching) and Dust3D skeleton data.
 */
export function compileSemanticGenome(
  genome: SemanticGenome,
  modulators: LatentModulators = DEFAULT_LATENT_MODULATORS,
  compilerMode: GlobalCompilerMode = 'hybrid'
): CompiledAssembly {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const compiledParts: CompiledPartMesh[] = [];
  const cutterGuides: CompiledCutterGuide[] = [];
  const skeletonNodes: CompiledSkeletonNode[] = [];
  const skeletonBones: CompiledSkeletonBone[] = [];

  const solidSourceParts = genome.parts.filter((p) => p.booleanOp !== 'subtract');
  const subtractSourceParts = genome.parts.filter((p) => p.booleanOp === 'subtract');

  const expandedParts = expandFractalParts(solidSourceParts, modulators.fractalDepth);
  const radialOrder = Math.max(1, Math.min(8, Math.round(modulators.radialSymmetry || 1)));

  // Helper to transform a node chain with mirror/symmetry/radial/helical operators
  const transformPartNodes = (
    nodes: SemanticNode[],
    sign: 1 | -1,
    radialAngle: number
  ) =>
    nodes.map((n, idx) => {
      const symWave =
        modulators.symmetryBreak > 0.001
          ? Math.sin(idx * 1.45 + n.pos[1] * 2.1) * modulators.symmetryBreak * 0.12
          : 0;
      const basePos: Vec3 = [
        n.pos[0] * sign + symWave,
        n.pos[1] + (sign < 0 ? symWave * 0.35 : 0),
        n.pos[2] + (sign < 0 ? -symWave * 0.45 : symWave * 0.25),
      ];
      return {
        pos: applyHelicalField(rotateY(basePos, radialAngle), modulators.helicalTwist),
        r: Math.max(0.02, n.radius * modulators.massScale),
        aspect: clamp(n.aspect ?? 1.0, 0.45, 2.6),
      };
    });

  // 1. Pre-collect all negative Boolean Carve volumes + their visual guides & skeleton handles
  const allCutterSets: CutterCapsuleSet[] = [];
  for (const cutter of subtractSourceParts) {
    if (cutter.nodes.length < 2) continue;
    const edges = getPartEdges(cutter);
    const copies = radialOrder > 1 ? radialOrder : 1;
    const mirrorSigns: (1 | -1)[] =
      copies > 1 ? [1] : cutter.mirrorX ? [1, -1] : [1];

    for (let cIdx = 0; cIdx < copies; cIdx++) {
      const radialAngle = copies > 1 ? (cIdx / copies) * Math.PI * 2 : 0;
      for (const sign of mirrorSigns) {
        const isMirrored = sign < 0 || cIdx > 0;
        const xformed = transformPartNodes(cutter.nodes, sign, radialAngle);
        const capsules: SdfCapsule[] = [];
        let minX = Infinity;
        let minY = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let maxZ = -Infinity;

        for (const [ia, ib] of edges) {
          const a = xformed[ia];
          const b = xformed[ib];
          if (!a || !b) continue;
          capsules.push({
            ax: a.pos[0],
            ay: a.pos[1],
            az: a.pos[2],
            bx: b.pos[0],
            by: b.pos[1],
            bz: b.pos[2],
            ra: a.r,
            rb: b.r,
            aspect: (a.aspect + b.aspect) * 0.5,
          });
          const padA = a.r * Math.max(1.25, Math.sqrt(a.aspect)) + cutter.blendSmoothness;
          const padB = b.r * Math.max(1.25, Math.sqrt(b.aspect)) + cutter.blendSmoothness;
          minX = Math.min(minX, a.pos[0] - padA, b.pos[0] - padB);
          minY = Math.min(minY, a.pos[1] - padA, b.pos[1] - padB);
          minZ = Math.min(minZ, a.pos[2] - padA, b.pos[2] - padB);
          maxX = Math.max(maxX, a.pos[0] + padA, b.pos[0] + padB);
          maxY = Math.max(maxY, a.pos[1] + padA, b.pos[1] + padB);
          maxZ = Math.max(maxZ, a.pos[2] + padA, b.pos[2] + padB);
        }

        if (capsules.length > 0) {
          allCutterSets.push({
            capsules,
            min: [minX, minY, minZ],
            max: [maxX, maxY, maxZ],
            blendK: cutter.blendSmoothness,
          });
        }

        // Lightweight translucent cutter guide mesh (so users can see/position carve volumes)
        const guideLoft = compileLoftPart(cutter.nodes, modulators, sign, radialAngle);
        const instanceSuffix =
          copies > 1 ? `_r${cIdx}` : sign < 0 ? '_mirror' : '';
        cutterGuides.push({
          partId: cutter.id,
          instanceId: `${cutter.id}${instanceSuffix}`,
          name: cutter.name,
          isMirrored,
          positions: guideLoft.positions,
          indices: guideLoft.indices,
        });

        if (cIdx < 2) {
          cutter.nodes.forEach((n, idx) => {
            skeletonNodes.push({
              partId: cutter.id,
              nodeId: n.id,
              nodeIndex: idx,
              isMirrored,
              isCutter: true,
              pos: [...xformed[idx].pos],
              radius: xformed[idx].r,
            });
          });
          for (const [ia, ib] of edges) {
            if (xformed[ia] && xformed[ib]) {
              skeletonBones.push({
                partId: cutter.id,
                isMirrored,
                isCutter: true,
                a: [...xformed[ia].pos],
                b: [...xformed[ib].pos],
                radiusA: xformed[ia].r,
                radiusB: xformed[ib].r,
              });
            }
          }
        }
      }
    }
  }

  // 2. Compile solid parts (upgrading any part intersected by a negative carve cutter to CSG Surface Nets)
  for (const part of expandedParts) {
    if (part.nodes.length < 2) continue;
    const edges = getPartEdges(part);

    let avgRadialDist = 0;
    for (const n of part.nodes) {
      avgRadialDist += Math.hypot(n.pos[0], n.pos[2]);
    }
    avgRadialDist /= part.nodes.length;
    const isCenteredSpire = part.role === 'core' && avgRadialDist < 0.14;
    const copies = radialOrder > 1 && !isCenteredSpire ? radialOrder : 1;
    const mirrorSigns: (1 | -1)[] =
      copies > 1 ? [1] : part.mirrorX ? [1, -1] : [1];

    for (let cIdx = 0; cIdx < copies; cIdx++) {
      const radialAngle = copies > 1 ? (cIdx / copies) * Math.PI * 2 : 0;

      for (const sign of mirrorSigns) {
        const isMirrored = sign < 0 || cIdx > 0;
        const xformed = transformPartNodes(part.nodes, sign, radialAngle);

        // Compute conservative part AABB to check cutter intersections
        let pMinX = Infinity;
        let pMinY = Infinity;
        let pMinZ = Infinity;
        let pMaxX = -Infinity;
        let pMaxY = -Infinity;
        let pMaxZ = -Infinity;
        for (const pt of xformed) {
          const pad = pt.r * Math.max(1.25, Math.sqrt(pt.aspect)) + part.blendSmoothness;
          pMinX = Math.min(pMinX, pt.pos[0] - pad);
          pMinY = Math.min(pMinY, pt.pos[1] - pad);
          pMinZ = Math.min(pMinZ, pt.pos[2] - pad);
          pMaxX = Math.max(pMaxX, pt.pos[0] + pad);
          pMaxY = Math.max(pMaxY, pt.pos[1] + pad);
          pMaxZ = Math.max(pMaxZ, pt.pos[2] + pad);
        }

        const activeCutters =
          allCutterSets.length > 0
            ? allCutterSets.filter((c) =>
                aabbIntersects([pMinX, pMinY, pMinZ], [pMaxX, pMaxY, pMaxZ], c.min, c.max)
              )
            : [];

        const useSdf =
          activeCutters.length > 0 ||
          compilerMode === 'sdf_smooth' ||
          (compilerMode === 'hybrid' && part.topology === 'sdf_smooth' && copies === 1);

        const sdfRes =
          activeCutters.length > 0 ? 28 : compilerMode === 'sdf_smooth' ? 26 : 22;

        const meshData = useSdf
          ? compileSurfaceNetsPart(
              part.nodes,
              edges,
              part.blendSmoothness,
              modulators,
              sign,
              radialAngle,
              sdfRes,
              activeCutters
            )
          : compileLoftPart(part.nodes, modulators, sign, radialAngle);

        const finalMesh =
          meshData.indices.length > 0
            ? meshData
            : compileLoftPart(part.nodes, modulators, sign, radialAngle);

        let cx = 0;
        let cy = 0;
        let cz = 0;
        const vCount = finalMesh.positions.length / 3;
        for (let i = 0; i < vCount; i++) {
          cx += finalMesh.positions[i * 3];
          cy += finalMesh.positions[i * 3 + 1];
          cz += finalMesh.positions[i * 3 + 2];
        }
        if (vCount > 0) {
          cx /= vCount;
          cy /= vCount;
          cz /= vCount;
        }

        const instanceSuffix =
          copies > 1 ? `_r${cIdx}` : sign < 0 ? '_mirror' : '';

        const rootPos: Vec3 = [...xformed[0].pos];

        compiledParts.push({
          partId: part.id,
          instanceId: `${part.id}${instanceSuffix}`,
          name:
            copies > 1
              ? `${part.name} #${cIdx + 1}`
              : sign < 0
                ? `${part.name} (L)`
                : part.name,
          role: part.role,
          isMirrored,
          material: { ...part.material },
          positions: finalMesh.positions,
          normals: finalMesh.normals,
          uvs: finalMesh.uvs,
          indices: finalMesh.indices,
          centroid: [cx, cy, cz],
          rootPos,
          explodeOffset: [0, 0, 0],
          vertexCount: vCount,
          triangleCount: finalMesh.indices.length / 3,
        });

        if (cIdx < 2) {
          part.nodes.forEach((n, idx) => {
            skeletonNodes.push({
              partId: part.id,
              nodeId: n.id,
              nodeIndex: idx,
              isMirrored,
              isCutter: false,
              pos: [...xformed[idx].pos],
              radius: xformed[idx].r,
            });
          });

          for (const [ia, ib] of edges) {
            if (xformed[ia] && xformed[ib]) {
              skeletonBones.push({
                partId: part.id,
                isMirrored,
                isCutter: false,
                a: [...xformed[ia].pos],
                b: [...xformed[ib].pos],
                radiusA: xformed[ia].r,
                radiusB: xformed[ib].r,
              });
            }
          }
        }
      }
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const p of compiledParts) {
    for (let i = 0; i < p.positions.length; i += 3) {
      const x = p.positions[i];
      const y = p.positions[i + 1];
      const z = p.positions[i + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }

  if (!Number.isFinite(minY)) {
    minX = minY = minZ = 0;
    maxX = maxY = maxZ = 1;
  }

  const groundShiftY = -minY;
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5 + groundShiftY;
  const centerZ = (minZ + maxZ) * 0.5;

  let totalVertices = 0;
  let totalTriangles = 0;

  for (const p of compiledParts) {
    for (let i = 1; i < p.positions.length; i += 3) {
      p.positions[i] += groundShiftY;
    }
    p.centroid[1] += groundShiftY;
    p.rootPos[1] += groundShiftY;

    const dx = p.centroid[0] - centerX;
    const dy = p.centroid[1] - centerY;
    const dz = p.centroid[2] - centerZ;
    const roleBoost =
      p.role === 'core' ? 0.15 : p.role === 'armor' || p.role === 'crest' ? 1.25 : 0.95;
    p.explodeOffset = [dx * roleBoost, dy * roleBoost * 0.85, dz * roleBoost];

    totalVertices += p.vertexCount;
    totalTriangles += p.triangleCount;
  }

  for (const g of cutterGuides) {
    for (let i = 1; i < g.positions.length; i += 3) {
      g.positions[i] += groundShiftY;
    }
  }
  for (const n of skeletonNodes) {
    n.pos[1] += groundShiftY;
  }
  for (const b of skeletonBones) {
    b.a[1] += groundShiftY;
    b.b[1] += groundShiftY;
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    parts: compiledParts,
    cutterGuides,
    skeletonNodes,
    skeletonBones,
    totalVertices,
    totalTriangles,
    groundShiftY,
    bounds: {
      min: [minX, 0, minZ],
      max: [maxX, maxY + groundShiftY, maxZ],
      size: [maxX - minX, maxY - minY, maxZ - minZ],
      center: [centerX, centerY, centerZ],
    },
    compileTimeMs: Math.max(1, Math.round(t1 - t0)),
  };
}
