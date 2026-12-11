import React, { act, useCallback, useMemo, useRef, useState } from 'react';
import {
  buildCharacterForgeGlb,
  ELVEN_QUEEN_SAMPLE_SPEC,
} from '../src/engine/characterForge/characterForgeApi';
import {
  createInitialNorthBarnMultiStudioState,
  updateFilmSceneBlock,
  type FilmSceneBlockCard,
  type IsolatedStudioRoomState,
  type NorthBarnMultiStudioState,
} from '../src/hub/northBarnStudioStore';
import { createDefaultSisterVideoPlan } from '../src/hub/studioHubPlanner';
import { DEFAULT_CINEMA_STAGE_CONFIG } from '../src/world/cinemaStageStudio';
import { NorthBarnTopBar } from '../src/components/northbarn/NorthBarnTopBar';
import { FilmStudioWorkspace } from '../src/components/northbarn/FilmStudioWorkspace';
import { JarvisSideSnapDock } from '../src/components/northbarn/JarvisSideSnapDock';
import { TeaRideSceneCard } from '../src/components/northbarn/TeaRide3DStageCards';
import { ContinuityVaultInspectorModal } from '../src/components/northbarn/ContinuityVaultInspectorModal';
import { SqliteSyncInspectorDrawer } from '../src/components/northbarn/SqliteSyncInspectorDrawer';
import { ModalDialog } from '../src/components/ui/ModalDialog';
import { SEED_ARCHETYPES } from '../src/engine/archetypes';
import { compileSemanticGenome } from '../src/engine/meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from '../src/engine/semanticGenome';
import { DEFAULT_TRAINED_POLICY } from '../src/physics-engine/aiTrainer';
import { GAME_TEMPLATES } from '../src/physics-engine/spgWire';
import {
  forkParallelFutures,
  TimelineRecorder,
} from '../src/physics-engine/timeTravelRuntime';

interface BenchmarkResult {
  name: string;
  metricLabel: string;
  measuredMs: number;
  targetMs: number;
  withinTarget: boolean;
  details: string;
  samplesMs?: number[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function formatMs(ms: number): string {
  return `${ms.toFixed(2)} ms`;
}

async function benchHeroCharacterForge(): Promise<BenchmarkResult> {
  const targetMs = 5000;
  const t0 = performance.now();
  const built = await buildCharacterForgeGlb({
    ...ELVEN_QUEEN_SAMPLE_SPEC,
    preferCpuBackend: true,
  });
  const elapsedMs = performance.now() - t0;

  const { report, glbBytes } = built;

  if (
    !report.gltfValidation.valid ||
    report.gltfValidation.numErrors !== 0 ||
    glbBytes.byteLength === 0
  ) {
    throw new Error(
      `Hero Character Forge benchmark failed glTF-Validator quality floor: valid=${report.gltfValidation.valid}, numErrors=${report.gltfValidation.numErrors}, byteLength=${glbBytes.byteLength}`
    );
  }

  if (report.effectiveGridResolution < 256) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: effectiveGridResolution (${report.effectiveGridResolution}) < 256`
    );
  }

  if (report.activeSparseBricks <= 0) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: activeSparseBricks (${report.activeSparseBricks}) <= 0`
    );
  }

