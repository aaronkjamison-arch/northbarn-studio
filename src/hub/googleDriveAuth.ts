import {
  classifyStudioDriveFile,
  detectDuplicateDriveFolders,
  GOOGLE_DRIVE_SCOPES,
  type DuplicateDriveFolderWarning,
  type StudioDriveFileItem,
} from './studioHubPlanner';

export interface DriveAuthUser {
  email: string | null;
  displayName?: string | null;
  /** Why the account email is unknown (Drive access itself was still granted). */
  profileError?: string | null;
}

interface GisTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: GisTokenResponse) => void;
            error_callback?: (err: { message?: string; type?: string }) => void;
          }) => GisTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

// Strictly in-memory token cache (never stored in localStorage or sessionStorage)
let cachedAccessToken: string | null = null;
let cachedDriveUser: DriveAuthUser | null = null;
let gisLoadPromise: Promise<void> | null = null;

function ensureGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-northbarn-gis="1"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Google Identity Services.')),
        { once: true }
      );
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.northbarnGis = '1';
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services script.'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export function initDriveAuth(
  onAuthSuccess?: (user: DriveAuthUser, token: string) => void,
  onAuthFailure?: (user: DriveAuthUser | null) => void
): () => void {
  if (cachedDriveUser && cachedAccessToken) {
    onAuthSuccess?.(cachedDriveUser, cachedAccessToken);
  } else {
    onAuthFailure?.(null);
  }
  return () => {
    // No external Firebase listener teardown needed
  };
}

