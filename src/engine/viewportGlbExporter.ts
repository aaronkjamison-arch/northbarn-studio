import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export interface SanitizedGlbExportScene {
  root: THREE.Group;
  fallbackMaterialCount: number;
  clampedMaterialCount: number;
  dispose: () => void;
}

const FALLBACK_BASE_COLOR = 0xcbc2b7;
const FALLBACK_ROUGHNESS = 0.72;
const FALLBACK_METALNESS = 0.08;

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

function needsGltfScalarClamping(material: THREE.Material): boolean {
  const record = material as unknown as Record<string, unknown>;
  for (const rule of GLTF_MATERIAL_SCALAR_RULES) {
    const val = record[rule.key];
    if (typeof val !== 'number') continue;
    if (!Number.isFinite(val) || val < rule.min || val > rule.max) {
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
  return cloned;
}

function isObjectWithMaterial(
  obj: THREE.Object3D
): obj is THREE.Object3D & { material: THREE.Material | THREE.Material[] } {
  return 'material' in obj && (obj as { material?: unknown }).material != null;
}

/**
 * Clones viewport groups via `SkeletonUtils.clone` (preserving SkinnedMesh
 * bone bindings without mutating live viewport nodes), substitutes glTF-safe
 * `MeshStandardMaterial` fallbacks for any non-glTF materials lacking `.color`
 * (such as `MeshNormalMaterial`, `MeshDepthMaterial`, and `ShaderMaterial`,
 * including inside material arrays), and clones + clamps color-bearing
 * materials whose glTF 2.0 scalar factors are non-finite or out of range.
 *
 * `dispose()` cleans up ONLY the newly allocated fallback and cloned materials
 * — it never disposes cloned geometries, shared textures, or shared live
 * materials.
 */
export function buildSanitizedGlbExportRoot(
  roots: readonly (THREE.Object3D | null | undefined)[]
): SanitizedGlbExportScene {
  const root = new THREE.Group();
  root.name = 'ViewportGlbExportRoot';

  const fallbackMaterials: THREE.MeshStandardMaterial[] = [];
  const clampedMaterials: THREE.Material[] = [];
  const replacementBySource = new Map<THREE.Material, THREE.Material>();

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

  for (const sourceRoot of roots) {
    if (!sourceRoot) continue;
    const cloned = SkeletonUtils.clone(sourceRoot);

    cloned.traverse((node) => {
      if (!isObjectWithMaterial(node)) return;
      const mat = node.material;
      if (Array.isArray(mat)) {
        let changed = false;
        const next = mat.map((entry) => {
          if (entry == null) return entry;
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
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mat of fallbackMaterials) {
        mat.dispose();
      }
      for (const mat of clampedMaterials) {
        mat.dispose();
      }
      fallbackMaterials.length = 0;
      clampedMaterials.length = 0;
      replacementBySource.clear();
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
