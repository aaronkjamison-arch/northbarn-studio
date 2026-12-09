import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import * as gltfValidator from 'gltf-validator';
import { SEED_ARCHETYPES } from './archetypes';
import { evaluatePartKineticTransform } from './kineticRig';
import { compileSemanticGenome, type CompiledAssembly } from './meshCompiler';
import { DEFAULT_LATENT_MODULATORS, type SemanticGenome } from './semanticGenome';
import {
  buildAnimatedSkinnedGltfScene,
  computeAutoSkinWeights,
  exportAnimatedSkinnedGLB,
} from './skinnedGlbExporter';

class NodeFileReaderShim {
  result: ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob): void {
    void blob.arrayBuffer().then((buf) => {
      this.result = buf;
      this.onloadend?.();
    });
  }
}

async function withNodeFileReader<T>(fn: () => Promise<T>): Promise<T> {
  const prev = (globalThis as { FileReader?: unknown }).FileReader;
  if (typeof prev === 'undefined') {
    (globalThis as { FileReader?: unknown }).FileReader = NodeFileReaderShim;
  }
  try {
    return await fn();
  } finally {
    if (typeof prev === 'undefined') {
      delete (globalThis as { FileReader?: unknown }).FileReader;
    }
  }
}

async function exportAndValidateAssembly(
  assembly: CompiledAssembly,
  amplitude = 1.0
): Promise<{
  glbBytes: Uint8Array;
  numErrors: number;
  messages: string[];
  clipCount: number;
  skinnedMeshCount: number;
  boneCount: number;
}> {
  return withNodeFileReader(async () => {
    const built = buildAnimatedSkinnedGltfScene(assembly, amplitude);
    try {
      const exporter = new GLTFExporter();
      const exportOptions: { binary: true; animations?: THREE.AnimationClip[] } = {
        binary: true,
      };
      if (built.clips.length > 0) {
        exportOptions.animations = built.clips;
      }
      const buffer = (await exporter.parseAsync(
        built.root,
        exportOptions
      )) as ArrayBuffer;
      const glbBytes = new Uint8Array(buffer);
      const report = await gltfValidator.validateBytes(glbBytes, { maxIssues: 50 });
      const messages = (report.issues?.messages ?? []).map(
        (m: { severity?: number; code?: string; message?: string; pointer?: string }) =>
          `[${m.severity === 0 ? 'ERROR' : m.severity === 1 ? 'WARN' : 'INFO'} ${m.code ?? ''}] ${m.message ?? ''} (${m.pointer ?? ''})`
      );
      return {
        glbBytes,
        numErrors: Number(report.issues?.numErrors ?? 0),
        messages,
        clipCount: built.clips.length,
        skinnedMeshCount: built.skinnedMeshes.length,
        boneCount: built.skeleton.bones.length,
      };
    } finally {
      built.dispose();
    }
  });
}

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

test('all 6 SEED_ARCHETYPES export valid GLBs with 0 gltf-validator errors and 4 looping clips', async () => {
  assert.equal(SEED_ARCHETYPES.length, 6, 'expected 6 SEED_ARCHETYPES');
  for (const archetype of SEED_ARCHETYPES) {
    const assembly = compileSemanticGenome(archetype, DEFAULT_LATENT_MODULATORS, 'hybrid');
    const result = await exportAndValidateAssembly(assembly, 1.0);
    assert.equal(
      result.numErrors,
      0,
      `${archetype.name} failed gltf-validator: ${result.messages.join('; ')}`
    );
    assert.equal(result.clipCount, 4, `${archetype.name} preserves 4 looping clips`);
    assert.equal(
      result.skinnedMeshCount,
      assembly.parts.length,
      `${archetype.name} preserves all SkinnedMeshes`
    );
    assert.ok(result.glbBytes.byteLength > 0, `${archetype.name} produces non-empty GLB`);
  }
});

