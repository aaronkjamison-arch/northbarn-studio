import * as THREE from 'three';
import { SEED_ARCHETYPES } from '../engine/archetypes';
import {
  cloneNormalizedGlb,
  type ImportedGlbAsset,
} from '../engine/importedGlbStore';
import {
  evaluatePartKineticTransform,
  type PartKineticMeta,
} from '../engine/kineticRig';
import { compileSemanticGenome } from '../engine/meshCompiler';
import type { SemanticGenome } from '../engine/semanticGenome';
import {
  getIndoorRoomPreset,
  resolveMarkFloorY,
  type CinemaStageConfig,
  type IndoorRoomPresetId,
  type StageCastMark,
} from './cinemaStageStudio';
import type { HeightfieldGrid } from './terrainSolver';

export interface StageMarkActorHandle {
  mark: StageCastMark;
  rootGroup: THREE.Group;
  actorPivot: THREE.Group;
  mixer?: THREE.AnimationMixer | null;
  clipDuration?: number;
  parts: Array<{
    pivotGroup: THREE.Group;
    rootPos: [number, number, number];
    meta: PartKineticMeta;
  }>;
  assemblyCenterZ: number;
}

/**
 * Generates a procedural wood-plank or slate-tile floor bump CanvasTexture (zero 404s).
 */
