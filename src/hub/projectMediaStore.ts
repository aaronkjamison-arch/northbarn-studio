import fs from 'node:fs';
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

function readStemScoreIfPresent(projectDir: string): StemScoreSummary | null {
  const scorePath = path.join(projectDir, 'stem-score.json');
  if (!fs.existsSync(scorePath)) return null;
  try {
    const stat = fs.statSync(scorePath);
    if (!stat.isFile() || stat.size === 0) return null;
    const raw = JSON.parse(fs.readFileSync(scorePath, 'utf8')) as Record<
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

export function resolveProjectAudioFilePath(
  projectId: string,
  fileName: string,
  mediaRootDir: string
): { absPath: string; mimeType: string; sizeBytes: number } | null {
  const safeProj = assertSafeProjectId(projectId);
  const safeFile = assertSafeAudioFileName(fileName);
  const projectDir = path.join(path.resolve(mediaRootDir), safeProj);
  const absPath = assertInsideProjectDir(projectDir, safeFile);

  if (!fs.existsSync(absPath)) return null;
  const stat = fs.statSync(absPath);
  if (!stat.isFile() || stat.size <= 0) return null;

  return {
    absPath,
    mimeType: getAudioMimeType(safeFile),
    sizeBytes: stat.size,
  };
}

export function inspectProjectAudioManifest(
  projectId: string,
  mediaRootDir: string
): ProjectAudioManifest {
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

  if (!fs.existsSync(projectDir)) return empty;
  const dirStat = fs.statSync(projectDir);
  if (!dirStat.isDirectory()) return empty;

  const stems: Record<StemLaneId, { desc: AudioTrackDescriptor; mtimeMs: number } | null> = {
    drums: null,
    bass: null,
    melodics: null,
    vocals: null,
  };
  let masterCandidate: { desc: AudioTrackDescriptor; mtimeMs: number } | null = null;

  const entries = fs.readdirSync(projectDir);
  for (const entry of entries) {
    if (entry.endsWith('.tmp')) continue;
    const ext = path.extname(entry).toLowerCase();
    if (!SUPPORTED_AUDIO_EXTENSIONS[ext]) continue;
    if (!/^[a-zA-Z0-9._-]{2,140}$/.test(entry)) continue;

    const absPath = assertInsideProjectDir(projectDir, entry);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size <= 0) continue;

    const desc: AudioTrackDescriptor = {
      fileName: entry,
      sizeBytes: stat.size,
      mimeType: SUPPORTED_AUDIO_EXTENSIONS[ext]!,
      url: `/api/media/${encodeURIComponent(safeProj)}/file/${encodeURIComponent(entry)}`,
    };

    const baseLower = path.basename(entry, ext).toLowerCase();
    if (
      baseLower === 'drums' ||
      baseLower === 'bass' ||
      baseLower === 'melodics' ||
      baseLower === 'vocals'
    ) {
      const existing = stems[baseLower];
      if (!existing || stat.mtimeMs >= existing.mtimeMs) {
        stems[baseLower] = { desc, mtimeMs: stat.mtimeMs };
      }
    } else if (!masterCandidate || stat.mtimeMs >= masterCandidate.mtimeMs) {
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
    stemScore: hasPlayableAudio ? readStemScoreIfPresent(projectDir) : null,
  };
}

export function saveUploadedProjectAudio(params: {
  projectId: string;
  rawFileName: string;
  slot?: string;
  bytes: Uint8Array;
  mediaRootDir: string;
}): ProjectAudioManifest {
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
  fs.mkdirSync(projectDir, { recursive: true });

  const destPath = assertInsideProjectDir(projectDir, targetFileName);
  const tmpPath = assertInsideProjectDir(
    projectDir,
    `${targetFileName}.${Date.now()}.tmp`
  );
  fs.writeFileSync(tmpPath, params.bytes);
  fs.renameSync(tmpPath, destPath);

  return inspectProjectAudioManifest(safeProj, params.mediaRootDir);
}
