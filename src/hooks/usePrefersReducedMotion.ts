import { useEffect, useState } from 'react';

export const PREFERS_REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export interface MediaQueryListLike {
  readonly matches: boolean;
  addEventListener?: (
    type: 'change',
    listener: (event: MediaQueryListEvent) => void
  ) => void;
  removeEventListener?: (
    type: 'change',
    listener: (event: MediaQueryListEvent) => void
  ) => void;
  addListener?: (listener: (event: MediaQueryListEvent) => void) => void;
  removeListener?: (listener: (event: MediaQueryListEvent) => void) => void;
}

export interface MatchMediaWindowLike {
  matchMedia?: (query: string) => MediaQueryListLike;
}

/**
 * SSR-safe snapshot reader for `(prefers-reduced-motion: reduce)`.
 */
export function getPrefersReducedMotionSnapshot(
  win?: MatchMediaWindowLike
): boolean {
  if (!win || typeof win.matchMedia !== 'function') {
    return false;
  }
  return Boolean(win.matchMedia(PREFERS_REDUCED_MOTION_QUERY).matches);
}

/**
 * Subscribes to live OS `(prefers-reduced-motion: reduce)` changes with
 * modern `addEventListener('change', ...)` and legacy Safari `addListener`
 * fallback. Returns a cleanup function.
 */
export function subscribePrefersReducedMotion(
  onChange: (matches: boolean) => void,
  win?: MatchMediaWindowLike
): () => void {
  if (!win || typeof win.matchMedia !== 'function') {
    return () => {};
  }

  const mql = win.matchMedia(PREFERS_REDUCED_MOTION_QUERY);
  const handleChange = (event: MediaQueryListEvent) => {
    onChange(Boolean(event.matches));
  };

  if (
    typeof mql.addEventListener === 'function' &&
    typeof mql.removeEventListener === 'function'
  ) {
    mql.addEventListener('change', handleChange);
    return () => {
      mql.removeEventListener?.('change', handleChange);
    };
  }

  if (
    typeof mql.addListener === 'function' &&
    typeof mql.removeListener === 'function'
  ) {
    mql.addListener(handleChange);
    return () => {
      mql.removeListener?.(handleChange);
    };
  }

  return () => {};
}

/**
 * React hook returning whether `(prefers-reduced-motion: reduce)` is active.
 * Guards SSR and listens for live OS preference changes.
 */
export function usePrefersReducedMotion(): boolean {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    () =>
      getPrefersReducedMotionSnapshot(
        typeof window !== 'undefined' ? window : undefined
      )
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setPrefersReducedMotion(getPrefersReducedMotionSnapshot(window));
    return subscribePrefersReducedMotion(setPrefersReducedMotion, window);
  }, []);

  return prefersReducedMotion;
}
