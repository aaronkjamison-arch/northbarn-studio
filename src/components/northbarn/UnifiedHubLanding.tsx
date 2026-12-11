import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  REFERENCE_CONTACT_SHEETS,
  STUDIO_PROJECTS_CATALOG,
  STUDIO_STAGE_DEFINITIONS,
  TEN_STAGE_MAGIC_TRICKS,
  type GameDivisionRuleFence,
  type IsolatedStudioId,
  type JarvisAttachment,
  type JarvisScopeId,
  type NorthBarnMultiStudioState,
  type ReferenceContactSheetItem,
  type StageMagicTrick,
  type VaultEntitySheet,
} from '../../hub/northBarnStudioStore';
import { VaultImage } from './VaultImage';
import { FilterResultStatus, StatusRegion } from '../ui/StatusRegion';
import { FormField, useFieldValidation } from '../ui/FormField';
import { ModalDialog } from '../ui/ModalDialog';
import { ToggleButton } from '../ui/ToggleButton';
import { ViewportOverlayFrame } from '../a11y/ResponsiveLayout';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';
import type { DriveWorkspaceScanResult } from '../../hub/googleDriveAuth';
import type { StudioDriveFileItem } from '../../hub/studioHubPlanner';
import {
  deriveSqlitePersistenceStatus,
  type ClientSqliteHubStatus,
  type SqlitePersistenceStatusModel,
} from '../../hub/studioSqlitePersistence';

export function computeHitStopShake(
  frozen: boolean,
  elapsedSec: number,
  strength: number,
  prefersReducedMotion: boolean
): number {
  if (!frozen || prefersReducedMotion) return 0;
  return Math.sin(elapsedSec * 90) * 5 * strength;
}

export interface UnifiedHubLandingProps {
  state: NorthBarnMultiStudioState;
  driveConnected: boolean;
  driveUserEmail: string | null;
  driveAuthBusy: boolean;
  driveScanBusy: boolean;
  driveError: string | null;
  driveScan: DriveWorkspaceScanResult | null;
  driveSearchResults: StudioDriveFileItem[] | null;
  sqliteSyncedCount: number;
  sqliteStatus?: ClientSqliteHubStatus | null;
  persistenceStatus?: SqlitePersistenceStatusModel;
  sqliteDbPath?: string;
  sqliteSaveError?: string | null;
  sqliteErrorKind?: 'boot_load' | 'save' | null;
  unsavedRoomStudios?: IsolatedStudioId[];
  readOnlyMode?: boolean;
  onOpenSqliteInspector?: () => void;
  onRetrySqliteSave?: () => void;
  onDismissSaveError?: () => void;
  onExportSnapshot?: () => void;
  onToggleReadOnlyMode?: () => void;
  onOpenAgentManual?: () => void;
  hubJarvisBusy: boolean;
  onOpenStudio: (studioId: IsolatedStudioId) => void;
  onSelectProjectPreset?: (studioId: IsolatedStudioId, projectId: string) => void;
  onOpen3DCinemaStage: () => void;
  onOpen3DSculptor: () => void;
  onOpen3DGameEngine: () => void;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  onScanDrive: () => void;
  onSearchDrive: (query: string) => void;
  onImportDriveToStudio: (studioId: IsolatedStudioId, file: StudioDriveFileItem) => void;
  onAddPermanentNote: (params: {
    targetScope: JarvisScopeId;
    kind: 'rule' | 'note';
    title: string;
    text: string;
    pinned: boolean;
  }) => void;
  onDeletePermanentNote: (id: string) => void;
  onCreateOrAutoProduceProject: (params: {
    studioId: IsolatedStudioId;
    kindTag: string;
    title: string;
    conceptSummary: string;
    autoProduce: boolean;
  }) => void;
  onToggleStageMagicArm: (studioId: IsolatedStudioId, trickId: string) => string | null;
  onChangeGameRuleFence: (fence: GameDivisionRuleFence) => void;
  onMarkOsProofDone: () => void;
  onBounceOsProof: (fixNote: string) => void;
  onTestTaskGuardSpoofBlock: () => void;
  onToggleHubJarvis: () => void;
  onSendHubJarvisMessage: (text: string, attachments: JarvisAttachment[]) => void;
  onStopHubJarvis: () => void;
  onInspectVaultEntity?: (entity: VaultEntitySheet) => void;
  initialSelectedReceiptStage?: number | null;
}

