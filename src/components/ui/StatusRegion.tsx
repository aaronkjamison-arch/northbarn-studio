import React from 'react';

export type StatusRegionVariant = 'status' | 'alert' | 'log';

export interface StatusRegionProps extends React.HTMLAttributes<HTMLElement> {
  variant: StatusRegionVariant;
  as?: 'div' | 'p' | 'span';
  children?: React.ReactNode;
}

const VARIANT_ARIA_PROPS: Record<
  StatusRegionVariant,
  {
    role: 'status' | 'alert' | 'log';
    'aria-live': 'polite' | 'assertive';
    'aria-atomic'?: 'true';
    'aria-relevant'?: 'additions text';
  }
> = {
  status: {
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
  },
  alert: {
    role: 'alert',
    'aria-live': 'assertive',
    'aria-atomic': 'true',
  },
  log: {
    role: 'log',
    'aria-live': 'polite',
    'aria-relevant': 'additions text',
  },
};

/**
 * Pre-mounted ARIA live region primitive for dynamic status messages, error
 * alerts, and streaming chat logs. Keep mounted in the DOM before text
 * populates so NVDA, JAWS, and VoiceOver register the container beforehand.
 */
export const StatusRegion: React.FC<StatusRegionProps> = ({
  variant,
  as = 'div',
  children,
  ...rest
}) => {
  const ariaProps = VARIANT_ARIA_PROPS[variant];
  const Component = as;

  return (
    <Component {...ariaProps} {...rest}>
      {children}
    </Component>
  );
};
