import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import * as gltfValidator from 'gltf-validator';
import {
  buildSanitizedGlbExportRoot,
  exportViewportGroupsToGlbBuffer,
  normalizeGlbFilename,
} from './viewportGlbExporter';
import { SEED_ARCHETYPES } from './archetypes';
import { compileSemanticGenome } from './meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from './semanticGenome';
import { WORLD_ARCHETYPES } from '../world/worldArchetypes';
import { compileWorldScene } from '../world/terrainSolver';
import { ECS_GAME_CARTRIDGES } from '../ecs-engine/ecsWire';
import { GAME_TEMPLATES } from '../physics-engine/spgWire';
import { DEFAULT_TRAINED_POLICY } from '../physics-engine/aiTrainer';
import { HBHL_CLUBS, SIGNATURE_HBHL_PLAYS } from '../physics-engine/hbhlData';
import {
  ExportModal,
  executeAssetAnimatedGlbExport,
  executeAssetGlbExport,
} from '../components/ExportModal';
import {
  WorldExportModal,
  executeWorldGlbExport,
} from '../components/WorldExportModal';
import {
  EngineExportModal,
  executeEngineGlbExport,
} from '../components/EngineExportModal';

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

test('ExportModal GLB helpers capture thrown errors and treat undefined animated export as an error without false success', async () => {
  const staticSuccess = await executeAssetGlbExport(async () => {}, 'hero.glb');
  assert.equal(staticSuccess.statusMessage, 'Exported hero.glb');
  assert.equal(staticSuccess.errorMessage, null);

  const staticFailure = await executeAssetGlbExport(async () => {
    throw new Error('Asset 3D viewport is not ready.');
  }, 'hero.glb');
  assert.equal(staticFailure.statusMessage, null);
  assert.equal(staticFailure.errorMessage, 'Asset 3D viewport is not ready.');

  const staticFallback = await executeAssetGlbExport(async () => {
    throw 'non-error failure';
  }, 'hero.glb');
  assert.equal(staticFallback.statusMessage, null);
  assert.equal(staticFallback.errorMessage, 'GLB export failed. Try OBJ or STL.');

  const animatedUndefined = await executeAssetAnimatedGlbExport(
    async () => undefined,
    'hero-rigged.glb'
  );
  assert.equal(animatedUndefined.statusMessage, null);
  assert.ok(
    animatedUndefined.errorMessage &&
      animatedUndefined.errorMessage.includes('Animated GLB export'),
    'undefined animated GLB result must produce an error message'
  );
  assert.doesNotMatch(
    animatedUndefined.errorMessage ?? '',
    /^Exported /i,
    'undefined animated GLB result must never show a false success message'
  );

  const animatedFailure = await executeAssetAnimatedGlbExport(async () => {
    throw new Error('Asset 3D viewport scene is not initialized.');
  }, 'hero-rigged.glb');
  assert.equal(animatedFailure.statusMessage, null);
  assert.equal(
    animatedFailure.errorMessage,
    'Asset 3D viewport scene is not initialized.'
  );

  const animatedSuccess = await executeAssetAnimatedGlbExport(
    async () => ({ boneCount: 79, clipCount: 6, byteLength: 4096 }),
    'hero-rigged.glb'
  );
  assert.equal(
    animatedSuccess.statusMessage,
    'Exported hero-rigged.glb (79 bones · 6 baked loops · 4 KB)'
  );
  assert.equal(animatedSuccess.errorMessage, null);
});

test('WorldExportModal and EngineExportModal GLB helpers catch rejections without unhandled promises', async () => {
  const worldSuccess = await executeWorldGlbExport(async () => {}, 'cinema_stage.glb');
  assert.equal(worldSuccess.statusMessage, 'Exported cinema_stage.glb');
  assert.equal(worldSuccess.errorMessage, null);

  const worldFailure = await executeWorldGlbExport(async () => {
    throw new Error('Cinema viewport is not ready.');
  }, 'cinema_stage.glb');
  assert.equal(worldFailure.statusMessage, null);
  assert.equal(worldFailure.errorMessage, 'Cinema viewport is not ready.');

  const engineSuccess = await executeEngineGlbExport(async () => {}, 'arena_world.glb');
  assert.equal(engineSuccess.statusMessage, 'Exported arena_world.glb');
  assert.equal(engineSuccess.errorMessage, null);

  const ecsFailure = await executeEngineGlbExport(async () => {
    throw new Error('ECS 3D viewport is not ready.');
  }, 'arena_world.glb');
  assert.equal(ecsFailure.statusMessage, null);
  assert.equal(ecsFailure.errorMessage, 'ECS 3D viewport is not ready.');

  const physicsFailure = await executeEngineGlbExport(async () => {
    throw new Error('Physics arena 3D viewport scene is not initialized.');
  }, 'arena_world.glb');
  assert.equal(physicsFailure.statusMessage, null);
  assert.equal(
    physicsFailure.errorMessage,
    'Physics arena 3D viewport scene is not initialized.'
  );
});

