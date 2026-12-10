import React, { useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface Accessible2DPadKeyResult {
  handled: boolean;
  nextValue?: [number, number];
  committed?: boolean;
}

export interface Accessible2DPadKeyOptions {
  value: [number, number];
  xRange: [number, number];
  yRange: [number, number];
  step: number;
  fineStep: number;
  largeStep: number;
  invertY: boolean;
  precision: number;
  hasCommit: boolean;
}

function clampAndRound(
  val: number,
  min: number,
  max: number,
  precision: number
): number {
  const clamped = Math.max(min, Math.min(max, val));
  return Number(clamped.toFixed(precision));
}

export function resolveAccessible2DPadKey(
  key: string,
  shiftKey: boolean,
  options: Accessible2DPadKeyOptions
): Accessible2DPadKeyResult {
  const {
    value: [x, y],
    xRange: [xMin, xMax],
    yRange: [yMin, yMax],
    step,
    fineStep,
    largeStep,
    invertY,
    precision,
    hasCommit,
  } = options;

  const delta = shiftKey ? fineStep : step;
  const yUpSign = invertY ? 1 : -1;

  switch (key) {
    case 'ArrowRight':
      return {
        handled: true,
        nextValue: [clampAndRound(x + delta, xMin, xMax, precision), y],
      };
    case 'ArrowLeft':
      return {
        handled: true,
        nextValue: [clampAndRound(x - delta, xMin, xMax, precision), y],
      };
    case 'ArrowUp':
      return {
        handled: true,
        nextValue: [x, clampAndRound(y + yUpSign * delta, yMin, yMax, precision)],
      };
    case 'ArrowDown':
      return {
        handled: true,
        nextValue: [x, clampAndRound(y - yUpSign * delta, yMin, yMax, precision)],
      };
    case 'PageUp':
      return {
        handled: true,
        nextValue: [
          x,
          clampAndRound(y + yUpSign * largeStep, yMin, yMax, precision),
        ],
      };
    case 'PageDown':
      return {
        handled: true,
        nextValue: [
          x,
          clampAndRound(y - yUpSign * largeStep, yMin, yMax, precision),
        ],
      };
    case 'Home':
      return {
        handled: true,
        nextValue: [clampAndRound(xMin, xMin, xMax, precision), y],
      };
    case 'End':
      return {
        handled: true,
        nextValue: [clampAndRound(xMax, xMin, xMax, precision), y],
      };
    case 'Enter':
    case ' ':
    case 'Spacebar':
      if (hasCommit) {
        return {
          handled: true,
          committed: true,
        };
      }
      return { handled: false };
    default:
      return { handled: false };
  }
}

export interface PointerRectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function isClientPointInsideRect(
  rect: PointerRectLike,
  clientX: number,
  clientY: number
): boolean {
  return (
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom
  );
}

export function resolveAccessible2DPadPointerUp(options: {
  commitOnPointerClick: boolean;
  pendingCommit: [number, number] | null;
  rect: PointerRectLike | null;
  clientX: number;
  clientY: number;
  upCoords: [number, number] | null;
}): [number, number] | null {
  const {
    commitOnPointerClick,
    pendingCommit,
    rect,
    clientX,
    clientY,
    upCoords,
  } = options;
  if (!commitOnPointerClick || !pendingCommit || !rect) return null;
  if (!isClientPointInsideRect(rect, clientX, clientY)) return null;
  return upCoords ?? pendingCommit;
}

export interface Accessible2DPadPreset {
  id: string;
  label: string;
  ariaLabel?: string;
  coords: [number, number];
  active?: boolean;
}

export interface Accessible2DPadProps {
  groupLabel: string;
  padLabel: string;
  value: [number, number];
  onChange: (next: [number, number]) => void;
  onCommit?: (coords: [number, number]) => void;
  commitLabel?: string;
  commitOnPointerClick?: boolean;
  xRange?: [number, number];
  yRange?: [number, number];
  xLabel?: string;
  yLabel?: string;
  step?: number;
  fineStep?: number;
  largeStep?: number;
  precision?: number;
  invertY?: boolean;
  valueText?: string;
  liveAnnouncement?: string;
  isDark?: boolean;
  padClassName?: string;
  padTestId?: string;
  defaultCoordinatesExpanded?: boolean;
  clientToCoords?: (
    rect: DOMRect,
    clientX: number,
    clientY: number
  ) => [number, number];
  presets?: Accessible2DPadPreset[];
  header?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
}

export function Accessible2DPad({
  groupLabel,
  padLabel,
  value,
  onChange,
  onCommit,
  commitLabel = 'Commit Point',
  commitOnPointerClick = false,
  xRange = [-1, 1],
  yRange = [-1, 1],
  xLabel = 'X',
  yLabel = 'Y',
  step = 0.1,
  fineStep = 0.02,
  largeStep = 0.25,
  precision = 2,
  invertY = true,
  valueText,
  liveAnnouncement,
  isDark = true,
  padClassName = 'relative h-36 w-full rounded-xl border border-border-control cursor-crosshair overflow-hidden select-none touch-none',
  padTestId,
  defaultCoordinatesExpanded = false,
  clientToCoords,
  presets,
  header,
  footer,
  children,
}: Accessible2DPadProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const pendingCommitRef = useRef<[number, number] | null>(null);
  const [coordsExpanded, setCoordsExpanded] = useState(
    defaultCoordinatesExpanded
  );
  const coordsPanelId = useId();
  const xInputId = useId();
  const yInputId = useId();

  const [xMin, xMax] = xRange;
  const [yMin, yMax] = yRange;

  const formattedX = value[0].toFixed(precision);
  const formattedY = value[1].toFixed(precision);
  const resolvedValueText =
    valueText ?? `${xLabel} ${formattedX}, ${yLabel} ${formattedY}`;
  const resolvedLiveText = liveAnnouncement ?? resolvedValueText;

  const mapPointerToCoords = (
    clientX: number,
    clientY: number
  ): [number, number] | null => {
    const el = padRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    if (clientToCoords) {
      const [cx, cy] = clientToCoords(rect, clientX, clientY);
      return [
        clampAndRound(cx, xMin, xMax, precision),
        clampAndRound(cy, yMin, yMax, precision),
      ];
    }

    const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const normYRaw = Math.max(
      0,
      Math.min(1, (clientY - rect.top) / rect.height)
    );
    const normY = invertY ? 1 - normYRaw : normYRaw;
    const mappedX = xMin + normX * (xMax - xMin);
    const mappedY = yMin + normY * (yMax - yMin);
    return [
      clampAndRound(mappedX, xMin, xMax, precision),
      clampAndRound(mappedY, yMin, yMax, precision),
    ];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const next = mapPointerToCoords(e.clientX, e.clientY);
    if (commitOnPointerClick) {
      pendingCommitRef.current = next;
      return;
    }
    pendingCommitRef.current = null;
    if (next) {
      onChange(next);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || commitOnPointerClick) return;
    const next = mapPointerToCoords(e.clientX, e.clientY);
    if (next) onChange(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const pendingCommit = pendingCommitRef.current;
    pendingCommitRef.current = null;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
    if (commitOnPointerClick && pendingCommit) {
      const el = padRef.current;
      const rect = el ? el.getBoundingClientRect() : null;
      const commitCoords = resolveAccessible2DPadPointerUp({
        commitOnPointerClick,
        pendingCommit,
        rect,
        clientX: e.clientX,
        clientY: e.clientY,
        upCoords: mapPointerToCoords(e.clientX, e.clientY),
      });
      if (commitCoords) {
        onChange(commitCoords);
        onCommit?.(commitCoords);
      }
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pendingCommitRef.current = null;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
  };

  const handleLostPointerCapture = () => {
    pendingCommitRef.current = null;
    draggingRef.current = false;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const result = resolveAccessible2DPadKey(e.key, e.shiftKey, {
      value,
      xRange,
      yRange,
      step,
      fineStep,
      largeStep,
      invertY,
      precision,
      hasCommit: Boolean(onCommit),
    });

    if (!result.handled) return;
    e.preventDefault();
    if (result.nextValue) {
      onChange(result.nextValue);
    }
    if (result.committed && onCommit) {
      onCommit(value);
    }
  };

  const nudgeAxis = (axis: 'x' | 'y', delta: number) => {
    if (axis === 'x') {
      onChange([clampAndRound(value[0] + delta, xMin, xMax, precision), value[1]]);
    } else {
      onChange([value[0], clampAndRound(value[1] + delta, yMin, yMax, precision)]);
    }
  };

  const focusOutline1Class = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400'
    : 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600';
  const focusOutline2Class = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400'
    : 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

  const stepBtnClass = isDark
    ? `min-w-[44px] min-h-[44px] px-2.5 inline-flex items-center justify-center rounded bg-[#14171d] hover:bg-slate-700 border border-border-control text-slate-200 font-mono text-xs cursor-pointer ${focusOutline1Class}`
    : `min-w-[44px] min-h-[44px] px-2.5 inline-flex items-center justify-center rounded bg-white hover:bg-slate-100 border border-border-control text-slate-800 font-mono text-xs cursor-pointer ${focusOutline1Class}`;

  const inputClass = isDark
    ? 'w-20 min-h-[44px] px-2 rounded bg-[#0c0e11] border border-border-control text-slate-100 font-mono text-xs tabular-nums text-center focus-visible:outline-2 focus-visible:outline-sky-400'
    : 'w-20 min-h-[44px] px-2 rounded bg-white border border-border-control text-slate-900 font-mono text-xs tabular-nums text-center focus-visible:outline-2 focus-visible:outline-blue-600';

  return (
    <div role="group" aria-label={groupLabel} className="flex flex-col gap-1.5">
      {header}

      <div
        ref={padRef}
        role="slider"
        tabIndex={0}
        aria-label={padLabel}
        aria-valuemin={xMin}
        aria-valuemax={xMax}
        aria-valuenow={clampAndRound(value[0], xMin, xMax, precision)}
        aria-valuetext={resolvedValueText}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handleLostPointerCapture}
        onKeyDown={handleKeyDown}
        className={`${padClassName} ${focusOutline2Class}`}
        data-testid={padTestId}
      >
        {children}
      </div>

      {/* Sibling Preset Buttons (never nested inside role="slider") */}
      {presets && presets.length > 0 && (
        <div
          role="group"
          aria-label={`${groupLabel} presets`}
          className="flex flex-wrap items-center gap-1"
        >
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-label={preset.ariaLabel ?? `Snap to ${preset.label}`}
              aria-pressed={Boolean(preset.active)}
              onClick={() => onChange([preset.coords[0], preset.coords[1]])}
              className={`min-h-[44px] min-w-[44px] px-3 py-1.5 inline-flex items-center justify-center rounded text-[11px] font-medium border transition-colors cursor-pointer ${focusOutline1Class} ${
                preset.active
                  ? isDark
                    ? 'bg-sky-400/20 border-sky-400/70 text-sky-200 font-semibold'
                    : 'bg-slate-900 border-slate-900 text-white font-semibold'
                  : isDark
                    ? 'bg-[#1a1f2b] border-slate-700/80 text-slate-300 hover:text-white hover:border-slate-500'
                    : 'bg-white border-slate-300 text-slate-700 hover:text-slate-950 hover:border-slate-400'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}

      {/* Collapsible Single-Pointer Coordinate Bar */}
      <div
        className={`pt-1 border-t ${
          isDark ? 'border-slate-800/80' : 'border-slate-200'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <button
            type="button"
            aria-expanded={coordsExpanded}
            aria-controls={coordsPanelId}
            onClick={() => setCoordsExpanded((prev) => !prev)}
            className={`inline-flex items-center gap-1 min-h-[44px] min-w-[44px] text-[11px] font-medium cursor-pointer rounded px-2.5 py-1.5 ${focusOutline1Class} ${
              isDark
                ? 'text-slate-300 hover:text-white'
                : 'text-slate-700 hover:text-slate-950'
            }`}
          >
            {coordsExpanded ? (
              <ChevronDown className="w-3 h-3 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-3 h-3 shrink-0" aria-hidden="true" />
            )}
            <span>Coordinates</span>
          </button>

          <span className="font-mono text-[10px] tabular-nums text-text-muted">
            {xLabel}: {formattedX} · {yLabel}: {formattedY}
          </span>
        </div>

        {coordsExpanded && (
          <div
            id={coordsPanelId}
            className="mt-1.5 flex flex-wrap items-center gap-2"
          >
            <div className="inline-flex items-center gap-1">
              <label
                htmlFor={xInputId}
                className={`text-[10px] font-semibold ${
                  isDark ? 'text-sky-300' : 'text-blue-700'
                }`}
              >
                {xLabel}
              </label>
              <button
                type="button"
                aria-label={`Decrease ${xLabel}`}
                onClick={() => nudgeAxis('x', -step)}
                className={stepBtnClass}
              >
                -
              </button>
              <input
                id={xInputId}
                type="number"
                min={xMin}
                max={xMax}
                step={fineStep}
                value={formattedX}
                aria-label={`${xLabel} coordinate`}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  if (Number.isFinite(parsed)) {
                    onChange([
                      clampAndRound(parsed, xMin, xMax, precision),
                      value[1],
                    ]);
                  }
                }}
                className={inputClass}
              />
              <button
                type="button"
                aria-label={`Increase ${xLabel}`}
                onClick={() => nudgeAxis('x', step)}
                className={stepBtnClass}
              >
                +
              </button>
            </div>

            <div className="inline-flex items-center gap-1">
              <label
                htmlFor={yInputId}
                className={`text-[10px] font-semibold ${
                  isDark ? 'text-sky-300' : 'text-blue-700'
                }`}
              >
                {yLabel}
              </label>
              <button
                type="button"
                aria-label={`Decrease ${yLabel}`}
                onClick={() => nudgeAxis('y', -step)}
                className={stepBtnClass}
              >
                -
              </button>
              <input
                id={yInputId}
                type="number"
                min={yMin}
                max={yMax}
                step={fineStep}
                value={formattedY}
                aria-label={`${yLabel} coordinate`}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  if (Number.isFinite(parsed)) {
                    onChange([
                      value[0],
                      clampAndRound(parsed, yMin, yMax, precision),
                    ]);
                  }
                }}
                className={inputClass}
              />
              <button
                type="button"
                aria-label={`Increase ${yLabel}`}
                onClick={() => nudgeAxis('y', step)}
                className={stepBtnClass}
              >
                +
              </button>
            </div>

            {onCommit && (
              <button
                type="button"
                onClick={() => onCommit(value)}
                className={`min-h-[44px] min-w-[44px] px-3.5 py-1.5 inline-flex items-center justify-center rounded bg-[#F59E0B] hover:opacity-90 text-[#09090B] text-[11px] font-semibold cursor-pointer ${focusOutline1Class}`}
              >
                {commitLabel}
              </button>
            )}
          </div>
        )}
      </div>

      {footer}

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {resolvedLiveText}
      </div>
    </div>
  );
}
