import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_ARCHETYPES } from './archetypes';
import {
  bakeKineticPoseToGenome,
  evaluatePartKineticTransform,
} from './kineticRig';
import { compileSemanticGenome } from './meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from './semanticGenome';

test('evaluatePartKineticTransform returns identity in rest mode and articulated transforms in active modes', () => {
  const limbMeta = {
    partId: 'mid_legs',
    instanceId: 'mid_legs',
    role: 'limb' as const,
    isMirrored: false,
    rootPos: [0.3, 0.9, 0.2] as [number, number, number],
    centroid: [0.6, 0.5, 0.3] as [number, number, number],
    partIndex: 2,
  };

  const rest = evaluatePartKineticTransform(limbMeta, 'rest', 1.2, 1.0, 0);
  assert.deepEqual(rest.rotation, [0, 0, 0]);
  assert.deepEqual(rest.offset, [0, 0, 0]);

  const walkL = evaluatePartKineticTransform(limbMeta, 'walk', 0.8, 1.0, 0);
  const walkR = evaluatePartKineticTransform(
    { ...limbMeta, isMirrored: true, rootPos: [-0.3, 0.9, 0.2] },
    'walk',
    0.8,
    1.0,
    0
  );
  assert.ok(Math.abs(walkL.rotation[0]) > 0.01, 'Walking limb articulates pitch rotation');
  assert.ok(
    walkL.rotation[0] * walkR.rotation[0] < 0,
    'Opposite legs stride in antiphase'
  );

  const wingMeta = { ...limbMeta, role: 'appendage' as const };
  const flight = evaluatePartKineticTransform(wingMeta, 'flight', Math.PI * 0.5, 1.0, 0);
  assert.ok(Math.abs(flight.rotation[2]) > 0.2, 'Flight mode sweeps wing roll');
});

test('bakeKineticPoseToGenome writes articulated pose into node coordinates cleanly', () => {
  const mantis = SEED_ARCHETYPES[0];
  const baked = bakeKineticPoseToGenome(mantis, 'flight', Math.PI * 0.45, 1.2);
  assert.notEqual(
    baked.parts[0].nodes[0].pos[1],
    mantis.parts[0].nodes[0].pos[1],
    'Baked flight pose shifts node elevation'
  );
  const compiled = compileSemanticGenome(baked, DEFAULT_LATENT_MODULATORS, 'hybrid');
  assert.ok(compiled.totalTriangles > 1000, 'Baked posed genome compiles cleanly');
  assert.ok(Math.abs(compiled.bounds.min[1]) < 1e-4, 'Baked pose still grounds cleanly');
});
