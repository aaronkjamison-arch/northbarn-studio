import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  isEditableTarget,
  isInteractiveControlTarget,
  useKeyboardShortcuts,
  type KeyboardShortcutMode,
} from './useKeyboardShortcuts';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';

export interface OrbitCameraLike {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  up: THREE.Vector3;
}

export interface OrbitControlsLike {
  target: THREE.Vector3;
  minPolarAngle: number;
  maxPolarAngle: number;
  minDistance: number;
  maxDistance: number;
  minAzimuthAngle?: number;
  maxAzimuthAngle?: number;
  enableDamping?: boolean;
  dampingFactor?: number;
  enabled?: boolean;
  update: () => void;
}

export interface SelectableViewportItem {
  id: string;
  label: string;
}

export type OrbitKeyboardAction =
  | 'orbit-left'
  | 'orbit-right'
  | 'orbit-up'
  | 'orbit-down'
  | 'pan-left'
  | 'pan-right'
  | 'pan-up'
  | 'pan-down'
  | 'zoom-in'
  | 'zoom-out'
  | 'reset'
  | 'prev-item'
  | 'next-item'
  | 'select-item';

export interface OrbitKeyboardEventLike {
  key: string;
  code?: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  defaultPrevented?: boolean;
  target?: EventTarget | null;
}

export interface OrbitStepOptions {
  prefersReducedMotion?: boolean;
}

export interface OrbitPanOptions extends OrbitStepOptions {
  panDistanceFactor?: number;
  stepSize?: number;
}

export interface OrbitCameraActions {
  orbitLeft: () => void;
  orbitRight: () => void;
  orbitUp: () => void;
  orbitDown: () => void;
  panLeft: () => void;
  panRight: () => void;
  panUp: () => void;
  panDown: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetView: () => void;
  prevItem: (options?: { select?: boolean }) => void;
  nextItem: (options?: { select?: boolean }) => void;
  selectCurrentItem: () => void;
}

export interface UseOrbitCameraKeyboardOptions {
  getCamera: () => OrbitCameraLike | null;
  getControls: () => OrbitControlsLike | null;
  requestRender: () => void;
  enabled?: boolean;
  orbitStepRad?: number;
  zoomFactor?: number;
  panDistanceFactor?: number;
  defaultPosition?: [number, number, number];
  defaultTarget?: [number, number, number];
  onBeforeCameraStep?: () => void;
  onResetView?: (options: { prefersReducedMotion: boolean }) => void;
  items?: SelectableViewportItem[];
  activeItemId?: string | null;
  itemNoun?: string;
  onSelectItem?: (item: SelectableViewportItem) => void;
  announceDebounceMs?: number;
}

export interface UseOrbitCameraKeyboardResult {
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  actions: OrbitCameraActions;
  statusMessage: string;
  activeItem: SelectableViewportItem | null;
  activeItemIndex: number;
  shortcutMode: KeyboardShortcutMode;
  prefersReducedMotion: boolean;
}

const POLAR_EPSILON = 1e-4;
const MIN_DISTANCE_FLOOR = 1e-3;
const DEFAULT_ORBIT_STEP_RAD = THREE.MathUtils.degToRad(12);
const DEFAULT_ZOOM_FACTOR = 0.85;
const DEFAULT_PAN_DISTANCE_FACTOR = 0.12;
const DEFAULT_ANNOUNCE_DEBOUNCE_MS = 120;

// Reusable scratch vectors/spherical to avoid allocations during stepped updates
const _offset = new THREE.Vector3();
const _spherical = new THREE.Spherical();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _panDelta = new THREE.Vector3();

/**
 * Updates OrbitControls while bypassing damping inertia when reduced motion is active.
 */
export function applyOrbitUpdate(
  controls: OrbitControlsLike,
  prefersReducedMotion: boolean
): void {
  if (prefersReducedMotion && controls.enableDamping) {
    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = prevDamping;
    return;
  }
  controls.update();
}

/**
 * Orbits the camera around controls.target by deltaAzimuth and deltaPolar (radians),
 * strictly clamping polar angle to [minPolarAngle, maxPolarAngle] and radius to [minDistance, maxDistance].
 */
