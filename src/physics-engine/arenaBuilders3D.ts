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
import type { CompiledWorld } from '../world/terrainSolver';
import type { WorldGenome } from '../world/worldGenome';
import type {
  ActorChassis,
  ArenaPropSpec,
  PhysicsGameGenome,
  SurfaceMaterial,
  TeamPalette,
} from './spgWire';
import type { AgentRole } from './physicsEngine';

export function createSurfaceTexture(
  genome: PhysicsGameGenome,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const surface: SurfaceMaterial = genome.arena.surface;

  if (surface === 'ice') {
    // Crisp glassy pro ice rink surface with subtle skate-cut grain
    const grad = ctx.createRadialGradient(512, 256, 40, 512, 256, 560);
    grad.addColorStop(0, '#eef7fd');
    grad.addColorStop(0.7, '#dfeef9');
    grad.addColorStop(1, '#cbe0f2');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 512);

    // Subtle skate scratch arcs
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 180; i++) {
      const cx = (i * 197) % 1024;
      const cy = (i * 131) % 512;
      ctx.beginPath();
      ctx.arc(cx, cy, 18 + (i % 35), 0, Math.PI * 0.7);
      ctx.stroke();
    }

    // Red goal lines
    const glPx = Math.round(
      (genome.arena.goalLineOffset / genome.arena.length) * 1024
    );
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(glPx, 0, 4, 512);
    ctx.fillRect(1024 - glPx - 4, 0, 4, 512);

    // Blue zone lines
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(346, 0, 10, 512);
    ctx.fillRect(668, 0, 10, 512);

    // Center red line (dashed white accents)
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(507, 0, 10, 512);
    ctx.fillStyle = '#f8fafc';
    for (let y = 12; y < 512; y += 34) {
      ctx.fillRect(509, y, 6, 14);
    }

    // Center ice faceoff circle + emblem
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(512, 256, 74, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.arc(512, 256, 8, 0, Math.PI * 2);
    ctx.fill();

    // 4 End-zone faceoff circles
    const circles: [number, number][] = [
      [210, 134],
      [210, 378],
      [814, 134],
      [814, 378],
    ];
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 3;
    for (const [cx, cy] of circles) {
      ctx.beginPath();
      ctx.arc(cx, cy, 56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Blue goal creases
    ctx.fillStyle = 'rgba(56, 189, 248, 0.36)';
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(glPx + 4, 256, 44, -Math.PI / 2, Math.PI / 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(1024 - glPx - 4, 256, 44, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.fill();
    ctx.stroke();
  } else if (surface === 'turf') {
    // Striped stadium pitch for Rocket Arena
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#1b5e37' : '#206b3f';
      ctx.fillRect(i * 64, 0, 64, 512);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.78)';
    ctx.lineWidth = 5;
    ctx.strokeRect(26, 20, 972, 472);
    ctx.beginPath();
    ctx.moveTo(512, 20);
    ctx.lineTo(512, 492);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(512, 256, 78, 0, Math.PI * 2);
    ctx.stroke();
    // Penalty boxes
    ctx.strokeRect(26, 128, 128, 256);
    ctx.strokeRect(870, 128, 128, 256);
  } else if (surface === 'asphalt') {
    // Racing circuit tarmac with curbs and checkered finish line
    ctx.fillStyle = '#272c35';
    ctx.fillRect(0, 0, 1024, 512);
    // Inner infield
    ctx.fillStyle = '#1f4d36';
    ctx.beginPath();
    ctx.roundRect(230, 155, 564, 202, 70);
    ctx.fill();
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Dashed racing lane centerline
    ctx.strokeStyle = 'rgba(248,250,252,0.55)';
    ctx.lineWidth = 4;
    ctx.setLineDash([24, 20]);
    ctx.beginPath();
    ctx.roundRect(118, 76, 788, 360, 120);
    ctx.stroke();
    ctx.setLineDash([]);

    // Checkered start/finish line on top straight
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 12; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#0f172a';
        ctx.fillRect(500 + r * 12, 24 + c * 11, 12, 11);
      }
    }
  } else if (surface === 'lunar_regolith') {
    // Knockout lunar/stone arena with concentric hazard rings
    ctx.fillStyle = '#333642';
    ctx.fillRect(0, 0, 1024, 512);
    // Concentric sumo rings
    const cx = 512;
    const cy = 256;
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 420, 210, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(248,250,252,0.28)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 260, 130, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, 90, 45, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle stone craters/speckles
    ctx.fillStyle = 'rgba(15,23,42,0.28)';
    for (let i = 0; i < 90; i++) {
      const px = (i * 173) % 1024;
      const py = (i * 97) % 512;
      ctx.beginPath();
      ctx.arc(px, py, 3 + (i % 7), 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Orbital neon grid deck
    ctx.fillStyle = '#0e1628';
    ctx.fillRect(0, 0, 1024, 512);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.24)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= 1024; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
    }
    for (let y = 0; y <= 512; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(1024, y);
      ctx.stroke();
    }
    ctx.strokeStyle = genome.arena.accentColor;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(512, 256, 86, 0, Math.PI * 2);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

export function createRoundedRectShape(
  halfL: number,
  halfW: number,
  r: number
): THREE.Shape {
  const cr = Math.min(r, halfL - 0.2, halfW - 0.2);
  const shape = new THREE.Shape();
  shape.moveTo(-halfL + cr, -halfW);
  shape.lineTo(halfL - cr, -halfW);
  if (cr > 0) shape.absarc(halfL - cr, -halfW + cr, cr, -Math.PI / 2, 0, false);
  shape.lineTo(halfL, halfW - cr);
  if (cr > 0) shape.absarc(halfL - cr, halfW - cr, cr, 0, Math.PI / 2, false);
  shape.lineTo(-halfL + cr, halfW);
  if (cr > 0) shape.absarc(-halfL + cr, halfW - cr, cr, Math.PI / 2, Math.PI, false);
  shape.lineTo(-halfL, -halfW + cr);
  if (cr > 0) shape.absarc(-halfL + cr, -halfW + cr, cr, Math.PI, Math.PI * 1.5, false);
  return shape;
}

function buildGoalCage(
  width: number,
  depth: number,
  height: number,
  side: -1 | 1
): { group: THREE.Group; lightMesh: THREE.Mesh } {
  const group = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    roughness: 0.28,
    metalness: 0.55,
  });
  const netMat = new THREE.MeshStandardMaterial({
    color: '#f1f5f9',
    roughness: 0.9,
    metalness: 0,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
  });
  const hw = width * 0.5;
  const r = 0.085;

  // Front posts + crossbar
  const postGeo = new THREE.CylinderGeometry(r, r, height, 12);
  const leftPost = new THREE.Mesh(postGeo, postMat);
  leftPost.position.set(0, height * 0.5, -hw);
  const rightPost = new THREE.Mesh(postGeo, postMat);
  rightPost.position.set(0, height * 0.5, hw);

  const barGeo = new THREE.CylinderGeometry(r, r, width + r * 2, 12);
  barGeo.rotateX(Math.PI / 2);
  const crossbar = new THREE.Mesh(barGeo, postMat);
  crossbar.position.set(0, height, 0);

  // Back bottom frame & top support bars
  const backX = side * depth;
  const backBar = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.85, r * 0.85, width * 0.88, 10).rotateX(Math.PI / 2),
    postMat
  );
  backBar.position.set(backX, 0.08, 0);

  // Mesh netting (back + 2 sides + top roof)
  const backNet = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.94, height), netMat);
  backNet.position.set(backX, height * 0.5, 0);
  backNet.rotation.y = Math.PI / 2;

  const sideNetGeo = new THREE.PlaneGeometry(depth, height);
  const leftNet = new THREE.Mesh(sideNetGeo, netMat);
  leftNet.position.set(backX * 0.5, height * 0.5, -hw);
  const rightNet = new THREE.Mesh(sideNetGeo, netMat);
  rightNet.position.set(backX * 0.5, height * 0.5, hw);

  const topNet = new THREE.Mesh(new THREE.PlaneGeometry(depth, width), netMat);
  topNet.rotation.x = -Math.PI / 2;
  topNet.position.set(backX * 0.5, height, 0);

  // Red Goal Light Beacon mounted on rear stanchion
  const lightMat = new THREE.MeshStandardMaterial({
    color: '#991b1b',
    emissive: '#ef4444',
    emissiveIntensity: 0.15,
    roughness: 0.2,
    metalness: 0.1,
  });
  const lightMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.3, 14), lightMat);
  lightMesh.position.set(backX * 0.75, height + 0.35, 0);

  group.add(leftPost, rightPost, crossbar, backBar, backNet, leftNet, rightNet, topNet, lightMesh);
  return { group, lightMesh };
}

