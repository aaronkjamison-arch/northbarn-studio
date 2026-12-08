import type { CinemaRigMode, WorldGenome } from './worldGenome';
import { sampleHeightAt, type HeightfieldGrid } from './terrainSolver';

export interface CinemaCameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

/**
 * Evaluates a smooth, terrain-cleared cinematic camera rail pose for film previs
 * and establishing shots. Always clamps camera Y above terrain & water so shots never clip underground.
 */
export function evaluateCinemaShot(
  rigMode: CinemaRigMode,
  progress: number,
  grid: HeightfieldGrid,
  world: WorldGenome
): CinemaCameraPose {
  const t = ((progress % 1) + 1) % 1;
  const hero = world.landmarks[0] ?? { x: 0, z: -14, scale: 1.4 };
  const heroY = sampleHeightAt(grid, hero.x, hero.z) + 4.5 * hero.scale;
  const waterY = world.terrain.waterLevel;

  let px = 0;
  let py = 24;
  let pz = 42;
  let tx = hero.x;
  let ty = heroY;
  let tz = hero.z;

  if (rigMode === 'crane') {
    // Sweeping film establishing crane rise & arc over hero landmark
    const angle = -0.65 + t * 1.3;
    const dist = 42 - t * 14;
    px = hero.x + Math.sin(angle) * dist;
    pz = hero.z + Math.cos(angle) * dist;
    py = heroY + 4 + Math.sin(t * Math.PI) * 18;
    tx = hero.x;
    ty = heroY * 0.9;
    tz = hero.z;
  } else if (rigMode === 'dolly') {
    // Low anamorphic tracking dolly gliding past the hero silhouette
    px = hero.x - 28 + t * 56;
    pz = hero.z + 20 + Math.sin(t * Math.PI) * 6;
    py = sampleHeightAt(grid, px, pz) + 4.2;
    tx = hero.x + (t - 0.5) * 6;
    ty = heroY + 1.5;
    tz = hero.z;
  } else if (rigMode === 'orbit') {
    // Full 360-degree aerial helicopter hero flyby
    const theta = t * Math.PI * 2;
    const radius = 38;
    px = hero.x + Math.sin(theta) * radius;
    pz = hero.z + Math.cos(theta) * radius;
    py = heroY + 13 + Math.sin(theta * 2) * 3.5;
    tx = hero.x;
    ty = heroY * 0.85;
    tz = hero.z;
  } else if (rigMode === 'canyon') {
    // Dynamic S-curve flythrough across the valley toward the landmarks
    const s = t * 2 - 1; // -1..+1
    px = Math.sin(s * Math.PI * 0.85) * 26;
    pz = 44 - t * 62;
    py = sampleHeightAt(grid, px, pz) + 7.5;
    const aheadT = Math.min(1, t + 0.14);
    const aheadS = aheadT * 2 - 1;
    tx = Math.sin(aheadS * Math.PI * 0.85) * 20;
    tz = 44 - aheadT * 62;
    ty = Math.max(sampleHeightAt(grid, tx, tz) + 3.5, waterY + 3.5);
  }

  // Enforce strict terrain & water clearance so cinema rigs never clip through ground
  const floorHere = Math.max(sampleHeightAt(grid, px, pz), waterY);
  py = Math.max(py, floorHere + 2.8);

  return {
    position: [px, py, pz],
    target: [tx, ty, tz],
  };
}

/**
 * Samples 32 points along the active Cinema Camera Rail for the 3D Director Overlay.
 */
export function sampleCinemaRailPoints(
  rigMode: CinemaRigMode,
  grid: HeightfieldGrid,
  world: WorldGenome,
  samples = 36
): [number, number, number][] {
  const mode: CinemaRigMode = rigMode === 'free' ? 'crane' : rigMode;
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= samples; i++) {
    const pose = evaluateCinemaShot(mode, i / samples, grid, world);
    pts.push(pose.position);
  }
  return pts;
}

/**
 * Converts film focal length (mm on 35mm full-frame sensor) into Three.js vertical FOV (degrees).
 */
export function focalLengthToVerticalFov(focalLengthMm: number): number {
  const sensorHeightMm = 24;
  return (2 * Math.atan(sensorHeightMm / (2 * focalLengthMm)) * 180) / Math.PI;
}