  if (report.triangleCount < 55000 || report.triangleCount > 80000) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: triangleCount (${report.triangleCount}) outside [55000, 80000]`
    );
  }

  if (report.boneCount < 50) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: boneCount (${report.boneCount}) < 50`
    );
  }

  if (report.clipCount < 5) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: clipCount (${report.clipCount}) < 5`
    );
  }

  if (report.textureWidth < 2048 || report.textureHeight < 2048) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: texture dimensions (${report.textureWidth}x${report.textureHeight}) < 2048x2048`
    );
  }

  if (report.physicsMetrics.walkGownMaxDisplacementM <= 0.025) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: walkGownMaxDisplacementM (${report.physicsMetrics.walkGownMaxDisplacementM}) <= 0.025`
    );
  }

  if (report.physicsMetrics.walkBraidMaxSwingRad <= 0.06) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: walkBraidMaxSwingRad (${report.physicsMetrics.walkBraidMaxSwingRad}) <= 0.06`
    );
  }

  if (report.physicsMetrics.bodyCollisionsResolved <= 0) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: bodyCollisionsResolved (${report.physicsMetrics.bodyCollisionsResolved}) <= 0`
    );
  }

  return {
    name: 'Hero Character Forge Build Time',
    metricLabel: 'build',
    measuredMs: elapsedMs,
    targetMs,
    withinTarget: elapsedMs <= targetMs,
    details: `${report.triangleCount.toLocaleString()} tris, ${report.effectiveGridResolution}^3 grid, ${report.boneCount} bones, ${report.clipCount} clips, ${(glbBytes.byteLength / (1024 * 1024)).toFixed(2)} MB GLB (0 glTF errors)`,
  };
}

function benchLoom3dSeedArchetypes(): BenchmarkResult {
  const targetMs = 80;
  const iterations = 5;
  const samplesMs: number[] = [];
  let totalTriangles = 0;

  for (let i = 0; i < iterations; i++) {
    let iterTriangles = 0;
    const t0 = performance.now();
    for (const arch of SEED_ARCHETYPES) {
      const compiled = compileSemanticGenome(
        arch,
        DEFAULT_LATENT_MODULATORS,
        'hybrid'
      );
      iterTriangles += compiled.totalTriangles;
    }
    const elapsedMs = performance.now() - t0;
    samplesMs.push(elapsedMs);
    totalTriangles = iterTriangles;
  }

  if (totalTriangles <= 0) {
    throw new Error('Loom 3D Seed Archetypes benchmark compiled 0 triangles');
  }

  const medianMs = median(samplesMs);
  return {
    name: 'Loom 3D Seed Archetypes Compile Time',
    metricLabel: `median of ${iterations}x`,
    measuredMs: medianMs,
    targetMs,
    withinTarget: medianMs <= targetMs,
    samplesMs,
    details: `${SEED_ARCHETYPES.length} archetypes (${totalTriangles.toLocaleString()} total tris/iter), runs: [${samplesMs.map((v) => v.toFixed(2)).join(', ')}] ms`,
  };
}

function benchGameStudioForkLatency(): BenchmarkResult {
  const targetMs = 35;
  const iterations = 5;
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const recorder = new TimelineRecorder();
  const snap = recorder.seedWithLiveBurst(
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u14',
    2.5
  );
  const currentIndex = recorder.getMeta().currentIndex;

  const samplesMs: number[] = [];
  let branchCount = 0;
  let totalSimulatedTicks = 0;

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    const report = forkParallelFutures(
      snap,
      currentIndex,
      hockey,
      DEFAULT_TRAINED_POLICY,
      'u14',
      2.5
    );
    const elapsedMs = performance.now() - t0;
    samplesMs.push(elapsedMs);
    branchCount = report.branches.length;
    totalSimulatedTicks = report.totalSimulatedTicks;
  }

  if (branchCount !== 12) {
    throw new Error(
      `Game Studio 12-Future Fork benchmark expected 12 branches, got ${branchCount}`
    );
  }

  const medianMs = median(samplesMs);
  return {
    name: 'Game Studio 12-Future Fork Latency',
    metricLabel: `median of ${iterations}x`,
    measuredMs: medianMs,
    targetMs,
    withinTarget: medianMs <= targetMs,
    samplesMs,
    details: `${branchCount} branches (${totalSimulatedTicks.toLocaleString()} sim ticks/fork), runs: [${samplesMs.map((v) => v.toFixed(2)).join(', ')}] ms`,
  };
}

// ---------------------------------------------------------------------------
// Minimal headless DOM harness for measuring React studio render latency
// ---------------------------------------------------------------------------

type BenchEventFn = (ev: BenchEvent) => void;

class BenchEvent {
  type: string;
  bubbles: boolean;
  defaultPrevented = false;
  target: BenchNode | null = null;
  currentTarget: BenchNode | null = null;
  constructor(type: string, init?: { bubbles?: boolean }) {
    this.type = type;
    this.bubbles = Boolean(init?.bubbles);
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {}
  stopImmediatePropagation() {}
}

class BenchNode {
  nodeType: number;
  nodeName: string;
  ownerDocument: BenchDocument;
  parentNode: BenchNode | null = null;
  childNodes: BenchNode[] = [];
  protected listeners = new Map<string, Set<BenchEventFn>>();
  protected captureListeners = new Map<string, Set<BenchEventFn>>();
  constructor(nodeType: number, nodeName: string, doc: BenchDocument) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = doc;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): BenchNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 ? (this.parentNode.childNodes[i + 1] ?? null) : null;
  }
  appendChild<T extends BenchNode>(c: T): T {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  insertBefore<T extends BenchNode>(c: T, ref: BenchNode | null): T {
    if (!ref) return this.appendChild(c);
    if (c.parentNode) c.parentNode.removeChild(c);
    const i = this.childNodes.indexOf(ref);
    if (i === -1) return this.appendChild(c);
    c.parentNode = this;
    this.childNodes.splice(i, 0, c);
    return c;
  }
  removeChild<T extends BenchNode>(c: T): T {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) {
      this.childNodes.splice(i, 1);
      c.parentNode = null;
    }
    return c;
  }
  contains(other: BenchNode | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  addEventListener(
    type: string,
    fn: BenchEventFn,
    options?: boolean | { capture?: boolean }
  ) {
    const capture =
      typeof options === 'boolean' ? options : Boolean(options?.capture);
    const map = capture ? this.captureListeners : this.listeners;
    let set = map.get(type);
    if (!set) {
      set = new Set();
      map.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(
    type: string,
    fn: BenchEventFn,
    options?: boolean | { capture?: boolean }
  ) {
    const capture =
      typeof options === 'boolean' ? options : Boolean(options?.capture);
    const map = capture ? this.captureListeners : this.listeners;
    map.get(type)?.delete(fn);
  }
  dispatchEvent(ev: BenchEvent): boolean {
    ev.target = this;
    const path: BenchNode[] = [];
    let cur: BenchNode | null = this;
    while (cur) {
      path.push(cur);
      cur = cur.parentNode;
    }
    for (let i = path.length - 1; i >= 0; i--) {
      ev.currentTarget = path[i]!;
      const set = path[i]!.captureListeners.get(ev.type);
      if (set) for (const fn of Array.from(set)) fn(ev);
    }
    for (let i = 0; i < path.length; i++) {
      ev.currentTarget = path[i]!;
      const set = path[i]!.listeners.get(ev.type);
      if (set) for (const fn of Array.from(set)) fn(ev);
      if (!ev.bubbles) break;
    }
    return !ev.defaultPrevented;
  }
  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.childNodes = [];
    if (v) this.appendChild(new BenchText(v, this.ownerDocument));
  }
}

class BenchText extends BenchNode {
  data: string;
  constructor(data: string, doc: BenchDocument) {
    super(3, '#text', doc);
    this.data = data;
  }
  get nodeValue() {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = v;
  }
  override get textContent() {
    return this.data;
  }
  override set textContent(v: string) {
    this.data = v;
  }
}

class BenchElement extends BenchNode {
  tagName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  attributes = new Map<string, string>();
  style: Record<string, unknown> = {
    setProperty(this: Record<string, unknown>, k: string, v: string) {
      this[k] = v;
    },
    removeProperty(this: Record<string, unknown>, k: string) {
      delete this[k];
    },
  };
  private _value = '';
  checked = false;
  disabled = false;
  selected = false;
  tabIndex = 0;
  oninput: unknown = null;
  onchange: unknown = null;
  constructor(tag: string, doc: BenchDocument) {
    super(1, tag.toUpperCase(), doc);
    this.tagName = tag.toUpperCase();
  }
  get id() {
    return this.attributes.get('id') ?? '';
  }
  set id(v: string) {
    this.attributes.set('id', v);
  }
  get className() {
    return this.attributes.get('class') ?? '';
  }
  set className(v: string) {
    this.attributes.set('class', v);
  }
  get type() {
    return (
      this.attributes.get('type') ?? (this.tagName === 'INPUT' ? 'text' : '')
    );
  }
  set type(v: string) {
    this.attributes.set('type', v);
  }
  get value() {
    return this._value;
  }
  set value(v: string) {
    this._value = String(v);
  }
  get defaultValue() {
    return this._value;
  }
  set defaultValue(v: string) {
    this._value = String(v);
  }
  get options(): BenchElement[] {
    return this.querySelectorAllByTag('OPTION');
  }
  setAttribute(k: string, v: string) {
    const s = String(v);
    this.attributes.set(k, s);
    if (k === 'value') this._value = s;
    if (k === 'disabled') this.disabled = true;
  }
  getAttribute(k: string) {
    return this.attributes.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attributes.delete(k);
    if (k === 'disabled') this.disabled = false;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  blur() {
    if (this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }
  scrollIntoView() {}
  getContext() {
    return null;
  }
  querySelectorAllByTag(tag: string): BenchElement[] {
    const out: BenchElement[] = [];
    const visit = (n: BenchNode) => {
      if (n instanceof BenchElement && n.tagName === tag) out.push(n);
      for (const c of n.childNodes) visit(c);
    };
    for (const c of this.childNodes) visit(c);
    return out;
  }
  getElementById(id: string): BenchElement | null {
    const visit = (n: BenchNode): BenchElement | null => {
      if (n instanceof BenchElement && n.id === id) return n;
      for (const c of n.childNodes) {
        const hit = visit(c);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }
}

class BenchDocument extends BenchNode {
  defaultView: BenchWindow;
  documentElement: BenchElement;
  body: BenchElement;
  activeElement: BenchElement | null = null;
  oninput: unknown = null;
  onchange: unknown = null;
  constructor(win: BenchWindow) {
    super(9, '#document', null as unknown as BenchDocument);
    this.ownerDocument = this;
    this.defaultView = win;
    this.documentElement = new BenchElement('html', this);
    this.body = new BenchElement('body', this);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.activeElement = this.body;
  }
  createElement(tag: string) {
    return new BenchElement(tag, this);
  }
  createElementNS(_ns: string, tag: string) {
    return new BenchElement(tag, this);
  }
  createTextNode(t: string) {
    return new BenchText(t, this);
  }
  createComment(t: string) {
    return new BenchNode(8, '#comment', this);
  }
}

class BenchWindow {
  document: BenchDocument;
  innerWidth = 1440;
  innerHeight = 900;
  HTMLElement = BenchElement;
  Element = BenchElement;
  Node = BenchNode;
  HTMLIFrameElement = class BenchHTMLIFrameElement {};
  HTMLInputElement = BenchElement;
  HTMLTextAreaElement = BenchElement;
  HTMLSelectElement = BenchElement;
  constructor() {
    this.document = new BenchDocument(this);
  }
  addEventListener() {}
  removeEventListener() {}
  requestAnimationFrame(cb: FrameRequestCallback) {
    return setTimeout(() => cb(performance.now()), 16) as unknown as number;
  }
  cancelAnimationFrame(id: number) {
    clearTimeout(id);
  }
}

function fireBenchInput(el: BenchElement, nextValue: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    BenchElement.prototype,
    'value'
  )?.set;
  if (nativeSetter) nativeSetter.call(el, nextValue);
  else el.value = nextValue;
  el.dispatchEvent(new BenchEvent('input', { bubbles: true }));
}

async function benchStudioRenderIsolation(): Promise<BenchmarkResult[]> {
  const win = new BenchWindow();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevActEnv = (globalThis as Record<string, unknown>)
    .IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = win;
  (globalThis as Record<string, unknown>).document = win.document;
  (globalThis as Record<string, unknown>).HTMLElement = BenchElement;
  (globalThis as Record<string, unknown>).Node = BenchNode;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const noop = () => {};
  const asyncNoop = async () => {};
  const emptyDriveFiles: never[] = [];
  const emptyWalLog: never[] = [];
  const emptyUnsavedStudios: never[] = [];

  try {
    // --- Stage 1 Story Editing Benchmark ---
    const stage1Container = win.document.createElement('div');
    win.document.body.appendChild(stage1Container);
    const stage1Root = createRoot(stage1Container as unknown as Element);

    const benchFilmPlan = createDefaultSisterVideoPlan();
    const benchStageConfig = structuredClone(DEFAULT_CINEMA_STAGE_CONFIG);
    const benchActorGenome = SEED_ARCHETYPES[0]!;
    const emptyMarkGlbSlots: Record<string, never> = {};

    function Stage1BenchApp() {
      const [nbState, setNbState] = useState<NorthBarnMultiStudioState>(() => {
        const init = createInitialNorthBarnMultiStudioState();
        return { ...init, activeRoute: 'film' };
      });
      const nbStateRef = useRef(nbState);
      nbStateRef.current = nbState;
      const onUpdateRoom = useCallback(
        (patch: Partial<IsolatedStudioRoomState>) => {
          const cur = nbStateRef.current;
          const next: NorthBarnMultiStudioState = {
            ...cur,
            studios: {
              ...cur.studios,
              film: { ...cur.studios.film, ...patch },
            },
          };
          nbStateRef.current = next;
          setNbState(next);
        },
        []
      );
      const verifiedProofCount = useMemo(
        () => nbState.osProofStages.filter((s) => s.status === 'verified').length,
        [nbState.osProofStages]
      );
      const room = nbState.studios.film;
      return React.createElement(
        'div',
        null,
        React.createElement(NorthBarnTopBar, {
          activeRoute: 'film',
          activeRoom: room,
          onNavigateRoute: noop,
          onSelectStage: noop,
          onApproveCurrentStage: noop,
          onToggleGuide: noop,
          snapDockOpen: true,
          snapDockTab: 'jarvis',
          onToggleSnapTab: noop,
          hubJarvisOpen: false,
          onToggleHubJarvis: noop,
          onOpenHistoryModal: noop,
          onOpen3DCinemaStage: noop,
          onOpen3DSculptor: noop,
          onOpen3DGameEngine: noop,
          driveConnected: false,
          onGoogleSignIn: noop,
        }),
        React.createElement(FilmStudioWorkspace, {
          room,
          filmPlan: benchFilmPlan,
          hasCapturedShotPack: false,
          driveConnected: false,
          stageConfig: benchStageConfig,
          customActorGenome: benchActorGenome,
          importedGlb: null,
          markGlbSlots: emptyMarkGlbSlots,
          onSelectProjectPreset: noop,
          onUpdateRoom,
          onUpdateFilmScene: noop,
          onSelectDirectorMode: noop,
          onOpenSnapTab: noop,
          onAskJarvisQuickPrompt: noop,
          onAutoFinishAllStages: noop,
          onApproveCurrentStage: noop,
          onBounceBackStage: noop,
          onAddVaultEntity: noop,
          onAddVaultSuite: noop,
          onRemoveVaultEntity: noop,
          onTogglePinVaultEntity: noop,
          onInspectVaultEntity: noop,
          onUpdateThoughtDecision: noop,
          onToggleBeatToolMix: noop,
          onUpdateBeatVace: noop,
          onStageBeatIn3D: noop,
          onOpenLive3DStage: noop,
          onOpen3DSculptor: noop,
          onOpenCharacterForge: noop,
          onCapture3DShotPack: noop,
          onOpenRunpodGpu: noop,
        }),
        React.createElement(JarvisSideSnapDock, {
          open: true,
          floating: false,
          activeTab: 'jarvis',
          widthPx: 340,
          room,
          permanentNotes: nbState.permanentNotes,
          driveFiles: emptyDriveFiles,
          driveConnected: false,
          jarvisBusy: false,
          jarvisError: null,
          onSelectTab: noop,
          onChangeWidthPx: noop,
          onToggleFloating: noop,
          onClose: noop,
          onSendMessage: noop,
          onStopJarvis: noop,
          onAddPermanentMemory: noop,
          onAutoFinishAllStages: noop,
          onPlaceReplyInStoryBox: noop,
          onPopulateCurrentStep: noop,
          onImportDriveFileToVault: noop,
          onTogglePinVaultEntity: noop,
          onInspectVaultEntity: noop,
          onUpdateTeaMix: noop,
          onOpen3DSculptorWithAngle: noop,
          onGoogleSignIn: noop,
        }),
        React.createElement(ModalDialog, {
          open: false,
          onClose: noop,
          ariaLabelledBy: 'bench-history-title',
        }),
        React.createElement(ContinuityVaultInspectorModal, {
          entity: null,
          persistenceState: 'stock_default',
          persistenceStatus: null,
          onClose: noop,
          onTogglePin: noop,
          onOpenInStudio: noop,
        }),
        React.createElement(SqliteSyncInspectorDrawer, {
          open: false,
          onClose: noop,
          sqliteStatus: null,
          sqliteSaveError: null,
          unsavedRoomStudios: emptyUnsavedStudios,
          unsavedEntityCount: 0,
          readOnlyMode: false,
          onToggleReadOnlyMode: noop,
          onRefreshStatus: asyncNoop,
          onDismissSaveError: noop,
          onExportSnapshot: noop,
          walLog: emptyWalLog,
          verifiedProofCount,
        })
      );
    }

    await act(async () => {
      stage1Root.render(React.createElement(Stage1BenchApp));
    });
    const storyBox = stage1Container.getElementById('film-story-mood-box');
    if (!storyBox) {
      throw new Error('Stage 1 benchmark could not find #film-story-mood-box');
    }

    const stage1Samples: number[] = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      await act(async () => {
        fireBenchInput(storyBox, `Starlight story draft keystroke ${i + 1}`);
      });
      stage1Samples.push(performance.now() - t0);
    }
    await act(async () => {
      stage1Root.unmount();
    });

    // --- Stage 3 Beat Title Editing Benchmark (12 Scene Cards + TopBar + Jarvis + Closed Modals) ---
    const stage3Container = win.document.createElement('div');
    win.document.body.appendChild(stage3Container);
    const stage3Root = createRoot(stage3Container as unknown as Element);

    function Stage3BenchApp() {
      const [nbState, setNbState] = useState<NorthBarnMultiStudioState>(() => {
        const init = createInitialNorthBarnMultiStudioState();
        return {
          ...init,
          activeRoute: 'film',
          studios: {
            ...init.studios,
            film: { ...init.studios.film, activeStage: 3 },
          },
        };
      });
      const nbStateRef = useRef(nbState);
      nbStateRef.current = nbState;
      const handleUpdateFilmScene = useCallback(
        (beatNumber: number, patch: Partial<FilmSceneBlockCard>) => {
          const next = updateFilmSceneBlock(nbStateRef.current, beatNumber, patch);
          nbStateRef.current = next;
          setNbState(next);
        },
        []
      );
      const verifiedProofCount = useMemo(
        () => nbState.osProofStages.filter((s) => s.status === 'verified').length,
        [nbState.osProofStages]
      );
      const room = nbState.studios.film;
      return React.createElement(
        'div',
        null,
        React.createElement(NorthBarnTopBar, {
          activeRoute: 'film',
          activeRoom: room,
          onNavigateRoute: noop,
          onSelectStage: noop,
          onApproveCurrentStage: noop,
          onToggleGuide: noop,
          snapDockOpen: true,
          snapDockTab: 'jarvis',
          onToggleSnapTab: noop,
          hubJarvisOpen: false,
          onToggleHubJarvis: noop,
          onOpenHistoryModal: noop,
          onOpen3DCinemaStage: noop,
          onOpen3DSculptor: noop,
          onOpen3DGameEngine: noop,
          driveConnected: false,
          onGoogleSignIn: noop,
        }),
        React.createElement(
          'div',
          null,
          room.filmScenes.map((scene) =>
            React.createElement(TeaRideSceneCard, {
              key: scene.id,
              scene,
              totalScenes: room.filmScenes.length,
              lockedStyleTitle: 'Mythic Oil & Chiaroscuro',
              runpodConfigured: false,
              isCriticBusy: false,
              isDispatchBusy: false,
              isAnyControlVideoBusy: false,
              isVideoBusy16x9: false,
              isVideoBusy9x16: false,
              controlVideoPct: 0,
              onUpdateScene: handleUpdateFilmScene,
              onPreviewInStage: noop,
              onResnapBeat: noop,
              onRecordControlVideo: noop,
              onChangeVace: noop,
              onSaveAndSnapScene: noop,
              onRunBlindCritic: noop,
              onDispatchOrExport: noop,
            })
          )
        ),
        React.createElement(JarvisSideSnapDock, {
          open: true,
          floating: false,
          activeTab: 'jarvis',
          widthPx: 340,
          room,
          permanentNotes: nbState.permanentNotes,
          driveFiles: emptyDriveFiles,
          driveConnected: false,
          jarvisBusy: false,
          jarvisError: null,
          onSelectTab: noop,
          onChangeWidthPx: noop,
          onToggleFloating: noop,
          onClose: noop,
          onSendMessage: noop,
          onStopJarvis: noop,
          onAddPermanentMemory: noop,
          onAutoFinishAllStages: noop,
          onPlaceReplyInStoryBox: noop,
          onPopulateCurrentStep: noop,
          onImportDriveFileToVault: noop,
          onTogglePinVaultEntity: noop,
          onInspectVaultEntity: noop,
          onUpdateTeaMix: noop,
          onOpen3DSculptorWithAngle: noop,
          onGoogleSignIn: noop,
        }),
        React.createElement(ModalDialog, {
          open: false,
          onClose: noop,
          ariaLabelledBy: 'bench-history-title',
        }),
        React.createElement(ContinuityVaultInspectorModal, {
          entity: null,
          persistenceState: 'stock_default',
          persistenceStatus: null,
          onClose: noop,
          onTogglePin: noop,
          onOpenInStudio: noop,
        }),
        React.createElement(SqliteSyncInspectorDrawer, {
          open: false,
          onClose: noop,
          sqliteStatus: null,
          sqliteSaveError: null,
          unsavedRoomStudios: emptyUnsavedStudios,
          unsavedEntityCount: 0,
          readOnlyMode: false,
          onToggleReadOnlyMode: noop,
          onRefreshStatus: asyncNoop,
          onDismissSaveError: noop,
          onExportSnapshot: noop,
          walLog: emptyWalLog,
          verifiedProofCount,
        })
      );
    }

    await act(async () => {
      stage3Root.render(React.createElement(Stage3BenchApp));
    });
    const beat1Title = stage3Container.getElementById('scene-title-1');
    if (!beat1Title) {
      throw new Error('Stage 3 benchmark could not find #scene-title-1');
    }

    const stage3Samples: number[] = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      await act(async () => {
        fireBenchInput(beat1Title, `Starlight Opening Beat 1 — Rev ${i + 1}`);
      });
      stage3Samples.push(performance.now() - t0);
    }
    await act(async () => {
      stage3Root.unmount();
    });

    const stage1Median = median(stage1Samples);
    const stage3Median = median(stage3Samples);

    return [
      {
        name: 'Film Studio Stage 1 Story Typing (Isolated)',
        metricLabel: 'median of 15 keystrokes',
        measuredMs: stage1Median,
        targetMs: 9.85,
        withinTarget: stage1Median <= 9.85,
        samplesMs: stage1Samples,
        details: `pre-opt baseline 9.85 ms (full-tree); buffered local state skips TopBar, JarvisDock, and closed modals`,
      },
      {
        name: 'Film Studio Stage 3 Beat Title Typing (Isolated)',
        metricLabel: 'median of 15 keystrokes',
        measuredMs: stage3Median,
        targetMs: 16.67,
        withinTarget: stage3Median <= 16.67,
        samplesMs: stage3Samples,
        details: `pre-opt baseline 18.18 ms (full-tree, >16.67 ms 60fps budget); isolated to Beat 1 TeaRideSceneCard`,
      },
    ];
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT =
      prevActEnv;
  }
}

async function main(): Promise<void> {
  console.log('=== NorthBarn Studio — Optimize System Performance Benchmarks ===\n');

  const results: BenchmarkResult[] = [
    await benchHeroCharacterForge(),
    benchLoom3dSeedArchetypes(),
    benchGameStudioForkLatency(),
    ...(await benchStudioRenderIsolation()),
  ];

  for (const r of results) {
    const status = r.withinTarget ? 'PASS' : 'OVER TARGET';
    console.log(`[${status}] ${r.name}`);
    console.log(
      `  Measured (${r.metricLabel}): ${formatMs(r.measuredMs)}  |  Target: <= ${r.targetMs} ms`
    );
    console.log(`  Details: ${r.details}\n`);
  }

  const passCount = results.filter((r) => r.withinTarget).length;
  console.log(
    `Summary: ${passCount}/${results.length} benchmarks within target threshold.`
  );
}

await main();
