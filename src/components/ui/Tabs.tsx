import React, {
  createContext,
  useContext,
  useId,
  useMemo,
  useRef,
} from 'react';

export type TabsDirection = 'ltr' | 'rtl';

export interface TabsContextValue {
  activeValue: string;
  onValueChange: (value: string) => void;
  getTabId: (value: string) => string;
  getPanelId: (value: string) => string;
  keepMounted: boolean;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext(componentName: string): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) {
    throw new Error(`${componentName} must be rendered inside <Tabs>.`);
  }
  return ctx;
}

/**
 * Resolves a tab value through an optional alias map (e.g. `geology` -> `latent`
 * in `WorldDock.tsx`).
 */
export function resolveTabValue(
  value: string,
  valueAliases?: Readonly<Record<string, string>>
): string {
  if (!valueAliases) return value;
  return valueAliases[value] ?? value;
}

/**
 * Pure keyboard navigation helper for horizontal `role="tablist"` controls.
 * Supports ArrowLeft, ArrowRight, Home, and End with wrap-around and RTL awareness.
 */
export function resolveNextTabIndex(
  currentIndex: number,
  count: number,
  key: string,
  dir: TabsDirection = 'ltr'
): number | null {
  if (count <= 0) return null;
  const normalizedIndex =
    currentIndex < 0 || currentIndex >= count ? 0 : currentIndex;
  const isRtl = dir === 'rtl';

  switch (key) {
    case 'ArrowRight':
      return isRtl
        ? (normalizedIndex - 1 + count) % count
        : (normalizedIndex + 1) % count;
    case 'ArrowLeft':
      return isRtl
        ? (normalizedIndex + 1) % count
        : (normalizedIndex - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

export interface TabsProps {
  value: string;
  onValueChange: (value: string) => void;
  /** Optional alias map so legacy or secondary state values map cleanly to a tab ID. */
  valueAliases?: Readonly<Record<string, string>>;
  /**
   * When true, inactive TabPanel elements stay mounted with the HTML `hidden`
   * attribute and inactive tabs keep `aria-controls`. When false (default),
   * inactive panels unmount and inactive tabs omit `aria-controls` so no
   * dangling ID references exist in the DOM.
   */
  keepMounted?: boolean;
  children?: React.ReactNode;
}

export const Tabs: React.FC<TabsProps> = ({
  value,
  onValueChange,
  valueAliases,
  keepMounted = false,
  children,
}) => {
  const baseId = useId();
  const activeValue = resolveTabValue(value, valueAliases);

  const ctx = useMemo<TabsContextValue>(
    () => ({
      activeValue,
      onValueChange,
      getTabId: (tabValue: string) => `${baseId}-tab-${tabValue}`,
      getPanelId: (panelValue: string) => `${baseId}-panel-${panelValue}`,
      keepMounted,
    }),
    [activeValue, onValueChange, baseId, keepMounted]
  );

  return <TabsContext.Provider value={ctx}>{children}</TabsContext.Provider>;
};

export interface TabListProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'role'> {
  dir?: TabsDirection;
}

export const TabList: React.FC<TabListProps> = ({
  onKeyDown,
  dir,
  children,
  ...rest
}) => {
  const { onValueChange } = useTabsContext('TabList');
  const listRef = useRef<HTMLDivElement | null>(null);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;

    const listEl = listRef.current;
    if (!listEl) return;

    const tabs = Array.from(
      listEl.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]:not([disabled]):not([aria-disabled="true"])'
      )
    );
    if (tabs.length === 0) return;

    const targetTab = (event.target as HTMLElement | null)?.closest?.(
      '[role="tab"]'
    ) as HTMLButtonElement | null;
    const currentIndex = targetTab ? tabs.indexOf(targetTab) : -1;
    if (currentIndex === -1) return;

    let resolvedDir: TabsDirection = dir ?? 'ltr';
    if (!dir) {
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        resolvedDir =
          window.getComputedStyle(listEl).direction === 'rtl' ? 'rtl' : 'ltr';
      } else {
        resolvedDir =
          listEl.closest?.('[dir]')?.getAttribute('dir') === 'rtl'
            ? 'rtl'
            : 'ltr';
      }
    }

    const nextIndex = resolveNextTabIndex(
      currentIndex,
      tabs.length,
      event.key,
      resolvedDir
    );
    if (nextIndex === null) return;

    event.preventDefault();
    const nextTab = tabs[nextIndex];
    const nextValue = nextTab.dataset.tabValue;
    nextTab.focus();
    if (nextValue !== undefined) {
      onValueChange(nextValue);
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      dir={dir}
      onKeyDown={handleKeyDown}
      {...rest}
    >
      {children}
    </div>
  );
};

export interface TabProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'type' | 'role' | 'value' | 'aria-selected' | 'aria-controls' | 'tabIndex'
  > {
  value: string;
}

export const Tab: React.FC<TabProps> = ({
  value,
  onClick,
  children,
  ...rest
}) => {
  const { activeValue, onValueChange, getTabId, getPanelId, keepMounted } =
    useTabsContext('Tab');
  const isSelected = activeValue === value;

  return (
    <button
      type="button"
      role="tab"
      id={getTabId(value)}
      data-tab-value={value}
      aria-selected={isSelected}
      aria-controls={isSelected || keepMounted ? getPanelId(value) : undefined}
      tabIndex={isSelected ? 0 : -1}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          onValueChange(value);
        }
      }}
      {...rest}
    >
      {children}
    </button>
  );
};

export interface TabPanelProps
  extends Omit<
    React.HTMLAttributes<HTMLDivElement>,
    'role' | 'id' | 'aria-labelledby'
  > {
  /**
   * Single tab value or list of tab values served by this panel (useful when
   * multiple sub-step tabs share one rendered panel container).
   */
  value: string | readonly string[];
}

export const TabPanel: React.FC<TabPanelProps> = ({
  value,
  children,
  ...rest
}) => {
  const { activeValue, getTabId, getPanelId, keepMounted } =
    useTabsContext('TabPanel');

  const isSelected = Array.isArray(value)
    ? value.includes(activeValue)
    : activeValue === value;

  if (!isSelected && !keepMounted) {
    return null;
  }

  const matchedKey = Array.isArray(value)
    ? value.includes(activeValue)
      ? activeValue
      : value[0]
    : value;

  return (
    <div
      role="tabpanel"
      id={getPanelId(matchedKey)}
      aria-labelledby={getTabId(matchedKey)}
      hidden={!isSelected || undefined}
      {...rest}
    >
      {children}
    </div>
  );
};
