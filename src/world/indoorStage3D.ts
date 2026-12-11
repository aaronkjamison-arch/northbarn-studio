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
import type { EvaluatedActorFrame } from './filmDirectorStudio';
import type { HeightfieldGrid } from './terrainSolver';
import { resolveActorArchetypeId } from './worldGenome';

export interface DiscoveredHumanoidRig {
  bones: {
    jaw?: THREE.Bone;
    head?: THREE.Bone;
    neck?: THREE.Bone;
    spine1?: THREE.Bone;
    spine2?: THREE.Bone;
    leftArm?: THREE.Bone;
    leftForeArm?: THREE.Bone;
    rightArm?: THREE.Bone;
    rightForeArm?: THREE.Bone;
    leftBrow?: THREE.Bone;
    rightBrow?: THREE.Bone;
  };
  restQuats: Map<THREE.Bone, THREE.Quaternion>;
  morphTargets: Array<{
    mesh: THREE.Mesh;
    jawOpenIdx?: number;
    spreadIdx?: number;
    puckerIdx?: number;
    browUpIdx?: number;
  }>;
}

export type UnresolvedStageMarkReason =
  | 'missing_custom_glb'
  | 'missing_staged_sculpt'
  | 'unknown_actor_source';

export interface UnresolvedStageMark {
  markId: string;
  roleLabel: string;
  actorSource: string;
  enabled: boolean;
  reason: UnresolvedStageMarkReason;
  customGlbName?: string;
}

export interface StageMarkActorHandle {
  mark: StageCastMark;
  rootGroup: THREE.Group;
  actorPivot: THREE.Group;
  basePivotY: number;
  ringMat?: THREE.MeshBasicMaterial;
  vocalRingMesh?: THREE.Mesh;
  humanoidRig?: DiscoveredHumanoidRig;
  mixer?: THREE.AnimationMixer | null;
  clipDuration?: number;
  glbClips?: THREE.AnimationClip[];
  activeClip?: THREE.AnimationClip | null;
  parts: Array<{
    pivotGroup: THREE.Group;
    rootPos: [number, number, number];
    meta: PartKineticMeta;
  }>;
  assemblyCenterZ: number;
}

export interface StageCastStructuralSignatureInput {
  marks: StageCastMark[];
  customActorGenome?: SemanticGenome | null;
  importedGlb?: ImportedGlbAsset | null;
  markGlbSlots?: Record<string, ImportedGlbAsset>;
  isSoftwareGl: boolean;
  requireCharacterGlb?: boolean;
}

/**
 * Deterministic structural cast identity signature.
 * Hashes ONLY inputs that require tearing down and rebuilding Three.js cast geometry/materials.
 * Explicitly excludes transient state (`beatNumber`, `sceneKey`, `selectedMarkId`, `beatFx`,
 * `enabled`, `x`, `z`, `yawDeg`, `motionMode`, `mode`, `roomId`, `grid`, `waterLevel`).
 */
export function computeStageCastStructuralSignature(
  input: StageCastStructuralSignatureInput
): string {
  const glbKeys = Object.keys(input.markGlbSlots ?? {})
    .sort()
    .map((k) => `${k}:${input.markGlbSlots?.[k]?.filename ?? ''}`)
    .join('|');
  const markKeys = input.marks
    .map(
      (m) =>
        `${m.id}|${m.actorSource}|${m.scale}|${m.badgeColorHex}|${
          typeof m.customGlbClipIndex === 'number'
            ? m.customGlbClipIndex
            : 'auto'
        }`
    )
    .join(',');
  return [
    input.isSoftwareGl ? 'sw1' : 'sw0',
    input.requireCharacterGlb ? 'req1' : 'req0',
    input.customActorGenome?.id ?? 'seed',
    input.importedGlb?.filename ?? 'none',
    glbKeys,
    markKeys,
  ].join('::');
}

/**
 * Strictly suppresses marks that require a dedicated rigged `.GLB` slot when none is assigned,
 * ensuring placeholder archetypes never become visible during either initial build or pose sync.
 */
export function sanitizeStageConfigForGlbSlots(
  stage: CinemaStageConfig,
  markGlbSlots?: Record<string, ImportedGlbAsset>,
  requireCharacterGlb = false
): CinemaStageConfig {
  return {
    ...stage,
    marks: stage.marks.map((m) => {
      const requiresSlotGlb =
        m.actorSource === 'custom_glb' || requireCharacterGlb;
      if (m.enabled && requiresSlotGlb && !markGlbSlots?.[m.id]) {
        return { ...m, enabled: false };
      }
      return m;
    }),
  };
}