export async function googleDriveSignIn(): Promise<{
  user: DriveAuthUser;
  accessToken: string;
} | null> {
  const clientId = (
    import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
  )?.trim();

  if (!clientId) {
    throw new Error(
      'Optional Google Drive OAuth requires VITE_GOOGLE_CLIENT_ID in .env (Studio persistence already saves automatically to built-in SQLite WAL).'
    );
  }

  await ensureGoogleIdentityScript();
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services OAuth2 client is unavailable.');
  }

  const accessToken = await new Promise<string>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: [...GOOGLE_DRIVE_SCOPES, 'https://www.googleapis.com/auth/userinfo.email'].join(' '),
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(
            new Error(
              resp.error_description ||
                resp.error ||
                'Google Drive access token was not granted.'
            )
          );
          return;
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err.message || 'Google OAuth popup closed or blocked.'));
      },
    });
    tokenClient.requestAccessToken({ prompt: 'consent' });
  });

  // Drive access was granted. The account email is optional: if Google does not return it,
  // we keep email = null and record the real reason instead of inventing a label.
  let email: string | null = null;
  let profileError: string | null = null;
  try {
    const profileRes = await fetch(
      'https://www.googleapis.com/oauth2/v3/userinfo',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (profileRes.ok) {
      const profileJson = (await profileRes.json()) as {
        email?: string;
        name?: string;
      };
      email = profileJson.email || profileJson.name || null;
      if (!email) profileError = 'Google returned no email for this account.';
    } else {
      profileError = `Google account profile returned HTTP ${profileRes.status}.`;
    }
  } catch (err) {
    profileError =
      err instanceof Error
        ? `Google account profile request failed: ${err.message}`
        : 'Google account profile request failed.';
  }

  cachedAccessToken = accessToken;
  cachedDriveUser = { email, profileError };
  return { user: cachedDriveUser, accessToken };
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export async function googleDriveLogout(): Promise<void> {
  const token = cachedAccessToken;
  cachedAccessToken = null;
  cachedDriveUser = null;
  if (token && typeof window !== 'undefined') {
    window.google?.accounts?.oauth2?.revoke?.(token);
  }
}

interface RawDriveFile {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
}

export interface DriveWorkspaceScanResult {
  northBarnFolder: { id: string; name: string } | null;
  duplicateWarning: DuplicateDriveFolderWarning | null;
  workerHeartbeat: DriveWorkerHeartbeat | null;
  /** Real reason the worker_heartbeat.json lookup or read failed (null when it worked or none exists). */
  heartbeatError?: string | null;
  /** Real reason listing children of NorthBarn-Cloud-GPU failed (null when it worked or no folder was found). */
  folderListingError?: string | null;
  projectFolders: StudioDriveFileItem[];
  recentStudioFiles: StudioDriveFileItem[];
}

export interface DriveWorkerHeartbeat {
  /** Only set when the heartbeat file reports a GPU name. */
  gpuName?: string;
  /** Only set when the heartbeat file reports total VRAM. */
  totalVramMib?: number;
  freeVramMib?: number;
  comfyReady?: boolean;
  activeJob?: string | null;
  updatedAt?: string;
}

function positiveNumberOrUndefined(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Parses worker_heartbeat.json strictly: fields the worker did not report stay undefined.
 * No invented GPU names, sizes, or "ready" flags.
 */
export function parseWorkerHeartbeat(
  hbJson: Record<string, unknown>,
  fileModifiedTime?: string
): DriveWorkerHeartbeat {
  const gpuName =
    typeof hbJson.gpuName === 'string' && hbJson.gpuName.trim()
      ? hbJson.gpuName.trim()
      : typeof hbJson.gpu === 'string' && hbJson.gpu.trim()
        ? hbJson.gpu.trim()
        : undefined;
  const rawReady = hbJson.comfyReady ?? hbJson.comfy_ready;
  return {
    gpuName,
    totalVramMib: positiveNumberOrUndefined(
      hbJson.totalVramMib ?? hbJson.total_vram_mib
    ),
    freeVramMib: positiveNumberOrUndefined(
      hbJson.freeVramMib ?? hbJson.free_vram_mib
    ),
    comfyReady: rawReady === true || rawReady === 'true' || rawReady === 1,
    activeJob: typeof hbJson.activeJob === 'string' ? hbJson.activeJob : null,
    updatedAt:
      typeof hbJson.updatedAt === 'string' ? hbJson.updatedAt : fileModifiedTime,
  };
}

function mapRawDriveFile(f: RawDriveFile): StudioDriveFileItem | null {
  if (!f.id || !f.name) return null;
  const mimeType = f.mimeType || 'application/octet-stream';
  return {
    id: f.id,
    name: f.name,
    mimeType,
    sizeBytes: Number(f.size ?? 0) || 0,
    modifiedTime: f.modifiedTime || '',
    webViewLink: f.webViewLink,
    category: classifyStudioDriveFile(f.name, mimeType),
  };
}

async function driveGetJson<T>(url: string, token: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 || res.status === 403) {
    cachedAccessToken = null;
    throw new Error('DRIVE_AUTH_EXPIRED');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Google Drive returned HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}`);
  }
  return (await res.json()) as T;
}

/**
 * Read-only scan of Aaron's Google Drive for:
 * 1. NorthBarn-Cloud-GPU folder (+ duplicate-folder collision check + worker_heartbeat.json)
 * 2. Video / Film / Sister project folders & studio assets (.glb, audio stems, storyboards, takes)
 */
export async function scanNorthBarnDriveWorkspace(
  tokenOverride?: string | null
): Promise<DriveWorkspaceScanResult> {
  const token = tokenOverride ?? cachedAccessToken;
  if (!token) throw new Error('DRIVE_AUTH_REQUIRED');

  const fields = 'files(id,name,mimeType,size,modifiedTime,webViewLink,parents)';

  let heartbeatError: string | null = null;
  const [foldersRes, mediaRes, heartbeatRes] = await Promise.all([
    driveGetJson<{ files?: RawDriveFile[] }>(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
      )}&pageSize=60&orderBy=modifiedTime desc&fields=${encodeURIComponent(fields)}`,
      token
    ),
    driveGetJson<{ files?: RawDriveFile[] }>(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        "trashed = false and mimeType != 'application/vnd.google-apps.folder' and (name contains '.glb' or name contains '.flac' or name contains '.mp3' or name contains '.wav' or name contains '.mp4' or name contains '.png' or name contains '.jpg' or name contains '.webp' or name contains '.md' or name contains 'runway' or name contains 'higgsfield' or name contains 'flow' or name contains 'jarvis' or name contains 'stem-score' or name contains 'story' or name contains 'beat' or name contains 'video' or name contains 'sister' or name contains 'film')"
      )}&pageSize=60&orderBy=modifiedTime desc&fields=${encodeURIComponent(fields)}`,
      token
    ),
    driveGetJson<{ files?: RawDriveFile[] }>(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        "name = 'worker_heartbeat.json' and trashed = false"
      )}&pageSize=3&orderBy=modifiedTime desc&fields=${encodeURIComponent(fields)}`,
      token
    ).catch((err: unknown): { files?: RawDriveFile[] } => {
      heartbeatError = `Could not look up worker_heartbeat.json: ${
        err instanceof Error ? err.message : String(err)
      }`;
      return { files: [] };
    }),
  ]);

  const rawFolders = (foldersRes.files ?? [])
    .map(mapRawDriveFile)
    .filter((x): x is StudioDriveFileItem => Boolean(x));

  const duplicateWarning = detectDuplicateDriveFolders(
    rawFolders.map((f) => ({ id: f.id, name: f.name })),
    'NorthBarn-Cloud-GPU'
  );

  const northBarnHit =
    rawFolders.find((f) => f.name.trim().toLowerCase() === 'northbarn-cloud-gpu') ??
    rawFolders.find((f) => f.name.toLowerCase().includes('northbarn')) ??
    null;

  let workerHeartbeat: DriveWorkspaceScanResult['workerHeartbeat'] = null;
  const hbFile = heartbeatRes.files?.[0];
  if (hbFile?.id) {
    try {
      const hbJson = await driveGetJson<Record<string, unknown>>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(hbFile.id)}?alt=media`,
        token
      );
      workerHeartbeat = parseWorkerHeartbeat(hbJson, hbFile.modifiedTime);
    } catch (err) {
      heartbeatError = `worker_heartbeat.json exists but could not be read: ${
        err instanceof Error ? err.message : String(err)
      }`;
    }
  }

  // Also list inside NorthBarn-Cloud-GPU if found so Aaron immediately sees his cloud studio contents
  let northBarnChildren: StudioDriveFileItem[] = [];
  let folderListingError: string | null = null;
  if (northBarnHit) {
    try {
      const childRes = await driveGetJson<{ files?: RawDriveFile[] }>(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
          `'${northBarnHit.id}' in parents and trashed = false`
        )}&pageSize=30&orderBy=modifiedTime desc&fields=${encodeURIComponent(fields)}`,
        token
      );
      northBarnChildren = (childRes.files ?? [])
        .map(mapRawDriveFile)
        .filter((x): x is StudioDriveFileItem => Boolean(x));
    } catch (err: unknown) {
      folderListingError = `Could not list contents of ${northBarnHit.name}: ${
        err instanceof Error ? err.message : String(err)
      }`;
    }
  }

  const seenIds = new Set<string>();
  const recentStudioFiles: StudioDriveFileItem[] = [];
  for (const item of [
    ...northBarnChildren.filter((c) => c.category !== 'folder'),
    ...(mediaRes.files ?? [])
      .map(mapRawDriveFile)
      .filter((x): x is StudioDriveFileItem => Boolean(x)),
  ]) {
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      recentStudioFiles.push(item);
    }
  }

  return {
    northBarnFolder: northBarnHit
      ? { id: northBarnHit.id, name: northBarnHit.name }
      : null,
    duplicateWarning,
    workerHeartbeat,
    heartbeatError,
    folderListingError,
    projectFolders: rawFolders.slice(0, 24),
    recentStudioFiles: recentStudioFiles.slice(0, 40),
  };
}

