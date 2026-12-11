import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as THREE from 'three';
import { ViewportCameraControls } from '../components/a11y/ViewportCameraControls';
import {
  applyOrbitUpdate,
  cycleSelectableIndex,
  resetOrbitCamera,
  resolveOrbitKeyboardAction,
  stepOrbitDolly,
  stepOrbitPan,
  stepOrbitSpherical,
  type OrbitCameraActions,
  type OrbitCameraLike,
  type OrbitControlsLike,
} from './useOrbitCameraKeyboard';

function createMockCameraRig(options?: {
  position?: [number, number, number];
  target?: [number, number, number];
  minPolarAngle?: number;
  maxPolarAngle?: number;
  minDistance?: number;
  maxDistance?: number;
  enableDamping?: boolean;
}) {
  const camera: OrbitCameraLike = {
    position: new THREE.Vector3(...(options?.position ?? [0, 2, 6])),
    quaternion: new THREE.Quaternion(),
    up: new THREE.Vector3(0, 1, 0),
  };

  const dampingObservedDuringUpdate: boolean[] = [];
  const controls: OrbitControlsLike = {
    target: new THREE.Vector3(...(options?.target ?? [0, 0, 0])),
    minPolarAngle: options?.minPolarAngle ?? 0.05,
    maxPolarAngle: options?.maxPolarAngle ?? Math.PI * 0.49,
    minDistance: options?.minDistance ?? 1.4,
    maxDistance: options?.maxDistance ?? 16,
    enableDamping: options?.enableDamping ?? true,
    update() {
      dampingObservedDuringUpdate.push(Boolean(controls.enableDamping));
    },
  };

  return { camera, controls, dampingObservedDuringUpdate };
}

test('stepOrbitSpherical orbits azimuth and clamps polar angle within [minPolarAngle, maxPolarAngle]', () => {
  const { camera, controls } = createMockCameraRig({
    position: [0, 2, 6],
    target: [0, 0, 0],
    minPolarAngle: 0.2,
    maxPolarAngle: Math.PI * 0.49,
  });

  const initialOffset = camera.position.clone().sub(controls.target);
  const initialSpherical = new THREE.Spherical().setFromVector3(initialOffset);

  // Step azimuth left
  stepOrbitSpherical(camera, controls, THREE.MathUtils.degToRad(15), 0);
  const afterAzimuth = new THREE.Spherical().setFromVector3(
    camera.position.clone().sub(controls.target)
  );
  assert.ok(
    Math.abs(afterAzimuth.theta - (initialSpherical.theta + THREE.MathUtils.degToRad(15))) < 1e-4,
    'azimuth should increment by deltaAzimuthRad'
  );
  assert.ok(
    Math.abs(afterAzimuth.radius - initialSpherical.radius) < 1e-4,
    'radius should remain constant during pure azimuth orbit'
  );

  // Attempt to push polar angle far past maxPolarAngle
  stepOrbitSpherical(camera, controls, 0, Math.PI);
  const clampedMax = new THREE.Spherical().setFromVector3(
    camera.position.clone().sub(controls.target)
  );
  assert.ok(
    clampedMax.phi <= controls.maxPolarAngle + 1e-6,
    `polar angle (${clampedMax.phi}) must not exceed maxPolarAngle (${controls.maxPolarAngle})`
  );

  // Attempt to push polar angle far below minPolarAngle
  stepOrbitSpherical(camera, controls, 0, -Math.PI);
  const clampedMin = new THREE.Spherical().setFromVector3(
    camera.position.clone().sub(controls.target)
  );
  assert.ok(
    clampedMin.phi >= controls.minPolarAngle - 1e-6,
    `polar angle (${clampedMin.phi}) must not go below minPolarAngle (${controls.minPolarAngle})`
  );
});

test('stepOrbitDolly clamps camera distance strictly within [minDistance, maxDistance]', () => {
  const { camera, controls } = createMockCameraRig({
    position: [0, 0, 5],
    target: [0, 0, 0],
    minDistance: 1.5,
    maxDistance: 12,
  });

  // Zoom in repeatedly past minDistance
  for (let i = 0; i < 20; i++) {
    stepOrbitDolly(camera, controls, 0.75);
  }
  const minDist = camera.position.distanceTo(controls.target);
  assert.ok(
    Math.abs(minDist - 1.5) < 1e-4,
    `expected distance clamped to minDistance 1.5, got ${minDist}`
  );

  // Zoom out repeatedly past maxDistance
  for (let i = 0; i < 30; i++) {
    stepOrbitDolly(camera, controls, 1.4);
  }
  const maxDist = camera.position.distanceTo(controls.target);
  assert.ok(
    Math.abs(maxDist - 12) < 1e-4,
    `expected distance clamped to maxDistance 12, got ${maxDist}`
  );
});

