import React, { useEffect, useRef } from 'react';

export function resolveMainLandmarkId(
  workspace: string
): 'studio-main' | 'loom-main' {
  return workspace === 'hub' ? 'studio-main' : 'loom-main';
}

export function focusMainLandmark(
  targetId: string,
  doc:
    | {
        getElementById: (id: string) => {
          focus?: () => void;
          hasAttribute?: (name: string) => boolean;
          setAttribute?: (name: string, value: string) => void;
        } | null;
        activeElement?: unknown;
      }
    | undefined = typeof document !== 'undefined' ? document : undefined
): boolean {
  if (!doc) return false;
  const target = doc.getElementById(targetId);
  if (!target || typeof target.focus !== 'function') return false;
  if (
    typeof target.hasAttribute === 'function' &&
    typeof target.setAttribute === 'function' &&
    !target.hasAttribute('tabindex')
  ) {
    target.setAttribute('tabindex', '-1');
  }
  if (doc.activeElement !== target) {
    target.focus();
  }
  return true;
}

/**
 * Moves keyboard focus to the active `<main>` landmark whenever a route or
 * studio stage changes, while skipping the initial page load so mount never
 * steals focus unexpectedly (WCAG 2.2 SC 2.4.3 / Technique G59).
 */
export function useRouteMainFocus(
  transitionKey: string,
  targetId: string
): void {
  const previousKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (previousKeyRef.current === null) {
      previousKeyRef.current = transitionKey;
      return;
    }
    if (previousKeyRef.current === transitionKey) {
      return;
    }
    previousKeyRef.current = transitionKey;
    focusMainLandmark(targetId);
  }, [transitionKey, targetId]);
}

export interface StudioPageShellProps {
  studioName: string;
  projectTitle: string;
  activeStage: number;
  totalStages: number;
  stageTitle: string;
  children?: React.ReactNode;
  className?: string;
}

/**
 * Shared semantic `<main id="studio-main" tabIndex={-1}>` landmark and compact
 * single-row visible `<h1>` header strip for isolated North Barn studios.
 * Keeps existing `<h2>` stage headings cleanly nested underneath.
 */
export function StudioPageShell({
  studioName,
  projectTitle,
  activeStage,
  totalStages,
  stageTitle,
  children,
  className = '',
}: StudioPageShellProps) {
  useRouteMainFocus(`${studioName}:${activeStage}`, 'studio-main');

  return (
    <main
      id="studio-main"
      tabIndex={-1}
      className={`flex-1 min-w-0 min-h-0 overflow-y-auto bg-[var(--color-surface-canvas)] text-[var(--color-ink-primary)] px-4 sm:px-6 py-5 space-y-5 ${className}`.trim()}
    >
      <div className="max-w-7xl mx-auto w-full flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[var(--border-divider)]">
        <h1 className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[var(--color-ink-primary)] leading-tight break-words">
          {studioName} — {projectTitle}
        </h1>
        <p className="text-xs font-medium text-[var(--color-text-muted)] tabular-nums break-words">
          Stage {activeStage} of {totalStages} · {stageTitle}
        </p>
      </div>
      <div className="max-w-7xl mx-auto w-full space-y-5">{children}</div>
    </main>
  );
}
