import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import * as THREE_WEBGPU from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { downloadViewportGlb } from '../engine/viewportGlbExporter';
import type {
  CompiledAssembly,
  CompiledSkeletonNode,
} from '../engine/meshCompiler';
import {
  evaluatePartKineticTransform,
  type KineticRigConfig,
  type PartKineticMeta,
} from '../engine/kineticRig';
import type { PhysicsReport } from '../engine/physicsSolver';
import type {
  StudioBackdropPreset,
  ViewportShadingMode,
} from '../engine/semanticGenome';
import {
  cloneNormalizedGlb,
  type ImportedGlbAsset,
} from '../engine/importedGlbStore';
import { exportAnimatedSkinnedGLB } from '../engine/skinnedGlbExporter';
import {
  buildWebGpuFallbackProbeReport,
  createTslAerodynamicFlowField,
  formatWebGpuInitFallbackReason,
  probeWebGpuHardware,
  runWgslTaubinMeshRelax,
  type ActiveRendererBackend,
  type RendererBackendPreference,
  type TslFlowFieldHandle,
  type WebGpuProbeReport,
  type WgslRelaxResult,
} from '../engine/webgpuEngine';
import {
  applyOrbitUpdate,
  useOrbitCameraKeyboard,
  type SelectableViewportItem,
} from '../hooks/useOrbitCameraKeyboard';
import { ViewportCameraControls } from './a11y/ViewportCameraControls';

export type CameraPreset =
  | 'studio'
  | 'front'
  | 'side'
  | 'top'
  | 'left'
  | 'right'
  | 'back'
  | 'three_quarter'
  | 'closeup';

/**
 * Maps a 6-View 3D Rig angle label from JarvisSideSnapDock to a StudioViewport CameraPreset.
 */
export function mapRigAngleLabelToCameraPreset(angle: string): CameraPreset {
  switch (angle.trim().toLowerCase()) {
    case 'front':
      return 'front';
    case 'left side':
    case 'left':
      return 'left';
    case 'right side':
    case 'right':
      return 'right';
    case 'back':
      return 'back';
    case '3/4 hero':
    case 'three_quarter':
      return 'three_quarter';
    case 'close-up':
    case 'closeup':
      return 'closeup';
    case 'side':
      return 'side';
    case 'top':
      return 'top';
    default:
      return 'studio';
  }
}

export interface StudioViewportHandle {
  setCameraPreset: (preset: CameraPreset) => void;
  exportGLB: (filename: string) => Promise<void>;
  exportAnimatedGLB: (
    filename: string
  ) => Promise<{ boneCount: number; clipCount: number; byteLength: number }>;
  getCurrentKineticPhase: () => number;
  runWgslMeshRelax: () => Promise<WgslRelaxResult>;
}

interface StudioViewportProps {
  assembly: CompiledAssembly;
  shadingMode: ViewportShadingMode;
  backdrop: StudioBackdropPreset;
  showSkeleton: boolean;
  explodeAmount: number;
  massScale: number;
  selectedPartId: string | null;
  selectedNodeIndex: number;
  onSelectPart: (partId: string | null) => void;
  onSelectNode: (partId: string, nodeIndex: number) => void;
  onUpdateNode: (
    partId: string,
    nodeIndex: number,
    patch: { pos?: [number, number, number]; radius?: number }
  ) => void;
  physicsReport: PhysicsReport;
  showPhysicsOverlay: boolean;
  kineticConfig: KineticRigConfig;
  importedGlb?: ImportedGlbAsset | null;
  rendererBackend?: RendererBackendPreference;
  gpuFlowField?: boolean;
  onBackendStatusChange?: (status: {
    activeBackend: ActiveRendererBackend;
    probe: WebGpuProbeReport;
  }) => void;
}

const BACKDROP_THEMES: Record<
  StudioBackdropPreset,
  {
    bg: number;
    fog: number;
    floor: number;
    gridMain: number;
    gridSub: number;
    keyColor: number;
    keyIntensity: number;
    hemiSky: number;
    hemiGround: number;
    rimColor: number;
    rimIntensity: number;
  }
> = {
  gallery: {
    bg: 0xeceef2,
    fog: 0xeceef2,
    floor: 0xe4e7ec,
    gridMain: 0xc2c9d4,
    gridSub: 0xd7dce3,
    keyColor: 0xfff5e6,
    keyIntensity: 2.35,
    hemiSky: 0xdbe8fa,
    hemiGround: 0x9aa2b0,
    rimColor: 0xc6dcff,
    rimIntensity: 1.05,
  },
  foundry: {
    bg: 0x161920,
    fog: 0x161920,
    floor: 0x1b1f27,
    gridMain: 0x353c4a,
    gridSub: 0x252b36,
    keyColor: 0xffe8cc,
    keyIntensity: 2.6,
    hemiSky: 0x6f8bb8,
    hemiGround: 0x222630,
    rimColor: 0x89b4ff,
    rimIntensity: 1.45,
  },
  warm_atelier: {
    bg: 0xf1ece5,
    fog: 0xf1ece5,
    floor: 0xe8e1d7,
    gridMain: 0xcac0b3,
    gridSub: 0xded7cd,
    keyColor: 0xfff2dc,
    keyIntensity: 2.4,
    hemiSky: 0xe6ecf5,
    hemiGround: 0xb5a694,
    rimColor: 0xdce7f8,
    rimIntensity: 0.95,
  },
};

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.06,
    size / 2,
    size / 2,
    size * 0.48
  );
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.36)');
  grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.14)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMicroGrainBumpTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.floor(118 + rand() * 20);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

// Reusable scratch vectors (zero per-frame GC)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();
const _boneStart = new THREE.Vector3();
const _boneEnd = new THREE.Vector3();
const _boneMid = new THREE.Vector3();
const _boneDir = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _scaleVec = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _dragPlane = new THREE.Plane();
const _dragHit = new THREE.Vector3();
const _dragAnchor = new THREE.Vector3();
const _dragOffset = new THREE.Vector3();
const _camDir = new THREE.Vector3();

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function disposeModelGroupChildren(group: THREE.Group): void {
  while (group.children.length > 0) {
    const pivot = group.children.pop() as THREE.Object3D;
    if (!pivot.userData?.isImportedGlbClone) {
      pivot.traverse((child) => {
        const m = child as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material.dispose();
        }
      });
    }
  }
}

function disposeOwnedGroupChildren(group: THREE.Group): void {
  while (group.children.length > 0) {
    const obj = group.children.pop()!;
    obj.traverse((child) => {
      const item = child as THREE.Mesh | THREE.Line;
      if (item.geometry) item.geometry.dispose();
      if (item.material) {
        if (Array.isArray(item.material)) item.material.forEach((m) => m.dispose());
        else item.material.dispose();
      }
    });
  }
}

function disposeGridHelper(grid: THREE.GridHelper): void {
  grid.geometry.dispose();
  const mats = Array.isArray(grid.material) ? grid.material : [grid.material];
  mats.forEach((m) => m.dispose());
}

