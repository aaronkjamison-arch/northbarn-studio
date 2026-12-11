import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';
import { ECS_GAME_CARTRIDGES } from './ecsWire';
import {
  buildStandalonePlayable3DGameHtml,
  escapeHtmlComment,
  serializeJsonForScript,
} from './standaloneGameExporter';
import {
  STANDALONE_ROOM_ENVIRONMENT_SHIM_BASE64,
  STANDALONE_THREE_RUNTIME_BASE64,
  STANDALONE_THREE_VERSION,
} from './generated/standaloneThreeRuntime';
import { STANDALONE_ECS_SIM_RUNTIME_BASE64 } from './generated/standaloneEcsSimRuntime';
import { compileStandaloneEcsSimBase64 } from '../../scripts/buildStandaloneEcsSimRuntime';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '..', '..');

test('buildStandalonePlayable3DGameHtml emits offline HTML5 3D WebGL game with embedded Three.js data-URL importmap and zero unpkg.com URLs', () => {
  const cartridge = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const html = buildStandalonePlayable3DGameHtml(cartridge);

  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('<script type="importmap">'));
  assert.ok(html.includes('RoomEnvironment'));
  assert.ok(html.includes('data-start="true"'));
  assert.ok(html.includes(cartridge.name));
  assert.ok(html.includes('const GENOME ='));
  assert.ok(!html.includes('unpkg.com'), 'Exported HTML must not reference unpkg.com');

  const importMapMatch = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(importMapMatch, 'Expected <script type="importmap"> block');
  const importMap = JSON.parse(importMapMatch[1]) as { imports: Record<string, string> };
  assert.ok(
    importMap.imports['three']?.startsWith('data:text/javascript;base64,'),
    'Expected "three" import map entry to be an embedded base64 data URL'
  );
  assert.ok(
    importMap.imports['three/addons/environments/RoomEnvironment.js']?.startsWith(
      'data:text/javascript;base64,'
    ),
    'Expected RoomEnvironment import map entry to be an embedded base64 data URL'
  );
  assert.ok(
    importMap.imports['loom3d/ecs-sim-core']?.startsWith('data:text/javascript;base64,'),
    'Expected "loom3d/ecs-sim-core" import map entry to be an embedded base64 data URL'
  );
  for (const [specifier, target] of Object.entries(importMap.imports)) {
    assert.ok(
      !target.includes('unpkg.com') && !/^https?:\/\//i.test(target),
      `Import map entry "${specifier}" must be offline (no external HTTP/HTTPS URL)`
    );
  }
});

test('Generated standalone Three.js runtime matches installed node_modules/three version and decodes to valid ESM', () => {
  const threePkgPath = path.join(REPO_ROOT, 'node_modules', 'three', 'package.json');
  const threePkg = JSON.parse(fs.readFileSync(threePkgPath, 'utf8')) as { version: string };

  assert.equal(
    STANDALONE_THREE_VERSION,
    threePkg.version,
    'Generated standalone Three.js runtime version must match node_modules/three/package.json'
  );
  assert.ok(
    STANDALONE_THREE_RUNTIME_BASE64.length > 100_000,
    'Expected non-empty base64-encoded Three.js runtime bundle'
  );

  const decodedRuntime = Buffer.from(STANDALONE_THREE_RUNTIME_BASE64, 'base64').toString('utf8');
  assert.ok(decodedRuntime.includes('WebGLRenderer'), 'Decoded bundle must include WebGLRenderer');
  assert.ok(decodedRuntime.includes('RoomEnvironment'), 'Decoded bundle must include RoomEnvironment');

  const decodedShim = Buffer.from(STANDALONE_ROOM_ENVIRONMENT_SHIM_BASE64, 'base64').toString('utf8');
  assert.equal(decodedShim.trim(), "export { RoomEnvironment } from 'three';");
});

test('Generated standalone ECS simulation runtime matches src/ecs-engine/ecsSimCore.ts and decodes to valid ESM', async () => {
  const { bundleBase64 } = await compileStandaloneEcsSimBase64();
  assert.equal(
    STANDALONE_ECS_SIM_RUNTIME_BASE64,
    bundleBase64,
    'Generated src/ecs-engine/generated/standaloneEcsSimRuntime.ts is out of date; run npm run build:standalone-ecs-sim'
  );

  const decoded = Buffer.from(STANDALONE_ECS_SIM_RUNTIME_BASE64, 'base64').toString('utf8');
  assert.ok(decoded.includes('createEcsSimState'), 'Decoded ECS sim bundle must export createEcsSimState');
  assert.ok(decoded.includes('stepEcsSim'), 'Decoded ECS sim bundle must export stepEcsSim');
  assert.ok(decoded.includes('getPlayerEntity'), 'Decoded ECS sim bundle must export getPlayerEntity');
  assert.ok(decoded.includes('IDLE_ECS_INPUT'), 'Decoded ECS sim bundle must export IDLE_ECS_INPUT');
});

test('buildStandalonePlayable3DGameHtml escapes unsafe HTML characters in titles and pitches', () => {
  const cartridge = {
    ...structuredClone(ECS_GAME_CARTRIDGES[1]),
    name: 'Sky <script>alert(1)</script> Spires',
  };
  const html = buildStandalonePlayable3DGameHtml(cartridge);

  assert.ok(!html.includes('<title>Sky <script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('buildStandalonePlayable3DGameHtml prevents HTML comment breakout via --!> in pitch', () => {
  const inertMarker = '--!><meta name="nb-comment-breakout" content="1"><!--';
  const genome = {
    ...structuredClone(ECS_GAME_CARTRIDGES[0]),
    pitch: `Arena test ${inertMarker} tail`,
  };
  const html = buildStandalonePlayable3DGameHtml(genome);
  const headContent = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1] ?? '';

  assert.ok(headContent.length > 0);
  assert.ok(!headContent.includes('--!><meta name="nb-comment-breakout" content="1">'));
  const headWithoutComment = headContent.replace(/<!--[\s\S]*?-->/, '');
  assert.ok(!headWithoutComment.includes('<meta name="nb-comment-breakout"'));
  assert.equal((headContent.match(/<!--/g) ?? []).length, 1);
  assert.equal((headContent.match(/-->/g) ?? []).length, 1);
  assert.equal((headContent.match(/--!>/g) ?? []).length, 0);

  const genomeMatch = html.match(/const GENOME = (\{[\s\S]*?\});/);
  assert.ok(genomeMatch, 'Expected live GENOME JSON payload in module script');
  const parsedGenome = JSON.parse(genomeMatch[1]);
  assert.equal(parsedGenome.pitch, genome.pitch);
});

test('buildStandalonePlayable3DGameHtml escapes comment sequences and raw HTML tags across genome fields without altering GENOME JSON', () => {
  const base = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const mutatedArchetypes = base.archetypes.map((arch, index) => {
    if (index === 0) {
      return { ...arch, name: 'Ace --!><svg> <!--' };
    }
    if (index === 1) {
      return { ...arch, name: 'Bot ---->---!><b>' };
    }
    return arch;
  });

  const genome = {
    ...base,
    name: 'Nova R&D --!><b>X</b> <!-- -->',
    genre: 'Sim ---><i>Y</i> ---!>',
    pitch: 'Pitch R&D --!> --> <!-- ---!> ----> <img src=x onerror=alert(1)> end',
    controlsHint: 'WASD ---!> ----> <!-- --!> <span>Go</span>',
    archetypes: mutatedArchetypes,
  };

  const html = buildStandalonePlayable3DGameHtml(genome);
  const headContent = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1] ?? '';
  const commentMatch = headContent.match(/<!--([\s\S]*?)-->/);

  assert.ok(commentMatch, 'Expected ECS-Wire HTML comment in <head>');
  const commentBody = commentMatch[1];

  // Exactly one opening and closing comment delimiter in <head>, and no comment-end-bang
  assert.equal((headContent.match(/<!--/g) ?? []).length, 1);
  assert.equal((headContent.match(/-->/g) ?? []).length, 1);
  assert.equal((headContent.match(/--!>/g) ?? []).length, 0);

  // Comment body itself must not contain any raw --, <!--, -->, or --!> sequences
  assert.ok(!commentBody.includes('--'), 'HTML comment body must not contain raw --');
  assert.ok(!commentBody.includes('--!>'), 'HTML comment body must not contain raw --!>');
  assert.ok(!commentBody.includes('-->'), 'HTML comment body must not contain raw -->');
  assert.ok(!commentBody.includes('<!--'), 'HTML comment body must not contain raw <!--');
  assert.ok(!commentBody.includes('---!>'), 'HTML comment body must not contain raw ---!>');
  assert.ok(!commentBody.includes('---->'), 'HTML comment body must not contain raw ---->');

  // Strings with & (like R&D) must remain unmangled in HTML comments
  assert.ok(commentBody.includes('R&D'), 'Expected R&D to remain unmangled in HTML comment');
  assert.ok(!commentBody.includes('R&amp;D'), 'HTML comment must not entity-mangle R&D into R&amp;D');

  // Live GENOME JSON payload must remain unaltered
  const genomeMatch = html.match(/const GENOME = (\{[\s\S]*?\});/);
  assert.ok(genomeMatch, 'Expected live GENOME JSON payload in module script');
  const parsedGenome = JSON.parse(genomeMatch[1]);
  assert.equal(parsedGenome.name, genome.name);
  assert.equal(parsedGenome.genre, genome.genre);
  assert.equal(parsedGenome.pitch, genome.pitch);
  assert.equal(parsedGenome.controlsHint, genome.controlsHint);
  assert.equal(parsedGenome.archetypes[0].name, genome.archetypes[0].name);
  if (genome.archetypes.length > 1) {
    assert.equal(parsedGenome.archetypes[1].name, genome.archetypes[1].name);
  }
});

import vm from 'node:vm';
import {
  createEcsSimState,
  getPlayerEntity,
  IDLE_ECS_INPUT,
  MAX_ACTIVE_PROJECTILES,
  stepEcsSim,
  type EcsInputState,
  type EcsSimState,
} from './ecsSim';
import type { EcsGameGenome } from './ecsWire';

interface ExportedRuntimeHandle {
  getState: () => EcsSimState;
  getPlayer: () => ReturnType<typeof getPlayerEntity>;
  step: (dt: number, input?: EcsInputState, timeScale?: number) => void;
  advanceFrame: (dt: number, overrideInput?: EcsInputState) => void;
  reset: (nextPhase?: EcsSimState['phase']) => void;
  setPhase: (nextPhase: EcsSimState['phase']) => void;
}

interface ResourceStats {
  geometriesCreated: number;
  geometriesDisposed: number;
  materialsCreated: number;
  materialsDisposed: number;
  envTargetsCreated: number;
  envTargetsDisposed: number;
  roomEnvDisposed: number;
  gridDisposed: number;
  rendererDisposed: number;
  cancelAnimationFrameCalls: number;
  sceneChildrenCount: number;
}

