import * as THREE from 'three';
import { SEED_ARCHETYPES } from '../engine/archetypes';
import {
  evaluatePartKineticTransform,
  type PartKineticMeta,
} from '../engine/kineticRig';
import {
  cloneNormalizedGlb,
  type ImportedGlbAsset,
} from '../engine/importedGlbStore';
import { compileSemanticGenome } from '../engine/meshCompiler';
import type { SemanticGenome } from '../engine/semanticGenome';
import {
  resolveActorArchetypeId,
  type BiomePalette,
  type LandmarkKind,
} from './worldGenome';
import type {
  CompiledActorInstance,
  FloraInstance,
  GroundedLandmark,
  RockInstance,
} from './terrainSolver';

const _dummy = new THREE.Object3D();
const _colorA = new THREE.Color();
const _colorB = new THREE.Color();
const _colorTmp = new THREE.Color();

export type UnresolvedWorldActorReason =
  | 'missing_custom_asset'
  | 'unknown_archetype';

export interface UnresolvedWorldActor {
  actorId: string;
  archetypeId: string;
  reason: UnresolvedWorldActorReason;
}

export interface LivingActorHandle {
  spec: CompiledActorInstance;
  rootGroup: THREE.Group;
  parts: Array<{
    pivotGroup: THREE.Group;
    rootPos: [number, number, number];
    meta: PartKineticMeta;
  }>;
  assemblyCenterZ: number;
}

/**
 * Builds a composite 5-10 part architectural landmark pivoted at bottom-center (y = 0)
 * with an embedded stone foundation skirt down to y = -2.2 so nothing ever floats on slopes.
 */
