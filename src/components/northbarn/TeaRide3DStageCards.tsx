import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ImportedGlbAsset } from '../../engine/importedGlbStore';
import type { SemanticGenome } from '../../engine/semanticGenome';
import {
  evaluateFilmSceneContinuity,
  type ArtStylePackCard,
  type FilmSceneBlockCard,
  type IsolatedStudioRoomState,
  type TeaStemMixLevels,
} from '../../hub/northBarnStudioStore';
import {
  getPlayheadSec,
  setPlayheadSec,
  subscribe as subscribeFilmPlayhead,
  useFilmPlayheadSec,
} from '../../hub/filmPlayheadStore';
import type { StemLaneId } from '../../hub/projectMediaStore';
import {
  uploadBeatSnapBundleToVault,
  uploadControlVideoToDisk,
} from '../../hub/filmMediaOffload';
import { computeEffectiveStemGains } from '../../hub/studioAudioPlayer';
import type { CinemaStageConfig } from '../../world/cinemaStageStudio';
import {
  createTeaRide3DStageController,
  type Beat3DSnapBundle,
  type CaptureAspect,
  type RecordedBeatControlVideo,
  type TeaRide3DStageController,
} from '../../world/teaRide3DStageBaker';
import type { RunpodUiState } from '../../cloud-gpu/runpodStatus';
import { StatusRegion } from '../ui/StatusRegion';
import { ControlVideoPreview } from '../ui/ControlVideoPreview';
import { VaultImage } from './VaultImage';
import { useBufferedValue } from '../../hooks/useBufferedValue';

export interface TeaRide3DStageCardsProps {
  room: IsolatedStudioRoomState;
  driveConnected?: boolean;
  runpodConfigured: boolean;
  /** Honest RunPod state from /api/runpod/config-status. */
  runpodState?: RunpodUiState;
  runpodRunningPods?: number;
  stageConfig?: CinemaStageConfig;
  customActorGenome?: SemanticGenome | null;
  importedGlb?: ImportedGlbAsset | null;
  markGlbSlots?: Record<string, ImportedGlbAsset>;
  hasAllFourStems?: boolean;
  stemEnvelopes44?: Record<StemLaneId, number[]> | null;
  onOpenRunpodGpu?: () => void;
  onUpdateScene: (
    beatNumber: number,
    patch: Partial<FilmSceneBlockCard>
  ) => void;
  onSeekPlayhead: (sec: number) => void;
  onOpenLive3DStage: () => void;
  onExportOrQueueShotPack: (
    scene: FilmSceneBlockCard,
    mode: 'download_and_runpod'
  ) => Promise<string>;
}

export interface RefLike<T> {
  current: T;
}

export interface BakeTimerApi<TTimerId = number> {
  setTimeout: (cb: () => void, delayMs: number) => TTimerId;
  clearTimeout: (id: TTimerId) => void;
}

export interface ChunkedStageBakeOptions<
  TScene extends { beatNumber: number },
  TBundle,
  TTimerId = number,
> {
  generationRef: RefLike<number>;
  timerIdRef: RefLike<TTimerId | null>;
  getController: () => {
    bakeBeatSnaps: (
      scene: TScene,
      opts?: { restoreMaster?: boolean }
    ) => TBundle;
    restoreMasterFrame?: () => void;
  } | null;
  getScenes: () => readonly TScene[];
  onPatchBatch: (patchBatch: Record<number, TBundle>) => void;
  timers: BakeTimerApi<TTimerId>;
  chunkSize?: number;
  chunkDelayMs?: number;
  initialDelayMs?: number;
}

const browserBakeTimers: BakeTimerApi<number> = {
  setTimeout: (cb, delayMs) => window.setTimeout(cb, delayMs),
  clearTimeout: (id) => window.clearTimeout(id),
};

export function cancelPendingStageBake<TTimerId>(
  generationRef: RefLike<number>,
  timerIdRef: RefLike<TTimerId | null>,
  timers: Pick<BakeTimerApi<TTimerId>, 'clearTimeout'>
): number {
  generationRef.current += 1;
  if (timerIdRef.current !== null) {
    timers.clearTimeout(timerIdRef.current);
    timerIdRef.current = null;
  }
  return generationRef.current;
}

export function shouldSkipInitialCastSync(
  skipInitialCastSyncRef: RefLike<boolean>
): boolean {
  if (skipInitialCastSyncRef.current) {
    skipInitialCastSyncRef.current = false;
    return true;
  }
  return false;
}

export function scheduleChunkedStageBake<
  TScene extends { beatNumber: number },
  TBundle,
  TTimerId = number,
>({
  generationRef,
  timerIdRef,
  getController,
  getScenes,
  onPatchBatch,
  timers,
  chunkSize = 3,
  chunkDelayMs = 24,
  initialDelayMs = 0,
}: ChunkedStageBakeOptions<TScene, TBundle, TTimerId>): number {
  const generation = cancelPendingStageBake(generationRef, timerIdRef, timers);
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));

  const startChunks = () => {
    if (generationRef.current !== generation) return;
    const ctrl = getController();
    if (!ctrl) return;
    const list = getScenes();
    let index = 0;

    const stepChunk = () => {
      if (generationRef.current !== generation) return;
      const activeCtrl = getController();
      if (!activeCtrl || index >= list.length) return;
      const patchBatch: Record<number, TBundle> = {};
      const endIdx = Math.min(list.length, index + safeChunkSize);
      let bakedInChunk = 0;
      for (; index < endIdx; index++) {
        if (generationRef.current !== generation) return;
        const sc = list[index]!;
        patchBatch[sc.beatNumber] = activeCtrl.bakeBeatSnaps(sc, {
          restoreMaster: false,
        });
        bakedInChunk += 1;
      }
      if (generationRef.current !== generation) return;
      if (bakedInChunk > 0) {
        activeCtrl.restoreMasterFrame?.();
      }
      onPatchBatch(patchBatch);
      if (index < list.length && generationRef.current === generation) {
        timerIdRef.current = timers.setTimeout(() => {
          if (generationRef.current !== generation) return;
          timerIdRef.current = null;
          stepChunk();
        }, chunkDelayMs);
      }
    };

    stepChunk();
  };

  if (initialDelayMs > 0) {
    timerIdRef.current = timers.setTimeout(() => {
      if (generationRef.current !== generation) return;
      timerIdRef.current = null;
      startChunks();
    }, initialDelayMs);
  } else {
    startChunks();
  }

  return generation;
}

export interface ParsedBlindCriticPayload {
  ok: true;
  passed: boolean;
  score: number | null;
  summary: string;
  model: string;
}

export interface InvalidBlindCriticPayload {
  ok: false;
  error: string;
}

/**
 * Strictly validates the JSON body returned by POST /api/jarvis/critic-scene
 * so malformed HTTP 200 responses fail closed as needs_fix errors instead of
 * displaying a neutral audit completion banner.
 */
export function parseBlindCriticResponsePayload(
  raw: unknown
): ParsedBlindCriticPayload | InvalidBlindCriticPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      error: 'Blind Continuity Critic returned a malformed JSON payload.',
    };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.passed !== 'boolean') {
    return {
      ok: false,
      error:
        'Blind Continuity Critic response is missing a valid boolean "passed" verdict.',
    };
  }
  const summary =
    typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (!summary) {
    return {
      ok: false,
      error:
        'Blind Continuity Critic response is missing a non-empty audit "summary".',
    };
  }
  if (
    obj.score !== undefined &&
    obj.score !== null &&
    (typeof obj.score !== 'number' || !Number.isFinite(obj.score))
  ) {
    return {
      ok: false,
      error:
        'Blind Continuity Critic response returned an invalid numeric "score".',
    };
  }
  return {
    ok: true,
    passed: obj.passed,
    score:
      typeof obj.score === 'number' && Number.isFinite(obj.score)
        ? obj.score
        : null,
    summary,
    model:
      typeof obj.model === 'string' && obj.model.trim().length > 0
        ? obj.model.trim()
        : 'unknown model',
  };
}

const DEFAULT_LOCKED_STYLE_TITLE = 'Mythic Oil & Chiaroscuro';

/**
 * Resolves the locked Art Style Pack title matching the Shot Pack builder
 * lookup in src/hub/northBarnStudioStore.ts without allocating full Shot Pack manifests.
 */
export function resolveLockedStyleTitle(
  room: Pick<IsolatedStudioRoomState, 'stylePacks' | 'lockedStyleId'>
): string {
  const safeStylePacks = Array.isArray(room?.stylePacks)
    ? room.stylePacks.filter((s): s is ArtStylePackCard =>
        Boolean(s && typeof s === 'object')
      )
    : [];
  const activeStyle =
    safeStylePacks.find((s) => s.id === room?.lockedStyleId) ??
    safeStylePacks[0];
  return activeStyle?.title ?? DEFAULT_LOCKED_STYLE_TITLE;
}

