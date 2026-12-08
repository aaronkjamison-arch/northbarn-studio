import type {
  GeologyObjective,
  TerrainParams,
  WorldGenome,
  WorldLandmark,
} from './worldGenome';

export const WORLD_SIZE = 156; // meters (-78..+78m)
export const GRID_RES = 112; // 112x112 vertices = ~24,642 terrain triangles

export interface HeightfieldGrid {
  size?: number;
  res?: number;
  resolution?: number;
  worldSpan?: number;
  heights: Float32Array;
  moisture?: Float32Array;
  slope?: Float32Array;
  minHeight: number;
  maxHeight: number;
}

export interface CompiledHeightfieldGrid extends HeightfieldGrid {
  size: number;
  res: number;
}

export interface GroundedLandmark extends WorldLandmark {
  y: number;
}

export interface FloraInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  tintMix: number; // 0..1 blend between floraPrimary & floraAccent
}

export interface RockInstance {
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  shade: number; // 0.8..1.2
}

export interface CompiledActorInstance {
  id: string;
  archetypeId: string;
  motionMode: 'walk' | 'flight' | 'surge';
  centerX: number;
  centerZ: number;
  patrolRadius: number;
  altitudeOffset: number;
  phaseOffset: number;
  scale: number;
  speed: number;
}

export interface WorldPhysicsReport {
  walkablePct: number; // 0..100 playable gentle slopes above water
  waterPct: number; // 0..100 submerged terrain area
  maxReliefM: number; // maxY - minY
  avgSlopeDeg: number;
  vistaScore: number; // 0..100 cinematic sightline & relief drama
  drainagePaths: [number, number, number][][]; // downhill watershed splines
}

export interface CompiledWorld {
  grid: CompiledHeightfieldGrid;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  landmarks: GroundedLandmark[];
  flora: FloraInstance[];
  rocks: RockInstance[];
  actors: CompiledActorInstance[];
  spawnPos: [number, number, number];
  spawnYaw: number;
  physics: WorldPhysicsReport;
  totalTriangles: number;
  compileTimeMs: number;
}

