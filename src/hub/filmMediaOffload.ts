/**
 * Disk-backed 3D media offload helpers for Film Studio.
 *
 * Keeps `room.filmScenes` (persisted inside SQLite `roomExtra`) and Stage 6 RPCs
 * (`POST /api/jarvis/edit-timeline`, `POST /api/film/:projectId/stitch-master`)
 * free of multi-megabyte inline `data:` base64 strings, while hydrating disk-backed
 * `/api/vault/images/...` and `/api/media/...` URLs on demand for Shot Pack v3 export.
 *
 * Zero Node.js or third-party dependencies so both Vite browser bundles and
 * `tsx server.ts` / unit tests can import this module directly.
 */

import type { FilmSceneBlockCard } from './northBarnStudioStore';

export const FILM_SCENE_3D_MEDIA_FIELDS = [
  'start3DSnapUrl',
  'end3DSnapUrl',
  'aov3DSnapUrl',
  'controlVideoDataUrl',
  'start3DSnapUrl9x16',
  'end3DSnapUrl9x16',
  'aov3DSnapUrl9x16',
  'controlVideoDataUrl9x16',
] as const;

export type FilmScene3DMediaField = (typeof FILM_SCENE_3D_MEDIA_FIELDS)[number];

export const SHOT_PACK_PRIMARY_3D_MEDIA_FIELDS = [
  'start3DSnapUrl',
  'end3DSnapUrl',
  'aov3DSnapUrl',
  'controlVideoDataUrl',
] as const;

export type ShotPackPrimary3DMediaField =
  (typeof SHOT_PACK_PRIMARY_3D_MEDIA_FIELDS)[number];

export const DEFAULT_SHOT_PACK_HYDRATION_CONCURRENCY = 6;

export type ShotPackHydrationFieldMode = 'shotpack_primary' | 'all';

export interface ShotPackMediaHydrationOptions {
  /**
   * Maximum number of concurrent disk-backed media HTTP GET requests.
   * Defaults to `DEFAULT_SHOT_PACK_HYDRATION_CONCURRENCY` (`6`).
   */
  maxConcurrency?: number;
  /**
   * Controls which 3D media fields are hydrated:
   * - `'shotpack_primary'` (default): hydrates the 4 horizontal 16:9 fields
   *   (`start3DSnapUrl`, `end3DSnapUrl`, `aov3DSnapUrl`, `controlVideoDataUrl`),
   *   plus 9:16 fallback fields (`start3DSnapUrl9x16` when `start3DSnapUrl` is
   *   absent, and `controlVideoDataUrl9x16` when `controlVideoDataUrl` is
   *   absent) required by 48 GB Pod submissions.
   * - `'all'`: hydrates all 8 `FILM_SCENE_3D_MEDIA_FIELDS`.
   */
  fieldMode?: ShotPackHydrationFieldMode;
  /**
   * Optional shared in-flight/resolved URL promise cache (`trimmedUrl -> Promise<string>`).
   * When omitted, a fresh `Map` is created per hydration call.
   */
  urlCache?: Map<string, Promise<string>>;
}

export interface BeatSnapMediaUrls {
  start3DSnapUrl: string;
  end3DSnapUrl: string;
  aov3DSnapUrl: string;
}

export function isInlineDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.trim().startsWith('data:');
}

export function isDiskBackedMediaUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return (
    trimmed.startsWith('/api/vault/images/') || trimmed.startsWith('/api/media/')
  );
}

/**
 * Strips all 8 3D snapshot and control-video fields from a scene before
 * sending it in Stage 6 RPC request bodies (`edit-timeline`, `stitch-master`).
 */
export function stripFilmScene3DMediaFields(
  scene: FilmSceneBlockCard
): FilmSceneBlockCard {
  const next: FilmSceneBlockCard = {
    ...scene,
    ...(scene.takes ? { takes: scene.takes.map((t) => ({ ...t })) } : {}),
  };
  for (const field of FILM_SCENE_3D_MEDIA_FIELDS) {
    delete next[field];
  }
  return next;
}

export function stripFilmScenes3DMediaFields(
  scenes: readonly FilmSceneBlockCard[]
): FilmSceneBlockCard[] {
  return scenes.map(stripFilmScene3DMediaFields);
}

