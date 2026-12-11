import { useCallback, useEffect, useRef, useState } from 'react';

const registeredInputFlushers = new Set<() => void>();

/**
 * Synchronously flushes all mounted buffered inputs (story blueprint, script
 * reader, scene card fields, stem sliders) before stage approval, preset
 * switches, or modal close so no user keystroke is lost.
 */
export function flushAllBufferedStudioInputs(): void {
  for (const flush of Array.from(registeredInputFlushers)) {
    flush();
  }
}

export interface UseBufferedValueOptions<T> {
  value: T;
  onCommit: (nextValue: T) => void;
  debounceMs?: number;
  isEqual?: (a: T, b: T) => boolean;
}

export interface BufferedValueResult<T> {
  value: T;
  onChange: (nextValue: T) => void;
  flush: () => void;
  discard: () => void;
}

/**
 * Buffers high-frequency text/number/slider inputs in local component state so
 * typing or dragging does not reconcile the root studio tree on every event.
 *
 * - Commits after `debounceMs` (default 150 ms), on explicit `flush()` (e.g.
 *   `onBlur`, stage approval, preset switch, modal close), and on unmount.
 * - Immediately syncs/discards stale local drafts whenever the external `value`
 *   prop changes (e.g. preset switch, Jarvis proposal, undo).
 */
export function useBufferedValue<T>({
  value,
  onCommit,
  debounceMs = 150,
  isEqual = Object.is,
}: UseBufferedValueOptions<T>): BufferedValueResult<T> {
  const [draft, setDraft] = useState<T>(value);

  const draftRef = useRef<T>(value);
  const lastExternalValueRef = useRef<T>(value);
  const dirtyRef = useRef<boolean>(false);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const isEqualRef = useRef(isEqual);
  isEqualRef.current = isEqual;
  const debounceMsRef = useRef(debounceMs);
  debounceMsRef.current = debounceMs;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Sync/discard stale local draft immediately when external prop updates.
  if (!isEqualRef.current(value, lastExternalValueRef.current)) {
    clearTimer();
    lastExternalValueRef.current = value;
    draftRef.current = value;
    dirtyRef.current = false;
    if (!isEqualRef.current(draft, value)) {
      setDraft(value);
    }
  }

  const flush = useCallback(() => {
    clearTimer();
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    const next = draftRef.current;
    if (!isEqualRef.current(next, lastExternalValueRef.current)) {
      onCommitRef.current(next);
    }
  }, [clearTimer]);

  const discard = useCallback(() => {
    clearTimer();
    dirtyRef.current = false;
    draftRef.current = lastExternalValueRef.current;
    setDraft(lastExternalValueRef.current);
  }, [clearTimer]);

  const onChange = useCallback(
    (nextValue: T) => {
      draftRef.current = nextValue;
      dirtyRef.current = true;
      setDraft(nextValue);
      clearTimer();
      const delay = debounceMsRef.current;
      if (delay <= 0) {
        flush();
        return;
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        flush();
      }, delay);
    },
    [clearTimer, flush]
  );

  useEffect(() => {
    registeredInputFlushers.add(flush);
    return () => {
      registeredInputFlushers.delete(flush);
      flush();
    };
  }, [flush]);

  return {
    value: draft,
    onChange,
    flush,
    discard,
  };
}
