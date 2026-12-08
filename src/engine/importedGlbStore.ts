import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { CompiledAssembly } from './meshCompiler';
import { buildAnimatedSkinnedGltfScene } from './skinnedGlbExporter';

export interface ImportedGlbAsset {
  id: string;
  name: string;
  filename: string;
  object: THREE.Group;
  animations: THREE.AnimationClip[];
  clipNames: string[];
  boneCount: number;
  triangleCount: number;
  widthM: number;
  heightM: number;
  depthM: number;
}

function countObjectTrianglesAndBones(root: THREE.Object3D): {
  triangles: number;
  bones: number;
} {
  let triangles = 0;
  let bones = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Bone) {
      bones += 1;
    }
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const geo = obj.geometry as THREE.BufferGeometry;
      if (geo.index) {
        triangles += Math.floor(geo.index.count / 3);
      } else {
        const pos = geo.getAttribute('position');
        if (pos) triangles += Math.floor(pos.count / 3);
      }
    }
  });
  return { triangles, bones };
}

/**
 * Parses a binary .GLB or .GLTF ArrayBuffer via Three.js GLTFLoader,
 * preserves SkinnedMesh armatures & AnimationClips, normalizes its pivot
 * to bottom-center (y = 0) at ~2.2m reference height, and enables shadows.
 */
export async function parseGlbArrayBuffer(
  buffer: ArrayBuffer,
  rawFilename: string
): Promise<ImportedGlbAsset> {
  const loader = new GLTFLoader();

  const gltf = await new Promise<{
    scene: THREE.Group;
    animations?: THREE.AnimationClip[];
  }>((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (result) =>
        resolve(
          result as {
            scene: THREE.Group;
            animations?: THREE.AnimationClip[];
          }
        ),
      (err) =>
        reject(
          err instanceof Error
            ? err
            : new Error('Failed to parse GLB/GLTF mesh file.')
        )
    );
  });

  const normalizedRoot = new THREE.Group();
  const cleanName =
    rawFilename.replace(/\.(glb|gltf)$/i, '').trim() || 'Rigged Stage GLB';
  normalizedRoot.name = `ImportedGLB_${cleanName}`;

  const rawScene = gltf.scene;
  rawScene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rawScene);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const targetHeight = 2.2;
  const scale = targetHeight / maxDim;

  rawScene.scale.setScalar(scale);
  rawScene.position.set(
    -center.x * scale,
    -box.min.y * scale,
    -center.z * scale
  );

  rawScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  normalizedRoot.add(rawScene);
  normalizedRoot.updateMatrixWorld(true);
  const finalBox = new THREE.Box3().setFromObject(normalizedRoot);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);

  const { triangles, bones } = countObjectTrianglesAndBones(normalizedRoot);
  const animations = Array.isArray(gltf.animations) ? gltf.animations : [];

  const normalizedFilename = /\.(glb|gltf)$/i.test(rawFilename.trim())
    ? rawFilename.trim()
    : `${cleanName}.glb`;

  return {
    id: `glb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    filename: normalizedFilename,
    object: normalizedRoot,
    animations,
    clipNames: animations.map((c, idx) => c.name || `Clip ${idx + 1}`),
    boneCount: bones,
    triangleCount: triangles,
    widthM: Number(finalSize.x.toFixed(2)),
    heightM: Number(finalSize.y.toFixed(2)),
    depthM: Number(finalSize.z.toFixed(2)),
  };
}

/**
 * Parses a local user-uploaded .GLB or .GLTF File for Sculpt, Cinema Cast Slots, or Game Engine.
 */
export async function parseUploadedGlbFile(
  file: File
): Promise<ImportedGlbAsset> {
  const buffer = await file.arrayBuffer();
  return parseGlbArrayBuffer(buffer, file.name);
}

/**
 * Bakes any sculpted CompiledAssembly into an independent rigged .GLB asset
 * (with SkinnedMesh auto-weights + Walk/Flight/Breathe/Surge clips) so each
 * 3D stage Cast Mark (Lead, Co-Star, Backline, Prop) can hold its own distinct rigged .GLB.
 */
export async function bakeAssemblyToRiggedGlbAsset(
  assembly: CompiledAssembly,
  label: string,
  amplitude = 1.0
): Promise<ImportedGlbAsset> {
  const built = buildAnimatedSkinnedGltfScene(assembly, amplitude);
  try {
    const exporter = new GLTFExporter();
    const buffer = (await exporter.parseAsync(built.root, {
      binary: true,
      animations: built.clips,
    })) as ArrayBuffer;
    return await parseGlbArrayBuffer(buffer, `${label}.glb`);
  } finally {
    built.dispose();
  }
}

/**
 * Clones an ImportedGlbAsset via Three.js SkeletonUtils.clone() so SkinnedMesh
 * skeletons and bone bindings stay intact for per-actor AnimationMixer playback,
 * scaled cleanly to targetHeightM with bottom-center pivot grounded at y = 0.
 */
export function cloneNormalizedGlb(
  asset: ImportedGlbAsset,
  targetHeightM: number
): THREE.Group {
  const wrapper = new THREE.Group();
  const cloned = SkeletonUtils.clone(asset.object) as THREE.Group;
  const currentH = Math.max(asset.heightM, 0.1);
  const ratio = targetHeightM / currentH;
  cloned.scale.setScalar(ratio);
  wrapper.add(cloned);
  return wrapper;
}
