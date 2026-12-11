import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  FilmSceneBlockCard,
  StitchedMasterCaptionReceipt,
  StitchedMasterReceipt,
} from './northBarnStudioStore';
import {
  assertSafeProjectId,
  resolveProjectMasterAudioPath,
  withDestinationWriteLock,
} from './projectMediaStore';
import { RUSKIN_MAX_LUMINANCE } from './shotPackGuardrails';
import {
  DEFAULT_FILM_COLOR_LOOK,
  MAX_STITCH_CLIP_DURATION_SEC,
  MAX_STITCH_TOTAL_DURATION_SEC,
  MIN_CLIP_DURATION_SEC,
  parseFilmColorLook,
  type ValidFilmColorLook,
} from './aiTimelineEditor';
import {
  MAX_BEAT_NUMBER,
  parseMasterAspect,
  type ValidMasterAspect,
} from './studioValidators';

export { MAX_STITCH_CLIP_DURATION_SEC, MAX_STITCH_TOTAL_DURATION_SEC };

export const ALLOWED_STITCH_VIDEO_EXTENSIONS = new Set(['.mp4', '.webm']);
export const ALLOWED_MASTER_FILENAMES = new Set([
  'master-16x9.mp4',
  'master-9x16.mp4',
]);
export const ALLOWED_CAPTION_FILENAMES = new Set([
  'master-captions.vtt',
  'master-16x9.vtt',
  'master-9x16.vtt',
]);
export const MAX_CAPTION_UPLOAD_BYTES = 512 * 1024; // 512 KiB
export const CAPTION_ALLOWED_CONTENT_TYPES = [
  'text/vtt',
  'text/plain',
  'application/octet-stream',
] as const;

export const DEFAULT_FFMPEG_TIMEOUT_MS = 180_000;
export const DEFAULT_MAX_CONCURRENT_STITCHES = 2;
export const DEFAULT_MAX_QUEUED_STITCHES = 4;
export const DEFAULT_MAX_FFMPEG_THREADS = 4;
export const CLIP_STAT_CONCURRENCY_LIMIT = 16;
export const RUSKIN_LUMA_MAX_8BIT = Math.floor(RUSKIN_MAX_LUMINANCE * 255); // 214 (<= 0.84)

/**
 * Returns a bounded per-process FFmpeg thread count based on host CPU cores,
 * reserving headroom for Express routes when multiple stitches run concurrently.
 */
export function resolveDefaultFfmpegThreads(
  cpuCount?: number,
  maxConcurrent = DEFAULT_MAX_CONCURRENT_STITCHES
): number {
  const detectedCores =
    typeof cpuCount === 'number' && Number.isFinite(cpuCount) && cpuCount >= 1
      ? Math.floor(cpuCount)
      : Math.max(
          1,
          typeof os.availableParallelism === 'function'
            ? os.availableParallelism()
            : os.cpus().length
        );
  const safeConcurrent = Math.max(1, Math.floor(maxConcurrent));
  const headroomCores = Math.max(1, detectedCores - 1);
  return Math.max(
    1,
    Math.min(
      DEFAULT_MAX_FFMPEG_THREADS,
      Math.floor(headroomCores / safeConcurrent)
    )
  );
}

/**
 * Bounded FIFO concurrency limiter for FFmpeg stitch subprocesses.
 * Rejects queue overflow with FilmStitchError (HTTP 429) and guarantees slot
 * release via try/finally on all exit, error, and timeout paths.
 */
export class FilmStitchConcurrencyLimiter {
  public readonly maxConcurrent: number;
  public readonly maxQueued: number;
  private activeCount = 0;
  private readonly waitQueue: Array<() => void> = [];

  constructor(
    maxConcurrent = DEFAULT_MAX_CONCURRENT_STITCHES,
    maxQueued = DEFAULT_MAX_QUEUED_STITCHES
  ) {
    this.maxConcurrent = Math.max(1, Math.floor(maxConcurrent));
    this.maxQueued = Math.max(0, Math.floor(maxQueued));
  }

  public getStats(): {
    active: number;
    queued: number;
    maxConcurrent: number;
    maxQueued: number;
  } {
    return {
      active: this.activeCount,
      queued: this.waitQueue.length,
      maxConcurrent: this.maxConcurrent,
      maxQueued: this.maxQueued,
    };
  }

  private acquire(): Promise<void> {
    if (this.activeCount < this.maxConcurrent) {
      this.activeCount += 1;
      return Promise.resolve();
    }
    if (this.waitQueue.length >= this.maxQueued) {
      return Promise.reject(
        new FilmStitchError(
          `Too many concurrent film stitch jobs in progress (max ${this.maxConcurrent} active, ${this.maxQueued} queued). Please wait for an active export to finish and try again.`,
          429
        )
      );
    }
    return new Promise<void>((resolve) => {
      this.waitQueue.push(resolve);
    });
  }

  private release(): void {
    const next = this.waitQueue.shift();
    if (next) {
      // Transfer active slot directly to next FIFO waiter to prevent slot stealing.
      next();
      return;
    }
    this.activeCount = Math.max(0, this.activeCount - 1);
  }

