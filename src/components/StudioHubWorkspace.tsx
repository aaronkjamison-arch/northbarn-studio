import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CloudUpload,
  Film,
  FolderOpen,
  HardDrive,
  Loader2,
  LogOut,
  MessageSquare,
  Music,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { getIndoorRoomPreset } from '../world/cinemaStageStudio';
import { ModalDialog } from './ui/ModalDialog';
import type { DriveWorkspaceScanResult } from '../hub/googleDriveAuth';
import {
  NORTH_BARN_HUB_STUDIOS,
  SEVEN_STAGE_VIDEO_PIPELINE,
  TOOL_MIX_CHOICES,
  type HubStudioId,
  type JarvisChatMessage,
  type StoryThoughtItem,
  type StudioDriveFileItem,
  type ThoughtDecision,
  type ToolMixPillId,
  type VideoBeatCard,
  type VideoPipelineStageNumber,
  type VideoProjectPlan,
} from '../hub/studioHubPlanner';
import { GoogleSignInButton } from './GoogleSignInButton';

export type HubSectionTab = 'planner' | 'overview' | 'drive';

interface PendingDriveSaveConfirmation {
  beat: VideoBeatCard;
  targetFolderLabel: string;
  filesToCreate: string[];
}

interface StudioHubWorkspaceProps {
  activeTab: HubSectionTab;
  onSelectTab: (tab: HubSectionTab) => void;
  videoPlan: VideoProjectPlan;
  jarvisMessages: JarvisChatMessage[];
  jarvisBusy: boolean;
  jarvisError: string | null;
  onSendJarvisMessage: (message: string) => void;
  onUpdateThoughtDecision: (thoughtId: string, decision: ThoughtDecision) => void;
  onToggleBeatToolMix: (beatId: string, pillId: ToolMixPillId) => void;
  onStageBeatIn3DCinema: (beat: VideoBeatCard, andBuildShotPack?: boolean) => void;
  onOpenStudioTarget: (
    studioId: HubStudioId,
    division?: 'hbhl_sim' | 'pure_beef'
  ) => void;
  // Google Drive Auth & Workspace Bridge
  driveUserEmail: string | null;
  driveConnected: boolean;
  driveAuthBusy: boolean;
  driveScanBusy: boolean;
  driveError: string | null;
  driveScan: DriveWorkspaceScanResult | null;
  driveSearchResults: StudioDriveFileItem[] | null;
  onSignInGoogleDrive: () => void;
  onSignOutGoogleDrive: () => void;
  onRefreshDriveScan: () => void;
  onSearchDrive: (query: string, folderId?: string | null) => void;
  onAttachDriveFileToPlan: (file: StudioDriveFileItem) => void;
  onMountDriveGlbToStage: (file: StudioDriveFileItem) => void;
  // Confirmed Drive Job Push
  pendingDriveSave: PendingDriveSaveConfirmation | null;
  driveSaveBusy: boolean;
  driveSaveReceipt: string | null;
  onRequestSaveBeatToDrive: (beat: VideoBeatCard) => void;
  onConfirmSaveBeatToDrive: () => void;
  onCancelSaveBeatToDrive: () => void;
}