export function createStageFloorTexture(
  style: 'plank' | 'slate',
  maxAnisotropy = 4
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  if (style === 'plank') {
    const plankCount = 8;
    const plankH = size / plankCount;
    for (let i = 0; i < plankCount; i++) {
      const shade = 116 + ((i * 19) % 28);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(0, i * plankH, size, plankH - 2);
      ctx.fillStyle = '#404040';
      ctx.fillRect(0, (i + 1) * plankH - 2, size, 2);
      const jointX = ((i * 97) % (size - 32)) + 16;
      ctx.fillRect(jointX, i * plankH, 2, plankH);
    }
  } else {
    const step = 64;
    ctx.strokeStyle = '#525252';
    ctx.lineWidth = 2;
    for (let x = 0; x <= size; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
      ctx.stroke();
    }
    for (let y = 0; y <= size; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(style === 'plank' ? 6 : 5, style === 'plank' ? 6 : 5);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

/**
 * Builds one of the 4 composite 10-16 part architectural indoor stage sets
 * (floor at y = 0, open fourth wall at +Z so cinema & orbit cameras frame unobstructed).
 */
export function buildIndoorStageRoom(
  roomId: IndoorRoomPresetId,
  bumpTex: THREE.Texture,
  isSoftwareGl: boolean
): THREE.Group {
  const room = getIndoorRoomPreset(roomId);
  const group = new THREE.Group();
  group.name = `IndoorStageRoom_${room.id}`;

  const W = room.widthM;
  const D = room.depthM;
  const H = room.heightM;
  const halfW = W * 0.5;
  const halfD = D * 0.5;

  const floorMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(room.floorHex),
    roughness: roomId === 'obsidian_soundstage' ? 0.28 : 0.62,
    metalness: roomId === 'obsidian_soundstage' ? 0.18 : 0.06,
    bumpMap: bumpTex,
    bumpScale: 0.03,
  });

  const wallMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(room.wallHex),
    roughness: 0.84,
    metalness: 0.06,
    bumpMap: bumpTex,
    bumpScale: 0.02,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(room.trimHex),
    roughness: 0.36,
    metalness: 0.68,
  });

  const darkRigMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#161922'),
    roughness: 0.42,
    metalness: 0.76,
  });

  const keyDiffuserMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(room.keyLightHex),
    emissive: new THREE.Color(room.keyLightHex),
    emissiveIntensity: 1.1,
    roughness: 0.2,
    metalness: 0.05,
  });

  const fillDiffuserMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(room.fillLightHex),
    emissive: new THREE.Color(room.fillLightHex),
    emissiveIntensity: 0.85,
    roughness: 0.25,
    metalness: 0.05,
  });

  const addMesh = (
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
    group.add(m);
    return m;
  };

  // 1. Main Stage Deck Slab (top face flush at y = 0)
  addMesh(new THREE.BoxGeometry(W + 0.8, 0.4, D + 2.4), floorMat, 0, -0.2, 0.8);

  // 2. Back Wall + Left & Right Side Walls (fourth wall +Z open for camera dolly/crane)
  addMesh(new THREE.BoxGeometry(W + 0.6, H, 0.35), wallMat, 0, H * 0.5, -halfD);
  addMesh(new THREE.BoxGeometry(0.35, H, D), wallMat, -halfW, H * 0.5, 0);
  addMesh(new THREE.BoxGeometry(0.35, H, D), wallMat, halfW, H * 0.5, 0);

  // Baseboard moldings (flush against walls, y = 0.14)
  addMesh(new THREE.BoxGeometry(W, 0.24, 0.08), trimMat, 0, 0.12, -halfD + 0.2);
  addMesh(new THREE.BoxGeometry(0.08, 0.24, D), trimMat, -halfW + 0.2, 0.12, 0);
  addMesh(new THREE.BoxGeometry(0.08, 0.24, D), trimMat, halfW - 0.2, 0.12, 0);

  // 3. Overhead Studio Lighting Truss Bridge + Softboxes (present in all studio sets)
  const trussY = H - 0.55;
  addMesh(new THREE.CylinderGeometry(0.07, 0.07, W - 0.8, 8), darkRigMat, 0, trussY, 1.4, 0, 0, Math.PI / 2);
  addMesh(new THREE.CylinderGeometry(0.07, 0.07, W - 0.8, 8), darkRigMat, 0, trussY, -2.6, 0, 0, Math.PI / 2);

  for (const lx of [-4.2, 0, 4.2]) {
    // Front key softbox housing + glowing diffuser face
    addMesh(new THREE.BoxGeometry(1.35, 0.28, 0.78), darkRigMat, lx, trussY - 0.22, 1.4, 0.42, 0, 0);
    addMesh(new THREE.PlaneGeometry(1.22, 0.64), keyDiffuserMat, lx, trussY - 0.34, 1.32, 0.42 + Math.PI / 2, 0, 0);
  }
  for (const rx of [-3.4, 3.4]) {
    // Rear rim barndoor fixtures
    addMesh(new THREE.CylinderGeometry(0.2, 0.26, 0.45, 10), darkRigMat, rx, trussY - 0.25, -2.6, -0.45, 0, 0);
    addMesh(new THREE.CircleGeometry(0.22, 12), fillDiffuserMat, rx, trussY - 0.42, -2.46, 0.65, 0, 0);
  }

  // 4. Venue-Specific Architectural Craft
  if (roomId === 'recording_loft') {
    const bayW = 8.4;
    const bayH = 3.8;
    const bayY = 2.65;
    const glassBackdropMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#274060'),
      emissive: new THREE.Color('#3b6998'),
      emissiveIntensity: 0.7,
      roughness: 0.18,
      metalness: 0.1,
    });
    addMesh(new THREE.PlaneGeometry(bayW, bayH), glassBackdropMat, 0, bayY, -halfD + 0.22);
    for (let mx = -bayW * 0.5; mx <= bayW * 0.5; mx += bayW / 4) {
      addMesh(new THREE.BoxGeometry(0.1, bayH + 0.12, 0.12), darkRigMat, mx, bayY, -halfD + 0.26);
    }
    for (let my = bayY - bayH * 0.5; my <= bayY + bayH * 0.5; my += bayH / 3) {
      addMesh(new THREE.BoxGeometry(bayW + 0.12, 0.1, 0.12), darkRigMat, 0, my, -halfD + 0.26);
    }
    for (const side of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const sx = side * (bayW * 0.5 + 0.55 + i * 0.46);
        if (Math.abs(sx) < halfW - 0.5) {
          addMesh(new THREE.BoxGeometry(0.22, 4.4, 0.14), trimMat, sx, 2.5, -halfD + 0.24);
        }
      }
      addMesh(new THREE.CylinderGeometry(0.45, 0.45, H - 0.4, 6), darkRigMat, side * (halfW - 0.55), (H - 0.4) * 0.5, -halfD + 0.55);
      addMesh(new THREE.CylinderGeometry(0.28, 0.35, 1.15, 10), darkRigMat, side * 5.2, 0.575, -halfD + 1.4);
      addMesh(new THREE.BoxGeometry(0.55, 0.75, 0.48), darkRigMat, side * 5.2, 1.48, -halfD + 1.4, 0, -side * 0.28, 0);
      addMesh(new THREE.CircleGeometry(0.16, 14), trimMat, side * 5.13, 1.44, -halfD + 1.65, 0, -side * 0.28, 0);
    }
  } else if (roomId === 'obsidian_soundstage') {
    const coveRadius = 2.2;
    const coveGeo = new THREE.CylinderGeometry(
      coveRadius,
      coveRadius,
      W - 0.4,
      16,
      1,
      true,
      Math.PI,
      Math.PI * 0.5
    );
    coveGeo.rotateZ(Math.PI / 2);
    const coveMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#202634'),
      roughness: 0.72,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    addMesh(coveGeo, coveMat, 0, coveRadius, -halfD + coveRadius + 0.18);

    for (const side of [-1, 1]) {
      addMesh(new THREE.CylinderGeometry(0.42, 0.5, 0.16, 12), darkRigMat, side * (halfW - 1.5), 0.08, -2.2);
      addMesh(new THREE.BoxGeometry(0.16, 3.8, 0.16), darkRigMat, side * (halfW - 1.5), 2.0, -2.2);
      addMesh(new THREE.BoxGeometry(0.09, 3.5, 0.09), fillDiffuserMat, side * (halfW - 1.42), 2.0, -2.12, 0, -side * 0.45, 0);
    }
  } else if (roomId === 'cathedral_hall') {
    const runnerMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#6b2d38'),
      roughness: 0.88,
      metalness: 0.02,
    });
    addMesh(new THREE.BoxGeometry(3.2, 0.025, D - 1.6), runnerMat, 0, 0.014, 0.2);

    for (const zCol of [-5.2, -1.2, 2.8]) {
      for (const side of [-1, 1]) {
        const cx = side * (halfW - 1.85);
        addMesh(new THREE.BoxGeometry(1.15, 0.55, 1.15), trimMat, cx, 0.275, zCol);
        addMesh(new THREE.CylinderGeometry(0.38, 0.44, H - 1.5, 12), wallMat, cx, (H - 1.5) * 0.5 + 0.55, zCol);
        addMesh(new THREE.BoxGeometry(1.05, 0.45, 1.05), trimMat, cx, H - 0.95, zCol);
      }
      addMesh(
        new THREE.TorusGeometry(halfW - 1.85, 0.18, 8, 24, Math.PI),
        trimMat,
        0,
        H - 2.6,
        zCol
      );
    }
    for (const lx of [-2.4, 0, 2.4]) {
      const hBay = lx === 0 ? 5.2 : 4.2;
      addMesh(new THREE.PlaneGeometry(1.35, hBay), keyDiffuserMat, lx, hBay * 0.5 + 1.1, -halfD + 0.22);
      addMesh(new THREE.BoxGeometry(1.52, hBay + 0.2, 0.08), trimMat, lx, hBay * 0.5 + 1.1, -halfD + 0.2);
    }
  } else {
    const riserMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#272930'),
      roughness: 0.76,
      metalness: 0.12,
    });
    addMesh(new THREE.BoxGeometry(7.2, 0.38, 3.4), riserMat, 0, 0.19, -halfD + 2.5);
    addMesh(new THREE.BoxGeometry(7.3, 0.06, 3.5), trimMat, 0, 0.39, -halfD + 2.5);

    for (const zFrame of [-4.8, -0.6, 3.6]) {
      for (const side of [-1, 1]) {
        const px = side * (halfW - 0.45);
        addMesh(new THREE.BoxGeometry(0.34, H - 0.4, 0.34), wallMat, px, (H - 0.4) * 0.5, zFrame);
        addMesh(
          new THREE.BoxGeometry(0.18, 1.6, 0.22),
          trimMat,
          px - side * 0.55,
          H - 1.35,
          zFrame,
          0,
          0,
          side * 0.65
        );
      }
      addMesh(new THREE.BoxGeometry(W - 0.6, 0.32, 0.28), wallMat, 0, H - 0.85, zFrame);
    }
    for (let bx = -5.5; bx <= 5.5; bx += 2.2) {
      addMesh(new THREE.SphereGeometry(0.11, 10, 8), keyDiffuserMat, bx, H - 1.12, -0.6);
    }
  }

  return group;
}

