import { useEffect, useRef, type RefObject } from 'react';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export interface FocusableElementLike {
  focus: () => void;
  hasAttribute?: (name: string) => boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

export interface DialogContainerLike {
  focus(): void;
  contains(node: unknown): boolean;
  querySelectorAll(selector: string): ArrayLike<FocusableElementLike>;
}

export interface DialogKeyEventLike {
  key: string;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
  preventDefault: () => void;
  stopPropagation?: () => void;
}

function isElementVisible(el: FocusableElementLike): boolean {
  if (el.hasAttribute?.('hidden')) return false;
  if (el.getAttribute?.('aria-hidden') === 'true') return false;
  if (el.closest?.('[hidden], [aria-hidden="true"]')) return false;
  if (
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function' &&
    typeof HTMLElement !== 'undefined' &&
    el instanceof HTMLElement
  ) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }
  return true;
}

export function getFocusableElements(
  container: DialogContainerLike
): FocusableElementLike[] {
  const candidates = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => isElementVisible(el));
}

export function handleDialogKeyDown(
  event: DialogKeyEventLike,
  options: {
    container: DialogContainerLike;
    activeElement: unknown;
    onClose: () => void;
    canClose?: boolean;
    isTopmost?: boolean;
  }
): boolean {
  const {
    container,
    activeElement,
    onClose,
    canClose = true,
    isTopmost = true,
  } = options;

  if (!isTopmost || event.defaultPrevented) {
    return false;
  }

  if (event.key === 'Escape') {
    if (!canClose) return false;
    event.preventDefault();
    event.stopPropagation?.();
    onClose();
    return true;
  }

  if (event.key === 'Tab') {
    const focusables = getFocusableElements(container);
    if (focusables.length === 0) {
      event.preventDefault();
      container.focus();
      return true;
    }

    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    const inside = container.contains(activeElement);

    if (event.shiftKey) {
      if (!inside || activeElement === first || activeElement === container) {
        event.preventDefault();
        last.focus();
        return true;
      }
    } else if (!inside || activeElement === last) {
      event.preventDefault();
      first.focus();
      return true;
    }
  }

  return false;
}

export interface UseDialogA11yOptions {
  open: boolean;
  onClose: () => void;
  containerRef: RefObject<HTMLElement | null>;
  canClose?: boolean;
}

/**
 * Manages modal/drawer keyboard accessibility:
 * - Saves the trigger element on open and restores focus on close.
 * - Moves initial focus inside the dialog container when opened.
 * - Traps Tab / Shift+Tab focus within the topmost open dialog.
 * - Dismisses the topmost dialog on Escape (unless canClose is false).
 */
export function useDialogA11y({
  open,
  onClose,
  containerRef,
  canClose = true,
}: UseDialogA11yOptions): void {
  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(canClose);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  onCloseRef.current = onClose;
  canCloseRef.current = canClose;

  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return;
    }

    const active = document.activeElement;
    previouslyFocusedRef.current =
      active instanceof HTMLElement ? active : null;

    const container = containerRef.current;
    if (container && !container.contains(document.activeElement)) {
      const focusables = getFocusableElements(container);
      const target = focusables[0] ?? container;
      target.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const currentContainer = containerRef.current;
      if (!currentContainer) return;

      const openDialogs = Array.from(
        document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      );
      const isTopmost =
        openDialogs.length === 0 ||
        openDialogs[openDialogs.length - 1] === currentContainer ||
        currentContainer.contains(document.activeElement);

      handleDialogKeyDown(event, {
        container: currentContainer,
        activeElement: document.activeElement,
        onClose: () => onCloseRef.current(),
        canClose: canCloseRef.current,
        isTopmost,
      });
    };

    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      const trigger = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (trigger && trigger.isConnected && typeof trigger.focus === 'function') {
        trigger.focus();
      }
    };
  }, [open, containerRef]);
}
