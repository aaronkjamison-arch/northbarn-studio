import test from 'node:test';
import assert from 'node:assert/strict';
import { SEED_ARCHETYPES } from './archetypes';
import { compileSemanticGenome } from './meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from './semanticGenome';
import {
  buildAnimatedSkinnedGltfScene,
  computeAutoSkinWeights,
} from './skinnedGlbExporter';

test('computeAutoSkinWeights produces normalized weights summing strictly to 1.0 with valid bone indices', () => {
  const positions = new Float32Array([
    0, 0, 0,
    0, 0.5, 0,
    0, 1.0, 0,
    0.2, 1.4, -0.1,
  ]);
  const bonePositions: [number, number, number][] = [
    [0, 0, 0],
    [0, 0.7, 0],
    [0, 1.4, 0],
  ];
  const globalIndices = [3, 4, 5];

  const { skinIndices, skinWeights } = computeAutoSkinWeights(
    positions,
    bonePositions,
    globalIndices
  );

  assert.equal(skinIndices.length, 4 * 4);
  assert.equal(skinWeights.length, 4 * 4);

  for (let v = 0; v < 4; v++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const idx = skinIndices[v * 4 + k];
      const w = skinWeights[v * 4 + k];
      assert.ok(w >= 0 && w <= 1.0001, `weight in [0,1] (got ${w})`);
      if (w > 0) {
        assert.ok(
          globalIndices.includes(idx),
          `active bone index ${idx} must be in globalIndices`
        );
      }
      sum += w;
    }
    assert.ok(Math.abs(sum - 1.0) < 1e-4, `vertex ${v} weight sum must be 1.0 (got ${sum})`);
  }
});

test('buildAnimatedSkinnedGltfScene binds SkinnedMeshes to armature and bakes 4 seamless periodic clips', () => {
  const mantis = SEED_ARCHETYPES[0];
  const assembly = compileSemanticGenome(mantis, DEFAULT_LATENT_MODULATORS, 'hybrid');
  const built = buildAnimatedSkinnedGltfScene(assembly, 1.0);

  try {
    assert.equal(
      built.skinnedMeshes.length,
      assembly.parts.length,
      'every compiled solid part becomes a SkinnedMesh'
    );
    assert.ok(
      built.skeleton.bones.length > assembly.parts.length,
      'armature contains root + per-part hierarchical bone chains'
    );
    assert.equal(built.clips.length, 4, 'bakes Walk, Flight, Breathe, and Surge clips');

    // Verify seamless looping (first keyframe equals last keyframe on every track)
    for (const clip of built.clips) {
      assert.ok(clip.tracks.length >= assembly.parts.length * 3, `${clip.name} has position/quat/scale tracks`);
      for (const track of clip.tracks) {
        const stride = track.getValueSize();
        const n = track.times.length;
        for (let c = 0; c < stride; c++) {
          const first = track.values[c];
          const last = track.values[(n - 1) * stride + c];
          assert.ok(
            Math.abs(first - last) < 1e-4,
            `${clip.name} track ${track.name}[${c}] loops seamlessly (${first} vs ${last})`
          );
        }
      }
    }
  } finally {
    built.dispose();
  }
});