function selectAnimationClipForMark(
  clips: THREE.AnimationClip[],
  mark: StageCastMark
): THREE.AnimationClip | null {
  if (clips.length === 0) return null;
  if (
    typeof mark.customGlbClipIndex === 'number' &&
    mark.customGlbClipIndex >= 0 &&
    mark.customGlbClipIndex < clips.length
  ) {
    return clips[mark.customGlbClipIndex]!;
  }
  const needle =
    mark.motionMode === 'walk'
      ? /walk|run|locomot/i
      : mark.motionMode === 'surge'
        ? /surge|attack|action|flight/i
        : /breathe|idle|stand|rest/i;
  return clips.find((c) => needle.test(c.name)) ?? clips[0]!;
}

/**
 * Mounts all enabled floor-plan Cast Marks onto the stage (indoor floor y = 0 or outdoor terrain height)
 * with color-coded blocking rings, facing arrows, contact shadows, and INDEPENDENT per-actor rigged .GLBs
 * (`markGlbSlots[mark.id]`) or procedural semantic rigs.
 */
export function buildStageCastMarks3D(
  stage: CinemaStageConfig,
  grid: HeightfieldGrid,
  waterLevel: number,
  isSoftwareGl: boolean,
  customActorGenome?: SemanticGenome | null,
  importedGlb?: ImportedGlbAsset | null,
  markGlbSlots?: Record<string, ImportedGlbAsset>
): { group: THREE.Group; handles: StageMarkActorHandle[] } {
  const group = new THREE.Group();
  group.name = 'Cinema_StageCastMarks';
  const handles: StageMarkActorHandle[] = [];
  const compiledCache = new Map<string, ReturnType<typeof compileSemanticGenome>>();

  for (const mark of stage.marks) {
    if (!mark.enabled) continue;

    const floorY = resolveMarkFloorY(stage, mark.x, mark.z, grid, waterLevel);
    const rootGroup = new THREE.Group();
    rootGroup.name = `StageMark_${mark.id}`;
    rootGroup.position.set(mark.x, floorY, mark.z);
    rootGroup.rotation.y = (mark.yawDeg * Math.PI) / 180;

    // 1. Soft radial contact-shadow disc (y = +0.015, disjoint depth, zero Z-fight)
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1.05 * mark.scale, 20),
      shadowMat
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.015;
    rootGroup.add(shadowDisc);

    // 2. Floor-Plan Blocking Mark Ring + Facing Direction Tick (y = +0.026)
    const isSelected = stage.selectedMarkId === mark.id;
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(mark.badgeColorHex),
      transparent: true,
      opacity: isSelected ? 0.92 : 0.58,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const ringMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.92 * mark.scale, 1.06 * mark.scale, 28),
      ringMat
    );
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.026;
    rootGroup.add(ringMesh);

    const arrowGeo = new THREE.ConeGeometry(0.2 * mark.scale, 0.42 * mark.scale, 3);
    arrowGeo.rotateX(Math.PI / 2);
    const arrowMesh = new THREE.Mesh(arrowGeo, ringMat);
    arrowMesh.position.set(0, 0.03, 1.24 * mark.scale);
    rootGroup.add(arrowMesh);

    // 3. Per-Actor Rigged .GLB Slot (Lead, Co-Star, Backline, Prop) OR Sculpted Rig
    const actorPivot = new THREE.Group();
    rootGroup.add(actorPivot);

    const dedicatedMarkGlb = markGlbSlots?.[mark.id] ?? null;
    const activeGlbForMark =
      mark.actorSource === 'custom_glb' && dedicatedMarkGlb
        ? dedicatedMarkGlb
        : mark.actorSource === 'staged_sculpt'
          ? dedicatedMarkGlb ?? importedGlb ?? null
          : null;

    if (activeGlbForMark) {
      const glbClone = cloneNormalizedGlb(activeGlbForMark, 2.15 * mark.scale);
      glbClone.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = !isSoftwareGl;
          child.receiveShadow = !isSoftwareGl;
        }
      });
      actorPivot.add(glbClone);

      let mixer: THREE.AnimationMixer | null = null;
      let clipDuration = 0;
      const chosenClip = selectAnimationClipForMark(
        activeGlbForMark.animations,
        mark
      );
      if (chosenClip && chosenClip.duration > 0) {
        mixer = new THREE.AnimationMixer(glbClone);
        const action = mixer.clipAction(chosenClip);
        action.play();
        clipDuration = chosenClip.duration;
        mixer.setTime(0);
      }

      group.add(rootGroup);
      handles.push({
        mark,
        rootGroup,
        actorPivot,
        mixer,
        clipDuration,
        parts: [],
        assemblyCenterZ: 0,
      });
      continue;
    }

    const resolvedSource =
      mark.actorSource === 'custom_glb' ? 'staged_sculpt' : mark.actorSource;

    const cacheKey =
      resolvedSource === 'staged_sculpt' && customActorGenome
        ? `custom_${customActorGenome.id}`
        : resolvedSource === 'staged_sculpt'
          ? 'default_sculpt'
          : resolvedSource;

    let assembly = compiledCache.get(cacheKey);
    if (!assembly) {
      const archetypeAliasMap: Record<string, string> = {
        mantis_automaton: 'mantis_automaton',
        valkyrie_vtol: 'valkyrie_vtol',
        kestrel_mech: 'kestrel_walker',
        alpine_stag: 'alpine_stag',
        monolith_sentinel: 'monolith_vessel',
      };
      const resolvedId = archetypeAliasMap[resolvedSource] ?? resolvedSource;
      const arch =
        resolvedSource === 'staged_sculpt' && customActorGenome
          ? customActorGenome
          : SEED_ARCHETYPES.find((a) => a.id === resolvedId) ??
            SEED_ARCHETYPES[0];
      assembly = compileSemanticGenome(arch, undefined, 'hybrid');
      compiledCache.set(cacheKey, assembly);
    }

    const minY = assembly.bounds.min[1];
    const groundLift = -minY * mark.scale;
    actorPivot.position.y = Math.max(0, groundLift);
    actorPivot.scale.setScalar(mark.scale);

    const parts: StageMarkActorHandle['parts'] = [];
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
      actorPivot.add(pivotGroup);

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

    group.add(rootGroup);
    handles.push({
      mark,
      rootGroup,
      actorPivot,
      parts,
      assemblyCenterZ: assembly.bounds.center[2],
    });
  }

  return { group, handles };
}

