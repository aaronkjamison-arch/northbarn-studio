import crypto from 'node:crypto';
import { isSafeControlVideoFilename } from '../hub/shotPackGuardrails';
import { DomainValidationError } from '../hub/studioValidators';
import {
  fetchPinnedCloudGpu,
  type ResolvedCloudGpuTarget,
} from './pinnedCloudGpuClient';

export const SAFE_COMFY_UPLOADED_FILENAME_RE = /^[a-zA-Z0-9._-]{1,140}$/;
export const MAX_CONTROL_VIDEO_BYTES = 25 * 1024 * 1024;

const CONTROL_VIDEO_DATA_URL_RE =
  /^data:(video\/(?:webm|mp4))(?:;[a-zA-Z0-9.=_-]+)*;base64,(.+)$/;

export class CloudGpuMediaUploadError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'CloudGpuMediaUploadError';
    this.statusCode = statusCode;
  }
}

/**
 * Validates a ComfyUI uploaded filename against `/^[a-zA-Z0-9._-]{1,140}$/`
 * while rejecting path traversal segments (`..` and `.`).
 */
export function isSafeComfyUploadedFilename(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    SAFE_COMFY_UPLOADED_FILENAME_RE.test(value) &&
    !value.includes('..') &&
    value !== '.'
  );
}

export interface DecodedControlVideo {
  mimeType: 'video/webm' | 'video/mp4';
  ext: 'webm' | 'mp4';
  buffer: Buffer;
}

/**
 * Strictly validates a base64 `data:video/(webm|mp4)...;base64,...` data URL
 * and enforces the non-empty <= 25 MB limit. Throws `DomainValidationError` (HTTP 400).
 */
export function parseControlVideoDataUrl(
  raw: unknown,
  field = 'controlVideoDataUrl'
): DecodedControlVideo {
  if (typeof raw !== 'string') {
    throw new DomainValidationError(
      field,
      'controlVideoDataUrl must be a base64-encoded video/webm or video/mp4 data URL.'
    );
  }
  const match = raw.match(CONTROL_VIDEO_DATA_URL_RE);
  if (!match) {
    throw new DomainValidationError(
      field,
      'controlVideoDataUrl must be a base64-encoded video/webm or video/mp4 data URL.'
    );
  }
  const mimeType = match[1] as 'video/webm' | 'video/mp4';
  const ext: 'webm' | 'mp4' = mimeType === 'video/mp4' ? 'mp4' : 'webm';
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_CONTROL_VIDEO_BYTES) {
    throw new DomainValidationError(
      field,
      'Control video must be non-empty and <= 25 MB.'
    );
  }
  return { mimeType, ext, buffer };
}

/**
 * Generates a collision-safe guide PNG filename with a cryptographically random
 * suffix so concurrent beats never overwrite each other on ComfyUI.
 */
export function buildCollisionSafeGuidePngFilename(
  nowMs = Date.now(),
  randomHex = crypto.randomBytes(6).toString('hex')
): string {
  return `loom3d_guide_${nowMs}_${randomHex}.png`;
}

/**
 * Generates a collision-safe control video filename with a cryptographically
 * random suffix while preserving `isSafeControlVideoFilename` invariants.
 */
export function buildCollisionSafeControlVideoFilename(
  rawFilename: string | null | undefined,
  ext: 'webm' | 'mp4',
  nowMs = Date.now(),
  randomHex = crypto.randomBytes(6).toString('hex')
): string {
  const trimmed = typeof rawFilename === 'string' ? rawFilename.trim() : '';
  if (trimmed && isSafeControlVideoFilename(trimmed)) {
    const extMatch = trimmed.match(/(\.(?:webm|mp4))$/i);
    const fileExt = extMatch ? extMatch[1].toLowerCase() : `.${ext}`;
    const rawStem = extMatch
      ? trimmed.slice(0, trimmed.length - extMatch[1].length)
      : trimmed;
    const maxStemLen = Math.max(1, 120 - 1 - randomHex.length - fileExt.length);
    const stem = rawStem.slice(0, maxStemLen) || 'loom3d_control';
    const candidate = `${stem}_${randomHex}${fileExt}`;
    if (isSafeControlVideoFilename(candidate)) {
      return candidate;
    }
  }
  return `loom3d_control_${nowMs}_${randomHex}.${ext}`;
}

export interface ConcurrentComfyMediaUploadOptions {
  target: ResolvedCloudGpuTarget;
  headers: Record<string, string>;
  pngBuffer: Buffer | null;
  controlVideo: {
    buffer: Buffer;
    mimeType: 'video/webm' | 'video/mp4';
    filename: string;
  } | null;
  fetchImpl?: typeof fetchPinnedCloudGpu;
}

export interface ConcurrentComfyMediaUploadResult {
  uploadedImageName?: string;
  uploadedControlVideoName?: string;
}

/**
 * Uploads guide PNG and/or control video to ComfyUI `/upload/image` concurrently
 * via `Promise.all` over the DNS-pinned keep-alive client.
 */
export async function uploadMediaToComfyConcurrently(
  options: ConcurrentComfyMediaUploadOptions
): Promise<ConcurrentComfyMediaUploadResult> {
  const {
    target,
    headers,
    pngBuffer,
    controlVideo,
    fetchImpl = fetchPinnedCloudGpu,
  } = options;

  const uploadPngPromise: Promise<string | undefined> = pngBuffer
    ? (async () => {
        const safeName = buildCollisionSafeGuidePngFilename();
        const form = new FormData();
        form.append(
          'image',
          new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }),
          safeName
        );
        form.append('overwrite', 'true');

        const upRes = await fetchImpl(target, '/upload/image', {
          method: 'POST',
          headers,
          body: form,
          timeoutMs: 15000,
        });
        if (!upRes.ok) {
          throw new CloudGpuMediaUploadError(
            `ComfyUI /upload/image returned HTTP ${upRes.status}.`,
            502
          );
        }
        const upJson = (await upRes.json().catch(() => null)) as {
          name?: unknown;
        } | null;
        if (!isSafeComfyUploadedFilename(upJson?.name)) {
          throw new CloudGpuMediaUploadError(
            'ComfyUI /upload/image returned a missing or invalid filename.',
            502
          );
        }
        return upJson.name;
      })()
    : Promise.resolve(undefined);

  const uploadVideoPromise: Promise<string | undefined> = controlVideo
    ? (async () => {
        const videoForm = new FormData();
        videoForm.append(
          'image',
          new Blob([new Uint8Array(controlVideo.buffer)], {
            type: controlVideo.mimeType,
          }),
          controlVideo.filename
        );
        videoForm.append('overwrite', 'true');

        const upVideoRes = await fetchImpl(target, '/upload/image', {
          method: 'POST',
          headers,
          body: videoForm,
          timeoutMs: 25000,
        });
        if (!upVideoRes.ok) {
          throw new CloudGpuMediaUploadError(
            `ComfyUI control video upload returned HTTP ${upVideoRes.status}.`,
            502
          );
        }
        const upVideoJson = (await upVideoRes.json().catch(() => ({}))) as {
          name?: unknown;
        };
        return isSafeControlVideoFilename(upVideoJson.name)
          ? upVideoJson.name
          : controlVideo.filename;
      })()
    : Promise.resolve(undefined);

  const [uploadedImageName, uploadedControlVideoName] = await Promise.all([
    uploadPngPromise,
    uploadVideoPromise,
  ]);

  return {
    ...(uploadedImageName ? { uploadedImageName } : {}),
    ...(uploadedControlVideoName ? { uploadedControlVideoName } : {}),
  };
}
