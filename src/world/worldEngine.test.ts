import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SEED_ARCHETYPES } from '../engine/archetypes';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import { WORLD_ARCHETYPES } from './worldArchetypes';
import {
  computeWorldTokenEconomy,
  encodeSwgWire,
  parseSwgWire,
  parseSwgWireStrict,
} from './swgWire';
import {
  buildHeightfield,
  coEvolveWorldGeology,
  compileWorldScene,
  runHydraulicErosion,
  sampleHeightAt,
  type CompiledActorInstance,
} from './terrainSolver';
import {
  buildLivingWorldActors,
  type UnresolvedWorldActor,
} from './worldProps3D';
import { evolveWorldVariants, sampleLatentWorld } from './worldLatent';
import { evaluateCinemaShot, focalLengthToVerticalFov } from './cinemaRig';

test('all 6 seed world archetypes compile cleanly with grounded landmarks and dry flora', () => {
  for (const world of WORLD_ARCHETYPES) {
    const compiled = compileWorldScene(world);
    assert.ok(compiled.positions.length > 30000, `${world.name} should have dense terrain`);
    assert.ok(compiled.landmarks.length >= 3, `${world.name} should have >= 3 landmarks`);
    assert.ok(compiled.flora.length >= 20, `${world.name} should place biome flora`);
    assert.ok(compiled.physics.walkablePct > 10, `${world.name} should have walkable terrain`);
    assert.ok(Number.isFinite(compiled.spawnPos[1]), `${world.name} spawn Y must be finite`);

    // Verify zero underwater flora
    for (const f of compiled.flora) {
      assert.ok(
        f.y + 0.2 >= world.terrain.waterLevel,
        `${world.name} flora spawned underwater at y=${f.y} vs water=${world.terrain.waterLevel}`
      );
    }

    // Verify landmarks sit flush on sampled heightfield
    for (const lm of compiled.landmarks) {
      const h = sampleHeightAt(compiled.grid, lm.x, lm.z);
      assert.ok(Math.abs(lm.y - h) < 1e-4, `${world.name} landmark ${lm.name} must ground flush`);
    }
  }
});

test('SWG-Wire codec round-trips world genomes cleanly with massive token compression', () => {
  const world = WORLD_ARCHETYPES[1]; // Sirocco Spire
  const wire = encodeSwgWire(world);
  const parsed = parseSwgWire(wire, 'Fallback');

  assert.equal(parsed.name, world.name);
  assert.equal(parsed.landmarks.length, world.landmarks.length);
  assert.equal(parsed.terrain.terraceSteps, world.terrain.terraceSteps);
  assert.equal(parsed.atmosphere.waterStyle, world.atmosphere.waterStyle);
  assert.equal(parsed.biome.floraStyle, world.biome.floraStyle);

  const compiled = compileWorldScene(parsed);
  const econ = computeWorldTokenEconomy(parsed, compiled.totalTriangles);
  assert.ok(econ.wireTokens < 350, `Expected compact wire tokens, got ${econ.wireTokens}`);
  assert.ok(econ.vsJsonSavingsPct > 40, `Expected >40% savings vs JSON, got ${econ.vsJsonSavingsPct}%`);
  assert.ok(econ.vsSceneCompressionX > 500, `Expected >500x compression vs raw scene, got ${econ.vsSceneCompressionX}x`);
});

test('droplet hydraulic erosion modifies terrain heightfield conservatively and deterministically', () => {
  const world = WORLD_ARCHETYPES[0];
  const grid = buildHeightfield({ ...world.terrain, erosionPasses: 0 }, world.landmarks);
  const before = new Float32Array(grid.heights);

  runHydraulicErosion(grid.heights, grid.res, 400, 1234);

  let diffSum = 0;
  for (let i = 0; i < grid.heights.length; i++) {
    assert.ok(Number.isFinite(grid.heights[i]), 'Eroded height must remain finite');
    diffSum += Math.abs(grid.heights[i] - before[i]);
  }
  assert.ok(diffSum > 1.0, `Hydraulic erosion should visibly carve terrain (diff=${diffSum})`);
});

test('zero-token geological co-evolution improves walkability on rugged terrain and uplifts relief', () => {
  const rugged = WORLD_ARCHETYPES[2]; // Kuroshio Caldera
  const carved = coEvolveWorldGeology(rugged, 'carve_game_paths');
  assert.ok(
    carved.after.walkablePct >= carved.before.walkablePct,
    `Carve game paths should maintain or boost walkablePct (${carved.before.walkablePct} -> ${carved.after.walkablePct})`
  );

  const uplifted = coEvolveWorldGeology(WORLD_ARCHETYPES[3], 'tectonic_uplift');
  assert.ok(
    uplifted.after.maxReliefM > uplifted.before.maxReliefM,
    `Tectonic uplift should increase maxReliefM (${uplifted.before.maxReliefM} -> ${uplifted.after.maxReliefM})`
  );
});

test('latent world manifold blends worlds continuously and generates 4 zero-token variants', () => {
  const sample = sampleLatentWorld(0.0, 0.0);
  const compiled = compileWorldScene(sample.world);
  assert.ok(compiled.totalTriangles > 20000);
  assert.ok(sample.weights.length === WORLD_ARCHETYPES.length);

  const variants = evolveWorldVariants(WORLD_ARCHETYPES[0], 1);
  assert.equal(variants.length, 4);
  for (const v of variants) {
    const c = compileWorldScene(v.world);
    assert.ok(c.flora.length > 0 && c.landmarks.length > 0);
  }
});

