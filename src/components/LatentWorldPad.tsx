import React, { useRef } from 'react';
import { WORLD_ARCHETYPES } from '../world/worldArchetypes';

interface LatentWorldPadProps {
  coords: [number, number];
  onChange: (coords: [number, number]) => void;
  blendSummary: string;
  isDark?: boolean;
}

export function LatentWorldPad({
  coords,
  onChange,
  blendSummary,
  isDark = false,
}: LatentWorldPadProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const toPct = (v: number) => 50 + v * 39;

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const cx = Math.max(-1, Math.min(1, nx / 0.78));
    const cy = Math.max(-1, Math.min(1, ny / 0.78));
    onChange([Number(cx.toFixed(2)), Number(cy.toFixed(2))]);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClient(e.clientX, e.clientY);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClient(e.clientX, e.clientY);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const cursorLeftPct = toPct(coords[0]);
  const cursorTopPct = 100 - toPct(coords[1]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
          2D Latent Biome Manifold
        </span>
        <span
          className={`font-mono-tabular truncate max-w-[230px] ${
            isDark ? 'text-slate-400' : 'text-slate-500'
          }`}
        >
          {blendSummary}
        </span>
      </div>

      <div
        ref={padRef}
        role="slider"
        tabIndex={0}
        aria-label="2D Latent World Space Morphing Pad"
        aria-valuetext={blendSummary}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={(e) => {
          const step = 0.14;
          if (e.key === 'ArrowRight') onChange([Math.min(1, coords[0] + step), coords[1]]);
          if (e.key === 'ArrowLeft') onChange([Math.max(-1, coords[0] - step), coords[1]]);
          if (e.key === 'ArrowUp') onChange([coords[0], Math.min(1, coords[1] + step)]);
          if (e.key === 'ArrowDown') onChange([coords[0], Math.max(-1, coords[1] - step)]);
        }}
        className={`relative w-full h-40 rounded-xl border overflow-hidden cursor-crosshair select-none touch-none focus-visible:outline-2 focus-visible:outline-blue-600 ${
          isDark
            ? 'bg-[#14171d] border-slate-700'
            : 'bg-slate-50 border-slate-200/90'
        }`}
      >
        <div
          aria-hidden="true"
          className={`absolute inset-x-0 top-1/2 h-px ${
            isDark ? 'bg-slate-800' : 'bg-slate-200/90'
          }`}
        />
        <div
          aria-hidden="true"
          className={`absolute inset-y-0 left-1/2 w-px ${
            isDark ? 'bg-slate-800' : 'bg-slate-200/90'
          }`}
        />

        {/* Subtle corner quadrant labels */}
        <span
          aria-hidden="true"
          className={`absolute top-1.5 left-2 text-[10px] font-medium pointer-events-none ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Wild · Lush
        </span>
        <span
          aria-hidden="true"
          className={`absolute top-1.5 right-2 text-[10px] font-medium pointer-events-none ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Monumental · Sky
        </span>
        <span
          aria-hidden="true"
          className={`absolute bottom-1.5 left-2 text-[10px] font-medium pointer-events-none ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Wild · Volcanic
        </span>
        <span
          aria-hidden="true"
          className={`absolute bottom-1.5 right-2 text-[10px] font-medium pointer-events-none ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Monumental · Arid
        </span>

        {/* Seed World Anchors */}
        {WORLD_ARCHETYPES.map((arch) => {
          const left = toPct(arch.latentCoords[0]);
          const top = 100 - toPct(arch.latentCoords[1]);
          const isNear =
            Math.hypot(coords[0] - arch.latentCoords[0], coords[1] - arch.latentCoords[1]) <
            0.22;
          return (
            <button
              key={arch.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange([arch.latentCoords[0], arch.latentCoords[1]]);
              }}
              style={{ left: `${left}%`, top: `${top}%` }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                isNear
                  ? isDark
                    ? 'bg-slate-100 text-slate-950 font-semibold'
                    : 'bg-slate-900 text-white font-semibold'
                  : isDark
                    ? 'bg-[#1f242f]/90 text-slate-300 hover:text-white'
                    : 'bg-white/90 text-slate-600 hover:text-slate-950'
              }`}
            >
              {arch.name.split(' ')[0]}
            </button>
          );
        })}

        {/* Active Latent Cursor Ring */}
        <div
          aria-hidden="true"
          style={{ left: `${cursorLeftPct}%`, top: `${cursorTopPct}%` }}
          className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-blue-600 bg-blue-600/15 pointer-events-none"
        />
      </div>
    </div>
  );
}
