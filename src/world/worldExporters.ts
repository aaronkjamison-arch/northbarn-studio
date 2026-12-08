import { encodeSwgWire } from './swgWire';
import type { CompiledWorld } from './terrainSolver';
import type { WorldGenome } from './worldGenome';

/**
 * Exports a normalized grayscale PNG Heightmap (ready for Unreal Engine Landscape,
 * Unity Terrain, Godot, or Blender Displace modifier).
 */
export function downloadWorldHeightmapPNG(
  compiled: CompiledWorld,
  filename: string
): void {
  const { res, heights, minHeight, maxHeight } = compiled.grid;
  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const img = ctx.createImageData(res, res);
  const span = Math.max(0.01, maxHeight - minHeight);

  for (let i = 0; i < heights.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round(((heights[i] - minHeight) / span) * 255)));
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
}

/**
 * Exports the complete SWG-Wire + WorldGenome JSON blueprint for AI pipelines,
 * virtual production shot lists, or reproducible procedural regeneration.
 */
export function downloadWorldBlueprintJSON(
  world: WorldGenome,
  compiled: CompiledWorld,
  filename: string
): void {
  const payload = {
    format: 'Loom3D-SWG-World-v1',
    swgWire: encodeSwgWire(world),
    world,
    diagnostics: {
      worldSizeMeters: compiled.grid.size,
      heightmapResolution: compiled.grid.res,
      walkablePct: compiled.physics.walkablePct,
      waterPct: compiled.physics.waterPct,
      maxReliefM: compiled.physics.maxReliefM,
      floraCount: compiled.flora.length,
      rockCount: compiled.rocks.length,
      spawnPos: compiled.spawnPos,
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