const _deltaQuat = new THREE.Quaternion();
const _deltaEuler = new THREE.Euler();

function discoverHumanoidRigOnObject(root: THREE.Object3D): DiscoveredHumanoidRig {
  const bones: DiscoveredHumanoidRig['bones'] = {};
  const restQuats = new Map<THREE.Bone, THREE.Quaternion>();
  const morphTargets: DiscoveredHumanoidRig['morphTargets'] = [];

  root.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      const b = obj as THREE.Bone;
      const n = b.name.toLowerCase();
      const save = (key: keyof DiscoveredHumanoidRig['bones']) => {
        if (!bones[key]) {
          bones[key] = b;
          restQuats.set(b, b.quaternion.clone());
        }
      };
      if (/jaw|chin/.test(n)) save('jaw');
      else if (/(^|[_:])head$/.test(n) || n === 'head') save('head');
      else if (/neck/.test(n)) save('neck');
      else if (/spine2|upperchest|chest/.test(n)) save('spine2');
      else if (/spine1|spine/.test(n)) save('spine1');
      else if (/leftforearm|forearm_l|lowerarm_l/.test(n)) save('leftForeArm');
      else if (/rightforearm|forearm_r|lowerarm_r/.test(n)) save('rightForeArm');
      else if (/leftarm|upperarm_l|arm_l/.test(n)) save('leftArm');
      else if (/rightarm|upperarm_r|arm_r/.test(n)) save('rightArm');
      else if (/lefteyebrowinner|brow.*l/.test(n)) save('leftBrow');
      else if (/righteyebrowinner|brow.*r/.test(n)) save('rightBrow');
    }

    if (obj instanceof THREE.Mesh && obj.morphTargetDictionary && obj.morphTargetInfluences) {
      const dict = obj.morphTargetDictionary;
      const findKey = (re: RegExp): number | undefined => {
        const hit = Object.keys(dict).find((k) => re.test(k));
        return hit !== undefined ? dict[hit] : undefined;
      };
      const jawOpenIdx = findKey(/jawopen|mouthopen|viseme_aa|vrc\.v_aa/i);
      const spreadIdx = findKey(/mouthsmile|mouthstretch|viseme_e|vrc\.v_e/i);
      const puckerIdx = findKey(/mouthpucker|mouthfunnel|viseme_o|viseme_u/i);
      const browUpIdx = findKey(/browinnerup|browouterup/i);
      if (
        jawOpenIdx !== undefined ||
        spreadIdx !== undefined ||
        puckerIdx !== undefined ||
        browUpIdx !== undefined
      ) {
        morphTargets.push({ mesh: obj, jawOpenIdx, spreadIdx, puckerIdx, browUpIdx });
      }
    }
  });

  return { bones, restQuats, morphTargets };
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
  markGlbSlots?: Record<string, ImportedGlbAsset>,
  includeAllMarks = false
): {
  group: THREE.Group;
  handles: StageMarkActorHandle[];
  unresolvedMarks: UnresolvedStageMark[];
} {
  const group = new THREE.Group();
  group.name = 'Cinema_StageCastMarks';
  const handles: StageMarkActorHandle[] = [];
  const unresolvedMarks: UnresolvedStageMark[] = [];
  const compiledCache = new Map<string, ReturnType<typeof compileSemanticGenome>>();

  for (const mark of stage.marks) {
    if (!mark.enabled && !includeAllMarks) continue;

    const dedicatedMarkGlb = markGlbSlots?.[mark.id] ?? null;
    const activeGlbForMark =
      mark.actorSource === 'custom_glb'
        ? dedicatedMarkGlb
        : mark.actorSource === 'staged_sculpt'
          ? dedicatedMarkGlb ?? importedGlb ?? null
          : null;

    let resolvedArchetype: SemanticGenome | null = null;
    let resolvedCacheKey: string | null = null;

    if (!activeGlbForMark) {
      if (mark.actorSource === 'custom_glb') {
        const unresolved: UnresolvedStageMark = {
          markId: mark.id,
          roleLabel: mark.roleLabel,
          actorSource: mark.actorSource,
          enabled: mark.enabled,
          reason: 'missing_custom_glb',
          ...(mark.customGlbName ? { customGlbName: mark.customGlbName } : {}),
        };
        unresolvedMarks.push(unresolved);
        console.warn(
          `[indoorStage3D] Skipping cast mark "${mark.id}" (${mark.roleLabel}): actorSource "custom_glb" has no assigned GLB slot.`,
          unresolved
        );
        continue;
      }

      if (mark.actorSource === 'staged_sculpt') {
        if (!customActorGenome) {
          const unresolved: UnresolvedStageMark = {
            markId: mark.id,
            roleLabel: mark.roleLabel,
            actorSource: mark.actorSource,
            enabled: mark.enabled,
            reason: 'missing_staged_sculpt',
          };
          unresolvedMarks.push(unresolved);
          console.warn(
            `[indoorStage3D] Skipping cast mark "${mark.id}" (${mark.roleLabel}): actorSource "staged_sculpt" has no customActorGenome or GLB asset.`,
            unresolved
          );
          continue;
        }
        resolvedArchetype = customActorGenome;
        resolvedCacheKey = `custom_${customActorGenome.id}`;
      } else {
        const resolvedId = resolveActorArchetypeId(mark.actorSource);
        const seedArch = resolvedId
          ? SEED_ARCHETYPES.find((a) => a.id === resolvedId) ?? null
          : null;
        if (!resolvedId || !seedArch) {
          const unresolved: UnresolvedStageMark = {
            markId: mark.id,
            roleLabel: mark.roleLabel,
            actorSource: String(mark.actorSource),
            enabled: mark.enabled,
            reason: 'unknown_actor_source',
          };
          unresolvedMarks.push(unresolved);
          console.warn(
            `[indoorStage3D] Skipping cast mark "${mark.id}" (${mark.roleLabel}): unknown actorSource "${String(mark.actorSource)}".`,
            unresolved
          );
          continue;
        }
        resolvedArchetype = seedArch;
        resolvedCacheKey = resolvedId;
      }
    }

    const floorY = resolveMarkFloorY(stage, mark.x, mark.z, grid, waterLevel);
    const rootGroup = new THREE.Group();
    rootGroup.name = `StageMark_${mark.id}`;
    rootGroup.visible = mark.enabled;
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

    // Subtle floor vocal-resonance halo (lights up cleanly only when singing/talking in Director mode)
    const vocalRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(mark.badgeColorHex),
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const vocalRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(1.12 * mark.scale, 1.24 * mark.scale, 28),
      vocalRingMat
    );
    vocalRingMesh.rotation.x = -Math.PI / 2;
    vocalRingMesh.position.y = 0.032;
    rootGroup.add(vocalRingMesh);

    if (activeGlbForMark) {
      const glbClone = cloneNormalizedGlb(activeGlbForMark, 2.15 * mark.scale);
      glbClone.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = !isSoftwareGl;
          child.receiveShadow = !isSoftwareGl;
        }
      });
      const humanoidRig = discoverHumanoidRigOnObject(glbClone);
      actorPivot.add(glbClone);

      let mixer: THREE.AnimationMixer | null = null;
      let clipDuration = 0;
      let activeClip: THREE.AnimationClip | null = null;
      const glbClips = activeGlbForMark.animations ?? [];
      const chosenClip = selectAnimationClipForMark(glbClips, mark);
      if (glbClips.some((c) => c.duration > 0)) {
        mixer = new THREE.AnimationMixer(glbClone);
        if (chosenClip && chosenClip.duration > 0) {
          const action = mixer.clipAction(chosenClip);
          action.play();
          clipDuration = chosenClip.duration;
          activeClip = chosenClip;
          mixer.setTime(0);
        }
      }

      group.add(rootGroup);
      handles.push({
        mark,
        rootGroup,
        actorPivot,
        basePivotY: 0,
        ringMat,
        vocalRingMesh,
        humanoidRig,
        mixer,
        clipDuration,
        glbClips,
        activeClip,
        parts: [],
        assemblyCenterZ: 0,
      });
      continue;
    }

    const cacheKey = resolvedCacheKey!;
    let assembly = compiledCache.get(cacheKey);
    if (!assembly) {
      assembly = compileSemanticGenome(resolvedArchetype!, undefined, 'hybrid');
      compiledCache.set(cacheKey, assembly);
    }

    const minY = assembly.bounds.min[1];
    const groundLift = Math.max(0, -minY * mark.scale);
    actorPivot.position.y = groundLift;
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
      basePivotY: groundLift,
      ringMat,
      vocalRingMesh,
      parts,
      assemblyCenterZ: assembly.bounds.center[2],
    });
  }

  return { group, handles, unresolvedMarks };
}