export function buildCompositeLandmark(
  lm: GroundedLandmark,
  biome: BiomePalette,
  bumpTex: THREE.Texture,
  isSoftwareGl: boolean
): THREE.Group {
  const group = new THREE.Group();
  group.name = `Landmark_${lm.id}`;
  group.position.set(lm.x, lm.y, lm.z);
  group.rotation.y = lm.rotationY;
  group.scale.setScalar(lm.scale);
  group.userData.landmarkId = lm.id;

  const stoneMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(biome.landmarkPrimary),
    roughness: 0.84,
    metalness: 0.06,
    bumpMap: bumpTex,
    bumpScale: 0.04,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(biome.landmarkAccent),
    roughness: 0.34,
    metalness: 0.78,
  });

  const darkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(biome.rockColor).multiplyScalar(0.7),
    roughness: 0.72,
    metalness: 0.25,
  });

  const glowMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(biome.landmarkAccent),
    emissive: new THREE.Color(biome.landmarkAccent),
    emissiveIntensity: 0.85,
    roughness: 0.2,
    metalness: 0.2,
  });

  const addPart = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = !isSoftwareGl;
    m.receiveShadow = !isSoftwareGl;
    m.userData.landmarkId = lm.id;
    group.add(m);
    return m;
  };

  const kind: LandmarkKind = lm.kind;

  if (kind === 'monolith_arch') {
    // Embedded stone plinths
    addPart(new THREE.BoxGeometry(2.6, 3.0, 2.6), darkMat, -3.4, -0.9, 0);
    addPart(new THREE.BoxGeometry(2.6, 3.0, 2.6), darkMat, 3.4, -0.9, 0);
    // Twin battered stone piers
    addPart(new THREE.CylinderGeometry(0.85, 1.25, 7.2, 6), stoneMat, -3.4, 3.6, 0);
    addPart(new THREE.CylinderGeometry(0.85, 1.25, 7.2, 6), stoneMat, 3.4, 3.6, 0);
    // Metallic capitals
    addPart(new THREE.BoxGeometry(2.1, 0.55, 2.1), trimMat, -3.4, 7.2, 0);
    addPart(new THREE.BoxGeometry(2.1, 0.55, 2.1), trimMat, 3.4, 7.2, 0);
    // Semicircular beveled vault arch
    addPart(new THREE.TorusGeometry(3.4, 0.72, 10, 24, Math.PI), stoneMat, 0, 7.2, 0);
    addPart(new THREE.TorusGeometry(3.4, 0.22, 8, 24, Math.PI), trimMat, 0, 7.2, 0.58);
    // Keystone finial + floating beacon prism
    addPart(new THREE.ConeGeometry(0.7, 2.4, 4), trimMat, 0, 11.4, 0);
    addPart(new THREE.OctahedronGeometry(0.55, 0), glowMat, 0, 8.1, 0);
  } else if (kind === 'citadel_spire') {
    addPart(new THREE.CylinderGeometry(2.6, 3.4, 3.4, 6), darkMat, 0, -0.6, 0);
    addPart(new THREE.CylinderGeometry(1.15, 2.1, 11.5, 6), stoneMat, 0, 5.8, 0);
    // 3 radial buttress fins
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      addPart(
        new THREE.BoxGeometry(0.55, 7.5, 2.4),
        darkMat,
        Math.sin(a) * 1.65,
        3.4,
        Math.cos(a) * 1.65,
        0,
        a,
        0
      );
    }
    // Metallic crown collar + glowing lantern + needle mast
    addPart(new THREE.TorusGeometry(1.55, 0.22, 8, 18), trimMat, 0, 10.6, 0, Math.PI / 2);
    addPart(new THREE.OctahedronGeometry(0.9, 0), glowMat, 0, 12.2, 0);
    addPart(new THREE.CylinderGeometry(0.08, 0.28, 4.4, 6), trimMat, 0, 14.5, 0);
  } else if (kind === 'observatory_dome') {
    addPart(new THREE.CylinderGeometry(4.4, 5.2, 3.2, 12), darkMat, 0, -0.7, 0);
    addPart(new THREE.CylinderGeometry(3.8, 4.1, 2.4, 16), stoneMat, 0, 1.8, 0);
    // Main hemisphere dome
    addPart(
      new THREE.SphereGeometry(3.6, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52),
      stoneMat,
      0,
      3.0,
      0
    );
    // Metallic equatorial collar & telescope hood
    addPart(new THREE.TorusGeometry(3.75, 0.22, 8, 28), trimMat, 0, 3.0, 0, Math.PI / 2);
    addPart(new THREE.BoxGeometry(1.2, 1.4, 4.6), trimMat, 0, 5.4, 0.6, -0.22, 0, 0);
    addPart(new THREE.CylinderGeometry(0.45, 0.55, 2.4, 12), glowMat, 0, 5.8, 2.1, Math.PI / 2 - 0.3);
    // Flanking relay mast
    addPart(new THREE.CylinderGeometry(0.14, 0.24, 6.5, 8), darkMat, 4.1, 3.2, -1.2);
    addPart(new THREE.SphereGeometry(0.32, 10, 8), glowMat, 4.1, 6.6, -1.2);
  } else if (kind === 'aqueduct_span') {
    // 4 stone piers across 16m span with vaulted arches + top conduit
    for (let i = 0; i < 4; i++) {
      const x = -7.5 + i * 5.0;
      addPart(new THREE.BoxGeometry(1.5, 8.8, 2.2), stoneMat, x, 2.2, 0);
      addPart(new THREE.BoxGeometry(1.9, 1.4, 2.6), darkMat, x, -1.4, 0);
      if (i < 3) {
        addPart(
          new THREE.TorusGeometry(2.0, 0.48, 8, 16, Math.PI),
          stoneMat,
          x + 2.5,
          4.4,
          0
        );
      }
    }
    addPart(new THREE.BoxGeometry(17.5, 1.15, 2.4), stoneMat, 0, 6.8, 0);
    addPart(new THREE.BoxGeometry(17.7, 0.28, 2.65), trimMat, 0, 7.45, 0);
    addPart(new THREE.BoxGeometry(16.5, 0.2, 1.1), glowMat, 0, 7.62, 0);
  } else if (kind === 'orbital_ring') {
    // Stepped stone foundation + angled cradle piers
    addPart(new THREE.CylinderGeometry(3.2, 4.2, 3.0, 8), darkMat, 0, -0.8, 0);
    addPart(new THREE.BoxGeometry(1.2, 4.5, 1.6), stoneMat, -3.5, 2.2, 0, 0, 0, -0.25);
    addPart(new THREE.BoxGeometry(1.2, 4.5, 1.6), stoneMat, 3.5, 2.2, 0, 0, 0, 0.25);
    // Outer monumental brushed-metal gyroscope ring
    addPart(new THREE.TorusGeometry(4.4, 0.36, 12, 34), stoneMat, 0, 6.4, 0, 0.22, 0.15, 0);
    addPart(new THREE.TorusGeometry(3.55, 0.2, 10, 32), trimMat, 0, 6.4, 0, -0.35, 0.4, 0);
    // Suspended core crystal
    addPart(new THREE.OctahedronGeometry(0.95, 0), glowMat, 0, 6.4, 0);
    addPart(new THREE.ConeGeometry(0.42, 2.2, 6), trimMat, 0, 1.9, 0);
  } else {
    // basalt_temple: 3-tier stepped ziggurat + colonnade + roof frieze + glowing sanctum
    addPart(new THREE.BoxGeometry(9.6, 3.0, 9.6), darkMat, 0, -0.8, 0);
    addPart(new THREE.BoxGeometry(7.8, 1.6, 7.8), stoneMat, 0, 1.5, 0);
    addPart(new THREE.BoxGeometry(6.0, 1.4, 6.0), stoneMat, 0, 3.0, 0);
    // 4 corner temple columns
    const offsets = [
      [-2.1, -2.1],
      [2.1, -2.1],
      [-2.1, 2.1],
      [2.1, 2.1],
    ];
    for (const [cx, cz] of offsets) {
      addPart(new THREE.CylinderGeometry(0.36, 0.44, 4.2, 8), stoneMat, cx, 5.7, cz);
    }
    // Overhanging cornice & golden crest
    addPart(new THREE.BoxGeometry(6.4, 0.8, 6.4), darkMat, 0, 8.1, 0);
    addPart(new THREE.BoxGeometry(5.2, 0.35, 5.2), trimMat, 0, 8.65, 0);
    addPart(new THREE.OctahedronGeometry(0.82, 0), glowMat, 0, 5.6, 0);
  }

  return group;
}

