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
  }
): { group: THREE.Group; flashMaterials: THREE.MeshStandardMaterial[] } {
  const group = new THREE.Group();
  group.name = `ECS_${arch.id}`;
  const flashMaterials: THREE.MeshStandardMaterial[] = [];

  if (arch.team === 'player' && options?.mountCustomOnPlayer) {
    const targetSpan = Math.max(arch.height, arch.radius * 1.9, 1.8);
    if (options.importedGlb) {
      const glbGroup = cloneNormalizedGlb(options.importedGlb, targetSpan);
      glbGroup.rotation.y = Math.PI / 2;
      group.add(glbGroup);
      return { group, flashMaterials };
    }
    if (options.customSculpt) {
      const sculptGroup = buildSculptHeroGroup(options.customSculpt, targetSpan);
      group.add(sculptGroup);
      return { group, flashMaterials };
    }
  }

  const hullMat = new THREE.MeshStandardMaterial({
    color: arch.primaryColor,
    roughness: 0.68,
    metalness: 0.28,
  });
  const metalTrimMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.3,
    metalness: 0.82,
  });
  const canopyOrGlowMat = new THREE.MeshStandardMaterial({
    color: arch.accentColor,
    emissive: arch.accentColor,
    emissiveIntensity: 0.48,
    roughness: 0.14,
    metalness: 0.15,
  });
  flashMaterials.push(hullMat, canopyOrGlowMat);

  const r = arch.radius;
  const h = arch.height;

  switch (arch.silhouette) {
    case 'starfighter': {
      // 7-part Interceptor Starfighter facing +X
      const centerY = spaceType === 'void_space' ? h * 0.45 : h * 0.55;
      const rig = new THREE.Group();
      rig.position.y = centerY;

      // 1. Nose cone + fuselage spine
      const fuselage = new THREE.Mesh(
        new THREE.ConeGeometry(r * 0.42, r * 2.5, 6),
        hullMat
      );
      fuselage.rotation.z = -Math.PI / 2;
      fuselage.position.x = r * 0.25;
      rig.add(fuselage);

      // 2. Aft engine block
      const aft = new THREE.Mesh(
        new THREE.BoxGeometry(r * 0.95, h * 0.44, r * 0.78),
        metalTrimMat
      );
      aft.position.x = -r * 0.72;
      rig.add(aft);

      // 3. Glossy armored cockpit canopy
      const canopy = new THREE.Mesh(
        new THREE.CapsuleGeometry(r * 0.22, r * 0.52, 4, 10),
        canopyOrGlowMat
      );
      canopy.rotation.z = Math.PI / 2;
      canopy.position.set(r * 0.22, h * 0.24, 0);
      rig.add(canopy);

      // 4 & 5. Swept delta wings (left & right)
      const wingShape = new THREE.Shape();
      wingShape.moveTo(r * 0.45, 0);
      wingShape.lineTo(-r * 0.9, r * 1.32);
      wingShape.lineTo(-r * 1.12, r * 1.25);
      wingShape.lineTo(-r * 0.65, 0);
      wingShape.closePath();
      const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
        depth: 0.08,
        bevelEnabled: true,
        bevelSize: 0.03,
        bevelThickness: 0.03,
        bevelSegments: 1,
      });
      wingGeo.rotateX(Math.PI / 2);

      const rightWing = new THREE.Mesh(wingGeo, hullMat);
      rightWing.position.y = 0.04;
      rig.add(rightWing);

      const leftWing = new THREE.Mesh(wingGeo, hullMat);
      leftWing.scale.z = -1;
      leftWing.position.y = 0.04;
      rig.add(leftWing);

      // 6 & 7. Wingtip laser cannons + twin glowing thruster nozzles
      for (const side of [-1, 1]) {
        const cannon = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.07, r * 0.95, 8),
          metalTrimMat
        );
        cannon.rotation.z = Math.PI / 2;
        cannon.position.set(-r * 0.42, 0, side * r * 1.22);
        rig.add(cannon);

        const nozzle = new THREE.Mesh(
          new THREE.CylinderGeometry(r * 0.16, r * 0.21, r * 0.26, 10),
          canopyOrGlowMat
        );
        nozzle.rotation.z = Math.PI / 2;
        nozzle.position.set(-r * 1.22, 0.02, side * r * 0.24);
        rig.add(nozzle);
      }

      group.add(rig);
      break;
    }

    case 'platform_hero': {
      // 7-part Grounded Explorer Strider (bottom-center pivot y = 0)
      // 1 & 2. Twin boots
      for (const side of [-1, 1]) {
        const boot = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.56, h * 0.22, r * 0.36),
          metalTrimMat
        );
        boot.position.set(r * 0.05, h * 0.11, side * r * 0.32);
        group.add(boot);
      }
      // 3. Torso tunic
      const torso = new THREE.Mesh(
        new THREE.CapsuleGeometry(r * 0.44, h * 0.34, 6, 12),
        hullMat
      );
      torso.position.y = h * 0.48;
      group.add(torso);

      // 4. Jetpack / Aether core on back (-X)
      const pack = new THREE.Mesh(
        new THREE.BoxGeometry(r * 0.38, h * 0.32, r * 0.58),
        metalTrimMat
      );
      pack.position.set(-r * 0.38, h * 0.52, 0);
      group.add(pack);

      // 5. Head helmet
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(r * 0.42, 14, 12),
        hullMat
      );
      head.position.y = h * 0.84;
      group.add(head);

      // 6. Glowing visor facing +X
      const visor = new THREE.Mesh(
        new THREE.BoxGeometry(r * 0.25, h * 0.12, r * 0.56),
        canopyOrGlowMat
      );
      visor.position.set(r * 0.32, h * 0.85, 0);
      group.add(visor);

      // 7. Energy crest fin
      const crest = new THREE.Mesh(
        new THREE.BoxGeometry(r * 0.48, h * 0.14, r * 0.1),
        canopyOrGlowMat
      );
      crest.position.set(-r * 0.06, h * 1.04, 0);
      group.add(crest);
      break;
    }

    case 'mech_walker': {
      // 7-part Twin-Stick Armored Mech Walker (grounded at y = 0)
      for (const side of [-1, 1]) {
        const foot = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.72, h * 0.16, r * 0.44),
          metalTrimMat
        );
        foot.position.set(0, h * 0.08, side * r * 0.46);
        group.add(foot);

        const leg = new THREE.Mesh(
          new THREE.CylinderGeometry(r * 0.18, r * 0.22, h * 0.38, 8),
          metalTrimMat
        );
        leg.position.set(-r * 0.06, h * 0.32, side * r * 0.46);
        group.add(leg);

        // Twin shoulder autocannons facing +X
        const gun = new THREE.Mesh(
          new THREE.CylinderGeometry(r * 0.12, r * 0.15, r * 1.15, 8),
          metalTrimMat
        );
        gun.rotation.z = Math.PI / 2;
        gun.position.set(r * 0.42, h * 0.74, side * r * 0.68);
        group.add(gun);
      }

      // Armored chassis hull
      const hull = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.18, h * 0.44, r * 1.12),
        hullMat
      );
      hull.position.y = h * 0.68;
      group.add(hull);

      // Sensor slit visor facing +X
      const sensor = new THREE.Mesh(
        new THREE.BoxGeometry(r * 0.18, h * 0.14, r * 0.76),
        canopyOrGlowMat
      );
      sensor.position.set(r * 0.56, h * 0.72, 0);
      group.add(sensor);
      break;
    }

    case 'hover_racer': {
      // 6-part Twin-Prong Supersonic Canyon Hover-Skimmer facing +X
      const yBase = h * 0.35;
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(r * 1.75, h * 0.36, r * 0.82),
        hullMat
      );
      body.position.set(-r * 0.15, yBase, 0);
      group.add(body);

      // Twin forward prongs
      for (const side of [-1, 1]) {
        const prong = new THREE.Mesh(
          new THREE.ConeGeometry(r * 0.22, r * 1.45, 5),
          hullMat
        );
        prong.rotation.z = -Math.PI / 2;
        prong.position.set(r * 0.85, yBase - 0.02, side * r * 0.42);
        group.add(prong);

        const turbine = new THREE.Mesh(
          new THREE.CylinderGeometry(r * 0.24, r * 0.28, r * 0.65, 10),
          metalTrimMat
        );
        turbine.rotation.z = Math.PI / 2;
        turbine.position.set(-r * 0.75, yBase + 0.06, side * r * 0.58);
        group.add(turbine);
      }

      const cockpit = new THREE.Mesh(
        new THREE.CapsuleGeometry(r * 0.22, r * 0.55, 4, 10),
        canopyOrGlowMat
      );
      cockpit.rotation.z = Math.PI / 2;
      cockpit.position.set(-r * 0.05, yBase + h * 0.22, 0);
      group.add(cockpit);

      const thruster = new THREE.Mesh(
        new THREE.BoxGeometry(r * 0.18, h * 0.22, r * 0.72),
        canopyOrGlowMat
      );
      thruster.position.set(-r * 1.06, yBase, 0);
      group.add(thruster);
      break;
    }

    case 'drone_orbiter': {
      // 5-part Armored Combat Interceptor Drone
      const yMid = spaceType === 'void_space' ? h * 0.45 : h * 0.6;
      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(r * 0.58, 1),
        hullMat
      );
      core.position.y = yMid;
      group.add(core);

      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(r * 0.82, r * 0.1, 8, 20),
        metalTrimMat
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.y = yMid;
      group.add(halo);

      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(r * 0.26, 10, 10),
        canopyOrGlowMat
      );
      eye.position.set(r * 0.45, yMid, 0);
      group.add(eye);

      for (const side of [-1, 1]) {
        const fin = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.55, h * 0.48, r * 0.12),
          hullMat
        );
        fin.position.set(-r * 0.15, yMid, side * r * 0.88);
        group.add(fin);
      }
      break;
    }

    case 'turret_tower': {
      // 5-part Heavy Sniper Obelisk / Capital Beam Turret
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.72, r * 0.95, h * 0.34, 8),
        metalTrimMat
      );
      base.position.y = h * 0.17;
      group.add(base);

      const column = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.46, r * 0.62, h * 0.46, 8),
        hullMat
      );
      column.position.y = h * 0.52;
      group.add(column);

      const turretHead = new THREE.Mesh(
        new THREE.BoxGeometry(r * 0.95, h * 0.28, r * 0.82),
        hullMat
      );
      turretHead.position.y = h * 0.84;
      group.add(turretHead);

      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.13, r * 0.17, r * 1.25, 10),
        metalTrimMat
      );
      barrel.rotation.z = Math.PI / 2;
      barrel.position.set(r * 0.72, h * 0.84, 0);
      group.add(barrel);

      const coreCrystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(r * 0.28, 0),
        canopyOrGlowMat
      );
      coreCrystal.position.set(0, h * 1.08, 0);
      group.add(coreCrystal);
      break;
    }

    case 'asteroid_rock': {
      // 4-part Craggy Ferrite Asteroid Cluster with metallic ore veins
      const mainRock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(r * 0.92, 1),
        hullMat
      );
      mainRock.scale.set(1.08, 0.86, 0.95);
      mainRock.position.y = h * 0.45;
      group.add(mainRock);

      const lobeA = new THREE.Mesh(
        new THREE.DodecahedronGeometry(r * 0.52, 0),
        metalTrimMat
      );
      lobeA.position.set(r * 0.48, h * 0.62, r * 0.32);
      group.add(lobeA);

      const lobeB = new THREE.Mesh(
        new THREE.DodecahedronGeometry(r * 0.44, 0),
        hullMat
      );
      lobeB.position.set(-r * 0.46, h * 0.28, -r * 0.36);
      group.add(lobeB);

      const oreCrystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(r * 0.28, 0),
        canopyOrGlowMat
      );
      oreCrystal.position.set(r * 0.18, h * 0.96, -r * 0.18);
      group.add(oreCrystal);
      break;
    }

    case 'floating_pad': {
      // 4-part Sky-Island Stone Platform (top surface flush at y = +h * 0.5 to match ecsSim padTop!)
      const topSlab = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.98, r * 0.92, h * 0.36, 10),
        hullMat
      );
      topSlab.position.y = h * 0.32; // top face at 0.32 + 0.18 = 0.50 * h!
      topSlab.receiveShadow = true;
      group.add(topSlab);

      const trimRing = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 1.01, r * 0.99, h * 0.1, 10),
        canopyOrGlowMat
      );
      trimRing.position.y = h * 0.24;
      group.add(trimRing);

      // Tapered rocky sky-island underside (no floating flat box!)
      const underRock = new THREE.Mesh(
        new THREE.ConeGeometry(r * 0.86, h * 1.55, 8),
        metalTrimMat
      );
      underRock.rotation.x = Math.PI;
      underRock.position.y = -h * 0.62;
      group.add(underRock);

      const spire = new THREE.Mesh(
        new THREE.ConeGeometry(r * 0.35, h * 0.95, 6),
        hullMat
      );
      spire.rotation.x = Math.PI;
      spire.position.set(r * 0.32, -h * 0.85, -r * 0.22);
      group.add(spire);
      break;
    }

    case 'wall_pillar': {
      // 4-part Architectural Basalt / Sandstone Pillar (grounded at y = 0)
      const plinth = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.96, r * 1.05, h * 0.16, 8),
        metalTrimMat
      );
      plinth.position.y = h * 0.08;
      group.add(plinth);

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.78, r * 0.86, h * 0.72, 8),
        hullMat
      );
      shaft.position.y = h * 0.52;
      group.add(shaft);

      const capital = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 1.0, r * 0.82, h * 0.14, 8),
        metalTrimMat
      );
      capital.position.y = h * 0.93;
      group.add(capital);

      const runeBand = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.82, r * 0.82, h * 0.07, 8),
        canopyOrGlowMat
      );
      runeBand.position.y = h * 0.56;
      group.add(runeBand);
      break;
    }

    case 'crystal_shard': {
      // 3-part Radiant Sun/Nanite Crystal Cluster
      const mainCrystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(r * 0.58, 0),
        canopyOrGlowMat
      );
      mainCrystal.scale.set(0.85, 1.45, 0.85);
      mainCrystal.position.y = h * 0.58;
      group.add(mainCrystal);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(r * 0.72, r * 0.06, 6, 18),
        metalTrimMat
      );
      ring.rotation.x = Math.PI * 0.38;
      ring.position.y = h * 0.58;
      group.add(ring);

      const sideShard = new THREE.Mesh(
        new THREE.OctahedronGeometry(r * 0.3, 0),
        hullMat
      );
      sideShard.scale.set(0.7, 1.3, 0.7);
      sideShard.position.set(r * 0.34, h * 0.42, r * 0.2);
      group.add(sideShard);
      break;
    }

    case 'warp_gate': {
      // 5-part Monumental Ascension / Horizon Warp Arch
      const archRadius = Math.max(r * 0.95, 1.8);
      const archRing = new THREE.Mesh(
        new THREE.TorusGeometry(archRadius, r * 0.16, 10, 28),
        metalTrimMat
      );
      archRing.position.y = archRadius + 0.2;
      group.add(archRing);

      const innerPortal = new THREE.Mesh(
        new THREE.TorusGeometry(archRadius * 0.82, r * 0.09, 8, 24),
        canopyOrGlowMat
      );
      innerPortal.position.y = archRadius + 0.2;
      group.add(innerPortal);

      for (const side of [-1, 1]) {
        const pylon = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.44, archRadius * 1.15, r * 0.48),
          hullMat
        );
        pylon.position.set(0, archRadius * 0.55, side * archRadius * 0.96);
        group.add(pylon);
      }

      const pedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(archRadius * 1.1, archRadius * 1.2, 0.24, 12),
        metalTrimMat
      );
      pedestal.position.y = 0.12;
      group.add(pedestal);
      break;
    }

    case 'plasma_bolt': {
      // 3-part High-Contrast Plasma / Kinetic Lance facing +X
      const core = new THREE.Mesh(
        new THREE.CapsuleGeometry(r * 0.42, r * 1.65, 4, 8),
        canopyOrGlowMat
      );
      core.rotation.z = Math.PI / 2;
      group.add(core);

      const finRing = new THREE.Mesh(
        new THREE.TorusGeometry(r * 0.52, r * 0.09, 6, 12),
        hullMat
      );
      finRing.rotation.y = Math.PI / 2;
      finRing.position.x = -r * 0.35;
      group.add(finRing);

      const tip = new THREE.Mesh(
        new THREE.SphereGeometry(r * 0.36, 8, 8),
        new THREE.MeshBasicMaterial({ color: '#ffffff' })
      );
      tip.position.x = r * 0.85;
      group.add(tip);
      break;
    }
  }

  // Soft radial contact shadow disc for grounded surface actors
  if (
    spaceType !== 'void_space' &&
    spaceType !== 'sky_islands' &&
    arch.silhouette !== 'plasma_bolt'
  ) {
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(r * 1.12, 16),
      new THREE.MeshBasicMaterial({
        map: getRadialContactShadowTexture(),
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.02;
    group.add(shadowDisc);
  }

  group.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry.type !== 'CircleGeometry') {
      child.castShadow = arch.silhouette !== 'plasma_bolt';
      child.receiveShadow = true;
    }
  });

  return { group, flashMaterials };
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