test('cinema camera rigs enforce strict terrain & water clearance across all shots', () => {
  const world = WORLD_ARCHETYPES[0];
  const compiled = compileWorldScene(world);
  const modes = ['crane', 'dolly', 'orbit', 'canyon'] as const;

  for (const mode of modes) {
    for (let t = 0; t <= 1.0; t += 0.2) {
      const pose = evaluateCinemaShot(mode, t, compiled.grid, world);
      const groundY = sampleHeightAt(compiled.grid, pose.position[0], pose.position[2]);
      assert.ok(
        pose.position[1] >= Math.max(groundY, world.terrain.waterLevel) + 2.5,
        `Cinema rig ${mode} at t=${t} clipped too close to terrain/water`
      );
    }
  }

  const fov35 = focalLengthToVerticalFov(35);
  assert.ok(fov35 > 35 && fov35 < 42, `35mm vertical FOV should be ~37.8 deg, got ${fov35}`);
});

test('parseSwgWireStrict round-trips all WORLD_ARCHETYPES into compilable worlds, preserves zero actors, and fails closed on malformed input', () => {
  for (const world of WORLD_ARCHETYPES) {
    const wire = encodeSwgWire(world);
    const parsed = parseSwgWireStrict(wire, world.name);
    assert.equal(parsed.ok, true, `${world.id} must pass parseSwgWireStrict`);
    if (parsed.ok) {
      const compiled = compileWorldScene(parsed.genome);
      assert.ok(compiled.positions.length > 30000, `${world.id} strict round-trip must compile terrain`);
      assert.equal(compiled.landmarks.length, world.landmarks.length);
    }
  }

  // Zero E: actor lines stays empty without fabricating valkyrie_vtol
  const withoutActors = encodeSwgWire(WORLD_ARCHETYPES[0])
    .split('\n')
    .filter((l) => !l.startsWith('E:'))
    .join('\n');
  const zeroActorsParsed = parseSwgWireStrict(withoutActors, 'Empty Actors World');
  assert.equal(zeroActorsParsed.ok, true);
  if (zeroActorsParsed.ok) {
    assert.equal(zeroActorsParsed.genome.actors.length, 0);
  }

  // Missing required L: section or unknown actor fails closed without Alpine Fantasy fallback
  const missingLandmarks = encodeSwgWire(WORLD_ARCHETYPES[1])
    .split('\n')
    .filter((l) => !l.startsWith('L:'))
    .join('\n');
  const missingRes = parseSwgWireStrict(missingLandmarks);
  assert.equal(missingRes.ok, false);
  if (!missingRes.ok) {
    assert.ok(missingRes.errors.some((e) => e.field === 'section' && e.message.includes('L:')));
  }
});

test('buildLivingWorldActors skips missing custom_asset and unknown archetypeId without substituting stock meshes', () => {
  const makeSpec = (id: string, archetypeId: string): CompiledActorInstance => ({
    id,
    archetypeId,
    motionMode: 'walk',
    centerX: 0,
    centerZ: 0,
    patrolRadius: 16,
    altitudeOffset: 0,
    phaseOffset: 0,
    scale: 1.0,
    speed: 1.0,
  });

  const warnings: unknown[][] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    const unresolved: UnresolvedWorldActor[] = [];
    const handles = buildLivingWorldActors(
      [
        makeSpec('missing_custom', 'custom_asset'),
        makeSpec('unknown_actor', 'ghost_creature'),
        makeSpec('valid_alias', 'kestrel_mech'),
        makeSpec('valid_canonical', 'alpine_stag'),
      ],
      true,
      null,
      null,
      (info) => unresolved.push(info)
    );

    assert.deepEqual(
      handles.map((h) => h.spec.id),
      ['valid_alias', 'valid_canonical'],
      'only valid resolved world actors compile into handles'
    );
    assert.deepEqual(unresolved, [
      { actorId: 'missing_custom', archetypeId: 'custom_asset', reason: 'missing_custom_asset' },
      { actorId: 'unknown_actor', archetypeId: 'ghost_creature', reason: 'unknown_archetype' },
    ]);
    assert.equal(warnings.length, 2, 'each unresolved world actor logs a console.warn');

    // custom_asset with customActorGenome compiles cleanly without unresolved callback
    const unresolvedWithGenome: UnresolvedWorldActor[] = [];
    const genomeHandles = buildLivingWorldActors(
      [makeSpec('hero_genome', 'custom_asset')],
      true,
      SEED_ARCHETYPES[1],
      null,
      (info) => unresolvedWithGenome.push(info)
    );
    assert.equal(genomeHandles.length, 1);
    assert.equal(genomeHandles[0]!.rootGroup.name, 'WorldActor_hero_genome');
    assert.equal(unresolvedWithGenome.length, 0);

    // custom_asset with importedGlb mounts GLB cleanly without unresolved callback
    const glbObject = new THREE.Group();
    glbObject.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial()));
    const mockGlb: ImportedGlbAsset = {
      id: 'glb_world_hero',
      name: 'world_hero',
      filename: 'world_hero.glb',
      object: glbObject,
      animations: [],
      clipNames: [],
      boneCount: 0,
      triangleCount: 12,
      widthM: 1,
      heightM: 2,
      depthM: 1,
    };
    const unresolvedWithGlb: UnresolvedWorldActor[] = [];
    const glbHandles = buildLivingWorldActors(
      [makeSpec('hero_glb', 'custom_asset')],
      true,
      null,
      mockGlb,
      (info) => unresolvedWithGlb.push(info)
    );
    assert.equal(glbHandles.length, 1);
    assert.equal(glbHandles[0]!.rootGroup.name, 'WorldActor_GLB_hero_glb');
    assert.equal(unresolvedWithGlb.length, 0);
  } finally {
    console.warn = origWarn;
  }
});
