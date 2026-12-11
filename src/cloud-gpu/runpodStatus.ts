/**
 * Honest RunPod connection state for the Hub.
 *
 * Three states only:
 *   - not_configured: no RunPod API key was found on the server.
 *   - unreachable:    a key exists but the RunPod account query failed (the real reason is kept).
 *   - connected:      the RunPod account query succeeded (counts come straight from RunPod).
 *
 * The API key is resolved strictly on the server and is NEVER logged, returned in a
 * status report, or included in an error message by this module.
 *
 * This module is read-only: the only network call is the RunPod GraphQL `myself` query.
 * It never starts, stops, creates, or bills a pod or endpoint.
 */

export type RunpodConnectionState = 'not_configured' | 'unreachable' | 'connected';

/** Client-side view: adds "still checking" and "the Hub status route itself failed". */
export type RunpodUiState = RunpodConnectionState | 'checking' | 'status_error';

/** Accepted env var names for the RunPod key (matched case-insensitively). */
export const RUNPOD_KEY_ENV_NAMES: readonly string[] = [
  'runpod_api_key',
  'runpod',
  'loom3d-48gb',
  'loom3d_48gb',
  'northbarn_runpod_key',
  'runpod_key',
  'runpod_secret',
];

export const RUNPOD_KEY_SOURCE_HINT =
  'Set the RUNPOD_API_KEY environment variable for the Hub server, or sign in with the RunPod CLI (it writes ~/.runpod/config.toml).';

export const RUNPOD_NOT_CONFIGURED_REASON = `No RunPod API key found on the Hub server. ${RUNPOD_KEY_SOURCE_HINT}`;

export interface RunpodKeyLookupDeps {
  env: Record<string, string | undefined>;
  /** Parent pid and pid 1 are checked via /proc/<pid>/environ (Linux pods only). */
  ppid?: number;
  homeDir: string;
  joinPath: (...parts: string[]) => string;
  fileExists: (p: string) => boolean;
  readTextFile: (p: string) => string;
}

export interface AsyncRunpodKeyLookupDeps {
  env: Record<string, string | undefined>;
  /** Parent pid and pid 1 are checked via /proc/<pid>/environ (Linux pods only). */
  ppid?: number;
  homeDir: string;
  joinPath: (...parts: string[]) => string;
  readTextFile: (p: string) => Promise<string>;
}

const ACCEPTED_RUNPOD_KEY_ENV_NAMES: ReadonlySet<string> = new Set(
  RUNPOD_KEY_ENV_NAMES
);

function findRunpodApiKeyInEnv(
  env: Record<string, string | undefined>,
  acceptedNames: ReadonlySet<string> = ACCEPTED_RUNPOD_KEY_ENV_NAMES
): string | null {
  for (const [k, v] of Object.entries(env)) {
    if (acceptedNames.has(k.toLowerCase()) && v?.trim()) {
      return v.trim();
    }
  }
  return null;
}

function parseRunpodApiKeyFromProcEnviron(
  raw: string,
  acceptedNames: ReadonlySet<string> = ACCEPTED_RUNPOD_KEY_ENV_NAMES
): string | null {
  const entries = raw.split('\0');
  for (const entry of entries) {
    const eqIdx = entry.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = entry.slice(0, eqIdx).trim().toLowerCase();
    if (acceptedNames.has(key)) {
      const val = entry.slice(eqIdx + 1).trim();
      if (val) return val;
    }
  }
  return null;
}

function parseRunpodApiKeyFromConfigToml(raw: string): string | null {
  const match = raw.match(/^\s*api_key\s*=\s*"([^"]+)"/m);
  return match?.[1]?.trim() || null;
}

/**
 * Resolves the RunPod API key. Lookup order (unchanged from the original server code):
 *   1. process env (accepted names, case-insensitive)
 *   2. /proc/<ppid>/environ, then /proc/1/environ (when /bin/sh strips hyphenated names)
 *   3. <home>/.runpod/config.toml `api_key = "..."`
 * Returns the key for server-side use only. Never log or return it to a client.
 */
export function resolveRunpodApiKey(deps: RunpodKeyLookupDeps): string | null {
  const fromEnv = findRunpodApiKeyInEnv(deps.env);
  if (fromEnv) return fromEnv;

  for (const pid of [deps.ppid, 1]) {
    if (!pid) continue;
    try {
      const envPath = `/proc/${pid}/environ`;
      if (!deps.fileExists(envPath)) continue;
      const fromProc = parseRunpodApiKeyFromProcEnviron(
        deps.readTextFile(envPath)
      );
      if (fromProc) return fromProc;
    } catch {
      // /proc is Linux-only and may be permission-restricted; fall through to the CLI config file.
    }
  }

  try {
    const cfgPath = deps.joinPath(deps.homeDir, '.runpod', 'config.toml');
    if (!deps.fileExists(cfgPath)) return null;
    return parseRunpodApiKeyFromConfigToml(deps.readTextFile(cfgPath));
  } catch {
    // An unreadable CLI config file means "no key found" (reported as not_configured).
    return null;
  }
}

