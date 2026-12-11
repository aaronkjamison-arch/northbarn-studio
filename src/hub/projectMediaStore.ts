import { randomBytes } from 'node:crypto';
import type { Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export type StemLaneId = 'drums' | 'bass' | 'melodics' | 'vocals';

export const STEM_LANE_IDS: readonly StemLaneId[] = [
  'drums',
  'bass',
  'melodics',
  'vocals',
] as const;

export const SUPPORTED_AUDIO_EXTENSIONS: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};

export interface AudioTrackDescriptor {
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  url: string;
}

export interface StemScoreSummary {
  title: string;
  durationSec: number;
  bpm: number;
  lookAheadMs: number;
  envelopes: Record<StemLaneId, number[]>;
}

export interface ProjectAudioManifest {
  projectId: string;
  hasPlayableAudio: boolean;
  hasAllFourStems: boolean;
  masterTrack: AudioTrackDescriptor | null;
  stems: Record<StemLaneId, AudioTrackDescriptor | null>;
  stemScore: StemScoreSummary | null;
}

export class MediaValidationError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'MediaValidationError';
    this.statusCode = statusCode;
  }
}

export function assertSafeProjectId(projectId: unknown): string {
  if (typeof projectId !== 'string' || !/^[a-zA-Z0-9_-]{2,80}$/.test(projectId)) {
    throw new MediaValidationError('Invalid projectId for media lookup.', 400);
  }
  return projectId;
}

export function getAudioMimeType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  const mime = SUPPORTED_AUDIO_EXTENSIONS[ext];
  if (!mime) {
    throw new MediaValidationError(
      `Unsupported audio file extension "${ext || '(none)'}". Allowed: .mp3, .flac, .wav, .ogg, .m4a.`,
      400
    );
  }
  return mime;
}

export function assertSafeAudioFileName(fileName: unknown): string {
  if (typeof fileName !== 'string') {
    throw new MediaValidationError('Audio filename must be a string.', 400);
  }
  if (
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    !/^[a-zA-Z0-9._-]{2,140}$/.test(fileName)
  ) {
    throw new MediaValidationError(
      'Invalid audio filename characters or path traversal attempt.',
      400
    );
  }
  getAudioMimeType(fileName);
  return fileName;
}

function assertInsideProjectDir(projectDir: string, targetFile: string): string {
  const resolvedBase = path.resolve(projectDir);
  const resolvedTarget = path.resolve(resolvedBase, targetFile);
  const prefix = resolvedBase.endsWith(path.sep)
    ? resolvedBase
    : `${resolvedBase}${path.sep}`;
  if (!resolvedTarget.startsWith(prefix)) {
    throw new MediaValidationError(
      'Resolved audio path escapes project media directory.',
      400
    );
  }
  return resolvedTarget;
}

function downsampleEnvelope(values: unknown[], maxLen = 128): number[] {
  const nums = values
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n))
    .map((n) => Math.max(0, Math.min(1, n)));
  if (nums.length === 0) return [];
  if (nums.length <= maxLen) {
    return nums.map((n) => Number(n.toFixed(4)));
  }
  const out: number[] = [];
  const step = nums.length / maxLen;
  for (let i = 0; i < maxLen; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end && j < nums.length; j += 1) {
      sum += nums[j]!;
      count += 1;
    }
    out.push(Number((count > 0 ? sum / count : 0).toFixed(4)));
  }
  return out;
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return typeof err === 'object' && err !== null && 'code' in err;
}

async function statIfExists(filePath: string): Promise<Stats | null> {
  try {
    return await fs.stat(filePath);
  } catch (err: unknown) {
    if (
      isErrnoException(err) &&
      (err.code === 'ENOENT' || err.code === 'ENOTDIR')
    ) {
      return null;
    }
    throw err;
  }
}

const destinationWriteQueues = new Map<string, Promise<void>>();

function normalizeDestinationLockKey(destPath: string): string {
  const resolved = path.resolve(destPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export async function withDestinationWriteLock<T>(
  destPath: string,
  fn: () => Promise<T>
): Promise<T> {
  const key = normalizeDestinationLockKey(destPath);
  const previous = destinationWriteQueues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  destinationWriteQueues.set(key, tail);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (destinationWriteQueues.get(key) === tail) {
      destinationWriteQueues.delete(key);
    }
  }
}

async function renameWithWindowsRetry(
  tmpPath: string,
  destPath: string
): Promise<void> {
  const maxAttempts = 6;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.rename(tmpPath, destPath);
      return;
    } catch (err: unknown) {
      const retryableCode =
        isErrnoException(err) &&
        (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY');
      if (!retryableCode || attempt >= maxAttempts) {
        throw err;
      }
      const destStat = await statIfExists(destPath);
      if (destStat?.isDirectory()) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 15 * attempt));
    }
  }
}

