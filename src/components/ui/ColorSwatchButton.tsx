import React from 'react';

export interface ColorSwatchButtonProps
  extends React.ComponentPropsWithRef<'button'> {
  /** CSS color string applied as the swatch fill. */
  color: string;
  /** Accessible name describing the swatch material or color. */
  'aria-label': string;
  /** Whether this swatch is currently active/selected. */
  selected?: boolean;
  /** Optional class override when selected. */
  selectedClassName?: string;
  /** Optional class override when unselected. */
  unselectedClassName?: string;
}

/**
 * Shared circular material/color swatch button enforcing a 44x44 CSS px hit
 * target (DESIGN.md §3.1 / WCAG 2.2 SC 2.5.8) around a 24x24px swatch circle
 * with >=3:1 boundary contrast and reduced-motion support.
 */
export const ColorSwatchButton: React.FC<ColorSwatchButtonProps> = ({
  type = 'button',
  color,
  selected = false,
  selectedClassName = 'ring-2 ring-blue-600 ring-offset-1 border-white',
  unselectedClassName = 'border-[var(--color-border-control,#64748b)]',
  className = '',
  style,
  'aria-pressed': ariaPressed,
  ...rest
}) => {
  return (
    <button
      type={type}
      aria-pressed={ariaPressed ?? selected}
      style={style}
      className={`group inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2.5 rounded-full shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky,#38bdf8)] disabled:opacity-40 disabled:cursor-not-allowed ${className}`.trim()}
      {...rest}
    >
      <span
        aria-hidden="true"
        style={{ backgroundColor: color }}
        className={`h-6 w-6 rounded-full border transition-transform group-enabled:group-hover:scale-110 motion-reduce:transition-none motion-reduce:group-hover:scale-100 ${
          selected ? selectedClassName : unselectedClassName
        }`.trim()}
      />
    </button>
  );
};
