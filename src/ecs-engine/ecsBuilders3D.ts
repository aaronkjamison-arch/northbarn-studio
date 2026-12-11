import * as THREE from 'three';
import { compileSemanticGenome } from '../engine/meshCompiler';
import {
  cloneNormalizedGlb,
  type ImportedGlbAsset,
} from '../engine/importedGlbStore';
import {
  DEFAULT_LATENT_MODULATORS,
  type SemanticGenome,
} from '../engine/semanticGenome';
import type { EcsArchetype, EcsWorldConfig } from './ecsWire';

/**
 * Builds a procedural tileable stone/grid/sand CanvasTexture with proper SRGBColorSpace & anisotropy.
 */
function buildSurfaceCanvasTexture(
  baseHex: string,
  accentHex: string,
  style: 'dungeon' | 'canyon' | 'ground',
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 256, 256);

    if (style === 'dungeon') {
      // Beveled ashlar stone masonry slabs + subtle rune inlay lines
      ctx.strokeStyle = 'rgba(0,0,0,0.42)';
      ctx.lineWidth = 4;
      for (let y = 0; y <= 256; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(256, y);
        ctx.stroke();
      }
      for (let row = 0; row < 4; row++) {
        const offset = (row % 2) * 32;
        for (let x = offset; x <= 256; x += 64) {
          ctx.beginPath();
          ctx.moveTo(x, row * 64);
          ctx.lineTo(x, (row + 1) * 64);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(4, 4, 248, 248);
    } else if (style === 'canyon') {
      // Wind-rippled desert sandstone strata
      for (let i = 0; i < 18; i++) {
        const y = (i / 18) * 256;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.08)';
        ctx.fillRect(0, y, 256, 7);
      }
      ctx.fillStyle = accentHex;
      ctx.globalAlpha = 0.08;
      ctx.fillRect(118, 0, 20, 256);
      ctx.globalAlpha = 1;
    } else {
      // Subtle tactical terrain grid + organic micro-speckle
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 2;
      ctx.strokeRect(0, 0, 256, 256);
      ctx.beginPath();
      ctx.moveTo(128, 0);
      ctx.lineTo(128, 256);
      ctx.moveTo(0, 128);
      ctx.lineTo(256, 128);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(1, maxAnisotropy);
  return tex;
}

let cachedShadowTexture: THREE.CanvasTexture | null = null;
export function getRadialContactShadowTexture(): THREE.CanvasTexture {
  if (cachedShadowTexture) return cachedShadowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(0,0,0,0.55)');
    grad.addColorStop(0.65, 'rgba(0,0,0,0.22)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  cachedShadowTexture = new THREE.CanvasTexture(canvas);
  return cachedShadowTexture;
}

/**
 * Builds a compiled Sculpt SemanticGenome as a Three.js Group normalized to targetHeightM, facing +X.
 */
export function buildSculptHeroGroup(
  genome: SemanticGenome,
  targetHeightM: number
): THREE.Group {
  const compiled = compileSemanticGenome(
    genome,
    DEFAULT_LATENT_MODULATORS,
    'hybrid'
  );
  const inner = new THREE.Group();
  for (const part of compiled.parts) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(part.normals, 3));
    geo.setIndex(new THREE.BufferAttribute(part.indices, 1));
    const mat = new THREE.MeshStandardMaterial({
      color: part.material.color,
      roughness: part.material.roughness,
      metalness: part.material.metalness,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    inner.add(mesh);
  }

  // Sculpt assets face +Z; rotate -90deg around Y so forward aligns with ECS +X
  inner.rotation.y = -Math.PI / 2;
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 0.25);
  const scale = targetHeightM / maxDim;
  inner.scale.setScalar(scale);
  inner.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);

  const root = new THREE.Group();
  root.add(inner);
  return root;
}

export interface EcsFlashBinding {
  mesh: THREE.Mesh;
  normalMaterial: THREE.Material;
  flashMaterial: THREE.MeshStandardMaterial;
}

interface EcsArchetypePartDescriptor {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  flashMaterial?: THREE.MeshStandardMaterial;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  castShadow: boolean;
  receiveShadow: boolean;
  inRig?: boolean;
}

interface EcsArchetypeAssetEntry {
  key: string;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  flashMaterials: THREE.MeshStandardMaterial[];
  rigOffsetY: number | null;
  parts: EcsArchetypePartDescriptor[];
}

export interface EcsArchetypeAssetCache {
  readonly size: number;
  getOrCreate: (
    arch: EcsArchetype,
    spaceType: EcsWorldConfig['spaceType']
  ) => EcsArchetypeAssetEntry;
  clear: () => void;
  dispose: () => void;
}

export interface DisposeEcsObject3DOptions {
  disposeGeometries?: boolean;
  disposeMaterials?: boolean;
  disposeTextures?: boolean;
  skipTextures?: ReadonlySet<THREE.Texture>;
}

