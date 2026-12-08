import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_ARCHETYPES } from './archetypes';
import { DEFAULT_LATENT_MODULATORS } from './semanticGenome';
import { buildGameReadyAssetPack } from './gameMeshOptimizer';

test('buildGameReadyAssetPack produces monotonic triangle decimation across LOD0 -> LOD1 -> LOD2', () => {
  const mantis = structuredClone(SEED_ARCHETYPES[0]);
  const pack = buildGameReadyAssetPack(mantis, DEFAULT_LATENT_MODULATORS);

  const [lod0, lod1, lod2] = pack.lods;
  assert.ok(lod0.triangleCount > 0, 'LOD0 must compile valid triangles');
  assert.ok(
    lod1.triangleCount < lod0.triangleCount,
    `Expected LOD1 (${lod1.triangleCount}) < LOD0 (${lod0.triangleCount})`
  );
  assert.ok(
    lod2.triangleCount <= lod1.triangleCount,
    `Expected LOD2 (${lod2.triangleCount}) <= LOD1 (${lod1.triangleCount})`
  );
  assert.ok(lod2.reductionPct >= 25, `Expected meaningful LOD2 reduction, got ${lod2.reductionPct}%`);
});

test('buildGameReadyAssetPack generates valid non-zero AABB and Character Capsule colliders', () => {
  const arch = structuredClone(SEED_ARCHETYPES[1]);
  const pack = buildGameReadyAssetPack(arch, DEFAULT_LATENT_MODULATORS);

  assert.ok(pack.colliders.aabb.size[0] > 0.2);
  assert.ok(pack.colliders.aabb.size[1] > 0.2);
  assert.ok(pack.colliders.aabb.size[2] > 0.2);
  assert.ok(pack.colliders.rootCapsule.radius > 0.08);
  assert.ok(pack.colliders.rootCapsule.height >= pack.colliders.rootCapsule.radius * 2);
  assert.ok(pack.colliders.compoundCapsules.length > 0);
});