/**
 * Non-blocking version of resolveRunpodApiKey for Express route handlers.
 * Uses the exact same lookup order and fail-closed null return on missing/unreadable files.
 */
export async function resolveRunpodApiKeyAsync(
  deps: AsyncRunpodKeyLookupDeps
): Promise<string | null> {
  const fromEnv = findRunpodApiKeyInEnv(deps.env);
  if (fromEnv) return fromEnv;

  for (const pid of [deps.ppid, 1]) {
    if (!pid) continue;
    try {
      const envPath = `/proc/${pid}/environ`;
      const raw = await deps.readTextFile(envPath);
      const fromProc = parseRunpodApiKeyFromProcEnviron(raw);
      if (fromProc) return fromProc;
    } catch {
      // /proc is Linux-only and may be permission-restricted; fall through to the CLI config file.
    }
  }

  try {
    const cfgPath = deps.joinPath(deps.homeDir, '.runpod', 'config.toml');
    const raw = await deps.readTextFile(cfgPath);
    return parseRunpodApiKeyFromConfigToml(raw);
  } catch {
    // An unreadable or missing CLI config file means "no key found" (reported as not_configured).
    return null;
  }
}

export interface NormalizedRunpodPod {
  id: string;
  name: string;
  desiredStatus: string;
  gpuDisplayName: string;
  costPerHr: number;
  comfyProxyUrl: string | null;
}

export interface NormalizedRunpodEndpoint {
  id: string;
  name: string;
  gpuIds: string;
  workersMax: number;
}

export interface RunpodMyselfSnapshot {
  accountVerified: boolean;
  clientBalance: number | null;
  pods: NormalizedRunpodPod[];
  endpoints: NormalizedRunpodEndpoint[];
}

export type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

/**
 * Read-only RunPod GraphQL `myself` query (pods + serverless endpoints + balance).
 * Throws an Error with a human-readable reason on any failure.
 */
export async function queryRunpodMyselfGraphql(
  apiKey: string,
  timeoutMs = 8000,
  fetchImpl: FetchLike = fetch
): Promise<RunpodMyselfSnapshot> {
  const rpRes = await fetchImpl('https://api.runpod.io/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      query:
        'query { myself { id clientBalance pods { id name desiredStatus costPerHr machine { gpuDisplayName } } endpoints { id name gpuIds workersMax } } }',
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!rpRes.ok) {
    throw new Error(
      `RunPod GraphQL API returned HTTP ${rpRes.status}. Verify your RunPod credentials.`
    );
  }

  const rawJson = (await rpRes.json()) as {
    data?: {
      myself?: {
        id?: string;
        clientBalance?: number;
        pods?: unknown[];
        endpoints?: unknown[];
      } | null;
    };
    errors?: Array<{ message?: string }>;
  };

  if (Array.isArray(rawJson?.errors) && rawJson.errors.length > 0) {
    throw new Error(
      rawJson.errors[0]?.message || 'RunPod GraphQL rejected credentials.'
    );
  }

  const myself = rawJson?.data?.myself;
  if (!myself || typeof myself !== 'object') {
    throw new Error('RunPod account query returned an empty profile.');
  }

  const rawPods = Array.isArray(myself.pods) ? myself.pods : [];
  const pods: NormalizedRunpodPod[] = rawPods
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object')
    )
    .map((pod) => {
      const id =
        typeof pod.id === 'string' && /^[a-zA-Z0-9_-]{4,40}$/.test(pod.id)
          ? pod.id
          : '';
      const name = typeof pod.name === 'string' ? pod.name.slice(0, 80) : id;
      const desiredStatus =
        typeof pod.desiredStatus === 'string' ? pod.desiredStatus : 'UNKNOWN';
      const costPerHr = Number(pod.costPerHr ?? 0) || 0;
      const machine =
        pod.machine && typeof pod.machine === 'object'
          ? (pod.machine as Record<string, unknown>)
          : {};
      const gpuDisplayName =
        (typeof machine.gpuDisplayName === 'string' &&
          machine.gpuDisplayName) ||
        'GPU not reported';
      return {
        id,
        name,
        desiredStatus,
        gpuDisplayName,
        costPerHr: Number(costPerHr.toFixed(3)),
        comfyProxyUrl: id ? `https://${id}-8188.proxy.runpod.net` : null,
      };
    })
    .filter((p) => Boolean(p.id));

  const rawEndpoints = Array.isArray(myself.endpoints) ? myself.endpoints : [];
  const endpoints: NormalizedRunpodEndpoint[] = rawEndpoints
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object')
    )
    .map((ep) => ({
      id:
        typeof ep.id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(ep.id)
          ? ep.id
          : '',
      name: typeof ep.name === 'string' ? ep.name.slice(0, 80) : '',
      gpuIds: typeof ep.gpuIds === 'string' ? ep.gpuIds : '',
      workersMax: Number(ep.workersMax ?? 0) || 0,
    }))
    .filter((ep) => Boolean(ep.id));

  const clientBalance =
    typeof myself.clientBalance === 'number' &&
    Number.isFinite(myself.clientBalance)
      ? Number(myself.clientBalance.toFixed(2))
      : null;

  return {
    accountVerified: Boolean(myself.id),
    clientBalance,
    pods,
    endpoints,
  };
}

