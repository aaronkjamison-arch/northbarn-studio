import { WORLD_ARCHETYPES } from '../world/worldArchetypes';
import { Accessible2DPad } from './a11y/Accessible2DPad';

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
  const toPct = (v: number) => 50 + v * 39;

  const cursorLeftPct = toPct(coords[0]);
  const cursorTopPct = 100 - toPct(coords[1]);

  const presets = WORLD_ARCHETYPES.map((arch) => {
    const isNear =
      Math.hypot(
        coords[0] - arch.latentCoords[0],
        coords[1] - arch.latentCoords[1]
      ) < 0.22;
    return {
      id: arch.id,
      label: arch.name.split(' ')[0] ?? arch.name,
      ariaLabel: `Snap world manifold to ${arch.name}`,
      coords: [arch.latentCoords[0], arch.latentCoords[1]] as [number, number],
      active: isNear,
    };
  });

  return (
    <Accessible2DPad
      groupLabel="2D Latent Biome Manifold"
      padLabel="2D Latent World Space Morphing Pad"
      value={coords}
      onChange={onChange}
      xRange={[-1, 1]}
      yRange={[-1, 1]}
      xLabel="X"
      yLabel="Y"
      step={0.14}
      fineStep={0.02}
      largeStep={0.3}
      invertY
      valueText={`X ${coords[0].toFixed(2)}, Y ${coords[1].toFixed(2)} — ${blendSummary}`}
      isDark={isDark}
      padTestId="latent-world-pad"
      padClassName={`relative w-full h-40 rounded-xl border border-border-control overflow-hidden cursor-crosshair select-none touch-none ${
        isDark ? 'bg-[#14171d]' : 'bg-slate-50'
      }`}
      clientToCoords={(rect, clientX, clientY) => {
        const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
        const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
        return [nx / 0.78, ny / 0.78];
      }}
      presets={presets}
      header={
        <div className="flex items-center justify-between gap-2 text-xs">
          <span
            className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}
          >
            2D Latent Biome Manifold
          </span>
          <span className="font-mono-tabular truncate max-w-[230px] text-text-muted">
            {blendSummary}
          </span>
        </div>
      }
    >
      <div
        aria-hidden="true"
        className={`absolute inset-x-0 top-1/2 h-px pointer-events-none ${
          isDark ? 'bg-slate-800' : 'bg-slate-200/90'
        }`}
      />
      <div
        aria-hidden="true"
        className={`absolute inset-y-0 left-1/2 w-px pointer-events-none ${
          isDark ? 'bg-slate-800' : 'bg-slate-200/90'
        }`}
      />

      {/* Subtle corner quadrant labels */}
      <span
        aria-hidden="true"
        className="absolute top-1.5 left-2 text-[10px] font-medium pointer-events-none text-text-muted"
      >
        Wild · Lush
      </span>
      <span
        aria-hidden="true"
        className="absolute top-1.5 right-2 text-[10px] font-medium pointer-events-none text-text-muted"
      >
        Monumental · Sky
      </span>
      <span
        aria-hidden="true"
        className="absolute bottom-1.5 left-2 text-[10px] font-medium pointer-events-none text-text-muted"
      >
        Wild · Volcanic
      </span>
      <span
        aria-hidden="true"
        className="absolute bottom-1.5 right-2 text-[10px] font-medium pointer-events-none text-text-muted"
      >
        Monumental · Arid
      </span>

      {/* Non-interactive visual seed world landmark pins (interactive preset buttons are siblings outside role="slider") */}
      {WORLD_ARCHETYPES.map((arch) => {
        const left = toPct(arch.latentCoords[0]);
        const top = 100 - toPct(arch.latentCoords[1]);
        const isNear =
          Math.hypot(
            coords[0] - arch.latentCoords[0],
            coords[1] - arch.latentCoords[1]
          ) < 0.22;
        return (
          <span
            key={arch.id}
            aria-hidden="true"
            style={{ left: `${left}%`, top: `${top}%` }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap pointer-events-none ${
              isNear
                ? isDark
                  ? 'bg-slate-100 text-slate-950 font-semibold'
                  : 'bg-slate-900 text-white font-semibold'
                : isDark
                  ? 'bg-[#1f242f]/90 text-slate-300'
                  : 'bg-white/90 text-slate-600'
            }`}
          >
            {arch.name.split(' ')[0]}
          </span>
        );
      })}

      {/* Active Latent Cursor Ring */}
      <div
        aria-hidden="true"
        style={{ left: `${cursorLeftPct}%`, top: `${cursorTopPct}%` }}
        className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-blue-600 bg-blue-600/15 pointer-events-none"
      />
    </Accessible2DPad>
  );
}
