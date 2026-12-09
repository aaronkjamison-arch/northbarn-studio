import { useEffect, useMemo, useRef, useState } from 'react';
import {
  STUDIO_STAGE_DEFINITIONS,
  type DirectorMode,
  type IsolatedStudioRoomState,
  type SnapDockTabId,
  type VaultEntitySheet,
} from '../../hub/northBarnStudioStore';
import {
  uploadVaultImageFile,
  VAULT_SAVE_ERROR_EVENT,
  type VaultSaveErrorDetail,
} from '../../hub/studioSqlitePersistence';
import { VaultImage } from './VaultImage';
import { StudioPageShell } from './StudioPageShell';
import { ToggleButton } from '../ui/ToggleButton';
import { Tabs, TabList, Tab, TabPanel } from '../ui/Tabs';

export const DEFAULT_APP_ACCENT_HEX = '#F59E0B';
const STRICT_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export type SvgBadgeShape = 'hex' | 'shield' | 'circle';

export function escapeHtmlSvg(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeAccentHex(
  value: string | null | undefined,
  fallback: string = DEFAULT_APP_ACCENT_HEX
): string {
  const safeFallback = STRICT_HEX_COLOR_RE.test(fallback)
    ? fallback
    : DEFAULT_APP_ACCENT_HEX;
  if (typeof value !== 'string') {
    return safeFallback;
  }
  return STRICT_HEX_COLOR_RE.test(value) ? value : safeFallback;
}

export type WcagContrastGrade = 'AAA' | 'AA' | 'AA Large' | 'Fail';

export interface WcagContrastCheck {
  foreground: string;
  background: string;
  ratio: number;
  grade: WcagContrastGrade;
  passesAa: boolean;
}

export interface AppThemeContrastAudit {
  accentHex: string;
  obsidianDarkText: WcagContrastCheck;
  sunlightPaperText: WcagContrastCheck;
  accentCtaButton: WcagContrastCheck;
  accentOnDark: WcagContrastCheck;
  accentOnLight: WcagContrastCheck;
}

/**
 * Computes WCAG 2.1/2.2 relative luminance for a `#RRGGBB` sRGB color.
 */
export function computeRelativeLuminance(hex: string): number {
  const safe = sanitizeAccentHex(hex);
  const r = parseInt(safe.slice(1, 3), 16) / 255;
  const g = parseInt(safe.slice(3, 5), 16) / 255;
  const b = parseInt(safe.slice(5, 7), 16) / 255;
  const linearize = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/**
 * Computes WCAG 2.1/2.2 contrast ratio `(L1 + 0.05) / (L2 + 0.05)` between two `#RRGGBB` colors.
 */
export function computeWcagContrastRatio(hexA: string, hexB: string): number {
  const lumA = computeRelativeLuminance(hexA);
  const lumB = computeRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function classifyWcagContrast(ratio: number): WcagContrastGrade {
  if (ratio >= 7) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  if (ratio >= 3) return 'AA Large';
  return 'Fail';
}

export function getWcagGradeTextColorClass(grade: WcagContrastGrade): string {
  if (grade === 'AAA' || grade === 'AA') return 'text-[#34D399]';
  if (grade === 'AA Large') return 'text-[#F59E0B]';
  return 'text-[#F87171]';
}

function buildContrastCheck(
  foreground: string,
  background: string
): WcagContrastCheck {
  const ratio = computeWcagContrastRatio(foreground, background);
  return {
    foreground,
    background,
    ratio,
    grade: classifyWcagContrast(ratio),
    passesAa: ratio >= 4.5,
  };
}

/**
 * Computes live WCAG contrast metrics for the App & Web Studio Dual-Theme tokens
 * and the active `appAccentHex`.
 */
export function computeAppThemeContrastAudit(
  appAccentHex?: string | null
): AppThemeContrastAudit {
  const accentHex = sanitizeAccentHex(appAccentHex);
  return {
    accentHex,
    obsidianDarkText: buildContrastCheck('#F4F5F7', '#0B0E14'),
    sunlightPaperText: buildContrastCheck('#111827', '#F4F5F7'),
    accentCtaButton: buildContrastCheck('#09090B', accentHex),
    accentOnDark: buildContrastCheck(accentHex, '#0B0E14'),
    accentOnLight: buildContrastCheck(accentHex, '#F4F5F7'),
  };
}

export interface RequiredContrastFailure {
  id: 'obsidian-text' | 'sunlight-text' | 'accent-cta' | 'accent-dark';
  label: string;
  check: WcagContrastCheck;
}

/**
 * Returns every required WCAG AA (>= 4.5:1) contrast check that currently fails
 * for the active Dual-Theme contract. `accentOnLight` is audited in Stage 6 as
 * advisory because Sunlight Paper buttons pair `accentHex` fills with `#09090B`
 * dark ink (`accentCtaButton`) rather than placing raw accent text on `#F4F5F7`.
 */
export function getRequiredContrastFailures(
  audit: AppThemeContrastAudit
): RequiredContrastFailure[] {
  const requiredChecks: RequiredContrastFailure[] = [
    {
      id: 'obsidian-text',
      label: 'Obsidian Dark Text (#F4F5F7 on #0B0E14)',
      check: audit.obsidianDarkText,
    },
    {
      id: 'sunlight-text',
      label: 'Sunlight Paper Text (#111827 on #F4F5F7)',
      check: audit.sunlightPaperText,
    },
    {
      id: 'accent-cta',
      label: `CTA Button Ink (#09090B on ${audit.accentHex})`,
      check: audit.accentCtaButton,
    },
    {
      id: 'accent-dark',
      label: `Accent on Obsidian Dark (${audit.accentHex} on #0B0E14)`,
      check: audit.accentOnDark,
    },
  ];
  return requiredChecks.filter((entry) => !entry.check.passesAa);
}

export function buildAppBrandSvgMarkup(options: {
  appAccentHex?: string | null;
  appSvgBadgeText?: string | null;
  svgShape: SvgBadgeShape;
}): string {
  const accent = sanitizeAccentHex(options.appAccentHex);
  const badge = escapeHtmlSvg((options.appSvgBadgeText || 'NORTH BARN').slice(0, 22));
  const outerPath =
    options.svgShape === 'hex'
      ? '<polygon points="60,8 106,34 106,86 60,112 14,86 14,34" fill="#0B0E14" stroke="' +
        accent +
        '" stroke-width="4"/>'
      : options.svgShape === 'shield'
        ? '<path d="M60 10 L104 28 V62 C104 88 84 106 60 114 C36 106 16 88 16 62 V28 Z" fill="#0B0E14" stroke="' +
          accent +
          '" stroke-width="4"/>'
        : '<circle cx="60" cy="60" r="48" fill="#0B0E14" stroke="' +
          accent +
          '" stroke-width="4"/>';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">${outerPath}<path d="M36 74 L60 34 L84 74 Z" fill="none" stroke="${accent}" stroke-width="3.5"/><circle cx="60" cy="62" r="7" fill="${accent}"/><text x="60" y="96" text-anchor="middle" fill="#F4F4F5" font-family="sans-serif" font-size="8" font-weight="700">${badge}</text></svg>`;
}

export interface SvgRasterizeImage {
  onload: ((...args: never[]) => unknown) | null;
  onerror: ((...args: never[]) => unknown) | null;
  src: string;
}

export interface SvgRasterizeCanvasContext {
  clearRect: (x: number, y: number, w: number, h: number) => void;
  drawImage: (
    image: CanvasImageSource,
    dx: number,
    dy: number,
    dw: number,
    dh: number
  ) => void;
}

export interface SvgRasterizeCanvas {
  width: number;
  height: number;
  getContext: (contextId: '2d') => SvgRasterizeCanvasContext | null;
  toDataURL: (type: 'image/png') => string;
}

export interface SvgRasterizeDeps {
  width?: number;
  height?: number;
  createImage?: () => SvgRasterizeImage;
  createCanvas?: () => SvgRasterizeCanvas;
}

const PNG_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

/**
 * Rasterizes an inline `data:image/svg+xml` URL onto a 120×120 offscreen HTML canvas into
 * a `data:image/png;base64,...` URL accepted by `validateContinuityImageUrl`
 * (keeping `sqliteHubDb.ts` strict PNG/JPEG/WEBP-only for XSS safety).
 */
export async function rasterizeSvgDataUrlToPng(
  svgDataUrl: string,
  deps: SvgRasterizeDeps = {}
): Promise<string> {
  if (
    typeof svgDataUrl !== 'string' ||
    !svgDataUrl.startsWith('data:image/svg+xml')
  ) {
    throw new Error('Expected an inline SVG data URL to rasterize.');
  }

  const width = deps.width ?? 120;
  const height = deps.height ?? 120;

  const createImage: () => SvgRasterizeImage =
    deps.createImage ??
    (() => {
      if (typeof Image === 'undefined') {
        throw new Error(
          'Browser Image API is unavailable to rasterize SVG vector into PNG.'
        );
      }
      return new Image();
    });

  const createCanvas: () => SvgRasterizeCanvas =
    deps.createCanvas ??
    (() => {
      if (typeof document === 'undefined') {
        throw new Error(
          'Browser Canvas API is unavailable to rasterize SVG vector into PNG.'
        );
      }
      return document.createElement('canvas');
    });

  const img = await new Promise<SvgRasterizeImage>((resolve, reject) => {
    const image = createImage();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error('Failed to decode SVG vector for PNG rasterization.'));
    image.src = svgDataUrl;
  });

  const canvas = createCanvas();
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error(
      'Canvas 2D context is unavailable to rasterize SVG vector into PNG.'
    );
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(img as unknown as CanvasImageSource, 0, 0, width, height);

  const pngDataUrl = canvas.toDataURL('image/png');
  if (!PNG_DATA_URL_RE.test(pngDataUrl)) {
    throw new Error(
      'Canvas rasterization did not produce a valid PNG data URL.'
    );
  }
  return pngDataUrl;
}

export function buildDualThemeBundleHtml(options: {
  projectTitle: string;
  appAccentHex?: string | null;
  appHeadline: string;
  storyOrConceptText: string;
  appPrimaryCta: string;
  appSvgBadgeText?: string | null;
  svgShape: SvgBadgeShape;
}): string {
  const safeAccent = sanitizeAccentHex(options.appAccentHex);
  const svgMarkup = buildAppBrandSvgMarkup({
    appAccentHex: safeAccent,
    appSvgBadgeText: options.appSvgBadgeText,
    svgShape: options.svgShape,
  });
  const safeTitle = escapeHtmlSvg(options.projectTitle);
  const safeHeadline = escapeHtmlSvg(options.appHeadline);
  const safeConcept = escapeHtmlSvg(options.storyOrConceptText);
  const safeCta = escapeHtmlSvg(options.appPrimaryCta);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  :root { --bg: #0B0E14; --surface: #141923; --ink: #F4F5F7; --muted: #9CA3AF; --accent: ${safeAccent}; }
  @media (prefers-color-scheme: light) {
    :root { --bg: #F4F5F7; --surface: #FFFFFF; --ink: #111827; --muted: #4B5563; }
  }
  body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--ink); padding: 2rem; }
  .card { max-width: 680px; margin: 0 auto; background: var(--surface); border-radius: 16px; padding: 2rem; border: 1px solid rgba(128,128,128,0.22); }
  .cta { background: var(--accent); color: #09090B; border: 0; border-radius: 10px; padding: 12px 20px; font-weight: 700; cursor: pointer; }
</style>
</head>
<body>
  <main class="card">
    ${svgMarkup}
    <h1>${safeHeadline}</h1>
    <p>${safeConcept}</p>
    <button class="cta">${safeCta}</button>
  </main>
</body>
</html>`;
}

export interface AppWebStudioWorkspaceProps {
  room: IsolatedStudioRoomState;
  onUpdateRoom: (patch: Partial<IsolatedStudioRoomState>) => void;
  onSelectDirectorMode: (mode: DirectorMode) => void;
  onOpenSnapTab: (tab: SnapDockTabId) => void;
  onAskJarvisQuickPrompt: (prompt: string) => void;
  onAutoFinishAllStages: () => void;
  onApproveCurrentStage: () => void;
  onBounceBackStage: (targetStage: number, revisionNote: string) => void;
  onAddVaultEntity: (entity: Omit<VaultEntitySheet, 'id' | 'studioId'>) => void;
  onRemoveVaultEntity?: (entityId: string) => void;
  onTogglePinVaultEntity?: (entityId: string) => void;
  onInspectVaultEntity?: (entity: VaultEntitySheet) => void;
}

const CONNECTED_APP_SCREENS = [
  {
    id: 'nav_workspace',
    menuLabel: 'Workspace',
    title: '1. Field Checklist & Offline Tasks',
    connectsTo: 'Syncs straight to IndexedDB & Cloud Vault',
  },
  {
    id: 'nav_inventory',
    menuLabel: 'Saved Vault',
    title: '2. Equipment & Brand Asset Library',
    connectsTo: 'Feeds Stage 2 SVG Vectors & Field Reports',
  },
  {
    id: 'nav_settings',
    menuLabel: 'Offline & Theme',
    title: '3. Dual-Theme & Offline Sync Controls',
    connectsTo: 'Switches #0B0E14 Dark / #F4F5F7 Sunlight',
  },
] as const;

export function AppWebStudioWorkspace({
  room,
  onUpdateRoom,
  onSelectDirectorMode,
  onOpenSnapTab,
  onAskJarvisQuickPrompt,
  onAutoFinishAllStages,
  onApproveCurrentStage,
  onBounceBackStage,
  onAddVaultEntity,
  onRemoveVaultEntity,
  onTogglePinVaultEntity,
  onInspectVaultEntity,
}: AppWebStudioWorkspaceProps) {
  const [svgShape, setSvgShape] = useState<SvgBadgeShape>('hex');
  const [uiStateMode, setUiStateMode] = useState<
    'populated' | 'empty' | 'loading' | 'error'
  >('populated');
  const [previewActiveMenu, setPreviewActiveMenu] = useState<
    'nav_workspace' | 'nav_inventory' | 'nav_settings'
  >('nav_workspace');
  const handlePreviewMenuChange = (value: string) => {
    if (
      value === 'nav_workspace' ||
      value === 'nav_inventory' ||
      value === 'nav_settings'
    ) {
      setPreviewActiveMenu(value);
    }
  };
  const [prototypeTasks, setPrototypeTasks] = useState([
    { id: 't1', title: 'Inspect North Barn solar battery bank', done: true },
    { id: 't2', title: 'Verify offline field manifest cache', done: false },
    { id: 't3', title: 'Export Dual-Theme client build bundle', done: false },
  ]);
  const [newTaskText, setNewTaskText] = useState('');
  const [previewCtaFeedback, setPreviewCtaFeedback] = useState<{
    surface: 'desktop_dark' | 'mobile_sunlight';
    menuLabel: string;
    count: number;
    message: string;
  } | null>(null);

  // Stage 2 App Vault upload form & SVG-to-PNG rasterize lock
  const [vaultAssetName, setVaultAssetName] = useState('');
  const [vaultAssetImageUrl, setVaultAssetImageUrl] = useState('');
  const [vaultImageBusy, setVaultImageBusy] = useState(false);
  const [vaultImageError, setVaultImageError] = useState<string | null>(null);
  const [svgLockBusy, setSvgLockBusy] = useState(false);
  const [svgLockError, setSvgLockError] = useState<string | null>(null);
  const [vaultSaveError, setVaultSaveError] = useState<string | null>(null);
  const vaultFileRef = useRef<HTMLInputElement | null>(null);

  const [bounceStage, setBounceStage] = useState(1);
  const [bounceNote, setBounceNote] = useState('');

  useEffect(() => {
    const onVaultSaveError = (evt: Event) => {
      const detail = (evt as CustomEvent<VaultSaveErrorDetail>).detail;
      if (!detail || detail.studioId !== 'app') return;
      setVaultSaveError(detail.message);
    };
    window.addEventListener(VAULT_SAVE_ERROR_EVENT, onVaultSaveError);
    return () =>
      window.removeEventListener(VAULT_SAVE_ERROR_EVENT, onVaultSaveError);
  }, []);

  const handleVaultImageUpload = async (file: File) => {
    if (vaultImageBusy) return;
    setVaultImageBusy(true);
    setVaultImageError(null);
    try {
      const savedUrl = await uploadVaultImageFile('app', file);
      setVaultAssetImageUrl(savedUrl);
      if (!vaultAssetName.trim() && file.name) {
        setVaultAssetName(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      setVaultImageError(
        err instanceof Error ? err.message : 'Image upload failed.'
      );
    } finally {
      setVaultImageBusy(false);
      if (vaultFileRef.current) vaultFileRef.current.value = '';
    }
  };

  const stageDef =
    STUDIO_STAGE_DEFINITIONS.app.find((s) => s.stage === room.activeStage) ??
    STUDIO_STAGE_DEFINITIONS.app[0];

  const safeAccentHex = useMemo(
    () => sanitizeAccentHex(room.appAccentHex),
    [room.appAccentHex]
  );

  const contrastAudit = useMemo(
    () => computeAppThemeContrastAudit(safeAccentHex),
    [safeAccentHex]
  );

  const requiredContrastFailures = useMemo(
    () => getRequiredContrastFailures(contrastAudit),
    [contrastAudit]
  );
  const hasRequiredContrastFailure = requiredContrastFailures.length > 0;

  const completedTasksCount = useMemo(
    () => prototypeTasks.filter((t) => t.done).length,
    [prototypeTasks]
  );

  const activePreviewScreen =
    CONNECTED_APP_SCREENS.find((s) => s.id === previewActiveMenu) ??
    CONNECTED_APP_SCREENS[0];

  const handlePreviewCtaClick = (
    surface: 'desktop_dark' | 'mobile_sunlight'
  ) => {
    const surfaceLabel =
      surface === 'desktop_dark'
        ? '16:9 Obsidian Dark'
        : '9:16 Sunlight Paper';
    setPreviewCtaFeedback((prev) => {
      const nextCount = (prev?.count ?? 0) + 1;
      return {
        surface,
        menuLabel: activePreviewScreen.menuLabel,
        count: nextCount,
        message: `Triggered "${room.appPrimaryCta}" on ${surfaceLabel} (${activePreviewScreen.menuLabel} tab · ${completedTasksCount}/${prototypeTasks.length} ${room.appOfflineReady ? 'offline tasks ready' : 'tasks checked (local)'} · interaction #${nextCount}).`,
      };
    });
  };

  const generatedSvgMarkup = useMemo(
    () =>
      buildAppBrandSvgMarkup({
        appAccentHex: safeAccentHex,
        appSvgBadgeText: room.appSvgBadgeText,
        svgShape,
      }),
    [safeAccentHex, room.appSvgBadgeText, svgShape]
  );

  const svgDataUrl = useMemo(
    () =>
      `data:image/svg+xml;utf8,${encodeURIComponent(generatedSvgMarkup)}`,
    [generatedSvgMarkup]
  );

  const handleLockSvgVector = async () => {
    if (svgLockBusy) return;
    setSvgLockBusy(true);
    setSvgLockError(null);
    try {
      const pngImageUrl = await rasterizeSvgDataUrlToPng(svgDataUrl);
      onAddVaultEntity({
        kind: 'vector',
        name: `${room.appSvgBadgeText || 'Brand'} (${svgShape.toUpperCase()} SVG)`,
        angleLabel: 'Rasterized PNG (120×120)',
        description:
          'Dual-theme tested brand vector rasterized to PNG from Stage 2 Vector Forge.',
        reasonWhy:
          'Mounted in App Header & PWA Manifest across Dark and Sunlight exports.',
        imageUrl: pngImageUrl,
        pinnedToWorldBible: true,
        sourceLabel: 'SVG Forge',
      });
    } catch (err) {
      setSvgLockError(
        err instanceof Error
          ? err.message
          : 'Failed to rasterize SVG vector into PNG.'
      );
    } finally {
      setSvgLockBusy(false);
    }
  };

  const handleDownloadBundle = () => {
    const htmlSpec = buildDualThemeBundleHtml({
      projectTitle: room.projectTitle,
      appAccentHex: safeAccentHex,
      appHeadline: room.appHeadline,
      storyOrConceptText: room.storyOrConceptText,
      appPrimaryCta: room.appPrimaryCta,
      appSvgBadgeText: room.appSvgBadgeText,
      svgShape,
    });
    const blob = new Blob([htmlSpec], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${room.projectTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}-dual-theme.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <StudioPageShell
      studioName="App & Web Studio"
      projectTitle={room.projectTitle}
      activeStage={room.activeStage}
      totalStages={7}
      stageTitle={stageDef.fullTitle}
    >
      {room.guideVisible && (
        <section
          aria-label="App and Web Studio Stage Guide"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-[11px] font-mono font-medium text-[var(--color-ink-primary)] tabular-nums">
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-primary)] shrink-0"
              />
              Step {room.activeStage} of 7
            </span>
            <strong className="font-display text-xs font-semibold text-[var(--color-ink-primary)]">
              {stageDef.fullTitle}
            </strong>
            <span className="text-xs text-[var(--color-text-muted)]">
              — {stageDef.coachSummary}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onSelectDirectorMode(
                  room.directorMode === 'co_direct' ? 'one_shot' : 'co_direct'
                )
              }
              className="min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-medium text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Mode: {room.directorMode === 'co_direct' ? 'Co-Direct' : 'One-Shot'}
            </button>
            <button
              type="button"
              onClick={() => onOpenSnapTab('jarvis')}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-container)]/60 text-xs font-semibold text-[var(--color-accent-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Plan With App Jarvis
            </button>
            <button
              type="button"
              onClick={onAutoFinishAllStages}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] hover:opacity-90 text-xs font-semibold transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Auto-Finish 1→7
            </button>
          </div>
        </section>
      )}

      {vaultSaveError && (
        <div
          role="alert"
          data-testid="app-vault-save-error"
          className="rounded-xl bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/70 px-4 py-2.5 text-xs text-[var(--color-status-danger-ink)] flex items-start justify-between gap-3"
        >
          <span>
            <strong className="font-bold">Vault sheet NOT saved:</strong>{' '}
            {vaultSaveError}
          </span>
          <button
            type="button"
            onClick={() => setVaultSaveError(null)}
            className="px-2 py-0.5 rounded bg-[var(--color-surface-high)] border border-[var(--color-status-danger)]/60 text-[11px] font-semibold text-[var(--color-status-danger-ink)] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* STAGE 1 — PRODUCT VISION, CONNECTED FLOW & DUAL-THEME TOKENS */}
      {room.activeStage === 1 && (
        <section
          data-stage-panel="1"
          aria-label="App Stage 1 — Vision, Flow and Dual-Theme Tokens"
          className="grid grid-cols-1 lg:grid-cols-12 gap-6"
        >
          <div className="lg:col-span-6 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4">
            <h2 className="font-display text-base font-semibold text-[var(--color-ink-primary)]">
              Full Multi-Screen Product Architecture &amp; Copy
            </h2>
            <div className="space-y-1.5">
              <label
                htmlFor="app-headline-input"
                className="text-xs text-[var(--color-text-muted)]"
              >
                Hero Value Headline
              </label>
              <input
                id="app-headline-input"
                type="text"
                value={room.appHeadline}
                onChange={(e) => onUpdateRoom({ appHeadline: e.target.value })}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="app-cta-input"
                  className="text-xs text-[var(--color-text-muted)]"
                >
                  Primary Action Button Label
                </label>
                <input
                  id="app-cta-input"
                  type="text"
                  value={room.appPrimaryCta}
                  onChange={(e) =>
                    onUpdateRoom({ appPrimaryCta: e.target.value })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="app-accent-select"
                  className="text-xs text-[var(--color-text-muted)]"
                >
                  Brand Accent Token
                </label>
                <select
                  id="app-accent-select"
                  value={safeAccentHex}
                  onChange={(e) =>
                    onUpdateRoom({
                      appAccentHex: sanitizeAccentHex(e.target.value),
                    })
                  }
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  <option value="#F59E0B">Warm Lantern Amber (#F59E0B)</option>
                  <option value="#38BDF8">Precision Sky (#38BDF8)</option>
                  <option value="#2DD4BF">Harbour Teal (#2DD4BF)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="app-concept-box"
                className="text-xs text-[var(--color-text-muted)]"
              >
                End-to-End Screens, Data Model &amp; Offline Rules
              </label>
              <textarea
                id="app-concept-box"
                rows={4}
                value={room.storyOrConceptText}
                onChange={(e) =>
                  onUpdateRoom({ storyOrConceptText: e.target.value })
                }
                className="w-full rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] p-3 text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                onOpenSnapTab('jarvis');
                onAskJarvisQuickPrompt(
                  'Expand our App & Web blueprint into a complete multi-screen architecture showing how navigation menus, forms, and offline persistence connect.'
                );
              }}
              className="w-full min-h-[40px] rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Ask App Jarvis to Map All Screens &amp; Menus →
            </button>
          </div>

          {/* Dual-Theme Contract Preview Swatches */}
          <div className="xl:col-span-6 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[var(--color-ink-primary)]">
                Dual-Theme Export Token Contract
              </h2>
              <span
                data-testid="app-stage1-cta-contrast-badge"
                className={`text-xs font-semibold tabular-nums ${getWcagGradeTextColorClass(
                  contrastAudit.accentCtaButton.grade
                )}`}
              >
                CTA Contrast {contrastAudit.accentCtaButton.ratio.toFixed(2)}:1{' '}
                {contrastAudit.accentCtaButton.grade}
              </span>
            </div>
            <p className="text-xs text-[var(--color-text-muted)]">
              Both Obsidian Dark (`#0B0E14`) and Sunlight Paper (`#F4F5F7`) are engineered and verified side-by-side for WCAG 2.2 AA contrast.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#0B0E14] border border-[#252530] p-4 space-y-2">
                <span className="text-[10px] font-mono text-[#38BDF8]">
                  THEME A · OBSIDIAN DARK (#0B0E14)
                </span>
                <h3 className="text-sm font-bold text-[#F4F5F7]">
                  {room.appHeadline}
                </h3>
                <p className="text-xs text-[#9CA3AF] line-clamp-2">
                  {room.storyOrConceptText}
                </p>
                <span
                  style={{ backgroundColor: safeAccentHex }}
                  className="inline-block px-3 py-1.5 rounded-lg text-[#09090B] text-xs font-bold"
                >
                  {room.appPrimaryCta}
                </span>
              </div>

              <div className="rounded-xl bg-[#F4F5F7] border border-[#D1D5DB] p-4 space-y-2 text-[#111827]">
                <span className="text-[10px] font-mono text-[#1D4ED8] font-bold">
                  THEME B · SUNLIGHT PAPER (#F4F5F7)
                </span>
                <h3 className="text-sm font-bold text-[#111827]">
                  {room.appHeadline}
                </h3>
                <p className="text-xs text-[#374151] line-clamp-2">
                  {room.storyOrConceptText}
                </p>
                <span
                  style={{ backgroundColor: safeAccentHex }}
                  className="inline-block px-3 py-1.5 rounded-lg text-[#09090B] text-xs font-bold"
                >
                  {room.appPrimaryCta}
                </span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* STAGE 2 — EDITABLE SVG BRAND VECTOR STUDIO & APP VAULT */}
      {room.activeStage === 2 && (
        <section
          data-stage-panel="2"
          aria-label="App Stage 2 — Editable SVG Brand Vectors and Reference Vault"
          className="grid grid-cols-1 lg:grid-cols-12 gap-4"
        >
          <div className="lg:col-span-6 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[var(--color-ink-primary)]">
              Editable Layered SVG Brand Vector Forge
            </h2>
            <div className="grid grid-cols-2 gap-3 items-center bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] rounded-xl p-4">
              <div className="flex flex-col items-center justify-center p-3 rounded-lg bg-[#0B0E14] border border-[#252530]">
                <img
                  src={svgDataUrl}
                  alt="SVG Brand Crest on Obsidian Dark"
                  className="h-24 w-24"
                />
                <span className="text-[10px] text-[#A1A1AA] mt-1">
                  On #0B0E14 Dark
                </span>
              </div>
              <div className="flex flex-col items-center justify-center p-3 rounded-lg bg-[#F4F5F7] border border-[#D1D5DB]">
                <img
                  src={svgDataUrl}
                  alt="SVG Brand Crest on Sunlight Paper"
                  className="h-24 w-24"
                />
                <span className="text-[10px] text-[#111827] font-semibold mt-1">
                  On #F4F5F7 Sunlight
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(['hex', 'shield', 'circle'] as const).map((shape) => (
                <ToggleButton
                  key={shape}
                  pressed={svgShape === shape}
                  onClick={() => setSvgShape(shape)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-bold uppercase border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                    svgShape === shape
                      ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                      : 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-ink-primary)]'
                  }`}
                >
                  {shape} Frame
                </ToggleButton>
              ))}
              <input
                type="text"
                value={room.appSvgBadgeText}
                onChange={(e) =>
                  onUpdateRoom({ appSvgBadgeText: e.target.value })
                }
                aria-label="SVG Vector Emblem Text"
                placeholder="SVG Emblem Label"
                className="flex-1 min-h-[36px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              />
            </div>

            {svgLockError && (
              <div
                role="alert"
                data-testid="app-svg-lock-error"
                className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/70 px-3 py-2 text-xs text-[var(--color-status-danger-ink)]"
              >
                <strong className="font-bold">SVG vector NOT saved:</strong>{' '}
                {svgLockError}
              </div>
            )}

            <button
              type="button"
              disabled={svgLockBusy}
              onClick={() => void handleLockSvgVector()}
              className="w-full min-h-[40px] rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              {svgLockBusy
                ? 'Rasterizing SVG to PNG…'
                : 'Lock SVG Vector Into App Continuity Vault →'}
            </button>
          </div>

          <div className="lg:col-span-6 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[var(--color-ink-primary)]">
              Isolated App Brand &amp; UI Vault ({room.vaultEntities.length}{' '}
              Assets)
            </h2>
            <div className="space-y-2.5">
              {room.vaultEntities.map((ent) => (
                <div
                  key={ent.id}
                  data-testid={`app-vault-card-${ent.id}`}
                  className="rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-14 w-14 rounded-lg overflow-hidden border border-[var(--border-hairline)] shrink-0">
                      <VaultImage src={ent.imageUrl} alt={ent.name} compact />
                    </div>
                    <div className="min-w-0">
                      <strong className="block text-xs text-[var(--color-ink-primary)] truncate">
                        {ent.name}
                      </strong>
                      <span className="text-[11px] text-[var(--color-accent-sky)]">
                        {ent.kind.toUpperCase()} · {ent.angleLabel}
                      </span>
                      <p className="text-[11px] text-[var(--color-text-muted)] line-clamp-2">
                        {ent.reasonWhy}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onInspectVaultEntity && (
                      <button
                        type="button"
                        aria-label={`Inspect ${ent.name}`}
                        onClick={() => onInspectVaultEntity(ent)}
                        className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-accent-amber-bg)] border border-[var(--color-accent-container)]/60 hover:border-[var(--color-accent-container)] text-xs font-semibold text-[var(--color-accent-amber-ink)] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                      >
                        Inspect
                      </button>
                    )}
                    {onTogglePinVaultEntity && (
                      <ToggleButton
                        pressed={ent.pinnedToWorldBible}
                        data-testid={`app-vault-pin-${ent.id}`}
                        aria-label={
                          ent.pinnedToWorldBible
                            ? `Unpin ${ent.name}`
                            : `Pin ${ent.name}`
                        }
                        onClick={() => onTogglePinVaultEntity(ent.id)}
                        className={`min-h-[44px] min-w-[44px] px-3 rounded-lg text-xs font-bold border transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                          ent.pinnedToWorldBible
                            ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                            : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] hover:border-[#F59E0B] text-[var(--color-ink-primary)]'
                        }`}
                      >
                        {ent.pinnedToWorldBible ? 'Pinned' : 'Pin'}
                      </ToggleButton>
                    )}
                    {onRemoveVaultEntity && (
                      <button
                        type="button"
                        data-testid={`app-vault-remove-${ent.id}`}
                        aria-label={`Remove ${ent.name}`}
                        onClick={() => onRemoveVaultEntity(ent.id)}
                        className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] hover:border-[var(--color-status-danger)] text-xs font-semibold text-[var(--color-ink-primary)] hover:text-[var(--color-status-danger-ink)] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-[var(--border-divider)] space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="h-12 w-12 rounded-lg overflow-hidden border border-[var(--border-hairline)] shrink-0">
                  <VaultImage
                    src={vaultAssetImageUrl}
                    alt="New app vault asset preview"
                    compact
                  />
                </div>
                <input
                  ref={vaultFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Upload app vault asset image"
                  hidden
                  data-testid="app-vault-image-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleVaultImageUpload(f);
                  }}
                />
                <button
                  type="button"
                  disabled={vaultImageBusy}
                  onClick={() => vaultFileRef.current?.click()}
                  className="min-h-[34px] px-3 rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-xs font-semibold text-[var(--color-ink-primary)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  {vaultImageBusy ? 'Uploading…' : 'Upload PNG / JPEG / WEBP'}
                </button>
                {vaultAssetImageUrl && (
                  <button
                    type="button"
                    onClick={() => setVaultAssetImageUrl('')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                  >
                    Clear Image
                  </button>
                )}
              </div>

              {vaultImageError && (
                <p
                  role="alert"
                  data-testid="app-vault-image-error"
                  className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/70 px-3 py-2 text-[11px] text-[var(--color-status-danger-ink)]"
                >
                  Image not saved: {vaultImageError}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={vaultAssetName}
                  onChange={(e) => setVaultAssetName(e.target.value)}
                  placeholder="New brand screenshot or UI reference..."
                  aria-label="New app vault asset name"
                  className="flex-1 min-w-[180px] min-h-[38px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!vaultAssetName.trim()) return;
                    onAddVaultEntity({
                      kind: 'prop',
                      name: vaultAssetName.trim(),
                      angleLabel: vaultAssetImageUrl
                        ? 'Uploaded Image'
                        : 'UI Reference',
                      description: 'Locked App Studio brand or screen reference.',
                      reasonWhy:
                        'Referenced across Dual-Theme layouts and Stage 7 screening.',
                      imageUrl: vaultAssetImageUrl,
                      pinnedToWorldBible: true,
                      sourceLabel: vaultAssetImageUrl
                        ? 'App Vault Upload'
                        : 'App Vault',
                    });
                    setVaultAssetName('');
                    setVaultAssetImageUrl('');
                  }}
                  className="min-h-[38px] px-3 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  + Lock App Asset
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* STAGE 3 — CONNECTED MULTI-SCREEN WIREFRAMES & MENU ARCHITECTURE */}
      {room.activeStage === 3 && (
        <section
          data-stage-panel="3"
          aria-label="App Stage 3 — Connected Multi-Screen Wireframes"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3.5"
        >
          <h2 className="font-display text-base font-semibold text-[var(--color-ink-primary)]">
            Connected Screen &amp; Navigation Wireframes (40px+ Touch Targets)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {CONNECTED_APP_SCREENS.map((scr) => (
              <div
                key={scr.id}
                className="rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-4 space-y-2"
              >
                <span className="text-[11px] font-bold text-[var(--color-accent-primary)] uppercase">
                  Menu Tab: {scr.menuLabel}
                </span>
                <h3 className="text-sm font-bold text-[var(--color-ink-primary)]">
                  {scr.title}
                </h3>
                <p className="text-xs text-[var(--color-status-healthy)]">{scr.connectsTo}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* STAGE 4 — COMPONENT STATES MATRIX (POPULATED / EMPTY / LOADING / ERROR) */}
      {room.activeStage === 4 && (
        <section
          data-stage-panel="4"
          aria-label="App Stage 4 — Component States and Validation Matrix"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[var(--color-ink-primary)]">
              Interactive Component State Verifier
            </h2>
            <div className="flex items-center gap-1.5">
              {(['populated', 'empty', 'loading', 'error'] as const).map(
                (mode) => (
                  <ToggleButton
                    key={mode}
                    pressed={uiStateMode === mode}
                    onClick={() => setUiStateMode(mode)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-bold uppercase border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                      uiStateMode === mode
                        ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                        : 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-ink-primary)]'
                    }`}
                  >
                    {mode}
                  </ToggleButton>
                )
              )}
            </div>
          </div>

          <div className="rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] p-4">
            {uiStateMode === 'populated' && (
              <p className="text-xs text-[var(--color-status-ok-ink)]">
                Populated State: {prototypeTasks.length} synced field records rendered with clear primary CTA hierarchy.
              </p>
            )}
            {uiStateMode === 'empty' && (
              <p className="text-xs text-[var(--color-text-muted)]">
                Empty State: Calm zero-data onboarding prompt with single &ldquo;+ Add First Field Record&rdquo; CTA.
              </p>
            )}
            {uiStateMode === 'loading' && (
              <p className="text-xs text-[var(--color-accent-sky)]">
                Loading State: Zero-layout-shift skeleton shimmer with optimistic pre-frame curtain.
              </p>
            )}
            {uiStateMode === 'error' && (
              <p className="text-xs text-[var(--color-status-danger-ink)]">
                Validation / Offline Alert State: Plain-English recovery banner with local offline queue fallback.
              </p>
            )}
          </div>
        </section>
      )}

      {/* STAGE 5 — LIVE FUNCTIONAL PROTOTYPE TAKE */}
      {room.activeStage === 5 && (
        <section
          data-stage-panel="5"
          aria-label="App Stage 5 — Live Functional Prototype Take"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3.5"
        >
          <h2 className="font-display text-base font-semibold text-[var(--color-ink-primary)]">
            Live Interactive Prototype Take — Test Connected Menus &amp; Records
          </h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newTaskText.trim()) return;
              setPrototypeTasks((prev) => [
                ...prev,
                {
                  id: `task_${Date.now()}`,
                  title: newTaskText.trim(),
                  done: false,
                },
              ]);
              setNewTaskText('');
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={newTaskText}
              onChange={(e) => setNewTaskText(e.target.value)}
              placeholder="Add live record to test prototype state..."
              aria-label="New prototype checklist item"
              className="flex-1 min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            />
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              + Add Record
            </button>
          </form>

          <div className="space-y-2">
            {prototypeTasks.map((item) => (
              <label
                key={item.id}
                className="flex items-center gap-3 p-3 rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={item.done}
                  onChange={() =>
                    setPrototypeTasks((prev) =>
                      prev.map((x) =>
                        x.id === item.id ? { ...x, done: !x.done } : x
                      )
                    )
                  }
                />
                <span
                  className={
                    item.done
                      ? 'line-through text-[var(--color-text-muted)]'
                      : 'text-[var(--color-ink-primary)]'
                  }
                >
                  {item.title}
                </span>
              </label>
            ))}
          </div>
        </section>
      )}

      {/* STAGE 6 — ACCESSIBILITY, WCAG AA CONTRAST & OFFLINE PWA AUDIT */}
      {room.activeStage === 6 && (
        <section
          data-stage-panel="6"
          aria-label="App Stage 6 — Accessibility, Contrast and Offline Readiness"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[var(--color-ink-primary)]">
              Accessibility, Computed WCAG Contrast (&ge; 4.5:1 AA) &amp; Offline Audit
            </h2>
            <span className="text-xs font-mono text-[var(--color-text-muted)]">
              Active Accent: {contrastAudit.accentHex}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {(
              [
                {
                  id: 'obsidian-text',
                  label: 'Obsidian Dark Text (#F4F5F7 on #0B0E14)',
                  check: contrastAudit.obsidianDarkText,
                },
                {
                  id: 'sunlight-text',
                  label: 'Sunlight Paper Text (#111827 on #F4F5F7)',
                  check: contrastAudit.sunlightPaperText,
                },
                {
                  id: 'accent-cta',
                  label: `CTA Button Ink (#09090B on ${contrastAudit.accentHex})`,
                  check: contrastAudit.accentCtaButton,
                },
                {
                  id: 'accent-dark',
                  label: `Accent on Obsidian Dark (${contrastAudit.accentHex} on #0B0E14)`,
                  check: contrastAudit.accentOnDark,
                },
                {
                  id: 'accent-light',
                  label: `Accent on Sunlight Paper (${contrastAudit.accentHex} on #F4F5F7)`,
                  check: contrastAudit.accentOnLight,
                },
              ] as const
            ).map(({ id, label, check }) => {
              const tone =
                check.grade === 'AAA' || check.grade === 'AA'
                  ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-emerald)]/50 text-[var(--color-status-ok-ink)]'
                  : check.grade === 'AA Large'
                    ? 'bg-[var(--color-accent-amber-bg)] border-[var(--color-accent-container)]/60 text-[var(--color-accent-amber-ink)]'
                    : 'bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)]/60 text-[var(--color-status-danger-ink)]';
              return (
                <div
                  key={id}
                  data-testid={`wcag-check-${id}`}
                  className={`rounded-lg border p-3 tabular-nums ${tone}`}
                >
                  <div className="text-[11px] opacity-90">{label}</div>
                  <strong className="block text-sm mt-1">
                    {check.ratio.toFixed(2)}:1 {check.grade}
                  </strong>
                </div>
              );
            })}
            <div
              data-testid="stage6-offline-status"
              data-offline-ready={room.appOfflineReady ? 'true' : 'false'}
              className={`rounded-lg border p-3 tabular-nums ${
                room.appOfflineReady
                  ? 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-ink-primary)]'
                  : 'bg-[var(--color-accent-amber-bg)] border-[var(--color-accent-container)]/60 text-[var(--color-accent-amber-ink)]'
              }`}
            >
              <div className="text-[11px] opacity-90">
                Offline Storage &amp; Keyboard Focus Audit
              </div>
              <strong className="block text-sm mt-1">
                {room.appOfflineReady
                  ? `${completedTasksCount}/${prototypeTasks.length} Offline Ready`
                  : 'Session Only · Not Offline Verified'}
              </strong>
              <span className="block text-[11px] mt-1 opacity-90">
                {completedTasksCount}/{prototypeTasks.length} Local Session Tasks · Manual Keyboard Check Required
              </span>
            </div>
          </div>
        </section>
      )}

      {/* STAGE 7 — DUAL-THEME SIDE-BY-SIDE MASTER SCREENING (16:9 DARK + 9:16 SUNLIGHT) */}
      {room.activeStage === 7 && (
        <section
          data-stage-panel="7"
          aria-label="App Stage 7 — Dual-Theme Side-by-Side Master Screening"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--color-ink-primary)]">
                Stage 7 Dual-Theme Master Screening — {room.projectTitle}
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Live interactive verification: Desktop 16:9 Obsidian Dark (`#0B0E14`) side-by-side with Mobile 9:16 Sunlight Paper (`#F4F5F7`).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadBundle}
                className="min-h-[44px] min-w-[44px] px-4 rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/60 text-xs font-bold text-[var(--color-accent-sky-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                Export Dual-Theme HTML + SVG Bundle
              </button>
              <button
                type="button"
                data-testid="stage7-signoff-button"
                disabled={hasRequiredContrastFailure}
                aria-describedby={
                  hasRequiredContrastFailure
                    ? 'stage7-contrast-remediation-alert'
                    : undefined
                }
                onClick={() => {
                  if (hasRequiredContrastFailure) return;
                  onApproveCurrentStage();
                }}
                className="min-h-[44px] min-w-[44px] px-4 rounded-lg bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] disabled:bg-[var(--color-surface-high)] disabled:text-[var(--color-text-muted)] disabled:border disabled:border-[var(--border-hairline)] disabled:cursor-not-allowed text-xs font-extrabold transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                {hasRequiredContrastFailure
                  ? 'Sign Off App Build (Contrast Failed)'
                  : 'Sign Off App Build ✓'}
              </button>
            </div>
          </div>

          {hasRequiredContrastFailure && (
            <div
              id="stage7-contrast-remediation-alert"
              role="alert"
              data-testid="stage7-contrast-remediation-alert"
              className="rounded-xl bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/70 px-4 py-3 text-xs text-[var(--color-status-danger-ink)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <strong className="block font-bold">
                  WCAG AA Contrast Gate Blocked — Sign-off disabled until required checks reach &ge; 4.5:1:
                </strong>
                <ul className="list-disc pl-4 space-y-0.5 tabular-nums">
                  {requiredContrastFailures.map((failure) => (
                    <li key={failure.id}>
                      {failure.label}:{' '}
                      <strong>{failure.check.ratio.toFixed(2)}:1</strong> (requires &ge; 4.5:1)
                    </li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                data-testid="stage7-fix-accent-stage1-button"
                onClick={() => onUpdateRoom({ activeStage: 1 })}
                className="min-h-[44px] min-w-[44px] px-4 rounded-lg bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] text-xs font-bold shrink-0 transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                Fix Accent in Stage 1
              </button>
            </div>
          )}

          {previewCtaFeedback && (
            <div
              role="status"
              data-testid="app-stage7-cta-feedback"
              className="rounded-xl bg-[var(--color-status-ok-bg)] border border-[var(--color-status-emerald)]/60 px-4 py-2.5 text-xs text-[var(--color-status-ok-ink)] flex items-center justify-between gap-3"
            >
              <span>{previewCtaFeedback.message}</span>
              <button
                type="button"
                onClick={() => setPreviewCtaFeedback(null)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center px-3 py-2 rounded-lg bg-[var(--color-surface-high)] border border-[var(--color-status-emerald)]/50 text-[11px] font-semibold text-[var(--color-status-ok-ink)] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                Clear
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* 16:9 DESKTOP OBSIDIAN DARK (#0B0E14) */}
            <Tabs
              value={previewActiveMenu}
              onValueChange={handlePreviewMenuChange}
            >
              <div className="xl:col-span-8 rounded-2xl bg-[#0B0E14] border border-[#252530] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#252530] pb-3">
                  <div className="flex items-center gap-2.5">
                    <img
                      src={svgDataUrl}
                      alt="App Brand Emblem Dark"
                      className="h-9 w-9"
                    />
                    <strong className="text-xs font-bold text-[#F4F5F7]">
                      16:9 Desktop · Obsidian Dark (#0B0E14)
                    </strong>
                  </div>
                  <TabList
                    aria-label="Desktop Dark Preview Navigation"
                    className="flex flex-wrap items-center gap-1.5"
                  >
                    {CONNECTED_APP_SCREENS.map((m) => (
                      <Tab
                        key={m.id}
                        value={m.id}
                        className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center px-3 py-2 rounded-lg text-xs font-semibold border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                          previewActiveMenu === m.id
                            ? 'bg-[#1E2636] text-[#F4F5F7] border-[#38BDF8]'
                            : 'bg-[#0B0E14] text-[#9CA3AF] border-[#64748B] hover:text-[#F4F5F7]'
                        }`}
                      >
                        {m.menuLabel}
                      </Tab>
                    ))}
                  </TabList>
                </div>

                <div className="space-y-2">
                  <span className="text-[11px] font-bold uppercase text-[#38BDF8]">
                    {activePreviewScreen.title}
                  </span>
                  <h3 className="text-xl font-bold text-[#F4F5F7]">
                    {room.appHeadline}
                  </h3>
                  <p className="text-xs text-[#9CA3AF]">
                    {room.storyOrConceptText}
                  </p>
                </div>

                <TabPanel
                  value="nav_workspace"
                  data-testid="desktop-preview-panel-workspace"
                  className="space-y-1.5"
                >
                  {prototypeTasks.map((t) => (
                    <ToggleButton
                      key={t.id}
                      pressed={t.done}
                      onClick={() =>
                        setPrototypeTasks((prev) =>
                          prev.map((x) =>
                            x.id === t.id ? { ...x, done: !x.done } : x
                          )
                        )
                      }
                      className="w-full min-h-[44px] text-left p-2.5 rounded-lg bg-[#141923] border border-[#64748B] hover:border-[#38BDF8] text-xs text-[#F4F5F7] flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                    >
                      <span className={t.done ? 'line-through text-[#9CA3AF]' : ''}>
                        {t.title}
                      </span>
                      <span
                        className={`text-[11px] shrink-0 px-2 py-0.5 rounded-full border ${
                          room.appOfflineReady
                            ? 'text-[#34D399] border-[#10B981]/50 bg-[#064E3B]/30'
                            : t.done
                              ? 'text-[#E5E7EB] border-[#64748B]/70 bg-[#1E2636]'
                              : 'text-[#9CA3AF] border-[#64748B]/50 bg-[#0B0E14]'
                        }`}
                      >
                        {room.appOfflineReady
                          ? t.done
                            ? 'Offline Saved'
                            : 'Queued'
                          : t.done
                            ? 'Checked (Local)'
                            : 'Open (Session)'}
                      </span>
                    </ToggleButton>
                  ))}
                </TabPanel>

                <TabPanel
                  value="nav_inventory"
                  data-testid="desktop-preview-panel-inventory"
                  className="space-y-2"
                >
                  {room.vaultEntities.length === 0 ? (
                    <p className="text-xs text-[#9CA3AF] p-3 rounded-lg bg-[#141923] border border-[#252530]">
                      No brand or UI assets locked yet. Upload or lock an SVG in Stage 2.
                    </p>
                  ) : (
                    room.vaultEntities.map((ent) => (
                      <div
                        key={ent.id}
                        className="p-2.5 rounded-lg bg-[#141923] border border-[#252530] flex items-center gap-3 text-xs"
                      >
                        <div className="h-10 w-10 rounded overflow-hidden border border-[#252530] shrink-0">
                          <VaultImage src={ent.imageUrl} alt={ent.name} compact />
                        </div>
                        <div className="min-w-0">
                          <strong className="block text-[#F4F5F7] truncate">
                            {ent.name}
                          </strong>
                          <span className="text-[11px] text-[#9CA3AF]">
                            {ent.kind.toUpperCase()} · {ent.angleLabel}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </TabPanel>

                <TabPanel
                  value="nav_settings"
                  data-testid="desktop-preview-panel-settings"
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs"
                >
                  <div className="p-3 rounded-lg bg-[#141923] border border-[#252530] space-y-1">
                    <span className="text-[11px] text-[#9CA3AF]">
                      Accent Token &amp; CTA Contrast
                    </span>
                    <strong className="block text-[#F4F5F7] font-mono tabular-nums">
                      {contrastAudit.accentHex} ·{' '}
                      {contrastAudit.accentCtaButton.ratio.toFixed(2)}:1 (
                      {contrastAudit.accentCtaButton.grade})
                    </strong>
                  </div>
                  <div className="p-3 rounded-lg bg-[#141923] border border-[#252530] space-y-1">
                    <span className="text-[11px] text-[#9CA3AF]">
                      {room.appOfflineReady
                        ? 'Offline Field Queue Status'
                        : 'Local Session Queue Status'}
                    </span>
                    <strong
                      className={`block tabular-nums ${
                        room.appOfflineReady
                          ? 'text-[#34D399]'
                          : 'text-[#FBBF24]'
                      }`}
                    >
                      {room.appOfflineReady
                        ? `${completedTasksCount}/${prototypeTasks.length} Offline Ready`
                        : `${completedTasksCount}/${prototypeTasks.length} Checked (Session Only · No SW)`}
                    </strong>
                  </div>
                </TabPanel>

                <button
                  type="button"
                  data-testid="stage7-desktop-cta"
                  onClick={() => handlePreviewCtaClick('desktop_dark')}
                  style={{ backgroundColor: safeAccentHex }}
                  className="min-h-[44px] min-w-[44px] px-4 rounded-lg text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  {room.appPrimaryCta}
                </button>
              </div>
            </Tabs>

            {/* 9:16 MOBILE SUNLIGHT PAPER (#F4F5F7) */}
            <Tabs
              value={previewActiveMenu}
              onValueChange={handlePreviewMenuChange}
            >
              <div className="xl:col-span-4 mx-auto w-full max-w-[320px] rounded-[24px] bg-[#F4F5F7] border-2 border-[#D1D5DB] p-4 text-[#111827] space-y-3.5 shadow-xl">
                <div className="flex items-center justify-between border-b border-[#D1D5DB] pb-2.5">
                  <div className="flex items-center gap-2">
                    <img
                      src={svgDataUrl}
                      alt="App Brand Emblem Sunlight"
                      className="h-8 w-8"
                    />
                    <strong className="text-xs font-extrabold text-[#111827]">
                      9:16 Sunlight (#F4F5F7)
                    </strong>
                  </div>
                  <span
                    data-testid="stage7-mobile-offline-badge"
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      room.appOfflineReady
                        ? 'bg-[#D1FAE5] border-[#059669]/40 text-[#065F46]'
                        : 'bg-[#FEF3C7] border-[#D97706]/50 text-[#78350F]'
                    }`}
                  >
                    {room.appOfflineReady
                      ? 'Offline Ready'
                      : 'Session Only · No SW'}
                  </span>
                </div>

                <TabList
                  aria-label="Mobile Sunlight Preview Navigation"
                  className="grid grid-cols-3 gap-1.5"
                >
                  {CONNECTED_APP_SCREENS.map((m) => (
                    <Tab
                      key={m.id}
                      value={m.id}
                      className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center px-1.5 py-1.5 rounded-lg text-[10px] font-bold leading-tight text-center border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111827] ${
                        previewActiveMenu === m.id
                          ? 'bg-[#111827] text-[#F4F5F7] border-[#111827]'
                          : 'bg-white text-[#374151] border-[#64748B] hover:bg-[#F9FAFB]'
                      }`}
                    >
                      {m.menuLabel}
                    </Tab>
                  ))}
                </TabList>

                <h3 className="text-base font-extrabold text-[#111827] leading-snug">
                  {room.appHeadline}
                </h3>

                <TabPanel value="nav_workspace" className="space-y-1.5">
                  {prototypeTasks.map((t) => (
                    <ToggleButton
                      key={t.id}
                      pressed={t.done}
                      onClick={() =>
                        setPrototypeTasks((prev) =>
                          prev.map((x) =>
                            x.id === t.id ? { ...x, done: !x.done } : x
                          )
                        )
                      }
                      className="w-full min-h-[44px] text-left p-2.5 rounded-lg bg-white border border-[#64748B] text-xs text-[#111827] flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111827]"
                    >
                      <span
                        className={`truncate pr-2 ${
                          t.done ? 'line-through text-[#6B7280]' : ''
                        }`}
                      >
                        {t.title}
                      </span>
                      <span
                        className={`text-[10px] font-bold shrink-0 px-2 py-0.5 rounded-full ${
                          room.appOfflineReady
                            ? 'text-[#047857] bg-[#D1FAE5]'
                            : 'text-[#374151] bg-[#E5E7EB]'
                        }`}
                      >
                        {room.appOfflineReady
                          ? t.done
                            ? 'Saved'
                            : 'Open'
                          : t.done
                            ? 'Local'
                            : 'Open'}
                      </span>
                    </ToggleButton>
                  ))}
                </TabPanel>

                <TabPanel value="nav_inventory" className="space-y-1.5">
                  {room.vaultEntities.length === 0 ? (
                    <p className="p-2.5 rounded-lg bg-white border border-[#D1D5DB] text-[11px] text-[#4B5563]">
                      No assets locked in App Vault yet.
                    </p>
                  ) : (
                    room.vaultEntities.map((ent) => (
                      <div
                        key={ent.id}
                        className="p-2 rounded-lg bg-white border border-[#D1D5DB] text-xs flex items-center justify-between gap-2"
                      >
                        <span className="font-semibold truncate">{ent.name}</span>
                        <span className="text-[10px] font-mono text-[#1D4ED8] uppercase shrink-0">
                          {ent.kind}
                        </span>
                      </div>
                    ))
                  )}
                </TabPanel>

                <TabPanel
                  value="nav_settings"
                  className="p-2.5 rounded-lg bg-white border border-[#D1D5DB] text-[11px] space-y-1 tabular-nums"
                >
                  <div>
                    Sunlight Text:{' '}
                    <strong>
                      {contrastAudit.sunlightPaperText.ratio.toFixed(2)}:1{' '}
                      {contrastAudit.sunlightPaperText.grade}
                    </strong>
                  </div>
                  <div>
                    Accent CTA:{' '}
                    <strong>
                      {contrastAudit.accentCtaButton.ratio.toFixed(2)}:1{' '}
                      {contrastAudit.accentCtaButton.grade}
                    </strong>
                  </div>
                  <div>
                    {room.appOfflineReady ? 'Offline Storage:' : 'Session Tasks:'}{' '}
                    <strong>
                      {completedTasksCount}/{prototypeTasks.length}{' '}
                      {room.appOfflineReady ? 'Saved' : 'Local (No SW)'}
                    </strong>
                  </div>
                </TabPanel>

                <button
                  type="button"
                  data-testid="stage7-mobile-cta"
                  onClick={() => handlePreviewCtaClick('mobile_sunlight')}
                  style={{ backgroundColor: safeAccentHex }}
                  className="w-full min-h-[44px] min-w-[44px] px-4 rounded-xl border border-[#111827]/40 text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111827]"
                >
                  {room.appPrimaryCta}
                </button>
              </div>
            </Tabs>
          </div>
        </section>
      )}

      {/* Non-Destructive Bounce-Back (Stages 2..7) */}
      {room.activeStage > 1 && (
        <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5">
          <summary className="cursor-pointer text-xs font-bold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] min-h-[30px] flex items-center justify-between rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]">
            <span>
              Send Revision Note to an Earlier App Stage (Preserves All{' '}
              {room.vaultEntities.length} Brand Vectors &amp; Screens)
            </span>
            <span className="text-[11px] text-[var(--color-accent-sky)]">Safe Re-Open</span>
          </summary>
          <div className="pt-3 flex flex-wrap items-center gap-2">
            <select
              aria-label="Target earlier app stage"
              value={bounceStage}
              onChange={(e) => setBounceStage(Number(e.target.value))}
              className="min-h-[38px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              {STUDIO_STAGE_DEFINITIONS.app
                .filter((s) => s.stage < room.activeStage)
                .map((s) => (
                  <option key={s.stage} value={s.stage}>
                    {s.shortLabel}
                  </option>
                ))}
            </select>
            <input
              type="text"
              value={bounceNote}
              onChange={(e) => setBounceNote(e.target.value)}
              placeholder="Describe screen, contrast, or SVG revision..."
              aria-label="App revision note"
              className="flex-1 min-w-[220px] min-h-[38px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            />
            <button
              type="button"
              onClick={() => {
                if (!bounceNote.trim()) return;
                onBounceBackStage(bounceStage, bounceNote.trim());
                setBounceNote('');
              }}
              className="min-h-[38px] px-3.5 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Re-Open Stage ↩
            </button>
          </div>
        </details>
      )}
    </StudioPageShell>
  );
}
