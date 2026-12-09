import React from 'react';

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
