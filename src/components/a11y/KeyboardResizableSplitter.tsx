import React from 'react';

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

export interface KeyboardResizableSplitterProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  fineStep?: number;
  growDirection?: 'left' | 'right';
  label: string;
  onChange: (nextValue: number) => void;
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
  className = '',
}: KeyboardResizableSplitterProps) {
  const clampedValue = Math.max(min, Math.min(max, Math.round(value)));

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = clampedValue;
    const onMove = (mv: MouseEvent) => {
      const delta =
        growDirection === 'left' ? startX - mv.clientX : mv.clientX - startX;
      onChange(Math.max(min, Math.min(max, Math.round(startWidth + delta))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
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

  const decrement = () => onChange(Math.max(min, clampedValue - step));
  const increment = () => onChange(Math.min(max, clampedValue + step));

  return (
    <div
      className={`hidden md:flex relative shrink-0 self-stretch items-center group ${className}`}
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
        className="w-11 min-w-[44px] min-h-[44px] -mx-[18px] z-20 h-full cursor-col-resize bg-transparent flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#F59E0B]"
      >
        <span
          aria-hidden="true"
          className="w-2 h-full bg-[var(--color-surface-canvas)] group-hover:bg-[var(--color-accent-container)]/40 flex items-center justify-center transition-colors"
        >
          <span className="w-0.5 h-12 rounded-full bg-slate-500/70 group-hover:bg-sky-400 transition-colors" />
        </span>
      </div>

      {/* Sibling single-pointer width step controls (>= 44x44px targets, positioned clear of separator hit zone) */}
      <div
        role="group"
        aria-label={`${label} step controls`}
        className="absolute top-1/2 -translate-y-1/2 right-7 z-30 flex items-center gap-0.5 px-1 py-0.5 rounded-md bg-[var(--color-surface-container)]/95 border border-[var(--border-hairline)] shadow-lg opacity-85 hover:opacity-100 focus-within:opacity-100 transition-opacity"
      >
        <button
          type="button"
          onClick={decrement}
          disabled={clampedValue <= min}
          aria-label="Decrease dock width"
          title={`Decrease width by ${step}px`}
          className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded text-xs font-mono font-bold text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-high)] disabled:opacity-40 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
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
          className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded text-xs font-mono font-bold text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-high)] disabled:opacity-40 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400"
        >
          +
        </button>
      </div>
    </div>
  );
}