async function atomicWriteAndReplaceFile(
  parentDir: string,
  targetFileName: string,
  bytes: Uint8Array
): Promise<string> {
  const destPath = assertInsideProjectDir(parentDir, targetFileName);
  await withDestinationWriteLock(destPath, async () => {
    const tmpPath = assertInsideProjectDir(
      parentDir,
      `${targetFileName}.${Date.now()}.${randomBytes(8).toString('hex')}.tmp`
    );
    try {
      await fs.writeFile(tmpPath, bytes);
      await renameWithWindowsRetry(tmpPath, destPath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => undefined);
      throw err;
    }
  });
  return destPath;
}

async function readStemScoreIfPresent(
  projectDir: string
): Promise<StemScoreSummary | null> {
  const scorePath = path.join(projectDir, 'stem-score.json');
  try {
    const stat = await fs.stat(scorePath);
    if (!stat.isFile() || stat.size === 0) return null;
    const raw = JSON.parse(await fs.readFile(scorePath, 'utf8')) as Record<
      string,
      unknown
    >;
    const envRaw = raw.envelopes;
    if (!envRaw || typeof envRaw !== 'object') return null;
    const envObj = envRaw as Record<string, unknown>;
    const envelopes: Record<StemLaneId, number[]> = {
      drums: Array.isArray(envObj.drums) ? downsampleEnvelope(envObj.drums) : [],
      bass: Array.isArray(envObj.bass) ? downsampleEnvelope(envObj.bass) : [],
      melodics: Array.isArray(envObj.melodics)
        ? downsampleEnvelope(envObj.melodics)
        : [],
      vocals: Array.isArray(envObj.vocals)
        ? downsampleEnvelope(envObj.vocals)
        : [],
    };
    const hasAnyValues = STEM_LANE_IDS.some((lane) => envelopes[lane].length > 0);
    if (!hasAnyValues) return null;
    return {
      title: typeof raw.title === 'string' ? raw.title : '',
      durationSec:
        typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec)
          ? raw.durationSec
          : 0,
      bpm:
        typeof raw.bpm === 'number' && Number.isFinite(raw.bpm) ? raw.bpm : 0,
      lookAheadMs:
        typeof raw.lookAheadMs === 'number' && Number.isFinite(raw.lookAheadMs)
          ? raw.lookAheadMs
          : 400,
      envelopes,
    };
  } catch {
    return null;
  }
}

export async function resolveProjectAudioFilePath(
  projectId: string,
  fileName: string,
  mediaRootDir: string
): Promise<{ absPath: string; mimeType: string; sizeBytes: number } | null> {
  const safeProj = assertSafeProjectId(projectId);
  const safeFile = assertSafeAudioFileName(fileName);
  const projectDir = path.join(path.resolve(mediaRootDir), safeProj);
  const absPath = assertInsideProjectDir(projectDir, safeFile);

  const stat = await statIfExists(absPath);
  if (!stat || !stat.isFile() || stat.size <= 0) return null;

  return {
    absPath,
    mimeType: getAudioMimeType(safeFile),
    sizeBytes: stat.size,
  };
}

interface AudioCandidateFile {
  entry: string;
  ext: string;
  mimeType: string;
  absPath: string;
  stemLane: StemLaneId | null;
}

function isStemLaneId(value: string): value is StemLaneId {
  return (
    value === 'drums' ||
    value === 'bass' ||
    value === 'melodics' ||
    value === 'vocals'
  );
}

function collectAudioCandidateFiles(
  projectDir: string,
  entries: readonly string[],
  options?: { masterOnly?: boolean }
): AudioCandidateFile[] {
  const masterOnly = options?.masterOnly ?? false;
  return entries.flatMap((entry) => {
    if (entry.endsWith('.tmp')) return [];
    const ext = path.extname(entry).toLowerCase();
    const mimeType = SUPPORTED_AUDIO_EXTENSIONS[ext];
    if (!mimeType) return [];
    if (!/^[a-zA-Z0-9._-]{2,140}$/.test(entry)) return [];
    const baseLower = path.basename(entry, ext).toLowerCase();
    const stemLane = isStemLaneId(baseLower) ? baseLower : null;
    if (masterOnly && stemLane !== null) return [];
    const absPath = assertInsideProjectDir(projectDir, entry);
    return [{ entry, ext, mimeType, absPath, stemLane }];
  });
}

