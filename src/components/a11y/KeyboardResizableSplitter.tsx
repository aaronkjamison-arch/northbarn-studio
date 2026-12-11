import React, { useEffect, useRef } from 'react';

export interface SplitterKeyResult {
  handled: boolean;
  nextValue?: number;
}

export function resolveSplitterKey(
  key: string,
  shiftKey: boolean,
  options: {
    value: number;
    min: number;
    max: number;
    step: number;
    fineStep?: number;
    growDirection?: 'left' | 'right';
  }
): SplitterKeyResult {
  const {
    value,
    min,
    max,
    step,
    fineStep = 5,
    growDirection = 'left',
  } = options;

  const delta = shiftKey ? fineStep : step;
  const clamp = (v: number) => Math.max(min, Math.min(max, v));

  if (key === 'ArrowLeft') {
    return {
      handled: true,
      nextValue: clamp(growDirection === 'left' ? value + delta : value - delta),
    };
  }
  if (key === 'ArrowRight') {
    return {
      handled: true,
      nextValue: clamp(growDirection === 'left' ? value - delta : value + delta),
    };
  }
  if (key === 'Home') {
    return { handled: true, nextValue: min };
  }
  if (key === 'End') {
    return { handled: true, nextValue: max };
  }
  return { handled: false };
}

export interface SplitterStepControlsProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  onChange: (nextValue: number) => void;
  className?: string;
}

export function SplitterStepControls({
  value,
  min = 300,
  max = 560,
  step = 20,
  label,
  onChange,
  className = '',
}: SplitterStepControlsProps) {
  const clampedValue = Math.max(min, Math.min(max, Math.round(value)));
  const decrement = () => onChange(Math.max(min, clampedValue - step));
  const increment = () => onChange(Math.min(max, clampedValue + step));

  return (
    <div
      role="group"
      aria-label={`${label} step controls`}
      className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded-md bg-[var(--color-surface-container)] border border-[var(--border-hairline)] ${className}`.trim()}
    >
      <button
        type="button"
        onClick={decrement}
        disabled={clampedValue <= min}
        aria-label="Decrease dock width"
        title={`Decrease width by ${step}px`}
        className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded text-xs font-mono font-bold text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-high)] disabled:opacity-40 cursor-pointer studio-focus-ring focus-visible:outline-offset-1"
      >
        -
      </button>
      <span className="px-1 text-[10px] font-mono tabular-nums text-[var(--color-accent-sky-ink)] select-none">
        {clampedValue}px
      </span>
      <button
        type="button"
        onClick={increment}
        disabled={clampedValue >= max}
        aria-label="Increase dock width"
        title={`Increase width by ${step}px`}
        className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded text-xs font-mono font-bold text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-high)] disabled:opacity-40 cursor-pointer studio-focus-ring focus-visible:outline-offset-1"
      >
        +
      </button>
    </div>
  );
}

export interface KeyboardResizableSplitterProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  fineStep?: number;
  growDirection?: 'left' | 'right';
  label: string;
  onChange: (nextValue: number) => void;
  showStepControls?: boolean;
  className?: string;
}

export function KeyboardResizableSplitter({
  value,
  min = 300,
  max = 560,
  step = 20,
  fineStep = 5,
  growDirection = 'left',
  label,
  onChange,
  showStepControls = true,
  className = '',
}: KeyboardResizableSplitterProps) {
  const clampedValue = Math.max(min, Math.min(max, Math.round(value)));
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const activeDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
    };
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    activeDragCleanupRef.current?.();
    const startX = e.clientX;
    const startWidth = clampedValue;
    let rafId: number | null = null;
    let pendingWidth: number | null = null;

    const cancelPendingFrame = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      pendingWidth = null;
    };

    const onMove = (mv: MouseEvent) => {
      const delta =
        growDirection === 'left' ? startX - mv.clientX : mv.clientX - startX;
      pendingWidth = Math.max(min, Math.min(max, Math.round(startWidth + delta)));
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (pendingWidth !== null) {
          const nextWidth = pendingWidth;
          pendingWidth = null;
          onChangeRef.current(nextWidth);
        }
      });
    };

    const cleanup = () => {
      cancelPendingFrame();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null;
      }
    };

    activeDragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const result = resolveSplitterKey(e.key, e.shiftKey, {
      value: clampedValue,
      min,
      max,
      step,
      fineStep,
      growDirection,
    });
    if (!result.handled || result.nextValue === undefined) return;
    e.preventDefault();
    onChange(result.nextValue);
  };

  return (
    <div
      className={`hidden md:flex relative shrink-0 self-stretch items-center gap-1 group ${className}`.trim()}
    >
      {/* Interactive separator handle (>= 44x44px hit target with slim 8px layout footprint; no nested focusable buttons) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuenow={clampedValue}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={`${clampedValue} pixels`}
        tabIndex={0}
        onMouseDown={handleMouseDown}
        onKeyDown={handleKeyDown}
        className="w-11 min-w-[44px] min-h-[44px] -mx-[18px] z-20 h-full cursor-col-resize bg-transparent flex items-center justify-center studio-focus-ring focus-visible:outline-offset-0"
      >
        <span
          aria-hidden="true"
          className="w-2 h-full bg-[var(--color-surface-canvas)] group-hover:bg-[var(--color-accent-container)]/40 flex items-center justify-center transition-colors"
        >
          <span className="studio-splitter-grip w-0.5 h-12 rounded-full bg-[var(--color-border-control)] group-hover:bg-[var(--color-accent-sky)] transition-colors" />
        </span>
      </div>

      {/* In-flow single-pointer width step controls (>= 44x44px targets; never floats over adjacent panes) */}
      {showStepControls && (
        <SplitterStepControls
          value={clampedValue}
          min={min}
          max={max}
          step={step}
          label={label}
          onChange={onChange}
        />
      )}
    </div>
  );
}