interface FloraMaterialTextureSet {
  barkAlbedo: THREE.Texture;
  barkBump: THREE.Texture;
  foliageAlbedo: THREE.Texture;
  foliageBump: THREE.Texture;
}

const _floraTextureCache = new Map<string, FloraMaterialTextureSet>();

function getProceduralFloraTextures(style: string): FloraMaterialTextureSet {
  const cached = _floraTextureCache.get(style);
  if (cached) return cached;

  const size = 256;
  const barkRgba = new Uint8Array(size * size * 4);
  const barkHeight = new Uint8Array(size * size * 4);
  const leafRgba = new Uint8Array(size * size * 4);
  const leafHeight = new Uint8Array(size * size * 4);

  const isAsh = style === 'ash_pine';
  const isPalm = style === 'palm';
  const barkBase: [number, number, number] = isAsh
    ? [72, 65, 61]
    : isPalm
      ? [118, 96, 74]
      : [104, 79, 59];

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const off = (y * size + x) * 4;

      // 1. Furrowed bark fissures + horizontal palm rings / lichen micro-flecks
      const furrow =
        isPalm
          ? 0.5 +
            0.34 * Math.sin(v * Math.PI * 34 + Math.sin(u * Math.PI * 6) * 0.6) +
            0.14 * Math.cos(u * Math.PI * 24)
          : 0.5 +
            0.36 *
              Math.sin(
                u * Math.PI * 28 + Math.sin(v * Math.PI * 8) * 1.45
              ) +
            0.14 * Math.cos(u * Math.PI * 62 - v * Math.PI * 12);
      const barkShade = Math.max(0.45, Math.min(1.22, 0.68 + furrow * 0.54));
      barkRgba[off] = Math.min(255, Math.round(barkBase[0] * barkShade));
      barkRgba[off + 1] = Math.min(255, Math.round(barkBase[1] * barkShade));
      barkRgba[off + 2] = Math.min(255, Math.round(barkBase[2] * barkShade));
      barkRgba[off + 3] = 255;

      const bh = Math.max(0, Math.min(255, Math.round(furrow * 255)));
      barkHeight[off] = bh;
      barkHeight[off + 1] = bh;
      barkHeight[off + 2] = bh;
      barkHeight[off + 3] = 255;

      // 2. Layered needle/leaf cluster albedo (neutral bright luminance modulated by per-instance setColorAt)
      const clusterA = Math.sin(u * Math.PI * 22 + Math.cos(v * Math.PI * 18) * 1.3);
      const clusterB = Math.cos(v * Math.PI * 26 - Math.sin(u * Math.PI * 20) * 1.2);
      const needleVein = Math.sin((u + v * 0.6) * Math.PI * 76) * 0.14;
      const leafRelief = Math.max(
        0,
        Math.min(1, 0.56 + clusterA * 0.22 + clusterB * 0.18 + needleVein)
      );
      // Keep neutral-bright (192..255) so MeshStandardMaterial instanceColor tints stay vibrant
      const lum = Math.max(182, Math.min(255, Math.round(186 + leafRelief * 69)));
      leafRgba[off] = lum;
      leafRgba[off + 1] = Math.min(255, lum + 3);
      leafRgba[off + 2] = Math.max(170, lum - 5);
      leafRgba[off + 3] = 255;

      const lh = Math.max(0, Math.min(255, Math.round(leafRelief * 255)));
      leafHeight[off] = lh;
      leafHeight[off + 1] = lh;
      leafHeight[off + 2] = lh;
      leafHeight[off + 3] = 255;
    }
  }

  const makeTex = (data: Uint8Array, isSrgb: boolean, repX: number, repY: number) => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repX, repY);
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  };

  const created: FloraMaterialTextureSet = {
    barkAlbedo: makeTex(barkRgba, true, 2, 4),
    barkBump: makeTex(barkHeight, false, 2, 4),
    foliageAlbedo: makeTex(leafRgba, true, 3, 3),
    foliageBump: makeTex(leafHeight, false, 3, 3),
  };
  _floraTextureCache.set(style, created);
  return created;
}

