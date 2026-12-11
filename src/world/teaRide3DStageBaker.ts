import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { ImportedGlbAsset } from '../engine/importedGlbStore';
import type { SemanticGenome } from '../engine/semanticGenome';
import type { FilmSceneBlockCard } from '../hub/northBarnStudioStore';
import { createFusedDepthNormalAovMaterial } from './beatFx3D';
import {
  type CinemaStageConfig,
  type StageCastMark,
} from './cinemaStageStudio';
import {
  buildStageCastMarks3D,
  computeStageCastStructuralSignature,
  syncStageCastMarksPose3D,
  updateStageCastActorsFrame,
  type StageMarkActorHandle,
} from './indoorStage3D';
import type { HeightfieldGrid } from './terrainSolver';

export type CaptureAspect = '16:9' | '9:16';

export interface Beat3DSnapBundle {
  beatNumber: number;
  aspect?: CaptureAspect;
  fovDeg?: number;
  targetResolution?: '3840x2160' | '1080x1920';
  start3DSnapUrl: string;
  end3DSnapUrl: string;
  aov3DSnapUrl: string;
  startZ: number;
  endZ: number;
}

export interface RecordedBeatControlVideo {
  aspect?: CaptureAspect;
  fovDeg?: number;
  targetResolution?: '3840x2160' | '1080x1920';
  dataUrl: string;
  objectUrl: string;
  blob?: Blob;
  filename: string;
  durationSec: number;
  fps: number;
  frameCount: number;
  byteLength: number;
}

export interface TeaRide3DStageCastInputs {
  stageConfig: CinemaStageConfig;
  customActorGenome?: SemanticGenome | null;
  importedGlb?: ImportedGlbAsset | null;
  markGlbSlots?: Record<string, ImportedGlbAsset>;
}

export function requireStageConfigForBeat(
  stageConfig: CinemaStageConfig | undefined,
  beatScene: Pick<FilmSceneBlockCard, 'beatNumber' | 'sceneKey'>
): CinemaStageConfig {
  if (!stageConfig) {
    throw new Error(
      `Missing stageConfig in TeaRide3DStageCastInputs for Beat ${beatScene.beatNumber} ("${beatScene.sceneKey}").`
    );
  }
  return stageConfig;
}

export interface SnapViewportRect {
  /** Whether the WebGL backing buffer is large enough to scope directly to snapW x snapH. */
  canScope: boolean;
  /** CSS/logical viewport & scissor X (bottom-left origin for Three.js setViewport/setScissor). */
  x: number;
  /** CSS/logical viewport & scissor Y (bottom-left origin for Three.js setViewport/setScissor). */
  y: number;
  /** CSS/logical viewport & scissor width. */
  width: number;
  /** CSS/logical viewport & scissor height. */
  height: number;
  /** Backing-buffer source X for 2D drawImage (top-left origin). */
  srcX: number;
  /** Backing-buffer source Y for 2D drawImage (top-left origin). */
  srcY: number;
  /** Backing-buffer source width for 2D drawImage. */
  srcWidth: number;
  /** Backing-buffer source height for 2D drawImage. */
  srcHeight: number;
}

export function computeSnapViewportRect(
  bufferWidth: number,
  bufferHeight: number,
  pixelRatio: number,
  snapWidth: number,
  snapHeight: number
): SnapViewportRect {
  const safeBufferW = Math.max(0, Math.floor(bufferWidth));
  const safeBufferH = Math.max(0, Math.floor(bufferHeight));
  const safeDpr =
    Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const safeSnapW = Math.max(1, Math.floor(snapWidth));
  const safeSnapH = Math.max(1, Math.floor(snapHeight));

  if (safeBufferW < safeSnapW || safeBufferH < safeSnapH) {
    return {
      canScope: false,
      x: 0,
      y: 0,
      width: safeBufferW / safeDpr,
      height: safeBufferH / safeDpr,
      srcX: 0,
      srcY: 0,
      srcWidth: safeBufferW,
      srcHeight: safeBufferH,
    };
  }

  return {
    canScope: true,
    x: 0,
    y: (safeBufferH - safeSnapH) / safeDpr,
    width: safeSnapW / safeDpr,
    height: safeSnapH / safeDpr,
    srcX: 0,
    srcY: 0,
    srcWidth: safeSnapW,
    srcHeight: safeSnapH,
  };
}

export interface BeatSnapPassRuntime<
  TScene extends {
    background: THREE.Color | THREE.Texture | THREE.CubeTexture | null;
    overrideMaterial: THREE.Material | null;
  } = {
    background: THREE.Color | THREE.Texture | THREE.CubeTexture | null;
    overrideMaterial: THREE.Material | null;
  },
  TCamera extends {
    aspect: number;
    fov: number;
    updateProjectionMatrix: () => void;
  } = {
    aspect: number;
    fov: number;
    updateProjectionMatrix: () => void;
  },
  TDomElement extends { width: number; height: number } = {
    width: number;
    height: number;
  },
> {
  renderer: {
    domElement: TDomElement;
    getPixelRatio: () => number;
    getViewport: (target: THREE.Vector4) => THREE.Vector4;
    getScissor: (target: THREE.Vector4) => THREE.Vector4;
    getScissorTest: () => boolean;
    setViewport: (
      x: number | THREE.Vector4,
      y?: number,
      width?: number,
      height?: number
    ) => void;
    setScissor: (
      x: number | THREE.Vector4,
      y?: number,
      width?: number,
      height?: number
    ) => void;
    setScissorTest: (enable: boolean) => void;
    render: (scene: TScene, camera: TCamera) => void;
  };
  scene3D: TScene;
  camera: TCamera;
  aovOverrideMat: THREE.Material;
  snapCanvas: {
    width: number;
    height: number;
    toDataURL: (type?: string, quality?: number) => string;
  };
  snapCtx: {
    clearRect: (x: number, y: number, w: number, h: number) => void;
    drawImage: {
      (
        image: TDomElement,
        dx: number,
        dy: number,
        dw: number,
        dh: number
      ): void;
      (
        image: TDomElement,
        sx: number,
        sy: number,
        sw: number,
        sh: number,
        dx: number,
        dy: number,
        dw: number,
        dh: number
      ): void;
    };
  };
  origW: number;
  origH: number;
  beatScene: FilmSceneBlockCard;
  latestBpm: number;
  applyScenePoseImmediate: (
    beatScene: FilmSceneBlockCard,
    progress01: number,
    worldTimeSec: number,
    bpm: number
  ) => { fovDeg: number; zMeters: number; yawDeg: number };
  drawMasterNow: () => void;
  opts?: { aspect?: CaptureAspect; restoreMaster?: boolean };
}

