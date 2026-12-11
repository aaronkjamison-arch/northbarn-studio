import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getScopedPermanentNotes,
  REFERENCE_CONTACT_SHEETS,
  STUDIO_STAGE_DEFINITIONS,
  type IsolatedStudioRoomState,
  type JarvisAttachment,
  type PermanentStudioNote,
  type ReferenceContactSheetItem,
  type SnapDockTabId,
  type TeaStemMixLevels,
  type VaultEntitySheet,
} from '../../hub/northBarnStudioStore';
import { VaultImage } from './VaultImage';
import { ViewportOverlayFrame } from '../a11y/ResponsiveLayout';
import {
  KeyboardResizableSplitter,
  SplitterStepControls,
} from '../a11y/KeyboardResizableSplitter';
import { Tab, TabList, TabPanel, Tabs } from '../ui/Tabs';
import { ModalDialog } from '../ui/ModalDialog';
import { IconButton } from '../ui/IconButton';
import { CompactPillButton } from '../ui/CompactPillButton';
import { ToggleButton } from '../ui/ToggleButton';
import { StatusRegion } from '../ui/StatusRegion';
import { FormField, useFieldValidation } from '../ui/FormField';
import {
  VAULT_SAVE_ERROR_EVENT,
  type VaultSaveErrorDetail,
} from '../../hub/studioSqlitePersistence';
import type { StudioDriveFileItem } from '../../hub/studioHubPlanner';

export type JarvisProposalSaveStatus =
  | 'pending'
  | 'saving'
  | 'saved'
  | 'blocked_read_only'
  | 'error';

export interface JarvisPendingProposalSummary {
  msgId: string;
  summaryLines: string[];
  applied?: boolean;
  saveStatus?: JarvisProposalSaveStatus;
  saveError?: string | null;
}

export interface JarvisSideSnapDockProps {
  open: boolean;
  floating: boolean;
  activeTab: SnapDockTabId;
  widthPx: number;
  room: IsolatedStudioRoomState;
  permanentNotes: PermanentStudioNote[];
  driveFiles: StudioDriveFileItem[];
  driveConnected: boolean;
  jarvisBusy: boolean;
  jarvisError: string | null;
  onSelectTab: (tab: SnapDockTabId) => void;
  onChangeWidthPx: (w: number) => void;
  onToggleFloating: () => void;
  onClose: () => void;
  onSendMessage: (text: string, attachments: JarvisAttachment[]) => void;
  onStopJarvis: () => void;
  onAddPermanentMemory: (title: string, text: string, kind: 'rule' | 'note') => void;
  onAutoFinishAllStages: () => void;
  onPlaceReplyInStoryBox?: (text: string) => void;
  onPopulateCurrentStep?: () => void;
  pendingProposals?: Record<string, JarvisPendingProposalSummary>;
  onApplyProposal?: (msgId: string) => void;
  onDismissProposal?: (msgId: string) => void;
  onImportDriveFileToVault: (file: StudioDriveFileItem) => void;
  onTogglePinVaultEntity: (entityId: string) => void;
  onInspectVaultEntity?: (entity: VaultEntitySheet) => void;
  onUpdateTeaMix: (patch: Partial<TeaStemMixLevels>) => void;
  onOpen3DSculptorWithAngle: (angleLabel: string) => void;
  onGoogleSignIn: () => void;
}

const STUDIO_PERSONA_LABELS = {
  film: {
    name: '4-Agent Film Producer Crew (Jarvis)',
    badge: 'Showrunner · Board Op · Tea-Ride · Blind Critic · Carbon',
    quickChips: [
      'Tighten Beat 1 Mirror Pond & Beat 9 White Tree Reunion',
      'Create a 3-angle turnaround suite for Winged Silver Crown',
      'Audit all 12 beats for Silent Acting & zero Mirror Pond torches',
    ],
  },
  game: {
    name: 'Game Studio Designer Jarvis',
    badge: 'Isolated Game Vault',
    quickChips: [
      'Plan the full 6-stage HBHL Honest Barn Sim progression',
      'Design main menu, rink HUD, and whistle coaching flow',
      'Lock a permanent rule: zero rubber-banding in HBHL Sim',
    ],
  },
  app: {
    name: 'App & Web Architect Jarvis',
    badge: 'Isolated App Vault',
    quickChips: [
      'Plan all screens, menus, and offline data flow end to end',
      'Audit Obsidian Dark (#0B0E14) + Sunlight (#F4F5F7) contrast',
      'Create a connected menu & dashboard navigation blueprint',
    ],
  },
} as const;

const SIX_RIG_VIEWS = [
  'Front',
  'Left Side',
  'Right Side',
  'Back',
  '3/4 Hero',
  'Close-Up',
] as const;

/**
 * Clamps floating dock coordinates so `x` and `y` never become negative or push
 * the drag header off-screen on narrow (320px) or short (200% zoom) viewports.
 */
export function clampFloatPosition(
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number,
  panelWidth: number
): { x: number; y: number } {
  const safeVw = Math.max(0, viewportWidth);
  const safeVh = Math.max(0, viewportHeight);
  const marginX = safeVw >= 32 ? 8 : 0;
  const marginY = safeVh >= 32 ? 8 : 0;
  const effectiveWidth = Math.min(panelWidth, Math.max(0, safeVw - marginX * 2));
  const maxX = Math.max(marginX, safeVw - effectiveWidth - marginX);
  const minVisibleHeaderHeight = Math.min(160, Math.max(48, safeVh - marginY * 2));
  const maxY = Math.max(marginY, safeVh - minVisibleHeaderHeight);
  return {
    x: Math.max(marginX, Math.min(maxX, x)),
    y: Math.max(marginY, Math.min(maxY, y)),
  };
}

export type FloatNudgeDirection = 'up' | 'down' | 'left' | 'right';

export function nudgeFloatPosition(
  pos: { x: number; y: number },
  direction: FloatNudgeDirection,
  stepPx: number,
  viewportWidth: number,
  viewportHeight: number,
  panelWidth: number
): { x: number; y: number } {
  const dx = direction === 'left' ? -stepPx : direction === 'right' ? stepPx : 0;
  const dy = direction === 'up' ? -stepPx : direction === 'down' ? stepPx : 0;
  return clampFloatPosition(
    pos.x + dx,
    pos.y + dy,
    viewportWidth,
    viewportHeight,
    panelWidth
  );
}