/**
 * Animates per-actor rigged SkinnedMesh AnimationMixers OR procedural kinetic rigs
 * deterministically at worldTimeSec (so live playback and AOV control_video match frame-for-frame).
 */
export function updateStageCastActorsFrame(
  handles: StageMarkActorHandle[],
  worldTimeSec: number,
  bpm: number
): void {
  const beatHz = Math.min(3.0, Math.max(0.8, bpm / 60));
  for (let i = 0; i < handles.length; i++) {
    const h = handles[i]!;
    const phaseOffset = i * 1.15;

    if (h.mixer && h.clipDuration && h.clipDuration > 0) {
      const speedScale = h.mark.motionMode === 'surge' ? 1.35 : h.mark.motionMode === 'walk' ? 1.0 : 0.72;
      const loopedT = ((worldTimeSec * speedScale + i * 0.37) % h.clipDuration + h.clipDuration) % h.clipDuration;
      h.mixer.setTime(loopedT);
      continue;
    }

    if (h.parts.length === 0) {
      // Static GLB without skeletal clips gets subtle beat breathing sway
      const sway = Math.sin(worldTimeSec * beatHz * Math.PI + phaseOffset) * 0.03;
      h.actorPivot.rotation.y = sway;
      continue;
    }

    const amp = h.mark.motionMode === 'idle' ? 0.28 : 0.85;
    const mode = h.mark.motionMode === 'idle' ? 'walk' : h.mark.motionMode;
    const kineticPhase = (worldTimeSec * beatHz * Math.PI + phaseOffset) % (Math.PI * 2);

    for (const p of h.parts) {
      const xf = evaluatePartKineticTransform(
        p.meta,
        mode,
        kineticPhase,
        amp,
        h.assemblyCenterZ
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
}