export interface BuiltArenaObjects {
  root: THREE.Group;
  goalLightHome: THREE.Mesh | null;
  goalLightAway: THREE.Mesh | null;
  spinnerMeshes: Map<string, THREE.Group>;
}

export function buildArenaGroup(
  genome: PhysicsGameGenome,
  surfaceTexture: THREE.CanvasTexture,
  hasTransferredWorld = false
): BuiltArenaObjects {
  const root = new THREE.Group();
  const { arena } = genome;
  const halfL = arena.length * 0.5;
  const halfW = arena.width * 0.5;
  const spinnerMeshes = new Map<string, THREE.Group>();

  // 1. Floor Slab (rounded shape extruded downward so floating platforms have real 3D thickness!)
  const floorShape = createRoundedRectShape(halfL, halfW, arena.cornerRadius);
  const floorGeo = new THREE.ShapeGeometry(floorShape, 24);
  // Normalize UVs cleanly into [0,1]x[0,1] matching length & width
  const posAttr = floorGeo.attributes.position;
  const uvs = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    uvs[i * 2] = (x + halfL) / arena.length;
    uvs[i * 2 + 1] = 1 - (y + halfW) / arena.width;
  }
  floorGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  floorGeo.rotateX(-Math.PI / 2);

  const floorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: surfaceTexture,
    roughness: arena.surface === 'ice' ? 0.16 : arena.surface === 'neon_grid' ? 0.28 : 0.72,
    metalness: arena.surface === 'ice' ? 0.1 : arena.surface === 'neon_grid' ? 0.25 : 0.04,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.y = 0.015;
  floorMesh.receiveShadow = true;
  root.add(floorMesh);

  // Under-deck plinth (positioned cleanly beneath the textured floor slab!)
  const hullDepth = arena.shape === 'floating_platform' ? 2.4 : 0.85;
  const underGeo = new THREE.ExtrudeGeometry(floorShape, {
    depth: hullDepth,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.18,
    bevelSegments: 2,
    curveSegments: 20,
  });
  underGeo.rotateX(Math.PI / 2);
  const underMat = new THREE.MeshStandardMaterial({
    color: arena.shape === 'floating_platform' ? '#1e2430' : '#1b2230',
    roughness: 0.55,
    metalness: 0.4,
  });
  const underMesh = new THREE.Mesh(underGeo, underMat);
  underMesh.position.y = -0.15;
  root.add(underMesh);

  // Perimeter Walls / Dasher Boards + Glass (when not floating_platform)
  if (arena.shape !== 'floating_platform' && arena.wallHeight > 0.1) {
    const pts = floorShape.getSpacedPoints(72);
    const boardMat = new THREE.MeshStandardMaterial({
      color: arena.surface === 'ice' ? '#f8fafc' : '#263042',
      roughness: 0.42,
      metalness: 0.1,
    });
    const kickMat = new THREE.MeshStandardMaterial({
      color: arena.surface === 'ice' ? '#facc15' : arena.accentColor,
      roughness: 0.35,
      metalness: 0.2,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: arena.surface === 'ice' ? '#dc2626' : arena.accentColor,
      roughness: 0.32,
      metalness: 0.35,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: '#bae6fd',
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });

    const wallThick = 0.28;
    const h = arena.wallHeight;
    const hasGlass = arena.shape === 'stadium_rink';
    const glassH = 1.45;

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      if (segLen < 0.05) continue;
      const mx = (p0.x + p1.x) * 0.5;
      const mz = -(p0.y + p1.y) * 0.5; // Shape +Y maps to -Z after rotateX(-PI/2)
      const angle = Math.atan2(-(p1.y - p0.y), p1.x - p0.x);

      const segGroup = new THREE.Group();
      segGroup.position.set(mx, 0, mz);
      segGroup.rotation.y = -angle;

      // Dasher main panel
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(segLen + 0.08, h, wallThick),
        boardMat
      );
      panel.position.y = h * 0.5;
      segGroup.add(panel);

      // Kickplate trim
      const kick = new THREE.Mesh(
        new THREE.BoxGeometry(segLen + 0.1, 0.2, wallThick + 0.04),
        kickMat
      );
      kick.position.y = 0.1;
      segGroup.add(kick);

      // Cap rail
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(segLen + 0.1, 0.12, wallThick + 0.08),
        railMat
      );
      rail.position.y = h + 0.05;
      segGroup.add(rail);

      if (hasGlass) {
        const glass = new THREE.Mesh(
          new THREE.BoxGeometry(segLen + 0.04, glassH, 0.06),
          glassMat
        );
        glass.position.y = h + glassH * 0.5 + 0.08;
        segGroup.add(glass);

        if (i % 4 === 0) {
          const stanchion = new THREE.Mesh(
            new THREE.BoxGeometry(0.08, glassH + 0.06, 0.1),
            new THREE.MeshStandardMaterial({
              color: '#94a3b8',
              roughness: 0.35,
              metalness: 0.75,
            })
          );
          stanchion.position.set(segLen * 0.5, h + glassH * 0.5 + 0.08, 0);
          segGroup.add(stanchion);
        }
      }

      root.add(segGroup);
    }

    // Stadium outer apron / tiered spectator deck (replaced by real 3D terrain when Cinema World is mounted!)
    if (!hasTransferredWorld) {
      const apronGeo = new THREE.RingGeometry(
        Math.max(halfL, halfW) * 1.08,
        Math.max(halfL, halfW) * 1.65,
        48
      );
      apronGeo.rotateX(-Math.PI / 2);
      const apron = new THREE.Mesh(
        apronGeo,
        new THREE.MeshStandardMaterial({
          color: '#111827',
          roughness: 0.9,
          metalness: 0.05,
        })
      );
      apron.position.y = -0.35;
      root.add(apron);
    }
  } else {
    // Floating platform glowing thruster rim underneath
    const rimRing = new THREE.Mesh(
      new THREE.TorusGeometry(Math.min(halfL, halfW) * 0.85, 0.32, 12, 48).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: arena.accentColor,
        emissive: arena.accentColor,
        emissiveIntensity: 0.6,
        roughness: 0.25,
        metalness: 0.5,
      })
    );
    rimRing.position.y = -2.1;
    root.add(rimRing);
  }

  // Far-Side Stadium Floodlight Truss (indoor arenas only; hidden when an outdoor Cinema World is mounted)
  if (arena.shape !== 'floating_platform' && !hasTransferredWorld) {
    const trussMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.45,
      metalness: 0.7,
    });
    const lampMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: '#e0f2fe',
      emissiveIntensity: 1.35,
      roughness: 0.2,
    });
    const beamZ = -(halfW + 3.2);
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(arena.length * 0.76, 0.42, 0.42),
      trussMat
    );
    beam.position.set(0, 12.2, beamZ);
    root.add(beam);
    for (let lx = -1; lx <= 1; lx++) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.22, 0.65), lampMat);
      lamp.position.set(lx * (arena.length * 0.24), 11.9, beamZ);
      root.add(lamp);
    }
  }

  // Goal Cages (when rules.mode === 'goals')
  let goalLightHome: THREE.Mesh | null = null;
  let goalLightAway: THREE.Mesh | null = null;
  if (genome.rules.mode === 'goals' && arena.goalWidth > 0.5) {
    const gx = halfL - arena.goalLineOffset;
    const leftGoal = buildGoalCage(
      arena.goalWidth,
      arena.goalDepth,
      arena.goalHeight,
      -1
    );
    leftGoal.group.position.set(-gx, 0, 0);
    root.add(leftGoal.group);
    goalLightAway = leftGoal.lightMesh; // Away scores in left (-X) goal

    const rightGoal = buildGoalCage(
      arena.goalWidth,
      arena.goalDepth,
      arena.goalHeight,
      1
    );
    rightGoal.group.position.set(gx, 0, 0);
    root.add(rightGoal.group);
    goalLightHome = rightGoal.lightMesh; // Home scores in right (+X) goal
  }

  // Interactive Static & Kinetic Props (Bumpers, Ramps, Boost Pads, Spinners)
  for (const prop of genome.props) {
    if (prop.kind === 'crate') continue; // Crates are dynamic meshes managed per-frame
    const mesh = buildStaticPropMesh(prop, arena.accentColor);
    root.add(mesh);
    if (prop.kind === 'spinner') {
      spinnerMeshes.set(prop.id, mesh);
    }
  }

  return { root, goalLightHome, goalLightAway, spinnerMeshes };
}

