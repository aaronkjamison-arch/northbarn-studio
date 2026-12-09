import { useEffect } from 'react';

export interface StudioTitleContext {
  workspace: 'hub' | 'asset' | 'world' | 'engine';
  activeRoute: 'hub' | 'film' | 'game' | 'app';
  projectTitle?: string;
  activeStage?: number;
  totalStages?: number;
  stageTitle?: string;
  assetName?: string;
  worldTitle?: string;
  engineName?: string;
  engineMode?: 'hbhl' | 'ecs';
}

const STUDIO_DISPLAY_NAMES: Record<'film' | 'game' | 'app', string> = {
  film: 'Music & Video Studio',
  game: 'Game Studio',
  app: 'App & Web Studio',
};

/**
 * Formats a concise, descriptive document title for WCAG 2.4.2 (Page Titled)
 * across the Unified Hub, isolated studios, and 3D workbenches.
 */
export function formatStudioDocumentTitle(ctx: StudioTitleContext): string {
  if (ctx.workspace === 'hub') {
    if (ctx.activeRoute === 'hub') {
      return 'Unified Studio Hub — North Barn Studio';
    }
    const studioName = STUDIO_DISPLAY_NAMES[ctx.activeRoute];
    const project = ctx.projectTitle?.trim();
    const stagePart =
      typeof ctx.activeStage === 'number' && typeof ctx.totalStages === 'number'
        ? ` (Stage ${ctx.activeStage} of ${ctx.totalStages})`
        : '';
    return project
      ? `${studioName} — ${project}${stagePart} | North Barn Studio`
      : `${studioName}${stagePart} | North Barn Studio`;
  }

  if (ctx.workspace === 'asset') {
    const name = ctx.assetName?.trim() || '3D Sculpt & Rig';
    return `${name} — 3D Sculpt & Rig | North Barn Studio`;
  }

  if (ctx.workspace === 'world') {
    const title = ctx.worldTitle?.trim() || '3D Cinema Stage';
    return `${title} — 3D Cinema Stage | North Barn Studio`;
  }

  const engineName = ctx.engineName?.trim() || '3D Game Engine';
  const modeLabel = ctx.engineMode === 'ecs' ? 'ECS 3D Engine' : '60Hz Game Engine';
  return `${engineName} — ${modeLabel} | North Barn Studio`;
}

/**
 * Dynamically updates `document.title` whenever the active studio, route,
 * project, or stage changes (WCAG 2.4.2).
 */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (title && document.title !== title) {
      document.title = title;
    }
  }, [title]);
}
