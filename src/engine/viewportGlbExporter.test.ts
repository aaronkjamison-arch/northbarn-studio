import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as gltfValidator from 'gltf-validator';
import {
  buildSanitizedGlbExportRoot,
  exportViewportGroupsToGlbBuffer,
  normalizeGlbFilename,
} from './viewportGlbExporter';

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

async function validateGlbBuffer(buffer: ArrayBuffer): Promise<{
  numErrors: number;
  numWarnings: number;
  messages: string[];
}> {
  const bytes = new Uint8Array(buffer);
  const report = await gltfValidator.validateBytes(bytes, { maxIssues: 50 });
  const messages = (report.issues?.messages ?? []).map(
    (m: {
      severity?: number;
      code?: string;
      message?: string;
      pointer?: string;
    }) =>
      `[${m.severity === 0 ? 'ERROR' : m.severity === 1 ? 'WARN' : 'INFO'} ${m.code ?? ''}] ${m.message ?? ''} (${m.pointer ?? ''})`
  );
  return {
    numErrors: Number(report.issues?.numErrors ?? 0),
    numWarnings: Number(report.issues?.numWarnings ?? 0),
    messages,
  };
}

function createRiggedSkinnedActor(name: string): {
  group: THREE.Group;
  skinnedMesh: THREE.SkinnedMesh;
  bones: THREE.Bone[];
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  group.name = name;

  const rootBone = new THREE.Bone();
  rootBone.name = `${name}_hips`;
  rootBone.position.set(0, 0, 0);

  const spineBone = new THREE.Bone();
  spineBone.name = `${name}_spine`;
  spineBone.position.set(0, 0.8, 0);
  rootBone.add(spineBone);

  const headBone = new THREE.Bone();
  headBone.name = `${name}_head`;
  headBone.position.set(0, 0.6, 0);
  spineBone.add(headBone);

  const bones = [rootBone, spineBone, headBone];

  const geometry = new THREE.CylinderGeometry(0.22, 0.28, 1.4, 8, 6);
  geometry.translate(0, 0.7, 0);
  const posAttr = geometry.attributes.position;
  const vertexCount = posAttr.count;
  const skinIndices = new Uint16Array(vertexCount * 4);
  const skinWeights = new Float32Array(vertexCount * 4);

  for (let i = 0; i < vertexCount; i++) {
    const y = posAttr.getY(i);
    if (y < 0.5) {
      skinIndices[i * 4] = 0;
      skinIndices[i * 4 + 1] = 1;
      skinWeights[i * 4] = 0.75;
      skinWeights[i * 4 + 1] = 0.25;
    } else if (y < 1.1) {
      skinIndices[i * 4] = 1;
      skinIndices[i * 4 + 1] = 2;
      skinWeights[i * 4] = 0.65;
      skinWeights[i * 4 + 1] = 0.35;
    } else {
      skinIndices[i * 4] = 2;
      skinWeights[i * 4] = 1.0;
    }
  }

  geometry.setAttribute(
    'skinIndex',
    new THREE.Uint16BufferAttribute(skinIndices, 4)
  );
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(skinWeights, 4)
  );

  const material = new THREE.MeshStandardMaterial({
    color: 0x6b8cae,
    roughness: 0.6,
    metalness: 0.15,
  });

  const skinnedMesh = new THREE.SkinnedMesh(geometry, material);
  skinnedMesh.name = `${name}_body`;
  const skeleton = new THREE.Skeleton(bones);
  skinnedMesh.add(rootBone);
  skinnedMesh.bind(skeleton);

  group.add(skinnedMesh);
  group.updateMatrixWorld(true);

  return { group, skinnedMesh, bones, geometry, material };
}

test('normalizeGlbFilename preserves .glb suffix and appends it when omitted', () => {
  assert.equal(normalizeGlbFilename('arena_scene'), 'arena_scene.glb');
  assert.equal(normalizeGlbFilename('arena_scene.glb'), 'arena_scene.glb');
  assert.equal(normalizeGlbFilename('HERO.GLB'), 'HERO.GLB');
  assert.equal(normalizeGlbFilename('  sculpt_v1  '), 'sculpt_v1.glb');
  assert.equal(normalizeGlbFilename('   '), 'scene.glb');
});

