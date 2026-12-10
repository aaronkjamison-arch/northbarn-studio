import React from 'react';

export type CompactPillButtonProps = React.ComponentPropsWithRef<'button'> & {
  /**
   * Optional pressed state for toggle pill buttons, setting `aria-pressed`.
   */
  pressed?: boolean;
  /**
   * Optional screen-reader-only context appended after visible button text
   * (WCAG 2.2 SC 2.5.3 Label in Name / Technique G208) so the computed
   * accessible name begins with the exact visible label.
   */
  srContext?: string;
};

/**
 * Shared compact pill button primitive enforcing a minimum 44px height and
 * 44px width (DESIGN.md §3.1 / WCAG 2.2 SC 2.5.8) with horizontal padding.
 */
export const CompactPillButton: React.FC<CompactPillButtonProps> = ({
  type = 'button',
  className = '',
  pressed,
  srContext,
  children,
  'aria-pressed': ariaPressed,
  ...rest
}) => {
  const trimmedSrContext = srContext?.trim();
  const resolvedAriaPressed = pressed !== undefined ? pressed : ariaPressed;
  return (
    <button
      type={type}
      aria-pressed={resolvedAriaPressed}
      className={`inline-flex items-center justify-center gap-1 min-h-[44px] min-w-[44px] px-2.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky,#38bdf8)] disabled:opacity-40 disabled:cursor-not-allowed ${className}`.trim()}
      {...rest}
    >
      {children}
      {trimmedSrContext ? (
        <span className="sr-only"> {trimmedSrContext}</span>
      ) : null}
    </button>
  );
};