export function runBeatSnapPasses<
  TScene extends {
    background: THREE.Color | THREE.Texture | THREE.CubeTexture | null;
    overrideMaterial: THREE.Material | null;
  },
  TCamera extends {
    aspect: number;
    fov: number;
    updateProjectionMatrix: () => void;
  },
  TDomElement extends { width: number; height: number },
>(rt: BeatSnapPassRuntime<TScene, TCamera, TDomElement>): Beat3DSnapBundle {
  const aspect: CaptureAspect = rt.opts?.aspect === '9:16' ? '9:16' : '16:9';
  const isVertical = aspect === '9:16';
  const targetFov = isVertical ? 40 : 34;
  const snapW = isVertical ? 180 : 320;
  const snapH = isVertical ? 320 : 180;
  const dpr = rt.renderer.getPixelRatio() || 1;
  const snapRect = computeSnapViewportRect(
    rt.renderer.domElement.width,
    rt.renderer.domElement.height,
    dpr,
    snapW,
    snapH
  );

  const savedBg = rt.scene3D.background;
  const savedOverrideMaterial = rt.scene3D.overrideMaterial;
  const savedFov = rt.camera.fov;
  const savedViewport = new THREE.Vector4();
  const savedScissor = new THREE.Vector4();
  rt.renderer.getViewport(savedViewport);
  rt.renderer.getScissor(savedScissor);
  const savedScissorTest = rt.renderer.getScissorTest();

  const copySnapFrame = () => {
    rt.snapCtx.clearRect(0, 0, snapW, snapH);
    if (snapRect.canScope) {
      rt.snapCtx.drawImage(
        rt.renderer.domElement,
        snapRect.srcX,
        snapRect.srcY,
        snapRect.srcWidth,
        snapRect.srcHeight,
        0,
        0,
        snapW,
        snapH
      );
    } else {
      rt.snapCtx.drawImage(rt.renderer.domElement, 0, 0, snapW, snapH);
    }
  };

  let startMeta: { fovDeg: number; zMeters: number; yawDeg: number };
  let endMeta: { fovDeg: number; zMeters: number; yawDeg: number };
  let start3DSnapUrl = '';
  let end3DSnapUrl = '';
  let aov3DSnapUrl = '';

  try {
    rt.snapCanvas.width = snapW;
    rt.snapCanvas.height = snapH;
    rt.camera.aspect = isVertical ? 9 / 16 : 16 / 9;
    rt.scene3D.overrideMaterial = null;

    if (snapRect.canScope) {
      rt.renderer.setViewport(
        snapRect.x,
        snapRect.y,
        snapRect.width,
        snapRect.height
      );
      rt.renderer.setScissor(
        snapRect.x,
        snapRect.y,
        snapRect.width,
        snapRect.height
      );
      rt.renderer.setScissorTest(true);
    }

    // 1. Start-of-Scene (t = 0.02)
    startMeta = rt.applyScenePoseImmediate(
      rt.beatScene,
      0.02,
      rt.beatScene.startSec + 0.1,
      rt.latestBpm
    );
    rt.camera.fov = targetFov;
    rt.camera.updateProjectionMatrix();
    rt.renderer.render(rt.scene3D, rt.camera);
    copySnapFrame();
    start3DSnapUrl = rt.snapCanvas.toDataURL('image/jpeg', 0.86);

    // 2. End-of-Scene (t = 0.98)
    endMeta = rt.applyScenePoseImmediate(
      rt.beatScene,
      0.98,
      Math.max(rt.beatScene.startSec + 0.5, rt.beatScene.endSec - 0.1),
      rt.latestBpm
    );
    rt.camera.fov = targetFov;
    rt.camera.updateProjectionMatrix();
    rt.renderer.render(rt.scene3D, rt.camera);
    copySnapFrame();
    end3DSnapUrl = rt.snapCanvas.toDataURL('image/jpeg', 0.86);

    // 3. Fused View-Space Normal + Linear Depth AOV (t = 0.50)
    rt.scene3D.background = new THREE.Color(0x141414);
    rt.scene3D.overrideMaterial = rt.aovOverrideMat;
    rt.applyScenePoseImmediate(
      rt.beatScene,
      0.5,
      (rt.beatScene.startSec + rt.beatScene.endSec) * 0.5,
      rt.latestBpm
    );
    rt.camera.fov = targetFov;
    rt.camera.updateProjectionMatrix();
    rt.renderer.render(rt.scene3D, rt.camera);
    copySnapFrame();
    aov3DSnapUrl = rt.snapCanvas.toDataURL('image/png');
  } finally {
    rt.renderer.setScissorTest(savedScissorTest);
    rt.renderer.setScissor(savedScissor);
    rt.renderer.setViewport(savedViewport);
    rt.scene3D.overrideMaterial = savedOverrideMaterial;
    rt.scene3D.background = savedBg;
    rt.camera.aspect = rt.origW / Math.max(1, rt.origH);
    rt.camera.fov = savedFov;
    rt.camera.updateProjectionMatrix();
  }

  // Restore live master player frame cleanly unless deferred to chunk end
  if (rt.opts?.restoreMaster !== false) {
    rt.drawMasterNow();
  }

  return {
    beatNumber: rt.beatScene.beatNumber,
    aspect,
    fovDeg: targetFov,
    targetResolution: isVertical ? '1080x1920' : '3840x2160',
    start3DSnapUrl,
    end3DSnapUrl,
    aov3DSnapUrl,
    startZ: startMeta.zMeters,
    endZ: endMeta.zMeters,
  };
}

export interface BeatAovVideoCaptureRuntime {
  scene3D: {
    background: THREE.Color | THREE.Texture | THREE.CubeTexture | null;
    overrideMaterial: THREE.Material | null;
  };
  camera: {
    aspect: number;
    fov: number;
    updateProjectionMatrix: () => void;
  };
  aovOverrideMat: THREE.Material;
  recorder: {
    state: string;
    start: () => void;
    stop: () => void;
  };
  stoppedPromise: Promise<Blob>;
  isDisposed: () => boolean;
  isVertical: boolean;
  targetFov: number;
  totalFrames: number;
  fps: number;
  beatScene: FilmSceneBlockCard;
  renderFrame: (railT: number, worldSec: number) => void;
  drawMasterNow: () => void;
  waitFrame: (delayMs: number) => Promise<void>;
  onProgress?: (pct: number) => void;
}