/**
 * Builds composite multi-part instanced flora (textured trees + low-scrub bush undergrowth)
 * so every tree, shrub, or crystal formation has rich layered silhouette, bark/foliage relief & per-instance tinting.
 */
export function buildInstancedFloraGroup(
  flora: FloraInstance[],
  biome: BiomePalette,
  isSoftwareGl: boolean
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'World_InstancedFlora';
  if (flora.length === 0) return group;

  const count = flora.length;
  _colorA.set(biome.floraPrimary);
  _colorB.set(biome.floraAccent);

  if (biome.floraStyle === 'crystal') {
    // Multi-shard faceted crystal clusters (main prism + secondary canted shard + base stone)
    const baseGeo = new THREE.DodecahedronGeometry(0.55, 0);
    const mainGeo = new THREE.CylinderGeometry(0.08, 0.36, 3.4, 6);
    mainGeo.translate(0, 1.7, 0);
    const sideGeo = new THREE.CylinderGeometry(0.05, 0.24, 2.2, 6);
    sideGeo.translate(0, 1.1, 0);

    const baseMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(biome.rockColor),
      roughness: 0.85,
      metalness: 0.1,
    });
    const crystalMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.18,
      metalness: 0.25,
      clearcoat: 0.9,
    });

    const baseInst = new THREE.InstancedMesh(baseGeo, baseMat, count);
    const mainInst = new THREE.InstancedMesh(mainGeo, crystalMat, count);
    const sideInst = new THREE.InstancedMesh(sideGeo, crystalMat, count);

    for (let i = 0; i < count; i++) {
      const f = flora[i];
      _colorTmp.copy(_colorA).lerp(_colorB, f.tintMix);

      _dummy.position.set(f.x, f.y + 0.15, f.z);
      _dummy.rotation.set(0, f.rotY, 0);
      _dummy.scale.setScalar(f.scale);
      _dummy.updateMatrix();
      baseInst.setMatrixAt(i, _dummy.matrix);

      _dummy.position.set(f.x, f.y, f.z);
      _dummy.rotation.set(f.tiltX * 2, f.rotY, f.tiltZ * 2);
      _dummy.scale.setScalar(f.scale);
      _dummy.updateMatrix();
      mainInst.setMatrixAt(i, _dummy.matrix);
      mainInst.setColorAt(i, _colorTmp);

      _dummy.position.set(
        f.x + Math.cos(f.rotY) * 0.32 * f.scale,
        f.y,
        f.z + Math.sin(f.rotY) * 0.32 * f.scale
      );
      _dummy.rotation.set(0.32, f.rotY + 1.1, -0.26);
      _dummy.scale.setScalar(f.scale * 0.85);
      _dummy.updateMatrix();
      sideInst.setMatrixAt(i, _dummy.matrix);
      sideInst.setColorAt(i, _colorTmp);
    }

    for (const inst of [baseInst, mainInst, sideInst]) {
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.castShadow = !isSoftwareGl;
      inst.receiveShadow = !isSoftwareGl;
      group.add(inst);
    }
    return group;
  }

  // Organic Tree & Bush Undergrowth Flora (pine, ash_pine, cypress, palm):
  // Furrowed bark albedo+bump + veined leaf/needle canopy albedo+bump + grounded 2-lobe scrub bushes
  const floraTex = getProceduralFloraTextures(biome.floraStyle);
  const isPalm = biome.floraStyle === 'palm';
  const isCypress = biome.floraStyle === 'cypress';

  const trunkGeo = new THREE.CylinderGeometry(
    isPalm ? 0.14 : 0.16,
    isPalm ? 0.28 : 0.32,
    isPalm ? 4.2 : 2.6,
    7
  );
  trunkGeo.translate(0, isPalm ? 2.1 : 1.3, 0);

  const lowerCanopyGeo = isPalm
    ? new THREE.ConeGeometry(2.1, 0.9, 8)
    : isCypress
      ? new THREE.ConeGeometry(0.95, 3.8, 8)
      : new THREE.ConeGeometry(1.55, 2.8, 8);
  lowerCanopyGeo.translate(0, isPalm ? 4.1 : isCypress ? 2.9 : 2.5, 0);

  const upperCanopyGeo = isPalm
    ? new THREE.DodecahedronGeometry(0.85, 1)
    : isCypress
      ? new THREE.ConeGeometry(0.65, 2.8, 8)
      : new THREE.ConeGeometry(1.05, 2.5, 8);
  upperCanopyGeo.translate(0, isPalm ? 4.55 : isCypress ? 4.8 : 4.15, 0);

  // Grounded multi-lobe undergrowth bush geometries pivoted flush at y = 0
  const bushPrimaryGeo = new THREE.IcosahedronGeometry(0.68, 1);
  bushPrimaryGeo.scale(1.18, 0.72, 1.08);
  bushPrimaryGeo.translate(0, 0.42, 0);

  const bushSecondaryGeo = new THREE.DodecahedronGeometry(0.46, 1);
  bushSecondaryGeo.scale(1.1, 0.68, 1.05);
  bushSecondaryGeo.translate(0.36, 0.29, 0.18);

  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: floraTex.barkAlbedo,
    bumpMap: floraTex.barkBump,
    bumpScale: 0.06,
    roughness: 0.92,
    metalness: 0.02,
  });

  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: floraTex.foliageAlbedo,
    bumpMap: floraTex.foliageBump,
    bumpScale: 0.05,
    roughness: 0.72,
    metalness: 0.03,
  });

  const bushMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: floraTex.foliageAlbedo,
    bumpMap: floraTex.foliageBump,
    bumpScale: 0.065,
    roughness: 0.64,
    metalness: 0.02,
  });

  const bushCount = Math.max(1, Math.ceil(count * 0.65));
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
  const lowerInst = new THREE.InstancedMesh(lowerCanopyGeo, canopyMat, count);
  const upperInst = new THREE.InstancedMesh(upperCanopyGeo, canopyMat, count);
  const bushMainInst = new THREE.InstancedMesh(bushPrimaryGeo, bushMat, bushCount);
  const bushSideInst = new THREE.InstancedMesh(bushSecondaryGeo, bushMat, bushCount);

  let bushIdx = 0;
  for (let i = 0; i < count; i++) {
    const f = flora[i];
    _dummy.position.set(f.x, f.y, f.z);
    _dummy.rotation.set(f.tiltX, f.rotY, f.tiltZ);
    _dummy.scale.setScalar(f.scale);
    _dummy.updateMatrix();

    trunkInst.setMatrixAt(i, _dummy.matrix);
    lowerInst.setMatrixAt(i, _dummy.matrix);

    _dummy.rotation.y = f.rotY + 0.55;
    _dummy.updateMatrix();
    upperInst.setMatrixAt(i, _dummy.matrix);

    _colorTmp.copy(_colorA).lerp(_colorB, f.tintMix);
    lowerInst.setColorAt(i, _colorTmp);
    _colorTmp.offsetHSL(0, 0, 0.05);
    upperInst.setColorAt(i, _colorTmp);

    // Populate natural undergrowth bush clusters around tree bases
    if (bushIdx < bushCount && (i % 3 !== 2 || bushIdx === bushCount - 1)) {
      const bushAngle = f.rotY + 1.85;
      const bushDist = (0.72 + (i % 3) * 0.22) * f.scale;
      _dummy.position.set(
        f.x + Math.cos(bushAngle) * bushDist,
        f.y - 0.05,
        f.z + Math.sin(bushAngle) * bushDist
      );
      _dummy.rotation.set(f.tiltX * 0.5, bushAngle, f.tiltZ * 0.5);
      _dummy.scale.setScalar(f.scale * (0.76 + (i % 4) * 0.09));
      _dummy.updateMatrix();

      bushMainInst.setMatrixAt(bushIdx, _dummy.matrix);
      bushSideInst.setMatrixAt(bushIdx, _dummy.matrix);

      _colorTmp.copy(_colorA).lerp(_colorB, 1 - f.tintMix * 0.7);
      _colorTmp.offsetHSL(0.015, 0.04, -0.03);
      bushMainInst.setColorAt(bushIdx, _colorTmp);
      _colorTmp.offsetHSL(-0.01, 0.03, 0.06);
      bushSideInst.setColorAt(bushIdx, _colorTmp);
      bushIdx++;
    }
  }
  bushMainInst.count = bushIdx;
  bushSideInst.count = bushIdx;

  for (const inst of [
    trunkInst,
    lowerInst,
    upperInst,
    bushMainInst,
    bushSideInst,
  ]) {
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.castShadow = !isSoftwareGl;
    inst.receiveShadow = !isSoftwareGl;
    group.add(inst);
  }

  return group;
}

