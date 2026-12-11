import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export interface SanitizedGlbExportScene {
  root: THREE.Group;
  fallbackMaterialCount: number;
  clampedMaterialCount: number;
  clonedGeometryCount: number;
  dispose: () => void;
}

const FALLBACK_BASE_COLOR = 0xcbc2b7;
const FALLBACK_ROUGHNESS = 0.72;
const FALLBACK_METALNESS = 0.08;
const MIN_SAFE_SCALE = 1e-4;
const MIN_SAFE_DET = 1e-14;
const QUATERNION_EPSILON = 1e-12;
const NORMAL_EPSILON = 1e-12;
const SKIN_WEIGHT_SUM_TOLERANCE = 1e-4;

function sanitizeClampedUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function sanitizeLowerBounded(
  value: number,
  min: number,
  fallback: number
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, value);
}

function sanitizeScaleAxis(value: number): number {
  if (!Number.isFinite(value)) {
    return value === Number.NEGATIVE_INFINITY ? -1 : 1;
  }
  if (Math.abs(value) < MIN_SAFE_SCALE) {
    return value < 0 || Object.is(value, -0) ? -MIN_SAFE_SCALE : MIN_SAFE_SCALE;
  }
  return value;
}

interface GltfScalarRule {
  readonly key:
    | 'opacity'
    | 'roughness'
    | 'metalness'
    | 'clearcoat'
    | 'clearcoatRoughness'
    | 'transmission'
    | 'specularIntensity'
    | 'sheenRoughness'
    | 'ior'
    | 'emissiveIntensity';
  readonly min: number;
  readonly max: number;
  readonly fallback: number;
}

const GLTF_MATERIAL_SCALAR_RULES: readonly GltfScalarRule[] = [
  { key: 'opacity', min: 0, max: 1, fallback: 1 },
  { key: 'roughness', min: 0, max: 1, fallback: 1 },
  { key: 'metalness', min: 0, max: 1, fallback: 0 },
  { key: 'clearcoat', min: 0, max: 1, fallback: 0 },
  { key: 'clearcoatRoughness', min: 0, max: 1, fallback: 0 },
  { key: 'transmission', min: 0, max: 1, fallback: 0 },
  { key: 'specularIntensity', min: 0, max: 1, fallback: 1 },
  { key: 'sheenRoughness', min: 0, max: 1, fallback: 1 },
  { key: 'ior', min: 1, max: Number.POSITIVE_INFINITY, fallback: 1.5 },
  {
    key: 'emissiveIntensity',
    min: 0,
    max: Number.POSITIVE_INFINITY,
    fallback: 1,
  },
];

interface GltfColorRule {
  readonly key: 'color' | 'emissive' | 'sheenColor' | 'specularColor';
  readonly fallback: number;
}

const GLTF_MATERIAL_COLOR_RULES: readonly GltfColorRule[] = [
  { key: 'color', fallback: 1 },
  { key: 'emissive', fallback: 0 },
  { key: 'sheenColor', fallback: 0 },
  { key: 'specularColor', fallback: 1 },
];

/**
 * Ensures exported GLB filenames always carry a `.glb` suffix.
 */
export function normalizeGlbFilename(filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed) return 'scene.glb';
  return /\.glb$/i.test(trimmed) ? trimmed : `${trimmed}.glb`;
}

/**
 * GLTFExporter expects materials to expose a `THREE.Color` `.color` property
 * (and skips ShaderMaterial). Materials such as `MeshNormalMaterial` and
 * `MeshDepthMaterial` lack `.color` and throw a TypeError during export.
 */
function needsGltfFallbackMaterial(material: THREE.Material): boolean {
  if ((material as THREE.ShaderMaterial).isShaderMaterial) {
    return true;
  }
  const maybeColor = (material as { color?: unknown }).color;
  return !(maybeColor instanceof THREE.Color);
}

function createGltfFallbackMaterial(
  source: THREE.Material
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    name: source.name ? `${source.name}_gltf_fallback` : 'gltf_fallback',
    color: FALLBACK_BASE_COLOR,
    roughness: FALLBACK_ROUGHNESS,
    metalness: FALLBACK_METALNESS,
    transparent: source.transparent,
    opacity: sanitizeClampedUnit(source.opacity, 1),
    side: source.side,
  });
}

function createNullSlotFallbackMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    name: 'gltf_fallback_null_slot',
    color: FALLBACK_BASE_COLOR,
    roughness: FALLBACK_ROUGHNESS,
    metalness: FALLBACK_METALNESS,
  });
}

function needsGltfColorClamping(color: THREE.Color): boolean {
  return (
    !Number.isFinite(color.r) ||
    color.r < 0 ||
    color.r > 1 ||
    !Number.isFinite(color.g) ||
    color.g < 0 ||
    color.g > 1 ||
    !Number.isFinite(color.b) ||
    color.b < 0 ||
    color.b > 1
  );
}

function needsGltfScalarClamping(material: THREE.Material): boolean {
  const record = material as unknown as Record<string, unknown>;
  for (const rule of GLTF_MATERIAL_SCALAR_RULES) {
    const val = record[rule.key];
    if (typeof val !== 'number') continue;
    if (!Number.isFinite(val) || val < rule.min || val > rule.max) {
      return true;
    }
  }
  for (const rule of GLTF_MATERIAL_COLOR_RULES) {
    const val = record[rule.key];
    if (val instanceof THREE.Color && needsGltfColorClamping(val)) {
      return true;
    }
  }
  return false;
}

function createClampedMaterialClone(source: THREE.Material): THREE.Material {
  const cloned = source.clone();
  const record = cloned as unknown as Record<string, unknown>;
  for (const rule of GLTF_MATERIAL_SCALAR_RULES) {
    const val = record[rule.key];
    if (typeof val !== 'number') continue;
    if (rule.min === 0 && rule.max === 1) {
      record[rule.key] = sanitizeClampedUnit(val, rule.fallback);
    } else {
      record[rule.key] = sanitizeLowerBounded(val, rule.min, rule.fallback);
    }
  }
  for (const rule of GLTF_MATERIAL_COLOR_RULES) {
    const val = record[rule.key];
    if (val instanceof THREE.Color) {
      val.r = sanitizeClampedUnit(val.r, rule.fallback);
      val.g = sanitizeClampedUnit(val.g, rule.fallback);
      val.b = sanitizeClampedUnit(val.b, rule.fallback);
    }
  }
  return cloned;
}

function isObjectWithMaterial(
  obj: THREE.Object3D
): obj is THREE.Object3D & { material: THREE.Material | THREE.Material[] } {
  return 'material' in obj && (obj as { material?: unknown }).material != null;
}

function isObjectWithGeometry(
  obj: THREE.Object3D
): obj is THREE.Object3D & { geometry: THREE.BufferGeometry } {
  return (
    'geometry' in obj &&
    (obj as { geometry?: unknown }).geometry instanceof THREE.BufferGeometry
  );
}

function sanitizeQuaternion(q: THREE.Quaternion): boolean {
  if (
    !Number.isFinite(q.x) ||
    !Number.isFinite(q.y) ||
    !Number.isFinite(q.z) ||
    !Number.isFinite(q.w)
  ) {
    q.set(0, 0, 0, 1);
    return true;
  }
  const lenSq = q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w;
  if (!Number.isFinite(lenSq) || lenSq <= QUATERNION_EPSILON) {
    q.set(0, 0, 0, 1);
    return true;
  }
  if (Math.abs(lenSq - 1) > 1e-6) {
    q.normalize();
    return true;
  }
  return false;
}

function sanitizeNodeTransform(node: THREE.Object3D): void {
  let changed = false;

  const pos = node.position;
  if (!Number.isFinite(pos.x)) {
    pos.x = 0;
    changed = true;
  }
  if (!Number.isFinite(pos.y)) {
    pos.y = 0;
    changed = true;
  }
  if (!Number.isFinite(pos.z)) {
    pos.z = 0;
    changed = true;
  }

  if (sanitizeQuaternion(node.quaternion)) {
    changed = true;
  }

  const scale = node.scale;
  const sx = sanitizeScaleAxis(scale.x);
  const sy = sanitizeScaleAxis(scale.y);
  const sz = sanitizeScaleAxis(scale.z);
  if (
    sx !== scale.x ||
    sy !== scale.y ||
    sz !== scale.z ||
    !Number.isFinite(scale.x) ||
    !Number.isFinite(scale.y) ||
    !Number.isFinite(scale.z)
  ) {
    scale.set(sx, sy, sz);
    changed = true;
  }

  if (changed) {
    node.updateMatrix();
  }
}