export function UnifiedHubLanding({
  state,
  driveConnected,
  driveUserEmail,
  driveAuthBusy,
  driveScanBusy,
  driveError,
  driveScan,
  driveSearchResults,
  sqliteSyncedCount,
  sqliteStatus = null,
  persistenceStatus,
  sqliteDbPath = '/workspace/data/northbarn-hub.db',
  sqliteSaveError = null,
  sqliteErrorKind = null,
  unsavedRoomStudios = [],
  readOnlyMode = false,
  onOpenSqliteInspector,
  onRetrySqliteSave,
  onDismissSaveError,
  onExportSnapshot,
  onToggleReadOnlyMode,
  onOpenAgentManual,
  hubJarvisBusy,
  onOpenStudio,
  onSelectProjectPreset,
  onOpen3DCinemaStage,
  onOpen3DSculptor,
  onOpen3DGameEngine,
  onGoogleSignIn,
  onGoogleSignOut,
  onScanDrive,
  onSearchDrive,
  onImportDriveToStudio,
  onAddPermanentNote,
  onDeletePermanentNote,
  onCreateOrAutoProduceProject,
  onToggleStageMagicArm,
  onChangeGameRuleFence,
  onMarkOsProofDone,
  onBounceOsProof,
  onTestTaskGuardSpoofBlock,
  onToggleHubJarvis,
  onSendHubJarvisMessage,
  onStopHubJarvis,
  onInspectVaultEntity,
  initialSelectedReceiptStage = null,
}: UnifiedHubLandingProps) {
  const [selectedReceiptStage, setSelectedReceiptStage] = useState<number | null>(
    initialSelectedReceiptStage
  );
  const [zoomContactSheet, setZoomContactSheet] =
    useState<ReferenceContactSheetItem | null>(null);
  const [osBounceOpen, setOsBounceOpen] = useState(false);
  const [osBounceText, setOsBounceText] = useState('');

  // Permanent Notes filter & form
  const [notesSearch, setNotesSearch] = useState('');
  const [notesScopeFilter, setNotesScopeFilter] = useState<'all' | JarvisScopeId>(
    'all'
  );
  const [noteKind, setNoteKind] = useState<'rule' | 'note'>('rule');
  const [noteTarget, setNoteTarget] = useState<JarvisScopeId>('film');
  const [noteTitle, setNoteTitle] = useState('');
  const [noteText, setNoteText] = useState('');
  const [notePinned, setNotePinned] = useState(true);

  // Quick Create / 100% Auto-Produce form
  const [newStudio, setNewStudio] = useState<IsolatedStudioId>('film');
  const [newKindTag, setNewKindTag] = useState('Full Multi-Scene Music Video');
  const [newTitle, setNewTitle] = useState('');
  const [newConcept, setNewConcept] = useState('');

  // Cross-studio Asset Search
  const [assetQuery, setAssetQuery] = useState('');
  const [assetStudioFilter, setAssetStudioFilter] = useState<
    'all' | IsolatedStudioId
  >('all');

  // Drive Search
  const [driveQuery, setDriveQuery] = useState('runway');
  const [importTargetStudio, setImportTargetStudio] =
    useState<IsolatedStudioId>('film');

  // Stage Magic Library & 60fps Live Sandbox Modal
  const [magicStudioFilter, setMagicStudioFilter] = useState<
    'all' | IsolatedStudioId
  >('all');
  const [magicTargetStudio, setMagicTargetStudio] =
    useState<IsolatedStudioId>('game');
  const [magicSearch, setMagicSearch] = useState('');
  const [magicConflictAlert, setMagicConflictAlert] = useState<string | null>(
    null
  );
  const [activeSandboxTrick, setActiveSandboxTrick] =
    useState<StageMagicTrick | null>(null);
  const [clearCupReveal, setClearCupReveal] = useState(false);
  const [illusionIntensity, setIllusionIntensity] = useState(76);
  const prefersReducedMotion = usePrefersReducedMotion();
  const [sandboxPaused, setSandboxPaused] = useState<boolean>(
    prefersReducedMotion
  );
  const sandboxElapsedRef = useRef<number>(0);

  useEffect(() => {
    sandboxElapsedRef.current = 0;
    setSandboxPaused(prefersReducedMotion);
  }, [activeSandboxTrick]);

  useEffect(() => {
    if (prefersReducedMotion) {
      setSandboxPaused(true);
    }
  }, [prefersReducedMotion]);

  // Hub Floating Jarvis composer & modal dialog trigger focus restoration
  const [hubDraft, setHubDraft] = useState('');
  const hubJarvisTriggerRef = useRef<HTMLButtonElement | null>(null);
  const openedFromBottomBarRef = useRef(false);

  useEffect(() => {
    if (!state.hubJarvisOpen && openedFromBottomBarRef.current) {
      openedFromBottomBarRef.current = false;
      hubJarvisTriggerRef.current?.focus();
    }
  }, [state.hubJarvisOpen]);

  const osBounceValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0
        ? null
        : 'Describe what needs fixing before sending back.',
  });
  const newTitleValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0
        ? null
        : 'Enter a project title to start or auto-produce.',
  });
  const hubJarvisValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0 ? null : 'Enter a message for Hub Jarvis.',
  });

  const magicCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // 60fps Live Stage Magic Optical & Timing Canvas Simulation
  useEffect(() => {
    if (!activeSandboxTrick) return;
    const canvas = magicCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderFrame = (t: number) => {
      const w = canvas.width;
      const h = canvas.height;
      const strength = illusionIntensity / 100;

      ctx.fillStyle = '#09090B';
      ctx.fillRect(0, 0, w, h);

      // Subtle architectural grid in Clear-Cup Reveal mode
      if (clearCupReveal) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.lineWidth = 1;
        for (let gx = 0; gx < w; gx += 40) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, h);
          ctx.stroke();
        }
        for (let gy = 0; gy < h; gy += 40) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(w, gy);
          ctx.stroke();
        }
      }

      const phase = (t * 0.9) % 1;
      const cx = w * 0.5 + Math.sin(t * 1.8) * 110 * strength;
      const cy = h * 0.52;

      if (activeSandboxTrick.canvasMode === 'peppers_ghost') {
        // Timber room stage floor
        ctx.fillStyle = '#17171F';
        ctx.fillRect(40, h - 70, w - 80, 44);
        if (clearCupReveal) {
          // Show 45-degree angled glass pane & off-stage projector source
          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(w * 0.36, h - 70);
          ctx.lineTo(w * 0.62, 54);
          ctx.stroke();
          ctx.fillStyle = '#38BDF8';
          ctx.font = '12px monospace';
          ctx.fillText('45° Glass Pane (38% Screen Blend)', w * 0.38, 46);
          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(72, h - 130, 32, 32);
          ctx.fillText('Off-Stage Source', 52, h - 140);
        }
        const grad = ctx.createRadialGradient(cx, cy - 16, 4, cx, cy - 16, 72);
        grad.addColorStop(0, `rgba(253, 230, 138, ${0.78 * strength})`);
        grad.addColorStop(0.5, `rgba(56, 189, 248, ${0.34 * strength})`);
        grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy - 16, 72, 0, Math.PI * 2);
        ctx.fill();
      } else if (activeSandboxTrick.canvasMode === 'hit_stop_freeze') {
        // Freeze for 3 frames near center impact
        const rawWave = Math.sin(t * 3.2);
        const frozen = Math.abs(rawWave) < 0.16;
        const px = frozen ? w * 0.5 : w * 0.5 + rawWave * 170;
        const shake = computeHitStopShake(
          frozen,
          t,
          strength,
          prefersReducedMotion
        );
        ctx.fillStyle = frozen ? '#F59E0B' : '#38BDF8';
        ctx.beginPath();
        ctx.arc(px + shake, cy, 26, 0, Math.PI * 2);
        ctx.fill();
        if (clearCupReveal) {
          ctx.fillStyle = '#FEE2E2';
          ctx.font = '12px monospace';
          ctx.fillText(
            frozen
              ? 'HIT-STOP ACTIVE (48ms Velocity Pause — Blocked in HBHL Sim)'
              : 'Normal 60fps Velocity Integration',
            44,
            42
          );
        }
      } else {
        // Universal multi-plane / pre-beat anticipation / retinal halo visualizer
        for (let plane = 0; plane < 3; plane += 1) {
          const speed = [0.22, 0.55, 1.0][plane];
          const px =
            ((w * 0.5 + Math.sin(t * 1.5 * speed + plane) * 160 * strength) +
              w) %
            w;
          const radius = [56, 36, 20][plane];
          ctx.fillStyle =
            plane === 2
              ? '#F59E0B'
              : plane === 1
                ? 'rgba(56, 189, 248, 0.55)'
                : 'rgba(30, 41, 59, 0.85)';
          ctx.beginPath();
          ctx.arc(px, cy + (plane - 1) * 28, radius, 0, Math.PI * 2);
          ctx.fill();
        }
        if (clearCupReveal) {
          ctx.strokeStyle = '#34D399';
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(w * (0.2 + phase * 0.6), 36);
          ctx.lineTo(w * (0.2 + phase * 0.6), h - 36);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#D1FAE5';
          ctx.font = '12px monospace';
          ctx.fillText(
            `Mechanism Vector · Ruskin Ceiling <= 84% (${Math.round(strength * 84)}%)`,
            36,
            34
          );
        }
      }
    };

    if (sandboxPaused) {
      renderFrame(sandboxElapsedRef.current);
      return;
    }

    let rafId = 0;
    const baseElapsed = sandboxElapsedRef.current;
    const tStart = performance.now();

    const draw = (now: number) => {
      const t = baseElapsed + (now - tStart) / 1000;
      sandboxElapsedRef.current = t;
      renderFrame(t);
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [
    activeSandboxTrick,
    clearCupReveal,
    illusionIntensity,
    sandboxPaused,
    prefersReducedMotion,
  ]);

  const playShepardAudioPreview = () => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [110, 220, 440].forEach((baseFreq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 2, now + 1.4);
      gain.gain.setValueAtTime(0.01, now);
      gain.gain.linearRampToValueAtTime(i === 1 ? 0.08 : 0.04, now + 0.7);
      gain.gain.linearRampToValueAtTime(0.001, now + 1.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 1.45);
    });
  };

  const verifiedOsCount = state.osProofStages.filter(
    (s) => s.status === 'verified'
  ).length;
  const activeReceipt = state.osProofStages.find(
    (s) => s.stage === selectedReceiptStage
  );

  const filteredNotes = useMemo(() => {
    const q = notesSearch.trim().toLowerCase();
    return state.permanentNotes
      .filter((n) =>
        notesScopeFilter === 'all' ? true : n.targetScope === notesScopeFilter
      )
      .filter((n) =>
        !q
          ? true
          : n.title.toLowerCase().includes(q) ||
            n.text.toLowerCase().includes(q)
      );
  }, [state.permanentNotes, notesSearch, notesScopeFilter]);

  const allVaultAssets = useMemo(() => {
    const combined: VaultEntitySheet[] = [
      ...state.studios.film.vaultEntities,
      ...state.studios.game.vaultEntities,
      ...state.studios.app.vaultEntities,
    ];
    const q = assetQuery.trim().toLowerCase();
    return combined
      .filter((a) =>
        assetStudioFilter === 'all' ? true : a.studioId === assetStudioFilter
      )
      .filter((a) =>
        !q
          ? true
          : a.name.toLowerCase().includes(q) ||
            a.description.toLowerCase().includes(q) ||
            a.kind.toLowerCase().includes(q)
      );
  }, [state.studios, assetQuery, assetStudioFilter]);

  const filteredMagicTricks = useMemo(() => {
    const q = magicSearch.trim().toLowerCase();
    return TEN_STAGE_MAGIC_TRICKS.filter((t) =>
      magicStudioFilter === 'all'
        ? true
        : t.studios.includes(magicStudioFilter)
    ).filter((t) =>
      !q
        ? true
        : t.title.toLowerCase().includes(q) ||
          t.magicianSummary.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
    );
  }, [magicStudioFilter, magicSearch]);

  const driveDisplayList =
    driveSearchResults ?? driveScan?.recentStudioFiles ?? [];
  const resolvedPersistenceStatus = useMemo(
    () =>
      persistenceStatus ??
      deriveSqlitePersistenceStatus({
        sqliteStatus,
        sqliteSaveError,
        sqliteErrorKind,
        unsavedRoomStudios,
        readOnlyMode,
        syncedRowCount: sqliteSyncedCount,
      }),
    [
      persistenceStatus,
      readOnlyMode,
      sqliteErrorKind,
      sqliteSaveError,
      sqliteStatus,
      sqliteSyncedCount,
      unsavedRoomStudios,
    ]
  );

  const hasRecoveryBanner = Boolean(
    sqliteSaveError || unsavedRoomStudios.length > 0 || readOnlyMode
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scroll-pb-28 bg-[var(--color-surface-canvas)] text-[var(--color-ink-primary)] transition-colors duration-200">
      <main
        id="studio-main"
        tabIndex={-1}
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-28 space-y-10"
      >
        {/* 0. RECOVERY & PERSISTENCE ALERT BANNERS (PRE-MOUNTED LIVE REGIONS) */}
        <div className={hasRecoveryBanner ? 'space-y-3' : '!m-0'}>
          <StatusRegion variant="alert" collapseWhenEmpty>
            {sqliteSaveError && (
              <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--color-status-danger)]/50 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[var(--color-status-danger)] mt-1.5 shrink-0"
                  />
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-semibold text-[var(--color-ink-primary)]">
                      {sqliteErrorKind === 'boot_load'
                        ? 'SQLite Boot Load Failed — Persisted Studio State Not Loaded'
                        : 'SQLite WAL Save Failed — Local Buffer Protected'}
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)] break-words">
                      {sqliteSaveError}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onRetrySqliteSave && (
                    <button
                      type="button"
                      onClick={onRetrySqliteSave}
                      className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] text-[#0E0E10] text-xs font-bold hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      {sqliteErrorKind === 'boot_load' ? 'Retry Load' : 'Retry Save'}
                    </button>
                  )}
                  {onDismissSaveError && (
                    <button
                      type="button"
                      onClick={onDismissSaveError}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Dismiss
                    </button>
                  )}
                  {onOpenSqliteInspector && (
                    <button
                      type="button"
                      onClick={onOpenSqliteInspector}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Open Sync Inspector
                    </button>
                  )}
                  {onExportSnapshot && (
                    <button
                      type="button"
                      onClick={onExportSnapshot}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Export Snapshot
                    </button>
                  )}
                </div>
              </div>
            )}
          </StatusRegion>

          <StatusRegion variant="status" collapseWhenEmpty>
            {unsavedRoomStudios.length > 0 && !sqliteSaveError && (
              <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--color-accent-container)]/40 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] mt-1.5 shrink-0"
                  />
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-semibold text-[var(--color-ink-primary)]">
                      Unsaved Room Draft{unsavedRoomStudios.length > 1 ? 's' : ''} Pending SQLite Save
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Local changes in{' '}
                      {unsavedRoomStudios
                        .map((id) =>
                          id === 'film'
                            ? 'Music & Video'
                            : id === 'game'
                              ? 'Game Studio'
                              : 'App & Web'
                        )
                        .join(', ')}{' '}
                      have not been written to SQLite yet.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onRetrySqliteSave && (
                    <button
                      type="button"
                      onClick={onRetrySqliteSave}
                      className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] text-[#0E0E10] text-xs font-bold hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Retry Save
                    </button>
                  )}
                  {onOpenSqliteInspector && (
                    <button
                      type="button"
                      onClick={onOpenSqliteInspector}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Open Sync Inspector
                    </button>
                  )}
                </div>
              </div>
            )}
          </StatusRegion>

          <StatusRegion variant="status" collapseWhenEmpty>
            {readOnlyMode && (
              <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--color-accent-container)]/40 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] mt-1.5 shrink-0"
                  />
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-semibold text-[var(--color-ink-primary)]">
                      Read-Only Recovery Mode Active
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Inspecting vault state safely while database writes are paused.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onExportSnapshot && (
                    <button
                      type="button"
                      onClick={onExportSnapshot}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Export Snapshot
                    </button>
                  )}
                  {onToggleReadOnlyMode && (
                    <button
                      type="button"
                      onClick={onToggleReadOnlyMode}
                      className="min-h-[44px] px-4 rounded-xl bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] text-xs font-semibold hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Resume Normal Sync
                    </button>
                  )}
                </div>
              </div>
            )}
          </StatusRegion>
        </div>

        {/* 1. ARCHITECTURAL HERO HEADER */}
        <section
          className={`max-w-4xl mx-auto text-center space-y-5 pt-2${hasRecoveryBanner ? '' : ' !mt-0'}`}
        >
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[11px] font-mono font-medium uppercase tracking-[0.12em] text-[var(--color-text-muted)]">
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] shrink-0"
            />
            <span>North Barn OS · Built-In SQLite WAL + STRICT Memory</span>
          </div>

          <h1
            className="font-display text-3xl sm:text-5xl font-bold text-[var(--color-ink-primary)] tracking-tight leading-[1.08]"
            style={{ textWrap: 'balance' }}
          >
            Direct Full-Length Videos, Games, and Dual-Theme Apps Front to Back.
          </h1>

          <p className="max-w-2xl mx-auto text-sm sm:text-base text-[var(--color-text-muted)] leading-relaxed">
            Every studio keeps its own isolated Continuity Vault and persistent Jarvis memory in built-in Node 22 SQLite (WAL + STRICT at{' '}
            <code className="font-mono text-xs text-[var(--color-ink-primary)] bg-[var(--color-surface-low)] border border-[var(--border-hairline)] px-1.5 py-0.5 rounded">
              {sqliteDbPath}
            </code>
            ) — zero Firebase, zero sign-in walls.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onOpenStudio('film')}
              className="min-h-[44px] px-6 rounded-full bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] text-sm font-semibold hover:opacity-90 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              Start Directing →
            </button>
            {onOpenSqliteInspector && (
              <button
                type="button"
                onClick={onOpenSqliteInspector}
                className="min-h-[44px] px-5 rounded-full bg-[var(--color-surface-low)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-sm font-medium text-[var(--color-ink-primary)] inline-flex items-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${resolvedPersistenceStatus.dotClass}`}
                />
                <span className="tabular-nums">
                  {resolvedPersistenceStatus.heroLabel}
                </span>
              </button>
            )}
            {onOpenAgentManual && (
              <button
                type="button"
                onClick={onOpenAgentManual}
                className="min-h-[44px] px-5 rounded-full bg-[var(--color-surface-low)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-sm font-medium text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                AGENTS.md Field Manual
              </button>
            )}
          </div>
        </section>

        {/* 2. COMPACT INLINE 6-STAGE OS PROOF RELAY BAR + TASK GUARD */}
        <section
          id="hub-os-proof-bar"
          aria-labelledby="hub-os-proof-heading"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  verifiedOsCount === state.osProofStages.length
                    ? 'bg-[var(--color-status-emerald)]'
                    : state.osProofStages.some((s) => s.status === 'bounced')
                      ? 'bg-[var(--color-status-danger)]'
                      : 'bg-[var(--color-border-control)]'
                }`}
              />
              <strong
                id="hub-os-proof-heading"
                className="font-display text-sm font-semibold text-[var(--color-ink-primary)] tracking-tight"
              >
                6-Stage OS Proof Relay
              </strong>
              <span
                data-testid="os-proof-session-badge"
                className="px-2 py-0.5 rounded-md bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-[11px] font-mono text-[var(--color-text-muted)]"
              >
                Session-only (not persisted to SQLite)
              </span>
              <span className="text-xs text-[var(--color-text-muted)] truncate">
                {state.osProofTicketTitle}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-[var(--color-text-muted)] tabular-nums">
              <span
                className={
                  verifiedOsCount > 0
                    ? 'text-[var(--color-status-healthy)] font-medium'
                    : 'text-[var(--color-text-muted)] font-medium'
                }
              >
                Verified {verifiedOsCount}/6 Stages
              </span>
              <span aria-hidden="true">·</span>
              <span>Strikes {state.osProofStrikes}/3</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  state.osProofSpoofsBlocked > 0
                    ? 'text-[var(--color-accent-sky-ink)] font-medium'
                    : 'text-[var(--color-accent-sky)] font-medium'
                }
              >
                {state.osProofSpoofsBlocked} Spoofs Blocked
              </span>
              <button
                type="button"
                onClick={onTestTaskGuardSpoofBlock}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-sans font-medium text-[var(--color-ink-primary)] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Test Anti-Cheat Guard
              </button>
            </div>
          </div>

          <div
            role="group"
            aria-label="Click any OS stage to inspect its verifiable receipt"
            className="flex flex-wrap items-center gap-2"
          >
            {state.osProofStages.map((st) => {
              const selected = selectedReceiptStage === st.stage;
              const dotClass =
                st.status === 'verified'
                  ? 'bg-[var(--color-status-emerald)]'
                  : st.status === 'bounced'
                    ? 'bg-[var(--color-status-danger)]'
                    : st.status === 'awaiting_human'
                      ? 'bg-[var(--color-accent-primary)]'
                      : 'bg-[var(--color-border-control)]';
              const statusLabel =
                st.status === 'verified'
                  ? '✓'
                  : st.status === 'bounced'
                    ? '↩'
                    : st.status === 'awaiting_human'
                      ? 'Gate'
                      : 'Pending';
              const pillClass = selected
                ? 'bg-[var(--color-surface-high)] border-[var(--color-accent-container)] text-[var(--color-ink-primary)]'
                : st.status === 'awaiting_human'
                  ? 'bg-[var(--color-accent-amber-bg)] border-[var(--color-accent-primary)]/75 text-[var(--color-accent-amber-ink)] hover:border-[var(--color-accent-primary)]'
                  : st.status === 'bounced'
                    ? 'bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)]/60 text-[var(--color-status-danger-ink)]'
                    : st.status === 'verified'
                      ? 'bg-[var(--color-surface-lowest)] border-[var(--color-status-healthy)]/50 text-[var(--color-ink-primary)]'
                      : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]';
              return (
                <button
                  key={st.stage}
                  type="button"
                  aria-expanded={selected}
                  onClick={() =>
                    setSelectedReceiptStage((prev) =>
                      prev === st.stage ? null : st.stage
                    )
                  }
                  className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium border inline-flex items-center gap-2 transition-colors motion-reduce:transition-none tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] ${pillClass}`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`}
                  />
                  <span>{st.label}</span>
                  <span aria-hidden="true" className="opacity-60">
                    ·
                  </span>
                  <span className="text-[11px]">{statusLabel}</span>
                </button>
              );
            })}

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onMarkOsProofDone}
                className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] text-[#0E0E10] hover:opacity-95 text-xs font-bold transition-opacity motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Mark Done ✓
              </button>
              <button
                type="button"
                aria-expanded={osBounceOpen}
                onClick={() => {
                  setOsBounceOpen((v) => !v);
                  osBounceValidation.clearError();
                }}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-medium text-[var(--color-ink-primary)] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Send Back with Fixes
              </button>
            </div>
          </div>

          <StatusRegion variant="status" collapseWhenEmpty>
            {state.osProofLastGuardReport && (
              <div
                data-testid="os-proof-guard-report"
                className="rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--color-accent-sky)]/50 px-3.5 py-2.5 text-xs font-mono text-[var(--color-accent-sky-ink)] leading-relaxed"
              >
                {state.osProofLastGuardReport}
              </div>
            )}
          </StatusRegion>

          {osBounceOpen && (
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (!osBounceValidation.validateOnSubmit(osBounceText)) return;
                onBounceOsProof(osBounceText.trim());
                setOsBounceText('');
                osBounceValidation.clearError();
                setOsBounceOpen(false);
              }}
              className="pt-1"
            >
              <FormField
                id="os-bounce-input"
                label="Describe what needs fixing before sign-off"
                labelHidden
                required
                error={osBounceValidation.error}
                className="space-y-1.5"
              >
                {(controlProps) => (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={osBounceValidation.inputRef}
                      {...controlProps}
                      type="text"
                      value={osBounceText}
                      onChange={(e) => {
                        setOsBounceText(e.target.value);
                        if (osBounceValidation.error) {
                          osBounceValidation.clearError();
                        }
                      }}
                      placeholder="Describe what needs fixing before Stage 6 sign-off..."
                      className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    />
                    <button
                      type="submit"
                      className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] text-[#0E0E10] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Send Back →
                    </button>
                  </div>
                )}
              </FormField>
            </form>
          )}

          {activeReceipt && (
            <div className="rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono text-[var(--color-accent-primary)] tabular-nums">
                  {activeReceipt.label} ·{' '}
                  {activeReceipt.shaShort
                    ? `Receipt SHA ${activeReceipt.shaShort}`
                    : 'No git SHA recorded yet'}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedReceiptStage(null)}
                  className="min-h-[44px] min-w-[44px] px-2 text-xs text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Close Receipt
                </button>
              </div>
              <pre
                className={`text-xs font-mono whitespace-pre-wrap overflow-x-auto ${
                  activeReceipt.status === 'verified'
                    ? 'text-[var(--color-status-healthy)]'
                    : activeReceipt.status === 'bounced'
                      ? 'text-[var(--color-status-danger-ink)]'
                      : 'text-[var(--color-text-muted)]'
                }`}
              >
                {activeReceipt.receiptOutput}
              </pre>
            </div>
          )}
        </section>

        {/* 3. THREE ISOLATED SELF-CONTAINED STUDIO CARDS */}
        <section
          aria-label="North Barn Isolated Studios"
          className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch"
        >
          {(
            [
              {
                id: 'film' as const,
                title: 'Music & Video Studio',
                dbBadge: 'Isolated Film Vault · 7 Stages',
                dotColor: 'bg-[var(--color-accent-container)]',
                summary:
                  'Plan the full story & song beat map, lock multi-angle character & prop sheets, stage 3D camera moves in Loom3D, and finish 4K masters.',
                cta: 'Open Music & Video Studio →',
                snapAction: onOpen3DCinemaStage,
                snapLabel: 'Open Live 3D Cinema Stage',
              },
              {
                id: 'game' as const,
                title: 'Game Studio',
                dbBadge: 'Isolated Game Vault · 6 Stages',
                dotColor: 'bg-[var(--color-status-emerald)]',
                summary:
                  'Plan the complete game loop, menus, arenas, and rosters with strict separation between HBHL Honest Barn Sim physics and Pure Beef 3D Arcade.',
                cta: 'Open Game Studio →',
                snapAction: onOpen3DGameEngine,
                snapLabel: 'Launch 60fps 3D Game Engine',
              },
              {
                id: 'app' as const,
                title: 'App & Web Studio',
                dbBadge: 'Isolated App Vault · 7 Stages',
                dotColor: 'bg-[var(--color-accent-primary)]',
                summary:
                  'Architect complete multi-screen apps, menus, and editable SVG brand vectors verified side-by-side in Obsidian Dark and Sunlight Paper (#F4F5F7).',
                cta: 'Open App & Web Studio →',
                snapAction: onOpen3DSculptor,
                snapLabel: 'Open 3D Hero & Asset Forge',
              },
            ] as const
          ).map((card) => {
            const room = state.studios[card.id];
            const totalStages = STUDIO_STAGE_DEFINITIONS[card.id].length;
            const memoryCount = state.permanentNotes.filter(
              (n) => n.targetScope === card.id || n.targetScope === 'hub'
            ).length;

            return (
              <article
                key={card.id}
                className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] p-6 flex flex-col justify-between gap-6 transition-colors"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--color-text-muted)] tabular-nums">
                    <span className="inline-flex items-center gap-2 font-medium text-[var(--color-ink-primary)]">
                      <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${card.dotColor}`}
                      />
                      {card.dbBadge}
                    </span>
                    <span>
                      {room.vaultEntities.length} Sheets · {memoryCount} Rules
                    </span>
                  </div>

                  <div className="space-y-2">
                    <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--color-ink-primary)]">
                      {card.title}
                    </h2>
                    <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                      {card.summary}
                    </p>
                  </div>

                  {/* Projects Inside This Studio */}
                  <div className="pt-2 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[var(--color-text-muted)]">
                      <span>Projects Inside This Studio</span>
                      <span className="text-[var(--color-accent-primary)] tabular-nums">
                        {STUDIO_PROJECTS_CATALOG[card.id].length} Active
                      </span>
                    </div>
                    <div className="divide-y divide-[var(--border-divider)] border-y border-[var(--border-divider)]">
                      {STUDIO_PROJECTS_CATALOG[card.id].map((preset) => {
                        const isActivePreset = room.activeProjectId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              if (onSelectProjectPreset) {
                                onSelectProjectPreset(card.id, preset.id);
                              } else {
                                onOpenStudio(card.id);
                              }
                            }}
                            className="w-full min-h-[44px] py-2.5 px-2 -mx-2 rounded-lg hover:bg-[var(--color-surface-high)]/60 flex items-center justify-between gap-3 text-left transition-colors group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                aria-hidden="true"
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  isActivePreset
                                    ? 'bg-[var(--color-accent-container)]'
                                    : 'bg-[var(--color-surface-highest)]'
                                }`}
                              />
                              <span className="text-xs font-medium text-[var(--color-ink-primary)] truncate">
                                {isActivePreset ? room.projectTitle : preset.projectTitle}
                              </span>
                            </span>
                            <span className="flex items-center gap-2 shrink-0 text-[11px] font-mono text-[var(--color-text-muted)] tabular-nums">
                              <span
                                className={
                                  isActivePreset
                                    ? 'text-[var(--color-accent-primary)] font-medium'
                                    : ''
                                }
                              >
                                {isActivePreset
                                  ? `Stage ${room.activeStage}/${totalStages}`
                                  : preset.kindTag}
                              </span>
                              <span
                                aria-hidden="true"
                                className="text-[var(--color-text-muted)] group-hover:text-[var(--color-ink-primary)] group-hover:translate-x-0.5 transition-transform"
                              >
                                →
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenStudio(card.id)}
                    className="w-full min-h-[44px] rounded-xl bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] hover:opacity-90 text-sm font-semibold transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    {card.cta}
                  </button>
                  <button
                    type="button"
                    onClick={card.snapAction}
                    className="w-full min-h-[44px] rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-medium text-[var(--color-ink-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    {card.snapLabel}
                  </button>
                </div>
              </article>
            );
          })}
        </section>

        {/* 3B. REFERENCE ARCHITECTURE CONTACT SHEETS (HIGGSFIELD · GOOGLE FLOW · RUNWAY) */}
        <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5">
          <summary className="cursor-pointer font-display font-semibold text-sm text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] rounded-lg">
            <span>
              Reference Architecture Contact Sheets · Higgsfield · Google Flow · Runway
            </span>
            <span className="text-xs text-[var(--color-accent-sky)] font-semibold">
              3 Embedded Reference Sheets · Click to Zoom
            </span>
          </summary>
          <div className="pt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
            {REFERENCE_CONTACT_SHEETS.map((sheet) => (
              <button
                key={sheet.id}
                type="button"
                onClick={() => setZoomContactSheet(sheet)}
                className="text-left rounded-xl bg-[var(--color-surface-high)] hover:bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-container)]/70 overflow-hidden flex flex-col transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                <img
                  src={sheet.imageUrl}
                  alt={sheet.sourceName}
                  referrerPolicy="no-referrer"
                  className="h-36 w-full object-cover border-b border-[var(--border-hairline)]"
                />
                <div className="p-3.5 space-y-1.5">
                  <p className="text-[11px] font-bold text-[var(--color-accent-sky)]">
                    {sheet.badge}
                  </p>
                  <strong className="block text-xs text-[var(--color-accent-amber-ink)]">
                    {sheet.sourceName}
                  </strong>
                  <p className="text-[11px] text-[var(--color-text-muted)] line-clamp-2">
                    {sheet.summary}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </details>

        {/* 4. BUILT-IN SQLITE WAL PERSISTENCE & OPTIONAL READ-ONLY GOOGLE DRIVE ASSET IMPORT */}
        <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5">
          <summary className="cursor-pointer font-display font-semibold text-sm text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between gap-2 studio-focus-ring rounded-lg">
            <span>
              Built-In SQLite (WAL + STRICT) Persistence &amp; Optional Read-Only Google Drive Asset Import
            </span>
            <span
              className={`text-xs font-semibold tabular-nums ${resolvedPersistenceStatus.textClass}`}
            >
              {resolvedPersistenceStatus.summaryLabel} · {sqliteSyncedCount} persisted rows ({sqliteDbPath})
            </span>
          </summary>

          <div className="pt-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-4 space-y-3">
              <h3 className="text-sm font-bold text-[var(--color-ink-primary)]">
                Zero-Firebase Local &amp; RunPod SQLite Persistence + Optional Read-Only Drive Import
              </h3>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                All studio blueprints, Continuity Vault sheets, and permanent Jarvis rules persist automatically to <code className="text-[var(--color-accent-sky)]">{sqliteDbPath}</code> via <code className="text-[var(--color-accent-sky)]">node:sqlite</code> (WAL + STRICT tables) with zero login required. Google Drive is strictly an optional read-only external reference asset importer (never persistence and never a GPU job queue) for pulling external sheets, audio, and 3D <code>.glb</code> models into a studio vault.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {!driveConnected ? (
                  <button
                    type="button"
                    disabled={driveAuthBusy}
                    onClick={onGoogleSignIn}
                    className="min-h-[44px] px-4 rounded-lg bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] text-xs font-bold studio-focus-ring"
                  >
                    {driveAuthBusy
                      ? 'Connecting Google Drive...'
                      : 'Connect Google Drive (Read-Only Import)'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={driveScanBusy}
                      onClick={onScanDrive}
                      className="min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] text-xs font-bold studio-focus-ring"
                    >
                      {driveScanBusy ? 'Scanning Drive...' : `Rescan Google Drive (${driveUserEmail ?? 'signed in · account email unavailable'})`}
                    </button>
                    <button
                      type="button"
                      onClick={onGoogleSignOut}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] studio-focus-ring"
                    >
                      Disconnect Drive
                    </button>
                  </>
                )}
              </div>

              <StatusRegion variant="alert" collapseWhenEmpty>
                {driveError && (
                  <p className="text-xs text-[var(--color-status-danger-ink)] bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] rounded-lg p-2.5">
                    {driveError}
                  </p>
                )}
              </StatusRegion>

              <StatusRegion variant="alert" collapseWhenEmpty>
                {driveScan?.duplicateWarning && (
                  <p className="text-xs text-[var(--color-accent-amber-ink)] bg-[var(--color-accent-amber-bg)] border border-[var(--color-accent-container)] rounded-lg p-2.5">
                    {driveScan.duplicateWarning.message}
                  </p>
                )}
              </StatusRegion>
            </div>

            <div className="rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm text-[var(--color-ink-primary)]">
                  Find Runway / Higgsfield / Flow Sheets on Drive
                </strong>
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="drive-import-target"
                    className="text-[11px] text-[var(--color-text-muted)]"
                  >
                    Target Vault:
                  </label>
                  <select
                    id="drive-import-target"
                    value={importTargetStudio}
                    onChange={(e) =>
                      setImportTargetStudio(e.target.value as IsolatedStudioId)
                    }
                    className="min-h-[34px] px-2 rounded bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    <option value="film">Music & Video</option>
                    <option value="game">Game Studio</option>
                    <option value="app">App & Web</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="drive-search-box" className="sr-only">
                  Search your Google Drive files
                </label>
                <input
                  id="drive-search-box"
                  type="search"
                  value={driveQuery}
                  onChange={(e) => setDriveQuery(e.target.value)}
                  placeholder="Search runway, higgsfield, flow, sister, .glb, .wav..."
                  className="flex-1 min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                />
                <button
                  type="button"
                  disabled={!driveConnected || driveScanBusy}
                  onClick={() => onSearchDrive(driveQuery)}
                  className="min-h-[40px] px-3.5 rounded-lg bg-[#38BDF8] text-[#06131F] text-xs font-extrabold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Search Drive
                </button>
              </div>

              {driveDisplayList.length === 0 ? (
                <p className="text-xs text-[var(--color-text-muted)]">
                  {driveConnected
                    ? 'Click Search Drive or Rescan to list reference images, Markdown blueprints, songs, and 3D assets.'
                    : 'Sign in on the left to browse and route your Google Drive files into any isolated studio vault.'}
                </p>
              ) : (
                <div className="max-h-44 overflow-y-auto space-y-1.5">
                  {driveDisplayList.slice(0, 12).map((file) => (
                    <div
                      key={file.id}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--color-ink-primary)] truncate">
                          {file.name}
                        </p>
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {file.category.replace('_', ' ')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onImportDriveToStudio(importTargetStudio, file)
                        }
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                      >
                        + {importTargetStudio.toUpperCase()} Vault
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </details>

        {/* 5. PERMANENT STUDIO RULES & PERSISTENT AGENT MEMORY */}
        <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5">
          <summary className="cursor-pointer font-display font-semibold text-sm text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] rounded-lg">
            <span>
              Permanent Studio Rules & Operational Notes · Persistent Jarvis Memory
            </span>
            <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
              {state.permanentNotes.length} Saved Rules
            </span>
          </summary>

          <div className="pt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="hub-notes-search" className="sr-only">
                Search permanent rules and operational notes
              </label>
              <input
                id="hub-notes-search"
                type="search"
                value={notesSearch}
                onChange={(e) => setNotesSearch(e.target.value)}
                placeholder="Search persistent rules across studios..."
                className="flex-1 min-w-[220px] min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              />
              <select
                aria-label="Filter rules by studio scope"
                value={notesScopeFilter}
                onChange={(e) =>
                  setNotesScopeFilter(
                    e.target.value as 'all' | JarvisScopeId
                  )
                }
                className="min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                <option value="all">All Studios</option>
                <option value="hub">Studio Hub (Global)</option>
                <option value="film">Music & Video Only</option>
                <option value="game">Game Studio Only</option>
                <option value="app">App & Web Only</option>
              </select>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!noteText.trim()) return;
                onAddPermanentNote({
                  targetScope: noteTarget,
                  kind: noteKind,
                  title: noteTitle.trim() || 'Studio Continuity Rule',
                  text: noteText.trim(),
                  pinned: notePinned,
                });
                setNoteTitle('');
                setNoteText('');
              }}
              className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-[var(--color-surface-high)] p-3 rounded-lg border border-[var(--border-hairline)]"
            >
              <select
                aria-label="Rule or Note kind"
                value={noteKind}
                onChange={(e) =>
                  setNoteKind(e.target.value as 'rule' | 'note')
                }
                className="md:col-span-2 min-h-[40px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                <option value="rule">Permanent Rule</option>
                <option value="note">Studio Note</option>
              </select>
              <select
                aria-label="Target studio brain"
                value={noteTarget}
                onChange={(e) =>
                  setNoteTarget(e.target.value as JarvisScopeId)
                }
                className="md:col-span-2 min-h-[40px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                <option value="film">Music & Video</option>
                <option value="game">Game Studio</option>
                <option value="app">App & Web</option>
                <option value="hub">All (Global Hub)</option>
              </select>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Short title (e.g. Ranger Cloak Continuity)"
                aria-label="Short rule title"
                className="md:col-span-3 min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              />
              <input
                type="text"
                required
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Rule Jarvis must remember across every stage & session..."
                aria-label="Permanent rule text"
                className="md:col-span-3 min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              />
              <div className="md:col-span-2 flex items-center gap-2">
                <label className="flex items-center gap-1 min-h-[44px] min-w-[44px] px-2 text-xs text-[var(--color-text-muted)] whitespace-nowrap cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notePinned}
                    onChange={(e) => setNotePinned(e.target.checked)}
                  />
                  Pin
                </label>
                <button
                  type="submit"
                  className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Save Memory
                </button>
              </div>
            </form>

            <FilterResultStatus
              count={filteredNotes.length}
              isFiltered={
                notesSearch.trim().length > 0 || notesScopeFilter !== 'all'
              }
              itemLabel="permanent rule"
              emptyMessage={
                notesSearch.trim()
                  ? `No permanent rules matched "${notesSearch.trim()}".`
                  : 'No permanent rules in this studio scope.'
              }
              onReset={() => {
                setNotesSearch('');
                setNotesScopeFilter('all');
              }}
              data-testid="hub-notes-filter-status"
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {filteredNotes.map((n) => (
                <div
                  key={n.id}
                  className="rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-3 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-[11px] text-[var(--color-accent-sky)]">
                      <span className="font-bold uppercase">{n.targetScope}</span>
                      <span aria-hidden="true">·</span>
                      <span>{n.kind === 'rule' ? 'Permanent Rule' : 'Note'}</span>
                      {n.pinned && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[var(--color-accent-primary)]">Pinned</span>
                        </>
                      )}
                    </div>
                    <strong className="block text-xs text-[var(--color-ink-primary)]">
                      {n.title}
                    </strong>
                    <p className="text-xs text-[var(--color-text-muted)]">{n.text}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeletePermanentNote(n.id)}
                    className="px-2 py-1 rounded text-xs text-[var(--color-text-muted)] hover:text-[var(--color-status-danger-ink)] border border-[var(--border-hairline)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    Remove
                    <span className="sr-only"> memory {n.title}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </details>

        {/* 6. QUICK START OR 100% AUTO-PRODUCE FULL PRODUCTION */}
        <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5">
          <summary className="cursor-pointer font-display font-semibold text-sm text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] rounded-lg">
            <span>
              Start or 100% Auto-Produce a Full Front-to-Back Production in Any Studio
            </span>
            <span className="text-xs text-[var(--color-accent-primary)]">Co-Direct or One-Shot</span>
          </summary>

          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!newTitleValidation.validateOnSubmit(newTitle)) return;
              onCreateOrAutoProduceProject({
                studioId: newStudio,
                kindTag: newKindTag.trim() || 'Full Studio Production',
                title: newTitle.trim(),
                conceptSummary:
                  newConcept.trim() ||
                  'Complete front-to-back studio production with connected characters, scenes, and style.',
                autoProduce: false,
              });
            }}
            className="pt-4 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="hub-new-studio"
                  className="text-xs font-semibold text-[var(--color-text-muted)]"
                >
                  Target Self-Contained Studio
                </label>
                <select
                  id="hub-new-studio"
                  value={newStudio}
                  onChange={(e) =>
                    setNewStudio(e.target.value as IsolatedStudioId)
                  }
                  className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  <option value="film">Music & Video Studio (7 Stages)</option>
                  <option value="game">Game Studio (6 Stages)</option>
                  <option value="app">App & Web Studio (7 Stages)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="hub-new-kind"
                  className="text-xs font-semibold text-[var(--color-text-muted)]"
                >
                  Production Format
                </label>
                <input
                  id="hub-new-kind"
                  type="text"
                  value={newKindTag}
                  onChange={(e) => setNewKindTag(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                />
              </div>
              <FormField
                id="hub-new-title"
                label="Project Title"
                required
                error={newTitleValidation.error}
                className="space-y-1"
              >
                {(controlProps) => (
                  <input
                    ref={newTitleValidation.inputRef}
                    {...controlProps}
                    type="text"
                    value={newTitle}
                    onChange={(e) => {
                      setNewTitle(e.target.value);
                      if (newTitleValidation.error) {
                        newTitleValidation.clearError();
                      }
                    }}
                    placeholder="e.g. Northern Lights Feature Video or Barn League 26"
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  />
                )}
              </FormField>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="hub-new-concept"
                className="text-xs font-semibold text-[var(--color-text-muted)]"
              >
                Full Production Vision (Characters, Scenes, Menus & Style Connections)
              </label>
              <textarea
                id="hub-new-concept"
                rows={2}
                value={newConcept}
                onChange={(e) => setNewConcept(e.target.value)}
                placeholder="Describe the complete story, game loop, or app architecture you want Jarvis to plan and build stage by stage..."
                className="w-full rounded-lg bg-[var(--color-surface-lowest)] border border-border-control p-3 text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-lg bg-[#38BDF8] text-[#06131F] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Create & Co-Direct Stage 1 →
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!newTitleValidation.validateOnSubmit(newTitle)) return;
                  onCreateOrAutoProduceProject({
                    studioId: newStudio,
                    kindTag: newKindTag.trim() || 'Full Studio Production',
                    title: newTitle.trim(),
                    conceptSummary:
                      newConcept.trim() ||
                      'Complete front-to-back auto-produced build.',
                    autoProduce: true,
                  });
                }}
                className="min-h-[44px] px-4 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                100% Auto-Produce All Stages →
              </button>
            </div>
          </form>
        </details>

        {/* 7. CROSS-STUDIO CONTINUITY ASSET SEARCH */}
        <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5">
          <summary className="cursor-pointer font-display font-semibold text-sm text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] rounded-lg">
            <span>
              Search Saved Characters, Scenes, Props & Brand Vectors Across Studios
            </span>
            <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
              {allVaultAssets.length} Continuity Sheets
            </span>
          </summary>

          <div className="pt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="hub-asset-search" className="sr-only">
                Search saved continuity sheets
              </label>
              <input
                id="hub-asset-search"
                type="search"
                value={assetQuery}
                onChange={(e) => setAssetQuery(e.target.value)}
                placeholder="Search Aiyla, Ranger, Lantern, Arena, Crest SVG..."
                className="flex-1 min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              />
              <div
                role="group"
                aria-label="Filter continuity sheets by studio"
                className="flex flex-wrap items-center gap-2"
              >
                {(
                  [
                    { id: 'all', label: 'All Studios' },
                    { id: 'film', label: 'Music & Video' },
                    { id: 'game', label: 'Game Studio' },
                    { id: 'app', label: 'App & Web' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={assetStudioFilter === f.id}
                    onClick={() => setAssetStudioFilter(f.id)}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] ${
                      assetStudioFilter === f.id
                        ? 'bg-[var(--color-accent-amber-bg)] border-[var(--color-accent-container)] text-[var(--color-accent-amber-ink)]'
                        : 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <FilterResultStatus
              count={allVaultAssets.length}
              isFiltered={
                assetQuery.trim().length > 0 || assetStudioFilter !== 'all'
              }
              itemLabel="continuity sheet"
              emptyMessage={
                assetQuery.trim()
                  ? `No continuity sheets matched "${assetQuery.trim()}".`
                  : 'No continuity sheets in this studio.'
              }
              onReset={() => {
                setAssetQuery('');
                setAssetStudioFilter('all');
              }}
              data-testid="hub-assets-filter-status"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {allVaultAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] overflow-hidden flex flex-col"
                >
                  {onInspectVaultEntity ? (
                    <button
                      type="button"
                      onClick={() => onInspectVaultEntity(asset)}
                      aria-label={`Inspect ${asset.name}`}
                      className="h-32 w-full block overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      <VaultImage src={asset.imageUrl} alt={asset.name} />
                    </button>
                  ) : (
                    <div className="h-32 w-full">
                      <VaultImage src={asset.imageUrl} alt={asset.name} />
                    </div>
                  )}
                  <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-bold text-[var(--color-accent-sky)] uppercase">
                        {asset.studioId} · {asset.kind}
                      </p>
                      <strong className="text-xs text-[var(--color-ink-primary)]">
                        {asset.name}
                      </strong>
                      <p className="text-[11px] text-[var(--color-text-muted)] line-clamp-2 mt-0.5">
                        {asset.reasonWhy}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {onInspectVaultEntity && (
                        <button
                          type="button"
                          onClick={() => onInspectVaultEntity(asset)}
                          className="min-h-[34px] px-2.5 rounded bg-[var(--color-accent-amber-bg)] border border-[var(--color-accent-container)]/60 hover:border-[var(--color-accent-container)] text-xs font-semibold text-[var(--color-accent-amber-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                        >
                          Inspect
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenStudio(asset.studioId)}
                        className="flex-1 min-h-[34px] px-2 rounded bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-container)] text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                      >
                        Open in {asset.studioId.toUpperCase()} →
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </details>

        {/* 8. 10-TRICK STAGE MAGIC & ILLUSIONS LIBRARY */}
        <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5">
          <summary className="cursor-pointer font-display font-semibold text-sm text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] rounded-lg">
            <span>
              Stage Magic & Illusions Library · 10 Executable 60fps Optical, Audio & Timing Tricks
            </span>
            <span className="text-xs text-[var(--color-accent-sky)] tabular-nums">
              10 Tricks ·{' '}
              {state.studios.game.gameRuleFence === 'hbhl_sim'
                ? 'HBHL Honest Sim Guard Active'
                : state.studios.game.gameRuleFence === 'pure_beef'
                  ? 'Pure Beef Arcade Fence'
                  : 'Standard Division Fence'}
            </span>
          </summary>

          <div className="pt-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="magic-target-studio"
                  className="text-xs text-[var(--color-text-muted)]"
                >
                  Arm Tricks Onto Studio
                </label>
                <select
                  id="magic-target-studio"
                  value={magicTargetStudio}
                  onChange={(e) => {
                    setMagicTargetStudio(e.target.value as IsolatedStudioId);
                    setMagicConflictAlert(null);
                  }}
                  className="w-full min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  <option value="film">Music & Video Studio</option>
                  <option value="game">Game Studio</option>
                  <option value="app">App & Web Studio</option>
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="magic-rule-fence"
                  className="text-xs text-[var(--color-text-muted)]"
                >
                  Game Mode Rule Fence
                </label>
                <select
                  id="magic-rule-fence"
                  value={state.studios.game.gameRuleFence}
                  onChange={(e) => {
                    onChangeGameRuleFence(
                      e.target.value as GameDivisionRuleFence
                    );
                    setMagicConflictAlert(null);
                  }}
                  className="w-full min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  <option value="hbhl_sim">HBHL Sim Honest Physics</option>
                  <option value="pure_beef">Pure Beef Arcade Only</option>
                  <option value="standard">Standard Studio Profile</option>
                </select>
              </div>

              <div className="md:col-span-2 space-y-1">
                <label htmlFor="magic-search" className="text-xs text-[var(--color-text-muted)]">
                  Search Optical, Psychoacoustic & Timing Illusions
                </label>
                <input
                  id="magic-search"
                  type="search"
                  value={magicSearch}
                  onChange={(e) => setMagicSearch(e.target.value)}
                  placeholder="Search Pepper's Ghost, Shepard riser, hit-stop, parallax..."
                  className="w-full min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                />
              </div>
            </div>

            <div
              role="group"
              aria-label="Filter stage magic tricks by studio"
              className="flex flex-wrap items-center gap-2"
            >
              {(
                [
                  { id: 'all', label: 'All Studios' },
                  { id: 'film', label: 'Music & Video' },
                  { id: 'game', label: 'Game Studio' },
                  { id: 'app', label: 'App & Web' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={magicStudioFilter === f.id}
                  onClick={() => setMagicStudioFilter(f.id)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] ${
                    magicStudioFilter === f.id
                      ? 'bg-[var(--color-accent-sky-bg)] border-[var(--color-accent-sky)] text-[var(--color-accent-sky-ink)]'
                      : 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <StatusRegion variant="alert" collapseWhenEmpty>
              {magicConflictAlert && (
                <div className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] p-3 text-xs text-[var(--color-status-danger-ink)]">
                  {magicConflictAlert}
                </div>
              )}
            </StatusRegion>

            <FilterResultStatus
              count={filteredMagicTricks.length}
              isFiltered={
                magicSearch.trim().length > 0 || magicStudioFilter !== 'all'
              }
              itemLabel="stage magic trick"
              emptyMessage={
                magicSearch.trim()
                  ? `No stage magic tricks matched "${magicSearch.trim()}".`
                  : 'No stage magic tricks for this studio.'
              }
              onReset={() => {
                setMagicSearch('');
                setMagicStudioFilter('all');
              }}
              data-testid="hub-magic-filter-status"
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredMagicTricks.map((trick) => {
                const armed =
                  state.studios[magicTargetStudio].armedMagicTrickIds.includes(
                    trick.id
                  );
                return (
                  <div
                    key={trick.id}
                    className="rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[var(--color-text-muted)]">
                        <span className="text-[var(--color-accent-primary)] font-bold tabular-nums">
                          Trick #{trick.number} · {trick.category}
                        </span>
                        <span>{trick.studios.join(' · ').toUpperCase()}</span>
                      </div>
                      <strong className="block text-sm text-[var(--color-ink-primary)]">
                        {trick.title}
                      </strong>
                      <p className="text-xs text-[var(--color-text-muted)]">
                        {trick.magicianSummary}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSandboxTrick(trick);
                          setClearCupReveal(false);
                        }}
                        className="min-h-[38px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--color-accent-sky)]/50 text-xs font-semibold text-[var(--color-accent-sky-ink)] hover:bg-[var(--color-accent-sky-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                      >
                        Test Live 60fps Sandbox
                      </button>
                      <button
                        type="button"
                        aria-pressed={armed}
                        onClick={() => {
                          const err = onToggleStageMagicArm(
                            magicTargetStudio,
                            trick.id
                          );
                          setMagicConflictAlert(err);
                        }}
                        className={`min-h-[38px] px-3 rounded-lg text-xs font-bold border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] ${
                          armed
                            ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-emerald)] text-[var(--color-status-ok-ink)]'
                            : 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                        }`}
                      >
                        {armed
                          ? `Armed on ${magicTargetStudio.toUpperCase()} ✓`
                          : `Arm on ${magicTargetStudio.toUpperCase()}`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </details>
      </main>

      {/* FLOATING JARVIS COMMAND BAR (COLLAPSED) & EXPANDED MODAL DIALOG */}
      {!state.hubJarvisOpen && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 w-[min(540px,calc(100vw-2rem))]">
          <button
            ref={hubJarvisTriggerRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={state.hubJarvisOpen}
            onClick={() => {
              openedFromBottomBarRef.current = true;
              onToggleHubJarvis();
            }}
            className="w-full min-h-[52px] px-4 py-2 rounded-full bg-[var(--color-surface-container)]/90 backdrop-blur-xl border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] shadow-2xl flex items-center justify-between gap-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] shrink-0"
              />
              <span className="text-xs sm:text-sm text-[var(--color-text-muted)] truncate">
                Ask Jarvis to direct a beat, inspect continuity, or open a studio…
              </span>
            </span>
            <span className="shrink-0 px-3 py-1 rounded-full bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-[11px] font-mono text-[var(--color-ink-primary)]">
              Jarvis
            </span>
          </button>
        </div>
      )}

      <ModalDialog
        open={state.hubJarvisOpen}
        onClose={onToggleHubJarvis}
        ariaLabel="Hub Jarvis Chat Window"
        backdropClassName="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px] flex items-end justify-center sm:justify-end p-3 sm:p-5"
        panelClassName="w-full sm:w-[420px] max-w-full flex flex-col rounded-2xl studio-focus-ring"
      >
        <ViewportOverlayFrame
          as="aside"
          aria-label="Hub Jarvis Chat Window"
          className="w-full h-[min(520px,calc(100vh-2rem))] h-[min(520px,calc(100dvh-2rem))] rounded-2xl bg-[var(--color-surface-low)]/95 backdrop-blur-xl border border-[var(--border-hairline)] shadow-2xl"
        >
          <div className="px-4 py-3 border-b border-[var(--border-divider)] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[var(--color-status-emerald)] shrink-0"
                />
                <strong className="font-display text-sm font-semibold text-[var(--color-ink-primary)]">
                  Studio Hub Jarvis
                </strong>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-[var(--color-text-muted)]">
                  SQLite Memory
                </span>
              </div>
              <p className="text-[11px] text-[var(--color-text-muted)] mt-0.5">
                Coordinates across all 3 isolated studios
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleHubJarvis}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              Close
            </button>
          </div>

          <StatusRegion
            variant="log"
            aria-label="Studio Hub Jarvis chat log"
            className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 bg-[var(--color-surface-lowest)]"
          >
            {state.hubChatLog.map((m) => (
              <div
                key={m.id}
                className={`p-3 rounded-xl text-xs border ${
                  m.role === 'user'
                    ? 'bg-[var(--color-surface-high)] border-[var(--border-hairline-hover)] ml-6 text-[var(--color-ink-primary)]'
                    : 'bg-[var(--color-surface-low)] border-[var(--border-hairline)] mr-2 text-[var(--color-ink-primary)]'
                }`}
              >
                <p className="whitespace-pre-wrap leading-relaxed">{m.text}</p>
              </div>
            ))}
          </StatusRegion>

          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!hubJarvisValidation.validateOnSubmit(hubDraft)) return;
              onSendHubJarvisMessage(hubDraft.trim(), []);
              setHubDraft('');
              hubJarvisValidation.clearError();
            }}
            className="p-3 border-t border-[var(--border-divider)] bg-[var(--color-surface-low)] rounded-b-2xl"
          >
            <FormField
              id="hub-jarvis-box"
              label="Ask Hub Jarvis"
              labelHidden
              required
              error={hubJarvisValidation.error}
              className="space-y-1.5"
            >
              {(controlProps) => (
                <div className="flex items-center gap-2">
                  <input
                    ref={hubJarvisValidation.inputRef}
                    {...controlProps}
                    type="text"
                    value={hubDraft}
                    onChange={(e) => {
                      setHubDraft(e.target.value);
                      if (hubJarvisValidation.error) {
                        hubJarvisValidation.clearError();
                      }
                    }}
                    placeholder="Ask Hub Jarvis which studio to open..."
                    className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  />
                  {hubJarvisBusy ? (
                    <button
                      type="button"
                      onClick={onStopHubJarvis}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] text-xs font-semibold text-[var(--color-status-danger-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      type="submit"
                      className="min-h-[44px] px-4 rounded-xl bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] text-xs font-semibold hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Send
                    </button>
                  )}
                </div>
              )}
            </FormField>
          </form>
        </ViewportOverlayFrame>
      </ModalDialog>

      {/* STAGE MAGIC 60FPS LIVE SANDBOX MODAL */}
      <ModalDialog
        open={Boolean(activeSandboxTrick)}
        onClose={() => setActiveSandboxTrick(null)}
        ariaLabelledBy="magic-modal-title"
        backdropClassName="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-50"
        panelClassName="max-w-2xl w-full rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-6 space-y-4"
      >
        {activeSandboxTrick && (
          <>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="magic-modal-title"
                  className="font-display text-lg font-semibold text-[var(--color-ink-primary)]"
                >
                  {activeSandboxTrick.title}
                </h2>
                <p className="text-xs text-[var(--color-text-muted)]">
                  60fps Live Optical & Timing Sandbox · Toggle Clear-Cup Reveal to inspect the mechanism
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveSandboxTrick(null)}
                className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Close
              </button>
            </div>

            <div className="rounded-xl overflow-hidden border border-[var(--border-hairline)] bg-[var(--color-surface-lowest)]">
              <canvas
                ref={magicCanvasRef}
                role="img"
                aria-label={`${activeSandboxTrick.title} live stage magic animation`}
                width={640}
                height={280}
                data-testid="stage-magic-live-canvas"
                className="w-full h-auto block"
              />
            </div>

            <p className="text-xs text-[var(--color-status-ok-ink)] bg-[var(--color-surface-lowest)] border border-[var(--color-status-emerald)]/40 rounded-xl p-3.5">
              {clearCupReveal
                ? `Clear-Cup Mechanism: ${activeSandboxTrick.clearCupMechanism}`
                : `Audience Effect: ${activeSandboxTrick.magicianSummary}`}
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <ToggleButton
                  pressed={sandboxPaused}
                  onClick={() => setSandboxPaused((p) => !p)}
                  data-testid="stage-magic-pause-toggle"
                  className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  {sandboxPaused ? 'Play animation' : 'Pause animation'}
                </ToggleButton>
                <button
                  type="button"
                  aria-pressed={clearCupReveal}
                  onClick={() => setClearCupReveal((v) => !v)}
                  className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] text-[#0E0E10] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  {clearCupReveal
                    ? 'Clear-Cup Reveal (Mechanism Exposed)'
                    : 'Magician Mode (Illusion ON)'}
                </button>
                <button
                  type="button"
                  onClick={playShepardAudioPreview}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Hear Psychoacoustic Riser
                </button>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <label htmlFor="illusion-intensity" className="text-[var(--color-text-muted)]">
                  Intensity
                </label>
                <input
                  id="illusion-intensity"
                  type="range"
                  min={20}
                  max={100}
                  value={illusionIntensity}
                  onChange={(e) => setIllusionIntensity(Number(e.target.value))}
                  className="studio-slider min-h-[44px] min-w-[44px] px-1 accent-[#F59E0B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                />
                <span className="font-mono text-[var(--color-accent-primary)] tabular-nums">
                  {illusionIntensity}%
                </span>
              </div>
            </div>
          </>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(zoomContactSheet)}
        onClose={() => setZoomContactSheet(null)}
        ariaLabelledBy="hub-contact-zoom-title"
        backdropClassName="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 z-50"
        panelClassName="max-w-4xl w-full max-h-[90vh] overflow-y-auto rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-6 space-y-4"
      >
        {zoomContactSheet && (
          <>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2
                  id="hub-contact-zoom-title"
                  className="font-display text-lg font-semibold text-[var(--color-ink-primary)]"
                >
                  {zoomContactSheet.sourceName}
                </h2>
                <p className="text-xs font-mono text-[var(--color-accent-primary)]">
                  {zoomContactSheet.badge}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setZoomContactSheet(null)}
                className="min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Close
              </button>
            </div>
            <img
              src={zoomContactSheet.imageUrl}
              alt={zoomContactSheet.sourceName}
              referrerPolicy="no-referrer"
              className="w-full max-h-[60vh] object-contain rounded-xl border border-[var(--border-hairline)] bg-[var(--color-surface-lowest)]"
            />
            <p className="text-xs text-[var(--color-text-muted)]">
              {zoomContactSheet.summary}
            </p>
            <ul className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
              {zoomContactSheet.patternsMapped.map((pat) => (
                <li
                  key={pat}
                  className="rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-3 text-[var(--color-ink-primary)]"
                >
                  ✓ {pat}
                </li>
              ))}
            </ul>
          </>
        )}
      </ModalDialog>
    </div>
  );
}