test('stepOrbitPan translates camera and target equally along screen-space right/up axes', () => {
  const { camera, controls } = createMockCameraRig({
    position: [0, 0, 10],
    target: [0, 0, 0],
  });

  const initialOffset = camera.position.clone().sub(controls.target);

  // Pan right by 1 step of size 2
  stepOrbitPan(camera, controls, 1, 0, { stepSize: 2 });
  assert.ok(Math.abs(controls.target.x - 2) < 1e-4, 'target should move +2 along screen right (+X)');
  assert.ok(Math.abs(camera.position.x - 2) < 1e-4, 'camera should move +2 along screen right (+X)');

  // Pan up by 1 step of size 1.5
  stepOrbitPan(camera, controls, 0, 1, { stepSize: 1.5 });
  assert.ok(Math.abs(controls.target.y - 1.5) < 1e-4, 'target should move +1.5 along screen up (+Y)');
  assert.ok(Math.abs(camera.position.y - 1.5) < 1e-4, 'camera should move +1.5 along screen up (+Y)');

  // Relative offset between camera and target must be preserved
  const finalOffset = camera.position.clone().sub(controls.target);
  assert.ok(
    finalOffset.distanceTo(initialOffset) < 1e-4,
    'panning must preserve camera-to-target vector'
  );
});

test('resetOrbitCamera restores default position and target cleanly', () => {
  const { camera, controls } = createMockCameraRig({
    position: [9, 7, -4],
    target: [2, 3, -1],
  });

  resetOrbitCamera(camera, controls, [4.1, 2.65, 4.55], [0, 0.68, 0], {
    prefersReducedMotion: true,
  });

  assert.ok(camera.position.distanceTo(new THREE.Vector3(4.1, 2.65, 4.55)) < 1e-5);
  assert.ok(controls.target.distanceTo(new THREE.Vector3(0, 0.68, 0)) < 1e-5);
});

test('reduced motion bypasses OrbitControls damping during stepped updates and restores enableDamping afterward', () => {
  const { camera, controls, dampingObservedDuringUpdate } = createMockCameraRig({
    enableDamping: true,
  });

  // Normal motion keeps damping enabled during update
  stepOrbitSpherical(camera, controls, 0.1, 0, { prefersReducedMotion: false });
  assert.equal(dampingObservedDuringUpdate[0], true);
  assert.equal(controls.enableDamping, true);

  // Reduced motion snaps without damping during update, then restores enableDamping
  stepOrbitSpherical(camera, controls, 0.1, 0, { prefersReducedMotion: true });
  stepOrbitPan(camera, controls, 1, 0, { prefersReducedMotion: true });
  stepOrbitDolly(camera, controls, 0.9, { prefersReducedMotion: true });
  applyOrbitUpdate(controls, true);

  assert.deepEqual(dampingObservedDuringUpdate.slice(1), [false, false, false, false]);
  assert.equal(
    controls.enableDamping,
    true,
    'enableDamping must be restored after reduced-motion snap'
  );
});

test('resolveOrbitKeyboardAction suppresses editable inputs, interactive controls, and browser modifier chords', () => {
  const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;
  const textareaTarget = { tagName: 'TEXTAREA' } as unknown as EventTarget;
  const editableDiv = {
    tagName: 'DIV',
    isContentEditable: true,
    getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null),
  } as unknown as EventTarget;
  const buttonTarget = {
    tagName: 'BUTTON',
    getAttribute: () => null,
    closest: () => null,
  } as unknown as EventTarget;
  const sliderTarget = {
    tagName: 'DIV',
    getAttribute: (name: string) => (name === 'role' ? 'slider' : null),
    closest: () => null,
  } as unknown as EventTarget;

  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'ArrowLeft', target: inputTarget },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: '+', target: textareaTarget },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'ArrowUp', target: editableDiv },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'ArrowRight' },
      { shortcutMode: 'single-key', hasItems: true, activeElement: editableDiv }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'Enter', target: buttonTarget },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'ArrowLeft', target: sliderTarget },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: '+', ctrlKey: true },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: '0', metaKey: true },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'ArrowLeft', defaultPrevented: true },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'ArrowLeft' },
      { enabled: false, shortcutMode: 'single-key', hasItems: true }
    ),
    null
  );
});

