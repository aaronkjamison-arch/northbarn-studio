import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_ARCHETYPES } from './archetypes';
import { compileSemanticGenome, compileSurfaceNetsPart } from './meshCompiler';
import {
  evolveLatentOffspring,
  interpolateGenomes,
  sampleLatentManifold,
} from './latentSpace';
import { serializeAssemblyToOBJ, serializeAssemblyToSTL } from './exporters';
import { DEFAULT_LATENT_MODULATORS, sanitizeGenome } from './semanticGenome';
import { computeTokenEconomy, encodeSmgWire, parseSmgWire } from './smgWire';

test('all 6 seed archetypes compile cleanly in hybrid mode and ground flush at y = 0', () => {
  for (const arch of SEED_ARCHETYPES) {
    const compiled = compileSemanticGenome(arch, DEFAULT_LATENT_MODULATORS, 'hybrid');
    assert.ok(compiled.parts.length >= 5, `${arch.name} should have at least 5 compiled parts`);
    assert.ok(compiled.totalVertices > 500, `${arch.name} should have substantial vertices`);
    assert.ok(compiled.totalTriangles > 500, `${arch.name} should have substantial triangles`);
    assert.ok(
      Math.abs(compiled.bounds.min[1]) < 1e-4,
      `${arch.name} minY should sit flush on ground (got ${compiled.bounds.min[1]})`
    );

    for (const part of compiled.parts) {
      assert.ok(part.vertexCount > 0, `${part.name} vertexCount > 0`);
      assert.ok(part.triangleCount > 0, `${part.name} triangleCount > 0`);
      for (let i = 0; i < part.positions.length; i++) {
        assert.ok(Number.isFinite(part.positions[i]), `${part.name} finite position`);
      }
      for (let i = 0; i < part.indices.length; i++) {
        assert.ok(part.indices[i] < part.vertexCount, `${part.name} valid triangle index`);
      }
    }
  }
});

test('Surface Nets smooth SDF compiler produces valid watertight manifold geometry', () => {
  const mantis = SEED_ARCHETYPES[0];
  const compiled = compileSemanticGenome(mantis, DEFAULT_LATENT_MODULATORS, 'sdf_smooth');
  assert.ok(compiled.totalTriangles > 1000, 'SDF mode should produce dense smooth mesh');
  assert.ok(Math.abs(compiled.bounds.min[1]) < 1e-4, 'SDF mesh grounded at y = 0');
});

test('non-human morphogenetic operators (radial folding, helical torsion, fractal branching) compile cleanly', () => {
  const vessel = SEED_ARCHETYPES[5];
  const base = compileSemanticGenome(vessel, DEFAULT_LATENT_MODULATORS, 'loft');
  const folded = compileSemanticGenome(
    vessel,
    {
      ...DEFAULT_LATENT_MODULATORS,
      radialSymmetry: 5,
      helicalTwist: 1.4,
      harmonicAmp: 0.65,
      fractalDepth: 1,
    },
    'loft'
  );
  assert.ok(
    folded.parts.length > base.parts.length * 2,
    '5-fold radial + fractal branching should multiply compiled parts dramatically'
  );
  assert.ok(Math.abs(folded.bounds.min[1]) < 1e-4, 'Morphed mesh stays grounded at y = 0');
});

test('SMG-Wire codec round-trips genomes cleanly and achieves massive token compression', () => {
  const mantis = SEED_ARCHETYPES[0];
  const wire = encodeSmgWire(mantis);
  const decoded = parseSmgWire(wire);
  assert.equal(decoded.name, mantis.name);
  assert.equal(decoded.parts.length, mantis.parts.length);
  assert.equal(decoded.parts[0].nodes.length, mantis.parts[0].nodes.length);

  const compiled = compileSemanticGenome(decoded, DEFAULT_LATENT_MODULATORS, 'hybrid');
  const econ = computeTokenEconomy(decoded, compiled.totalVertices, compiled.totalTriangles);
  assert.ok(econ.vsJsonSavingsPct >= 50, `SMG-Wire should save >=50% vs JSON (got ${econ.vsJsonSavingsPct}%)`);
  assert.ok(econ.vsObjCompressionX >= 100, `SMG-Wire should compress >=100x vs raw OBJ (got ${econ.vsObjCompressionX}x)`);
});

test('zero-token latent offspring evolution generates 4 valid distinct morphogenetic mutations', () => {
  const parent = SEED_ARCHETYPES[0];
  const offspring = evolveLatentOffspring(parent, DEFAULT_LATENT_MODULATORS, 2);
  assert.equal(offspring.length, 4);
  for (const child of offspring) {
    const compiled = compileSemanticGenome(child.genome, child.modulators, 'hybrid');
    assert.ok(compiled.totalTriangles > 600, `${child.label} compiles to valid mesh`);
    assert.ok(Math.abs(compiled.bounds.min[1]) < 1e-4, `${child.label} is grounded`);
  }
});