const tmpInstanceMatrix = new THREE.Matrix4();
const tmpInstancePos = new THREE.Vector3();
const tmpInstanceQuat = new THREE.Quaternion();
const tmpInstanceScale = new THREE.Vector3();

function isInstanceMatrixInvalid(
  array: THREE.TypedArray,
  offset: number
): boolean {
  for (let j = 0; j < 16; j++) {
    if (!Number.isFinite(array[offset + j]!)) {
      return true;
    }
  }
  tmpInstanceMatrix.fromArray(array, offset);
  const det = tmpInstanceMatrix.determinant();
  if (!Number.isFinite(det) || Math.abs(det) <= MIN_SAFE_DET) {
    return true;
  }
  tmpInstanceMatrix.decompose(
    tmpInstancePos,
    tmpInstanceQuat,
    tmpInstanceScale
  );
  if (
    !Number.isFinite(tmpInstancePos.x) ||
    !Number.isFinite(tmpInstancePos.y) ||
    !Number.isFinite(tmpInstancePos.z) ||
    !Number.isFinite(tmpInstanceQuat.x) ||
    !Number.isFinite(tmpInstanceQuat.y) ||
    !Number.isFinite(tmpInstanceQuat.z) ||
    !Number.isFinite(tmpInstanceQuat.w) ||
    tmpInstanceQuat.lengthSq() <= QUATERNION_EPSILON ||
    !Number.isFinite(tmpInstanceScale.x) ||
    !Number.isFinite(tmpInstanceScale.y) ||
    !Number.isFinite(tmpInstanceScale.z) ||
    Math.abs(tmpInstanceScale.x) < MIN_SAFE_SCALE ||
    Math.abs(tmpInstanceScale.y) < MIN_SAFE_SCALE ||
    Math.abs(tmpInstanceScale.z) < MIN_SAFE_SCALE
  ) {
    return true;
  }
  return false;
}

function sanitizeInstancedMeshMatrices(node: THREE.InstancedMesh): void {
  const attr = node.instanceMatrix;
  if (!attr || node.count <= 0) return;

  const srcArray = attr.array;
  let needsRepair = false;
  for (let i = 0; i < node.count; i++) {
    if (isInstanceMatrixInvalid(srcArray, i * 16)) {
      needsRepair = true;
      break;
    }
  }
  if (!needsRepair) return;

  const clonedAttr = new THREE.InstancedBufferAttribute(
    new Float32Array(srcArray),
    attr.itemSize,
    attr.normalized,
    attr.meshPerAttribute
  );
  const dstArray = clonedAttr.array;

  for (let i = 0; i < node.count; i++) {
    const offset = i * 16;
    if (!isInstanceMatrixInvalid(dstArray, offset)) continue;

    let allFinite = true;
    for (let j = 0; j < 16; j++) {
      if (!Number.isFinite(dstArray[offset + j]!)) {
        allFinite = false;
        break;
      }
    }

    const rawTx = dstArray[offset + 12]!;
    const rawTy = dstArray[offset + 13]!;
    const rawTz = dstArray[offset + 14]!;

    if (allFinite) {
      tmpInstanceMatrix.fromArray(dstArray, offset);
      tmpInstanceMatrix.decompose(
        tmpInstancePos,
        tmpInstanceQuat,
        tmpInstanceScale
      );
      tmpInstancePos.set(
        Number.isFinite(tmpInstancePos.x) ? tmpInstancePos.x : 0,
        Number.isFinite(tmpInstancePos.y) ? tmpInstancePos.y : 0,
        Number.isFinite(tmpInstancePos.z) ? tmpInstancePos.z : 0
      );
      sanitizeQuaternion(tmpInstanceQuat);
      tmpInstanceScale.set(
        sanitizeScaleAxis(tmpInstanceScale.x),
        sanitizeScaleAxis(tmpInstanceScale.y),
        sanitizeScaleAxis(tmpInstanceScale.z)
      );
    } else {
      tmpInstancePos.set(
        Number.isFinite(rawTx) ? rawTx : 0,
        Number.isFinite(rawTy) ? rawTy : 0,
        Number.isFinite(rawTz) ? rawTz : 0
      );
      tmpInstanceQuat.set(0, 0, 0, 1);
      tmpInstanceScale.set(1, 1, 1);
    }

    tmpInstanceMatrix.compose(
      tmpInstancePos,
      tmpInstanceQuat,
      tmpInstanceScale
    );
    tmpInstanceMatrix.toArray(dstArray, offset);
  }

  clonedAttr.needsUpdate = true;
  node.instanceMatrix = clonedAttr;
}

