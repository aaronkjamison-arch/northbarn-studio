import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export interface SanitizedGlbExportScene {
  root: THREE.Group;
  fallbackMaterialCount: number;
  dispose: () => void;
}

const FALLBACK_BASE_COLOR = 0xcbc2b7;
const FALLBACK_ROUGHNESS = 0.72;
const FALLBACK_METALNESS = 0.08;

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
    opacity: source.opacity,
    side: source.side,
  });
}

function isObjectWithMaterial(
  obj: THREE.Object3D
): obj is THREE.Object3D & { material: THREE.Material | THREE.Material[] } {
  return 'material' in obj && (obj as { material?: unknown }).material != null;
}

/**
 * Clones viewport groups via `SkeletonUtils.clone` (preserving SkinnedMesh
 * bone bindings without mutating live viewport nodes) and substitutes
 * glTF-safe `MeshStandardMaterial` fallbacks for any non-glTF materials
 * lacking `.color` (such as `MeshNormalMaterial` and `MeshDepthMaterial`,
 * including inside material arrays).
 *
 * `dispose()` cleans up ONLY the newly allocated fallback materials — it never
 * disposes cloned geometries or shared live materials.
 */
export function buildSanitizedGlbExportRoot(
  roots: readonly (THREE.Object3D | null | undefined)[]
): SanitizedGlbExportScene {
  const root = new THREE.Group();
  root.name = 'ViewportGlbExportRoot';

  const fallbackMaterials: THREE.MeshStandardMaterial[] = [];
  const replacementBySource = new Map<
    THREE.Material,
    THREE.MeshStandardMaterial
  >();

  const getOrCreateFallback = (
    source: THREE.Material
  ): THREE.MeshStandardMaterial => {
    const existing = replacementBySource.get(source);
    if (existing) return existing;
    const fallback = createGltfFallbackMaterial(source);
    replacementBySource.set(source, fallback);
    fallbackMaterials.push(fallback);
    return fallback;
  };

  for (const sourceRoot of roots) {
    if (!sourceRoot) continue;
    const cloned = SkeletonUtils.clone(sourceRoot);

    cloned.traverse((node) => {
      if (!isObjectWithMaterial(node)) return;
      const mat = node.material;
      if (Array.isArray(mat)) {
        if (mat.some((entry) => entry != null && needsGltfFallbackMaterial(entry))) {
          node.material = mat.map((entry) =>
            entry != null && needsGltfFallbackMaterial(entry)
              ? getOrCreateFallback(entry)
              : entry
          );
        }
      } else if (needsGltfFallbackMaterial(mat)) {
        node.material = getOrCreateFallback(mat);
      }
    });

    root.add(cloned);
  }

  let disposed = false;

  return {
    root,
    fallbackMaterialCount: fallbackMaterials.length,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mat of fallbackMaterials) {
        mat.dispose();
      }
      fallbackMaterials.length = 0;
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