export function getEcsArchetypeCacheKey(
  arch: EcsArchetype,
  spaceType: EcsWorldConfig['spaceType']
): string {
  return `${arch.id}|${arch.silhouette}|${arch.primaryColor}|${arch.accentColor}|${arch.radius}|${arch.height}|${spaceType}`;
}

/**
 * Deduplicates and disposes geometries, materials, and non-singleton textures under an Object3D subtree.
 * Never disposes the module-level singleton `cachedShadowTexture` returned by `getRadialContactShadowTexture()`.
 */
export function disposeEcsObject3D(
  root: THREE.Object3D | null | undefined,
  options?: DisposeEcsObject3DOptions
): void {
  if (!root) return;

  const disposeGeometries = options?.disposeGeometries ?? true;
  const disposeMaterials = options?.disposeMaterials ?? true;
  const disposeTextures = options?.disposeTextures ?? true;
  const skipTextures = options?.skipTextures;

  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const instancedMeshes = new Set<THREE.InstancedMesh>();

  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      instancedMeshes.add(obj);
    }
    const renderable = obj as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (renderable.geometry instanceof THREE.BufferGeometry) {
      geometries.add(renderable.geometry);
    }
    const mat = renderable.material;
    if (Array.isArray(mat)) {
      for (const item of mat) {
        if (item instanceof THREE.Material) {
          materials.add(item);
        }
      }
    } else if (mat instanceof THREE.Material) {
      materials.add(mat);
    }
  });

  if (disposeTextures) {
    for (const mat of materials) {
      for (const value of Object.values(mat)) {
        if (
          value instanceof THREE.Texture &&
          value !== cachedShadowTexture &&
          !skipTextures?.has(value)
        ) {
          textures.add(value);
        }
      }
    }
  }

  for (const instanced of instancedMeshes) {
    instanced.dispose();
  }
  if (disposeGeometries) {
    for (const geo of geometries) {
      geo.dispose();
    }
  }
  if (disposeTextures) {
    for (const tex of textures) {
      tex.dispose();
    }
  }
  if (disposeMaterials) {
    for (const mat of materials) {
      mat.dispose();
    }
  }
}