/** Removes the key from any error text, just in case an upstream message echoes it. */
export function scrubRunpodSecret(message: string, apiKey: string | null): string {
  if (!apiKey) return message;
  return message.split(apiKey).join('[redacted]');
}

export interface RunpodStatusReport {
  state: RunpodConnectionState;
  reason: string;
  /** True only when RunPod was reached AND a serverless endpoint or running pod exists. */
  configured: boolean;
  hasApiKey: boolean;
  accountVerified: boolean;
  clientBalance: number | null;
  hasEndpointId: boolean;
  hasComfyUrl: boolean;
  totalPodsCount: number;
  runningPodsCount: number;
  serverlessEndpointsCount: number;
}

export interface RunpodStatusInput {
  apiKey: string | null;
  envEndpointId?: string | null;
  hasComfyUrl: boolean;
  query: (apiKey: string) => Promise<RunpodMyselfSnapshot>;
}

/**
 * Builds the honest status report. Numbers are only ever real RunPod values;
 * when RunPod is not configured or not reachable, counts stay 0 and `state` says why.
 */
export async function buildRunpodStatusReport(
  input: RunpodStatusInput
): Promise<RunpodStatusReport> {
  const envEndpointId = input.envEndpointId?.trim() || '';
  const base = {
    hasComfyUrl: input.hasComfyUrl,
    accountVerified: false,
    clientBalance: null,
    totalPodsCount: 0,
    runningPodsCount: 0,
    serverlessEndpointsCount: 0,
    configured: false,
  };

  if (!input.apiKey) {
    return {
      ...base,
      state: 'not_configured',
      reason: RUNPOD_NOT_CONFIGURED_REASON,
      hasApiKey: false,
      hasEndpointId: Boolean(envEndpointId),
    };
  }

  let snapshot: RunpodMyselfSnapshot;
  try {
    snapshot = await input.query(input.apiKey);
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : String(err);
    return {
      ...base,
      state: 'unreachable',
      reason: `RunPod API key found, but RunPod could not be reached: ${scrubRunpodSecret(
        raw || 'unknown error',
        input.apiKey
      )}`,
      hasApiKey: true,
      hasEndpointId: Boolean(envEndpointId),
    };
  }

  const runningPodsCount = snapshot.pods.filter(
    (p) => p.desiredStatus === 'RUNNING'
  ).length;
  const serverlessEndpointsCount = snapshot.endpoints.length;
  const envEndpointVerified =
    Boolean(envEndpointId) &&
    snapshot.endpoints.some((ep) => ep.id === envEndpointId);
  const hasEndpointId = envEndpointVerified || serverlessEndpointsCount > 0;
  const configured = runningPodsCount > 0 || serverlessEndpointsCount > 0;
  const staleEnvNote =
    envEndpointId && !envEndpointVerified
      ? ' · configured RUNPOD_ENDPOINT_ID not found in live endpoints'
      : '';
  const balanceLabel =
    snapshot.clientBalance !== null
      ? ` · $${snapshot.clientBalance.toFixed(2)} credit`
      : '';

  return {
    state: 'connected',
    reason: `RunPod account reached${
      snapshot.accountVerified ? '' : ' (account id not returned)'
    }${balanceLabel} · ${snapshot.pods.length} pod(s), ${runningPodsCount} running · ${serverlessEndpointsCount} serverless endpoint(s)${staleEnvNote}.`,
    configured,
    hasApiKey: true,
    accountVerified: snapshot.accountVerified,
    clientBalance: snapshot.clientBalance,
    hasEndpointId,
    hasComfyUrl: input.hasComfyUrl,
    totalPodsCount: snapshot.pods.length,
    runningPodsCount,
    serverlessEndpointsCount,
  };
}