test('exportViewportGroupsToGlbBuffer exports rigged SkinnedMesh actors and InstancedMesh props with 0 glTF-Validator errors and zero source mutation', async () => {
  const worldGroup = new THREE.Group();
  worldGroup.name = 'WorldGroup';

  const propGeo = new THREE.BoxGeometry(0.5, 1.2, 0.5);
  const propMat = new THREE.MeshStandardMaterial({
    color: 0x4a7c59,
    roughness: 0.8,
  });
  const instancedProps = new THREE.InstancedMesh(propGeo, propMat, 4);
  instancedProps.name = 'InstancedTrees';
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 4; i++) {
    dummy.position.set(i * 2 - 3, 0.6, -2);
    dummy.rotation.set(0, i * 0.4, 0);
    dummy.updateMatrix();
    instancedProps.setMatrixAt(i, dummy.matrix);
  }
  instancedProps.instanceMatrix.needsUpdate = true;
  worldGroup.add(instancedProps);

  const castGroup = new THREE.Group();
  castGroup.name = 'CastGroup';
  const actorA = createRiggedSkinnedActor('actor_a');
  actorA.group.position.set(-1.5, 0, 0);
  const actorB = createRiggedSkinnedActor('actor_b');
  actorB.group.position.set(1.5, 0, 0);
  castGroup.add(actorA.group, actorB.group);

  const origSkeletonA = actorA.skinnedMesh.skeleton;
  const origBonesA = [...actorA.skinnedMesh.skeleton.bones];
  const origSkeletonB = actorB.skinnedMesh.skeleton;
  const origBonesB = [...actorB.skinnedMesh.skeleton.bones];

  let propGeoDisposed = false;
  let propMatDisposed = false;
  let actorGeoDisposed = false;
  let actorMatDisposed = false;
  propGeo.addEventListener('dispose', () => {
    propGeoDisposed = true;
  });
  propMat.addEventListener('dispose', () => {
    propMatDisposed = true;
  });
  actorA.geometry.addEventListener('dispose', () => {
    actorGeoDisposed = true;
  });
  actorA.material.addEventListener('dispose', () => {
    actorMatDisposed = true;
  });

  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([worldGroup, castGroup])
  );
  assert.ok(buffer.byteLength > 200, 'GLB buffer should be non-empty');

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Verify live viewport nodes, skeletons, geometries, and materials were untouched
  assert.equal(actorA.skinnedMesh.skeleton, origSkeletonA);
  assert.deepEqual(actorA.skinnedMesh.skeleton.bones, origBonesA);
  assert.equal(actorB.skinnedMesh.skeleton, origSkeletonB);
  assert.deepEqual(actorB.skinnedMesh.skeleton.bones, origBonesB);
  assert.equal(propGeoDisposed, false, 'Shared InstancedMesh geometry must not be disposed');
  assert.equal(propMatDisposed, false, 'Shared InstancedMesh material must not be disposed');
  assert.equal(actorGeoDisposed, false, 'Shared SkinnedMesh geometry must not be disposed');
  assert.equal(actorMatDisposed, false, 'Shared SkinnedMesh material must not be disposed');

  // Cleanup test resources
  propGeo.dispose();
  propMat.dispose();
  actorA.geometry.dispose();
  actorA.material.dispose();
  actorB.geometry.dispose();
  actorB.material.dispose();
});