function shouldReplaceAudioCandidate(
  existingMtimeMs: number | undefined,
  nextMtimeMs: number
): boolean {
  return existingMtimeMs === undefined || nextMtimeMs >= existingMtimeMs;
}

async function statAudioCandidates(
  candidates: readonly AudioCandidateFile[]
): Promise<Array<{ candidate: AudioCandidateFile; stat: Stats } | null>> {
  return Promise.all(
    candidates.map(async (candidate) => {
      try {
        const stat = await fs.stat(candidate.absPath);
        return { candidate, stat };
      } catch {
        return null;
      }
    })
  );
}

export async function resolveProjectMasterAudioPath(
  projectId: string,
  mediaRootDir: string,
  dirEntries?: readonly string[]
): Promise<string | null> {
  const safeProj = assertSafeProjectId(projectId);
  const projectDir = path.join(path.resolve(mediaRootDir), safeProj);

  let entries: readonly string[];
  if (dirEntries !== undefined) {
    entries = dirEntries;
  } else {
    try {
      entries = await fs.readdir(projectDir);
    } catch (err: unknown) {
      if (
        isErrnoException(err) &&
        (err.code === 'ENOENT' || err.code === 'ENOTDIR')
      ) {
        return null;
      }
      throw err;
    }
  }

  const candidates = collectAudioCandidateFiles(projectDir, entries, {
    masterOnly: true,
  });
  if (candidates.length === 0) return null;

  const statResults = await statAudioCandidates(candidates);
  let masterCandidate: { absPath: string; mtimeMs: number } | null = null;

  for (const result of statResults) {
    if (!result) continue;
    const { candidate, stat } = result;
    if (!stat.isFile() || stat.size <= 0) continue;
    if (shouldReplaceAudioCandidate(masterCandidate?.mtimeMs, stat.mtimeMs)) {
      masterCandidate = { absPath: candidate.absPath, mtimeMs: stat.mtimeMs };
    }
  }

  return masterCandidate?.absPath ?? null;
}

export async function inspectProjectAudioManifest(
  projectId: string,
  mediaRootDir: string
): Promise<ProjectAudioManifest> {
  const safeProj = assertSafeProjectId(projectId);
  const projectDir = path.join(path.resolve(mediaRootDir), safeProj);

  const empty: ProjectAudioManifest = {
    projectId: safeProj,
    hasPlayableAudio: false,
    hasAllFourStems: false,
    masterTrack: null,
    stems: {
      drums: null,
      bass: null,
      melodics: null,
      vocals: null,
    },
    stemScore: null,
  };

  const dirStat = await statIfExists(projectDir);
  if (!dirStat || !dirStat.isDirectory()) return empty;

  const stems: Record<StemLaneId, { desc: AudioTrackDescriptor; mtimeMs: number } | null> = {
    drums: null,
    bass: null,
    melodics: null,
    vocals: null,
  };
  let masterCandidate: { desc: AudioTrackDescriptor; mtimeMs: number } | null = null;

  let entries: string[];
  try {
    entries = await fs.readdir(projectDir);
  } catch (err: unknown) {
    if (
      isErrnoException(err) &&
      (err.code === 'ENOENT' || err.code === 'ENOTDIR')
    ) {
      return empty;
    }
    throw err;
  }

  const candidates = collectAudioCandidateFiles(projectDir, entries);
  const statResults = await statAudioCandidates(candidates);

  for (const result of statResults) {
    if (!result) continue;
    const { candidate, stat } = result;
    if (!stat.isFile() || stat.size <= 0) continue;

    const desc: AudioTrackDescriptor = {
      fileName: candidate.entry,
      sizeBytes: stat.size,
      mimeType: candidate.mimeType,
      url: `/api/media/${encodeURIComponent(safeProj)}/file/${encodeURIComponent(candidate.entry)}`,
    };

    if (candidate.stemLane !== null) {
      const existing = stems[candidate.stemLane];
      if (shouldReplaceAudioCandidate(existing?.mtimeMs, stat.mtimeMs)) {
        stems[candidate.stemLane] = { desc, mtimeMs: stat.mtimeMs };
      }
    } else if (
      shouldReplaceAudioCandidate(masterCandidate?.mtimeMs, stat.mtimeMs)
    ) {
      masterCandidate = { desc, mtimeMs: stat.mtimeMs };
    }
  }

  const resolvedStems: Record<StemLaneId, AudioTrackDescriptor | null> = {
    drums: stems.drums?.desc ?? null,
    bass: stems.bass?.desc ?? null,
    melodics: stems.melodics?.desc ?? null,
    vocals: stems.vocals?.desc ?? null,
  };
  const hasAllFourStems = Boolean(
    resolvedStems.drums &&
      resolvedStems.bass &&
      resolvedStems.melodics &&
      resolvedStems.vocals
  );
  const masterTrack = masterCandidate?.desc ?? null;
  const hasPlayableAudio = Boolean(masterTrack || hasAllFourStems);

  return {
    projectId: safeProj,
    hasPlayableAudio,
    hasAllFourStems,
    masterTrack,
    stems: resolvedStems,
    stemScore: hasPlayableAudio ? await readStemScoreIfPresent(projectDir) : null,
  };
}