function findActiveSceneForPlayhead(
  filmScenes: FilmSceneBlockCard[],
  playheadSec: number
): FilmSceneBlockCard | undefined {
  return (
    filmScenes.find(
      (sc) => playheadSec >= sc.startSec && playheadSec < sc.endSec
    ) ?? filmScenes[0]
  );
}

function TeaRideActiveBeatOverlay({
  filmScenes,
}: {
  filmScenes: FilmSceneBlockCard[];
}) {
  const playheadSec = useFilmPlayheadSec();
  const activeSceneCard = findActiveSceneForPlayhead(filmScenes, playheadSec);
  if (!activeSceneCard) return null;
  return (
    <div className="pointer-events-none absolute top-3 left-3 rounded-lg bg-[#09090B]/90 border border-[#252530] px-3 py-1.5">
      <div className="text-[10px] font-mono font-bold text-[#F59E0B] tabular-nums">
        THREE.JS 3D STAGE · BEAT {activeSceneCard.beatNumber}/
        {filmScenes.length} (
        {activeSceneCard.startSec.toFixed(1)}s–
        {activeSceneCard.endSec.toFixed(1)}s)
      </div>
      <div className="text-xs font-semibold text-[#F4F4F5]">
        {activeSceneCard.title} · {activeSceneCard.cameraMove}
      </div>
    </div>
  );
}