/**
 * Live search across Google Drive (or inside a specific folder) by plain-English query.
 */
export async function searchStudioDriveFiles(
  queryText: string,
  folderId?: string | null
): Promise<StudioDriveFileItem[]> {
  const token = cachedAccessToken;
  if (!token) throw new Error('DRIVE_AUTH_REQUIRED');

  const safeQ = queryText.replace(/\\/g, '\\\\').replace(/'/g, "\\'").trim();
  const clauses = ['trashed = false'];
  if (folderId) {
    clauses.push(`'${folderId.replace(/[^a-zA-Z0-9_-]/g, '')}' in parents`);
  }
  if (safeQ) {
    clauses.push(`name contains '${safeQ}'`);
  }

  const fields = 'files(id,name,mimeType,size,modifiedTime,webViewLink,parents)';
  const res = await driveGetJson<{ files?: RawDriveFile[] }>(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      clauses.join(' and ')
    )}&pageSize=40&orderBy=modifiedTime desc&fields=${encodeURIComponent(fields)}`,
    token
  );

  return (res.files ?? [])
    .map(mapRawDriveFile)
    .filter((x): x is StudioDriveFileItem => Boolean(x));
}

/**
 * Downloads a file from Google Drive (such as a .glb character mesh, reference PNG, or JSON note)
 * into memory so Aaron can mount it onto Loom3D's Cinema Stage or feed it to Jarvis.
 */
export async function downloadDriveFileBlob(fileId: string): Promise<Blob> {
  const token = cachedAccessToken;
  if (!token) throw new Error('DRIVE_AUTH_REQUIRED');

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401 || res.status === 403) {
    cachedAccessToken = null;
    throw new Error('DRIVE_AUTH_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`Failed to download Drive file (HTTP ${res.status}).`);
  }
  return await res.blob();
}

async function ensureChildFolder(
  parentId: string,
  folderName: string,
  token: string
): Promise<string> {
  const q = `'${parentId}' in parents and name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const existing = await driveGetJson<{ files?: RawDriveFile[] }>(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=2&fields=files(id,name)`,
    token
  );
  if (existing.files?.[0]?.id) {
    return existing.files[0].id;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Could not create Drive folder ${folderName} (HTTP ${createRes.status}).`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

async function uploadMultipartFileToDrive(params: {
  parentId: string;
  filename: string;
  mimeType: string;
  blob: Blob;
  token: string;
}): Promise<{ id: string; name: string }> {
  const metadata = {
    name: params.filename,
    parents: [params.parentId],
  };
  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', params.blob, params.filename);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${params.token}` },
      body: form,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Drive upload failed for ${params.filename} (HTTP ${res.status})${
        errText ? `: ${errText.slice(0, 120)}` : ''
      }`
    );
  }
  return (await res.json()) as { id: string; name: string };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  const header = dataUrl.slice(0, commaIdx);
  const b64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+);base64/);
  const mime = mimeMatch?.[1] || 'image/png';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * IMPORTANT: Call ONLY after the user clicks Confirm in the explicit confirmation dialog!
 * Saves staged Shot Pack PNGs into NorthBarn-Cloud-GPU/inputs/<jobId>/ and drops the
 * atomic job JSON into NorthBarn-Cloud-GPU/jobs/pending/<jobId>.json so the RunPod 48 GB
 * Cloud GPU worker picks it up automatically.
 */
export async function saveConfirmedJobAndShotPackToDrive(params: {
  northBarnRootFolderId?: string | null;
  jobFilename: string;
  jobPayload: Record<string, unknown>;
  shotFrames?: Array<{ filename: string; dataUrl: string }>;
}): Promise<{
  rootFolderName: string;
  savedFiles: string[];
}> {
  const token = cachedAccessToken;
  if (!token) throw new Error('DRIVE_AUTH_REQUIRED');

  let rootId = params.northBarnRootFolderId ?? null;
  const rootFolderName = 'NorthBarn-Cloud-GPU';

  if (!rootId) {
    const found = await driveGetJson<{ files?: RawDriveFile[] }>(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        "name = 'NorthBarn-Cloud-GPU' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
      )}&pageSize=2&fields=files(id,name)`,
      token
    );
    if (found.files?.[0]?.id) {
      rootId = found.files[0].id;
    } else {
      const createRoot = await fetch('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: rootFolderName,
          mimeType: 'application/vnd.google-apps.folder',
        }),
      });
      if (!createRoot.ok) {
        throw new Error('Could not create NorthBarn-Cloud-GPU folder on Google Drive.');
      }
      const rootCreated = (await createRoot.json()) as { id: string };
      rootId = rootCreated.id;
    }
  }

  const inputsFolderId = await ensureChildFolder(rootId, 'inputs', token);
  const jobsFolderId = await ensureChildFolder(rootId, 'jobs', token);
  const pendingFolderId = await ensureChildFolder(jobsFolderId, 'pending', token);

  const savedFiles: string[] = [];

  if (params.shotFrames && params.shotFrames.length > 0) {
    for (const frame of params.shotFrames) {
      if (!frame.dataUrl.startsWith('data:image/')) continue;
      const uploaded = await uploadMultipartFileToDrive({
        parentId: inputsFolderId,
        filename: frame.filename,
        mimeType: 'image/png',
        blob: dataUrlToBlob(frame.dataUrl),
        token,
      });
      savedFiles.push(`inputs/${uploaded.name}`);
    }
  }

  const jobBlob = new Blob([JSON.stringify(params.jobPayload, null, 2)], {
    type: 'application/json',
  });
  const uploadedJob = await uploadMultipartFileToDrive({
    parentId: pendingFolderId,
    filename: params.jobFilename,
    mimeType: 'application/json',
    blob: jobBlob,
    token,
  });
  savedFiles.push(`jobs/pending/${uploadedJob.name}`);

  return {
    rootFolderName,
    savedFiles,
  };
}