interface HeadlessExportHarness {
  runtime: ExportedRuntimeHandle;
  dispatchWindowEvent: (type: string, event?: Record<string, unknown>) => void;
  dispatchCanvasEvent: (type: string, event?: Record<string, unknown>) => void;
  getBodyState: () => string;
  getHudValues: () => { hp: string; score: string; time: string };
  getResourceStats: () => ResourceStats;
  getCameraState: () => {
    position: { x: number; y: number; z: number };
    lookAt: { x: number; y: number; z: number };
  };
}

function createHeadlessExportRuntime(
  genome: EcsGameGenome,
  options: { autostart?: boolean } = {}
): HeadlessExportHarness {
  const html = buildStandalonePlayable3DGameHtml(genome);
  const scriptMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script type="module"> in exported HTML');
  const rawScript = scriptMatch[1];

  // Security guardrail: exported runtime must never use eval or new Function
  assert.ok(!/\beval\s*\(/.test(rawScript), 'Exported runtime must not use eval()');
  assert.ok(!/\bnew\s+Function\b/.test(rawScript), 'Exported runtime must not use new Function()');

  assert.ok(rawScript.includes("import * as THREE from 'three';"));
  assert.ok(rawScript.includes("import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';"));
  assert.match(rawScript, /from\s+'loom3d\/ecs-sim-core';/);

  const importMapMatch = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(importMapMatch, 'Expected <script type="importmap"> block in exported HTML');
  const importMap = JSON.parse(importMapMatch[1]) as { imports: Record<string, string> };
  const simCoreDataUrl = importMap.imports['loom3d/ecs-sim-core'];
  assert.ok(
    simCoreDataUrl?.startsWith('data:text/javascript;base64,'),
    'Expected loom3d/ecs-sim-core base64 data URL in importmap'
  );
  const simCoreEsm = Buffer.from(
    simCoreDataUrl.slice('data:text/javascript;base64,'.length),
    'base64'
  ).toString('utf8');
  const simCoreCjs = transformSync(simCoreEsm, { format: 'cjs', target: 'es2022' }).code;
  const simCoreModule: { exports: Record<string, unknown> } = { exports: {} };
  vm.runInNewContext(
    simCoreCjs,
    {
      module: simCoreModule,
      exports: simCoreModule.exports,
      Math,
      Number,
      String,
      Set,
      Map,
      Array,
      Object,
    },
    { filename: 'embedded-ecs-sim-core.cjs' }
  );

  const executableScript = rawScript
    .replace(/^\s*import\s+\*\s+as\s+THREE\s+from\s+'three';\s*$/m, '')
    .replace(
      /^\s*import\s+\{\s*RoomEnvironment\s*\}\s+from\s+'three\/addons\/environments\/RoomEnvironment\.js';\s*$/m,
      ''
    )
    .replace(/^\s*import\s+\{[\s\S]*?\}\s+from\s+'loom3d\/ecs-sim-core';\s*$/m, '');

  class MockVec2 {
    x: number;
    y: number;
    constructor(x = 0, y = 0) {
      this.x = x;
      this.y = y;
    }
  }

  class MockVec3 {
    x: number;
    y: number;
    z: number;
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    set(x: number, y: number, z: number) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
    copy(v: MockVec3) {
      this.x = v.x;
      this.y = v.y;
      this.z = v.z;
      return this;
    }
    lerp(v: MockVec3, alpha: number) {
      this.x += (v.x - this.x) * alpha;
      this.y += (v.y - this.y) * alpha;
      this.z += (v.z - this.z) * alpha;
      return this;
    }
  }

  class MockEuler {
    x = 0;
    y = 0;
    z = 0;
    order = 'XYZ';
    set(x: number, y: number, z: number, order = 'XYZ') {
      this.x = x;
      this.y = y;
      this.z = z;
      this.order = order;
      return this;
    }
  }

  class MockObject3D {
    position = new MockVec3();
    rotation = new MockEuler();
    scale = new MockVec3(1, 1, 1);
    children: MockObject3D[] = [];
    visible = true;
    frustumCulled = true;
    add(child: MockObject3D) {
      this.children.push(child);
    }
    remove(child: MockObject3D) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
    }
    lookAt(_x: unknown, _y?: number, _z?: number) {}
  }

  const stats = {
    geometriesCreated: 0,
    geometriesDisposed: 0,
    materialsCreated: 0,
    materialsDisposed: 0,
    envTargetsCreated: 0,
    envTargetsDisposed: 0,
    roomEnvDisposed: 0,
    gridDisposed: 0,
    rendererDisposed: 0,
    cancelAnimationFrameCalls: 0,
  };
  let activeScene: MockObject3D | null = null;
  let activeCamera: MockObject3D | null = null;
  const lastCameraLookAt = new MockVec3();

  class MockGeometry {
    constructor() {
      stats.geometriesCreated++;
    }
    dispose() {
      stats.geometriesDisposed++;
    }
  }

  class MockMaterial {
    constructor() {
      stats.materialsCreated++;
    }
    dispose() {
      stats.materialsDisposed++;
    }
  }

  class MockBufferGeometry extends MockGeometry {
    attrs = new Map<string, { setXYZ: () => void; needsUpdate: boolean }>();
    setFromPoints(_pts: MockVec3[]) {
      this.attrs.set('position', { setXYZ: () => {}, needsUpdate: false });
      return this;
    }
    getAttribute(name: string) {
      return this.attrs.get(name);
    }
  }

  const canvasListeners = new Map<string, Array<(e: Record<string, unknown>) => void>>();
  const mockCanvas = {
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    addEventListener: (type: string, fn: (e: Record<string, unknown>) => void) => {
      const list = canvasListeners.get(type) ?? [];
      list.push(fn);
      canvasListeners.set(type, list);
    },
  };

  const mockTHREE = {
    SRGBColorSpace: 'srgb',
    ACESFilmicToneMapping: 1,
    Vector2: MockVec2,
    Vector3: MockVec3,
    Plane: class {
      constructor(_n: MockVec3, _c: number) {}
    },
    Raycaster: class {
      ray = {
        intersectPlane: (_plane: unknown, target: MockVec3) => {
          target.set(12, 0.8, -6);
          return true;
        },
      };
      setFromCamera(_ndc: MockVec2, _cam: unknown) {}
    },
    WebGLRenderer: class {
      domElement = mockCanvas;
      outputColorSpace = '';
      toneMapping = 0;
      toneMappingExposure = 1;
      setPixelRatio() {}
      setSize() {}
      render() {}
      dispose() {
        stats.rendererDisposed++;
      }
    },
    Scene: class extends MockObject3D {
      background: unknown = null;
      fog: unknown = null;
      environment: unknown = null;
      constructor() {
        super();
        activeScene = this;
      }
    },
    Color: class {
      constructor(public value: string) {}
    },
    FogExp2: class {
      constructor(public color: string, public density: number) {}
    },
    PMREMGenerator: class {
      fromScene() {
        stats.envTargetsCreated++;
        return {
          texture: {},
          dispose: () => {
            stats.envTargetsDisposed++;
          },
        };
      }
      dispose() {}
    },
    HemisphereLight: class extends MockObject3D {},
    DirectionalLight: class extends MockObject3D {},
    PerspectiveCamera: class extends MockObject3D {
      aspect = 1;
      fov = 68;
      constructor() {
        super();
        activeCamera = this;
      }
      override lookAt(x: unknown, y?: number, z?: number) {
        if (x && typeof x === 'object' && 'x' in x && 'y' in x && 'z' in x) {
          const v = x as MockVec3;
          lastCameraLookAt.set(v.x, v.y, v.z);
        } else if (typeof x === 'number' && typeof y === 'number' && typeof z === 'number') {
          lastCameraLookAt.set(x, y, z);
        }
      }
      updateProjectionMatrix() {}
    },
    PlaneGeometry: class extends MockGeometry {},
    CylinderGeometry: class extends MockGeometry {},
    BoxGeometry: class extends MockGeometry {},
    SphereGeometry: class extends MockGeometry {},
    TorusGeometry: class extends MockGeometry {},
    OctahedronGeometry: class extends MockGeometry {},
    BufferGeometry: MockBufferGeometry,
    MeshStandardMaterial: class extends MockMaterial {},
    LineBasicMaterial: class extends MockMaterial {},
    Mesh: class extends MockObject3D {
      constructor(public geometry?: unknown, public material?: unknown) {
        super();
      }
    },
    Line: class extends MockObject3D {
      constructor(public geometry: MockBufferGeometry, public material?: unknown) {
        super();
      }
    },
    GridHelper: class extends MockObject3D {
      dispose() {
        stats.gridDisposed++;
      }
    },
    Group: class extends MockObject3D {},
    Clock: class {
      getDelta() {
        return 1 / 60;
      }
    },
  };

  class MockRoomEnvironment {
    dispose() {
      stats.roomEnvDisposed++;
    }
  }

  function makeElement(id: string) {
    const classes = new Set<string>();
    const listeners = new Map<string, Array<(e: Record<string, unknown>) => void>>();
    return {
      id,
      textContent: '',
      style: { display: '', width: '' },
      classList: {
        add: (c: string) => classes.add(c),
        remove: (c: string) => classes.delete(c),
        contains: (c: string) => classes.has(c),
      },
      appendChild: () => {},
      blur: () => {},
      addEventListener: (type: string, fn: (e: Record<string, unknown>) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
    };
  }

  const elements: Record<string, ReturnType<typeof makeElement>> = {
    'canvas-mount': makeElement('canvas-mount'),
    'playing-hud': makeElement('playing-hud'),
    'modal-overlay': makeElement('modal-overlay'),
    'start-btn': makeElement('start-btn'),
    'modal-kicker': makeElement('modal-kicker'),
    'modal-title': makeElement('modal-title'),
    'modal-desc': makeElement('modal-desc'),
    'hud-hp': makeElement('hud-hp'),
    'hud-hp-bar': makeElement('hud-hp-bar'),
    'hud-score': makeElement('hud-score'),
    'hud-time': makeElement('hud-time'),
  };

  const windowListeners = new Map<string, Array<(e: Record<string, unknown>) => void>>();
  const docListeners = new Map<string, Array<(e: Record<string, unknown>) => void>>();
  const body = { dataset: { state: 'title' } };

  const mockDocument = {
    body,
    getElementById: (id: string) => elements[id] ?? null,
    createElement: (tag: string) => (tag === 'canvas' ? mockCanvas : makeElement(tag)),
    addEventListener: (type: string, fn: (e: Record<string, unknown>) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
  };

  const mockWindow: Record<string, unknown> = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    location: { search: options.autostart ? '?autostart=1' : '' },
    addEventListener: (type: string, fn: (e: Record<string, unknown>) => void) => {
      const list = windowListeners.get(type) ?? [];
      list.push(fn);
      windowListeners.set(type, list);
    },
  };

  let fakeNow = 0;
  const context = vm.createContext({
    THREE: mockTHREE,
    RoomEnvironment: MockRoomEnvironment,
    createEcsSimState: simCoreModule.exports.createEcsSimState,
    stepEcsSim: simCoreModule.exports.stepEcsSim,
    getPlayerEntity: simCoreModule.exports.getPlayerEntity,
    IDLE_ECS_INPUT: simCoreModule.exports.IDLE_ECS_INPUT,
    window: mockWindow,
    document: mockDocument,
    URLSearchParams,
    performance: { now: () => (fakeNow += 16.666) },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {
      stats.cancelAnimationFrameCalls++;
    },
    console,
    Math,
    Number,
    String,
    Set,
    Map,
    Array,
    Object,
  });

  vm.runInContext(executableScript, context, { filename: 'exported-standalone-runtime.js' });

  const runtime = mockWindow.__LOOM_ECS_RUNTIME__ as ExportedRuntimeHandle;
  assert.ok(runtime, 'Expected window.__LOOM_ECS_RUNTIME__ hook from exported HTML');

  return {
    runtime,
    dispatchWindowEvent: (type, event = {}) => {
      const evt = { preventDefault: () => {}, ...event };
      for (const fn of windowListeners.get(type) ?? []) fn(evt);
    },
    dispatchCanvasEvent: (type, event = {}) => {
      const evt = { preventDefault: () => {}, ...event };
      for (const fn of canvasListeners.get(type) ?? []) fn(evt);
    },
    getBodyState: () => body.dataset.state,
    getHudValues: () => ({
      hp: elements['hud-hp'].textContent,
      score: elements['hud-score'].textContent,
      time: elements['hud-time'].textContent,
    }),
    getResourceStats: () => ({
      ...stats,
      sceneChildrenCount: activeScene?.children.length ?? 0,
    }),
    getCameraState: () => ({
      position: {
        x: activeCamera?.position.x ?? 0,
        y: activeCamera?.position.y ?? 0,
        z: activeCamera?.position.z ?? 0,
      },
      lookAt: {
        x: lastCameraLookAt.x,
        y: lastCameraLookAt.y,
        z: lastCameraLookAt.z,
      },
    }),
  };
}

test('All 4 built-in cartridges have exact frame-0 spawn parity (counts, coordinates, yaw) with ecsSim.ts', () => {
  for (const rawCartridge of ECS_GAME_CARTRIDGES) {
    const cartridge = structuredClone(rawCartridge);
    const canonical = createEcsSimState(cartridge, 'playing');
    const { runtime } = createHeadlessExportRuntime(cartridge, { autostart: true });
    const exported = runtime.getState();

    assert.equal(
      exported.entities.length,
      canonical.entities.length,
      `${cartridge.id}: entity count mismatch`
    );

    for (let i = 0; i < canonical.entities.length; i++) {
      const c = canonical.entities[i];
      const e = exported.entities[i];
      assert.equal(e.archetypeId, c.archetypeId, `${cartridge.id}[${i}] archetypeId`);
      assert.equal(e.team, c.team, `${cartridge.id}[${i}] team`);
      assert.ok(Math.abs(e.x - c.x) < 1e-6, `${cartridge.id}[${i}] x: ${e.x} vs ${c.x}`);
      assert.ok(Math.abs(e.y - c.y) < 1e-6, `${cartridge.id}[${i}] y: ${e.y} vs ${c.y}`);
      assert.ok(Math.abs(e.z - c.z) < 1e-6, `${cartridge.id}[${i}] z: ${e.z} vs ${c.z}`);
      assert.ok(Math.abs(e.yaw - c.yaw) < 1e-6, `${cartridge.id}[${i}] yaw: ${e.yaw} vs ${c.yaw}`);
    }
  }
});

test('All 4 built-in cartridges maintain multi-tick simulation parity with stepEcsSim', () => {
  for (const rawCartridge of ECS_GAME_CARTRIDGES) {
    const cartridge = structuredClone(rawCartridge);
    const canonical = createEcsSimState(cartridge, 'playing');
    const { runtime } = createHeadlessExportRuntime(cartridge, { autostart: true });

    for (let i = 0; i < 60; i++) {
      stepEcsSim(canonical, 1 / 60, IDLE_ECS_INPUT, 1.0);
      runtime.step(1 / 60, IDLE_ECS_INPUT, 1.0);
    }

    const exported = runtime.getState();
    const cPlayer = getPlayerEntity(canonical)!;
    const ePlayer = runtime.getPlayer()!;
    assert.ok(cPlayer && ePlayer, `${cartridge.id}: player must remain alive`);
    assert.ok(Math.abs(ePlayer.x - cPlayer.x) < 1e-4, `${cartridge.id} player.x drift`);
    assert.ok(Math.abs(ePlayer.y - cPlayer.y) < 1e-4, `${cartridge.id} player.y drift`);
    assert.ok(Math.abs(ePlayer.z - cPlayer.z) < 1e-4, `${cartridge.id} player.z drift`);
    assert.equal(exported.entities.length, canonical.entities.length, `${cartridge.id} entity count drift`);
    assert.equal(exported.score, canonical.score, `${cartridge.id} score drift`);
    assert.ok(Math.abs(exported.timeRemaining - canonical.timeRemaining) < 1e-6);
  }
});

test('canyon_hover_raid spawns finish_arch within player bounds and awards victory on goal collision', () => {
  const canyon = structuredClone(ECS_GAME_CARTRIDGES[3]);
  const { runtime } = createHeadlessExportRuntime(canyon, { autostart: true });
  const state = runtime.getState();

  const player = runtime.getPlayer()!;
  const arch = state.entities.find((e) => e.archetypeId === 'finish_arch')!;
  assert.ok(arch, 'Expected finish_arch goal entity');
  assert.equal(player.z, 42, 'Canyon player should spawn at z = 42');
  assert.ok(
    Math.abs(arch.z) <= canyon.world.boundZ,
    `finish_arch z=${arch.z} must be within ±boundZ (${canyon.world.boundZ})`
  );

  // Move player forward via hover_thrust
  const zBefore = player.z;
  for (let i = 0; i < 15; i++) {
    runtime.step(1 / 60, { ...IDLE_ECS_INPUT, moveZ: 1 });
  }
  assert.ok(player.z < zBefore - 2, 'hover_thrust should propel player forward along -Z');

  // Position player into finish_arch to verify WIN_MATCH rule
  player.x = arch.x;
  player.y = arch.y;
  player.z = arch.z;
  runtime.step(1 / 60, IDLE_ECS_INPUT);

  assert.equal(state.phase, 'gameover');
  assert.equal(state.outcome, 'victory');
  assert.ok(state.score >= 300, `Expected WIN_MATCH +300 score, got ${state.score}`);
});

test('skyspire_ruins supports landing on stone_pad, Space coyote jump, and reaching summit_portal', () => {
  const sky = structuredClone(ECS_GAME_CARTRIDGES[1]);
  const { runtime, dispatchWindowEvent } = createHeadlessExportRuntime(sky, { autostart: true });
  const state = runtime.getState();

  // Settle onto starting stone_pad
  for (let i = 0; i < 30; i++) {
    runtime.advanceFrame(1 / 60);
  }
  const hero = runtime.getPlayer()!;
  assert.equal(hero.grounded, true, 'Hero should land on starting stone_pad');
  const startY = hero.y;

  // Trigger Space keydown for jump
  dispatchWindowEvent('keydown', { code: 'Space' });
  runtime.advanceFrame(1 / 60);
  assert.ok(hero.vy > 8, `Expected Space jump upward velocity, got ${hero.vy}`);
  assert.equal(hero.grounded, false);

  // Release Space for variable jump cut
  const vyBeforeCut = hero.vy;
  dispatchWindowEvent('keyup', { code: 'Space' });
  runtime.advanceFrame(1 / 60);
  assert.ok(hero.vy < vyBeforeCut * 0.6, 'Space keyup should apply variable jump cut');
  assert.ok(hero.y > startY, 'Hero should rise above starting pad');

  // Verify summit_portal sits atop the highest stone_pad and triggers victory on contact
  const portal = state.entities.find((e) => e.archetypeId === 'summit_portal')!;
  const pads = state.entities.filter((e) => e.archetypeId === 'stone_pad');
  const topPad = pads[pads.length - 1];
  assert.ok(portal && topPad);
  assert.ok(Math.abs(portal.x - topPad.x) < 1e-6);
  assert.ok(Math.abs(portal.z - topPad.z) < 1e-6);
  assert.ok(Math.abs(portal.y - (topPad.y + 1.1)) < 1e-6);

  hero.x = portal.x;
  hero.y = portal.y;
  hero.z = portal.z;
  hero.vy = 0;
  runtime.step(1 / 60, IDLE_ECS_INPUT);
  assert.equal(state.phase, 'gameover');
  assert.equal(state.outcome, 'victory');
  assert.equal(state.score, 500);
});

test('iron_crypt_tactics heals 24 HP on repair_shard with 0 score and supports mouse aim/fire', () => {
  const crypt = structuredClone(ECS_GAME_CARTRIDGES[2]);
  const { runtime, dispatchCanvasEvent } = createHeadlessExportRuntime(crypt, { autostart: true });
  const state = runtime.getState();
  const mech = runtime.getPlayer()!;

  // Mouse pointer move + left click fires autocannon_shell in top_twin_stick
  dispatchCanvasEvent('pointermove', { clientX: 600, clientY: 200 });
  dispatchCanvasEvent('pointerdown', { button: 0, clientX: 600, clientY: 200 });
  runtime.advanceFrame(1 / 60);
  const shells = state.entities.filter((e) => e.archetypeId === 'autocannon_shell');
  assert.ok(shells.length >= 1, 'Mouse left-click should fire autocannon_shell');
  dispatchCanvasEvent('pointerup', { button: 0 });

  // Spawn a repair_shard directly on the damaged mech
  mech.hp = 60;
  const repairArch = state.archetypeMap.get('repair_shard')!;
  state.entities.push({
    ...mech,
    uid: 9999,
    archetypeId: repairArch.id,
    team: repairArch.team,
    x: mech.x,
    y: mech.y,
    z: mech.z,
    radius: repairArch.radius,
    height: repairArch.height,
    hp: 1,
    maxHp: 1,
    koTimer: 0,
    invulnTimer: 0,
    ttl: -1,
  });

  runtime.step(1 / 60, IDLE_ECS_INPUT);
  assert.equal(mech.hp, 84, 'repair_shard must heal exactly 24 HP via GENOME rule r5');
  assert.equal(state.score, 0, 'repair_shard must award 0 score (no hardcoded pickup score)');
  assert.equal(
    state.entities.some((e) => e.uid === 9999),
    false,
    'repair_shard should be consumed after healing'
  );
});

test('nebula_viper_6dof fires plasma on Space, destroys asteroids/drones, drops shield_cell, keeps turrets stationary, and clamps +boundY', () => {
  const space = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const { runtime, dispatchWindowEvent } = createHeadlessExportRuntime(space, { autostart: true });
  const state = runtime.getState();
  const ship = runtime.getPlayer()!;

  // Verify upper +boundY clamping in void_space
  ship.y = space.world.boundY + 10;
  ship.vy = 20;
  runtime.step(1 / 60, IDLE_ECS_INPUT);
  assert.ok(ship.y <= space.world.boundY, `Expected player.y <= ${space.world.boundY}, got ${ship.y}`);

  // Reset to clean position for Space firing + asteroid/drone combat test
  ship.x = 0;
  ship.y = 4;
  ship.z = 0;
  ship.vx = 0;
  ship.vy = 0;
  ship.vz = 0;
  ship.yaw = 0;
  ship.pitch = 0;

  // Record initial aegis_turret positions
  const turrets = state.entities.filter((e) => e.archetypeId === 'aegis_turret');
  assert.equal(turrets.length, 3);
  const turretStarts = turrets.map((t) => ({ uid: t.uid, x: t.x, y: t.y, z: t.z }));

  // Move one turret within 30m off the +X line of fire so it telegraphs and fires hazard projectiles without being destroyed by asteroid fire
  turrets[0].x = 0;
  turrets[0].y = 4;
  turrets[0].z = 25;
  turrets[0].weaponCooldown = 0;
  turretStarts[0] = { uid: turrets[0].uid, x: 0, y: 4, z: 25 };

  // Place an asteroid directly in front of player and hold Space
  const asteroid = state.entities.find((e) => e.archetypeId === 'iron_asteroid')!;
  asteroid.x = 8;
  asteroid.y = 4;
  asteroid.z = 0;
  asteroid.hp = 20;

  dispatchWindowEvent('keydown', { code: 'Space' });
  let sawPlayerPlasma = false;
  let sawHazardProjectile = false;

  for (let i = 0; i < 60; i++) {
    runtime.advanceFrame(1 / 60);
    if (state.entities.some((e) => e.archetypeId === 'player_plasma' && e.team === 'projectile')) {
      sawPlayerPlasma = true;
    }
    if (state.entities.some((e) => e.archetypeId === 'enemy_plasma' && e.team === 'hazard')) {
      sawHazardProjectile = true;
    }
  }
  dispatchWindowEvent('keyup', { code: 'Space' });

  assert.equal(sawPlayerPlasma, true, 'Space keydown should fire player_plasma bolts');
  assert.equal(
    state.entities.some((e) => e.uid === asteroid.uid),
    false,
    'Plasma bolts should damage and destroy iron_asteroid via ON_COLLIDE rule r2'
  );
  assert.ok(state.score >= 40, 'Destroying iron_asteroid should award >= 40 score via ON_DESTROY rule r4');
  assert.equal(sawHazardProjectile, true, 'Stationary aegis_turret should telegraph and fire enemy_plasma hazard');

  // Verify every aegis_turret remained completely stationary
  for (const start of turretStarts) {
    const t = state.entities.find((e) => e.uid === start.uid);
    if (t) {
      assert.equal(t.x, start.x, 'aegis_turret x must remain stationary');
      assert.equal(t.y, start.y, 'aegis_turret y must remain stationary');
      assert.equal(t.z, start.z, 'aegis_turret z must remain stationary');
    }
  }

  // Place a raider_drone in front of ship and destroy it to verify shield_cell drop via spawnArchetypeId
  const drone = state.entities.find((e) => e.archetypeId === 'raider_drone' && e.koTimer <= 0)!;
  const cellsBefore = state.entities.filter((e) => e.archetypeId === 'shield_cell').length;
  ship.x = 0;
  ship.y = 4;
  ship.z = 0;
  ship.yaw = 0;
  ship.pitch = 0;
  ship.weaponCooldown = 0;
  drone.x = 7;
  drone.y = 4;
  drone.z = 0;
  drone.vx = 0;
  drone.vy = 0;
  drone.vz = 0;
  drone.hp = 20;

  dispatchWindowEvent('keydown', { code: 'Space' });
  let sawShieldCellDrop = false;
  for (let i = 0; i < 30; i++) {
    runtime.advanceFrame(1 / 60);
    const cellsNow = state.entities.filter((e) => e.archetypeId === 'shield_cell').length;
    if (cellsNow > cellsBefore) {
      sawShieldCellDrop = true;
      break;
    }
  }
  dispatchWindowEvent('keyup', { code: 'Space' });

  assert.ok(state.ruleFireCounts['r3'] >= 1, 'Expected ON_DESTROY rule r3 to fire for raider_drone');
  assert.equal(sawShieldCellDrop, true, 'Destroying raider_drone should spawn shield_cell drop via ON_DESTROY rule r3');
});

test('Synthetic rules: ON_TIMER, HEAL, BOUNCE_IMPULSE, survive_timer, clear_hostiles, and respawnSec', () => {
  // 1. survive_timer + ON_TIMER + respawnSec
  const surviveGenome = structuredClone(ECS_GAME_CARTRIDGES[2]);
  surviveGenome.world.winRule = 'survive_timer';
  surviveGenome.world.timeLimitSec = 45;
  surviveGenome.spawners = surviveGenome.spawners.map((sp) =>
    sp.archetypeId === 'stalker_golem' ? { ...sp, count: 2, respawnSec: 1.0 } : sp
  );
  surviveGenome.rules.push({
    id: 'r_timer',
    enabled: true,
    trigger: 'ON_TIMER',
    subjectTag: 'player',
    targetTag: 'any',
    effect: 'SCORE',
    amount: 1.5,
    spawnArchetypeId: 'none',
  });

  const { runtime: surviveRt } = createHeadlessExportRuntime(surviveGenome, { autostart: true });
  const surviveState = surviveRt.getState();

  // Remove one stalker_golem and step 1.2s to verify respawnSec wave respawn
  const golemIdx = surviveState.entities.findIndex((e) => e.archetypeId === 'stalker_golem');
  assert.ok(golemIdx >= 0);
  surviveState.entities.splice(golemIdx, 1);
  assert.equal(surviveState.entities.filter((e) => e.archetypeId === 'stalker_golem').length, 1);

  for (let i = 0; i < 30; i++) {
    surviveRt.step(0.05, IDLE_ECS_INPUT); // 1.5s total
  }
  assert.equal(
    surviveState.entities.filter((e) => e.archetypeId === 'stalker_golem' && e.koTimer <= 0).length,
    2,
    'respawnSec wave timer should respawn depleted stalker_golem'
  );

  // Step another 1.5s (3.0s wall-step total) so ON_TIMER (1.5s interval) fires
  for (let i = 0; i < 30; i++) {
    surviveRt.step(0.05, IDLE_ECS_INPUT);
  }
  assert.ok(surviveState.ruleFireCounts['r_timer'] >= 1, 'ON_TIMER rule should fire');
  assert.ok(surviveState.score >= 1, 'ON_TIMER SCORE effect should add score');

  // Exhaust timeRemaining to verify survive_timer awards VICTORY (not defeat)
  surviveState.timeRemaining = 0.02;
  surviveRt.step(0.05, IDLE_ECS_INPUT);
  assert.equal(surviveState.phase, 'gameover');
  assert.equal(surviveState.outcome, 'victory', 'survive_timer must award victory at timeRemaining <= 0');

  // 2. clear_hostiles checks hostilesCleared >= winTarget (not enemiesLeft === 0)
  const clearGenome = structuredClone(ECS_GAME_CARTRIDGES[2]);
  clearGenome.world.winRule = 'clear_hostiles';
  clearGenome.world.winTarget = 2;
  const { runtime: clearRt } = createHeadlessExportRuntime(clearGenome, { autostart: true });
  const clearState = clearRt.getState();

  // Removing enemies without clearing hostilesCleared must NOT win
  clearState.entities = clearState.entities.filter((e) => e.team !== 'enemy');
  clearRt.step(1 / 60, IDLE_ECS_INPUT);
  assert.equal(clearState.phase, 'playing', 'clear_hostiles must not win when hostilesCleared < winTarget');

  // Reaching hostilesCleared >= winTarget triggers victory
  clearState.hostilesCleared = 2;
  clearRt.step(1 / 60, IDLE_ECS_INPUT);
  assert.equal(clearState.phase, 'gameover');
  assert.equal(clearState.outcome, 'victory');

  // 3. BOUNCE_IMPULSE parity with ecsSim.ts
  const bounceGenome = structuredClone(ECS_GAME_CARTRIDGES[1]);
  const { runtime: bounceRt } = createHeadlessExportRuntime(bounceGenome, { autostart: true });
  const bounceState = bounceRt.getState();
  const hero = bounceRt.getPlayer()!;
  const sentinel = bounceState.entities.find((e) => e.archetypeId === 'ruin_sweeper')!;
  hero.invulnTimer = 0;
  hero.x = sentinel.x + 0.5;
  hero.y = sentinel.y;
  hero.z = sentinel.z;
  hero.vx = 0;
  hero.vy = 0;
  hero.vz = 0;
  bounceRt.step(1 / 60, IDLE_ECS_INPUT);
  assert.ok(hero.vx > 5, `Expected BOUNCE_IMPULSE to push hero +X, got vx=${hero.vx}`);
  assert.ok(hero.vy > 2, `Expected BOUNCE_IMPULSE upward kick, got vy=${hero.vy}`);
});

test('buildStandalonePlayable3DGameHtml escapes </script>, <!--, -->, --!>, U+2028, and U+2029 in embedded GENOME script', () => {
  const payload = 'Test </script><!-- --> --!> -- line\u2028para\u2029 end';
  const genome = {
    ...structuredClone(ECS_GAME_CARTRIDGES[0]),
    pitch: payload,
  };

  const html = buildStandalonePlayable3DGameHtml(genome);
  const scriptMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Expected single intact <script type="module"> block');
  const scriptBody = scriptMatch[1];

  const genomeLineMatch = scriptBody.match(/const GENOME = (\{[\s\S]*?\});/);
  assert.ok(genomeLineMatch, 'Expected GENOME JSON literal in module script');
  const rawJson = genomeLineMatch[1];

  assert.ok(!rawJson.includes('</script>'), 'Raw </script> must not appear in GENOME JSON');
  assert.ok(!rawJson.includes('<'), 'Raw < must not appear in GENOME JSON');
  assert.ok(!rawJson.includes('>'), 'Raw > must not appear in GENOME JSON');
  assert.ok(!rawJson.includes('<!--'), 'Raw <!-- must not appear in GENOME JSON');
  assert.ok(!rawJson.includes('-->'), 'Raw --> must not appear in GENOME JSON');
  assert.ok(!rawJson.includes('--!>'), 'Raw --!> must not appear in GENOME JSON');
  assert.ok(!rawJson.includes('\u2028'), 'Raw U+2028 must not appear in GENOME JSON');
  assert.ok(!rawJson.includes('\u2029'), 'Raw U+2029 must not appear in GENOME JSON');
  assert.ok(rawJson.includes('\\u003c'), 'Expected < to be escaped as \\u003c');
  assert.ok(rawJson.includes('\\u003e'), 'Expected > to be escaped as \\u003e');
  assert.ok(rawJson.includes('\\u2028'), 'Expected U+2028 to be escaped as \\u2028');
  assert.ok(rawJson.includes('\\u2029'), 'Expected U+2029 to be escaped as \\u2029');

  const parsed = JSON.parse(rawJson);
  assert.equal(parsed.pitch, payload, 'Escaped GENOME JSON must round-trip payload identically');
});

test('escapeHtmlComment guards leading > / ->, trailing <!-, breaks every -- run, and preserves R&D', () => {
  assert.equal(escapeHtmlComment('R&D'), 'R&D');
  assert.ok(!escapeHtmlComment('>hello').startsWith('>'));
  assert.ok(!escapeHtmlComment('->hello').startsWith('->'));
  assert.ok(!escapeHtmlComment('hello<!-').endsWith('<!-'));
  assert.ok(!escapeHtmlComment('hello-').endsWith('-'));

  for (const sample of ['--', '---', '----', '<!--', '-->', '--!>', '--->---!>']) {
    const escaped = escapeHtmlComment(sample);
    assert.ok(!escaped.includes('--'), `Expected no "--" in escaped "${sample}", got "${escaped}"`);
    assert.ok(!escaped.includes('<!--'));
    assert.ok(!escaped.includes('-->'));
    assert.ok(!escaped.includes('--!>'));
  }

  const serialized = serializeJsonForScript({ text: 'a<b>c\u2028d\u2029e' });
  assert.equal(serialized, '{"text":"a\\u003cb\\u003ec\\u2028d\\u2029e"}');
  assert.deepEqual(JSON.parse(serialized), { text: 'a<b>c\u2028d\u2029e' });
});

test('Exported standalone HTML displays a clear WebGL2 failure message in overlay when WebGL2 context creation fails', () => {
  const html = buildStandalonePlayable3DGameHtml(structuredClone(ECS_GAME_CARTRIDGES[0]));
  const scriptMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script type="module">');

  const executableScript = scriptMatch[1]
    .replace(/^\s*import\s+\*\s+as\s+THREE\s+from\s+'three';\s*$/m, '')
    .replace(
      /^\s*import\s+\{\s*RoomEnvironment\s*\}\s+from\s+'three\/addons\/environments\/RoomEnvironment\.js';\s*$/m,
      ''
    )
    .replace(/^\s*import\s+\{[\s\S]*?\}\s+from\s+'loom3d\/ecs-sim-core';\s*$/m, '');

  const elements: Record<string, { textContent: string; style: { display: string }; classList: { hidden: boolean; add: (c: string) => void; remove: (c: string) => void } }> = {};
  for (const id of ['canvas-mount', 'modal-overlay', 'modal-kicker', 'modal-title', 'modal-desc', 'start-btn']) {
    elements[id] = {
      textContent: '',
      style: { display: '' },
      classList: {
        hidden: id === 'modal-overlay',
        add(c: string) {
          if (c === 'hidden') this.hidden = true;
        },
        remove(c: string) {
          if (c === 'hidden') this.hidden = false;
        },
      },
    };
  }

  const body = { dataset: { state: 'title' } };
  const consoleErrors: unknown[] = [];

  const context = vm.createContext({
    THREE: {
      WebGLRenderer: class {
        constructor() {
          throw new Error('Error creating WebGL2 context.');
        }
      },
    },
    RoomEnvironment: class {},
    window: { location: { search: '' }, addEventListener: () => {} },
    document: {
      body,
      getElementById: (id: string) => elements[id] ?? null,
      createElement: () => ({ getContext: () => null }),
      addEventListener: () => {},
    },
    URLSearchParams,
    performance: { now: () => 0 },
    requestAnimationFrame: () => 1,
    console: { ...console, error: (...args: unknown[]) => consoleErrors.push(args) },
    Math,
    Number,
    String,
    Set,
    Map,
    Array,
    Object,
  });

  vm.runInContext(executableScript, context, { filename: 'exported-webgl2-error.js' });

  assert.equal(body.dataset.state, 'error');
  assert.equal(elements['modal-overlay'].classList.hidden, false);
  assert.match(elements['modal-kicker'].textContent, /WEBGL2/i);
  assert.match(elements['modal-title'].textContent, /WebGL2/i);
  assert.match(elements['modal-desc'].textContent, /WebGL2/i);
  assert.equal(elements['start-btn'].style.display, 'none');
  assert.equal(consoleErrors.length, 1);
});

test('EngineExportModal lazy-loads standaloneGameExporter, guards async export errors with role="alert", and enforces >=44px hit targets + focus-visible rings', () => {
  const modalPath = path.join(REPO_ROOT, 'src', 'components', 'EngineExportModal.tsx');
  const src = fs.readFileSync(modalPath, 'utf8');

  assert.doesNotMatch(
    src,
    /^\s*import\s+.*from\s+['"]\.\.\/ecs-engine\/standaloneGameExporter['"]/m,
    'EngineExportModal must not statically import standaloneGameExporter at top level'
  );
  assert.match(
    src,
    /await\s+import\(\s*['"]\.\.\/ecs-engine\/standaloneGameExporter['"]\s*\)/,
    'EngineExportModal must lazy-load standaloneGameExporter via dynamic import()'
  );
  assert.match(src, /useDialogA11y\(\{\s*open,\s*onClose,\s*containerRef:\s*dialogRef,\s*canClose\s*\}\)/);
  assert.match(src, /role="alert"/);
  assert.match(src, /aria-busy=\{busyHtml\}/);

  const buttonTags = [...src.matchAll(/<button\b(?:=>|[^>])*>/gs)].map((m) => m[0]);
  assert.equal(buttonTags.length, 9, 'Expected 9 interactive buttons in EngineExportModal');
  for (const [idx, tag] of buttonTags.entries()) {
    assert.match(tag, /min-h-\[44px\]/, `EngineExportModal button #${idx + 1} must have min-h-[44px]`);
    assert.match(tag, /min-w-\[44px\]/, `EngineExportModal button #${idx + 1} must have min-w-[44px]`);
    assert.match(
      tag,
      /\bstudio-focus-ring\b/,
      `EngineExportModal button #${idx + 1} must have high-contrast semantic focus-visible ring`
    );
  }
});

test('Exported standalone runtime maintains parity with ecsSim.ts for multi-cell large-radius collisions, wildcard rule order, and projectile caps', () => {
  // 1. Large-radius multi-cell collision & wildcard rule ordering parity
  const genome = structuredClone(ECS_GAME_CARTRIDGES[2]);
  const pillarArch = genome.archetypes.find((a) => a.body === 'static')!;
  pillarArch.radius = 8.0;
  genome.rules = [
    {
      id: 'r_any_1',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'any',
      targetTag: pillarArch.id,
      effect: 'SCORE',
      amount: 100,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_player_2',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'player',
      targetTag: pillarArch.id,
      effect: 'SCORE',
      amount: 200,
      spawnArchetypeId: 'none',
    },
  ];

  const canonical = createEcsSimState(structuredClone(genome), 'playing');
  const { runtime } = createHeadlessExportRuntime(structuredClone(genome), { autostart: true });
  const exported = runtime.getState();

  for (const st of [canonical, exported]) {
    const player = st.entities.find((e) => e.team === 'player')!;
    const pillar = st.entities.find((e) => e.archetypeId === pillarArch.id)!;
    st.entities = [player, pillar];
    pillar.x = 0;
    pillar.y = 0;
    pillar.z = 0;
    pillar.radius = 8.0;
    player.x = 8.4;
    player.y = 0;
    player.z = 0;
    player.vx = 0;
    player.vz = 0;
  }

  stepEcsSim(canonical, 1 / 60, IDLE_ECS_INPUT);
  runtime.step(1 / 60, IDLE_ECS_INPUT);

  assert.equal(exported.score, canonical.score);
  assert.equal(exported.score, 330);
  assert.ok(Math.abs(exported.entities[0].x - canonical.entities[0].x) < 1e-6);
  assert.ok(exported.entities[0].x > 8.7, 'Expected large-radius multi-cell separation in exported runtime');

  // 2. Projectile cap parity in exported standalone runtime
  const capGenome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const shipArch = capGenome.archetypes.find((a) => a.team === 'player')!;
  shipArch.weapon = 'spread_pulse';
  shipArch.fireCooldown = 0.01;

  const capCanonical = createEcsSimState(structuredClone(capGenome), 'playing');
  const { runtime: capRt } = createHeadlessExportRuntime(structuredClone(capGenome), { autostart: true });
  const capExported = capRt.getState();

  capCanonical.entities = [capCanonical.entities.find((e) => e.team === 'player')!];
  capExported.entities = [capExported.entities.find((e) => e.team === 'player')!];

  for (let i = 0; i < 40; i++) {
    capCanonical.entities[0].weaponCooldown = 0;
    capExported.entities[0].weaponCooldown = 0;
    const fireInput = { ...IDLE_ECS_INPUT, jumpOrFireHeld: true };
    stepEcsSim(capCanonical, 1 / 60, fireInput);
    capRt.step(1 / 60, fireInput);
  }

  const canonicalProj = capCanonical.entities.filter(
    (e) => e.team === 'projectile' || e.team === 'hazard'
  ).length;
  const exportedProj = capExported.entities.filter(
    (e) => e.team === 'projectile' || e.team === 'hazard'
  ).length;
  assert.equal(canonicalProj, MAX_ACTIVE_PROJECTILES);
  assert.equal(exportedProj, MAX_ACTIVE_PROJECTILES);
  assert.equal(capExported.entities.length, capCanonical.entities.length);
});

test('Pressing Escape then Enter in exported HTML transitions phase playing -> paused -> playing and prevents default on Enter', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const { runtime, dispatchWindowEvent, getBodyState } = createHeadlessExportRuntime(genome, {
    autostart: true,
  });

  assert.equal(runtime.getState().phase, 'playing');
  assert.equal(getBodyState(), 'playing');

  dispatchWindowEvent('keydown', { code: 'Escape' });
  assert.equal(runtime.getState().phase, 'paused');
  assert.equal(getBodyState(), 'paused');

  let enterPrevented = false;
  dispatchWindowEvent('keydown', {
    code: 'Enter',
    preventDefault: () => {
      enterPrevented = true;
    },
  });
  assert.equal(enterPrevented, true, 'Enter on paused overlay must call preventDefault()');
  assert.equal(runtime.getState().phase, 'playing');
  assert.equal(getBodyState(), 'playing');
});

test('Exported standalone runtime has exact 60-tick parity with stepEcsSim for zero-speed patrol_sweeper, ON_TIMER (including toString ID), and ON_LOW_HP', () => {
  const genome = structuredClone(ECS_GAME_CARTRIDGES[1]);
  const sweeperArch = genome.archetypes.find((a) => a.aiBrain === 'patrol_sweeper')!;
  sweeperArch.speed = 0;
  genome.rules.push(
    {
      id: 'toString',
      enabled: true,
      trigger: 'ON_TIMER',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 0.5,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_slow_timer',
      enabled: true,
      trigger: 'ON_TIMER',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 2.0,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_low_hp',
      enabled: true,
      trigger: 'ON_LOW_HP',
      subjectTag: 'player',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 40,
      spawnArchetypeId: 'none',
    }
  );

  const canonical = createEcsSimState(structuredClone(genome), 'playing');
  const { runtime } = createHeadlessExportRuntime(structuredClone(genome), { autostart: true });
  const exported = runtime.getState();

  const cSweeperStart = canonical.entities.find((e) => e.archetypeId === sweeperArch.id)!;
  const startX = cSweeperStart.x;
  const startZ = cSweeperStart.z;

  for (let tick = 0; tick < 60; tick++) {
    if (tick === 20) {
      getPlayerEntity(canonical)!.hp = 25;
      runtime.getPlayer()!.hp = 25;
    }
    stepEcsSim(canonical, 1 / 60, IDLE_ECS_INPUT, 1.0);
    runtime.step(1 / 60, IDLE_ECS_INPUT, 1.0);
  }

  assert.equal(exported.entities.length, canonical.entities.length);
  for (let i = 0; i < canonical.entities.length; i++) {
    const c = canonical.entities[i];
    const e = exported.entities[i];
    assert.equal(e.archetypeId, c.archetypeId);
    assert.equal(e.x, c.x, `entity[${i}] x mismatch`);
    assert.equal(e.y, c.y, `entity[${i}] y mismatch`);
    assert.equal(e.z, c.z, `entity[${i}] z mismatch`);
    assert.equal(e.lowHpTriggered, c.lowHpTriggered, `entity[${i}] lowHpTriggered mismatch`);
  }

  const eSweeper = exported.entities.find((e) => e.archetypeId === sweeperArch.id)!;
  assert.equal(eSweeper.x, startX, 'Zero-speed patrol_sweeper must not drift on X');
  assert.equal(eSweeper.z, startZ, 'Zero-speed patrol_sweeper must not drift on Z');

  assert.equal(exported.ruleFireCounts['toString'], 2);
  assert.equal(canonical.ruleFireCounts['toString'], 2);
  assert.equal(exported.ruleFireCounts['r_slow_timer'], 0);
  assert.equal(canonical.ruleFireCounts['r_slow_timer'], 0);
  assert.equal(exported.ruleFireCounts['r_low_hp'], 1);
  assert.equal(canonical.ruleFireCounts['r_low_hp'], 1);
  assert.equal(exported.score, canonical.score);
});

test('buildStandalonePlayable3DGameHtml safely exports genomes with null/primitive array entries and hyphenated/punctuation IDs', () => {
  const base = structuredClone(ECS_GAME_CARTRIDGES[0]);

  // 1. Null and primitive entries inside archetypes, spawners, rules, and invalid world must not throw
  const malformedGenome = {
    ...base,
    name: 'Null Guard Export',
    world: null,
    archetypes: [null, 'bad-entry', 123],
    spawners: [null, false],
    rules: [null, 'bad-rule', base.rules[0]],
  } as unknown as EcsGameGenome;

  const malformedHtml = buildStandalonePlayable3DGameHtml(malformedGenome);
  assert.ok(malformedHtml.startsWith('<!doctype html>'));
  const malformedMatch = malformedHtml.match(/const GENOME = (\{[\s\S]*?\});/);
  assert.ok(malformedMatch, 'Expected live GENOME JSON payload for malformed input');
  const parsedMalformed = JSON.parse(malformedMatch[1]) as EcsGameGenome;
  assert.ok(parsedMalformed.archetypes.some((a) => a.team === 'player'));
  assert.ok(parsedMalformed.spawners.length >= 1);
  assert.equal(parsedMalformed.rules.length, 1);

  // 2. Hyphenated and punctuation-only IDs remap cleanly across projectileId, spawners, and rules in exported HTML
  const playerTemplate = base.archetypes[0];
  const enemyTemplate = base.archetypes[1];
  const projTemplate = base.archetypes.find((a) => a.team === 'projectile')!;
  const pickupTemplate = base.archetypes.find((a) => a.team === 'pickup')!;

  const remappedGenome: EcsGameGenome = {
    ...base,
    name: 'Remapped Export',
    archetypes: [
      { ...playerTemplate, id: 'hero-ship', projectileId: 'plasma-bolt' },
      { ...projTemplate, id: 'plasma-bolt' },
      { ...enemyTemplate, id: '---' },
      { ...pickupTemplate, id: 'shield-cell' },
    ],
    spawners: [
      { ...base.spawners[0], id: 'sp_hero', archetypeId: 'hero-ship' },
      { ...base.spawners[1], id: 'sp_enemy', archetypeId: '---', count: 3 },
    ],
    rules: [
      {
        id: 'r_burst',
        enabled: true,
        trigger: 'ON_DESTROY',
        subjectTag: '---',
        targetTag: 'hero-ship',
        effect: 'SPAWN_BURST',
        amount: 1,
        spawnArchetypeId: 'shield-cell',
      },
    ],
  };

  const remappedHtml = buildStandalonePlayable3DGameHtml(remappedGenome);
  const remappedMatch = remappedHtml.match(/const GENOME = (\{[\s\S]*?\});/);
  assert.ok(remappedMatch, 'Expected live GENOME JSON payload for remapped input');
  const parsedRemapped = JSON.parse(remappedMatch[1]) as EcsGameGenome;

  assert.deepEqual(
    parsedRemapped.archetypes.map((a) => a.id),
    ['heroship', 'plasmabolt', 'arch_3', 'shieldcell']
  );
  assert.equal(parsedRemapped.archetypes[0].projectileId, 'plasmabolt');
  assert.deepEqual(
    parsedRemapped.spawners.map((s) => s.archetypeId),
    ['heroship', 'arch_3']
  );
  assert.equal(parsedRemapped.rules[0].subjectTag, 'arch_3');
  assert.equal(parsedRemapped.rules[0].targetTag, 'heroship');
  assert.equal(parsedRemapped.rules[0].spawnArchetypeId, 'shieldcell');
});

test('Exported standalone runtime caches archetype GPU assets across projectile spawns, despawns, and restarts, and avoids unused silhouette materials', () => {
  // 1. Verify zero new geometries/materials after initial archetype warm-up across firing and 5 restarts
  const space = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const { runtime, dispatchWindowEvent, getResourceStats } = createHeadlessExportRuntime(space, {
    autostart: true,
  });

  // Warm up projectile/hazard/pickup archetypes by firing and stepping
  dispatchWindowEvent('keydown', { code: 'Space' });
  for (let i = 0; i < 45; i++) {
    runtime.advanceFrame(1 / 60);
  }
  dispatchWindowEvent('keyup', { code: 'Space' });

  // Warm up any remaining archetypes (e.g. enemy_plasma, shield_cell) by spawning once if not yet seen
  const warmState = runtime.getState();
  let nextSyntheticUid = 50_000;
  for (const arch of space.archetypes) {
    if (!warmState.entities.some((e) => e.archetypeId === arch.id)) {
      const base = warmState.entities[0];
      warmState.entities.push({
        ...base,
        uid: nextSyntheticUid++,
        archetypeId: arch.id,
        team: arch.team,
        ttl: 1.0,
      });
    }
  }
  runtime.advanceFrame(1 / 60);

  const afterWarmup = getResourceStats();

  // Sustained firing + despawns + 5 full world resets must allocate ZERO new geometries or materials
  dispatchWindowEvent('keydown', { code: 'Space' });
  for (let i = 0; i < 180; i++) {
    runtime.advanceFrame(1 / 60);
  }
  dispatchWindowEvent('keyup', { code: 'Space' });

  for (let r = 0; r < 5; r++) {
    runtime.reset('playing');
    dispatchWindowEvent('keydown', { code: 'Space' });
    for (let i = 0; i < 30; i++) {
      runtime.advanceFrame(1 / 60);
    }
    dispatchWindowEvent('keyup', { code: 'Space' });
  }

  const afterSustained = getResourceStats();
  assert.equal(
    afterSustained.geometriesCreated,
    afterWarmup.geometriesCreated,
    'Sustained firing, despawns, and restarts must allocate zero new geometries after archetype warm-up'
  );
  assert.equal(
    afterSustained.materialsCreated,
    afterWarmup.materialsCreated,
    'Sustained firing, despawns, and restarts must allocate zero new materials after archetype warm-up'
  );

  // 2. Verify silhouette-minimal material allocation (plasma_bolt & warp_gate allocate 1 material; floating_pad & wall_pillar allocate 2)
  const minimalGenome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const playerTemplate = minimalGenome.archetypes[0];
  minimalGenome.archetypes = [
    { ...playerTemplate, id: 'p_bolt', team: 'player', silhouette: 'plasma_bolt' },
    { ...playerTemplate, id: 'p_gate', team: 'goal', silhouette: 'warp_gate', controller: 'none', aiBrain: 'none' },
    { ...playerTemplate, id: 'p_pad', team: 'neutral', silhouette: 'floating_pad', controller: 'none', aiBrain: 'none' },
    { ...playerTemplate, id: 'p_pillar', team: 'neutral', silhouette: 'wall_pillar', controller: 'none', aiBrain: 'none' },
  ];
  minimalGenome.spawners = [
    { id: 's1', archetypeId: 'p_bolt', count: 1, pattern: 'origin', spreadRadius: 0, baseY: 0, respawnSec: 0 },
    { id: 's2', archetypeId: 'p_gate', count: 1, pattern: 'ring', spreadRadius: 6, baseY: 0, respawnSec: 0 },
    { id: 's3', archetypeId: 'p_pad', count: 2, pattern: 'ring', spreadRadius: 10, baseY: 0, respawnSec: 0 },
    { id: 's4', archetypeId: 'p_pillar', count: 2, pattern: 'ring', spreadRadius: 14, baseY: 0, respawnSec: 0 },
  ];
  minimalGenome.rules = [];

  const minimalHarness = createHeadlessExportRuntime(minimalGenome, { autostart: true });
  const minimalStats = minimalHarness.getResourceStats();
  // Telegraph lines: 4 BufferGeometry + 4 LineBasicMaterial (void_space has no floor/grid)
  // Silhouettes: plasma_bolt (1 geo, 1 mat) + warp_gate (1 geo, 1 mat) + floating_pad (2 geo, 2 mat) + wall_pillar (2 geo, 2 mat)
  assert.equal(minimalStats.geometriesCreated, 4 + 1 + 1 + 2 + 2);
  assert.equal(minimalStats.materialsCreated, 4 + 1 + 1 + 2 + 2);
});

test('Exported standalone runtime disposes cached archetype assets, static floor/grid, telegraphLines, PMREM envTarget, and renderer on pagehide', () => {
  // Use iron_crypt_tactics (ground_plane) so static floor and grid are created
  const crypt = structuredClone(ECS_GAME_CARTRIDGES[2]);
  const { dispatchWindowEvent, getResourceStats } = createHeadlessExportRuntime(crypt, {
    autostart: true,
  });

  const before = getResourceStats();
  assert.ok(before.geometriesCreated > 5, 'Expected floor, telegraphLines, and archetype geometries');
  assert.ok(before.materialsCreated > 5, 'Expected floor, telegraphLines, and archetype materials');
  assert.equal(before.envTargetsCreated, 1);
  assert.equal(before.roomEnvDisposed, 1, 'RoomEnvironment should be disposed immediately after PMREM bake');
  assert.equal(before.geometriesDisposed, 0);
  assert.equal(before.materialsDisposed, 0);
  assert.equal(before.envTargetsDisposed, 0);
  assert.equal(before.rendererDisposed, 0);

  dispatchWindowEvent('pagehide');
  const afterFirst = getResourceStats();
  assert.equal(
    afterFirst.geometriesDisposed,
    before.geometriesCreated,
    'pagehide must dispose every created geometry (archetype cache, static floor, telegraphLines)'
  );
  assert.equal(
    afterFirst.materialsDisposed,
    before.materialsCreated,
    'pagehide must dispose every created material (archetype cache, static floor, telegraphLines)'
  );
  assert.equal(afterFirst.gridDisposed, 1, 'pagehide must dispose static GridHelper');
  assert.equal(afterFirst.envTargetsDisposed, 1, 'pagehide must dispose PMREM envTarget');
  assert.equal(afterFirst.rendererDisposed, 1, 'pagehide must dispose WebGLRenderer');
  assert.equal(afterFirst.cancelAnimationFrameCalls, 1, 'pagehide must cancel active animation frame');

  // Repeating pagehide must be idempotent (no double disposal)
  dispatchWindowEvent('pagehide');
  const afterSecond = getResourceStats();
  assert.equal(afterSecond.geometriesDisposed, afterFirst.geometriesDisposed);
  assert.equal(afterSecond.materialsDisposed, afterFirst.materialsDisposed);
  assert.equal(afterSecond.envTargetsDisposed, 1);
  assert.equal(afterSecond.rendererDisposed, 1);
});

test('Repeat-key events do not dismiss gameover, oscillate pause, re-trigger restart, or fire edge-triggered jump/dash while preserving preventDefault and clearing inputs on gameover', () => {
  // 1. Space with repeat: true on gameover keeps phase === 'gameover', preserves score, and calls preventDefault()
  const space = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const { runtime, dispatchWindowEvent, getBodyState } = createHeadlessExportRuntime(space, {
    autostart: true,
  });
  const state = runtime.getState();
  state.score = 420;
  state.timeRemaining = 0.01;

  // Hold Space + KeyD before simulation-driven transition to gameover
  dispatchWindowEvent('keydown', { code: 'Space', repeat: false });
  dispatchWindowEvent('keydown', { code: 'KeyD', repeat: false });
  runtime.advanceFrame(0.05);

  assert.equal(state.phase, 'gameover', 'Simulation should transition to gameover when timer expires');
  assert.equal(getBodyState(), 'gameover');
  assert.equal(state.score, 420);

  let repeatSpacePrevented = false;
  dispatchWindowEvent('keydown', {
    code: 'Space',
    repeat: true,
    preventDefault: () => {
      repeatSpacePrevented = true;
    },
  });
  assert.equal(repeatSpacePrevented, true, 'Repeat Space on gameover must still call preventDefault()');
  assert.equal(runtime.getState().phase, 'gameover', 'Repeat Space must not dismiss gameover');
  assert.equal(runtime.getState().score, 420, 'Repeat Space must preserve gameover score');

  let repeatEnterPrevented = false;
  dispatchWindowEvent('keydown', {
    code: 'Enter',
    repeat: true,
    preventDefault: () => {
      repeatEnterPrevented = true;
    },
  });
  assert.equal(repeatEnterPrevented, true, 'Repeat Enter on gameover must still call preventDefault()');
  assert.equal(runtime.getState().phase, 'gameover', 'Repeat Enter must not dismiss gameover');

  // Verify held inputs were cleared on gameover transition (entering playing without pressing keys produces zero fire/movement)
  runtime.setPhase('playing');
  const freshState = runtime.getState();
  const initialProjectiles = freshState.entities.filter((e) => e.team === 'projectile').length;
  runtime.advanceFrame(1 / 60);
  assert.equal(
    freshState.entities.filter((e) => e.team === 'projectile').length,
    initialProjectiles,
    'Held Space from prior run must have been cleared on gameover transition'
  );

  // 2. KeyP and Escape with repeat: true toggle pause once on initial press and hold state on repeats
  dispatchWindowEvent('keydown', { code: 'KeyP', repeat: false });
  assert.equal(runtime.getState().phase, 'paused');
  dispatchWindowEvent('keydown', { code: 'KeyP', repeat: true });
  dispatchWindowEvent('keydown', { code: 'KeyP', repeat: true });
  assert.equal(runtime.getState().phase, 'paused', 'Repeat KeyP must hold paused state');

  dispatchWindowEvent('keydown', { code: 'Escape', repeat: false });
  assert.equal(runtime.getState().phase, 'playing');
  dispatchWindowEvent('keydown', { code: 'Escape', repeat: true });
  dispatchWindowEvent('keydown', { code: 'Escape', repeat: true });
  assert.equal(runtime.getState().phase, 'playing', 'Repeat Escape must hold playing state');

  // 3. KeyR with repeat: true restarts once on initial press and ignores repeats
  runtime.getState().score = 150;
  dispatchWindowEvent('keydown', { code: 'KeyR', repeat: false });
  const restartedState = runtime.getState();
  assert.equal(restartedState.phase, 'playing');
  assert.equal(restartedState.score, 0, 'Fresh KeyR should restart world');
  restartedState.score = 75;
  dispatchWindowEvent('keydown', { code: 'KeyR', repeat: true });
  dispatchWindowEvent('keydown', { code: 'KeyR', repeat: true });
  assert.equal(runtime.getState(), restartedState, 'Repeat KeyR must not respawn world again');
  assert.equal(runtime.getState().score, 75, 'Repeat KeyR must preserve current run state');

  // 4. Repeat Space and KeyE do not trigger edge-triggered jumpJustPressed / dashJustPressed, while preserving preventDefault for Space/Arrows
  const sky = structuredClone(ECS_GAME_CARTRIDGES[1]);
  const skyHarness = createHeadlessExportRuntime(sky, { autostart: true });
  for (let i = 0; i < 30; i++) {
    skyHarness.runtime.advanceFrame(1 / 60);
  }
  const hero = skyHarness.runtime.getPlayer()!;
  assert.equal(hero.grounded, true);

  let arrowPrevented = false;
  skyHarness.dispatchWindowEvent('keydown', {
    code: 'ArrowUp',
    repeat: true,
    preventDefault: () => {
      arrowPrevented = true;
    },
  });
  assert.equal(arrowPrevented, true, 'Repeat ArrowUp must still call preventDefault()');

  let playSpaceRepeatPrevented = false;
  skyHarness.dispatchWindowEvent('keydown', {
    code: 'Space',
    repeat: true,
    preventDefault: () => {
      playSpaceRepeatPrevented = true;
    },
  });
  skyHarness.runtime.advanceFrame(1 / 60);
  assert.equal(playSpaceRepeatPrevented, true, 'Repeat Space during playing must still call preventDefault()');
  assert.equal(hero.grounded, true, 'Repeat Space must not trigger jumpJustPressed');
  assert.ok(hero.vy <= 0.1, `Repeat Space must not impart jump velocity, got vy=${hero.vy}`);

  // Verify repeat KeyE does not trigger dashJustPressed in iron_crypt_tactics
  const crypt = structuredClone(ECS_GAME_CARTRIDGES[2]);
  const cryptHarness = createHeadlessExportRuntime(crypt, { autostart: true });
  const mech = cryptHarness.runtime.getPlayer()!;
  mech.invulnTimer = 0;
  mech.dashCooldown = 0;
  cryptHarness.dispatchWindowEvent('keydown', { code: 'KeyE', repeat: true });
  cryptHarness.runtime.advanceFrame(1 / 60);
  assert.equal(mech.dashCooldown, 0, 'Repeat KeyE must not trigger dashJustPressed');
  assert.equal(mech.invulnTimer, 0, 'Repeat KeyE must not start a dash');

  // Verify fresh KeyE DOES trigger dash
  cryptHarness.dispatchWindowEvent('keyup', { code: 'KeyE' });
  cryptHarness.dispatchWindowEvent('keydown', { code: 'KeyE', repeat: false });
  cryptHarness.runtime.advanceFrame(1 / 60);
  assert.ok(mech.dashCooldown > 0.8 && mech.invulnTimer > 0.2, 'Fresh KeyE should trigger dash');
});

test('Exported standalone runtime matches studio ecsSimCore for survive_timer winTarget, reach_goal fallback, symmetric DAMAGE, pickup ON_DESTROY vs TTL expiry, and colliding IDs', () => {
  // 1. survive_timer winTarget = 10 with timeLimitSec = 60
  const surviveGenome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  surviveGenome.world.winRule = 'survive_timer';
  surviveGenome.world.winTarget = 10;
  surviveGenome.world.timeLimitSec = 60;
  surviveGenome.rules = [];

  const { runtime: surviveExp } = createHeadlessExportRuntime(surviveGenome, { autostart: true });
  const surviveExpState = surviveExp.getState();
  const surviveStudio = createEcsSimState(structuredClone(surviveGenome), 'playing');
  surviveExpState.entities = [surviveExpState.entities.find((e) => e.team === 'player')!];
  surviveStudio.entities = [getPlayerEntity(surviveStudio)!];

  for (let i = 0; i < 200; i++) {
    surviveExp.step(0.05, IDLE_ECS_INPUT);
    stepEcsSim(surviveStudio, 0.05, IDLE_ECS_INPUT);
  }
  assert.equal(surviveExpState.phase, 'gameover');
  assert.equal(surviveExpState.outcome, 'victory');
  assert.equal(surviveExpState.outcome, surviveStudio.outcome);

  // 2. Built-in reach_goal fallback with no WIN_MATCH rule
  const goalGenome = structuredClone(ECS_GAME_CARTRIDGES[1]);
  goalGenome.world.winRule = 'reach_goal';
  goalGenome.rules = [];

  const { runtime: goalExp } = createHeadlessExportRuntime(goalGenome, { autostart: true });
  const goalExpState = goalExp.getState();
  const expPlayer = goalExpState.entities.find((e) => e.team === 'player')!;
  const expGoal = goalExpState.entities.find((e) => e.team === 'goal')!;
  goalExpState.entities = [expPlayer, expGoal];
  expPlayer.x = expGoal.x;
  expPlayer.y = expGoal.y;
  expPlayer.z = expGoal.z;
  expPlayer.vx = 0;
  expPlayer.vy = 0;
  expPlayer.vz = 0;

  goalExp.step(1 / 60, IDLE_ECS_INPUT);
  assert.equal(goalExpState.phase, 'gameover');
  assert.equal(goalExpState.outcome, 'victory');

  // 3. Reversed DAMAGE (enemy -> projectile, hazard -> player) + pickup ON_DESTROY vs TTL expiry
  const combatGenome = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const projArch = combatGenome.archetypes.find((a) => a.team === 'projectile')!;
  const pickupArch = combatGenome.archetypes.find((a) => a.team === 'pickup')!;
  combatGenome.rules = [
    {
      id: 'r_rev_proj',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'enemy',
      targetTag: 'projectile',
      effect: 'DAMAGE',
      amount: 30,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_rev_haz',
      enabled: true,
      trigger: 'ON_COLLIDE',
      subjectTag: 'hazard',
      targetTag: 'player',
      effect: 'DAMAGE',
      amount: 15,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_pickup_destroy',
      enabled: true,
      trigger: 'ON_DESTROY',
      subjectTag: 'pickup',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 55,
      spawnArchetypeId: 'none',
    },
    {
      id: 'r_proj_destroy',
      enabled: true,
      trigger: 'ON_DESTROY',
      subjectTag: 'projectile',
      targetTag: 'any',
      effect: 'SCORE',
      amount: 999,
      spawnArchetypeId: 'none',
    },
  ];

  const { runtime: combatExp } = createHeadlessExportRuntime(combatGenome, { autostart: true });
  const combatState = combatExp.getState();
  const cPlayer = combatState.entities.find((e) => e.team === 'player')!;
  const cEnemy = combatState.entities.find((e) => e.team === 'enemy')!;
  cPlayer.hp = 100;
  cPlayer.maxHp = 100;
  cPlayer.invulnTimer = 0;
  cPlayer.x = 0;
  cPlayer.y = 4;
  cPlayer.z = 0;
  cEnemy.hp = 80;
  cEnemy.maxHp = 80;
  cEnemy.x = 18;
  cEnemy.y = 4;
  cEnemy.z = 0;
  const cBolt = { ...cEnemy, uid: 8801, archetypeId: projArch.id, team: 'projectile' as const, hp: 5, maxHp: 5, ttl: 2.0, koTimer: 0, invulnTimer: 0 };
  const cHazard = { ...cPlayer, uid: 8802, archetypeId: projArch.id, team: 'hazard' as const, hp: 5, maxHp: 5, ttl: 2.0, koTimer: 0, invulnTimer: 0 };
  const cDeadPickup = { ...cPlayer, uid: 8803, archetypeId: pickupArch.id, team: 'pickup' as const, x: -18, hp: 0, maxHp: 1, ttl: -1, koTimer: 0, invulnTimer: 0 };
  const cExpiringBolt = { ...cPlayer, uid: 8804, archetypeId: projArch.id, team: 'projectile' as const, x: -30, hp: 5, maxHp: 5, ttl: 0.01, koTimer: 0, invulnTimer: 0 };
  combatState.entities = [cPlayer, cEnemy, cBolt, cHazard, cDeadPickup, cExpiringBolt];

  combatExp.step(0.05, IDLE_ECS_INPUT);
  assert.equal(cEnemy.hp, 50, 'Exported runtime must damage enemy on reversed enemy -> projectile DAMAGE');
  assert.equal(cPlayer.hp, 85, 'Exported runtime must damage player on reversed hazard -> player DAMAGE');
  assert.equal(combatState.ruleFireCounts['r_pickup_destroy'], 1, 'Exported runtime must fire pickup ON_DESTROY');
  assert.equal(combatState.ruleFireCounts['r_proj_destroy'], 1, 'Only collision-consumed projectile fires ON_DESTROY; TTL-expired projectile must not');

  // 4. Colliding archetype IDs hero-1 (player) vs hero1 (enemy) export cleanly and spawn player
  const dupBase = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const dupPlayerArch = dupBase.archetypes.find((a) => a.team === 'player')!;
  const dupEnemyArch = dupBase.archetypes.find((a) => a.team === 'enemy')!;
  const dupGenome: EcsGameGenome = {
    ...dupBase,
    archetypes: [
      { ...dupPlayerArch, id: 'hero-1' },
      { ...dupEnemyArch, id: 'hero1' },
    ],
    spawners: [
      { ...dupBase.spawners[0], id: 'sp_p', archetypeId: 'hero-1', count: 1 },
      { ...dupBase.spawners[1], id: 'sp_e', archetypeId: 'hero1', count: 2 },
    ],
    rules: [],
  };
  const { runtime: dupExp } = createHeadlessExportRuntime(dupGenome, { autostart: true });
  const dupState = dupExp.getState();
  assert.ok(dupState.entities.some((e) => e.team === 'player'), 'Exported runtime must spawn player for deduplicated hero-1 vs hero1');
  assert.equal(dupState.entities.filter((e) => e.team === 'enemy').length, 2);
});

test('Exported runtime step and advanceFrame guard against NaN, Infinity, -Infinity, and negative dt/timeScale without poisoning state or camera vectors', () => {
  const invalidValues = [NaN, Infinity, -Infinity, 0, -0.05, -1];

  // 1. Title phase: advanceFrame must not poison titleOrbitAngle or camera vectors
  const titleCartridge = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const titleHarness = createHeadlessExportRuntime(titleCartridge, { autostart: false });
  titleHarness.runtime.advanceFrame(1 / 60);
  const titleCamBefore = titleHarness.getCameraState();
  for (const v of [
    titleCamBefore.position.x,
    titleCamBefore.position.y,
    titleCamBefore.position.z,
    titleCamBefore.lookAt.x,
    titleCamBefore.lookAt.y,
    titleCamBefore.lookAt.z,
  ]) {
    assert.ok(Number.isFinite(v), 'Title camera vector must be finite before invalid calls');
  }

  for (const badDt of invalidValues) {
    titleHarness.runtime.advanceFrame(badDt);
    assert.deepEqual(
      titleHarness.getCameraState(),
      titleCamBefore,
      `Title advanceFrame(${String(badDt)}) must preserve camera vectors`
    );
  }

  titleHarness.runtime.advanceFrame(1 / 60);
  const titleCamAfter = titleHarness.getCameraState();
  for (const v of [
    titleCamAfter.position.x,
    titleCamAfter.position.y,
    titleCamAfter.position.z,
    titleCamAfter.lookAt.x,
    titleCamAfter.lookAt.y,
    titleCamAfter.lookAt.z,
  ]) {
    assert.ok(Number.isFinite(v), 'Title camera vector must remain finite after recovery tick');
  }

  // 2. Playing phase: step and advanceFrame must preserve sim state and camera vectors on invalid inputs
  const playCartridge = structuredClone(ECS_GAME_CARTRIDGES[0]);
  const playHarness = createHeadlessExportRuntime(playCartridge, { autostart: true });
  const sim = playHarness.runtime.getState();

  // Warm up one valid frame so camera and simulation have non-trivial finite state
  playHarness.runtime.advanceFrame(1 / 60, { ...IDLE_ECS_INPUT, moveZ: 1 });
  sim.trauma = 0.5;
  sim.hitstop = 0;

  const snapshot = () => ({
    trauma: sim.trauma,
    hitstop: sim.hitstop,
    elapsed: sim.elapsed,
    timeRemaining: sim.timeRemaining,
    entities: sim.entities.map((e) => ({ uid: e.uid, x: e.x, y: e.y, z: e.z })),
    camera: playHarness.getCameraState(),
  });

  const beforeInvalid = snapshot();

  for (const badDt of invalidValues) {
    playHarness.runtime.step(badDt, IDLE_ECS_INPUT, 1.0);
    assert.deepEqual(snapshot(), beforeInvalid, `runtime.step(${String(badDt)}) must be a no-op`);
  }

  for (const badScale of invalidValues) {
    playHarness.runtime.step(1 / 60, IDLE_ECS_INPUT, badScale);
    assert.deepEqual(
      snapshot(),
      beforeInvalid,
      `runtime.step(1/60, input, ${String(badScale)}) must be a no-op`
    );
  }

  for (const badDt of invalidValues) {
    playHarness.runtime.advanceFrame(badDt, IDLE_ECS_INPUT);
    assert.deepEqual(
      snapshot(),
      beforeInvalid,
      `runtime.advanceFrame(${String(badDt)}) must preserve sim state and camera vectors`
    );
  }

  // Subsequent valid ticks advance both simulation and camera cleanly
  playHarness.runtime.advanceFrame(1 / 60, { ...IDLE_ECS_INPUT, moveZ: 1 });
  const afterValid = snapshot();
  assert.ok(Number.isFinite(afterValid.elapsed) && afterValid.elapsed > beforeInvalid.elapsed);
  assert.ok(
    Number.isFinite(afterValid.timeRemaining) &&
      afterValid.timeRemaining < beforeInvalid.timeRemaining
  );
  assert.ok(Number.isFinite(afterValid.trauma) && afterValid.trauma < beforeInvalid.trauma);
  for (const entity of afterValid.entities) {
    assert.ok(Number.isFinite(entity.x) && Number.isFinite(entity.y) && Number.isFinite(entity.z));
  }
  for (const v of [
    afterValid.camera.position.x,
    afterValid.camera.position.y,
    afterValid.camera.position.z,
    afterValid.camera.lookAt.x,
    afterValid.camera.lookAt.y,
    afterValid.camera.lookAt.z,
  ]) {
    assert.ok(Number.isFinite(v), 'Playing camera vector must remain finite after valid tick');
  }
});



