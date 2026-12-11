import test from 'node:test';
import assert from 'node:assert/strict';
import React, { Profiler, act, useCallback, useMemo, useRef, useState } from 'react';
import type { createRoot as CreateRootFn } from 'react-dom/client';
import {
  createInitialNorthBarnMultiStudioState,
  updateFilmSceneBlock,
  type FilmSceneBlockCard,
  type IsolatedStudioRoomState,
  type NorthBarnMultiStudioState,
  type TeaStemMixLevels,
} from '../../hub/northBarnStudioStore';
import {
  flushAllBufferedStudioInputs,
  useBufferedValue,
} from '../../hooks/useBufferedValue';
import { NorthBarnTopBar } from './NorthBarnTopBar';
import { FilmStudioWorkspace } from './FilmStudioWorkspace';
import { JarvisSideSnapDock } from './JarvisSideSnapDock';
import { TeaRide3DStageCards, TeaRideSceneCard } from './TeaRide3DStageCards';
import { ContinuityVaultInspectorModal } from './ContinuityVaultInspectorModal';
import { SqliteSyncInspectorDrawer } from './SqliteSyncInspectorDrawer';
import { AgentManualModal } from './AgentManualModal';
import { CloudGpuDrawer } from '../CloudGpuDrawer';
import { CharacterForgeModal } from '../CharacterForgeModal';
import { ModalDialog } from '../ui/ModalDialog';
import { KeyboardResizableSplitter } from '../a11y/KeyboardResizableSplitter';

// ---------------------------------------------------------------------------
// Minimal zero-dependency DOM harness for React 19 createRoot + act() in Node
// ---------------------------------------------------------------------------

type EventListenerFn = (event: FakeEvent) => void;

class FakeEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  target: FakeNode | null = null;
  currentTarget: FakeNode | null = null;
  clientX = 0;
  clientY = 0;
  key = '';
  shiftKey = false;
  detail = 0;
  button = 0;

  constructor(
    type: string,
    init?: {
      bubbles?: boolean;
      cancelable?: boolean;
      clientX?: number;
      clientY?: number;
      key?: string;
      shiftKey?: boolean;
    }
  ) {
    this.type = type;
    this.bubbles = init?.bubbles ?? false;
    this.cancelable = init?.cancelable ?? true;
    this.clientX = init?.clientX ?? 0;
    this.clientY = init?.clientY ?? 0;
    this.key = init?.key ?? '';
    this.shiftKey = init?.shiftKey ?? false;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {}
  stopImmediatePropagation() {}
}

class FakeNode {
  nodeType: number;
  nodeName: string;
  ownerDocument: FakeDocument;
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  protected listeners = new Map<string, Set<EventListenerFn>>();
  protected captureListeners = new Map<string, Set<EventListenerFn>>();

  constructor(nodeType: number, nodeName: string, ownerDocument: FakeDocument) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }

  get previousSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null;
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends FakeNode>(newChild: T, refChild: FakeNode | null): T {
    if (!refChild) return this.appendChild(newChild);
    if (newChild.parentNode) {
      newChild.parentNode.removeChild(newChild);
    }
    const idx = this.childNodes.indexOf(refChild);
    if (idx === -1) return this.appendChild(newChild);
    newChild.parentNode = this;
    this.childNodes.splice(idx, 0, newChild);
    return newChild;
  }

  removeChild<T extends FakeNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  contains(other: FakeNode | null): boolean {
    let cur: FakeNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  addEventListener(
    type: string,
    fn: EventListenerFn,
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
    fn: EventListenerFn,
    options?: boolean | { capture?: boolean }
  ) {
    const capture =
      typeof options === 'boolean' ? options : Boolean(options?.capture);
    const map = capture ? this.captureListeners : this.listeners;
    map.get(type)?.delete(fn);
  }

  dispatchEvent(event: FakeEvent): boolean {
    event.target = this;
    const path: FakeNode[] = [];
    let cur: FakeNode | null = this;
    while (cur) {
      path.push(cur);
      cur = cur.parentNode;
    }
    // Capture phase (top-down)
    for (let i = path.length - 1; i >= 0; i--) {
      const node = path[i]!;
      event.currentTarget = node;
      const set = node.captureListeners.get(event.type);
      if (set) {
        for (const fn of Array.from(set)) {
          fn(event);
        }
      }
    }
    // Target + bubble phase (bottom-up)
    for (let i = 0; i < path.length; i++) {
      const node = path[i]!;
      event.currentTarget = node;
      const set = node.listeners.get(event.type);
      if (set) {
        for (const fn of Array.from(set)) {
          fn(event);
        }
      }
      if (!event.bubbles) break;
    }
    return !event.defaultPrevented;
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    this.childNodes = [];
    if (val) {
      this.appendChild(new FakeText(val, this.ownerDocument));
    }
  }
}