test('exportViewportGroupsToGlbBuffer sanitizes MeshNormalMaterial and MeshDepthMaterial (single and arrays) with 0 glTF-Validator errors and preserves live materials', async () => {
  const modelGroup = new THREE.Group();
  modelGroup.name = 'StudioModelGroup';

  // Single MeshNormalMaterial with transparency and DoubleSide
  const singleGeo = new THREE.SphereGeometry(0.6, 12, 10);
  const normalMat = new THREE.MeshNormalMaterial({
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
  });
  const normalMesh = new THREE.Mesh(singleGeo, normalMat);
  normalMesh.name = 'NormalShadedSculpt';
  modelGroup.add(normalMesh);

  // Multi-material mesh mixing Standard, Normal, and Depth materials
  const multiGeo = new THREE.BoxGeometry(1, 1, 1);
  const stdMat = new THREE.MeshStandardMaterial({
    color: 0x336699,
    roughness: 0.5,
  });
  const depthMat = new THREE.MeshDepthMaterial({
    transparent: true,
    opacity: 0.75,
    side: THREE.BackSide,
  });
  const sharedNormalMat = new THREE.MeshNormalMaterial({
    transparent: false,
    opacity: 1,
    side: THREE.FrontSide,
  });
  const origMaterialArray: THREE.Material[] = [
    stdMat,
    sharedNormalMat,
    depthMat,
    stdMat,
    sharedNormalMat,
    normalMat,
  ];
  const multiMesh = new THREE.Mesh(multiGeo, origMaterialArray);
  multiMesh.name = 'MultiMaterialBox';
  multiMesh.position.set(2, 0, 0);
  modelGroup.add(multiMesh);

  let normalMatDisposed = false;
  let stdMatDisposed = false;
  let depthMatDisposed = false;
  let singleGeoDisposed = false;
  normalMat.addEventListener('dispose', () => {
    normalMatDisposed = true;
  });
  stdMat.addEventListener('dispose', () => {
    stdMatDisposed = true;
  });
  depthMat.addEventListener('dispose', () => {
    depthMatDisposed = true;
  });
  singleGeo.addEventListener('dispose', () => {
    singleGeoDisposed = true;
  });

  // Inspect sanitized clone properties before disposal
  const built = buildSanitizedGlbExportRoot([modelGroup]);
  assert.equal(
    built.fallbackMaterialCount,
    3,
    'Should allocate one fallback per distinct non-glTF material instance'
  );

  const clonedNormalMesh = built.root.getObjectByName(
    'NormalShadedSculpt'
  ) as THREE.Mesh;
  assert.ok(clonedNormalMesh);
  assert.ok(
    clonedNormalMesh.material instanceof THREE.MeshStandardMaterial,
    'Cloned MeshNormalMaterial should be replaced with MeshStandardMaterial'
  );
  assert.equal(clonedNormalMesh.material.transparent, true);
  assert.equal(clonedNormalMesh.material.opacity, 0.45);
  assert.equal(clonedNormalMesh.material.side, THREE.DoubleSide);

  const clonedMultiMesh = built.root.getObjectByName(
    'MultiMaterialBox'
  ) as THREE.Mesh;
  assert.ok(clonedMultiMesh);
  assert.ok(Array.isArray(clonedMultiMesh.material));
  assert.equal(clonedMultiMesh.material[0], stdMat, 'Valid standard material kept by reference');
  assert.ok(clonedMultiMesh.material[1] instanceof THREE.MeshStandardMaterial);
  assert.ok(clonedMultiMesh.material[2] instanceof THREE.MeshStandardMaterial);
  assert.equal(clonedMultiMesh.material[2].transparent, true);
  assert.equal(clonedMultiMesh.material[2].opacity, 0.75);
  assert.equal(clonedMultiMesh.material[2].side, THREE.BackSide);
  assert.equal(
    clonedMultiMesh.material[1],
    clonedMultiMesh.material[4],
    'Duplicate source MeshNormalMaterial references share one fallback material'
  );

  // Track disposal of fallback material
  let fallbackDisposed = false;
  clonedNormalMesh.material.addEventListener('dispose', () => {
    fallbackDisposed = true;
  });
  built.dispose();
  assert.equal(fallbackDisposed, true, 'Fallback material must be disposed');

  // Now export end-to-end and validate with Khronos glTF-Validator
  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([modelGroup])
  );
  assert.ok(buffer.byteLength > 200, 'GLB buffer should be non-empty');

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Live StudioViewport modelGroup materials and geometries must remain completely unchanged
  assert.equal(normalMesh.material, normalMat);
  assert.equal(multiMesh.material, origMaterialArray);
  assert.equal(origMaterialArray[0], stdMat);
  assert.equal(origMaterialArray[1], sharedNormalMat);
  assert.equal(origMaterialArray[2], depthMat);
  assert.equal(origMaterialArray[5], normalMat);
  assert.equal(normalMatDisposed, false, 'Live MeshNormalMaterial must not be disposed');
  assert.equal(stdMatDisposed, false, 'Live MeshStandardMaterial must not be disposed');
  assert.equal(depthMatDisposed, false, 'Live MeshDepthMaterial must not be disposed');
  assert.equal(singleGeoDisposed, false, 'Live geometry must not be disposed');

  // Cleanup test resources
  singleGeo.dispose();
  multiGeo.dispose();
  normalMat.dispose();
  stdMat.dispose();
  depthMat.dispose();
  sharedNormalMat.dispose();
});