  public async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

const defaultStitchLimiter = new FilmStitchConcurrencyLimiter(
  DEFAULT_MAX_CONCURRENT_STITCHES,
  DEFAULT_MAX_QUEUED_STITCHES
);

export class FilmStitchError extends Error {
  public readonly statusCode: number;
  public readonly missingBeats?: number[];

  constructor(
    message: string,
    statusCode = 400,
    options?: { missingBeats?: number[] }
  ) {
    super(message);
    this.name = 'FilmStitchError';
    this.statusCode = statusCode;
    this.missingBeats = options?.missingBeats;
  }
}

export type FfmpegSpawnFn = (
  command: string,
  args: readonly string[],
  options: {
    shell: false;
    windowsHide: true;
    stdio: ['ignore', 'pipe', 'pipe'];
  }
) => ChildProcess;

/**
 * Confines all film media (rendered clips, audio, stitched masters) inside
 * `<dirname(active DB)>/media/<projectId>/`.
 */
export function resolveProjectMediaRootDir(dbPath: string): string {
  return path.join(path.dirname(path.resolve(dbPath)), 'media');
}

export function resolveProjectMediaDir(
  dbPath: string,
  projectId: string
): string {
  const safeProj = assertSafeProjectId(projectId);
  return path.join(resolveProjectMediaRootDir(dbPath), safeProj);
}

export function assertSafeVideoFileName(fileName: unknown): string {
  if (typeof fileName !== 'string') {
    throw new FilmStitchError('Video filename must be a string.', 400);
  }
  const trimmed = fileName.trim();
  if (
    !trimmed ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    !/^[a-zA-Z0-9._-]{2,140}$/.test(trimmed)
  ) {
    throw new FilmStitchError(
      'Invalid video filename or path traversal attempt.',
      400
    );
  }
  const ext = path.extname(trimmed).toLowerCase();
  if (!ALLOWED_STITCH_VIDEO_EXTENSIONS.has(ext)) {
    throw new FilmStitchError(
      `Unsupported video clip extension "${ext || '(none)'}". Allowed: .mp4, .webm.`,
      400
    );
  }
  return trimmed;
}

export function assertSafeMasterFileName(fileName: unknown): string {
  if (typeof fileName !== 'string' || !ALLOWED_MASTER_FILENAMES.has(fileName)) {
    throw new FilmStitchError(
      'Invalid master filename. Allowed: master-16x9.mp4 or master-9x16.mp4.',
      400
    );
  }
  return fileName;
}

export function assertSafeCaptionFileName(fileName: unknown): string {
  if (
    typeof fileName !== 'string' ||
    !ALLOWED_CAPTION_FILENAMES.has(fileName)
  ) {
    throw new FilmStitchError(
      'Invalid caption filename. Allowed: master-captions.vtt, master-16x9.vtt, or master-9x16.vtt.',
      400
    );
  }
  return fileName;
}

export function getCaptionFileNameForTarget(
  target?: 'shared' | ValidMasterAspect
): string {
  if (target === '16:9') return 'master-16x9.vtt';
  if (target === '9:16') return 'master-9x16.vtt';
  return 'master-captions.vtt';
}

function resolveCaptionScope(fileName: string): 'shared' | '16:9' | '9:16' {
  if (fileName === 'master-16x9.vtt') return '16:9';
  if (fileName === 'master-9x16.vtt') return '9:16';
  return 'shared';
}

/**
 * Validates raw uploaded WebVTT bytes:
 * - Non-empty and within `MAX_CAPTION_UPLOAD_BYTES`
 * - Zero NUL bytes and strictly valid UTF-8
 * - Leading `WEBVTT` header per W3C WebVTT specification
 */
export function validateWebVttBytes(bytes: Buffer): string {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new FilmStitchError('Uploaded WebVTT caption file is empty.', 400);
  }
  if (bytes.length > MAX_CAPTION_UPLOAD_BYTES) {
    throw new FilmStitchError(
      `Uploaded WebVTT caption file exceeds maximum allowed size (${Math.round(MAX_CAPTION_UPLOAD_BYTES / 1024)} KiB).`,
      413
    );
  }
  if (bytes.includes(0)) {
    throw new FilmStitchError(
      'Invalid WebVTT file: binary NUL bytes are not allowed.',
      400
    );
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new FilmStitchError(
      'Invalid WebVTT file: caption file must be valid UTF-8 text.',
      400
    );
  }
  const normalized = text.startsWith('\uFEFF') ? text.slice(1) : text;
  if (!/^WEBVTT(?:[ \t]|$|\r?\n)/.test(normalized)) {
    throw new FilmStitchError(
      'Invalid WebVTT file: caption file must begin with a "WEBVTT" header.',
      400
    );
  }
  return normalized;
}

export function assertConfinedProjectPath(
  projectDir: string,
  fileName: string
): string {
  const resolvedBase = path.resolve(projectDir);
  const resolvedTarget = path.resolve(resolvedBase, fileName);
  const prefix = resolvedBase.endsWith(path.sep)
    ? resolvedBase
    : `${resolvedBase}${path.sep}`;
  if (!resolvedTarget.startsWith(prefix)) {
    throw new FilmStitchError(
      'Resolved media path escapes project media directory.',
      400
    );
  }
  return resolvedTarget;
}

export function getMasterFileNameForAspect(aspect: ValidMasterAspect): string {
  return aspect === '9:16' ? 'master-9x16.mp4' : 'master-16x9.mp4';
}