test('ExportModal, WorldExportModal, and EngineExportModal pre-mount role="status" and role="alert" StatusRegions', () => {
  const sampleGenome = SEED_ARCHETYPES[0]!;
  const sampleAssembly = compileSemanticGenome(
    sampleGenome,
    DEFAULT_LATENT_MODULATORS,
    'hybrid'
  );
  const assetModalHtml = renderToStaticMarkup(
    React.createElement(ExportModal, {
      open: true,
      onClose: () => {},
      genome: sampleGenome,
      assembly: sampleAssembly,
      onExportGLB: async () => {},
      onExportAnimatedGLB: async () => undefined,
    })
  );
  assert.match(assetModalHtml, /role="status"[^>]*aria-live="polite"/);
  assert.match(assetModalHtml, /role="alert"[^>]*aria-live="assertive"/);

  const sampleWorld = WORLD_ARCHETYPES[0]!;
  const sampleCompiledWorld = compileWorldScene(sampleWorld);
  const worldModalHtml = renderToStaticMarkup(
    React.createElement(WorldExportModal, {
      open: true,
      onClose: () => {},
      world: sampleWorld,
      compiled: sampleCompiledWorld,
      latestShotPack: null,
      onCaptureShotPack: () => null,
      onSendShotPackToCloudGpu: () => {},
      onExportGLB: async () => {},
      onRecordVideo: async () => ({
        byteLength: 0,
        durationSec: 4,
        mimeType: 'video/webm',
      }),
    })
  );
  const worldStatusRegions =
    worldModalHtml.match(/role="status"[^>]*aria-live="polite"/g) ?? [];
  const worldAlertRegions =
    worldModalHtml.match(/role="alert"[^>]*aria-live="assertive"/g) ?? [];
  assert.ok(
    worldStatusRegions.length >= 2,
    'WorldExportModal must pre-mount status live regions for WebM and GLB exports'
  );
  assert.ok(
    worldAlertRegions.length >= 2,
    'WorldExportModal must pre-mount alert live regions for WebM and GLB exports'
  );

  const engineModalHtml = renderToStaticMarkup(
    React.createElement(EngineExportModal, {
      open: true,
      onClose: () => {},
      engineMode: 'ecs',
      ecsGenome: ECS_GAME_CARTRIDGES[0]!,
      ecsAudit: null,
      genome: GAME_TEMPLATES[0]!,
      activePolicy: DEFAULT_TRAINED_POLICY,
      activeClub: HBHL_CLUBS[0]!,
      activePlay: SIGNATURE_HBHL_PLAYS[0]!,
      ageTierId: 'u14',
      onExportGLB: async () => {},
    })
  );
  assert.match(engineModalHtml, /role="status"[^>]*aria-live="polite"/);
  assert.match(engineModalHtml, /role="alert"[^>]*aria-live="assertive"/);
});