class FakeText extends FakeNode {
  data: string;

  constructor(data: string, ownerDocument: FakeDocument) {
    super(3, '#text', ownerDocument);
    this.data = data;
  }

  get nodeValue(): string {
    return this.data;
  }

  set nodeValue(val: string) {
    this.data = val;
  }

  override get textContent(): string {
    return this.data;
  }

  override set textContent(val: string) {
    this.data = val;
  }
}

class FakeComment extends FakeNode {
  data: string;
  constructor(data: string, ownerDocument: FakeDocument) {
    super(8, '#comment', ownerDocument);
    this.data = data;
  }
}

class FakeElement extends FakeNode {
  tagName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  attributes = new Map<string, string>();
  style: Record<string, unknown> = {
    setProperty(this: Record<string, unknown>, name: string, value: string) {
      this[name] = value;
    },
    removeProperty(this: Record<string, unknown>, name: string) {
      delete this[name];
    },
  };
  private _value = '';
  checked = false;
  disabled = false;
  selected = false;
  tabIndex = 0;
  oninput: unknown = null;
  onchange: unknown = null;
  onblur: unknown = null;
  onfocus: unknown = null;
  onclick: unknown = null;
  onkeydown: unknown = null;
  onmousedown: unknown = null;
  onmouseup: unknown = null;
  onpointerup: unknown = null;
  ontouchend: unknown = null;

  constructor(tagName: string, ownerDocument: FakeDocument) {
    super(1, tagName.toUpperCase(), ownerDocument);
    this.tagName = tagName.toUpperCase();
  }

  get id(): string {
    return this.attributes.get('id') ?? '';
  }

  set id(v: string) {
    this.attributes.set('id', v);
  }

  get className(): string {
    return this.attributes.get('class') ?? '';
  }

  set className(v: string) {
    this.attributes.set('class', v);
  }

  get type(): string {
    return (
      this.attributes.get('type') ?? (this.tagName === 'INPUT' ? 'text' : '')
    );
  }

  set type(v: string) {
    this.attributes.set('type', v);
  }

  get value(): string {
    return this._value;
  }

  set value(v: string) {
    this._value = String(v);
  }

  get options(): FakeElement[] {
    return this.querySelectorAll('option');
  }

  get defaultValue(): string {
    return this._value;
  }

  set defaultValue(v: string) {
    this._value = String(v);
  }

  setAttribute(name: string, value: string) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === 'value') this._value = str;
    if (name === 'disabled') this.disabled = true;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
    if (name === 'disabled') this.disabled = false;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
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

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeNode) => {
      if (node instanceof FakeElement) {
        if (matchesSimpleSelector(node, selector)) {
          out.push(node);
        }
      }
      for (const child of node.childNodes) {
        visit(child);
      }
    };
    for (const child of this.childNodes) visit(child);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function matchesSimpleSelector(el: FakeElement, selector: string): boolean {
  const s = selector.trim();
  if (s.startsWith('#')) {
    return el.id === s.slice(1);
  }
  const attrMatch = s.match(/^([a-z0-9]*)?\[([^=\]]+)(?:="([^"]*)")?\]$/i);
  if (attrMatch) {
    const [, tag, attr, val] = attrMatch;
    if (tag && el.tagName !== tag.toUpperCase()) return false;
    if (!el.hasAttribute(attr!)) return false;
    return val === undefined ? true : el.getAttribute(attr!) === val;
  }
  return el.tagName === s.toUpperCase();
}

class FakeDocument extends FakeNode {
  defaultView: FakeWindow;
  documentElement: FakeElement;
  body: FakeElement;
  activeElement: FakeElement | null = null;
  oninput: unknown = null;
  onchange: unknown = null;