export const MASTER_SIDECAR_RECEIPT_SCHEMA =
  'northbarn.stitched_master_receipt.v1' as const;

export function getMasterReceiptFileNameForAspect(
  aspect: ValidMasterAspect
): string {
  return aspect === '9:16'
    ? 'master-9x16.receipt.json'
    : 'master-16x9.receipt.json';
}

export interface PersistedMasterSidecarReceipt {
  schemaVersion: typeof MASTER_SIDECAR_RECEIPT_SCHEMA;
  aspect: ValidMasterAspect;
  fileName: string;
  sizeBytes: number;
  durationSec: number;
  colorLook: ValidFilmColorLook;
  clipCount: number;
  stitchedAtIso: string;
}

export interface InspectedStitchedMasterReceipt
  extends Omit<
    StitchedMasterReceipt,
    'durationSec' | 'colorLook' | 'clipCount'
  > {
  durationSec: number | null;
  colorLook: ValidFilmColorLook | null;
  clipCount: number | null;
  receiptStatus: 'verified' | 'missing_sidecar' | 'corrupt_sidecar';
}

export interface MasterVideoReadableStream extends NodeJS.ReadableStream {
  destroyed?: boolean;
  destroy: (error?: Error) => unknown;
}

export interface MasterVideoWritableResponse extends NodeJS.WritableStream {
  headersSent: boolean;
  writableEnded: boolean;
  status: (code: number) => { end: () => unknown };
  destroy: (error?: Error) => unknown;
}

/**
 * Pipes a stitched MP4 read stream to an HTTP response cleanly:
 * - Destroys the read stream on early `res.on('close')` to prevent FD leaks.
 * - On read error before headers are sent, responds 500; after headers are sent,
 *   calls `res.destroy(err)` so the client sees an aborted transfer instead of
 *   a silently truncated MP4.
 */
export function pipeMasterVideoStream(
  stream: MasterVideoReadableStream,
  res: MasterVideoWritableResponse
): void {
  res.on('close', () => {
    if (!res.writableEnded && !stream.destroyed) {
      stream.destroy();
    }
  });
  stream.on('error', (err: Error) => {
    if (!res.headersSent) {
      res.status(500).end();
    } else {
      res.destroy(err);
    }
  });
  stream.pipe(res);
}

/**
 * Returns a deterministic FFmpeg color-grade filter chain that enforces
 * Ruskin luminance <= 0.84 (`lut=y='min(val,214)'`).
 */
export function buildRuskinSafeColorFilter(
  colorLook: ValidFilmColorLook
): string {
  const lumaCap = `lut=y='min(val,${RUSKIN_LUMA_MAX_8BIT})'`;
  if (colorLook === 'Indigo Starlight & Warm Birch-Amber Split') {
    return `eq=contrast=1.06:saturation=1.08:brightness=-0.02,colorbalance=bs=0.06:rh=0.04:gh=0.01,${lumaCap}`;
  }
  if (colorLook === 'Silver Moonlight High-Contrast Chiaroscuro') {
    return `eq=contrast=1.14:saturation=0.82:brightness=-0.03,colorbalance=bs=0.05:bm=0.03,${lumaCap}`;
  }
  // Default: Mythic Oil Kodak 2383 Chiaroscuro (Ruskin <= 80%)
  return `eq=contrast=1.08:saturation=1.04:brightness=-0.02,colorbalance=rs=0.02:bs=0.04:rh=0.03,${lumaCap}`;
}

export interface ResolvedStitchClipInput {
  beatNumber: number;
  title: string;
  absPath: string;
  durationSec: number;
}

/**
 * Pure explicit FFmpeg argument array builder (`shell: false`).
 * Trims/pads each timeline clip to its exact duration, scales to 16:9 (1920x1080)
 * or 9:16 (1080x1920), concatenates, applies the shared Ruskin-safe color filter,
 * and optionally muxes the project's master song audio.
 */