/**
 * Computes matching atmosphere sky/fog colors when a Cinema World is transferred into the Game Engine.
 */
export function computeTransferredWorldAtmosphere(world: WorldGenome): {
  skyColor: string;
  fogDensity: number;
  sunIntensity: number;
} {
  const tod = world.atmosphere.timeOfDay;
  if (world.atmosphere.waterStyle === 'lava') {
    return { skyColor: '#1f1014', fogDensity: 0.0055, sunIntensity: 1.5 };
  }
  if (tod < 5.8 || tod > 19.2) {
    return { skyColor: '#0c1324', fogDensity: 0.0055, sunIntensity: 1.25 };
  }
  if (tod < 8.2 || tod > 16.8) {
    return { skyColor: '#362335', fogDensity: 0.0045, sunIntensity: 1.6 };
  }
  return { skyColor: '#6b94bf', fogDensity: 0.0038, sunIntensity: 1.75 };
}

/**
 * Builds a real 3D Cinema World environment (sculpted terrain heightfield, vertex biome colors,
 * water/lava/ice plane, grounded landmarks, rocks & flora) carved seamlessly around the playable
 * physics arena while keeping the near-side broadcast camera corridor completely unobstructed.
 */
export function buildTransferredWorldBackdrop(
  world: WorldGenome,
  compiled: CompiledWorld,
  arenaLength: number,
  arenaWidth: number
): THREE.Group {
  const group = new THREE.Group();
  const halfL = arenaLength * 0.5;
  const halfW = arenaWidth * 0.5;
  const padX = halfL + 4.5;
  const padZ = halfW + 4.5;
  const blendWidth = 14.0;
  const basinFloorY = -1.65;

  // 1. Carved 3D Terrain Mesh (reuses compiled heightfield, biome vertex colors, and normals)
  const positions = new Float32Array(compiled.positions);
  const scaleXZ = 1.18;
  for (let i = 0; i < positions.length; i += 3) {
    const wx = positions[i] * scaleXZ;
    const wy = positions[i + 1];
    const wz = positions[i + 2] * scaleXZ;
    positions[i] = wx;
    positions[i + 2] = wz;

    // Normalized distance outside arena footprint
    const dx = Math.max(0, Math.abs(wx) - padX);
    const dz = Math.max(0, Math.abs(wz) - padZ);
    const distOut = Math.hypot(dx, dz);

    // Also taper near-side foreground terrain (+Z camera side) so broadcast camera always sees arena cleanly
    const camCorridorKeepLow =
      wz > halfW + 2 && Math.abs(wx) < halfL + 18 ? 0.28 : 1.0;

    const t = Math.min(1, distOut / blendWidth);
    const smooth = t * t * (3 - 2 * t);
    const elevatedY = (wy - world.terrain.waterLevel) * 0.85 * camCorridorKeepLow - 0.6;
    positions[i + 1] = basinFloorY * (1 - smooth) + elevatedY * smooth;
  }

  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(compiled.colors, 3));
  terrainGeo.setIndex(new THREE.BufferAttribute(compiled.indices, 1));
  terrainGeo.computeVertexNormals();

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 2. Water / Lava / Frozen Basin Plane (sits cleanly below arena floor at y = -1.1)
  const waterStyle = world.atmosphere.waterStyle;
  const waterColor =
    waterStyle === 'lava'
      ? '#f97316'
      : waterStyle === 'glacier_ice'
        ? '#bae6fd'
        : waterStyle === 'cloud_sea'
          ? '#e2e8f0'
          : '#0284c7';
  const waterMat = new THREE.MeshStandardMaterial({
    color: waterColor,
    emissive: waterStyle === 'lava' ? '#dc2626' : '#000000',
    emissiveIntensity: waterStyle === 'lava' ? 0.85 : 0,
    roughness: waterStyle === 'glacier_ice' ? 0.16 : 0.24,
    metalness: waterStyle === 'glacier_ice' ? 0.15 : 0.3,
    transparent: waterStyle !== 'lava',
    opacity: waterStyle === 'lava' ? 1 : 0.78,
  });
  const waterPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(compiled.grid.size * scaleXZ, compiled.grid.size * scaleXZ).rotateX(
      -Math.PI / 2
    ),
    waterMat
  );
  waterPlane.position.y = -1.1;
  group.add(waterPlane);

  // 3. Cinema World Landmarks placed around the dramatic backdrop rim (outside arena & camera sightline)
  const lmMat = new THREE.MeshStandardMaterial({
    color: world.biome.rockColor,
    roughness: 0.62,
    metalness: 0.24,
  });
  const accentLmMat = new THREE.MeshStandardMaterial({
    color: world.biome.floraAccent,
    emissive: world.biome.floraAccent,
    emissiveIntensity: 0.28,
    roughness: 0.35,
  });

  for (const lm of compiled.landmarks) {
    let lx = lm.x * scaleXZ;
    let lz = lm.z * scaleXZ;
    // Push landmarks cleanly outside the arena footprint onto the scenic rim
    if (Math.abs(lx) < padX + 5 && Math.abs(lz) < padZ + 5) {
      lz = -(padZ + 11 + (Math.abs(lm.x) % 8));
    }
    // Keep foreground camera cone clear
    if (lz > halfW + 4 && Math.abs(lx) < halfL + 16) {
      lz = -Math.abs(lz);
    }

    const lmGroup = new THREE.Group();
    const s = Math.max(1.2, lm.scale * 1.1);
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(s * 0.55, s * 0.95, s * 4.2, 6),
      lmMat
    );
    tower.position.y = s * 2.1;
    const crown = new THREE.Mesh(
      new THREE.OctahedronGeometry(s * 0.7, 0),
      accentLmMat
    );
    crown.position.y = s * 4.7;
    lmGroup.add(tower, crown);
    lmGroup.position.set(lx, -0.6, lz);
    lmGroup.rotation.y = lm.rotationY;
    group.add(lmGroup);
  }

  // 4. Instanced World Flora & Rocks framing the outer hills (zero-bloat single draw calls)
  const dummy = new THREE.Object3D();
  const validFlora = compiled.flora.filter((f) => {
    const fx = f.x * scaleXZ;
    const fz = f.z * scaleXZ;
    const outsideArena = Math.abs(fx) > padX + 3 || Math.abs(fz) > padZ + 3;
    const notBlockingCam = !(fz > halfW + 3 && Math.abs(fx) < halfL + 14);
    return outsideArena && notBlockingCam;
  });
  if (validFlora.length > 0) {
    const count = Math.min(validFlora.length, 90);
    const treeGeo = new THREE.ConeGeometry(0.95, 3.8, 6);
    const treeMat = new THREE.MeshStandardMaterial({
      color: world.biome.floraPrimary,
      roughness: 0.82,
    });
    const inst = new THREE.InstancedMesh(treeGeo, treeMat, count);
    for (let i = 0; i < count; i++) {
      const f = validFlora[i];
      const fx = f.x * scaleXZ;
      const fz = f.z * scaleXZ;
      const fy = Math.max(-0.5, (f.y - world.terrain.waterLevel) * 0.85 - 0.6);
      dummy.position.set(fx, fy + f.scale * 1.6, fz);
      dummy.rotation.set(0, f.rotY, 0);
      dummy.scale.setScalar(Math.max(0.7, f.scale * 0.85));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  return group;
}

function buildStaticPropMesh(prop: ArenaPropSpec, accentHex: string): THREE.Group {
  const g = new THREE.Group();
  g.position.set(prop.x, 0, prop.z);

  if (prop.kind === 'bumper') {
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(prop.radius, prop.radius * 1.08, prop.height * 0.75, 20),
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.4, metalness: 0.65 })
    );
    base.position.y = prop.height * 0.375;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(prop.radius * 0.96, 0.2, 10, 24).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: 0.75,
        roughness: 0.2,
        metalness: 0.3,
      })
    );
    ring.position.y = prop.height * 0.58;
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(prop.radius * 0.72, prop.radius * 0.95, prop.height * 0.25, 20),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.25, metalness: 0.2 })
    );
    cap.position.y = prop.height * 0.88;
    g.add(base, ring, cap);
  } else if (prop.kind === 'ramp') {
    // Beveled wedge launch ramp
    const wedgeShape = new THREE.Shape();
    wedgeShape.moveTo(-prop.radius, 0);
    wedgeShape.lineTo(prop.radius, 0);
    wedgeShape.lineTo(prop.radius, prop.height);
    wedgeShape.closePath();
    const wedgeGeo = new THREE.ExtrudeGeometry(wedgeShape, {
      depth: prop.radius * 1.5,
      bevelEnabled: true,
      bevelSize: 0.06,
      bevelThickness: 0.06,
      bevelSegments: 2,
    });
    wedgeGeo.translate(0, 0, -prop.radius * 0.75);
    const wedge = new THREE.Mesh(
      wedgeGeo,
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.55, metalness: 0.35 })
    );
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(prop.radius * 1.4, 0.08, prop.radius * 0.3),
      new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: 0.5,
        roughness: 0.3,
      })
    );
    stripe.position.set(0.2, prop.height * 0.54, 0);
    stripe.rotation.z = Math.atan2(prop.height, prop.radius * 2);
    g.rotation.y = -prop.angle;
    g.add(wedge, stripe);
  } else if (prop.kind === 'boost_pad') {
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(prop.radius * 1.8, 0.08, prop.radius * 1.15),
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.35, metalness: 0.6 })
    );
    pad.position.y = 0.04;
    const glow = new THREE.Mesh(
      new THREE.BoxGeometry(prop.radius * 1.4, 0.1, prop.radius * 0.65),
      new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: 0.9,
        roughness: 0.2,
      })
    );
    glow.position.y = 0.05;
    g.rotation.y = -prop.angle;
    g.add(pad, glow);
  } else if (prop.kind === 'spinner') {
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 1.05, prop.height * 1.35, 16),
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.35, metalness: 0.7 })
    );
    hub.position.y = prop.height * 0.68;
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(prop.radius * 2, 0.42, 0.52),
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#d97706',
        emissiveIntensity: 0.35,
        roughness: 0.3,
        metalness: 0.5,
      })
    );
    arm.position.y = prop.height * 0.58;
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 14, 10),
      new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: 0.7,
      })
    );
    cap.position.y = prop.height * 1.4;
    g.add(hub, arm, cap);
  }

  return g;
}

