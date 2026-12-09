import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { CompiledAssembly, CompiledPartMesh } from './meshCompiler';
import {
  evaluatePartKineticTransform,
  type KineticMotionMode,
  type PartKineticMeta,
} from './kineticRig';

export interface AutoSkinWeightsResult {
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
}

export interface BakedClipSummary {
  name: string;
  mode: KineticMotionMode;
  duration: number;
  trackCount: number;
}

export interface BuiltSkinnedRigScene {
  root: THREE.Group;
  armatureRoot: THREE.Bone;
  skeleton: THREE.Skeleton;
  skinnedMeshes: THREE.SkinnedMesh[];
  clips: THREE.AnimationClip[];
  summaries: BakedClipSummary[];
  dispose: () => void;
}

type Vec3 = [number, number, number];

function distPointToSegmentSq(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const apz = p[2] - a[2];
  const lenSq = abx * abx + aby * aby + abz * abz;
  const t =
    lenSq > 1e-8
      ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / lenSq))
      : 0;
  const dx = apx - abx * t;
  const dy = apy - aby * t;
  const dz = apz - abz * t;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Automatically computes normalized 4-influence vertex skin weights binding a part's
 * geometry to its semantic bone chain (inverse-distance smooth heat weighting).
 * Pure, deterministic, zero-allocation per vertex after array init.
 */
export function computeAutoSkinWeights(
  positions: Float32Array,
  boneWorldPositions: Vec3[],
  globalBoneIndices: number[]
): AutoSkinWeightsResult {
  const vertCount = positions.length / 3;
  const skinIndices = new Uint16Array(vertCount * 4);
  const skinWeights = new Float32Array(vertCount * 4);

  const chainLen = Math.min(boneWorldPositions.length, globalBoneIndices.length);
  if (chainLen === 0) {
    for (let v = 0; v < vertCount; v++) {
      skinIndices[v * 4] = 0;
      skinWeights[v * 4] = 1;
    }
    return { skinIndices, skinWeights };
  }

  if (chainLen === 1) {
    const bi = globalBoneIndices[0];
    for (let v = 0; v < vertCount; v++) {
      skinIndices[v * 4] = bi;
      skinWeights[v * 4] = 1;
    }
    return { skinIndices, skinWeights };
  }

  // Smooth influence radius derived from average bone spacing
  let avgSeg = 0;
  for (let i = 0; i < chainLen - 1; i++) {
    const a = boneWorldPositions[i];
    const b = boneWorldPositions[i + 1];
    avgSeg += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  const sigma = Math.max(0.08, (avgSeg / Math.max(1, chainLen - 1)) * 0.65);
  const inv2SigmaSq = 1 / (2 * sigma * sigma);

  const scores = new Float64Array(chainLen);

  for (let v = 0; v < vertCount; v++) {
    const p: Vec3 = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]];

    for (let b = 0; b < chainLen; b++) {
      const aPos = boneWorldPositions[b];
      const nextPos = boneWorldPositions[Math.min(chainLen - 1, b + 1)];
      const dSq =
        b < chainLen - 1
          ? distPointToSegmentSq(p, aPos, nextPos)
          : (p[0] - aPos[0]) ** 2 + (p[1] - aPos[1]) ** 2 + (p[2] - aPos[2]) ** 2;
      scores[b] = Math.exp(-dSq * inv2SigmaSq) + 1e-6 / (dSq + 1e-4);
    }

    // Pick top 4 bone influences in this part's chain
    const topIdx: [number, number, number, number] = [0, 0, 0, 0];
    const topVal: [number, number, number, number] = [-1, -1, -1, -1];

    for (let b = 0; b < chainLen; b++) {
      const val = scores[b];
      if (val > topVal[0]) {
        topVal[3] = topVal[2]; topIdx[3] = topIdx[2];
        topVal[2] = topVal[1]; topIdx[2] = topIdx[1];
        topVal[1] = topVal[0]; topIdx[1] = topIdx[0];
        topVal[0] = val; topIdx[0] = globalBoneIndices[b];
      } else if (val > topVal[1]) {
        topVal[3] = topVal[2]; topIdx[3] = topIdx[2];
        topVal[2] = topVal[1]; topIdx[2] = topIdx[1];
        topVal[1] = val; topIdx[1] = globalBoneIndices[b];
      } else if (val > topVal[2]) {
        topVal[3] = topVal[2]; topIdx[3] = topIdx[2];
        topVal[2] = val; topIdx[2] = globalBoneIndices[b];
      } else if (val > topVal[3]) {
        topVal[3] = val; topIdx[3] = globalBoneIndices[b];
      }
    }

    let sum = 0;
    const count = Math.min(4, chainLen);
    for (let k = 0; k < count; k++) {
      if (topVal[k] > 0) sum += topVal[k];
    }

    const base = v * 4;
    if (sum <= 1e-12) {
      skinIndices[base] = globalBoneIndices[0];
      skinWeights[base] = 1;
    } else {
      let running = 0;
      for (let k = 0; k < count; k++) {
        skinIndices[base + k] = topIdx[k];
        const w = Math.max(0, topVal[k]) / sum;
        skinWeights[base + k] = w;
        running += w;
      }
      // Guarantee exact 1.0 normalization for strict glTF 2.0 validators (Blender / UE5 / Unity)
      if (running > 0) {
        skinWeights[base] += 1.0 - running;
      }
    }
  }

  return { skinIndices, skinWeights };
}

