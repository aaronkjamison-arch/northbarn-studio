import React from 'react';

export interface ResponsiveAppShellProps
  extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Lock desktop viewport height (`md:h-dvh md:overflow-hidden`) for 3D WebGL
   * workbench splits while allowing natural vertical scroll at narrow widths
   * and 200% zoom (WCAG 1.4.4, 1.4.10).
   */
  lockDesktopHeight?: boolean;
  children?: React.ReactNode;
}

export function ResponsiveAppShell({
  lockDesktopHeight = false,
  className = '',
  children,
  ...rest
}: ResponsiveAppShellProps) {
  return (
    <div
      {...rest}
      className={`min-h-screen min-h-dvh w-full overflow-x-clip flex flex-col ${
        lockDesktopHeight ? 'md:h-dvh md:overflow-hidden' : ''
      } ${className}`.trim()}
    >
      {children}
    </div>
  );
}

export interface ResponsiveTopBarProps
  extends React.HTMLAttributes<HTMLElement> {
  children?: React.ReactNode;
}

/**
 * Semantic `<header>` landmark that wraps cleanly on 320px viewports and at
 * 200% browser zoom without clipping or sticking over content.
 */
export function ResponsiveTopBar({
  className = '',
  children,
  ...rest
}: ResponsiveTopBarProps) {
  return (
    <header
      {...rest}
      className={`w-full shrink-0 min-h-14 py-2 flex flex-wrap items-center justify-between gap-2 ${className}`.trim()}
    >
      {children}
    </header>
  );
}

type ViewportOverlayFrameBaseProps = Omit<
  React.HTMLAttributes<HTMLElement>,
  'aria-label' | 'aria-labelledby'
> & {
  children?: React.ReactNode;
};

type ViewportOverlayFrameLandmarkName =
  | { 'aria-label': string; 'aria-labelledby'?: never }
  | { 'aria-labelledby': string; 'aria-label'?: never };

export type ViewportOverlayFrameProps =
  | (ViewportOverlayFrameBaseProps &
      ViewportOverlayFrameLandmarkName & {
        as?: 'aside';
      })
  | (ViewportOverlayFrameBaseProps & {
      as: 'div' | 'section';
      'aria-label'?: string;
      'aria-labelledby'?: string;
    });

/**
 * Viewport-clamped overlay/dock container ensuring panels never exceed
 * viewport width or height at 320px width or 200% zoom.
 * Enforces an accessible name (`aria-label` or `aria-labelledby`) at compile
 * time whenever rendered as an `<aside>` landmark (default).
 */
export function ViewportOverlayFrame({
  as = 'aside',
  className = '',
  children,
  ...rest
}: ViewportOverlayFrameProps) {
  const Component = as;
  return (
    <Component
      {...rest}
      className={`max-w-full max-h-[calc(100vh-2rem)] max-h-[calc(100dvh-2rem)] flex flex-col ${className}`.trim()}
    >
      {children}
    </Component>
  );
}
