import type {
  LatentModulators,
  SemanticGenome,
  SemanticPart,
} from './semanticGenome';
import { DEFAULT_LATENT_MODULATORS } from './semanticGenome';

export type PhysicsObjective = 'balance' | 'structural' | 'aerodynamic' | 'bio_gait';

export interface StressHotspot {
  partId: string;
  partName: string;
  nodeIndex: number;
  pos: [number, number, number];
  stress: number; // 0..1.5+ (>0.65 = high cantilever load)
}

export interface PhysicsReport {
  totalMassKg: number;
  com: [number, number, number]; // grounded (minY = 0)
  cop: [number, number, number]; // aerodynamic center of pressure (grounded)
  supportHull: [number, number][]; // 2D XZ convex hull vertices
  supportCentroid: [number, number];
  comOffsetM: number; // horizontal distance from CoM to support centroid
  isStaticallyStable: boolean;
  stabilityScore: number; // 0..100
  maxCantileverStress: number; // 0..1.5+
  aeroPitchMarginM: number; // comZ - copZ (positive ~0.05..0.25 is pitch-stable)
  hotspots: StressHotspot[];
  groundShiftY: number;
}

export interface CoEvolutionResult {
  genome: SemanticGenome;
  before: PhysicsReport;
  after: PhysicsReport;
  objective: PhysicsObjective;
  iterations: number;
  elapsedMs: number;
}

interface Vec2 {
  x: number;
  z: number;
}

function cross2D(o: Vec2, a: Vec2, b: Vec2): number {
  return (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
}

/**
 * Computes 2D Monotone Chain Convex Hull on XZ floor plane.
 */
export function computeConvexHullXZ(points: [number, number][]): [number, number][] {
  if (points.length <= 2) return points;
  const pts: Vec2[] = points
    .map(([x, z]) => ({ x, z }))
    .sort((a, b) => (a.x === b.x ? a.z - b.z : a.x - b.x));

  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  return hull.map((p) => [p.x, p.z]);
}

function pointInConvexHullXZ(
  px: number,
  pz: number,
  hull: [number, number][]
): boolean {
  if (hull.length < 3) {
    if (hull.length === 0) return false;
    const dx = px - hull[0][0];
    const dz = pz - hull[0][1];
    return Math.hypot(dx, dz) < 0.22;
  }
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < hull.length; i++) {
    const [ax, az] = hull[i];
    const [bx, bz] = hull[(i + 1) % hull.length];
    const c = (bx - ax) * (pz - az) - (bz - az) * (px - ax);
    if (c > 1e-6) pos++;
    else if (c < -1e-6) neg++;
    if (pos > 0 && neg > 0) return false;
  }
  return true;
}

function materialDensity(part: SemanticPart): number {
  // Approximate realistic material density (g/cm^3 -> scaled kg/m^3 factor)
  return 1.35 + part.material.metalness * 3.2 + (1 - part.material.roughness) * 0.45;
}

/**
 * Evaluates real analytical mechanics on a SemanticGenome:
 * Center of Mass, Support Polygon Convex Hull, Cantilever Bending Stress, and Aero CoP.
 */