function buildArchetypeAssetEntry(
  arch: EcsArchetype,
  spaceType: EcsWorldConfig['spaceType'],
  key: string
): EcsArchetypeAssetEntry {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const parts: EcsArchetypePartDescriptor[] = [];

  const trackGeometry = <T extends THREE.BufferGeometry>(geo: T): T => {
    geometries.push(geo);
    return geo;
  };
  const trackMaterial = <T extends THREE.Material>(mat: T): T => {
    materials.push(mat);
    return mat;
  };

  const hullMat = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: arch.primaryColor,
      roughness: 0.68,
      metalness: 0.28,
    })
  );
  const metalTrimMat = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.3,
      metalness: 0.82,
    })
  );
  const canopyOrGlowMat = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: arch.accentColor,
      emissive: arch.accentColor,
      emissiveIntensity: 0.48,
      roughness: 0.14,
      metalness: 0.15,
    })
  );

  // Cached flash-state variants so multiple entities of the same archetype flash independently
  const hullFlashMat = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: arch.primaryColor,
      emissive: 0xffffff,
      emissiveIntensity: 1.4,
      roughness: 0.68,
      metalness: 0.28,
    })
  );
  const canopyOrGlowFlashMat = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: arch.accentColor,
      emissive: 0xffffff,
      emissiveIntensity: 1.4,
      roughness: 0.14,
      metalness: 0.15,
    })
  );

  const flashMaterials: THREE.MeshStandardMaterial[] = [hullMat, canopyOrGlowMat];
  const flashVariantFor = (
    mat: THREE.Material
  ): THREE.MeshStandardMaterial | undefined => {
    if (mat === hullMat) return hullFlashMat;
    if (mat === canopyOrGlowMat) return canopyOrGlowFlashMat;
    return undefined;
  };

  const r = arch.radius;
  const h = arch.height;
  const castShadowDefault = arch.silhouette !== 'plasma_bolt';
  let rigOffsetY: number | null = null;

  const addPart = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    cfg?: {
      position?: [number, number, number];
      rotation?: [number, number, number];
      scale?: [number, number, number];
      castShadow?: boolean;
      receiveShadow?: boolean;
      inRig?: boolean;
    }
  ) => {
    parts.push({
      geometry,
      material,
      flashMaterial: flashVariantFor(material),
      position: cfg?.position,
      rotation: cfg?.rotation,
      scale: cfg?.scale,
      castShadow: cfg?.castShadow ?? castShadowDefault,
      receiveShadow: cfg?.receiveShadow ?? true,
      inRig: cfg?.inRig,
    });
  };

  switch (arch.silhouette) {
    case 'starfighter': {
      // 7-part Interceptor Starfighter facing +X
      rigOffsetY = spaceType === 'void_space' ? h * 0.45 : h * 0.55;

      // 1. Nose cone + fuselage spine
      addPart(
        trackGeometry(new THREE.ConeGeometry(r * 0.42, r * 2.5, 6)),
        hullMat,
        {
          position: [r * 0.25, 0, 0],
          rotation: [0, 0, -Math.PI / 2],
          inRig: true,
        }
      );

      // 2. Aft engine block
      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 0.95, h * 0.44, r * 0.78)),
        metalTrimMat,
        {
          position: [-r * 0.72, 0, 0],
          inRig: true,
        }
      );

      // 3. Glossy armored cockpit canopy
      addPart(
        trackGeometry(new THREE.CapsuleGeometry(r * 0.22, r * 0.52, 4, 10)),
        canopyOrGlowMat,
        {
          position: [r * 0.22, h * 0.24, 0],
          rotation: [0, 0, Math.PI / 2],
          inRig: true,
        }
      );

      // 4 & 5. Swept delta wings (left & right)
      const wingShape = new THREE.Shape();
      wingShape.moveTo(r * 0.45, 0);
      wingShape.lineTo(-r * 0.9, r * 1.32);
      wingShape.lineTo(-r * 1.12, r * 1.25);
      wingShape.lineTo(-r * 0.65, 0);
      wingShape.closePath();
      const wingGeo = trackGeometry(
        new THREE.ExtrudeGeometry(wingShape, {
          depth: 0.08,
          bevelEnabled: true,
          bevelSize: 0.03,
          bevelThickness: 0.03,
          bevelSegments: 1,
        })
      );
      wingGeo.rotateX(Math.PI / 2);

      addPart(wingGeo, hullMat, {
        position: [0, 0.04, 0],
        inRig: true,
      });
      addPart(wingGeo, hullMat, {
        position: [0, 0.04, 0],
        scale: [1, 1, -1],
        inRig: true,
      });

      // 6 & 7. Wingtip laser cannons + twin glowing thruster nozzles
      const cannonGeo = trackGeometry(
        new THREE.CylinderGeometry(0.055, 0.07, r * 0.95, 8)
      );
      const nozzleGeo = trackGeometry(
        new THREE.CylinderGeometry(r * 0.16, r * 0.21, r * 0.26, 10)
      );
      for (const side of [-1, 1]) {
        addPart(cannonGeo, metalTrimMat, {
          position: [-r * 0.42, 0, side * r * 1.22],
          rotation: [0, 0, Math.PI / 2],
          inRig: true,
        });
        addPart(nozzleGeo, canopyOrGlowMat, {
          position: [-r * 1.22, 0.02, side * r * 0.24],
          rotation: [0, 0, Math.PI / 2],
          inRig: true,
        });
      }
      break;
    }

    case 'platform_hero': {
      // 7-part Grounded Explorer Strider (bottom-center pivot y = 0)
      // 1 & 2. Twin boots
      const bootGeo = trackGeometry(
        new THREE.BoxGeometry(r * 0.56, h * 0.22, r * 0.36)
      );
      for (const side of [-1, 1]) {
        addPart(bootGeo, metalTrimMat, {
          position: [r * 0.05, h * 0.11, side * r * 0.32],
        });
      }
      // 3. Torso tunic
      addPart(
        trackGeometry(new THREE.CapsuleGeometry(r * 0.44, h * 0.34, 6, 12)),
        hullMat,
        {
          position: [0, h * 0.48, 0],
        }
      );

      // 4. Jetpack / Aether core on back (-X)
      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 0.38, h * 0.32, r * 0.58)),
        metalTrimMat,
        {
          position: [-r * 0.38, h * 0.52, 0],
        }
      );

      // 5. Head helmet
      addPart(
        trackGeometry(new THREE.SphereGeometry(r * 0.42, 14, 12)),
        hullMat,
        {
          position: [0, h * 0.84, 0],
        }
      );

      // 6. Glowing visor facing +X
      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 0.25, h * 0.12, r * 0.56)),
        canopyOrGlowMat,
        {
          position: [r * 0.32, h * 0.85, 0],
        }
      );

      // 7. Energy crest fin
      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 0.48, h * 0.14, r * 0.1)),
        canopyOrGlowMat,
        {
          position: [-r * 0.06, h * 1.04, 0],
        }
      );
      break;
    }

    case 'mech_walker': {
      // 7-part Twin-Stick Armored Mech Walker (grounded at y = 0)
      const footGeo = trackGeometry(
        new THREE.BoxGeometry(r * 0.72, h * 0.16, r * 0.44)
      );
      const legGeo = trackGeometry(
        new THREE.CylinderGeometry(r * 0.18, r * 0.22, h * 0.38, 8)
      );
      const gunGeo = trackGeometry(
        new THREE.CylinderGeometry(r * 0.12, r * 0.15, r * 1.15, 8)
      );
      for (const side of [-1, 1]) {
        addPart(footGeo, metalTrimMat, {
          position: [0, h * 0.08, side * r * 0.46],
        });
        addPart(legGeo, metalTrimMat, {
          position: [-r * 0.06, h * 0.32, side * r * 0.46],
        });
        // Twin shoulder autocannons facing +X
        addPart(gunGeo, metalTrimMat, {
          position: [r * 0.42, h * 0.74, side * r * 0.68],
          rotation: [0, 0, Math.PI / 2],
        });
      }

      // Armored chassis hull
      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 1.18, h * 0.44, r * 1.12)),
        hullMat,
        {
          position: [0, h * 0.68, 0],
        }
      );

      // Sensor slit visor facing +X
      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 0.18, h * 0.14, r * 0.76)),
        canopyOrGlowMat,
        {
          position: [r * 0.56, h * 0.72, 0],
        }
      );
      break;
    }

    case 'hover_racer': {
      // 6-part Twin-Prong Supersonic Canyon Hover-Skimmer facing +X
      const yBase = h * 0.35;
      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 1.75, h * 0.36, r * 0.82)),
        hullMat,
        {
          position: [-r * 0.15, yBase, 0],
        }
      );

      // Twin forward prongs
      const prongGeo = trackGeometry(
        new THREE.ConeGeometry(r * 0.22, r * 1.45, 5)
      );
      const turbineGeo = trackGeometry(
        new THREE.CylinderGeometry(r * 0.24, r * 0.28, r * 0.65, 10)
      );
      for (const side of [-1, 1]) {
        addPart(prongGeo, hullMat, {
          position: [r * 0.85, yBase - 0.02, side * r * 0.42],
          rotation: [0, 0, -Math.PI / 2],
        });
        addPart(turbineGeo, metalTrimMat, {
          position: [-r * 0.75, yBase + 0.06, side * r * 0.58],
          rotation: [0, 0, Math.PI / 2],
        });
      }

      addPart(
        trackGeometry(new THREE.CapsuleGeometry(r * 0.22, r * 0.55, 4, 10)),
        canopyOrGlowMat,
        {
          position: [-r * 0.05, yBase + h * 0.22, 0],
          rotation: [0, 0, Math.PI / 2],
        }
      );

      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 0.18, h * 0.22, r * 0.72)),
        canopyOrGlowMat,
        {
          position: [-r * 1.06, yBase, 0],
        }
      );
      break;
    }

    case 'drone_orbiter': {
      // 5-part Armored Combat Interceptor Drone
      const yMid = spaceType === 'void_space' ? h * 0.45 : h * 0.6;
      addPart(
        trackGeometry(new THREE.OctahedronGeometry(r * 0.58, 1)),
        hullMat,
        {
          position: [0, yMid, 0],
        }
      );

      addPart(
        trackGeometry(new THREE.TorusGeometry(r * 0.82, r * 0.1, 8, 20)),
        metalTrimMat,
        {
          position: [0, yMid, 0],
          rotation: [Math.PI / 2, 0, 0],
        }
      );

      addPart(
        trackGeometry(new THREE.SphereGeometry(r * 0.26, 10, 10)),
        canopyOrGlowMat,
        {
          position: [r * 0.45, yMid, 0],
        }
      );

      const finGeo = trackGeometry(
        new THREE.BoxGeometry(r * 0.55, h * 0.48, r * 0.12)
      );
      for (const side of [-1, 1]) {
        addPart(finGeo, hullMat, {
          position: [-r * 0.15, yMid, side * r * 0.88],
        });
      }
      break;
    }

    case 'turret_tower': {
      // 5-part Heavy Sniper Obelisk / Capital Beam Turret
      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 0.72, r * 0.95, h * 0.34, 8)
        ),
        metalTrimMat,
        {
          position: [0, h * 0.17, 0],
        }
      );

      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 0.46, r * 0.62, h * 0.46, 8)
        ),
        hullMat,
        {
          position: [0, h * 0.52, 0],
        }
      );

      addPart(
        trackGeometry(new THREE.BoxGeometry(r * 0.95, h * 0.28, r * 0.82)),
        hullMat,
        {
          position: [0, h * 0.84, 0],
        }
      );

      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 0.13, r * 0.17, r * 1.25, 10)
        ),
        metalTrimMat,
        {
          position: [r * 0.72, h * 0.84, 0],
          rotation: [0, 0, Math.PI / 2],
        }
      );

      addPart(
        trackGeometry(new THREE.OctahedronGeometry(r * 0.28, 0)),
        canopyOrGlowMat,
        {
          position: [0, h * 1.08, 0],
        }
      );
      break;
    }

    case 'asteroid_rock': {
      // 4-part Craggy Ferrite Asteroid Cluster with metallic ore veins
      addPart(
        trackGeometry(new THREE.DodecahedronGeometry(r * 0.92, 1)),
        hullMat,
        {
          position: [0, h * 0.45, 0],
          scale: [1.08, 0.86, 0.95],
        }
      );

      addPart(
        trackGeometry(new THREE.DodecahedronGeometry(r * 0.52, 0)),
        metalTrimMat,
        {
          position: [r * 0.48, h * 0.62, r * 0.32],
        }
      );

      addPart(
        trackGeometry(new THREE.DodecahedronGeometry(r * 0.44, 0)),
        hullMat,
        {
          position: [-r * 0.46, h * 0.28, -r * 0.36],
        }
      );

      addPart(
        trackGeometry(new THREE.OctahedronGeometry(r * 0.28, 0)),
        canopyOrGlowMat,
        {
          position: [r * 0.18, h * 0.96, -r * 0.18],
        }
      );
      break;
    }

    case 'floating_pad': {
      // 4-part Sky-Island Stone Platform (top surface flush at y = +h * 0.5 to match ecsSim padTop!)
      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 0.98, r * 0.92, h * 0.36, 10)
        ),
        hullMat,
        {
          position: [0, h * 0.32, 0], // top face at 0.32 + 0.18 = 0.50 * h!
        }
      );

      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 1.01, r * 0.99, h * 0.1, 10)
        ),
        canopyOrGlowMat,
        {
          position: [0, h * 0.24, 0],
        }
      );

      // Tapered rocky sky-island underside (no floating flat box!)
      addPart(
        trackGeometry(new THREE.ConeGeometry(r * 0.86, h * 1.55, 8)),
        metalTrimMat,
        {
          position: [0, -h * 0.62, 0],
          rotation: [Math.PI, 0, 0],
        }
      );

      addPart(
        trackGeometry(new THREE.ConeGeometry(r * 0.35, h * 0.95, 6)),
        hullMat,
        {
          position: [r * 0.32, -h * 0.85, -r * 0.22],
          rotation: [Math.PI, 0, 0],
        }
      );
      break;
    }

    case 'wall_pillar': {
      // 4-part Architectural Basalt / Sandstone Pillar (grounded at y = 0)
      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 0.96, r * 1.05, h * 0.16, 8)
        ),
        metalTrimMat,
        {
          position: [0, h * 0.08, 0],
        }
      );

      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 0.78, r * 0.86, h * 0.72, 8)
        ),
        hullMat,
        {
          position: [0, h * 0.52, 0],
        }
      );

      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 1.0, r * 0.82, h * 0.14, 8)
        ),
        metalTrimMat,
        {
          position: [0, h * 0.93, 0],
        }
      );

      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(r * 0.82, r * 0.82, h * 0.07, 8)
        ),
        canopyOrGlowMat,
        {
          position: [0, h * 0.56, 0],
        }
      );
      break;
    }

    case 'crystal_shard': {
      // 3-part Radiant Sun/Nanite Crystal Cluster
      addPart(
        trackGeometry(new THREE.OctahedronGeometry(r * 0.58, 0)),
        canopyOrGlowMat,
        {
          position: [0, h * 0.58, 0],
          scale: [0.85, 1.45, 0.85],
        }
      );

      addPart(
        trackGeometry(new THREE.TorusGeometry(r * 0.72, r * 0.06, 6, 18)),
        metalTrimMat,
        {
          position: [0, h * 0.58, 0],
          rotation: [Math.PI * 0.38, 0, 0],
        }
      );

      addPart(
        trackGeometry(new THREE.OctahedronGeometry(r * 0.3, 0)),
        hullMat,
        {
          position: [r * 0.34, h * 0.42, r * 0.2],
          scale: [0.7, 1.3, 0.7],
        }
      );
      break;
    }

    case 'warp_gate': {
      // 5-part Monumental Ascension / Horizon Warp Arch
      const archRadius = Math.max(r * 0.95, 1.8);
      addPart(
        trackGeometry(new THREE.TorusGeometry(archRadius, r * 0.16, 10, 28)),
        metalTrimMat,
        {
          position: [0, archRadius + 0.2, 0],
        }
      );

      addPart(
        trackGeometry(
          new THREE.TorusGeometry(archRadius * 0.82, r * 0.09, 8, 24)
        ),
        canopyOrGlowMat,
        {
          position: [0, archRadius + 0.2, 0],
        }
      );

      const pylonGeo = trackGeometry(
        new THREE.BoxGeometry(r * 0.44, archRadius * 1.15, r * 0.48)
      );
      for (const side of [-1, 1]) {
        addPart(pylonGeo, hullMat, {
          position: [0, archRadius * 0.55, side * archRadius * 0.96],
        });
      }

      addPart(
        trackGeometry(
          new THREE.CylinderGeometry(archRadius * 1.1, archRadius * 1.2, 0.24, 12)
        ),
        metalTrimMat,
        {
          position: [0, 0.12, 0],
        }
      );
      break;
    }

    case 'plasma_bolt': {
      // 3-part High-Contrast Plasma / Kinetic Lance facing +X
      addPart(
        trackGeometry(new THREE.CapsuleGeometry(r * 0.42, r * 1.65, 4, 8)),
        canopyOrGlowMat,
        {
          rotation: [0, 0, Math.PI / 2],
        }
      );

      addPart(
        trackGeometry(new THREE.TorusGeometry(r * 0.52, r * 0.09, 6, 12)),
        hullMat,
        {
          position: [-r * 0.35, 0, 0],
          rotation: [0, Math.PI / 2, 0],
        }
      );

      const tipMat = trackMaterial(
        new THREE.MeshBasicMaterial({ color: '#ffffff' })
      );
      addPart(trackGeometry(new THREE.SphereGeometry(r * 0.36, 8, 8)), tipMat, {
        position: [r * 0.85, 0, 0],
      });
      break;
    }
  }

  // Soft radial contact shadow disc for grounded surface actors
  if (
    spaceType !== 'void_space' &&
    spaceType !== 'sky_islands' &&
    arch.silhouette !== 'plasma_bolt'
  ) {
    const shadowGeo = trackGeometry(new THREE.CircleGeometry(r * 1.12, 16));
    const shadowMat = trackMaterial(
      new THREE.MeshBasicMaterial({
        map: getRadialContactShadowTexture(),
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
      })
    );
    addPart(shadowGeo, shadowMat, {
      position: [0, 0.02, 0],
      rotation: [-Math.PI / 2, 0, 0],
      castShadow: false,
      receiveShadow: false,
    });
  }

  return {
    key,
    geometries,
    materials,
    flashMaterials,
    rigOffsetY,
    parts,
  };
}