/**
 * Updates existing cast mark handles in place without allocating geometry or materials.
 * Syncs mark metadata, visibility, floor height, position, yaw, selection ring opacity,
 * and rigged GLB animation clip selection when `motionMode` changes with `customGlbClipIndex` unset.
 */
export function syncStageCastMarksPose3D(
  handles: StageMarkActorHandle[],
  stage: CinemaStageConfig,
  grid: HeightfieldGrid,
  waterLevel: number
): void {
  for (let i = 0; i < handles.length; i++) {
    const handle = handles[i]!;
    let nextMark: StageCastMark | undefined;
    for (let j = 0; j < stage.marks.length; j++) {
      const candidate = stage.marks[j]!;
      if (candidate.id === handle.mark.id) {
        nextMark = candidate;
        break;
      }
    }
    if (!nextMark) {
      handle.rootGroup.visible = false;
      continue;
    }

    handle.mark = nextMark;
    handle.rootGroup.visible = nextMark.enabled;

    const floorY = resolveMarkFloorY(
      stage,
      nextMark.x,
      nextMark.z,
      grid,
      waterLevel
    );
    handle.rootGroup.position.set(nextMark.x, floorY, nextMark.z);
    handle.rootGroup.rotation.y = (nextMark.yawDeg * Math.PI) / 180;

    if (handle.ringMat) {
      handle.ringMat.opacity =
        stage.selectedMarkId === nextMark.id ? 0.92 : 0.58;
    }

    if (
      handle.mixer &&
      handle.glbClips &&
      handle.glbClips.length > 0 &&
      nextMark.customGlbClipIndex === undefined
    ) {
      const nextClip = selectAnimationClipForMark(handle.glbClips, nextMark);
      if (nextClip !== handle.activeClip) {
        if (handle.activeClip) {
          handle.mixer.clipAction(handle.activeClip).stop();
        }
        handle.activeClip = nextClip;
        if (nextClip && nextClip.duration > 0) {
          const nextAction = handle.mixer.clipAction(nextClip);
          nextAction.reset();
          nextAction.play();
          handle.clipDuration = nextClip.duration;
          handle.mixer.setTime(0);
        } else {
          handle.clipDuration = 0;
        }
      }
    }
  }
}