export function buildFfmpegStitchArgs(params: {
  clips: ResolvedStitchClipInput[];
  aspect: ValidMasterAspect;
  colorLook: ValidFilmColorLook;
  audioAbsPath: string | null;
  outputAbsPath: string;
  threads?: number;
}): string[] {
  const { clips, aspect, colorLook, audioAbsPath, outputAbsPath } = params;
  const threads =
    typeof params.threads === 'number' &&
    Number.isFinite(params.threads) &&
    params.threads >= 1
      ? Math.floor(params.threads)
      : resolveDefaultFfmpegThreads();
  const width = aspect === '9:16' ? 1080 : 1920;
  const height = aspect === '9:16' ? 1920 : 1080;

  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
  for (const clip of clips) {
    args.push('-i', clip.absPath);
  }
  if (audioAbsPath) {
    args.push('-i', audioAbsPath);
  }

  const filterParts: string[] = [];
  const concatInputs: string[] = [];
  let totalDurationSec = 0;

  for (let i = 0; i < clips.length; i += 1) {
    const rawDurationSec = clips[i]!.durationSec;
    if (
      typeof rawDurationSec !== 'number' ||
      !Number.isFinite(rawDurationSec) ||
      rawDurationSec <= 0 ||
      rawDurationSec > MAX_STITCH_CLIP_DURATION_SEC
    ) {
      throw new FilmStitchError(
        `Invalid clip duration at index ${i}: expected finite duration in (0, ${MAX_STITCH_CLIP_DURATION_SEC}] seconds.`,
        400
      );
    }
    const dur = Math.max(
      MIN_CLIP_DURATION_SEC,
      Number(rawDurationSec.toFixed(3))
    );
    totalDurationSec += dur;
    const label = `v${i}`;
    filterParts.push(
      `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=24,tpad=stop_mode=clone:stop_duration=${dur},trim=duration=${dur},setpts=PTS-STARTPTS[${label}]`
    );
    concatInputs.push(`[${label}]`);
  }

  if (
    !Number.isFinite(totalDurationSec) ||
    totalDurationSec > MAX_STITCH_TOTAL_DURATION_SEC
  ) {
    throw new FilmStitchError(
      `Cannot stitch master video: total timeline duration (${totalDurationSec.toFixed(2)}s) exceeds maximum ${MAX_STITCH_TOTAL_DURATION_SEC}s.`,
      400
    );
  }

  const colorFilter = buildRuskinSafeColorFilter(colorLook);
  filterParts.push(
    `${concatInputs.join('')}concat=n=${clips.length}:v=1:a=0[vcat]`
  );
  filterParts.push(`[vcat]${colorFilter}[vout]`);

  args.push('-filter_complex', filterParts.join(';'));
  args.push('-map', '[vout]');

  if (audioAbsPath) {
    const audioInputIdx = clips.length;
    args.push(
      '-map',
      `${audioInputIdx}:a:0`,
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest'
    );
  } else {
    args.push('-an');
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-threads',
    String(threads),
    outputAbsPath
  );

  return args;
}

async function statNonEmptyFile(filePath: string): Promise<number | null> {
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile() || st.size <= 0) return null;
    return st.size;
  } catch {
    return null;
  }
}

function getCandidateClipFileNames(
  scene: FilmSceneBlockCard,
  aspect: ValidMasterAspect
): string[] {
  const candidates: string[] = [];
  const pushIfString = (val?: string) => {
    if (typeof val === 'string' && val.trim()) {
      candidates.push(val.trim());
    }
  };

  const activeTake =
    scene.activeTakeId && Array.isArray(scene.takes)
      ? scene.takes.find((t) => t && t.id === scene.activeTakeId)
      : undefined;

  // 1. Active take explicit file when aspect matches (or take is aspect-neutral)
  if (
    activeTake?.videoFileName &&
    (!activeTake.aspect || activeTake.aspect === aspect)
  ) {
    pushIfString(activeTake.videoFileName);
  }

  // 2. Native aspect-specific rendered clip file and disk conventions (fail closed — no cross-aspect or generic fallbacks)
  const padded = String(scene.beatNumber).padStart(2, '0');
  const aspectTag = aspect === '9:16' ? '9x16' : '16x9';

  if (aspect === '9:16') {
    pushIfString(scene.renderedClipFile9x16);
  } else {
    pushIfString(scene.renderedClipFile16x9);
  }
  candidates.push(
    `beat-${padded}-${aspectTag}.mp4`,
    `beat-${padded}-${aspectTag}.webm`
  );

  return [...new Set(candidates)];
}

async function renameWithWindowsRetry(
  fromPath: string,
  toPath: string,
  maxAttempts = 6
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.rename(fromPath, toPath);
      return;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const retryable =
        code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 25 * attempt));
    }
  }
}

async function mapWithConcurrencyLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const workerCount = Math.max(1, Math.min(Math.floor(limit), items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx]!);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export async function resolveTimelineClipFiles(params: {
  projectDir: string;
  scenes: FilmSceneBlockCard[];
  aspect: ValidMasterAspect;
  dirEntries?: readonly string[];
}): Promise<{
  resolved: ResolvedStitchClipInput[];
  missingBeats: number[];
}> {
  // Validate every candidate upfront before any filesystem access so path
  // traversal or unsupported filenames always fail closed with HTTP 400,
  // even when projectDir does not exist (ENOENT/ENOTDIR).
  const validatedScenes = params.scenes.map((scene) => {
    const candidates = getCandidateClipFileNames(scene, params.aspect).map(
      (candidate) => {
        const safeName = assertSafeVideoFileName(candidate);
        const absPath = assertConfinedProjectPath(params.projectDir, safeName);
        return { safeName, absPath };
      }
    );
    return { scene, candidates };
  });

  let entries: readonly string[] | null = null;
  if (params.dirEntries !== undefined) {
    entries = params.dirEntries;
  } else {
    try {
      entries = await fs.readdir(params.projectDir);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return {
          resolved: [],
          missingBeats: params.scenes.map((scene) => scene.beatNumber),
        };
      }
      // Fall back to bounded parallel statNonEmptyFile checks on non-ENOENT
      // readdir errors (e.g. permission or symlink quirks) to preserve behavior.
      entries = null;
    }
  }

  const isWin32 = process.platform === 'win32';
  const normalizeEntryKey = (name: string) =>
    isWin32 ? name.toLowerCase() : name;
  const entrySet =
    entries !== null
      ? new Set(entries.map((entry) => normalizeEntryKey(entry)))
      : null;

  const uniquePathsToStat: string[] = [];
  const seenPaths = new Set<string>();
  for (const { candidates } of validatedScenes) {
    for (const { safeName, absPath } of candidates) {
      if (entrySet !== null && !entrySet.has(normalizeEntryKey(safeName))) {
        continue;
      }
      if (!seenPaths.has(absPath)) {
        seenPaths.add(absPath);
        uniquePathsToStat.push(absPath);
      }
    }
  }

  const statSizes = await mapWithConcurrencyLimit(
    uniquePathsToStat,
    CLIP_STAT_CONCURRENCY_LIMIT,
    (absPath) => statNonEmptyFile(absPath)
  );
  const statByPath = new Map<string, number | null>();
  for (let i = 0; i < uniquePathsToStat.length; i += 1) {
    statByPath.set(uniquePathsToStat[i]!, statSizes[i] ?? null);
  }

  const resolved: ResolvedStitchClipInput[] = [];
  const missingBeats: number[] = [];

  for (const { scene, candidates } of validatedScenes) {
    let foundPath: string | null = null;
    for (const { absPath } of candidates) {
      const size = statByPath.get(absPath) ?? null;
      if (size !== null) {
        foundPath = absPath;
        break;
      }
    }

    if (!foundPath) {
      missingBeats.push(scene.beatNumber);
    } else {
      resolved.push({
        beatNumber: scene.beatNumber,
        title: scene.title,
        absPath: foundPath,
        durationSec: Math.max(1.0, scene.endSec - scene.startSec),
      });
    }
  }

  return { resolved, missingBeats };
}