function instantiateArchetypeGroupFromEntry(
  arch: EcsArchetype,
  entry: EcsArchetypeAssetEntry
): {
  group: THREE.Group;
  flashMaterials: THREE.MeshStandardMaterial[];
  flashBindings: EcsFlashBinding[];
} {
  const group = new THREE.Group();
  group.name = `ECS_${arch.id}`;
  const flashBindings: EcsFlashBinding[] = [];

  let rig: THREE.Group | null = null;
  if (entry.rigOffsetY !== null) {
    rig = new THREE.Group();
    rig.position.y = entry.rigOffsetY;
    group.add(rig);
  }

  for (const part of entry.parts) {
    const mesh = new THREE.Mesh(part.geometry, part.material);
    if (part.position) {
      mesh.position.set(part.position[0], part.position[1], part.position[2]);
    }
    if (part.rotation) {
      mesh.rotation.set(part.rotation[0], part.rotation[1], part.rotation[2]);
    }
    if (part.scale) {
      mesh.scale.set(part.scale[0], part.scale[1], part.scale[2]);
    }
    mesh.castShadow = part.castShadow;
    mesh.receiveShadow = part.receiveShadow;

    if (part.flashMaterial) {
      flashBindings.push({
        mesh,
        normalMaterial: part.material,
        flashMaterial: part.flashMaterial,
      });
    }

    if (part.inRig && rig) {
      rig.add(mesh);
    } else {
      group.add(mesh);
    }
  }

  return {
    group,
    flashMaterials: entry.flashMaterials,
    flashBindings,
  };
}

