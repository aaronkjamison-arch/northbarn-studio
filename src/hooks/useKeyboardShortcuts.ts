import { useCallback, useEffect, useState } from 'react';

export type KeyboardShortcutMode = 'single-key' | 'alt-shift' | 'off';

export const KEYBOARD_SHORTCUT_MODE_STORAGE_KEY =
  'northbarn_keyboard_shortcut_mode_v1';

const SHORTCUT_MODE_EVENT = 'northbarn:shortcut-mode-change';

export interface ShortcutKeyEventLike {
  key?: string;
  code?: string;
  altKey?: boolean;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
}

export function isValidShortcutMode(value: unknown): value is KeyboardShortcutMode {
  return value === 'single-key' || value === 'alt-shift' || value === 'off';
}

export function readStoredShortcutMode(
  storage?: Pick<Storage, 'getItem'> | null
): KeyboardShortcutMode {
  try {
    const targetStorage =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    const raw = targetStorage?.getItem(KEYBOARD_SHORTCUT_MODE_STORAGE_KEY);
    return isValidShortcutMode(raw) ? raw : 'single-key';
  } catch {
    return 'single-key';
  }
}

export function writeStoredShortcutMode(
  mode: KeyboardShortcutMode,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const targetStorage =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    targetStorage?.setItem(KEYBOARD_SHORTCUT_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };
  const tag = el.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  const contentEditable = el.getAttribute?.('contenteditable');
  if (contentEditable === '' || contentEditable === 'true') return true;
  return false;
}

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'tab',
  'radio',
  'checkbox',
  'switch',
  'menuitem',
  'menuitemradio',
  'menuitemcheckbox',
  'option',
  'slider',
  'separator',
  'spinbutton',
]);

export function isInteractiveControlTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };
  const tag = el.tagName?.toUpperCase();
  if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return true;
  const role = el.getAttribute?.('role')?.toLowerCase();
  if (role && INTERACTIVE_ROLES.has(role)) return true;
  if (
    typeof el.closest === 'function' &&
    el.closest(
      'button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="slider"], [role="separator"], [role="spinbutton"], [role="toolbar"] button'
    )
  ) {
    return true;
  }
  return false;
}

export function isCharacterShortcutAllowed(
  event: ShortcutKeyEventLike,
  mode: KeyboardShortcutMode
): boolean {
  if (mode === 'off') return false;
  if (event.ctrlKey || event.metaKey) return false;

  if (mode === 'single-key') {
    return !event.altKey;
  }

  // mode === 'alt-shift'
  return Boolean(event.altKey && event.shiftKey);
}

export function matchesShortcutKey(
  event: ShortcutKeyEventLike,
  key: string,
  mode: KeyboardShortcutMode
): boolean {
  if (event.repeat || !isCharacterShortcutAllowed(event, mode)) return false;

  const normalizedKey = key.toLowerCase();
  const expectedCode =
    normalizedKey.length === 1 && /^[a-z]$/.test(normalizedKey)
      ? `Key${normalizedKey.toUpperCase()}`
      : null;

  return (
    (typeof event.key === 'string' && event.key.toLowerCase() === normalizedKey) ||
    (expectedCode !== null && event.code === expectedCode)
  );
}

export function formatShortcutBinding(
  key: string,
  mode: KeyboardShortcutMode
): string {
  const upper = key.toUpperCase();
  if (mode === 'off') return 'Off';
  if (mode === 'alt-shift') return `Alt+Shift+${upper}`;
  return upper;
}

export function useKeyboardShortcuts() {
  const [mode, setModeState] = useState<KeyboardShortcutMode>(() =>
    readStoredShortcutMode()
  );

  const setMode = useCallback((nextMode: KeyboardShortcutMode) => {
    setModeState(nextMode);
    writeStoredShortcutMode(nextMode);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<KeyboardShortcutMode>(SHORTCUT_MODE_EVENT, {
          detail: nextMode,
        })
      );
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onCustomEvent = (e: Event) => {
      const detail = (e as CustomEvent<KeyboardShortcutMode>).detail;
      if (isValidShortcutMode(detail)) {
        setModeState(detail);
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === KEYBOARD_SHORTCUT_MODE_STORAGE_KEY) {
        setModeState(readStoredShortcutMode());
      }
    };

    window.addEventListener(SHORTCUT_MODE_EVENT, onCustomEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SHORTCUT_MODE_EVENT, onCustomEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const matchesKey = useCallback(
    (event: ShortcutKeyEventLike, key: string) =>
      matchesShortcutKey(event, key, mode),
    [mode]
  );

  const formatKey = useCallback(
    (key: string) => formatShortcutBinding(key, mode),
    [mode]
  );

  return {
    mode,
    setMode,
    matchesKey,
    formatKey,
  };
}