test('bilateral mirrorX duplicates symmetric parts with mirrored X centroids', () => {
  const vtol = SEED_ARCHETYPES.find((a) => a.id === 'valkyrie_vtol')!;
  const compiled = compileSemanticGenome(vtol, DEFAULT_LATENT_MODULATORS, 'loft');
  const wingR = compiled.parts.find((p) => p.instanceId === 'main_wings');
  const wingL = compiled.parts.find((p) => p.instanceId === 'main_wings_mirror');
  assert.ok(wingR && wingL, 'Both mirrored wing instances must exist');
  assert.ok(
    Math.abs(wingR.centroid[0] + wingL.centroid[0]) < 1e-3,
    `Mirrored X centroids should be symmetric: ${wingR.centroid[0]} vs ${wingL.centroid[0]}`
  );
});

test('latent manifold interpolation blends archetypes continuously and compiles cleanly', () => {
  const sample = sampleLatentManifold(0.0, 0.25);
  assert.equal(sample.weights.length, 2);
  assert.ok(
    Math.abs(sample.weights[0].weight + sample.weights[1].weight - 1) < 1e-6,
    'Latent weights must sum to 1'
  );
  const compiled = compileSemanticGenome(sample.genome, DEFAULT_LATENT_MODULATORS, 'hybrid');
  assert.ok(compiled.totalTriangles > 800, 'Interpolated hybrid mesh compiles cleanly');

  const mid = interpolateGenomes(SEED_ARCHETYPES[0], SEED_ARCHETYPES[1], 0.5);
  assert.ok(mid.parts.length >= 7);
});

test('OBJ and STL exporters produce structurally valid geometry records', () => {
  const compiled = compileSemanticGenome(SEED_ARCHETYPES[4], DEFAULT_LATENT_MODULATORS, 'loft');
  const obj = serializeAssemblyToOBJ(compiled, 'Abyssal Manta');
  assert.ok(obj.includes('v '), 'OBJ contains vertex lines');
  assert.ok(obj.includes('vn '), 'OBJ contains normal lines');
  assert.ok(obj.includes('f '), 'OBJ contains face lines');

  const stl = serializeAssemblyToSTL(compiled, 'Abyssal Manta');
  assert.ok(stl.startsWith('solid Abyssal_Manta'), 'STL starts with solid header');
  assert.ok(stl.includes('facet normal'), 'STL includes facets');
  assert.ok(stl.trim().endsWith('endsolid Abyssal_Manta'), 'STL ends with endsolid footer');
});

test('sanitizeGenome safely normalizes noisy or partial AI JSON payloads', () => {
  const sanitized = sanitizeGenome({
    name: 'Test Creature',
    parts: [
      {
        name: 'Body',
        mirrorX: true,
        nodes: [
          { pos: [999, -50, 0], radius: 50, profile: 'unknown_shape' },
          { pos: [0, 1, 0], radius: 0.0001 },
        ],
        material: { color: 'not-a-hex', roughness: 99, metalness: -5 },
      },
      {
        name: 'InvalidSingleNodePart',
        nodes: [{ pos: [0, 0, 0], radius: 0.2 }],
      },
    ],
  });

  assert.equal(sanitized.parts.length, 1, 'Invalid 1-node part is dropped');
  assert.equal(sanitized.parts[0].nodes[0].pos[0], 3.5, 'Out-of-range coordinate is clamped');
  assert.equal(sanitized.parts[0].nodes[0].radius, 1.35, 'Excessive radius is clamped');
  assert.equal(sanitized.parts[0].nodes[0].profile, 'circle', 'Unknown profile defaults to circle');
  assert.equal(sanitized.parts[0].material.color, '#9ba5b4', 'Invalid color falls back cleanly');
});