/**
 * Creates a viewport-scoped cache of shared ECS archetype geometries, normal materials,
 * and flash-state materials so repeated entity spawns reuse GPU resources cleanly.
 */
export function createEcsArchetypeAssetCache(): EcsArchetypeAssetCache {
  const entries = new Map<string, EcsArchetypeAssetEntry>();

  const clear = () => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    for (const entry of entries.values()) {
      for (const geo of entry.geometries) geometries.add(geo);
      for (const mat of entry.materials) materials.add(mat);
    }
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    entries.clear();
  };

  return {
    get size() {
      return entries.size;
    },
    getOrCreate(arch, spaceType) {
      const key = getEcsArchetypeCacheKey(arch, spaceType);
      let entry = entries.get(key);
      if (!entry) {
        entry = buildArchetypeAssetEntry(arch, spaceType, key);
        entries.set(key, entry);
      }
      return entry;
    },
    clear,
    dispose: clear,
  };
}

/**
 * Builds composite 4–9 part procedural 3D meshes (`THREE.Group`) for every ECS silhouette.
 * Local +X is forward, +Y is up (pivot grounded at y = 0 for surface actors, centered for airborne space craft),
 * and adjacent materials vary in roughness by >= 0.28 for crisp specular reads under RoomEnvironment.
 */
