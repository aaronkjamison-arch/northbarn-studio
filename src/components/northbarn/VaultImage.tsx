import React, { useEffect, useState } from 'react';

export interface VaultImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  /** Extra classes for the honest empty / broken placeholder box. */
  placeholderClassName?: string;
  /** Use a compact one-line label for tiny thumbnails. */
  compact?: boolean;
}

/**
 * Shows a vault sheet image only when a real image exists.
 * - No imageUrl -> honest "No image yet" tile.
 * - imageUrl fails to load -> honest "Image missing" tile.
 * Never substitutes a stock or hero picture.
 */
export function VaultImage({
  src,
  alt,
  className = 'w-full h-full object-cover',
  placeholderClassName = 'w-full h-full',
  compact = false,
}: VaultImageProps) {
  const cleanSrc = typeof src === 'string' ? src.trim() : '';
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [cleanSrc]);

  if (!cleanSrc || broken) {
    const label = !cleanSrc ? 'No image yet' : 'Image missing';
    return (
      <div
        role="img"
        aria-label={`${alt}: ${label}`}
        data-theme="dark"
        data-vault-image-state={!cleanSrc ? 'empty' : 'broken'}
        className={`${placeholderClassName} flex flex-col items-center justify-center gap-0.5 bg-[#0D0D12] border border-dashed border-[#3F3F46] text-center text-text-muted`}
      >
        <span className={compact ? 'text-[9px] font-semibold' : 'text-[11px] font-bold'}>
          {label}
        </span>
        {!compact && cleanSrc && (
          <span className="text-[10px] px-2 text-text-muted">
            Saved file could not be loaded.
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={cleanSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setBroken(true)}
    />
  );
}
