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
import { computeTokenEconomy, encodeSmgWire, parseSmgWire, parseSmgWireStrict } from './smgWire';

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

function assertWatertightUnitNormalsAndOutwardWinding(
  mesh: { positions: Float32Array; normals: Float32Array; indices: Uint32Array },
  label: string
): void {
  assert.ok(mesh.positions.length > 0 && mesh.indices.length > 0, `${label} non-empty`);
  assert.equal(mesh.positions.length, mesh.normals.length, `${label} positions/normals length match`);

  const edgeCounts = new Map<string, number>();
  let signedVolume6 = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i];
    const b = mesh.indices[i + 1];
    const c = mesh.indices[i + 2];
    const tri = [a, b, c];
    for (let e = 0; e < 3; e++) {
      const u = tri[e];
      const v = tri[(e + 1) % 3];
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    }

    const a3 = a * 3;
    const b3 = b * 3;
    const c3 = c * 3;
    const ax = mesh.positions[a3];
    const ay = mesh.positions[a3 + 1];
    const az = mesh.positions[a3 + 2];
    const bx = mesh.positions[b3];
    const by = mesh.positions[b3 + 1];
    const bz = mesh.positions[b3 + 2];
    const cx = mesh.positions[c3];
    const cy = mesh.positions[c3 + 1];
    const cz = mesh.positions[c3 + 2];
    signedVolume6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx);
  }

  let openBoundaryEdges = 0;
  for (const count of edgeCounts.values()) {
    if (count % 2 !== 0) openBoundaryEdges++;
  }
  assert.equal(
    openBoundaryEdges,
    0,
    `${label} must be watertight with 0 open boundary edges (got ${openBoundaryEdges})`
  );
  assert.ok(
    signedVolume6 > 0,
    `${label} must have outward triangle winding (signedVolume6=${signedVolume6})`
  );

  for (let i = 0; i < mesh.normals.length; i += 3) {
    const nx = mesh.normals[i];
    const ny = mesh.normals[i + 1];
    const nz = mesh.normals[i + 2];
    assert.ok(
      Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz),
      `${label} normal at ${i / 3} must be finite`
    );
    const len = Math.hypot(nx, ny, nz);
    assert.ok(
      Math.abs(len - 1) < 1e-3,
      `${label} normal at ${i / 3} should be unit-length (got ${len})`
    );
  }
}

test('Surface Nets mirrors X-symmetric parts when cutters are centered at x=0 or mirrored', () => {
  const genome = sanitizeGenome({
    name: 'Symmetric Cutter Test',
    parts: [
      {
        id: 'pod',
        name: 'Pod',
        role: 'armor',
        mirrorX: true,
        topology: 'sdf_smooth',
        blendSmoothness: 0.08,
        nodes: [
          { id: 'p0', pos: [0.45, 0.3, 0], radius: 0.24 },
          { id: 'p1', pos: [0.45, 1.1, 0], radius: 0.22 },
        ],
      },
      {
        id: 'center_cut',
        name: 'Center Cut',
        role: 'core',
        mirrorX: false,
        topology: 'sdf_smooth',
        booleanOp: 'subtract',
        blendSmoothness: 0.05,
        nodes: [
          { id: 'cc0', pos: [0, 0.7, -0.4], radius: 0.16 },
          { id: 'cc1', pos: [0, 0.7, 0.4], radius: 0.16 },
        ],
      },
      {
        id: 'paired_cut',
        name: 'Paired Cut',
        role: 'core',
        mirrorX: true,
        topology: 'sdf_smooth',
        booleanOp: 'subtract',
        blendSmoothness: 0.05,
        nodes: [
          { id: 'pc0', pos: [0.45, 0.7, -0.35], radius: 0.12 },
          { id: 'pc1', pos: [0.45, 0.7, 0.35], radius: 0.12 },
        ],
      },
    ],
  });

  const compiled = compileSemanticGenome(
    genome,
    { ...DEFAULT_LATENT_MODULATORS, harmonicAmp: 0 },
    'hybrid'
  );
  const right = compiled.parts.find((p) => p.instanceId === 'pod');
  const left = compiled.parts.find((p) => p.instanceId === 'pod_mirror');
  assert.ok(right && left, 'Both mirrored pod instances must exist');
  assert.equal(right.vertexCount, left.vertexCount, 'Mirrored Surface Nets parts share vertex count');
  assert.equal(right.triangleCount, left.triangleCount, 'Mirrored Surface Nets parts share triangle count');

  for (let i = 0; i < right.positions.length; i += 3) {
    assert.ok(Math.abs(right.positions[i] + left.positions[i]) < 1e-6, 'X position is exact mirror');
    assert.ok(Math.abs(right.positions[i + 1] - left.positions[i + 1]) < 1e-6, 'Y position matches');
    assert.ok(Math.abs(right.positions[i + 2] - left.positions[i + 2]) < 1e-6, 'Z position matches');
    assert.ok(Math.abs(right.normals[i] + left.normals[i]) < 1e-6, 'X normal is exact mirror');
    assert.ok(Math.abs(right.normals[i + 1] - left.normals[i + 1]) < 1e-6, 'Y normal matches');
    assert.ok(Math.abs(right.normals[i + 2] - left.normals[i + 2]) < 1e-6, 'Z normal matches');
  }

  assertWatertightUnitNormalsAndOutwardWinding(right, 'Symmetric pod (R)');
  assertWatertightUnitNormalsAndOutwardWinding(left, 'Symmetric pod (L)');
});