type AnyBufferAttribute =
  | THREE.BufferAttribute
  | THREE.InterleavedBufferAttribute;

function hasNonFiniteComponent(attr: AnyBufferAttribute): boolean {
  const { count, itemSize } = attr;
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < itemSize; c++) {
      if (!Number.isFinite(attr.getComponent(i, c))) {
        return true;
      }
    }
  }
  return false;
}

function normalAttributeNeedsRepair(attr: AnyBufferAttribute): boolean {
  const { count, itemSize } = attr;
  if (itemSize < 3) return hasNonFiniteComponent(attr);
  for (let i = 0; i < count; i++) {
    const x = attr.getComponent(i, 0);
    const y = attr.getComponent(i, 1);
    const z = attr.getComponent(i, 2);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return true;
    }
    const lenSq = x * x + y * y + z * z;
    if (!Number.isFinite(lenSq) || lenSq <= NORMAL_EPSILON) {
      return true;
    }
  }
  return false;
}

function skinAttributesNeedRepair(
  skinIndex: AnyBufferAttribute | undefined,
  skinWeight: AnyBufferAttribute | undefined
): boolean {
  if (skinIndex && !skinWeight) {
    const { count, itemSize } = skinIndex;
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < itemSize; c++) {
        const v = skinIndex.getComponent(i, c);
        if (!Number.isFinite(v) || v < 0 || !Number.isInteger(v)) {
          return true;
        }
      }
    }
    return false;
  }

  if (skinWeight && !skinIndex) {
    const { count, itemSize } = skinWeight;
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let c = 0; c < itemSize; c++) {
        const w = skinWeight.getComponent(i, c);
        if (!Number.isFinite(w) || w < 0) return true;
        sum += w;
      }
      if (
        !skinWeight.normalized &&
        Math.abs(sum - 1) > SKIN_WEIGHT_SUM_TOLERANCE
      ) {
        return true;
      }
    }
    return false;
  }

  if (!skinIndex || !skinWeight) return false;

  const count = Math.min(skinIndex.count, skinWeight.count);
  const itemSize = Math.min(skinIndex.itemSize, skinWeight.itemSize);
  const idxs: number[] = new Array<number>(itemSize);
  const weights: number[] = new Array<number>(itemSize);

  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let c = 0; c < itemSize; c++) {
      const idx = skinIndex.getComponent(i, c);
      const w = skinWeight.getComponent(i, c);
      if (!Number.isFinite(idx) || idx < 0 || !Number.isInteger(idx)) {
        return true;
      }
      if (!Number.isFinite(w) || w < 0) {
        return true;
      }
      if (w === 0 && idx !== 0) {
        return true;
      }
      idxs[c] = idx;
      weights[c] = w;
      sum += w;
    }
    if (
      !skinWeight.normalized &&
      Math.abs(sum - 1) > SKIN_WEIGHT_SUM_TOLERANCE
    ) {
      return true;
    }
    for (let a = 0; a < itemSize; a++) {
      if (weights[a]! <= 0) continue;
      for (let b = a + 1; b < itemSize; b++) {
        if (weights[b]! > 0 && idxs[a] === idxs[b]) {
          return true;
        }
      }
    }
  }

  return false;
}

function geometryNeedsRepair(geometry: THREE.BufferGeometry): boolean {
  const pos = geometry.getAttribute('position');
  if (pos && hasNonFiniteComponent(pos)) return true;

  const normal = geometry.getAttribute('normal');
  if (normal && normalAttributeNeedsRepair(normal)) return true;

  const uv = geometry.getAttribute('uv');
  if (uv && hasNonFiniteComponent(uv)) return true;

  const skinIndex = geometry.getAttribute('skinIndex');
  const skinWeight = geometry.getAttribute('skinWeight');
  if (skinAttributesNeedRepair(skinIndex, skinWeight)) return true;

  return false;
}