/**
 * Detects MP3, FLAC, WAV, OGG, or M4A from magic bytes.
 * Returns null for unrecognized or truncated payloads.
 */
export function detectAudioMagicType(
  bytes: Uint8Array
): { ext: string; mime: string } | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0x49 && // I
    bytes[1] === 0x44 && // D
    bytes[2] === 0x33 // 3
  ) {
    return { ext: '.mp3', mime: 'audio/mpeg' };
  }
  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1]! & 0xe0) === 0xe0
  ) {
    return { ext: '.mp3', mime: 'audio/mpeg' };
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x66 && // f
    bytes[1] === 0x4c && // L
    bytes[2] === 0x61 && // a
    bytes[3] === 0x43 // C
  ) {
    return { ext: '.flac', mime: 'audio/flac' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  ) {
    return { ext: '.wav', mime: 'audio/wav' };
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4f && // O
    bytes[1] === 0x67 && // g
    bytes[2] === 0x67 && // g
    bytes[3] === 0x53 // S
  ) {
    return { ext: '.ogg', mime: 'audio/ogg' };
  }
  if (
    bytes.length >= 8 &&
    bytes[4] === 0x66 && // f
    bytes[5] === 0x74 && // t
    bytes[6] === 0x79 && // y
    bytes[7] === 0x70 // p
  ) {
    return { ext: '.m4a', mime: 'audio/mp4' };
  }
  return null;
}

export async function saveUploadedProjectAudio(params: {
  projectId: string;
  rawFileName: string;
  slot?: string;
  bytes: Uint8Array;
  mediaRootDir: string;
}): Promise<ProjectAudioManifest> {
  const safeProj = assertSafeProjectId(params.projectId);
  if (!params.bytes || params.bytes.byteLength <= 0) {
    throw new MediaValidationError('Uploaded audio file is empty (0 bytes).', 400);
  }
  if (typeof params.rawFileName !== 'string' || !params.rawFileName.trim()) {
    throw new MediaValidationError('Audio filename is required.', 400);
  }

  const baseInput = path.basename(params.rawFileName.trim());
  const ext = path.extname(baseInput).toLowerCase();
  getAudioMimeType(baseInput);

  const detectedAudio = detectAudioMagicType(params.bytes);
  if (!detectedAudio) {
    throw new MediaValidationError(
      'Uploaded audio bytes do not match a valid MP3, FLAC, WAV, OGG, or M4A signature.',
      415
    );
  }
  if (detectedAudio.ext !== ext) {
    throw new MediaValidationError(
      `Uploaded audio content (${detectedAudio.ext}) does not match declared file extension "${ext}".`,
      415
    );
  }

  const normalizedSlot = params.slot?.trim().toLowerCase() ?? 'master';
  let targetFileName: string;
  if (
    normalizedSlot === 'drums' ||
    normalizedSlot === 'bass' ||
    normalizedSlot === 'melodics' ||
    normalizedSlot === 'vocals'
  ) {
    targetFileName = `${normalizedSlot}${ext}`;
  } else if (normalizedSlot === 'master' || !normalizedSlot) {
    let cleaned = baseInput.replace(/[^a-zA-Z0-9._-]/g, '_');
    const baseLower = path.basename(cleaned, ext).toLowerCase();
    if (
      !baseLower ||
      baseLower === 'drums' ||
      baseLower === 'bass' ||
      baseLower === 'melodics' ||
      baseLower === 'vocals'
    ) {
      cleaned = `master_${cleaned}`;
    }
    targetFileName = cleaned;
  } else {
    throw new MediaValidationError(
      `Invalid upload slot "${params.slot}". Expected master, drums, bass, melodics, or vocals.`,
      400
    );
  }

  assertSafeAudioFileName(targetFileName);

  const projectDir = path.join(path.resolve(params.mediaRootDir), safeProj);
  await fs.mkdir(projectDir, { recursive: true });
  await atomicWriteAndReplaceFile(projectDir, targetFileName, params.bytes);

  return inspectProjectAudioManifest(safeProj, params.mediaRootDir);
}