test('resolveOrbitKeyboardAction maps orbit, pan, zoom, reset, and item keys while honoring WCAG 2.1.4 shortcut modes', () => {
  // Arrows & Shift+Arrows
  assert.equal(
    resolveOrbitKeyboardAction({ key: 'ArrowLeft' }, { shortcutMode: 'off' }),
    'orbit-left'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: 'ArrowRight' }, { shortcutMode: 'off' }),
    'orbit-right'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: 'ArrowUp' }, { shortcutMode: 'off' }),
    'orbit-up'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: 'ArrowDown' }, { shortcutMode: 'off' }),
    'orbit-down'
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'ArrowLeft', shiftKey: true },
      { shortcutMode: 'off' }
    ),
    'pan-left'
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'ArrowUp', shiftKey: true },
      { shortcutMode: 'off' }
    ),
    'pan-up'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: 'PageUp' }, { shortcutMode: 'off' }),
    'zoom-in'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: 'PageDown' }, { shortcutMode: 'off' }),
    'zoom-out'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: 'Home' }, { shortcutMode: 'off' }),
    'reset'
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'Enter' },
      { shortcutMode: 'off', hasItems: true }
    ),
    'select-item'
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: ' ' },
      { shortcutMode: 'off', hasItems: true }
    ),
    'select-item'
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: 'Enter' },
      { shortcutMode: 'single-key', hasItems: false }
    ),
    null
  );

  // Printable character keys in single-key mode
  assert.equal(
    resolveOrbitKeyboardAction({ key: '+' }, { shortcutMode: 'single-key' }),
    'zoom-in'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: '=' }, { shortcutMode: 'single-key' }),
    'zoom-in'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: '-' }, { shortcutMode: 'single-key' }),
    'zoom-out'
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: '0' }, { shortcutMode: 'single-key' }),
    'reset'
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: '[' },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    'prev-item'
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: ']' },
      { shortcutMode: 'single-key', hasItems: true }
    ),
    'next-item'
  );

  // Printable character keys suppressed in 'off' mode
  assert.equal(
    resolveOrbitKeyboardAction({ key: '+' }, { shortcutMode: 'off' }),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction({ key: '0' }, { shortcutMode: 'off' }),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: '[' },
      { shortcutMode: 'off', hasItems: true }
    ),
    null
  );

  // Printable character keys require Alt+Shift in 'alt-shift' mode
  assert.equal(
    resolveOrbitKeyboardAction({ key: '+' }, { shortcutMode: 'alt-shift' }),
    null
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: '+', altKey: true, shiftKey: true },
      { shortcutMode: 'alt-shift' }
    ),
    'zoom-in'
  );
  assert.equal(
    resolveOrbitKeyboardAction(
      { key: ']', altKey: true, shiftKey: true },
      { shortcutMode: 'alt-shift', hasItems: true }
    ),
    'next-item'
  );
});

test('cycleSelectableIndex wraps cleanly in both directions and handles empty lists', () => {
  assert.equal(cycleSelectableIndex(0, 0, 1), -1);
  assert.equal(cycleSelectableIndex(-1, 3, 1), 0);
  assert.equal(cycleSelectableIndex(-1, 3, -1), 2);
  assert.equal(cycleSelectableIndex(0, 3, 1), 1);
  assert.equal(cycleSelectableIndex(2, 3, 1), 0);
  assert.equal(cycleSelectableIndex(0, 3, -1), 2);
  assert.equal(cycleSelectableIndex(2, 3, -1), 1);
});

test('ViewportCameraControls renders 44x44px hit targets, collapsible toggle, polite live region, and zero bare outline-none', () => {
  const noopActions: OrbitCameraActions = {
    orbitLeft: () => {},
    orbitRight: () => {},
    orbitUp: () => {},
    orbitDown: () => {},
    panLeft: () => {},
    panRight: () => {},
    panUp: () => {},
    panDown: () => {},
    zoomIn: () => {},
    zoomOut: () => {},
    resetView: () => {},
    prevItem: () => {},
    nextItem: () => {},
    selectCurrentItem: () => {},
  };

  const html = renderToStaticMarkup(
    React.createElement(ViewportCameraControls, {
      viewportLabel: '3D Sculpt Studio',
      actions: noopActions,
      statusMessage: 'Orbited left. Azimuth 15 degrees.',
      helpId: 'studio-camera-help',
      items: [
        { id: 'part-1', label: 'Torso' },
        { id: 'part-2', label: 'Head' },
      ],
      activeItem: { id: 'part-1', label: 'Torso' },
      itemNoun: 'part',
      isDark: true,
    })
  );

  assert.match(html, /data-testid="viewport-camera-controls"/);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /aria-controls="/);
  assert.match(html, /id="studio-camera-help"/);
  assert.match(html, /role="status"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /Orbited left\. Azimuth 15 degrees\./);
  assert.match(html, /aria-label="Orbit left"/);
  assert.match(html, /aria-label="Zoom in"/);
  assert.match(html, /aria-label="Reset camera view"/);
  assert.match(html, /aria-label="Previous part"/);
  assert.match(html, /aria-label="Next part"/);
  assert.doesNotMatch(
    html,
    /(?:^|[\s'"`])(?:focus:|focus-visible:)?outline-none(?:$|[\s'"`])/,
    'ViewportCameraControls must never use bare outline-none'
  );

  const buttons = [...html.matchAll(/<button\b[^>]*>/g)];
  assert.ok(buttons.length >= 12, `expected at least 12 buttons, found ${buttons.length}`);
  for (const [idx, match] of buttons.entries()) {
    assert.match(
      match[0],
      /min-w-\[44px\]/,
      `button #${idx + 1} must enforce min-w-[44px]`
    );
    assert.match(
      match[0],
      /min-h-\[44px\]/,
      `button #${idx + 1} must enforce min-h-[44px]`
    );
  }
});
