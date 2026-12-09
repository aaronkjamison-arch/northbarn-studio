import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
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

test('all *Modal.tsx and *Drawer.tsx components enforce dialog semantics and useDialogA11y', () => {
  const componentsDir = path.resolve(process.cwd(), 'src/components');
  const modalAndDrawerFiles = walkTsxFiles(componentsDir).filter((file) =>
    /(Modal|Drawer)\.tsx$/.test(file)
  );
  assert.ok(modalAndDrawerFiles.length >= 7, 'expected at least 7 modal/drawer files');

  for (const file of modalAndDrawerFiles) {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(process.cwd(), file);
    assert.match(source, /role="dialog"/, `${rel} must expose role="dialog"`);
    assert.match(source, /aria-modal="true"/, `${rel} must expose aria-modal="true"`);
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