// ===========================================================================
// CONTINUITY VAULT IMAGES (real uploaded files only, zero stock fallbacks)
// ===========================================================================

export type VaultStudioId = 'film' | 'game' | 'app';

export const VAULT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export const VAULT_IMAGE_TYPES: Record<string, { ext: string; mime: string }> = {
  png: { ext: '.png', mime: 'image/png' },
  jpeg: { ext: '.jpg', mime: 'image/jpeg' },
  webp: { ext: '.webp', mime: 'image/webp' },
};

const VAULT_IMAGE_EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
};

/**
 * Project media (audio, stems, WebM control videos) lives next to the active
 * SQLite DB: <dirname(dbPath)>/media. Default DB data/northbarn-hub.db ->
 * data/media. A scratch NORTHBARN_DB_PATH keeps test uploads out of data/.
 */
export function resolveProjectMediaRootDir(dbPath: string): string {
  return path.join(path.dirname(path.resolve(dbPath)), 'media');
}

/**
 * Vault images live next to the active SQLite DB: <dirname(dbPath)>/media/vault.
 * Default DB data/northbarn-hub.db -> data/media/vault. A scratch NORTHBARN_DB_PATH
 * keeps test uploads out of Aaron's real data folder.
 */
export function resolveVaultImageRootDir(dbPath: string): string {
  return path.join(resolveProjectMediaRootDir(dbPath), 'vault');
}

export function assertVaultStudioId(studioId: unknown): VaultStudioId {
  if (studioId === 'film' || studioId === 'game' || studioId === 'app') {
    return studioId;
  }
  throw new MediaValidationError(
    `Invalid studioId "${String(studioId)}" for vault image. Must be film, game, or app.`,
    400
  );
}

/** Detects PNG / JPEG / WEBP from magic bytes. Returns null for anything else. */
export function detectVaultImageType(
  bytes: Uint8Array
): { ext: string; mime: string } | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return VAULT_IMAGE_TYPES.png!;
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return VAULT_IMAGE_TYPES.jpeg!;
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return VAULT_IMAGE_TYPES.webp!;
  }
  return null;
}

export function assertSafeVaultImageFileName(fileName: unknown): string {
  if (
    typeof fileName !== 'string' ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    !/^vimg_[a-f0-9]{24}\.(png|jpg|webp)$/.test(fileName)
  ) {
    throw new MediaValidationError('Invalid vault image filename.', 400);
  }
  return fileName;
}

export async function saveUploadedVaultImage(params: {
  studioId: unknown;
  bytes: Uint8Array;
  vaultRootDir: string;
  randomHex24: string;
}): Promise<{
  studioId: VaultStudioId;
  fileName: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
}> {
  const studioId = assertVaultStudioId(params.studioId);
  if (!params.bytes || params.bytes.byteLength <= 0) {
    throw new MediaValidationError('Uploaded image is empty (0 bytes).', 400);
  }
  if (params.bytes.byteLength > VAULT_IMAGE_MAX_BYTES) {
    throw new MediaValidationError(
      `Image is too big (${(params.bytes.byteLength / (1024 * 1024)).toFixed(1)} MB). Max is 10 MB.`,
      413
    );
  }
  const detected = detectVaultImageType(params.bytes);
  if (!detected) {
    throw new MediaValidationError(
      'Image type not allowed. Only PNG, JPEG, or WEBP files can be saved to the vault.',
      415
    );
  }
  if (!/^[a-f0-9]{24}$/.test(params.randomHex24)) {
    throw new MediaValidationError('Server failed to generate a safe image id.', 500);
  }
  // Filename is server-generated: never derived from the client's filename.
  const fileName = assertSafeVaultImageFileName(
    `vimg_${params.randomHex24}${detected.ext}`
  );
  const studioDir = path.join(path.resolve(params.vaultRootDir), studioId);
  await fs.mkdir(studioDir, { recursive: true });
  await atomicWriteAndReplaceFile(studioDir, fileName, params.bytes);

  return {
    studioId,
    fileName,
    url: `/api/vault/images/${studioId}/${fileName}`,
    mimeType: detected.mime,
    sizeBytes: params.bytes.byteLength,
  };
}