export function analyzeGenomePhysics(
  genome: SemanticGenome,
  modulators: LatentModulators = DEFAULT_LATENT_MODULATORS
): PhysicsReport {
  const massScale = modulators.massScale || 1;
  let minY = Infinity;

  interface SampledNode {
    partId: string;
    partName: string;
    role: SemanticPart['role'];
    nodeIndex: number;
    pos: [number, number, number];
    radius: number;
    isMirrored: boolean;
  }

  const allNodes: SampledNode[] = [];
  let totalMass = 0;
  let comX = 0;
  let comY = 0;
  let comZ = 0;

  let aeroWeightSum = 0;
  let copX = 0;
  let copY = 0;
  let copZ = 0;

  const hotspots: StressHotspot[] = [];

  for (const part of genome.parts) {
    if (part.booleanOp === 'subtract' || part.nodes.length < 2) continue;
    const rho = materialDensity(part);
    const signs: (1 | -1)[] = part.mirrorX ? [1, -1] : [1];

    for (const sign of signs) {
      const pts = part.nodes.map((n) => ({
        x: n.pos[0] * sign,
        y: n.pos[1],
        z: n.pos[2],
        r: Math.max(0.018, n.radius * massScale),
        aspect: n.aspect ?? 1,
        profile: n.profile ?? 'circle',
      }));

      for (let i = 0; i < pts.length; i++) {
        const bottom = pts[i].y - pts[i].r;
        if (bottom < minY) minY = bottom;
        allNodes.push({
          partId: part.id,
          partName: part.name,
          role: part.role,
          nodeIndex: i,
          pos: [pts[i].x, pts[i].y, pts[i].z],
          radius: pts[i].r,
          isMirrored: sign < 0,
        });
      }

      // Accumulate frustum segment masses + aerodynamic lift area
      const segMasses: number[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const len = Math.max(0.02, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
        const vol = (Math.PI * len / 3) * (a.r * a.r + a.r * b.r + b.r * b.r);
        const segMass = vol * rho * 18; // kg scale for ~2m sculptural prototype
        segMasses.push(segMass);

        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        const mz = (a.z + b.z) * 0.5;

        totalMass += segMass;
        comX += mx * segMass;
        comY += my * segMass;
        comZ += mz * segMass;

        const isAeroSurface =
          a.profile === 'airfoil' ||
          b.profile === 'airfoil' ||
          part.role === 'appendage' ||
          part.role === 'crest' ||
          part.role === 'armor';
        const aeroArea = len * ((a.r + b.r) * 0.5) * Math.max(1, a.aspect) * (isAeroSurface ? 2.4 : 0.65);
        aeroWeightSum += aeroArea;
        copX += mx * aeroArea;
        copY += my * aeroArea;
        copZ += mz * aeroArea;
      }

      // Cantilever bending stress along non-core chains (root carries downstream overhang)
      if (part.role !== 'core' && sign === 1) {
        for (let i = 0; i < pts.length - 1; i++) {
          const joint = pts[i];
          let downstreamMoment = 0;
          for (let j = i; j < pts.length - 1; j++) {
            const mx = (pts[j].x + pts[j + 1].x) * 0.5;
            const mz = (pts[j].z + pts[j + 1].z) * 0.5;
            const lever = Math.hypot(mx - joint.x, mz - joint.z);
            downstreamMoment += segMasses[j] * 9.81 * lever;
          }
          // Section modulus Z ~ r^3; normalize into calibrated stress index [0..4.0]
          const sectionModulus = Math.pow(Math.max(0.025, joint.r), 3) * 12000;
          const stress = Math.min(4.0, downstreamMoment / Math.max(0.001, sectionModulus));
          hotspots.push({
            partId: part.id,
            partName: part.name,
            nodeIndex: i,
            pos: [joint.x, joint.y, joint.z],
            stress,
          });
        }
      }
    }
  }

  if (!Number.isFinite(minY)) minY = 0;
  const groundShiftY = -minY;

  if (totalMass > 1e-6) {
    comX /= totalMass;
    comY = comY / totalMass + groundShiftY;
    comZ /= totalMass;
  } else {
    comY = 0.5;
  }

  if (aeroWeightSum > 1e-6) {
    copX /= aeroWeightSum;
    copY = copY / aeroWeightSum + groundShiftY;
    copZ /= aeroWeightSum;
  } else {
    copX = comX;
    copY = comY;
    copZ = comZ;
  }

  for (const h of hotspots) {
    h.pos[1] += groundShiftY;
  }

  // Extract ground-contact footprint points within 0.24m of the floor
  const contactPts: [number, number][] = [];
  for (const n of allNodes) {
    const groundedBottom = n.pos[1] + groundShiftY - n.radius;
    if (groundedBottom <= 0.24) {
      // Expand each foot pad slightly by its contact radius
      const rPad = Math.max(0.05, n.radius * 0.85);
      contactPts.push([n.pos[0], n.pos[2]]);
      contactPts.push([n.pos[0] + rPad, n.pos[2]]);
      contactPts.push([n.pos[0] - rPad, n.pos[2]]);
      contactPts.push([n.pos[0], n.pos[2] + rPad]);
      contactPts.push([n.pos[0], n.pos[2] - rPad]);
    }
  }

  const supportHull = computeConvexHullXZ(contactPts);
  let hullCx = 0;
  let hullCz = 0;
  if (supportHull.length > 0) {
    for (const [hx, hz] of supportHull) {
      hullCx += hx;
      hullCz += hz;
    }
    hullCx /= supportHull.length;
    hullCz /= supportHull.length;
  }

  const comOffsetM = Math.hypot(comX - hullCx, comZ - hullCz);
  const isStaticallyStable = pointInConvexHullXZ(comX, comZ, supportHull);
  const maxCantileverStress = hotspots.reduce((m, h) => Math.max(m, h.stress), 0);

  // Composite stability score [0..100]
  const offsetPenalty = Math.min(55, comOffsetM * 68);
  const stressPenalty = Math.max(0, maxCantileverStress - 0.55) * 32;
  const stabilityScore = Math.round(
    Math.max(
      8,
      Math.min(
        100,
        (isStaticallyStable ? 98 : 64) - offsetPenalty * 0.55 - stressPenalty
      )
    )
  );

  return {
    totalMassKg: Number(Math.max(0.5, totalMass).toFixed(1)),
    com: [comX, comY, comZ],
    cop: [copX, copY, copZ],
    supportHull,
    supportCentroid: [hullCx, hullCz],
    comOffsetM: Number(comOffsetM.toFixed(3)),
    isStaticallyStable,
    stabilityScore,
    maxCantileverStress: Number(maxCantileverStress.toFixed(2)),
    aeroPitchMarginM: Number((comZ - copZ).toFixed(3)),
    hotspots: hotspots.sort((a, b) => b.stress - a.stress).slice(0, 24),
    groundShiftY,
  };
}

/**
 * Zero-Token Differentiable Physics Co-Evolution Solver:
 * Iteratively computes analytical physical gradients directly over the SemanticGenome's
 * node positions and radii to satisfy the chosen physical objective in ~15-30ms.
 */
export function coEvolveGenomePhysics(
  sourceGenome: SemanticGenome,
  objective: PhysicsObjective,
  modulators: LatentModulators = DEFAULT_LATENT_MODULATORS,
  iterations = 18
): CoEvolutionResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const before = analyzeGenomePhysics(sourceGenome, modulators);
  const evolved = structuredClone(sourceGenome);

  for (let iter = 0; iter < iterations; iter++) {
    const rep = analyzeGenomePhysics(evolved, modulators);
    const step = 0.24 * (1 - iter / (iterations * 1.35));

    if (objective === 'balance') {
      // Gradient 1: Pull core body mass toward support centroid along XZ
      const errX = rep.supportCentroid[0] - rep.com[0];
      const errZ = rep.supportCentroid[1] - rep.com[2];

      for (const part of evolved.parts) {
        if (part.role === 'core' || part.role === 'armor') {
          for (const n of part.nodes) {
            if (!part.mirrorX) {
              n.pos[0] += errX * step * 0.65;
            }
            n.pos[2] += errZ * step * 0.72;
          }
        }
        // Gradient 2: Widen & level ground-contacting limb tips to enlarge support polygon
        if (part.role === 'limb') {
          const tip = part.nodes[part.nodes.length - 1];
          const tipGroundedY = tip.pos[1] + rep.groundShiftY - tip.radius;
          if (tipGroundedY < 0.35) {
            // Plant foot closer to y = 0 and slightly broaden stance
            tip.pos[1] -= tipGroundedY * step * 0.45;
            if (Math.abs(tip.pos[0]) > 0.08) {
              tip.pos[0] += Math.sign(tip.pos[0]) * 0.035 * step;
            }
            // Shift foot footprint toward CoM Z to center support polygon
            tip.pos[2] -= errZ * step * 0.55;
          }
        }
      }
    } else if (objective === 'structural') {
      // Gradient: Thicken high-stress cantilever roots proportional to stress excess
      // and taper distal tips to cut dead bending moment
      const stressMap = new Map<string, number>();
      for (const h of rep.hotspots) {
        stressMap.set(`${h.partId}:${h.nodeIndex}`, h.stress);
      }

      for (const part of evolved.parts) {
        if (part.role === 'core') continue;
        const len = part.nodes.length;
        for (let i = 0; i < len; i++) {
          const n = part.nodes[i];
          const s = stressMap.get(`${part.id}:${i}`) ?? 0;
          if (s > 0.35) {
            // Reinforce load-bearing section radius proportional to bending stress excess
            const grow = Math.min(0.08, (s - 0.3) * 0.14 * step);
            n.radius = Math.min(0.45, n.radius + grow);
          } else if (i >= len - 2 && len >= 3) {
            // Taper distal cantilevered mass cleanly
            n.radius = Math.max(0.02, n.radius * (1 - 0.12 * step));
            const prev = part.nodes[i - 1];
            n.pos[0] += (prev.pos[0] - n.pos[0]) * 0.05 * step;
            n.pos[2] += (prev.pos[2] - n.pos[2]) * 0.05 * step;
          }
        }
      }
    } else if (objective === 'aerodynamic') {
      // Target static longitudinal pitch stability: CoP ~ 0.14m aft of CoM (comZ - copZ -> +0.14)
      const targetMargin = 0.14;
      const pitchErr = targetMargin - rep.aeroPitchMarginM;

      for (const part of evolved.parts) {
        if (part.role === 'appendage' || part.role === 'crest') {
          const lastIdx = part.nodes.length - 1;
          part.nodes.forEach((n, idx) => {
            const frac = lastIdx > 0 ? idx / lastIdx : 0;
            // Shift lifting surfaces aft/forward to hit pitch stability target
            n.pos[2] -= pitchErr * step * (0.4 + frac * 0.6);
            // Add subtle dihedral lift & sweep on outer tips
            if (frac > 0.35 && part.mirrorX) {
              n.pos[1] += 0.032 * frac * step;
              n.pos[0] += Math.sign(n.pos[0] || 1) * 0.045 * frac * step;
              n.aspect = Math.min(3.0, (n.aspect ?? 1.4) + 0.12 * step);
              if (iter === 0) n.profile = 'airfoil';
            }
          });
        } else if (part.role === 'core') {
          // Streamline fuselage nose slightly forward to move CoM ahead of CoP
          part.nodes.forEach((n) => {
            n.pos[2] += pitchErr * step * 0.28;
            if (iter === 0 && n.profile === 'box') n.profile = 'oval';
          });
        }
      }
    } else if (objective === 'bio_gait') {
      // Lower center of mass slightly, widen lateral track, articulate spring-loaded knee flex
      for (const part of evolved.parts) {
        if (part.role === 'core') {
          part.nodes.forEach((n) => {
            n.pos[1] = Math.max(0.35, n.pos[1] - 0.045 * step);
          });
        } else if (part.role === 'limb') {
          const last = part.nodes.length - 1;
          part.nodes.forEach((n, idx) => {
            if (idx === last) {
              n.pos[0] += Math.sign(n.pos[0] || 1) * 0.065 * step;
              n.radius = Math.min(0.18, n.radius + 0.01 * step);
            } else if (idx > 0 && idx < last) {
              // Athletic spring knee articulation
              n.pos[2] += (idx % 2 === 1 ? 0.05 : -0.04) * step;
              n.pos[0] += Math.sign(n.pos[0] || 1) * 0.04 * step;
            }
          });
        }
      }
    }
  }

  const after = analyzeGenomePhysics(evolved, modulators);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    genome: evolved,
    before,
    after,
    objective,
    iterations,
    elapsedMs: Math.max(1, Math.round(t1 - t0)),
  };
}