async function runFfmpegSubprocess(params: {
  ffmpegBin: string;
  args: readonly string[];
  timeoutMs: number;
  spawnFn: FfmpegSpawnFn;
}): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let stderrText = '';

    let child: ChildProcess;
    try {
      child = params.spawnFn(params.ffmpegBin, params.args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        reject(
          new FilmStitchError(
            'Local FFmpeg is not installed or not found on PATH. Install FFmpeg to stitch full-song .mp4 masters.',
            503
          )
        );
        return;
      }
      reject(
        new FilmStitchError(
          `Failed to start FFmpeg: ${err instanceof Error ? err.message : String(err)}`,
          500
        )
      );
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore kill error
      }
      reject(
        new FilmStitchError(
          `FFmpeg stitch timed out after ${Math.round(params.timeoutMs / 1000)}s.`,
          504
        )
      );
    }, params.timeoutMs);

    child.stderr?.on('data', (chunk: Buffer | string) => {
      if (stderrText.length < 2048) {
        stderrText += chunk.toString();
      }
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err.code === 'ENOENT') {
        reject(
          new FilmStitchError(
            'Local FFmpeg is not installed or not found on PATH. Install FFmpeg to stitch full-song .mp4 masters.',
            503
          )
        );
        return;
      }
      reject(
        new FilmStitchError(`FFmpeg process error: ${err.message}`, 500)
      );
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      const detail = stderrText.trim().slice(0, 400);
      reject(
        new FilmStitchError(
          `FFmpeg failed with exit code ${code ?? 'unknown'}.${detail ? ` ${detail}` : ''}`,
          500
        )
      );
    });
  });
}