function sanitizeBoneName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_]/g, '_');
}

function sanitizeFinite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function sanitizeClampedUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function sanitizeVec3(v: readonly [number, number, number] | undefined): Vec3 {
  if (!v) return [0, 0, 0];
  return [
    sanitizeFinite(v[0], 0),
    sanitizeFinite(v[1], 0),
    sanitizeFinite(v[2], 0),
  ];
}

function sanitizeFloat32Array(src: Float32Array, fallback = 0): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    out[i] = Number.isFinite(v) ? v : fallback;
  }
  return out;
}

function sanitizeNormals(src: Float32Array): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i + 2 < src.length; i += 3) {
    const nx = src[i];
    const ny = src[i + 1];
    const nz = src[i + 2];
    if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
      out[i] = nx;
      out[i + 1] = ny;
      out[i + 2] = nz;
    } else {
      out[i] = 0;
      out[i + 1] = 1;
      out[i + 2] = 0;
    }
  }
  return out;
}

interface PartBoneBinding {
  part: CompiledPartMesh;
  meta: PartKineticMeta;
  rootBone: THREE.Bone;
  childBones: THREE.Bone[];
  boneWorldPositions: Vec3[];
  globalBoneIndices: number[];
}

/**
 * Builds a complete, glTF-2.0-ready rigged THREE.Group containing:
 * - Armature_Root + hierarchical per-part semantic bone chains
 * - Auto-weighted THREE.SkinnedMesh per compiled part with PBR materials
 * - Seamless baked AnimationClips for Walk, Flight, Breathe, and Surge loops
 */
