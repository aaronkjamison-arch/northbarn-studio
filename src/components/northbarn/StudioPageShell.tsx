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
      className={`flex-1 min-w-0 min-h-0 overflow-y-auto bg-[#09090B] text-[#F4F4F5] px-4 py-4 space-y-4 ${className}`.trim()}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 pb-1.5 border-b border-[#252530]/70">
        <h1 className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[#F4F4F5] leading-tight break-words">
          {studioName} — {projectTitle}
        </h1>
        <p className="text-xs font-medium text-[#A1A1AA] tabular-nums break-words">
          Stage {activeStage} of {totalStages} · {stageTitle}
        </p>
      </div>
      {children}
    </main>
  );
}