export interface BuiltActorVisual {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  stickPivot: THREE.Group | null;
  hitMat: THREE.MeshStandardMaterial;
  playerRing: THREE.Mesh;
  shadowDisc: THREE.Mesh;
}

export function buildActorVisual(
  chassis: ActorChassis,
  team: TeamPalette,
  role: AgentRole,
  isPlayer: boolean,
  customHeroGenome: SemanticGenome | null,
  useCustomHero = isPlayer,
  importedGlb: ImportedGlbAsset | null = null
): BuiltActorVisual {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const primaryMat = new THREE.MeshStandardMaterial({
    color: team.primary,
    roughness: 0.42,
    metalness: 0.22,
  });
  const secondaryMat = new THREE.MeshStandardMaterial({
    color: team.secondary,
    roughness: 0.65,
    metalness: 0.08,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: team.accent,
    roughness: 0.25,
    metalness: 0.55,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    roughness: 0.55,
    metalness: 0.45,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.18,
    metalness: 0.88,
  });

  let stickPivot: THREE.Group | null = null;

  // Blender-style Bridge: Mount real imported .GLB or sculpted 3D asset directly as playable actor!
  if (useCustomHero && (importedGlb || customHeroGenome)) {
    if (importedGlb) {
      const glbHolder = cloneNormalizedGlb(importedGlb, 1.75);
      glbHolder.position.y = 0.04;
      glbHolder.rotation.y = Math.PI / 2;
      bodyGroup.add(glbHolder);
    } else if (customHeroGenome) {
      const compiled = compileSemanticGenome(
        customHeroGenome,
        DEFAULT_LATENT_MODULATORS,
        'hybrid'
      );
      const customHolder = new THREE.Group();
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
        customHolder.add(new THREE.Mesh(geo, mat));
      }
      const box = new THREE.Box3().setFromObject(customHolder);
      const size = new THREE.Vector3();
      box.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z, 0.5);
      const normScale = 1.75 / maxDim;
      customHolder.scale.setScalar(normScale);
      // Ground asset cleanly on arena surface
      const minY = box.min.y * normScale;
      customHolder.position.y = Math.max(0, -minY + 0.04);
      customHolder.rotation.y = Math.PI / 2; // +Z asset forward -> +X engine forward
      bodyGroup.add(customHolder);
    }

    // If playing hockey ('skater' chassis), equip the custom/Blender asset with an articulated stick!
    if (chassis === 'skater') {
      stickPivot = new THREE.Group();
      stickPivot.position.set(0.24, 0.88, 0.42);
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.32, 0.06), darkMat);
      shaft.position.set(0.34, -0.36, 0);
      shaft.rotation.z = 0.62;
      const stickBlade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.07), accentMat);
      stickBlade.position.set(0.76, -0.82, -0.14);
      stickBlade.rotation.y = 0.32;
      stickPivot.add(shaft, stickBlade);
      bodyGroup.add(stickPivot);
    }
  } else if (chassis === 'skater') {
    const isKeeper = role === 'keeper';
    // 1. Twin skate blades + boots
    for (const zOff of [-0.22, 0.22]) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.07, 0.04), steelMat);
      blade.position.set(0, 0.04, zOff);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.16), darkMat);
      boot.position.set(-0.02, 0.16, zOff);
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(isKeeper ? 0.34 : 0.22, 0.56, isKeeper ? 0.3 : 0.2),
        isKeeper ? secondaryMat : primaryMat
      );
      pad.position.set(0.02, 0.52, zOff * (isKeeper ? 1.25 : 1));
      bodyGroup.add(blade, boot, pad);
    }

    // 2. Pants & Jersey Torso with team stripe + shoulder pads
    const torso = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38, 0.32, 0.66, 12),
      primaryMat
    );
    torso.position.set(0, 1.08, 0);
    const stripe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.39, 0.37, 0.16, 12),
      secondaryMat
    );
    stripe.position.set(0, 1.0, 0);
    const shoulders = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.22, isKeeper ? 1.05 : 0.88),
      primaryMat
    );
    shoulders.position.set(0, 1.35, 0);
    bodyGroup.add(torso, stripe, shoulders);

    // 3. Helmet + Clear Visor
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), primaryMat);
    helmet.position.set(0.04, 1.66, 0);
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.11, 0.32),
      new THREE.MeshStandardMaterial({
        color: '#bae6fd',
        roughness: 0.12,
        metalness: 0.35,
      })
    );
    visor.position.set(0.2, 1.65, 0);
    bodyGroup.add(helmet, visor);

    // 4. Articulated Hockey Stick (pivots on shot windup & follow-through!)
    stickPivot = new THREE.Group();
    stickPivot.position.set(0.2, 0.92, 0.38);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.32, 0.06), darkMat);
    shaft.position.set(0.34, -0.36, 0);
    shaft.rotation.z = 0.62;
    const stickBlade = new THREE.Mesh(
      new THREE.BoxGeometry(isKeeper ? 0.56 : 0.44, 0.14, 0.07),
      accentMat
    );
    stickBlade.position.set(0.76, -0.82, -0.14);
    stickBlade.rotation.y = 0.32;
    stickPivot.add(shaft, stickBlade);
    bodyGroup.add(stickPivot);
  } else if (chassis === 'rover') {
    // Multi-part Drift / Rocket Soccer Rover
    const chassisMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.42, 1.02),
      primaryMat
    );
    chassisMesh.position.y = 0.44;
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 0.94), accentMat);
    nose.position.set(0.88, 0.34, 0);
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(0.86, 0.34, 0.8),
      new THREE.MeshStandardMaterial({
        color: '#0f172a',
        roughness: 0.14,
        metalness: 0.72,
      })
    );
    cabin.position.set(-0.08, 0.74, 0);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 1.1), secondaryMat);
    wing.position.set(-0.82, 0.86, 0);
    bodyGroup.add(chassisMesh, nose, cabin, wing);

    // 4 Distinct Wheels with Metallic Rims
    const wheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.22, 14);
    wheelGeo.rotateX(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.24, 10);
    rimGeo.rotateX(Math.PI / 2);
    for (const [wx, wz] of [
      [0.62, -0.56],
      [0.62, 0.56],
      [-0.62, -0.56],
      [-0.62, 0.56],
    ]) {
      const wheel = new THREE.Mesh(wheelGeo, darkMat);
      wheel.position.set(wx, 0.28, wz);
      const rim = new THREE.Mesh(rimGeo, steelMat);
      rim.position.set(wx, 0.28, wz);
      bodyGroup.add(wheel, rim);
    }
  } else if (chassis === 'hovercraft') {
    // Low-G Thruster Hovercraft
    const skirt = new THREE.Mesh(
      new THREE.TorusGeometry(0.72, 0.16, 10, 20).rotateX(Math.PI / 2),
      darkMat
    );
    skirt.position.y = 0.22;
    const hull = new THREE.Mesh(
      new THREE.CylinderGeometry(0.56, 0.74, 0.34, 8),
      primaryMat
    );
    hull.position.y = 0.44;
    const canopy = new THREE.Mesh(
      new THREE.SphereGeometry(0.36, 14, 10),
      new THREE.MeshStandardMaterial({
        color: team.accent,
        emissive: team.accent,
        emissiveIntensity: 0.4,
        roughness: 0.15,
        metalness: 0.5,
      })
    );
    canopy.scale.set(1.3, 0.75, 0.9);
    canopy.position.set(0.12, 0.66, 0);
    const nozzleL = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.42, 10).rotateZ(Math.PI / 2), steelMat);
    nozzleL.position.set(-0.68, 0.48, -0.32);
    const nozzleR = nozzleL.clone();
    nozzleR.position.z = 0.32;
    bodyGroup.add(skirt, hull, canopy, nozzleL, nozzleR);
  } else {
    // Heavy Bipedal Mech Striker (Sumo Knockout!)
    for (const zOff of [-0.32, 0.32]) {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 0.32), darkMat);
      foot.position.set(0.05, 0.1, zOff);
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.68, 0.28), primaryMat);
      leg.position.set(0, 0.52, zOff);
      bodyGroup.add(foot, leg);
    }
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.78, 0.96), primaryMat);
    core.position.set(0, 1.18, 0);
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.2, 0.62),
      new THREE.MeshStandardMaterial({
        color: team.accent,
        emissive: team.accent,
        emissiveIntensity: 0.7,
        roughness: 0.15,
      })
    );
    visor.position.set(0.38, 1.38, 0);
    const pauldronL = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.42, 0.38), secondaryMat);
    pauldronL.position.set(0, 1.42, -0.64);
    const pauldronR = pauldronL.clone();
    pauldronR.position.z = 0.64;
    bodyGroup.add(core, visor, pauldronL, pauldronR);
  }

  // Player selection ring on floor
  const playerRing = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.16, 28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: isPlayer ? 0.85 : 0,
      depthWrite: false,
    })
  );
  playerRing.position.y = 0.03;
  root.add(playerRing);

  // Soft contact shadow disc (figure-ground separation per games_3d.md)
  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.95, 20).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: '#020617',
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    })
  );
  shadowDisc.position.y = 0.018;
  root.add(shadowDisc);

  return {
    root,
    bodyGroup,
    stickPivot,
    hitMat: primaryMat,
    playerRing,
    shadowDisc,
  };
}