export interface WorldCoEvolutionResult {
  world: WorldGenome;
  before: WorldPhysicsReport;
  after: WorldPhysicsReport;
  objective: GeologyObjective;
  elapsedMs: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Fast deterministic PRNG (Mulberry32)
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fast deterministic 2D value noise with quintic interpolation
function hash2(ix: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

function fbm2D(
  x: number,
  z: number,
  seed: number,
  octaves: number,
  persistence: number,
  ridgeWeight: number
): number {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;

  for (let o = 0; o < octaves; o++) {
    const n = noise2D(x * freq, z * freq, seed + o * 97);
    const ridged = 1 - Math.abs(n * 2 - 1);
    const val = lerp(n, ridged * ridged, ridgeWeight);
    sum += val * amp;
    norm += amp;
    amp *= persistence;
    freq *= 2.04;
  }

  return sum / Math.max(1e-6, norm);
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return [0.5, 0.5, 0.5];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Distance from point (px, pz) to line segment (ax, az)-(bx, bz) in XZ.
 */
function distToSegXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/**
 * Generates the base deterministic heightfield + landmark clearings + game trail carving
 * + zero-token hydraulic droplet erosion passes.
 */
export function buildHeightfield(
  terrain: TerrainParams,
  landmarks: WorldLandmark[],
  res = GRID_RES,
  size = WORLD_SIZE
): CompiledHeightfieldGrid {
  const heights = new Float32Array(res * res);
  const half = size * 0.5;
  const cell = size / (res - 1);

  for (let iz = 0; iz < res; iz++) {
    const wz = -half + iz * cell;
    for (let ix = 0; ix < res; ix++) {
      const wx = -half + ix * cell;

      // Subtle domain warp for natural tectonic folds
      const warpX = (noise2D(wx * 0.015, wz * 0.015, terrain.seed + 31) - 0.5) * 14;
      const warpZ = (noise2D(wx * 0.015 + 17, wz * 0.015 - 9, terrain.seed + 73) - 0.5) * 14;

      let h = fbm2D(
        (wx + warpX) * terrain.frequency,
        (wz + warpZ) * terrain.frequency,
        terrain.seed,
        5,
        terrain.roughness,
        terrain.ridgeWeight
      );

      // Natural basin / caldera depression in center + rising amphitheater rim near perimeter
      const radialNorm = Math.hypot(wx, wz) / (half * 0.92);
      const centerBasin = Math.exp(-radialNorm * radialNorm * 3.8) * terrain.basinDepth * 0.52;
      const rimLift = smoothstep(0.55, 1.05, radialNorm) * 0.38;
      h = clamp(h - centerBasin + rimLift, 0, 1.25);

      // Optional terraced mesa strata
      if (terrain.terraceSteps >= 3) {
        const steps = terrain.terraceSteps;
        const scaled = h * steps;
        const fl = Math.floor(scaled);
        const frac = scaled - fl;
        const stepped = (fl + smoothstep(0.18, 0.82, frac)) / steps;
        h = lerp(h, stepped, 0.72);
      }

      heights[iz * res + ix] = h * terrain.elevation;
    }
  }

  // Gentle plateau pads beneath landmarks + optional game-navigable curved trails
  if (landmarks.length > 0) {
    const padTargets = landmarks.map((lm) => {
      const gx = clamp(Math.round(((lm.x + half) / size) * (res - 1)), 0, res - 1);
      const gz = clamp(Math.round(((lm.z + half) / size) * (res - 1)), 0, res - 1);
      const rawH = heights[gz * res + gx];
      // Guarantee landmarks sit dry above water level
      return Math.max(rawH, terrain.waterLevel + 1.35);
    });

    const carveStr = clamp(terrain.pathCarveStrength, 0, 1);
    for (let iz = 0; iz < res; iz++) {
      const wz = -half + iz * cell;
      for (let ix = 0; ix < res; ix++) {
        const wx = -half + ix * cell;
        let h = heights[iz * res + ix];

        // Landmark foundation terraces
        for (let li = 0; li < landmarks.length; li++) {
          const lm = landmarks[li];
          const d = Math.hypot(wx - lm.x, wz - lm.z);
          const padR = 5.5 * lm.scale;
          if (d < padR * 1.9) {
            const blend = 1 - smoothstep(padR * 0.55, padR * 1.9, d);
            h = lerp(h, padTargets[li], blend * (0.62 + carveStr * 0.34));
          }
        }

        // Playable road/trail carving linking sequential landmarks
        if (carveStr > 0.05 && landmarks.length >= 2) {
          for (let li = 0; li < landmarks.length - 1; li++) {
            const a = landmarks[li];
            const b = landmarks[li + 1];
            const dist = distToSegXZ(wx, wz, a.x, a.z, b.x, b.z);
            const roadWidth = 4.2 + carveStr * 2.5;
            if (dist < roadWidth) {
              const tProj = clamp(
                ((wx - a.x) * (b.x - a.x) + (wz - a.z) * (b.z - a.z)) /
                  Math.max(1e-4, (b.x - a.x) ** 2 + (b.z - a.z) ** 2),
                0,
                1
              );
              const roadH = Math.max(
                terrain.waterLevel + 0.9,
                lerp(padTargets[li], padTargets[li + 1], tProj)
              );
              const wBlend = (1 - smoothstep(roadWidth * 0.25, roadWidth, dist)) * carveStr * 0.72;
              h = lerp(h, roadH, wBlend);
            }
          }
        }

        heights[iz * res + ix] = h;
      }
    }
  }

  // Real zero-token particle-droplet hydraulic erosion passes
  if (terrain.erosionPasses > 0) {
    runHydraulicErosion(
      heights,
      res,
      terrain.erosionPasses * 280,
      terrain.seed + 503
    );
  }

  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    if (heights[i] < minHeight) minHeight = heights[i];
    if (heights[i] > maxHeight) maxHeight = heights[i];
  }

  return { size, res, heights, minHeight, maxHeight };
}

/**
 * Physically-based droplet hydraulic erosion carving authentic drainage gullies
 * and alluvial fans directly into the heightfield in milliseconds.
 */
export function runHydraulicErosion(
  heights: Float32Array,
  res: number,
  droplets: number,
  seed: number
): void {
  const rand = mulberry32(seed);
  const inertia = 0.25;
  const sedimentCapacityFactor = 3.2;
  const erodeSpeed = 0.28;
  const depositSpeed = 0.24;
  const evaporateSpeed = 0.025;
  const maxSteps = 28;

  for (let d = 0; d < droplets; d++) {
    let px = 2 + rand() * (res - 5);
    let pz = 2 + rand() * (res - 5);
    let dirX = 0;
    let dirZ = 0;
    let speed = 1.0;
    let water = 1.0;
    let sediment = 0;

    for (let step = 0; step < maxSteps; step++) {
      const ix = Math.floor(px);
      const iz = Math.floor(pz);
      if (ix < 1 || iz < 1 || ix >= res - 2 || iz >= res - 2) break;

      const fx = px - ix;
      const fz = pz - iz;
      const idx = iz * res + ix;

      const h00 = heights[idx];
      const h10 = heights[idx + 1];
      const h01 = heights[idx + res];
      const h11 = heights[idx + res + 1];

      const gx = (h10 - h00) * (1 - fz) + (h11 - h01) * fz;
      const gz = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;

      dirX = dirX * inertia - gx * (1 - inertia);
      dirZ = dirZ * inertia - gz * (1 - inertia);
      const len = Math.hypot(dirX, dirZ);
      if (len < 1e-5) break;
      dirX /= len;
      dirZ /= len;

      const nx = px + dirX;
      const nz = pz + dirZ;
      const nix = Math.floor(nx);
      const niz = Math.floor(nz);
      if (nix < 1 || niz < 1 || nix >= res - 2 || niz >= res - 2) break;

      const oldH =
        h00 * (1 - fx) * (1 - fz) +
        h10 * fx * (1 - fz) +
        h01 * (1 - fx) * fz +
        h11 * fx * fz;

      const nfx = nx - nix;
      const nfz = nz - niz;
      const nidx = niz * res + nix;
      const newH =
        heights[nidx] * (1 - nfx) * (1 - nfz) +
        heights[nidx + 1] * nfx * (1 - nfz) +
        heights[nidx + res] * (1 - nfx) * nfz +
        heights[nidx + res + 1] * nfx * nfz;

      const deltaH = newH - oldH;
      const capacity = Math.max(-deltaH * speed * water * sedimentCapacityFactor, 0.015);

      if (sediment > capacity || deltaH > 0) {
        const deposit =
          deltaH > 0 ? Math.min(deltaH, sediment) : (sediment - capacity) * depositSpeed;
        sediment -= deposit;
        heights[idx] += deposit * (1 - fx) * (1 - fz);
        heights[idx + 1] += deposit * fx * (1 - fz);
        heights[idx + res] += deposit * (1 - fx) * fz;
        heights[idx + res + 1] += deposit * fx * fz;
      } else {
        const erode = Math.min((capacity - sediment) * erodeSpeed, -deltaH * 0.9, 0.35);
        sediment += erode;
        heights[idx] -= erode * (1 - fx) * (1 - fz);
        heights[idx + 1] -= erode * fx * (1 - fz);
        heights[idx + res] -= erode * (1 - fx) * fz;
        heights[idx + res + 1] -= erode * fx * fz;
      }

      speed = Math.sqrt(Math.max(0.05, speed * speed - deltaH * 4));
      water *= 1 - evaporateSpeed;
      px = nx;
      pz = nz;
    }
  }
}

/**
 * Bilinear height sample at arbitrary world (x, z) coordinates.
 */
export function sampleHeightAt(grid: HeightfieldGrid, x: number, z: number): number {
  const size = grid.size ?? grid.worldSpan ?? WORLD_SIZE;
  const res = Math.max(2, grid.res ?? grid.resolution ?? 2);
  const half = size * 0.5;
  const fx = clamp(((x + half) / size) * (res - 1), 0, res - 1.0001);
  const fz = clamp(((z + half) / size) * (res - 1), 0, res - 1.0001);
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const idx = iz * res + ix;

  const h00 = grid.heights[idx] ?? 0;
  const h10 = grid.heights[idx + 1] ?? h00;
  const h01 = grid.heights[idx + res] ?? h00;
  const h11 = grid.heights[idx + res + 1] ?? h00;

  return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
}

/**
 * Analytical terrain slope in degrees at world (x, z).
 */
export function sampleSlopeDegAt(grid: HeightfieldGrid, x: number, z: number): number {
  const size = grid.size ?? grid.worldSpan ?? WORLD_SIZE;
  const res = Math.max(2, grid.res ?? grid.resolution ?? 2);
  const eps = size / (res - 1);
  const hx0 = sampleHeightAt(grid, x - eps, z);
  const hx1 = sampleHeightAt(grid, x + eps, z);
  const hz0 = sampleHeightAt(grid, x, z - eps);
  const hz1 = sampleHeightAt(grid, x, z + eps);
  const gx = (hx1 - hx0) / (2 * eps);
  const gz = (hz1 - hz0) / (2 * eps);
  return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
}

/**
 * Evaluates real game-engine walkability, watershed coverage, relief drama, and drainage flow paths.
 */
export function analyzeWorldPhysics(
  grid: HeightfieldGrid,
  world: WorldGenome
): WorldPhysicsReport {
  const size = grid.size ?? grid.worldSpan ?? WORLD_SIZE;
  const res = Math.max(2, grid.res ?? grid.resolution ?? 2);
  const cell = size / (res - 1);
  const half = size * 0.5;
  const waterY = world.terrain.waterLevel;

  let playableTotal = 0;
  let walkableCount = 0;
  let waterCount = 0;
  let slopeSum = 0;

  // Evaluate inner 76% playable game zone (-58..+58m)
  const pad = Math.floor(res * 0.12);
  for (let iz = pad; iz < res - pad; iz++) {
    for (let ix = pad; ix < res - pad; ix++) {
      const idx = iz * res + ix;
      const h = grid.heights[idx];
      playableTotal++;
      if (h <= waterY + 0.12) {
        waterCount++;
      } else {
        const gx = (grid.heights[idx + 1] - grid.heights[idx - 1]) / (2 * cell);
        const gz = (grid.heights[idx + res] - grid.heights[idx - res]) / (2 * cell);
        const slopeDeg = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
        slopeSum += slopeDeg;
        if (slopeDeg <= 26) walkableCount++;
      }
    }
  }

  const dryCount = Math.max(1, playableTotal - waterCount);
  const walkablePct = Math.round((walkableCount / Math.max(1, playableTotal)) * 100);
  const waterPct = Math.round((waterCount / Math.max(1, playableTotal)) * 100);
  const avgSlopeDeg = Number((slopeSum / dryCount).toFixed(1));
  const maxReliefM = Number(Math.max(1, grid.maxHeight - grid.minHeight).toFixed(1));

  // Vista drama score rewards balanced relief (12-28m), landmark variety, and navigable sightlines
  const reliefFactor = clamp(maxReliefM / 22, 0.35, 1.0);
  const landmarkFactor = clamp(world.landmarks.length / 4, 0.4, 1.0);
  const navFactor = clamp(walkablePct / 65, 0.35, 1.0);
  const vistaScore = Math.round(
    clamp((reliefFactor * 0.45 + landmarkFactor * 0.3 + navFactor * 0.25) * 100, 18, 99)
  );

  // Trace 10 steepest-descent hydrological flow splines from elevated ridges downhill
  const drainagePaths: [number, number, number][][] = [];
  const rand = mulberry32(world.terrain.seed + 991);
  for (let p = 0; p < 10; p++) {
    let wx = (rand() - 0.5) * size * 0.72;
    let wz = (rand() - 0.5) * size * 0.72;
    let wy = sampleHeightAt(grid, wx, wz);
    if (wy < waterY + 3.0) continue;

    const path: [number, number, number][] = [[wx, wy + 0.25, wz]];
    for (let s = 0; s < 26; s++) {
      const hx0 = sampleHeightAt(grid, wx - 1.5, wz);
      const hx1 = sampleHeightAt(grid, wx + 1.5, wz);
      const hz0 = sampleHeightAt(grid, wx, wz - 1.5);
      const hz1 = sampleHeightAt(grid, wx, wz + 1.5);
      const gx = (hx1 - hx0) / 3;
      const gz = (hz1 - hz0) / 3;
      const mag = Math.hypot(gx, gz);
      if (mag < 0.015) break;
      wx -= (gx / mag) * 2.2;
      wz -= (gz / mag) * 2.2;
      if (Math.abs(wx) > half * 0.88 || Math.abs(wz) > half * 0.88) break;
      wy = sampleHeightAt(grid, wx, wz);
      path.push([wx, Math.max(wy, waterY) + 0.25, wz]);
      if (wy <= waterY + 0.1) break;
    }
    if (path.length >= 5) {
      drainagePaths.push(path);
    }
  }

  return {
    walkablePct,
    waterPct,
    maxReliefM,
    avgSlopeDeg,
    vistaScore,
    drainagePaths,
  };
}

/**
 * Zero-Token Differentiable Geological Co-Evolution Solver:
 * Directly optimizes the world's physical terrain parameters for video games or film framing in milliseconds.
 */
export function coEvolveWorldGeology(
  sourceWorld: WorldGenome,
  objective: GeologyObjective
): WorldCoEvolutionResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const beforeGrid = buildHeightfield(sourceWorld.terrain, sourceWorld.landmarks);
  const before = analyzeWorldPhysics(beforeGrid, sourceWorld);

  const evolved = structuredClone(sourceWorld);

  if (objective === 'hydraulic_erosion') {
    evolved.terrain.erosionPasses = Math.min(10, evolved.terrain.erosionPasses + 2);
    evolved.terrain.roughness = clamp(evolved.terrain.roughness - 0.03, 0.3, 0.82);
  } else if (objective === 'thermal_weathering') {
    evolved.terrain.roughness = clamp(evolved.terrain.roughness - 0.1, 0.26, 0.8);
    evolved.terrain.ridgeWeight = clamp(evolved.terrain.ridgeWeight - 0.18, 0.05, 0.95);
    evolved.terrain.elevation = clamp(evolved.terrain.elevation * 0.88, 8, 32);
    evolved.terrain.pathCarveStrength = clamp(evolved.terrain.pathCarveStrength + 0.18, 0, 1);
  } else if (objective === 'carve_game_paths') {
    evolved.terrain.pathCarveStrength = clamp(evolved.terrain.pathCarveStrength + 0.35, 0.45, 1.0);
    evolved.terrain.waterLevel = clamp(evolved.terrain.waterLevel - 0.9, -2.5, 10);
    evolved.terrain.roughness = clamp(evolved.terrain.roughness - 0.06, 0.28, 0.8);
  } else if (objective === 'tectonic_uplift') {
    evolved.terrain.elevation = clamp(evolved.terrain.elevation + 4.5, 10, 34);
    evolved.terrain.ridgeWeight = clamp(evolved.terrain.ridgeWeight + 0.18, 0, 1);
    evolved.terrain.basinDepth = clamp(evolved.terrain.basinDepth + 0.08, 0, 0.85);
  }

  const afterGrid = buildHeightfield(evolved.terrain, evolved.landmarks);
  const after = analyzeWorldPhysics(afterGrid, evolved);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    world: evolved,
    before,
    after,
    objective,
    elapsedMs: Math.max(1, Math.round(t1 - t0)),
  };
}