export async function stitchFilmMasterMp4(params: {
  dbPath: string;
  projectId: string;
  aspect: unknown;
  scenes: FilmSceneBlockCard[];
  colorLook?: unknown;
  ffmpegBin?: string;
  timeoutMs?: number;
  threads?: number;
  spawnFn?: FfmpegSpawnFn;
  concurrencyLimiter?: FilmStitchConcurrencyLimiter;
}): Promise<StitchedMasterReceipt> {
  const safeProj = assertSafeProjectId(params.projectId);
  const aspect = parseMasterAspect(params.aspect, 'aspect');

  if (!Array.isArray(params.scenes) || params.scenes.length === 0) {
    throw new FilmStitchError(
      'Cannot stitch master video: timeline has no scenes.',
      422
    );
  }
  if (params.scenes.length > MAX_BEAT_NUMBER) {
    throw new FilmStitchError(
      `Cannot stitch master video: timeline exceeds maximum ${MAX_BEAT_NUMBER} clips.`,
      400
    );
  }
  let totalPlannedDurationSec = 0;
  for (let i = 0; i < params.scenes.length; i += 1) {
    const sc = params.scenes[i];
    if (
      !sc ||
      typeof sc !== 'object' ||
      Array.isArray(sc) ||
      typeof sc.beatNumber !== 'number' ||
      !Number.isInteger(sc.beatNumber) ||
      sc.beatNumber < 1 ||
      sc.beatNumber > MAX_BEAT_NUMBER ||
      typeof sc.startSec !== 'number' ||
      !Number.isFinite(sc.startSec) ||
      sc.startSec < 0 ||
      typeof sc.endSec !== 'number' ||
      !Number.isFinite(sc.endSec) ||
      sc.endSec <= sc.startSec
    ) {
      throw new FilmStitchError(
        `Invalid scene entry at index ${i}: expected finite non-negative startSec < endSec and integer beatNumber in 1..${MAX_BEAT_NUMBER}.`,
        400
      );
    }
    const clipDurationSec = sc.endSec - sc.startSec;
    if (
      !Number.isFinite(clipDurationSec) ||
      clipDurationSec > MAX_STITCH_CLIP_DURATION_SEC
    ) {
      throw new FilmStitchError(
        `Cannot stitch master video: scene at index ${i} duration (${clipDurationSec.toFixed(2)}s) exceeds maximum ${MAX_STITCH_CLIP_DURATION_SEC}s per clip.`,
        400
      );
    }
    totalPlannedDurationSec += Math.max(MIN_CLIP_DURATION_SEC, clipDurationSec);
  }
  if (
    !Number.isFinite(totalPlannedDurationSec) ||
    totalPlannedDurationSec > MAX_STITCH_TOTAL_DURATION_SEC
  ) {
    throw new FilmStitchError(
      `Cannot stitch master video: total timeline duration (${totalPlannedDurationSec.toFixed(2)}s) exceeds maximum ${MAX_STITCH_TOTAL_DURATION_SEC}s.`,
      400
    );
  }

  const colorLook: ValidFilmColorLook =
    params.colorLook === undefined
      ? DEFAULT_FILM_COLOR_LOOK
      : parseFilmColorLook(params.colorLook, 'colorLook');
  const mediaRootDir = resolveProjectMediaRootDir(params.dbPath);
  const projectDir = resolveProjectMediaDir(params.dbPath, safeProj);

  let dirEntries: readonly string[] | undefined;
  try {
    dirEntries = await fs.readdir(projectDir);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      dirEntries = [];
    }
  }

  const { resolved: clips, missingBeats } = await resolveTimelineClipFiles({
    projectDir,
    scenes: params.scenes,
    aspect,
    dirEntries,
  });

  if (missingBeats.length > 0) {
    const sample = missingBeats.slice(0, 6).join(', ');
    const more =
      missingBeats.length > 6 ? ` (+${missingBeats.length - 6} more)` : '';
    throw new FilmStitchError(
      `Cannot stitch ${aspect} master: ${missingBeats.length} of ${params.scenes.length} timeline clip${missingBeats.length === 1 ? ' is' : 's are'} missing a real rendered .mp4/.webm file on disk (Beats: ${sample}${more}). Render clips into ${projectDir} first — North Barn Studio never invents stub videos.`,
      422,
      { missingBeats }
    );
  }

  // Locate real project master audio if present on disk (reusing directory scan, skipping stems & stem-score.json)
  const audioAbsPath = await resolveProjectMasterAudioPath(
    safeProj,
    mediaRootDir,
    dirEntries
  );

  const masterFileName = getMasterFileNameForAspect(aspect);
  const finalOutputPath = assertConfinedProjectPath(projectDir, masterFileName);
  const tmpFileName = `${masterFileName}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp.mp4`;
  const tmpOutputPath = assertConfinedProjectPath(projectDir, tmpFileName);
  const receiptFileName = getMasterReceiptFileNameForAspect(aspect);
  const finalReceiptPath = assertConfinedProjectPath(
    projectDir,
    receiptFileName
  );
  const tmpReceiptFileName = `${receiptFileName}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp.json`;
  const tmpReceiptPath = assertConfinedProjectPath(
    projectDir,
    tmpReceiptFileName
  );

  const args = buildFfmpegStitchArgs({
    clips,
    aspect,
    colorLook,
    audioAbsPath,
    outputAbsPath: tmpOutputPath,
    threads: params.threads,
  });

  const spawnFn: FfmpegSpawnFn =
    params.spawnFn ??
    ((cmd, a, opts) => spawn(cmd, a, opts));
  const limiter = params.concurrencyLimiter ?? defaultStitchLimiter;

  try {
    await limiter.run(() =>
      runFfmpegSubprocess({
        ffmpegBin: params.ffmpegBin ?? 'ffmpeg',
        args,
        timeoutMs: params.timeoutMs ?? DEFAULT_FFMPEG_TIMEOUT_MS,
        spawnFn,
      })
    );

    const outSize = await statNonEmptyFile(tmpOutputPath);
    if (outSize === null) {
      throw new FilmStitchError(
        'FFmpeg exited without producing a non-empty .mp4 output file.',
        500
      );
    }

    const totalDurationSec = Number(
      clips.reduce((acc, c) => acc + c.durationSec, 0).toFixed(2)
    );
    const stitchedAtIso = new Date().toISOString();
    const sidecarReceipt: PersistedMasterSidecarReceipt = {
      schemaVersion: MASTER_SIDECAR_RECEIPT_SCHEMA,
      aspect,
      fileName: masterFileName,
      sizeBytes: outSize,
      durationSec: totalDurationSec,
      colorLook,
      clipCount: clips.length,
      stitchedAtIso,
    };

    await withDestinationWriteLock(finalOutputPath, async () => {
      await fs.mkdir(projectDir, { recursive: true });
      await renameWithWindowsRetry(tmpOutputPath, finalOutputPath);
      await fs.writeFile(
        tmpReceiptPath,
        `${JSON.stringify(sidecarReceipt, null, 2)}\n`,
        'utf8'
      );
      await renameWithWindowsRetry(tmpReceiptPath, finalReceiptPath);
    });

    const caption = await inspectBestCaptionForAspect(
      projectDir,
      safeProj,
      aspect
    );

    return {
      aspect,
      fileName: masterFileName,
      url: `/api/film/${encodeURIComponent(safeProj)}/master/${encodeURIComponent(masterFileName)}`,
      sizeBytes: outSize,
      durationSec: totalDurationSec,
      colorLook,
      clipCount: clips.length,
      stitchedAtIso,
      caption,
    };
  } catch (err) {
    await fs.unlink(tmpOutputPath).catch(() => undefined);
    await fs.unlink(tmpReceiptPath).catch(() => undefined);
    throw err;
  }
}