test('Surface Nets bypasses X-mirroring when any cutter is asymmetric', () => {
  const genome = sanitizeGenome({
    name: 'Asymmetric Cutter Test',
    parts: [
      {
        id: 'wing_block',
        name: 'Wing Block',
        role: 'armor',
        mirrorX: true,
        topology: 'sdf_smooth',
        blendSmoothness: 0.08,
        nodes: [
          { id: 'w0', pos: [0.55, 0.3, 0], radius: 0.25 },
          { id: 'w1', pos: [0.55, 1.1, 0], radius: 0.25 },
        ],
      },
      {
        id: 'asym_cut',
        name: 'Asymmetric Cut',
        role: 'core',
        mirrorX: false,
        topology: 'sdf_smooth',
        booleanOp: 'subtract',
        blendSmoothness: 0.05,
        nodes: [
          { id: 'ac0', pos: [0.55, 0.7, -0.4], radius: 0.16 },
          { id: 'ac1', pos: [0.55, 0.7, 0.4], radius: 0.16 },
        ],
      },
    ],
  });

  const compiled = compileSemanticGenome(
    genome,
    { ...DEFAULT_LATENT_MODULATORS, harmonicAmp: 0 },
    'sdf_smooth'
  );
  const right = compiled.parts.find((p) => p.instanceId === 'wing_block');
  const left = compiled.parts.find((p) => p.instanceId === 'wing_block_mirror');
  assert.ok(right && left, 'Both wing instances must exist');
  assert.notEqual(
    right.triangleCount,
    left.triangleCount,
    'Asymmetric cutter must carve only the intersected +X side and bypass X-mirroring'
  );
  assertWatertightUnitNormalsAndOutwardWinding(right, 'Asymmetric carved pod (R)');
  assertWatertightUnitNormalsAndOutwardWinding(left, 'Asymmetric uncarved pod (L)');
});

test('Surface Nets bypasses X-mirroring when harmonicAmp enables odd-X eigen-field', () => {
  const genome = sanitizeGenome({
    name: 'Eigen Symmetry Bypass Test',
    parts: [
      {
        id: 'flank',
        name: 'Flank',
        role: 'armor',
        mirrorX: true,
        topology: 'sdf_smooth',
        blendSmoothness: 0.08,
        nodes: [
          { id: 'f0', pos: [0.5, 0.25, 0], radius: 0.24 },
          { id: 'f1', pos: [0.5, 1.05, 0], radius: 0.22 },
        ],
      },
    ],
  });

  const compiled = compileSemanticGenome(
    genome,
    { ...DEFAULT_LATENT_MODULATORS, harmonicAmp: 0.8 },
    'sdf_smooth'
  );
  const right = compiled.parts.find((p) => p.instanceId === 'flank');
  const left = compiled.parts.find((p) => p.instanceId === 'flank_mirror');
  assert.ok(right && left, 'Both eigen-displaced flank instances must exist');

  let differsFromMirror = right.vertexCount !== left.vertexCount;
  if (!differsFromMirror) {
    for (let i = 0; i < right.positions.length; i += 3) {
      if (
        Math.abs(right.positions[i] + left.positions[i]) > 1e-3 ||
        Math.abs(right.positions[i + 1] - left.positions[i + 1]) > 1e-3 ||
        Math.abs(right.positions[i + 2] - left.positions[i + 2]) > 1e-3
      ) {
        differsFromMirror = true;
        break;
      }
    }
  }
  assert.ok(
    differsFromMirror,
    'Non-zero harmonicAmp (hasEigen) must bypass X-mirroring because sin(14x) is odd in X'
  );
  assertWatertightUnitNormalsAndOutwardWinding(right, 'Eigen flank (R)');
  assertWatertightUnitNormalsAndOutwardWinding(left, 'Eigen flank (L)');
});

test('Surface Nets block-center caching handles odd-span grids with watertight outward meshes and unit normals', () => {
  const nodes = [
    { id: 'o0', pos: [0, 0.2, 0] as [number, number, number], radius: 0.22, aspect: 1.15 },
    { id: 'o1', pos: [0.12, 0.78, -0.06] as [number, number, number], radius: 0.18, aspect: 0.9 },
  ];
  for (const res of [13, 15, 17, 19, 21]) {
    const mesh = compileSurfaceNetsPart(
      nodes,
      [[0, 1]],
      0.08,
      DEFAULT_LATENT_MODULATORS,
      1,
      0,
      res
    );
    assertWatertightUnitNormalsAndOutwardWinding(mesh, `Odd-span grid res=${res}`);
  }
});