  constructor(win: FakeWindow) {
    super(9, '#document', null as unknown as FakeDocument);
    this.ownerDocument = this;
    this.defaultView = win;
    this.documentElement = new FakeElement('html', this);
    this.body = new FakeElement('body', this);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
    this.activeElement = this.body;
  }

  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  createElementNS(_ns: string, tag: string): FakeElement {
    return new FakeElement(tag, this);
  }

  createTextNode(text: string): FakeText {
    return new FakeText(text, this);
  }

  createComment(text: string): FakeComment {
    return new FakeComment(text, this);
  }

  getElementById(id: string): FakeElement | null {
    return this.body.querySelector(`#${id}`);
  }
}

class FakeWindow {
  document: FakeDocument;
  innerWidth = 1440;
  innerHeight = 900;
  HTMLElement = FakeElement;
  Element = FakeElement;
  Node = FakeNode;
  HTMLIFrameElement = class FakeHTMLIFrameElement {};
  HTMLInputElement = FakeElement;
  HTMLTextAreaElement = FakeElement;
  HTMLSelectElement = FakeElement;
  private listeners = new Map<string, Set<EventListenerFn>>();
  private nextRafId = 1;
  rafQueue = new Map<number, FrameRequestCallback>();
  cancelledRafIds: number[] = [];

  constructor() {
    this.document = new FakeDocument(this);
  }

  addEventListener(type: string, fn: EventListenerFn) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: EventListenerFn) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(event: FakeEvent): boolean {
    const set = this.listeners.get(event.type);
    if (set) {
      for (const fn of Array.from(set)) {
        fn(event);
      }
    }
    return !event.defaultPrevented;
  }

  requestAnimationFrame = (cb: FrameRequestCallback): number => {
    const id = this.nextRafId++;
    this.rafQueue.set(id, cb);
    return id;
  };

  cancelAnimationFrame = (id: number): void => {
    this.cancelledRafIds.push(id);
    this.rafQueue.delete(id);
  };

  flushNextAnimationFrame(now = performance.now()): number {
    const entries = Array.from(this.rafQueue.entries());
    this.rafQueue.clear();
    for (const [, cb] of entries) {
      cb(now);
    }
    return entries.length;
  }

  setTimeout = globalThis.setTimeout.bind(globalThis);
  clearTimeout = globalThis.clearTimeout.bind(globalThis);
  setInterval = globalThis.setInterval.bind(globalThis);
  clearInterval = globalThis.clearInterval.bind(globalThis);
}

function installFakeDom() {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevActEnv = (globalThis as Record<string, unknown>)
    .IS_REACT_ACT_ENVIRONMENT;

  const win = new FakeWindow();
  (globalThis as Record<string, unknown>).window = win;
  (globalThis as Record<string, unknown>).document = win.document;
  (globalThis as Record<string, unknown>).HTMLElement = FakeElement;
  (globalThis as Record<string, unknown>).Node = FakeNode;
  (globalThis as Record<string, unknown>).Event = FakeEvent;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = win.document.createElement('div');
  win.document.body.appendChild(container);

  const restore = () => {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT =
      prevActEnv;
  };

  return { win, container, restore };
}

let cachedCreateRoot: typeof CreateRootFn | null = null;
async function getCreateRoot(): Promise<typeof CreateRootFn> {
  if (!cachedCreateRoot) {
    const mod = await import('react-dom/client');
    cachedCreateRoot = mod.createRoot;
  }
  return cachedCreateRoot;
}

function setInputValueAndFireChange(el: FakeElement, nextValue: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    FakeElement.prototype,
    'value'
  )?.set;
  if (nativeSetter) {
    nativeSetter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new FakeEvent('input', { bubbles: true }));
  el.dispatchEvent(new FakeEvent('change', { bubbles: true }));
}