export async function runBeatAovControlVideoCapture(
  rt: BeatAovVideoCaptureRuntime
): Promise<{ blob: Blob; renderedFrames: number }> {
  const savedBg = rt.scene3D.background;
  const origAspect = rt.camera.aspect;
  let renderedFrames = 0;
  let aborted = false;

  try {
    rt.camera.aspect = rt.isVertical ? 9 / 16 : 16 / 9;

    rt.recorder.start();
    const frameIntervalMs = Math.round(1000 / rt.fps);

    for (let f = 0; f < rt.totalFrames; f++) {
      if (rt.isDisposed()) {
        aborted = true;
        break;
      }
      const u = rt.totalFrames <= 1 ? 0.5 : f / (rt.totalFrames - 1);
      // Lock exactly to [0.02 .. 0.98] matching Start-of-Scene and End-of-Scene anchor frames!
      const railT = 0.02 + u * 0.96;
      const worldSec =
        rt.beatScene.startSec +
        u * Math.max(1, rt.beatScene.endSec - rt.beatScene.startSec);

      rt.scene3D.background = new THREE.Color(0x141414);
      rt.scene3D.overrideMaterial = rt.aovOverrideMat;
      rt.camera.fov = rt.targetFov;
      rt.camera.updateProjectionMatrix();
      rt.renderFrame(railT, worldSec);

      renderedFrames += 1;
      rt.onProgress?.(Math.round((renderedFrames / rt.totalFrames) * 100));

      await rt.waitFrame(frameIntervalMs);
    }

    if (rt.isDisposed() || renderedFrames < rt.totalFrames) {
      aborted = true;
    }

    if (aborted) {
      if (rt.recorder.state !== 'inactive') {
        rt.recorder.stop();
      }
      throw new Error(
        `Aborted AOV control_video capture for Beat ${rt.beatScene.beatNumber}: rendered ${renderedFrames} of ${rt.totalFrames} frames before stage disposal.`
      );
    }

    if (rt.recorder.state !== 'inactive') {
      rt.recorder.stop();
    }
    const blob = await rt.stoppedPromise;
    return { blob, renderedFrames };
  } finally {
    if (rt.recorder.state !== 'inactive') {
      try {
        rt.recorder.stop();
      } catch {
        // ignore stop failure during teardown
      }
    }
    rt.scene3D.overrideMaterial = null;
    rt.scene3D.background = savedBg;
    rt.camera.aspect = origAspect;
    rt.camera.updateProjectionMatrix();
    if (!rt.isDisposed()) {
      rt.drawMasterNow();
    }
  }
}

const FLAT_STAGE_GRID: HeightfieldGrid = {
  resolution: 2,
  worldSpan: 80,
  heights: new Float32Array([0, 0, 0, 0]),
  moisture: new Float32Array([0, 0, 0, 0]),
  slope: new Float32Array([0, 0, 0, 0]),
  minHeight: 0,
  maxHeight: 0,
};