export function stepOrbitSpherical(
  camera: OrbitCameraLike,
  controls: OrbitControlsLike,
  deltaAzimuthRad: number,
  deltaPolarRad: number,
  options: OrbitStepOptions = {}
): { azimuthDeg: number; elevationDeg: number; distance: number } {
  _offset.subVectors(camera.position, controls.target);
  if (_offset.lengthSq() < 1e-8) {
    _offset.set(0, 0, Math.max(MIN_DISTANCE_FLOOR, controls.minDistance || 1));
  }
  _spherical.setFromVector3(_offset);
  _spherical.theta += deltaAzimuthRad;
  _spherical.phi += deltaPolarRad;

  const minPolar = Math.max(POLAR_EPSILON, controls.minPolarAngle ?? 0);
  const maxPolar = Math.min(
    Math.PI - POLAR_EPSILON,
    controls.maxPolarAngle ?? Math.PI
  );
  _spherical.phi = THREE.MathUtils.clamp(
    _spherical.phi,
    Math.min(minPolar, maxPolar),
    Math.max(minPolar, maxPolar)
  );

  if (
    typeof controls.minAzimuthAngle === 'number' &&
    typeof controls.maxAzimuthAngle === 'number' &&
    Number.isFinite(controls.minAzimuthAngle) &&
    Number.isFinite(controls.maxAzimuthAngle)
  ) {
    _spherical.theta = THREE.MathUtils.clamp(
      _spherical.theta,
      controls.minAzimuthAngle,
      controls.maxAzimuthAngle
    );
  }

  const minDist = Math.max(MIN_DISTANCE_FLOOR, controls.minDistance ?? MIN_DISTANCE_FLOOR);
  const maxDist = Math.max(minDist, controls.maxDistance ?? Infinity);
  _spherical.radius = THREE.MathUtils.clamp(_spherical.radius, minDist, maxDist);

  _offset.setFromSpherical(_spherical);
  camera.position.copy(controls.target).add(_offset);
  applyOrbitUpdate(controls, Boolean(options.prefersReducedMotion));

  return {
    azimuthDeg: Math.round(THREE.MathUtils.radToDeg(_spherical.theta)),
    elevationDeg: Math.round(90 - THREE.MathUtils.radToDeg(_spherical.phi)),
    distance: Number(_spherical.radius.toFixed(1)),
  };
}

/**
 * Pans camera.position and controls.target equally along the camera's screen-space right/up axes.
 */
export function stepOrbitPan(
  camera: OrbitCameraLike,
  controls: OrbitControlsLike,
  deltaRightUnits: number,
  deltaUpUnits: number,
  options: OrbitPanOptions = {}
): { target: [number, number, number] } {
  _forward.subVectors(controls.target, camera.position);
  const distance = Math.max(0.5, _forward.length());
  if (_forward.lengthSq() < 1e-8) {
    _forward.set(0, 0, -1);
  } else {
    _forward.normalize();
  }

  _right.crossVectors(_forward, camera.up);
  if (_right.lengthSq() < 1e-8) {
    _right.set(1, 0, 0);
  } else {
    _right.normalize();
  }

  _camUp.crossVectors(_right, _forward).normalize();

  const panScale =
    options.stepSize ??
    distance * (options.panDistanceFactor ?? DEFAULT_PAN_DISTANCE_FACTOR);

  _panDelta
    .set(0, 0, 0)
    .addScaledVector(_right, deltaRightUnits * panScale)
    .addScaledVector(_camUp, deltaUpUnits * panScale);

  camera.position.add(_panDelta);
  controls.target.add(_panDelta);
  applyOrbitUpdate(controls, Boolean(options.prefersReducedMotion));

  return {
    target: [
      Number(controls.target.x.toFixed(2)),
      Number(controls.target.y.toFixed(2)),
      Number(controls.target.z.toFixed(2)),
    ],
  };
}

/**
 * Dollies (zooms) the camera along the target-to-camera ray, clamped to [minDistance, maxDistance].
 */
export function stepOrbitDolly(
  camera: OrbitCameraLike,
  controls: OrbitControlsLike,
  scaleFactor: number,
  options: OrbitStepOptions = {}
): { distance: number } {
  _offset.subVectors(camera.position, controls.target);
  const currentDist = _offset.length();
  if (currentDist < 1e-6) {
    _offset.set(0, 0, 1);
  } else {
    _offset.divideScalar(currentDist);
  }

  const minDist = Math.max(MIN_DISTANCE_FLOOR, controls.minDistance ?? MIN_DISTANCE_FLOOR);
  const maxDist = Math.max(minDist, controls.maxDistance ?? Infinity);
  const nextDist = THREE.MathUtils.clamp(
    Math.max(minDist, currentDist) * scaleFactor,
    minDist,
    maxDist
  );

  camera.position.copy(controls.target).addScaledVector(_offset, nextDist);
  applyOrbitUpdate(controls, Boolean(options.prefersReducedMotion));

  return {
    distance: Number(nextDist.toFixed(1)),
  };
}