/**
 * Builds instanced sculpted rock outcrops embedded flush into the terrain.
 */
export function buildInstancedRocks(
  rocks: RockInstance[],
  rockColor: string,
  bumpTex: THREE.Texture,
  isSoftwareGl: boolean
): THREE.InstancedMesh | null {
  if (rocks.length === 0) return null;
  const geo = new THREE.DodecahedronGeometry(1, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.06,
    bumpMap: bumpTex,
    bumpScale: 0.05,
  });

  const inst = new THREE.InstancedMesh(geo, mat, rocks.length);
  inst.name = 'World_InstancedRocks';
  _colorA.set(rockColor);

  for (let i = 0; i < rocks.length; i++) {
    const r = rocks[i];
    _dummy.position.set(r.x, r.y, r.z);
    _dummy.rotation.set(r.rotX, r.rotY, r.rotZ);
    _dummy.scale.set(r.scaleX, r.scaleY, r.scaleZ);
    _dummy.updateMatrix();
    inst.setMatrixAt(i, _dummy.matrix);

    _colorTmp.copy(_colorA).multiplyScalar(r.shade);
    inst.setColorAt(i, _colorTmp);
  }

  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();
  inst.castShadow = !isSoftwareGl;
  inst.receiveShadow = !isSoftwareGl;
  return inst;
}

