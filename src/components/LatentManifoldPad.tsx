import { SEED_ARCHETYPES } from '../engine/archetypes';
import { Accessible2DPad } from './a11y/Accessible2DPad';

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
  // Remap [-1, 1] into [10%, 90%] padding zone so edge anchors & labels never clip
  const toPctX = (v: number) => 10 + ((v + 1) * 0.5) * 80;
  const toPctY = (v: number) => 12 + ((1 - v) * 0.5) * 76;

  const pctX = toPctX(coords[0]);
  const pctY = toPctY(coords[1]);

  const presets = SEED_ARCHETYPES.map((arch) => {
    const isNear =
      Math.hypot(
        coords[0] - arch.latentCoords[0],
        coords[1] - arch.latentCoords[1]
      ) < 0.22;
    return {
      id: arch.id,
      label: arch.name.split(' ')[0] ?? arch.name,
      ariaLabel: `Snap latent space to ${arch.name}`,
      coords: [arch.latentCoords[0], arch.latentCoords[1]] as [number, number],
      active: isNear,
    };
  });

  return (
    <Accessible2DPad
      groupLabel="Semantic Manifold 2D Latent Space"
      padLabel="2D Latent Semantic Space"
      value={coords}
      onChange={onChange}
      xRange={[-1, 1]}
      yRange={[-1, 1]}
      xLabel="X"
      yLabel="Y"
      step={0.12}
      fineStep={0.02}
      largeStep={0.3}
      invertY
      valueText={`X ${coords[0].toFixed(2)}, Y ${coords[1].toFixed(2)} — ${blendSummary}`}
      isDark={isDark}
      padTestId="latent-manifold-pad"
      padClassName={`relative h-36 w-full rounded-xl border border-border-control cursor-crosshair overflow-hidden select-none touch-none ${
        isDark ? 'bg-[#14171d]' : 'bg-slate-50'
      }`}
      presets={presets}
      header={
        <div className="flex items-center justify-between text-xs">
          <span
            className={`font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}
          >
            Semantic Manifold
          </span>
          <span className="font-mono-tabular text-text-muted">
            z = ({coords[0].toFixed(2)}, {coords[1].toFixed(2)})
          </span>
        </div>
      }
      footer={
        <p className="text-xs truncate text-text-muted">{blendSummary}</p>
      }
    >
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        aria-hidden="true"
      >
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
        aria-hidden="true"
        className="absolute top-1.5 left-2 text-[9px] font-medium pointer-events-none text-text-muted"
      >
        Organic · Aerial
      </span>
      <span
        aria-hidden="true"
        className="absolute top-1.5 right-2 text-[9px] font-medium pointer-events-none text-text-muted"
      >
        Mechanical · Aerial
      </span>
      <span
        aria-hidden="true"
        className="absolute bottom-1.5 left-2 text-[9px] font-medium pointer-events-none text-text-muted"
      >
        Organic · Grounded
      </span>
      <span
        aria-hidden="true"
        className="absolute bottom-1.5 right-2 text-[9px] font-medium pointer-events-none text-text-muted"
      >
        Mechanical · Grounded
      </span>

      {/* Non-interactive visual archetype landmark indicators (interactive preset buttons are siblings outside role="slider") */}
      {SEED_ARCHETYPES.map((arch) => {
        const ax = toPctX(arch.latentCoords[0]);
        const ay = toPctY(arch.latentCoords[1]);
        const labelAbove = arch.latentCoords[1] < -0.5;
        return (
          <div
            key={arch.id}
            aria-hidden="true"
            style={{ left: `${ax}%`, top: `${ay}%` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center pointer-events-none"
          >
            {labelAbove && (
              <span
                className={`mb-1 text-[10px] font-medium whitespace-nowrap px-1 rounded ${
                  isDark
                    ? 'text-slate-300 bg-[#14171d]/90'
                    : 'text-slate-600 bg-slate-50/90'
                }`}
              >
                {arch.name.split(' ')[0]}
              </span>
            )}
            <span
              className={`w-2.5 h-2.5 rounded-full border-2 shadow-xs ${
                isDark
                  ? 'bg-slate-400 border-[#14171d]'
                  : 'bg-slate-500 border-white'
              }`}
            />
            {!labelAbove && (
              <span
                className={`mt-1 text-[10px] font-medium whitespace-nowrap px-1 rounded ${
                  isDark
                    ? 'text-slate-300 bg-[#14171d]/90'
                    : 'text-slate-600 bg-slate-50/90'
                }`}
              >
                {arch.name.split(' ')[0]}
              </span>
            )}
          </div>
        );
      })}

      {/* Active Latent Cursor Ring (hollow center preserves anchor legibility) */}
      <div
        aria-hidden="true"
        style={{ left: `${pctX}%`, top: `${pctY}%` }}
        className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-blue-500 bg-blue-500/15 shadow-sm pointer-events-none"
      />
    </Accessible2DPad>
  );
}