test('zero-part pure-subtract assembly omits empty animation clips and passes gltf-validator with 0 errors', async () => {
  const pureSubtractGenome: SemanticGenome = {
    ...structuredClone(SEED_ARCHETYPES[0]),
    id: 'pure-subtract-test',
    name: 'Pure Subtract Test',
    parts: [
      {
        ...structuredClone(SEED_ARCHETYPES[0].parts[0]),
        id: 'cutter_only',
        booleanOp: 'subtract',
      },
    ],
  };

  const assembly = compileSemanticGenome(pureSubtractGenome, DEFAULT_LATENT_MODULATORS, 'hybrid');
  assert.equal(assembly.parts.length, 0, 'pure-subtract genome compiles to zero solid parts');

  const built = buildAnimatedSkinnedGltfScene(assembly, 1.0);
  try {
    assert.equal(built.clips.length, 0, 'empty assembly emits 0 AnimationClips');
    assert.equal(built.summaries.length, 0, 'empty assembly emits 0 clip summaries');
    assert.equal(built.skinnedMeshes.length, 0, 'empty assembly emits 0 SkinnedMeshes');
  } finally {
    built.dispose();
  }

  const result = await exportAndValidateAssembly(assembly, 1.0);
  assert.equal(
    result.numErrors,
    0,
    `zero-part assembly failed gltf-validator: ${result.messages.join('; ')}`
  );

  // Also verify exportAnimatedSkinnedGLB omits animations when built.clips.length === 0
  await withNodeFileReader(async () => {
    let capturedBlob: Blob | null = null;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origDocument = (globalThis as { document?: unknown }).document;
    const origSetTimeout = globalThis.setTimeout;

    URL.createObjectURL = (blob: Blob) => {
      capturedBlob = blob;
      return 'blob:test-zero-part';
    };
    URL.revokeObjectURL = () => {};
    (globalThis as { setTimeout: typeof setTimeout }).setTimeout = ((fn: () => void) => {
      fn();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({
        href: '',
        download: '',
        click: () => {},
      }),
      body: {
        appendChild: () => {},
        removeChild: () => {},
      },
    };

    try {
      const summary = await exportAnimatedSkinnedGLB(assembly, 'zero-part.glb', 1.0);
      assert.equal(summary.clipCount, 0);
      assert.ok(summary.byteLength > 0);
      assert.ok(capturedBlob !== null, 'exportAnimatedSkinnedGLB created a GLB Blob');
      const bytes = new Uint8Array(await (capturedBlob as Blob).arrayBuffer());
      const report = await gltfValidator.validateBytes(bytes, { maxIssues: 50 });
      assert.equal(Number(report.issues?.numErrors ?? 0), 0);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      globalThis.setTimeout = origSetTimeout;
      if (typeof origDocument === 'undefined') {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = origDocument;
      }
    }
  });
});

test('non-finite amplitudes (NaN, Infinity, -Infinity) fall back to 1.0 and pass gltf-validator with 0 errors', async () => {
  const sampleMeta = {
    partId: 'leg_test',
    instanceId: 'leg_test',
    role: 'limb' as const,
    isMirrored: false,
    rootPos: [0.2, 0.8, 0.1] as [number, number, number],
    centroid: [0.3, 0.4, 0.1] as [number, number, number],
    partIndex: 0,
  };
  const baseline = evaluatePartKineticTransform(sampleMeta, 'walk', 0.75, 1.0, 0);
  for (const badAmp of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const xf = evaluatePartKineticTransform(sampleMeta, 'walk', 0.75, badAmp, 0);
    assert.deepEqual(xf, baseline, `amplitude=${badAmp} matches amplitude=1.0`);
  }

  const assembly = compileSemanticGenome(SEED_ARCHETYPES[0], DEFAULT_LATENT_MODULATORS, 'hybrid');
  for (const badAmp of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const result = await exportAndValidateAssembly(assembly, badAmp);
    assert.equal(
      result.numErrors,
      0,
      `amplitude=${badAmp} failed gltf-validator: ${result.messages.join('; ')}`
    );
    assert.equal(result.clipCount, 4);
  }
});

test('unsanitized non-finite bone, geometry, bounds, PBR material, and degenerate part inputs pass gltf-validator with 0 errors', async () => {
  const assembly = compileSemanticGenome(SEED_ARCHETYPES[0], DEFAULT_LATENT_MODULATORS, 'hybrid');
  const mutated: CompiledAssembly = {
    ...assembly,
    bounds: {
      ...assembly.bounds,
      center: [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
    },
    skeletonNodes: assembly.skeletonNodes.map((n, idx) =>
      idx % 3 === 0
        ? { ...n, pos: [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] }
        : n
    ),
    parts: [
      ...assembly.parts.map((part, idx) => {
        const positions = new Float32Array(part.positions);
        const normals = new Float32Array(part.normals);
        const uvs = new Float32Array(part.uvs);
        if (positions.length >= 9) {
          positions[0] = Number.NaN;
          positions[4] = Number.POSITIVE_INFINITY;
          positions[8] = Number.NEGATIVE_INFINITY;
        }
        if (normals.length >= 9) {
          normals[0] = Number.NaN;
          normals[4] = Number.POSITIVE_INFINITY;
          normals[8] = Number.NEGATIVE_INFINITY;
        }
        if (uvs.length >= 6) {
          uvs[0] = Number.NaN;
          uvs[3] = Number.POSITIVE_INFINITY;
          uvs[5] = Number.NEGATIVE_INFINITY;
        }
        const roughnessValues = [Number.NaN, Number.POSITIVE_INFINITY, -0.5, 2.5];
        const metalnessValues = [Number.NaN, Number.NEGATIVE_INFINITY, -0.2, 1.8];
        return {
          ...part,
          positions,
          normals,
          uvs,
          rootPos: [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as [number, number, number],
          centroid: [Number.NEGATIVE_INFINITY, Number.NaN, Number.POSITIVE_INFINITY] as [number, number, number],
          material: {
            ...part.material,
            roughness: roughnessValues[idx % roughnessValues.length],
            metalness: metalnessValues[idx % metalnessValues.length],
          },
        };
      }),
      // Degenerate part with empty geometry (< 3 floats / < 3 indices) should be skipped
      {
        ...assembly.parts[0],
        partId: 'degenerate_empty',
        instanceId: 'degenerate_empty',
        positions: new Float32Array(0),
        normals: new Float32Array(0),
        uvs: new Float32Array(0),
        indices: new Uint32Array(0),
        vertexCount: 0,
        triangleCount: 0,
      },
    ],
  };

  const built = buildAnimatedSkinnedGltfScene(mutated, Number.NaN);
  try {
    assert.equal(
      built.skinnedMeshes.length,
      assembly.parts.length,
      'degenerate part is skipped while valid parts remain'
    );
    const firstMesh = built.skinnedMeshes[0];
    const normalAttr = firstMesh.geometry.getAttribute('normal');
    // Triplets 0, 1, and 2 had non-finite components and must be replaced with [0, 1, 0]
    for (let v = 0; v < 3; v++) {
      assert.equal(normalAttr.getX(v), 0);
      assert.equal(normalAttr.getY(v), 1);
      assert.equal(normalAttr.getZ(v), 0);
    }
    const firstMat = firstMesh.material as THREE.MeshStandardMaterial;
    assert.equal(firstMat.roughness, 0.5, 'NaN roughness falls back to 0.5');
    assert.equal(firstMat.metalness, 0.0, 'NaN metalness falls back to 0.0');

    for (const mesh of built.skinnedMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      assert.ok(Number.isFinite(mat.roughness) && mat.roughness >= 0 && mat.roughness <= 1);
      assert.ok(Number.isFinite(mat.metalness) && mat.metalness >= 0 && mat.metalness <= 1);
    }
  } finally {
    built.dispose();
  }

  const result = await exportAndValidateAssembly(mutated, Number.NaN);
  assert.equal(
    result.numErrors,
    0,
    `mutated non-finite assembly failed gltf-validator: ${result.messages.join('; ')}`
  );
});