/**
 * Removes any inline `data:` base64 media strings from a scene's 8 3D media
 * fields while preserving lightweight disk-backed URLs (`/api/vault/images/...`,
 * `/api/media/...`).
 */
export function stripInlineBase64FromFilmScene(
  scene: FilmSceneBlockCard
): FilmSceneBlockCard {
  const next: FilmSceneBlockCard = {
    ...scene,
    ...(scene.takes ? { takes: scene.takes.map((t) => ({ ...t })) } : {}),
  };
  for (const field of FILM_SCENE_3D_MEDIA_FIELDS) {
    if (isInlineDataUrl(next[field])) {
      delete next[field];
    }
  }
  return next;
}

const SPLIT_ID_SUFFIX_RE = /-split-\d+-[a-z0-9-]+$/i;

function resolveSplitParentId(sceneId: string): string | null {
  if (!SPLIT_ID_SUFFIX_RE.test(sceneId)) return null;
  const stripped = sceneId.replace(SPLIT_ID_SUFFIX_RE, '');
  return stripped.length > 0 ? stripped : null;
}

/**
 * Merges preserved 3D snapshot and control-video URLs from `currentScenes` back
 * onto `afterScenes` (returned by `POST /api/jarvis/edit-timeline`) when the
 * user applies a pending AI timeline edit proposal.
 *
 * Matches by exact scene `id`, or for split clips (`<parentId>-split-...`) by
 * walking up to the original parent scene `id`. Never copies inline `data:` URLs.
 */
export function mergePreservedSceneMediaUrls(
  afterScenes: readonly FilmSceneBlockCard[],
  currentScenes: readonly FilmSceneBlockCard[]
): FilmSceneBlockCard[] {
  const byId = new Map<string, FilmSceneBlockCard>();
  for (const scene of currentScenes) {
    byId.set(scene.id, scene);
  }

  const findSourceScene = (sceneId: string): FilmSceneBlockCard | undefined => {
    const direct = byId.get(sceneId);
    if (direct) return direct;
    let cursor: string | null = sceneId;
    for (let depth = 0; depth < 8; depth += 1) {
      const parentId = resolveSplitParentId(cursor);
      if (!parentId) break;
      const parent = byId.get(parentId);
      if (parent) return parent;
      cursor = parentId;
    }
    return undefined;
  };

  return afterScenes.map((afterScene) => {
    const source = findSourceScene(afterScene.id);
    if (!source) return stripInlineBase64FromFilmScene(afterScene);

    const merged = stripInlineBase64FromFilmScene(afterScene);
    for (const field of FILM_SCENE_3D_MEDIA_FIELDS) {
      const existingOnAfter = merged[field];
      const preserved = source[field];
      if (
        !existingOnAfter &&
        typeof preserved === 'string' &&
        preserved.trim().length > 0 &&
        !isInlineDataUrl(preserved)
      ) {
        merged[field] = preserved;
      }
    }
    return merged;
  });
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
      'base64'
    );
  }
  const CHUNK_SIZE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const sub = bytes.subarray(i, i + CHUNK_SIZE);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function decodeDataUrlToBytes(dataUrl: string): {
  bytes: Uint8Array;
  mimeType: string;
} {
  const match = dataUrl.match(/^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/i);
  if (!match) {
    throw new Error('Expected a valid base64 data URL.');
  }
  const mimeType = match[1]!.trim().toLowerCase();
  const bytes = base64ToBytes(match[2]!);
  if (bytes.byteLength === 0) {
    throw new Error('Decoded data URL payload is empty (0 bytes).');
  }
  return { bytes, mimeType };
}

export function encodeBytesToDataUrl(
  bytes: Uint8Array,
  mimeType: string
): string {
  return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
}

async function readErrorMessageFromResponse(
  res: Response,
  fallback: string
): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data?.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
  } catch {
    // Response was not JSON
  }
  return `${fallback} (HTTP ${res.status})`;
}

/**
 * Uploads a single baked 3D snapshot (`data:image/png;base64,...` or
 * `data:image/jpeg;base64,...`) to `POST /api/vault/images/upload?studioId=film`
 * and returns the disk-backed `/api/vault/images/film/vimg_...` URL.
 *
 * Fails explicitly on error — never falls back to inline base64 storage.
 */