/**
 * Compiles living zero-weight auto-rigged Loom3D creatures & spacecraft directly into the world!
 */
export function buildLivingWorldActors(
  actorSpecs: CompiledActorInstance[],
  isSoftwareGl: boolean,
  customActorGenome?: SemanticGenome | null,
  importedGlb?: ImportedGlbAsset | null,
  onUnresolvedActor?: (unresolved: UnresolvedWorldActor) => void
): LivingActorHandle[] {
  const compiledCache = new Map<string, ReturnType<typeof compileSemanticGenome>>();
  const handles: LivingActorHandle[] = [];

  for (const spec of actorSpecs) {
    // If the user uploaded a real Blender .GLB model, mount it on the staged hero actor!
    if (spec.archetypeId === 'custom_asset' && importedGlb) {
      const rootGroup = new THREE.Group();
      rootGroup.name = `WorldActor_GLB_${spec.id}`;
      const glbClone = cloneNormalizedGlb(importedGlb, 2.2 * spec.scale);
      rootGroup.add(glbClone);
      handles.push({
        spec,
        rootGroup,
        parts: [],
        assemblyCenterZ: 0,
      });
      continue;
    }

    let arch: SemanticGenome | null = null;
    let cacheKey: string;

    if (spec.archetypeId === 'custom_asset') {
      if (!customActorGenome) {
        const unresolved: UnresolvedWorldActor = {
          actorId: spec.id,
          archetypeId: spec.archetypeId,
          reason: 'missing_custom_asset',
        };
        console.warn(
          `[worldProps3D] Skipping world actor "${spec.id}": archetypeId "custom_asset" has neither importedGlb nor customActorGenome.`,
          unresolved
        );
        onUnresolvedActor?.(unresolved);
        continue;
      }
      arch = customActorGenome;
      cacheKey = `custom_${customActorGenome.id}`;
    } else {
      const resolvedArchetypeId = resolveActorArchetypeId(spec.archetypeId);
      const seedArch = resolvedArchetypeId
        ? SEED_ARCHETYPES.find((a) => a.id === resolvedArchetypeId) ?? null
        : null;
      if (!resolvedArchetypeId || !seedArch) {
        const unresolved: UnresolvedWorldActor = {
          actorId: spec.id,
          archetypeId: String(spec.archetypeId),
          reason: 'unknown_archetype',
        };
        console.warn(
          `[worldProps3D] Skipping world actor "${spec.id}": unknown archetypeId "${String(spec.archetypeId)}".`,
          unresolved
        );
        onUnresolvedActor?.(unresolved);
        continue;
      }
      arch = seedArch;
      cacheKey = resolvedArchetypeId;
    }

    let assembly = compiledCache.get(cacheKey);
    if (!assembly) {
      assembly = compileSemanticGenome(arch, undefined, 'hybrid');
      compiledCache.set(cacheKey, assembly);
    }

    const rootGroup = new THREE.Group();
    rootGroup.name = `WorldActor_${spec.id}`;
    rootGroup.scale.setScalar(spec.scale);

    const parts: LivingActorHandle['parts'] = [];

    assembly.parts.forEach((part, partIndex) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(part.normals, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(part.uvs, 2));
      geo.setIndex(new THREE.BufferAttribute(part.indices, 1));
      geo.computeBoundingSphere();

      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(part.material.color),
        roughness: part.material.roughness,
        metalness: part.material.metalness,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = !isSoftwareGl;
      mesh.position.set(-part.rootPos[0], -part.rootPos[1], -part.rootPos[2]);

      const pivotGroup = new THREE.Group();
      pivotGroup.position.set(part.rootPos[0], part.rootPos[1], part.rootPos[2]);
      pivotGroup.add(mesh);
      rootGroup.add(pivotGroup);

      parts.push({
        pivotGroup,
        rootPos: part.rootPos,
        meta: {
          partId: part.partId,
          instanceId: part.instanceId,
          role: part.role,
          isMirrored: part.isMirrored,
          rootPos: part.rootPos,
          centroid: part.centroid,
          partIndex,
        },
      });
    });

    handles.push({
      spec,
      rootGroup,
      parts,
      assemblyCenterZ: assembly.bounds.center[2],
    });
  }

  return handles;
}