export function detectTeaStageSoftwareGl(): boolean {
  if (typeof document === 'undefined') return true;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

function createProceduralGroundTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#7b7b7b';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 260; i++) {
    const x = (i * 37) % size;
    const y = (i * 73) % size;
    const r = 2 + (i % 5);
    const v = 96 + ((i * 19) % 48);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

/**
 * Computes deterministic 3D camera pose across [0..1] progress within any of the 12 Film Beat cards.
 */
export function evaluateBeat3DCameraPose(
  scene: FilmSceneBlockCard,
  progress01: number,
  outPos: THREE.Vector3,
  outTarget: THREE.Vector3
): { fovDeg: number; zMeters: number; yawDeg: number } {
  const t = Math.max(0, Math.min(1, progress01));
  const smoothT = t * t * (3 - 2 * t);
  const isClose = scene.vaceStrength <= 0.64;
  const isWideBattle = scene.vaceStrength >= 0.8;

  //Beat-specific cinematic camera trajectories (dolly push, crane lift, 360 orbit, tracking wide)
  let startZ = isClose ? 4.2 : isWideBattle ? 8.8 : 6.6;
  let endZ = isClose ? 2.9 : isWideBattle ? 6.9 : 4.9;
  let startX = -0.9;
  let endX = 0.85;
  let startY = isClose ? 1.58 : 2.15;
  let endY = isClose ? 1.48 : 1.78;
  let targetX = 0;
  let targetY = isClose ? 1.38 : 1.24;
  let targetZ = 0.2;

  if (scene.beatNumber === 1 || scene.beatNumber === 12) {
    // Mirror Pond Dry Mossy Bank solo framing looking across water toward Twin Stars
    startX = -2.35;
    endX = -1.45;
    startZ = isClose ? 4.35 : 5.8;
    endZ = isClose ? 3.05 : 4.4;
    targetX = -1.35;
    targetY = 1.35;
    targetZ = 0.85;
  } else if (scene.beatNumber === 9) {
    // White Tree Chorus Crane Descent
    startY = 3.65;
    endY = 1.72;
    startZ = 7.4;
    endZ = 5.1;
    startX = -1.4;
    endX = 0.6;
    targetY = 1.35;
  } else if (scene.beatNumber === 10) {
    // 360-degree Four-Seasons Orbit segment
    const angle = -0.55 + smoothT * 1.15;
    const radius = 5.4 - smoothT * 0.6;
    outPos.set(
      Math.sin(angle) * radius,
      1.75 + Math.sin(smoothT * Math.PI) * 0.25,
      Math.cos(angle) * radius
    );
    outTarget.set(0, 1.3, -0.3);
    const fovOrbit = 35;
    return {
      fovDeg: fovOrbit,
      zMeters: Number(radius.toFixed(2)),
      yawDeg: Number(((angle * 180) / Math.PI).toFixed(1)),
    };
  } else if (scene.sceneKey === 'shoreline') {
    // Storm Ridge Two-Foe Wide Tracking
    startX = -2.6 + (scene.beatNumber % 2) * 1.1;
    endX = 1.9;
    startY = 2.35;
    endY = 1.85;
    targetY = 1.32;
    targetZ = -0.4;
  } else {
    // Silver-Birch & Vow Two-Shot Arc
    const beatYawBias = ((scene.beatNumber % 4) - 1.5) * 0.45;
    startX += beatYawBias;
    endX += beatYawBias * 0.5;
  }

  const x = THREE.MathUtils.lerp(startX, endX, smoothT);
  const y = THREE.MathUtils.lerp(startY, endY, smoothT);
  const z = THREE.MathUtils.lerp(startZ, endZ, smoothT);
  outPos.set(x, y, z);
  outTarget.set(targetX, targetY, targetZ);

  const fovDeg = isClose ? 32 : isWideBattle ? 38 : 35;
  const yawDeg = Number(((Math.atan2(x - targetX, z - targetZ) * 180) / Math.PI).toFixed(1));
  return {
    fovDeg,
    zMeters: Number(z.toFixed(2)),
    yawDeg,
  };
}

/**
 * Builds composite multi-part 3D outdoor/courtyard sets for each of the 4 Where Starlight Falls realms
 * (no single-primitive placeholders, natural outdoor rock/tree horizons, disjoint Y offsets >= 0.02).
 */
function buildRealm3DSet(
  sceneKey: FilmSceneBlockCard['sceneKey'],
  bumpTex: THREE.Texture,
  isSoftwareGl: boolean
): {
  group: THREE.Group;
  skyHex: number;
  keyHex: number;
  fillSkyHex: number;
  fillGroundHex: number;
} {
  const group = new THREE.Group();
  group.name = `TeaRideRealm_${sceneKey}`;

  const addPart = (
    parent: THREE.Object3D,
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
    parent.add(m);
    return m;
  };

  if (sceneKey === 'clearing') {
    // 1. Mirror Pond & Dry Mossy Stone Bank (Cool Indigo Starlight, Zero Torches)
    const mossFloorMat = new THREE.MeshStandardMaterial({
      color: 0x16242b,
      roughness: 0.88,
      metalness: 0.05,
      bumpMap: bumpTex,
      bumpScale: 0.04,
    });
    const stoneBankMat = new THREE.MeshStandardMaterial({
      color: 0x263543,
      roughness: 0.62,
      metalness: 0.12,
      bumpMap: bumpTex,
      bumpScale: 0.03,
    });
    const pondWaterMat = new THREE.MeshStandardMaterial({
      color: 0x0b223d,
      roughness: 0.14,
      metalness: 0.72,
    });
    const starMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
    const companionStarMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

    addPart(group, new THREE.CircleGeometry(34, 36), mossFloorMat, 0, 0, 0, -Math.PI / 2);

    // Multi-tiered Dry Mossy Stone Bank on Stage-Left (Lead stands dry above water)
    const bankGroup = new THREE.Group();
    addPart(bankGroup, new THREE.CylinderGeometry(2.6, 3.1, 0.22, 12), stoneBankMat, -1.5, 0.11, 0.9);
    addPart(bankGroup, new THREE.CylinderGeometry(1.9, 2.3, 0.16, 10), mossFloorMat, -1.55, 0.24, 0.95);
    addPart(bankGroup, new THREE.DodecahedronGeometry(0.52, 0), stoneBankMat, -3.2, 0.36, 0.2, 0.2, 0.4, 0.1);
    addPart(bankGroup, new THREE.DodecahedronGeometry(0.38, 0), stoneBankMat, -2.8, 0.25, 1.8, 0.1, 0.9, 0);
    group.add(bankGroup);

    // Mirror Pond Water Surface (offset y = 0.025 to prevent coplanar Z-fighting)
    const pond = addPart(
      group,
      new THREE.CircleGeometry(5.6, 32),
      pondWaterMat,
      2.3,
      0.025,
      -0.8,
      -Math.PI / 2
    );
    pond.scale.set(1.25, 0.78, 1);

    // Natural Perimeter Rock Outcrops & Pine Silhouettes
    const pineNeedleMat = new THREE.MeshStandardMaterial({
      color: 0x10212b,
      roughness: 0.85,
      metalness: 0.04,
    });
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x241d19,
      roughness: 0.9,
      metalness: 0.02,
    });
    for (let i = 0; i < 9; i++) {
      const ang = -2.55 + (i / 8) * 2.15;
      const rad = 10.5 + (i % 3) * 2.2;
      const tx = Math.sin(ang) * rad;
      const tz = -Math.cos(ang) * rad - 2.0;
      const sc = 0.88 + (i % 4) * 0.14;
      const tree = new THREE.Group();
      tree.position.set(tx, 0, tz);
      tree.scale.setScalar(sc);
      addPart(tree, new THREE.CylinderGeometry(0.14, 0.22, 1.6, 7), trunkMat, 0, 0.8, 0);
      addPart(tree, new THREE.ConeGeometry(1.15, 2.3, 8), pineNeedleMat, 0, 2.2, 0);
      addPart(tree, new THREE.ConeGeometry(0.88, 1.9, 8), pineNeedleMat, 0, 3.4, 0);
      addPart(tree, new THREE.ConeGeometry(0.58, 1.4, 8), pineNeedleMat, 0, 4.4, 0);
      group.add(tree);
    }

    // Twin Companion Stars high over the pond horizon
    addPart(group, new THREE.SphereGeometry(0.16, 10, 8), starMat, 3.4, 7.6, -15.5);
    addPart(group, new THREE.SphereGeometry(0.13, 10, 8), companionStarMat, 4.05, 7.85, -15.5);

    return {
      group,
      skyHex: 0x081224,
      keyHex: 0x93c5fd,
      fillSkyHex: 0x38bdf8,
      fillGroundHex: 0x101c28,
    };
  }

  if (sceneKey === 'lantern') {
    // 2. Silver-Birch Wood & Flower Hill Vow (Warm Amber Dusk + Multi-Part Birch Grove)
    const hillMat = new THREE.MeshStandardMaterial({
      color: 0x242a1e,
      roughness: 0.86,
      metalness: 0.04,
      bumpMap: bumpTex,
      bumpScale: 0.035,
    });
    const birchBarkMat = new THREE.MeshStandardMaterial({
      color: 0xd6d3cd,
      roughness: 0.58,
      metalness: 0.06,
    });
    const birchBandMat = new THREE.MeshStandardMaterial({
      color: 0x2b2927,
      roughness: 0.88,
      metalness: 0.04,
    });
    const amberFoliageMat = new THREE.MeshStandardMaterial({
      color: 0xb46924,
      roughness: 0.76,
      metalness: 0.08,
    });
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x4b525c,
      roughness: 0.52,
      metalness: 0.18,
    });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: 0xfde68a,
      emissive: 0xd97706,
      emissiveIntensity: 0.45,
      roughness: 0.18,
      metalness: 0.35,
    });

    addPart(group, new THREE.CircleGeometry(34, 36), hillMat, 0, 0, 0, -Math.PI / 2);

    // Carved Vow Plinth & Starlight Pendant focal prop between Lead & Co-Star
    const plinth = new THREE.Group();
    plinth.position.set(0.15, 0, 0.75);
    addPart(plinth, new THREE.CylinderGeometry(0.46, 0.56, 0.22, 8), plinthMat, 0, 0.11, 0);
    addPart(plinth, new THREE.CylinderGeometry(0.26, 0.34, 0.72, 8), plinthMat, 0, 0.58, 0);
    addPart(plinth, new THREE.OctahedronGeometry(0.16, 0), crystalMat, 0, 1.14, 0);
    group.add(plinth);

    // 8 Multi-Part Silver-Birch Trees (white trunk + dark bark bands + layered amber boughs)
    const birchCoords: Array<[number, number, number]> = [
      [-4.4, -2.4, 1.05],
      [4.5, -2.1, 1.12],
      [-6.8, -5.6, 0.94],
      [6.4, -5.4, 0.98],
      [-2.8, -7.2, 1.16],
      [2.9, -7.6, 1.08],
      [-8.5, -1.2, 0.9],
      [8.2, -1.0, 0.92],
    ];
    for (const [bx, bz, bScale] of birchCoords) {
      const birch = new THREE.Group();
      birch.position.set(bx, 0, bz);
      birch.scale.setScalar(bScale);
      addPart(birch, new THREE.CylinderGeometry(0.15, 0.23, 4.4, 10), birchBarkMat, 0, 2.2, 0);
      addPart(birch, new THREE.CylinderGeometry(0.175, 0.185, 0.18, 10), birchBandMat, 0, 1.1, 0);
      addPart(birch, new THREE.CylinderGeometry(0.16, 0.17, 0.16, 10), birchBandMat, 0, 2.35, 0);
      addPart(birch, new THREE.DodecahedronGeometry(1.15, 0), amberFoliageMat, -0.35, 4.1, 0.2);
      addPart(birch, new THREE.DodecahedronGeometry(0.95, 0), amberFoliageMat, 0.48, 4.45, -0.15);
      group.add(birch);
    }

    return {
      group,
      skyHex: 0x1a1520,
      keyHex: 0xfbbf24,
      fillSkyHex: 0x93c5fd,
      fillGroundHex: 0x261d15,
    };
  }

  if (sceneKey === 'shoreline') {
    // 3. Storm Ridge & Obsidian Dark Tower Landmark (Act II Two-Foe Separation)
    const basaltMat = new THREE.MeshStandardMaterial({
      color: 0x1c1e27,
      roughness: 0.78,
      metalness: 0.16,
      bumpMap: bumpTex,
      bumpScale: 0.05,
    });
    const obsidianMat = new THREE.MeshStandardMaterial({
      color: 0x131621,
      roughness: 0.34,
      metalness: 0.58,
    });
    const emberRiftMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.2,
    });

    addPart(group, new THREE.CircleGeometry(36, 36), basaltMat, 0, 0, 0, -Math.PI / 2);

    // Composite 7-Part Dark Tower Landmark on distant Storm Ridge
    const tower = new THREE.Group();
    tower.position.set(0.6, 0, -11.8);
    addPart(tower, new THREE.CylinderGeometry(1.6, 2.3, 2.4, 8), basaltMat, 0, 1.2, 0);
    addPart(tower, new THREE.CylinderGeometry(1.05, 1.5, 4.6, 8), obsidianMat, 0, 4.5, 0);
    addPart(tower, new THREE.BoxGeometry(0.24, 2.8, 0.3), emberRiftMat, 0, 4.4, 1.05);
    addPart(tower, new THREE.ConeGeometry(0.38, 2.1, 6), obsidianMat, -0.78, 7.6, 0, 0, 0, 0.18);
    addPart(tower, new THREE.ConeGeometry(0.38, 2.1, 6), obsidianMat, 0.78, 7.6, 0, 0, 0, -0.18);
    addPart(tower, new THREE.BoxGeometry(0.5, 2.6, 0.5), basaltMat, -1.6, 1.3, 0.7, 0, 0, -0.18);
    addPart(tower, new THREE.BoxGeometry(0.5, 2.6, 0.5), basaltMat, 1.6, 1.3, 0.7, 0, 0, 0.18);
    group.add(tower);

    // Natural Ridge Obsidian Horn Outcrops
    for (let i = 0; i < 8; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const rx = side * (4.8 + (i % 4) * 1.9);
      const rz = -2.2 - i * 1.35;
      const h = 1.8 + (i % 3) * 0.85;
      const horn = new THREE.Group();
      horn.position.set(rx, 0, rz);
      addPart(horn, new THREE.ConeGeometry(0.75, h, 6), obsidianMat, 0, h * 0.5, 0, 0.08, i, -side * 0.14);
      addPart(horn, new THREE.DodecahedronGeometry(0.55, 0), basaltMat, side * -0.4, 0.35, 0.3);
      group.add(horn);
    }

    return {
      group,
      skyHex: 0x140e1a,
      keyHex: 0xf59e0b,
      fillSkyHex: 0x60a5fa,
      fillGroundHex: 0x1a1218,
    };
  }

  // 4. 'rimlight' — Marble Citadel Courtyard & Bursting White Tree (Beats 9, 10, 11)
  const marbleFloorMat = new THREE.MeshStandardMaterial({
    color: 0x2c3545,
    roughness: 0.38,
    metalness: 0.22,
    bumpMap: bumpTex,
    bumpScale: 0.02,
  });
  const marblePillarMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.44,
    metalness: 0.14,
  });
  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd4a359,
    roughness: 0.24,
    metalness: 0.78,
  });
  const whiteBarkMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.52,
    metalness: 0.12,
  });
  const blossomMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.14,
    roughness: 0.65,
    metalness: 0.05,
  });

  addPart(group, new THREE.CircleGeometry(34, 36), marbleFloorMat, 0, 0, 0, -Math.PI / 2);
  addPart(
    group,
    new THREE.RingGeometry(4.2, 4.55, 36),
    goldTrimMat,
    0,
    0.022,
    -0.8,
    -Math.PI / 2
  );

  // Composite 7-Part Bursting White Tree Landmark
  const whiteTree = new THREE.Group();
  whiteTree.position.set(0, 0, -4.4);
  addPart(whiteTree, new THREE.CylinderGeometry(0.95, 1.25, 0.28, 12), marblePillarMat, 0, 0.14, 0);
  addPart(whiteTree, new THREE.CylinderGeometry(0.22, 0.38, 3.1, 10), whiteBarkMat, 0, 1.7, 0);
  addPart(whiteTree, new THREE.DodecahedronGeometry(1.25, 0), blossomMat, 0, 3.65, 0);
  addPart(whiteTree, new THREE.DodecahedronGeometry(0.92, 0), blossomMat, -1.05, 3.25, 0.35);
  addPart(whiteTree, new THREE.DodecahedronGeometry(0.92, 0), blossomMat, 1.05, 3.25, 0.35);
  addPart(whiteTree, new THREE.DodecahedronGeometry(0.82, 0), blossomMat, -0.65, 3.4, -0.75);
  addPart(whiteTree, new THREE.DodecahedronGeometry(0.82, 0), blossomMat, 0.65, 3.4, -0.75);
  group.add(whiteTree);

  // 6 Fluted Citadel Colonnade Pillars framing the open sky vista
  for (let i = 0; i < 6; i++) {
    const ang = -1.95 + (i / 5) * 3.9;
    const rad = 7.4;
    const px = Math.sin(ang) * rad;
    const pz = -Math.cos(ang) * rad - 1.2;
    const col = new THREE.Group();
    col.position.set(px, 0, pz);
    addPart(col, new THREE.BoxGeometry(0.82, 0.28, 0.82), marblePillarMat, 0, 0.14, 0);
    addPart(col, new THREE.CylinderGeometry(0.28, 0.32, 4.2, 12), marblePillarMat, 0, 2.38, 0);
    addPart(col, new THREE.BoxGeometry(0.86, 0.26, 0.86), goldTrimMat, 0, 4.6, 0);
    group.add(col);
  }

  return {
    group,
    skyHex: 0x101e36,
    keyHex: 0xfef3c7,
    fillSkyHex: 0x7dd3fc,
    fillGroundHex: 0x1e293b,
  };
}