export function buildBallVisual(genome: PhysicsGameGenome): THREE.Group {
  const g = new THREE.Group();
  const { ball, arena } = genome;

  if (ball.kind === 'puck') {
    const puck = new THREE.Mesh(
      new THREE.CylinderGeometry(ball.radius, ball.radius, 0.14, 20),
      new THREE.MeshStandardMaterial({
        color: '#0f172a',
        roughness: 0.42,
        metalness: 0.18,
      })
    );
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(ball.radius * 0.86, 0.025, 8, 20).rotateX(Math.PI / 2),
      new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#38bdf8',
        emissiveIntensity: 0.45,
      })
    );
    rim.position.y = 0.072;
    g.add(puck, rim);
  } else if (ball.kind === 'ball') {
    const sphere = new THREE.Mesh(
      new THREE.IcosahedronGeometry(ball.radius, 2),
      new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        roughness: 0.32,
        metalness: 0.25,
      })
    );
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(ball.radius * 1.01, 0.07, 8, 24),
      new THREE.MeshStandardMaterial({
        color: arena.accentColor,
        emissive: arena.accentColor,
        emissiveIntensity: 0.55,
      })
    );
    const band2 = band.clone();
    band2.rotation.y = Math.PI / 2;
    g.add(sphere, band, band2);
  } else if (ball.kind === 'orb') {
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(ball.radius, 1),
      new THREE.MeshStandardMaterial({
        color: arena.accentColor,
        emissive: arena.accentColor,
        emissiveIntensity: 0.85,
        roughness: 0.18,
        metalness: 0.4,
      })
    );
    g.add(core);
  }

  return g;
}
