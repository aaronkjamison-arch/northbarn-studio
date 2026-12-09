import React, { useRef } from 'react';
import { SEED_ARCHETYPES } from '../engine/archetypes';

interface LatentManifoldPadProps {
  coords: [number, number];
  onChange: (coords: [number, number]) => void;
  blendSummary: string;
  isDark?: boolean;
}

export function LatentManifoldPad({
  coords,
  onChange,
  blendSummary,
  isDark = false,
}: LatentManifoldPadProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    onChange([
      Math.max(-1, Math.min(1, Number(nx.toFixed(2)))),
      Math.max(-1, Math.min(1, Number(ny.toFixed(2)))),
    ]);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    updateFromClient(e.clientX, e.clientY);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  // Remap [-1, 1] into [10%, 90%] padding zone so edge anchors & labels never clip
  const toPctX = (v: number) => 10 + ((v + 1) * 0.5) * 80;
  const toPctY = (v: number) => 12 + ((1 - v) * 0.5) * 76;

  const pctX = toPctX(coords[0]);
  const pctY = toPctY(coords[1]);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className={`font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
          Semantic Manifold
        </span>
        <span className={`font-mono-tabular ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          z = ({coords[0].toFixed(2)}, {coords[1].toFixed(2)})
        </span>
      </div>

      <div
        ref={padRef}
        role="slider"
        tabIndex={0}
        aria-label="2D Latent Semantic Space"
        aria-valuetext={blendSummary}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onKeyDown={(e) => {
          const step = 0.12;
          if (e.key === 'ArrowRight') onChange([Math.min(1, coords[0] + step), coords[1]]);
          if (e.key === 'ArrowLeft') onChange([Math.max(-1, coords[0] - step), coords[1]]);
          if (e.key === 'ArrowUp') onChange([coords[0], Math.min(1, coords[1] + step)]);
          if (e.key === 'ArrowDown') onChange([coords[0], Math.max(-1, coords[1] - step)]);
        }}
        className={`relative h-36 w-full rounded-xl border cursor-crosshair overflow-hidden select-none focus-visible:outline-2 focus-visible:outline-blue-600 ${
          isDark
            ? 'border-slate-700 bg-[#14171d]'
            : 'border-slate-200 bg-slate-50'
        }`}
        data-testid="latent-manifold-pad"
      >
        <svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
          <line
            x1="50%"
            y1="0"
            x2="50%"
            y2="100%"
            stroke={isDark ? '#334155' : '#cbd5e1'}
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <line
            x1="0"
            y1="50%"
            x2="100%"
            y2="50%"
            stroke={isDark ? '#334155' : '#cbd5e1'}
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <circle
            cx="50%"
            cy="50%"
            r="34%"
            fill="none"
            stroke={isDark ? '#252c39' : '#e2e8f0'}
            strokeWidth="1"
          />
          <line
            x1={`${pctX}%`}
            y1="0"
            x2={`${pctX}%`}
            y2="100%"
            stroke="#3b82f6"
            strokeOpacity="0.28"
            strokeWidth="1"
          />
          <line
            x1="0"
            y1={`${pctY}%`}
            x2="100%"
            y2={`${pctY}%`}
            stroke="#3b82f6"
            strokeOpacity="0.28"
            strokeWidth="1"
          />
        </svg>

        {/* Corner quadrant micro-cues placed far from anchor nodes */}
        <span
          className={`absolute top-1.5 left-2 text-[9px] font-medium pointer-events-none ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Organic · Aerial
        </span>
        <span
          className={`absolute top-1.5 right-2 text-[9px] font-medium pointer-events-none ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Mechanical · Aerial
        </span>
        <span
          className={`absolute bottom-1.5 left-2 text-[9px] font-medium pointer-events-none ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Organic · Grounded
        </span>
        <span
          className={`absolute bottom-1.5 right-2 text-[9px] font-medium pointer-events-none ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        >
          Mechanical · Grounded
        </span>

        {/* Archetype Anchor Points */}
        {SEED_ARCHETYPES.map((arch) => {
          const ax = toPctX(arch.latentCoords[0]);
          const ay = toPctY(arch.latentCoords[1]);
          const labelAbove = arch.latentCoords[1] < -0.5;
          return (
            <button
              key={arch.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange([arch.latentCoords[0], arch.latentCoords[1]]);
              }}
              style={{ left: `${ax}%`, top: `${ay}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2 group flex flex-col items-center rounded-full focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400 focus-visible:outline-offset-2 cursor-pointer"
              aria-label={`Snap latent space to ${arch.name}`}
            >
              {labelAbove && (
                <span
                  className={`mb-1 text-[10px] font-medium whitespace-nowrap px-1 rounded ${
                    isDark
                      ? 'text-slate-300 group-hover:text-white bg-[#14171d]/90'
                      : 'text-slate-600 group-hover:text-slate-950 bg-slate-50/90'
                  }`}
                >
                  {arch.name.split(' ')[0]}
                </span>
              )}
              <span
                className={`w-2.5 h-2.5 rounded-full border-2 shadow-xs transition-transform group-hover:scale-125 ${
                  isDark
                    ? 'bg-slate-400 group-hover:bg-white border-[#14171d]'
                    : 'bg-slate-500 group-hover:bg-slate-900 border-white'
                }`}
              />
              {!labelAbove && (
                <span
                  className={`mt-1 text-[10px] font-medium whitespace-nowrap px-1 rounded ${
                    isDark
                      ? 'text-slate-300 group-hover:text-white bg-[#14171d]/90'
                      : 'text-slate-600 group-hover:text-slate-950 bg-slate-50/90'
                  }`}
                >
                  {arch.name.split(' ')[0]}
                </span>
              )}
            </button>
          );
        })}

        {/* Active Latent Cursor Ring (hollow center preserves anchor legibility) */}
        <div
          style={{ left: `${pctX}%`, top: `${pctY}%` }}
          className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-blue-500 bg-blue-500/15 shadow-sm pointer-events-none"
        />
      </div>

      <p className={`text-xs truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
        {blendSummary}
      </p>
    </div>
  );
}