/**
 * Adapts the stage's 4 Cast Marks (`mark_lead`, `mark_costar`, `mark_backline`, `mark_prop`)
 * to the narrative blocking of each of the 12 Film Beat Cards while preserving per-actor `.GLB` assignments.
 */
export function buildBeatAdaptedStageConfig(
  baseConfig: CinemaStageConfig,
  scene: Pick<FilmSceneBlockCard, 'beatNumber' | 'sceneKey'>
): CinemaStageConfig {
  const isSoloPond = scene.beatNumber === 1 || scene.beatNumber === 12;
  const isStormBattle = scene.sceneKey === 'shoreline';
  const marks: StageCastMark[] = baseConfig.marks.map((m) => {
    if (m.id === 'mark_lead') {
      return {
        ...m,
        enabled: true,
        x: isSoloPond ? -1.45 : -1.15,
        z: isSoloPond ? 0.9 : 0.75,
        yawDeg: isSoloPond ? 24 : 18,
        motionMode: isStormBattle ? 'surge' : scene.beatNumber === 10 ? 'walk' : 'idle',
      };
    }
    if (m.id === 'mark_costar') {
      return {
        ...m,
        enabled: !isSoloPond,
        x: isStormBattle ? 1.55 : 1.25,
        z: isStormBattle ? 0.55 : 0.65,
        yawDeg: -22,
        motionMode: isStormBattle ? 'surge' : scene.beatNumber === 10 ? 'walk' : 'idle',
      };
    }
    if (m.id === 'mark_backline') {
      return {
        ...m,
        enabled: isStormBattle || scene.beatNumber === 9,
        x: isStormBattle ? -2.2 : 0.0,
        z: isStormBattle ? -2.8 : -2.6,
        yawDeg: isStormBattle ? 12 : 0,
        motionMode: isStormBattle ? 'surge' : 'idle',
      };
    }
    if (m.id === 'mark_prop') {
      return {
        ...m,
        enabled: isStormBattle,
        x: 2.45,
        z: -3.1,
        yawDeg: -16,
        motionMode: 'surge',
      };
    }
    return { ...m };
  });

  return {
    ...baseConfig,
    mode: 'outdoor_world',
    marks,
  };
}