test('all 6 seed archetypes preserve determinism, watertightness, outward winding, and unit normals', () => {
  for (const arch of SEED_ARCHETYPES) {
    const hybridA = compileSemanticGenome(arch, DEFAULT_LATENT_MODULATORS, 'hybrid');
    const hybridB = compileSemanticGenome(arch, DEFAULT_LATENT_MODULATORS, 'hybrid');
    assert.equal(hybridA.parts.length, hybridB.parts.length, `${arch.id} deterministic part count`);
    for (let p = 0; p < hybridA.parts.length; p++) {
      assert.deepEqual(
        hybridA.parts[p].positions,
        hybridB.parts[p].positions,
        `${arch.id} part ${p} deterministic positions`
      );
      assert.deepEqual(
        hybridA.parts[p].normals,
        hybridB.parts[p].normals,
        `${arch.id} part ${p} deterministic normals`
      );
      assert.deepEqual(
        hybridA.parts[p].indices,
        hybridB.parts[p].indices,
        `${arch.id} part ${p} deterministic indices`
      );
    }

    const sdfCompiled = compileSemanticGenome(arch, DEFAULT_LATENT_MODULATORS, 'sdf_smooth');
    for (const part of sdfCompiled.parts) {
      assertWatertightUnitNormalsAndOutwardWinding(part, `${arch.id}:${part.instanceId}`);
    }
  }
});

test('compileSemanticGenome fails closed on unknown cross-section profiles instead of coercing to circle', () => {
  const genome = structuredClone(SEED_ARCHETYPES[0]!);
  (genome.parts[0]!.nodes[0] as { profile?: string }).profile = 'unknown_starburst';

  assert.throws(
    () => compileSemanticGenome(genome, DEFAULT_LATENT_MODULATORS, 'loft'),
    /Unknown cross-section profile "unknown_starburst"/i
  );
});

test('compileSemanticGenome fails closed when boolean CSG subtraction produces 0 triangles', () => {
  const envelopedGenome = {
    id: 'empty_csg_test',
    name: 'Empty CSG Test',
    category: 'Prop' as const,
    description: 'Solid completely engulfed by subtract cutter',
    latentCoords: [0, 0] as [number, number],
    parts: [
      {
        id: 'core_solid',
        name: 'Core Solid',
        role: 'core' as const,
        mirrorX: false,
        topology: 'sdf_smooth' as const,
        blendSmoothness: 0.08,
        material: {
          color: '#8899aa',
          roughness: 0.5,
          metalness: 0.2,
        },
        nodes: [
          { id: 's0', pos: [0, 0.2, 0] as [number, number, number], radius: 0.12 },
          { id: 's1', pos: [0, 0.5, 0] as [number, number, number], radius: 0.12 },
        ],
      },
      {
        id: 'engulfing_cutter',
        name: 'Engulfing Cutter',
        role: 'armor' as const,
        mirrorX: false,
        topology: 'sdf_smooth' as const,
        booleanOp: 'subtract' as const,
        blendSmoothness: 0.05,
        material: {
          color: '#ff3344',
          roughness: 0.5,
          metalness: 0.2,
        },
        nodes: [
          { id: 'c0', pos: [0, -0.5, 0] as [number, number, number], radius: 1.5 },
          { id: 'c1', pos: [0, 1.5, 0] as [number, number, number], radius: 1.5 },
        ],
      },
    ],
  };

  assert.throws(
    () => compileSemanticGenome(envelopedGenome, DEFAULT_LATENT_MODULATORS, 'hybrid'),
    /Boolean CSG subtraction for part "core_solid" produced 0 triangles/i
  );
});

test('parseSmgWireStrict round-trips all SEED_ARCHETYPES into compilable meshes and rejects malformed wires without Central Core fallback', () => {
  for (const arch of SEED_ARCHETYPES) {
    const wire = encodeSmgWire(arch);
    const parsed = parseSmgWireStrict(wire, arch.name);
    assert.equal(parsed.ok, true, `${arch.id} must pass parseSmgWireStrict`);
    if (parsed.ok) {
      const compiled = compileSemanticGenome(parsed.genome, DEFAULT_LATENT_MODULATORS, 'hybrid');
      assert.ok(compiled.totalTriangles > 500, `${arch.id} strict round-trip must compile cleanly`);
    }
  }

  // Zero-part document must fail closed rather than fabricating Central Core
  const emptyParts = parseSmgWireStrict('#OnlyHeader|Prop|0,0|No parts');
  assert.equal(emptyParts.ok, false);

  // Unknown profile code must fail closed rather than coercing to circle
  const badProfile = parseSmgWireStrict(
    '#BadProfile|Prop|0,0|Bad\nP:core|Core|core|0|S|0.12|#8899aa,.4,.3,.1|0,0.2,0,0.3,1,X;0,1.0,0,0.25,1,C'
  );
  assert.equal(badProfile.ok, false);
  if (!badProfile.ok) {
    assert.ok(badProfile.errors.some((e) => e.line === 2 && e.field === 'nodes[0].profile'));
  }
});