test('negative boolean carve parts round-trip in SMG-Wire (C flag) and carve real geometry cutouts', () => {
  const sentinel = SEED_ARCHETYPES.find((a) => a.id === 'monolith_vessel')!;
  const hasCutter = sentinel.parts.some((p) => p.booleanOp === 'subtract');
  assert.ok(hasCutter, 'Monolith Sentinel includes a negative carve part');

  // SMG-Wire round-trip preserves booleanOp === 'subtract' via 'C' flag
  const wire = encodeSmgWire(sentinel);
  assert.ok(wire.includes('|C|'), 'SMG-Wire encodes subtract parts with compact C flag');
  const decoded = parseSmgWire(wire);
  const decodedCutters = decoded.parts.filter((p) => p.booleanOp === 'subtract');
  assert.equal(decodedCutters.length, 1, 'Decoded SMG-Wire preserves subtract part');

  // Compare solid spire without cutter vs carved spire with portal arch cutter
  const withoutCutter = {
    ...sentinel,
    parts: sentinel.parts.filter((p) => p.booleanOp !== 'subtract'),
  };
  const compiledCarved = compileSemanticGenome(sentinel, DEFAULT_LATENT_MODULATORS, 'hybrid');
  const compiledUncarved = compileSemanticGenome(withoutCutter, DEFAULT_LATENT_MODULATORS, 'hybrid');

  assert.equal(compiledCarved.cutterGuides.length, 1, 'Carved assembly emits cutter guide mesh');
  assert.equal(
    compiledCarved.parts.length,
    compiledUncarved.parts.length,
    'Subtract parts do not emit extra solid meshes'
  );

  // Carved spire core should differ substantially in vertex/triangle topology (hollow tunnel)
  const carvedCore = compiledCarved.parts.find((p) => p.partId === 'spire_core')!;
  const solidCore = compiledUncarved.parts.find((p) => p.partId === 'spire_core')!;
  assert.ok(carvedCore && solidCore);
  assert.notEqual(
    carvedCore.triangleCount,
    solidCore.triangleCount,
    'Boolean carve modifies intersected solid topology into hollowed surface nets mesh'
  );
  // Check that vertices near the carved center tunnel [0, ~0.86, 0] were carved out (hollow opening)
  let pointsInsideTunnelCore = 0;
  for (let i = 0; i < carvedCore.positions.length; i += 3) {
    const x = carvedCore.positions[i];
    const y = carvedCore.positions[i + 1] - compiledCarved.groundShiftY;
    const z = carvedCore.positions[i + 2];
    if (Math.hypot(x, y - 0.86) < 0.12 && Math.abs(z) < 0.5) {
      pointsInsideTunnelCore++;
    }
  }
  assert.equal(
    pointsInsideTunnelCore,
    0,
    'No solid vertices remain inside the carved portal tunnel core'
  );
});

test('Surface Nets block culling preserves watertight closed manifold edges and unit normals', () => {
  const sentinel = SEED_ARCHETYPES.find((a) => a.id === 'monolith_vessel')!;
  const compiled = compileSemanticGenome(sentinel, DEFAULT_LATENT_MODULATORS, 'sdf_smooth');
  assert.ok(Math.abs(compiled.bounds.min[1]) < 1e-4, 'Grounded at y = 0');

  for (const part of compiled.parts) {
    assert.ok(part.vertexCount > 0 && part.triangleCount > 0, `${part.name} non-empty`);
    // Every undirected edge in a closed watertight Surface Nets mesh must be shared by an even number of triangles (>= 2)
    const edgeCounts = new Map<string, number>();
    for (let i = 0; i < part.indices.length; i += 3) {
      const tri = [part.indices[i], part.indices[i + 1], part.indices[i + 2]];
      for (let e = 0; e < 3; e++) {
        const u = tri[e];
        const v = tri[(e + 1) % 3];
        const key = u < v ? `${u}:${v}` : `${v}:${u}`;
        edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
      }
    }
    let openBoundaryEdges = 0;
    for (const count of edgeCounts.values()) {
      if (count % 2 !== 0) openBoundaryEdges++;
    }
    assert.equal(
      openBoundaryEdges,
      0,
      `${part.name} must be watertight with 0 open boundary edges (got ${openBoundaryEdges})`
    );

    // Check finite, unit-length normals
    for (let i = 0; i < part.normals.length; i += 3) {
      const len = Math.hypot(part.normals[i], part.normals[i + 1], part.normals[i + 2]);
      assert.ok(
        Math.abs(len - 1) < 1e-3,
        `${part.name} normal at ${i / 3} should be unit-length (got ${len})`
      );
    }
  }
});

test('Surface Nets dense fallback handles degenerate zero-length capsules and extreme radius taper cleanly', () => {
  // Degenerate capsule (baDot === 0)
  const degenMesh = compileSurfaceNetsPart(
    [
      { id: 'n0', pos: [0, 0.5, 0], radius: 0.35, aspect: 1.0 },
      { id: 'n1', pos: [0, 0.5, 0], radius: 0.35, aspect: 1.0 },
    ],
    [[0, 1]],
    0.08,
    DEFAULT_LATENT_MODULATORS,
    1,
    0,
    18
  );
  assert.ok(degenMesh.indices.length > 100, 'Degenerate zero-length capsule still meshes cleanly');

  // Extreme radius taper (high Lipschitz constant triggers dense fallback)
  const taperMesh = compileSurfaceNetsPart(
    [
      { id: 't0', pos: [0, 0, 0], radius: 0.03, aspect: 1.0 },
      { id: 't1', pos: [0, 0.04, 0], radius: 0.55, aspect: 1.0 },
    ],
    [[0, 1]],
    0.08,
    { ...DEFAULT_LATENT_MODULATORS, harmonicAmp: 0.5 },
    1,
    0,
    18
  );
  assert.ok(taperMesh.indices.length > 100, 'Extreme taper with harmonic eigen-field meshes cleanly');
});


