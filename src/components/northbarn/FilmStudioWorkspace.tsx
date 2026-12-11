import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  flushAllBufferedStudioInputs,
  useBufferedValue,
} from '../../hooks/useBufferedValue';
import {
  buildRunPodAntigravityShotPack,
  createDefaultWhereStarlightFallsScenes,
  createInitialNorthBarnMultiStudioState,
  FILM_VISUAL_STORY_IDEAS,
  generateMultiAngleVaultSuite,
  GOOGLE_FLOW_INGREDIENTS,
  NINE_FILM_TOOL_MIX_PILLS,
  STUDIO_PROJECTS_CATALOG,
  STUDIO_STAGE_DEFINITIONS,
  STUDIO_VISUAL_ASSETS,
  type ArtStylePackCard,
  type DirectorMode,
  type FilmSceneBlockCard,
  type FrameAnnotationStroke,
  type IsolatedStudioRoomState,
  type SnapDockTabId,
  type Stage1SubStepId,
  type TeaStemLockRule,
  type VaultEntitySheet,
  type VisualStoryIdeaCard,
} from '../../hub/northBarnStudioStore';
import {
  type StoryThoughtItem,
  type ThoughtDecision,
  type ToolMixPillId,
  type StudioDriveFileItem,
  type VideoBeatCard,
  type VideoProjectPlan,
} from '../../hub/studioHubPlanner';
import {
  buildNorthBarnShotPackBundleV3,
  normalizeShotPackToV3,
} from '../../hub/shotPackV3';
import { isSafeStitchedMasterUrl } from '../../hub/studioValidators';
import type { ProjectAudioManifest } from '../../hub/projectMediaStore';
import {
  hydrateSceneMediaForShotPack,
  hydrateScenesMediaForShotPack,
  mergePreservedSceneMediaUrls,
  stripFilmScenes3DMediaFields,
} from '../../hub/filmMediaOffload';
import {
  StudioAudioPlayer,
  type StudioAudioPlayerSnapshot,
} from '../../hub/studioAudioPlayer';
import {
  createAudioSnapshotPlayheadHandler,
  getPlayheadSec,
  setPlayheadSec,
  useFilmActiveBeatNumber,
  useFilmPlayheadSec,
} from '../../hub/filmPlayheadStore';
import { StudioPageShell } from './StudioPageShell';
import { ModalDialog } from '../ui/ModalDialog';
import type { ImportedGlbAsset } from '../../engine/importedGlbStore';
import type { SemanticGenome } from '../../engine/semanticGenome';
import type { CinemaStageConfig } from '../../world/cinemaStageStudio';
import {
  DEFAULT_BATCH_PREP_CONCURRENCY,
  runBoundedBatchRenderPipeline,
  stripPreUploadedMediaFromShotPack,
} from '../../cloud-gpu/batchRenderPipeline';
import {
  buildAutoStyleSwitchWorkflow,
  parseRunpodDispatchResponse,
  type ZeroApiStyleEngineId,
} from '../../cloud-gpu/cloudGpuBridge';
import type { RunpodUiState } from '../../cloud-gpu/runpodStatus';
import { TeaRide3DStageCards } from './TeaRide3DStageCards';
import { VaultImage } from './VaultImage';
import { Tab, TabList, TabPanel, Tabs } from '../ui/Tabs';
import { ToggleButton } from '../ui/ToggleButton';
import { StatusAlertPair, StatusRegion } from '../ui/StatusRegion';
import { FormField, useFieldValidation } from '../ui/FormField';
import { CompactPillButton } from '../ui/CompactPillButton';
import {
  MasterVideoPlayer,
  buildStarterWebVttTemplate,
  isSafeCaptionTrackUrl,
} from '../ui/MasterVideoPlayer';
import {
  VALID_FILM_COLOR_LOOKS,
  applyAiTimelineEditOps,
  createAiTimelineUndoSnapshot,
  normalizeColorLook,
  restoreAiTimelineUndoSnapshot,
  type AiTimelineEditProposal,
  type AiTimelineUndoSnapshot,
} from '../../hub/aiTimelineEditor';
import {
  canApproveFilmStage7,
  isValidStitchedMasterReceipt,
  type StitchedMasterCaptionReceipt,
  type StitchedMasterReceipt,
} from '../../hub/northBarnStudioStore';
import { WaveformScrubberSlider } from '../ui/WaveformScrubberSlider';
import { Accessible2DPad } from '../a11y/Accessible2DPad';
import {
  buildSongLengthFilmScenes,
  SONG_CLIP_PACING_LABELS,
  type SongClipPacingMode,
} from '../../hub/songClipPlanner';
import {
  uploadVaultImageFile,
  VAULT_SAVE_ERROR_EVENT,
  type VaultSaveErrorDetail,
} from '../../hub/studioSqlitePersistence';

const CLOUD_GPU_ENDPOINT_STORAGE_KEY = 'loom3d_cloud48_endpoint_url';

function isWhereStarlightFallsProject(projectId: string): boolean {
  return (
    projectId === 'prj_90f9526b6de8' ||
    projectId === 'proj_where_starlight_falls'
  );
}

export interface SaveStyleDraftResult {
  ok: boolean;
  message: string;
  draftPack?: ArtStylePackCard;
  nextStylePacks?: ArtStylePackCard[];
}

export function buildCustomStyleDraftUpdate(params: {
  existingStylePacks: ArtStylePackCard[];
  name: string;
  prompt: string;
  nowMs?: number;
}): SaveStyleDraftResult {
  const cleanName = params.name.trim();
  const cleanPrompt = params.prompt.trim();
  if (!cleanName && !cleanPrompt) {
    return {
      ok: false,
      message:
        'Describe brushwork, medium, or lighting above first to save a custom style draft.',
    };
  }
  const title = cleanName || 'Custom Studio Look';
  const draftPack: ArtStylePackCard = {
    id: `style_draft_${params.nowMs ?? Date.now()}`,
    title,
    subtitle: cleanPrompt || 'Custom Director Look-Dev Draft',
    categoryBadge: 'Draft',
    sourceBadge: 'Director Draft',
    curatedBadge: 'Unrendered Style Draft',
    mediumPrompt: cleanPrompt || title,
    previewUrl: '',
    isCustom: true,
    isDraft: true,
  };
  return {
    ok: true,
    draftPack,
    nextStylePacks: [...params.existingStylePacks, draftPack],
    message: `Saved style draft "${title}" to the style pack grid without changing the locked look.`,
  };
}

function isAudioTrackDescriptor(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.fileName === 'string' &&
    obj.fileName.trim().length > 0 &&
    typeof obj.sizeBytes === 'number' &&
    Number.isFinite(obj.sizeBytes) &&
    obj.sizeBytes >= 0 &&
    typeof obj.mimeType === 'string' &&
    typeof obj.url === 'string' &&
    obj.url.trim().length > 0
  );
}

export function isProjectAudioManifest(
  value: unknown
): value is ProjectAudioManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.projectId !== 'string' ||
    obj.projectId.trim().length === 0 ||
    typeof obj.hasPlayableAudio !== 'boolean' ||
    typeof obj.hasAllFourStems !== 'boolean'
  ) {
    return false;
  }
  if (obj.masterTrack !== null && !isAudioTrackDescriptor(obj.masterTrack)) {
    return false;
  }
  if (!obj.stems || typeof obj.stems !== 'object' || Array.isArray(obj.stems)) {
    return false;
  }
  const stems = obj.stems as Record<string, unknown>;
  for (const lane of ['drums', 'bass', 'melodics', 'vocals'] as const) {
    if (stems[lane] !== null && !isAudioTrackDescriptor(stems[lane])) {
      return false;
    }
  }
  if (
    obj.stemScore !== null &&
    (typeof obj.stemScore !== 'object' || Array.isArray(obj.stemScore))
  ) {
    return false;
  }
  return true;
}

export async function parseProjectAudioManifestResponse(
  response: Pick<Response, 'ok' | 'status' | 'json'>
): Promise<ProjectAudioManifest> {
  let data: unknown;
  let jsonParseFailed = false;
  try {
    data = await response.json();
  } catch {
    jsonParseFailed = true;
  }

  if (!response.ok) {
    const errMsg =
      !jsonParseFailed &&
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      typeof (data as { error?: unknown }).error === 'string' &&
      (data as { error: string }).error.trim()
        ? (data as { error: string }).error.trim()
        : `Media manifest lookup failed (HTTP ${response.status}).`;
    throw new Error(errMsg);
  }

  if (jsonParseFailed) {
    throw new Error(
      `Media manifest response contained invalid JSON (HTTP ${response.status}).`
    );
  }

  if (!isProjectAudioManifest(data)) {
    throw new Error(
      `Media manifest response had an invalid payload shape (HTTP ${response.status}).`
    );
  }

  return data;
}

export async function dispatchRunpodShotPackWithBackup(options: {
  beatNumber: number;
  fileName: string;
  shotPack: unknown;
  fetchImpl?: typeof fetch;
  downloadBackup: (fileName: string, data: unknown) => void;
  onQueued?: (jobId: string) => void;
  onNoticeErrorChange?: (isError: boolean) => void;
}): Promise<string> {
  const {
    beatNumber,
    fileName,
    shotPack,
    fetchImpl = fetch,
    downloadBackup,
    onQueued,
    onNoticeErrorChange,
  } = options;

  let res: Response;
  let data: unknown = null;
  try {
    res = await fetchImpl('/api/runpod/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shotPack }),
    });
    data = await res.json().catch(() => null);
  } catch (err) {
    downloadBackup(fileName, shotPack);
    onNoticeErrorChange?.(true);
    const errMsg =
      err instanceof Error && err.message ? err.message : 'network error';
    throw new Error(
      `RunPod dispatch error (${errMsg}) — exported ${fileName} locally as backup.`
    );
  }

  downloadBackup(fileName, shotPack);

  const parsed = parseRunpodDispatchResponse(res.ok, res.status, data);
  if (parsed.outcome === 'queued') {
    onNoticeErrorChange?.(false);
    onQueued?.(parsed.jobId);
    return `Beat ${beatNumber} dispatched to RunPod Serverless (Job ${parsed.jobId}) + Shot Pack JSON downloaded.`;
  }

  if (parsed.outcome === 'error') {
    onNoticeErrorChange?.(true);
    throw new Error(
      `RunPod dispatch failed: ${parsed.error} Local Shot Pack ${fileName} was downloaded as backup.`
    );
  }

  onNoticeErrorChange?.(false);
  return (
    parsed.message ||
    `Exported ${fileName} locally (northbarn.shotpack.v3) — not queued on RunPod Serverless.`
  );
}

function slugifyFilmFilename(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'northbarn-film';
}

export interface FilmStudioWorkspaceProps {
  room: IsolatedStudioRoomState;
  filmPlan: VideoProjectPlan;
  hasCapturedShotPack: boolean;
  driveConnected: boolean;
  stageConfig?: CinemaStageConfig;
  customActorGenome?: SemanticGenome | null;
  importedGlb?: ImportedGlbAsset | null;
  markGlbSlots?: Record<string, ImportedGlbAsset>;
  onSelectProjectPreset?: (projectId: string) => void;
  onUpdateRoom: (patch: Partial<IsolatedStudioRoomState>) => void;
  onUpdateFilmScene: (
    beatNumber: number,
    patch: Partial<FilmSceneBlockCard>
  ) => void;
  onSelectDirectorMode: (mode: DirectorMode) => void;
  onOpenSnapTab: (tab: SnapDockTabId) => void;
  onAskJarvisQuickPrompt: (prompt: string) => void;
  onAutoFinishAllStages: () => void;
  onApproveCurrentStage: () => void;
  onBounceBackStage: (targetStage: number, revisionNote: string) => void;
  onAddVaultEntity: (entity: Omit<VaultEntitySheet, 'id' | 'studioId'>) => void;
  onAddVaultSuite?: (entities: VaultEntitySheet[]) => void;
  onRemoveVaultEntity?: (entityId: string) => void;
  onTogglePinVaultEntity: (entityId: string) => void;
  onInspectVaultEntity?: (entity: VaultEntitySheet) => void;
  onUpdateThoughtDecision: (
    thoughtId: string,
    decision: ThoughtDecision,
    steerNote?: string
  ) => void;
  onToggleBeatToolMix: (beatId: string, pillId: ToolMixPillId) => void;
  onUpdateBeatVace: (beatId: string, vace: number) => void;
  onStageBeatIn3D: (beat: VideoBeatCard) => void;
  onOpenLive3DStage: () => void;
  onOpen3DSculptor: () => void;
  onOpenCharacterForge?: () => void;
  onCapture3DShotPack: () => void;
  onOpenRunpodGpu?: () => void;
}

const SCENE_PREVIEW_METADATA: Record<
  IsolatedStudioRoomState['activeSceneKey'],
  {
    label: string;
    tag: string;
    title: string;
    caption: string;
    imageUrl: string;
    sec: number;
  }
> = {
  clearing: {
    label: 'Mirror Pond',
    tag: 'ACT I · BEAT 1 · 0:00 – 0:15',
    title: 'Mirror-Pond Crystal Tear (Dry Mossy Bank)',
    caption:
      'Present night on the dry mossy stone bank under cool indigo starlight only (zero torches); Silent Acting ON.',
    imageUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
    sec: 6,
  },
  lantern: {
    label: 'Silver-Birch',
    tag: 'ACT I · BEATS 2–3 · 0:15 – 0:45',
    title: 'Silver-Birch Wood & Flower Hill Vow',
    caption:
      'Warm amber dusk filters through white silver-birch trunks as the Elven Queen places the Starlight Pendant into the Ranger-King’s palm.',
    imageUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
    sec: 28,
  },
  shoreline: {
    label: 'Storm Ridge',
    tag: 'ACT II · BEATS 4–7 · 0:45 – 1:45',
    title: 'Storm Ridge Charge & Two-Foe Clash',
    caption:
      '1:03.3 Bass Drop ignites the Dark Tower before the Ranger-King and Golden Shieldmaiden clash against the separate Wraith-King & Fell-Dragon.',
    imageUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
    sec: 76,
  },
  rimlight: {
    label: 'White Tree',
    tag: 'ACT III–IV · BEATS 9–12 · 2:00 – 3:00',
    title: 'Marble Citadel White Tree & Twin Stars Finale',
    caption:
      '2:00 Chorus Peak reunion beneath bursting White Tree blossoms, 360° Four-Seasons walk, Mallorn farewell, and Twin Stars Mirror Pond bookend.',
    imageUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
    sec: 122,
  },
};

const DOP_CAMERA_MOTIONS = [
  {
    id: 'Slow 50mm Dolly Push-In (VACE 0.62)',
    title: 'Slow 50mm Dolly Push-In',
    badge: 'VACE 0.62 · Silent Acting Close-Up',
    desc: 'Preserves subtle closed-lip eye acting while pushing gently toward the glowing Crystal Teardrop.',
  },
  {
    id: 'Sweeping 35mm Crane Lift (VACE 0.72)',
    title: 'Sweeping 35mm Crane Lift',
    badge: 'VACE 0.72 · 2:00 White Tree Chorus',
    desc: 'Descends from Seven-Star Banners into the sunlit Marble Citadel courtyard reunion.',
  },
  {
    id: '24mm Arc Orbit Two-Shot (VACE 0.82)',
    title: '24mm Storm Ridge Tracking Wide',
    badge: 'VACE 0.82 · Act II Battle Lock',
    desc: 'Locks 3D spatial separation between Shadow Wraith-King and unarmored Winged Fell-Dragon.',
  },
  {
    id: '360° Steadicam Four-Seasons Texas-Switch (VACE 0.72)',
    title: '360° Four-Seasons Texas-Switch',
    badge: 'VACE 0.72 · Beat 10 Unbroken Orbit',
    desc: 'Cycles spring -> summer -> autumn -> winter behind tree trunk passes while aging only the mortal Ranger-King.',
  },
] as const;

