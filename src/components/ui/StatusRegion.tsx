import React from 'react';

export type StatusRegionVariant = 'status' | 'alert' | 'log';

export interface StatusRegionProps extends React.HTMLAttributes<HTMLElement> {
  variant: StatusRegionVariant;
  as?: 'div' | 'p' | 'span';
  /**
   * When true and `children` is empty, applies zero-margin layout styling
   * (`!m-0`) so pre-mounted live regions do not add stray vertical gaps inside
   * Tailwind `space-y-*` stacks while staying mounted in the DOM (never
   * `display: none` or `hidden`).
   */
  collapseWhenEmpty?: boolean;
  children?: React.ReactNode;
}

export function isStatusRegionContentEmpty(children: React.ReactNode): boolean {
  if (children === null || children === undefined || typeof children === 'boolean') {
    return true;
  }
  if (typeof children === 'string') {
    return children.trim().length === 0;
  }
  if (Array.isArray(children)) {
    return children.every((child) => isStatusRegionContentEmpty(child));
  }
  return false;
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
  collapseWhenEmpty = false,
  className,
  children,
  ...rest
}) => {
  const ariaProps = VARIANT_ARIA_PROPS[variant];
  const Component = as;
  const isEmpty = isStatusRegionContentEmpty(children);
  const resolvedClassName =
    collapseWhenEmpty && isEmpty
      ? [className, '!m-0'].filter(Boolean).join(' ')
      : className;

  return (
    <Component {...ariaProps} className={resolvedClassName} {...rest}>
      {children}
    </Component>
  );
};