/**
 * Resets camera position and target immediately, respecting reduced-motion damping bypass.
 */
export function resetOrbitCamera(
  camera: OrbitCameraLike,
  controls: OrbitControlsLike,
  defaultPosition: [number, number, number],
  defaultTarget: [number, number, number],
  options: OrbitStepOptions = {}
): void {
  camera.position.set(defaultPosition[0], defaultPosition[1], defaultPosition[2]);
  controls.target.set(defaultTarget[0], defaultTarget[1], defaultTarget[2]);
  applyOrbitUpdate(controls, Boolean(options.prefersReducedMotion));
}

/**
 * Wraps an item index forward or backward through a list of length `count`.
 */
export function cycleSelectableIndex(
  currentIndex: number,
  count: number,
  direction: -1 | 1
): number {
  if (count <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= count) {
    return direction === 1 ? 0 : count - 1;
  }
  return (currentIndex + direction + count) % count;
}

function allowsCharacterShortcut(
  event: OrbitKeyboardEventLike,
  shortcutMode: KeyboardShortcutMode
): boolean {
  if (shortcutMode === 'off') return false;
  if (shortcutMode === 'alt-shift') {
    return Boolean(event.altKey && event.shiftKey);
  }
  return !event.altKey;
}

/**
 * Pure keyboard action resolver for focus-scoped 3D viewport navigation.
 * Guards editable inputs and interactive controls, and honors WCAG 2.2 SC 2.1.4 shortcut modes.
 */
export function resolveOrbitKeyboardAction(
  event: OrbitKeyboardEventLike,
  options: {
    enabled?: boolean;
    shortcutMode: KeyboardShortcutMode;
    hasItems?: boolean;
    activeElement?: EventTarget | null;
  }
): OrbitKeyboardAction | null {
  if (options.enabled === false) return null;
  if (event.defaultPrevented) return null;
  if (event.ctrlKey || event.metaKey) return null;

  if (
    isEditableTarget(event.target ?? null) ||
    isEditableTarget(options.activeElement ?? null)
  ) {
    return null;
  }

  if (isInteractiveControlTarget(event.target ?? null)) {
    return null;
  }

  const key = event.key;
  const shift = Boolean(event.shiftKey);

  // Non-character navigation keys (always available when viewport wrapper has focus)
  switch (key) {
    case 'ArrowLeft':
      return shift ? 'pan-left' : 'orbit-left';
    case 'ArrowRight':
      return shift ? 'pan-right' : 'orbit-right';
    case 'ArrowUp':
      return shift ? 'pan-up' : 'orbit-up';
    case 'ArrowDown':
      return shift ? 'pan-down' : 'orbit-down';
    case 'PageUp':
      return 'zoom-in';
    case 'PageDown':
      return 'zoom-out';
    case 'Home':
      return 'reset';
    case 'Enter':
    case ' ':
    case 'Spacebar':
      return options.hasItems ? 'select-item' : null;
  }

  // Printable character keys respect WCAG 2.2 SC 2.1.4 shortcutMode
  if (!allowsCharacterShortcut(event, options.shortcutMode)) {
    return null;
  }

  switch (key) {
    case '+':
    case '=':
      return 'zoom-in';
    case '-':
    case '_':
      return 'zoom-out';
    case '0':
      return 'reset';
    case '[':
      return options.hasItems ? 'prev-item' : null;
    case ']':
      return options.hasItems ? 'next-item' : null;
    default:
      return null;
  }
}