async function inspectSingleCaptionFile(
  projectDir: string,
  safeProj: string,
  fileName: string
): Promise<StitchedMasterCaptionReceipt | null> {
  const safeFile = assertSafeCaptionFileName(fileName);
  const absPath = assertConfinedProjectPath(projectDir, safeFile);
  try {
    const st = await fs.stat(absPath);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_CAPTION_UPLOAD_BYTES) {
      return null;
    }
    const bytes = await fs.readFile(absPath);
    validateWebVttBytes(bytes);
    return {
      fileName: safeFile,
      url: `/api/film/${encodeURIComponent(safeProj)}/master/${encodeURIComponent(safeFile)}`,
      sizeBytes: st.size,
      updatedAtIso: st.mtime.toISOString(),
      scope: resolveCaptionScope(safeFile),
    };
  } catch {
    return null;
  }
}

async function inspectBestCaptionForAspect(
  projectDir: string,
  safeProj: string,
  aspect: ValidMasterAspect
): Promise<StitchedMasterCaptionReceipt | null> {
  const aspectSpecific = await inspectSingleCaptionFile(
    projectDir,
    safeProj,
    getCaptionFileNameForTarget(aspect)
  );
  if (aspectSpecific) return aspectSpecific;
  return inspectSingleCaptionFile(projectDir, safeProj, 'master-captions.vtt');
}

export async function saveMasterCaptionVtt(params: {
  dbPath: string;
  projectId: string;
  bytes: Buffer;
  fileName?: string;
  aspect?: 'shared' | ValidMasterAspect;
}): Promise<StitchedMasterCaptionReceipt> {
  const safeProj = assertSafeProjectId(params.projectId);
  const safeFile =
    params.fileName !== undefined
      ? assertSafeCaptionFileName(params.fileName)
      : getCaptionFileNameForTarget(params.aspect);
  const normalizedText = validateWebVttBytes(params.bytes);
  const outputBuffer = Buffer.from(normalizedText, 'utf8');

  const projectDir = resolveProjectMediaDir(params.dbPath, safeProj);
  const finalOutputPath = assertConfinedProjectPath(projectDir, safeFile);
  const tmpFileName = `${safeFile}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp.vtt`;
  const tmpOutputPath = assertConfinedProjectPath(projectDir, tmpFileName);

  try {
    await withDestinationWriteLock(finalOutputPath, async () => {
      await fs.mkdir(projectDir, { recursive: true });
      await fs.writeFile(tmpOutputPath, outputBuffer);
      await renameWithWindowsRetry(tmpOutputPath, finalOutputPath);
    });
    const st = await fs.stat(finalOutputPath);
    return {
      fileName: safeFile,
      url: `/api/film/${encodeURIComponent(safeProj)}/master/${encodeURIComponent(safeFile)}`,
      sizeBytes: st.size,
      updatedAtIso: st.mtime.toISOString(),
      scope: resolveCaptionScope(safeFile),
    };
  } catch (err) {
    await fs.unlink(tmpOutputPath).catch(() => undefined);
    throw err;
  }
}

export async function resolveStitchedMasterFilePath(params: {
  dbPath: string;
  projectId: string;
  fileName: string;
}): Promise<{ absPath: string; sizeBytes: number; fileName: string } | null> {
  const safeProj = assertSafeProjectId(params.projectId);
  const safeFile = assertSafeMasterFileName(params.fileName);
  const projectDir = resolveProjectMediaDir(params.dbPath, safeProj);
  const absPath = assertConfinedProjectPath(projectDir, safeFile);
  const sizeBytes = await statNonEmptyFile(absPath);
  if (sizeBytes === null) return null;
  return { absPath, sizeBytes, fileName: safeFile };
}

export async function resolveStitchedMasterOrCaptionFilePath(params: {
  dbPath: string;
  projectId: string;
  fileName: string;
}): Promise<{
  absPath: string;
  sizeBytes: number;
  fileName: string;
  kind: 'video' | 'captions';
  contentType: 'video/mp4' | 'text/vtt; charset=utf-8';
} | null> {
  const safeProj = assertSafeProjectId(params.projectId);
  const projectDir = resolveProjectMediaDir(params.dbPath, safeProj);

  if (
    typeof params.fileName === 'string' &&
    ALLOWED_CAPTION_FILENAMES.has(params.fileName)
  ) {
    const safeFile = assertSafeCaptionFileName(params.fileName);
    const absPath = assertConfinedProjectPath(projectDir, safeFile);
    const sizeBytes = await statNonEmptyFile(absPath);
    if (sizeBytes === null || sizeBytes > MAX_CAPTION_UPLOAD_BYTES) return null;
    try {
      const bytes = await fs.readFile(absPath);
      validateWebVttBytes(bytes);
    } catch {
      return null;
    }
    return {
      absPath,
      sizeBytes,
      fileName: safeFile,
      kind: 'captions',
      contentType: 'text/vtt; charset=utf-8',
    };
  }

  const safeFile = assertSafeMasterFileName(params.fileName);
  const absPath = assertConfinedProjectPath(projectDir, safeFile);
  const sizeBytes = await statNonEmptyFile(absPath);
  if (sizeBytes === null) return null;
  return {
    absPath,
    sizeBytes,
    fileName: safeFile,
    kind: 'video',
    contentType: 'video/mp4',
  };
}

