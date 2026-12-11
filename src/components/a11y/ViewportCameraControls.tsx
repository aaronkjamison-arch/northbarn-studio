import React, { useId, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Move,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  OrbitCameraActions,
  SelectableViewportItem,
} from '../../hooks/useOrbitCameraKeyboard';

export interface ViewportCameraControlsProps {
  viewportLabel: string;
  actions: OrbitCameraActions;
  statusMessage: string;
  helpId: string;
  items?: SelectableViewportItem[];
  activeItem?: SelectableViewportItem | null;
  itemNoun?: string;
  isDark?: boolean;
  defaultExpanded?: boolean;
  className?: string;
}

export function ViewportCameraControls({
  viewportLabel,
  actions,
  statusMessage,
  helpId,
  items = [],
  activeItem = null,
  itemNoun = 'item',
  isDark = true,
  defaultExpanded = true,
  className = '',
}: ViewportCameraControlsProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [navMode, setNavMode] = useState<'orbit' | 'pan'>('orbit');
  const panelId = useId();

  const focusOutlineClass = isDark
    ? 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-400'
    : 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600';

  const surfaceClass = isDark
    ? 'bg-slate-950/92 border-slate-700/85 text-slate-100 shadow-lg'
    : 'bg-white/94 border-slate-300 text-slate-900 shadow-md';

  const btnClass = isDark
    ? `min-w-[44px] min-h-[44px] px-2 inline-flex items-center justify-center rounded-lg bg-[#14171d] hover:bg-slate-700 border border-slate-700/90 text-slate-100 text-xs font-medium cursor-pointer transition-colors ${focusOutlineClass}`
    : `min-w-[44px] min-h-[44px] px-2 inline-flex items-center justify-center rounded-lg bg-slate-50 hover:bg-slate-200 border border-slate-300 text-slate-900 text-xs font-medium cursor-pointer transition-colors ${focusOutlineClass}`;

  const activeToggleBtnClass = isDark
    ? `min-w-[44px] min-h-[44px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-500/25 border border-sky-400 text-sky-100 text-xs font-semibold cursor-pointer transition-colors ${focusOutlineClass}`
    : `min-w-[44px] min-h-[44px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 border border-blue-700 text-white text-xs font-semibold cursor-pointer transition-colors ${focusOutlineClass}`;

  const isPan = navMode === 'pan';
  const dirVerb = isPan ? 'Pan' : 'Orbit';
  const itemPlural = itemNoun.endsWith('s') ? itemNoun : `${itemNoun}s`;
  const hasItems = items.length > 0;

  const stopCanvasPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
  };

  return (
    <div
      data-testid="viewport-camera-controls"
      role="region"
      aria-label={`${viewportLabel} camera controls`}
      onPointerDown={stopCanvasPointer}
      onPointerUp={stopCanvasPointer}
      className={`pointer-events-auto absolute bottom-3 left-3 z-20 flex flex-col items-start gap-1.5 max-w-[calc(100%-24px)] ${className}`}
    >
      <div
        className={`rounded-xl border backdrop-blur-md p-1.5 flex flex-wrap items-center gap-1 ${surfaceClass}`}
      >
        <button
          type="button"
          data-testid="viewport-camera-controls-toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={
            expanded
              ? `Collapse ${viewportLabel} camera controls`
              : `Expand ${viewportLabel} camera controls`
          }
          onClick={() => setExpanded((prev) => !prev)}
          className={`${btnClass} px-2.5 gap-1.5`}
        >
          <Compass className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="text-xs font-semibold whitespace-nowrap">
            Camera
          </span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
        </button>

        {expanded && (
          <div
            id={panelId}
            className="flex flex-wrap items-center gap-1"
            role="toolbar"
            aria-label={`${viewportLabel} camera actions`}
          >
            <button
              type="button"
              data-testid="viewport-camera-mode-toggle"
              aria-pressed={isPan}
              aria-label={
                isPan
                  ? 'Pan mode active. Activate to switch to orbit mode'
                  : 'Orbit mode active. Activate to switch to pan mode'
              }
              onClick={() =>
                setNavMode((prev) => (prev === 'orbit' ? 'pan' : 'orbit'))
              }
              className={isPan ? activeToggleBtnClass : `${btnClass} px-2.5 gap-1.5`}
            >
              <Move className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{isPan ? 'Pan' : 'Orbit'}</span>
            </button>

            <button
              type="button"
              aria-label={`${dirVerb} left`}
              onClick={() => (isPan ? actions.panLeft() : actions.orbitLeft())}
              className={btnClass}
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label={`${dirVerb} right`}
              onClick={() => (isPan ? actions.panRight() : actions.orbitRight())}
              className={btnClass}
            >
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label={`${dirVerb} up`}
              onClick={() => (isPan ? actions.panUp() : actions.orbitUp())}
              className={btnClass}
            >
              <ArrowUp className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label={`${dirVerb} down`}
              onClick={() => (isPan ? actions.panDown() : actions.orbitDown())}
              className={btnClass}
            >
              <ArrowDown className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => actions.zoomIn()}
              className={btnClass}
            >
              <ZoomIn className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => actions.zoomOut()}
              className={btnClass}
            >
              <ZoomOut className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label="Reset camera view"
              onClick={() => actions.resetView()}
              className={btnClass}
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            </button>

            {hasItems && (
              <div
                className={`inline-flex items-center gap-1 pl-1 ml-0.5 border-l ${
                  isDark ? 'border-slate-700/80' : 'border-slate-300'
                }`}
                role="group"
                aria-label={`Select ${itemPlural}`}
              >
                <button
                  type="button"
                  aria-label={`Previous ${itemNoun}`}
                  onClick={() => actions.prevItem({ select: true })}
                  className={btnClass}
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  aria-label={
                    activeItem
                      ? `Select ${itemNoun}: ${activeItem.label}`
                      : `Select active ${itemNoun}`
                  }
                  onClick={() => actions.selectCurrentItem()}
                  className={`${btnClass} px-2.5 max-w-[140px]`}
                >
                  <span className="truncate">
                    {activeItem ? activeItem.label : `Select ${itemNoun}`}
                  </span>
                </button>

                <button
                  type="button"
                  aria-label={`Next ${itemNoun}`}
                  onClick={() => actions.nextItem({ select: true })}
                  className={btnClass}
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <p
        id={helpId}
        className={`text-[11px] leading-tight px-2 py-1 rounded-md border backdrop-blur-sm ${
          expanded ? '' : 'sr-only'
        } ${
          isDark
            ? 'bg-slate-950/85 border-slate-800 text-slate-300'
            : 'bg-white/90 border-slate-300 text-slate-700'
        }`}
      >
        Arrows: orbit · Shift+Arrows: pan · +/−: zoom · Home: reset
        {hasItems ? ` · [/]: ${itemPlural} · Enter: select` : ''}
      </p>

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {statusMessage}
      </div>
    </div>
  );
}