function repairFloatAttributeInPlace(attr: AnyBufferAttribute): boolean {
  const { count, itemSize } = attr;
  let modified = false;
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < itemSize; c++) {
      if (!Number.isFinite(attr.getComponent(i, c))) {
        attr.setComponent(i, c, 0);
        modified = true;
      }
    }
  }
  if (modified) {
    attr.needsUpdate = true;
  }
  return modified;
}

function repairNormalAttributeInPlace(attr: AnyBufferAttribute): void {
  const { count, itemSize } = attr;
  if (itemSize < 3) {
    repairFloatAttributeInPlace(attr);
    return;
  }
  let modified = false;
  for (let i = 0; i < count; i++) {
    const rawX = attr.getComponent(i, 0);
    const rawY = attr.getComponent(i, 1);
    const rawZ = attr.getComponent(i, 2);
    const x = Number.isFinite(rawX) ? rawX : 0;
    const y = Number.isFinite(rawY) ? rawY : 0;
    const z = Number.isFinite(rawZ) ? rawZ : 0;
    const lenSq = x * x + y * y + z * z;
    if (!Number.isFinite(lenSq) || lenSq <= NORMAL_EPSILON) {
      attr.setComponent(i, 0, 0);
      attr.setComponent(i, 1, 1);
      attr.setComponent(i, 2, 0);
      modified = true;
    } else if (
      x !== rawX ||
      y !== rawY ||
      z !== rawZ ||
      Math.abs(lenSq - 1) > 1e-4
    ) {
      const invLen = 1 / Math.sqrt(lenSq);
      attr.setComponent(i, 0, x * invLen);
      attr.setComponent(i, 1, y * invLen);
      attr.setComponent(i, 2, z * invLen);
      modified = true;
    }
  }
  if (modified) {
    attr.needsUpdate = true;
  }
}

function repairSkinAttributesInPlace(
  skinIndex: AnyBufferAttribute | undefined,
  skinWeight: AnyBufferAttribute | undefined
): void {
  if (skinIndex && !skinWeight) {
    const { count, itemSize } = skinIndex;
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < itemSize; c++) {
        const v = skinIndex.getComponent(i, c);
        const safe = Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
        if (safe !== v) {
          skinIndex.setComponent(i, c, safe);
        }
      }
    }
    skinIndex.needsUpdate = true;
    return;
  }

  if (skinWeight && !skinIndex) {
    const { count, itemSize } = skinWeight;
    const weights: number[] = new Array<number>(itemSize);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (let c = 0; c < itemSize; c++) {
        const raw = skinWeight.getComponent(i, c);
        const w = Number.isFinite(raw) && raw > 0 ? raw : 0;
        weights[c] = w;
        sum += w;
      }
      if (!skinWeight.normalized) {
        if (sum > 0) {
          for (let c = 0; c < itemSize; c++) {
            skinWeight.setComponent(i, c, weights[c]! / sum);
          }
        } else {
          skinWeight.setComponent(i, 0, 1);
          for (let c = 1; c < itemSize; c++) {
            skinWeight.setComponent(i, c, 0);
          }
        }
      } else {
        for (let c = 0; c < itemSize; c++) {
          skinWeight.setComponent(i, c, weights[c]!);
        }
      }
    }
    skinWeight.needsUpdate = true;
    return;
  }

  if (!skinIndex || !skinWeight) return;

  const count = Math.min(skinIndex.count, skinWeight.count);
  const itemSize = Math.min(skinIndex.itemSize, skinWeight.itemSize);
  const idxs: number[] = new Array<number>(itemSize);
  const weights: number[] = new Array<number>(itemSize);

  for (let i = 0; i < count; i++) {
    let fallbackIdx = 0;
    for (let c = 0; c < itemSize; c++) {
      const rawIdx = skinIndex.getComponent(i, c);
      const rawW = skinWeight.getComponent(i, c);
      const safeIdx =
        Number.isFinite(rawIdx) && rawIdx >= 0 ? Math.floor(rawIdx) : 0;
      const safeW = Number.isFinite(rawW) && rawW > 0 ? rawW : 0;
      if (c === 0) fallbackIdx = safeIdx;
      idxs[c] = safeW > 0 ? safeIdx : 0;
      weights[c] = safeW;
    }

    // Deduplicate per-vertex skinIndex entries by merging weights
    for (let a = 0; a < itemSize; a++) {
      if (weights[a]! <= 0) {
        idxs[a] = 0;
        continue;
      }
      for (let b = a + 1; b < itemSize; b++) {
        if (weights[b]! > 0 && idxs[b] === idxs[a]) {
          weights[a] = weights[a]! + weights[b]!;
          weights[b] = 0;
          idxs[b] = 0;
        }
      }
    }

    if (!skinWeight.normalized) {
      let sum = 0;
      for (let c = 0; c < itemSize; c++) {
        sum += weights[c]!;
      }
      if (sum > 0) {
        for (let c = 0; c < itemSize; c++) {
          weights[c] = weights[c]! / sum;
        }
      } else {
        idxs[0] = fallbackIdx;
        weights[0] = 1;
        for (let c = 1; c < itemSize; c++) {
          idxs[c] = 0;
          weights[c] = 0;
        }
      }
    }

    for (let c = 0; c < itemSize; c++) {
      skinIndex.setComponent(i, c, idxs[c]!);
      skinWeight.setComponent(i, c, weights[c]!);
    }
  }

  skinIndex.needsUpdate = true;
  skinWeight.needsUpdate = true;
}

