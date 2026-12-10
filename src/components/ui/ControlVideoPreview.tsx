import React, { useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';
import { ToggleButton } from './ToggleButton';

export interface ControlVideoPreviewProps {
  src: string;
  label: string;
  videoClassName?: string;
  containerClassName?: string;
  buttonClassName?: string;
  /** Optional override for deterministic SSR/test rendering. */
  reducedMotionOverride?: boolean;
}

/**
 * Accessible control-video preview wrapper that satisfies WCAG 2.2 SC 2.2.2
 * (Techniques G4 & G186):
 * - Starts paused when `prefers-reduced-motion: reduce` is active.
 * - Exposes native `<video controls>` plus a 44px+ keyboard `ToggleButton`
 *   with `aria-pressed` synchronized to playback state.
 */
export const ControlVideoPreview: React.FC<ControlVideoPreviewProps> = ({
  src,
  label,
  videoClassName = 'h-16 aspect-video rounded-lg border border-[var(--border-hairline)] object-cover bg-black shrink-0',
  containerClassName = 'flex flex-wrap items-center gap-2.5',
  buttonClassName = 'min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[#17171F] border border-[#38BDF8]/60 hover:border-[#38BDF8] text-[11px] font-bold text-[#E0F2FE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] shrink-0',
  reducedMotionOverride,
}) => {
  const hookReducedMotion = usePrefersReducedMotion();
  const prefersReducedMotion = reducedMotionOverride ?? hookReducedMotion;
  const [isPaused, setIsPaused] = useState<boolean>(prefersReducedMotion);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (prefersReducedMotion) {
      videoRef.current?.pause();
      setIsPaused(true);
    }
  }, [prefersReducedMotion]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (isPaused || prefersReducedMotion) {
      video.pause();
      return;
    }
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        setIsPaused(true);
      });
    }
  }, [isPaused, prefersReducedMotion, src]);

  const handleTogglePlayback = () => {
    const video = videoRef.current;
    if (isPaused) {
      setIsPaused(false);
      if (video) {
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            setIsPaused(true);
          });
        }
      }
      return;
    }
    video?.pause();
    setIsPaused(true);
  };

  return (
    <div className={containerClassName}>
      <video
        ref={videoRef}
        src={src}
        controls
        loop
        muted
        playsInline
        autoPlay={!prefersReducedMotion}
        aria-label={label}
        onPlay={() => setIsPaused(false)}
        onPause={() => setIsPaused(true)}
        className={videoClassName}
      />
      <ToggleButton
        pressed={isPaused}
        onClick={handleTogglePlayback}
        aria-label={isPaused ? `Play ${label}` : `Pause ${label}`}
        className={buttonClassName}
      >
        {isPaused ? '▶ Play preview' : '⏸ Pause preview'}
      </ToggleButton>
    </div>
  );
};
