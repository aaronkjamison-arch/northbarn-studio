import React from 'react';

export interface IconButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name is required for icon-only buttons. */
  'aria-label': string;
}

/**
 * Shared icon-only button primitive enforcing a minimum 24x24 CSS px target
 * (WCAG 2.2 SC 2.5.8 / Technique C42) while preserving caller theme tokens.
 */
export const IconButton: React.FC<IconButtonProps> = ({
  type = 'button',
  className = '',
  children,
  ...rest
}) => {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center min-h-6 min-w-6 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky,#38bdf8)] disabled:cursor-not-allowed ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
};