function createRepairedGeometryClone(
  source: THREE.BufferGeometry
): THREE.BufferGeometry {
  const cloned = source.clone();

  const pos = cloned.getAttribute('position');
  if (pos && repairFloatAttributeInPlace(pos)) {
    cloned.boundingBox = null;
    cloned.boundingSphere = null;
  }

  const normal = cloned.getAttribute('normal');
  if (normal && normalAttributeNeedsRepair(normal)) {
    repairNormalAttributeInPlace(normal);
  }

  const uv = cloned.getAttribute('uv');
  if (uv) {
    repairFloatAttributeInPlace(uv);
  }

  const skinIndex = cloned.getAttribute('skinIndex');
  const skinWeight = cloned.getAttribute('skinWeight');
  if (skinAttributesNeedRepair(skinIndex, skinWeight)) {
    repairSkinAttributesInPlace(skinIndex, skinWeight);
  }

  return cloned;
}

/**
 * Clones viewport groups via `SkeletonUtils.clone` (preserving SkinnedMesh
 * bone bindings without mutating live viewport nodes), substitutes glTF-safe
 * `MeshStandardMaterial` fallbacks for any non-glTF materials lacking `.color`
 * (such as `MeshNormalMaterial`, `MeshDepthMaterial`, and `ShaderMaterial`,
 * including `null`/`undefined` slots inside material arrays), clones + clamps
 * color-bearing materials whose glTF 2.0 scalar or RGB factors are non-finite
 * or out of range, sanitizes node transforms and `InstancedMesh` matrices, and
 * repairs degenerate `BufferGeometry` attributes on copy-on-write clones.
 *
 * `dispose()` cleans up ONLY the newly allocated fallback materials, clamped
 * material clones, and cloned geometries — it never disposes shared textures,
 * live viewport geometries, or live viewport materials.
 */