export function buildEcsArchetypeGroup(
  arch: EcsArchetype,
  spaceType: EcsWorldConfig['spaceType'],
  options?: {
    customSculpt?: SemanticGenome | null;
    importedGlb?: ImportedGlbAsset | null;
    mountCustomOnPlayer?: boolean;
    assetCache?: EcsArchetypeAssetCache | null;
  },
  assetCache?: EcsArchetypeAssetCache | null
): {
  group: THREE.Group;
  flashMaterials: THREE.MeshStandardMaterial[];
  flashBindings: EcsFlashBinding[];
  ownedDisposable: boolean;
} {
  if (arch.team === 'player' && options?.mountCustomOnPlayer) {
    const group = new THREE.Group();
    group.name = `ECS_${arch.id}`;
    const targetSpan = Math.max(arch.height, arch.radius * 1.9, 1.8);
    if (options.importedGlb) {
      const glbGroup = cloneNormalizedGlb(options.importedGlb, targetSpan);
      glbGroup.rotation.y = Math.PI / 2;
      group.add(glbGroup);
      return {
        group,
        flashMaterials: [],
        flashBindings: [],
        ownedDisposable: false,
      };
    }
    if (options.customSculpt) {
      const sculptGroup = buildSculptHeroGroup(options.customSculpt, targetSpan);
      group.add(sculptGroup);
      return {
        group,
        flashMaterials: [],
        flashBindings: [],
        ownedDisposable: true,
      };
    }
  }

  const cache = assetCache ?? options?.assetCache ?? null;
  if (cache) {
    const entry = cache.getOrCreate(arch, spaceType);
    const built = instantiateArchetypeGroupFromEntry(arch, entry);
    return {
      ...built,
      ownedDisposable: false,
    };
  }

  const key = getEcsArchetypeCacheKey(arch, spaceType);
  const entry = buildArchetypeAssetEntry(arch, spaceType, key);
  const built = instantiateArchetypeGroupFromEntry(arch, entry);
  return {
    ...built,
    ownedDisposable: true,
  };
}