const STAGE2_QUICK_ANGLES = [
  'Front',
  'Side',
  'Back',
  'Close-Up',
  'Wide',
  'Reverse Angle',
  '3-View Turnaround Sheet',
] as const;

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function formatTimecode(sec: number): string {
  const clean = Math.max(0, Math.round(sec));
  const m = Math.floor(clean / 60);
  const s = clean % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatMasterStreamUrl(
  master: StitchedMasterReceipt | null | undefined,
  options?: { download?: boolean }
): string | null {
  if (!master || !isSafeStitchedMasterUrl(master.url)) {
    return null;
  }
  const params = new URLSearchParams();
  if (master.stitchedAtIso) {
    params.set('v', master.stitchedAtIso);
  }
  if (options?.download) {
    params.set('download', '1');
  }
  const qs = params.toString();
  return qs ? `${master.url}?${qs}` : master.url;
}

function formatMasterCaptionUrl(
  caption: StitchedMasterCaptionReceipt | null | undefined
): string | null {
  if (!caption || !isSafeCaptionTrackUrl(caption.url)) {
    return null;
  }
  if (!caption.updatedAtIso) return caption.url;
  const qs = new URLSearchParams({ v: caption.updatedAtIso }).toString();
  return `${caption.url}?${qs}`;
}

function downloadJsonFile(fileName: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function FilmPlayheadTimecodeBadge({
  displayDurationSec,
  audioCanPlay,
}: {
  displayDurationSec: number;
  audioCanPlay: boolean;
}) {
  const playheadSec = useFilmPlayheadSec();
  return (
    <span className="px-2.5 py-1.5 rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] font-mono text-xs text-[var(--color-ink-primary)] tabular-nums">
      {formatTimecode(playheadSec)} /{' '}
      {formatTimecode(audioCanPlay ? displayDurationSec : 0)}
    </span>
  );
}

function FilmWaveformScrubber({
  audioCanPlay,
  audioIsLoading,
  waveformBars64,
  displayDurationSec,
  onPreviewPlayhead = setPlayheadSec,
  onJumpPlayhead,
}: {
  audioCanPlay: boolean;
  audioIsLoading: boolean;
  waveformBars64: number[];
  displayDurationSec: number;
  onPreviewPlayhead?: (sec: number) => void;
  onJumpPlayhead: (sec: number) => void;
}) {
  const playheadSec = useFilmPlayheadSec();
  if (audioCanPlay && waveformBars64.length > 0) {
    return (
      <WaveformScrubberSlider
        bars={waveformBars64}
        min={0}
        max={Math.max(0.1, Number(displayDurationSec.toFixed(1)))}
        step={0.1}
        value={playheadSec}
        onChange={(sec) => onPreviewPlayhead(sec)}
        onCommit={onJumpPlayhead}
        ariaLabel="Song Beat Waveform Scrubber"
        formatValueText={(sec, maxSec) =>
          `${formatTimecode(sec)} of ${formatTimecode(maxSec)}`
        }
      />
    );
  }
  return (
    <div
      role="group"
      aria-label="Song Beat Waveform Scrubber"
      className="h-14 rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] px-3 flex items-center justify-between gap-0.5"
    >
      <div className="w-full text-center text-xs text-[var(--color-text-muted)]">
        {audioIsLoading
          ? 'Decoding project audio buffers...'
          : 'No audio loaded for this project — click "Upload Song" (.mp3, .flac, .wav) to add a real track.'}
      </div>
    </div>
  );
}

function TeaRideStemHighwayCanvas({
  activeStage,
  stage1SubStep,
  roomDurationSec,
  audioStatus,
  audioDurationSec,
  stemEnvelopes44,
  activeGains,
}: {
  activeStage: number;
  stage1SubStep: Stage1SubStepId;
  roomDurationSec: number;
  audioStatus: StudioAudioPlayerSnapshot['status'];
  audioDurationSec: number;
  stemEnvelopes44: StudioAudioPlayerSnapshot['stemEnvelopes44'];
  activeGains: StudioAudioPlayerSnapshot['activeGains'];
}) {
  const teaCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadSec = useFilmPlayheadSec();

  // Tea Ride 4-Stem Highway Canvas (Stage 1 — real decoded stem envelopes only)
  useEffect(() => {
    const canvas = teaCanvasRef.current;
    if (!canvas || activeStage !== 1) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#09090B';
    ctx.fillRect(0, 0, w, h);

    if (audioStatus !== 'ready_stems' || !stemEnvelopes44) {
      ctx.fillStyle = '#A1A1AA';
      ctx.font = '12px sans-serif';
      ctx.fillText(
        audioStatus === 'loading'
          ? 'Decoding 4 lossless stem envelopes...'
          : '4-stem highway awaits stems (drums / bass / melodics / vocals).',
        16,
        Math.round(h / 2)
      );
      return;
    }

    const totalDur = Math.max(1, audioDurationSec || roomDurationSec);
    const lanes = [
      {
        label: 'DRUMS',
        color: '#F59E0B',
        gain: activeGains.drums,
        env: stemEnvelopes44.drums,
      },
      {
        label: 'BASS',
        color: '#38BDF8',
        gain: activeGains.bass,
        env: stemEnvelopes44.bass,
      },
      {
        label: 'MELODICS',
        color: '#34D399',
        gain: activeGains.melodics,
        env: stemEnvelopes44.melodics,
      },
      {
        label: 'VOCALS',
        color: '#E8C988',
        gain: activeGains.vocals,
        env: stemEnvelopes44.vocals,
      },
    ];

    lanes.forEach((lane, idx) => {
      const yTop = idx * 32 + 8;
      const isMuted = lane.gain <= 0;
      ctx.fillStyle = isMuted ? '#8E8E93' : '#A1A1AA';
      ctx.font = '10px monospace';
      ctx.fillText(isMuted ? `${lane.label} (MUTE)` : lane.label, 10, yTop + 16, 72);

      const barCount = Math.min(44, lane.env.length);
      for (let b = 0; b < barCount; b += 1) {
        const bx = 86 + b * 14;
        const amp = Math.max(0, Math.min(1, lane.env[b] ?? 0));
        const scaled = amp * Math.min(1.4, lane.gain);
        const bh = lane.gain <= 0 ? 2 : Math.max(3, Math.round(scaled * 22));
        ctx.fillStyle = lane.color;
        ctx.globalAlpha =
          lane.gain <= 0
            ? 0.14
            : bx / w <= playheadSec / totalDur
              ? 0.95
              : 0.42;
        ctx.fillRect(bx, yTop + 22 - bh, 9, bh);
      }
      ctx.globalAlpha = 1;
    });

    const px = 86 + (playheadSec / totalDur) * (w - 98);
    ctx.strokeStyle = '#FEF3C7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 4);
    ctx.lineTo(px, h - 4);
    ctx.stroke();
  }, [
    activeStage,
    stage1SubStep,
    playheadSec,
    roomDurationSec,
    audioStatus,
    audioDurationSec,
    stemEnvelopes44,
    activeGains,
  ]);

  return (
    <canvas
      ref={teaCanvasRef}
      role="img"
      aria-label="Tea Ride 4-stem audio highway beat visualization"
      width={720}
      height={138}
      className="w-full h-32 rounded-lg border border-[var(--border-hairline)] bg-[#09090B]"
    />
  );
}

const BufferedStoryTextarea = React.memo(function BufferedStoryTextarea({
  value,
  onCommit,
  id,
  rows,
  ariaLabel,
  className,
}: {
  value: string;
  onCommit: (nextValue: string) => void;
  id?: string;
  rows: number;
  ariaLabel?: string;
  className: string;
}) {
  const field = useBufferedValue({
    value,
    onCommit,
  });
  return (
    <textarea
      id={id}
      rows={rows}
      value={field.value}
      onChange={(e) => field.onChange(e.target.value)}
      onBlur={field.flush}
      aria-label={ariaLabel}
      className={className}
    />
  );
});

function FilmStudioWorkspaceImpl({
  room,
  filmPlan,
  hasCapturedShotPack,
  driveConnected,
  stageConfig,
  customActorGenome,
  importedGlb,
  markGlbSlots,
  onSelectProjectPreset,
  onUpdateRoom,
  onUpdateFilmScene,
  onSelectDirectorMode,
  onOpenSnapTab,
  onAskJarvisQuickPrompt,
  onAutoFinishAllStages,
  onApproveCurrentStage,
  onBounceBackStage,
  onAddVaultEntity,
  onAddVaultSuite,
  onRemoveVaultEntity,
  onTogglePinVaultEntity,
  onInspectVaultEntity,
  onUpdateThoughtDecision,
  onOpenLive3DStage,
  onOpen3DSculptor,
  onOpenCharacterForge,
  onCapture3DShotPack,
  onOpenRunpodGpu,
}: FilmStudioWorkspaceProps) {
  const [popOutReaderOpen, setPopOutReaderOpen] = useState(false);
  const [sampleModalStyle, setSampleModalStyle] =
    useState<ArtStylePackCard | null>(null);
  const [audioSnap, setAudioSnap] = useState<StudioAudioPlayerSnapshot>({
    status: 'idle',
    projectId: '',
    isPlaying: false,
    currentTimeSec: 0,
    durationSec: 0,
    bpm: 0,
    errorMessage: null,
    waveformBars64: [],
    stemEnvelopes44: null,
    activeGains: { drums: 1, bass: 1, melodics: 1, vocals: 1 },
    activeFileLabel: null,
  });
  const [audioManifest, setAudioManifest] =
    useState<ProjectAudioManifest | null>(null);
  const [audioUploadBusy, setAudioUploadBusy] = useState(false);
  const [audioErrorBanner, setAudioErrorBanner] = useState<string | null>(null);
  const [runpodConfigured, setRunpodConfigured] = useState(false);
  const [runpodState, setRunpodState] = useState<RunpodUiState>('checking');
  const [runpodReason, setRunpodReason] = useState<string>('');
  const [runpodRunningPods, setRunpodRunningPods] = useState(0);
  const [stage5Notice, setStage5Notice] = useState<string | null>(null);
  const [stage5NoticeIsError, setStage5NoticeIsError] = useState(false);
  const [shotPackBundleBusy, setShotPackBundleBusy] = useState(false);
  const [stage7BundleError, setStage7BundleError] = useState<string | null>(
    null
  );

  // Song-Length Clip Builder state (Stages 1 & 3)
  const [clipPacingMode, setClipPacingMode] =
    useState<SongClipPacingMode>('auto_energy');
  const [clipBuilderNotice, setClipBuilderNotice] = useState<string | null>(
    null
  );

  // Direct :8188 48 GB ComfyUI Pod Render state (Stage 5)
  const [podEndpointUrl, setPodEndpointUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(CLOUD_GPU_ENDPOINT_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [podProbeBusy, setPodProbeBusy] = useState(false);
  const [podProbeStatus, setPodProbeStatus] = useState<string | null>(null);
  const [podProbeIsError, setPodProbeIsError] = useState(false);
  const [podSubmittingBeat, setPodSubmittingBeat] = useState<number | null>(
    null
  );
  const [podBatchBusy, setPodBatchBusy] = useState(false);
  const [podBatchProgress, setPodBatchProgress] = useState<string | null>(null);
  const podBatchCancelRef = useRef(false);

  // Custom Art Style form + Zero-API ComfyUI Automatic Style Switch (Stage 1 Step 3)
  const [customStyleName, setCustomStyleName] = useState('');
  const [customStylePrompt, setCustomStylePrompt] = useState('');
  const [customStyleSampleMsg, setCustomStyleSampleMsg] = useState<
    string | null
  >(null);
  const [autoStyleSwitchEnabled, setAutoStyleSwitchEnabled] =
    useState<boolean>(true);
  const [zeroApiStyleEngine, setZeroApiStyleEngine] =
    useState<ZeroApiStyleEngineId>('qwen_image_edit_style_48gb');
  const [autoStyleReceipt, setAutoStyleReceipt] = useState<string | null>(null);

  // Tea Ride lock creator (Stage 1)
  const [newLockTrigger, setNewLockTrigger] = useState(
    'Drums · Snare Crack Accent'
  );
  const [newLockAction, setNewLockAction] = useState(
    'Weapon Spark + Downbeat Cut (<= 80% Ruskin)'
  );
  const [newLockScope, setNewLockScope] = useState('Act II Storm Ridge');
  const lockTriggerValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0
        ? null
        : 'Enter an audio stem trigger before adding a beat lock.',
  });
  const lockActionValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0
        ? null
        : 'Enter a visual camera or light action before adding a beat lock.',
  });

  // Stage 2 Reference Sheet Creator & Filter
  const [entityKind, setEntityKind] =
    useState<VaultEntitySheet['kind']>('character');
  const [entityName, setEntityName] = useState('');
  const entityNameValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0
        ? null
        : 'Enter a Character, Place, or Prop name before saving or generating a sheet.',
  });
  const bounceNoteValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0
        ? null
        : 'Enter a revision note before re-opening an earlier stage.',
  });
  const [entityAngle, setEntityAngle] = useState('Front');
  const [entityDesc, setEntityDesc] = useState('');
  const [entityConnection, setEntityConnection] = useState('');
  const [entitySourceCredit, setEntitySourceCredit] = useState('');
  // '' = no image chosen yet (honest "No image yet"); otherwise a real saved vault upload URL.
  const [entityPreviewUrl, setEntityPreviewUrl] = useState<string>('');
  const [vaultImageBusy, setVaultImageBusy] = useState(false);
  const [vaultImageError, setVaultImageError] = useState<string | null>(null);
  const [vaultSaveError, setVaultSaveError] = useState<string | null>(null);
  const [vaultSearch, setVaultSearch] = useState('');
  const [vaultCategoryFilter, setVaultCategoryFilter] = useState<
    'all' | 'character' | 'place' | 'prop'
  >('all');
  const [stage2StatusMsg, setStage2StatusMsg] = useState<string | null>(null);

  // Stage 3 Draw-Over-Frame tool
  const [drawTool, setDrawTool] =
    useState<FrameAnnotationStroke['kind']>('circle');
  const [drawNoteText, setDrawNoteText] = useState(
    'Keep Crystal Teardrop birch-amber glow <= 80% Ruskin (zero torches)'
  );
  const [annotationCursor, setAnnotationCursor] = useState<[number, number]>([
    0.5, 0.5,
  ]);
  const [annotationLiveMessage, setAnnotationLiveMessage] = useState<string>('');
  const [showDraftWipeOverlay, setShowDraftWipeOverlay] = useState(false);

  // Stage 6 & 7 Screening controls (synced with persisted room.filmColorLook)
  const [selectedColorLook, setSelectedColorLook] = useState<string>(() =>
    normalizeColorLook(room.filmColorLook)
  );
  useEffect(() => {
    setSelectedColorLook(normalizeColorLook(room.filmColorLook));
  }, [room.activeProjectId, room.filmColorLook]);

  // Stage 6 AI Creative Editor (Propose-then-Apply + 1-click Undo)
  const [aiEditDirection, setAiEditDirection] = useState('');
  const [aiEditBusy, setAiEditBusy] = useState(false);
  const [aiEditStatusMsg, setAiEditStatusMsg] = useState<string | null>(null);
  const [aiEditErrorMsg, setAiEditErrorMsg] = useState<string | null>(null);
  const [pendingAiEdit, setPendingAiEdit] =
    useState<AiTimelineEditProposal | null>(null);
  const [lastAiEditUndo, setLastAiEditUndo] =
    useState<AiTimelineUndoSnapshot | null>(null);
  const aiDirectionValidation = useFieldValidation<HTMLInputElement>({
    validate: (val) =>
      val.trim().length === 0
        ? 'Enter an editing direction (for example: "Cut faster when the drums hit" or "Use Take 2 on clip 5").'
        : null,
  });

  // Stage 6 & 7 Local FFmpeg Dual-Master Stitcher (16:9 + 9:16)
  const [stitchedMasters, setStitchedMasters] = useState<{
    master16x9: StitchedMasterReceipt | null;
    master9x16: StitchedMasterReceipt | null;
  }>({
    master16x9: room.stitchedMasters?.master16x9 ?? null,
    master9x16: room.stitchedMasters?.master9x16 ?? null,
  });
  const [stitchBusyAspect, setStitchBusyAspect] = useState<
    '16:9' | '9:16' | null
  >(null);
  const [stitchStatusMsg, setStitchStatusMsg] = useState<string | null>(null);
  const [stitchErrorMsg, setStitchErrorMsg] = useState<string | null>(null);
  const [mastersFetchError, setMastersFetchError] = useState<string | null>(
    null
  );
  const [captionUploading, setCaptionUploading] = useState(false);
  const [captionErrorMsg, setCaptionErrorMsg] = useState<string | null>(null);

  // Clear project-scoped pending AI proposals, undo history, and transient stitch banners on project switch
  const prevEditorProjectIdRef = useRef(room.activeProjectId);
  useEffect(() => {
    if (prevEditorProjectIdRef.current !== room.activeProjectId) {
      prevEditorProjectIdRef.current = room.activeProjectId;
      setPendingAiEdit(null);
      setLastAiEditUndo(null);
      setAiEditDirection('');
      setAiEditStatusMsg(null);
      setAiEditErrorMsg(null);
      setStitchStatusMsg(null);
      setStitchErrorMsg(null);
      setMastersFetchError(null);
      setCaptionErrorMsg(null);
      setStage7BundleError(null);
      setClipBuilderNotice(null);
      setStitchedMasters({
        master16x9: room.stitchedMasters?.master16x9 ?? null,
        master9x16: room.stitchedMasters?.master9x16 ?? null,
      });
    }
  }, [room.activeProjectId, room.stitchedMasters]);

  useEffect(() => {
    if (room.activeStage !== 6 && room.activeStage !== 7) return;
    let cancelled = false;
    void fetch(
      `/api/film/${encodeURIComponent(room.activeProjectId)}/masters`
    )
      .then(async (res) => {
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(
            errBody?.error ||
              `Could not load stitched masters from disk (HTTP ${res.status}).`
          );
        }
        return (await res.json()) as {
          master16x9?: StitchedMasterReceipt | null;
          master9x16?: StitchedMasterReceipt | null;
        };
      })
      .then((data) => {
        if (cancelled) return;
        const nextMasters = {
          master16x9: data?.master16x9 ?? null,
          master9x16: data?.master9x16 ?? null,
        };
        setMastersFetchError(null);
        setStitchedMasters(nextMasters);
        const prev16 = room.stitchedMasters?.master16x9 ?? null;
        const prev9 = room.stitchedMasters?.master9x16 ?? null;
        const changed =
          prev16?.url !== nextMasters.master16x9?.url ||
          prev16?.sizeBytes !== nextMasters.master16x9?.sizeBytes ||
          prev9?.url !== nextMasters.master9x16?.url ||
          prev9?.sizeBytes !== nextMasters.master9x16?.sizeBytes;
        if (changed) {
          onUpdateRoom({ stitchedMasters: nextMasters });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setMastersFetchError(
          err instanceof Error
            ? err.message
            : 'Network error while loading stitched masters from disk.'
        );
      });
    return () => {
      cancelled = true;
    };
  }, [room.activeStage, room.activeProjectId]);

  const handleRequestAiTimelineEdit = async (params: {
    direction: string;
    ops?: Array<{ op: 'pace_to_song_energy'; intensity?: 'gentle' | 'balanced' | 'punchy' }>;
  }) => {
    setAiEditBusy(true);
    setAiEditErrorMsg(null);
    setAiEditStatusMsg(null);
    try {
      const res = await fetch('/api/jarvis/edit-timeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction: params.direction,
          scenes: stripFilmScenes3DMediaFields(room.filmScenes),
          durationSec: displayDurationSec,
          bpm: room.bpm,
          currentColorLook: selectedColorLook,
          stemEnvelopes: audioSnap.stemEnvelopes44 ?? null,
          ...(params.ops ? { ops: params.ops } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        proposal?: AiTimelineEditProposal;
        error?: string;
      };
      if (!res.ok || !data.proposal) {
        setAiEditErrorMsg(
          data.error || `AI timeline edit request failed (HTTP ${res.status}).`
        );
        return;
      }
      setPendingAiEdit(data.proposal);
      setAiEditStatusMsg(
        `${data.proposal.headline}. Review the cut summary below and click Apply Edit to save to SQLite.`
      );
    } catch (err) {
      setAiEditErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not reach Jarvis AI timeline editor.'
      );
    } finally {
      setAiEditBusy(false);
    }
  };

  const handleApplyPendingAiEdit = () => {
    if (!pendingAiEdit) return;
    const undoSnap = createAiTimelineUndoSnapshot(
      room.filmScenes,
      selectedColorLook,
      pendingAiEdit.direction
    );
    setLastAiEditUndo(undoSnap);
    setSelectedColorLook(pendingAiEdit.afterColorLook);
    const mergedAfterScenes = mergePreservedSceneMediaUrls(
      pendingAiEdit.afterScenes,
      room.filmScenes
    );
    onUpdateRoom({
      filmScenes: mergedAfterScenes,
      filmColorLook: pendingAiEdit.afterColorLook,
    });
    setAiEditStatusMsg(
      `Applied "${pendingAiEdit.direction}" (${pendingAiEdit.cutsAdjustedCount} cut${pendingAiEdit.cutsAdjustedCount === 1 ? '' : 's'} adjusted) and saved to SQLite.`
    );
    setPendingAiEdit(null);
  };

  const handleUndoLastAiEdit = () => {
    if (!lastAiEditUndo) return;
    const restored = restoreAiTimelineUndoSnapshot(lastAiEditUndo);
    setSelectedColorLook(restored.colorLook);
    onUpdateRoom({
      filmScenes: restored.scenes,
      filmColorLook: restored.colorLook,
    });
    setAiEditStatusMsg(
      `Undid "${lastAiEditUndo.label}" and restored previous ${restored.scenes.length}-clip timeline.`
    );
    setLastAiEditUndo(null);
  };

  const handleManualClipOverride = (
    ops: Parameters<typeof applyAiTimelineEditOps>[0]['ops'],
    label: string
  ) => {
    const undoSnap = createAiTimelineUndoSnapshot(
      room.filmScenes,
      selectedColorLook,
      label
    );
    const result = applyAiTimelineEditOps({
      scenes: room.filmScenes,
      durationSec: displayDurationSec,
      bpm: room.bpm,
      currentColorLook: selectedColorLook,
      stemEnvelopes: audioSnap.stemEnvelopes44 ?? null,
      ops,
    });
    if (result.appliedOps.length === 0) {
      setAiEditErrorMsg(
        result.skippedNotes[0] ?? 'That clip override could not be applied.'
      );
      return;
    }
    setAiEditErrorMsg(null);
    setLastAiEditUndo(undoSnap);
    setPendingAiEdit(null);
    onUpdateRoom({
      filmScenes: result.scenes,
      filmColorLook: result.colorLook,
    });
    setAiEditStatusMsg(result.summaryLines[0] ?? `Applied ${label}.`);
  };

  const handleStitchMaster = async (aspect: '16:9' | '9:16') => {
    setStitchBusyAspect(aspect);
    setStitchErrorMsg(null);
    setStitchStatusMsg(
      `Stitching local ${aspect} full-song .MP4 master via FFmpeg (${room.filmScenes.length} clips · ${selectedColorLook})...`
    );
    try {
      const res = await fetch(
        `/api/film/${encodeURIComponent(room.activeProjectId)}/stitch-master`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            aspect,
            scenes: stripFilmScenes3DMediaFields(room.filmScenes),
            colorLook: selectedColorLook,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        master?: StitchedMasterReceipt;
        error?: string;
      };
      if (!res.ok || !data.master) {
        setStitchStatusMsg(null);
        setStitchErrorMsg(
          data.error ||
            `Could not stitch ${aspect} master (HTTP ${res.status}).`
        );
        return;
      }
      const nextMasters = {
        ...stitchedMasters,
        ...(aspect === '16:9'
          ? { master16x9: data.master }
          : { master9x16: data.master }),
      };
      setStitchedMasters(nextMasters);
      onUpdateRoom({ stitchedMasters: nextMasters });
      setStitchStatusMsg(
        `Stitched ${aspect} master (${data.master.fileName}, ${Math.max(1, Math.round(data.master.sizeBytes / 1024))} KB) ready for playback and download.`
      );
    } catch (err) {
      setStitchStatusMsg(null);
      setStitchErrorMsg(
        err instanceof Error
          ? err.message
          : `Failed to reach local FFmpeg stitcher for ${aspect}.`
      );
    } finally {
      setStitchBusyAspect(null);
    }
  };

  const handleUploadMasterCaptions = async (file: File) => {
    setCaptionUploading(true);
    setCaptionErrorMsg(null);
    try {
      const buffer = await file.arrayBuffer();
      const res = await fetch(
        `/api/film/${encodeURIComponent(room.activeProjectId)}/captions?aspect=shared`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/vtt; charset=utf-8' },
          body: buffer,
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        caption?: StitchedMasterCaptionReceipt;
        master16x9?: StitchedMasterReceipt | null;
        master9x16?: StitchedMasterReceipt | null;
        error?: string;
      };
      if (!res.ok || !data.caption) {
        setCaptionErrorMsg(
          data.error ||
            `Could not upload WebVTT captions (HTTP ${res.status}).`
        );
        return;
      }
      const nextMasters = {
        master16x9:
          data.master16x9 ??
          (stitchedMasters.master16x9
            ? { ...stitchedMasters.master16x9, caption: data.caption }
            : null),
        master9x16:
          data.master9x16 ??
          (stitchedMasters.master9x16
            ? { ...stitchedMasters.master9x16, caption: data.caption }
            : null),
      };
      setStitchedMasters(nextMasters);
      onUpdateRoom({ stitchedMasters: nextMasters });
      setStitchStatusMsg(
        `Uploaded verified WebVTT captions (${data.caption.fileName}, ${Math.max(1, Math.round(data.caption.sizeBytes / 1024))} KB) and attached to stitched masters.`
      );
    } catch (err) {
      setCaptionErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to upload WebVTT caption file.'
      );
    } finally {
      setCaptionUploading(false);
    }
  };

  const handleDownloadStarterVttTemplate = () => {
    const template = buildStarterWebVttTemplate(room.filmScenes);
    const blob = new Blob([template], { type: 'text/vtt; charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugifyFilmFilename(room.projectTitle || room.activeProjectId)}-captions-template.vtt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  // Non-destructive Review Bounce-Back state (Stages 2..7)
  const [bounceTargetStage, setBounceTargetStage] = useState(1);
  const [bounceNote, setBounceNote] = useState('');

  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const vaultFileRef = useRef<HTMLInputElement | null>(null);
  const songUploadInputRef = useRef<HTMLInputElement | null>(null);
  const audioPlayerRef = useRef<StudioAudioPlayer | null>(null);
  const onUpdateRoomRef = useRef(onUpdateRoom);
  onUpdateRoomRef.current = onUpdateRoom;
  const onUpdateFilmSceneRef = useRef(onUpdateFilmScene);
  onUpdateFilmSceneRef.current = onUpdateFilmScene;
  const roomRef = useRef(room);
  roomRef.current = room;
  const activeProjectIdRef = useRef(room.activeProjectId);
  activeProjectIdRef.current = room.activeProjectId;

  const commitStoryOrConceptText = useCallback((nextText: string) => {
    onUpdateRoomRef.current({ storyOrConceptText: nextText });
  }, []);

  const handleClosePopOutReader = useCallback(() => {
    flushAllBufferedStudioInputs();
    setPopOutReaderOpen(false);
  }, []);

  const handleSelectProjectPresetWithFlush = useCallback(
    (projectId: string) => {
      flushAllBufferedStudioInputs();
      onSelectProjectPreset?.(projectId);
    },
    [onSelectProjectPreset]
  );

  const handleApproveCurrentStageWithFlush = useCallback(() => {
    flushAllBufferedStudioInputs();
    onApproveCurrentStage();
  }, [onApproveCurrentStage]);

  const handleAutoFinishWithFlush = useCallback(() => {
    flushAllBufferedStudioInputs();
    onAutoFinishAllStages();
  }, [onAutoFinishAllStages]);

  const stageDef = useMemo(
    () =>
      STUDIO_STAGE_DEFINITIONS.film.find((s) => s.stage === room.activeStage) ??
      STUDIO_STAGE_DEFINITIONS.film[0],
    [room.activeStage]
  );
  const activeScene = SCENE_PREVIEW_METADATA[room.activeSceneKey];
  const lockedStylePack = useMemo(
    () =>
      room.stylePacks.find((s) => s.id === room.lockedStyleId) ??
      room.stylePacks[0],
    [room.stylePacks, room.lockedStyleId]
  );
  const pinnedWorldBible = useMemo(
    () => room.vaultEntities.filter((v) => v.pinnedToWorldBible).slice(0, 4),
    [room.vaultEntities]
  );

  const activeBeatNumber = useFilmActiveBeatNumber(room.filmScenes);
  const currentBeatFromPlayhead = useMemo(
    () =>
      room.filmScenes.find((sc) => sc.beatNumber === activeBeatNumber) ??
      room.filmScenes[0],
    [room.filmScenes, activeBeatNumber]
  );
  const isStarlightProject = isWhereStarlightFallsProject(room.activeProjectId);
  const monitorPreviewUrl =
    currentBeatFromPlayhead?.paintedPreviewUrl?.trim() ||
    (isStarlightProject ? activeScene.imageUrl : '');

  // Check RunPod state (not_configured / unreachable / connected) with the real reason.
  // No secret keys are exposed to the client.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/runpod/config-status')
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(`Hub server returned HTTP ${r.status} for /api/runpod/config-status.`);
        }
        return r.json();
      })
      .then(
        (
          data: {
            state?: string;
            reason?: string;
            configured?: boolean;
            runningPodsCount?: number;
          } | null
        ) => {
          if (cancelled || !data) return;
          const state: RunpodUiState =
            data.state === 'connected' ||
            data.state === 'unreachable' ||
            data.state === 'not_configured'
              ? data.state
              : 'status_error';
          setRunpodState(state);
          setRunpodReason(
            typeof data.reason === 'string'
              ? data.reason
              : 'Hub server returned no RunPod state.'
          );
          setRunpodConfigured(state === 'connected' && Boolean(data.configured));
          setRunpodRunningPods(
            state === 'connected' ? Number(data.runningPodsCount ?? 0) : 0
          );
        }
      )
      .catch((err: unknown) => {
        if (cancelled) return;
        setRunpodState('status_error');
        setRunpodReason(
          err instanceof Error ? err.message : 'RunPod status check failed.'
        );
        setRunpodConfigured(false);
        setRunpodRunningPods(0);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep external playhead store synced before child mount effects on mount, project switch, and external seeks
  useIsomorphicLayoutEffect(() => {
    setPlayheadSec(room.playheadSec);
  }, [room.activeProjectId, room.playheadSec]);

  // Real Web Audio 4-stem & master playback controller (zero fake oscillators)
  useEffect(() => {
    const player = new StudioAudioPlayer();
    audioPlayerRef.current = player;
    const handleAudioSnapshot = createAudioSnapshotPlayheadHandler({
      setPlayhead: setPlayheadSec,
      getActiveProjectId: () => activeProjectIdRef.current,
      onCommitPlayhead: (playheadSec) => {
        onUpdateRoomRef.current({ playheadSec });
      },
      onMetaSnapshot: (snap) => {
        setAudioSnap(snap);
      },
    });
    const unsubscribe = player.subscribe(handleAudioSnapshot);
    return () => {
      const lastSnap = player.getSnapshot();
      unsubscribe();
      player.dispose();
      audioPlayerRef.current = null;
      if (
        lastSnap.isPlaying &&
        (!lastSnap.projectId || lastSnap.projectId === activeProjectIdRef.current)
      ) {
        const settledSec = Number(lastSnap.currentTimeSec.toFixed(2));
        setPlayheadSec(settledSec);
        onUpdateRoomRef.current({ playheadSec: settledSec });
      }
    };
  }, []);

  // Load real disk audio manifest & decode FLAC stems / master audio when project changes
  useEffect(() => {
    const player = audioPlayerRef.current;
    if (!player) return;
    let cancelled = false;
    setAudioErrorBanner(null);
    if (player.getSnapshot().isPlaying) {
      player.pause();
    }
    setPlayheadSec(room.playheadSec);

    fetch(`/api/media/${encodeURIComponent(room.activeProjectId)}/manifest`)
      .then((r) => parseProjectAudioManifestResponse(r))
      .then(async (manifest) => {
        if (cancelled) return;
        setAudioManifest(manifest);
        await player.loadManifest(manifest);
        if (cancelled) return;
        const snap = player.getSnapshot();
        if (snap.status === 'ready_stems' || snap.status === 'ready_master') {
          const nextDuration = Math.max(1, Math.round(snap.durationSec));
          const nextBpm =
            manifest.stemScore?.bpm && manifest.stemScore.bpm > 0
              ? Math.round(manifest.stemScore.bpm)
              : undefined;
          setPlayheadSec(0);
          onUpdateRoomRef.current({
            durationSec: nextDuration,
            ...(nextBpm ? { bpm: nextBpm } : {}),
            playheadSec: 0,
          });
        } else if (snap.status === 'empty') {
          setPlayheadSec(0);
          onUpdateRoomRef.current({ playheadSec: 0 });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const message =
            err instanceof Error
              ? err.message
              : 'Failed to load audio manifest for this project.';
          setAudioManifest(null);
          setAudioErrorBanner(message);
          player.setError(room.activeProjectId, message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [room.activeProjectId]);

  // Apply 4-stem dB and Solo mix levels live without interrupting playback
  useEffect(() => {
    audioPlayerRef.current?.applyMix(room.teaMix);
  }, [room.teaMix]);

  // Stage 3 Draw-Over-Frame Canvas renderer
  useEffect(() => {
    const canvas = drawCanvasRef.current;
    if (!canvas || room.activeStage !== 3) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    room.frameAnnotations.forEach((stroke) => {
      const x1 = stroke.x1 * w;
      const y1 = stroke.y1 * h;
      const x2 = stroke.x2 * w;
      const y2 = stroke.y2 * h;
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = 2.5;

      if (stroke.kind === 'circle') {
        const r = Math.max(18, Math.hypot(x2 - x1, y2 - y1));
        ctx.beginPath();
        ctx.arc(x1, y1, r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (stroke.kind === 'arrow') {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        const angle = Math.atan2(y2 - y1, x2 - x1);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(
          x2 - 12 * Math.cos(angle - Math.PI / 6),
          y2 - 12 * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          x2 - 12 * Math.cos(angle + Math.PI / 6),
          y2 - 12 * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fill();
      }

      if (stroke.noteText) {
        ctx.fillStyle = 'rgba(9, 9, 11, 0.86)';
        const textWidth = Math.min(250, stroke.noteText.length * 6.8 + 16);
        ctx.fillRect(x1 - 4, y1 - 28, textWidth, 22);
        ctx.fillStyle = '#FEF3C7';
        ctx.font = '11px sans-serif';
        ctx.fillText(stroke.noteText.slice(0, 38), x1 + 4, y1 - 13);
      }
    });
  }, [room.activeStage, room.frameAnnotations]);

  // Surface failed Film vault saves (e.g. rejected image) instead of swallowing them.
  useEffect(() => {
    const onVaultSaveError = (evt: Event) => {
      const detail = (evt as CustomEvent<VaultSaveErrorDetail>).detail;
      if (!detail || detail.studioId !== 'film') return;
      setVaultSaveError(detail.message);
    };
    window.addEventListener(VAULT_SAVE_ERROR_EVENT, onVaultSaveError);
    return () =>
      window.removeEventListener(VAULT_SAVE_ERROR_EVENT, onVaultSaveError);
  }, []);

  const handleStage2PasteOrFile = async (file: File) => {
    if (vaultImageBusy) return;
    setVaultImageBusy(true);
    setVaultImageError(null);
    try {
      const savedUrl = await uploadVaultImageFile('film', file);
      setEntityPreviewUrl(savedUrl);
      if (!entityName.trim() && file.name) {
        setEntityName(file.name.replace(/\.[^.]+$/, ''));
        if (entityNameValidation.error) entityNameValidation.clearError();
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

  const displayDurationSec =
    audioSnap.durationSec > 0 ? audioSnap.durationSec : room.durationSec;
  const audioCanPlay =
    audioSnap.status === 'ready_stems' || audioSnap.status === 'ready_master';
  const audioIsLoading = audioSnap.status === 'loading';

  const handleCommitPlayhead = useCallback((sec: number) => {
    setPlayheadSec(sec);
    onUpdateRoomRef.current({ playheadSec: sec });
  }, []);

  const handleJumpPlayhead = useCallback(
    (sec: number, sceneKey?: IsolatedStudioRoomState['activeSceneKey']) => {
      setPlayheadSec(sec);
      onUpdateRoomRef.current({
        playheadSec: sec,
        ...(sceneKey ? { activeSceneKey: sceneKey } : {}),
      });
      void audioPlayerRef.current?.seek(sec);
    },
    []
  );

  const handleToggleSongPlay = async () => {
    const player = audioPlayerRef.current;
    if (!player) return;
    setAudioErrorBanner(null);
    try {
      if (audioSnap.isPlaying) {
        player.pause();
      } else {
        const currentPlayhead = getPlayheadSec();
        const startAt =
          currentPlayhead >= Math.max(0.5, displayDurationSec - 0.5)
            ? 0
            : currentPlayhead;
        await player.play(startAt);
      }
    } catch (err) {
      setAudioErrorBanner(
        err instanceof Error ? err.message : 'Unable to start audio playback.'
      );
    }
  };

  const handleUploadSongFile = async (file: File) => {
    const player = audioPlayerRef.current;
    if (!player || audioUploadBusy) return;
    setAudioUploadBusy(true);
    setAudioErrorBanner(null);
    try {
      const bytes = await file.arrayBuffer();
      const res = await fetch(
        `/api/media/${encodeURIComponent(
          room.activeProjectId
        )}/upload?slot=master&filename=${encodeURIComponent(file.name)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'x-file-name': file.name,
          },
          body: bytes,
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        manifest?: ProjectAudioManifest;
        error?: string;
      };
      if (!res.ok || !data.manifest) {
        throw new Error(
          data.error || `Audio upload failed (HTTP ${res.status}).`
        );
      }
      setAudioManifest(data.manifest);
      await player.loadManifest(data.manifest);
      const snap = player.getSnapshot();
      const cleanLabel = file.name.replace(/\.[^.]+$/, '');
      const decodedDuration =
        snap.durationSec > 0 ? Number(snap.durationSec.toFixed(3)) : 0;
      const nextDuration =
        decodedDuration > 0
          ? Math.max(1, Math.round(decodedDuration))
          : room.durationSec;
      const nextBpm =
        data.manifest.stemScore?.bpm && data.manifest.stemScore.bpm > 0
          ? Math.round(data.manifest.stemScore.bpm)
          : room.bpm;
      const shouldKeepCanonical12 =
        isWhereStarlightFallsProject(room.activeProjectId) &&
        nextDuration === 180 &&
        room.filmScenes.length === 12;
      const rebuiltScenes =
        decodedDuration > 0 && !shouldKeepCanonical12
          ? buildSongLengthFilmScenes({
              durationSec: decodedDuration,
              bpm: nextBpm,
              pacingMode: clipPacingMode,
              stemEnvelopes44: snap.stemEnvelopes44,
              storyOrConceptText: room.storyOrConceptText,
              projectTitle: room.projectTitle,
              silentActingLocked: room.teaMix.silentActingLocked,
              preserveExistingPrompts: false,
              useStarlightPresetPreviews: isWhereStarlightFallsProject(
                room.activeProjectId
              ),
            })
          : null;
      setPlayheadSec(0);
      if (rebuiltScenes) {
        setStitchedMasters({ master16x9: null, master9x16: null });
      }
      onUpdateRoom({
        songLabel: cleanLabel,
        durationSec: nextDuration,
        ...(nextBpm !== room.bpm ? { bpm: nextBpm } : {}),
        ...(rebuiltScenes
          ? { filmScenes: rebuiltScenes, stitchedMasters: undefined }
          : {}),
        playheadSec: 0,
      });
      if (rebuiltScenes) {
        setClipBuilderNotice(
          `Built ${rebuiltScenes.length} beat-locked clips to match "${cleanLabel}" (${formatTimecode(decodedDuration)} @ ${nextBpm} BPM · ${SONG_CLIP_PACING_LABELS[clipPacingMode]}).`
        );
      }
    } catch (err) {
      setAudioErrorBanner(
        err instanceof Error ? err.message : 'Song upload failed.'
      );
    } finally {
      setAudioUploadBusy(false);
    }
  };

  const handleApplyVisualIdea = (idea: VisualStoryIdeaCard) => {
    const addition = `\n[${idea.timecode} ${idea.sectionTag} — ${idea.title}]: ${idea.summary}`;
    const nextStory = room.storyOrConceptText.includes(idea.title)
      ? room.storyOrConceptText
      : `${room.storyOrConceptText.trim()}${addition}`;
    setPlayheadSec(idea.beatJumpSec);
    onUpdateRoom({
      activeSceneKey: idea.sceneKey,
      playheadSec: idea.beatJumpSec,
      storyOrConceptText: nextStory,
    });
  };

  const commitFrameAnnotationAt = ([rawX, rawY]: [number, number]) => {
    const nx = Math.max(0.05, Math.min(0.92, Number(rawX.toFixed(2))));
    const ny = Math.max(0.08, Math.min(0.9, Number(rawY.toFixed(2))));
    const newStroke: FrameAnnotationStroke = {
      id: `stroke_${Date.now()}`,
      kind: drawTool,
      x1: nx,
      y1: ny,
      x2: Math.min(0.95, nx + 0.12),
      y2: Math.max(0.08, ny - 0.1),
      noteText:
        drawTool === 'note'
          ? drawNoteText.trim() || 'Director note'
          : drawTool === 'arrow'
            ? 'Camera / Actor Move'
            : 'Focus Lock',
      color: drawTool === 'arrow' ? '#38BDF8' : '#F59E0B',
    };
    onUpdateRoom({
      frameAnnotations: [...room.frameAnnotations, newStroke],
    });
    setAnnotationLiveMessage(
      `Placed ${drawTool} annotation at X ${Math.round(nx * 100)}%, Y ${Math.round(ny * 100)}%. Total annotations: ${room.frameAnnotations.length + 1}.`
    );
  };

  const handleExportOrQueueShotPack = useCallback(
    async (
      scene: FilmSceneBlockCard,
      _mode: 'download_and_runpod' = 'download_and_runpod'
    ): Promise<string> => {
      const currentRoom = roomRef.current;
      const hydratedScene = await hydrateSceneMediaForShotPack(scene);
      const legacyShotPack = buildRunPodAntigravityShotPack(
        currentRoom,
        hydratedScene
      );
      const normalized = normalizeShotPackToV3(legacyShotPack);
      if (!normalized.valid || !normalized.shotPack) {
        throw new Error(
          `Shot pack normalization failed: ${normalized.violations
            .map((v) => `${v.field}: ${v.message}`)
            .join('; ')}`
        );
      }
      const shotPack = normalized.shotPack;
      const fileName = `${slugifyFilmFilename(currentRoom.projectTitle)}-beat-${String(
        scene.beatNumber
      ).padStart(2, '0')}-shotpack.json`;

      // Dispatch to /api/runpod/dispatch if configured, and download portable JSON Shot Pack
      return dispatchRunpodShotPackWithBackup({
        beatNumber: scene.beatNumber,
        fileName,
        shotPack,
        downloadBackup: downloadJsonFile,
        onQueued: (jobId) => {
          onUpdateFilmSceneRef.current(scene.beatNumber, {
            criticStatus: 'queued_runpod',
            runpodJobId: jobId,
          });
        },
        onNoticeErrorChange: setStage5NoticeIsError,
      });
    },
    []
  );

  const handleExportAllShotPacksBundle = async (
    surface: 'stage5' | 'stage7'
  ) => {
    if (shotPackBundleBusy) return;
    setShotPackBundleBusy(true);
    if (surface === 'stage5') {
      setStage5NoticeIsError(false);
    } else {
      setStage7BundleError(null);
    }
    try {
      const hydratedScenes = await hydrateScenesMediaForShotPack(
        room.filmScenes
      );
      const allPacks = hydratedScenes.map((sc) =>
        buildRunPodAntigravityShotPack(room, sc)
      );
      const slug = slugifyFilmFilename(room.projectTitle);
      if (surface === 'stage7') {
        const bundle = buildNorthBarnShotPackBundleV3({
          projectId: room.activeProjectId,
          projectTitle: room.projectTitle,
          colorGrade: selectedColorLook,
          dualMasters: ['16:9_3840x2160_fov34', '9:16_1080x1920_fov40'],
          shotPacks: allPacks,
        });
        downloadJsonFile(`${slug}-dual-master-bundle.json`, bundle);
      } else {
        const bundle = buildNorthBarnShotPackBundleV3({
          projectId: room.activeProjectId,
          projectTitle: room.projectTitle,
          shotPacks: allPacks,
        });
        const bundleFileName = `${slug}-all-${room.filmScenes.length}-shotpacks.json`;
        downloadJsonFile(bundleFileName, bundle);
        setStage5NoticeIsError(false);
        setStage5Notice(
          `Downloaded complete ${room.filmScenes.length}-Scene Shot Pack bundle (northbarn.shotpack_bundle.v3 · ${bundleFileName}) for RunPod or Antigravity.`
        );
      }
    } catch (err) {
      const msg = `Shot Pack bundle export failed: ${
        err instanceof Error
          ? err.message
          : 'could not load disk-backed 3D media'
      }`;
      if (surface === 'stage5') {
        setStage5NoticeIsError(true);
        setStage5Notice(msg);
      } else {
        setStage7BundleError(msg);
      }
    } finally {
      setShotPackBundleBusy(false);
    }
  };

  const handleBuildSongLengthClips = () => {
    const targetDuration =
      audioSnap.durationSec > 0 ? audioSnap.durationSec : displayDurationSec;
    const built = buildSongLengthFilmScenes({
      durationSec: targetDuration,
      bpm: room.bpm,
      pacingMode: clipPacingMode,
      stemEnvelopes44: audioSnap.stemEnvelopes44,
      storyOrConceptText: room.storyOrConceptText,
      projectTitle: room.projectTitle,
      silentActingLocked: room.teaMix.silentActingLocked,
      existingScenes: room.filmScenes,
      preserveExistingPrompts: false,
      useStarlightPresetPreviews: isWhereStarlightFallsProject(
        room.activeProjectId
      ),
    });
    onUpdateRoom({
      filmScenes: built,
      durationSec: Math.max(1, Math.round(targetDuration)),
    });
    setClipBuilderNotice(
      `Built ${built.length} beat-locked clips covering ${formatTimecode(targetDuration)} @ ${room.bpm} BPM (${SONG_CLIP_PACING_LABELS[clipPacingMode]}).`
    );
  };

  const handleRestore12BeatPreset = () => {
    const canonical = createDefaultWhereStarlightFallsScenes();
    onUpdateRoom({
      filmScenes: canonical,
      durationSec: 180,
    });
    setClipBuilderNotice(
      'Restored canonical 12-Beat Where Starlight Falls preset (0:00–3:00).'
    );
  };

  const handlePodEndpointChange = (nextUrl: string) => {
    setPodEndpointUrl(nextUrl);
    try {
      const trimmed = nextUrl.trim();
      if (trimmed) {
        localStorage.setItem(CLOUD_GPU_ENDPOINT_STORAGE_KEY, trimmed);
      } else {
        localStorage.removeItem(CLOUD_GPU_ENDPOINT_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  };

  const handleProbe48GbPod = async () => {
    if (podProbeBusy) return;
    setPodProbeBusy(true);
    setPodProbeStatus(null);
    setPodProbeIsError(false);
    try {
      const res = await fetch('/api/cloud-gpu/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: podEndpointUrl.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        normalizedOrigin?: string;
        latencyMs?: number;
        telemetry?: {
          connected?: boolean;
          gpuName?: string;
          tierSummary?: string;
        };
        warning?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(
          data.error || `Pod probe failed (HTTP ${res.status}).`
        );
      }
      if (!data.telemetry?.connected) {
        const unverifiedSummary =
          data.telemetry?.tierSummary ||
          'ComfyUI /system_stats did not report a CUDA device with valid total VRAM. Re-probe pod before launching heavy renders.';
        const warningMsg = `Pod VRAM Unverified: ${unverifiedSummary}`;
        setPodProbeStatus(warningMsg);
        setPodProbeIsError(true);
        setStage5Notice(warningMsg);
        setStage5NoticeIsError(true);
        return;
      }
      const summary =
        data.telemetry.tierSummary ||
        data.telemetry.gpuName ||
        '48 GB ComfyUI Pod Ready';
      const warningSuffix = data.warning ? ` · Warning: ${data.warning}` : '';
      setPodProbeStatus(
        `Connected (${data.normalizedOrigin ?? 'server default'} · ${data.latencyMs ?? 0}ms): ${summary}${warningSuffix}`
      );
      setPodProbeIsError(Boolean(data.warning));
      setStage5NoticeIsError(Boolean(data.warning));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach 48 GB Pod (:8188).';
      setPodProbeStatus(`Pod unreachable: ${msg}`);
      setPodProbeIsError(true);
      setStage5NoticeIsError(true);
    } finally {
      setPodProbeBusy(false);
    }
  };

  const handleSubmitSceneTo48GbPod = async (
    scene: FilmSceneBlockCard
  ): Promise<{ ok: boolean; message: string }> => {
    let hydratedScene: FilmSceneBlockCard;
    try {
      hydratedScene = await hydrateSceneMediaForShotPack(scene);
    } catch (err) {
      const errMsg = `Beat ${scene.beatNumber} media hydration failed: ${
        err instanceof Error ? err.message : 'could not load disk-backed 3D media'
      }`;
      setStage5NoticeIsError(true);
      setStage5Notice(errMsg);
      return { ok: false, message: errMsg };
    }
    const legacyShotPack = buildRunPodAntigravityShotPack(room, hydratedScene);
    const normalized = normalizeShotPackToV3(legacyShotPack);
    if (!normalized.valid || !normalized.shotPack) {
      const errMsg = `Beat ${scene.beatNumber} shot pack validation failed: ${normalized.violations
        .map((v) => `${v.field}: ${v.message}`)
        .join('; ')}`;
      setStage5NoticeIsError(true);
      setStage5Notice(errMsg);
      return { ok: false, message: errMsg };
    }

    const frameDataUrl =
      hydratedScene.start3DSnapUrl ||
      hydratedScene.start3DSnapUrl9x16 ||
      undefined;
    const controlVideoDataUrl =
      hydratedScene.controlVideoDataUrl ||
      hydratedScene.controlVideoDataUrl9x16 ||
      undefined;

    setPodSubmittingBeat(scene.beatNumber);
    try {
      const res = await fetch('/api/cloud-gpu/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: podEndpointUrl.trim() || undefined,
          pipelineId: normalized.shotPack.pipelineId,
          shotPack: normalized.shotPack,
          frameDataUrl,
          controlVideoDataUrl,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        promptId?: string;
        segmentCount?: number;
        normalizedOrigin?: string;
        error?: string;
      };
      if (!res.ok || !data.promptId) {
        const errMsg =
          data.error ||
          `48 GB Pod (:8188) submit failed for Beat ${scene.beatNumber} (HTTP ${res.status}).`;
        setStage5NoticeIsError(true);
        setStage5Notice(errMsg);
        return { ok: false, message: errMsg };
      }
      const comfyJobId = `comfy:${data.promptId}`;
      onUpdateFilmScene(scene.beatNumber, {
        criticStatus: 'queued_runpod',
        runpodJobId: comfyJobId,
      });
      const okMsg = `Beat ${scene.beatNumber} queued on 48 GB ComfyUI Pod (${comfyJobId}${data.segmentCount && data.segmentCount > 1 ? ` · ${data.segmentCount} segments` : ''}).`;
      setStage5NoticeIsError(false);
      setStage5Notice(okMsg);
      return { ok: true, message: okMsg };
    } catch (err) {
      const errMsg = `48 GB Pod (:8188) submit error on Beat ${scene.beatNumber}: ${
        err instanceof Error ? err.message : 'network error'
      }`;
      setStage5NoticeIsError(true);
      setStage5Notice(errMsg);
      return { ok: false, message: errMsg };
    } finally {
      setPodSubmittingBeat((prev) => (prev === scene.beatNumber ? null : prev));
    }
  };

  const handleBatchRenderAllOn48GbPod = async () => {
    if (podBatchBusy || room.filmScenes.length === 0) return;
    podBatchCancelRef.current = false;
    setPodBatchBusy(true);
    setStage5NoticeIsError(false);

    const endpoint = podEndpointUrl.trim() || undefined;
    const total = room.filmScenes.length;

    const summary = await runBoundedBatchRenderPipeline({
      scenes: room.filmScenes,
      maxPrepConcurrency: DEFAULT_BATCH_PREP_CONCURRENCY,
      isCancelled: () => podBatchCancelRef.current,
      prepareBeat: async (sc) => {
        let hydratedScene: FilmSceneBlockCard;
        try {
          hydratedScene = await hydrateSceneMediaForShotPack(sc);
        } catch (err) {
          throw new Error(
            `Beat ${sc.beatNumber} media hydration failed: ${
              err instanceof Error
                ? err.message
                : 'could not load disk-backed 3D media'
            }`
          );
        }

        const legacyShotPack = buildRunPodAntigravityShotPack(
          room,
          hydratedScene
        );
        const normalized = normalizeShotPackToV3(legacyShotPack);
        if (!normalized.valid || !normalized.shotPack) {
          throw new Error(
            `Beat ${sc.beatNumber} shot pack validation failed: ${normalized.violations
              .map((v) => `${v.field}: ${v.message}`)
              .join('; ')}`
          );
        }

        const frameDataUrl =
          hydratedScene.start3DSnapUrl ||
          hydratedScene.start3DSnapUrl9x16 ||
          undefined;
        const controlVideoDataUrl =
          hydratedScene.controlVideoDataUrl ||
          hydratedScene.controlVideoDataUrl9x16 ||
          undefined;
        const controlVideoFilename =
          hydratedScene.controlVideoFilename ||
          normalized.shotPack.vace3DAnchors.control_video_filename ||
          undefined;

        let uploadedImageName: string | undefined;
        let uploadedControlVideoName: string | undefined;

        if (frameDataUrl || controlVideoDataUrl) {
          const prepRes = await fetch('/api/cloud-gpu/prepare-media', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              endpointUrl: endpoint,
              ...(frameDataUrl ? { frameDataUrl } : {}),
              ...(controlVideoDataUrl ? { controlVideoDataUrl } : {}),
              ...(controlVideoFilename ? { controlVideoFilename } : {}),
            }),
          });
          const prepData = (await prepRes.json().catch(() => ({}))) as {
            uploadedImageName?: string;
            uploadedControlVideoName?: string;
            error?: string;
          };
          if (!prepRes.ok) {
            throw new Error(
              prepData.error ||
                `48 GB Pod (:8188) media upload failed for Beat ${sc.beatNumber} (HTTP ${prepRes.status}).`
            );
          }
          uploadedImageName = prepData.uploadedImageName;
          uploadedControlVideoName = prepData.uploadedControlVideoName;
        }

        return {
          shotPack: normalized.shotPack,
          frameDataUrl,
          controlVideoDataUrl,
          uploadedImageName,
          uploadedControlVideoName,
        };
      },
      onBeforeSubmit: (sc, idx) => {
        setPodBatchProgress(
          `Submitting clip ${idx + 1}/${total} (Beat ${sc.beatNumber}: ${sc.title}) to 48 GB Pod (:8188)...`
        );
      },
      submitBeat: async (sc, _idx, prepared) => {
        setPodSubmittingBeat(sc.beatNumber);
        try {
          const lightweightShotPack = stripPreUploadedMediaFromShotPack(
            prepared.shotPack,
            {
              uploadedImageName: prepared.uploadedImageName,
              uploadedControlVideoName: prepared.uploadedControlVideoName,
            }
          );
          const res = await fetch('/api/cloud-gpu/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              endpointUrl: endpoint,
              pipelineId: prepared.shotPack.pipelineId,
              shotPack: lightweightShotPack,
              ...(prepared.uploadedImageName
                ? { uploadedImageName: prepared.uploadedImageName }
                : prepared.frameDataUrl
                  ? { frameDataUrl: prepared.frameDataUrl }
                  : {}),
              ...(prepared.uploadedControlVideoName
                ? {
                    uploadedControlVideoName:
                      prepared.uploadedControlVideoName,
                  }
                : prepared.controlVideoDataUrl
                  ? { controlVideoDataUrl: prepared.controlVideoDataUrl }
                  : {}),
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            promptId?: string;
            segmentCount?: number;
            normalizedOrigin?: string;
            error?: string;
          };
          if (!res.ok || !data.promptId) {
            const errMsg =
              data.error ||
              `48 GB Pod (:8188) submit failed for Beat ${sc.beatNumber} (HTTP ${res.status}).`;
            setStage5NoticeIsError(true);
            setStage5Notice(errMsg);
            return { ok: false, message: errMsg };
          }
          const comfyJobId = `comfy:${data.promptId}`;
          onUpdateFilmScene(sc.beatNumber, {
            criticStatus: 'queued_runpod',
            runpodJobId: comfyJobId,
          });
          const okMsg = `Beat ${sc.beatNumber} queued on 48 GB ComfyUI Pod (${comfyJobId}${data.segmentCount && data.segmentCount > 1 ? ` · ${data.segmentCount} segments` : ''}).`;
          setStage5NoticeIsError(false);
          setStage5Notice(okMsg);
          return { ok: true, message: okMsg };
        } catch (err) {
          const errMsg = `48 GB Pod (:8188) submit error on Beat ${sc.beatNumber}: ${
            err instanceof Error ? err.message : 'network error'
          }`;
          setStage5NoticeIsError(true);
          setStage5Notice(errMsg);
          return { ok: false, message: errMsg };
        } finally {
          setPodSubmittingBeat((prev) =>
            prev === sc.beatNumber ? null : prev
          );
        }
      },
      onBeatResult: (_sc, beatResult) => {
        if (!beatResult.ok) {
          setStage5NoticeIsError(true);
          setStage5Notice(beatResult.message);
        }
      },
    });

    if (summary.cancelled || podBatchCancelRef.current) {
      setPodBatchProgress(
        `Batch cancelled after ${summary.queuedCount}/${total} clips queued (${summary.failedCount} failed).`
      );
    } else {
      const doneSummary = `48 GB Pod (:8188) batch finished: ${summary.queuedCount}/${total} clips queued${summary.failedCount > 0 ? `, ${summary.failedCount} failed` : ''}.`;
      setPodBatchProgress(doneSummary);
      setStage5NoticeIsError(
        summary.failedCount > 0 && summary.queuedCount === 0
      );
      setStage5Notice(doneSummary);
    }
    setPodBatchBusy(false);
  };

  const handleCreateTurnaroundSuite = (params: {
    name: string;
    kind: VaultEntitySheet['kind'];
    description: string;
    reasonWhy: string;
    imageUrl: string;
  }) => {
    if (!params.name.trim()) {
      setStage2StatusMsg(
        'Enter a Character, Place, or Prop name before generating a Multi-Angle Turnaround Suite.'
      );
      return;
    }
    const suite = generateMultiAngleVaultSuite('film', {
      ...params,
      lockedStyleTitle: lockedStylePack?.title ?? 'Mythic Oil & Chiaroscuro',
    });
    if (onAddVaultSuite) {
      onAddVaultSuite(suite);
    } else {
      suite.forEach((s) =>
        onAddVaultEntity({
          kind: s.kind,
          name: s.name,
          angleLabel: s.angleLabel,
          description: s.description,
          reasonWhy: s.reasonWhy,
          imageUrl: s.imageUrl,
          pinnedToWorldBible: s.pinnedToWorldBible,
          sourceLabel: s.sourceLabel,
        })
      );
    }
    setStage2StatusMsg(
      `Generated 3-angle turnaround suite (${suite
        .map((s) => s.angleLabel)
        .join(', ')}) for "${params.name.trim()}" in ${
        lockedStylePack?.title ?? 'Mythic Oil & Chiaroscuro'
      }.`
    );
  };

  const handleRestoreAllWorldBibleSheets = () => {
    const seedVault =
      createInitialNorthBarnMultiStudioState().studios.film.vaultEntities;
    const existingNames = new Set(
      room.vaultEntities.map((v) => `${v.name.toLowerCase()}::${v.angleLabel.toLowerCase()}`)
    );
    const missing = seedVault.filter(
      (sv) =>
        !existingNames.has(
          `${sv.name.toLowerCase()}::${sv.angleLabel.toLowerCase()}`
        )
    );
    if (missing.length === 0) {
      setStage2StatusMsg(
        `All ${room.vaultEntities.length} Where Starlight Falls World Bible reference sheets are already present and locked.`
      );
      return;
    }
    if (onAddVaultSuite) {
      onAddVaultSuite(missing);
    }
    setStage2StatusMsg(
      `Restored ${missing.length} missing Where Starlight Falls World Bible reference sheets.`
    );
  };

  const filteredVaultEntities = room.vaultEntities.filter((ent) => {
    if (vaultCategoryFilter !== 'all' && ent.kind !== vaultCategoryFilter) {
      return false;
    }
    if (!vaultSearch.trim()) return true;
    const q = vaultSearch.toLowerCase();
    return (
      ent.name.toLowerCase().includes(q) ||
      ent.angleLabel.toLowerCase().includes(q) ||
      ent.description.toLowerCase().includes(q)
    );
  });

  return (
    <StudioPageShell
      studioName="Music & Video Studio"
      projectTitle={room.projectTitle}
      activeStage={room.activeStage}
      totalStages={7}
      stageTitle={stageDef.fullTitle}
    >
      {/* Guided Coach Banner (toggled via Topbar Guide: ON/OFF) */}
      {room.guideVisible && (
        <section
          id="guided-coach-card"
          aria-label="Plain-English Stage Guide"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-[11px] font-mono font-medium text-[var(--color-ink-primary)] tabular-nums">
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] shrink-0"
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
              onClick={() => onOpenSnapTab('jarvis')}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-container)]/60 text-xs font-semibold text-[var(--color-accent-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              4-Agent Producer Crew
            </button>
            <button
              type="button"
              onClick={() => setPopOutReaderOpen(true)}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-medium text-[var(--color-ink-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              Pop-Out Blueprint
            </button>
          </div>
        </section>
      )}

      {/* =====================================================================
          STAGE 1 — WORLD, 12-BEAT STORY, SONG & 6 ART STYLE PACKS
         ===================================================================== */}
      {room.activeStage === 1 && (
        <section
          data-stage-panel="1"
          aria-label="Stage 1 — World, 12-Beat Story, Song and Art Style"
          className="space-y-4"
        >
          {/* Director Mode Bar + Sub-Step Tabs (:4900 screenshot fidelity) */}
          <Tabs
            value={room.stage1SubStep ?? 'cockpit'}
            onValueChange={(next) =>
              onUpdateRoom({ stage1SubStep: next as Stage1SubStepId })
            }
          >
          <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <ToggleButton
                  pressed={room.directorMode === 'co_direct'}
                  onClick={() => onSelectDirectorMode('co_direct')}
                  className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] ${
                    room.directorMode === 'co_direct'
                      ? 'bg-[var(--color-surface-high)] border-[var(--color-accent-container)] text-[var(--color-accent-primary)]'
                      : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                  }`}
                >
                  Co-Direct Step-by-Step
                </ToggleButton>
                <ToggleButton
                  pressed={room.directorMode === 'one_shot'}
                  onClick={() => onSelectDirectorMode('one_shot')}
                  className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] ${
                    room.directorMode === 'one_shot'
                      ? 'bg-[var(--color-surface-high)] border-[var(--color-accent-container)] text-[var(--color-accent-primary)]'
                      : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                  }`}
                >
                  One-Shot Auto-Direct
                </ToggleButton>
                <button
                  type="button"
                  onClick={() => {
                    onOpenSnapTab('jarvis');
                    onAskJarvisQuickPrompt(
                      'Review our 12-Beat Where Starlight Falls arc and tighten Beat 1 Mirror Pond and Beat 9 White Tree Reunion while keeping Silent Acting ON.'
                    );
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] hover:opacity-90 text-xs font-semibold transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Plan &amp; Set Stage With Jarvis
                </button>
                {onOpenCharacterForge && (
                  <button
                    type="button"
                    onClick={onOpenCharacterForge}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-accent-amber-bg)] border border-[#F59E0B]/60 hover:bg-[var(--color-accent-amber-bg)] text-xs font-bold text-[var(--color-accent-amber-ink)] studio-focus-ring"
                  >
                    Forge Hero .GLB
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onSelectProjectPreset && (
                  <select
                    aria-label="Projects inside Music and Video Studio"
                    value={room.activeProjectId}
                    onChange={(e) =>
                      handleSelectProjectPresetWithFlush(e.target.value)
                    }
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs font-semibold text-[var(--color-ink-primary)] studio-focus-ring"
                  >
                    {STUDIO_PROJECTS_CATALOG.film.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.projectTitle}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={handleAutoFinishWithFlush}
                  className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Auto-Finish Full Video (Stages 1→7)
                </button>
              </div>
            </div>

            {/* Stage 1 Sub-Step Tabs matching :4900 screenshot */}
            <TabList
              aria-label="Stage 1 Sub-Steps"
              className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-[var(--border-hairline)]"
            >
              {(
                [
                  { id: 'cockpit', label: 'Cinema Cockpit (All-in-One)' },
                  { id: 'world_story', label: '1. World & 12-Beat Story' },
                  { id: 'song_beats', label: '2. Song & 4-Stems' },
                  { id: 'art_style', label: '3. Art Style Look (6 Packs)' },
                ] as Array<{ id: Stage1SubStepId; label: string }>
              ).map((tab) => {
                const active = (room.stage1SubStep ?? 'cockpit') === tab.id;
                return (
                  <Tab
                    key={tab.id}
                    value={tab.id}
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-bold border transition-colors studio-focus-ring ${
                      active
                        ? 'bg-[var(--color-surface-container)] border-[#F59E0B] text-[var(--color-accent-amber-ink)]'
                        : 'bg-[var(--color-surface-canvas)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                    }`}
                  >
                    {tab.label}
                  </Tab>
                );
              })}
            </TabList>
          </div>

          {/* SUB-STEP 3 DEDICATED VIEW: 6 CURATED ART STYLE PACKS + CREATE YOUR OWN ART STYLE */}
          <TabPanel
            value="art_style"
            className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-5"
          >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-[var(--color-ink-primary)]">
                    Step 3 — Lock One Art Style Look
                  </h2>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Lock one visual style card so every character turnaround,
                    Mirror Pond setting, and rendered camera shot shares the
                    exact same brushwork and lighting — or generate your own
                    custom style below.
                  </p>
                </div>
                <span className="px-3 py-1 rounded-lg bg-[var(--color-accent-amber-bg)] border border-[#F59E0B]/60 text-xs font-bold text-[var(--color-accent-amber-ink)]">
                  Locked: {lockedStylePack?.title}
                </span>
              </div>

              {/* Zero-API ComfyUI Automatic Style Switch (Local 48 GB Replacement for Paid Nano Banana Pro) */}
              <div
                data-testid="zero-api-auto-style-switch"
                className="rounded-2xl bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong className="text-sm font-bold text-[var(--color-accent-sky-ink)]">
                      Zero-API ComfyUI Automatic Style Switch (48 GB RunPod)
                    </strong>
                    <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                      Replaces paid Nano Banana Pro API calls: locking any Art Style Pack automatically compiles a local 48 GB ComfyUI style-transfer &amp; multi-reference edit graph.
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-2 min-h-[44px] px-2.5 py-2 text-xs font-bold text-[var(--color-ink-primary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoStyleSwitchEnabled}
                      onChange={(e) =>
                        setAutoStyleSwitchEnabled(e.target.checked)
                      }
                    />
                    <span>
                      Auto-Switch ON ({zeroApiStyleEngine === 'qwen_image_edit_style_48gb' ? 'Qwen-Edit 2511 · 20B' : 'FLUX.1 Kontext Dev'})
                    </span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    aria-label="Zero-API ComfyUI Automatic Style Engine"
                    value={zeroApiStyleEngine}
                    onChange={(e) =>
                      setZeroApiStyleEngine(
                        e.target.value as ZeroApiStyleEngineId
                      )
                    }
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    <option value="qwen_image_edit_style_48gb">
                      Qwen-Image-Edit 2511 (20B BF16 · Multi-Reference Identity + Typography Lock)
                    </option>
                    <option value="flux_kontext_style_48gb">
                      FLUX.1 Kontext Dev (12B BF16 · Fast Local Lighting &amp; Brushwork Restyle)
                    </option>
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      const activePack = lockedStylePack ?? room.stylePacks[0];
                      if (!activePack) return;
                      const bundle = buildAutoStyleSwitchWorkflow({
                        engineId: zeroApiStyleEngine,
                        styleTitle: activePack.title,
                        styleLockPrompt: activePack.mediumPrompt,
                        subjectDescription: room.projectTitle,
                        sourceImageName: 'tea_ride_3d_stage_beat01.png',
                        referenceImageNames: [
                          'elven_queen_turnaround_front.png',
                          'mirror_pond_world_bible.png',
                        ],
                      });
                      downloadJsonFile(
                        `comfyui_zero_api_${bundle.pipelineId}_${activePack.id}.json`,
                        bundle.promptGraph
                      );
                      setAutoStyleReceipt(
                        `Compiled & downloaded zero-API ComfyUI 48 GB workflow (${Object.keys(bundle.promptGraph).length} nodes · ${
                          zeroApiStyleEngine === 'qwen_image_edit_style_48gb'
                            ? 'Qwen-Image-Edit 2511 20B'
                            : 'FLUX.1 Kontext Dev'
                        }) locked to "${activePack.title}".`
                      );
                    }}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#38BDF8] hover:bg-[#7DD3FC] text-[#09090B] text-xs font-extrabold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    Download Zero-API ComfyUI Style Graph (.JSON)
                  </button>
                </div>

                <StatusRegion variant="status" collapseWhenEmpty>
                  {autoStyleReceipt && (
                    <p className="text-xs text-[var(--color-accent-sky-ink)] font-medium">
                      {autoStyleReceipt}
                    </p>
                  )}
                </StatusRegion>
              </div>

              {/* Create Your Own Art Style Box */}
              <div className="rounded-2xl bg-[var(--color-surface-container)] border border-[#F59E0B]/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm font-bold text-[var(--color-accent-amber-ink)]">
                    Create Your Own Art Style
                  </strong>
                  <span className="text-xs text-[var(--color-text-muted)]">
                    Not limited to the built-in presets
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-4 space-y-1">
                    <label
                      htmlFor="custom-style-name-full"
                      className="text-xs font-semibold text-[var(--color-ink-primary)]"
                    >
                      Style Name (Optional — Jarvis Can Name It)
                    </label>
                    <input
                      id="custom-style-name-full"
                      type="text"
                      value={customStyleName}
                      onChange={(e) => setCustomStyleName(e.target.value)}
                      placeholder="e.g. Northern Woodcut & Starlight Ink"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    />
                  </div>
                  <div className="md:col-span-8 space-y-1">
                    <label
                      htmlFor="custom-style-prompt-full"
                      className="text-xs font-semibold text-[var(--color-ink-primary)]"
                    >
                      Describe Medium, Brushwork, Lighting &amp; Texture
                    </label>
                    <input
                      id="custom-style-prompt-full"
                      type="text"
                      value={customStylePrompt}
                      onChange={(e) => setCustomStylePrompt(e.target.value)}
                      placeholder="e.g. Hand-carved woodcut prints washed with indigo starlight and warm birch-amber oil glazes (<= 80% Ruskin)"
                      className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const result = buildCustomStyleDraftUpdate({
                        existingStylePacks: room.stylePacks,
                        name: customStyleName,
                        prompt: customStylePrompt,
                      });
                      if (!result.ok || !result.nextStylePacks) {
                        setCustomStyleSampleMsg(result.message);
                        return;
                      }
                      onUpdateRoom({
                        stylePacks: result.nextStylePacks,
                      });
                      setCustomStyleName('');
                      setCustomStylePrompt('');
                      setCustomStyleSampleMsg(result.message);
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--color-accent-amber-bg)] border border-[#F59E0B] text-[var(--color-accent-amber-ink)] text-xs font-extrabold hover:bg-[#F59E0B]/30 studio-focus-ring"
                  >
                    Save Style Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!customStylePrompt.trim() && !customStyleName.trim()) {
                        setCustomStyleSampleMsg(
                          'Enter a style name or medium description to lock a custom Art Style Pack.'
                        );
                        return;
                      }
                      const id = `style_custom_${Date.now()}`;
                      const title =
                        customStyleName.trim() || 'Custom North Barn Look';
                      const nextPack: ArtStylePackCard = {
                        id,
                        title,
                        subtitle:
                          customStylePrompt.trim() ||
                          'Custom Director Look-Dev Pack',
                        categoryBadge: 'Custom Look',
                        sourceBadge: 'Director Preset',
                        curatedBadge: 'North Barn Custom Look',
                        mediumPrompt:
                          customStylePrompt.trim() || title,
                        previewUrl: '',
                        isCustom: true,
                      };
                      onUpdateRoom({
                        stylePacks: [...room.stylePacks, nextPack],
                        lockedStyleId: id,
                      });
                      setCustomStyleName('');
                      setCustomStylePrompt('');
                      setCustomStyleSampleMsg(
                        `Locked custom Art Style Pack "${title}" across all ${room.filmScenes.length} scenes (no preview image rendered yet).`
                      );
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    Generate &amp; Lock Style
                  </button>
                </div>

                <StatusRegion variant="status" collapseWhenEmpty>
                  {customStyleSampleMsg && (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {customStyleSampleMsg}
                    </p>
                  )}
                </StatusRegion>
              </div>

              {/* 3x2 Grid of 6 Curated Art Style Packs (:4900 screenshot match) */}
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {room.stylePacks.map((pack) => {
                  const isLocked = room.lockedStyleId === pack.id;
                  return (
                    <article
                      key={pack.id}
                      className={`rounded-2xl p-3.5 border-2 flex flex-col justify-between gap-3 transition-colors motion-reduce:transition-none ${
                        isLocked
                          ? 'bg-[var(--color-accent-amber-bg)] border-[#F59E0B]'
                          : 'bg-[var(--color-surface-canvas)] border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60'
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="relative aspect-video rounded-xl overflow-hidden border border-[var(--border-hairline)] bg-[var(--color-surface-lowest)]">
                          {pack.previewUrl ? (
                            <img
                              src={pack.previewUrl}
                              alt={pack.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div
                              data-testid={`custom-style-empty-preview-${pack.id}`}
                              className="w-full h-full flex flex-col items-center justify-center gap-1 px-4 pb-12 text-center bg-[var(--color-surface-lowest)]"
                            >
                              <span className="text-xs font-semibold text-[var(--color-ink-primary)]">
                                No preview image rendered yet
                              </span>
                              <span className="text-[11px] text-[var(--color-text-muted)]">
                                Custom prompt saved locally · awaiting look-dev render
                              </span>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => setSampleModalStyle(pack)}
                            className="absolute bottom-2 right-2 min-h-[44px] px-3 rounded-lg bg-[#09090B]/90 border border-[#252530] text-[11px] font-bold text-[#F4F4F5] hover:border-[#38BDF8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                          >
                            View Sample
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {pack.categoryBadge && (
                            <span className="px-2 py-0.5 rounded-md bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/60 text-[10px] font-bold text-[var(--color-accent-sky-ink)]">
                              {pack.categoryBadge}
                            </span>
                          )}
                          {pack.sourceBadge && (
                            <span className="px-2 py-0.5 rounded-md bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-[10px] font-semibold text-[var(--color-text-muted)]">
                              {pack.sourceBadge}
                            </span>
                          )}
                          {pack.curatedBadge && (
                            <span className="px-2 py-0.5 rounded-md bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-[10px] font-semibold text-[var(--color-text-muted)]">
                              {pack.curatedBadge}
                            </span>
                          )}
                        </div>

                        <div className="space-y-1">
                          <h3 className="text-sm font-bold text-[var(--color-ink-primary)]">
                            {pack.title}
                          </h3>
                          <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                            {pack.mediumPrompt}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          onUpdateRoom({ lockedStyleId: pack.id });
                          if (autoStyleSwitchEnabled) {
                            const bundle = buildAutoStyleSwitchWorkflow({
                              engineId: zeroApiStyleEngine,
                              styleTitle: pack.title,
                              styleLockPrompt: pack.mediumPrompt,
                              subjectDescription: room.projectTitle,
                            });
                            setAutoStyleReceipt(
                              `Auto-Style Switch armed "${pack.title}" on ${
                                zeroApiStyleEngine === 'qwen_image_edit_style_48gb'
                                  ? 'Qwen-Image-Edit 2511 (20B BF16)'
                                  : 'FLUX.1 Kontext Dev (BF16)'
                              } (${Object.keys(bundle.promptGraph).length} ComfyUI nodes · $0 API calls).`
                            );
                          }
                        }}
                        className={`w-full min-h-[44px] rounded-xl text-xs font-extrabold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] ${
                          isLocked
                            ? 'bg-[#F59E0B] text-[#09090B]'
                            : 'bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-[var(--color-ink-primary)] hover:border-[#F59E0B]'
                        }`}
                      >
                        {isLocked
                          ? '✓ Locked Art Style Pack'
                          : 'Lock Art Style Pack'}
                      </button>
                    </article>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => onUpdateRoom({ stage1SubStep: 'cockpit' })}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-xs font-bold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  ← Back to Cinema Cockpit
                </button>
                <button
                  type="button"
                  onClick={handleApproveCurrentStageWithFlush}
                  className="min-h-[44px] px-5 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Approve Stage 1 &amp; Continue →
                </button>
              </div>
          </TabPanel>

          {/* ALL-IN-ONE CINEMA COCKPIT + 12-BEAT STORY REEL + SONG WAVEFORM */}
          <TabPanel
            value={['cockpit', 'world_story', 'song_beats']}
            className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start"
          >
              {/* LEFT COLUMN (3 cols): Active Music Video + Story & Mood + Jarvis Visual Story Ideas */}
              <div className="xl:col-span-3 space-y-3.5">
                <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {(() => {
                      const projectThumbUrl =
                        room.filmScenes.find((s) => Boolean(s.start3DSnapUrl))
                          ?.start3DSnapUrl || '';
                      return projectThumbUrl ? (
                        <img
                          src={projectThumbUrl}
                          alt="Active music video thumbnail"
                          referrerPolicy="no-referrer"
                          className="h-10 w-10 rounded-lg object-cover border border-[var(--border-hairline)] shrink-0"
                        />
                      ) : (
                        <div
                          role="img"
                          data-testid="stage1-project-thumbnail-placeholder"
                          aria-label="Pending project thumbnail"
                          className="h-10 w-10 rounded-lg border border-dashed border-[var(--border-hairline)] bg-[var(--color-surface-lowest)] flex items-center justify-center text-[10px] font-mono font-bold text-[var(--color-text-muted)] shrink-0"
                          title="No 3D capture or rendered frame yet"
                        >
                          3D
                        </div>
                      );
                    })()}
                    <div className="min-w-0">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                        ACTIVE MUSIC VIDEO
                      </span>
                      <strong className="block text-xs font-bold text-[var(--color-ink-primary)] truncate">
                        {room.projectTitle}
                      </strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateRoom({
                        teaMix: {
                          ...room.teaMix,
                          silentActingLocked: !room.teaMix.silentActingLocked,
                        },
                      })
                    }
                    className={`min-h-[44px] px-2.5 rounded-lg border text-[10px] font-extrabold shrink-0 studio-focus-ring ${
                      room.teaMix.silentActingLocked
                        ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-healthy)]/60 text-[var(--color-status-ok-ink)]'
                        : 'bg-[var(--color-surface-container)] border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                    }`}
                    title="Silent Acting ON enforces closed-lip eye acting (allow_singing: 0)"
                  >
                    {room.teaMix.silentActingLocked
                      ? 'Silent Acting: ON'
                      : 'Silent Acting: OFF'}
                  </button>
                </div>

                {/* Story & Mood Live Look-Dev Editor */}
                <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="film-story-mood-box"
                      className="text-xs font-bold text-[var(--color-ink-primary)]"
                    >
                      {room.filmScenes.length}-Beat World &amp; Story Blueprint
                    </label>
                    <span className="px-2 py-0.5 rounded bg-[var(--color-accent-amber-bg)] border border-[#F59E0B]/50 text-[10px] font-bold text-[var(--color-accent-amber-ink)] tabular-nums">
                      4 Acts · {formatTimecode(displayDurationSec)}
                    </span>
                  </div>

                  <BufferedStoryTextarea
                    id="film-story-mood-box"
                    rows={6}
                    value={room.storyOrConceptText}
                    onCommit={commitStoryOrConceptText}
                    className="w-full rounded-lg bg-[var(--color-surface-canvas)] border border-border-control focus:border-[var(--color-accent-sky)] p-3 text-xs text-[var(--color-ink-primary)] leading-relaxed resize-y"
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenSnapTab('jarvis');
                        onAskJarvisQuickPrompt(
                          'Tighten our Where Starlight Falls 12-beat arc keeping Silent Acting ON, dry mossy Mirror Pond bank (zero torches), and two separate foes on Storm Ridge.'
                        );
                      }}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--color-accent-amber-bg)] border border-[#F59E0B] text-[var(--color-accent-amber-ink)] text-xs font-bold hover:bg-[#F59E0B]/30 studio-focus-ring"
                    >
                      Ask Jarvis
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenSnapTab('references')}
                      className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 text-xs font-semibold text-[var(--color-accent-sky-ink)] studio-focus-ring"
                    >
                      Ref Sheets
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        flushAllBufferedStudioInputs();
                        setPopOutReaderOpen(true);
                      }}
                      className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] studio-focus-ring"
                    >
                      Full {room.filmScenes.length}-Beat Script
                    </button>
                  </div>
                </div>

                {/* Jarvis Visual Story Ideas */}
                <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold text-[var(--color-ink-primary)]">
                      Key Anchor Moments
                    </h2>
                    <span className="text-[11px] text-[var(--color-text-muted)]">
                      Click to preview
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {FILM_VISUAL_STORY_IDEAS.map((idea) => {
                      const isPreviewed = room.activeSceneKey === idea.sceneKey;
                      return (
                        <div
                          key={idea.id}
                          className={`rounded-xl p-2.5 border transition-colors ${
                            isPreviewed
                              ? 'bg-[var(--color-surface-container)] border-[#F59E0B]'
                              : 'bg-[var(--color-surface-canvas)] border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleJumpPlayhead(
                                  idea.beatJumpSec,
                                  idea.sceneKey
                                )
                              }
                              aria-label={`Preview ${idea.title}`}
                              className="min-h-[44px] min-w-[44px] shrink-0 rounded-lg overflow-hidden border border-[var(--border-hairline)] studio-focus-ring"
                            >
                              <img
                                src={idea.previewUrl}
                                alt={idea.title}
                                referrerPolicy="no-referrer"
                                className="h-14 w-20 object-cover"
                              />
                            </button>

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] font-extrabold text-[var(--color-accent-amber-ink)] tracking-wide tabular-nums">
                                  {idea.timecode} · {idea.sectionTag}
                                </span>
                                <CompactPillButton
                                  onClick={() => handleApplyVisualIdea(idea)}
                                  srContext={`for ${idea.title}`}
                                  className="rounded bg-[var(--color-surface-container)] hover:bg-[#F59E0B] text-[var(--color-accent-amber-ink)] hover:text-[#09090B] border border-[#F59E0B]/50 text-[10px] font-bold transition-colors"
                                >
                                  Apply
                                </CompactPillButton>
                              </div>
                              <strong className="block text-xs font-bold text-[var(--color-ink-primary)]">
                                {idea.title}
                              </strong>
                              <p className="text-[11px] text-[var(--color-text-muted)] leading-snug">
                                {idea.summary}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* CENTER HERO COLUMN (6 cols): 16:9 Cinema Monitor + Google Flow Combiner + 12-Beat Reel + Song Waveform */}
              <div className="xl:col-span-6 space-y-3.5">
                <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] overflow-hidden">
                  <div
                    data-theme="dark"
                    className="relative aspect-video bg-[#09090B] overflow-hidden"
                  >
                    <VaultImage
                      src={monitorPreviewUrl}
                      alt={currentBeatFromPlayhead?.title ?? activeScene.title}
                      className="w-full h-full object-cover"
                      placeholderClassName="w-full h-full"
                    />

                    {showDraftWipeOverlay && (
                      <div
                        style={{ width: `${room.draftWipePercent}%` }}
                        className="absolute inset-y-0 left-0 overflow-hidden border-r-2 border-[#38BDF8] bg-[#09090B]/88 flex items-center justify-center"
                      >
                        <div className="text-center px-3 space-y-1">
                          <span className="text-[11px] font-mono text-[#38BDF8] uppercase">
                            Tea-Ride 3D Spatial Depth Guide
                          </span>
                          <p className="text-[11px] text-[#A1A1AA]">
                            Dry Mossy Bank · Ruskin &le; 84% · VACE{' '}
                            {currentBeatFromPlayhead?.vaceStrength ?? 0.72}
                          </p>
                        </div>
                      </div>
                    )}

                    {room.aspectMask === '2.39:1' && (
                      <>
                        <div className="absolute inset-x-0 top-0 h-[11%] bg-[#09090B]/95 border-b border-[#252530]/60 pointer-events-none" />
                        <div className="absolute inset-x-0 bottom-0 h-[11%] bg-[#09090B]/95 border-t border-[#252530]/60 pointer-events-none" />
                      </>
                    )}

                    {/* Top HUD Overlay */}
                    <div className="absolute top-3 inset-x-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="px-3 py-1.5 rounded-lg bg-[#09090B]/85 backdrop-blur-md border border-[#252530] flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-[#F59E0B]" />
                        <span className="text-xs font-semibold text-[#F4F4F5]">
                          Beat {currentBeatFromPlayhead?.beatNumber ?? 1}/
                          {room.filmScenes.length} ·{' '}
                          {lockedStylePack?.title ?? 'Mythic Oil & Chiaroscuro'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-pressed={showDraftWipeOverlay}
                          onClick={() => setShowDraftWipeOverlay((v) => !v)}
                          className={`min-h-[44px] px-2.5 rounded-lg text-xs font-semibold border backdrop-blur-md studio-focus-ring ${
                            showDraftWipeOverlay
                              ? 'bg-[#38BDF8]/25 border-[#38BDF8] text-[#E0F2FE]'
                              : 'bg-[#09090B]/80 border-[#252530] text-[#A1A1AA] hover:text-[#F4F4F5]'
                          }`}
                        >
                          50/50 3D Wipe
                        </button>
                        <div
                          role="group"
                          aria-label="Monitor aspect ratio"
                          className="p-0.5 rounded-lg bg-[#09090B]/85 backdrop-blur-md border border-[#252530] flex items-center gap-0.5"
                        >
                          <ToggleButton
                            pressed={room.aspectMask === '16:9'}
                            onClick={() => onUpdateRoom({ aspectMask: '16:9' })}
                            className={`min-h-[44px] px-2.5 rounded-md text-xs font-bold studio-focus-ring ${
                              room.aspectMask === '16:9'
                                ? 'bg-[#F59E0B]/25 border-2 border-[#F59E0B] text-[#FEF3C7] underline underline-offset-2'
                                : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                            }`}
                          >
                            {room.aspectMask === '16:9' && (
                              <span aria-hidden="true">✓ </span>
                            )}
                            16:9 Full
                          </ToggleButton>
                          <ToggleButton
                            pressed={room.aspectMask === '2.39:1'}
                            onClick={() =>
                              onUpdateRoom({ aspectMask: '2.39:1' })
                            }
                            className={`min-h-[44px] px-2.5 rounded-md text-xs font-bold studio-focus-ring ${
                              room.aspectMask === '2.39:1'
                                ? 'bg-[#F59E0B]/25 border-2 border-[#F59E0B] text-[#FEF3C7] underline underline-offset-2'
                                : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                            }`}
                          >
                            {room.aspectMask === '2.39:1' && (
                              <span aria-hidden="true">✓ </span>
                            )}
                            2.39:1 Scope
                          </ToggleButton>
                        </div>
                      </div>
                    </div>

                    {/* Bottom Scrim + Current Beat Title */}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/85 to-transparent pt-12 pb-3.5 px-4 flex flex-wrap items-end justify-between gap-3">
                      <div className="max-w-md space-y-0.5">
                        <span className="block text-[10px] font-extrabold tracking-wider text-[#F59E0B] uppercase tabular-nums">
                          {currentBeatFromPlayhead
                            ? `${currentBeatFromPlayhead.actLabel} · ${formatTimecode(
                                currentBeatFromPlayhead.startSec
                              )}–${formatTimecode(currentBeatFromPlayhead.endSec)}`
                            : activeScene.tag}
                        </span>
                        <h2 className="text-lg font-bold text-[#F4F4F5]">
                          {currentBeatFromPlayhead?.title ?? activeScene.title}
                        </h2>
                        <p className="text-xs text-[#A1A1AA] line-clamp-2">
                          {currentBeatFromPlayhead?.continuityLock ??
                            activeScene.caption}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={onOpenLive3DStage}
                        className="min-h-[44px] px-3 rounded-lg bg-[#17171F]/90 border border-[#38BDF8]/60 hover:bg-[#1E2636] text-xs font-bold text-[#E0F2FE] studio-focus-ring"
                      >
                        Open Live 3D Set →
                      </button>
                    </div>
                  </div>

                  {/* Google Flow @Ingredients + Extend / Insert / Remove / Camera Combiner Bar */}
                  <div className="px-3.5 py-2.5 bg-[var(--color-surface-low)] border-t border-[var(--border-hairline)] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {GOOGLE_FLOW_INGREDIENTS.map((ing) => (
                          <button
                            key={ing.tag}
                            type="button"
                            onClick={() =>
                              onUpdateRoom({
                                storyOrConceptText: `${room.storyOrConceptText.trim()} (${ing.tag}: ${ing.insert})`,
                              })
                            }
                            className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 text-[11px] font-semibold text-[var(--color-accent-sky-ink)] studio-focus-ring"
                          >
                            {ing.tag}
                          </button>
                        ))}
                      </div>

                      {/* Google Flow SceneBuilder Action Buttons */}
                      <div className="flex items-center gap-1">
                        {(
                          [
                            {
                              label: 'Extend',
                              prompt:
                                'Extend the current beat hold by 2 bars while keeping dry mossy bank continuity.',
                            },
                            {
                              label: 'Insert',
                              prompt:
                                'Insert a silent close-up reaction cut on the vocal entry before the downbeat.',
                            },
                            {
                              label: 'Remove',
                              prompt:
                                'Audit and remove any cliché tropes, torches at Mirror Pond, or lip-sync motion.',
                            },
                            {
                              label: 'Camera',
                              prompt:
                                'Recommend the strongest 3D DoP focal length and VACE setting for this beat.',
                            },
                          ] as const
                        ).map((act) => (
                          <button
                            key={act.label}
                            type="button"
                            onClick={() => {
                              onOpenSnapTab('jarvis');
                              onAskJarvisQuickPrompt(act.prompt);
                            }}
                            className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[#F59E0B] text-[11px] font-bold text-[var(--color-text-muted)] hover:text-[var(--color-accent-amber-ink)] studio-focus-ring"
                          >
                            {act.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {showDraftWipeOverlay && (
                      <div className="flex items-center gap-2 pt-1">
                        <label
                          htmlFor="wipe-range"
                          className="text-[11px] text-[var(--color-text-muted)]"
                        >
                          50/50 3D Depth Wipe:
                        </label>
                        <input
                          id="wipe-range"
                          type="range"
                          min={5}
                          max={95}
                          value={room.draftWipePercent}
                          onChange={(e) =>
                            onUpdateRoom({
                              draftWipePercent: Number(e.target.value),
                            })
                          }
                          className="studio-slider w-36 accent-[#38BDF8]"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Chronological 12-Beat / 4-Act Story Reel Strip */}
                <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <strong className="text-xs font-bold text-[var(--color-ink-primary)]">
                      {room.filmScenes.length}-Scene Chronological Story Reel (0:00 →{' '}
                      {formatTimecode(displayDurationSec)})
                    </strong>
                    <span className="text-[11px] text-[var(--color-accent-sky-ink)] font-semibold tabular-nums">
                      Click any beat to jump playhead
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5">
                    {room.filmScenes.map((sc) => {
                      const active =
                        currentBeatFromPlayhead?.beatNumber === sc.beatNumber;
                      return (
                        <ToggleButton
                          key={sc.id}
                          current={active}
                          onClick={() =>
                            handleJumpPlayhead(sc.startSec + 1, sc.sceneKey)
                          }
                          className={`min-h-[44px] text-left p-2 rounded-xl border transition-colors studio-focus-ring ${
                            active
                              ? 'bg-[var(--color-surface-container)] border-[#F59E0B]'
                              : 'bg-[var(--color-surface-canvas)] border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60'
                          }`}
                        >
                          <span className="block text-[10px] font-extrabold text-[var(--color-accent-amber-ink)] tabular-nums">
                            B{sc.beatNumber} · {formatTimecode(sc.startSec)}–
                            {formatTimecode(sc.endSec)}
                          </span>
                          <span className="block text-[11px] font-bold text-[var(--color-ink-primary)] truncate">
                            {sc.title}
                          </span>
                        </ToggleButton>
                      );
                    })}
                  </div>
                </div>

                {/* Song Beat Waveform & Section Jump Card */}
                <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={!audioCanPlay}
                        aria-label={
                          audioSnap.isPlaying
                            ? 'Pause song playback'
                            : audioCanPlay
                              ? 'Play song playback'
                              : 'No audio loaded'
                        }
                        onClick={() => void handleToggleSongPlay()}
                        className="h-11 w-11 min-h-[44px] min-w-[44px] rounded-full bg-[#F59E0B] hover:bg-[#FBBF24] disabled:bg-[var(--color-surface-high)] disabled:text-[var(--color-text-muted)] disabled:cursor-not-allowed text-[#09090B] font-extrabold text-sm flex items-center justify-center shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                      >
                        {audioSnap.isPlaying ? '❚❚' : '▶'}
                      </button>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-sm font-bold text-[var(--color-ink-primary)]">
                            {room.songLabel}
                          </strong>
                          {audioSnap.status === 'ready_stems' && (
                            <span
                              data-testid="audio-status-badge"
                              className="px-2 py-0.5 rounded-md bg-[var(--color-status-ok-bg)] border border-[var(--color-status-healthy)]/60 text-[11px] font-bold text-[var(--color-status-ok-ink)]"
                            >
                              4 Lossless Stems Ready
                            </span>
                          )}
                          {audioSnap.status === 'ready_master' && (
                            <span
                              data-testid="audio-status-badge"
                              className="px-2 py-0.5 rounded-md bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/60 text-[11px] font-bold text-[var(--color-accent-sky-ink)]"
                            >
                              Master Track Ready (No Stems)
                            </span>
                          )}
                          {audioSnap.status === 'loading' && (
                            <span
                              data-testid="audio-status-badge"
                              className="px-2 py-0.5 rounded-md bg-[var(--color-accent-amber-bg)] border border-[#F59E0B]/50 text-[11px] font-bold text-[var(--color-accent-amber-ink)]"
                            >
                              Decoding Audio...
                            </span>
                          )}
                          {audioSnap.status === 'error' && (
                            <span
                              data-testid="audio-status-badge"
                              className="px-2 py-0.5 rounded-md bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] text-[11px] font-bold text-[var(--color-status-danger-ink)]"
                            >
                              Audio Load Error
                            </span>
                          )}
                          {(audioSnap.status === 'empty' ||
                            audioSnap.status === 'idle') && (
                            <span
                              data-testid="audio-status-badge"
                              className="px-2 py-0.5 rounded-md bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/60 text-[11px] font-bold text-[var(--color-status-danger-ink)]"
                            >
                              No Audio on Disk
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
                          {audioCanPlay
                            ? formatTimecode(displayDurationSec)
                            : '0:00'}{' '}
                          ·{' '}
                          <span className="text-[var(--color-accent-amber-ink)] font-bold">
                            {audioManifest?.stemScore?.bpm
                              ? `${audioManifest.stemScore.bpm} BPM`
                              : `${room.bpm} BPM`}
                          </span>{' '}
                          · {room.teaMix.lookAheadMs}ms Tea-Ride Look-Ahead
                          {audioSnap.activeFileLabel
                            ? ` · ${audioSnap.activeFileLabel}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <FilmPlayheadTimecodeBadge
                        displayDurationSec={displayDurationSec}
                        audioCanPlay={audioCanPlay}
                      />
                      <input
                        ref={songUploadInputRef}
                        type="file"
                        accept=".mp3,.flac,.wav,.ogg,.m4a,audio/*"
                        aria-label="Upload song audio file"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            void handleUploadSongFile(file);
                          }
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        disabled={audioUploadBusy}
                        onClick={() => songUploadInputRef.current?.click()}
                        className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--color-accent-sky)]/60 hover:border-[var(--color-accent-sky)] text-xs font-semibold text-[var(--color-accent-sky-ink)] disabled:opacity-50 studio-focus-ring"
                      >
                        {audioUploadBusy ? 'Uploading...' : 'Upload Song'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenSnapTab('tools')}
                        className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60 text-xs font-semibold text-[var(--color-ink-primary)] studio-focus-ring"
                      >
                        4-Stem Mix
                      </button>
                    </div>
                  </div>

                  <StatusRegion variant="alert" collapseWhenEmpty>
                    {(audioSnap.errorMessage || audioErrorBanner) && (
                      <div className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] px-3 py-2 text-xs text-[var(--color-status-danger-ink)]">
                        {audioErrorBanner || audioSnap.errorMessage}
                      </div>
                    )}
                  </StatusRegion>

                  {/* Clickable 64-Bar Real RMS Waveform Scrubber */}
                  <FilmWaveformScrubber
                    audioCanPlay={audioCanPlay}
                    audioIsLoading={audioIsLoading}
                    waveformBars64={audioSnap.waveformBars64}
                    displayDurationSec={displayDurationSec}
                    onPreviewPlayhead={setPlayheadSec}
                    onJumpPlayhead={handleJumpPlayhead}
                  />

                  {/* Song-Length Clip Builder Control Bar */}
                  <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        htmlFor="stage1-clip-pacing"
                        className="text-xs font-semibold text-[var(--color-text-muted)]"
                      >
                        Clip Pacing:
                      </label>
                      <select
                        id="stage1-clip-pacing"
                        value={clipPacingMode}
                        onChange={(e) =>
                          setClipPacingMode(e.target.value as SongClipPacingMode)
                        }
                        className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-canvas)] border border-border-control text-xs font-semibold text-[var(--color-ink-primary)] studio-focus-ring"
                      >
                        {(
                          Object.entries(SONG_CLIP_PACING_LABELS) as Array<
                            [SongClipPacingMode, string]
                          >
                        ).map(([modeId, label]) => (
                          <option key={modeId} value={modeId}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        data-testid="build-song-length-clips-btn"
                        onClick={handleBuildSongLengthClips}
                        className="min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                      >
                        Build Clips to Match Song Length (
                        {formatTimecode(displayDurationSec)} ·{' '}
                        {room.filmScenes.length} clips)
                      </button>
                      {isWhereStarlightFallsProject(room.activeProjectId) && (
                        <button
                          type="button"
                          onClick={handleRestore12BeatPreset}
                          className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[#F59E0B] text-xs font-semibold text-[var(--color-ink-primary)] studio-focus-ring"
                        >
                          Restore 12-Beat Preset
                        </button>
                      )}
                    </div>
                  </div>
                  <StatusRegion variant="status" collapseWhenEmpty>
                    {clipBuilderNotice && (
                      <p className="text-xs text-[var(--color-accent-sky-ink)]">
                        {clipBuilderNotice}
                      </p>
                    )}
                  </StatusRegion>
                </div>
              </div>

              {/* RIGHT COLUMN (3 cols): 6 Art Style Packs Quick Switcher + 2x2 Pinned World Bible */}
              <div className="xl:col-span-3 space-y-3.5">
                <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold text-[var(--color-ink-primary)]">
                      Art Style Packs ({room.stylePacks.length})
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateRoom({ stage1SubStep: 'art_style' })
                      }
                      className="min-h-[44px] px-2 inline-flex items-center rounded-lg text-[11px] font-bold text-[var(--color-accent-amber-ink)] hover:underline studio-focus-ring"
                    >
                      Expand All {room.stylePacks.length} →
                    </button>
                  </div>

                  <div className="space-y-2 max-h-[340px] overflow-y-auto pr-0.5">
                    {room.stylePacks.map((pack: ArtStylePackCard) => {
                      const selected = room.lockedStyleId === pack.id;
                      return (
                        <ToggleButton
                          key={pack.id}
                          pressed={selected}
                          onClick={() =>
                            onUpdateRoom({ lockedStyleId: pack.id })
                          }
                          className={`w-full text-left relative rounded-xl overflow-hidden border-2 transition-all ${
                            selected
                              ? 'border-[#F59E0B]'
                              : 'border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60'
                          }`}
                        >
                          <div className="relative h-20 w-full">
                            {pack.previewUrl ? (
                              <img
                                src={pack.previewUrl}
                                alt={pack.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div
                                data-testid={`cockpit-style-empty-preview-${pack.id}`}
                                className="w-full h-full bg-[#0D0D12] flex items-center justify-center px-3 pb-5 text-[10px] font-mono text-[#A1A1AA]"
                              >
                                No preview image yet
                              </div>
                            )}
                            <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/45 to-transparent" />
                            {selected ? (
                              <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded bg-[#F59E0B] text-[#09090B] text-[9px] font-extrabold">
                                ✓ LOCKED
                              </span>
                            ) : pack.isDraft ? (
                              <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded bg-[#09090B]/90 border border-[#3F3F46] text-[#E5E1E4] text-[9px] font-bold">
                                DRAFT
                              </span>
                            ) : null}
                            <div className="absolute bottom-1.5 inset-x-2.5">
                              <strong className="block text-xs font-bold text-[#F4F4F5] truncate">
                                {pack.title}
                              </strong>
                              <span className="block text-[10px] text-[#A1A1AA] truncate">
                                {pack.categoryBadge ?? pack.subtitle}
                              </span>
                            </div>
                          </div>
                        </ToggleButton>
                      );
                    })}
                  </div>
                </div>

                {/* 2x2 Pinned World Bible Continuity Grid */}
                <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold text-[var(--color-ink-primary)]">
                      Pinned World Bible
                    </h2>
                    <button
                      type="button"
                      onClick={() => onOpenSnapTab('references')}
                      className="min-h-[44px] px-2 inline-flex items-center rounded-lg text-[11px] font-semibold text-[var(--color-accent-sky-ink)] hover:underline tabular-nums studio-focus-ring"
                    >
                      {room.vaultEntities.length} Sheets · Vault
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {pinnedWorldBible.map((item) => {
                      const badgeLabel =
                        item.kind === 'character'
                          ? 'CAST'
                          : item.kind === 'place'
                            ? 'PLACE'
                            : 'PROP';
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() =>
                            onInspectVaultEntity
                              ? onInspectVaultEntity(item)
                              : onOpenSnapTab('references')
                          }
                          className="group relative aspect-square rounded-xl overflow-hidden border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                        >
                          <VaultImage
                            src={item.imageUrl}
                            alt={item.name}
                            compact
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform motion-reduce:transition-none motion-reduce:group-hover:scale-100 motion-reduce:scale-100"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-transparent to-transparent" />
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-[#09090B]/85 border border-[#252530] text-[9px] font-extrabold text-[#F4F4F5]">
                            {badgeLabel}
                          </span>
                          <strong className="absolute bottom-2 inset-x-2 text-[11px] font-bold text-[#F4F4F5] leading-tight line-clamp-2">
                            {item.name}
                          </strong>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
          </TabPanel>
          </Tabs>

          {/* Progressive Disclosure Drawers Below Stage 1: Story Thought Tuner + Tea Ride 4-Stem Beat Locks */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <details className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4">
              <summary className="cursor-pointer font-bold text-xs text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between studio-focus-ring">
                <span>
                  Story Thought Tuner &amp; First-Trope Cliché Guard (Keep /
                  Steer / Cut)
                </span>
                <span className="text-[11px] text-[var(--color-status-ok-ink)]">
                  {filmPlan.continuityAudit.passed
                    ? 'Continuity Verified ✓'
                    : 'Review Thoughts'}
                </span>
              </summary>
              <div className="pt-3 space-y-2.5">
                {filmPlan.thoughts.map((th: StoryThoughtItem) => (
                  <div
                    key={th.id}
                    className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-xs text-[var(--color-accent-amber-ink)]">
                        {th.label}
                      </strong>
                      <div
                        role="group"
                        aria-label={`Decision for ${th.label}`}
                        className="flex items-center gap-1"
                      >
                        {(['keep', 'steer', 'cut'] as const).map((dec) => {
                          const active = th.decision === dec;
                          return (
                            <CompactPillButton
                              key={dec}
                              pressed={active}
                              onClick={() => onUpdateThoughtDecision(th.id, dec)}
                              className={`rounded text-[10px] font-bold uppercase border ${
                                active
                                  ? dec === 'cut'
                                    ? 'bg-[var(--color-status-danger-bg)] border-2 border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)] underline underline-offset-2'
                                    : 'bg-[var(--color-status-ok-bg)] border-2 border-[var(--color-status-healthy)] text-[var(--color-status-ok-ink)] underline underline-offset-2'
                                  : 'bg-[var(--color-surface-canvas)] border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                              }`}
                            >
                              {active && <span aria-hidden="true">✓</span>}
                              {dec}
                            </CompactPillButton>
                          );
                        })}
                      </div>
                    </div>
                    <p className="text-xs text-[var(--color-text-muted)]">{th.thought}</p>
                  </div>
                ))}
              </div>
            </details>

            <details
              open={room.stage1SubStep === 'song_beats'}
              className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4"
            >
              <summary className="cursor-pointer font-bold text-xs text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between studio-focus-ring">
                <span>
                  Tea Ride 4-Stem Highway &amp; &ldquo;What Drives What&rdquo;
                  Beat Locks
                </span>
                <span className="text-[11px] text-[var(--color-accent-sky-ink)] tabular-nums">
                  {room.teaLocks.length} Active Stem Locks
                </span>
              </summary>
              <div className="pt-3 space-y-3">
                <TeaRideStemHighwayCanvas
                  activeStage={room.activeStage}
                  stage1SubStep={room.stage1SubStep}
                  roomDurationSec={room.durationSec}
                  audioStatus={audioSnap.status}
                  audioDurationSec={audioSnap.durationSec}
                  stemEnvelopes44={audioSnap.stemEnvelopes44}
                  activeGains={audioSnap.activeGains}
                />
                <div className="space-y-1.5">
                  {room.teaLocks.map((lk: TeaStemLockRule) => (
                    <div
                      key={lk.id}
                      className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <strong className="text-[var(--color-accent-amber-ink)]">
                          {lk.triggerLabel}
                        </strong>{' '}
                        <span className="text-[var(--color-text-muted)]">drives</span>{' '}
                        <strong className="text-[var(--color-accent-sky-ink)]">
                          {lk.visualAction}
                        </strong>
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {lk.detail} · {lk.scope}
                        </p>
                      </div>
                      <CompactPillButton
                        onClick={() =>
                          onUpdateRoom({
                            teaLocks: room.teaLocks.filter(
                              (x) => x.id !== lk.id
                            ),
                          })
                        }
                        srContext={`for ${lk.triggerLabel} beat lock`}
                        className="rounded bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] text-[10px] text-[var(--color-text-muted)] hover:text-[var(--color-status-danger-ink)]"
                      >
                        Remove
                      </CompactPillButton>
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 items-start">
                  <FormField
                    id="film-beat-lock-trigger"
                    label="Audio Stem Trigger"
                    required
                    error={lockTriggerValidation.error}
                    className="space-y-1"
                  >
                    {(controlProps) => (
                      <input
                        ref={lockTriggerValidation.inputRef}
                        {...controlProps}
                        type="text"
                        value={newLockTrigger}
                        onChange={(e) => {
                          setNewLockTrigger(e.target.value);
                          if (lockTriggerValidation.error) {
                            lockTriggerValidation.clearError();
                          }
                        }}
                        className="w-full min-h-[44px] px-2.5 rounded bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                      />
                    )}
                  </FormField>
                  <FormField
                    id="film-beat-lock-action"
                    label="Visual Camera or Light Action"
                    required
                    error={lockActionValidation.error}
                    className="space-y-1"
                  >
                    {(controlProps) => (
                      <input
                        ref={lockActionValidation.inputRef}
                        {...controlProps}
                        type="text"
                        value={newLockAction}
                        onChange={(e) => {
                          setNewLockAction(e.target.value);
                          if (lockActionValidation.error) {
                            lockActionValidation.clearError();
                          }
                        }}
                        className="w-full min-h-[44px] px-2.5 rounded bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                      />
                    )}
                  </FormField>
                  <button
                    type="button"
                    onClick={() => {
                      const triggerValid =
                        lockTriggerValidation.validateOnSubmit(newLockTrigger);
                      if (!triggerValid) {
                        if (!newLockAction.trim()) {
                          lockActionValidation.setError(
                            'Enter a visual camera or light action before adding a beat lock.',
                            { focus: false }
                          );
                        }
                        return;
                      }
                      if (!lockActionValidation.validateOnSubmit(newLockAction)) {
                        return;
                      }
                      const rule: TeaStemLockRule = {
                        id: `lock_${Date.now()}`,
                        triggerId: 'custom:stem',
                        triggerLabel: newLockTrigger.trim(),
                        visualAction: newLockAction.trim(),
                        detail: 'Custom Director Stem Lock',
                        scope: newLockScope,
                        strength: 'balanced',
                      };
                      onUpdateRoom({ teaLocks: [...room.teaLocks, rule] });
                      setNewLockScope('Act II Storm Ridge');
                    }}
                    className="sm:mt-5 min-h-[44px] px-3 rounded bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    + Add Beat Lock
                  </button>
                </div>
              </div>
            </details>
          </div>
        </section>
      )}

      {/* =====================================================================
          STAGE 2 — MULTI-ANGLE CAST, PLACES & PROPS REFERENCE VAULT (:4900 MATCH)
         ===================================================================== */}
      {room.activeStage === 2 && (
        <section
          data-stage-panel="2"
          aria-label="Stage 2 — Cast, Places and Props Continuity Vault"
          onPaste={(e) => {
            const items = e.clipboardData?.items;
            if (!items) return;
            for (let i = 0; i < items.length; i += 1) {
              if (items[i].type.startsWith('image/')) {
                const f = items[i].getAsFile();
                if (f) void handleStage2PasteOrFile(f);
                break;
              }
            }
          }}
          className="space-y-4"
        >
          {/* Top Action Banner matching :4900 Stage 2 */}
          <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[var(--color-ink-primary)]">
                Let Jarvis Paint Your Character Turnarounds, Areas &amp; Props
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Type a character, area, or prop name below and click Generate
                Multi-Angle Sheet Suite, ask Jarvis in chat (e.g. &ldquo;Create
                Éowyn turnaround&rdquo;), or verify all Where Starlight Falls
                cast &amp; locations at once.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRestoreAllWorldBibleSheets}
                className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Auto-Create All Characters, Areas &amp; Props
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenSnapTab('jarvis');
                  onAskJarvisQuickPrompt(
                    'Create a 3-angle turnaround suite for the Winged Silver Crown prop in Mythic Oil & Chiaroscuro.'
                  );
                }}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-xs font-bold text-[var(--color-ink-primary)] studio-focus-ring"
              >
                Co-Direct Sheets in Jarvis Chat
              </button>
              <button
                type="button"
                onClick={onOpen3DSculptor}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-container)] border border-[var(--color-accent-sky)]/60 text-xs font-bold text-[var(--color-accent-sky-ink)] studio-focus-ring"
              >
                Open 3D Sculptor →
              </button>
            </div>
          </div>

          <StatusRegion variant="status" collapseWhenEmpty>
            {stage2StatusMsg && (
              <div className="rounded-xl bg-[var(--color-status-ok-bg)] border border-[var(--color-status-healthy)]/60 px-4 py-2.5 text-xs text-[var(--color-status-ok-ink)]">
                {stage2StatusMsg}
              </div>
            )}
          </StatusRegion>

          <StatusRegion variant="alert" collapseWhenEmpty>
            {vaultSaveError && (
              <div
                data-testid="film-vault-save-error"
                className="rounded-xl bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/60 px-4 py-2.5 text-xs text-[var(--color-status-danger-ink)] flex items-center justify-between gap-3"
              >
                <span>
                  <strong className="font-bold">Vault sheet NOT saved:</strong>{' '}
                  {vaultSaveError}
                </span>
                <button
                  type="button"
                  onClick={() => setVaultSaveError(null)}
                  className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-surface-high)] border border-[var(--color-status-danger)]/60 text-[11px] font-semibold text-[var(--color-status-danger-ink)] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Dismiss
                </button>
              </div>
            )}
          </StatusRegion>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* LEFT COLUMN (5 cols): Add Character, Place, or Prop Reference Sheet */}
            <div className="lg:col-span-5 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3">
              <h3 className="text-sm font-bold text-[var(--color-ink-primary)]">
                Add Character, Place, or Prop Reference Sheet
              </h3>

              <div className="space-y-1">
                <label
                  htmlFor="film-ent-kind"
                  className="text-xs font-semibold text-[var(--color-text-muted)]"
                >
                  Reference Type
                </label>
                <select
                  id="film-ent-kind"
                  value={entityKind}
                  onChange={(e) =>
                    setEntityKind(e.target.value as VaultEntitySheet['kind'])
                  }
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                >
                  <option value="character">Character</option>
                  <option value="place">Place</option>
                  <option value="prop">Prop</option>
                </select>
              </div>

              <FormField
                id="film-ent-name"
                label="Name"
                required
                error={entityNameValidation.error}
                className="space-y-1"
              >
                {(controlProps) => (
                  <input
                    ref={entityNameValidation.inputRef}
                    {...controlProps}
                    type="text"
                    value={entityName}
                    onChange={(e) => {
                      setEntityName(e.target.value);
                      if (entityNameValidation.error) {
                        entityNameValidation.clearError();
                      }
                    }}
                    placeholder="Elven Queen, Mirror Pond, or Winged Silver Crown"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                  />
                )}
              </FormField>

              <div className="space-y-1.5">
                <label
                  htmlFor="film-ent-angle"
                  className="text-xs font-semibold text-[var(--color-text-muted)]"
                >
                  Angle or Sheet View
                </label>
                <input
                  id="film-ent-angle"
                  type="text"
                  value={entityAngle}
                  onChange={(e) => setEntityAngle(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {STAGE2_QUICK_ANGLES.map((chip) => {
                    const active = entityAngle === chip;
                    return (
                      <ToggleButton
                        key={chip}
                        pressed={active}
                        onClick={() => setEntityAngle(chip)}
                        className={`min-h-[44px] px-2.5 rounded-lg text-[11px] font-bold border studio-focus-ring ${
                          active
                            ? 'bg-[var(--color-accent-amber-bg)] border-[#F59E0B] text-[var(--color-accent-amber-ink)]'
                            : 'bg-[var(--color-surface-container)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                        }`}
                      >
                        {chip}
                      </ToggleButton>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="film-ent-desc"
                  className="text-xs font-semibold text-[var(--color-text-muted)]"
                >
                  Visual Continuity Notes
                </label>
                <input
                  id="film-ent-desc"
                  type="text"
                  value={entityDesc}
                  onChange={(e) => setEntityDesc(e.target.value)}
                  placeholder="Key colors, outfit silhouette, lighting details"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                />
              </div>

              {/* Paste (Ctrl+V) or Drag & Drop Picture Box -> real upload to the vault on disk */}
              <div
                className="rounded-xl border border-dashed border-[var(--color-accent-sky)]/60 bg-[var(--color-surface-canvas)] p-3 space-y-2"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer?.files?.[0];
                  if (f) void handleStage2PasteOrFile(f);
                }}
              >
                <strong className="block text-xs font-bold text-[var(--color-ink-primary)]">
                  Paste Image (Ctrl+V) or Drag &amp; Drop Picture Here
                </strong>
                <p className="text-[11px] text-[var(--color-text-muted)]">
                  Copy any image from your browser and press Ctrl+V, or choose a
                  PNG, JPEG, or WEBP file from disk (max 10 MB). It is saved to
                  the vault on disk.
                </p>
                <div className="aspect-video w-full max-w-[220px] rounded-lg overflow-hidden border border-[var(--border-hairline)]">
                  <VaultImage
                    src={entityPreviewUrl}
                    alt="New reference sheet image"
                  />
                </div>
                <input
                  ref={vaultFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Upload reference sheet image to vault"
                  hidden
                  data-testid="film-vault-image-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleStage2PasteOrFile(f);
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={vaultImageBusy}
                    onClick={() => vaultFileRef.current?.click()}
                    className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-xs font-semibold text-[var(--color-ink-primary)] disabled:opacity-50 studio-focus-ring"
                  >
                    {vaultImageBusy ? 'Uploading…' : 'Choose Image File'}
                  </button>
                  {entityPreviewUrl && !vaultImageBusy && (
                    <button
                      type="button"
                      onClick={() => setEntityPreviewUrl('')}
                      className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-status-danger)] text-xs font-semibold text-[var(--color-text-muted)] studio-focus-ring"
                    >
                      Clear Image
                    </button>
                  )}
                </div>
                <StatusRegion variant="alert" collapseWhenEmpty>
                  {vaultImageError && (
                    <p
                      data-testid="film-vault-image-error"
                      className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/60 px-3 py-2 text-[11px] text-[var(--color-status-danger-ink)]"
                    >
                      Image not saved: {vaultImageError}
                    </p>
                  )}
                </StatusRegion>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="film-ent-why"
                  className="text-xs font-semibold text-[var(--color-text-muted)]"
                >
                  Why Keep This Consistent
                </label>
                <input
                  id="film-ent-why"
                  type="text"
                  value={entityConnection}
                  onChange={(e) => setEntityConnection(e.target.value)}
                  placeholder="Keep this visual design identical across every shot."
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="film-ent-source"
                  className="text-xs font-semibold text-[var(--color-accent-sky-ink)]"
                >
                  Optional Source URL &amp; License Credit
                </label>
                <input
                  id="film-ent-source"
                  type="text"
                  value={entitySourceCredit}
                  onChange={(e) => setEntitySourceCredit(e.target.value)}
                  placeholder="Optional reference credit or World Bible ID"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                />
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (!entityNameValidation.validateOnSubmit(entityName)) {
                      return;
                    }
                    handleCreateTurnaroundSuite({
                      name: entityName,
                      kind: entityKind,
                      description: entityDesc,
                      reasonWhy: entityConnection,
                      imageUrl: entityPreviewUrl,
                    });
                    setEntityName('');
                    setEntityDesc('');
                    setEntityConnection('');
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Generate Multi-Angle Sheet Suite With Jarvis
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!entityNameValidation.validateOnSubmit(entityName)) {
                        return;
                      }
                      onAddVaultEntity({
                        kind: entityKind,
                        name: entityName.trim(),
                        angleLabel: entityAngle.trim() || 'Front',
                        description:
                          entityDesc.trim() ||
                          `Locked ${entityKind} reference sheet in ${lockedStylePack?.title}.`,
                        reasonWhy:
                          entityConnection.trim() ||
                          'Keep this visual design identical across every shot.',
                        imageUrl: entityPreviewUrl,
                        pinnedToWorldBible: true,
                        sourceLabel:
                          entitySourceCredit.trim() ||
                          `Jarvis Studio Generator (${lockedStylePack?.title})`,
                      });
                      setStage2StatusMsg(
                        `Saved "${entityName.trim()}" (${entityAngle}) to Film Reference Vault${
                          entityPreviewUrl ? '' : ' (no image yet)'
                        }.`
                      );
                      setEntityName('');
                      setEntityDesc('');
                      setEntityConnection('');
                      setEntitySourceCredit('');
                      setEntityPreviewUrl('');
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--color-accent-amber-bg)] border border-[#F59E0B] text-[var(--color-accent-amber-ink)] text-xs font-extrabold studio-focus-ring"
                  >
                    Save Reference Sheet
                  </button>

                  <button
                    type="button"
                    onClick={handleApproveCurrentStageWithFlush}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-xs font-bold text-[var(--color-ink-primary)] studio-focus-ring"
                  >
                    Approve Stage 2 &amp; Continue →
                  </button>
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN (7 cols): Saved Reference Sheets on Disk / Cloud Vault */}
            <div className="lg:col-span-7 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--color-ink-primary)]">
                  Saved Reference Sheets ({filteredVaultEntities.length} of{' '}
                  {room.vaultEntities.length} sheets)
                </h3>
                <button
                  type="button"
                  onClick={() => onOpenSnapTab('references')}
                  className="min-h-[44px] px-2 inline-flex items-center rounded-lg text-xs font-semibold text-[var(--color-accent-sky-ink)] hover:underline studio-focus-ring"
                >
                  Import from Google Drive →
                </button>
              </div>

              {/* Search & All | Characters | Places | Props Filter */}
              <div className="space-y-2">
                <input
                  type="search"
                  value={vaultSearch}
                  onChange={(e) => setVaultSearch(e.target.value)}
                  aria-label="Search reference sheets by character, outfit, angle, or setting"
                  placeholder="Search sheets by character, outfit, angle, or setting..."
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                />
                <div
                  role="group"
                  aria-label="Filter continuity vault by category"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'character', label: 'Characters' },
                      { id: 'place', label: 'Places' },
                      { id: 'prop', label: 'Props' },
                    ] as const
                  ).map((cat) => {
                    const active = vaultCategoryFilter === cat.id;
                    return (
                      <ToggleButton
                        key={cat.id}
                        pressed={active}
                        onClick={() => setVaultCategoryFilter(cat.id)}
                        className={`min-h-[44px] px-3 rounded-lg text-xs font-bold border studio-focus-ring ${
                          active
                            ? 'bg-[var(--color-accent-amber-bg)] border-2 border-[#F59E0B] text-[var(--color-accent-amber-ink)] underline underline-offset-2'
                            : 'bg-[var(--color-surface-container)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                        }`}
                      >
                        {active && <span aria-hidden="true">✓ </span>}
                        {cat.label}
                      </ToggleButton>
                    );
                  })}
                </div>
              </div>

              {/* 2-Column Card Grid matching :4900 Stage 2 screenshot */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[760px] overflow-y-auto pr-1">
                {filteredVaultEntities.map((ent) => (
                  <article
                    key={ent.id}
                    className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-2.5 flex flex-col justify-between"
                  >
                    <div className="space-y-2">
                      <div className="relative aspect-video rounded-lg overflow-hidden border border-[#252530] bg-[#09090B]">
                        <VaultImage
                          src={ent.imageUrl}
                          alt={`${ent.name} ${ent.angleLabel}`}
                        />
                        <CompactPillButton
                          onClick={() => onTogglePinVaultEntity(ent.id)}
                          aria-pressed={ent.pinnedToWorldBible}
                          aria-label={`Pin ${ent.name} (${ent.angleLabel})`}
                          className={`absolute top-2 right-2 rounded text-[10px] font-bold border ${
                            ent.pinnedToWorldBible
                              ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                              : 'bg-[#09090B]/85 border-[#252530] text-[#F4F4F5]'
                          }`}
                        >
                          {ent.pinnedToWorldBible ? 'Pin ✓' : 'Pin'}
                        </CompactPillButton>
                      </div>

                      <div>
                        <strong className="block text-xs font-bold text-[var(--color-ink-primary)]">
                          {ent.name} ({ent.kind})
                        </strong>
                        <div className="flex flex-wrap gap-1.5 mt-1">
                          <span className="px-2 py-0.5 rounded-md bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/60 text-[10px] font-bold text-[var(--color-accent-sky-ink)]">
                            {ent.angleLabel}
                          </span>
                          {ent.sourceLabel && (
                            <span className="px-2 py-0.5 rounded-md bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] text-[10px] text-[var(--color-text-muted)] truncate max-w-full">
                              {ent.sourceLabel}
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="text-[11px] text-[var(--color-text-muted)] line-clamp-2">
                        {ent.description}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-hairline)]">
                      {onInspectVaultEntity && (
                        <button
                          type="button"
                          aria-label={`Inspect ${ent.name} (${ent.angleLabel})`}
                          onClick={() => onInspectVaultEntity(ent)}
                          className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/50 hover:border-[var(--color-accent-sky)] text-[11px] font-bold text-[var(--color-accent-sky-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                        >
                          Inspect
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`Generate Turnaround Suite for ${ent.name}`}
                        onClick={() =>
                          handleCreateTurnaroundSuite({
                            name: ent.name,
                            kind: ent.kind,
                            description: ent.description,
                            reasonWhy: ent.reasonWhy,
                            imageUrl: ent.imageUrl,
                          })
                        }
                        className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[#F59E0B] text-[11px] font-bold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                      >
                        ↻ Turnaround Suite
                      </button>
                      {onRemoveVaultEntity && (
                        <button
                          type="button"
                          aria-label={`Remove ${ent.name} (${ent.angleLabel})`}
                          onClick={() => onRemoveVaultEntity(ent.id)}
                          className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[var(--color-status-danger)] text-[11px] font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-status-danger-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* =====================================================================
          STAGE 3 — TWO-STEP 3D-TO-PAINT VIDEO PIPELINE (12 PAIRED SCENE CARDS)
         ===================================================================== */}
      {room.activeStage === 3 && (
        <section
          data-stage-panel="3"
          aria-label={`Stage 3 — Two-Step 3D-to-Paint Video Pipeline and ${room.filmScenes.length} Paired Scene Cards`}
          className="space-y-4"
        >
          {/* Song-Length Clip Builder Control Bar (Stage 3 Pipeline Header) */}
          <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs font-bold text-[var(--color-ink-primary)]">
                Song-Length Clip Builder ({formatTimecode(displayDurationSec)} ·{' '}
                {room.filmScenes.length} Paired Scene Cards @ {room.bpm} BPM)
              </strong>
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="stage3-clip-pacing"
                  className="text-xs font-semibold text-[var(--color-text-muted)]"
                >
                  Pacing:
                </label>
                <select
                  id="stage3-clip-pacing"
                  value={clipPacingMode}
                  onChange={(e) =>
                    setClipPacingMode(e.target.value as SongClipPacingMode)
                  }
                  className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-canvas)] border border-border-control text-xs font-semibold text-[var(--color-ink-primary)] studio-focus-ring"
                >
                  {(
                    Object.entries(SONG_CLIP_PACING_LABELS) as Array<
                      [SongClipPacingMode, string]
                    >
                  ).map(([modeId, label]) => (
                    <option key={modeId} value={modeId}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="build-song-length-clips-btn"
                  onClick={handleBuildSongLengthClips}
                  className="min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  Build Clips to Match Song Length (
                  {formatTimecode(displayDurationSec)} ·{' '}
                  {room.filmScenes.length} clips)
                </button>
                {isWhereStarlightFallsProject(room.activeProjectId) && (
                  <button
                    type="button"
                    onClick={handleRestore12BeatPreset}
                    className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[#F59E0B] text-xs font-semibold text-[var(--color-ink-primary)] studio-focus-ring"
                  >
                    Restore 12-Beat Preset
                  </button>
                )}
              </div>
            </div>
            <StatusRegion variant="status" collapseWhenEmpty>
              {clipBuilderNotice && (
                <p className="text-xs text-[var(--color-accent-sky-ink)]">
                  {clipBuilderNotice}
                </p>
              )}
            </StatusRegion>
          </div>

          {/* 9 Film Tool-Mix Override Pills Bar */}
          <div className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs font-bold text-[var(--color-ink-primary)]">
                Production Tool Mix (Tap to Pin/Toggle Across{' '}
                {room.filmScenes.length} Scenes)
              </strong>
              <span className="text-[11px] text-[var(--color-accent-sky-ink)]">
                {room.activeToolOverrides.length} of{' '}
                {NINE_FILM_TOOL_MIX_PILLS.length} Active
              </span>
            </div>
            <div
              role="group"
              aria-label="Production tool mix overrides"
              className="flex flex-wrap gap-1.5"
            >
              {NINE_FILM_TOOL_MIX_PILLS.map((pillName) => {
                const active = room.activeToolOverrides.includes(pillName);
                return (
                  <ToggleButton
                    key={pillName}
                    pressed={active}
                    onClick={() => {
                      const next = active
                        ? room.activeToolOverrides.filter((p) => p !== pillName)
                        : [...room.activeToolOverrides, pillName];
                      onUpdateRoom({ activeToolOverrides: next });
                    }}
                    className={`min-h-[44px] px-3 rounded-lg text-[11px] font-bold border transition-colors studio-focus-ring ${
                      active
                        ? 'bg-[var(--color-accent-amber-bg)] border-2 border-[#F59E0B] text-[var(--color-accent-amber-ink)] underline underline-offset-2'
                        : 'bg-[var(--color-surface-canvas)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                    }`}
                  >
                    <span aria-hidden="true">{active ? '✓ ' : '+ '}</span>
                    {pillName}
                  </ToggleButton>
                );
              })}
            </div>
          </div>

          {/* Core Two-Step 3D-to-Paint Video Pipeline: Video #1 Tea-Ride 3D Player + 12 Paired Scene Cards */}
          <TeaRide3DStageCards
            room={room}
            driveConnected={driveConnected}
            runpodConfigured={runpodConfigured}
            runpodState={runpodState}
            runpodRunningPods={runpodRunningPods}
            stageConfig={stageConfig}
            customActorGenome={customActorGenome}
            importedGlb={importedGlb}
            markGlbSlots={markGlbSlots}
            hasAllFourStems={audioSnap.status === 'ready_stems'}
            stemEnvelopes44={audioSnap.stemEnvelopes44}
            onOpenRunpodGpu={onOpenRunpodGpu}
            onUpdateScene={onUpdateFilmScene}
            onSeekPlayhead={handleCommitPlayhead}
            onOpenLive3DStage={onOpenLive3DStage}
            onExportOrQueueShotPack={handleExportOrQueueShotPack}
          />

          {/* Expandable Draw-Over-Frame Director Sketchpad & DoP Camera Presets */}
          <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4">
            <summary className="cursor-pointer text-xs font-bold text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between studio-focus-ring">
              <span>
                Draw-Over-Frame Director Sketchpad &amp; Higgsfield DoP Rig
                Presets
              </span>
              <span className="text-[11px] text-[var(--color-accent-sky-ink)]">
                {room.frameAnnotations.length} Frame Annotations ·{' '}
                {room.selectedDopMotion}
              </span>
            </summary>

            <div className="pt-3 grid grid-cols-1 xl:grid-cols-12 gap-4">
              <div className="xl:col-span-7 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[var(--color-text-muted)]">
                    Click anywhere on the frame to place focus circles, motion
                    arrows, or continuity notes:
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    <div
                      role="group"
                      aria-label="Draw-over-frame annotation tools"
                      className="flex flex-wrap items-center gap-1"
                    >
                      {(
                        [
                          { id: 'circle', label: 'Circle Focus' },
                          { id: 'arrow', label: 'Motion Arrow' },
                          { id: 'note', label: 'Pin Note' },
                        ] as const
                      ).map((t) => {
                        const active = drawTool === t.id;
                        return (
                          <ToggleButton
                            key={t.id}
                            pressed={active}
                            onClick={() => setDrawTool(t.id)}
                            className={`min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-lg text-xs font-bold border studio-focus-ring ${
                              active
                                ? 'bg-[#F59E0B] border-2 border-[#F59E0B] text-[#09090B] underline underline-offset-2'
                                : 'bg-[var(--color-surface-container)] border-[var(--border-hairline)] text-[var(--color-ink-primary)]'
                            }`}
                          >
                            {active && <span aria-hidden="true">✓ </span>}
                            {t.label}
                          </ToggleButton>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => onUpdateRoom({ frameAnnotations: [] })}
                      className="min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-xs text-[var(--color-text-muted)] hover:text-[var(--color-status-danger-ink)]"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <Accessible2DPad
                  groupLabel="Stage 3 draw-over-frame blocking annotation pad"
                  padLabel="Stage 3 draw-over-frame blocking annotation canvas — use Arrow keys to move crosshair and Enter or Space to place annotation"
                  value={annotationCursor}
                  onChange={(next) => {
                    setAnnotationCursor(next);
                    setAnnotationLiveMessage(
                      `Annotation crosshair X ${Math.round(next[0] * 100)}%, Y ${Math.round(next[1] * 100)}%. Press Enter or Space to place ${drawTool}.`
                    );
                  }}
                  onCommit={commitFrameAnnotationAt}
                  commitLabel={`Place ${drawTool === 'circle' ? 'Circle' : drawTool === 'arrow' ? 'Arrow' : 'Note'}`}
                  commitOnPointerClick
                  xRange={[0.05, 0.92]}
                  yRange={[0.08, 0.9]}
                  clientToCoords={(rect, clientX, clientY) => [
                    (clientX - rect.left) / rect.width,
                    (clientY - rect.top) / rect.height,
                  ]}
                  xLabel="X"
                  yLabel="Y"
                  step={0.05}
                  fineStep={0.01}
                  largeStep={0.15}
                  invertY={false}
                  isDark
                  padTestId="film-studio-annotation-pad"
                  valueText={`Crosshair X ${Math.round(annotationCursor[0] * 100)}%, Y ${Math.round(annotationCursor[1] * 100)}% — ${room.frameAnnotations.length} annotations`}
                  liveAnnouncement={annotationLiveMessage || undefined}
                  padClassName="relative aspect-video w-full rounded-xl overflow-hidden border border-[var(--border-hairline)] bg-[#09090B] cursor-crosshair select-none touch-none"
                >
                  <VaultImage
                    src={monitorPreviewUrl}
                    alt="Stage 3 Draw-Over-Frame Blocking Canvas"
                    className="w-full h-full object-cover pointer-events-none"
                    placeholderClassName="w-full h-full pointer-events-none"
                  />
                  <canvas
                    ref={drawCanvasRef}
                    role="img"
                    aria-label="Stage 3 draw-over-frame blocking annotation canvas"
                    width={800}
                    height={450}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  />
                  {/* Visible keyboard/pointer annotation crosshair */}
                  <div
                    aria-hidden="true"
                    data-testid="film-studio-annotation-crosshair"
                    style={{
                      left: `${annotationCursor[0] * 100}%`,
                      top: `${annotationCursor[1] * 100}%`,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                  >
                    <div className="w-7 h-7 rounded-full border-2 border-sky-400 bg-sky-400/15 shadow-lg flex items-center justify-center">
                      <div className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    </div>
                  </div>
                </Accessible2DPad>

                {drawTool === 'note' && (
                  <input
                    type="text"
                    value={drawNoteText}
                    onChange={(e) => setDrawNoteText(e.target.value)}
                    placeholder="Type director note, then click anywhere on the frame..."
                    aria-label="Director frame annotation note"
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)]"
                  />
                )}
              </div>

              <div className="xl:col-span-5 space-y-2">
                <strong className="text-xs font-bold text-[var(--color-ink-primary)]">
                  Camera Motion Preset (DoP Rig)
                </strong>
                <div
                  role="group"
                  aria-label="Camera motion presets"
                  className="space-y-2"
                >
                  {DOP_CAMERA_MOTIONS.map((m) => {
                    const selected = room.selectedDopMotion === m.id;
                    return (
                      <ToggleButton
                        key={m.id}
                        pressed={selected}
                        onClick={() =>
                          onUpdateRoom({ selectedDopMotion: m.id })
                        }
                        className={`w-full min-h-[44px] text-left rounded-lg p-3 border transition-colors studio-focus-ring ${
                          selected
                            ? 'bg-[var(--color-surface-container)] border-2 border-l-4 border-[#F59E0B]'
                            : 'bg-[var(--color-surface-canvas)] border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/60'
                        }`}
                      >
                        <strong className="block text-xs text-[var(--color-ink-primary)]">
                          {selected && <span aria-hidden="true">✓ </span>}
                          {m.title}
                        </strong>
                        <span className="block text-[10px] font-bold text-[var(--color-accent-sky-ink)] mt-0.5">
                          {m.badge}
                        </span>
                        <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                          {m.desc}
                        </p>
                      </ToggleButton>
                    );
                  })}
                </div>
              </div>
            </div>
          </details>
        </section>
      )}

      {/* =====================================================================
          STAGE 4 — START / MID / END PAINT FRAMES ACROSS ALL 12 SCENES
         ===================================================================== */}
      {room.activeStage === 4 && (
        <section
          data-stage-panel="4"
          aria-label={`Stage 4 — Start, Mid, and End Paint Frames across ${room.filmScenes.length} Scenes`}
          className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[var(--color-ink-primary)]">
                Start / Mid / End Continuity Anchor Frames ({room.filmScenes.length}{' '}
                Scenes · 0:00–{formatTimecode(displayDurationSec)})
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Every beat-locked scene anchors its Start, Mid, and End
                keyframes to your {room.vaultEntities.length} World Bible sheets
                before RunPod Serverless or your 48 GB Pod paints video motion.
              </p>
            </div>
            <button
              type="button"
              onClick={onCapture3DShotPack}
              className="min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              {hasCapturedShotPack
                ? 'Re-Capture Live 3D Shot Pack ✓'
                : 'Capture 3D Depth + Anchor Shot Pack'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {room.filmScenes.map((sc, idx) => {
              const nextScene =
                room.filmScenes[(idx + 1) % room.filmScenes.length];
              const criticBadge =
                sc.criticStatus === 'verified'
                  ? {
                      className:
                        'px-2 py-0.5 rounded-md border bg-[var(--color-status-ok-bg)] border-[var(--color-status-healthy)]/60 text-[var(--color-status-ok-ink)]',
                      label:
                        sc.criticScore !== null
                          ? `Critic ${sc.criticScore}/100 ✓`
                          : 'Verified ✓',
                    }
                  : sc.criticStatus === 'needs_fix'
                    ? {
                        className:
                          'px-2 py-0.5 rounded-md border bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)]',
                        label:
                          sc.criticScore !== null
                            ? `Needs Fix · ${sc.criticScore}/100`
                            : 'Needs Fix',
                      }
                    : sc.criticStatus === 'queued_runpod'
                      ? {
                          className:
                            'px-2 py-0.5 rounded-md border bg-[var(--color-accent-sky-bg)] border-[var(--color-accent-sky)]/60 text-[var(--color-accent-sky-ink)]',
                          label: `Queued · ${sc.runpodJobId || 'RunPod'}`,
                        }
                      : {
                          className:
                            'px-2 py-0.5 rounded-md border bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-text-muted)]',
                          label: 'Unverified',
                        };
              return (
                <article
                  key={sc.id}
                  className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-xs font-bold text-[var(--color-accent-amber-ink)] tabular-nums">
                      Beat {sc.beatNumber} · {sc.title} (
                      {formatTimecode(sc.startSec)}–{formatTimecode(sc.endSec)})
                    </strong>
                    <span
                      data-critic-status={sc.criticStatus}
                      className={`text-[11px] font-semibold tabular-nums shrink-0 ${criticBadge.className}`}
                    >
                      {criticBadge.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      {
                        label: 'Start Anchor',
                        src: sc.start3DSnapUrl || '',
                        emptyText: 'Pending Start Capture',
                        testId: `pending-start-placeholder-${sc.beatNumber}`,
                      },
                      {
                        label: 'Mid Depth + VACE',
                        src: sc.aov3DSnapUrl || '',
                        emptyText: 'Pending 3D Depth Capture',
                        testId: `pending-depth-placeholder-${sc.beatNumber}`,
                      },
                      {
                        label: 'End Handoff',
                        src: sc.end3DSnapUrl || '',
                        emptyText: 'Pending End Capture',
                        testId: `pending-end-placeholder-${sc.beatNumber}`,
                      },
                    ].map((frame) => (
                      <div
                        key={frame.label}
                        className="rounded-lg overflow-hidden border border-[var(--border-hairline)] bg-[var(--color-surface-lowest)]"
                      >
                        {frame.src ? (
                          <img
                            src={frame.src}
                            alt={`${sc.title} ${frame.label}`}
                            referrerPolicy="no-referrer"
                            className="h-24 w-full object-cover"
                          />
                        ) : (
                          <div
                            data-testid={frame.testId}
                            className="h-24 w-full flex flex-col items-center justify-center px-2 text-center bg-[var(--color-surface-lowest)]"
                          >
                            <span className="text-[10px] font-semibold text-[var(--color-text-muted)] leading-snug">
                              {frame.emptyText}
                            </span>
                          </div>
                        )}
                        <span className="block text-[10px] text-center py-1 text-[var(--color-text-muted)] font-semibold">
                          {frame.label}
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)]">{sc.continuityLock}</p>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* =====================================================================
          STAGE 5 — ON-DEMAND 48 GB RUNPOD (:8188) & LOCAL SHOTPACK v3 JSON
         ===================================================================== */}
      {room.activeStage === 5 && (
        <section
          data-stage-panel="5"
          aria-label="Stage 5 — On-Demand 48 GB RunPod ComfyUI Pod and Portable ShotPack v3 JSON"
          className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[var(--color-ink-primary)]">
                Step 2 Painted Cinema Renders — On-Demand 48 GB RunPod ComfyUI
                Pod (:8188 · wan22_vace_48gb) + Portable northbarn.shotpack.v3
                (.JSON)
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Dial Wan 2.2 VACE adherence per scene (0.62 close-up silent
                acting, 0.72 balanced motion, 0.82 wide 3D lock). Render
                directly on your on-demand 48 GB RunPod ComfyUI Pod (:8188) or
                export portable northbarn.shotpack.v3 (.JSON) manifests locally.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={shotPackBundleBusy}
                onClick={() => {
                  void handleExportAllShotPacksBundle('stage5');
                }}
                className="min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold disabled:opacity-50 studio-focus-ring"
              >
                {shotPackBundleBusy
                  ? 'Hydrating Shot Packs…'
                  : `⬇ Export All ${room.filmScenes.length} Shot Packs (.JSON)`}
              </button>
              {onOpenRunpodGpu && (
                <button
                  type="button"
                  onClick={onOpenRunpodGpu}
                  className="min-h-[44px] px-3.5 rounded-lg bg-[var(--color-status-ok-bg)] hover:bg-[var(--color-status-ok-bg)] border border-[var(--color-status-healthy)]/60 text-[var(--color-status-ok-ink)] text-xs font-bold studio-focus-ring"
                >
                  Open RunPod GPU Bridge
                </button>
              )}
              <span
                data-testid="stage5-runpod-badge"
                title={runpodReason || undefined}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  runpodState === 'connected'
                    ? 'bg-[var(--color-status-ok-bg)] border border-[var(--color-status-healthy)]/60 text-[var(--color-status-ok-ink)]'
                    : runpodState === 'unreachable' || runpodState === 'status_error'
                      ? 'bg-[var(--color-accent-amber-bg)] border border-[#F59E0B]/60 text-[var(--color-accent-amber-ink)]'
                      : 'bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                }`}
              >
                {runpodState === 'connected'
                  ? `RunPod Connected · ${runpodRunningPods} Pod(s) Running`
                  : runpodState === 'checking'
                    ? 'Checking RunPod Status…'
                    : runpodState === 'unreachable'
                      ? 'RunPod Unreachable · Local ShotPack v3 JSON export ready'
                      : runpodState === 'status_error'
                        ? 'RunPod status check failed · Local ShotPack v3 JSON export ready'
                        : 'RunPod Not Configured · Local ShotPack v3 JSON Export Ready'}
              </span>
            </div>
            <StatusRegion
              variant="status"
              collapseWhenEmpty
              className={
                (runpodState === 'unreachable' || runpodState === 'status_error') &&
                runpodReason
                  ? 'basis-full w-full'
                  : undefined
              }
            >
              {(runpodState === 'unreachable' || runpodState === 'status_error') &&
                runpodReason && (
                  <p
                    data-testid="stage5-runpod-reason"
                    className="text-[11px] text-[var(--color-accent-amber-ink)]"
                  >
                    {runpodReason}
                  </p>
                )}
            </StatusRegion>
          </div>

          {/* Direct :8188 48 GB ComfyUI Pod Render Bar */}
          <div className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong className="block text-xs font-bold text-[var(--color-ink-primary)]">
                  Direct 48 GB ComfyUI Pod Render (:8188 · wan22_vace_48gb)
                </strong>
                <span className="text-[11px] text-[var(--color-text-muted)]">
                  Leave blank to use server-configured CLOUD_GPU_ENDPOINT_URL,
                  or paste your live RunPod :8188 proxy URL (shared with RunPod
                  GPU Drawer).
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {podBatchBusy ? (
                  <button
                    type="button"
                    onClick={() => {
                      podBatchCancelRef.current = true;
                    }}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)] text-xs font-bold studio-focus-ring"
                  >
                    Cancel Batch Render
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="stage5-pod-submit-all"
                    disabled={room.filmScenes.length === 0}
                    onClick={() => {
                      void handleBatchRenderAllOn48GbPod();
                    }}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)] text-[var(--color-accent-sky-ink)] text-xs font-extrabold disabled:opacity-50 studio-focus-ring"
                  >
                    Render All {room.filmScenes.length} Clips on 48 GB Pod
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="url"
                value={podEndpointUrl}
                onChange={(e) => handlePodEndpointChange(e.target.value)}
                aria-label="48 GB ComfyUI Pod Endpoint URL"
                placeholder="https://<pod-id>-8188.proxy.runpod.net (optional — defaults to server CLOUD_GPU_ENDPOINT_URL)"
                className="flex-1 min-w-[240px] min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
              />
              <button
                type="button"
                disabled={podProbeBusy}
                onClick={() => {
                  void handleProbe48GbPod();
                }}
                className="min-h-[44px] px-3.5 rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-xs font-bold text-[var(--color-ink-primary)] disabled:opacity-50 studio-focus-ring"
              >
                {podProbeBusy ? 'Checking Pod…' : 'Check Pod (:8188)'}
              </button>
            </div>
            <StatusAlertPair
              status={
                (podProbeStatus && !podProbeIsError) || podBatchProgress ? (
                  <div className="space-y-1.5 text-xs">
                    {podProbeStatus && !podProbeIsError && (
                      <p
                        data-testid="stage5-pod-probe-status"
                        className="text-[var(--color-accent-sky-ink)]"
                      >
                        {podProbeStatus}
                      </p>
                    )}
                    {podBatchProgress && (
                      <p
                        data-testid="stage5-pod-batch-progress"
                        className="text-[var(--color-accent-sky-ink)]"
                      >
                        {podBatchProgress}
                      </p>
                    )}
                  </div>
                ) : null
              }
              alert={
                podProbeStatus && podProbeIsError ? (
                  <p
                    data-testid="stage5-pod-probe-status"
                    className="rounded-lg px-3 py-2 text-xs bg-[var(--color-accent-amber-bg)] border border-[#F59E0B]/60 text-[var(--color-accent-amber-ink)]"
                  >
                    {podProbeStatus}
                  </p>
                ) : null
              }
            />
          </div>

          <StatusAlertPair
            status={
              stage5Notice && !stage5NoticeIsError ? (
                <div
                  data-testid="stage5-dispatch-notice"
                  className="rounded-lg border px-3.5 py-2.5 text-xs leading-snug bg-[var(--color-surface-container)] border-[var(--color-accent-sky)]/60 text-[var(--color-accent-sky-ink)]"
                >
                  {stage5Notice}
                </div>
              ) : null
            }
            alert={
              stage5Notice && stage5NoticeIsError ? (
                <div
                  data-testid="stage5-dispatch-notice"
                  className="rounded-lg border px-3.5 py-2.5 text-xs leading-snug bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)]"
                >
                  {stage5Notice}
                </div>
              ) : null
            }
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {room.filmScenes.map((sc) => (
              <article
                key={sc.id}
                className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <strong className="text-xs font-bold text-[var(--color-ink-primary)] tabular-nums">
                    Beat {sc.beatNumber} · {sc.title} (
                    {formatTimecode(sc.startSec)}–{formatTimecode(sc.endSec)})
                  </strong>
                  <span className="text-xs font-mono text-[var(--color-accent-sky-ink)] tabular-nums">
                    VACE {sc.vaceStrength.toFixed(2)}
                  </span>
                </div>
                <p className="text-xs text-[var(--color-text-muted)] line-clamp-2">
                  {sc.directorPrompt}
                </p>

                <div
                  role="group"
                  aria-label={`VACE adherence for Beat ${sc.beatNumber}`}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {(
                    [
                      { val: 0.62, label: '0.62 Close-Up Acting' },
                      { val: 0.72, label: '0.72 Balanced Motion' },
                      { val: 0.82, label: '0.82 Wide 3D Lock' },
                    ] as const
                  ).map((opt) => {
                    const active = Math.abs(sc.vaceStrength - opt.val) < 0.02;
                    return (
                      <ToggleButton
                        key={opt.val}
                        pressed={active}
                        onClick={() =>
                          onUpdateFilmScene(sc.beatNumber, {
                            vaceStrength: opt.val,
                          })
                        }
                        className={`min-h-[44px] px-2.5 rounded-lg text-xs font-semibold border tabular-nums studio-focus-ring ${
                          active
                            ? 'bg-[var(--color-accent-amber-bg)] border-2 border-[#F59E0B] text-[var(--color-accent-amber-ink)] underline underline-offset-2'
                            : 'bg-[var(--color-surface-canvas)] border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                        }`}
                      >
                        {active && <span aria-hidden="true">✓ </span>}
                        {opt.label}
                      </ToggleButton>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
                  <span className="text-[11px] text-[var(--color-text-muted)] tabular-nums">
                    Silent Acting:{' '}
                    {room.teaMix.silentActingLocked ? 'ON' : 'OFF'} · Ruskin
                    &le; 84%
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`stage5-pod-submit-${sc.beatNumber}`}
                      disabled={podSubmittingBeat === sc.beatNumber || podBatchBusy}
                      onClick={() => {
                        void handleSubmitSceneTo48GbPod(sc);
                      }}
                      className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/70 hover:border-[var(--color-accent-sky)] text-[var(--color-accent-sky-ink)] text-xs font-bold cursor-pointer disabled:opacity-50 studio-focus-ring"
                    >
                      {podSubmittingBeat === sc.beatNumber
                        ? 'Submitting…'
                        : 'Render on 48 GB Pod (:8188)'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const msg = await handleExportOrQueueShotPack(
                            sc,
                            'download_and_runpod'
                          );
                          setStage5Notice(msg);
                        } catch (err) {
                          setStage5NoticeIsError(true);
                          setStage5Notice(
                            err instanceof Error
                              ? err.message
                              : `Failed to export Shot Pack for Beat ${sc.beatNumber}.`
                          );
                        }
                      }}
                      className="min-h-[44px] min-w-[44px] px-3.5 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold cursor-pointer studio-focus-ring"
                    >
                      {runpodConfigured
                        ? 'Dispatch RunPod + JSON →'
                        : 'Export ShotPack v3 (.JSON) →'}
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* =====================================================================
          STAGE 6 — AI CREATIVE EDITOR, BEAT-LOCKED TIMELINE & DUAL-MASTER STITCHER
         ===================================================================== */}
      {room.activeStage === 6 && (
        <section
          data-stage-panel="6"
          aria-label="Stage 6 — AI Creative Editor, Beat-Locked Timeline and Dual-Master Stitcher"
          className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[var(--color-ink-primary)]">
                Full Song Assembly ({room.filmScenes.length} Scenes @ {room.bpm}{' '}
                BPM) &amp; Shared Chiaroscuro Color Grade
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Direct Jarvis in plain English on the song waveform and scene
                timeline, review proposed cuts before saving, then stitch real
                local 16:9 and 9:16 .MP4 masters.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="film-color-grade"
                className="text-xs text-[var(--color-text-muted)]"
              >
                Shared Color Grade:
              </label>
              <select
                id="film-color-grade"
                value={selectedColorLook}
                onChange={(e) => {
                  const nextLook = normalizeColorLook(e.target.value);
                  setSelectedColorLook(nextLook);
                  onUpdateRoom({ filmColorLook: nextLook });
                }}
                className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                {VALID_FILM_COLOR_LOOKS.map((look) => (
                  <option key={look} value={look}>
                    {look}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Calm Jarvis AI Edit Director Bar (Propose-then-Apply + Undo) */}
          <div
            data-testid="jarvis-ai-edit-director"
            className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[var(--color-ink-primary)]">
                  Jarvis AI Creative Editor
                </h3>
                <p className="text-xs text-[var(--color-text-muted)]">
                  Propose-then-Apply: edits are previewed on the timeline first
                  and only written to SQLite when you click Apply Edit.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={aiEditBusy}
                  onClick={() =>
                    void handleRequestAiTimelineEdit({
                      direction: 'Auto-Edit Song to Beat',
                      ops: [
                        {
                          op: 'pace_to_song_energy',
                          intensity: 'balanced',
                        },
                      ],
                    })
                  }
                  className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  {aiEditBusy
                    ? 'Analyzing Song Energy...'
                    : 'Let Jarvis Auto-Edit Song to Beat'}
                </button>
                {lastAiEditUndo && (
                  <button
                    type="button"
                    onClick={handleUndoLastAiEdit}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-xs font-bold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    ↶ Undo Last AI Edit
                  </button>
                )}
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!aiDirectionValidation.validateOnSubmit(aiEditDirection)) {
                  return;
                }
                void handleRequestAiTimelineEdit({
                  direction: aiEditDirection.trim(),
                });
              }}
              className="flex flex-col sm:flex-row sm:items-end gap-2.5"
              noValidate
            >
              <FormField
                id="jarvis-ai-edit-direction"
                label="Plain-English Edit Direction"
                hint='Try: "Cut faster when the drums hit", "Hold longer on the opening scene", or "Use Take 2 on clip 5".'
                error={aiDirectionValidation.error}
                required
                className="flex-1 space-y-1"
              >
                {(controlProps) => (
                  <input
                    {...controlProps}
                    ref={aiDirectionValidation.inputRef}
                    type="text"
                    value={aiEditDirection}
                    onChange={(e) => {
                      setAiEditDirection(e.target.value);
                      if (aiDirectionValidation.error) {
                        aiDirectionValidation.clearError();
                      }
                    }}
                    placeholder='e.g. "Cut faster when the drums hit" or "Use Take 2 on clip 5"'
                    className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  />
                )}
              </FormField>
              <button
                type="submit"
                disabled={aiEditBusy}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--color-surface-high)] border border-[var(--color-accent-sky)]/60 hover:border-[var(--color-accent-sky)] text-xs font-bold text-[var(--color-ink-primary)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Propose AI Edit
              </button>
            </form>

            <StatusRegion variant="status" collapseWhenEmpty>
              {aiEditStatusMsg && (
                <div className="rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/50 px-3 py-2 text-xs text-[var(--color-accent-sky-ink)]">
                  {aiEditStatusMsg}
                </div>
              )}
            </StatusRegion>

            <StatusRegion variant="alert" collapseWhenEmpty>
              {aiEditErrorMsg && (
                <div className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] px-3 py-2 text-xs text-[var(--color-status-danger-ink)]">
                  {aiEditErrorMsg}
                </div>
              )}
            </StatusRegion>

            {/* Propose-then-Apply Cut Diff Card */}
            {pendingAiEdit && (
              <div
                data-testid="pending-ai-edit-card"
                className="rounded-xl bg-[var(--color-surface-canvas)] border-2 border-[#F59E0B]/70 p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="text-xs font-extrabold text-[var(--color-accent-amber-ink)]">
                      {pendingAiEdit.headline}
                    </strong>
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      Direction: “{pendingAiEdit.direction}” · Not saved to
                      SQLite yet
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleApplyPendingAiEdit}
                      className="min-h-[44px] px-4 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Apply Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingAiEdit(null);
                        setAiEditStatusMsg('Dismissed pending AI edit proposal.');
                      }}
                      className="min-h-[44px] px-3.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-xs font-bold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
                <ul className="list-disc pl-4 space-y-1 text-xs text-[var(--color-ink-primary)]">
                  {pendingAiEdit.summaryLines.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Existing Song Waveform Scrubber wired directly into Stage 6 */}
            <FilmWaveformScrubber
              audioCanPlay={audioCanPlay}
              audioIsLoading={audioIsLoading}
              waveformBars64={audioSnap.waveformBars64}
              displayDurationSec={displayDurationSec}
              onPreviewPlayhead={setPlayheadSec}
              onJumpPlayhead={handleJumpPlayhead}
            />
          </div>

          {/* Contiguous Beat-Snapped Clip Strip with Lightweight Human Overrides */}
          <div className="space-y-2.5">
            {room.filmScenes.map((sc) => {
              const activeTakeLabel =
                sc.takes?.find((t) => t.id === sc.activeTakeId)?.label ??
                'Take 1';
              const nextTakeIndex =
                activeTakeLabel === 'Take 1'
                  ? 2
                  : activeTakeLabel === 'Take 2'
                    ? 3
                    : 1;
              const pendingMatch = pendingAiEdit?.afterScenes.find(
                (p) => p.id === sc.id
              );
              const hasTimingChange =
                Boolean(pendingMatch) &&
                (Math.abs((pendingMatch?.startSec ?? 0) - sc.startSec) >= 0.01 ||
                  Math.abs((pendingMatch?.endSec ?? 0) - sc.endSec) >= 0.01);
              const pendingTakeLabel =
                pendingMatch?.takes?.find(
                  (t) => t.id === pendingMatch.activeTakeId
                )?.label ?? 'Take 1';
              const hasTakeChange =
                Boolean(pendingMatch) && pendingTakeLabel !== activeTakeLabel;
              const hasReorderChange =
                Boolean(pendingMatch) &&
                pendingMatch?.beatNumber !== sc.beatNumber;

              return (
                <div
                  key={sc.id}
                  className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 max-w-xl">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-extrabold text-[var(--color-accent-amber-ink)] tabular-nums">
                        Beat {sc.beatNumber} · {formatTimecode(sc.startSec)}–
                        {formatTimecode(sc.endSec)} · {sc.title}
                      </span>
                      {hasTimingChange && pendingMatch && (
                        <span className="px-2 py-0.5 rounded bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/50 text-[11px] font-mono text-[var(--color-accent-sky-ink)] tabular-nums">
                          Proposed: {formatTimecode(pendingMatch.startSec)}–
                          {formatTimecode(pendingMatch.endSec)}
                        </span>
                      )}
                      {hasTakeChange && (
                        <span className="px-2 py-0.5 rounded bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/50 text-[11px] font-mono text-[var(--color-accent-sky-ink)]">
                          Proposed: {pendingTakeLabel}
                        </span>
                      )}
                      {hasReorderChange && pendingMatch && (
                        <span className="px-2 py-0.5 rounded bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/50 text-[11px] font-mono text-[var(--color-accent-sky-ink)] tabular-nums">
                          Proposed: Beat {pendingMatch.beatNumber}
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] tabular-nums ${
                          audioManifest?.hasPlayableAudio
                            ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-healthy)]/60 text-[var(--color-status-ok-ink)]'
                            : 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                        }`}
                      >
                        {audioManifest?.hasPlayableAudio
                          ? `${audioManifest.stemScore?.bpm ?? room.bpm} BPM Audio Synced · ${sc.shotScale}`
                          : `${room.bpm} BPM Target · Audio Not Loaded · ${sc.shotScale}`}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--color-ink-primary)]">
                      {sc.continuityLock}
                    </p>
                  </div>

                  {/* Lightweight Human Overrides: Take Picker + -1/+1 Beat Nudge + Split on Beat */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CompactPillButton
                      type="button"
                      onClick={() =>
                        handleManualClipOverride(
                          [
                            {
                              op: 'select_clip_take',
                              beatNumber: sc.beatNumber,
                              takeIndex: nextTakeIndex,
                            },
                          ],
                          `Switch Beat ${sc.beatNumber} to Take ${nextTakeIndex}`
                        )
                      }
                      srContext={`for Beat ${sc.beatNumber}, cycle active take`}
                      className="rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-[11px] font-bold text-[var(--color-ink-primary)]"
                    >
                      {activeTakeLabel}
                    </CompactPillButton>
                    <CompactPillButton
                      type="button"
                      onClick={() =>
                        handleManualClipOverride(
                          [
                            {
                              op: 'nudge_cut_beats',
                              beatNumber: sc.beatNumber,
                              deltaBeats: -1,
                            },
                          ],
                          `Nudge Beat ${sc.beatNumber} by -1 beat`
                        )
                      }
                      srContext={`for Beat ${sc.beatNumber}, nudge cut earlier`}
                      className="rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-[11px] font-mono font-bold text-[var(--color-ink-primary)]"
                    >
                      -1 Beat
                    </CompactPillButton>
                    <CompactPillButton
                      type="button"
                      onClick={() =>
                        handleManualClipOverride(
                          [
                            {
                              op: 'nudge_cut_beats',
                              beatNumber: sc.beatNumber,
                              deltaBeats: 1,
                            },
                          ],
                          `Nudge Beat ${sc.beatNumber} by +1 beat`
                        )
                      }
                      srContext={`for Beat ${sc.beatNumber}, nudge cut later`}
                      className="rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-[11px] font-mono font-bold text-[var(--color-ink-primary)]"
                    >
                      +1 Beat
                    </CompactPillButton>
                    <CompactPillButton
                      type="button"
                      onClick={() =>
                        handleManualClipOverride(
                          [
                            {
                              op: 'split_clip_at_beat',
                              beatNumber: sc.beatNumber,
                            },
                          ],
                          `Split Beat ${sc.beatNumber} on beat`
                        )
                      }
                      srContext={`for Beat ${sc.beatNumber}`}
                      className="rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] hover:border-[#F59E0B] text-[11px] font-bold text-[var(--color-accent-amber-ink)]"
                    >
                      Split on Beat
                    </CompactPillButton>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Local FFmpeg Full-Song Dual-Master (.MP4) Stitcher */}
          <div
            data-testid="stage6-dual-master-stitcher"
            className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-4 space-y-3"
          >
            <StatusRegion variant="alert" collapseWhenEmpty>
              {mastersFetchError && (
                <div
                  data-testid="stage6-masters-fetch-error"
                  className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-status-danger-ink)]"
                >
                  {mastersFetchError}
                </div>
              )}
            </StatusRegion>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[var(--color-ink-primary)]">
                  Local FFmpeg Full-Song Dual-Master Stitcher (.MP4)
                </h3>
                <p className="text-xs text-[var(--color-text-muted)]">
                  Stitches rendered timeline clips + shared Ruskin-safe color
                  grade (&le; 0.84) + master song audio into real `.mp4` files.
                  Fails closed if any clip is unrendered or FFmpeg is missing.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={stitchBusyAspect !== null}
                  onClick={() => void handleStitchMaster('16:9')}
                  className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  {stitchBusyAspect === '16:9'
                    ? 'Stitching 16:9 .MP4...'
                    : 'Stitch 16:9 Master (.MP4)'}
                </button>
                <button
                  type="button"
                  disabled={stitchBusyAspect !== null}
                  onClick={() => void handleStitchMaster('9:16')}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--color-surface-canvas)] border border-[var(--color-accent-sky)]/70 hover:border-[var(--color-accent-sky)] text-xs font-bold text-[var(--color-accent-sky-ink)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                >
                  {stitchBusyAspect === '9:16'
                    ? 'Stitching 9:16 .MP4...'
                    : 'Stitch 9:16 Master (.MP4)'}
                </button>
              </div>
            </div>

            <StatusRegion variant="status" collapseWhenEmpty>
              {stitchStatusMsg && (
                <div className="rounded-lg bg-[var(--color-status-ok-bg)] border border-[var(--color-status-healthy)]/60 px-3 py-2 text-xs text-[var(--color-status-ok-ink)]">
                  {stitchStatusMsg}
                </div>
              )}
            </StatusRegion>

            <StatusRegion variant="alert" collapseWhenEmpty>
              {stitchErrorMsg && (
                <div className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] px-3 py-2 text-xs text-[var(--color-status-danger-ink)]">
                  {stitchErrorMsg}
                </div>
              )}
            </StatusRegion>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* 16:9 Master Output Slot */}
              {(() => {
                const master16x9 = stitchedMasters.master16x9;
                const master16x9StreamUrl = formatMasterStreamUrl(master16x9);
                const master16x9DownloadUrl = formatMasterStreamUrl(
                  master16x9,
                  { download: true }
                );
                return (
                  <div className="rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-xs font-bold text-[var(--color-ink-primary)]">
                        16:9 Cinema Master (master-16x9.mp4)
                      </strong>
                      {master16x9 && master16x9DownloadUrl ? (
                        <a
                          href={master16x9DownloadUrl}
                          download={master16x9.fileName}
                          className="min-h-[44px] px-3 inline-flex items-center rounded-lg bg-[var(--color-status-ok-bg)] border border-[var(--color-status-healthy)]/60 text-xs font-bold text-[var(--color-status-ok-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                        >
                          ⬇ Download .MP4
                        </a>
                      ) : (
                        <span className="text-[11px] text-[var(--color-text-muted)]">
                          Not stitched yet
                        </span>
                      )}
                    </div>
                    {master16x9 && master16x9StreamUrl ? (
                      <MasterVideoPlayer
                        src={master16x9StreamUrl}
                        label="16:9 Cinema Master stitched video"
                        aspect="16:9"
                        captionUrl={formatMasterCaptionUrl(master16x9.caption)}
                        captionFileName={master16x9.caption?.fileName ?? null}
                        captionUploading={captionUploading}
                        captionError={captionErrorMsg}
                        onUploadCaptions={handleUploadMasterCaptions}
                        onDownloadStarterTemplate={
                          handleDownloadStarterVttTemplate
                        }
                        videoClassName="w-full aspect-video rounded-lg bg-black border border-[var(--border-hairline)]"
                      />
                    ) : (
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Unrendered — render timeline clips and click “Stitch 16:9
                        Master (.MP4)” to assemble a playable video.
                      </p>
                    )}
                  </div>
                );
              })()}

              {/* 9:16 Master Output Slot */}
              {(() => {
                const master9x16 = stitchedMasters.master9x16;
                const master9x16StreamUrl = formatMasterStreamUrl(master9x16);
                const master9x16DownloadUrl = formatMasterStreamUrl(
                  master9x16,
                  { download: true }
                );
                return (
                  <div className="rounded-lg bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-xs font-bold text-[var(--color-ink-primary)]">
                        9:16 Vertical Master (master-9x16.mp4)
                      </strong>
                      {master9x16 && master9x16DownloadUrl ? (
                        <a
                          href={master9x16DownloadUrl}
                          download={master9x16.fileName}
                          className="min-h-[44px] px-3 inline-flex items-center rounded-lg bg-[var(--color-status-ok-bg)] border border-[var(--color-status-healthy)]/60 text-xs font-bold text-[var(--color-status-ok-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                        >
                          ⬇ Download .MP4
                        </a>
                      ) : (
                        <span className="text-[11px] text-[var(--color-text-muted)]">
                          Not stitched yet
                        </span>
                      )}
                    </div>
                    {master9x16 && master9x16StreamUrl ? (
                      <MasterVideoPlayer
                        src={master9x16StreamUrl}
                        label="9:16 Vertical Master stitched video"
                        aspect="9:16"
                        captionUrl={formatMasterCaptionUrl(master9x16.caption)}
                        captionFileName={master9x16.caption?.fileName ?? null}
                        captionUploading={captionUploading}
                        captionError={captionErrorMsg}
                        onUploadCaptions={handleUploadMasterCaptions}
                        onDownloadStarterTemplate={
                          handleDownloadStarterVttTemplate
                        }
                        videoClassName="w-full max-w-[200px] mx-auto aspect-[9/16] rounded-lg bg-black border border-[var(--border-hairline)] block"
                      />
                    ) : (
                      <p className="text-xs text-[var(--color-text-muted)]">
                        Unrendered — capture native 9:16 (FOV 40) clips and click
                        “Stitch 9:16 Master (.MP4)” to assemble a playable vertical
                        master.
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </section>
      )}

      {/* =====================================================================
          STAGE 7 — SIDE-BY-SIDE DUAL NATIVE MASTERS (16:9 4K + 9:16 SHORTS)
         ===================================================================== */}
      {room.activeStage === 7 && (() => {
        const totalScenes = room.filmScenes.length;
        const queuedScenesCount = room.filmScenes.filter(
          (sc) => sc.criticStatus === 'queued_runpod'
        ).length;
        const auditedPassCount = room.filmScenes.filter(
          (sc) =>
            sc.criticStatus === 'verified' ||
            (sc.criticStatus === 'queued_runpod' &&
              sc.criticScore !== null &&
              sc.criticScore >= 88)
        ).length;
        const needsFixScenesCount = room.filmScenes.filter(
          (sc) => sc.criticStatus === 'needs_fix'
        ).length;
        const allScenesVerified =
          totalScenes > 0 &&
          auditedPassCount === totalScenes &&
          needsFixScenesCount === 0;
        const stage7StatusBadge = allScenesVerified
          ? {
              className:
                'bg-[var(--color-status-ok-bg)] border-[var(--color-status-healthy)]/60 text-[var(--color-status-ok-ink)]',
              label: `Audits Passed (${auditedPassCount}/${totalScenes})${
                queuedScenesCount > 0 ? ` · ${queuedScenesCount} Queued` : ''
              } · Silent Acting ${
                room.teaMix.silentActingLocked ? 'ON' : 'OFF'
              }`,
            }
          : needsFixScenesCount > 0
            ? {
                className:
                  'bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)]',
                label: `Needs Fix (${needsFixScenesCount} scene${
                  needsFixScenesCount === 1 ? '' : 's'
                }) · ${auditedPassCount}/${totalScenes} Audited`,
              }
            : queuedScenesCount > 0
              ? {
                  className:
                    'bg-[var(--color-accent-sky-bg)] border-[var(--color-accent-sky)]/60 text-[var(--color-accent-sky-ink)]',
                  label: `Queued (${queuedScenesCount}/${totalScenes}) · ${auditedPassCount}/${totalScenes} Critic-Audited`,
                }
              : {
                  className:
                    'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-text-muted)]',
                  label: `Unverified · ${auditedPassCount}/${totalScenes} Scenes Audited (Run Blind Critic & 3D Capture)`,
                };

        const hasValidMaster16x9 = isValidStitchedMasterReceipt(
          stitchedMasters.master16x9,
          '16:9'
        );
        const hasValidMaster9x16 = isValidStitchedMasterReceipt(
          stitchedMasters.master9x16,
          '9:16'
        );
        const readyMasterCount =
          (hasValidMaster16x9 ? 1 : 0) + (hasValidMaster9x16 ? 1 : 0);
        const canSignOffStage7 = canApproveFilmStage7({
          studioId: room.studioId,
          stitchedMasters,
        });

        return (
        <section
          data-stage-panel="7"
          aria-label="Stage 7 — Dual Native Masters 16:9 4K Cinema and 9:16 Vertical Shorts"
          className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-[var(--color-ink-primary)]">
                Dual Native Master Screening Room — {room.projectTitle}
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Target dual-camera master framing (16:9 4K + 9:16 vertical) ·{' '}
                {room.vaultEntities.length} World Bible sheets ·{' '}
                {room.filmScenes.length} scenes · Silent Acting{' '}
                {room.teaMix.silentActingLocked ? 'ON' : 'OFF'}.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="stage7-blocked-badge"
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold tabular-nums ${
                  canSignOffStage7
                    ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-healthy)]/60 text-[var(--color-status-ok-ink)]'
                    : 'bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)]'
                }`}
              >
                {canSignOffStage7
                  ? 'Stage 7 Ready · 2/2 Stitched Masters Ready'
                  : `Stage 7 Blocked · ${readyMasterCount}/2 Stitched Masters Ready`}
              </span>
              <span
                data-testid="stage7-verification-banner"
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold tabular-nums ${stage7StatusBadge.className}`}
              >
                {stage7StatusBadge.label}
              </span>
            </div>
          </div>

          <StatusRegion variant="alert" collapseWhenEmpty>
            {mastersFetchError && (
              <div
                data-testid="stage7-masters-fetch-error"
                className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-status-danger-ink)]"
              >
                {mastersFetchError}
              </div>
            )}
          </StatusRegion>

          {/* Slim Horizontal Missing-Masters Checklist Banner */}
          <div
            data-testid="stage7-missing-masters-checklist"
            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)]"
          >
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-xs">
              <div className="inline-flex items-center gap-2 text-[var(--color-ink-primary)]">
                {hasValidMaster16x9 ? (
                  <svg
                    aria-hidden="true"
                    className="w-4 h-4 text-[var(--color-status-ok-ink)] shrink-0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M9 12l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  <svg
                    aria-hidden="true"
                    className="w-4 h-4 text-[var(--color-status-danger-ink)] shrink-0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M15 9l-6 6m0-6l6 6" strokeLinecap="round" />
                  </svg>
                )}
                <span>
                  16:9 4K Master:{' '}
                  <span
                    className={`font-semibold ${
                      hasValidMaster16x9
                        ? 'text-[var(--color-status-ok-ink)]'
                        : 'text-[var(--color-status-danger-ink)]'
                    }`}
                  >
                    {hasValidMaster16x9 ? 'Stitched on disk' : 'Not stitched on disk'}
                  </span>
                </span>
              </div>
              <div className="inline-flex items-center gap-2 text-[var(--color-ink-primary)]">
                {hasValidMaster9x16 ? (
                  <svg
                    aria-hidden="true"
                    className="w-4 h-4 text-[var(--color-status-ok-ink)] shrink-0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M9 12l2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  <svg
                    aria-hidden="true"
                    className="w-4 h-4 text-[var(--color-status-danger-ink)] shrink-0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M15 9l-6 6m0-6l6 6" strokeLinecap="round" />
                  </svg>
                )}
                <span>
                  9:16 Vertical Master:{' '}
                  <span
                    className={`font-semibold ${
                      hasValidMaster9x16
                        ? 'text-[var(--color-status-ok-ink)]'
                        : 'text-[var(--color-status-danger-ink)]'
                    }`}
                  >
                    {hasValidMaster9x16 ? 'Stitched on disk' : 'Not stitched on disk'}
                  </span>
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onUpdateRoom({ activeStage: 6 })}
              className="min-h-[44px] inline-flex items-center justify-center px-3.5 rounded-lg bg-[var(--color-surface-low)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-semibold text-[var(--color-ink-primary)] transition-colors shrink-0 studio-focus-ring"
            >
              Return to Stage 6 Stitcher
            </button>
          </div>

          {/* Side-by-Side 16:9 Master Video A + 9:16 Master Video B */}
          <div
            data-theme="dark"
            className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-center bg-[#09090B] rounded-2xl border border-[#252530] p-4"
          >
            {/* Master Video A: 16:9 4K Cinema (FOV 32–35) */}
            {(() => {
              const master16x9 = stitchedMasters.master16x9;
              const master16x9StreamUrl = formatMasterStreamUrl(master16x9);
              const master16x9DownloadUrl = formatMasterStreamUrl(master16x9, {
                download: true,
              });
              return (
                <div className="xl:col-span-8 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-xs font-extrabold text-[#FEF3C7]">
                      Master Video A · 16:9 4K Cinema Master (3840×2160 · FOV 34)
                    </strong>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono text-[#38BDF8]">
                        {master16x9 && master16x9StreamUrl
                          ? `Stitched .MP4 Ready (${Math.max(1, Math.round(master16x9.sizeBytes / 1024))} KB)`
                          : 'Unrendered · No 16:9 Master on Disk'}
                      </span>
                      {master16x9 && master16x9DownloadUrl && (
                        <a
                          href={master16x9DownloadUrl}
                          download={master16x9.fileName}
                          className="min-h-[44px] px-3 inline-flex items-center rounded-lg bg-[#0E221B] border border-[#34D399]/60 text-[11px] font-bold text-[#D1FAE5] studio-focus-ring"
                        >
                          ⬇ Download 16:9 .MP4
                        </a>
                      )}
                    </div>
                  </div>
                  {master16x9 && master16x9StreamUrl ? (
                    <MasterVideoPlayer
                      src={master16x9StreamUrl}
                      label="Master Video A 16:9 4K Cinema Master"
                      aspect="16:9"
                      captionUrl={formatMasterCaptionUrl(master16x9.caption)}
                      captionFileName={master16x9.caption?.fileName ?? null}
                      captionUploading={captionUploading}
                      captionError={captionErrorMsg}
                      onUploadCaptions={handleUploadMasterCaptions}
                      onDownloadStarterTemplate={
                        handleDownloadStarterVttTemplate
                      }
                      videoFrameClassName="relative aspect-video w-full rounded-xl overflow-hidden border-2 border-[#F59E0B]/60 bg-black"
                      videoClassName="w-full h-full object-contain bg-black"
                    />
                  ) : (
                    <div
                      data-testid="stage7-empty-master-16x9"
                      className="relative aspect-video w-full rounded-xl bg-[#0a0b0e] border border-[#1d2028] shadow-inner flex flex-col items-center justify-center p-6 text-center"
                    >
                      <div
                        aria-hidden="true"
                        className="w-12 h-12 rounded-xl bg-[#111319] border border-[#222530] flex items-center justify-center mb-3 text-[#A1A1AA]"
                      >
                        <svg
                          className="w-6 h-6"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          viewBox="0 0 24 24"
                        >
                          <rect height="16" rx="2" width="20" x="2" y="4" />
                          <path d="M7 4v16M17 4v16M2 8h5M17 8h5M2 12h20M2 16h5M17 16h5" />
                        </svg>
                      </div>
                      <h3 className="text-sm font-semibold text-[#E5E7EB]">
                        No 16:9 Stitched Master on Disk
                      </h3>
                      <p className="mt-1 text-xs text-[#A1A1AA] max-w-sm">
                        Stitch Beat 1–{room.filmScenes.length} renders in Stage 6 before Stage 7 sign-off.
                      </p>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Master Video B: 9:16 Vertical (Stitched .MP4 or Unrendered Empty Frame) */}
            {(() => {
              const master9x16 = stitchedMasters.master9x16;
              const master9x16StreamUrl = formatMasterStreamUrl(master9x16);
              const master9x16DownloadUrl = formatMasterStreamUrl(master9x16, {
                download: true,
              });
              return (
                <div className="xl:col-span-4 flex flex-col items-center space-y-2">
                  <div className="w-full flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-xs font-extrabold text-[#38BDF8]">
                      Master Video B · 9:16 Vertical (1080×1920 · FOV 40)
                    </strong>
                    <span className="text-[10px] font-mono text-[#A1A1AA]">
                      {master9x16 && master9x16StreamUrl
                        ? 'Stitched 9:16 .MP4 Ready'
                        : 'Unrendered · Awaiting 9:16 Stitch'}
                    </span>
                  </div>
                  {master9x16 && master9x16StreamUrl ? (
                    <MasterVideoPlayer
                      src={master9x16StreamUrl}
                      label="Master Video B 9:16 Vertical Master"
                      aspect="9:16"
                      captionUrl={formatMasterCaptionUrl(master9x16.caption)}
                      captionFileName={master9x16.caption?.fileName ?? null}
                      captionUploading={captionUploading}
                      captionError={captionErrorMsg}
                      onUploadCaptions={handleUploadMasterCaptions}
                      onDownloadStarterTemplate={
                        handleDownloadStarterVttTemplate
                      }
                      compact
                      containerClassName="w-full space-y-2"
                      videoFrameClassName="relative w-full max-w-[225px] mx-auto aspect-[9/16] rounded-2xl overflow-hidden border-2 border-[#38BDF8]/70 bg-[#0D0D12]"
                      videoClassName="w-full h-full object-contain bg-black"
                    />
                  ) : (
                    <div
                      data-testid="stage7-empty-master-9x16"
                      className="relative w-full max-w-[225px] aspect-[9/16] rounded-2xl bg-[#0a0b0e] border border-[#1d2028] shadow-inner p-3 flex items-center justify-center"
                    >
                      {/* Dedicated Mobile UI Safe Box Overlay */}
                      <div className="w-full h-full rounded-xl border border-dashed border-[#38BDF8]/55 relative flex flex-col items-center justify-center p-4 text-center">
                        <span className="absolute top-3 left-3 px-2 py-0.5 rounded bg-[#0d1117]/90 border border-[#38BDF8]/35 text-[10px] font-mono font-semibold tracking-wider text-[#BAE6FD] uppercase">
                          FOV 40 · MOBILE SAFE BOX
                        </span>
                        <span className="text-xs font-semibold text-[#E5E7EB] leading-snug">
                          No 9:16 Stitched Master on Disk
                        </span>
                      </div>
                    </div>
                  )}
                  {master9x16 && master9x16DownloadUrl && (
                    <a
                      href={master9x16DownloadUrl}
                      download={master9x16.fileName}
                      className="min-h-[44px] px-3.5 inline-flex items-center rounded-lg bg-[#0E221B] border border-[#34D399]/60 text-[11px] font-bold text-[#D1FAE5] studio-focus-ring"
                    >
                      ⬇ Download 9:16 .MP4
                    </a>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onOpenLive3DStage}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--color-surface-container)] border border-[var(--color-accent-sky)]/60 text-xs font-bold text-[var(--color-accent-sky-ink)] studio-focus-ring"
              >
                Open Live 3D Stage &amp; Record Instant .WebM →
              </button>
              <button
                type="button"
                disabled={shotPackBundleBusy}
                onClick={() => {
                  void handleExportAllShotPacksBundle('stage7');
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] hover:border-[#F59E0B] text-xs font-bold text-[var(--color-accent-amber-ink)] disabled:opacity-50 studio-focus-ring"
              >
                {shotPackBundleBusy
                  ? 'Hydrating Shot Packs…'
                  : '⬇ Download Complete Production Shot Pack (.JSON)'}
              </button>
            </div>

            <div className="flex flex-col items-end gap-1">
              <button
                type="button"
                data-testid="stage7-signoff-button"
                disabled={!canSignOffStage7}
                aria-disabled={!canSignOffStage7}
                aria-describedby={
                  !canSignOffStage7 ? 'stage7-signoff-blocked-reason' : undefined
                }
                onClick={() => {
                  if (canSignOffStage7) {
                    handleApproveCurrentStageWithFlush();
                  }
                }}
                className={`min-h-[44px] px-5 rounded-xl text-xs font-extrabold studio-focus-ring ${
                  canSignOffStage7
                    ? 'bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] cursor-pointer'
                    : 'bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-[var(--color-text-muted)] cursor-not-allowed opacity-75'
                }`}
              >
                {canSignOffStage7
                  ? 'Sign Off Final 4K + 9:16 Masters ✓'
                  : 'Sign Off Blocked'}
              </button>
              {!canSignOffStage7 && (
                <span
                  id="stage7-signoff-blocked-reason"
                  className="text-[11px] font-medium text-[var(--color-status-danger-ink)]"
                >
                  Requires both stitched 16:9 and 9:16 .MP4 masters on disk.
                </span>
              )}
            </div>
          </div>

          <StatusRegion variant="alert" collapseWhenEmpty>
            {stage7BundleError && (
              <div
                data-testid="stage7-bundle-export-error"
                className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] px-3.5 py-2.5 text-xs text-[var(--color-status-danger-ink)]"
              >
                {stage7BundleError}
              </div>
            )}
          </StatusRegion>
        </section>
        );
      })()}

      {/* =====================================================================
          NON-DESTRUCTIVE REVIEW BOUNCE-BACK (STAGES 2..7)
         ===================================================================== */}
      {room.activeStage > 1 && (
        <details className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5">
          <summary className="cursor-pointer text-xs font-bold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] min-h-[44px] flex items-center justify-between studio-focus-ring">
            <span>
              Send Revision Note to an Earlier Stage (Non-Destructive — Keeps
              All {room.vaultEntities.length} Saved Vault Sheets)
            </span>
            <span className="text-[11px] text-[var(--color-accent-sky-ink)]">Safe Re-Open</span>
          </summary>
          <div className="pt-3 flex flex-wrap items-start gap-2">
            <div className="space-y-1">
              <label
                htmlFor="film-bounce-stage"
                className="block text-xs font-semibold text-[var(--color-text-muted)]"
              >
                Return to Stage
              </label>
              <select
                id="film-bounce-stage"
                value={bounceTargetStage}
                onChange={(e) => setBounceTargetStage(Number(e.target.value))}
                className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
              >
                {STUDIO_STAGE_DEFINITIONS.film
                  .filter((s) => s.stage < room.activeStage)
                  .map((s) => (
                    <option key={s.stage} value={s.stage}>
                      {s.shortLabel}
                    </option>
                  ))}
              </select>
            </div>
            <FormField
              id="film-bounce-note"
              label="Revision Note"
              required
              error={bounceNoteValidation.error}
              className="flex-1 min-w-[220px] space-y-1"
            >
              {(controlProps) => (
                <input
                  ref={bounceNoteValidation.inputRef}
                  {...controlProps}
                  type="text"
                  value={bounceNote}
                  onChange={(e) => {
                    setBounceNote(e.target.value);
                    if (bounceNoteValidation.error) {
                      bounceNoteValidation.clearError();
                    }
                  }}
                  placeholder="What should we adjust in that earlier stage?"
                  className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-canvas)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
                />
              )}
            </FormField>
            <button
              type="button"
              onClick={() => {
                if (!bounceNoteValidation.validateOnSubmit(bounceNote)) return;
                onBounceBackStage(bounceTargetStage, bounceNote.trim());
                setBounceNote('');
              }}
              className="sm:mt-5 min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              Re-Open Stage With Note ↩
            </button>
          </div>
        </details>
      )}

      {/* Art Style Sample Preview Modal */}
      <ModalDialog
        open={Boolean(sampleModalStyle)}
        onClose={() => setSampleModalStyle(null)}
        ariaLabelledBy="art-style-sample-title"
        backdropClassName="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
        panelClassName="w-full max-w-2xl rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4"
      >
        {sampleModalStyle && (
          <>
            <div className="flex items-center justify-between gap-3">
              <h2
                id="art-style-sample-title"
                className="text-base font-bold text-[var(--color-ink-primary)]"
              >
                {sampleModalStyle.title} — Look-Dev Sample
              </h2>
              <button
                type="button"
                onClick={() => setSampleModalStyle(null)}
                className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-xs font-bold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Close Sample
              </button>
            </div>
            {sampleModalStyle.previewUrl ? (
              <img
                src={sampleModalStyle.previewUrl}
                alt={sampleModalStyle.title}
                referrerPolicy="no-referrer"
                className="w-full aspect-video object-cover rounded-xl border border-[var(--border-hairline)]"
              />
            ) : (
              <div className="w-full aspect-video rounded-xl border border-[var(--border-hairline)] bg-[var(--color-surface-lowest)] flex flex-col items-center justify-center gap-1.5 px-6 text-center">
                <span className="text-sm font-semibold text-[var(--color-ink-primary)]">
                  No preview image rendered yet
                </span>
                <span className="text-xs text-[var(--color-text-muted)]">
                  Prompt rules are saved locally. Render a look-dev frame on RunPod or attach a reference image to preview.
                </span>
              </div>
            )}
            <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
              {sampleModalStyle.mediumPrompt}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  onUpdateRoom({ lockedStyleId: sampleModalStyle.id });
                  setSampleModalStyle(null);
                }}
                className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-[#F59E0B] text-[#09090B] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                ✓ Lock This Art Style Pack
              </button>
            </div>
          </>
        )}
      </ModalDialog>

      {/* Pop-Out Full 12-Beat Story & Continuity Blueprint Reader Modal */}
      <ModalDialog
        open={popOutReaderOpen}
        onClose={handleClosePopOutReader}
        ariaLabelledBy="film-popout-title"
        backdropClassName="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        panelClassName="w-full max-w-2xl rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4 max-h-[85vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-3">
          <h2
            id="film-popout-title"
            className="text-base font-bold text-[var(--color-ink-primary)]"
          >
            Full {room.filmScenes.length}-Beat Production Blueprint — {room.projectTitle}
          </h2>
          <button
            type="button"
            onClick={handleClosePopOutReader}
            className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
          >
            Close Reader
          </button>
        </div>
        <BufferedStoryTextarea
          rows={6}
          value={room.storyOrConceptText}
          onCommit={commitStoryOrConceptText}
          ariaLabel="Full story and visual continuity script"
          className="w-full rounded-xl bg-[var(--color-surface-canvas)] border border-border-control p-3.5 text-sm text-[var(--color-ink-primary)] leading-relaxed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
        />
        <div className="space-y-2">
          <strong className="text-xs font-bold text-[var(--color-accent-amber-ink)] tabular-nums">
            {room.filmScenes.length}-Beat Chronological Continuity Map (0:00 →{' '}
            {formatTimecode(displayDurationSec)})
          </strong>
          {room.filmScenes.map((sc) => (
            <div
              key={sc.id}
              className="p-2.5 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-xs space-y-0.5"
            >
              <strong className="text-[var(--color-accent-amber-ink)] tabular-nums">
                Beat {sc.beatNumber} ({formatTimecode(sc.startSec)}–
                {formatTimecode(sc.endSec)}) · {sc.title}
              </strong>
              <p className="text-[var(--color-ink-primary)]">{sc.directorPrompt}</p>
              <p className="text-[11px] text-[var(--color-status-ok-ink)]">
                {sc.shotScale} · {sc.cameraMove} · VACE {sc.vaceStrength}
              </p>
            </div>
          ))}
        </div>
      </ModalDialog>
    </StudioPageShell>
  );
}

export const FilmStudioWorkspace = React.memo(FilmStudioWorkspaceImpl);
FilmStudioWorkspace.displayName = 'FilmStudioWorkspace';