async function readMasterSidecarReceipt(params: {
  projectDir: string;
  aspect: ValidMasterAspect;
  fileName: string;
  sizeBytes: number;
}): Promise<
  | {
      status: 'verified';
      receipt: Pick<
        PersistedMasterSidecarReceipt,
        'durationSec' | 'colorLook' | 'clipCount' | 'stitchedAtIso'
      >;
    }
  | { status: 'missing_sidecar' | 'corrupt_sidecar'; receipt: null }
> {
  const receiptFileName = getMasterReceiptFileNameForAspect(params.aspect);
  const receiptPath = assertConfinedProjectPath(
    params.projectDir,
    receiptFileName
  );
  let rawText: string;
  try {
    rawText = await fs.readFile(receiptPath, 'utf8');
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return { status: 'missing_sidecar', receipt: null };
    }
    return { status: 'corrupt_sidecar', receipt: null };
  }

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'corrupt_sidecar', receipt: null };
    }
    const rec = parsed as Record<string, unknown>;
    if (
      rec.schemaVersion !== MASTER_SIDECAR_RECEIPT_SCHEMA ||
      rec.aspect !== params.aspect ||
      rec.fileName !== params.fileName ||
      typeof rec.sizeBytes !== 'number' ||
      !Number.isInteger(rec.sizeBytes) ||
      rec.sizeBytes !== params.sizeBytes ||
      typeof rec.durationSec !== 'number' ||
      !Number.isFinite(rec.durationSec) ||
      rec.durationSec <= 0 ||
      typeof rec.clipCount !== 'number' ||
      !Number.isInteger(rec.clipCount) ||
      rec.clipCount < 1 ||
      typeof rec.stitchedAtIso !== 'string' ||
      !rec.stitchedAtIso.trim() ||
      Number.isNaN(Date.parse(rec.stitchedAtIso))
    ) {
      return { status: 'corrupt_sidecar', receipt: null };
    }
    const colorLook = parseFilmColorLook(rec.colorLook, 'colorLook');
    return {
      status: 'verified',
      receipt: {
        durationSec: rec.durationSec,
        colorLook,
        clipCount: rec.clipCount,
        stitchedAtIso: rec.stitchedAtIso,
      },
    };
  } catch {
    return { status: 'corrupt_sidecar', receipt: null };
  }
}

export async function inspectStitchedMasters(params: {
  dbPath: string;
  projectId: string;
}): Promise<{
  master16x9: InspectedStitchedMasterReceipt | null;
  master9x16: InspectedStitchedMasterReceipt | null;
  captions: {
    shared: StitchedMasterCaptionReceipt | null;
    caption16x9: StitchedMasterCaptionReceipt | null;
    caption9x16: StitchedMasterCaptionReceipt | null;
  };
}> {
  const safeProj = assertSafeProjectId(params.projectId);
  const projectDir = resolveProjectMediaDir(params.dbPath, safeProj);

  const [sharedCaption, caption16x9, caption9x16] = await Promise.all([
    inspectSingleCaptionFile(projectDir, safeProj, 'master-captions.vtt'),
    inspectSingleCaptionFile(projectDir, safeProj, 'master-16x9.vtt'),
    inspectSingleCaptionFile(projectDir, safeProj, 'master-9x16.vtt'),
  ]);

  const inspectOne = async (
    aspect: ValidMasterAspect,
    caption: StitchedMasterCaptionReceipt | null
  ): Promise<InspectedStitchedMasterReceipt | null> => {
    const fileName = getMasterFileNameForAspect(aspect);
    const absPath = assertConfinedProjectPath(projectDir, fileName);
    try {
      const st = await fs.stat(absPath);
      if (!st.isFile() || st.size <= 0) return null;
      const sidecar = await readMasterSidecarReceipt({
        projectDir,
        aspect,
        fileName,
        sizeBytes: st.size,
      });
      return {
        aspect,
        fileName,
        url: `/api/film/${encodeURIComponent(safeProj)}/master/${encodeURIComponent(fileName)}`,
        sizeBytes: st.size,
        durationSec: sidecar.receipt ? sidecar.receipt.durationSec : null,
        colorLook: sidecar.receipt ? sidecar.receipt.colorLook : null,
        clipCount: sidecar.receipt ? sidecar.receipt.clipCount : null,
        stitchedAtIso: sidecar.receipt
          ? sidecar.receipt.stitchedAtIso
          : st.mtime.toISOString(),
        receiptStatus: sidecar.status,
        caption,
      };
    } catch {
      return null;
    }
  };

  const [master16x9, master9x16] = await Promise.all([
    inspectOne('16:9', caption16x9 ?? sharedCaption),
    inspectOne('9:16', caption9x16 ?? sharedCaption),
  ]);

  return {
    master16x9,
    master9x16,
    captions: {
      shared: sharedCaption,
      caption16x9,
      caption9x16,
    },
  };
}