/**
 * Updates a living world actor's patrol trajectory (hugging terrain for walkers, soaring for fliers)
 * and zero-weight anatomical limb/wing articulation in-place (zero GC).
 */
export function updateLivingActorFrame(
  handle: LivingActorHandle,
  worldTimeSec: number,
  sampleTerrainY: (x: number, z: number) => number,
  waterLevel: number
): void {
  const s = handle.spec;
  const theta = worldTimeSec * s.speed + s.phaseOffset;
  const x = s.centerX + Math.cos(theta) * s.patrolRadius;
  const z = s.centerZ + Math.sin(theta) * s.patrolRadius;

  // Tangent heading along circular patrol
  const dx = -Math.sin(theta);
  const dz = Math.cos(theta);
  const yaw = Math.atan2(dx, dz);

  const groundY = sampleTerrainY(x, z);
  const baseFloor = Math.max(groundY, waterLevel + 0.35);
  const y =
    s.altitudeOffset > 0.5
      ? baseFloor + s.altitudeOffset + Math.sin(theta * 2.5) * 1.4
      : baseFloor;

  handle.rootGroup.position.set(x, y, z);
  handle.rootGroup.rotation.set(0, yaw, 0);

  const kineticPhase = (worldTimeSec * 3.4 + s.phaseOffset) % (Math.PI * 2);
  for (const p of handle.parts) {
    const xf = evaluatePartKineticTransform(
      p.meta,
      s.motionMode,
      kineticPhase,
      1.0,
      handle.assemblyCenterZ
    );
    p.pivotGroup.position.set(
      p.rootPos[0] + xf.offset[0],
      p.rootPos[1] + xf.offset[1],
      p.rootPos[2] + xf.offset[2]
    );
    p.pivotGroup.rotation.set(xf.rotation[0], xf.rotation[1], xf.rotation[2]);
    p.pivotGroup.scale.set(xf.scale[0], xf.scale[1], xf.scale[2]);
  }
}