/**
 * Builds genre-matched 3D environment backdrop per EcsSpaceType:
 * - void_space: 3D instanced starfield + tactical sector rings
 * - sky_islands: drifting cloud sea + distant skyline spires (open sky, never boxed in walls!)
 * - dungeon_grid: ashlar stone masonry floor + perimeter obsidian colonnade walls
 * - canyon_corridor: desert strata floor + terraced sandstone canyon cliffs fading into horizon fog
 * - ground_plane: expansive open terrain fading into horizon fog with natural perimeter rock outcrops
 */
export function buildEcsEnvironmentGroup(
  world: EcsWorldConfig,
  maxAnisotropy: number
): THREE.Group {
  const env = new THREE.Group();
  env.name = 'ECS_WorldBackdrop';

  if (world.spaceType === 'void_space') {
    // Instanced 3D Starfield (260 stars across sector)
    const starGeo = new THREE.OctahedronGeometry(0.32, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: '#f8fafc' });
    const stars = new THREE.InstancedMesh(starGeo, starMat, 260);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < 260; i++) {
      const theta = i * 2.39996;
      const phi = Math.acos(1 - (2 * ((i * 37) % 260)) / 260);
      const dist = 95 + (i % 7) * 18;
      dummy.position.set(
        Math.sin(phi) * Math.cos(theta) * dist,
        Math.cos(phi) * dist * 0.65,
        Math.sin(phi) * Math.sin(theta) * dist
      );
      dummy.scale.setScalar(0.55 + (i % 5) * 0.28);
      dummy.updateMatrix();
      stars.setMatrixAt(i, dummy.matrix);
      color.set(
        i % 5 === 0 ? world.accentColor : i % 3 === 0 ? '#bae6fd' : '#f8fafc'
      );
      stars.setColorAt(i, color);
    }
    stars.instanceMatrix.needsUpdate = true;
    if (stars.instanceColor) stars.instanceColor.needsUpdate = true;
    stars.computeBoundingSphere();
    env.add(stars);

    // Subtle sector reference rings so 6DoF motion reads clearly
    for (const ringR of [28, 56]) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(ringR - 0.14, ringR + 0.14, 64),
        new THREE.MeshBasicMaterial({
          color: world.accentColor,
          transparent: true,
          opacity: 0.16,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -6;
      env.add(ring);
    }
    return env;
  }

  if (world.spaceType === 'sky_islands') {
    // Low drifting cloud deck far below the floating islands + distant monolith spires
    const cloudMat = new THREE.MeshStandardMaterial({
      color: world.groundColor,
      roughness: 0.92,
      metalness: 0.05,
    });
    const cloudGeo = new THREE.DodecahedronGeometry(7, 1);
    const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, 36);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 36; i++) {
      const ang = (i / 36) * Math.PI * 2;
      const rad = 18 + (i % 6) * 14;
      dummy.position.set(
        Math.cos(ang) * rad,
        -13 - (i % 4) * 2.5,
        Math.sin(ang) * rad
      );
      dummy.scale.set(1.6 + (i % 3) * 0.4, 0.36, 1.4);
      dummy.rotation.y = ang;
      dummy.updateMatrix();
      clouds.setMatrixAt(i, dummy.matrix);
    }
    clouds.instanceMatrix.needsUpdate = true;
    clouds.computeBoundingSphere();
    env.add(clouds);
    return env;
  }

  if (world.spaceType === 'dungeon_grid') {
    const tex = buildSurfaceCanvasTexture(
      world.groundColor,
      world.accentColor,
      'dungeon',
      maxAnisotropy
    );
    const w = world.boundX * 2 + 8;
    const d = world.boundZ * 2 + 8;
    tex.repeat.set(Math.round(w / 6), Math.round(d / 6));

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: tex,
        roughness: 0.78,
        metalness: 0.16,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    env.add(floor);

    // Indoor obsidian dungeon perimeter walls + corner braziers
    const wallMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.72,
      metalness: 0.25,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: world.accentColor,
      emissive: world.accentColor,
      emissiveIntensity: 0.35,
      roughness: 0.25,
      metalness: 0.4,
    });
    const wallH = 4.2;
    const bx = world.boundX + 2.2;
    const bz = world.boundZ + 2.2;

    for (const s of [-1, 1]) {
      const northSouth = new THREE.Mesh(
        new THREE.BoxGeometry(bx * 2, wallH, 1.6),
        wallMat
      );
      northSouth.position.set(0, wallH * 0.5, s * bz);
      env.add(northSouth);

      const eastWest = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, wallH, bz * 2),
        wallMat
      );
      eastWest.position.set(s * bx, wallH * 0.5, 0);
      env.add(eastWest);

      const trimNS = new THREE.Mesh(
        new THREE.BoxGeometry(bx * 1.92, 0.16, 1.72),
        trimMat
      );
      trimNS.position.set(0, 1.4, s * bz);
      env.add(trimNS);
    }
    return env;
  }

  if (world.spaceType === 'canyon_corridor') {
    const tex = buildSurfaceCanvasTexture(
      world.groundColor,
      world.accentColor,
      'canyon',
      maxAnisotropy
    );
    tex.repeat.set(8, 32);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(world.boundX * 5, world.boundZ * 3),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: tex,
        roughness: 0.86,
        metalness: 0.08,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    env.add(floor);

    // Terraced sandstone canyon cliffs along ±boundX (natural rock formations, not indoor boxes)
    const cliffMat = new THREE.MeshStandardMaterial({
      color: world.groundColor,
      roughness: 0.88,
      metalness: 0.06,
    });
    const cliffGeo = new THREE.ConeGeometry(8.5, 22, 6);
    const cliffs = new THREE.InstancedMesh(cliffGeo, cliffMat, 36);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 36; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2);
      const z = world.boundZ - row * ((world.boundZ * 2.2) / 18);
      dummy.position.set(
        side * (world.boundX + 6.5 + (row % 3) * 2.2),
        8 + (row % 4) * 2.2,
        z
      );
      dummy.rotation.y = row * 0.9;
      dummy.scale.set(1.2, 0.9 + (row % 3) * 0.25, 1.35);
      dummy.updateMatrix();
      cliffs.setMatrixAt(i, dummy.matrix);
    }
    cliffs.instanceMatrix.needsUpdate = true;
    cliffs.computeBoundingSphere();
    env.add(cliffs);
    return env;
  }

  // ground_plane: expansive outdoor terrain extending past playable zone + natural perimeter boulders
  const tex = buildSurfaceCanvasTexture(
    world.groundColor,
    world.accentColor,
    'ground',
    maxAnisotropy
  );
  tex.repeat.set(28, 28);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(world.boundX * 5, world.boundZ * 5),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      roughness: 0.84,
      metalness: 0.1,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  env.add(floor);

  const rockMat = new THREE.MeshStandardMaterial({
    color: '#475569',
    roughness: 0.86,
    metalness: 0.12,
  });
  const rockGeo = new THREE.DodecahedronGeometry(4.2, 0);
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, 28);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 28; i++) {
    const ang = (i / 28) * Math.PI * 2;
    const rx = (world.boundX + 8) * Math.cos(ang);
    const rz = (world.boundZ + 8) * Math.sin(ang);
    dummy.position.set(rx, 1.8, rz);
    dummy.rotation.set(i * 0.4, ang, 0);
    dummy.scale.set(1.1 + (i % 3) * 0.35, 0.8 + (i % 2) * 0.4, 1.2);
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
  }
  rocks.instanceMatrix.needsUpdate = true;
  rocks.computeBoundingSphere();
  env.add(rocks);

  return env;
}
