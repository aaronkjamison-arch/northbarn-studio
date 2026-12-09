import React from 'react';

export interface WaveformScrubberSliderProps {
  /** Normalized RMS bar amplitudes (0..1), rendered decoratively beneath the range slider. */
  bars: number[];
  /** Current playhead position in seconds. */
  value: number;
  /** Minimum scrub position in seconds (default 0). */
  min?: number;
  /** Maximum scrub position in seconds. */
  max: number;
  /** Keyboard/input step in seconds (default 1). */
  step?: number;
  /** Called when the user scrubs via pointer, touch, or keyboard. */
  onChange: (nextSec: number) => void;
  /** Accessible name for the slider control. */
  ariaLabel?: string;
  /** Formats the human-readable timecode announced via aria-valuetext. */
  formatValueText?: (valueSec: number, maxSec: number) => string;
  /** Optional disabled state. */
  disabled?: boolean;
  /** Optional extra classes on the outer container. */
  className?: string;
}

export function formatWaveformTimecode(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

/**
 * Accessible audio waveform scrubber: a single full-width native `<input type="range">`
 * layered over decorative `aria-hidden="true"` RMS bars and a 24x24px visual thumb.
 * Satisfies WCAG 2.2 SC 2.5.8 (Target Size Minimum), SC 2.1.1 (Keyboard: 1 Tab stop
 * with ArrowLeft, ArrowRight, Home, End), and SC 4.1.2 (Name, Role, Value).
 */
export const WaveformScrubberSlider: React.FC<WaveformScrubberSliderProps> = ({
  bars,
  value,
  min = 0,
  max,
  step = 1,
  onChange,
  ariaLabel = 'Song Beat Waveform Scrubber',
  formatValueText,
  disabled = false,
  className = '',
}) => {
  const safeMin = Number.isFinite(min) ? min : 0;
  const safeMax = Number.isFinite(max) ? Math.max(safeMin, max) : safeMin;
  const clampedValue = Math.min(
    safeMax,
    Math.max(safeMin, Number.isFinite(value) ? value : safeMin)
  );
  const span = safeMax - safeMin;
  const progressRatio = span > 0 ? (clampedValue - safeMin) / span : 0;
  const progressPct = Math.max(0, Math.min(100, progressRatio * 100));

  const valueText = formatValueText
    ? formatValueText(clampedValue, safeMax)
    : `${formatWaveformTimecode(clampedValue)} of ${formatWaveformTimecode(safeMax)}`;

  return (
    <div
      className={`relative h-14 w-full rounded-xl bg-[#09090B] border border-[var(--border-hairline)] px-3 flex items-center select-none overflow-hidden focus-within:border-[#38BDF8] ${className}`.trim()}
    >
      {/* Center zero-line */}
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-[var(--border-hairline)] pointer-events-none"
      />

      {/* Decorative RMS waveform bars (non-interactive) */}
      <div
        aria-hidden="true"
        className="w-full h-full py-2 flex items-center justify-between gap-0.5 pointer-events-none relative z-0"
      >
        {bars.map((amp, idx) => {
          const barSec =
            bars.length > 0 ? Math.round((idx / bars.length) * safeMax) : safeMin;
          const passed = barSec <= clampedValue;
          const heightPct = Math.max(12, Math.round(amp * 88));
          return (
            <div
              key={idx}
              style={{ height: `${heightPct}%` }}
              className={`flex-1 rounded-full transition-colors motion-reduce:transition-none ${
                passed ? 'bg-[#F59E0B]' : 'bg-[var(--border-hairline)]'
              }`}
            />
          );
        })}
      </div>

      {/* Single native range input for 1-Tab-stop keyboard, pointer, and touch scrubbing */}
      <input
        type="range"
        min={safeMin}
        max={safeMax}
        step={step}
        value={clampedValue}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-valuetext={valueText}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (Number.isFinite(next)) {
            onChange(next);
          }
        }}
        className="peer absolute inset-0 z-20 m-0 h-full w-full min-h-6 cursor-pointer opacity-0 forced-colors:opacity-100 disabled:cursor-not-allowed"
      />

      {/* Visual playhead hairline & 24x24px amber thumb tracking the native input */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-3 right-3 z-10 flex items-center peer-focus-visible:[&_.waveform-scrubber-thumb]:ring-2 peer-focus-visible:[&_.waveform-scrubber-thumb]:ring-[#38BDF8] peer-focus-visible:[&_.waveform-scrubber-thumb]:ring-offset-1 peer-focus-visible:[&_.waveform-scrubber-thumb]:ring-offset-[#09090B]"
      >
        <div
          style={{ left: `${progressPct}%` }}
          className="absolute top-0 bottom-0 w-px bg-[#F59E0B]"
        />
        <div
          style={{ left: `${progressPct}%` }}
          className="waveform-scrubber-thumb absolute -translate-x-1/2 h-6 w-6 min-h-6 min-w-6 rounded-full bg-[#F59E0B] border-2 border-[#F4F4F5] shadow-sm transition-transform duration-75 motion-reduce:transition-none"
        />
      </div>
    </div>
  );
};