export function useOrbitCameraKeyboard({
  getCamera,
  getControls,
  requestRender,
  enabled = true,
  orbitStepRad = DEFAULT_ORBIT_STEP_RAD,
  zoomFactor = DEFAULT_ZOOM_FACTOR,
  panDistanceFactor = DEFAULT_PAN_DISTANCE_FACTOR,
  defaultPosition = [4.1, 2.65, 4.55],
  defaultTarget = [0, 0.68, 0],
  onBeforeCameraStep,
  onResetView,
  items = [],
  activeItemId = null,
  itemNoun = 'item',
  onSelectItem,
  announceDebounceMs = DEFAULT_ANNOUNCE_DEBOUNCE_MS,
}: UseOrbitCameraKeyboardOptions): UseOrbitCameraKeyboardResult {
  const { mode: shortcutMode } = useKeyboardShortcuts();
  const prefersReducedMotion = usePrefersReducedMotion();

  const [statusMessage, setStatusMessage] = useState('');
  const [focusedItemId, setFocusedItemId] = useState<string | null>(activeItemId);

  const announceTimerRef = useRef<number | null>(null);
  const getCameraRef = useRef(getCamera);
  const getControlsRef = useRef(getControls);
  const requestRenderRef = useRef(requestRender);
  const onBeforeCameraStepRef = useRef(onBeforeCameraStep);
  const onResetViewRef = useRef(onResetView);
  const onSelectItemRef = useRef(onSelectItem);
  const itemsRef = useRef(items);
  const prefersReducedMotionRef = useRef(prefersReducedMotion);

  getCameraRef.current = getCamera;
  getControlsRef.current = getControls;
  requestRenderRef.current = requestRender;
  onBeforeCameraStepRef.current = onBeforeCameraStep;
  onResetViewRef.current = onResetView;
  onSelectItemRef.current = onSelectItem;
  itemsRef.current = items;
  prefersReducedMotionRef.current = prefersReducedMotion;

  useEffect(() => {
    if (activeItemId !== null && activeItemId !== undefined) {
      setFocusedItemId(activeItemId);
    }
  }, [activeItemId]);

  useEffect(() => {
    return () => {
      if (announceTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(announceTimerRef.current);
      }
    };
  }, []);

  const announce = useCallback(
    (message: string) => {
      if (typeof window === 'undefined') {
        setStatusMessage(message);
        return;
      }
      if (announceTimerRef.current !== null) {
        window.clearTimeout(announceTimerRef.current);
      }
      announceTimerRef.current = window.setTimeout(() => {
        announceTimerRef.current = null;
        setStatusMessage(message);
      }, announceDebounceMs);
    },
    [announceDebounceMs]
  );

  const activeItemIndex = useMemo(() => {
    if (items.length === 0) return -1;
    if (focusedItemId) {
      const idx = items.findIndex((item) => item.id === focusedItemId);
      if (idx >= 0) return idx;
    }
    return 0;
  }, [items, focusedItemId]);

  const activeItem =
    activeItemIndex >= 0 && activeItemIndex < items.length
      ? items[activeItemIndex]
      : null;

  const activeItemIndexRef = useRef(activeItemIndex);
  activeItemIndexRef.current = activeItemIndex;

  const runOrbit = useCallback(
    (deltaAzimuth: number, deltaPolar: number, label: string) => {
      const camera = getCameraRef.current();
      const controls = getControlsRef.current();
      if (!camera || !controls) return;
      onBeforeCameraStepRef.current?.();
      const pose = stepOrbitSpherical(camera, controls, deltaAzimuth, deltaPolar, {
        prefersReducedMotion: prefersReducedMotionRef.current,
      });
      requestRenderRef.current();
      announce(
        `${label}. Azimuth ${pose.azimuthDeg} degrees, elevation ${pose.elevationDeg} degrees, distance ${pose.distance}.`
      );
    },
    [announce]
  );

  const runPan = useCallback(
    (deltaRight: number, deltaUp: number, label: string) => {
      const camera = getCameraRef.current();
      const controls = getControlsRef.current();
      if (!camera || !controls) return;
      onBeforeCameraStepRef.current?.();
      const result = stepOrbitPan(camera, controls, deltaRight, deltaUp, {
        panDistanceFactor,
        prefersReducedMotion: prefersReducedMotionRef.current,
      });
      requestRenderRef.current();
      announce(
        `${label}. Target ${result.target[0]}, ${result.target[1]}, ${result.target[2]}.`
      );
    },
    [announce, panDistanceFactor]
  );

  const runDolly = useCallback(
    (factor: number, label: string) => {
      const camera = getCameraRef.current();
      const controls = getControlsRef.current();
      if (!camera || !controls) return;
      onBeforeCameraStepRef.current?.();
      const result = stepOrbitDolly(camera, controls, factor, {
        prefersReducedMotion: prefersReducedMotionRef.current,
      });
      requestRenderRef.current();
      announce(`${label}. Distance ${result.distance}.`);
    },
    [announce]
  );

  const resetView = useCallback(() => {
    const reduced = prefersReducedMotionRef.current;
    if (onResetViewRef.current) {
      onResetViewRef.current({ prefersReducedMotion: reduced });
    } else {
      const camera = getCameraRef.current();
      const controls = getControlsRef.current();
      if (!camera || !controls) return;
      onBeforeCameraStepRef.current?.();
      resetOrbitCamera(camera, controls, defaultPosition, defaultTarget, {
        prefersReducedMotion: reduced,
      });
      requestRenderRef.current();
    }
    announce('Camera view reset.');
  }, [announce, defaultPosition, defaultTarget]);

  const stepItem = useCallback(
    (direction: -1 | 1, opts?: { select?: boolean }) => {
      const list = itemsRef.current;
      if (list.length === 0) return;
      const nextIndex = cycleSelectableIndex(
        activeItemIndexRef.current,
        list.length,
        direction
      );
      const nextItem = list[nextIndex];
      if (!nextItem) return;
      setFocusedItemId(nextItem.id);
      if (opts?.select) {
        onSelectItemRef.current?.(nextItem);
        announce(
          `Selected ${itemNoun} ${nextIndex + 1} of ${list.length}: ${nextItem.label}.`
        );
      } else {
        announce(
          `${itemNoun.charAt(0).toUpperCase() + itemNoun.slice(1)} ${nextIndex + 1} of ${list.length}: ${nextItem.label}. Press Enter to select.`
        );
      }
    },
    [announce, itemNoun]
  );

  const selectCurrentItem = useCallback(() => {
    const list = itemsRef.current;
    if (list.length === 0) return;
    const idx =
      activeItemIndexRef.current >= 0 && activeItemIndexRef.current < list.length
        ? activeItemIndexRef.current
        : 0;
    const item = list[idx];
    if (!item) return;
    setFocusedItemId(item.id);
    onSelectItemRef.current?.(item);
    announce(`Selected ${itemNoun}: ${item.label}.`);
  }, [announce, itemNoun]);

  const actions = useMemo<OrbitCameraActions>(
    () => ({
      orbitLeft: () => runOrbit(orbitStepRad, 0, 'Orbited left'),
      orbitRight: () => runOrbit(-orbitStepRad, 0, 'Orbited right'),
      orbitUp: () => runOrbit(0, -orbitStepRad, 'Orbited up'),
      orbitDown: () => runOrbit(0, orbitStepRad, 'Orbited down'),
      panLeft: () => runPan(-1, 0, 'Panned left'),
      panRight: () => runPan(1, 0, 'Panned right'),
      panUp: () => runPan(0, 1, 'Panned up'),
      panDown: () => runPan(0, -1, 'Panned down'),
      zoomIn: () => runDolly(zoomFactor, 'Zoomed in'),
      zoomOut: () => runDolly(1 / zoomFactor, 'Zoomed out'),
      resetView,
      prevItem: (opts) => stepItem(-1, opts),
      nextItem: (opts) => stepItem(1, opts),
      selectCurrentItem,
    }),
    [
      orbitStepRad,
      resetView,
      runDolly,
      runOrbit,
      runPan,
      selectCurrentItem,
      stepItem,
      zoomFactor,
    ]
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      const action = resolveOrbitKeyboardAction(event, {
        enabled,
        shortcutMode,
        hasItems: itemsRef.current.length > 0,
        activeElement:
          typeof document !== 'undefined' ? document.activeElement : null,
      });
      if (!action) return;

      event.preventDefault();
      event.stopPropagation();

      switch (action) {
        case 'orbit-left':
          actions.orbitLeft();
          break;
        case 'orbit-right':
          actions.orbitRight();
          break;
        case 'orbit-up':
          actions.orbitUp();
          break;
        case 'orbit-down':
          actions.orbitDown();
          break;
        case 'pan-left':
          actions.panLeft();
          break;
        case 'pan-right':
          actions.panRight();
          break;
        case 'pan-up':
          actions.panUp();
          break;
        case 'pan-down':
          actions.panDown();
          break;
        case 'zoom-in':
          actions.zoomIn();
          break;
        case 'zoom-out':
          actions.zoomOut();
          break;
        case 'reset':
          actions.resetView();
          break;
        case 'prev-item':
          actions.prevItem();
          break;
        case 'next-item':
          actions.nextItem();
          break;
        case 'select-item':
          actions.selectCurrentItem();
          break;
      }
    },
    [actions, enabled, shortcutMode]
  );

  return {
    onKeyDown,
    actions,
    statusMessage,
    activeItem,
    activeItemIndex,
    shortcutMode,
    prefersReducedMotion,
  };
}