function applyAdditiveBoneEuler(
  bone: THREE.Bone | undefined,
  rx: number,
  ry: number,
  rz: number,
  restQuats?: Map<THREE.Bone, THREE.Quaternion>,
  resetToRestFirst = false
): void {
  if (!bone) return;
  if (resetToRestFirst && restQuats?.has(bone)) {
    bone.quaternion.copy(restQuats.get(bone)!);
  }
  _deltaEuler.set(rx, ry, rz, 'XYZ');
  _deltaQuat.setFromEuler(_deltaEuler);
  bone.quaternion.multiply(_deltaQuat);
}

/**
 * Animates per-actor rigged SkinnedMesh AnimationMixers OR procedural kinetic rigs
 * deterministically at worldTimeSec — plus full Film Director waypoint movement,
 * camera/partner head gaze-lock, and 79-bone jaw/lip/brow/breath/gesture singing & talking articulation!
 */
export function updateStageCastActorsFrame(
  handles: StageMarkActorHandle[],
  worldTimeSec: number,
  bpm: number,
  directedActors?: Record<string, EvaluatedActorFrame> | null,
  resolveFloorY?: (x: number, z: number) => number
): void {
  const beatHz = Math.min(3.0, Math.max(0.8, bpm / 60));
  for (let i = 0; i < handles.length; i++) {
    const h = handles[i]!;
    const phaseOffset = i * 1.15;
    const dir = directedActors?.[h.mark.id];

    if (dir) {
      h.rootGroup.visible = dir.enabled;
      if (!dir.enabled) continue;
      const fy = resolveFloorY ? resolveFloorY(dir.x, dir.z) : h.rootGroup.position.y;
      h.rootGroup.position.set(dir.x, fy, dir.z);
      h.rootGroup.rotation.y = (dir.yawDeg * Math.PI) / 180;
    } else {
      h.rootGroup.visible = h.mark.enabled;
      if (!h.mark.enabled) continue;
    }

    // Subtle floor vocal ring feedback during singing/talking
    if (h.vocalRingMesh) {
      const mat = h.vocalRingMesh.material as THREE.MeshBasicMaterial;
      if (dir && dir.viseme.isVoicing) {
        mat.opacity = 0.28 + dir.viseme.jawOpen01 * 0.52;
        const pulseScale = 1 + dir.viseme.jawOpen01 * 0.14;
        h.vocalRingMesh.scale.set(pulseScale, pulseScale, 1);
      } else {
        mat.opacity = 0;
      }
    }

    const effectiveMotion = dir
      ? dir.isLocomoting || dir.action === 'walk'
        ? 'walk'
        : dir.action === 'surge'
          ? 'surge'
          : 'idle'
      : h.mark.motionMode;

    if (h.mixer && h.clipDuration && h.clipDuration > 0) {
      const speedScale =
        effectiveMotion === 'surge'
          ? 1.35
          : effectiveMotion === 'walk'
            ? Math.max(0.9, Math.min(1.45, (dir?.travelSpeedMps ?? 1.0) * 0.85))
            : 0.72;
      const loopedT =
        (((worldTimeSec * speedScale + i * 0.37) % h.clipDuration) +
          h.clipDuration) %
        h.clipDuration;
      h.mixer.setTime(loopedT);
    }

    // Apply 79-bone facial lip-sync, gaze-lock, vocal breath, and arm gestures on rigged .GLB actors
    if (h.humanoidRig && dir) {
      const { bones, restQuats, morphTargets } = h.humanoidRig;
      const resetFirst = !h.mixer;
      const v = dir.viseme;
      const gestureWave = Math.sin(worldTimeSec * beatHz * Math.PI + phaseOffset);
      const gestureCos = Math.cos(worldTimeSec * beatHz * Math.PI * 0.5 + phaseOffset);

      // Neck & Head gaze toward camera/partner + rhythmic nod
      applyAdditiveBoneEuler(
        bones.neck,
        dir.headLookPitchRad * 0.35,
        dir.headLookYawRad * 0.4,
        0,
        restQuats,
        resetFirst
      );
      applyAdditiveBoneEuler(
        bones.head,
        dir.headLookPitchRad * 0.65,
        dir.headLookYawRad * 0.6,
        v.isVoicing ? gestureWave * 0.04 : 0,
        restQuats,
        resetFirst
      );

      // Jaw phoneme-to-viseme opening (0 .. ~25 deg)
      applyAdditiveBoneEuler(
        bones.jaw,
        v.jawOpen01 * 0.42,
        0,
        0,
        restQuats,
        resetFirst
      );

      // Expressive eyebrows
      applyAdditiveBoneEuler(
        bones.leftBrow,
        -v.browLift01 * 0.12,
        0,
        v.browLift01 * 0.08,
        restQuats,
        resetFirst
      );
      applyAdditiveBoneEuler(
        bones.rightBrow,
        -v.browLift01 * 0.12,
        0,
        -v.browLift01 * 0.08,
        restQuats,
        resetFirst
      );

      // Chest / Spine vocal breathing & kneel/lean posture
      const kneelLean = dir.action === 'kneel' ? 0.25 : 0;
      applyAdditiveBoneEuler(
        bones.spine1,
        kneelLean - v.chestBreath01 * 0.05,
        0,
        0,
        restQuats,
        resetFirst
      );
      applyAdditiveBoneEuler(
        bones.spine2,
        -v.chestBreath01 * 0.06,
        dir.action === 'turn_to_partner' ? dir.headLookYawRad * 0.25 : 0,
        0,
        restQuats,
        resetFirst
      );

      // Singing / Talking / Reach expressive arm choreography
      if (
        dir.action === 'sing_perform' ||
        dir.action === 'talk_gesture' ||
        dir.action === 'reach'
      ) {
        const gAmp =
          dir.action === 'reach'
            ? 0.85
            : Math.max(0.35, v.gestureAmp01);
        applyAdditiveBoneEuler(
          bones.rightArm,
          -0.45 * gAmp + gestureWave * 0.14 * gAmp,
          0,
          -0.18 * gAmp,
          restQuats,
          resetFirst
        );
        applyAdditiveBoneEuler(
          bones.rightForeArm,
          -0.65 * gAmp + gestureCos * 0.2 * gAmp,
          0.2 * gAmp,
          0,
          restQuats,
          resetFirst
        );
        applyAdditiveBoneEuler(
          bones.leftArm,
          -0.28 * gAmp - gestureWave * 0.12 * gAmp,
          0,
          0.16 * gAmp,
          restQuats,
          resetFirst
        );
        applyAdditiveBoneEuler(
          bones.leftForeArm,
          -0.42 * gAmp - gestureCos * 0.18 * gAmp,
          -0.15 * gAmp,
          0,
          restQuats,
          resetFirst
        );
      }

      // Blendshape / MorphTarget visemes if present on imported VRM/ReadyPlayerMe/Blender GLBs
      for (const mt of morphTargets) {
        const inf = mt.mesh.morphTargetInfluences;
        if (!inf) continue;
        if (mt.jawOpenIdx !== undefined) inf[mt.jawOpenIdx] = v.jawOpen01;
        if (mt.spreadIdx !== undefined) inf[mt.spreadIdx] = v.lipSpread01;
        if (mt.puckerIdx !== undefined) inf[mt.puckerIdx] = v.lipPucker01;
        if (mt.browUpIdx !== undefined) inf[mt.browUpIdx] = v.browLift01;
      }
    }

    if (h.mixer && h.clipDuration && h.clipDuration > 0) {
      continue;
    }

    if (h.parts.length === 0) {
      const sway = Math.sin(worldTimeSec * beatHz * Math.PI + phaseOffset) * 0.03;
      h.actorPivot.rotation.y = dir ? dir.headLookYawRad * 0.25 + sway : sway;
      continue;
    }

    // Procedural Semantic Rig Articulation (also responds to Director walk, gaze, singing/talking visemes & gestures!)
    const amp =
      effectiveMotion === 'idle'
        ? dir?.viseme.isVoicing
          ? 0.45
          : 0.28
        : 0.88;
    const mode = effectiveMotion === 'idle' ? 'breathe' : effectiveMotion;
    const kineticPhase = (worldTimeSec * beatHz * Math.PI + phaseOffset) % (Math.PI * 2);

    h.actorPivot.position.y =
      dir?.action === 'kneel' ? h.basePivotY * 0.72 : h.basePivotY;

    for (const p of h.parts) {
      const xf = evaluatePartKineticTransform(
        p.meta,
        mode,
        kineticPhase,
        amp,
        h.assemblyCenterZ
      );

      let extraRx = 0;
      let extraRy = 0;
      let extraRz = 0;
      let extraSy = 1;

      if (dir) {
        const v = dir.viseme;
        if (p.meta.role === 'sensor' || p.meta.role === 'crest') {
          // Head gaze toward camera/partner + phoneme jaw/head articulation
          extraRy = dir.headLookYawRad * 0.85;
          extraRx = dir.headLookPitchRad + v.jawOpen01 * 0.22;
          extraSy = 1 + v.jawOpen01 * 0.14;
        } else if (p.meta.role === 'core') {
          // Ribcage vocal breathing
          extraSy = 1 + v.chestBreath01 * 0.05;
        } else if (
          p.meta.role === 'appendage' &&
          (dir.action === 'sing_perform' ||
            dir.action === 'talk_gesture' ||
            dir.action === 'reach')
        ) {
          const side = p.meta.rootPos[0] < -0.02 || p.meta.isMirrored ? -1 : 1;
          const gWave = Math.sin(worldTimeSec * beatHz * Math.PI + side);
          extraRx = -0.38 - gWave * 0.22;
          extraRz = side * (0.2 + v.jawOpen01 * 0.18);
        }
      }

      p.pivotGroup.position.set(
        p.rootPos[0] + xf.offset[0],
        p.rootPos[1] + xf.offset[1],
        p.rootPos[2] + xf.offset[2]
      );
      p.pivotGroup.rotation.set(
        xf.rotation[0] + extraRx,
        xf.rotation[1] + extraRy,
        xf.rotation[2] + extraRz
      );
      p.pivotGroup.scale.set(
        xf.scale[0],
        xf.scale[1] * extraSy,
        xf.scale[2]
      );
    }
  }
}