/**
 * Compiles an entire WorldGenome into a render-ready 3D terrain mesh, grounded landmarks,
 * biome-accurate flora/rock instances, living actor patrols, physics report, and safe spawn point.
 */
export function compileWorldScene(world: WorldGenome): CompiledWorld {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const grid = buildHeightfield(world.terrain, world.landmarks);
  const res = grid.res;
  const half = grid.size * 0.5;
  const cell = grid.size / (res - 1);

  const vertCount = res * res;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);

  const cLow = hexToRgb01(world.biome.lowland);
  const cMid = hexToRgb01(world.biome.midland);
  const cHigh = hexToRgb01(world.biome.highland);
  const cPeak = hexToRgb01(world.biome.peak);

  const minH = grid.minHeight;
  const spanH = Math.max(1, grid.maxHeight - minH);
  const waterY = world.terrain.waterLevel;

  for (let iz = 0; iz < res; iz++) {
    const wz = -half + iz * cell;
    for (let ix = 0; ix < res; ix++) {
      const wx = -half + ix * cell;
      const vi = iz * res + ix;
      const h = grid.heights[vi];

      positions[vi * 3] = wx;
      positions[vi * 3 + 1] = h;
      positions[vi * 3 + 2] = wz;

      uvs[vi * 2] = (ix / (res - 1)) * 12;
      uvs[vi * 2 + 1] = (iz / (res - 1)) * 12;

      // Local slope estimate for authentic rock cliff stratification
      const ixL = Math.max(0, ix - 1);
      const ixR = Math.min(res - 1, ix + 1);
      const izD = Math.max(0, iz - 1);
      const izU = Math.min(res - 1, iz + 1);
      const gx = (grid.heights[iz * res + ixR] - grid.heights[iz * res + ixL]) / (2 * cell);
      const gz = (grid.heights[izU * res + ix] - grid.heights[izD * res + ix]) / (2 * cell);
      const slope = Math.hypot(gx, gz);

      const hNorm = clamp((h - minH) / spanH, 0, 1);
      const shoreMask = 1 - smoothstep(waterY - 0.5, waterY + 2.2, h);
      const peakMask = smoothstep(0.68, 0.92, hNorm);
      const cliffMask = smoothstep(0.32, 0.72, slope);

      // Blend shore -> midland -> highland cliff -> snow/ash peak
      let r = lerp(cMid[0], cLow[0], shoreMask);
      let g = lerp(cMid[1], cLow[1], shoreMask);
      let b = lerp(cMid[2], cLow[2], shoreMask);

      r = lerp(r, cHigh[0], cliffMask);
      g = lerp(g, cHigh[1], cliffMask);
      b = lerp(b, cHigh[2], cliffMask);

      r = lerp(r, cPeak[0], peakMask * (1 - cliffMask * 0.45));
      g = lerp(g, cPeak[1], peakMask * (1 - cliffMask * 0.45));
      b = lerp(b, cPeak[2], peakMask * (1 - cliffMask * 0.45));

      // Subtle organic micro-variation so terrain never looks flat plastic
      const micro = (hash2(ix, iz, world.terrain.seed + 19) - 0.5) * 0.045;
      colors[vi * 3] = clamp(r + micro, 0, 1);
      colors[vi * 3 + 1] = clamp(g + micro, 0, 1);
      colors[vi * 3 + 2] = clamp(b + micro, 0, 1);
    }
  }

  const quadCount = (res - 1) * (res - 1);
  const indices = new Uint32Array(quadCount * 6);
  let ptr = 0;
  for (let iz = 0; iz < res - 1; iz++) {
    for (let ix = 0; ix < res - 1; ix++) {
      const a = iz * res + ix;
      const b = a + 1;
      const c = a + res;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  // Smooth vertex normals
  const normals = new Float32Array(vertCount * 3);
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
    if (l > 1e-6) {
      normals[i] /= l;
      normals[i + 1] /= l;
      normals[i + 2] /= l;
    } else {
      normals[i + 1] = 1;
    }
  }

  // Ground all landmarks flush on terrain
  const groundedLandmarks: GroundedLandmark[] = world.landmarks.map((lm) => ({
    ...lm,
    y: sampleHeightAt(grid, lm.x, lm.z),
  }));

  // Populate biome-accurate instanced flora & rocks strictly on valid slopes above water
  const rand = mulberry32(world.terrain.seed + 777);
  const targetFlora = Math.round(45 + world.biome.floraDensity * 210);
  const flora: FloraInstance[] = [];

  for (let attempt = 0; attempt < targetFlora * 5 && flora.length < targetFlora; attempt++) {
    const x = (rand() - 0.5) * grid.size * 0.84;
    const z = (rand() - 0.5) * grid.size * 0.84;
    const y = sampleHeightAt(grid, x, z);

    // Strictly above water + below extreme snowline peak
    if (y <= waterY + 0.45) continue;
    const hNorm = (y - minH) / spanH;
    if (hNorm > 0.82) continue;

    const slopeDeg = sampleSlopeDegAt(grid, x, z);
    if (slopeDeg > 29) continue;

    // Keep clear of architectural landmarks
    let blocked = false;
    for (const lm of groundedLandmarks) {
      if (Math.hypot(x - lm.x, z - lm.z) < 6.8 * lm.scale) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    flora.push({
      x,
      y: y - 0.12, // embed root slightly so nothing floats on gentle slopes
      z,
      scale: 0.78 + rand() * 0.62,
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.08,
      tiltZ: (rand() - 0.5) * 0.08,
      tintMix: rand(),
    });
  }

  const rocks: RockInstance[] = [];
  const targetRocks = 85;
  for (let attempt = 0; attempt < targetRocks * 4 && rocks.length < targetRocks; attempt++) {
    const x = (rand() - 0.5) * grid.size * 0.86;
    const z = (rand() - 0.5) * grid.size * 0.86;
    const y = sampleHeightAt(grid, x, z);
    if (y <= waterY - 0.4) continue;

    let blocked = false;
    for (const lm of groundedLandmarks) {
      if (Math.hypot(x - lm.x, z - lm.z) < 5.5 * lm.scale) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;

    const baseS = 0.65 + rand() * 1.65;
    rocks.push({
      x,
      y: y - baseS * 0.28,
      z,
      scaleX: baseS * (0.8 + rand() * 0.55),
      scaleY: baseS * (0.55 + rand() * 0.65),
      scaleZ: baseS * (0.8 + rand() * 0.55),
      rotX: rand() * 0.4,
      rotY: rand() * Math.PI * 2,
      rotZ: rand() * 0.4,
      shade: 0.82 + rand() * 0.34,
    });
  }

  // Expand living Loom3D kinetic actor patrols
  const actors: CompiledActorInstance[] = [];
  world.actors.forEach((spec, sIdx) => {
    for (let k = 0; k < spec.count; k++) {
      actors.push({
        id: `${spec.id}_${k}`,
        archetypeId: spec.archetypeId,
        motionMode: spec.motionMode,
        centerX: (k % 2 === 0 ? 1 : -1) * (4 + sIdx * 5),
        centerZ: -4 + (k - 0.5) * 6,
        patrolRadius: spec.patrolRadius * (0.85 + k * 0.14),
        altitudeOffset: spec.altitudeOffset + k * 1.4,
        phaseOffset: (k / Math.max(1, spec.count)) * Math.PI * 2 + sIdx * 1.3,
        scale: spec.scale,
        speed: spec.motionMode === 'flight' ? 0.24 : 0.14,
      });
    }
  });

  // Pick a guaranteed open, dry First-Person Playtest spawn point facing primary hero landmark
  const heroLm = groundedLandmarks[0] ?? { x: 0, y: waterY + 4, z: -14, scale: 1.4 };
  let spawnX = heroLm.x + 12;
  let spawnZ = heroLm.z + 24;
  let bestScore = -Infinity;

  for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 10) {
    for (const dist of [18, 24, 30]) {
      const cx = clamp(heroLm.x + Math.sin(angle) * dist, -44, 44);
      const cz = clamp(heroLm.z + Math.cos(angle) * dist, -44, 44);
      const cy = sampleHeightAt(grid, cx, cz);
      const slope = sampleSlopeDegAt(grid, cx, cz);
      if (cy <= waterY + 0.6) continue;
      // Prefer gentle walkable terrain slightly south (+Z) of landmark for iconic vista framing
      const score = (32 - slope) + (cz > heroLm.z ? 8 : 0) + clamp(cy - waterY, 0, 8);
      if (score > bestScore) {
        bestScore = score;
        spawnX = cx;
        spawnZ = cz;
      }
    }
  }
  const spawnY = Math.max(sampleHeightAt(grid, spawnX, spawnZ), waterY + 0.8);
  const spawnYaw = Math.atan2(heroLm.x - spawnX, heroLm.z - spawnZ);

  const physics = analyzeWorldPhysics(grid, world);
  const terrainTris = quadCount * 2;
  const landmarkTris = groundedLandmarks.length * 420;
  const floraTris = flora.length * 64 + rocks.length * 24;
  const actorTris = actors.length * 4500;
  const totalTriangles = terrainTris + landmarkTris + floraTris + actorTris;

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    grid,
    positions,
    normals,
    colors,
    uvs,
    indices,
    landmarks: groundedLandmarks,
    flora,
    rocks,
    actors,
    spawnPos: [spawnX, spawnY, spawnZ],
    spawnYaw,
    physics,
    totalTriangles,
    compileTimeMs: Math.max(1, Math.round(t1 - t0)),
  };
}
