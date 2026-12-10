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

const RADIAL_TRIG_CACHE = new Map<number, { cos: Float64Array; sin: Float64Array }>();

function getRadialTrig(radialSegs: number): { cos: Float64Array; sin: Float64Array } {
  let entry = RADIAL_TRIG_CACHE.get(radialSegs);
  if (!entry) {
    const cols = radialSegs + 1;
    const cos = new Float64Array(cols);
    const sin = new Float64Array(cols);
    const step = (Math.PI * 2) / radialSegs;
    for (let j = 0; j <= radialSegs; j++) {
      const theta = j * step;
      cos[j] = Math.cos(theta);
      sin[j] = Math.sin(theta);
    }
    entry = { cos, sin };
    RADIAL_TRIG_CACHE.set(radialSegs, entry);
  }
  return entry;
}

/**
 * Evaluates a 2D cross-section contour (x, y) at angle theta in [0, 2*PI).
 */
function sampleCrossSectionXY(
  profile: CrossSectionType,
  theta: number,
  c: number,
  s: number,
  sqrtAspect: number,
  invSqrtAspect: number,
  sharpness: number,
  organicHardness: number,
  out: Float64Array
): void {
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
      const sector = (Math.PI * 2) / 6;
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
    default: {
      const unknownProfile: never = profile;
      throw new Error(
        `Unknown cross-section profile "${String(unknownProfile)}" in sampleCrossSectionXY.`
      );
    }
  }

  if (organicHardness < 0) {
    const soft = -organicHardness * 0.55;
    px = lerp(px, c, soft);
    py = lerp(py, s, soft);
  }

  out[0] = px * sqrtAspect;
  out[1] = py * invSqrtAspect;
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
    const nx = normals[i];
    const ny = normals[i + 1];
    const nz = normals[i + 2];
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l > 1e-8) {
      const invL = 1 / l;
      normals[i] = nx * invL;
      normals[i + 1] = ny * invL;
      normals[i + 2] = nz * invL;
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
  const { cos: cosTable, sin: sinTable } = getRadialTrig(radialSegs);
  const invRadialSegs = 1 / radialSegs;
  const thetaStep = Math.PI * 2 * invRadialSegs;
  const csOut = new Float64Array(2);
  const ringCx = new Float64Array(cols);
  const ringCy = new Float64Array(cols);
  let prevProfile: CrossSectionType | null = null;
  let prevSharpness = NaN;
  let prevAspect = NaN;

  for (let r = 0; r < ringCount; r++) {
    const ring = rings[r];
    const s = ring.sample;
    const rad = s.radius * ring.radiusScale;
    const harmonicAmp = modulators.harmonicAmp * 0.22 * ring.radiusScale;
    const hasHarmonic = harmonicAmp > 0.001;
    const rc0 = ring.center[0];
    const rc1 = ring.center[1];
    const rc2 = ring.center[2];
    const rr0 = ring.right[0];
    const rr1 = ring.right[1];
    const rr2 = ring.right[2];
    const ru0 = ring.up[0];
    const ru1 = ring.up[1];
    const ru2 = ring.up[2];
    const rowBase = r * cols;

    if (
      s.profile !== prevProfile ||
      s.sharpness !== prevSharpness ||
      s.aspect !== prevAspect
    ) {
      prevProfile = s.profile;
      prevSharpness = s.sharpness;
      prevAspect = s.aspect;
      const clampedAspect = clamp(s.aspect, 0.3, 3.2);
      const sqrtAspect = Math.sqrt(clampedAspect);
      const invSqrtAspect = 1 / sqrtAspect;
      for (let j = 0; j <= radialSegs; j++) {
        sampleCrossSectionXY(
          s.profile,
          j * thetaStep,
          cosTable[j],
          sinTable[j],
          sqrtAspect,
          invSqrtAspect,
          s.sharpness,
          modulators.organicHardness,
          csOut
        );
        ringCx[j] = csOut[0];
        ringCy[j] = csOut[1];
      }
    }

    if (hasHarmonic) {
      const sinSu8 = Math.sin(s.u * Math.PI * 8) * 0.6;
      const su6 = s.u * Math.PI * 6;
      for (let j = 0; j <= radialSegs; j++) {
        const theta = j * thetaStep;
        const cx = ringCx[j];
        const cy = ringCy[j];
        const scale =
          rad *
          (1 +
            harmonicAmp *
              (sinSu8 * Math.cos(theta * 3) + Math.cos(theta * 5 - su6) * 0.4));
        const vi = rowBase + j;
        const vi3 = vi * 3;
        positions[vi3] = rc0 + (rr0 * cx + ru0 * cy) * scale;
        positions[vi3 + 1] = rc1 + (rr1 * cx + ru1 * cy) * scale;
        positions[vi3 + 2] = rc2 + (rr2 * cx + ru2 * cy) * scale;
        uvs[vi * 2] = s.u;
        uvs[vi * 2 + 1] = j * invRadialSegs;
      }
    } else {
      for (let j = 0; j <= radialSegs; j++) {
        const cx = ringCx[j];
        const cy = ringCy[j];
        const vi = rowBase + j;
        const vi3 = vi * 3;
        positions[vi3] = rc0 + (rr0 * cx + ru0 * cy) * rad;
        positions[vi3 + 1] = rc1 + (rr1 * cx + ru1 * cy) * rad;
        positions[vi3 + 2] = rc2 + (rr2 * cx + ru2 * cy) * rad;
        uvs[vi * 2] = s.u;
        uvs[vi * 2 + 1] = j * invRadialSegs;
      }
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
  const hasSymBreak = modulators.symmetryBreak > 0.001;
  const hasRadialRot = Math.abs(radialAngle) >= 1e-7;
  const cosRad = hasRadialRot ? Math.cos(radialAngle) : 1;
  const sinRad = hasRadialRot ? Math.sin(radialAngle) : 0;
  const hasHelical = Math.abs(modulators.helicalTwist) >= 1e-4;
  if (mirrorSign < 0 || hasSymBreak || hasRadialRot || hasHelical) {
    for (let i = 0; i < vertCount; i++) {
      const i3 = i * 3;
      let x = positions[i3] * mirrorSign;
      let y = positions[i3 + 1];
      let z = positions[i3 + 2];
      if (hasSymBreak) {
        const wave = Math.sin(y * 2.4 + z * 1.3) * modulators.symmetryBreak * 0.11;
        x += wave;
        if (mirrorSign < 0) {
          y += wave * 0.3;
          z -= wave * 0.35;
        }
      }
      if (hasRadialRot) {
        const rx = x * cosRad + z * sinRad;
        const rz = -x * sinRad + z * cosRad;
        x = rx;
        z = rz;
      }
      if (hasHelical) {
        const angle = (y - 0.5) * modulators.helicalTwist * 0.72;
        const ch = Math.cos(angle);
        const sh = Math.sin(angle);
        const hx = x * ch + z * sh;
        const hz = -x * sh + z * ch;
        x = hx;
        z = hz;
      }
      positions[i3] = x;
      positions[i3 + 1] = y;
      positions[i3 + 2] = z;
    }
  }

  const totalIndices = ((ringCount - 1) * radialSegs * 2 + radialSegs * 2) * 3;
  const indices = new Uint32Array(totalIndices);
  let idxPtr = 0;

  if (mirrorSign < 0) {
    for (let r = 0; r < ringCount - 1; r++) {
      const rowA = r * cols;
      const rowB = (r + 1) * cols;
      for (let j = 0; j < radialSegs; j++) {
        const a = rowA + j;
        const b = rowB + j;
        const c = rowB + j + 1;
        const d = rowA + j + 1;
        indices[idxPtr++] = a;
        indices[idxPtr++] = b;
        indices[idxPtr++] = c;
        indices[idxPtr++] = a;
        indices[idxPtr++] = c;
        indices[idxPtr++] = d;
      }
    }
    for (let j = 0; j < radialSegs; j++) {
      indices[idxPtr++] = startPoleIdx;
      indices[idxPtr++] = j + 1;
      indices[idxPtr++] = j;
    }
    const lastRingOffset = (ringCount - 1) * cols;
    for (let j = 0; j < radialSegs; j++) {
      indices[idxPtr++] = endPoleIdx;
      indices[idxPtr++] = lastRingOffset + j;
      indices[idxPtr++] = lastRingOffset + j + 1;
    }
  } else {
    for (let r = 0; r < ringCount - 1; r++) {
      const rowA = r * cols;
      const rowB = (r + 1) * cols;
      for (let j = 0; j < radialSegs; j++) {
        const a = rowA + j;
        const b = rowB + j;
        const c = rowB + j + 1;
        const d = rowA + j + 1;
        indices[idxPtr++] = a;
        indices[idxPtr++] = c;
        indices[idxPtr++] = b;
        indices[idxPtr++] = a;
        indices[idxPtr++] = d;
        indices[idxPtr++] = c;
      }
    }
    for (let j = 0; j < radialSegs; j++) {
      indices[idxPtr++] = startPoleIdx;
      indices[idxPtr++] = j;
      indices[idxPtr++] = j + 1;
    }
    const lastRingOffset = (ringCount - 1) * cols;
    for (let j = 0; j < radialSegs; j++) {
      indices[idxPtr++] = endPoleIdx;
      indices[idxPtr++] = lastRingOffset + j + 1;
      indices[idxPtr++] = lastRingOffset + j;
    }
  }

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

const CUBE_CORNERS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];

const CUBE_EDGES: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const SURFACE_NETS_BLOCK_SIZE = 4;
const MAX_SAFE_LIPSCHITZ = 8.0;

interface PreparedSdfCapsule {
  ax: number;
  ay: number;
  az: number;
  bax: number;
  bay: number;
  baz: number;
  baDot: number;
  invBaDot: number;
  ra: number;
  dr: number;
  sqrtAspect: number;
  invSqrtAspect: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  lipschitz: number;
  degenerate: boolean;
}

interface PreparedCutterSet {
  capsules: PreparedSdfCapsule[];
  blendK: number;
  filletK: number;
  blendPad: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  maxSqrtAspect: number;
  maxInvSqrtAspect: number;
  maxLipschitz: number;
  hasDegenerate: boolean;
}

function prepareSdfCapsule(cap: SdfCapsule): PreparedSdfCapsule {
  const bax = cap.bx - cap.ax;
  const bay = cap.by - cap.ay;
  const baz = cap.bz - cap.az;
  const baDot = bax * bax + bay * bay + baz * baz;
  const degenerate = baDot <= 1e-8;
  const invBaDot = degenerate ? 0 : 1 / baDot;
  const sqrtAspect = Math.sqrt(cap.aspect);
  const invSqrtAspect = 1 / sqrtAspect;
  const dr = cap.rb - cap.ra;
  const maxRadius = Math.max(cap.ra, cap.rb);
  const segMinX = Math.min(cap.ax, cap.bx);
  const segMaxX = Math.max(cap.ax, cap.bx);
  const segMinY = Math.min(cap.ay, cap.by);
  const segMaxY = Math.max(cap.ay, cap.by);
  const segMinZ = Math.min(cap.az, cap.bz);
  const segMaxZ = Math.max(cap.az, cap.bz);
  const maxScale = Math.max(sqrtAspect, invSqrtAspect, 1);
  const lipschitz = degenerate
    ? Infinity
    : maxScale + Math.abs(dr) / Math.sqrt(baDot);

  return {
    ax: cap.ax,
    ay: cap.ay,
    az: cap.az,
    bax,
    bay,
    baz,
    baDot,
    invBaDot,
    ra: cap.ra,
    dr,
    sqrtAspect,
    invSqrtAspect,
    minX: segMinX - maxRadius * sqrtAspect,
    maxX: segMaxX + maxRadius * sqrtAspect,
    minY: segMinY - maxRadius * invSqrtAspect,
    maxY: segMaxY + maxRadius * invSqrtAspect,
    minZ: segMinZ - maxRadius,
    maxZ: segMaxZ + maxRadius,
    lipschitz,
    degenerate,
  };
}

function prepareCutterSet(cutter: CutterCapsuleSet): PreparedCutterSet {
  const capsules: PreparedSdfCapsule[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let maxSqrtAspect = 1;
  let maxInvSqrtAspect = 1;
  let maxLipschitz = 0;
  let hasDegenerate = false;

  for (let i = 0; i < cutter.capsules.length; i++) {
    const p = prepareSdfCapsule(cutter.capsules[i]);
    capsules.push(p);
    if (p.minX < minX) minX = p.minX;
    if (p.minY < minY) minY = p.minY;
    if (p.minZ < minZ) minZ = p.minZ;
    if (p.maxX > maxX) maxX = p.maxX;
    if (p.maxY > maxY) maxY = p.maxY;
    if (p.maxZ > maxZ) maxZ = p.maxZ;
    if (p.sqrtAspect > maxSqrtAspect) maxSqrtAspect = p.sqrtAspect;
    if (p.invSqrtAspect > maxInvSqrtAspect) maxInvSqrtAspect = p.invSqrtAspect;
    if (p.lipschitz > maxLipschitz) maxLipschitz = p.lipschitz;
    if (p.degenerate) hasDegenerate = true;
  }

  const blendK = cutter.blendK;
  const filletK = clamp(blendK * 0.55, 0.015, 0.08);
  const blendPad = Math.max(0, capsules.length - 1) * 0.25 * Math.max(0, blendK);

  return {
    capsules,
    blendK,
    filletK,
    blendPad,
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    maxSqrtAspect,
    maxInvSqrtAspect,
    maxLipschitz,
    hasDegenerate,
  };
}

function sdTaperedCapsule(
  px: number,
  py: number,
  pz: number,
  cap: PreparedSdfCapsule
): number {
  const pax = px - cap.ax;
  const pay = py - cap.ay;
  const paz = pz - cap.az;
  let h = 0;
  if (cap.invBaDot > 0) {
    h = (pax * cap.bax + pay * cap.bay + paz * cap.baz) * cap.invBaDot;
    if (h < 0) h = 0;
    else if (h > 1) h = 1;
  }
  const dx = (pax - cap.bax * h) * cap.invSqrtAspect;
  const dy = (pay - cap.bay * h) * cap.sqrtAspect;
  const dz = paz - cap.baz * h;
  const r = cap.ra + cap.dr * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

function evaluatePreparedSdf(
  x: number,
  y: number,
  z: number,
  capsules: PreparedSdfCapsule[],
  effK: number,
  hasEigen: boolean,
  eigenAmp: number,
  preparedCutters: PreparedCutterSet[]
): number {
  let d = 1e6;
  const capCount = capsules.length;
  if (capCount > 0) {
    d = sdTaperedCapsule(x, y, z, capsules[0]);
    for (let i = 1; i < capCount; i++) {
      const cap = capsules[i];
      const threshold = d + effK;
      const margin = threshold > 0 ? threshold : 0;
      if (
        x < cap.minX - margin * cap.sqrtAspect ||
        x > cap.maxX + margin * cap.sqrtAspect ||
        y < cap.minY - margin * cap.invSqrtAspect ||
        y > cap.maxY + margin * cap.invSqrtAspect ||
        z < cap.minZ - margin ||
        z > cap.maxZ + margin
      ) {
        continue;
      }
      const dc = sdTaperedCapsule(x, y, z, cap);
      d = smin(d, dc, effK);
    }
  }
  if (!hasEigen && preparedCutters.length === 0) {
    return d;
  }
  if (hasEigen) {
    d +=
      eigenAmp *
      (Math.sin(x * 14) * Math.cos(y * 14) + Math.sin(z * 14) * Math.cos(x * 10)) *
      0.55;
  }
  for (let c = 0; c < preparedCutters.length; c++) {
    const cutter = preparedCutters[c];
    const cutThreshold = -d + cutter.filletK + cutter.blendPad;
    const cutMargin = cutThreshold > 0 ? cutThreshold : 0;
    if (
      x < cutter.minX - cutMargin * cutter.maxSqrtAspect ||
      x > cutter.maxX + cutMargin * cutter.maxSqrtAspect ||
      y < cutter.minY - cutMargin * cutter.maxInvSqrtAspect ||
      y > cutter.maxY + cutMargin * cutter.maxInvSqrtAspect ||
      z < cutter.minZ - cutMargin ||
      z > cutter.maxZ + cutMargin
    ) {
      continue;
    }
    const cCaps = cutter.capsules;
    let dCut = sdTaperedCapsule(x, y, z, cCaps[0]);
    for (let j = 1; j < cCaps.length; j++) {
      const cap = cCaps[j];
      const capThreshold = dCut + cutter.blendK;
      const capMargin = capThreshold > 0 ? capThreshold : 0;
      if (
        x < cap.minX - capMargin * cap.sqrtAspect ||
        x > cap.maxX + capMargin * cap.sqrtAspect ||
        y < cap.minY - capMargin * cap.invSqrtAspect ||
        y > cap.maxY + capMargin * cap.invSqrtAspect ||
        z < cap.minZ - capMargin ||
        z > cap.maxZ + capMargin
      ) {
        continue;
      }
      const dc = sdTaperedCapsule(x, y, z, cap);
      dCut = smin(dCut, dc, cutter.blendK);
    }
    d = smax(d, -dCut, cutter.filletK);
  }
  return d;
}

let snScratchCap = 0;
let snField = new Float32Array(0);
let snCellVert = new Int32Array(0);
let snCellStamp = new Uint32Array(0);
let snEvalStamp = new Uint32Array(0);
let snCurrentStamp = 0;
const snCornerVals = new Float32Array(8);

function ensureSurfaceNetsScratch(size: number): number {
  if (size > snScratchCap) {
    snScratchCap = size;
    snField = new Float32Array(size);
    snCellVert = new Int32Array(size);
    snCellStamp = new Uint32Array(size);
    snEvalStamp = new Uint32Array(size);
    snCurrentStamp = 1;
    return 1;
  }
  snCurrentStamp = (snCurrentStamp + 1) >>> 0;
  if (snCurrentStamp === 0) {
    snCellStamp.fill(0);
    snEvalStamp.fill(0);
    snCurrentStamp = 1;
  }
  return snCurrentStamp;
}

function taubinSmoothStep(
  positions: Float32Array,
  indices: Uint32Array,
  vCount: number,
  accum: Float32Array,
  deg: Uint32Array,
  factor: number
): void {
  accum.fill(0);
  deg.fill(0);
  const idxLen = indices.length;
  for (let i = 0; i < idxLen; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    const a3 = a * 3;
    const b3 = b * 3;
    const c3 = c * 3;
    const ax = positions[a3];
    const ay = positions[a3 + 1];
    const az = positions[a3 + 2];
    const bx = positions[b3];
    const by = positions[b3 + 1];
    const bz = positions[b3 + 2];
    const cx = positions[c3];
    const cy = positions[c3 + 1];
    const cz = positions[c3 + 2];

    accum[a3] += bx + cx;
    accum[a3 + 1] += by + cy;
    accum[a3 + 2] += bz + cz;
    deg[a] += 2;

    accum[b3] += ax + cx;
    accum[b3 + 1] += ay + cy;
    accum[b3 + 2] += az + cz;
    deg[b] += 2;

    accum[c3] += ax + bx;
    accum[c3 + 1] += ay + by;
    accum[c3 + 2] += az + bz;
    deg[c] += 2;
  }
  for (let i = 0; i < vCount; i++) {
    const d = deg[i];
    if (d === 0) continue;
    const inv = 1 / d;
    const i3 = i * 3;
    positions[i3] += (accum[i3] * inv - positions[i3]) * factor;
    positions[i3 + 1] += (accum[i3 + 1] * inv - positions[i3 + 1]) * factor;
    positions[i3 + 2] += (accum[i3 + 2] * inv - positions[i3 + 2]) * factor;
  }
}

function placeSurfaceNetsCellVertex(
  ix: number,
  iy: number,
  iz: number,
  nx: number,
  strideZ: number,
  minX: number,
  minY: number,
  minZ: number,
  dx: number,
  dy: number,
  dz: number,
  field: Float32Array,
  cellVert: Int32Array,
  cellStamp: Uint32Array,
  stamp: number,
  vertPos: number[],
  vertGrad: number[],
  activeCells: number[]
): void {
  const baseIdx = ix + nx * iy + strideZ * iz;
  const v0 = field[baseIdx];
  const v1 = field[baseIdx + 1];
  const v2 = field[baseIdx + nx];
  const v3 = field[baseIdx + nx + 1];
  const v4 = field[baseIdx + strideZ];
  const v5 = field[baseIdx + strideZ + 1];
  const v6 = field[baseIdx + strideZ + nx];
  const v7 = field[baseIdx + strideZ + nx + 1];

  const mask =
    (v0 < 0 ? 1 : 0) |
    (v1 < 0 ? 2 : 0) |
    (v2 < 0 ? 4 : 0) |
    (v3 < 0 ? 8 : 0) |
    (v4 < 0 ? 16 : 0) |
    (v5 < 0 ? 32 : 0) |
    (v6 < 0 ? 64 : 0) |
    (v7 < 0 ? 128 : 0);
  if (mask === 0 || mask === 255) return;

  snCornerVals[0] = v0;
  snCornerVals[1] = v1;
  snCornerVals[2] = v2;
  snCornerVals[3] = v3;
  snCornerVals[4] = v4;
  snCornerVals[5] = v5;
  snCornerVals[6] = v6;
  snCornerVals[7] = v7;

  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let hits = 0;

  for (let e = 0; e < 12; e++) {
    const edge = CUBE_EDGES[e];
    const c0 = edge[0];
    const c1 = edge[1];
    const ev0 = snCornerVals[c0];
    const ev1 = snCornerVals[c1];
    if ((ev0 < 0) === (ev1 < 0)) continue;
    let t = ev0 / (ev0 - ev1);
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const p0 = CUBE_CORNERS[c0];
    const p1 = CUBE_CORNERS[c1];
    sumX += p0[0] + (p1[0] - p0[0]) * t;
    sumY += p0[1] + (p1[1] - p0[1]) * t;
    sumZ += p0[2] + (p1[2] - p0[2]) * t;
    hits++;
  }

  if (hits > 0) {
    const vid = vertPos.length / 3;
    cellVert[baseIdx] = vid;
    cellStamp[baseIdx] = stamp;
    const invHits = 1 / hits;
    const u = sumX * invHits;
    const v = sumY * invHits;
    const w = sumZ * invHits;
    vertPos.push(
      minX + (ix + u) * dx,
      minY + (iy + v) * dy,
      minZ + (iz + w) * dz
    );
    const u1 = 1 - u;
    const v1m = 1 - v;
    const w1 = 1 - w;
    const gx =
      (v1m * w1 * (v1 - v0) +
        v * w1 * (v3 - v2) +
        v1m * w * (v5 - v4) +
        v * w * (v7 - v6)) /
      dx;
    const gy =
      (u1 * w1 * (v2 - v0) +
        u * w1 * (v3 - v1) +
        u1 * w * (v6 - v4) +
        u * w * (v7 - v5)) /
      dy;
    const gz =
      (u1 * v1m * (v4 - v0) +
        u * v1m * (v5 - v1) +
        u1 * v * (v6 - v2) +
        u * v * (v7 - v3)) /
      dz;
    const gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
    if (gl > 1e-7) {
      const invGl = 1 / gl;
      vertGrad.push(gx * invGl, gy * invGl, gz * invGl);
    } else {
      vertGrad.push(0, 0, 0);
    }
    if (ix >= 1 && iy >= 1 && iz >= 1) {
      activeCells.push(baseIdx);
    }
  }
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
  const capsules: PreparedSdfCapsule[] = [];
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
  let maxCapsuleLipschitz = 0;
  let hasDegenerateCapsule = false;

  for (const [ia, ib] of edges) {
    const a = xformed[ia];
    const b = xformed[ib];
    if (!a || !b) continue;
    const prepared = prepareSdfCapsule({
      ax: a.x,
      ay: a.y,
      az: a.z,
      bx: b.x,
      by: b.y,
      bz: b.z,
      ra: a.r,
      rb: b.r,
      aspect: (a.aspect + b.aspect) * 0.5,
    });
    capsules.push(prepared);
    if (prepared.lipschitz > maxCapsuleLipschitz) {
      maxCapsuleLipschitz = prepared.lipschitz;
    }
    if (prepared.degenerate) {
      hasDegenerateCapsule = true;
    }
    const padA = a.r * Math.max(1.2, Math.sqrt(a.aspect)) + blendK * 1.3;
    const padB = b.r * Math.max(1.2, Math.sqrt(b.aspect)) + blendK * 1.3;
    minX = Math.min(minX, a.x - padA, b.x - padB);
    minY = Math.min(minY, a.y - padA, b.y - padB);
    minZ = Math.min(minZ, a.z - padA, b.z - padB);
    maxX = Math.max(maxX, a.x + padA, b.x + padB);
    maxY = Math.max(maxY, a.y + padA, b.y + padB);
    maxZ = Math.max(maxZ, a.z + padA, b.z + padB);
  }

  const preparedCutters: PreparedCutterSet[] = [];
  for (let c = 0; c < activeCutters.length; c++) {
    const pc = prepareCutterSet(activeCutters[c]);
    if (pc.capsules.length === 0) continue;
    preparedCutters.push(pc);
    if (pc.maxLipschitz > maxCapsuleLipschitz) {
      maxCapsuleLipschitz = pc.maxLipschitz;
    }
    if (pc.hasDegenerate) {
      hasDegenerateCapsule = true;
    }
  }

  const effK = clamp(blendK * (1 - modulators.organicHardness * 0.55), 0.02, 0.42);
  const eigenAmp = modulators.harmonicAmp * 0.045;
  const hasEigen = eigenAmp > 0.0005;
  // ||grad(sin(14x)cos(14y) + sin(14z)cos(10x))||_2 <= sqrt(24^2 + 14^2 + 14^2) < 31.12
  const eigenLipschitz = hasEigen ? eigenAmp * 0.55 * 31.12 : 0;
  const totalLipschitz = (maxCapsuleLipschitz + eigenLipschitz) * 1.02 + 1e-4;
  const useBlockCulling =
    capsules.length > 0 &&
    !hasDegenerateCapsule &&
    Number.isFinite(totalLipschitz) &&
    totalLipschitz <= MAX_SAFE_LIPSCHITZ;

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

  const strideZ = nx * ny;
  const totalGrid = strideZ * nz;
  const stamp = ensureSurfaceNetsScratch(totalGrid);
  const field = snField;
  const cellVert = snCellVert;
  const cellStamp = snCellStamp;
  const evalStamp = snEvalStamp;
  const vertPos: number[] = [];
  const vertGrad: number[] = [];
  const activeCells: number[] = [];

  const xs = new Float32Array(nx);
  for (let ix = 0; ix < nx; ix++) xs[ix] = minX + ix * dx;
  const ys = new Float32Array(ny);
  for (let iy = 0; iy < ny; iy++) ys[iy] = minY + iy * dy;
  const zs = new Float32Array(nz);
  for (let iz = 0; iz < nz; iz++) zs[iz] = minZ + iz * dz;

  if (useBlockCulling) {
    const maxCellX = nx - 1;
    const maxCellY = ny - 1;
    const maxCellZ = nz - 1;

    for (let bz = 0; bz < maxCellZ; bz += SURFACE_NETS_BLOCK_SIZE) {
      const bzEnd = Math.min(bz + SURFACE_NETS_BLOCK_SIZE, maxCellZ);
      const spanZ = bzEnd - bz;
      const cz = (zs[bz] + zs[bzEnd]) * 0.5;
      const halfZ = (zs[bzEnd] - zs[bz]) * 0.5;
      for (let by = 0; by < maxCellY; by += SURFACE_NETS_BLOCK_SIZE) {
        const byEnd = Math.min(by + SURFACE_NETS_BLOCK_SIZE, maxCellY);
        const spanY = byEnd - by;
        const cy = (ys[by] + ys[byEnd]) * 0.5;
        const halfY = (ys[byEnd] - ys[by]) * 0.5;
        for (let bx = 0; bx < maxCellX; bx += SURFACE_NETS_BLOCK_SIZE) {
          const bxEnd = Math.min(bx + SURFACE_NETS_BLOCK_SIZE, maxCellX);
          const spanX = bxEnd - bx;
          const cx = (xs[bx] + xs[bxEnd]) * 0.5;
          const halfX = (xs[bxEnd] - xs[bx]) * 0.5;
          const blockHalfDiag = Math.sqrt(
            halfX * halfX + halfY * halfY + halfZ * halfZ
          );
          let centerVal: number;
          if (((spanX | spanY | spanZ) & 1) === 0) {
            const midX = (bx + bxEnd) >> 1;
            const midY = (by + byEnd) >> 1;
            const midZ = (bz + bzEnd) >> 1;
            const centerIdx = strideZ * midZ + nx * midY + midX;
            if (evalStamp[centerIdx] === stamp) {
              centerVal = field[centerIdx];
            } else {
              centerVal = evaluatePreparedSdf(
                xs[midX],
                ys[midY],
                zs[midZ],
                capsules,
                effK,
                hasEigen,
                eigenAmp,
                preparedCutters
              );
              field[centerIdx] = centerVal;
              evalStamp[centerIdx] = stamp;
            }
          } else {
            centerVal = evaluatePreparedSdf(
              cx,
              cy,
              cz,
              capsules,
              effK,
              hasEigen,
              eigenAmp,
              preparedCutters
            );
          }
          if (Math.abs(centerVal) > totalLipschitz * blockHalfDiag) {
            continue;
          }

          for (let sbz = bz; sbz < bzEnd; sbz += 2) {
            const sbzEnd = sbz + 2 < bzEnd ? sbz + 2 : bzEnd;
            const subSpanZ = sbzEnd - sbz;
            const scz = (zs[sbz] + zs[sbzEnd]) * 0.5;
            const shz = (zs[sbzEnd] - zs[sbz]) * 0.5;
            for (let sby = by; sby < byEnd; sby += 2) {
              const sbyEnd = sby + 2 < byEnd ? sby + 2 : byEnd;
              const subSpanY = sbyEnd - sby;
              const scy = (ys[sby] + ys[sbyEnd]) * 0.5;
              const shy = (ys[sbyEnd] - ys[sby]) * 0.5;
              for (let sbx = bx; sbx < bxEnd; sbx += 2) {
                const sbxEnd = sbx + 2 < bxEnd ? sbx + 2 : bxEnd;
                const subSpanX = sbxEnd - sbx;
                const scx = (xs[sbx] + xs[sbxEnd]) * 0.5;
                const shx = (xs[sbxEnd] - xs[sbx]) * 0.5;
                const subHalfDiag = Math.sqrt(shx * shx + shy * shy + shz * shz);
                let subCenterVal: number;
                if (((subSpanX | subSpanY | subSpanZ) & 1) === 0) {
                  const smidX = (sbx + sbxEnd) >> 1;
                  const smidY = (sby + sbyEnd) >> 1;
                  const smidZ = (sbz + sbzEnd) >> 1;
                  const subCenterIdx = strideZ * smidZ + nx * smidY + smidX;
                  if (evalStamp[subCenterIdx] === stamp) {
                    subCenterVal = field[subCenterIdx];
                  } else {
                    subCenterVal = evaluatePreparedSdf(
                      xs[smidX],
                      ys[smidY],
                      zs[smidZ],
                      capsules,
                      effK,
                      hasEigen,
                      eigenAmp,
                      preparedCutters
                    );
                    field[subCenterIdx] = subCenterVal;
                    evalStamp[subCenterIdx] = stamp;
                  }
                } else {
                  subCenterVal = evaluatePreparedSdf(
                    scx,
                    scy,
                    scz,
                    capsules,
                    effK,
                    hasEigen,
                    eigenAmp,
                    preparedCutters
                  );
                }
                if (Math.abs(subCenterVal) > totalLipschitz * subHalfDiag) {
                  continue;
                }

                for (let iz = sbz; iz <= sbzEnd; iz++) {
                  const z = zs[iz];
                  const zOff = strideZ * iz;
                  for (let iy = sby; iy <= sbyEnd; iy++) {
                    const y = ys[iy];
                    const yzOff = zOff + nx * iy;
                    for (let ix = sbx; ix <= sbxEnd; ix++) {
                      const idx = yzOff + ix;
                      if (evalStamp[idx] !== stamp) {
                        field[idx] = evaluatePreparedSdf(
                          xs[ix],
                          y,
                          z,
                          capsules,
                          effK,
                          hasEigen,
                          eigenAmp,
                          preparedCutters
                        );
                        evalStamp[idx] = stamp;
                      }
                    }
                  }
                }

                for (let iz = sbz; iz < sbzEnd; iz++) {
                  for (let iy = sby; iy < sbyEnd; iy++) {
                    for (let ix = sbx; ix < sbxEnd; ix++) {
                      placeSurfaceNetsCellVertex(
                        ix,
                        iy,
                        iz,
                        nx,
                        strideZ,
                        minX,
                        minY,
                        minZ,
                        dx,
                        dy,
                        dz,
                        field,
                        cellVert,
                        cellStamp,
                        stamp,
                        vertPos,
                        vertGrad,
                        activeCells
                      );
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  } else {
    for (let iz = 0; iz < nz; iz++) {
      const z = zs[iz];
      const zOff = strideZ * iz;
      for (let iy = 0; iy < ny; iy++) {
        const y = ys[iy];
        const yzOff = zOff + nx * iy;
        for (let ix = 0; ix < nx; ix++) {
          field[yzOff + ix] = evaluatePreparedSdf(
            xs[ix],
            y,
            z,
            capsules,
            effK,
            hasEigen,
            eigenAmp,
            preparedCutters
          );
        }
      }
    }

    for (let iz = 0; iz < nz - 1; iz++) {
      for (let iy = 0; iy < ny - 1; iy++) {
        for (let ix = 0; ix < nx - 1; ix++) {
          placeSurfaceNetsCellVertex(
            ix,
            iy,
            iz,
            nx,
            strideZ,
            minX,
            minY,
            minZ,
            dx,
            dy,
            dz,
            field,
            cellVert,
            cellStamp,
            stamp,
            vertPos,
            vertGrad,
            activeCells
          );
        }
      }
    }
  }

  const indicesList: number[] = [];
  for (let i = 0; i < activeCells.length; i++) {
    const idx = activeCells[i];
    const v0Neg = field[idx] < 0;
    const cv = cellVert[idx];

    if (v0Neg !== field[idx + 1] < 0) {
      const i0 = idx - nx - strideZ;
      const i1 = idx - strideZ;
      const i3 = idx - nx;
      if (
        cellStamp[i0] === stamp &&
        cellStamp[i1] === stamp &&
        cellStamp[i3] === stamp
      ) {
        const a = cellVert[i0];
        const b = cellVert[i1];
        const d = cellVert[i3];
        if (v0Neg) {
          indicesList.push(a, cv, b, a, d, cv);
        } else {
          indicesList.push(a, b, cv, a, cv, d);
        }
      }
    }
    if (v0Neg !== field[idx + nx] < 0) {
      const i0 = idx - 1 - strideZ;
      const i1 = idx - 1;
      const i3 = idx - strideZ;
      if (
        cellStamp[i0] === stamp &&
        cellStamp[i1] === stamp &&
        cellStamp[i3] === stamp
      ) {
        const a = cellVert[i0];
        const b = cellVert[i1];
        const d = cellVert[i3];
        if (v0Neg) {
          indicesList.push(a, cv, b, a, d, cv);
        } else {
          indicesList.push(a, b, cv, a, cv, d);
        }
      }
    }
    if (v0Neg !== field[idx + strideZ] < 0) {
      const i0 = idx - 1 - nx;
      const i1 = idx - nx;
      const i3 = idx - 1;
      if (
        cellStamp[i0] === stamp &&
        cellStamp[i1] === stamp &&
        cellStamp[i3] === stamp
      ) {
        const a = cellVert[i0];
        const b = cellVert[i1];
        const d = cellVert[i3];
        if (v0Neg) {
          indicesList.push(a, cv, b, a, d, cv);
        } else {
          indicesList.push(a, b, cv, a, cv, d);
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
    taubinSmoothStep(positions, indices, vCount, accum, deg, 0.45);
    taubinSmoothStep(positions, indices, vCount, accum, deg, -0.42);
    taubinSmoothStep(positions, indices, vCount, accum, deg, 0.32);
  }

  const normals = new Float32Array(positions.length);
  const uvs = new Float32Array(vCount * 2);
  const invSpanX = 1 / Math.max(0.01, maxX - minX);
  const invSpanY = 1 / Math.max(0.01, maxY - minY);

  // Orient triangles using cached-grid trilinear gradients and accumulate area-weighted face normals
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
    let fnx = e1y * e2z - e1z * e2y;
    let fny = e1z * e2x - e1x * e2z;
    let fnz = e1x * e2y - e1y * e2x;
    const avgGx = vertGrad[i0] + vertGrad[i1] + vertGrad[i2];
    const avgGy = vertGrad[i0 + 1] + vertGrad[i1 + 1] + vertGrad[i2 + 1];
    const avgGz = vertGrad[i0 + 2] + vertGrad[i1 + 2] + vertGrad[i2 + 2];
    if (fnx * avgGx + fny * avgGy + fnz * avgGz < 0) {
      const tmp = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = tmp;
      fnx = -fnx;
      fny = -fny;
      fnz = -fnz;
    }
    normals[i0] += fnx;
    normals[i0 + 1] += fny;
    normals[i0 + 2] += fnz;
    normals[i1] += fnx;
    normals[i1 + 1] += fny;
    normals[i1 + 2] += fnz;
    normals[i2] += fnx;
    normals[i2 + 1] += fny;
    normals[i2 + 2] += fnz;
  }

  for (let i = 0; i < vCount; i++) {
    const i3 = i * 3;
    const nxVal = normals[i3];
    const nyVal = normals[i3 + 1];
    const nzVal = normals[i3 + 2];
    const l = Math.sqrt(nxVal * nxVal + nyVal * nyVal + nzVal * nzVal);
    if (l > 1e-7) {
      const invL = 1 / l;
      normals[i3] = nxVal * invL;
      normals[i3 + 1] = nyVal * invL;
      normals[i3 + 2] = nzVal * invL;
    } else {
      normals[i3] = 0;
      normals[i3 + 1] = 1;
      normals[i3 + 2] = 0;
    }
    uvs[i * 2] = (positions[i3] - minX) * invSpanX;
    uvs[i * 2 + 1] = (positions[i3 + 1] - minY) * invSpanY;
  }

  return { positions, normals, uvs, indices };
}

function mirrorLoftMeshX(mesh: {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}): {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
} {
  const posLen = mesh.positions.length;
  const positions = new Float32Array(posLen);
  const normals = new Float32Array(posLen);
  for (let i = 0; i < posLen; i += 3) {
    positions[i] = -mesh.positions[i];
    positions[i + 1] = mesh.positions[i + 1];
    positions[i + 2] = mesh.positions[i + 2];
    normals[i] = -mesh.normals[i];
    normals[i + 1] = mesh.normals[i + 1];
    normals[i + 2] = mesh.normals[i + 2];
  }
  const uvs = new Float32Array(mesh.uvs);
  const idxLen = mesh.indices.length;
  const indices = new Uint32Array(idxLen);
  for (let i = 0; i < idxLen; i += 3) {
    indices[i] = mesh.indices[i];
    indices[i + 1] = mesh.indices[i + 2];
    indices[i + 2] = mesh.indices[i + 1];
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

function areCuttersXSymmetric(
  subtractParts: SemanticPart[],
  radialOrder: number
): boolean {
  if (radialOrder > 1) return false;
  for (let i = 0; i < subtractParts.length; i++) {
    const cutter = subtractParts[i];
    if (cutter.nodes.length < 2) continue;
    if (cutter.mirrorX) continue;
    for (let j = 0; j < cutter.nodes.length; j++) {
      if (Math.abs(cutter.nodes[j].pos[0]) >= 1e-6) {
        return false;
      }
    }
  }
  return true;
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

    const canMirrorLoftDirectly =
      modulators.symmetryBreak <= 0.001 &&
      Math.abs(modulators.helicalTwist) < 1e-4;
    const hasEigen = modulators.harmonicAmp * 0.045 > 0.0005;
    const canMirrorSdfDirectly =
      canMirrorLoftDirectly &&
      !hasEigen &&
      areCuttersXSymmetric(subtractSourceParts, radialOrder);

    for (let cIdx = 0; cIdx < copies; cIdx++) {
      const radialAngle = copies > 1 ? (cIdx / copies) * Math.PI * 2 : 0;
      let rightLoftMesh: {
        positions: Float32Array;
        normals: Float32Array;
        uvs: Float32Array;
        indices: Uint32Array;
      } | null = null;
      let rightSdfMesh: {
        positions: Float32Array;
        normals: Float32Array;
        uvs: Float32Array;
        indices: Uint32Array;
      } | null = null;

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

        let meshData: {
          positions: Float32Array;
          normals: Float32Array;
          uvs: Float32Array;
          indices: Uint32Array;
        };
        if (useSdf) {
          if (
            sign < 0 &&
            rightSdfMesh !== null &&
            canMirrorSdfDirectly &&
            Math.abs(radialAngle) < 1e-7
          ) {
            meshData = mirrorLoftMeshX(rightSdfMesh);
          } else {
            meshData = compileSurfaceNetsPart(
              part.nodes,
              edges,
              part.blendSmoothness,
              modulators,
              sign,
              radialAngle,
              sdfRes,
              activeCutters
            );
            if (sign > 0 && meshData.indices.length > 0) {
              rightSdfMesh = meshData;
            }
          }
        } else if (
          sign < 0 &&
          rightLoftMesh !== null &&
          canMirrorLoftDirectly &&
          Math.abs(radialAngle) < 1e-7
        ) {
          meshData = mirrorLoftMeshX(rightLoftMesh);
        } else {
          meshData = compileLoftPart(part.nodes, modulators, sign, radialAngle);
          if (sign > 0) rightLoftMesh = meshData;
        }

        if (useSdf && activeCutters.length > 0 && meshData.indices.length === 0) {
          throw new Error(
            `Boolean CSG subtraction for part "${part.id}" produced 0 triangles (cutter removed all solid geometry).`
          );
        }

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