function JarvisSideSnapDockImpl({
  open,
  floating,
  activeTab,
  widthPx,
  room,
  permanentNotes,
  driveFiles,
  driveConnected,
  jarvisBusy,
  jarvisError,
  onSelectTab,
  onChangeWidthPx,
  onToggleFloating,
  onClose,
  onSendMessage,
  onStopJarvis,
  onAddPermanentMemory,
  onAutoFinishAllStages,
  onPlaceReplyInStoryBox,
  onPopulateCurrentStep,
  pendingProposals,
  onApplyProposal,
  onDismissProposal,
  onImportDriveFileToVault,
  onTogglePinVaultEntity,
  onInspectVaultEntity,
  onUpdateTeaMix,
  onOpen3DSculptorWithAngle,
  onGoogleSignIn,
}: JarvisSideSnapDockProps) {
  const [draftText, setDraftText] = useState('');
  const [attachments, setAttachments] = useState<JarvisAttachment[]>([]);
  const attachmentsCountRef = useRef(0);
  attachmentsCountRef.current = attachments.length;
  const composerValidation = useFieldValidation<HTMLTextAreaElement>({
    validate: (value) =>
      value.trim().length > 0 || attachmentsCountRef.current > 0
        ? null
        : 'Enter a message or attach media before sending to Jarvis.',
  });
  const [listening, setListening] = useState(false);
  const [voiceStatusMessage, setVoiceStatusMessage] = useState<string | null>(null);
  const speechRecognitionSupported =
    typeof window !== 'undefined' &&
    (typeof (window as unknown as Record<string, unknown>).SpeechRecognition ===
      'function' ||
      typeof (window as unknown as Record<string, unknown>)
        .webkitSpeechRecognition === 'function');
  const [researchQuery, setResearchQuery] = useState('twilight pine lantern cinema');
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleText, setNewRuleText] = useState('');
  const newRuleTextValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0
        ? null
        : 'Enter a rule instruction before saving to persistent memory.',
  });
  const [selectedRigAngle, setSelectedRigAngle] = useState<string>('Front');
  const [zoomContactSheet, setZoomContactSheet] =
    useState<ReferenceContactSheetItem | null>(null);
  const [placedMsgId, setPlacedMsgId] = useState<string | null>(null);
  const [floatPos, setFloatPos] = useState<{ x: number; y: number }>({
    x: 960,
    y: 72,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  // Tracks the most recent Apply so a failed vault save can be pinned to that card.
  const lastAppliedRef = useRef<{ msgId: string; at: number } | null>(null);
  const [proposalSaveErrors, setProposalSaveErrors] = useState<
    Record<string, string>
  >({});
  const [latestProposalSaveAlert, setLatestProposalSaveAlert] = useState<
    string | null
  >(null);

  const scopedNotes = useMemo(
    () => getScopedPermanentNotes(permanentNotes, room.studioId),
    [permanentNotes, room.studioId]
  );
  const persona = STUDIO_PERSONA_LABELS[room.studioId];
  const stageDef = useMemo(
    () =>
      STUDIO_STAGE_DEFINITIONS[room.studioId].find(
        (s) => s.stage === room.activeStage
      ) ?? STUDIO_STAGE_DEFINITIONS[room.studioId][0],
    [room.studioId, room.activeStage]
  );
  const lockedStyle = useMemo(
    () =>
      room.stylePacks.find((s) => s.id === room.lockedStyleId) ??
      room.stylePacks[0],
    [room.stylePacks, room.lockedStyleId]
  );

  // Buffer stem slider drags in local state so rapid drag ticks do not reconcile root App state.
  const [teaMixDraft, setTeaMixDraft] = useState<Partial<TeaStemMixLevels>>({});
  const teaMixDraftRef = useRef<Partial<TeaStemMixLevels>>({});
  const teaMixTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastExternalTeaMixRef = useRef<TeaStemMixLevels>(room.teaMix);
  const onUpdateTeaMixRef = useRef(onUpdateTeaMix);
  onUpdateTeaMixRef.current = onUpdateTeaMix;

  if (room.teaMix !== lastExternalTeaMixRef.current) {
    lastExternalTeaMixRef.current = room.teaMix;
    if (teaMixTimerRef.current !== null) {
      clearTimeout(teaMixTimerRef.current);
      teaMixTimerRef.current = null;
    }
    if (Object.keys(teaMixDraftRef.current).length > 0) {
      teaMixDraftRef.current = {};
      setTeaMixDraft({});
    }
  }

  const flushTeaMixDraft = useCallback(() => {
    if (teaMixTimerRef.current !== null) {
      clearTimeout(teaMixTimerRef.current);
      teaMixTimerRef.current = null;
    }
    const pending = teaMixDraftRef.current;
    if (Object.keys(pending).length === 0) return;
    teaMixDraftRef.current = {};
    setTeaMixDraft({});
    onUpdateTeaMixRef.current(pending);
  }, []);

  const handleBufferTeaMixSlider = useCallback(
    (patch: Partial<TeaStemMixLevels>) => {
      const nextDraft = { ...teaMixDraftRef.current, ...patch };
      teaMixDraftRef.current = nextDraft;
      setTeaMixDraft(nextDraft);
      if (teaMixTimerRef.current !== null) {
        clearTimeout(teaMixTimerRef.current);
      }
      teaMixTimerRef.current = setTimeout(() => {
        teaMixTimerRef.current = null;
        flushTeaMixDraft();
      }, 150);
    },
    [flushTeaMixDraft]
  );

  useEffect(() => {
    return () => {
      flushTeaMixDraft();
    };
  }, [flushTeaMixDraft]);

  useEffect(() => {
    if (open && activeTab === 'jarvis') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, activeTab, room.chatLog.length]);

  // Global Esc key aborts active Jarvis turn immediately
  useEffect(() => {
    if (!jarvisBusy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onStopJarvis();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [jarvisBusy, onStopJarvis]);

  // A vault save that fails right after Apply must not be shown as saved.
  useEffect(() => {
    const onVaultSaveError = (evt: Event) => {
      const detail = (evt as CustomEvent<VaultSaveErrorDetail>).detail;
      const last = lastAppliedRef.current;
      if (!detail || !last || detail.studioId !== room.studioId) return;
      if (Date.now() - last.at > 60000) return;
      setProposalSaveErrors((prev) => ({ ...prev, [last.msgId]: detail.message }));
      setLatestProposalSaveAlert(
        `Applied to board, but vault sheet NOT saved to SQLite: ${detail.message}`
      );
    };
    window.addEventListener(VAULT_SAVE_ERROR_EVENT, onVaultSaveError);
    return () =>
      window.removeEventListener(VAULT_SAVE_ERROR_EVENT, onVaultSaveError);
  }, [room.studioId]);

  if (!open) return null;

  const ingestFiles = (files: FileList | File[]) => {
    composerValidation.clearError();
    Array.from(files)
      .slice(0, 3)
      .forEach((file) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setAttachments((prev) => [
              ...prev.slice(-2),
              {
                id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: file.name || 'Pasted Frame',
                mimeType: file.type || 'image/png',
                dataUrl: reader.result as string,
              },
            ]);
          }
        };
        reader.readAsDataURL(file);
      });
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].type.startsWith('image/') || items[i].type.startsWith('video/')) {
        const f = items[i].getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      ingestFiles(imageFiles);
    }
  };

  const handleToggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const SpeechRec =
      typeof window !== 'undefined'
        ? (window as unknown as Record<string, unknown>).SpeechRecognition ||
          (window as unknown as Record<string, unknown>).webkitSpeechRecognition
        : undefined;
    if (typeof SpeechRec !== 'function') {
      setListening(false);
      setVoiceStatusMessage(
        'Browser voice dictation is unavailable in this browser.'
      );
      return;
    }
    setVoiceStatusMessage(null);
    const rec = new (SpeechRec as new () => {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onend: () => void;
      start: () => void;
      stop: () => void;
    })();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = 'en-US';
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setDraftText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleDeleteLastWord = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      setDraftText('');
      return;
    }
    setDraftText((prev) => prev.trimEnd().replace(/\S+\s*$/, ''));
  };

  const submitComposer = () => {
    if (!composerValidation.validateOnSubmit(draftText)) return;
    onSendMessage(draftText.trim(), attachments);
    setDraftText('');
    setAttachments([]);
    composerValidation.clearError();
  };

  const handleSubmitChat = (e: React.FormEvent) => {
    e.preventDefault();
    submitComposer();
  };

  const handleNudgeFloat = (direction: FloatNudgeDirection, stepPx = 40) => {
    if (!floating) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    setFloatPos((prev) =>
      nudgeFloatPosition(prev, direction, stepPx, vw, vh, widthPx)
    );
  };

  const handleStartFloatDrag = (e: React.MouseEvent) => {
    if (!floating) return;
    e.preventDefault();
    const clampedCurrent = clampFloatPosition(
      floatPos.x,
      floatPos.y,
      window.innerWidth,
      window.innerHeight,
      widthPx
    );
    const startX = e.clientX - clampedCurrent.x;
    const startY = e.clientY - clampedCurrent.y;
    const onMove = (mv: MouseEvent) => {
      setFloatPos(
        clampFloatPosition(
          mv.clientX - startX,
          mv.clientY - startY,
          window.innerWidth,
          window.innerHeight,
          widthPx
        )
      );
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const encodedQuery = encodeURIComponent(researchQuery.trim() || 'cinema lighting');
  const safeFloatPos =
    typeof window !== 'undefined'
      ? clampFloatPosition(
          floatPos.x,
          floatPos.y,
          window.innerWidth,
          window.innerHeight,
          widthPx
        )
      : { x: Math.max(8, floatPos.x), y: Math.max(8, floatPos.y) };

  return (
    <>
      {!floating && (
        <KeyboardResizableSplitter
          value={widthPx}
          min={300}
          max={560}
          step={20}
          growDirection="left"
          label="Resize Jarvis Side Snap Dock"
          showStepControls={false}
          onChange={onChangeWidthPx}
        />
      )}

      <ViewportOverlayFrame
        as="aside"
        id="reference-panel"
        aria-label={`${persona.name} and Studio Side Snap Dock`}
        style={
          floating
            ? {
                position: 'fixed',
                left: `${safeFloatPos.x}px`,
                top: `${safeFloatPos.y}px`,
                width: `min(${widthPx}px, calc(100vw - 1rem))`,
                zIndex: 50,
              }
            : ({
                '--dock-width': `${widthPx}px`,
              } as React.CSSProperties)
        }
        className={`shrink-0 bg-[var(--color-surface-low)] text-[var(--color-ink-primary)] border-[var(--border-hairline)] ${
          floating
            ? 'h-[min(640px,calc(100vh-2rem))] h-[min(640px,calc(100dvh-2rem))] rounded-2xl border shadow-2xl backdrop-blur-xl'
            : 'w-full md:w-[min(var(--dock-width),100vw)] border-t md:border-t-0 md:border-l md:h-[calc(100vh-56px)] md:h-[calc(100dvh-56px)] md:max-h-none md:sticky md:top-0'
        }`}
      >
        {/* Snap Dock Header Tabs */}
        <Tabs
          value={activeTab}
          onValueChange={(next) => onSelectTab(next as SnapDockTabId)}
        >
        <div
          onMouseDown={handleStartFloatDrag}
          className={`px-3 py-2 border-b border-[var(--border-divider)] flex flex-wrap items-center justify-between gap-2 ${
            floating ? 'cursor-move bg-[var(--color-surface-container)] rounded-t-2xl' : ''
          }`}
        >
          <TabList
            aria-label="Side Snap Dock Tabs"
            className="flex flex-wrap items-center gap-1"
          >
            {(
              [
                { id: 'jarvis', label: 'Jarvis' },
                { id: 'references', label: 'Vault' },
                { id: 'research', label: 'Research' },
                { id: 'tools', label: 'Tools' },
              ] as const
            ).map((t) => {
              const selected = activeTab === t.id;
              return (
                <Tab
                  key={t.id}
                  value={t.id}
                  className={`min-h-[44px] min-w-[44px] px-2.5 py-1.5 inline-flex items-center justify-center rounded-lg text-xs font-bold transition-colors whitespace-nowrap relative studio-focus-ring ${
                    selected
                      ? 'bg-[var(--color-surface-high)] text-[var(--color-accent-amber-ink)] border border-[var(--color-accent-container)]/70'
                      : 'text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                  }`}
                >
                  {t.label}
                </Tab>
              );
            })}
          </TabList>

          <div className="flex items-center gap-1 shrink-0">
            <ToggleButton
              pressed={floating}
              onClick={onToggleFloating}
              title="Undock panel to move freely across your screen"
              className="min-h-[44px] min-w-[44px] px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] whitespace-nowrap studio-focus-ring"
            >
              {floating && <span aria-hidden="true">✓ </span>}
              Float Panel
            </ToggleButton>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Side Snap Dock"
              className="min-h-[44px] min-w-[44px] px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] studio-focus-ring"
            >
              Close
            </button>
          </div>
        </div>

        {/* Keyboard & Single-Pointer Dock Width Controls (in-flow inside dock chrome) */}
        {!floating && (
          <div className="hidden md:flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border-divider)] bg-[var(--color-surface-container)]/60">
            <span className="text-[11px] font-medium text-[var(--color-text-muted)]">
              Dock width
            </span>
            <SplitterStepControls
              value={widthPx}
              min={300}
              max={560}
              step={20}
              label="Resize Jarvis Side Snap Dock"
              onChange={onChangeWidthPx}
            />
          </div>
        )}

        {/* Keyboard & Single-Pointer Floating Dock Position Nudge Controls */}
        {floating && (
          <div
            role="group"
            aria-label="Move floating dock position"
            className="px-3 py-1.5 border-b border-[var(--border-divider)] bg-[var(--color-surface-container)]/70 flex flex-wrap items-center justify-between gap-2"
          >
            <span className="text-[11px] font-medium text-[var(--color-text-muted)]">
              Position ({Math.round(safeFloatPos.x)}, {Math.round(safeFloatPos.y)})
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { dir: 'left', label: 'Left', aria: 'Move floating dock left' },
                  { dir: 'up', label: 'Up', aria: 'Move floating dock up' },
                  { dir: 'down', label: 'Down', aria: 'Move floating dock down' },
                  { dir: 'right', label: 'Right', aria: 'Move floating dock right' },
                ] as const
              ).map((btn) => (
                <button
                  key={btn.dir}
                  type="button"
                  aria-label={btn.aria}
                  onClick={() => handleNudgeFloat(btn.dir)}
                  className="min-h-[44px] min-w-[44px] px-2.5 py-1.5 rounded-md text-[11px] font-semibold bg-[var(--color-surface-low)] hover:bg-[var(--color-surface-high)] text-[var(--color-ink-primary)] border border-[var(--border-hairline)] cursor-pointer studio-focus-ring"
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* TAB 0: ISOLATED PER-STUDIO JARVIS CHAT & PERSISTENT MEMORY */}
        <TabPanel value="jarvis" className="flex-1 min-h-0 flex flex-col p-3 gap-2.5">
            <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-2.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs font-bold text-[var(--color-accent-amber-ink)] truncate">
                  {persona.name}
                </strong>
                <span className="text-[11px] text-[var(--color-accent-sky)] font-semibold whitespace-nowrap tabular-nums">
                  {scopedNotes.length} Memory Rules
                </span>
              </div>
              <p className="text-[11px] text-[var(--color-text-muted)]">
                {persona.badge} · {stageDef.shortLabel} · Zero cross-studio bleed
              </p>
            </div>

            {/* Quick Producer Chips */}
            <div className="flex flex-wrap gap-1.5">
              {onPopulateCurrentStep && (
                <button
                  type="button"
                  disabled={jarvisBusy}
                  onClick={onPopulateCurrentStep}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--color-accent-sky-bg)] hover:opacity-90 border border-[var(--color-accent-sky)]/60 text-[11px] font-bold text-[var(--color-accent-sky-ink)] transition-opacity studio-focus-ring"
                >
                  Populate Current Step
                </button>
              )}
              <button
                type="button"
                onClick={onAutoFinishAllStages}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--color-accent-amber-bg)] hover:opacity-90 border border-[var(--color-accent-container)]/60 text-[11px] font-bold text-[var(--color-accent-amber-ink)] transition-opacity studio-focus-ring"
              >
                Auto-Finish All Stages →
              </button>
              {persona.quickChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={jarvisBusy}
                  onClick={() => onSendMessage(chip, [])}
                  className="text-left px-2.5 py-1.5 rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 text-[11px] text-[var(--color-ink-primary)] transition-colors studio-focus-ring"
                >
                  {chip}
                </button>
              ))}
            </div>

            {/* Chat Message Stream */}
            <StatusRegion
              variant="log"
              aria-label={`${persona.name} chat log`}
              className="flex-1 min-h-0 overflow-y-auto rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] p-2.5 space-y-2.5"
            >
              {room.chatLog.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-lg p-2.5 text-xs leading-relaxed border ${
                    msg.role === 'user'
                      ? 'bg-[var(--color-accent-sky-bg)] border-[var(--color-accent-sky)]/40 text-[var(--color-ink-primary)] ml-4'
                      : 'bg-[var(--color-surface-container)] border-[var(--border-hairline)] text-[var(--color-ink-primary)] mr-2'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] text-[var(--color-text-muted)] mb-1">
                    <span className="font-bold">
                      {msg.role === 'user' ? 'Aaron (Director)' : persona.name}
                    </span>
                    <span className="tabular-nums">
                      Stage {msg.stageContext} · {msg.timestamp}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                  {msg.attachments && msg.attachments.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {msg.attachments.map((att) => (
                        <img
                          key={att.id}
                          src={att.dataUrl}
                          alt={att.name}
                          referrerPolicy="no-referrer"
                          className="h-14 w-20 object-cover rounded border border-[var(--border-hairline)]"
                        />
                      ))}
                    </div>
                  )}
                  {msg.role === 'jarvis' &&
                    pendingProposals?.[msg.id] &&
                    !pendingProposals[msg.id]?.applied && (() => {
                      const proposal = pendingProposals[msg.id]!;
                      const isSaving = proposal.saveStatus === 'saving';
                      const isBlockedReadOnly =
                        proposal.saveStatus === 'blocked_read_only';
                      const isError = proposal.saveStatus === 'error';
                      return (
                        <div
                          data-testid="jarvis-pending-proposal"
                          className={`mt-2.5 rounded-lg bg-[var(--color-surface-low)] border p-2.5 space-y-2 ${
                            isError
                              ? 'border-[var(--color-status-danger)]/70'
                              : 'border-[var(--color-accent-container)]/70'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <strong className="text-[11px] font-extrabold text-[var(--color-accent-amber-ink)]">
                              Pending Board Proposal (Not Saved Yet)
                            </strong>
                            <span
                              className={`text-[10px] font-semibold ${
                                isError
                                  ? 'text-[var(--color-status-danger)]'
                                  : 'text-[var(--color-accent-primary)]'
                              }`}
                            >
                              {isSaving
                                ? 'Saving to SQLite…'
                                : isBlockedReadOnly
                                  ? 'Blocked (Read-Only)'
                                  : isError
                                    ? 'Save Failed'
                                    : 'Awaiting Apply'}
                            </span>
                          </div>
                          <ul className="list-disc pl-4 space-y-1 text-[11px] text-[var(--color-ink-soft)]">
                            {proposal.summaryLines.map((line, idx) => (
                              <li key={idx}>{line}</li>
                            ))}
                          </ul>
                          {(isBlockedReadOnly || isError) &&
                            proposal.saveError && (
                              <div
                                data-testid="jarvis-proposal-save-error"
                                className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold ${
                                  isError
                                    ? 'bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)]/70 text-[var(--color-status-danger-ink)]'
                                    : 'bg-[var(--color-accent-amber-bg)] border-[var(--color-accent-container)]/60 text-[var(--color-accent-amber-ink)]'
                                }`}
                              >
                                {proposal.saveError}
                              </div>
                            )}
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={isSaving}
                              data-testid="apply-jarvis-proposal"
                              onClick={() => {
                                setLatestProposalSaveAlert(null);
                                lastAppliedRef.current = {
                                  msgId: msg.id,
                                  at: Date.now(),
                                };
                                onApplyProposal?.(msg.id);
                              }}
                              className="min-h-[30px] px-3 rounded-md bg-[var(--color-accent-container)] hover:brightness-105 text-[var(--color-accent-amber-on-fill)] text-[11px] font-extrabold disabled:opacity-60"
                            >
                              {isSaving
                                ? 'Saving…'
                                : isError
                                  ? 'Retry Apply'
                                  : 'Apply Proposal'}
                            </button>
                            <button
                              type="button"
                              disabled={isSaving}
                              data-testid="dismiss-jarvis-proposal"
                              onClick={() => onDismissProposal?.(msg.id)}
                              className="min-h-[30px] px-2.5 rounded-md bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-status-danger)] text-[11px] font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-status-danger-ink)] disabled:opacity-60"
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  {msg.role === 'jarvis' &&
                    pendingProposals?.[msg.id]?.applied &&
                    (proposalSaveErrors[msg.id] ||
                      pendingProposals[msg.id]?.saveStatus === 'error' ||
                      pendingProposals[msg.id]?.saveStatus ===
                        'blocked_read_only') && (
                      <div
                        data-testid="jarvis-applied-proposal-error"
                        className="mt-2 rounded-md bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/70 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--color-status-danger-ink)]"
                      >
                        {pendingProposals[msg.id]?.saveError ||
                          `Applied to board, but vault sheet NOT saved to SQLite: ${proposalSaveErrors[msg.id]}`}
                      </div>
                    )}
                  {msg.role === 'jarvis' &&
                    pendingProposals?.[msg.id]?.applied &&
                    !proposalSaveErrors[msg.id] &&
                    pendingProposals[msg.id]?.saveStatus !== 'error' &&
                    pendingProposals[msg.id]?.saveStatus !==
                      'blocked_read_only' && (
                      <div
                        data-testid="jarvis-applied-proposal"
                        className="mt-2 rounded-md bg-[var(--color-status-ok-bg)] border border-[var(--color-status-emerald)]/60 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--color-status-ok-ink)]"
                      >
                        Proposal Applied to Board &amp; SQLite ✓
                      </div>
                    )}
                  {msg.role === 'jarvis' && onPlaceReplyInStoryBox && (
                    <div className="mt-2 pt-1.5 border-t border-[var(--border-divider)] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onPlaceReplyInStoryBox(msg.text);
                          setPlacedMsgId(msg.id);
                        }}
                        className="min-h-[28px] px-2.5 rounded-md bg-[var(--color-accent-sky-bg)] hover:opacity-90 border border-[var(--color-accent-sky)]/50 text-[11px] font-semibold text-[var(--color-accent-sky-ink)] transition-opacity"
                      >
                        {placedMsgId === msg.id
                          ? room.studioId === 'film'
                            ? 'Placed in Story Box ✓'
                            : 'Placed in Concept Box ✓'
                          : room.studioId === 'film'
                            ? 'Place in Story Box'
                            : 'Place in Concept Box'}
                      </button>
                      <span className="text-[10px] text-[var(--color-text-muted)]">
                        1-click insert
                      </span>
                    </div>
                  )}
                </div>
              ))}

              {jarvisBusy && (
                <div className="rounded-lg p-2.5 bg-[var(--color-accent-amber-bg)] border border-[var(--color-accent-container)]/50 text-xs text-[var(--color-accent-amber-ink)] flex items-center justify-between gap-2">
                  <span>Jarvis is thinking with this studio&apos;s memory...</span>
                  <button
                    type="button"
                    onClick={onStopJarvis}
                    className="px-2.5 py-1 rounded bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)] text-[11px] font-bold"
                  >
                    Stop (Esc)
                  </button>
                </div>
              )}

              <div ref={chatEndRef} />
            </StatusRegion>

            <StatusRegion variant="alert" collapseWhenEmpty>
              {jarvisError && (
                <div className="rounded-lg p-2.5 bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] text-xs text-[var(--color-status-danger-ink)]">
                  {jarvisError}
                </div>
              )}
            </StatusRegion>

            <StatusRegion variant="alert" collapseWhenEmpty className="sr-only">
              {latestProposalSaveAlert}
            </StatusRegion>

            {/* Inline Quick Pin to Persistent Agent Memory */}
            <details className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs">
              <summary className="cursor-pointer font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] min-h-[28px] flex items-center">
                + Pin Permanent Rule to {room.studioId.toUpperCase()} Jarvis Memory
              </summary>
              <div className="pt-2 pb-1 space-y-2">
                <FormField
                  id="jarvis-new-rule-title"
                  label="Rule Title (Optional)"
                  className="space-y-1"
                >
                  {(controlProps) => (
                    <input
                      {...controlProps}
                      type="text"
                      value={newRuleTitle}
                      onChange={(e) => setNewRuleTitle(e.target.value)}
                      placeholder="Rule title (e.g. Aiyla Outfit Continuity)"
                      className="w-full min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] studio-focus-ring"
                    />
                  )}
                </FormField>
                <FormField
                  id="jarvis-new-rule-text"
                  label="Rule Instruction"
                  required
                  error={newRuleTextValidation.error}
                  className="space-y-1"
                >
                  {(controlProps) => (
                    <input
                      ref={newRuleTextValidation.inputRef}
                      {...controlProps}
                      type="text"
                      value={newRuleText}
                      onChange={(e) => {
                        setNewRuleText(e.target.value);
                        if (newRuleTextValidation.error) {
                          newRuleTextValidation.clearError();
                        }
                      }}
                      placeholder="What Jarvis must always enforce in this studio..."
                      className="w-full min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] studio-focus-ring"
                    />
                  )}
                </FormField>
                <button
                  type="button"
                  onClick={() => {
                    if (!newRuleTextValidation.validateOnSubmit(newRuleText)) {
                      return;
                    }
                    onAddPermanentMemory(
                      newRuleTitle.trim() || `Stage ${room.activeStage} Rule`,
                      newRuleText.trim(),
                      'rule'
                    );
                    setNewRuleTitle('');
                    setNewRuleText('');
                  }}
                  className="w-full min-h-[44px] rounded-lg bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] text-xs font-bold hover:brightness-105 studio-focus-ring"
                >
                  Save Rule to Persistent Memory
                </button>
              </div>
            </details>

            {/* Multimodal Composer (Ctrl+V Paste / Drag-Drop / Voice / Stop) */}
            <form
              noValidate
              onSubmit={handleSubmitChat}
              onPaste={handlePaste}
              className="space-y-2"
            >
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-3 p-2 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)]">
                  {attachments.map((att) => (
                    <div key={att.id} className="relative">
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        referrerPolicy="no-referrer"
                        className="h-12 w-16 object-cover rounded border border-[var(--color-accent-sky)]/50"
                      />
                      <IconButton
                        aria-label={`Remove ${att.name}`}
                        onClick={() =>
                          setAttachments((prev) =>
                            prev.filter((x) => x.id !== att.id)
                          )
                        }
                        className="absolute -top-3 -right-3 rounded-full"
                      >
                        <span
                          aria-hidden="true"
                          className="h-6 w-6 rounded-full bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] text-[10px] text-[var(--color-status-danger-ink)] inline-flex items-center justify-center"
                        >
                          ×
                        </span>
                      </IconButton>
                    </div>
                  ))}
                </div>
              )}

              <FormField
                id="studio-jarvis-input"
                label={`Message to ${persona.name}`}
                labelHidden
                required
                error={composerValidation.error}
                className="space-y-1.5"
              >
                {(controlProps) => (
                  <textarea
                    ref={composerValidation.inputRef}
                    {...controlProps}
                    rows={2}
                    value={draftText}
                    onChange={(e) => {
                      setDraftText(e.target.value);
                      if (composerValidation.error) {
                        composerValidation.clearError();
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        submitComposer();
                      }
                    }}
                    placeholder="Direct Jarvis in plain English or press Ctrl+V to paste Runway/Higgsfield/Flow frames..."
                    className="w-full rounded-lg bg-[var(--color-surface-lowest)] border border-border-control focus:border-[var(--color-accent-sky)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] p-2.5 text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] resize-none"
                  />
                )}
              </FormField>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
                    aria-label="Attach reference images or short videos for Jarvis"
                    multiple
                    hidden
                    onChange={(e) => {
                      if (e.target.files) ingestFiles(e.target.files);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] min-w-[44px] px-2.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    title="Attach PNG/JPG/WEBP or short MP4/WEBM reference"
                  >
                    Media
                  </button>
                  <button
                    type="button"
                    aria-pressed={listening}
                    disabled={!speechRecognitionSupported}
                    title={
                      speechRecognitionSupported
                        ? listening
                          ? 'Stop voice dictation'
                          : 'Start browser voice dictation'
                        : 'Browser voice dictation is unavailable in this browser'
                    }
                    onClick={handleToggleVoice}
                    className={`min-h-[44px] min-w-[44px] px-2.5 rounded-lg border text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] disabled:opacity-50 disabled:cursor-not-allowed ${
                      listening
                        ? 'bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)]'
                        : 'bg-[var(--color-surface-container)] border-[var(--border-hairline)] text-[var(--color-ink-primary)] hover:border-[var(--color-accent-sky)]/60'
                    }`}
                  >
                    {!speechRecognitionSupported
                      ? 'Voice N/A'
                      : listening
                        ? 'Listening...'
                        : 'Speak'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteLastWord}
                    title="Delete last word (Shift+Click clears box)"
                    className="min-h-[44px] min-w-[44px] px-2.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    Delete
                  </button>
                </div>

                {jarvisBusy ? (
                  <button
                    type="button"
                    onClick={onStopJarvis}
                    className="min-h-[44px] min-w-[44px] px-3.5 rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="min-h-[44px] min-w-[44px] px-4 rounded-lg bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] hover:brightness-105 text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    Send →
                  </button>
                )}
              </div>
              <StatusRegion
                variant="status"
                collapseWhenEmpty
                className="text-[11px] text-[var(--color-text-muted)]"
              >
                {voiceStatusMessage ??
                  (!speechRecognitionSupported
                    ? 'Browser dictation is unavailable in this browser.'
                    : null)}
              </StatusRegion>
            </form>
        </TabPanel>

        {/* TAB 1: ISOLATED CONTINUITY VAULT & GOOGLE DRIVE REFERENCES */}
        <TabPanel value="references" className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--color-ink-primary)]">
                  Locked Art Style Pack
                </span>
                <span className="text-[11px] text-[var(--color-accent-primary)] font-semibold">
                  Locked Across Stages
                </span>
              </div>
              {lockedStyle && (
                <div className="flex items-center gap-2.5 pt-1">
                  <img
                    src={lockedStyle.previewUrl}
                    alt={lockedStyle.title}
                    referrerPolicy="no-referrer"
                    className="h-12 w-20 object-cover rounded border border-[var(--color-accent-container)]/50 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[var(--color-accent-amber-ink)] truncate">
                      {lockedStyle.title}
                    </p>
                    <p className="text-[11px] text-[var(--color-text-muted)] truncate">
                      {lockedStyle.subtitle}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-[var(--color-ink-primary)]">
                  Continuity Vault ({room.vaultEntities.length} Sheets)
                </h3>
                <span className="text-[11px] text-[var(--color-text-muted)]">
                  {room.studioId.toUpperCase()} Only
                </span>
              </div>

              {room.vaultEntities.map((ent: VaultEntitySheet) => (
                <div
                  key={ent.id}
                  className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-2.5 flex gap-2.5"
                >
                  <button
                    type="button"
                    onClick={() => onInspectVaultEntity?.(ent)}
                    aria-label={`Inspect ${ent.name}`}
                    className="h-14 w-14 rounded-lg overflow-hidden border border-[var(--border-hairline)] hover:border-[var(--color-accent-container)] shrink-0 studio-focus-ring"
                  >
                    <VaultImage src={ent.imageUrl} alt={ent.name} compact />
                  </button>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <strong className="text-xs text-[var(--color-ink-primary)] truncate">
                        {ent.name}
                      </strong>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onInspectVaultEntity && (
                          <CompactPillButton
                            aria-label={`Inspect ${ent.name}`}
                            onClick={() => onInspectVaultEntity(ent)}
                            className="rounded text-[10px] font-bold border bg-[var(--color-surface-low)] border-[var(--border-hairline)] text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)]"
                          >
                            Inspect
                          </CompactPillButton>
                        )}
                        <CompactPillButton
                          aria-pressed={ent.pinnedToWorldBible}
                          aria-label={`Pin ${ent.name}`}
                          onClick={() => onTogglePinVaultEntity(ent.id)}
                          className={`rounded text-[10px] font-bold border ${
                            ent.pinnedToWorldBible
                              ? 'bg-[var(--color-accent-amber-bg)] border-[var(--color-accent-container)]/60 text-[var(--color-accent-amber-ink)]'
                              : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                          }`}
                        >
                          {ent.pinnedToWorldBible ? 'Pin ✓' : 'Pin'}
                        </CompactPillButton>
                      </div>
                    </div>
                    <p className="text-[11px] text-[var(--color-accent-sky)]">
                      {ent.kind.toUpperCase()} · {ent.angleLabel}
                    </p>
                    <p className="text-[11px] text-[var(--color-text-muted)] line-clamp-2">
                      {ent.reasonWhy}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Optional Read-Only Google Drive Reference Import to THIS Studio Only */}
            <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <strong className="text-xs text-[var(--color-ink-primary)]">
                  Google Drive Reference Import (Read-Only)
                </strong>
                <span className="text-[11px] text-[var(--color-text-muted)]">
                  {driveConnected ? `${driveFiles.length} found` : 'Optional'}
                </span>
              </div>
              {!driveConnected ? (
                <button
                  type="button"
                  onClick={onGoogleSignIn}
                  className="w-full min-h-[44px] rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/50 text-xs font-bold text-[var(--color-accent-sky-ink)] hover:opacity-90 studio-focus-ring"
                >
                  Connect Google Drive (Read-Only Reference Import)
                </button>
              ) : driveFiles.length === 0 ? (
                <p className="text-[11px] text-[var(--color-text-muted)]">
                  Connected to Google Drive. Any Runway, Higgsfield, Flow, audio, or 3D GLB files in your Drive appear here for 1-click import.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {driveFiles.slice(0, 10).map((df) => (
                    <div
                      key={df.id}
                      className="flex items-center justify-between gap-2 p-2 rounded bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)]"
                    >
                      <span className="text-[11px] text-[var(--color-ink-primary)] truncate">
                        {df.name}
                      </span>
                      <CompactPillButton
                        onClick={() => onImportDriveFileToVault(df)}
                        className="rounded bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] text-[10px] font-bold shrink-0"
                      >
                        + Vault
                      </CompactPillButton>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Embedded Runway / Higgsfield / Google Flow Reference Contact Sheets */}
            <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <strong className="text-xs text-[var(--color-ink-primary)]">
                  Studio Architecture Contact Sheets
                </strong>
                <span className="text-[11px] text-[var(--color-accent-sky)]">
                  Tap to Zoom
                </span>
              </div>
              <div className="space-y-2">
                {REFERENCE_CONTACT_SHEETS.map((sheet) => (
                  <button
                    key={sheet.id}
                    type="button"
                    onClick={() => setZoomContactSheet(sheet)}
                    className="w-full text-left rounded-lg bg-[var(--color-surface-low)] hover:bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 p-2 flex items-center gap-2.5 transition-colors"
                  >
                    <img
                      src={sheet.imageUrl}
                      alt={sheet.sourceName}
                      referrerPolicy="no-referrer"
                      className="h-12 w-20 object-cover rounded border border-[var(--border-hairline)] shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--color-accent-amber-ink)] truncate">
                        {sheet.sourceName}
                      </p>
                      <p className="text-[10px] text-[var(--color-accent-sky)] truncate">
                        {sheet.badge}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Active Studio Permanent Memory Rules */}
            <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-1.5">
              <strong className="text-xs text-[var(--color-ink-primary)]">
                Active Persistent Jarvis Rules ({scopedNotes.length})
              </strong>
              {scopedNotes.map((note) => (
                <div
                  key={note.id}
                  className="p-2 rounded bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-[11px]"
                >
                  <p className="font-bold text-[var(--color-accent-amber-ink)]">{note.title}</p>
                  <p className="text-[var(--color-text-muted)]">{note.text}</p>
                </div>
              ))}
            </div>
        </TabPanel>

        {/* TAB 2: VISUAL RESEARCH FINDER */}
        <TabPanel value="research" className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="snap-research-input"
                className="text-xs font-bold text-[var(--color-ink-primary)]"
              >
                Search Free Stills, Animation Frames & Lighting
              </label>
              <input
                id="snap-research-input"
                type="search"
                value={researchQuery}
                onChange={(e) => setResearchQuery(e.target.value)}
                placeholder="e.g. misty shoreline lantern dusk 35mm..."
                className="w-full min-h-[40px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)]"
              />
              <p className="text-[11px] text-[var(--color-text-muted)]">
                Open any curated reference source below, right-click Copy Image, and press Ctrl+V inside Jarvis Chat or Stage 2 Vault.
              </p>
            </div>

            <div className="space-y-2">
              {REFERENCE_CONTACT_SHEETS.map((sheet) => (
                <button
                  key={sheet.id}
                  type="button"
                  onClick={() => setZoomContactSheet(sheet)}
                  className="w-full text-left rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-container)]/60 p-2.5 space-y-1.5 transition-colors"
                >
                  <img
                    src={sheet.imageUrl}
                    alt={sheet.sourceName}
                    referrerPolicy="no-referrer"
                    className="h-24 w-full object-cover rounded border border-[var(--border-hairline)]"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-xs text-[var(--color-accent-amber-ink)] truncate">
                      {sheet.sourceName}
                    </strong>
                    <span className="text-[10px] text-[var(--color-accent-sky)] shrink-0">
                      Zoom Sheet
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--color-text-muted)] line-clamp-2">
                    {sheet.summary}
                  </p>
                </button>
              ))}
            </div>

            <div className="space-y-2">
              {[
                {
                  name: 'Film-Grab Cinema Stills',
                  desc: 'Real feature-film lighting & 35mm lens composition frames',
                  href: `https://film-grab.com/?s=${encodedQuery}`,
                },
                {
                  name: 'Animation Screencaps',
                  desc: 'Painterly storybook & animated feature color scripts',
                  href: `https://animationscreencaps.com/?s=${encodedQuery}`,
                },
                {
                  name: 'Unsplash High-Res Locations',
                  desc: 'Free location atmosphere & architectural textures',
                  href: `https://unsplash.com/s/photos/${encodedQuery}`,
                },
                {
                  name: 'Pexels Lighting & Motion',
                  desc: 'Free reference photography & natural water/mist motion',
                  href: `https://www.pexels.com/search/${encodedQuery}/`,
                },
              ].map((item) => (
                <a
                  key={item.name}
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block rounded-lg bg-[var(--color-surface-container)] hover:bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 p-3 transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <strong className="text-xs text-[var(--color-ink-primary)]">
                      {item.name}
                    </strong>
                    <span className="text-[11px] text-[var(--color-accent-sky)]">Open ↗</span>
                  </div>
                  <p className="text-[11px] text-[var(--color-text-muted)] mt-0.5">
                    {item.desc}
                  </p>
                </a>
              ))}
            </div>
        </TabPanel>

        {/* TAB 3: SNAP-ON WORKBENCH TOOLS (TEA RIDE 4-STEM & 3D 6-VIEW RIG) */}
        <TabPanel value="tools" className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            {/* Snap-On 1: Tea Ride 4-Stem Resonator */}
            <div className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs font-bold text-[var(--color-accent-amber-ink)]">
                  Tea Ride 4-Stem Resonator
                </strong>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[var(--color-accent-sky)] font-semibold tabular-nums">
                    {room.teaMix.lookAheadMs}ms Wind-Up
                  </span>
                  <CompactPillButton
                    onClick={() =>
                      onUpdateTeaMix({
                        drumsDb: 0,
                        bassDb: 0,
                        melodicsDb: 0,
                        vocalsDb: 0,
                        soloLane: 'all',
                      })
                    }
                    className="rounded bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 text-[10px] font-bold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]"
                  >
                    Reset Mix
                  </CompactPillButton>
                </div>
              </div>

              {(
                [
                  { lane: 'drums' as const, key: 'drumsDb' as const, label: 'Drums' },
                  { lane: 'bass' as const, key: 'bassDb' as const, label: 'Bass' },
                  {
                    lane: 'melodics' as const,
                    key: 'melodicsDb' as const,
                    label: 'Melodics',
                  },
                  { lane: 'vocals' as const, key: 'vocalsDb' as const, label: 'Vocals' },
                ]
              ).map((stem) => {
                const dbVal = teaMixDraft[stem.key] ?? room.teaMix[stem.key];
                const isMuted = dbVal <= -35.5;
                const isSolo = room.teaMix.soloLane === stem.lane;
                const dimmedBySolo = room.teaMix.soloLane !== 'all' && !isSolo;
                return (
                  <div
                    key={stem.key}
                    className="grid grid-cols-[60px_1fr_48px_44px] items-center gap-2 text-xs"
                  >
                    <label
                      htmlFor={`slider-${stem.key}`}
                      className={dimmedBySolo ? 'text-[var(--color-text-muted)]' : 'text-[var(--color-ink-primary)]'}
                    >
                      {stem.label}
                    </label>
                    <input
                      id={`slider-${stem.key}`}
                      type="range"
                      min={-36}
                      max={6}
                      step={0.5}
                      value={dbVal}
                      onChange={(e) =>
                        handleBufferTeaMixSlider({
                          [stem.key]: Number(e.target.value),
                        })
                      }
                      onPointerUp={flushTeaMixDraft}
                      onMouseUp={flushTeaMixDraft}
                      onTouchEnd={flushTeaMixDraft}
                      onBlur={flushTeaMixDraft}
                      className="studio-slider w-full accent-[#F59E0B]"
                    />
                    <span className="text-right font-mono text-[11px] text-[var(--color-accent-sky)] tabular-nums">
                      {isMuted
                        ? 'MUTE'
                        : `${dbVal > 0 ? '+' : ''}${dbVal.toFixed(1)}dB`}
                    </span>
                    <button
                      type="button"
                      aria-pressed={isSolo}
                      aria-label={`Solo ${stem.label}`}
                      onClick={() =>
                        onUpdateTeaMix({
                          soloLane: isSolo ? 'all' : stem.lane,
                        })
                      }
                      className={`min-h-[26px] px-1.5 rounded text-[10px] font-extrabold border ${
                        isSolo
                          ? 'bg-[var(--color-accent-container)] border-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)]'
                          : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                      }`}
                    >
                      Solo
                    </button>
                  </div>
                );
              })}

              <div className="grid grid-cols-[68px_1fr_48px] items-center gap-2 text-xs pt-1 border-t border-[var(--border-divider)]">
                <label htmlFor="slider-lookahead" className="text-[var(--color-text-muted)]">
                  Wind-Up
                </label>
                <input
                  id="slider-lookahead"
                  type="range"
                  min={250}
                  max={500}
                  step={25}
                  value={teaMixDraft.lookAheadMs ?? room.teaMix.lookAheadMs}
                  onChange={(e) =>
                    handleBufferTeaMixSlider({
                      lookAheadMs: Number(e.target.value),
                    })
                  }
                  onPointerUp={flushTeaMixDraft}
                  onMouseUp={flushTeaMixDraft}
                  onTouchEnd={flushTeaMixDraft}
                  onBlur={flushTeaMixDraft}
                  className="studio-slider w-full accent-[#38BDF8]"
                />
                <span className="text-right font-mono text-[11px] text-[var(--color-accent-sky)] tabular-nums">
                  {teaMixDraft.lookAheadMs ?? room.teaMix.lookAheadMs}ms
                </span>
              </div>
            </div>

            {/* Snap-On 2: 3D 6-View Rig & Sculpt Workshop (Loom3D Blender Replacement) */}
            <div className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <strong className="text-xs font-bold text-[var(--color-ink-primary)]">
                  Loom3D 6-View Rig Workshop
                </strong>
                <span className="text-[11px] text-[var(--color-status-healthy)] font-semibold">
                  Blender-Free
                </span>
              </div>
              <p className="text-[11px] text-[var(--color-text-muted)]">
                Inspect orthographic turnaround angles or open Loom3D&apos;s watertight 3D Sculptor & Auto-Rigger.
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {SIX_RIG_VIEWS.map((view) => {
                  const isSelected = selectedRigAngle === view;
                  return (
                    <button
                      key={view}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setSelectedRigAngle(view)}
                      className={`min-h-[44px] px-2.5 rounded-lg text-xs font-semibold border flex items-center justify-between focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] ${
                        isSelected
                          ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-emerald)] text-[var(--color-status-ok-ink)]'
                          : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                      }`}
                    >
                      <span>{view}</span>
                      {isSelected && <span aria-hidden="true">✓</span>}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => onOpen3DSculptorWithAngle(selectedRigAngle)}
                className="w-full min-h-[40px] rounded-lg bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] hover:brightness-105 text-xs font-bold"
              >
                Open 3D Sculptor ({selectedRigAngle} View) →
              </button>
            </div>
        </TabPanel>
        </Tabs>
      </ViewportOverlayFrame>

      <ModalDialog
        open={Boolean(zoomContactSheet)}
        onClose={() => setZoomContactSheet(null)}
        ariaLabelledBy="contact-sheet-zoom-title"
        backdropClassName="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
        panelClassName="max-w-4xl w-full max-h-[90vh] overflow-y-auto rounded-2xl bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] p-5 space-y-3 text-[var(--color-ink-primary)]"
      >
        {zoomContactSheet && (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="contact-sheet-zoom-title"
                  className="text-base font-bold text-[var(--color-accent-amber-ink)]"
                >
                  {zoomContactSheet.sourceName}
                </h2>
                <p className="text-xs text-[var(--color-accent-sky)]">
                  {zoomContactSheet.badge}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setZoomContactSheet(null)}
                className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] studio-focus-ring"
              >
                Close
              </button>
            </div>
            <img
              src={zoomContactSheet.imageUrl}
              alt={zoomContactSheet.sourceName}
              referrerPolicy="no-referrer"
              className="w-full max-h-[60vh] object-contain rounded-xl border border-[var(--border-hairline)] bg-[#0E0E10]"
            />
            <p className="text-xs text-[var(--color-text-muted)]">
              {zoomContactSheet.summary}
            </p>
            <ul className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
              {zoomContactSheet.patternsMapped.map((pat) => (
                <li
                  key={pat}
                  className="rounded-lg bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-2.5 text-[var(--color-status-ok-ink)]"
                >
                  ✓ {pat}
                </li>
              ))}
            </ul>
          </>
        )}
      </ModalDialog>
    </>
  );
}

export const JarvisSideSnapDock = React.memo(JarvisSideSnapDockImpl);
JarvisSideSnapDock.displayName = 'JarvisSideSnapDock';