function disposeObject3DTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && typeof m.dispose === 'function') m.dispose();
      }
    }
  });
}

export interface BeatCastManagerDeps {
  scene3D: Pick<THREE.Scene, 'add' | 'remove'>;
  isSoftwareGl: boolean;
  buildCast?: typeof buildStageCastMarks3D;
  syncCast?: typeof syncStageCastMarksPose3D;
  disposeTree?: (root: THREE.Object3D) => void;
}

export interface BeatCastManager {
  ensureForBeat: (
    beatScene: Pick<FilmSceneBlockCard, 'beatNumber' | 'sceneKey'>,
    force?: boolean
  ) => 'rebuilt' | 'synced';
  updateInputs: (nextInputs: TeaRide3DStageCastInputs) => void;
  getHandles: () => StageMarkActorHandle[];
  getActiveGroup: () => THREE.Group | null;
  getActiveSignature: () => string;
  dispose: () => void;
}

/**
 * Manages structural cast caching vs in-place pose/visibility/clip sync across beat transitions
 * and stage config updates.
 */
export function createBeatCastManager(
  initialCast: TeaRide3DStageCastInputs,
  deps: BeatCastManagerDeps
): BeatCastManager {
  const buildCast = deps.buildCast ?? buildStageCastMarks3D;
  const syncCast = deps.syncCast ?? syncStageCastMarksPose3D;
  const disposeTree = deps.disposeTree ?? disposeObject3DTree;

  let castInputs: TeaRide3DStageCastInputs = { ...initialCast };
  let activeCastGroup: THREE.Group | null = null;
  let activeCastHandles: StageMarkActorHandle[] = [];
  let activeCastSignature = '';

  const ensureForBeat = (
    beatScene: Pick<FilmSceneBlockCard, 'beatNumber' | 'sceneKey'>,
    force = false
  ): 'rebuilt' | 'synced' => {
    const baseCfg = requireStageConfigForBeat(castInputs.stageConfig, beatScene);
    const sig = computeStageCastStructuralSignature({
      marks: baseCfg.marks,
      customActorGenome: castInputs.customActorGenome,
      importedGlb: castInputs.importedGlb,
      markGlbSlots: castInputs.markGlbSlots,
      isSoftwareGl: deps.isSoftwareGl,
      requireCharacterGlb: false,
    });
    const adaptedCfg = buildBeatAdaptedStageConfig(baseCfg, beatScene);

    if (!force && sig === activeCastSignature && activeCastGroup) {
      syncCast(activeCastHandles, adaptedCfg, FLAT_STAGE_GRID, -5);
      return 'synced';
    }
    activeCastSignature = sig;

    if (activeCastGroup) {
      deps.scene3D.remove(activeCastGroup);
      disposeTree(activeCastGroup);
      activeCastGroup = null;
      activeCastHandles = [];
    }

    const built = buildCast(
      adaptedCfg,
      FLAT_STAGE_GRID,
      -5,
      deps.isSoftwareGl,
      castInputs.customActorGenome,
      castInputs.importedGlb,
      castInputs.markGlbSlots,
      true
    );
    activeCastGroup = built.group;
    activeCastHandles = built.handles;
    deps.scene3D.add(activeCastGroup);
    return 'rebuilt';
  };

  return {
    ensureForBeat,
    updateInputs: (nextInputs) => {
      castInputs = { ...nextInputs };
    },
    getHandles: () => activeCastHandles,
    getActiveGroup: () => activeCastGroup,
    getActiveSignature: () => activeCastSignature,
    dispose: () => {
      if (activeCastGroup) {
        deps.scene3D.remove(activeCastGroup);
        disposeTree(activeCastGroup);
        activeCastGroup = null;
        activeCastHandles = [];
      }
      activeCastSignature = '';
    },
  };
}

