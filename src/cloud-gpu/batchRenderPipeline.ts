import type { NorthBarnShotPackV3 } from '../hub/shotPackV3';

/**
 * Matches the 6-socket keep-alive pool in `pinnedCloudGpuClient.ts`
 * (3 concurrent beats × 2 concurrent uploads per beat = 6 sockets).
 */
export const DEFAULT_BATCH_PREP_CONCURRENCY = 3;

export interface BatchBeatResult {
  beatIndex: number;
  ok: boolean;
  message: string;
}

export interface BoundedBatchRenderPipelineOptions<TScene, TPrepared> {
  scenes: readonly TScene[];
  /** Maximum number of beats preparing concurrently (defaults to 3). */
  maxPrepConcurrency?: number;
  /** Checked before launching new prep tasks and before each ordered submit. */
  isCancelled: () => boolean;
  /** Runs concurrently within the bounded window (hydrate + normalize + prepare-media). */
  prepareBeat: (scene: TScene, beatIndex: number) => Promise<TPrepared>;
  /** Runs strictly in beat index order (0, 1, ..., N-1) for FIFO ComfyUI /prompt ordering. */
  submitBeat: (
    scene: TScene,
    beatIndex: number,
    prepared: TPrepared
  ) => Promise<{ ok: boolean; message: string }>;
  /** Optional hook invoked right before each beat submits in order. */
  onBeforeSubmit?: (scene: TScene, beatIndex: number) => void;
  /** Optional hook invoked when a beat finishes (either queued or failed). */
  onBeatResult?: (scene: TScene, result: BatchBeatResult) => void;
}

export interface BoundedBatchRenderPipelineSummary {
  total: number;
  queuedCount: number;
  failedCount: number;
  cancelled: boolean;
  results: BatchBeatResult[];
}

type PrepSlotOutcome<TPrepared> =
  | { ok: true; prepared: TPrepared }
  | { ok: false; errorMessage: string };

/**
 * Runs a bounded multi-beat preparation window (default 3 concurrent beats)
 * while draining prepared beats strictly in beat index order so ComfyUI
 * receives `/prompt` requests in exact FIFO order.
 */
export async function runBoundedBatchRenderPipeline<TScene, TPrepared>(
  options: BoundedBatchRenderPipelineOptions<TScene, TPrepared>
): Promise<BoundedBatchRenderPipelineSummary> {
  const {
    scenes,
    isCancelled,
    prepareBeat,
    submitBeat,
    onBeforeSubmit,
    onBeatResult,
  } = options;
  const maxPrepConcurrency = Math.max(
    1,
    Math.floor(options.maxPrepConcurrency ?? DEFAULT_BATCH_PREP_CONCURRENCY)
  );
  const total = scenes.length;
  const results: BatchBeatResult[] = [];
  let queuedCount = 0;
  let failedCount = 0;
  let cancelled = false;

  const inFlightPrep = new Map<number, Promise<PrepSlotOutcome<TPrepared>>>();
  let nextPrepIndex = 0;

  const launchPrepWindow = () => {
    while (
      !isCancelled() &&
      nextPrepIndex < total &&
      inFlightPrep.size < maxPrepConcurrency
    ) {
      const idx = nextPrepIndex;
      nextPrepIndex += 1;
      const scene = scenes[idx];
      const prepPromise: Promise<PrepSlotOutcome<TPrepared>> = Promise.resolve()
        .then(() => prepareBeat(scene, idx))
        .then(
          (prepared): PrepSlotOutcome<TPrepared> => ({ ok: true, prepared }),
          (err: unknown): PrepSlotOutcome<TPrepared> => ({
            ok: false,
            errorMessage:
              err instanceof Error && err.message
                ? err.message
                : 'Beat preparation failed.',
          })
        );
      inFlightPrep.set(idx, prepPromise);
    }
  };

  launchPrepWindow();

  for (let submitIdx = 0; submitIdx < total; submitIdx += 1) {
    if (isCancelled()) {
      cancelled = true;
      break;
    }

    // Ensure the current beat has been scheduled if not already in flight.
    if (!inFlightPrep.has(submitIdx)) {
      launchPrepWindow();
    }
    const prepSlot = inFlightPrep.get(submitIdx);
    if (!prepSlot) {
      // Cancelled before this beat could even start preparing.
      cancelled = true;
      break;
    }

    const prepOutcome = await prepSlot;
    inFlightPrep.delete(submitIdx);

    // Refill the prep window immediately as soon as a slot drains (unless cancelled).
    launchPrepWindow();

    if (isCancelled()) {
      cancelled = true;
      break;
    }

    const scene = scenes[submitIdx];
    onBeforeSubmit?.(scene, submitIdx);

    if (!prepOutcome.ok) {
      failedCount += 1;
      const beatResult: BatchBeatResult = {
        beatIndex: submitIdx,
        ok: false,
        message: prepOutcome.errorMessage,
      };
      results.push(beatResult);
      onBeatResult?.(scene, beatResult);
      continue;
    }

    let submitOutcome: { ok: boolean; message: string };
    try {
      submitOutcome = await submitBeat(scene, submitIdx, prepOutcome.prepared);
    } catch (err: unknown) {
      submitOutcome = {
        ok: false,
        message:
          err instanceof Error && err.message
            ? err.message
            : 'Beat submission failed.',
      };
    }

    if (submitOutcome.ok) {
      queuedCount += 1;
    } else {
      failedCount += 1;
    }
    const beatResult: BatchBeatResult = {
      beatIndex: submitIdx,
      ok: submitOutcome.ok,
      message: submitOutcome.message,
    };
    results.push(beatResult);
    onBeatResult?.(scene, beatResult);
  }

  // Drain any remaining in-flight prep promises quietly so cancelled runs never
  // leak unhandled rejections.
  if (inFlightPrep.size > 0) {
    for (const pending of inFlightPrep.values()) {
      void pending.catch(() => undefined);
    }
    inFlightPrep.clear();
  }

  return {
    total,
    queuedCount,
    failedCount,
    cancelled,
    results,
  };
}

/**
 * Produces a lightweight copy of a normalized Shot Pack v3 with already-uploaded
 * base64 anchor payloads stripped out so `POST /api/cloud-gpu/submit` stays well
 * within the 8 MB Express JSON body limit and avoids redundant serialization.
 */
export function stripPreUploadedMediaFromShotPack(
  shotPack: NorthBarnShotPackV3,
  preUploaded: {
    uploadedImageName?: string;
    uploadedControlVideoName?: string;
  }
): NorthBarnShotPackV3 {
  if (!preUploaded.uploadedImageName && !preUploaded.uploadedControlVideoName) {
    return shotPack;
  }
  return {
    ...shotPack,
    vace3DAnchors: {
      ...shotPack.vace3DAnchors,
      ...(preUploaded.uploadedImageName ? { start_image: null } : {}),
      ...(preUploaded.uploadedControlVideoName
        ? { control_video_webm: null }
        : {}),
    },
  };
}