export async function uploadVaultSnapshotImage(
  imageUrlOrDataUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  if (isDiskBackedMediaUrl(imageUrlOrDataUrl)) {
    return imageUrlOrDataUrl.trim();
  }
  const { bytes, mimeType } = decodeDataUrlToBytes(imageUrlOrDataUrl);
  if (
    mimeType !== 'image/png' &&
    mimeType !== 'image/jpeg' &&
    mimeType !== 'image/webp'
  ) {
    throw new Error(
      `Unsupported 3D snapshot image type "${mimeType}". Expected PNG, JPEG, or WEBP.`
    );
  }
  const res = await fetchImpl('/api/vault/images/upload?studioId=film', {
    method: 'POST',
    headers: { 'Content-Type': mimeType },
    body: bytes as unknown as BodyInit,
  });
  if (!res.ok) {
    throw new Error(
      await readErrorMessageFromResponse(
        res,
        'Failed to upload 3D snapshot to Media Vault'
      )
    );
  }
  const data = (await res.json()) as {
    ok?: boolean;
    image?: { url?: unknown };
  };
  const url = data?.image?.url;
  if (typeof url !== 'string' || !url.startsWith('/api/vault/images/film/')) {
    throw new Error(
      'Media Vault upload succeeded but did not return a valid /api/vault/images/film/... URL.'
    );
  }
  return url;
}

/**
 * Uploads all three baked 3D snapshots (Start, End, Depth+Normal AOV) for a
 * beat to Media Vault and returns their disk-backed `/api/vault/images/film/...`
 * URLs.
 */
export async function uploadBeatSnapBundleToVault(
  bundle: BeatSnapMediaUrls,
  fetchImpl: typeof fetch = fetch
): Promise<BeatSnapMediaUrls> {
  const [start3DSnapUrl, end3DSnapUrl, aov3DSnapUrl] = await Promise.all([
    uploadVaultSnapshotImage(bundle.start3DSnapUrl, fetchImpl),
    uploadVaultSnapshotImage(bundle.end3DSnapUrl, fetchImpl),
    uploadVaultSnapshotImage(bundle.aov3DSnapUrl, fetchImpl),
  ]);
  return { start3DSnapUrl, end3DSnapUrl, aov3DSnapUrl };
}

/**
 * Uploads a recorded WebM control video binary to
 * `POST /api/media/:projectId/control-videos` and returns the disk-backed
 * `/api/media/:projectId/control-videos/cvid_...webm` URL.
 *
 * Fails explicitly on error — never falls back to inline base64 storage.
 */
export async function uploadControlVideoToDisk(
  projectId: string,
  input: { blob?: Blob; bytes?: Uint8Array; dataUrl?: string },
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  if (!projectId || !projectId.trim()) {
    throw new Error('Cannot upload control video: projectId is required.');
  }
  let body: BodyInit;
  if (input.bytes && input.bytes.byteLength > 0) {
    body = input.bytes as unknown as BodyInit;
  } else if (input.blob && input.blob.size > 0) {
    body = input.blob;
  } else if (typeof input.dataUrl === 'string' && input.dataUrl.length > 0) {
    if (isDiskBackedMediaUrl(input.dataUrl)) {
      return input.dataUrl.trim();
    }
    const { bytes } = decodeDataUrlToBytes(input.dataUrl);
    body = bytes as unknown as BodyInit;
  } else {
    throw new Error('Cannot upload control video: recorded WebM payload is empty.');
  }

  const res = await fetchImpl(
    `/api/media/${encodeURIComponent(projectId.trim())}/control-videos`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'video/webm' },
      body,
    }
  );
  if (!res.ok) {
    throw new Error(
      await readErrorMessageFromResponse(
        res,
        'Failed to upload WebM control video to disk'
      )
    );
  }
  const data = (await res.json()) as {
    ok?: boolean;
    video?: { url?: unknown };
  };
  const url = data?.video?.url;
  if (typeof url !== 'string' || !url.startsWith('/api/media/')) {
    throw new Error(
      'Control video upload succeeded but did not return a valid /api/media/... URL.'
    );
  }
  return url;
}