test('App.tsx and all four 3D viewports guard GLB export calls with explicit Error throws instead of silent no-ops', () => {
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.doesNotMatch(
    appSrc,
    /(?:assetViewportRef|worldViewportRef|ecsViewportRef|engineViewportRef)\.current\?\.(?:exportGLB|exportAnimatedGLB)\(/,
    'App.tsx must not silently swallow null viewport refs with optional chaining on GLB callbacks'
  );
  assert.match(
    appSrc,
    /if \(!assetViewportRef\.current\) \{\r?\n\s*throw new Error\(/,
    'App.tsx must throw when assetViewportRef.current is null'
  );
  assert.match(
    appSrc,
    /if \(!worldViewportRef\.current\) \{\r?\n\s*throw new Error\(/,
    'App.tsx must throw when worldViewportRef.current is null'
  );
  assert.match(
    appSrc,
    /if \(!ecsViewportRef\.current\) \{\r?\n\s*throw new Error\(/,
    'App.tsx must throw when ecsViewportRef.current is null'
  );
  assert.match(
    appSrc,
    /if \(!engineViewportRef\.current\) \{\r?\n\s*throw new Error\(/,
    'App.tsx must throw when engineViewportRef.current is null'
  );

  const viewportChecks: Array<[string, RegExp]> = [
    [
      'src/components/StudioViewport.tsx',
      /async exportGLB\(filename: string\) \{\r?\n\s*const ctx = sceneCtxRef\.current;\r?\n\s*if \(!ctx\) \{\r?\n\s*throw new Error\(/,
    ],
    [
      'src/components/WorldViewport.tsx',
      /async exportGLB\(filename: string\) \{\r?\n\s*const ctx = ctxRef\.current;\r?\n\s*if \(!ctx\) \{\r?\n\s*throw new Error\(/,
    ],
    [
      'src/components/EcsGraphViewport.tsx',
      /exportGLB: async \(filename: string\) => \{\r?\n\s*const root = sceneExportGroupRef\.current;\r?\n\s*if \(!root\) \{\r?\n\s*throw new Error\(/,
    ],
    [
      'src/components/PhysicsEngineViewport.tsx',
      /exportGLB: async \(filename: string\) => \{\r?\n\s*if \(!exportSceneRef\.current\) \{\r?\n\s*throw new Error\(/,
    ],
  ];

  for (const [relPath, pattern] of viewportChecks) {
    const src = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.match(
      src,
      pattern,
      `${relPath} exportGLB must throw an Error when the 3D scene root is not initialized`
    );
  }
});

test('exportViewportGroupsToGlbBuffer clones and clamps out-of-range MeshPhysicalMaterial factors with 0 glTF-Validator errors and zero live mutation', async () => {
  const group = new THREE.Group();
  group.name = 'OutOfRangePbrGroup';

  const geo = new THREE.SphereGeometry(0.5, 12, 10);
  const sharedTex = new THREE.DataTexture(
    new Uint8Array([255, 128, 64, 255]),
    1,
    1
  );
  sharedTex.needsUpdate = true;

  const invalidPhysical = new THREE.MeshPhysicalMaterial({
    name: 'InvalidPhysical',
    color: 0xcc6644,
    roughness: 1.4,
    metalness: -0.3,
    clearcoat: 1.5,
    clearcoatRoughness: -0.1,
    transmission: 1.25,
    specularIntensity: -0.4,
    sheen: 0.8,
    sheenRoughness: 1.8,
    ior: 0.5,
    emissive: new THREE.Color(0x224466),
    emissiveIntensity: -2.0,
    transparent: true,
    opacity: 1.35,
  });

  const validPhysical = new THREE.MeshPhysicalMaterial({
    name: 'ValidPhysical',
    color: 0x4488cc,
    roughness: 0.4,
    metalness: 0.2,
    clearcoat: 0.6,
    clearcoatRoughness: 0.25,
    ior: 2.4,
    emissive: new THREE.Color(0x112233),
    emissiveIntensity: 2.5,
  });

  const meshA = new THREE.Mesh(geo, invalidPhysical);
  meshA.name = 'InvalidMeshA';
  const meshB = new THREE.Mesh(geo, invalidPhysical);
  meshB.name = 'InvalidMeshB';
  meshB.position.set(1.5, 0, 0);
  const meshValid = new THREE.Mesh(geo, validPhysical);
  meshValid.name = 'ValidMesh';
  meshValid.position.set(-1.5, 0, 0);

  // Also test material array containing both valid and invalid materials
  const arrayMesh = new THREE.Mesh(geo, [validPhysical, invalidPhysical]);
  arrayMesh.name = 'MixedArrayMesh';
  arrayMesh.position.set(0, 1.5, 0);

  group.add(meshA, meshB, meshValid, arrayMesh);

  let liveInvalidDisposed = false;
  let liveValidDisposed = false;
  let geoDisposed = false;
  let texDisposed = false;
  invalidPhysical.addEventListener('dispose', () => {
    liveInvalidDisposed = true;
  });
  validPhysical.addEventListener('dispose', () => {
    liveValidDisposed = true;
  });
  geo.addEventListener('dispose', () => {
    geoDisposed = true;
  });
  sharedTex.addEventListener('dispose', () => {
    texDisposed = true;
  });

  invalidPhysical.map = sharedTex;
  const built = buildSanitizedGlbExportRoot([group]);
  assert.equal(built.fallbackMaterialCount, 0);
  assert.equal(
    built.clampedMaterialCount,
    1,
    'Duplicate invalid source material references should share one clamped clone'
  );

  const clonedA = built.root.getObjectByName('InvalidMeshA') as THREE.Mesh;
  const clonedB = built.root.getObjectByName('InvalidMeshB') as THREE.Mesh;
  const clonedValid = built.root.getObjectByName('ValidMesh') as THREE.Mesh;
  const clonedArray = built.root.getObjectByName('MixedArrayMesh') as THREE.Mesh;

  assert.notEqual(clonedA.material, invalidPhysical);
  assert.equal(
    clonedA.material,
    clonedB.material,
    'Shared invalid source material should map to the same cached clone'
  );
  assert.equal(
    clonedValid.material,
    validPhysical,
    'Valid in-range material must not be cloned'
  );
  assert.ok(Array.isArray(clonedArray.material));
  assert.equal(clonedArray.material[0], validPhysical);
  assert.equal(clonedArray.material[1], clonedA.material);

  const clampedMat = clonedA.material as THREE.MeshPhysicalMaterial;
  assert.equal(clampedMat.map, sharedTex, 'Cloned material preserves shared texture ref');
  assert.equal(clampedMat.roughness, 1);
  assert.equal(clampedMat.metalness, 0);
  assert.equal(clampedMat.clearcoat, 1);
  assert.equal(clampedMat.clearcoatRoughness, 0);
  assert.equal(clampedMat.transmission, 1);
  assert.equal(clampedMat.specularIntensity, 0);
  assert.equal(clampedMat.sheenRoughness, 1);
  assert.equal(clampedMat.ior, 1);
  assert.equal(clampedMat.emissiveIntensity, 0);
  assert.equal(clampedMat.opacity, 1);

  let cloneDisposed = false;
  clampedMat.addEventListener('dispose', () => {
    cloneDisposed = true;
  });
  built.dispose();
  assert.equal(cloneDisposed, true, 'Temporary clamped clone must be disposed');
  assert.equal(liveInvalidDisposed, false, 'Live invalid material must not be disposed');
  assert.equal(liveValidDisposed, false, 'Live valid material must not be disposed');
  assert.equal(geoDisposed, false, 'Shared geometry must not be disposed');
  assert.equal(texDisposed, false, 'Shared texture must not be disposed');

  // Clear texture before Node GLTFExporter call (no DOM canvas for DataTexture encoding)
  invalidPhysical.map = null;

  // End-to-end export and Khronos glTF-Validator verification
  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([group])
  );
  assert.ok(buffer.byteLength > 200, 'GLB buffer should be non-empty');

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Verify zero mutation of the live source material
  assert.equal(invalidPhysical.roughness, 1.4);
  assert.equal(invalidPhysical.metalness, -0.3);
  assert.equal(invalidPhysical.clearcoat, 1.5);
  assert.equal(invalidPhysical.clearcoatRoughness, -0.1);
  assert.equal(invalidPhysical.transmission, 1.25);
  assert.equal(invalidPhysical.specularIntensity, -0.4);
  assert.equal(invalidPhysical.sheenRoughness, 1.8);
  assert.equal(invalidPhysical.ior, 0.5);
  assert.equal(invalidPhysical.emissiveIntensity, -2.0);
  assert.equal(invalidPhysical.opacity, 1.35);

  geo.dispose();
  sharedTex.dispose();
  invalidPhysical.dispose();
  validPhysical.dispose();
});

test('exportViewportGroupsToGlbBuffer sanitizes non-finite PBR scalars and out-of-range fallback opacity with 0 glTF-Validator errors', async () => {
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);

  const nanPhysical = new THREE.MeshPhysicalMaterial({
    color: 0x99aabb,
    roughness: Number.NaN,
    metalness: Number.POSITIVE_INFINITY,
    clearcoat: Number.NEGATIVE_INFINITY,
    clearcoatRoughness: Number.NaN,
    ior: Number.NaN,
    emissiveIntensity: Number.POSITIVE_INFINITY,
    opacity: Number.NaN,
  });

  const normalWithBadOpacity = new THREE.MeshNormalMaterial({
    transparent: true,
    opacity: 1.75,
  });

  const meshNan = new THREE.Mesh(geo, nanPhysical);
  meshNan.name = 'NanPhysicalMesh';
  const meshFallback = new THREE.Mesh(geo, normalWithBadOpacity);
  meshFallback.name = 'BadOpacityNormalMesh';
  meshFallback.position.set(2, 0, 0);
  group.add(meshNan, meshFallback);

  const built = buildSanitizedGlbExportRoot([group]);
  assert.equal(built.fallbackMaterialCount, 1);
  assert.equal(built.clampedMaterialCount, 1);

  const sanitizedNan = (built.root.getObjectByName('NanPhysicalMesh') as THREE.Mesh)
    .material as THREE.MeshPhysicalMaterial;
  assert.equal(sanitizedNan.roughness, 1);
  assert.equal(sanitizedNan.metalness, 0);
  assert.equal(sanitizedNan.clearcoat, 0);
  assert.equal(sanitizedNan.clearcoatRoughness, 0);
  assert.equal(sanitizedNan.ior, 1.5);
  assert.equal(sanitizedNan.emissiveIntensity, 1);
  assert.equal(sanitizedNan.opacity, 1);

  const sanitizedFallback = (
    built.root.getObjectByName('BadOpacityNormalMesh') as THREE.Mesh
  ).material as THREE.MeshStandardMaterial;
  assert.equal(sanitizedFallback.opacity, 1);

  built.dispose();

  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([group])
  );
  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Live materials must remain untouched
  assert.ok(Number.isNaN(nanPhysical.roughness));
  assert.equal(normalWithBadOpacity.opacity, 1.75);

  geo.dispose();
  nanPhysical.dispose();
  normalWithBadOpacity.dispose();
});

test('ECS-like scenes with MeshNormalMaterial and ShaderMaterial export with .glb suffix and 0 glTF-Validator errors, and EcsGraphViewport delegates to downloadViewportGlb', async () => {
  const ecsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/EcsGraphViewport.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    ecsSrc,
    /GLTFExporter/,
    'EcsGraphViewport.tsx must not import or instantiate GLTFExporter directly'
  );
  assert.match(
    ecsSrc,
    /downloadViewportGlb\(\[root\],\s*filename\)/,
    'EcsGraphViewport.tsx must delegate GLB export to downloadViewportGlb'
  );

  const ecsWorldRoot = new THREE.Group();
  ecsWorldRoot.name = 'Loom3D_ECS_World';

  const geo = new THREE.BoxGeometry(1, 1, 1);
  const normalMat = new THREE.MeshNormalMaterial({
    name: 'EcsNormalMat',
    transparent: true,
    opacity: 0.8,
  });
  const shaderMat = new THREE.ShaderMaterial({
    name: 'EcsShaderMat',
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
  });

  const normalMesh = new THREE.Mesh(geo, normalMat);
  normalMesh.name = 'EcsNormalEntity';
  const shaderMesh = new THREE.Mesh(geo, shaderMat);
  shaderMesh.name = 'EcsShaderEntity';
  shaderMesh.position.set(2, 0, 0);
  ecsWorldRoot.add(normalMesh, shaderMesh);

  assert.equal(normalizeGlbFilename('ecs_arena_scene'), 'ecs_arena_scene.glb');

  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([ecsWorldRoot])
  );
  assert.ok(buffer.byteLength > 200, 'ECS GLB buffer should be non-empty');

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors for ECS scene, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  assert.equal(normalMesh.material, normalMat);
  assert.equal(shaderMesh.material, shaderMat);

  geo.dispose();
  normalMat.dispose();
  shaderMat.dispose();
});

test('exportViewportGroupsToGlbBuffer clamps out-of-range and NaN RGB channels and replaces null/undefined material array slots with 0 glTF-Validator errors and zero live mutation', async () => {
  const group = new THREE.Group();
  group.name = 'RgbAndNullSlotGroup';

  const geo = new THREE.BoxGeometry(1, 1, 1);
  const sharedTex = new THREE.DataTexture(
    new Uint8Array([255, 200, 100, 255]),
    1,
    1
  );
  sharedTex.needsUpdate = true;

  const badColorMat = new THREE.MeshPhysicalMaterial({
    name: 'BadColorMat',
    sheen: 0.75,
    specularIntensity: 0.9,
  });
  badColorMat.color.setRGB(1.8, -0.4, Number.NaN);
  badColorMat.emissive.setRGB(Number.POSITIVE_INFINITY, 2.5, -0.3);
  badColorMat.sheenColor.setRGB(-0.5, Number.NaN, 1.6);
  badColorMat.specularColor.setRGB(1.4, Number.NEGATIVE_INFINITY, -0.2);
  badColorMat.map = sharedTex;

  const validMat = new THREE.MeshStandardMaterial({
    name: 'ValidSlotMat',
    color: new THREE.Color(0.3, 0.5, 0.7),
  });

  const rgbMesh = new THREE.Mesh(geo, badColorMat);
  rgbMesh.name = 'RgbMesh';

  const nullSlotArray = [
    validMat,
    null,
    undefined,
    badColorMat,
    null,
    validMat,
  ] as unknown as THREE.Material[];
  const multiMesh = new THREE.Mesh(geo, nullSlotArray);
  multiMesh.name = 'NullSlotMultiMesh';
  multiMesh.position.set(2, 0, 0);

  group.add(rgbMesh, multiMesh);

  let badMatDisposed = false;
  let validMatDisposed = false;
  let texDisposed = false;
  let geoDisposed = false;
  badColorMat.addEventListener('dispose', () => {
    badMatDisposed = true;
  });
  validMat.addEventListener('dispose', () => {
    validMatDisposed = true;
  });
  sharedTex.addEventListener('dispose', () => {
    texDisposed = true;
  });
  geo.addEventListener('dispose', () => {
    geoDisposed = true;
  });

  const built = buildSanitizedGlbExportRoot([group]);
  assert.equal(built.clampedMaterialCount, 1);
  assert.equal(
    built.fallbackMaterialCount,
    1,
    'All null/undefined slots should share one tracked fallback material'
  );
  assert.equal(
    built.clonedGeometryCount,
    0,
    'Valid geometry must not be cloned'
  );

  const clonedRgb = built.root.getObjectByName('RgbMesh') as THREE.Mesh;
  const clampedMat = clonedRgb.material as THREE.MeshPhysicalMaterial;
  assert.notEqual(clampedMat, badColorMat);
  assert.equal(clampedMat.color.r, 1);
  assert.equal(clampedMat.color.g, 0);
  assert.equal(clampedMat.color.b, 1);
  assert.equal(clampedMat.emissive.r, 0);
  assert.equal(clampedMat.emissive.g, 1);
  assert.equal(clampedMat.emissive.b, 0);
  assert.equal(clampedMat.sheenColor.r, 0);
  assert.equal(clampedMat.sheenColor.g, 0);
  assert.equal(clampedMat.sheenColor.b, 1);
  assert.equal(clampedMat.specularColor.r, 1);
  assert.equal(clampedMat.specularColor.g, 1);
  assert.equal(clampedMat.specularColor.b, 0);
  assert.equal(clampedMat.map, sharedTex);

  const clonedMulti = built.root.getObjectByName(
    'NullSlotMultiMesh'
  ) as THREE.Mesh;
  assert.ok(Array.isArray(clonedMulti.material));
  assert.equal(clonedMulti.material[0], validMat);
  assert.ok(clonedMulti.material[1] instanceof THREE.MeshStandardMaterial);
  assert.equal(clonedMulti.material[1], clonedMulti.material[2]);
  assert.equal(clonedMulti.material[1], clonedMulti.material[4]);
  assert.equal(clonedMulti.material[3], clampedMat);

  let clampedDisposed = false;
  let fallbackDisposed = false;
  clampedMat.addEventListener('dispose', () => {
    clampedDisposed = true;
  });
  clonedMulti.material[1].addEventListener('dispose', () => {
    fallbackDisposed = true;
  });

  built.dispose();
  assert.equal(clampedDisposed, true);
  assert.equal(fallbackDisposed, true);
  assert.equal(badMatDisposed, false);
  assert.equal(validMatDisposed, false);
  assert.equal(texDisposed, false);
  assert.equal(geoDisposed, false);

  // Clear DataTexture before Node GLTFExporter call (no DOM canvas)
  badColorMat.map = null;

  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([group])
  );
  assert.ok(buffer.byteLength > 200);

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Verify live material and material array were untouched
  assert.equal(badColorMat.color.r, 1.8);
  assert.equal(badColorMat.color.g, -0.4);
  assert.ok(Number.isNaN(badColorMat.color.b));
  assert.equal(badColorMat.emissive.r, Number.POSITIVE_INFINITY);
  assert.equal(nullSlotArray[1], null);
  assert.equal(nullSlotArray[2], undefined);

  geo.dispose();
  sharedTex.dispose();
  badColorMat.dispose();
  validMat.dispose();
});

test('exportViewportGroupsToGlbBuffer sanitizes zero/NaN node transforms while preserving negative mirrored scale signs with 0 glTF-Validator errors', async () => {
  const group = new THREE.Group();
  group.name = 'BadTransformsGroup';

  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0x557799 });

  const zeroScaleMesh = new THREE.Mesh(geo, mat);
  zeroScaleMesh.name = 'ZeroAndNanScaleMesh';
  zeroScaleMesh.position.set(Number.NaN, 1.5, Number.POSITIVE_INFINITY);
  zeroScaleMesh.quaternion.set(Number.NaN, 0, 0, 0);
  zeroScaleMesh.scale.set(0, Number.NaN, Number.NEGATIVE_INFINITY);

  const mirroredMesh = new THREE.Mesh(geo, mat);
  mirroredMesh.name = 'MirroredMesh';
  mirroredMesh.position.set(2, 0, 0);
  mirroredMesh.quaternion.set(0, 2, 0, 2); // unnormalized valid quaternion
  mirroredMesh.scale.set(-2, -1e-7, 1);

  const zeroQuatMesh = new THREE.Mesh(geo, mat);
  zeroQuatMesh.name = 'ZeroQuatMesh';
  zeroQuatMesh.position.set(-2, 0, 0);
  zeroQuatMesh.quaternion.set(0, 0, 0, 0);
  zeroQuatMesh.scale.set(1, 0, 1);

  group.add(zeroScaleMesh, mirroredMesh, zeroQuatMesh);

  const built = buildSanitizedGlbExportRoot([group]);
  assert.equal(built.clonedGeometryCount, 0);

  const clonedZero = built.root.getObjectByName(
    'ZeroAndNanScaleMesh'
  ) as THREE.Mesh;
  assert.equal(clonedZero.position.x, 0);
  assert.equal(clonedZero.position.y, 1.5);
  assert.equal(clonedZero.position.z, 0);
  assert.deepEqual(clonedZero.quaternion.toArray(), [0, 0, 0, 1]);
  assert.ok(clonedZero.scale.x > 0 && Number.isFinite(clonedZero.scale.x));
  assert.equal(clonedZero.scale.y, 1);
  assert.equal(clonedZero.scale.z, -1);

  const clonedMirrored = built.root.getObjectByName(
    'MirroredMesh'
  ) as THREE.Mesh;
  assert.equal(clonedMirrored.scale.x, -2, 'Valid negative scale preserved');
  assert.ok(
    clonedMirrored.scale.y < 0 && Number.isFinite(clonedMirrored.scale.y),
    'Near-zero negative scale preserves negative sign'
  );
  assert.equal(clonedMirrored.scale.z, 1);
  assert.ok(
    Math.abs(clonedMirrored.quaternion.length() - 1) < 1e-5,
    'Unnormalized quaternion should be normalized'
  );

  const clonedZeroQuat = built.root.getObjectByName(
    'ZeroQuatMesh'
  ) as THREE.Mesh;
  assert.deepEqual(clonedZeroQuat.quaternion.toArray(), [0, 0, 0, 1]);
  assert.ok(clonedZeroQuat.scale.y > 0);

  built.dispose();

  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([group])
  );
  assert.ok(buffer.byteLength > 200);

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Live nodes must remain untouched
  assert.ok(Number.isNaN(zeroScaleMesh.position.x));
  assert.equal(zeroScaleMesh.scale.x, 0);
  assert.ok(Number.isNaN(zeroScaleMesh.scale.y));
  assert.equal(mirroredMesh.scale.x, -2);
  assert.equal(mirroredMesh.scale.y, -1e-7);

  geo.dispose();
  mat.dispose();
});

test('exportViewportGroupsToGlbBuffer repairs NaN and non-invertible InstancedMesh matrices with 0 glTF-Validator errors and zero live mutation', async () => {
  const group = new THREE.Group();
  const geo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  const mat = new THREE.MeshStandardMaterial({ color: 0x44aa66 });
  const instanced = new THREE.InstancedMesh(geo, mat, 3);
  instanced.name = 'CorruptInstances';

  // Instance 0: valid TRS
  const m0 = new THREE.Matrix4().compose(
    new THREE.Vector3(1, 2, 3),
    new THREE.Quaternion(),
    new THREE.Vector3(1, 1, 1)
  );
  instanced.setMatrixAt(0, m0);

  // Instance 1: non-invertible (zero scale)
  const m1 = new THREE.Matrix4().compose(
    new THREE.Vector3(4, 0, -1),
    new THREE.Quaternion(),
    new THREE.Vector3(0, 1, 1)
  );
  instanced.setMatrixAt(1, m1);

  // Instance 2: NaN elements
  const m2 = new THREE.Matrix4();
  m2.elements[0] = Number.NaN;
  m2.elements[12] = Number.POSITIVE_INFINITY;
  m2.elements[13] = 2.5;
  instanced.setMatrixAt(2, m2);
  instanced.instanceMatrix.needsUpdate = true;

  group.add(instanced);

  const origArr = Float32Array.from(instanced.instanceMatrix.array);

  const built = buildSanitizedGlbExportRoot([group]);
  const clonedInstanced = built.root.getObjectByName(
    'CorruptInstances'
  ) as THREE.InstancedMesh;
  assert.notEqual(clonedInstanced.instanceMatrix, instanced.instanceMatrix);

  const checkMat = new THREE.Matrix4();
  for (let i = 0; i < 3; i++) {
    clonedInstanced.getMatrixAt(i, checkMat);
    for (const el of checkMat.elements) {
      assert.ok(Number.isFinite(el), `Instance ${i} element must be finite`);
    }
    assert.ok(
      Math.abs(checkMat.determinant()) > 1e-14,
      `Instance ${i} matrix must be invertible`
    );
  }
  built.dispose();

  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([group])
  );
  assert.ok(buffer.byteLength > 200);

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Live InstancedMesh instanceMatrix must remain untouched
  assert.ok(Number.isNaN(instanced.instanceMatrix.array[2 * 16]!));
  assert.equal(instanced.instanceMatrix.array[1 * 16]!, origArr[1 * 16]!);

  geo.dispose();
  mat.dispose();
});

test('exportViewportGroupsToGlbBuffer repairs NaN position/normal/uv attributes via copy-on-write clones with 0 glTF-Validator errors and disposes only cloned geometries', async () => {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x8899aa });

  const corruptGeo = new THREE.BoxGeometry(1, 1, 1);
  const posAttr = corruptGeo.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = corruptGeo.getAttribute('normal') as THREE.BufferAttribute;
  const uvAttr = corruptGeo.getAttribute('uv') as THREE.BufferAttribute;

  posAttr.setXYZ(0, Number.NaN, Number.POSITIVE_INFINITY, 0.5);
  normAttr.setXYZ(0, Number.NaN, 0, 0);
  normAttr.setXYZ(1, 0, 0, 0);
  uvAttr.setXY(0, Number.NaN, Number.NEGATIVE_INFINITY);
  corruptGeo.boundingBox = new THREE.Box3(
    new THREE.Vector3(Number.NaN, -0.5, -0.5),
    new THREE.Vector3(0.5, Number.POSITIVE_INFINITY, 0.5)
  );
  corruptGeo.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(Number.NaN, 0, 0),
    Number.NaN
  );

  const validGeo = new THREE.BoxGeometry(1, 1, 1);

  const meshA = new THREE.Mesh(corruptGeo, mat);
  meshA.name = 'CorruptGeoMeshA';
  const meshB = new THREE.Mesh(corruptGeo, mat);
  meshB.name = 'CorruptGeoMeshB';
  meshB.position.set(2, 0, 0);
  const meshValid = new THREE.Mesh(validGeo, mat);
  meshValid.name = 'ValidGeoMesh';
  meshValid.position.set(-2, 0, 0);

  group.add(meshA, meshB, meshValid);

  let liveCorruptDisposed = false;
  let liveValidDisposed = false;
  corruptGeo.addEventListener('dispose', () => {
    liveCorruptDisposed = true;
  });
  validGeo.addEventListener('dispose', () => {
    liveValidDisposed = true;
  });

  const built = buildSanitizedGlbExportRoot([group]);
  assert.equal(
    built.clonedGeometryCount,
    1,
    'Shared corrupt geometry should be cloned once; valid geometry must not be cloned'
  );

  const clonedA = built.root.getObjectByName('CorruptGeoMeshA') as THREE.Mesh;
  const clonedB = built.root.getObjectByName('CorruptGeoMeshB') as THREE.Mesh;
  const clonedValid = built.root.getObjectByName('ValidGeoMesh') as THREE.Mesh;

  assert.notEqual(clonedA.geometry, corruptGeo);
  assert.equal(clonedA.geometry, clonedB.geometry);
  assert.equal(clonedValid.geometry, validGeo);

  const repairedPos = clonedA.geometry.getAttribute(
    'position'
  ) as THREE.BufferAttribute;
  assert.equal(repairedPos.getX(0), 0);
  assert.equal(repairedPos.getY(0), 0);
  assert.equal(repairedPos.getZ(0), 0.5);

  const repairedNorm = clonedA.geometry.getAttribute(
    'normal'
  ) as THREE.BufferAttribute;
  assert.deepEqual(
    [repairedNorm.getX(0), repairedNorm.getY(0), repairedNorm.getZ(0)],
    [0, 1, 0]
  );
  assert.deepEqual(
    [repairedNorm.getX(1), repairedNorm.getY(1), repairedNorm.getZ(1)],
    [0, 1, 0]
  );

  const repairedUv = clonedA.geometry.getAttribute('uv') as THREE.BufferAttribute;
  assert.equal(repairedUv.getX(0), 0);
  assert.equal(repairedUv.getY(0), 0);

  let clonedGeoDisposed = false;
  clonedA.geometry.addEventListener('dispose', () => {
    clonedGeoDisposed = true;
  });
  built.dispose();
  assert.equal(clonedGeoDisposed, true, 'Cloned geometry must be disposed');
  assert.equal(liveCorruptDisposed, false, 'Live corrupt geometry must not be disposed');
  assert.equal(liveValidDisposed, false, 'Live valid geometry must not be disposed');

  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([group])
  );
  assert.ok(buffer.byteLength > 200);

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Live geometry attributes must remain untouched
  assert.ok(Number.isNaN(posAttr.getX(0)));
  assert.ok(Number.isNaN(normAttr.getX(0)));
  assert.ok(Number.isNaN(uvAttr.getX(0)));

  corruptGeo.dispose();
  validGeo.dispose();
  mat.dispose();
});

test('exportViewportGroupsToGlbBuffer deduplicates per-vertex skinIndex entries and normalizes skinWeight rows with 0 glTF-Validator errors and zero live mutation', async () => {
  const actor = createRiggedSkinnedActor('bad_skin_actor');
  const skinIndex = actor.geometry.getAttribute(
    'skinIndex'
  ) as THREE.BufferAttribute;
  const skinWeight = actor.geometry.getAttribute(
    'skinWeight'
  ) as THREE.BufferAttribute;

  // Vertex 0: duplicate joint index 1 with unnormalized weights (0.4 + 0.6 + 1.0 = 2.0)
  skinIndex.setXYZW(0, 1, 1, 2, 0);
  skinWeight.setXYZW(0, 0.4, 0.6, 1.0, 0);

  // Vertex 1: all-zero / NaN weights
  skinIndex.setXYZW(1, 2, 1, 0, 0);
  skinWeight.setXYZW(1, Number.NaN, 0, -0.5, 0);

  // Vertex 2: unnormalized weights summing to 0.5 with non-zero index on zero-weight slot
  skinIndex.setXYZW(2, 0, 1, 2, 0);
  skinWeight.setXYZW(2, 0.2, 0.3, 0, 0);

  let liveGeoDisposed = false;
  actor.geometry.addEventListener('dispose', () => {
    liveGeoDisposed = true;
  });

  const built = buildSanitizedGlbExportRoot([actor.group]);
  assert.equal(built.clonedGeometryCount, 1);

  const clonedMesh = built.root.getObjectByName(
    'bad_skin_actor_body'
  ) as THREE.SkinnedMesh;
  assert.notEqual(clonedMesh.geometry, actor.geometry);

  const repairedIdx = clonedMesh.geometry.getAttribute(
    'skinIndex'
  ) as THREE.BufferAttribute;
  const repairedW = clonedMesh.geometry.getAttribute(
    'skinWeight'
  ) as THREE.BufferAttribute;

  // Vertex 0: joint 1 merged to 1.0/2.0 = 0.5, joint 2 = 0.5, duplicate slot cleared
  assert.deepEqual(
    [
      repairedIdx.getX(0),
      repairedIdx.getY(0),
      repairedIdx.getZ(0),
      repairedIdx.getW(0),
    ],
    [1, 0, 2, 0]
  );
  assert.ok(Math.abs(repairedW.getX(0) - 0.5) < 1e-5);
  assert.equal(repairedW.getY(0), 0);
  assert.ok(Math.abs(repairedW.getZ(0) - 0.5) < 1e-5);
  assert.equal(repairedW.getW(0), 0);

  // Vertex 1: all-zero/NaN falls back to [1, 0, 0, 0] on fallback joint 2
  assert.deepEqual(
    [
      repairedIdx.getX(1),
      repairedIdx.getY(1),
      repairedIdx.getZ(1),
      repairedIdx.getW(1),
    ],
    [2, 0, 0, 0]
  );
  assert.deepEqual(
    [repairedW.getX(1), repairedW.getY(1), repairedW.getZ(1), repairedW.getW(1)],
    [1, 0, 0, 0]
  );

  // Vertex 2: normalized to 0.4 / 0.6 and zero-weight slot index cleared to 0
  assert.deepEqual(
    [
      repairedIdx.getX(2),
      repairedIdx.getY(2),
      repairedIdx.getZ(2),
      repairedIdx.getW(2),
    ],
    [0, 1, 0, 0]
  );
  assert.ok(Math.abs(repairedW.getX(2) - 0.4) < 1e-5);
  assert.ok(Math.abs(repairedW.getY(2) - 0.6) < 1e-5);
  assert.equal(repairedW.getZ(2), 0);
  assert.equal(repairedW.getW(2), 0);

  let clonedGeoDisposed = false;
  clonedMesh.geometry.addEventListener('dispose', () => {
    clonedGeoDisposed = true;
  });
  built.dispose();
  assert.equal(clonedGeoDisposed, true);
  assert.equal(liveGeoDisposed, false);

  const buffer = await withNodeFileReader(() =>
    exportViewportGroupsToGlbBuffer([actor.group])
  );
  assert.ok(buffer.byteLength > 200);

  const validation = await validateGlbBuffer(buffer);
  assert.equal(
    validation.numErrors,
    0,
    `Expected 0 glTF-Validator errors, got ${validation.numErrors}:\n${validation.messages.join('\n')}`
  );

  // Live SkinnedMesh attributes must remain untouched
  assert.equal(skinIndex.getX(0), 1);
  assert.equal(skinIndex.getY(0), 1);
  assert.ok(Math.abs(skinWeight.getX(0) - 0.4) < 1e-5);
  assert.ok(Number.isNaN(skinWeight.getX(1)));

  actor.geometry.dispose();
  actor.material.dispose();
});