export interface TeaRide3DStageController {
  isSoftwareGl: boolean;
  updateCastInputs: (inputs: TeaRide3DStageCastInputs) => void;
  setLiveFrame: (
    scene: FilmSceneBlockCard,
    playheadSec: number,
    bpm: number
  ) => void;
  bakeBeatSnaps: (
    scene: FilmSceneBlockCard,
    opts?: { aspect?: CaptureAspect; restoreMaster?: boolean }
  ) => Beat3DSnapBundle;
  restoreMasterFrame: () => void;
  recordBeatAovControlVideo: (
    scene: FilmSceneBlockCard,
    opts?: {
      durationSec?: number;
      fps?: number;
      bpm?: number;
      aspect?: CaptureAspect;
      download?: boolean;
      onProgress?: (pct: number) => void;
    }
  ) => Promise<RecordedBeatControlVideo>;
  dispose: () => void;
}

export function createTeaRide3DStageController(
  canvas: HTMLCanvasElement,
  initialCast: TeaRide3DStageCastInputs
): TeaRide3DStageController {
  const isSoftwareGl = detectTeaStageSoftwareGl();

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setSize(canvas.width || 920, canvas.height || 420, false);

  const scene3D = new THREE.Scene();
  const skyColor = new THREE.Color(0x081224);
  scene3D.background = skyColor;
  const fog = new THREE.FogExp2(0x081224, 0.032);
  scene3D.fog = fog;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene3D.environment = envRT.texture;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(
    35,
    (canvas.width || 920) / Math.max(1, canvas.height || 420),
    0.35,
    90
  );

  // Studio 3-point warm/cool cinema rig (1 shadow caster max)
  const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x101c28, 0.85);
  scene3D.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfef3c7, 2.25);
  keyLight.position.set(5.5, 8.5, 6.2);
  keyLight.castShadow = !isSoftwareGl;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 32;
  keyLight.shadow.camera.left = -10;
  keyLight.shadow.camera.right = 10;
  keyLight.shadow.camera.top = 10;
  keyLight.shadow.camera.bottom = -10;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene3D.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
  rimLight.position.set(-6.0, 4.8, -6.5);
  scene3D.add(rimLight);

  const groundBumpTex = createProceduralGroundTexture(
    renderer.capabilities.getMaxAnisotropy()
  );

  // Pre-build all 4 Realm 3D sets once and toggle visibility cleanly (zero rebuild GC during scrubbing!)
  const realmSets: Record<
    FilmSceneBlockCard['sceneKey'],
    ReturnType<typeof buildRealm3DSet>
  > = {
    clearing: buildRealm3DSet('clearing', groundBumpTex, isSoftwareGl),
    lantern: buildRealm3DSet('lantern', groundBumpTex, isSoftwareGl),
    shoreline: buildRealm3DSet('shoreline', groundBumpTex, isSoftwareGl),
    rimlight: buildRealm3DSet('rimlight', groundBumpTex, isSoftwareGl),
  };
  (Object.keys(realmSets) as Array<FilmSceneBlockCard['sceneKey']>).forEach((k) => {
    realmSets[k].group.visible = k === 'clearing';
    scene3D.add(realmSets[k].group);
  });

  const aovOverrideMat = createFusedDepthNormalAovMaterial(0.35, 34.0);
  const snapCanvas = document.createElement('canvas');
  snapCanvas.width = 320;
  snapCanvas.height = 180;
  const snapCtx = snapCanvas.getContext('2d')!;

  const scratchPos = new THREE.Vector3();
  const scratchTarget = new THREE.Vector3();

  const beatCastManager = createBeatCastManager(initialCast, {
    scene3D,
    isSoftwareGl,
  });

  let latestScene: FilmSceneBlockCard | null = null;
  let latestPlayheadSec = 0;
  let latestBpm = 158;

  let disposed = false;
  let frameId = 0;
  let timerId = 0;
  let renderBusy = false;
  let renderDirty = false;

  const ensureCastForBeat = (beatScene: FilmSceneBlockCard, force = false) => {
    beatCastManager.ensureForBeat(beatScene, force);
  };

  const applyScenePoseImmediate = (
    beatScene: FilmSceneBlockCard,
    progress01: number,
    worldTimeSec: number,
    bpm: number
  ): { fovDeg: number; zMeters: number; yawDeg: number } => {
    (Object.keys(realmSets) as Array<FilmSceneBlockCard['sceneKey']>).forEach((k) => {
      realmSets[k].group.visible = k === beatScene.sceneKey;
    });
    const realm = realmSets[beatScene.sceneKey];
    skyColor.setHex(realm.skyHex);
    fog.color.setHex(realm.skyHex);
    keyLight.color.setHex(realm.keyHex);
    hemiLight.color.setHex(realm.fillSkyHex);
    hemiLight.groundColor.setHex(realm.fillGroundHex);

    ensureCastForBeat(beatScene);
    updateStageCastActorsFrame(beatCastManager.getHandles(), worldTimeSec, bpm);

    const camMeta = evaluateBeat3DCameraPose(
      beatScene,
      progress01,
      scratchPos,
      scratchTarget
    );
    camera.fov = camMeta.fovDeg;
    camera.position.copy(scratchPos);
    camera.lookAt(scratchTarget);
    camera.updateProjectionMatrix();
    return camMeta;
  };

  const afterDraw = (cb: () => void) => {
    if (disposed) return;
    const gl = renderer.getContext() as WebGL2RenderingContext | null;
    if (!gl || typeof gl.fenceSync !== 'function') {
      timerId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        timerId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        timerId = window.setTimeout(cb, 80);
      }
    };
    timerId = window.setTimeout(poll, 5);
  };

  const drawMasterNow = () => {
    if (disposed || !latestScene) return;
    const w = canvas.width || 920;
    const h = canvas.height || 420;
    camera.aspect = w / Math.max(1, h);
    const span = Math.max(1, latestScene.endSec - latestScene.startSec);
    const p01 = Math.max(
      0,
      Math.min(1, (latestPlayheadSec - latestScene.startSec) / span)
    );
    scene3D.overrideMaterial = null;
    applyScenePoseImmediate(latestScene, p01, latestPlayheadSec, latestBpm);
    renderer.render(scene3D, camera);
  };

  const requestRender = () => {
    if (disposed) return;
    if (renderBusy) {
      renderDirty = true;
      return;
    }
    renderBusy = true;
    frameId = requestAnimationFrame(() => {
      if (disposed) return;
      renderDirty = false;
      drawMasterNow();
      const done = () => {
        renderBusy = false;
        if (renderDirty && !disposed) requestRender();
      };
      if (isSoftwareGl) afterDraw(done);
      else done();
    });
  };

  const bakeBeatSnaps = (
    beatScene: FilmSceneBlockCard,
    opts?: { aspect?: CaptureAspect; restoreMaster?: boolean }
  ): Beat3DSnapBundle =>
    runBeatSnapPasses({
      renderer,
      scene3D,
      camera,
      aovOverrideMat,
      snapCanvas,
      snapCtx,
      origW: canvas.width || 920,
      origH: canvas.height || 420,
      beatScene,
      latestBpm,
      applyScenePoseImmediate,
      drawMasterNow,
      opts,
    });

  const recordBeatAovControlVideo = async (
    beatScene: FilmSceneBlockCard,
    opts?: {
      durationSec?: number;
      fps?: number;
      bpm?: number;
      aspect?: CaptureAspect;
      download?: boolean;
      onProgress?: (pct: number) => void;
    }
  ): Promise<RecordedBeatControlVideo> => {
    const aspect: CaptureAspect = opts?.aspect === '9:16' ? '9:16' : '16:9';
    const isVertical = aspect === '9:16';
    const targetFov = isVertical ? 40 : 34;
    const recW = isVertical ? 360 : 640;
    const recH = isVertical ? 640 : 360;
    const durationSec = Math.max(1.5, Math.min(6, opts?.durationSec ?? 2.5));
    const fps = Math.max(12, Math.min(30, opts?.fps ?? 24));
    const bpm = opts?.bpm ?? latestBpm;
    const totalFrames = Math.max(12, Math.round(durationSec * fps));

    const recCanvas = document.createElement('canvas');
    recCanvas.width = recW;
    recCanvas.height = recH;
    const recCtx = recCanvas.getContext('2d')!;

    if (typeof MediaRecorder === 'undefined' || !recCanvas.captureStream) {
      throw new Error('MediaRecorder WebM capture is unavailable in this browser.');
    }

    const stream = recCanvas.captureStream(fps);
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';

    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 4_500_000,
    });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const stoppedPromise = new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType }));
      };
    });

    const { blob, renderedFrames } = await runBeatAovControlVideoCapture({
      scene3D,
      camera,
      aovOverrideMat,
      recorder,
      stoppedPromise,
      isDisposed: () => disposed,
      isVertical,
      targetFov,
      totalFrames,
      fps,
      beatScene,
      renderFrame: (railT, worldSec) => {
        applyScenePoseImmediate(beatScene, railT, worldSec, bpm);
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
        renderer.render(scene3D, camera);
        recCtx.drawImage(renderer.domElement, 0, 0, recW, recH);
      },
      drawMasterNow,
      waitFrame: (delayMs) =>
        new Promise<void>((r) => window.setTimeout(r, delayMs)),
      onProgress: opts?.onProgress,
    });

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Failed encoding AOV control_video dataUrl'));
      reader.onerror = () => reject(new Error('Failed reading AOV control_video blob'));
      reader.readAsDataURL(blob);
    });

    const objectUrl = URL.createObjectURL(blob);
    const aspectTag = isVertical ? '-9x16' : '';
    const filename = `beat-${String(beatScene.beatNumber).padStart(
      2,
      '0'
    )}${aspectTag}-depth-normal-control_video.webm`;

    if (opts?.download) {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    return {
      aspect,
      fovDeg: targetFov,
      targetResolution: isVertical ? '1080x1920' : '3840x2160',
      dataUrl,
      objectUrl,
      blob,
      filename,
      durationSec,
      fps,
      frameCount: renderedFrames,
      byteLength: blob.size,
    };
  };

  return {
    isSoftwareGl,
    updateCastInputs: (nextInputs) => {
      beatCastManager.updateInputs(nextInputs);
      if (latestScene) {
        ensureCastForBeat(latestScene, false);
        requestRender();
      }
    },
    setLiveFrame: (scene, playheadSec, bpm) => {
      latestScene = scene;
      latestPlayheadSec = playheadSec;
      latestBpm = bpm;
      requestRender();
    },
    bakeBeatSnaps,
    restoreMasterFrame: drawMasterNow,
    recordBeatAovControlVideo,
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(timerId);
      beatCastManager.dispose();
      (Object.keys(realmSets) as Array<FilmSceneBlockCard['sceneKey']>).forEach(
        (k) => {
          disposeObject3DTree(realmSets[k].group);
        }
      );
      groundBumpTex.dispose();
      aovOverrideMat.dispose();
      envRT.dispose();
      renderer.dispose();
    },
  };
}