function fireBlur(el: FakeElement) {
  el.dispatchEvent(new FakeEvent('focusout', { bubbles: true }));
  el.dispatchEvent(new FakeEvent('blur', { bubbles: false }));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('All studio panels, scene cards, and six modals/drawers are wrapped in React.memo', () => {
  const memoSymbol = Symbol.for('react.memo');
  const components: Array<[string, unknown]> = [
    ['NorthBarnTopBar', NorthBarnTopBar],
    ['FilmStudioWorkspace', FilmStudioWorkspace],
    ['JarvisSideSnapDock', JarvisSideSnapDock],
    ['TeaRide3DStageCards', TeaRide3DStageCards],
    ['TeaRideSceneCard', TeaRideSceneCard],
    ['ModalDialog', ModalDialog],
    ['CloudGpuDrawer', CloudGpuDrawer],
    ['CharacterForgeModal', CharacterForgeModal],
    ['AgentManualModal', AgentManualModal],
    ['ContinuityVaultInspectorModal', ContinuityVaultInspectorModal],
    ['SqliteSyncInspectorDrawer', SqliteSyncInspectorDrawer],
  ];

  for (const [name, comp] of components) {
    assert.equal(
      (comp as { $$typeof?: symbol })?.$$typeof,
      memoSymbol,
      `${name} must be wrapped in React.memo`
    );
  }
});

test('Typing in a Stage 3 beat title reconciles only that beat card (NorthBarnTopBar, JarvisSideSnapDock, sibling cards, and closed modals skip re-render)', async () => {
  const { container, restore } = installFakeDom();
  const root = (await getCreateRoot())(container as unknown as Element);

  const renderCounts: Record<string, number> = {};
  const recordRender = (id: string) => {
    renderCounts[id] = (renderCounts[id] ?? 0) + 1;
  };

  function withMemoRenderCounter<P extends object>(
    memoComp: unknown,
    id: string
  ): React.NamedExoticComponent<P> {
    const inner = (memoComp as { type: React.ComponentType<P> }).type;
    return React.memo(function Counted(props: P) {
      return React.createElement(
        Profiler,
        { id, onRender: () => recordRender(id) },
        React.createElement(inner, props)
      );
    });
  }

  const CountedTopBar = withMemoRenderCounter<
    React.ComponentProps<typeof NorthBarnTopBar>
  >(NorthBarnTopBar, 'NorthBarnTopBar');
  const CountedJarvisDock = withMemoRenderCounter<
    React.ComponentProps<typeof JarvisSideSnapDock>
  >(JarvisSideSnapDock, 'JarvisSideSnapDock');
  const CountedHistoryModal = withMemoRenderCounter<
    React.ComponentProps<typeof ModalDialog>
  >(ModalDialog, 'ClosedHistoryModal');
  const CountedVaultModal = withMemoRenderCounter<
    React.ComponentProps<typeof ContinuityVaultInspectorModal>
  >(ContinuityVaultInspectorModal, 'ClosedVaultModal');
  const CountedSqliteDrawer = withMemoRenderCounter<
    React.ComponentProps<typeof SqliteSyncInspectorDrawer>
  >(SqliteSyncInspectorDrawer, 'ClosedSqliteDrawer');
  const countedBeatCards = new Map<
    number,
    React.NamedExoticComponent<React.ComponentProps<typeof TeaRideSceneCard>>
  >();
  for (let b = 1; b <= 12; b++) {
    countedBeatCards.set(
      b,
      withMemoRenderCounter<React.ComponentProps<typeof TeaRideSceneCard>>(
        TeaRideSceneCard,
        `BeatCard-${b}`
      )
    );
  }

  const noop = () => {};
  const asyncNoop = async () => {};
  const emptyDriveFiles: never[] = [];
  const emptyWalLog: never[] = [];
  const emptyUnsavedStudios: never[] = [];

  function StudioHarness() {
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

    const handleUpdateTeaMix = useCallback((patch: Partial<TeaStemMixLevels>) => {
      const cur = nbStateRef.current;
      const next: NorthBarnMultiStudioState = {
        ...cur,
        studios: {
          ...cur.studios,
          film: {
            ...cur.studios.film,
            teaMix: { ...cur.studios.film.teaMix, ...patch },
          },
        },
      };
      nbStateRef.current = next;
      setNbState(next);
    }, []);

    const verifiedProofCount = useMemo(
      () => nbState.osProofStages.filter((s) => s.status === 'verified').length,
      [nbState.osProofStages]
    );

    const filmRoom = nbState.studios.film;

    return React.createElement(
      'div',
      null,
      React.createElement(CountedTopBar, {
        activeRoute: 'film',
        activeRoom: filmRoom,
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
        filmRoom.filmScenes.map((scene) => {
          const CountedCard = countedBeatCards.get(scene.beatNumber)!;
          return React.createElement(CountedCard, {
            key: scene.id,
            scene,
            totalScenes: filmRoom.filmScenes.length,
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
          });
        })
      ),
      React.createElement(CountedJarvisDock, {
        open: true,
        floating: false,
        activeTab: 'jarvis',
        widthPx: 340,
        room: filmRoom,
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
        onUpdateTeaMix: handleUpdateTeaMix,
        onOpen3DSculptorWithAngle: noop,
        onGoogleSignIn: noop,
      }),
      React.createElement(CountedHistoryModal, {
        open: false,
        onClose: noop,
        ariaLabelledBy: 'history-modal-title',
      }),
      React.createElement(CountedVaultModal, {
        entity: null,
        persistenceState: 'stock_default',
        persistenceStatus: null,
        onClose: noop,
        onTogglePin: noop,
        onOpenInStudio: noop,
      }),
      React.createElement(CountedSqliteDrawer, {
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

  try {
    await act(async () => {
      root.render(React.createElement(StudioHarness));
    });

    // Reset counts after initial mount
    for (const k of Object.keys(renderCounts)) renderCounts[k] = 0;

    const beat1Input = container.querySelector('#scene-title-1');
    assert.ok(beat1Input, 'Expected Beat 1 scene title input to be mounted');

    // Simulate rapid typing into Beat 1 title
    await act(async () => {
      setInputValueAndFireChange(beat1Input, 'Starlight Opening — Take 1');
      setInputValueAndFireChange(beat1Input, 'Starlight Opening — Take 2');
      setInputValueAndFireChange(beat1Input, 'Starlight Opening — Take 3');
    });

    assert.equal(beat1Input.value, 'Starlight Opening — Take 3');
    assert.ok(
      (renderCounts['BeatCard-1'] ?? 0) > 0,
      'Beat 1 card should update locally while typing'
    );
    assert.equal(
      renderCounts['NorthBarnTopBar'] ?? 0,
      0,
      'NorthBarnTopBar must not re-render while typing in Beat 1 title'
    );
    assert.equal(
      renderCounts['JarvisSideSnapDock'] ?? 0,
      0,
      'JarvisSideSnapDock must not re-render while typing in Beat 1 title'
    );
    for (let b = 2; b <= 12; b++) {
      assert.equal(
        renderCounts[`BeatCard-${b}`] ?? 0,
        0,
        `Sibling BeatCard-${b} must not re-render while typing in Beat 1`
      );
    }
    assert.equal(renderCounts['ClosedHistoryModal'] ?? 0, 0);
    assert.equal(renderCounts['ClosedVaultModal'] ?? 0, 0);
    assert.equal(renderCounts['ClosedSqliteDrawer'] ?? 0, 0);

    // Commit Beat 1 edit via blur -> root nbState updates Beat 1 only
    await act(async () => {
      fireBlur(beat1Input);
    });

    // Even after canonical commit, sibling BeatCards 2..12 and closed modals MUST NOT re-render
    for (let b = 2; b <= 12; b++) {
      assert.equal(
        renderCounts[`BeatCard-${b}`] ?? 0,
        0,
        `Sibling BeatCard-${b} must not re-render when Beat 1 commits`
      );
    }
    assert.equal(
      renderCounts['ClosedHistoryModal'] ?? 0,
      0,
      'Closed history ModalDialog must not re-render on Beat 1 commit'
    );
    assert.equal(
      renderCounts['ClosedVaultModal'] ?? 0,
      0,
      'Closed ContinuityVaultInspectorModal must not re-render on Beat 1 commit'
    );
    assert.equal(
      renderCounts['ClosedSqliteDrawer'] ?? 0,
      0,
      'Closed SqliteSyncInspectorDrawer must not re-render on Beat 1 commit'
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    restore();
  }
});

test('KeyboardResizableSplitter coalesces rapid mousemove bursts to at most 1 onChange per animation frame, cancels pending rAF on mouseup/unmount, and keeps keyboard & step buttons immediate', async () => {
  const { win, container, restore } = installFakeDom();
  const root = (await getCreateRoot())(container as unknown as Element);

  const changes: number[] = [];

  try {
    await act(async () => {
      root.render(
        React.createElement(KeyboardResizableSplitter, {
          value: 340,
          min: 300,
          max: 560,
          step: 20,
          growDirection: 'left',
          label: 'Resize Jarvis Side Snap Dock',
          showStepControls: true,
          onChange: (next) => changes.push(next),
        })
      );
    });

    const separator = container.querySelector('[role="separator"]');
    assert.ok(separator, 'Expected separator element');

    // 1. Rapid mousemove burst within a single frame -> at most 1 onChange per rAF
    await act(async () => {
      separator.dispatchEvent(
        new FakeEvent('mousedown', { bubbles: true, clientX: 1000 })
      );
      for (let i = 1; i <= 10; i++) {
        win.dispatchEvent(
          new FakeEvent('mousemove', { bubbles: true, clientX: 1000 - i * 5 })
        );
      }
    });

    assert.equal(
      changes.length,
      0,
      'mousemove burst must not call onChange synchronously before animation frame'
    );
    assert.equal(
      win.rafQueue.size,
      1,
      'mousemove burst must schedule at most 1 requestAnimationFrame'
    );

    await act(async () => {
      win.flushNextAnimationFrame();
    });

    assert.deepEqual(
      changes,
      [390],
      'Animation frame must deliver a single onChange with the latest clamped width (340 + 50)'
    );

    // 2. Pending rAF is cancelled on mouseup without firing stale onChange
    changes.length = 0;
    win.cancelledRafIds.length = 0;

    await act(async () => {
      win.dispatchEvent(
        new FakeEvent('mousemove', { bubbles: true, clientX: 900 })
      );
      assert.equal(win.rafQueue.size, 1);
      win.dispatchEvent(new FakeEvent('mouseup', { bubbles: true }));
    });

    assert.equal(win.rafQueue.size, 0, 'mouseup must cancel pending rAF');
    assert.equal(
      win.cancelledRafIds.length,
      1,
      'cancelAnimationFrame must be called on mouseup'
    );
    assert.equal(changes.length, 0);

    // 3. Keyboard keys (ArrowLeft, ArrowRight, Home, End) are immediate (no rAF)
    await act(async () => {
      separator.dispatchEvent(
        new FakeEvent('keydown', { bubbles: true, key: 'ArrowLeft' })
      );
      separator.dispatchEvent(
        new FakeEvent('keydown', { bubbles: true, key: 'ArrowRight' })
      );
      separator.dispatchEvent(
        new FakeEvent('keydown', { bubbles: true, key: 'Home' })
      );
      separator.dispatchEvent(
        new FakeEvent('keydown', { bubbles: true, key: 'End' })
      );
    });
    assert.deepEqual(changes, [360, 320, 300, 560]);
    assert.equal(
      win.rafQueue.size,
      0,
      'Keyboard splitter updates must be immediate without rAF'
    );

    // 4. Step controls (- / +) are immediate (no rAF)
    changes.length = 0;
    const decBtn = container.querySelector(
      'button[aria-label="Decrease dock width"]'
    );
    const incBtn = container.querySelector(
      'button[aria-label="Increase dock width"]'
    );
    assert.ok(decBtn && incBtn, 'Expected step control buttons');

    await act(async () => {
      decBtn.dispatchEvent(new FakeEvent('click', { bubbles: true }));
      incBtn.dispatchEvent(new FakeEvent('click', { bubbles: true }));
    });
    assert.deepEqual(changes, [320, 360]);
    assert.equal(win.rafQueue.size, 0);

    // 5. Pending rAF is cancelled on unmount
    changes.length = 0;
    win.cancelledRafIds.length = 0;
    await act(async () => {
      separator.dispatchEvent(
        new FakeEvent('mousedown', { bubbles: true, clientX: 1000 })
      );
      win.dispatchEvent(
        new FakeEvent('mousemove', { bubbles: true, clientX: 920 })
      );
      assert.equal(win.rafQueue.size, 1);
      root.unmount();
    });
    assert.equal(win.rafQueue.size, 0, 'unmount must cancel pending rAF');
    assert.equal(
      win.cancelledRafIds.length,
      1,
      'cancelAnimationFrame must be called on unmount'
    );
    assert.equal(changes.length, 0);
  } finally {
    restore();
  }
});

test('Buffered inputs commit on 150ms debounce, onBlur, unmount, and flushAllBufferedStudioInputs, and sync immediately on external prop updates', async () => {
  const { container, restore } = installFakeDom();
  const root = (await getCreateRoot())(container as unknown as Element);

  const commits: string[] = [];

  function BufferedInputProbe({ externalValue }: { externalValue: string }) {
    const field = useBufferedValue({
      value: externalValue,
      debounceMs: 40,
      onCommit: (next) => commits.push(next),
    });
    return React.createElement('textarea', {
      id: 'buffered-story-probe',
      value: field.value,
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
        field.onChange(e.target.value),
      onBlur: field.flush,
    });
  }

  try {
    await act(async () => {
      root.render(
        React.createElement(BufferedInputProbe, { externalValue: 'Initial Story' })
      );
    });

    const textarea = container.querySelector('#buffered-story-probe');
    assert.ok(textarea);
    assert.equal(textarea.value, 'Initial Story');

    // 1. Typing buffers locally and flushes on blur
    await act(async () => {
      setInputValueAndFireChange(textarea, 'Edited Story Draft');
    });
    assert.equal(textarea.value, 'Edited Story Draft');
    assert.deepEqual(commits, [], 'Should not commit synchronously while typing');

    await act(async () => {
      fireBlur(textarea);
    });
    assert.deepEqual(commits, ['Edited Story Draft']);

    // 2. External prop change (preset switch / Jarvis proposal / undo) discards stale local draft immediately
    commits.length = 0;
    await act(async () => {
      setInputValueAndFireChange(textarea, 'Stale Local Draft');
    });
    assert.equal(textarea.value, 'Stale Local Draft');

    await act(async () => {
      root.render(
        React.createElement(BufferedInputProbe, {
          externalValue: 'Jarvis Proposal Story',
        })
      );
    });
    assert.equal(
      textarea.value,
      'Jarvis Proposal Story',
      'External prop update must immediately replace stale local draft'
    );
    assert.deepEqual(
      commits,
      [],
      'Discarded stale draft must not commit after external update'
    );

    // 3. flushAllBufferedStudioInputs synchronously commits pending draft (before stage approval / preset switch / modal close)
    await act(async () => {
      setInputValueAndFireChange(textarea, 'Pending Before Approval');
    });
    assert.deepEqual(commits, []);
    await act(async () => {
      flushAllBufferedStudioInputs();
    });
    assert.deepEqual(commits, ['Pending Before Approval']);

    // 4. Debounce commits after timeout
    commits.length = 0;
    await act(async () => {
      setInputValueAndFireChange(textarea, 'Debounced Story');
    });
    assert.deepEqual(commits, []);
    await new Promise((resolve) => setTimeout(resolve, 70));
    assert.deepEqual(commits, ['Debounced Story']);

    // 5. Unmount flushes any pending draft
    commits.length = 0;
    await act(async () => {
      setInputValueAndFireChange(textarea, 'Unmounted Draft');
      root.unmount();
    });
    assert.deepEqual(commits, ['Unmounted Draft']);
  } finally {
    restore();
  }
});

test('JarvisSideSnapDock buffers stem slider drags in local state and flushes on pointer release', async () => {
  const { container, restore } = installFakeDom();
  const root = (await getCreateRoot())(container as unknown as Element);

  const mixPatches: Array<Partial<TeaStemMixLevels>> = [];
  const init = createInitialNorthBarnMultiStudioState();
  const filmRoom: IsolatedStudioRoomState = init.studios.film;
  const noop = () => {};

  try {
    await act(async () => {
      root.render(
        React.createElement(JarvisSideSnapDock, {
          open: true,
          floating: false,
          activeTab: 'tools',
          widthPx: 340,
          room: filmRoom,
          permanentNotes: init.permanentNotes,
          driveFiles: [],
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
          onUpdateTeaMix: (patch) => mixPatches.push(patch),
          onOpen3DSculptorWithAngle: noop,
          onGoogleSignIn: noop,
        })
      );
    });

    const drumsSlider = container.querySelector('#slider-drumsDb');
    assert.ok(drumsSlider, 'Expected #slider-drumsDb slider in Tools tab');

    // Rapid slider ticks during drag should stay local
    await act(async () => {
      setInputValueAndFireChange(drumsSlider, '-6');
      setInputValueAndFireChange(drumsSlider, '-3');
      setInputValueAndFireChange(drumsSlider, '2.5');
    });
    assert.equal(drumsSlider.value, '2.5');
    assert.equal(
      mixPatches.length,
      0,
      'Stem slider drag must buffer locally without calling onUpdateTeaMix on every tick'
    );

    // Pointer release flushes once with final value
    await act(async () => {
      drumsSlider.dispatchEvent(new FakeEvent('mouseup', { bubbles: true }));
    });
    assert.deepEqual(mixPatches, [{ drumsDb: 2.5 }]);
  } finally {
    await act(async () => {
      root.unmount();
    });
    restore();
  }
});