export function buildSanitizedGlbExportRoot(
  roots: readonly (THREE.Object3D | null | undefined)[]
): SanitizedGlbExportScene {
  const root = new THREE.Group();
  root.name = 'ViewportGlbExportRoot';

  const fallbackMaterials: THREE.MeshStandardMaterial[] = [];
  const clampedMaterials: THREE.Material[] = [];
  const clonedGeometries: THREE.BufferGeometry[] = [];
  const replacementBySource = new Map<THREE.Material, THREE.Material>();
  const clonedGeometryBySource = new Map<
    THREE.BufferGeometry,
    THREE.BufferGeometry
  >();
  const validGeometries = new Set<THREE.BufferGeometry>();
  let nullSlotFallback: THREE.MeshStandardMaterial | null = null;

  const getOrCreateFallback = (
    source: THREE.Material
  ): THREE.MeshStandardMaterial => {
    const existing = replacementBySource.get(source);
    if (existing) return existing as THREE.MeshStandardMaterial;
    const fallback = createGltfFallbackMaterial(source);
    replacementBySource.set(source, fallback);
    fallbackMaterials.push(fallback);
    return fallback;
  };

  const getOrCreateNullSlotFallback = (): THREE.MeshStandardMaterial => {
    if (!nullSlotFallback) {
      nullSlotFallback = createNullSlotFallbackMaterial();
      fallbackMaterials.push(nullSlotFallback);
    }
    return nullSlotFallback;
  };

  const getOrCreateClampedClone = (source: THREE.Material): THREE.Material => {
    const existing = replacementBySource.get(source);
    if (existing) return existing;
    const clamped = createClampedMaterialClone(source);
    replacementBySource.set(source, clamped);
    clampedMaterials.push(clamped);
    return clamped;
  };

  const sanitizeMaterial = (source: THREE.Material): THREE.Material => {
    if (needsGltfFallbackMaterial(source)) {
      return getOrCreateFallback(source);
    }
    if (needsGltfScalarClamping(source)) {
      return getOrCreateClampedClone(source);
    }
    return source;
  };

  const sanitizeGeometry = (
    source: THREE.BufferGeometry
  ): THREE.BufferGeometry => {
    const existing = clonedGeometryBySource.get(source);
    if (existing) return existing;
    if (validGeometries.has(source)) return source;
    if (!geometryNeedsRepair(source)) {
      validGeometries.add(source);
      return source;
    }
    const repaired = createRepairedGeometryClone(source);
    clonedGeometryBySource.set(source, repaired);
    clonedGeometries.push(repaired);
    return repaired;
  };

  for (const sourceRoot of roots) {
    if (!sourceRoot) continue;
    const cloned = SkeletonUtils.clone(sourceRoot);

    cloned.traverse((node) => {
      sanitizeNodeTransform(node);

      if ((node as THREE.InstancedMesh).isInstancedMesh) {
        sanitizeInstancedMeshMatrices(node as THREE.InstancedMesh);
      }

      if (isObjectWithGeometry(node)) {
        const sanitizedGeo = sanitizeGeometry(node.geometry);
        if (sanitizedGeo !== node.geometry) {
          node.geometry = sanitizedGeo;
        }
      }

      if (!isObjectWithMaterial(node)) return;
      const mat = node.material;
      if (Array.isArray(mat)) {
        let changed = false;
        const next = mat.map((entry) => {
          if (entry == null) {
            changed = true;
            return getOrCreateNullSlotFallback();
          }
          const sanitized = sanitizeMaterial(entry);
          if (sanitized !== entry) changed = true;
          return sanitized;
        });
        if (changed) {
          node.material = next;
        }
      } else {
        const sanitized = sanitizeMaterial(mat);
        if (sanitized !== mat) {
          node.material = sanitized;
        }
      }
    });

    root.add(cloned);
  }

  let disposed = false;

  return {
    root,
    fallbackMaterialCount: fallbackMaterials.length,
    clampedMaterialCount: clampedMaterials.length,
    clonedGeometryCount: clonedGeometries.length,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mat of fallbackMaterials) {
        mat.dispose();
      }
      for (const mat of clampedMaterials) {
        mat.dispose();
      }
      for (const geo of clonedGeometries) {
        geo.dispose();
      }
      fallbackMaterials.length = 0;
      clampedMaterials.length = 0;
      clonedGeometries.length = 0;
      nullSlotFallback = null;
      replacementBySource.clear();
      clonedGeometryBySource.clear();
      validGeometries.clear();
      root.clear();
    },
  };
}

/**
 * Exports one or more live Three.js viewport groups to a binary GLB buffer,
 * sanitizing rigged skeletons and non-glTF materials on a temporary clone and
 * disposing fallback materials in a `finally` block.
 */
export async function exportViewportGroupsToGlbBuffer(
  roots: readonly (THREE.Object3D | null | undefined)[]
): Promise<ArrayBuffer> {
  const built = buildSanitizedGlbExportRoot(roots);
  try {
    const exporter = new GLTFExporter();
    const result = await exporter.parseAsync(built.root, { binary: true });
    if (!(result instanceof ArrayBuffer)) {
      throw new Error('GLTFExporter did not return a binary ArrayBuffer.');
    }
    return result;
  } finally {
    built.dispose();
  }
}

/**
 * Exports live viewport groups to a binary `.glb` and triggers a browser
 * download, normalizing the `.glb` filename suffix if omitted.
 */
export async function downloadViewportGlb(
  roots: readonly (THREE.Object3D | null | undefined)[],
  filename: string
): Promise<void> {
  const buffer = await exportViewportGroupsToGlbBuffer(roots);
  const blob = new Blob([buffer], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = normalizeGlbFilename(filename);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