export function buildAnimatedSkinnedGltfScene(
  assembly: CompiledAssembly,
  amplitude = 1.0,
  modes: KineticMotionMode[] = ['walk', 'flight', 'breathe', 'surge']
): BuiltSkinnedRigScene {
  const safeAmplitude = Number.isFinite(amplitude) ? amplitude : 1.0;

  const root = new THREE.Group();
  root.name = 'Loom3D_RiggedAsset';

  const armatureRoot = new THREE.Bone();
  armatureRoot.name = 'Armature_Root';
  armatureRoot.position.set(0, 0, 0);
  root.add(armatureRoot);

  const allBones: THREE.Bone[] = [armatureRoot];
  const bindings: PartBoneBinding[] = [];

  assembly.parts.forEach((part, partIndex) => {
    if (
      !part.positions ||
      part.positions.length < 3 ||
      !part.indices ||
      part.indices.length < 3
    ) {
      return;
    }

    // Match skeleton spine nodes belonging to this exact part instance
    const matchingNodes = assembly.skeletonNodes
      .filter(
        (n) =>
          !n.isCutter &&
          n.partId === part.partId &&
          n.isMirrored === part.isMirrored
      )
      .sort((a, b) => a.nodeIndex - b.nodeIndex);

    const safeRootPos = sanitizeVec3(part.rootPos);
    const safeCentroid = sanitizeVec3(part.centroid);
    const chainPositions: Vec3[] =
      matchingNodes.length >= 2
        ? matchingNodes.map((n) => sanitizeVec3(n.pos))
        : [safeRootPos, safeCentroid];

    const safePrefix = sanitizeBoneName(`${part.instanceId}_p${partIndex}`);
    const partRootBone = new THREE.Bone();
    partRootBone.name = `${safePrefix}_root`;
    partRootBone.position.set(
      chainPositions[0][0],
      chainPositions[0][1],
      chainPositions[0][2]
    );
    armatureRoot.add(partRootBone);

    const globalBoneIndices: number[] = [allBones.length];
    allBones.push(partRootBone);

    const childBones: THREE.Bone[] = [];
    let parentBone = partRootBone;
    for (let k = 1; k < chainPositions.length; k++) {
      const prev = chainPositions[k - 1];
      const curr = chainPositions[k];
      const child = new THREE.Bone();
      child.name = `${safePrefix}_j${k}`;
      child.position.set(
        sanitizeFinite(curr[0] - prev[0], 0),
        sanitizeFinite(curr[1] - prev[1], 0),
        sanitizeFinite(curr[2] - prev[2], 0)
      );
      parentBone.add(child);
      globalBoneIndices.push(allBones.length);
      allBones.push(child);
      childBones.push(child);
      parentBone = child;
    }

    const meta: PartKineticMeta = {
      partId: part.partId,
      instanceId: part.instanceId,
      role: part.role,
      isMirrored: part.isMirrored,
      rootPos: safeRootPos,
      centroid: safeCentroid,
      partIndex,
    };

    bindings.push({
      part,
      meta,
      rootBone: partRootBone,
      childBones,
      boneWorldPositions: chainPositions,
      globalBoneIndices,
    });
  });

  // Update world matrices once in bind pose before binding SkinnedMeshes
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(allBones);

  const skinnedMeshes: THREE.SkinnedMesh[] = [];
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  for (const b of bindings) {
    const safePositions = sanitizeFloat32Array(b.part.positions, 0);
    const safeNormals = sanitizeNormals(b.part.normals);
    const safeUvs = sanitizeFloat32Array(b.part.uvs, 0);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(safePositions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(safeNormals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(safeUvs, 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(b.part.indices), 1));

    const { skinIndices, skinWeights } = computeAutoSkinWeights(
      safePositions,
      b.boneWorldPositions,
      b.globalBoneIndices
    );
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    geo.computeBoundingSphere();

    const mat = new THREE.MeshStandardMaterial({
      name: `${sanitizeBoneName(b.part.instanceId)}_mat`,
      color: new THREE.Color(b.part.material.color),
      roughness: sanitizeClampedUnit(b.part.material.roughness, 0.5),
      metalness: sanitizeClampedUnit(b.part.material.metalness, 0.0),
    });

    const skinned = new THREE.SkinnedMesh(geo, mat);
    skinned.name = sanitizeBoneName(b.part.instanceId);
    skinned.bind(skeleton, new THREE.Matrix4());
    root.add(skinned);

    skinnedMeshes.push(skinned);
    disposableGeos.push(geo);
    disposableMats.push(mat);
  }

  // Bake seamless periodic AnimationClips for each kinetic loop
  const samples = 24;
  const duration = 2.0;
  const times = new Float32Array(samples + 1);
  for (let s = 0; s <= samples; s++) {
    times[s] = (s / samples) * duration;
  }

  const tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  const tmpQuat = new THREE.Quaternion();
  const centerZ = sanitizeFinite(assembly.bounds?.center?.[2], 0);

  const MODE_LABEL: Record<KineticMotionMode, string> = {
    rest: 'Rest',
    walk: 'Walk_Cycle',
    flight: 'Flight_Glide',
    breathe: 'Idle_Breathe',
    surge: 'Harmonic_Surge',
  };

  const clips: THREE.AnimationClip[] = [];
  const summaries: BakedClipSummary[] = [];

  for (const mode of modes) {
    if (mode === 'rest') continue;
    const tracks: THREE.KeyframeTrack[] = [];

    for (const b of bindings) {
      const posValues = new Float32Array((samples + 1) * 3);
      const quatValues = new Float32Array((samples + 1) * 4);
      const scaleValues = new Float32Array((samples + 1) * 3);

      const baseX = b.rootBone.position.x;
      const baseY = b.rootBone.position.y;
      const baseZ = b.rootBone.position.z;

      for (let s = 0; s <= samples; s++) {
        const phase = s === samples ? 0 : (s / samples) * Math.PI * 2;
        const xf = evaluatePartKineticTransform(
          b.meta,
          mode,
          phase,
          safeAmplitude,
          centerZ
        );

        posValues[s * 3] = baseX + xf.offset[0];
        posValues[s * 3 + 1] = baseY + xf.offset[1];
        posValues[s * 3 + 2] = baseZ + xf.offset[2];

        tmpEuler.set(xf.rotation[0], xf.rotation[1], xf.rotation[2], 'XYZ');
        tmpQuat.setFromEuler(tmpEuler);
        quatValues[s * 4] = tmpQuat.x;
        quatValues[s * 4 + 1] = tmpQuat.y;
        quatValues[s * 4 + 2] = tmpQuat.z;
        quatValues[s * 4 + 3] = tmpQuat.w;

        scaleValues[s * 3] = xf.scale[0];
        scaleValues[s * 3 + 1] = xf.scale[1];
        scaleValues[s * 3 + 2] = xf.scale[2];
      }

      tracks.push(
        new THREE.VectorKeyframeTrack(`${b.rootBone.name}.position`, times, posValues),
        new THREE.QuaternionKeyframeTrack(
          `${b.rootBone.name}.quaternion`,
          times,
          quatValues
        ),
        new THREE.VectorKeyframeTrack(`${b.rootBone.name}.scale`, times, scaleValues)
      );

      // Subtle follow-through secondary flex on child spine bones (tails, wings, limbs)
      b.childBones.forEach((childBone, cIdx) => {
        const childQuats = new Float32Array((samples + 1) * 4);
        const flexGain = 0.22 / (1 + cIdx * 0.35);
        const lag = (cIdx + 1) * 0.42;

        for (let s = 0; s <= samples; s++) {
          const basePhase = s === samples ? 0 : (s / samples) * Math.PI * 2;
          const xf = evaluatePartKineticTransform(
            b.meta,
            mode,
            basePhase - lag,
            safeAmplitude,
            centerZ
          );
          tmpEuler.set(
            xf.rotation[0] * flexGain,
            xf.rotation[1] * flexGain,
            xf.rotation[2] * flexGain,
            'XYZ'
          );
          tmpQuat.setFromEuler(tmpEuler);
          childQuats[s * 4] = tmpQuat.x;
          childQuats[s * 4 + 1] = tmpQuat.y;
          childQuats[s * 4 + 2] = tmpQuat.z;
          childQuats[s * 4 + 3] = tmpQuat.w;
        }

        tracks.push(
          new THREE.QuaternionKeyframeTrack(
            `${childBone.name}.quaternion`,
            times,
            childQuats
          )
        );
      });
    }

    if (tracks.length === 0) continue;

    const clipName = MODE_LABEL[mode];
    clips.push(new THREE.AnimationClip(clipName, duration, tracks));
    summaries.push({
      name: clipName,
      mode,
      duration,
      trackCount: tracks.length,
    });
  }

  return {
    root,
    armatureRoot,
    skeleton,
    skinnedMeshes,
    clips,
    summaries,
    dispose: () => {
      disposableGeos.forEach((g) => g.dispose());
      disposableMats.forEach((m) => m.dispose());
      skeleton.dispose();
    },
  };
}

/**
 * Exports the auto-weighted SkinnedMesh armature + all baked kinetic AnimationClips
 * as a binary glTF 2.0 (.glb) file ready for Blender, Unreal Engine 5, Unity, or Godot.
 */
export async function exportAnimatedSkinnedGLB(
  assembly: CompiledAssembly,
  filename: string,
  amplitude = 1.0
): Promise<{ boneCount: number; clipCount: number; byteLength: number }> {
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

    const blob = new Blob([buffer], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    return {
      boneCount: built.skeleton.bones.length,
      clipCount: built.clips.length,
      byteLength: buffer.byteLength,
    };
  } finally {
    built.dispose();
  }
}

export {
  buildHumanoidRigDefinition,
  computeHumanoidSkinWeights,
  type HumanoidBoneDef,
  type HumanoidRigDefinition,
} from './characterForge/humanoidRigAndPhysics';
export {
  buildHumanoidClipsWithClothAndHair,
  packValidatedCharacterGlb,
  retargetHumanoidClip,
  validateCharacterGlbBytes,
  type CompiledHumanoidClip,
  type GlbValidationSummary,
} from './characterForge/humanoidClipsAndGlb';
export {
  buildCharacterForgeGlb,
  ELVEN_QUEEN_SAMPLE_SPEC,
  installHeadlessCharacterForgeApi,
  validateCharacterForgeSpec,
} from './characterForge/characterForgeApi';

