import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_ARCHETYPES } from './archetypes';
import {
  analyzeGenomePhysics,
  coEvolveGenomePhysics,
  computeConvexHullXZ,
} from './physicsSolver';
import { compileSemanticGenome } from './meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from './semanticGenome';

test('computeConvexHullXZ returns valid convex polygon vertices', () => {
  const hull = computeConvexHullXZ([
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0.5, 0.5],
    [0.2, 0.7],
  ]);
  assert.equal(hull.length, 4, 'Interior points should be excluded from convex hull');
});

test('analyzeGenomePhysics evaluates all 6 archetypes with finite metrics', () => {
  for (const arch of SEED_ARCHETYPES) {
    const report = analyzeGenomePhysics(arch, DEFAULT_LATENT_MODULATORS);
    assert.ok(report.totalMassKg > 0.5, `${arch.name} mass > 0.5kg`);
    assert.ok(report.com.every(Number.isFinite), `${arch.name} finite CoM`);
    assert.ok(report.cop.every(Number.isFinite), `${arch.name} finite CoP`);
    assert.ok(report.supportHull.length >= 3, `${arch.name} has valid support hull`);
    assert.ok(
      report.stabilityScore >= 0 && report.stabilityScore <= 100,
      `${arch.name} stability score bounded 0..100`
    );
  }
});

test('balance co-evolution reduces Center-of-Mass offset on an unbalanced sculpture', () => {
  const unbalanced = structuredClone(SEED_ARCHETYPES[0]);
  // Push core mass far forward to deliberately destabilize
  unbalanced.parts[0].nodes.forEach((n) => {
    n.pos[2] += 1.25;
  });
  const result = coEvolveGenomePhysics(unbalanced, 'balance');
  assert.ok(
    result.after.comOffsetM < result.before.comOffsetM,
    `CoM offset should shrink (${result.before.comOffsetM} -> ${result.after.comOffsetM})`
  );
  const compiled = compileSemanticGenome(result.genome, DEFAULT_LATENT_MODULATORS, 'hybrid');
  assert.ok(compiled.totalTriangles > 500, 'Balanced genome compiles cleanly');
});

test('structural co-evolution reduces peak cantilever bending stress', () => {
  const stressed = structuredClone(SEED_ARCHETYPES[1]);
  // Thin out wing root to trigger high bending stress
  const wing = stressed.parts.find((p) => p.id === 'main_wings')!;
  wing.nodes[0].radius = 0.04;
  wing.nodes[1].radius = 0.045;
  wing.nodes[2].radius = 0.16;

  const result = coEvolveGenomePhysics(stressed, 'structural');
  assert.ok(
    result.after.maxCantileverStress < result.before.maxCantileverStress,
    `Max cantilever stress should drop (${result.before.maxCantileverStress} -> ${result.after.maxCantileverStress})`
  );
});

test('aerodynamic co-evolution drives longitudinal pitch margin toward stable trim', () => {
  const craft = structuredClone(SEED_ARCHETYPES[4]);
  const result = coEvolveGenomePhysics(craft, 'aerodynamic');
  const errBefore = Math.abs(0.14 - result.before.aeroPitchMarginM);
  const errAfter = Math.abs(0.14 - result.after.aeroPitchMarginM);
  assert.ok(
    errAfter < errBefore,
    `Aero pitch error should shrink (${errBefore.toFixed(3)} -> ${errAfter.toFixed(3)})`
  );
});
