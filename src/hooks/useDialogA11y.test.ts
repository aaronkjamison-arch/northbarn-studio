import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AiXRayDrawer } from '../components/AiXRayDrawer';
import { CloudGpuDrawer } from '../components/CloudGpuDrawer';
import '../components/ui/a11yPrimitives.test';
import {
  getFocusableElements,
  handleDialogKeyDown,
  type DialogContainerLike,
  type FocusableElementLike,
} from './useDialogA11y';

function makeFocusable(
  id: string,
  opts: {
    hidden?: boolean;
    ariaHidden?: boolean;
    hiddenAncestor?: boolean;
  } = {}
): FocusableElementLike & { id: string; focusedCount: number } {
  const el = {
    id,
    focusedCount: 0,
    focus() {
      el.focusedCount += 1;
    },
    hasAttribute(name: string) {
      return name === 'hidden' && Boolean(opts.hidden);
    },
    getAttribute(name: string) {
      if (name === 'aria-hidden' && opts.ariaHidden) return 'true';
      return null;
    },
    closest() {
      return opts.hiddenAncestor ? {} : null;
    },
  };
  return el;
}

function makeContainer(
  elements: FocusableElementLike[]
): DialogContainerLike & { focusedCount: number } {
  const container = {
    focusedCount: 0,
    focus() {
      container.focusedCount += 1;
    },
    contains(node: unknown) {
      return node === container || elements.includes(node as FocusableElementLike);
    },
    querySelectorAll() {
      return elements;
    },
  };
  return container;
}

function walkTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsxFiles(full));
    } else if (full.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

test('getFocusableElements excludes hidden and aria-hidden elements', () => {
  const visible1 = makeFocusable('btn-1');
  const hiddenEl = makeFocusable('btn-hidden', { hidden: true });
  const ariaHiddenEl = makeFocusable('btn-aria-hidden', { ariaHidden: true });
  const hiddenAncestorEl = makeFocusable('btn-ancestor', { hiddenAncestor: true });
  const visible2 = makeFocusable('btn-2');

  const container = makeContainer([
    visible1,
    hiddenEl,
    ariaHiddenEl,
    hiddenAncestorEl,
    visible2,
  ]);

  const result = getFocusableElements(container);
  assert.deepEqual(result, [visible1, visible2]);
});

test('handleDialogKeyDown dismisses on Escape when canClose is true and ignores when false or not topmost', () => {
  const btn = makeFocusable('close');
  const container = makeContainer([btn]);

  let closed = 0;
  let prevented = false;
  let stopped = false;

  const handled = handleDialogKeyDown(
    {
      key: 'Escape',
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
    },
    {
      container,
      activeElement: btn,
      onClose: () => {
        closed += 1;
      },
    }
  );

  assert.equal(handled, true);
  assert.equal(closed, 1);
  assert.equal(prevented, true);
  assert.equal(stopped, true);

  const blocked = handleDialogKeyDown(
    {
      key: 'Escape',
      preventDefault() {
        assert.fail('should not preventDefault when canClose is false');
      },
    },
    {
      container,
      activeElement: btn,
      canClose: false,
      onClose: () => {
        closed += 1;
      },
    }
  );
  assert.equal(blocked, false);
  assert.equal(closed, 1);

  const nonTopmost = handleDialogKeyDown(
    {
      key: 'Escape',
      preventDefault() {
        assert.fail('should not preventDefault when not topmost');
      },
    },
    {
      container,
      activeElement: btn,
      isTopmost: false,
      onClose: () => {
        closed += 1;
      },
    }
  );
  assert.equal(nonTopmost, false);
  assert.equal(closed, 1);
});

test('handleDialogKeyDown traps Tab and Shift+Tab within dialog focusables', () => {
  const first = makeFocusable('first');
  const middle = makeFocusable('middle');
  const last = makeFocusable('last');
  const container = makeContainer([first, middle, last]);

  // Tab on last wraps to first
  let prevented = false;
  const wrappedForward = handleDialogKeyDown(
    {
      key: 'Tab',
      shiftKey: false,
      preventDefault() {
        prevented = true;
      },
    },
    { container, activeElement: last, onClose: () => {} }
  );
  assert.equal(wrappedForward, true);
  assert.equal(prevented, true);
  assert.equal(first.focusedCount, 1);

  // Shift+Tab on first wraps to last
  prevented = false;
  const wrappedBackward = handleDialogKeyDown(
    {
      key: 'Tab',
      shiftKey: true,
      preventDefault() {
        prevented = true;
      },
    },
    { container, activeElement: first, onClose: () => {} }
  );
  assert.equal(wrappedBackward, true);
  assert.equal(prevented, true);
  assert.equal(last.focusedCount, 1);

  // Tab on middle lets browser move focus naturally
  const naturalTab = handleDialogKeyDown(
    {
      key: 'Tab',
      shiftKey: false,
      preventDefault() {
        assert.fail('should not preventDefault on middle element');
      },
    },
    { container, activeElement: middle, onClose: () => {} }
  );
  assert.equal(naturalTab, false);

  // Empty container focuses the container itself
  const emptyContainer = makeContainer([]);
  let emptyPrevented = false;
  const trappedEmpty = handleDialogKeyDown(
    {
      key: 'Tab',
      preventDefault() {
        emptyPrevented = true;
      },
    },
    { container: emptyContainer, activeElement: null, onClose: () => {} }
  );
  assert.equal(trappedEmpty, true);
  assert.equal(emptyPrevented, true);
  assert.equal(emptyContainer.focusedCount, 1);
});

test('all *Modal.tsx components enforce unconditional dialog semantics and *Drawer.tsx components enforce !docked conditional dialog semantics', () => {
  const componentsDir = path.resolve(process.cwd(), 'src/components');
  const allFiles = walkTsxFiles(componentsDir);
  const modalFiles = allFiles.filter((file) => /Modal\.tsx$/.test(file));
  const drawerFiles = allFiles.filter((file) => /Drawer\.tsx$/.test(file));

  assert.ok(modalFiles.length >= 5, 'expected at least 5 *Modal.tsx files');
  assert.ok(drawerFiles.length >= 2, 'expected at least 2 *Drawer.tsx files');

  for (const file of modalFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    assert.match(source, /role="dialog"/, `${rel} must unconditionally expose role="dialog"`);
    assert.match(source, /aria-modal="true"/, `${rel} must unconditionally expose aria-modal="true"`);
    assert.match(
      source,
      /aria-label(?:ledby)?=/,
      `${rel} must expose aria-labelledby or aria-label`
    );
    assert.match(
      source,
      /useDialogA11y\(/,
      `${rel} must use useDialogA11y for Escape & focus management`
    );
  }

  for (const file of drawerFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    assert.match(
      source,
      /useDialogA11y\(\{\s*open:\s*open\s*&&\s*!docked\b/,
      `${rel} must only enable useDialogA11y when open && !docked`
    );
    assert.match(
      source,
      /role=\{docked\s*\?\s*undefined\s*:\s*'dialog'\}/,
      `${rel} must only expose role="dialog" when !docked`
    );
    assert.match(
      source,
      /aria-modal=\{docked\s*\?\s*undefined\s*:\s*'true'\}/,
      `${rel} must only expose aria-modal="true" when !docked`
    );
    assert.match(
      source,
      /tabIndex=\{docked\s*\?\s*undefined\s*:\s*-1\}/,
      `${rel} must only set tabIndex={-1} when !docked`
    );
    assert.match(
      source,
      /aria-labelledby=/,
      `${rel} must expose aria-labelledby in both docked and overlay modes`
    );
  }
});

test('AiXRayDrawer and CloudGpuDrawer omit dialog semantics when docked and expose them when overlay', () => {
  const xrayBaseProps = {
    open: true,
    onClose: () => {},
    isDarkTheme: true,
    paired: false,
    onTogglePaired: () => {},
    driving: false,
    activeStepLabel: null,
    onStopDriving: () => {},
    onRunDirectorPrompt: () => {},
    onRunMissionPreset: () => {},
    onTestCheaterCatch: () => {},
    guardHistory: [],
    turns: [],
    onClearTurns: () => {},
    contextBreakdown: {
      maxWindowTokens: 128000,
      totalTokens: 1000,
      cachedTokens: 0,
      utilizationPct: 1,
      estimatedCostUsd: 0,
      buckets: [],
    },
    toolStats: [],
    groundTruthSummary: null,
  };

  const xrayOverlayHtml = renderToStaticMarkup(
    React.createElement(AiXRayDrawer, { ...xrayBaseProps, docked: false })
  );
  const xrayOverlayTag = xrayOverlayHtml.match(/<aside\b[^>]*>/)?.[0] ?? '';
  assert.match(xrayOverlayTag, /\brole="dialog"/, 'overlay AiXRayDrawer must have role="dialog"');
  assert.match(xrayOverlayTag, /\baria-modal="true"/, 'overlay AiXRayDrawer must have aria-modal="true"');
  assert.match(xrayOverlayTag, /\baria-labelledby="ai-xray-drawer-title"/, 'overlay AiXRayDrawer must keep aria-labelledby');
  assert.match(xrayOverlayTag, /\btabindex="-1"/i, 'overlay AiXRayDrawer must have tabIndex=-1');

  const xrayDockedHtml = renderToStaticMarkup(
    React.createElement(AiXRayDrawer, { ...xrayBaseProps, docked: true })
  );
  const xrayDockedTag = xrayDockedHtml.match(/<aside\b[^>]*>/)?.[0] ?? '';
  assert.doesNotMatch(xrayDockedTag, /\brole="dialog"/, 'docked AiXRayDrawer must omit role="dialog"');
  assert.doesNotMatch(xrayDockedTag, /\baria-modal=/, 'docked AiXRayDrawer must omit aria-modal');
  assert.doesNotMatch(xrayDockedTag, /\btabindex=/i, 'docked AiXRayDrawer must omit tabIndex=-1');
  assert.match(xrayDockedTag, /\baria-labelledby="ai-xray-drawer-title"/, 'docked AiXRayDrawer must keep aria-labelledby');

  const cloudBaseProps = {
    open: true,
    onClose: () => {},
    isDarkTheme: true,
    workspace: 'world' as const,
    defaultPromptSeed: 'test prompt',
    defaultSlug: 'test-slug',
    onCaptureViewportPng: () => ({
      ok: false as const,
      reason: 'canvas_not_ready' as const,
      message: '3D canvas is still initializing—try again in a moment.',
    }),
    onMountForgedGlb: async () => {},
  };

  const cloudOverlayHtml = renderToStaticMarkup(
    React.createElement(CloudGpuDrawer, { ...cloudBaseProps, docked: false })
  );
  const cloudOverlayTag = cloudOverlayHtml.match(/<aside\b[^>]*>/)?.[0] ?? '';
  assert.match(cloudOverlayTag, /\brole="dialog"/, 'overlay CloudGpuDrawer must have role="dialog"');
  assert.match(cloudOverlayTag, /\baria-modal="true"/, 'overlay CloudGpuDrawer must have aria-modal="true"');
  assert.match(cloudOverlayTag, /\baria-labelledby="cloud-gpu-drawer-title"/, 'overlay CloudGpuDrawer must keep aria-labelledby');
  assert.match(cloudOverlayTag, /\btabindex="-1"/i, 'overlay CloudGpuDrawer must have tabIndex=-1');

  const cloudDockedHtml = renderToStaticMarkup(
    React.createElement(CloudGpuDrawer, { ...cloudBaseProps, docked: true })
  );
  const cloudDockedTag = cloudDockedHtml.match(/<aside\b[^>]*>/)?.[0] ?? '';
  assert.doesNotMatch(cloudDockedTag, /\brole="dialog"/, 'docked CloudGpuDrawer must omit role="dialog"');
  assert.doesNotMatch(cloudDockedTag, /\baria-modal=/, 'docked CloudGpuDrawer must omit aria-modal');
  assert.doesNotMatch(cloudDockedTag, /\btabindex=/i, 'docked CloudGpuDrawer must omit tabIndex=-1');
  assert.match(cloudDockedTag, /\baria-labelledby="cloud-gpu-drawer-title"/, 'docked CloudGpuDrawer must keep aria-labelledby');
});

test('interactive controls have no bare outline-none, file inputs and canvases are labeled, and WorldExportModal has no clickable divs', () => {
  const rootFiles = [
    path.resolve(process.cwd(), 'src/App.tsx'),
    ...walkTsxFiles(path.resolve(process.cwd(), 'src/components')),
  ];

  for (const file of rootFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);

    assert.doesNotMatch(
      source,
      /(?:^|[\s'"`])(?:focus:|focus-visible:)?outline-none(?:$|[\s'"`])/,
      `${rel} must not use bare outline-none`
    );

    for (const match of source.matchAll(/<input\b[^>]*type="file"[^>]*>/gs)) {
      assert.match(
        match[0],
        /aria-label(?:ledby)?=/,
        `${rel} has unlabeled file input: ${match[0].replace(/\s+/g, ' ')}`
      );
    }

    for (const match of source.matchAll(/<canvas\b[^>]*>/gs)) {
      assert.match(
        match[0],
        /role="img"/,
        `${rel} has canvas without role="img"`
      );
      assert.match(
        match[0],
        /aria-label(?:ledby)?=/,
        `${rel} has canvas without aria-label`
      );
    }
  }

  const worldExportSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WorldExportModal.tsx'),
    'utf8'
  );
  assert.doesNotMatch(
    worldExportSource,
    /<div\b[^>]*onClick=/gs,
    'WorldExportModal.tsx must not have clickable <div> elements'
  );

  const filmDirectorSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/FilmDirectorPanel.tsx'),
    'utf8'
  );
  assert.match(
    filmDirectorSource,
    /aria-pressed=\{project\.vocalGuideAudio\}[\s\S]*?aria-label=/,
    'FilmDirectorPanel audio toggle button must have an accessible aria-label'
  );
});

test('repo-wide guard: every role="dialog" in src/App.tsx and src/components/**/*.tsx uses ModalDialog or full useDialogA11y contract', () => {
  const rootFiles = [
    path.resolve(process.cwd(), 'src/App.tsx'),
    ...walkTsxFiles(path.resolve(process.cwd(), 'src/components')),
  ];

  const dialogOpeningTagRe =
    /<[A-Za-z][A-Za-z0-9.]*\b[^>]*\brole=(?:"dialog"|'dialog'|\{\s*['"]dialog['"]\s*\})[^>]*>/gs;

  for (const file of rootFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
    const dialogTags = [...source.matchAll(dialogOpeningTagRe)].map(
      (match) => match[0]
    );
    if (dialogTags.length === 0) continue;

    if (rel === 'src/components/ui/ModalDialog.tsx') {
      assert.equal(
        dialogTags.length,
        1,
        `${rel} must render exactly one role="dialog" container`
      );
      const modalTag = dialogTags[0];
      assert.match(modalTag, /\baria-modal="true"/, `${rel} dialog tag must set aria-modal="true"`);
      assert.match(modalTag, /\btabIndex=\{-1\}/, `${rel} dialog tag must set tabIndex={-1}`);
      assert.match(modalTag, /\baria-labelledby=/, `${rel} dialog tag must forward aria-labelledby`);
      assert.match(modalTag, /\baria-label=/, `${rel} dialog tag must forward aria-label`);
      assert.match(source, /useDialogA11y\(/, `${rel} must wire useDialogA11y`);
      continue;
    }

    // TopBar.tsx renders one documented non-modal popover (#shortcuts-popover) without aria-modal
    if (rel === 'src/components/TopBar.tsx') {
      assert.equal(
        dialogTags.length,
        1,
        `${rel} must not add unmanaged modal role="dialog" elements beyond #shortcuts-popover`
      );
      assert.match(
        dialogTags[0],
        /\bid="shortcuts-popover"\s+role="dialog"\s+aria-label="Keyboard Shortcuts"/
      );
      assert.doesNotMatch(dialogTags[0], /\baria-modal="true"/);
      assert.match(source, /e\.key === 'Escape'/);
      assert.match(source, /shortcutsTriggerRef\.current\?\.focus\(\)/);
      continue;
    }

    assert.match(
      source,
      /useDialogA11y\(/,
      `${rel} renders role="dialog" without <ModalDialog> or useDialogA11y(`
    );

    for (const [idx, tag] of dialogTags.entries()) {
      const compactTag = tag.replace(/\s+/g, ' ');
      assert.match(
        tag,
        /\baria-modal="true"/,
        `${rel} dialog tag #${idx + 1} missing aria-modal="true": ${compactTag}`
      );
      assert.match(
        tag,
        /\btabIndex=\{-1\}/,
        `${rel} dialog tag #${idx + 1} missing tabIndex={-1}: ${compactTag}`
      );
      assert.match(
        tag,
        /\baria-label(?:ledby)?=/,
        `${rel} dialog tag #${idx + 1} missing aria-labelledby or aria-label: ${compactTag}`
      );
    }
  }

  const migratedFiles = [
    'src/App.tsx',
    'src/components/EcsGraphViewport.tsx',
    'src/components/PhysicsEngineViewport.tsx',
    'src/components/northbarn/UnifiedHubLanding.tsx',
    'src/components/northbarn/FilmStudioWorkspace.tsx',
    'src/components/northbarn/JarvisSideSnapDock.tsx',
  ];

  for (const rel of migratedFiles) {
    const source = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.match(source, /<ModalDialog\b/, `${rel} must use shared <ModalDialog>`);
    assert.doesNotMatch(
      source,
      /\brole=(?:"dialog"|'dialog'|\{\s*['"]dialog['"]\s*\})/,
      `${rel} must not keep raw role="dialog" elements`
    );
  }

  const escapeGuardedFiles = [
    'src/components/northbarn/JarvisSideSnapDock.tsx',
    'src/components/EcsGraphViewport.tsx',
    'src/components/PhysicsEngineViewport.tsx',
  ];

  for (const rel of escapeGuardedFiles) {
    const source = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    assert.match(
      source,
      /if\s*\(\s*e\.defaultPrevented\s*\)\s*return;/,
      `${rel} must guard window keydown listener with if (e.defaultPrevented) return;`
    );
  }
});

test('UnifiedHubLanding renders expanded Hub Jarvis drawer inside ModalDialog (useDialogA11y) with trigger focus restoration', () => {
  const hubSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/northbarn/UnifiedHubLanding.tsx'),
    'utf8'
  );
  assert.match(
    hubSource,
    /<ModalDialog[\s\S]*?open=\{state\.hubJarvisOpen\}[\s\S]*?onClose=\{onToggleHubJarvis\}[\s\S]*?ariaLabel="Hub Jarvis Chat Window"[\s\S]*?>[\s\S]*?<ViewportOverlayFrame/,
    'Expanded Hub Jarvis drawer must be wrapped in shared ModalDialog (backed by useDialogA11y) around ViewportOverlayFrame'
  );
  assert.match(
    hubSource,
    /aria-haspopup="dialog"/,
    'Collapsed Hub Jarvis trigger button must declare aria-haspopup="dialog"'
  );
  assert.match(
    hubSource,
    /hubJarvisTriggerRef\.current\?\.focus\(\)/,
    'UnifiedHubLanding must restore focus to the bottom command bar button when Hub Jarvis closes'
  );
});