export const StudioViewport = forwardRef<StudioViewportHandle, StudioViewportProps>(
  function StudioViewport(
    {
      assembly,
      shadingMode,
      backdrop,
      showSkeleton,
      explodeAmount,
      massScale,
      selectedPartId,
      selectedNodeIndex,
      onSelectPart,
      onSelectNode,
      onUpdateNode,
      physicsReport,
      showPhysicsOverlay,
      kineticConfig,
      importedGlb,
      rendererBackend = 'auto',
      gpuFlowField = false,
      onBackendStatusChange,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);
    const [activeBackendState, setActiveBackendState] =
      useState<ActiveRendererBackend>('webgl2');
    const [webGpuFallback, setWebGpuFallback] = useState<{
      forBackend: RendererBackendPreference;
      reason: string;
    } | null>(null);
    const webGpuFallbackReason =
      webGpuFallback?.forBackend === rendererBackend
        ? webGpuFallback.reason
        : null;
    const webGpuFallbackForced = webGpuFallbackReason !== null;
    const onBackendStatusRef = useRef(onBackendStatusChange);
    onBackendStatusRef.current = onBackendStatusChange;
    const gpuFlowFieldRef = useRef(gpuFlowField);
    gpuFlowFieldRef.current = gpuFlowField;

    // Refs to keep WebGL lifecycle stable across React state updates
    const assemblyRef = useRef(assembly);
    assemblyRef.current = assembly;

    const showSkeletonRef = useRef(showSkeleton);
    showSkeletonRef.current = showSkeleton;

    const massScaleRef = useRef(massScale);
    massScaleRef.current = massScale;

    const onSelectPartRef = useRef(onSelectPart);
    onSelectPartRef.current = onSelectPart;

    const onSelectNodeRef = useRef(onSelectNode);
    onSelectNodeRef.current = onSelectNode;

    const onUpdateNodeRef = useRef(onUpdateNode);
    onUpdateNodeRef.current = onUpdateNode;

    const explodeTargetRef = useRef(explodeAmount);
    explodeTargetRef.current = explodeAmount;

    const kineticConfigRef = useRef(kineticConfig);
    kineticConfigRef.current = kineticConfig;

    const sceneCtxRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer | THREE_WEBGPU.WebGPURenderer;
      activeBackend: ActiveRendererBackend;
      flowField: TslFlowFieldHandle | null;
      controls: OrbitControls;
      modelGroup: THREE.Group;
      skeletonGroup: THREE.Group;
      cutterGroup: THREE.Group;
      physicsGroup: THREE.Group;
      floorMesh: THREE.Mesh;
      gridHelper: THREE.GridHelper;
      contactShadow: THREE.Mesh;
      keyLight: THREE.DirectionalLight;
      hemiLight: THREE.HemisphereLight;
      rimLight: THREE.DirectionalLight;
      bumpTex: THREE.CanvasTexture;
      isSoftwareGl: boolean;
      requestRender: () => void;
      cancelCameraAnim: () => void;
      setCameraPreset: (preset: CameraPreset, snapImmediate?: boolean) => void;
      partMeshes: Array<{
        pivotGroup: THREE.Group;
        mesh: THREE.Mesh;
        partId: string;
        rootPos: [number, number, number];
        explodeOffset: [number, number, number];
        meta: PartKineticMeta;
      }>;
      instNodesMesh: THREE.InstancedMesh | null;
      skeletonNodesList: CompiledSkeletonNode[];
      radiusRingGroup: THREE.Group | null;
      radiusRingHitMesh: THREE.Mesh | null;
      radiusRingNode: CompiledSkeletonNode | null;
      assemblyCenterZ: number;
      currentExplode: number;
      livePhase: number;
    } | null>(null);

    useEffect(() => {
      if (webGpuFallback && webGpuFallback.forBackend !== rendererBackend) {
        setWebGpuFallback(null);
      }
    }, [rendererBackend, webGpuFallback]);

    // Initialize WebGLRenderer or WebGPURenderer when rendererBackend changes
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareGl();
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);

      let activeBackend: ActiveRendererBackend = 'webgl2';
      let webgpuReady = false;
      let flowField: TslFlowFieldHandle | null = null;

      const useWebGpuRequested =
        !isSoftwareGl &&
        !webGpuFallbackForced &&
        rendererBackend !== 'webgl2' &&
        typeof navigator !== 'undefined' &&
        'gpu' in navigator;

      const renderer: THREE.WebGLRenderer | THREE_WEBGPU.WebGPURenderer =
        useWebGpuRequested && rendererBackend === 'webgpu'
          ? new THREE_WEBGPU.WebGPURenderer({ antialias: true })
          : new THREE.WebGLRenderer({
              antialias: !isSoftwareGl,
              powerPreference: 'high-performance',
              preserveDrawingBuffer: false,
            });

      if (renderer instanceof THREE_WEBGPU.WebGPURenderer) {
        activeBackend = 'webgpu';
      } else {
        webgpuReady = true;
        setActiveBackendState('webgl2');
      }

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
      );
      renderer.setSize(width, height);
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.setAttribute('aria-label', '3D Semantic Mesh Studio Canvas');
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const theme = BACKDROP_THEMES[backdrop];
      scene.background = new THREE.Color(theme.bg);
      scene.fog = new THREE.FogExp2(theme.fog, 0.042);

      let envRT: THREE.RenderTarget | null = null;
      if (renderer instanceof THREE.WebGLRenderer) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
        scene.environment = envRT.texture;
        pmrem.dispose();
      }

      const camera = new THREE.PerspectiveCamera(36, width / height, 0.05, 80);
      camera.position.set(4.1, 2.65, 4.55);
      (
        renderer.domElement as HTMLCanvasElement & {
          __loomCapturePng?: () => string;
        }
      ).__loomCapturePng = () => {
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/png');
      };

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 0.68, 0);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.07;
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.minDistance = 1.4;
      controls.maxDistance = 16;
      controls.update();

      // 3-Point Warm/Cool Studio Rig
      const keyLight = new THREE.DirectionalLight(theme.keyColor, theme.keyIntensity);
      keyLight.position.set(4.5, 7.5, 4.2);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 20;
      keyLight.shadow.camera.left = -3.6;
      keyLight.shadow.camera.right = 3.6;
      keyLight.shadow.camera.top = 3.6;
      keyLight.shadow.camera.bottom = -3.6;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const hemiLight = new THREE.HemisphereLight(
        theme.hemiSky,
        theme.hemiGround,
        0.95
      );
      scene.add(hemiLight);

      const rimLight = new THREE.DirectionalLight(theme.rimColor, theme.rimIntensity);
      rimLight.position.set(-4.2, 3.8, -4.5);
      scene.add(rimLight);

      // Architectural Ground Floor (offset below y=0 by 0.02 so contact shadow & grid never Z-fight)
      const floorGeo = new THREE.CircleGeometry(28, 48);
      floorGeo.rotateX(-Math.PI / 2);
      const floorMat = new THREE.MeshStandardMaterial({
        color: theme.floor,
        roughness: 0.9,
        metalness: 0.04,
      });
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.position.y = -0.022;
      floorMesh.receiveShadow = !isSoftwareGl;
      scene.add(floorMesh);

      // Precision CAD floor grid
      const gridHelper = new THREE.GridHelper(18, 36, theme.gridMain, theme.gridSub);
      gridHelper.position.y = -0.008;
      const gridMats = Array.isArray(gridHelper.material)
        ? gridHelper.material
        : [gridHelper.material];
      gridMats.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.55;
        m.polygonOffset = true;
        m.polygonOffsetFactor = -1;
        m.polygonOffsetUnits = -1;
      });
      scene.add(gridHelper);

      // Soft radial contact shadow disc directly beneath the grounded sculpture
      const contactTex = createContactShadowTexture();
      const contactGeo = new THREE.PlaneGeometry(3.4, 3.4);
      contactGeo.rotateX(-Math.PI / 2);
      const contactMat = new THREE.MeshBasicMaterial({
        map: contactTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.85,
      });
      const contactShadow = new THREE.Mesh(contactGeo, contactMat);
      contactShadow.position.y = 0.002;
      contactShadow.renderOrder = 1;
      scene.add(contactShadow);

      const bumpTex = createMicroGrainBumpTexture();
      const maxAniso =
        renderer instanceof THREE.WebGLRenderer
          ? renderer.capabilities.getMaxAnisotropy()
          : 4;
      bumpTex.anisotropy = Math.min(4, maxAniso);

      const modelGroup = new THREE.Group();
      modelGroup.name = 'Loom3D_SemanticModel';
      scene.add(modelGroup);

      const skeletonGroup = new THREE.Group();
      skeletonGroup.name = 'Loom3D_SemanticSkeleton';
      scene.add(skeletonGroup);

      const cutterGroup = new THREE.Group();
      cutterGroup.name = 'Loom3D_BooleanCutters';
      scene.add(cutterGroup);

      const physicsGroup = new THREE.Group();
      physicsGroup.name = 'Loom3D_PhysicsOverlay';
      scene.add(physicsGroup);

      // On-demand coalesced rendering + software-WebGL afterDraw pacing
      let frameId = 0;
      let disposed = false;
      let renderBusy = false;
      let renderDirty = false;
      let camAnimActive = false;
      let lastTime = performance.now();

      function afterDraw(cb: () => void) {
        if (disposed) return;
        if (!(renderer instanceof THREE.WebGLRenderer)) {
          frameId = window.setTimeout(cb, 16);
          return;
        }
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (!gl || typeof gl.fenceSync !== 'function') {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      function requestRender() {
        if (disposed) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame(() => {
          if (disposed) return;
          renderDirty = false;
          const now = performance.now();
          const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
          lastTime = now;

          let needsMore = false;

          // Smooth camera preset transition
          if (camAnimActive) {
            if (isSoftwareGl) {
              camera.position.copy(_camGoalPos);
              controls.target.copy(_camGoalTarget);
              camAnimActive = false;
            } else {
              const alpha = 1 - Math.exp(-8.5 * dt);
              camera.position.lerp(_camGoalPos, alpha);
              controls.target.lerp(_camGoalTarget, alpha);
              if (
                camera.position.distanceTo(_camGoalPos) < 0.015 &&
                controls.target.distanceTo(_camGoalTarget) < 0.015
              ) {
                camera.position.copy(_camGoalPos);
                controls.target.copy(_camGoalTarget);
                camAnimActive = false;
              } else {
                needsMore = true;
              }
            }
          }

          // Smooth exploded-anatomy + zero-weight semantic kinetic rig evaluation
          const ctx = sceneCtxRef.current;
          if (ctx) {
            const targetExp = explodeTargetRef.current;
            if (Math.abs(ctx.currentExplode - targetExp) > 0.002) {
              ctx.currentExplode = isSoftwareGl
                ? targetExp
                : THREE.MathUtils.damp(ctx.currentExplode, targetExp, 10, dt);
              if (!isSoftwareGl && Math.abs(ctx.currentExplode - targetExp) > 0.002) {
                needsMore = true;
              }
            }

            const kinetic = kineticConfigRef.current;
            if (kinetic.playing && kinetic.mode !== 'rest') {
              ctx.livePhase =
                (ctx.livePhase + dt * kinetic.speed * 2.4) % (Math.PI * 2);
              needsMore = true;
            } else {
              ctx.livePhase = kinetic.phase;
            }

            for (const entry of ctx.partMeshes) {
              const xf = evaluatePartKineticTransform(
                entry.meta,
                kinetic.mode,
                ctx.livePhase,
                kinetic.amplitude,
                ctx.assemblyCenterZ
              );
              entry.pivotGroup.position.set(
                entry.rootPos[0] +
                  entry.explodeOffset[0] * ctx.currentExplode +
                  xf.offset[0],
                entry.rootPos[1] +
                  entry.explodeOffset[1] * ctx.currentExplode +
                  xf.offset[1],
                entry.rootPos[2] +
                  entry.explodeOffset[2] * ctx.currentExplode +
                  xf.offset[2]
              );
              entry.pivotGroup.rotation.set(
                xf.rotation[0],
                xf.rotation[1],
                xf.rotation[2]
              );
              entry.pivotGroup.scale.set(xf.scale[0], xf.scale[1], xf.scale[2]);
            }
          }

          controls.update();
          if (ctx?.radiusRingGroup) {
            ctx.radiusRingGroup.lookAt(camera.position);
          }
          if (
            ctx &&
            renderer instanceof THREE_WEBGPU.WebGPURenderer &&
            webgpuReady &&
            gpuFlowFieldRef.current
          ) {
            if (!ctx.flowField) {
              ctx.flowField = createTslAerodynamicFlowField(renderer, 6144);
              scene.add(ctx.flowField.points);
            }
            ctx.flowField.points.visible = true;
            ctx.flowField.stepCompute(renderer, dt);
            needsMore = true;
          } else if (ctx?.flowField) {
            ctx.flowField.points.visible = false;
          }

          if (webgpuReady) {
            renderer.render(scene, camera);
          }

          const done = () => {
            renderBusy = false;
            if (disposed) return;
            if (renderDirty || needsMore) {
              requestRender();
            }
          };

          if (isSoftwareGl) afterDraw(done);
          else done();
        });
      }

      function cancelCameraAnim() {
        camAnimActive = false;
      }

      function setCameraPreset(preset: CameraPreset, snapImmediate = false) {
        const yTarget = 0.68;
        switch (preset) {
          case 'studio':
            _camGoalPos.set(4.1, 2.65, 4.55);
            _camGoalTarget.set(0, yTarget, 0);
            break;
          case 'front':
            _camGoalPos.set(0, 1.15, 5.4);
            _camGoalTarget.set(0, yTarget, 0);
            break;
          case 'side':
          case 'right':
            _camGoalPos.set(5.4, 1.15, 0);
            _camGoalTarget.set(0, yTarget, 0);
            break;
          case 'left':
            _camGoalPos.set(-5.4, 1.15, 0);
            _camGoalTarget.set(0, yTarget, 0);
            break;
          case 'back':
            _camGoalPos.set(0, 1.15, -5.4);
            _camGoalTarget.set(0, yTarget, 0);
            break;
          case 'three_quarter':
            _camGoalPos.set(3.8, 1.75, 4.1);
            _camGoalTarget.set(0, yTarget, 0);
            break;
          case 'closeup':
            _camGoalPos.set(0.45, 1.38, 2.25);
            _camGoalTarget.set(0, 1.18, 0);
            break;
          case 'top':
            _camGoalPos.set(0, 5.8, 0.35);
            _camGoalTarget.set(0, 0.45, 0);
            break;
        }
        if (snapImmediate || isSoftwareGl) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          camAnimActive = false;
          applyOrbitUpdate(controls, snapImmediate);
        } else {
          camAnimActive = true;
        }
        requestRender();
      }

      controls.addEventListener('start', () => {
        camAnimActive = false;
      });
      controls.addEventListener('change', () => {
        requestRender();
      });

      // Direct 3D Skeleton Joint & Radius Ring Dragging + Click-to-Select Raycasting
      const raycaster = new THREE.Raycaster();
      let pointerDownX = 0;
      let pointerDownY = 0;
      let dragMode: 'none' | 'joint' | 'radius' = 'none';
      let dragNode: CompiledSkeletonNode | null = null;
      let dragStartDist = 0.1;
      let dragStartRadius = 0.1;
      let dragGroundShiftY = 0;
      let activePointerId: number | null = null;

      const setRayFromEvent = (e: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(_rayMouse, camera);
      };

      const onPointerDown = (e: PointerEvent) => {
        pointerDownX = e.clientX;
        pointerDownY = e.clientY;
        const ctx = sceneCtxRef.current;
        if (!ctx || !showSkeletonRef.current || e.button !== 0) return;

        setRayFromEvent(e);

        // 1. Check Radius Ring handle hit first
        if (ctx.radiusRingHitMesh && ctx.radiusRingNode) {
          const ringHits = raycaster.intersectObject(ctx.radiusRingHitMesh, false);
          if (ringHits.length > 0) {
            const node = ctx.radiusRingNode;
            dragMode = 'radius';
            dragNode = { ...node, pos: [...node.pos] };
            dragGroundShiftY = assemblyRef.current.groundShiftY;
            _dragAnchor.set(node.pos[0], node.pos[1], node.pos[2]);
            camera.getWorldDirection(_camDir);
            _dragPlane.setFromNormalAndCoplanarPoint(_camDir, _dragAnchor);
            if (raycaster.ray.intersectPlane(_dragPlane, _dragHit)) {
              dragStartDist = _dragHit.distanceTo(_dragAnchor);
            } else {
              dragStartDist = node.radius;
            }
            dragStartRadius = node.radius;
            controls.enabled = false;
            activePointerId = e.pointerId;
            try {
              renderer.domElement.setPointerCapture(e.pointerId);
            } catch {
              // Ignore synthetic pointer capture errors
            }
            renderer.domElement.style.cursor = 'ew-resize';
            e.stopPropagation();
            return;
          }
        }

        // 2. Check Skeleton Joint sphere hit
        if (ctx.instNodesMesh && ctx.skeletonNodesList.length > 0) {
          const nodeHits = raycaster.intersectObject(ctx.instNodesMesh, false);
          if (nodeHits.length > 0 && nodeHits[0].instanceId !== undefined) {
            const node = ctx.skeletonNodesList[nodeHits[0].instanceId];
            if (node) {
              dragNode = { ...node, pos: [...node.pos] };
              dragGroundShiftY = assemblyRef.current.groundShiftY;
              onSelectNodeRef.current(node.partId, node.nodeIndex);
              _dragAnchor.set(node.pos[0], node.pos[1], node.pos[2]);
              camera.getWorldDirection(_camDir);
              _dragPlane.setFromNormalAndCoplanarPoint(_camDir, _dragAnchor);

              if (e.shiftKey) {
                dragMode = 'radius';
                dragStartDist = raycaster.ray.intersectPlane(_dragPlane, _dragHit)
                  ? _dragHit.distanceTo(_dragAnchor)
                  : node.radius;
                dragStartRadius = node.radius;
                renderer.domElement.style.cursor = 'ew-resize';
              } else {
                dragMode = 'joint';
                if (raycaster.ray.intersectPlane(_dragPlane, _dragHit)) {
                  _dragOffset.subVectors(_dragAnchor, _dragHit);
                } else {
                  _dragOffset.set(0, 0, 0);
                }
                renderer.domElement.style.cursor = 'grabbing';
              }

              controls.enabled = false;
              activePointerId = e.pointerId;
              try {
                renderer.domElement.setPointerCapture(e.pointerId);
              } catch {
                // Ignore synthetic pointer capture errors
              }
              e.stopPropagation();
            }
          }
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const ctx = sceneCtxRef.current;
        if (!ctx) return;

        if (dragMode !== 'none' && dragNode) {
          setRayFromEvent(e);
          if (!raycaster.ray.intersectPlane(_dragPlane, _dragHit)) return;

          if (dragMode === 'joint') {
            _dragHit.add(_dragOffset);
            const rawX = dragNode.isMirrored ? -_dragHit.x : _dragHit.x;
            const gx = Math.max(-3.2, Math.min(3.2, rawX));
            const gy = Math.max(-0.8, Math.min(4.2, _dragHit.y - dragGroundShiftY));
            const gz = Math.max(-3.2, Math.min(3.2, _dragHit.z));
            onUpdateNodeRef.current(dragNode.partId, dragNode.nodeIndex, {
              pos: [round3(gx), round3(gy), round3(gz)],
            });
          } else if (dragMode === 'radius') {
            const dist = _dragHit.distanceTo(_dragAnchor);
            const nextVisualR = Math.max(
              0.025,
              Math.min(1.25, dragStartRadius + (dist - dragStartDist))
            );
            const nextGenomeR = Math.max(
              0.025,
              Math.min(1.25, nextVisualR / Math.max(0.2, massScaleRef.current))
            );
            onUpdateNodeRef.current(dragNode.partId, dragNode.nodeIndex, {
              radius: round3(nextGenomeR),
            });
          }
          return;
        }

        // Hover feedback when Skeleton X-Ray is enabled
        if (showSkeletonRef.current && !ctx.isSoftwareGl) {
          setRayFromEvent(e);
          if (
            ctx.radiusRingHitMesh &&
            raycaster.intersectObject(ctx.radiusRingHitMesh, false).length > 0
          ) {
            renderer.domElement.style.cursor = 'ew-resize';
          } else if (
            ctx.instNodesMesh &&
            raycaster.intersectObject(ctx.instNodesMesh, false).length > 0
          ) {
            renderer.domElement.style.cursor = 'grab';
          } else {
            renderer.domElement.style.cursor = '';
          }
        }
      };

      const finishDrag = () => {
        if (dragMode !== 'none') {
          dragMode = 'none';
          dragNode = null;
          controls.enabled = true;
          renderer.domElement.style.cursor = '';
          if (activePointerId !== null) {
            try {
              renderer.domElement.releasePointerCapture(activePointerId);
            } catch {
              // Ignore
            }
            activePointerId = null;
          }
          return true;
        }
        return false;
      };

      const onPointerUp = (e: PointerEvent) => {
        if (finishDrag()) return;
        if (Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 6) {
          return; // Orbit drag, not selection click
        }
        setRayFromEvent(e);
        const hits = raycaster.intersectObjects(modelGroup.children, true);
        if (hits.length > 0) {
          const hitPartId = hits[0].object.userData?.partId as string | undefined;
          onSelectPartRef.current(hitPartId ?? null);
        } else {
          onSelectPartRef.current(null);
        }
      };

      const onPointerCancel = () => {
        finishDrag();
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown, true);
      renderer.domElement.addEventListener('pointermove', onPointerMove);
      renderer.domElement.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('pointercancel', onPointerCancel);

      const onContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const onContextRestored = () => {
        setContextLost(false);
        requestRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', onContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

      const resizeObserver = new ResizeObserver(() => {
        if (!container || disposed) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      });
      resizeObserver.observe(container);

      sceneCtxRef.current = {
        scene,
        camera,
        renderer,
        activeBackend,
        flowField,
        controls,
        modelGroup,
        skeletonGroup,
        cutterGroup,
        physicsGroup,
        floorMesh,
        gridHelper,
        contactShadow,
        keyLight,
        hemiLight,
        rimLight,
        bumpTex,
        isSoftwareGl,
        requestRender,
        cancelCameraAnim,
        setCameraPreset,
        partMeshes: [],
        instNodesMesh: null,
        skeletonNodesList: [],
        radiusRingGroup: null,
        radiusRingHitMesh: null,
        radiusRingNode: null,
        assemblyCenterZ: 0,
        currentExplode: explodeTargetRef.current,
        livePhase: kineticConfigRef.current.phase,
      };

      // Probe WebGPU hardware limits & initialize WebGPURenderer asynchronously if active
      void probeWebGpuHardware(isSoftwareGl).then(async (probe) => {
        if (disposed) return;
        if (renderer instanceof THREE_WEBGPU.WebGPURenderer) {
          try {
            await renderer.init();
            if (disposed) return;
            const gpuPmrem = new THREE_WEBGPU.PMREMGenerator(renderer);
            const gpuEnvRt = gpuPmrem.fromScene(new RoomEnvironment(), 0.04);
            envRT = gpuEnvRt;
            scene.environment = gpuEnvRt.texture;
            gpuPmrem.dispose();
            webgpuReady = true;
            setActiveBackendState('webgpu');
            onBackendStatusRef.current?.({ activeBackend: 'webgpu', probe });
            requestRender();
          } catch (err) {
            if (!disposed) {
              setWebGpuFallback({
                forBackend: rendererBackend,
                reason: formatWebGpuInitFallbackReason(err),
              });
            }
          }
        } else {
          const reportedProbe = webGpuFallbackReason
            ? buildWebGpuFallbackProbeReport(probe, webGpuFallbackReason)
            : probe;
          onBackendStatusRef.current?.({
            activeBackend: 'webgl2',
            probe: reportedProbe,
          });
        }
      });

      if (!isSoftwareGl && renderer instanceof THREE.WebGLRenderer) {
        renderer.compile(scene, camera);
      }
      requestRender();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown, true);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
        renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
        controls.dispose();
        const liveGrid = sceneCtxRef.current?.gridHelper ?? gridHelper;
        disposeGridHelper(liveGrid);
        disposeModelGroupChildren(modelGroup);
        disposeOwnedGroupChildren(skeletonGroup);
        disposeOwnedGroupChildren(cutterGroup);
        disposeOwnedGroupChildren(physicsGroup);
        sceneCtxRef.current?.flowField?.dispose();
        envRT?.dispose();
        contactTex.dispose();
        bumpTex.dispose();
        floorGeo.dispose();
        floorMat.dispose();
        contactGeo.dispose();
        contactMat.dispose();
        void Promise.resolve(renderer.dispose()).catch(() => {});
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        sceneCtxRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rendererBackend, webGpuFallbackForced]);

    // Update backdrop theme & studio lighting
    useEffect(() => {
      const ctx = sceneCtxRef.current;
      if (!ctx) return;
      const theme = BACKDROP_THEMES[backdrop];
      ctx.scene.background = new THREE.Color(theme.bg);
      ctx.scene.fog = new THREE.FogExp2(theme.fog, 0.042);
      (ctx.floorMesh.material as THREE.MeshStandardMaterial).color.setHex(theme.floor);
      ctx.keyLight.color.setHex(theme.keyColor);
      ctx.keyLight.intensity = theme.keyIntensity;
      ctx.hemiLight.color.setHex(theme.hemiSky);
      ctx.hemiLight.groundColor.setHex(theme.hemiGround);
      ctx.rimLight.color.setHex(theme.rimColor);
      ctx.rimLight.intensity = theme.rimIntensity;

      // Rebuild grid colors cleanly
      ctx.scene.remove(ctx.gridHelper);
      disposeGridHelper(ctx.gridHelper);
      const newGrid = new THREE.GridHelper(18, 36, theme.gridMain, theme.gridSub);
      newGrid.position.y = -0.008;
      const gMats = Array.isArray(newGrid.material) ? newGrid.material : [newGrid.material];
      gMats.forEach((m) => {
        m.transparent = true;
        m.opacity = backdrop === 'foundry' ? 0.5 : 0.55;
        m.polygonOffset = true;
        m.polygonOffsetFactor = -1;
        m.polygonOffsetUnits = -1;
      });
      ctx.gridHelper = newGrid;
      ctx.scene.add(newGrid);
      ctx.requestRender();
    }, [backdrop, rendererBackend, webGpuFallbackForced]);

    // Sync compiled mesh assembly, shading mode, selection highlight & Dust3D skeleton X-ray
    useEffect(() => {
      const ctx = sceneCtxRef.current;
      if (!ctx) return;

      // Dispose previous model pivot groups & meshes (skip disposing shared buffers on imported GLB clones)
      disposeModelGroupChildren(ctx.modelGroup);
      ctx.partMeshes = [];
      ctx.assemblyCenterZ = assembly.bounds.center[2];

      // Dispose previous skeleton overlay
      disposeOwnedGroupChildren(ctx.skeletonGroup);
      ctx.instNodesMesh = null;
      ctx.skeletonNodesList = [];
      ctx.radiusRingGroup = null;
      ctx.radiusRingHitMesh = null;
      ctx.radiusRingNode = null;

      // Dispose previous negative boolean cutter guides
      disposeOwnedGroupChildren(ctx.cutterGroup);

      // If an external Blender .GLB/.GLTF is loaded, render it cleanly on the studio stage!
      if (importedGlb) {
        const glbGroup = cloneNormalizedGlb(importedGlb, 2.2);
        glbGroup.userData.isImportedGlbClone = true;
        glbGroup.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = !ctx.isSoftwareGl;
            child.receiveShadow = !ctx.isSoftwareGl;
            if (shadingMode === 'wireframe') {
              child.material = new THREE.MeshStandardMaterial({
                color: 0x334155,
                wireframe: true,
              });
            } else if (shadingMode === 'clay') {
              child.material = new THREE.MeshStandardMaterial({
                color: 0xcbc2b7,
                roughness: 0.84,
                metalness: 0.02,
              });
            } else if (shadingMode === 'normal') {
              child.material = new THREE.MeshNormalMaterial();
            }
          }
        });
        ctx.modelGroup.add(glbGroup);
        ctx.requestRender();
        return;
      }

      const exp = ctx.currentExplode;
      const kinetic = kineticConfigRef.current;

      assembly.parts.forEach((part, partIndex) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(part.normals, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(part.uvs, 2));
        geo.setIndex(new THREE.BufferAttribute(part.indices, 1));
        geo.computeBoundingSphere();

        const isSelected = selectedPartId === part.partId;
        let mat: THREE.Material;

        if (shadingMode === 'normal') {
          mat = new THREE.MeshNormalMaterial({
            transparent: showSkeleton,
            opacity: showSkeleton ? 0.45 : 1,
          });
        } else if (shadingMode === 'wireframe') {
          mat = new THREE.MeshStandardMaterial({
            color: isSelected ? 0x2563eb : 0x334155,
            wireframe: true,
            roughness: 0.5,
            metalness: 0.2,
          });
        } else if (shadingMode === 'clay') {
          mat = new THREE.MeshStandardMaterial({
            color: isSelected ? 0xd9c2a8 : 0xcbc2b7,
            roughness: 0.84,
            metalness: 0.02,
            bumpMap: ctx.bumpTex,
            bumpScale: 0.008,
            emissive: isSelected ? new THREE.Color(0x2563eb) : new THREE.Color(0x000000),
            emissiveIntensity: isSelected ? 0.14 : 0,
            transparent: showSkeleton,
            opacity: showSkeleton ? 0.36 : 1,
            depthWrite: !showSkeleton,
          });
        } else {
          mat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(part.material.color),
            roughness: part.material.roughness,
            metalness: part.material.metalness,
            clearcoat: part.material.clearcoat ?? 0.1,
            clearcoatRoughness: 0.22,
            bumpMap: ctx.bumpTex,
            bumpScale: part.material.roughness > 0.55 ? 0.009 : 0.003,
            emissive: isSelected ? new THREE.Color(0x2563eb) : new THREE.Color(0x000000),
            emissiveIntensity: isSelected ? 0.18 : 0,
            transparent: showSkeleton,
            opacity: showSkeleton ? 0.34 : 1,
            depthWrite: !showSkeleton,
          });
        }

        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = part.instanceId;
        mesh.castShadow = !ctx.isSoftwareGl && !showSkeleton;
        mesh.receiveShadow = !ctx.isSoftwareGl;
        mesh.userData.partId = part.partId;
        // Offset mesh relative to anatomical root pivot so kinetic rotation pivots cleanly at the joint
        mesh.position.set(
          -part.rootPos[0],
          -part.rootPos[1],
          -part.rootPos[2]
        );

        const pivotGroup = new THREE.Group();
        pivotGroup.name = `${part.instanceId}_pivot`;
        pivotGroup.add(mesh);

        const meta: PartKineticMeta = {
          partId: part.partId,
          instanceId: part.instanceId,
          role: part.role,
          isMirrored: part.isMirrored,
          rootPos: part.rootPos,
          centroid: part.centroid,
          partIndex,
        };
        const xf = evaluatePartKineticTransform(
          meta,
          kinetic.mode,
          ctx.livePhase,
          kinetic.amplitude,
          ctx.assemblyCenterZ
        );
        pivotGroup.position.set(
          part.rootPos[0] + part.explodeOffset[0] * exp + xf.offset[0],
          part.rootPos[1] + part.explodeOffset[1] * exp + xf.offset[1],
          part.rootPos[2] + part.explodeOffset[2] * exp + xf.offset[2]
        );
        pivotGroup.rotation.set(xf.rotation[0], xf.rotation[1], xf.rotation[2]);
        pivotGroup.scale.set(xf.scale[0], xf.scale[1], xf.scale[2]);

        ctx.modelGroup.add(pivotGroup);
        ctx.partMeshes.push({
          pivotGroup,
          mesh,
          partId: part.partId,
          rootPos: part.rootPos,
          explodeOffset: part.explodeOffset,
          meta,
        });
      });

      // Scale contact shadow to match sculpture footprint
      const span = Math.max(1.6, Math.max(assembly.bounds.size[0], assembly.bounds.size[2]) * 1.45);
      ctx.contactShadow.scale.set(span / 3.4, 1, span / 3.4);

      // Render translucent coral-red wireframe cages for Negative Boolean Carve parts
      if (assembly.cutterGuides.length > 0) {
        for (const guide of assembly.cutterGuides) {
          const isSelCutter = selectedPartId === guide.partId;
          if (!showSkeleton && !isSelCutter) continue;
          const cGeo = new THREE.BufferGeometry();
          cGeo.setAttribute('position', new THREE.BufferAttribute(guide.positions, 3));
          cGeo.setIndex(new THREE.BufferAttribute(guide.indices, 1));
          cGeo.computeBoundingSphere();

          const cMat = new THREE.MeshBasicMaterial({
            color: isSelCutter ? 0xf97316 : 0xef4444,
            wireframe: true,
            transparent: true,
            opacity: isSelCutter ? 0.62 : 0.34,
            depthWrite: false,
          });
          const cMesh = new THREE.Mesh(cGeo, cMat);
          cMesh.renderOrder = 2;
          ctx.cutterGroup.add(cMesh);
        }
      }

      // Build Dust3D-inspired Interactive Semantic Skeleton X-Ray + Direct-Drag Radius Ring
      if (showSkeleton) {
        const nodeCount = assembly.skeletonNodes.length;
        if (nodeCount > 0) {
          const sphereGeo = new THREE.SphereGeometry(1, 14, 10);
          const sphereMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            emissive: 0x1e3a8a,
            emissiveIntensity: 0.32,
            roughness: 0.28,
            metalness: 0.2,
          });
          const instNodes = new THREE.InstancedMesh(sphereGeo, sphereMat, nodeCount);
          const cSelectedNode = new THREE.Color(0xf59e0b);
          const cSelectedPart = new THREE.Color(0xfbbf24);
          const cPrimary = new THREE.Color(0x2563eb);
          const cMirror = new THREE.Color(0x0ea5e9);
          const cCutter = new THREE.Color(0xef4444);
          const cCutterSel = new THREE.Color(0xf97316);

          let ringTargetNode: CompiledSkeletonNode | null = null;

          for (let i = 0; i < nodeCount; i++) {
            const n = assembly.skeletonNodes[i];
            const isExactSel =
              selectedPartId === n.partId &&
              n.nodeIndex === selectedNodeIndex &&
              !n.isMirrored;
            const visR = Math.max(
              0.036,
              Math.min(0.11, n.radius * (isExactSel ? 0.54 : 0.44))
            );
            _boneMid.set(n.pos[0], n.pos[1], n.pos[2]);
            _scaleVec.set(visR, visR, visR);
            _quat.identity();
            _mat4.compose(_boneMid, _quat, _scaleVec);
            instNodes.setMatrixAt(i, _mat4);

            const col = n.isCutter
              ? isExactSel || selectedPartId === n.partId
                ? cCutterSel
                : cCutter
              : isExactSel
                ? cSelectedNode
                : selectedPartId === n.partId
                  ? cSelectedPart
                  : n.isMirrored
                    ? cMirror
                    : cPrimary;
            instNodes.setColorAt(i, col);

            if (isExactSel) {
              ringTargetNode = n;
            }
          }

          if (!ringTargetNode) {
            ringTargetNode =
              assembly.skeletonNodes.find(
                (n) => n.partId === selectedPartId && !n.isMirrored
              ) ??
              assembly.skeletonNodes.find((n) => !n.isMirrored) ??
              assembly.skeletonNodes[0];
          }

          instNodes.instanceMatrix.needsUpdate = true;
          if (instNodes.instanceColor) instNodes.instanceColor.needsUpdate = true;
          instNodes.computeBoundingSphere();
          instNodes.renderOrder = 4;
          ctx.skeletonGroup.add(instNodes);
          ctx.instNodesMesh = instNodes;
          ctx.skeletonNodesList = assembly.skeletonNodes;

          // Interactive camera-facing Radius Ring around the active joint
          if (ringTargetNode) {
            const ringGroup = new THREE.Group();
            ringGroup.position.set(
              ringTargetNode.pos[0],
              ringTargetNode.pos[1],
              ringTargetNode.pos[2]
            );
            ringGroup.lookAt(ctx.camera.position);

            const rVisual = Math.max(0.055, ringTargetNode.radius);
            const visTorus = new THREE.Mesh(
              new THREE.TorusGeometry(rVisual, 0.014, 10, 36),
              new THREE.MeshBasicMaterial({
                color: ringTargetNode.isCutter ? 0xf97316 : 0xf59e0b,
                transparent: true,
                opacity: 0.94,
                depthTest: false,
              })
            );
            visTorus.renderOrder = 6;
            ringGroup.add(visTorus);

            // Invisible thicker hit-torus so grabbing the radius ring is effortless
            const hitTorus = new THREE.Mesh(
              new THREE.TorusGeometry(rVisual, 0.058, 8, 24),
              new THREE.MeshBasicMaterial({
                transparent: true,
                opacity: 0,
                depthWrite: false,
              })
            );
            ringGroup.add(hitTorus);

            ctx.skeletonGroup.add(ringGroup);
            ctx.radiusRingGroup = ringGroup;
            ctx.radiusRingHitMesh = hitTorus;
            ctx.radiusRingNode = ringTargetNode;
          }
        }

        const boneCount = assembly.skeletonBones.length;
        if (boneCount > 0) {
          const cylGeo = new THREE.CylinderGeometry(0.015, 0.015, 1, 8);
          const cylMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            roughness: 0.4,
            metalness: 0.35,
          });
          const instBones = new THREE.InstancedMesh(cylGeo, cylMat, boneCount);
          const cBoneSolid = new THREE.Color(0x1e293b);
          const cBoneCutter = new THREE.Color(0xdc2626);
          for (let i = 0; i < boneCount; i++) {
            const b = assembly.skeletonBones[i];
            _boneStart.set(b.a[0], b.a[1], b.a[2]);
            _boneEnd.set(b.b[0], b.b[1], b.b[2]);
            _boneDir.subVectors(_boneEnd, _boneStart);
            const len = _boneDir.length();
            if (len < 1e-5) continue;
            _boneMid.addVectors(_boneStart, _boneEnd).multiplyScalar(0.5);
            _quat.setFromUnitVectors(_upAxis, _boneDir.normalize());
            _scaleVec.set(1, len, 1);
            _mat4.compose(_boneMid, _quat, _scaleVec);
            instBones.setMatrixAt(i, _mat4);
            instBones.setColorAt(i, b.isCutter ? cBoneCutter : cBoneSolid);
          }
          instBones.instanceMatrix.needsUpdate = true;
          if (instBones.instanceColor) instBones.instanceColor.needsUpdate = true;
          instBones.computeBoundingSphere();
          instBones.renderOrder = 3;
          ctx.skeletonGroup.add(instBones);
        }
      }

      ctx.requestRender();
    }, [
      assembly,
      shadingMode,
      showSkeleton,
      selectedPartId,
      selectedNodeIndex,
      importedGlb,
      rendererBackend,
      webGpuFallbackForced,
    ]);

    // Sync 3D Physics Diagnostic Overlay (Support Polygon, CoM Plumb Line, CoP, Stress Hotspots)
    useEffect(() => {
      const ctx = sceneCtxRef.current;
      if (!ctx) return;

      disposeOwnedGroupChildren(ctx.physicsGroup);

      if (!showPhysicsOverlay) {
        ctx.requestRender();
        return;
      }

      const stableHex = physicsReport.isStaticallyStable ? 0x10b981 : 0xf59e0b;

      // 1. Ground Support Polygon Convex Hull on XZ floor
      if (physicsReport.supportHull.length >= 3) {
        const shape = new THREE.Shape();
        physicsReport.supportHull.forEach(([hx, hz], idx) => {
          // Shape lies in XY, then rotateX(-PI/2) maps (x, y, 0) -> (x, 0, -y)
          if (idx === 0) shape.moveTo(hx, -hz);
          else shape.lineTo(hx, -hz);
        });
        shape.closePath();

        const fillGeo = new THREE.ShapeGeometry(shape);
        fillGeo.rotateX(-Math.PI / 2);
        const fillMat = new THREE.MeshBasicMaterial({
          color: stableHex,
          transparent: true,
          opacity: backdrop === 'foundry' ? 0.2 : 0.16,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const fillMesh = new THREE.Mesh(fillGeo, fillMat);
        fillMesh.position.y = 0.014;
        fillMesh.renderOrder = 2;
        ctx.physicsGroup.add(fillMesh);

        const hullPts = physicsReport.supportHull.map(
          ([hx, hz]) => new THREE.Vector3(hx, 0.018, hz)
        );
        const hullLineGeo = new THREE.BufferGeometry().setFromPoints(hullPts);
        const hullLineMat = new THREE.LineBasicMaterial({
          color: stableHex,
          transparent: true,
          opacity: 0.92,
        });
        const hullLoop = new THREE.LineLoop(hullLineGeo, hullLineMat);
        hullLoop.renderOrder = 3;
        ctx.physicsGroup.add(hullLoop);
      }

      // 2. Center of Mass (CoM) orb + vertical gravity plumb line + floor drop target
      const [cx, cy, cz] = physicsReport.com;
      const comColor = physicsReport.isStaticallyStable ? 0x10b981 : 0xf43f5e;
      const comSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.064, 16, 12),
        new THREE.MeshStandardMaterial({
          color: comColor,
          emissive: comColor,
          emissiveIntensity: 0.55,
          roughness: 0.25,
          metalness: 0.2,
        })
      );
      comSphere.position.set(cx, cy, cz);
      comSphere.renderOrder = 5;
      ctx.physicsGroup.add(comSphere);

      const plumbGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(cx, cy, cz),
        new THREE.Vector3(cx, 0.018, cz),
      ]);
      const plumbMat = new THREE.LineBasicMaterial({
        color: comColor,
        transparent: true,
        opacity: 0.85,
      });
      const plumbLine = new THREE.Line(plumbGeo, plumbMat);
      plumbLine.renderOrder = 4;
      ctx.physicsGroup.add(plumbLine);

      const dropRingGeo = new THREE.RingGeometry(0.055, 0.088, 28);
      dropRingGeo.rotateX(-Math.PI / 2);
      const dropRing = new THREE.Mesh(
        dropRingGeo,
        new THREE.MeshBasicMaterial({
          color: comColor,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
        })
      );
      dropRing.position.set(cx, 0.02, cz);
      dropRing.renderOrder = 4;
      ctx.physicsGroup.add(dropRing);

      // 3. Aerodynamic Center of Pressure (CoP) diamond marker + pitch stability lever
      const [px, py, pz] = physicsReport.cop;
      const copDiamond = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.052, 0),
        new THREE.MeshStandardMaterial({
          color: 0x0ea5e9,
          emissive: 0x0284c7,
          emissiveIntensity: 0.5,
          roughness: 0.25,
          metalness: 0.3,
        })
      );
      copDiamond.position.set(px, py, pz);
      copDiamond.renderOrder = 5;
      ctx.physicsGroup.add(copDiamond);

      const pitchGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(cx, cy, cz),
        new THREE.Vector3(px, py, pz),
      ]);
      const pitchLine = new THREE.Line(
        pitchGeo,
        new THREE.LineBasicMaterial({
          color: 0x0ea5e9,
          transparent: true,
          opacity: 0.7,
        })
      );
      pitchLine.renderOrder = 4;
      ctx.physicsGroup.add(pitchLine);

      // 4. High-Stress Cantilever Bending Hotspots (stress > 0.55)
      const highHotspots = physicsReport.hotspots
        .filter((h) => h.stress > 0.55)
        .slice(0, 8);
      for (const h of highHotspots) {
        const isCritical = h.stress > 1.15;
        const ringColor = isCritical ? 0xef4444 : 0xf97316;
        const ringScale = Math.min(1.45, 0.85 + h.stress * 0.25);
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.068 * ringScale, 0.011, 8, 20),
          new THREE.MeshBasicMaterial({
            color: ringColor,
            transparent: true,
            opacity: 0.9,
          })
        );
        ring.position.set(h.pos[0], h.pos[1], h.pos[2]);
        ring.rotation.x = Math.PI / 2;
        ring.renderOrder = 5;
        ctx.physicsGroup.add(ring);
      }

      ctx.requestRender();
    }, [
      physicsReport,
      showPhysicsOverlay,
      backdrop,
      rendererBackend,
      webGpuFallbackForced,
    ]);

    // Trigger exploded-view, kinetic rig & TSL GPU flow-field updates
    useEffect(() => {
      sceneCtxRef.current?.requestRender();
    }, [explodeAmount, kineticConfig, gpuFlowField]);

    // Expose camera presets, live kinetic phase, WGSL Taubin compute relax & real GLB binary export
    useImperativeHandle(
      ref,
      () => ({
        setCameraPreset(preset: CameraPreset) {
          sceneCtxRef.current?.setCameraPreset(preset);
        },
        getCurrentKineticPhase() {
          return sceneCtxRef.current?.livePhase ?? kineticConfigRef.current.phase;
        },
        async runWgslMeshRelax(): Promise<WgslRelaxResult> {
          const ctx = sceneCtxRef.current;
          const t0 = performance.now();
          if (!ctx || ctx.partMeshes.length === 0) {
            return {
              positions: new Float32Array(0),
              executedOn: 'cpu-fallback',
              elapsedMs: 0,
              vertexCount: 0,
              rmsDisplacement: 0,
            };
          }
          let totalVerts = 0;
          let weightedRms = 0;
          let executedOn: WgslRelaxResult['executedOn'] = 'cpu-fallback';

          for (const entry of ctx.partMeshes) {
            const geo = entry.mesh.geometry;
            const posAttr = geo.getAttribute('position');
            const idxAttr = geo.getIndex();
            if (!posAttr || !idxAttr) continue;

            const posCopy = new Float32Array(posAttr.array as Float32Array);
            const res = await runWgslTaubinMeshRelax(
              posCopy,
              idxAttr.array as ArrayLike<number>,
              {
                iterations: 2,
                preferCpuFallback: ctx.isSoftwareGl,
              }
            );
            (posAttr.array as Float32Array).set(res.positions);
            posAttr.needsUpdate = true;
            geo.computeVertexNormals();

            if (res.executedOn === 'webgpu-wgsl') {
              executedOn = 'webgpu-wgsl';
            }
            totalVerts += res.vertexCount;
            weightedRms += res.rmsDisplacement * res.vertexCount;
          }

          ctx.requestRender();
          return {
            positions: new Float32Array(0),
            executedOn,
            elapsedMs: Number((performance.now() - t0).toFixed(2)),
            vertexCount: totalVerts,
            rmsDisplacement:
              totalVerts > 0
                ? Number((weightedRms / totalVerts).toFixed(5))
                : 0,
          };
        },
        async exportGLB(filename: string) {
          const ctx = sceneCtxRef.current;
          if (!ctx) {
            throw new Error('Asset 3D viewport scene is not initialized.');
          }
          await downloadViewportGlb([ctx.modelGroup], filename);
        },
        async exportAnimatedGLB(filename: string) {
          return exportAnimatedSkinnedGLB(
            assemblyRef.current,
            filename,
            kineticConfigRef.current.amplitude
          );
        },
      }),
      []
    );

    const cameraHelpId = useId();
    const isDarkBackdrop = backdrop === 'foundry';

    const selectableParts = useMemo<SelectableViewportItem[]>(() => {
      const seen = new Set<string>();
      const out: SelectableViewportItem[] = [];
      for (const part of assembly.parts) {
        if (seen.has(part.partId)) continue;
        seen.add(part.partId);
        out.push({ id: part.partId, label: part.name });
      }
      return out;
    }, [assembly.parts]);

    const getStudioCamera = useCallback(
      () => sceneCtxRef.current?.camera ?? null,
      []
    );
    const getStudioControls = useCallback(
      () => sceneCtxRef.current?.controls ?? null,
      []
    );
    const requestStudioRender = useCallback(() => {
      sceneCtxRef.current?.requestRender();
    }, []);
    const handleBeforeStudioCameraStep = useCallback(() => {
      sceneCtxRef.current?.cancelCameraAnim();
    }, []);
    const handleResetStudioView = useCallback(
      ({ prefersReducedMotion }: { prefersReducedMotion: boolean }) => {
        sceneCtxRef.current?.setCameraPreset('studio', prefersReducedMotion);
      },
      []
    );
    const handleSelectStudioPart = useCallback((item: SelectableViewportItem) => {
      onSelectPartRef.current(item.id);
    }, []);

    const cameraControls = useOrbitCameraKeyboard({
      getCamera: getStudioCamera,
      getControls: getStudioControls,
      requestRender: requestStudioRender,
      defaultPosition: [4.1, 2.65, 4.55],
      defaultTarget: [0, 0.68, 0],
      onBeforeCameraStep: handleBeforeStudioCameraStep,
      onResetView: handleResetStudioView,
      items: selectableParts,
      activeItemId: selectedPartId,
      itemNoun: 'part',
      onSelectItem: handleSelectStudioPart,
    });

    return (
      <div
        className="relative w-full h-full select-none"
        data-testid="studio-viewport"
        data-backend={activeBackendState}
        data-vertices={assembly.totalVertices}
        data-triangles={assembly.totalTriangles}
        data-parts={assembly.parts.length}
      >
        <div
          ref={mountRef}
          tabIndex={0}
          role="region"
          aria-roledescription="3D viewport"
          aria-label="3D Sculpt Studio viewport"
          aria-describedby={cameraHelpId}
          onKeyDown={cameraControls.onKeyDown}
          className={`w-full h-full ${
            isDarkBackdrop
              ? 'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-sky-400'
              : 'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600'
          }`}
        />
        <ViewportCameraControls
          viewportLabel="3D Sculpt Studio"
          actions={cameraControls.actions}
          statusMessage={cameraControls.statusMessage}
          helpId={cameraHelpId}
          items={selectableParts}
          activeItem={cameraControls.activeItem}
          itemNoun="part"
          isDark={isDarkBackdrop}
        />
        {contextLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#eceef2] text-slate-700 z-20">
            <div className="max-w-sm text-center px-6 py-5 bg-white border border-slate-200 rounded-xl shadow-sm">
              <p className="font-display text-base font-semibold text-slate-900">
                WebGL Context Paused
              </p>
              <p className="mt-1 text-sm text-slate-600">
                The 3D viewport is recovering its graphics context.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }
);