export async function resolveVaultImageFilePath(
  studioId: unknown,
  fileName: unknown,
  vaultRootDir: string
): Promise<{ absPath: string; mimeType: string; sizeBytes: number } | null> {
  const safeStudio = assertVaultStudioId(studioId);
  const safeFile = assertSafeVaultImageFileName(fileName);
  const studioDir = path.join(path.resolve(vaultRootDir), safeStudio);
  const absPath = assertInsideProjectDir(studioDir, safeFile);
  const stat = await statIfExists(absPath);
  if (!stat || !stat.isFile() || stat.size <= 0) return null;
  const mimeType = VAULT_IMAGE_EXT_TO_MIME[path.extname(safeFile).toLowerCase()];
  if (!mimeType) return null;
  return { absPath, mimeType, sizeBytes: stat.size };
}

export const CONTROL_VIDEO_MAX_BYTES = 25 * 1024 * 1024;

export const CONTROL_VIDEO_ALLOWED_CONTENT_TYPES = [
  'video/webm',
  'application/octet-stream',
] as const;

/** Detects WebM / Matroska EBML header magic bytes (0x1A 0x45 0xDF 0xA3). */
export function detectWebmMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  );
}

export function assertSafeControlVideoFileName(fileName: unknown): string {
  if (
    typeof fileName !== 'string' ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    !/^cvid_[a-f0-9]{24}\.webm$/.test(fileName)
  ) {
    throw new MediaValidationError('Invalid control video filename.', 400);
  }
  return fileName;
}

export async function saveUploadedControlVideo(params: {
  projectId: unknown;
  bytes: Uint8Array;
  mediaRootDir: string;
  randomHex24: string;
}): Promise<{
  projectId: string;
  fileName: string;
  url: string;
  mimeType: 'video/webm';
  sizeBytes: number;
}> {
  const safeProj = assertSafeProjectId(params.projectId);
  if (!params.bytes || params.bytes.byteLength <= 0) {
    throw new MediaValidationError(
      'Uploaded control video is empty (0 bytes).',
      400
    );
  }
  if (params.bytes.byteLength > CONTROL_VIDEO_MAX_BYTES) {
    throw new MediaValidationError(
      `Control video is too large (${(params.bytes.byteLength / (1024 * 1024)).toFixed(1)} MB). Max is 25 MB.`,
      413
    );
  }
  if (!detectWebmMagicBytes(params.bytes)) {
    throw new MediaValidationError(
      'Unsupported control video format. Only WebM (EBML) video files are allowed.',
      415
    );
  }
  if (!/^[a-f0-9]{24}$/.test(params.randomHex24)) {
    throw new MediaValidationError(
      'Server failed to generate a safe control video id.',
      500
    );
  }
  // Filename is server-generated: never derived from client input.
  const fileName = assertSafeControlVideoFileName(
    `cvid_${params.randomHex24}.webm`
  );
  const projectDir = assertInsideProjectDir(
    path.resolve(params.mediaRootDir),
    safeProj
  );
  const controlVideosDir = assertInsideProjectDir(projectDir, 'control-videos');
  await fs.mkdir(controlVideosDir, { recursive: true });
  await atomicWriteAndReplaceFile(controlVideosDir, fileName, params.bytes);

  return {
    projectId: safeProj,
    fileName,
    url: `/api/media/${safeProj}/control-videos/${fileName}`,
    mimeType: 'video/webm',
    sizeBytes: params.bytes.byteLength,
  };
}

export async function resolveControlVideoFilePath(
  projectId: unknown,
  fileName: unknown,
  mediaRootDir: string
): Promise<{ absPath: string; mimeType: 'video/webm'; sizeBytes: number } | null> {
  const safeProj = assertSafeProjectId(projectId);
  const safeFile = assertSafeControlVideoFileName(fileName);
  const projectDir = assertInsideProjectDir(
    path.resolve(mediaRootDir),
    safeProj
  );
  const controlVideosDir = assertInsideProjectDir(projectDir, 'control-videos');
  const absPath = assertInsideProjectDir(controlVideosDir, safeFile);
  const stat = await statIfExists(absPath);
  if (!stat || !stat.isFile() || stat.size <= 0) return null;
  return { absPath, mimeType: 'video/webm', sizeBytes: stat.size };
}
