import React from 'react';

export type CompactPillButtonProps =
  React.ButtonHTMLAttributes<HTMLButtonElement>;

/**
 * Shared compact pill button primitive enforcing a minimum 24px height and
 * 24px width (WCAG 2.2 SC 2.5.8 / Technique C42) with horizontal padding.
 */
export const CompactPillButton: React.FC<CompactPillButtonProps> = ({
  type = 'button',
  className = '',
  children,
  ...rest
}) => {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1 min-h-6 min-w-6 px-2.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky,#38bdf8)] disabled:cursor-not-allowed ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
};