function inferMimeTypeFromMediaUrl(url: string): string {
  const clean = url.split('?')[0]?.toLowerCase() ?? '';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.webm')) return 'video/webm';
  return 'application/octet-stream';
}

/**
 * Fetches a disk-backed `/api/vault/images/...` or `/api/media/...` URL on
 * demand and encodes it as a base64 `data:` URL for portable Shot Pack v3
 * export. Passes existing `data:` URLs through unchanged.
 */
export async function hydrateDiskMediaUrlToDataUrl(
  url: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<string | undefined> {
  if (!url || !url.trim()) return url;
  const trimmed = url.trim();
  if (isInlineDataUrl(trimmed)) return trimmed;
  if (!isDiskBackedMediaUrl(trimmed)) return trimmed;

  const res = await fetchImpl(trimmed, { method: 'GET' });
  if (!res.ok) {
    throw new Error(
      await readErrorMessageFromResponse(
        res,
        `Failed to load disk-backed 3D media "${trimmed}" for Shot Pack export`
      )
    );
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new Error(
      `Disk-backed 3D media "${trimmed}" is empty (0 bytes) and cannot be exported.`
    );
  }
  const headerMime =
    res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  const mimeType =
    headerMime && headerMime !== 'application/octet-stream'
      ? headerMime
      : inferMimeTypeFromMediaUrl(trimmed);
  return encodeBytesToDataUrl(bytes, mimeType);
}

function hasNonEmptyMediaUrl(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function resolveHydrationConcurrency(maxConcurrency?: number): number {
  if (
    typeof maxConcurrency !== 'number' ||
    !Number.isFinite(maxConcurrency) ||
    maxConcurrency < 1
  ) {
    return DEFAULT_SHOT_PACK_HYDRATION_CONCURRENCY;
  }
  return Math.floor(maxConcurrency);
}

function resolveFieldsToHydrateForScene(
  scene: FilmSceneBlockCard,
  fieldMode: ShotPackHydrationFieldMode
): readonly FilmScene3DMediaField[] {
  if (fieldMode === 'all') {
    return FILM_SCENE_3D_MEDIA_FIELDS;
  }
  const fields: FilmScene3DMediaField[] = [
    ...SHOT_PACK_PRIMARY_3D_MEDIA_FIELDS,
  ];
  if (!hasNonEmptyMediaUrl(scene.start3DSnapUrl)) {
    fields.push('start3DSnapUrl9x16');
  }
  if (!hasNonEmptyMediaUrl(scene.controlVideoDataUrl)) {
    fields.push('controlVideoDataUrl9x16');
  }
  return fields;
}

/**
 * Hydrates a scene's disk-backed 3D snapshot and control-video URLs into base64
 * `data:` URLs on demand right before building/normalizing a portable
 * `northbarn.shotpack.v3` file.
 *
 * By default (`fieldMode: 'shotpack_primary'`), hydrates the 4 horizontal 16:9
 * fields used by `buildRunPodAntigravityShotPack` plus 9:16 fallback fields
 * (`start3DSnapUrl9x16` / `controlVideoDataUrl9x16`) when the corresponding
 * 16:9 field is absent, deduplicates identical disk URLs, and bounds in-flight
 * HTTP fetches (`maxConcurrency = 6`).
 */
export async function hydrateSceneMediaForShotPack(
  scene: FilmSceneBlockCard,
  fetchImpl: typeof fetch = fetch,
  options: ShotPackMediaHydrationOptions = {}
): Promise<FilmSceneBlockCard> {
  const [hydrated] = await hydrateScenesMediaForShotPack(
    [scene],
    fetchImpl,
    options
  );
  return hydrated!;
}

/**
 * Hydrates all scenes' disk-backed 3D snapshot and control-video URLs into
 * portable base64 `data:` URLs on demand before building a multi-scene
 * `northbarn.shotpack_bundle.v3` export.
 *
 * Deduplicates identical disk-backed URLs across scenes and fields (e.g. split
 * clips inheriting parent URLs), hydrates only required fields by default, and
 * bounds concurrent fetches with a fail-closed worker pool (`maxConcurrency = 6`).
 */
export async function hydrateScenesMediaForShotPack(
  scenes: readonly FilmSceneBlockCard[],
  fetchImpl: typeof fetch = fetch,
  options: ShotPackMediaHydrationOptions = {}
): Promise<FilmSceneBlockCard[]> {
  if (scenes.length === 0) return [];

  const fieldMode: ShotPackHydrationFieldMode =
    options.fieldMode ?? 'shotpack_primary';
  const maxConcurrency = resolveHydrationConcurrency(options.maxConcurrency);
  const urlCache = options.urlCache ?? new Map<string, Promise<string>>();

  const hydratedScenes: FilmSceneBlockCard[] = scenes.map((scene) => ({
    ...scene,
  }));

  const targetsByUrl = new Map<
    string,
    Array<{ sceneIndex: number; field: FilmScene3DMediaField }>
  >();

  for (let sceneIndex = 0; sceneIndex < scenes.length; sceneIndex += 1) {
    const scene = scenes[sceneIndex]!;
    const fields = resolveFieldsToHydrateForScene(scene, fieldMode);
    for (const field of fields) {
      const rawValue = scene[field];
      if (typeof rawValue !== 'string' || !rawValue.trim()) {
        continue;
      }
      const trimmed = rawValue.trim();
      if (isInlineDataUrl(trimmed) || !isDiskBackedMediaUrl(trimmed)) {
        hydratedScenes[sceneIndex]![field] = trimmed;
        continue;
      }
      let targets = targetsByUrl.get(trimmed);
      if (!targets) {
        targets = [];
        targetsByUrl.set(trimmed, targets);
      }
      targets.push({ sceneIndex, field });
    }
  }

  if (targetsByUrl.size === 0) {
    return hydratedScenes;
  }

  const cachedUrls: string[] = [];
  const uncachedUrls: string[] = [];
  for (const url of targetsByUrl.keys()) {
    if (urlCache.has(url)) {
      cachedUrls.push(url);
    } else {
      uncachedUrls.push(url);
    }
  }

  const resolvedByUrl = new Map<string, string>();
  let nextIndex = 0;
  let hasFailed = false;
  let firstError: unknown = undefined;

  const recordFailure = (err: unknown): unknown => {
    if (!hasFailed) {
      hasFailed = true;
      firstError = err;
    }
    return firstError;
  };

  const cachedTasks = cachedUrls.map(async (url) => {
    const existing = urlCache.get(url);
    if (!existing) return;
    try {
      const dataUrl = await existing;
      resolvedByUrl.set(url, dataUrl);
    } catch (err) {
      if (urlCache.get(url) === existing) {
        urlCache.delete(url);
      }
      throw recordFailure(err);
    }
  });

  const workerCount = Math.min(maxConcurrency, uncachedUrls.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (!hasFailed) {
      const index = nextIndex;
      if (index >= uncachedUrls.length) return;
      nextIndex += 1;

      const url = uncachedUrls[index]!;
      let pending = urlCache.get(url);
      let createdHere = false;
      if (!pending) {
        pending = hydrateDiskMediaUrlToDataUrl(url, fetchImpl).then((value) => {
          if (typeof value !== 'string' || !value) {
            throw new Error(
              `Disk-backed 3D media "${url}" did not resolve to a valid data URL.`
            );
          }
          return value;
        });
        urlCache.set(url, pending);
        createdHere = true;
      }

      try {
        const dataUrl = await pending;
        resolvedByUrl.set(url, dataUrl);
      } catch (err) {
        if (createdHere && urlCache.get(url) === pending) {
          urlCache.delete(url);
        }
        throw recordFailure(err);
      }
    }
  });

  await Promise.all([...cachedTasks, ...workers]);

  for (const [url, targets] of targetsByUrl.entries()) {
    const dataUrl = resolvedByUrl.get(url);
    if (dataUrl === undefined) {
      throw new Error(
        `Failed to resolve disk-backed 3D media "${url}" during Shot Pack hydration.`
      );
    }
    for (const { sceneIndex, field } of targets) {
      hydratedScenes[sceneIndex]![field] = dataUrl;
    }
  }

  return hydratedScenes;
}
