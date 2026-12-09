import React from 'react';

export interface ColorSwatchButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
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
 * Shared circular material/color swatch button enforcing a 24x24 CSS px target
 * (WCAG 2.2 SC 2.5.8 / Technique C42) with reduced-motion support.
 */
export const ColorSwatchButton: React.FC<ColorSwatchButtonProps> = ({
  type = 'button',
  color,
  selected = false,
  selectedClassName = 'ring-2 ring-blue-600 ring-offset-1 border-white',
  unselectedClassName = 'border-slate-300',
  className = '',
  style,
  'aria-pressed': ariaPressed,
  ...rest
}) => {
  return (
    <button
      type={type}
      aria-pressed={ariaPressed ?? selected}
      style={{ backgroundColor: color, ...style }}
      className={`inline-flex items-center justify-center min-h-6 min-w-6 h-6 w-6 rounded-full border shrink-0 cursor-pointer transition-transform hover:scale-110 motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky,#38bdf8)] disabled:cursor-not-allowed ${
        selected ? selectedClassName : unselectedClassName
      } ${className}`.trim()}
      {...rest}
    />
  );
};
