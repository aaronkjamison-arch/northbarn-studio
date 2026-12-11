import React, { useEffect, useRef, useState } from 'react';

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

/**
 * Pure predicate used by StatusRegion's dev-only invariant guard to detect
 * post-mount variant mutations (which change ARIA role / aria-live and cause
 * NVDA, JAWS, and VoiceOver to drop announcements).
 */
export function shouldWarnStatusRegionVariantMutation(
  initialVariant: StatusRegionVariant,
  currentVariant: StatusRegionVariant
): boolean {
  return initialVariant !== currentVariant;
}

function isDevEnvironment(): boolean {
  const metaEnv = (import.meta as { env?: { DEV?: boolean } }).env;
  if (metaEnv && typeof metaEnv.DEV === 'boolean') {
    return metaEnv.DEV;
  }
  return typeof process === 'undefined' || process.env?.NODE_ENV !== 'production';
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
  const initialVariantRef = useRef<StatusRegionVariant>(variant);
  const warnedVariantMutationRef = useRef(false);

  useEffect(() => {
    if (
      shouldWarnStatusRegionVariantMutation(initialVariantRef.current, variant) &&
      !warnedVariantMutationRef.current &&
      isDevEnvironment()
    ) {
      warnedVariantMutationRef.current = true;
      console.warn(
        `[StatusRegion] variant changed from "${initialVariantRef.current}" to "${variant}" after mount. ` +
          'Mutating live region roles/aria-live causes screen readers to drop announcements. ' +
          'Use <StatusAlertPair> to pre-mount separate polite status and assertive alert regions.'
      );
    }
  }, [variant]);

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

export interface StatusAlertPairProps {
  /** Content rendered inside the pre-mounted polite `variant="status"` region. */
  status?: React.ReactNode;
  /** Content rendered inside the pre-mounted assertive `variant="alert"` region. */
  alert?: React.ReactNode;
  statusAs?: 'div' | 'p' | 'span';
  alertAs?: 'div' | 'p' | 'span';
  statusClassName?: string;
  alertClassName?: string;
  statusTestId?: string;
  alertTestId?: string;
}

/**
 * Dual-channel live region helper that always pre-mounts one polite
 * `variant="status"` and one assertive `variant="alert"` `StatusRegion` with
 * `collapseWhenEmpty`. Prevents dynamic `variant` mutation (WCAG SC 4.1.3 / F103)
 * while adding zero stray vertical gaps in Tailwind `space-y-*` stacks.
 */
export const StatusAlertPair: React.FC<StatusAlertPairProps> = ({
  status = null,
  alert = null,
  statusAs = 'div',
  alertAs = 'div',
  statusClassName,
  alertClassName,
  statusTestId,
  alertTestId,
}) => (
  <>
    <StatusRegion
      variant="status"
      as={statusAs}
      collapseWhenEmpty
      className={statusClassName}
      data-testid={statusTestId}
    >
      {status}
    </StatusRegion>
    <StatusRegion
      variant="alert"
      as={alertAs}
      collapseWhenEmpty
      className={alertClassName}
      data-testid={alertTestId}
    >
      {alert}
    </StatusRegion>
  </>
);

export function formatFilterResultAnnouncement(
  count: number,
  itemLabel: string,
  itemLabelPlural?: string
): string {
  const plural = itemLabelPlural ?? `${itemLabel}s`;
  const noun = count === 1 ? itemLabel : plural;
  return `Showing ${count} matching ${noun}.`;
}

export interface FilterResultStatusProps {
  /** Number of items currently matching the active filter. */
  count: number;
  /** True when a search query or non-default filter is active. */
  isFiltered: boolean;
  /** Singular noun for count announcements (e.g., "permanent rule"). */
  itemLabel: string;
  /** Optional plural noun override (defaults to `${itemLabel}s`). */
  itemLabelPlural?: string;
  /** Optional visible empty-state message or custom React node when `count === 0`. */
  emptyMessage?: React.ReactNode;
  /** Optional callback to render a Reset Filters action in the visible empty state. */
  onReset?: () => void;
  /** Label for the optional reset button (defaults to "Reset Filters"). */
  resetLabel?: string;
  /** Debounce delay in ms for rapid filter/search updates (defaults to 250ms). */
  debounceMs?: number;
  className?: string;
  'data-testid'?: string;
}

/**
 * Pre-mounted polite status region for live-filtered lists. Debounces rapid
 * count updates while typing and announces either a screen-reader-only match
 * count (when filtered and non-empty) or a visible empty-state notice (when
 * `count === 0`), matching AgentManualModal.tsx.
 */
export const FilterResultStatus: React.FC<FilterResultStatusProps> = ({
  count,
  isFiltered,
  itemLabel,
  itemLabelPlural,
  emptyMessage,
  onReset,
  resetLabel = 'Reset Filters',
  debounceMs = 250,
  className,
  'data-testid': testId,
}) => {
  const [announced, setAnnounced] = useState<{ count: number; isFiltered: boolean }>(() => ({
    count,
    isFiltered,
  }));

  useEffect(() => {
    if (announced.count === count && announced.isFiltered === isFiltered) {
      return;
    }
    if (debounceMs <= 0) {
      setAnnounced({ count, isFiltered });
      return;
    }
    const timer = setTimeout(() => {
      setAnnounced({ count, isFiltered });
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [count, isFiltered, debounceMs, announced.count, announced.isFiltered]);

  const plural = itemLabelPlural ?? `${itemLabel}s`;
  const resolvedEmptyMessage =
    emptyMessage ?? `No matching ${plural} found.`;

  return (
    <StatusRegion
      variant="status"
      collapseWhenEmpty
      className={className}
      data-testid={testId}
    >
      {announced.count === 0 ? (
        typeof resolvedEmptyMessage === 'string' ? (
          <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 text-center space-y-2.5">
            <p className="text-xs text-[var(--color-text-muted)]">
              {resolvedEmptyMessage}
            </p>
            {onReset && (
              <button
                type="button"
                onClick={onReset}
                className="min-h-[44px] px-4 rounded-lg bg-[var(--color-accent-sky)] text-[var(--color-accent-sky-on-fill)] text-xs font-bold studio-focus-ring"
              >
                {resetLabel}
              </button>
            )}
          </div>
        ) : (
          resolvedEmptyMessage
        )
      ) : announced.isFiltered ? (
        <p className="sr-only">
          {formatFilterResultAnnouncement(announced.count, itemLabel, itemLabelPlural)}
        </p>
      ) : null}
    </StatusRegion>
  );
};