function TeaRideStemMetersOverlay({
  durationSec,
  teaMix,
  hasAllFourStems,
  stemEnvelopes44,
}: {
  durationSec: number;
  teaMix: TeaStemMixLevels;
  hasAllFourStems: boolean;
  stemEnvelopes44: Record<StemLaneId, number[]> | null;
}) {
  const playheadSec = useFilmPlayheadSec();
  const envRatio = Math.max(
    0,
    Math.min(0.9999, playheadSec / Math.max(1, durationSec))
  );
  const envIdx = Math.min(43, Math.floor(envRatio * 44));
  const activeGains = computeEffectiveStemGains(teaMix);
  const stemBars = [
    {
      name: hasAllFourStems ? 'DRUMS' : 'DRUMS (NO STEMS)',
      color: '#F59E0B',
      level:
        hasAllFourStems && stemEnvelopes44
          ? (stemEnvelopes44.drums[envIdx] ?? 0) *
            Math.min(1.4, activeGains.drums)
          : 0,
    },
    {
      name: hasAllFourStems ? 'BASS' : 'BASS (NO STEMS)',
      color: '#38BDF8',
      level:
        hasAllFourStems && stemEnvelopes44
          ? (stemEnvelopes44.bass[envIdx] ?? 0) *
            Math.min(1.4, activeGains.bass)
          : 0,
    },
    {
      name: hasAllFourStems ? 'MELODICS' : 'MELODICS (NO STEMS)',
      color: '#34D399',
      level:
        hasAllFourStems && stemEnvelopes44
          ? (stemEnvelopes44.melodics[envIdx] ?? 0) *
            Math.min(1.4, activeGains.melodics)
          : 0,
    },
    {
      name: hasAllFourStems ? 'VOCALS (SILENT ACTING)' : 'VOCALS (NO STEMS)',
      color: '#E8C988',
      level:
        hasAllFourStems && stemEnvelopes44
          ? (stemEnvelopes44.vocals[envIdx] ?? 0) *
            Math.min(1.4, activeGains.vocals)
          : 0,
    },
  ];

  return (
    <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 rounded-lg bg-[#09090B]/90 border border-[#252530] px-3 py-1.5 grid grid-cols-2 sm:grid-cols-4 gap-3">
      {stemBars.map((st) => {
        const pct = Math.round(Math.max(0, Math.min(100, st.level * 100)));
        return (
          <div key={st.name} className="space-y-1">
            <div className="text-[9px] font-mono font-bold text-[#A1A1AA] truncate">
              {st.name}
            </div>
            <div className="h-1.5 w-full rounded-sm bg-[#1F1F29] overflow-hidden">
              <div
                className="h-full"
                style={{ width: `${pct}%`, backgroundColor: st.color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TeaRidePlayheadReadout({
  durationSec,
  silentActingLocked,
}: {
  durationSec: number;
  silentActingLocked: boolean;
}) {
  const playheadSec = useFilmPlayheadSec();
  return (
    <span className="px-2.5 py-1.5 rounded-lg bg-[#09090B] border border-[#252530] font-mono text-xs text-[#F4F4F5] tabular-nums">
      {playheadSec.toFixed(1)}s / {durationSec.toFixed(1)}s · Silent Acting{' '}
      {silentActingLocked ? 'ON' : 'OFF'}
    </span>
  );
}

function TeaRideBeatJumpStrip({
  filmScenes,
  onSeekPlayhead,
}: {
  filmScenes: FilmSceneBlockCard[];
  onSeekPlayhead: (sec: number) => void;
}) {
  const playheadSec = useFilmPlayheadSec();
  const activeSceneCard = findActiveSceneForPlayhead(filmScenes, playheadSec);
  return (
    <div
      role="group"
      aria-label={`Jump 3D Stage to Beat 1 through ${filmScenes.length}`}
      className="flex flex-wrap items-center gap-1"
    >
      {filmScenes.map((sc) => {
        const isCurrent = activeSceneCard?.beatNumber === sc.beatNumber;
        return (
          <button
            key={sc.id}
            type="button"
            aria-current={isCurrent ? 'step' : undefined}
            onClick={() => onSeekPlayhead(sc.startSec + 0.5)}
            className={`min-h-[32px] px-2.5 rounded-md text-[11px] font-bold border tabular-nums studio-focus-ring ${
              isCurrent
                ? 'bg-[#F59E0B] border-2 border-[#F59E0B] text-[#09090B] underline underline-offset-2'
                : 'bg-[#17171F] border-[#252530] text-[#A1A1AA] hover:text-[#F4F4F5]'
            }`}
          >
            {isCurrent && <span aria-hidden="true">✓ </span>}
            B{sc.beatNumber}
            <span className="sr-only"> Jump 3D Stage to Beat {sc.beatNumber} {sc.title}</span>
          </button>
        );
      })}
    </div>
  );
}

function Live3DStageSnapTile({
  beatNumber,
  phase,
  snapUrl,
  metaLabel,
}: {
  beatNumber: number;
  phase: 'start' | 'end' | 'aov';
  snapUrl?: string;
  metaLabel: string;
}) {
  const badgeText =
    phase === 'start'
      ? 'Start-of-Scene (3D)'
      : phase === 'end'
        ? 'End-of-Scene (3D)'
        : 'Depth+Normal AOV';

  return (
    <div className="rounded-lg overflow-hidden border border-[#252530] bg-[#07090F]">
      <div className="relative aspect-video w-full bg-[#080C16]">
        {snapUrl ? (
          <img
            src={snapUrl}
            data-testid={`beat-3d-snap-${phase}-${beatNumber}`}
            alt={`Beat ${beatNumber} ${badgeText} live Three.js camera snap`}
            className="w-full h-full object-cover block"
          />
        ) : (
          <div
            data-testid={`beat-3d-snap-pending-${phase}-${beatNumber}`}
            className="w-full h-full flex items-center justify-center text-[10px] font-mono text-[#A1A1AA]"
          >
            Rendering 3D Stage...
          </div>
        )}
        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#09090B]/90 border border-[#252530] text-[9px] font-mono font-bold text-[#E0F2FE] tabular-nums">
          {badgeText}
        </span>
        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#09090B]/90 text-[9px] font-mono text-[#A1A1AA] tabular-nums">
          {metaLabel}
        </span>
      </div>
    </div>
  );
}

export interface TeaRideSceneCardProps {
  scene: FilmSceneBlockCard;
  totalScenes: number;
  lockedStyleTitle: string;
  runpodConfigured: boolean;
  isCriticBusy: boolean;
  isDispatchBusy: boolean;
  isAnyControlVideoBusy: boolean;
  isVideoBusy16x9: boolean;
  isVideoBusy9x16: boolean;
  controlVideoPct: number;
  snapBundle?: Beat3DSnapBundle;
  snap9x16Bundle?: Beat3DSnapBundle;
  recordedVideo?: RecordedBeatControlVideo;
  recordedVideo9x16?: RecordedBeatControlVideo;
  onUpdateScene: (
    beatNumber: number,
    patch: Partial<FilmSceneBlockCard>
  ) => void;
  onPreviewInStage: (startSec: number) => void;
  onResnapBeat: (scene: FilmSceneBlockCard, aspect: CaptureAspect) => void;
  onRecordControlVideo: (
    scene: FilmSceneBlockCard,
    downloadFile: boolean,
    aspect: CaptureAspect
  ) => void;
  onChangeVace: (
    scene: FilmSceneBlockCard,
    nextVace: 0.62 | 0.72 | 0.82
  ) => void;
  onSaveAndSnapScene: (scene: FilmSceneBlockCard) => void;
  onRunBlindCritic: (scene: FilmSceneBlockCard) => void;
  onDispatchOrExport: (scene: FilmSceneBlockCard) => void;
}

function TeaRideSceneCardImpl({
  scene,
  totalScenes,
  lockedStyleTitle,
  runpodConfigured,
  isCriticBusy,
  isDispatchBusy,
  isAnyControlVideoBusy,
  isVideoBusy16x9,
  isVideoBusy9x16,
  controlVideoPct,
  snapBundle,
  snap9x16Bundle,
  recordedVideo,
  recordedVideo9x16,
  onUpdateScene,
  onPreviewInStage,
  onResnapBeat,
  onRecordControlVideo,
  onChangeVace,
  onSaveAndSnapScene,
  onRunBlindCritic,
  onDispatchOrExport,
}: TeaRideSceneCardProps) {
  const beatNumberRef = useRef(scene.beatNumber);
  beatNumberRef.current = scene.beatNumber;
  const sceneStartSecRef = useRef(scene.startSec);
  sceneStartSecRef.current = scene.startSec;
  const onUpdateSceneRef = useRef(onUpdateScene);
  onUpdateSceneRef.current = onUpdateScene;

  const commitTitle = useCallback((nextTitle: string) => {
    onUpdateSceneRef.current(beatNumberRef.current, { title: nextTitle });
  }, []);
  const commitStartSec = useCallback((raw: string) => {
    onUpdateSceneRef.current(beatNumberRef.current, {
      startSec: Number(raw) || 0,
    });
  }, []);
  const commitEndSec = useCallback((raw: string) => {
    onUpdateSceneRef.current(beatNumberRef.current, {
      endSec: Number(raw) || sceneStartSecRef.current + 15,
    });
  }, []);
  const commitShotScale = useCallback((nextShotScale: string) => {
    onUpdateSceneRef.current(beatNumberRef.current, {
      shotScale: nextShotScale,
    });
  }, []);
  const commitCameraMove = useCallback((nextCameraMove: string) => {
    onUpdateSceneRef.current(beatNumberRef.current, {
      cameraMove: nextCameraMove,
    });
  }, []);
  const commitDirectorPrompt = useCallback((nextPrompt: string) => {
    onUpdateSceneRef.current(beatNumberRef.current, {
      directorPrompt: nextPrompt,
    });
  }, []);

  const titleField = useBufferedValue({
    value: scene.title,
    onCommit: commitTitle,
  });
  const startSecField = useBufferedValue({
    value: String(scene.startSec),
    onCommit: commitStartSec,
  });
  const endSecField = useBufferedValue({
    value: String(scene.endSec),
    onCommit: commitEndSec,
  });
  const shotScaleField = useBufferedValue({
    value: scene.shotScale,
    onCommit: commitShotScale,
  });
  const cameraMoveField = useBufferedValue({
    value: scene.cameraMove,
    onCommit: commitCameraMove,
  });
  const directorPromptField = useBufferedValue({
    value: scene.directorPrompt,
    onCommit: commitDirectorPrompt,
  });

  const flushAndBuildEffectiveScene = (): FilmSceneBlockCard => {
    titleField.flush();
    startSecField.flush();
    endSecField.flush();
    shotScaleField.flush();
    cameraMoveField.flush();
    directorPromptField.flush();
    const effectiveStart = Number(startSecField.value) || 0;
    const effectiveEnd = Number(endSecField.value) || effectiveStart + 15;
    return {
      ...scene,
      title: titleField.value,
      startSec: effectiveStart,
      endSec: effectiveEnd,
      shotScale: shotScaleField.value,
      cameraMove: cameraMoveField.value,
      directorPrompt: directorPromptField.value,
    };
  };

  const aovFrames16x9 =
    recordedVideo?.frameCount ?? scene.controlVideoFrameCount;
  const aovFrames9x16 =
    recordedVideo9x16?.frameCount ?? scene.controlVideoFrameCount9x16;

  const startUrl = snapBundle?.start3DSnapUrl ?? scene.start3DSnapUrl;
  const endUrl = snapBundle?.end3DSnapUrl ?? scene.end3DSnapUrl;
  const aovUrl = snapBundle?.aov3DSnapUrl ?? scene.aov3DSnapUrl;
  const start9x16Url =
    snap9x16Bundle?.start3DSnapUrl ?? scene.start3DSnapUrl9x16;
  const hasPaintedPreview = Boolean(scene.paintedPreviewUrl?.trim());

  return (
    <article
      aria-label={`Paired 3D-to-Paint Scene Card Beat ${scene.beatNumber}`}
      className="rounded-2xl bg-[#111116] border border-[#252530] p-4 space-y-3"
    >
      {/* Card Header: Beat + Timing + Blind Continuity Critic Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#F59E0B] tabular-nums">
            BEAT {scene.beatNumber} OF {totalScenes} · {scene.actLabel} ·{' '}
            {scene.startSec.toFixed(1)}s – {scene.endSec.toFixed(1)}s
          </span>
          <h3 className="text-sm font-bold text-[#F4F4F5]">
            {titleField.value}
          </h3>
        </div>

        <span
          data-critic-status={scene.criticStatus}
          className={`px-2.5 py-1 rounded-md text-[11px] font-bold border tabular-nums ${
            scene.criticStatus === 'verified'
              ? 'bg-[#0E221B] border-[#34D399]/60 text-[#D1FAE5]'
              : scene.criticStatus === 'needs_fix'
                ? 'bg-[#291015] border-[#F87171] text-[#FEE2E2]'
                : scene.criticStatus === 'queued_runpod'
                  ? 'bg-[#0C2233] border-[#38BDF8] text-[#E0F2FE]'
                  : 'bg-[#1C1B1D] border-[#64748B] text-[#E5E1E4]'
          }`}
        >
          {scene.criticStatus === 'verified'
            ? scene.criticScore !== null
              ? `Blind Critic ✓ ${scene.criticScore}/100`
              : 'Blind Critic ✓'
            : scene.criticStatus === 'needs_fix'
              ? scene.criticScore !== null
                ? `NEEDS FIX · ${scene.criticScore}/100`
                : 'NEEDS FIX'
              : scene.criticStatus === 'queued_runpod'
                ? `QUEUED · ${scene.runpodJobId || 'Shot Pack'}`
                : 'Unverified'}
        </span>
      </div>

      {/* Step 2 Target: Painted Concept Frame + Inline 15s 3D Preview Trigger */}
      <div className="relative aspect-video rounded-xl overflow-hidden border border-[#252530] bg-[#09090B]">
        <VaultImage
          src={scene.paintedPreviewUrl}
          alt={`Beat ${scene.beatNumber} ${titleField.value} painted concept frame`}
          className="w-full h-full object-cover"
          placeholderClassName="w-full h-full pb-12"
        />
        {hasPaintedPreview && (
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-transparent to-transparent pointer-events-none" />
        )}
        <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#09090B]/90 border border-[#252530] text-[10px] font-bold text-[#FEF3C7] tabular-nums">
          {hasPaintedPreview
            ? `Painted Target · ${lockedStyleTitle}`
            : `Unrendered Beat · ${lockedStyleTitle}`}
        </span>
        <button
          type="button"
          onClick={() => onPreviewInStage(scene.startSec + 0.2)}
          className="absolute bottom-2.5 right-2.5 min-h-[44px] px-3 rounded-lg bg-[#09090B]/90 hover:bg-[#F59E0B] text-[#FEF3C7] hover:text-[#09090B] border border-[#F59E0B]/60 text-[11px] font-bold transition-colors studio-focus-ring"
        >
          ▶ Preview {scene.startSec.toFixed(0)}s–{scene.endSec.toFixed(0)}s in 3D
          Stage
        </button>
      </div>

      {/* Real Three.js 3D Viewport Camera Snaps: Start (t=0.02) | End (t=0.98) | Depth+Normal AOV */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-[10px] font-mono font-bold text-[#38BDF8]">
            LIVE THREE.JS 3D CAMERA ANCHORS · VACE{' '}
            {scene.vaceStrength.toFixed(2)}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onResnapBeat(flushAndBuildEffectiveScene(), '16:9')
              }
              className="min-h-[44px] px-2.5 rounded-lg bg-[#17171F] border border-[#252530] hover:border-[#38BDF8] text-[11px] font-bold text-[#E0F2FE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              Re-Snap 16:9 (FOV 34)
            </button>
            <button
              type="button"
              onClick={() =>
                onResnapBeat(flushAndBuildEffectiveScene(), '9:16')
              }
              className="min-h-[44px] px-2.5 rounded-lg bg-[#0C2233] border border-[#38BDF8]/60 hover:border-[#38BDF8] text-[11px] font-bold text-[#E0F2FE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              {start9x16Url
                ? '✓ 9:16 Anchor (FOV 40)'
                : 'Capture 9:16 (FOV 40)'}
            </button>
            <button
              type="button"
              disabled={isAnyControlVideoBusy}
              onClick={() =>
                onRecordControlVideo(
                  flushAndBuildEffectiveScene(),
                  false,
                  '16:9'
                )
              }
              className="min-h-[44px] px-2.5 rounded-lg bg-[#0E221B] border border-[#34D399]/60 hover:bg-[#132E24] text-[11px] font-bold text-[#D1FAE5] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              {isVideoBusy16x9
                ? `Recording 16:9 AOV ${controlVideoPct}%`
                : aovFrames16x9
                  ? `✓ 16:9 AOV (${aovFrames16x9}f)`
                  : '● Record 16:9 AOV'}
            </button>
            <button
              type="button"
              disabled={isAnyControlVideoBusy}
              onClick={() =>
                onRecordControlVideo(
                  flushAndBuildEffectiveScene(),
                  false,
                  '9:16'
                )
              }
              className="min-h-[44px] px-2.5 rounded-lg bg-[#17171F] border border-[#38BDF8]/60 hover:border-[#38BDF8] text-[11px] font-bold text-[#E0F2FE] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              {isVideoBusy9x16
                ? `Recording 9:16 AOV ${controlVideoPct}%`
                : aovFrames9x16
                  ? `✓ 9:16 AOV (${aovFrames9x16}f)`
                  : '● Record 9:16 AOV'}
            </button>
            {recordedVideo && (
              <a
                href={recordedVideo.objectUrl}
                download={recordedVideo.filename}
                className="min-h-[44px] px-2.5 inline-flex items-center rounded-lg bg-[#17171F] border border-[#38BDF8]/60 text-[11px] font-bold text-[#38BDF8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                ⬇ 16:9 .WebM
              </a>
            )}
            {recordedVideo9x16 && (
              <a
                href={recordedVideo9x16.objectUrl}
                download={recordedVideo9x16.filename}
                className="min-h-[44px] px-2.5 inline-flex items-center rounded-lg bg-[#17171F] border border-[#38BDF8]/60 text-[11px] font-bold text-[#38BDF8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                ⬇ 9:16 .WebM
              </a>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <Live3DStageSnapTile
            beatNumber={scene.beatNumber}
            phase="start"
            snapUrl={startUrl}
            metaLabel={
              snapBundle ? `z:${snapBundle.startZ.toFixed(1)}m` : 'Pending capture'
            }
          />
          <Live3DStageSnapTile
            beatNumber={scene.beatNumber}
            phase="end"
            snapUrl={endUrl}
            metaLabel={
              snapBundle ? `z:${snapBundle.endZ.toFixed(1)}m` : 'Pending capture'
            }
          />
          <Live3DStageSnapTile
            beatNumber={scene.beatNumber}
            phase="aov"
            snapUrl={aovUrl}
            metaLabel="Normal+Z"
          />
        </div>

        {recordedVideo && (
          <div className="rounded-lg border border-[#34D399]/40 bg-[#070B10] p-2 flex flex-wrap items-center justify-between gap-3">
            <ControlVideoPreview
              src={recordedVideo.objectUrl}
              label={`Beat ${scene.beatNumber} control video preview (${recordedVideo.filename})`}
              videoClassName="h-16 aspect-video rounded border border-[#252530] object-cover bg-black shrink-0"
            />
            <div className="flex-1 min-w-[160px]">
              <div className="text-[10px] font-mono font-bold text-[#D1FAE5] truncate">
                {recordedVideo.filename}
              </div>
              <div className="text-[10px] text-[#A1A1AA] tabular-nums">
                {recordedVideo.frameCount} frames @ {recordedVideo.fps}
                fps · Frame-locked to Start/End 3D snaps for Wan 2.2 VACE
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Editable Timing, Shot Scale, Camera Move & VACE Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <div className="sm:col-span-6">
          <label
            htmlFor={`scene-title-${scene.beatNumber}`}
            className="block text-[10px] font-semibold text-[#A1A1AA] mb-0.5"
          >
            Scene Title
          </label>
          <input
            id={`scene-title-${scene.beatNumber}`}
            type="text"
            value={titleField.value}
            onChange={(e) => titleField.onChange(e.target.value)}
            onBlur={titleField.flush}
            className="w-full min-h-[44px] px-2.5 rounded-lg bg-[#0D0D12] border border-border-control text-xs text-[#F4F4F5] studio-focus-ring"
          />
        </div>
        <div className="sm:col-span-3">
          <label
            htmlFor={`scene-start-${scene.beatNumber}`}
            className="block text-[10px] font-semibold text-[#A1A1AA] mb-0.5"
          >
            Start (s)
          </label>
          <input
            id={`scene-start-${scene.beatNumber}`}
            type="number"
            step="0.5"
            value={startSecField.value}
            onChange={(e) => startSecField.onChange(e.target.value)}
            onBlur={startSecField.flush}
            className="w-full min-h-[44px] px-2.5 rounded-lg bg-[#0D0D12] border border-border-control text-xs text-[#F4F4F5] tabular-nums studio-focus-ring"
          />
        </div>
        <div className="sm:col-span-3">
          <label
            htmlFor={`scene-end-${scene.beatNumber}`}
            className="block text-[10px] font-semibold text-[#A1A1AA] mb-0.5"
          >
            End (s)
          </label>
          <input
            id={`scene-end-${scene.beatNumber}`}
            type="number"
            step="0.5"
            value={endSecField.value}
            onChange={(e) => endSecField.onChange(e.target.value)}
            onBlur={endSecField.flush}
            className="w-full min-h-[44px] px-2.5 rounded-lg bg-[#0D0D12] border border-border-control text-xs text-[#F4F4F5] tabular-nums studio-focus-ring"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <div className="sm:col-span-5">
          <label
            htmlFor={`scene-scale-${scene.beatNumber}`}
            className="block text-[10px] font-semibold text-[#A1A1AA] mb-0.5"
          >
            Shot Scale
          </label>
          <input
            id={`scene-scale-${scene.beatNumber}`}
            type="text"
            value={shotScaleField.value}
            onChange={(e) => shotScaleField.onChange(e.target.value)}
            onBlur={shotScaleField.flush}
            className="w-full min-h-[44px] px-2.5 rounded-lg bg-[#0D0D12] border border-border-control text-xs text-[#F4F4F5] studio-focus-ring"
          />
        </div>
        <div className="sm:col-span-5">
          <label
            htmlFor={`scene-cam-${scene.beatNumber}`}
            className="block text-[10px] font-semibold text-[#A1A1AA] mb-0.5"
          >
            3D Camera Move
          </label>
          <input
            id={`scene-cam-${scene.beatNumber}`}
            type="text"
            value={cameraMoveField.value}
            onChange={(e) => cameraMoveField.onChange(e.target.value)}
            onBlur={cameraMoveField.flush}
            className="w-full min-h-[44px] px-2.5 rounded-lg bg-[#0D0D12] border border-border-control text-xs text-[#F4F4F5] studio-focus-ring"
          />
        </div>
        <div className="sm:col-span-2">
          <label
            htmlFor={`scene-vace-${scene.beatNumber}`}
            className="block text-[10px] font-semibold text-[#A1A1AA] mb-0.5"
          >
            VACE
          </label>
          <select
            id={`scene-vace-${scene.beatNumber}`}
            value={scene.vaceStrength}
            onChange={(e) => {
              const nextVace = Number(e.target.value) as 0.62 | 0.72 | 0.82;
              onChangeVace(flushAndBuildEffectiveScene(), nextVace);
            }}
            className="w-full min-h-[44px] px-1.5 rounded-lg bg-[#0D0D12] border border-border-control text-xs text-[#F4F4F5] tabular-nums studio-focus-ring"
          >
            <option value={0.62}>0.62</option>
            <option value={0.72}>0.72</option>
            <option value={0.82}>0.82</option>
          </select>
        </div>
      </div>

      <div>
        <label
          htmlFor={`scene-prompt-${scene.beatNumber}`}
          className="block text-[10px] font-semibold text-[#A1A1AA] mb-0.5"
        >
          Director Blocking &amp; Continuity Prompt
        </label>
        <textarea
          id={`scene-prompt-${scene.beatNumber}`}
          rows={2}
          value={directorPromptField.value}
          onChange={(e) => directorPromptField.onChange(e.target.value)}
          onBlur={directorPromptField.flush}
          className="w-full rounded-lg bg-[#0D0D12] border border-border-control p-2.5 text-xs text-[#F4F4F5] leading-relaxed studio-focus-ring"
        />
      </div>

      {/* Blind Continuity Critic Explanation Line */}
      <div
        className={`rounded-lg px-3 py-2 text-[11px] border ${
          scene.criticStatus === 'verified'
            ? 'bg-[#0D1518] border-[#34D399]/40 text-[#D1FAE5]'
            : scene.criticStatus === 'needs_fix'
              ? 'bg-[#291015]/80 border-[#F87171]/60 text-[#FEE2E2]'
              : 'bg-[#141418] border-[#252530] text-[#A1A1AA]'
        }`}
      >
        {scene.criticNote}
      </div>

      {/* Card Action Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#252530]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSaveAndSnapScene(flushAndBuildEffectiveScene())}
            className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold studio-focus-ring"
          >
            Save &amp; Snap 3D Scene
          </button>

          <button
            type="button"
            disabled={isCriticBusy}
            onClick={() => onRunBlindCritic(flushAndBuildEffectiveScene())}
            className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[#17171F] border border-[#38BDF8]/60 hover:bg-[#1E2636] text-xs font-bold text-[#E0F2FE] disabled:opacity-50 studio-focus-ring"
          >
            {isCriticBusy
              ? 'Auditing...'
              : `Rebuild 3D & Run Critic (B${scene.beatNumber})`}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={isDispatchBusy}
            onClick={() => onDispatchOrExport(flushAndBuildEffectiveScene())}
            className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[#17171F] border border-[#252530] hover:border-[#F59E0B] text-xs font-semibold text-[#FEF3C7] disabled:opacity-50 studio-focus-ring"
          >
            {isDispatchBusy
              ? 'Packaging...'
              : runpodConfigured
                ? 'RunPod Render + JSON'
                : `Export Shot Pack B${scene.beatNumber}`}
          </button>
        </div>
      </div>
    </article>
  );
}

export const TeaRideSceneCard = React.memo(TeaRideSceneCardImpl);
TeaRideSceneCard.displayName = 'TeaRideSceneCard';

function TeaRide3DStageCardsImpl({
  room,
  driveConnected,
  runpodConfigured,
  runpodState = 'checking',
  runpodRunningPods = 0,
  stageConfig,
  customActorGenome,
  importedGlb,
  markGlbSlots,
  hasAllFourStems = false,
  stemEnvelopes44 = null,
  onOpenRunpodGpu,
  onUpdateScene,
  onSeekPlayhead,
  onOpenLive3DStage,
  onExportOrQueueShotPack,
}: TeaRide3DStageCardsProps) {
  const masterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<TeaRide3DStageController | null>(null);
  const scenesRef = useRef<FilmSceneBlockCard[]>(room.filmScenes);
  scenesRef.current = room.filmScenes;
  const bpmRef = useRef<number>(room.bpm);
  bpmRef.current = room.bpm;
  const durationSecRef = useRef<number>(room.durationSec);
  durationSecRef.current = room.durationSec;
  const activeProjectIdRef = useRef<string>(room.activeProjectId);
  activeProjectIdRef.current = room.activeProjectId;
  const roomPlayheadSecRef = useRef<number>(room.playheadSec);
  roomPlayheadSecRef.current = room.playheadSec;
  const expectedRoomPlayheadRef = useRef<number>(room.playheadSec);
  const onSeekPlayheadRef = useRef(onSeekPlayhead);
  onSeekPlayheadRef.current = onSeekPlayhead;

  const [stagePlaying, setStagePlaying] = useState(false);
  const [recordingWebm, setRecordingWebm] = useState(false);

  const prevProjectIdRef = useRef<string>(room.activeProjectId);
  useEffect(() => {
    if (prevProjectIdRef.current !== room.activeProjectId) {
      prevProjectIdRef.current = room.activeProjectId;
      setStagePlaying(false);
    }
  }, [room.activeProjectId]);

  const handleStageSeek = useCallback((sec: number) => {
    expectedRoomPlayheadRef.current = sec;
    onSeekPlayheadRef.current(sec);
  }, []);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [statusBannerIsError, setStatusBannerIsError] = useState(false);
  const [busyCriticBeat, setBusyCriticBeat] = useState<number | null>(null);
  const [busyDispatchBeat, setBusyDispatchBeat] = useState<number | null>(null);
  const [busyControlVideoBeat, setBusyControlVideoBeat] = useState<
    number | null
  >(null);
  const [busyControlVideoAspect, setBusyControlVideoAspect] =
    useState<CaptureAspect | null>(null);
  const [controlVideoPct, setControlVideoPct] = useState<number>(0);

  const [snapsByBeat, setSnapsByBeat] = useState<
    Record<number, Beat3DSnapBundle>
  >({});
  const [snaps9x16ByBeat, setSnaps9x16ByBeat] = useState<
    Record<number, Beat3DSnapBundle>
  >({});
  const [videos9x16ByBeat, setVideos9x16ByBeat] = useState<
    Record<number, RecordedBeatControlVideo>
  >({});
  const [videosByBeat, setVideosByBeat] = useState<
    Record<number, RecordedBeatControlVideo>
  >({});

  const lockedStyleTitle = resolveLockedStyleTitle(room);
  const mountedGlbCount = Object.keys(markGlbSlots ?? {}).length;

  const bakeGenerationRef = useRef<number>(0);
  const bakeTimerIdRef = useRef<number | null>(null);
  const skipInitialCastSyncRef = useRef<boolean>(false);

  const cancelPendingBake = useCallback(() => {
    cancelPendingStageBake(bakeGenerationRef, bakeTimerIdRef, browserBakeTimers);
  }, []);

  const bakeAllTwelveBeats = useCallback(() => {
    scheduleChunkedStageBake({
      generationRef: bakeGenerationRef,
      timerIdRef: bakeTimerIdRef,
      getController: () => controllerRef.current,
      getScenes: () => scenesRef.current,
      onPatchBatch: (patchBatch) => {
        setSnapsByBeat((prev) => ({ ...prev, ...patchBatch }));
      },
      timers: browserBakeTimers,
      chunkSize: 3,
      chunkDelayMs: 24,
    });
  }, []);

  // Initialize single shared Three.js 3D WebGL stage once on mount
  useEffect(() => {
    const canvas = masterCanvasRef.current;
    if (!canvas || !stageConfig) return;
    const ctrl = createTeaRide3DStageController(canvas, {
      stageConfig,
      customActorGenome,
      importedGlb,
      markGlbSlots,
    });
    controllerRef.current = ctrl;
    skipInitialCastSyncRef.current = true;

    const initialPlayhead = getPlayheadSec();
    const initialScene = findActiveSceneForPlayhead(
      scenesRef.current,
      initialPlayhead
    );
    if (initialScene) {
      ctrl.setLiveFrame(initialScene, initialPlayhead, bpmRef.current);
    }
    scheduleChunkedStageBake({
      generationRef: bakeGenerationRef,
      timerIdRef: bakeTimerIdRef,
      getController: () => controllerRef.current,
      getScenes: () => scenesRef.current,
      onPatchBatch: (patchBatch) => {
        setSnapsByBeat((prev) => ({ ...prev, ...patchBatch }));
      },
      timers: browserBakeTimers,
      chunkSize: 3,
      chunkDelayMs: 24,
      initialDelayMs: 40,
    });

    return () => {
      cancelPendingBake();
      skipInitialCastSyncRef.current = false;
      controllerRef.current = null;
      ctrl.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync per-actor rigged .GLB slots & custom sculpted rig into the Three.js stage and refresh 12-beat snaps
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl || !stageConfig) return;
    if (shouldSkipInitialCastSync(skipInitialCastSyncRef)) {
      return;
    }
    ctrl.updateCastInputs({
      stageConfig,
      customActorGenome,
      importedGlb,
      markGlbSlots,
    });
    bakeAllTwelveBeats();
  }, [
    stageConfig,
    customActorGenome,
    importedGlb,
    markGlbSlots,
    bakeAllTwelveBeats,
  ]);

  // On-demand Three.js 3D frame update directly from filmPlayheadStore without re-rendering parent cards
  useEffect(() => {
    const syncLiveFrame = () => {
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      const playheadSec = getPlayheadSec();
      const activeScene = findActiveSceneForPlayhead(
        scenesRef.current,
        playheadSec
      );
      if (!activeScene) return;
      ctrl.setLiveFrame(activeScene, playheadSec, bpmRef.current);
    };
    syncLiveFrame();
    return subscribeFilmPlayhead(syncLiveFrame);
  }, [room.bpm, room.filmScenes]);

  // Advance playhead directly in filmPlayheadStore while user actively plays or records Video #1 Tea-Ride 3D Music Video
  const isStageAdvancing = stagePlaying || recordingWebm;
  useEffect(() => {
    if (!isStageAdvancing) return;
    const startedProjectId = activeProjectIdRef.current;
    expectedRoomPlayheadRef.current = roomPlayheadSecRef.current;
    const timer = window.setInterval(() => {
      if (activeProjectIdRef.current !== startedProjectId) return;
      const durationSec = Math.max(1, durationSecRef.current);
      const next = Number(((getPlayheadSec() + 0.25) % durationSec).toFixed(2));
      setPlayheadSec(next);
    }, 125);
    return () => {
      window.clearInterval(timer);
      if (
        activeProjectIdRef.current === startedProjectId &&
        Object.is(roomPlayheadSecRef.current, expectedRoomPlayheadRef.current)
      ) {
        onSeekPlayheadRef.current(getPlayheadSec());
      }
    };
  }, [isStageAdvancing, room.activeProjectId]);

  const handleResnapSingleBeat = async (
    scene: FilmSceneBlockCard,
    aspect: CaptureAspect = '16:9'
  ) => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const bundle = ctrl.bakeBeatSnaps(scene, { aspect });
    setStatusBannerIsError(false);
    setStatusBanner(
      `Uploading ${aspect} 3D Start, End, and Depth+Normal AOV snaps for Beat ${scene.beatNumber} to Media Vault...`
    );
    try {
      const uploaded = await uploadBeatSnapBundleToVault(bundle);
      const uploadedBundle: Beat3DSnapBundle = {
        ...bundle,
        start3DSnapUrl: uploaded.start3DSnapUrl,
        end3DSnapUrl: uploaded.end3DSnapUrl,
        aov3DSnapUrl: uploaded.aov3DSnapUrl,
      };
      if (aspect === '9:16') {
        setSnaps9x16ByBeat((prev) => ({
          ...prev,
          [scene.beatNumber]: uploadedBundle,
        }));
        onUpdateScene(scene.beatNumber, {
          start3DSnapUrl9x16: uploaded.start3DSnapUrl,
          end3DSnapUrl9x16: uploaded.end3DSnapUrl,
          aov3DSnapUrl9x16: uploaded.aov3DSnapUrl,
        });
        setStatusBannerIsError(false);
        setStatusBanner(
          `Captured & saved native 9:16 (1080×1920 · FOV 40) 3D Start, End, and Depth+Normal AOV snaps to Media Vault for Beat ${scene.beatNumber} ("${scene.title}").`
        );
        return;
      }
      setSnapsByBeat((prev) => ({
        ...prev,
        [scene.beatNumber]: uploadedBundle,
      }));
      onUpdateScene(scene.beatNumber, {
        start3DSnapUrl: uploaded.start3DSnapUrl,
        end3DSnapUrl: uploaded.end3DSnapUrl,
        aov3DSnapUrl: uploaded.aov3DSnapUrl,
      });
      setStatusBannerIsError(false);
      setStatusBanner(
        `Captured & saved live 16:9 (FOV 34) Three.js 3D Start, End, and Depth+Normal AOV snaps to Media Vault for Beat ${scene.beatNumber} ("${scene.title}").`
      );
    } catch (err) {
      setStatusBannerIsError(true);
      setStatusBanner(
        `3D snapshot upload failed for Beat ${scene.beatNumber}: ${
          err instanceof Error ? err.message : 'Media Vault upload error.'
        } Snapshots were not stored inline in SQLite.`
      );
    }
  };

  const handleRecordBeatControlVideo = async (
    scene: FilmSceneBlockCard,
    downloadFile: boolean,
    aspect: CaptureAspect = '16:9'
  ) => {
    const ctrl = controllerRef.current;
    if (!ctrl || busyControlVideoBeat !== null) return;
    setBusyControlVideoBeat(scene.beatNumber);
    setBusyControlVideoAspect(aspect);
    setControlVideoPct(0);
    setStatusBannerIsError(false);
    setStatusBanner(
      aspect === '9:16'
        ? `Recording 24fps native 9:16 (1080×1920 · FOV 40) Depth+Normal control_video (.WebM) for Beat ${scene.beatNumber}...`
        : `Recording 24fps continuous 16:9 (FOV 34) Fused Depth+Normal control_video (.WebM) for Beat ${scene.beatNumber} along 3D camera rail...`
    );
    try {
      const rawSnap =
        aspect === '9:16'
          ? (snaps9x16ByBeat[scene.beatNumber] ??
            ctrl.bakeBeatSnaps(scene, { aspect: '9:16' }))
          : (snapsByBeat[scene.beatNumber] ??
            ctrl.bakeBeatSnaps(scene, { aspect: '16:9' }));

      const clip = await ctrl.recordBeatAovControlVideo(scene, {
        durationSec: 2.5,
        fps: 24,
        bpm: room.bpm,
        aspect,
        download: downloadFile,
        onProgress: (pct) => setControlVideoPct(pct),
      });

      const [uploadedSnap, controlVideoUrl] = await Promise.all([
        uploadBeatSnapBundleToVault(rawSnap),
        uploadControlVideoToDisk(room.activeProjectId, {
          blob: clip.blob,
          dataUrl: clip.dataUrl,
        }),
      ]);
      const uploadedBundle: Beat3DSnapBundle = {
        ...rawSnap,
        start3DSnapUrl: uploadedSnap.start3DSnapUrl,
        end3DSnapUrl: uploadedSnap.end3DSnapUrl,
        aov3DSnapUrl: uploadedSnap.aov3DSnapUrl,
      };

      if (aspect === '9:16') {
        setSnaps9x16ByBeat((prev) => ({
          ...prev,
          [scene.beatNumber]: uploadedBundle,
        }));
        setVideos9x16ByBeat((prev) => ({
          ...prev,
          [scene.beatNumber]: { ...clip, dataUrl: controlVideoUrl },
        }));
        onUpdateScene(scene.beatNumber, {
          start3DSnapUrl9x16: uploadedSnap.start3DSnapUrl,
          end3DSnapUrl9x16: uploadedSnap.end3DSnapUrl,
          aov3DSnapUrl9x16: uploadedSnap.aov3DSnapUrl,
          controlVideoDataUrl9x16: controlVideoUrl,
          controlVideoFilename9x16: clip.filename,
          controlVideoDurationSec9x16: clip.durationSec,
          controlVideoFrameCount9x16: clip.frameCount,
        });
        setStatusBannerIsError(false);
        setStatusBanner(
          `Locked native 9:16 (FOV 40) ${clip.frameCount}-frame (${clip.fps}fps) Depth+Normal control_video (${Math.max(1, Math.round(clip.byteLength / 1024))} KB) on disk for Beat ${scene.beatNumber}.`
        );
      } else {
        setSnapsByBeat((prev) => ({
          ...prev,
          [scene.beatNumber]: uploadedBundle,
        }));
        setVideosByBeat((prev) => ({
          ...prev,
          [scene.beatNumber]: { ...clip, dataUrl: controlVideoUrl },
        }));
        onUpdateScene(scene.beatNumber, {
          start3DSnapUrl: uploadedSnap.start3DSnapUrl,
          end3DSnapUrl: uploadedSnap.end3DSnapUrl,
          aov3DSnapUrl: uploadedSnap.aov3DSnapUrl,
          controlVideoDataUrl: controlVideoUrl,
          controlVideoFilename: clip.filename,
          controlVideoDurationSec: clip.durationSec,
          controlVideoFrameCount: clip.frameCount,
        });
        setStatusBannerIsError(false);
        setStatusBanner(
          `Locked 16:9 (FOV 34) ${clip.frameCount}-frame (${clip.fps}fps) continuous Depth+Normal control_video (${Math.max(1, Math.round(clip.byteLength / 1024))} KB) on disk for Beat ${scene.beatNumber} for Wan 2.2 VACE.`
        );
      }
    } catch (err) {
      setStatusBannerIsError(true);
      setStatusBanner(
        `Control video or 3D snapshot upload failed for Beat ${scene.beatNumber}: ${
          err instanceof Error
            ? err.message
            : 'Could not record or upload continuous Depth+Normal control_video.'
        }`
      );
    } finally {
      setBusyControlVideoBeat(null);
      setBusyControlVideoAspect(null);
      setControlVideoPct(0);
    }
  };

  const handleRecordTeaRideWebM = () => {
    const canvas = masterCanvasRef.current;
    if (!canvas || recordingWebm) return;
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      setStatusBannerIsError(true);
      setStatusBanner(
        'Browser MediaRecorder is unavailable in this environment — open Loom3D Full 3D Set or export Shot Packs below.'
      );
      return;
    }

    try {
      const startBeatNumber =
        findActiveSceneForPlayhead(scenesRef.current, getPlayheadSec())
          ?.beatNumber ?? 1;
      const stream = canvas.captureStream(24);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `where-starlight-falls-tea-ride-3d-beat-${startBeatNumber}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
        setRecordingWebm(false);
        setStatusBannerIsError(false);
        setStatusBanner(
          `Downloaded Video #1 Tea-Ride 3D Music Video clip (.WebM) for Beat ${startBeatNumber}.`
        );
      };

      setRecordingWebm(true);
      setStatusBannerIsError(false);
      setStatusBanner(
        'Recording 3.5s 24fps Tea-Ride 3D spatial guide (.WebM) straight from the Three.js 3D stage...'
      );
      recorder.start();
      window.setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, 3500);
    } catch (err) {
      setRecordingWebm(false);
      setStatusBannerIsError(true);
      setStatusBanner(
        err instanceof Error
          ? err.message
          : 'Could not start WebM canvas capture.'
      );
    }
  };

  const handleRunLiveBlindCritic = async (scene: FilmSceneBlockCard) => {
    setBusyCriticBeat(scene.beatNumber);
    setStatusBanner(null);
    setStatusBannerIsError(false);
    // Refresh real 3D snaps first whenever user clicks Rebuild 3D & Run Critic
    const ctrl = controllerRef.current;
    const freshSnap = ctrl ? ctrl.bakeBeatSnaps(scene) : undefined;
    let uploadedSnapUrls:
      | { start3DSnapUrl: string; end3DSnapUrl: string; aov3DSnapUrl: string }
      | undefined;
    let snapUploadError: string | null = null;
    if (freshSnap) {
      try {
        uploadedSnapUrls = await uploadBeatSnapBundleToVault(freshSnap);
        setSnapsByBeat((prev) => ({
          ...prev,
          [scene.beatNumber]: {
            ...freshSnap,
            ...uploadedSnapUrls,
          },
        }));
      } catch (err) {
        snapUploadError =
          err instanceof Error
            ? err.message
            : 'Media Vault snapshot upload failed.';
      }
    }

    try {
      const res = await fetch('/api/jarvis/critic-scene', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beatNumber: scene.beatNumber,
          title: scene.title,
          startSec: scene.startSec,
          endSec: scene.endSec,
          shotScale: scene.shotScale,
          cameraMove: scene.cameraMove,
          directorPrompt: scene.directorPrompt,
          silentActingLocked: room.teaMix.silentActingLocked,
        }),
      });
      let rawPayload: unknown = null;
      let jsonParseError = false;
      try {
        rawPayload = await res.json();
      } catch {
        jsonParseError = true;
      }

      if (!res.ok) {
        const serverError =
          rawPayload &&
          typeof rawPayload === 'object' &&
          'error' in rawPayload &&
          typeof (rawPayload as { error?: unknown }).error === 'string'
            ? (rawPayload as { error: string }).error
            : null;
        onUpdateScene(scene.beatNumber, {
          criticScore: null,
          criticStatus: 'needs_fix',
          criticNote: `STOPPED (Blind Critic Error): ${serverError || `HTTP ${res.status}`}`,
          ...(uploadedSnapUrls ? uploadedSnapUrls : {}),
        });
        setStatusBannerIsError(true);
        setStatusBanner(
          snapUploadError
            ? `3D snapshot upload failed (${snapUploadError}); ${serverError || `Blind Critic stopped with HTTP ${res.status}.`}`
            : serverError || `Blind Critic stopped with HTTP ${res.status}.`
        );
        return;
      }

      const parsed = jsonParseError
        ? ({
            ok: false,
            error:
              'Blind Continuity Critic returned unreadable or malformed JSON on HTTP 200.',
          } as const)
        : parseBlindCriticResponsePayload(rawPayload);

      if (!parsed.ok) {
        onUpdateScene(scene.beatNumber, {
          criticScore: null,
          criticStatus: 'needs_fix',
          criticNote: `STOPPED (Blind Critic Error): ${parsed.error}`,
          ...(uploadedSnapUrls ? uploadedSnapUrls : {}),
        });
        setStatusBannerIsError(true);
        setStatusBanner(
          snapUploadError
            ? `3D snapshot upload failed (${snapUploadError}); ${parsed.error}`
            : parsed.error
        );
        return;
      }

      onUpdateScene(scene.beatNumber, {
        criticScore: parsed.score,
        criticStatus: parsed.passed ? 'verified' : 'needs_fix',
        criticNote: parsed.summary,
        ...(uploadedSnapUrls ? uploadedSnapUrls : {}),
      });
      if (snapUploadError) {
        setStatusBannerIsError(true);
        setStatusBanner(
          `Blind Critic finished for Beat ${scene.beatNumber}, but 3D snapshot upload failed (${snapUploadError}). Snapshots were not stored inline in SQLite.`
        );
      } else {
        setStatusBannerIsError(false);
        setStatusBanner(
          `Beat ${scene.beatNumber} rebuilt on Three.js 3D stage & audited by ${parsed.model}: ${parsed.summary}`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Network error contacting Blind Continuity Critic.';
      onUpdateScene(scene.beatNumber, {
        criticScore: null,
        criticStatus: 'needs_fix',
        criticNote: `STOPPED (Blind Critic Network Error): ${msg}`,
        ...(uploadedSnapUrls ? uploadedSnapUrls : {}),
      });
      setStatusBannerIsError(true);
      setStatusBanner(
        snapUploadError
          ? `3D snapshot upload failed (${snapUploadError}); ${msg}`
          : msg
      );
    } finally {
      setBusyCriticBeat(null);
    }
  };

  const handleDispatchOrExport = async (
    scene: FilmSceneBlockCard,
    mode: 'download_and_runpod'
  ) => {
    setBusyDispatchBeat(scene.beatNumber);
    try {
      const ctrl = controllerRef.current;
      const snap =
        snapsByBeat[scene.beatNumber] ??
        (ctrl ? ctrl.bakeBeatSnaps(scene) : undefined);
      if (snap && !snapsByBeat[scene.beatNumber]) {
        setSnapsByBeat((prev) => ({ ...prev, [scene.beatNumber]: snap }));
      }
      const recordedVid = videosByBeat[scene.beatNumber];
      const hydratedScene: FilmSceneBlockCard = {
        ...scene,
        start3DSnapUrl: snap?.start3DSnapUrl ?? scene.start3DSnapUrl,
        end3DSnapUrl: snap?.end3DSnapUrl ?? scene.end3DSnapUrl,
        aov3DSnapUrl: snap?.aov3DSnapUrl ?? scene.aov3DSnapUrl,
        controlVideoDataUrl:
          recordedVid?.dataUrl ?? scene.controlVideoDataUrl,
        controlVideoFilename:
          recordedVid?.filename ?? scene.controlVideoFilename,
        controlVideoDurationSec:
          recordedVid?.durationSec ?? scene.controlVideoDurationSec,
        controlVideoFrameCount:
          recordedVid?.frameCount ?? scene.controlVideoFrameCount,
      };
      const msg = await onExportOrQueueShotPack(hydratedScene, mode);
      setStatusBannerIsError(false);
      setStatusBanner(msg);
    } catch (err) {
      setStatusBannerIsError(true);
      setStatusBanner(
        err instanceof Error
          ? err.message
          : 'Failed to export or queue Shot Pack.'
      );
    } finally {
      setBusyDispatchBeat(null);
    }
  };

  const silentActingLockedRef = useRef(room.teaMix.silentActingLocked);
  silentActingLockedRef.current = room.teaMix.silentActingLocked;
  const onUpdateSceneRef = useRef(onUpdateScene);
  onUpdateSceneRef.current = onUpdateScene;
  const handleResnapSingleBeatRef = useRef(handleResnapSingleBeat);
  handleResnapSingleBeatRef.current = handleResnapSingleBeat;
  const handleRecordBeatControlVideoRef = useRef(handleRecordBeatControlVideo);
  handleRecordBeatControlVideoRef.current = handleRecordBeatControlVideo;
  const handleRunLiveBlindCriticRef = useRef(handleRunLiveBlindCritic);
  handleRunLiveBlindCriticRef.current = handleRunLiveBlindCritic;
  const handleDispatchOrExportRef = useRef(handleDispatchOrExport);
  handleDispatchOrExportRef.current = handleDispatchOrExport;

  const handlePreviewInStage = useCallback(
    (startSec: number) => {
      handleStageSeek(startSec);
      setStagePlaying(true);
    },
    [handleStageSeek]
  );

  const handleResnapBeatStable = useCallback(
    (scene: FilmSceneBlockCard, aspect: CaptureAspect) => {
      void handleResnapSingleBeatRef.current(scene, aspect);
    },
    []
  );

  const handleRecordControlVideoStable = useCallback(
    (
      scene: FilmSceneBlockCard,
      downloadFile: boolean,
      aspect: CaptureAspect
    ) => {
      void handleRecordBeatControlVideoRef.current(scene, downloadFile, aspect);
    },
    []
  );

  const handleChangeVaceStable = useCallback(
    (scene: FilmSceneBlockCard, nextVace: 0.62 | 0.72 | 0.82) => {
      onUpdateSceneRef.current(scene.beatNumber, {
        vaceStrength: nextVace,
      });
      const ctrl = controllerRef.current;
      if (ctrl) {
        const updated = ctrl.bakeBeatSnaps({
          ...scene,
          vaceStrength: nextVace,
        });
        setSnapsByBeat((prev) => ({
          ...prev,
          [scene.beatNumber]: updated,
        }));
      }
    },
    []
  );

  const handleSaveAndSnapSceneStable = useCallback(
    (scene: FilmSceneBlockCard) => {
      void (async () => {
        const audit = evaluateFilmSceneContinuity(
          scene,
          silentActingLockedRef.current
        );
        const ctrl = controllerRef.current;
        const bundle = ctrl ? ctrl.bakeBeatSnaps(scene) : undefined;
        if (bundle) {
          try {
            const uploaded = await uploadBeatSnapBundleToVault(bundle);
            setSnapsByBeat((prev) => ({
              ...prev,
              [scene.beatNumber]: {
                ...bundle,
                ...uploaded,
              },
            }));
            onUpdateSceneRef.current(scene.beatNumber, {
              ...uploaded,
              criticScore: audit.score,
              criticStatus: audit.passed ? 'unverified' : 'needs_fix',
              criticNote: audit.summary,
            });
            setStatusBannerIsError(false);
            setStatusBanner(
              `Saved Beat ${scene.beatNumber} ("${scene.title}") with Media Vault 3D camera anchors — ${audit.summary}`
            );
          } catch (err) {
            setStatusBannerIsError(true);
            setStatusBanner(
              `3D snapshot upload failed for Beat ${scene.beatNumber}: ${
                err instanceof Error
                  ? err.message
                  : 'Media Vault upload error.'
              } Snapshots were not stored inline in SQLite.`
            );
          }
          return;
        }
        onUpdateSceneRef.current(scene.beatNumber, {
          criticScore: audit.score,
          criticStatus: audit.passed ? 'unverified' : 'needs_fix',
          criticNote: audit.summary,
        });
        setStatusBannerIsError(false);
        setStatusBanner(
          `Saved Beat ${scene.beatNumber} ("${scene.title}") — ${audit.summary}`
        );
      })();
    },
    []
  );

  const handleRunBlindCriticStable = useCallback(
    (scene: FilmSceneBlockCard) => {
      void handleRunLiveBlindCriticRef.current(scene);
    },
    []
  );

  const handleDispatchOrExportStable = useCallback(
    (scene: FilmSceneBlockCard) => {
      void handleDispatchOrExportRef.current(scene, 'download_and_runpod');
    },
    []
  );

  return (
    <div data-theme="dark" className="space-y-4">
      {/* TOP MASTER PLAYER: VIDEO #1 · REAL THREE.JS 3D STAGE */}
      <div className="rounded-2xl bg-[#111116] border border-[#252530] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-md bg-[#F59E0B]/15 border border-[#F59E0B]/60 text-[11px] font-extrabold text-[#F59E0B]">
                STEP 1 OF 2 · LIVE THREE.JS 3D STAGE
              </span>
              <h2 className="text-base font-bold text-[#F4F4F5]">
                Video #1 · Tea-Ride 3D Music Video ({room.filmScenes.length}{' '}
                Scenes · 3:00 @ {room.bpm} BPM)
              </h2>
              <span
                className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${
                  mountedGlbCount > 0
                    ? 'bg-[#0E221B] border-[#34D399]/50 text-[#D1FAE5]'
                    : 'bg-[#17171F] border-[#3F3F46] text-[#D4D4D8]'
                }`}
              >
                Three.js PBR Stage ·{' '}
                {mountedGlbCount > 0
                  ? `${mountedGlbCount} Per-Mark .GLB Active`
                  : 'No Custom .GLB Mounted'}
              </span>
            </div>
            <p className="text-xs text-[#A1A1AA] mt-0.5">
              Live Three.js 3D viewport renders every beat’s Start, End, and
              continuous 24fps Depth+Normal AOV{' '}
              <code className="text-[#E0F2FE]">control_video</code> so Wan 2.2
              VACE locks your camera move frame-for-frame.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={bakeAllTwelveBeats}
              className="min-h-[44px] px-3 rounded-lg bg-[#17171F] border border-[#252530] hover:border-[#38BDF8]/60 text-xs font-bold text-[#F4F4F5] studio-focus-ring"
            >
              Re-Snap All {room.filmScenes.length} Beats (3D)
            </button>
            {onOpenRunpodGpu && (
              <button
                type="button"
                onClick={onOpenRunpodGpu}
                className="min-h-[44px] px-3 rounded-lg bg-[#0E221B] border border-[#34D399]/60 hover:bg-[#132E24] text-xs font-bold text-[#D1FAE5] studio-focus-ring"
              >
                {runpodState === 'connected'
                  ? `RunPod GPU (${runpodRunningPods} Running)`
                  : runpodState === 'unreachable'
                    ? 'RunPod GPU (Unreachable)'
                    : runpodState === 'not_configured'
                      ? 'RunPod GPU (Not configured)'
                      : 'RunPod GPU Bridge'}
              </button>
            )}
            <button
              type="button"
              onClick={handleRecordTeaRideWebM}
              disabled={recordingWebm}
              className="min-h-[44px] px-3 rounded-lg bg-[#17171F] border border-[#38BDF8]/60 hover:bg-[#1E2636] text-xs font-bold text-[#E0F2FE] disabled:opacity-50 studio-focus-ring"
            >
              {recordingWebm
                ? 'Recording 3D .WebM...'
                : '⬇ Record Master 3D (.WebM)'}
            </button>
            <button
              type="button"
              onClick={onOpenLive3DStage}
              className="min-h-[44px] px-3.5 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold studio-focus-ring"
            >
              Open Full Loom3D 3D Set →
            </button>
          </div>
        </div>

        {/* Dedicated WebGL Canvas Container + Solid Opaque HUD Overlays (Zero backdrop-filter) */}
        <div className="relative rounded-xl overflow-hidden border border-[#252530] bg-[#07090F]">
          <div>
            <canvas
              ref={masterCanvasRef}
              role="img"
              aria-label="Three.js 3D cinema stage preview"
              data-testid="tea-ride-3d-master-canvas"
              width={920}
              height={420}
              className="w-full aspect-[21/9] block"
            />
          </div>

          <TeaRideActiveBeatOverlay filmScenes={room.filmScenes} />

          <TeaRideStemMetersOverlay
            durationSec={room.durationSec}
            teaMix={room.teaMix}
            hasAllFourStems={hasAllFourStems}
            stemEnvelopes44={stemEnvelopes44}
          />
        </div>

        {/* Master 3D Transport + 12-Beat Scene Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setStagePlaying((p) => !p)}
              className="min-h-[44px] px-4 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] text-[#09090B] text-xs font-extrabold studio-focus-ring"
            >
              {stagePlaying ? '❚❚ Pause 3D Stage' : '▶ Play 3D Stage'}
            </button>
            <TeaRidePlayheadReadout
              durationSec={room.durationSec}
              silentActingLocked={room.teaMix.silentActingLocked}
            />
          </div>

          <TeaRideBeatJumpStrip
            filmScenes={room.filmScenes}
            onSeekPlayhead={handleStageSeek}
          />
        </div>

        <StatusRegion variant="status" collapseWhenEmpty>
          {statusBanner && !statusBannerIsError && (
            <div className="rounded-lg bg-[#17171F] border border-[#38BDF8]/50 px-3 py-2 text-xs text-[#E0F2FE]">
              {statusBanner}
            </div>
          )}
        </StatusRegion>
        <StatusRegion variant="alert" collapseWhenEmpty>
          {statusBanner && statusBannerIsError && (
            <div className="rounded-lg bg-[#2A1215] border border-[#F87171]/60 px-3 py-2 text-xs text-[#FECACA]">
              {statusBanner}
            </div>
          )}
        </StatusRegion>
      </div>

      {/* 2-COLUMN GRID OF ALL 12 PAIRED 3D-TO-PAINTED SCENE CARDS */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {room.filmScenes.map((scene) => {
          const isCriticBusy = busyCriticBeat === scene.beatNumber;
          const isDispatchBusy = busyDispatchBeat === scene.beatNumber;
          const isVideoBusy16x9 =
            busyControlVideoBeat === scene.beatNumber &&
            busyControlVideoAspect !== '9:16';
          const isVideoBusy9x16 =
            busyControlVideoBeat === scene.beatNumber &&
            busyControlVideoAspect === '9:16';

          return (
            <TeaRideSceneCard
              key={scene.id}
              scene={scene}
              totalScenes={room.filmScenes.length}
              lockedStyleTitle={lockedStyleTitle}
              runpodConfigured={runpodConfigured}
              isCriticBusy={isCriticBusy}
              isDispatchBusy={isDispatchBusy}
              isAnyControlVideoBusy={busyControlVideoBeat !== null}
              isVideoBusy16x9={isVideoBusy16x9}
              isVideoBusy9x16={isVideoBusy9x16}
              controlVideoPct={
                isVideoBusy16x9 || isVideoBusy9x16 ? controlVideoPct : 0
              }
              snapBundle={snapsByBeat[scene.beatNumber]}
              snap9x16Bundle={snaps9x16ByBeat[scene.beatNumber]}
              recordedVideo={videosByBeat[scene.beatNumber]}
              recordedVideo9x16={videos9x16ByBeat[scene.beatNumber]}
              onUpdateScene={onUpdateScene}
              onPreviewInStage={handlePreviewInStage}
              onResnapBeat={handleResnapBeatStable}
              onRecordControlVideo={handleRecordControlVideoStable}
              onChangeVace={handleChangeVaceStable}
              onSaveAndSnapScene={handleSaveAndSnapSceneStable}
              onRunBlindCritic={handleRunBlindCriticStable}
              onDispatchOrExport={handleDispatchOrExportStable}
            />
          );
        })}
      </div>
    </div>
  );
}

export const TeaRide3DStageCards = React.memo(TeaRide3DStageCardsImpl);
TeaRide3DStageCards.displayName = 'TeaRide3DStageCards';