const JARVIS_QUICK_PROMPTS = [
  "Help me plan my sister's music video from start to finish in plain steps",
  'Start intimate in the Timber Barn on Verse 1, then lift into a 3-piece chorus crane shot',
  'Add stem-synced singing lip-sync on the verses and native 4K finish on the chorus',
  'Keep Beat-FX warm and subtle (starlight & floor ripples, zero harsh strobes)',
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatCategoryLabel(cat: StudioDriveFileItem['category']): string {
  switch (cat) {
    case 'model_3d':
      return '3D Model';
    case 'audio_stem':
      return 'Song / Stem';
    case 'reference_image':
      return 'Reference Sheet';
    case 'video_take':
      return 'Video Take';
    case 'cloud_heartbeat':
      return 'Cloud Heartbeat';
    case 'project_doc':
      return 'Story / Caption Doc';
    case 'folder':
      return 'Folder';
    default:
      return 'Studio File';
  }
}

export function StudioHubWorkspace({
  activeTab,
  onSelectTab,
  videoPlan,
  jarvisMessages,
  jarvisBusy,
  jarvisError,
  onSendJarvisMessage,
  onUpdateThoughtDecision,
  onToggleBeatToolMix,
  onStageBeatIn3DCinema,
  onOpenStudioTarget,
  driveUserEmail,
  driveConnected,
  driveAuthBusy,
  driveScanBusy,
  driveError,
  driveScan,
  driveSearchResults,
  onSignInGoogleDrive,
  onSignOutGoogleDrive,
  onRefreshDriveScan,
  onSearchDrive,
  onAttachDriveFileToPlan,
  onMountDriveGlbToStage,
  pendingDriveSave,
  driveSaveBusy,
  driveSaveReceipt,
  onRequestSaveBeatToDrive,
  onConfirmSaveBeatToDrive,
  onCancelSaveBeatToDrive,
}: StudioHubWorkspaceProps) {
  const [chatInput, setChatInput] = useState('');
  const [driveQuery, setDriveQuery] = useState('');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedPipelineStage, setSelectedPipelineStage] =
    useState<VideoPipelineStageNumber>(1);

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = chatInput.trim();
    if (!cleaned || jarvisBusy) return;
    onSendJarvisMessage(cleaned);
    setChatInput('');
  };

  const handleDriveSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchDrive(driveQuery, selectedFolderId);
  };

  const displayedDriveFiles =
    driveSearchResults ?? driveScan?.recentStudioFiles ?? [];

  const activeStageSpec =
    SEVEN_STAGE_VIDEO_PIPELINE.find((s) => s.stage === selectedPipelineStage) ??
    SEVEN_STAGE_VIDEO_PIPELINE[0];

  return (
    <div className="fixed inset-0 pt-14 bg-[#0B0E14] text-slate-100 overflow-y-auto">
      <div className="max-w-[1360px] mx-auto px-6 py-6 space-y-6">
        {/* Top Studio Hub Header + Google Drive Connection Strip */}
        <section className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-800/90">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>North Barn Studio Hub</span>
              <span aria-hidden="true">·</span>
              <span>Zero Local Heavy Compute</span>
              <span aria-hidden="true">·</span>
              <span>Blender-Free 3D Cinema Stage</span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              {activeTab === 'planner'
                ? 'Jarvis Co-Director & 7-Stage Video Planner'
                : activeTab === 'drive'
                  ? 'Google Drive Project & Cloud GPU Bridge'
                  : 'North Barn Studio Hub — All 4 Connected Studios'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {!driveConnected ? (
              <GoogleSignInButton
                onClick={onSignInGoogleDrive}
                loading={driveAuthBusy}
                label="Sign in with Google"
              />
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSelectTab('drive');
                    onRefreshDriveScan();
                  }}
                  disabled={driveScanBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#141924] text-xs font-medium text-slate-100 hover:bg-[#1b2231] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={`w-3.5 h-3.5 text-sky-400 ${
                      driveScanBusy ? 'animate-spin motion-reduce:animate-none' : ''
                    }`}
                  />
                  <span>
                    {driveScan?.northBarnFolder
                      ? `Drive: ${driveScan.northBarnFolder.name}`
                      : `Drive Connected (${driveUserEmail || 'Signed in'})`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onSignOutGoogleDrive}
                  aria-label="Sign out of Google Drive"
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-800 bg-[#11151f] text-xs text-slate-400 hover:text-slate-100 hover:border-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign out</span>
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Duplicate Google Drive Folder Guard Banner */}
        {driveScan?.duplicateWarning && (
          <div
            role="alert"
            className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200 flex items-start gap-3"
          >
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed">
              <p className="font-semibold">Duplicate Google Drive Folder Detected</p>
              <p className="mt-0.5 text-amber-200/90">
                {driveScan.duplicateWarning.message}
              </p>
            </div>
          </div>
        )}

        {driveError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-200 text-xs flex items-center justify-between gap-3"
          >
            <span>{driveError}</span>
            {!driveConnected && (
              <GoogleSignInButton
                onClick={onSignInGoogleDrive}
                loading={driveAuthBusy}
                label="Sign in with Google"
              />
            )}
          </div>
        )}

        {driveSaveReceipt && (
          <div
            role="status"
            className="p-3.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 text-xs flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{driveSaveReceipt}</span>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 1: JARVIS CO-DIRECTOR & 7-STAGE VIDEO PLANNER (DEFAULT)         */}
        {/* =================================================================== */}
        {activeTab === 'planner' && (
          <div className="space-y-6">
            {/* 7-Stage Music & Video Pipeline Map */}
            <section
              aria-label="7-Stage Video Creation Pipeline"
              className="p-4 rounded-xl border border-slate-800 bg-[#111621] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-200">
                  How You Make a Video (Click Any Stage to See What Happens)
                </div>
                <div className="text-xs text-slate-400 font-mono-tabular">
                  {videoPlan.beats.length} Beat Cards · {videoPlan.bpm} BPM ·{' '}
                  {videoPlan.linkedDriveFiles.length} Drive files attached
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                {SEVEN_STAGE_VIDEO_PIPELINE.map((st) => {
                  const selected = st.stage === selectedPipelineStage;
                  return (
                    <button
                      key={st.stage}
                      type="button"
                      onClick={() => setSelectedPipelineStage(st.stage)}
                      aria-pressed={selected}
                      className={`text-left px-3 py-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'bg-sky-400/15 border-sky-400/60 text-white font-semibold'
                          : 'bg-[#0B0E14] border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      <div className="truncate">{st.shortLabel}</div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 text-xs text-slate-300">
                <div>
                  <span className="font-semibold text-white">
                    Stage {activeStageSpec.stage} — {activeStageSpec.title}:
                  </span>{' '}
                  <span>{activeStageSpec.summary}</span>
                </div>
                <span className="text-slate-400 font-mono-tabular whitespace-nowrap shrink-0">
                  {activeStageSpec.lockBadge}
                </span>
              </div>
            </section>

            {/* Main 2-Column Workspace: Left = Jarvis + Story Thought Tuner, Right = Beat Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* LEFT COLUMN (5 cols): Talk with Jarvis + Google Drive Project Files + Story Thoughts */}
              <div className="lg:col-span-5 space-y-5">
                {/* Talk with Jarvis Card */}
                <section className="p-5 rounded-xl border border-slate-800 bg-[#111621] space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-sky-400 shrink-0" />
                      <h2 className="text-sm font-semibold text-white">
                        Talk with Jarvis Co-Director
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectTab('drive')}
                      className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer whitespace-nowrap"
                    >
                      <HardDrive className="w-3.5 h-3.5" />
                      <span>
                        {driveConnected
                          ? `Browse Drive (${displayedDriveFiles.length})`
                          : 'Load from Google Drive'}
                      </span>
                    </button>
                  </div>

                  {/* Quick Starter Prompts */}
                  <div className="flex flex-wrap gap-1.5">
                    {JARVIS_QUICK_PROMPTS.map((qp) => (
                      <button
                        key={qp}
                        type="button"
                        disabled={jarvisBusy}
                        onClick={() => onSendJarvisMessage(qp)}
                        className="text-left px-2.5 py-1.5 rounded-md border border-slate-800 bg-[#0B0E14] text-[11px] text-slate-300 hover:border-slate-600 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {qp}
                      </button>
                    ))}
                  </div>

                  {/* Conversation Feed */}
                  <div className="max-h-64 overflow-y-auto space-y-2.5 pr-1">
                    {jarvisMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`p-3 rounded-lg border text-xs leading-relaxed ${
                          msg.role === 'jarvis'
                            ? 'bg-[#0B0E14] border-slate-800 text-slate-200'
                            : 'bg-sky-500/10 border-sky-400/30 text-sky-100'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                          <span className="font-semibold text-slate-200">
                            {msg.role === 'jarvis' ? 'Jarvis (Showrunner)' : 'Aaron'}
                          </span>
                          <span className="font-mono-tabular">{msg.timestamp}</span>
                        </div>
                        <p>{msg.text}</p>
                      </div>
                    ))}
                    {jarvisBusy && (
                      <div className="p-3 rounded-lg border border-slate-800 bg-[#0B0E14] text-xs text-sky-300 flex items-center gap-2">
                        <Loader2
                          aria-hidden="true"
                          className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none shrink-0"
                        />
                        <span>
                          Jarvis is updating Story Thoughts, Continuity Locks &amp; Beat Cards...
                        </span>
                      </div>
                    )}
                  </div>

                  {jarvisError && (
                    <p className="text-xs text-rose-400" role="alert">
                      {jarvisError}
                    </p>
                  )}

                  {/* Chat Input */}
                  <form onSubmit={handleChatSubmit} className="flex gap-2">
                    <label htmlFor="jarvis-chat-input" className="sr-only">
                      Message Jarvis Co-Director
                    </label>
                    <input
                      id="jarvis-chat-input"
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      disabled={jarvisBusy}
                      placeholder="Tell Jarvis about your sister's song, mood, lyrics, or changes..."
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-border-control bg-[#0B0E14] text-xs font-medium text-slate-100 placeholder:font-normal placeholder:text-text-placeholder focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400"
                    />
                    <button
                      type="submit"
                      disabled={jarvisBusy || !chatInput.trim()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-400 text-slate-950 text-xs font-semibold hover:bg-sky-300 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Ask Jarvis</span>
                    </button>
                  </form>

                  {/* Attached Google Drive Project Assets */}
                  {videoPlan.linkedDriveFiles.length > 0 && (
                    <div className="pt-2 border-t border-slate-800 space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-400">
                        Linked Google Drive Files in Jarvis Context
                      </div>
                      <div className="space-y-1">
                        {videoPlan.linkedDriveFiles.map((df) => (
                          <div
                            key={df.id}
                            className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded bg-[#0B0E14] border border-slate-800/80"
                          >
                            <span className="truncate pr-2">{df.name}</span>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              {formatCategoryLabel(df.category)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {/* Pass 1: Story Thought Stream & Tuner (@hydrogen-story Keep / Steer / Cut) */}
                <section className="p-5 rounded-xl border border-slate-800 bg-[#111621] space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        Stage 1 Story Thought Tuner
                      </h2>
                      <p className="text-xs text-slate-400">
                        Toss out the first cliché idea, then Keep or Cut thoughts before locking shots.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {videoPlan.thoughts.map((th: StoryThoughtItem) => (
                      <div
                        key={th.id}
                        className="p-3 rounded-lg border border-slate-800 bg-[#0B0E14] space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-200">
                            {th.label}
                          </span>
                          <div
                            role="group"
                            aria-label={`Decision for ${th.label}`}
                            className="flex items-center gap-1 shrink-0"
                          >
                            {(['keep', 'steer', 'cut'] as ThoughtDecision[]).map(
                              (dec) => {
                                const active = th.decision === dec;
                                return (
                                  <button
                                    key={dec}
                                    type="button"
                                    onClick={() =>
                                      onUpdateThoughtDecision(th.id, dec)
                                    }
                                    aria-pressed={active}
                                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer capitalize ${
                                      active
                                        ? dec === 'cut'
                                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                          : dec === 'steer'
                                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                        : 'text-slate-400 hover:text-slate-200 border border-slate-800'
                                    }`}
                                  >
                                    {dec}
                                  </button>
                                );
                              }
                            )}
                          </div>
                        </div>
                        <p
                          className={`text-xs leading-relaxed ${
                            th.decision === 'cut'
                              ? 'line-through text-slate-500'
                              : 'text-slate-300'
                          }`}
                        >
                          {th.thought}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Pass 3 Continuity Critic Receipt */}
                  <div
                    className={`p-3 rounded-lg border text-xs space-y-1 ${
                      videoPlan.continuityAudit.passed
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {videoPlan.continuityAudit.passed
                          ? 'Continuity Critic: All 5 Continuity Locks Ready'
                          : 'Continuity Critic: Needs Attention Before Cloud Render'}
                      </span>
                    </div>
                    {videoPlan.continuityAudit.notes.map((n) => (
                      <p key={n} className="text-[11px] leading-relaxed opacity-90">
                        {n}
                      </p>
                    ))}
                  </div>
                </section>
              </div>

              {/* RIGHT COLUMN (7 cols): Beat Cards + Tool-Mix Override Controls + 1-Click 3D Staging */}
              <div className="lg:col-span-7 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-white">
                      {videoPlan.title} — Beat Cards &amp; Tool-Mix
                    </h2>
                    <p className="text-xs text-slate-400">
                      {videoPlan.emotionalNorthStar}
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  {videoPlan.beats.map((beat) => {
                    const roomSpec = getIndoorRoomPreset(beat.roomId);
                    const venueLabel =
                      beat.stageMode === 'outdoor_world'
                        ? 'Outdoor 3D World'
                        : roomSpec.name;
                    return (
                      <article
                        key={beat.id}
                        className="p-5 rounded-xl border border-slate-800 bg-[#111621] space-y-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 text-xs text-slate-400 font-mono-tabular">
                              <span>Beat 0{beat.beatNumber}</span>
                              <span aria-hidden="true">·</span>
                              <span>{beat.timeRange}</span>
                              <span aria-hidden="true">·</span>
                              <span>{venueLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {beat.focalLengthMm}mm {beat.rigMode}
                              </span>
                            </div>
                            <h3 className="mt-1 text-sm font-semibold text-white">
                              {beat.sectionLabel}
                            </h3>
                          </div>

                          <div className="text-xs font-mono-tabular text-slate-400">
                            VACE {beat.vaceStrength.toFixed(2)} · Max Brightness{' '}
                            {Math.round(beat.fxIntensity * 100)}%
                            {beat.pinnedByDirector ? ' · Pinned by Director' : ''}
                          </div>
                        </div>

                        <p className="text-xs text-slate-300 leading-relaxed">
                          {beat.plainAction}
                        </p>

                        <div className="text-[11px] text-slate-400">
                          <span className="text-slate-300 font-medium">Song Cue:</span>{' '}
                          {beat.lyricOrCue} ·{' '}
                          <span className="text-slate-300 font-medium">Continuity:</span>{' '}
                          {beat.continuityLockNote}
                        </div>

                        {/* Clickable Plain-English Tool-Mix Override Controls */}
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-medium text-slate-400">
                            Tool-Mix (Click to Pin or Toggle Tools for This Shot)
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {TOOL_MIX_CHOICES.map((choice) => {
                              const enabled = beat.toolMix.includes(choice.id);
                              return (
                                <button
                                  key={choice.id}
                                  type="button"
                                  title={choice.plainHint}
                                  aria-pressed={enabled}
                                  onClick={() =>
                                    onToggleBeatToolMix(beat.id, choice.id)
                                  }
                                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                    enabled
                                      ? 'bg-sky-400/15 border-sky-400/50 text-sky-200'
                                      : 'bg-[#0B0E14] border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                                  }`}
                                >
                                  {choice.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Primary Beat Actions: Stage in 3D Cinema | Build Shot Pack | Push to Google Drive */}
                        <div className="pt-2 border-t border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onStageBeatIn3DCinema(beat, false)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-slate-950 text-xs font-semibold hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Film className="w-3.5 h-3.5" />
                              <span>Stage Beat on 3D Set</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => onStageBeatIn3DCinema(beat, true)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#171e2c] text-slate-100 text-xs font-medium hover:bg-[#1f283a] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <span>Stage + Build Shot Pack</span>
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => onRequestSaveBeatToDrive(beat)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 bg-[#0B0E14] text-slate-200 text-xs font-medium hover:border-sky-400/60 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <CloudUpload className="w-3.5 h-3.5 text-sky-400" />
                            <span>Queue Shot to Google Drive</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 2: GOOGLE DRIVE PROJECT & SISTER'S VIDEO FINDER                 */}
        {/* =================================================================== */}
        {activeTab === 'drive' && (
          <div className="space-y-5">
            {!driveConnected ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                <section className="lg:col-span-5 p-6 rounded-xl border border-slate-800 bg-[#111621] flex flex-col justify-between space-y-5">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2.5">
                      <HardDrive className="w-5 h-5 text-sky-400 shrink-0" />
                      <h2 className="text-base font-semibold text-white">
                        Connect Your Google Drive Studio Workspace
                      </h2>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Sign in with Google to locate your sister&apos;s video files, audio stems, reference character sheets, and 3D GLB models—and to sync Shot Packs safely with your{' '}
                      <span className="font-mono text-slate-200">
                        NorthBarn-Cloud-GPU
                      </span>{' '}
                      folder.
                    </p>
                  </div>
                  <div className="space-y-2.5">
                    <GoogleSignInButton
                      onClick={onSignInGoogleDrive}
                      loading={driveAuthBusy}
                      label="Sign in with Google"
                    />
                    <p className="text-[11px] text-slate-400">
                      Read-only browsing first. Loom3D always asks for your confirmation before saving any file to Drive.
                    </p>
                  </div>
                </section>

                <section className="lg:col-span-7 p-6 rounded-xl border border-slate-800 bg-[#111621] space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      What Loom3D Finds &amp; Connects Automatically
                    </h2>
                    <p className="text-xs text-slate-400">
                      Everything stays on your Google Drive—zero heavy local compute required.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3.5 rounded-lg border border-slate-800 bg-[#0B0E14] space-y-1">
                      <div className="text-xs font-semibold text-white">
                        1. Sister&apos;s Song &amp; 6-Stem Audio
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Finds WAV, FLAC, and MP3 tracks or vocal stems and attaches them straight into Jarvis&apos;s beat plan.
                      </p>
                    </div>
                    <div className="p-3.5 rounded-lg border border-slate-800 bg-[#0B0E14] space-y-1">
                      <div className="text-xs font-semibold text-white">
                        2. Reference Sheets &amp; Story Notes
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Pulls character reference images, lyrics, and caption docs into your Continuity Vault.
                      </p>
                    </div>
                    <div className="p-3.5 rounded-lg border border-slate-800 bg-[#0B0E14] space-y-1">
                      <div className="text-xs font-semibold text-white">
                        3. 3D Characters &amp; Props (.glb)
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Mounts any 3D GLB model from Drive straight onto Loom3D&apos;s indoor or outdoor Cinema stage in 1 click.
                      </p>
                    </div>
                    <div className="p-3.5 rounded-lg border border-slate-800 bg-[#0B0E14] space-y-1">
                      <div className="text-xs font-semibold text-white">
                        4. Cloud GPU &amp; Duplicate-Folder Guard
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        Checks your cloud worker heartbeat and warns immediately if Google Drive created a duplicate folder.
                      </p>
                    </div>
                  </div>
                </section>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left 4 cols: Drive Folders & Cloud Worker Heartbeat */}
                <div className="lg:col-span-4 space-y-4">
                  <section className="p-4 rounded-xl border border-slate-800 bg-[#111621] space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-white">
                        Cloud Worker &amp; Drive Status
                      </h2>
                      <button
                        type="button"
                        onClick={onRefreshDriveScan}
                        disabled={driveScanBusy}
                        className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                      >
                        <RefreshCw
                          aria-hidden="true"
                          className={`w-3 h-3 ${
                            driveScanBusy ? 'animate-spin motion-reduce:animate-none' : ''
                          }`}
                        />
                        <span>Scan</span>
                      </button>
                    </div>

                    <div className="p-3 rounded-lg border border-slate-800 bg-[#0B0E14] text-xs space-y-1">
                      <div className="font-medium text-slate-200">
                        {driveScan?.northBarnFolder
                          ? `Found: ${driveScan.northBarnFolder.name}`
                          : 'NorthBarn-Cloud-GPU folder not created yet'}
                      </div>
                      {driveScan?.workerHeartbeat ? (
                        <div className="text-slate-400 font-mono-tabular space-y-0.5">
                          <div>
                            Worker: {driveScan.workerHeartbeat.gpuName} ·{' '}
                            {driveScan.workerHeartbeat.comfyReady
                              ? 'ComfyUI Ready'
                              : 'Standby'}
                          </div>
                          {driveScan.workerHeartbeat.freeVramMib && (
                            <div>
                              Free Memory:{' '}
                              {Math.round(
                                driveScan.workerHeartbeat.freeVramMib / 1024
                              )}{' '}
                              GB
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-400">
                          No live worker_heartbeat.json detected yet—open your RunPod 48 GB Cloud GPU worker when ready to render video takes.
                        </p>
                      )}
                    </div>
                  </section>

                  <section className="p-4 rounded-xl border border-slate-800 bg-[#111621] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-white">
                        Recent Google Drive Folders
                      </h2>
                      {selectedFolderId && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFolderId(null);
                            onSearchDrive(driveQuery, null);
                          }}
                          className="text-[11px] text-sky-400 hover:underline cursor-pointer"
                        >
                          All folders
                        </button>
                      )}
                    </div>

                    <div className="max-h-80 overflow-y-auto space-y-1">
                      {(driveScan?.projectFolders ?? []).length === 0 ? (
                        <p className="text-xs text-slate-400 py-2">
                          Click Scan above to list your recent Google Drive project folders.
                        </p>
                      ) : (
                        (driveScan?.projectFolders ?? []).map((folder) => {
                          const active = selectedFolderId === folder.id;
                          return (
                            <button
                              key={folder.id}
                              type="button"
                              onClick={() => {
                                setSelectedFolderId(folder.id);
                                onSearchDrive('', folder.id);
                              }}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                                active
                                  ? 'bg-sky-400/15 border border-sky-400/50 text-white font-medium'
                                  : 'bg-[#0B0E14] border border-slate-800/80 text-slate-300 hover:border-slate-700'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <FolderOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                <span className="truncate">{folder.name}</span>
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </section>
                </div>

                {/* Right 8 cols: Search & 1-Click Attach to Sister's Video or 3D Stage */}
                <div className="lg:col-span-8 space-y-4">
                  <form
                    onSubmit={handleDriveSearchSubmit}
                    className="flex flex-wrap sm:flex-nowrap gap-2"
                  >
                    <label htmlFor="drive-file-search" className="sr-only">
                      Search Google Drive project files
                    </label>
                    <input
                      id="drive-file-search"
                      type="text"
                      value={driveQuery}
                      onChange={(e) => setDriveQuery(e.target.value)}
                      placeholder="Search Drive by name (e.g. sister, song, vocals, .glb, storyboard, NorthBarn)..."
                      className="flex-1 min-w-0 px-3.5 py-2 rounded-lg border border-border-control bg-[#111621] text-xs font-medium text-slate-100 placeholder:font-normal placeholder:text-text-placeholder focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400"
                    />
                    <button
                      type="submit"
                      disabled={driveScanBusy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-400 text-slate-950 text-xs font-semibold hover:bg-sky-300 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Search className="w-3.5 h-3.5" />
                      <span>Search Drive</span>
                    </button>
                  </form>

                  <div className="p-4 rounded-xl border border-slate-800 bg-[#111621] space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">
                        Studio Files Found ({displayedDriveFiles.length})
                      </span>
                      <span className="text-slate-400">
                        Attach files to Jarvis or mount 3D models straight onto the Cinema stage
                      </span>
                    </div>

                    {driveScanBusy ? (
                      <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                        <Loader2
                          aria-hidden="true"
                          className="w-4 h-4 animate-spin motion-reduce:animate-none text-sky-400"
                        />
                        <span>Scanning Google Drive...</span>
                      </div>
                    ) : displayedDriveFiles.length === 0 ? (
                      <div className="py-10 text-center text-xs text-slate-400 space-y-1">
                        <p>No matching files shown yet.</p>
                        <p>
                          Type part of your sister&apos;s project or song name above and click Search Drive, or click a folder on the left.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-800/80">
                        {displayedDriveFiles.map((file) => {
                          const isAttached = videoPlan.linkedDriveFiles.some(
                            (x) => x.id === file.id
                          );
                          return (
                            <div
                              key={file.id}
                              className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-slate-100 truncate">
                                  {file.name}
                                </div>
                                <div className="text-[11px] text-slate-400 font-mono-tabular">
                                  {formatCategoryLabel(file.category)}
                                  {file.sizeBytes
                                    ? ` · ${formatBytes(file.sizeBytes)}`
                                    : ''}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                {file.category === 'model_3d' && (
                                  <button
                                    type="button"
                                    onClick={() => onMountDriveGlbToStage(file)}
                                    className="px-2.5 py-1.5 rounded-md bg-white text-slate-950 font-semibold hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    Mount 3D Model on Stage
                                  </button>
                                )}

                                {file.category === 'folder' ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedFolderId(file.id);
                                      onSearchDrive('', file.id);
                                    }}
                                    className="px-2.5 py-1.5 rounded-md border border-slate-700 bg-[#0B0E14] text-slate-200 hover:border-sky-400/60 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    Open Folder
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onAttachDriveFileToPlan(file)}
                                    className={`px-2.5 py-1.5 rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                                      isAttached
                                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                        : 'border-slate-700 bg-[#0B0E14] text-slate-200 hover:border-sky-400/60'
                                    }`}
                                  >
                                    {isAttached
                                      ? 'Linked to Video Plan'
                                      : 'Attach to Video Plan'}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 3: ALL 4 NORTH BARN STUDIOS OVERVIEW (/hub)                     */}
        {/* =================================================================== */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {NORTH_BARN_HUB_STUDIOS.map((studio) => (
                <article
                  key={studio.id}
                  className="p-6 rounded-xl border border-slate-800 bg-[#111621] flex flex-col justify-between gap-5"
                >
                  <div className="space-y-3">
                    <div className="text-xs text-slate-400">{studio.subtitle}</div>
                    <h2 className="text-lg font-semibold text-white">
                      {studio.title}
                    </h2>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {studio.plainSummary}
                    </p>
                    <ul className="space-y-1.5 pt-1 text-xs text-slate-300">
                      {studio.capabilities.map((cap) => (
                        <li key={cap} className="flex items-center gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          <span>{cap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800">
                    {studio.id === 'game' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpenStudioTarget('game', 'hbhl_sim')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-slate-950 text-xs font-semibold hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <span>Open HBHL Hockey Division</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenStudioTarget('game', 'pure_beef')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-[#0B0E14] text-slate-100 text-xs font-medium hover:border-slate-500 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <span>Open Pure Beef 3D Games</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenStudioTarget(studio.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-slate-950 text-xs font-semibold hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {studio.id === 'music_brand' && (
                          <Music className="w-3.5 h-3.5" />
                        )}
                        <span>{studio.actionLabel}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* MANDATORY EXPLICIT USER CONFIRMATION MODAL FOR GOOGLE DRIVE MUTATIONS */}
      <ModalDialog
        open={Boolean(pendingDriveSave)}
        onClose={onCancelSaveBeatToDrive}
        canClose={!driveSaveBusy}
        ariaLabelledBy="confirm-drive-save-title"
        backdropClassName="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        panelClassName="w-full max-w-md rounded-xl border border-slate-700 bg-[#111621] p-5 shadow-2xl space-y-4"
      >
        {pendingDriveSave && (
          <>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3
                  id="confirm-drive-save-title"
                  className="text-sm font-semibold text-white"
                >
                  Save Shot Pack &amp; Cloud Job to Google Drive?
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Beat 0{pendingDriveSave.beat.beatNumber}:{' '}
                  {pendingDriveSave.beat.sectionLabel}
                </p>
              </div>
              <button
                type="button"
                disabled={driveSaveBusy}
                onClick={onCancelSaveBeatToDrive}
                aria-label="Cancel saving to Google Drive"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg border border-slate-800 bg-[#0B0E14] text-xs space-y-1.5">
              <div className="text-slate-300 font-medium">
                Target Google Drive Folder: {pendingDriveSave.targetFolderLabel}
              </div>
              <div className="text-slate-400">
                The following {pendingDriveSave.filesToCreate.length} new files will be created:
              </div>
              <ul className="font-mono-tabular text-[11px] text-sky-300 space-y-0.5 pl-3">
                {pendingDriveSave.filesToCreate.map((fname) => (
                  <li key={fname}>{fname}</li>
                ))}
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={driveSaveBusy}
                onClick={onCancelSaveBeatToDrive}
                className="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-lg border border-slate-700 bg-[#0B0E14] text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={driveSaveBusy}
                onClick={onConfirmSaveBeatToDrive}
                className="inline-flex items-center gap-1.5 min-h-[44px] min-w-[44px] px-4 py-2 rounded-lg bg-sky-400 text-slate-950 text-xs font-semibold hover:bg-sky-300 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:opacity-50"
              >
                {driveSaveBusy ? (
                  <>
                    <Loader2
                      aria-hidden="true"
                      className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
                    />
                    <span>Saving to Drive...</span>
                  </>
                ) : (
                  <>
                    <CloudUpload className="w-3.5 h-3.5" />
                    <span>Confirm Save to Drive</span>
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </ModalDialog>
    </div>
  );
}
