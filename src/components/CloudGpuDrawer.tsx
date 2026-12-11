import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { Tab, TabList, TabPanel, Tabs } from './ui/Tabs';
import { StatusAlertPair, StatusRegion } from './ui/StatusRegion';
import { FormField } from './ui/FormField';
import {
  Camera,
  Check,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Server,
  Terminal,
  X,
} from 'lucide-react';
import {
  build48GbComfyWorkflow,
  build48GbPodBootstrapScript,
  CLOUD_GPU_CARDS,
  CLOUD_PIPELINES,
  estimate48GbJobRun,
  nextJobPollFailureState,
  parseRunpodPodsResponse,
  VACE_MOTION_PRESETS,
  validateCloudGpuEndpoint,
  type CloudGpuCardId,
  type CloudPipelineId,
  type NormalizedGpuTelemetry,
  type VaceMotionPresetId,
} from '../cloud-gpu/cloudGpuBridge';
import type { Wan22ShotPack } from '../world/cinemaStageStudio';
import type { StudioWorkspace } from './TopBar';
import type { ViewportCaptureResult } from '../utils/workbenchSynthesis';

export type { ViewportCaptureResult };

export type CloudDrawerTab = 'forge' | 'pod' | 'bootkit';

export interface CloudJobArtifact {
  filename: string;
  subfolder: string;
  folderType: 'output' | 'temp';
  mediaKind: 'glb' | 'video' | 'image';
}

export interface ActiveCloudJob {
  promptId: string;
  pipelineId: CloudPipelineId;
  title: string;
  submittedAt: number;
  state: 'queued' | 'running' | 'done' | 'error';
  error?: string;
  artifacts: CloudJobArtifact[];
  pollFailureCount?: number;
  pollPaused?: boolean;
}

export const CLOUD_GPU_POLL_INTERVAL_MS = 2500;
export const CLOUD_GPU_MAX_CONCURRENT_POLLS = 4;

export function areCloudJobArtifactsEqual(
  a: CloudJobArtifact[],
  b: CloudJobArtifact[]
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i];
    const right = b[i];
    if (
      left.filename !== right.filename ||
      left.subfolder !== right.subfolder ||
      left.folderType !== right.folderType ||
      left.mediaKind !== right.mediaKind
    ) {
      return false;
    }
  }
  return true;
}

export function applyCloudJobPollSuccess(
  prev: ActiveCloudJob[],
  promptId: string,
  payload: Record<string, unknown>
): ActiveCloudJob[] {
  const idx = prev.findIndex((item) => item.promptId === promptId);
  if (idx === -1) return prev;
  const item = prev[idx];
  const nextState =
    payload.state === 'queued' ||
    payload.state === 'running' ||
    payload.state === 'done' ||
    payload.state === 'error'
      ? payload.state
      : item.state;
  const nextError =
    typeof payload.error === 'string' ? payload.error : undefined;
  const nextArtifacts = Array.isArray(payload.artifacts)
    ? (payload.artifacts as CloudJobArtifact[])
    : item.artifacts;
  const nextPollFailureCount = 0;
  const nextPollPaused = false;

  if (
    item.state === nextState &&
    item.error === nextError &&
    areCloudJobArtifactsEqual(item.artifacts, nextArtifacts) &&
    (item.pollFailureCount ?? 0) === nextPollFailureCount &&
    (item.pollPaused ?? false) === nextPollPaused
  ) {
    return prev;
  }

  const next = prev.slice();
  next[idx] = {
    ...item,
    state: nextState,
    error: nextError,
    artifacts: nextArtifacts,
    pollFailureCount: nextPollFailureCount,
    pollPaused: nextPollPaused,
  };
  return next;
}

export function applyCloudJobPollFailure(
  prev: ActiveCloudJob[],
  promptId: string,
  errDetail: string
): ActiveCloudJob[] {
  const idx = prev.findIndex((item) => item.promptId === promptId);
  if (idx === -1) return prev;
  const item = prev[idx];
  const failure = nextJobPollFailureState(item.pollFailureCount ?? 0, errDetail);
  const nextError = failure.error ?? item.error;

  if (
    (item.pollFailureCount ?? 0) === failure.pollFailureCount &&
    (item.pollPaused ?? false) === failure.pollPaused &&
    item.error === nextError
  ) {
    return prev;
  }

  const next = prev.slice();
  next[idx] = {
    ...item,
    pollFailureCount: failure.pollFailureCount,
    pollPaused: failure.pollPaused,
    error: nextError,
  };
  return next;
}

export function applyCloudJobBatchPollResults(
  prev: ActiveCloudJob[],
  requestedPromptIds: readonly string[],
  results: readonly unknown[]
): ActiveCloudJob[] {
  const byId = new Map<string, Record<string, unknown>>();
  for (const raw of results) {
    if (
      raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      typeof (raw as Record<string, unknown>).promptId === 'string'
    ) {
      const rec = raw as Record<string, unknown>;
      byId.set(rec.promptId as string, rec);
    }
  }

  let next = prev;
  for (const promptId of requestedPromptIds) {
    const entry = byId.get(promptId);
    if (!entry || entry.ok === false) {
      const errDetail =
        (typeof entry?.error === 'string' && entry.error.trim()) ||
        'Missing status result from /api/cloud-gpu/status/batch';
      next = applyCloudJobPollFailure(next, promptId, errDetail);
    } else {
      next = applyCloudJobPollSuccess(next, promptId, entry);
    }
  }
  return next;
}

export async function runWithBoundedConcurrency<T>(
  items: readonly T[],
  maxConcurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(maxConcurrency, items.length));
  let cursor = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

export interface CloudGpuPollLoopOptions {
  getPendingJobIds: () => string[];
  pollJob?: (promptId: string, signal: AbortSignal) => Promise<void>;
  pollBatch?: (promptIds: string[], signal: AbortSignal) => Promise<void>;
  intervalMs?: number;
  maxConcurrency?: number;
}

export function createCloudGpuPollLoop({
  getPendingJobIds,
  pollJob,
  pollBatch,
  intervalMs = CLOUD_GPU_POLL_INTERVAL_MS,
  maxConcurrency = CLOUD_GPU_MAX_CONCURRENT_POLLS,
}: CloudGpuPollLoopOptions): { stop: () => void } {
  let stopped = false;
  let inFlight = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let activeController: AbortController | null = null;

  const scheduleNext = () => {
    if (stopped || timerId !== null) return;
    timerId = setTimeout(() => {
      timerId = null;
      void runTick();
    }, intervalMs);
  };

  const runTick = async () => {
    if (stopped || inFlight) return;
    const pendingIds = getPendingJobIds();
    if (pendingIds.length === 0) return;

    inFlight = true;
    const controller = new AbortController();
    activeController = controller;
    try {
      if (pollBatch) {
        if (!stopped && !controller.signal.aborted) {
          await pollBatch(pendingIds, controller.signal);
        }
      } else if (pollJob) {
        await runWithBoundedConcurrency(pendingIds, maxConcurrency, async (id) => {
          if (stopped || controller.signal.aborted) return;
          await pollJob(id, controller.signal);
        });
      }
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
      inFlight = false;
      if (!stopped && getPendingJobIds().length > 0) {
        scheduleNext();
      }
    }
  };

  scheduleNext();

  return {
    stop: () => {
      stopped = true;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
    },
  };
}

export interface CloudGpuConfigLoadCallbacks {
  onServerDefaultUrl: (url: string) => void;
  onHasServerAuthToken: (val: boolean) => void;
  onHasHfToken: (val: boolean) => void;
  onHasRunpodApiKey: (val: boolean) => void;
  onNotConfigured: () => void;
  onRefreshRunpodPods: () => Promise<void> | void;
  onConfigError: (message: string) => void;
}

export function countActiveCloudJobs(jobs: readonly ActiveCloudJob[]): number {
  return jobs.filter((j) => j.state === 'queued' || j.state === 'running').length;
}

export async function loadCloudGpuConfigOnce(
  fetchImpl: typeof fetch,
  callbacks: CloudGpuConfigLoadCallbacks,
  isCancelled: () => boolean
): Promise<void> {
  try {
    const r = await fetchImpl('/api/cloud-gpu/config');
    if (!r.ok) {
      throw new Error(
        `Hub server returned HTTP ${r.status} for /api/cloud-gpu/config.`
      );
    }
    const data = await r.json();
    if (isCancelled() || !data) return;
    if (typeof data.defaultEndpointUrl === 'string') {
      callbacks.onServerDefaultUrl(data.defaultEndpointUrl);
    }
    callbacks.onHasServerAuthToken(Boolean(data.hasServerAuthToken));
    callbacks.onHasHfToken(Boolean(data.hasHfToken));
    const rpReady = Boolean(data.hasRunpodApiKey);
    callbacks.onHasRunpodApiKey(rpReady);
    if (
      typeof data.defaultEndpointError === 'string' &&
      data.defaultEndpointError.trim().length > 0
    ) {
      callbacks.onConfigError(data.defaultEndpointError);
      return;
    }
    if (rpReady) {
      void callbacks.onRefreshRunpodPods();
    } else {
      callbacks.onNotConfigured();
    }
  } catch (err: unknown) {
    if (isCancelled()) return;
    callbacks.onConfigError(
      `Could not load Cloud GPU config: ${
        err instanceof Error ? err.message : 'network error'
      }`
    );
  }
}

interface DiscoveredRunpodPod {
  id: string;
  name: string;
  desiredStatus: string;
  gpuDisplayName: string;
  costPerHr: number;
  comfyProxyUrl: string | null;
}

interface CloudGpuDrawerProps {
  open: boolean;
  onClose: () => void;
  isDarkTheme: boolean;
  workspace: StudioWorkspace;
  defaultPromptSeed: string;
  defaultSlug: string;
  injectedShotPack?: Wan22ShotPack | null;
  onCaptureViewportPng: () => ViewportCaptureResult;
  onMountForgedGlb: (file: File) => Promise<void>;
  docked?: boolean;
}

const ENDPOINT_STORAGE_KEY = 'loom3d_cloud48_endpoint_url';
const CARD_STORAGE_KEY = 'loom3d_cloud48_card_id';

const RUNPOD_STATE_LABELS = {
  checking: 'Checking…',
  not_configured: 'Not configured',
  unreachable: 'Unreachable',
  connected: 'Connected',
  config_error: 'Status check failed',
} as const;

export function detectCloudJobStateTransitions(
  prevStates: Map<string, ActiveCloudJob['state']>,
  jobs: ReadonlyArray<Pick<ActiveCloudJob, 'promptId' | 'title' | 'state'>>
): string | null {
  const transitions: string[] = [];
  const nextIds = new Set<string>();
  for (const job of jobs) {
    nextIds.add(job.promptId);
    const prev = prevStates.get(job.promptId);
    if (prev !== job.state) {
      transitions.push(`${job.title}: ${job.state}.`);
      prevStates.set(job.promptId, job.state);
    }
  }
  for (const id of prevStates.keys()) {
    if (!nextIds.has(id)) {
      prevStates.delete(id);
    }
  }
  return transitions.length > 0 ? transitions.join(' ') : null;
}

function CloudGpuDrawerImpl({
  open,
  onClose,
  isDarkTheme,
  workspace,
  defaultPromptSeed,
  defaultSlug,
  injectedShotPack,
  onCaptureViewportPng,
  onMountForgedGlb,
  docked = false,
}: CloudGpuDrawerProps) {
  const [tab, setTab] = useState<CloudDrawerTab>('forge');
  const [selectedCardId, setSelectedCardId] = useState<CloudGpuCardId>(() => {
    try {
      const saved = localStorage.getItem(CARD_STORAGE_KEY);
      if (
        saved === 'a40_48gb' ||
        saved === 'l40s_48gb' ||
        saved === 'rtx6000_ada_48gb'
      ) {
        return saved;
      }
    } catch {
      // ignore storage access errors
    }
    return 'a40_48gb';
  });

  const [pipelineId, setPipelineId] = useState<CloudPipelineId>(() =>
    workspace === 'asset' ? 'trellis2_glb_48gb' : 'wan22_vace_48gb'
  );
  const [vacePresetId, setVacePresetId] =
    useState<VaceMotionPresetId>('balanced_stage');
  const [enableTorchCompile, setEnableTorchCompile] = useState(false);
  const [promptText, setPromptText] = useState(defaultPromptSeed);
  const [capturedFrameUrl, setCapturedFrameUrl] = useState<string | null>(null);

  const [endpointUrl, setEndpointUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(ENDPOINT_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [serverDefaultUrl, setServerDefaultUrl] = useState<string | null>(null);
  const [hasServerAuthToken, setHasServerAuthToken] = useState(false);
  const [hasRunpodApiKey, setHasRunpodApiKey] = useState(false);
  const [hasHfToken, setHasHfToken] = useState<boolean | null>(null);
  // Honest RunPod state: checking / not_configured / unreachable / connected,
  // or config_error when the Hub server's own config route could not be read.
  const [runpodState, setRunpodState] = useState<
    'checking' | 'not_configured' | 'unreachable' | 'connected' | 'config_error'
  >('checking');
  const [discoveredPods, setDiscoveredPods] = useState<DiscoveredRunpodPod[]>([]);
  const [loadingPods, setLoadingPods] = useState(false);
  const [podsMessage, setPodsMessage] = useState<string | null>(null);

  const [probing, setProbing] = useState(false);
  const [freeingVram, setFreeingVram] = useState(false);
  const [telemetry, setTelemetry] = useState<NormalizedGpuTelemetry | null>(null);
  const [probeLatencyMs, setProbeLatencyMs] = useState<number | null>(null);
  const [podError, setPodError] = useState<string | null>(null);
  const lastProbedOriginRef = useRef<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [submitMessageIsError, setSubmitMessageIsError] = useState(false);
  const [activeJobs, setActiveJobs] = useState<ActiveCloudJob[]>([]);
  const activeJobsRef = useRef<ActiveCloudJob[]>(activeJobs);
  activeJobsRef.current = activeJobs;
  const prevJobStatesRef = useRef<Map<string, ActiveCloudJob['state']>>(
    new Map()
  );
  const [jobStatusAnnouncement, setJobStatusAnnouncement] = useState<string>('');

  useEffect(() => {
    const nextAnnouncement = detectCloudJobStateTransitions(
      prevJobStatesRef.current,
      activeJobs
    );
    if (nextAnnouncement) {
      setJobStatusAnnouncement(nextAnnouncement);
    }
  }, [activeJobs]);
  const [hasOpened, setHasOpened] = useState(open);
  const [mountingFile, setMountingFile] = useState<string | null>(null);
  const [copiedBootScript, setCopiedBootScript] = useState(false);

  // Sync default prompt seed when user switches workspaces if no Shot Pack is actively mounted
  const drawerRef = useRef<HTMLElement | null>(null);

  useDialogA11y({ open: open && !docked, onClose, containerRef: drawerRef });

  useEffect(() => {
    if (open && !hasOpened) {
      setHasOpened(true);
    }
  }, [open, hasOpened]);

  useEffect(() => {
    if (injectedShotPack && workspace === 'world') return;
    setPromptText(defaultPromptSeed);
    if (workspace === 'asset') {
      setPipelineId('trellis2_glb_48gb');
    } else if (workspace === 'world') {
      setPipelineId('wan22_vace_48gb');
    }
  }, [workspace, defaultPromptSeed, injectedShotPack]);

  // Automatically load Cinema's Blender-free Wan 2.2 Shot Pack when queued
  useEffect(() => {
    if (!injectedShotPack) return;
    setTab('forge');
    setPipelineId('wan22_vace_48gb');
    setCapturedFrameUrl(injectedShotPack.startFrameDataUrl);
    setPromptText(injectedShotPack.enrichedPrompt);
    const strength = injectedShotPack.recommendedVaceStrength;
    setVacePresetId(
      strength <= 0.65
        ? 'closeup_acting'
        : strength >= 0.8
          ? 'wide_crane'
          : 'balanced_stage'
    );
    setSubmitMessage(
      `Loaded Wan 2.2 Shot Pack (${injectedShotPack.venueLabel} · Start/Mid/End + Fused Depth/Normal AOV).`
    );
  }, [injectedShotPack]);

  const refreshRunpodPods = async () => {
    setLoadingPods(true);
    setPodsMessage(null);
    try {
      const res = await fetch('/api/runpod/pods');
      const data = await res.json().catch(() => null);
      const parsed = parseRunpodPodsResponse<DiscoveredRunpodPod>(
        res.ok,
        res.status,
        data
      );
      setDiscoveredPods(parsed.pods);
      if (parsed.hasRunpodApiKey !== null) {
        setHasRunpodApiKey(parsed.hasRunpodApiKey);
      }
      setRunpodState(parsed.state);
      setPodsMessage(parsed.message);
    } catch (err) {
      setDiscoveredPods([]);
      setRunpodState('config_error');
      setPodsMessage(
        `Could not reach the Hub server's RunPod status route: ${
          err instanceof Error ? err.message : 'network error'
        }`
      );
    } finally {
      setLoadingPods(false);
    }
  };

  // Defer server-side config & RunPod pod metadata until the drawer is opened for the first time
  useEffect(() => {
    if (!hasOpened) return;
    let cancelled = false;
    void loadCloudGpuConfigOnce(
      fetch,
      {
        onServerDefaultUrl: (url) => {
          setServerDefaultUrl(url);
          setEndpointUrl((prev) => prev || url);
        },
        onHasServerAuthToken: setHasServerAuthToken,
        onHasHfToken: setHasHfToken,
        onHasRunpodApiKey: setHasRunpodApiKey,
        onNotConfigured: () => {
          setRunpodState('not_configured');
          setPodsMessage(null);
        },
        onRefreshRunpodPods: refreshRunpodPods,
        onConfigError: (message) => {
          setRunpodState('config_error');
          setPodsMessage(message);
        },
      },
      () => cancelled
    );
    return () => {
      cancelled = true;
    };
  }, [hasOpened]);

  const pollSingleJobStatus = async (
    promptId: string,
    effectiveUrl: string,
    signal?: AbortSignal
  ) => {
    try {
      const res = await fetch('/api/cloud-gpu/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: effectiveUrl,
          promptId,
        }),
        signal,
      });
      if (signal?.aborted) return;
      const data = await res.json().catch(() => null);
      if (signal?.aborted) return;
      const validPayload =
        data && typeof data === 'object' && !Array.isArray(data)
          ? (data as Record<string, unknown>)
          : null;

      if (!res.ok || !validPayload) {
        const errDetail =
          (typeof validPayload?.error === 'string' && validPayload.error.trim()) ||
          (!res.ok
            ? `HTTP ${res.status}`
            : 'Invalid JSON from /api/cloud-gpu/status');
        setActiveJobs((prev) =>
          applyCloudJobPollFailure(prev, promptId, errDetail)
        );
        return;
      }

      setActiveJobs((prev) =>
        applyCloudJobPollSuccess(prev, promptId, validPayload)
      );
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return;
      }
      const errDetail =
        err instanceof Error && err.message ? err.message : 'network error';
      setActiveJobs((prev) =>
        applyCloudJobPollFailure(prev, promptId, errDetail)
      );
    }
  };

  const pollBatchJobStatuses = async (
    promptIds: string[],
    effectiveUrl: string,
    signal?: AbortSignal
  ) => {
    for (let offset = 0; offset < promptIds.length; offset += 32) {
      if (signal?.aborted) return;
      const chunkIds = promptIds.slice(offset, offset + 32);
      try {
        const res = await fetch('/api/cloud-gpu/status/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpointUrl: effectiveUrl,
            promptIds: chunkIds,
          }),
          signal,
        });
        if (signal?.aborted) return;
        const data = await res.json().catch(() => null);
        if (signal?.aborted) return;
        const validPayload =
          data && typeof data === 'object' && !Array.isArray(data)
            ? (data as Record<string, unknown>)
            : null;
        const validResults = Array.isArray(validPayload?.results)
          ? (validPayload.results as unknown[])
          : null;

        if (!res.ok || !validResults) {
          const errDetail =
            (typeof validPayload?.error === 'string' && validPayload.error.trim()) ||
            (!res.ok
              ? `HTTP ${res.status}`
              : 'Invalid JSON from /api/cloud-gpu/status/batch');
          setActiveJobs((prev) => {
            let next = prev;
            for (const id of chunkIds) {
              next = applyCloudJobPollFailure(next, id, errDetail);
            }
            return next;
          });
          continue;
        }

        setActiveJobs((prev) =>
          applyCloudJobBatchPollResults(prev, chunkIds, validResults)
        );
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        const errDetail =
          err instanceof Error && err.message ? err.message : 'network error';
        setActiveJobs((prev) => {
          let next = prev;
          for (const id of chunkIds) {
            next = applyCloudJobPollFailure(next, id, errDetail);
          }
          return next;
        });
      }
    }
  };

  const activeJobCount = countActiveCloudJobs(activeJobs);
  const hasPendingJobs = activeJobs.some(
    (j) => (j.state === 'queued' || j.state === 'running') && !j.pollPaused
  );
  const effectiveEndpoint = endpointUrl.trim() || serverDefaultUrl || '';

  // Poll pending jobs every 2.5 seconds using an overlap-guarded batch status setTimeout loop
  useEffect(() => {
    if (!hasPendingJobs || !effectiveEndpoint) return;

    const loop = createCloudGpuPollLoop({
      getPendingJobIds: () =>
        activeJobsRef.current
          .filter(
            (j) =>
              (j.state === 'queued' || j.state === 'running') && !j.pollPaused
          )
          .map((j) => j.promptId),
      pollBatch: (promptIds, signal) =>
        pollBatchJobStatuses(promptIds, effectiveEndpoint, signal),
    });

    return () => {
      loop.stop();
    };
  }, [hasPendingJobs, effectiveEndpoint]);

  const estimate = useMemo(
    () => estimate48GbJobRun(selectedCardId, pipelineId),
    [selectedCardId, pipelineId]
  );

  if (!open) return null;

  const urlValidation = effectiveEndpoint
    ? validateCloudGpuEndpoint(effectiveEndpoint, serverDefaultUrl ?? undefined)
    : null;

  const handleSelectCard = (id: CloudGpuCardId) => {
    setSelectedCardId(id);
    try {
      localStorage.setItem(CARD_STORAGE_KEY, id);
    } catch {
      // intentional: localStorage unavailable or quota-restricted in private browsing
    }
  };

  const handleSaveEndpointInput = (val: string) => {
    setEndpointUrl(val);
    setPodError(null);
    const trimmed = val.trim();
    if (trimmed !== (lastProbedOriginRef.current ?? '')) {
      setTelemetry(null);
      setProbeLatencyMs(null);
      lastProbedOriginRef.current = null;
    }
    try {
      localStorage.setItem(ENDPOINT_STORAGE_KEY, trimmed);
    } catch {
      // intentional: localStorage unavailable or quota-restricted in private browsing
    }
  };

  const handleRetryJobPoll = (promptId: string) => {
    const effectiveUrl = endpointUrl.trim() || serverDefaultUrl || '';
    setActiveJobs((prev) =>
      prev.map((item) =>
        item.promptId === promptId
          ? {
              ...item,
              pollFailureCount: 0,
              pollPaused: false,
              error: undefined,
            }
          : item
      )
    );
    if (effectiveUrl) {
      void pollSingleJobStatus(promptId, effectiveUrl);
    }
  };

  const handleCaptureFrame = () => {
    const capture = onCaptureViewportPng();
    if (capture.ok) {
      setCapturedFrameUrl(capture.dataUrl);
      setSubmitMessageIsError(false);
      setSubmitMessage('Captured live 3D viewport guide frame.');
    } else {
      setSubmitMessageIsError(true);
      setSubmitMessage(capture.message);
    }
  };

  const handleProbePod = async () => {
    setPodError(null);
    const check = validateCloudGpuEndpoint(
      effectiveEndpoint,
      serverDefaultUrl ?? undefined
    );
    if (!check.ok) {
      setPodError(check.error || 'Enter a valid HTTPS RunPod or Vast.ai URL.');
      setTelemetry(null);
      setProbeLatencyMs(null);
      lastProbedOriginRef.current = null;
      return;
    }

    setProbing(true);
    try {
      const res = await fetch('/api/cloud-gpu/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpointUrl: effectiveEndpoint }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || typeof data !== 'object' || !data.telemetry) {
        setPodError(data?.error || 'Could not reach ComfyUI on that pod.');
        setTelemetry(null);
        setProbeLatencyMs(null);
        lastProbedOriginRef.current = null;
        return;
      }
      const probedOrigin =
        typeof data.normalizedOrigin === 'string' && data.normalizedOrigin.trim()
          ? data.normalizedOrigin.trim()
          : effectiveEndpoint;
      lastProbedOriginRef.current = probedOrigin;
      setTelemetry(data.telemetry);
      setProbeLatencyMs(data.latencyMs ?? null);
      if (typeof data.warning === 'string' && data.warning.trim()) {
        setPodError(data.warning);
      } else if (!data.telemetry.connected) {
        setPodError(
          data.telemetry.tierSummary ||
            'Pod VRAM unverified: ComfyUI /system_stats did not report a CUDA device with valid total VRAM.'
        );
      }
      if (typeof data.normalizedOrigin === 'string') {
        handleSaveEndpointInput(data.normalizedOrigin);
      }
    } catch {
      setPodError('Network error while probing 48 GB Cloud GPU pod.');
      setTelemetry(null);
      setProbeLatencyMs(null);
      lastProbedOriginRef.current = null;
    } finally {
      setProbing(false);
    }
  };

  const handleFreeVram = async () => {
    if (!effectiveEndpoint) return;
    setFreeingVram(true);
    setPodError(null);
    try {
      const res = await fetch('/api/cloud-gpu/free-vram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpointUrl: effectiveEndpoint }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || typeof data !== 'object') {
        setPodError(data?.error || 'Failed to release cached models.');
        return;
      }
      if (data.telemetry) {
        setTelemetry(data.telemetry);
      } else {
        setTelemetry(null);
        setProbeLatencyMs(null);
        lastProbedOriginRef.current = null;
      }
      if (typeof data.warning === 'string' && data.warning.trim()) {
        setPodError(data.warning);
      } else if (data.ok === false) {
        setPodError('VRAM freed, but post-free telemetry could not be verified.');
      }
    } catch {
      setPodError('Network error while calling ComfyUI /free.');
    } finally {
      setFreeingVram(false);
    }
  };

  const triggerDownloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportWorkflowBundle = () => {
    let framePng = capturedFrameUrl;
    let captureFailure: Extract<ViewportCaptureResult, { ok: false }> | null =
      null;
    if (!framePng) {
      const capture = onCaptureViewportPng();
      if (capture.ok) {
        framePng = capture.dataUrl;
        setCapturedFrameUrl(capture.dataUrl);
      } else {
        captureFailure = capture;
      }
    }
    const guideName = `${defaultSlug}_3d_guide.png`;
    const bundle = build48GbComfyWorkflow({
      pipelineId,
      prompt: promptText,
      vacePresetId,
      enableTorchCompile,
      inputImageName: guideName,
      slug: defaultSlug,
    });

    const payload = {
      schema: 'northbarn.comfy48gb.bundle.v1',
      exportedAt: new Date().toISOString(),
      targetGpu: estimate.card.label,
      peakVramGb: estimate.pipeline.peakVramGb,
      vramProfile: bundle.vramProfile,
      torchCompileApplied: bundle.torchCompileApplied,
      guideImageFilename: guideName,
      comfyApiPrompt: bundle.promptGraph,
    };

    triggerDownloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `${defaultSlug}_${pipelineId}_workflow.json`
    );

    if (framePng && framePng.startsWith('data:image/png;base64,')) {
      const byteStr = atob(framePng.slice('data:image/png;base64,'.length));
      const bytes = new Uint8Array(byteStr.length);
      for (let i = 0; i < byteStr.length; i++) {
        bytes[i] = byteStr.charCodeAt(i);
      }
      triggerDownloadBlob(
        new Blob([bytes], { type: 'image/png' }),
        guideName
      );
      setSubmitMessageIsError(false);
      setSubmitMessage(
        `Exported ${pipelineId} ComfyUI API graph + ${guideName} guide frame.`
      );
    } else if (captureFailure) {
      setSubmitMessageIsError(true);
      setSubmitMessage(
        `Exported ${pipelineId} ComfyUI API workflow JSON, but guide frame capture failed: ${captureFailure.message}`
      );
    } else {
      setSubmitMessageIsError(false);
      setSubmitMessage(`Exported ${pipelineId} ComfyUI API workflow JSON.`);
    }
  };

  const handleQueueOnPod = async () => {
    setSubmitMessage(null);
    setSubmitMessageIsError(false);
    const check = validateCloudGpuEndpoint(
      effectiveEndpoint,
      serverDefaultUrl ?? undefined
    );
    if (!check.ok) {
      setTab('pod');
      setPodError(
        check.error ||
          'Connect your RunPod or Vast.ai 48 GB HTTPS URL first, or export the workflow bundle.'
      );
      return;
    }

    let framePng = capturedFrameUrl;
    if (!framePng) {
      const capture = onCaptureViewportPng();
      if (capture.ok) {
        framePng = capture.dataUrl;
        setCapturedFrameUrl(capture.dataUrl);
      } else {
        setSubmitMessageIsError(true);
        setSubmitMessage(capture.message);
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/cloud-gpu/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: effectiveEndpoint,
          pipelineId,
          prompt: promptText,
          vacePresetId,
          enableTorchCompile,
          slug: defaultSlug,
          frameDataUrl: framePng ?? undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        promptId?: string;
        queueNumber?: number;
        error?: string;
      } | null;
      if (!res.ok) {
        setSubmitMessageIsError(true);
        setSubmitMessage(
          data?.error ||
            `Failed to queue job on 48 GB pod (HTTP ${res.status}).`
        );
        return;
      }
      if (!data || typeof data.promptId !== 'string' || !data.promptId) {
        setSubmitMessageIsError(true);
        setSubmitMessage(
          'Pod returned an invalid submit response (missing promptId).'
        );
        return;
      }

      const newJob: ActiveCloudJob = {
        promptId: data.promptId,
        pipelineId,
        title: estimate.pipeline.title,
        submittedAt: Date.now(),
        state: 'queued',
        artifacts: [],
      };
      setActiveJobs((prev) => [newJob, ...prev.slice(0, 7)]);
      setSubmitMessageIsError(false);
      setSubmitMessage(
        `Queued #${data.queueNumber ?? 0} on pod (${String(data.promptId).slice(0, 8)}).`
      );
    } catch (err) {
      const detail =
        err instanceof Error && err.message ? err.message : 'network error';
      setSubmitMessageIsError(true);
      setSubmitMessage(
        `Network error while submitting job to 48 GB pod: ${detail}`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleFetchArtifact = async (
    artifact: CloudJobArtifact,
    mountIntoStudio: boolean
  ) => {
    if (!effectiveEndpoint) return;
    setMountingFile(artifact.filename);
    setSubmitMessageIsError(false);
    try {
      const res = await fetch('/api/cloud-gpu/download-output', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpointUrl: effectiveEndpoint,
          filename: artifact.filename,
          subfolder: artifact.subfolder,
          folderType: artifact.folderType,
        }),
      });
      if (!res.ok) {
        const rawBody = await res.text().catch(() => '');
        let detail = '';
        if (rawBody) {
          try {
            const parsed = JSON.parse(rawBody) as { error?: string };
            if (typeof parsed?.error === 'string' && parsed.error.trim()) {
              detail = parsed.error.trim();
            }
          } catch {
            detail = rawBody.trim().slice(0, 200);
          }
        }
        setSubmitMessageIsError(true);
        setSubmitMessage(
          detail
            ? `Download failed (HTTP ${res.status}): ${detail}`
            : `Download failed (HTTP ${res.status}): Could not download finished artifact from pod.`
        );
        return;
      }
      const blob = await res.blob();
      if (mountIntoStudio && artifact.mediaKind === 'glb') {
        const file = new File([blob], artifact.filename, {
          type: 'model/gltf-binary',
        });
        await onMountForgedGlb(file);
        setSubmitMessageIsError(false);
        setSubmitMessage(
          `Mounted ${artifact.filename} into live 3D Sculpt, Cinema & Game Engine.`
        );
      } else {
        triggerDownloadBlob(blob, artifact.filename);
      }
    } catch (err) {
      const detail =
        err instanceof Error && err.message ? err.message : 'network error';
      setSubmitMessageIsError(true);
      setSubmitMessage(
        `Failed while pulling artifact from 48 GB pod: ${detail}`
      );
    } finally {
      setMountingFile(null);
    }
  };

  const handleCopyBootScript = async () => {
    const script = build48GbPodBootstrapScript();
    try {
      await navigator.clipboard.writeText(script);
      setCopiedBootScript(true);
      window.setTimeout(() => setCopiedBootScript(false), 2000);
    } catch {
      handleDownloadBootScript();
    }
  };

  const handleDownloadBootScript = () => {
    const script = build48GbPodBootstrapScript();
    triggerDownloadBlob(
      new Blob([script], { type: 'text/x-shellscript;charset=utf-8' }),
      'northbarn_48gb_boot.sh'
    );
  };

  const panelBg =
    'bg-[var(--color-surface-low)] border-[var(--border-hairline)] text-[var(--color-ink-primary)]';
  const surfaceBg =
    'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)]';
  const mutedText = 'text-[var(--color-text-muted)]';

  const workspaceSourceLabel =
    workspace === 'asset'
      ? '3D Sculpt Canvas'
      : workspace === 'world'
        ? 'Cinema Camera Stage'
        : '3D Game Engine';

  return (
    <aside
      ref={drawerRef}
      tabIndex={docked ? undefined : -1}
      role={docked ? undefined : 'dialog'}
      aria-modal={docked ? undefined : 'true'}
      aria-labelledby="cloud-gpu-drawer-title"
      className={
        docked
          ? `h-full w-full md:w-[376px] xl:w-[392px] shrink-0 border-t md:border-t-0 md:border-l flex flex-col overflow-hidden ${panelBg}`
          : `fixed top-14 right-0 bottom-0 z-30 w-[420px] max-w-[94vw] border-l shadow-2xl flex flex-col ${panelBg}`
      }
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-divider)] shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                telemetry?.connected
                  ? 'bg-[var(--color-status-emerald)]'
                  : 'bg-[var(--color-accent-container)]'
              }`}
            />
            <h2
              id="cloud-gpu-drawer-title"
              className="font-display text-xs font-semibold tracking-tight truncate"
            >
              48 GB Cloud GPU · ComfyUI Bridge
            </h2>
          </div>
          <p className={`text-[11px] font-mono tabular-nums truncate mt-0.5 ${mutedText}`}>
            {telemetry?.connected
              ? `${telemetry.gpuName} · ${telemetry.vramFreeGiB}/${telemetry.vramTotalGiB} GiB free`
              : `Standby · RunPod: ${RUNPOD_STATE_LABELS[runpodState]} · bundle export works offline`}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setTab('pod')}
            className={`min-h-[44px] inline-flex items-center gap-1.5 px-3 text-[11px] font-medium rounded-xl border transition-colors cursor-pointer whitespace-nowrap studio-focus-ring ${
              telemetry?.connected
                ? 'bg-[var(--color-surface-high)] text-[var(--color-status-healthy)] border-[var(--color-status-emerald)]/40'
                : 'bg-[var(--color-surface-high)] text-[var(--color-ink-primary)] border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)]'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            {telemetry?.connected ? 'Pod Live' : 'Link Pod'}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close 48 GB Cloud GPU Drawer"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-high)] transition-colors cursor-pointer studio-focus-ring"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Honest Live 4-Card Cluster Summary Strip (No Mock Stats) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-4 py-2.5 border-b border-[var(--border-divider)] bg-[var(--color-surface-lowest)] shrink-0">
        <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] px-2.5 py-2">
          <p className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-text-muted)]">
            Cluster
          </p>
          <p
            title={RUNPOD_STATE_LABELS[runpodState]}
            className="text-[10px] leading-tight font-mono font-semibold text-[var(--color-ink-primary)] break-words mt-0.5"
          >
            {RUNPOD_STATE_LABELS[runpodState]}
          </p>
        </div>
        <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] px-2.5 py-2">
          <p className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-text-muted)]">
            Pods
          </p>
          <p className="text-[11px] font-mono font-semibold text-[var(--color-ink-primary)] tabular-nums mt-0.5">
            {discoveredPods.length} Found
          </p>
        </div>
        <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] px-2.5 py-2">
          <p className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-text-muted)]">
            VRAM
          </p>
          <p
            className={`text-[11px] font-mono font-semibold tabular-nums mt-0.5 ${
              telemetry?.tierVerdict === 'unverified_vram'
                ? 'text-[var(--color-accent-primary)]'
                : 'text-[var(--color-ink-primary)]'
            }`}
          >
            {telemetry?.connected
              ? `${telemetry.vramFreeGiB}/${telemetry.vramTotalGiB}G`
              : telemetry?.tierVerdict === 'unverified_vram'
                ? 'Unverified'
                : 'Offline'}
          </p>
        </div>
        <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] px-2.5 py-2">
          <p className="text-[10px] font-mono uppercase tracking-wider text-[var(--color-text-muted)]">
            Queue
          </p>
          <p className="text-[11px] font-mono font-semibold text-[var(--color-ink-primary)] tabular-nums mt-0.5">
            {activeJobCount} Active
          </p>
        </div>
      </div>

      {/* 3-Tab Segmented Switcher */}
      <Tabs value={tab} onValueChange={(next) => setTab(next as CloudDrawerTab)}>
      <TabList
        aria-label="48 GB Cloud GPU sections"
        className="grid grid-cols-3 gap-1.5 p-2 border-b border-[var(--border-divider)] bg-[var(--color-surface-lowest)] shrink-0"
      >
        {(
          [
            { id: 'forge', label: 'Forge & Queue', icon: Play },
            { id: 'pod', label: 'Pod Link', icon: Cloud },
            { id: 'bootkit', label: '48 GB Boot Kit', icon: Terminal },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <Tab
              key={item.id}
              value={item.id}
              className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2 text-[11px] font-medium rounded-xl transition-colors duration-100 cursor-pointer whitespace-nowrap studio-focus-ring ${
                active
                  ? 'bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] font-semibold'
                  : 'text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-high)]'
              }`}
            >
              <Icon className="w-3 h-3" />
              {item.label}
            </Tab>
          );
        })}
      </TabList>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <TabPanel value="forge" className="space-y-3">
            {/* 48 GB Target Card Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">48 GB Sweet-Spot GPU</span>
                <span className={`font-mono-tabular ${mutedText}`}>
                  ${estimate.card.hourlyUsd.toFixed(2)}/hr
                </span>
              </div>
              <div
                role="group"
                aria-label="Target 48 GB GPU model"
                className={`grid grid-cols-3 gap-1 p-1 rounded-lg border ${
                  isDarkTheme
                    ? 'bg-[#0e121a] border-slate-800'
                    : 'bg-slate-100 border-slate-200'
                }`}
              >
                {CLOUD_GPU_CARDS.map((card) => {
                  const selected = card.id === selectedCardId;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectCard(card.id)}
                      className={`px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                        selected
                          ? isDarkTheme
                            ? 'bg-sky-400 text-slate-950 font-semibold'
                            : 'bg-white text-slate-950 shadow-2xs font-semibold'
                          : isDarkTheme
                            ? 'text-slate-400 hover:text-slate-100'
                            : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {card.shortLabel}
                    </button>
                  );
                })}
              </div>
              <p className={`text-[11px] leading-snug ${mutedText}`}>
                {estimate.card.architecture} · {estimate.card.bestFor}
              </p>
            </div>

            {/* 4 Headless ComfyUI 48 GB Pipelines */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">Headless ComfyUI Pipeline</span>
                <span className={`text-[11px] ${mutedText}`}>
                  Zero node spaghetti
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {CLOUD_PIPELINES.map((pipe) => {
                  const active = pipe.id === pipelineId;
                  return (
                    <button
                      key={pipe.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPipelineId(pipe.id)}
                      className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? isDarkTheme
                            ? 'bg-[#172033] border-sky-400/60'
                            : 'bg-sky-50/70 border-slate-900'
                          : `${surfaceBg} hover:border-slate-600`
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">
                          {pipe.title}
                        </span>
                        <span
                          className={`text-[11px] font-mono-tabular shrink-0 ${mutedText}`}
                        >
                          {pipe.peakVramGb} GB
                        </span>
                      </div>
                      <div
                        className={`mt-0.5 text-[11px] flex items-center gap-1.5 ${mutedText}`}
                      >
                        <span>{pipe.stageLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {pipe.outputKind === 'mesh_glb'
                            ? 'Outputs 3D Asset'
                            : 'Outputs H.264 MP4'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Peak VRAM & Per-Shot Cost Readout */}
            {(() => {
              const isLiveVramVerified = Boolean(
                telemetry?.connected && telemetry.vramTotalGiB > 0
              );
              const liveUsedGiB = isLiveVramVerified
                ? Number(
                    Math.max(
                      0,
                      (telemetry?.vramTotalGiB ?? 0) -
                        (telemetry?.vramFreeGiB ?? 0)
                    ).toFixed(1)
                  )
                : 0;
              const liveUsedPct = isLiveVramVerified
                ? Math.min(
                    100,
                    Math.max(
                      0,
                      Math.round(
                        (liveUsedGiB / (telemetry?.vramTotalGiB ?? 1)) * 100
                      )
                    )
                  )
                : estimate.vramUtilizationPct;
              const isUnder48Gb =
                isLiveVramVerified &&
                telemetry?.tierVerdict === 'under_48gb_warning';

              return (
                <div
                  data-testid="cloud-gpu-vram-budget-card"
                  className={`p-3 rounded-lg border space-y-2 ${surfaceBg}`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold">
                      {isLiveVramVerified
                        ? '48 GB Memory Budget (Live Pod VRAM)'
                        : '48 GB Memory Budget (Static Estimate)'}
                    </span>
                  </div>
                  <div
                    className={`h-2 w-full rounded-sm overflow-hidden ${
                      isDarkTheme ? 'bg-slate-800' : 'bg-slate-200'
                    }`}
                  >
                    <div
                      data-testid="cloud-gpu-vram-budget-bar"
                      style={{ width: `${liveUsedPct}%` }}
                      className={`h-full ${
                        isLiveVramVerified
                          ? isUnder48Gb
                            ? isDarkTheme
                              ? 'bg-amber-400'
                              : 'bg-amber-600'
                            : isDarkTheme
                              ? 'bg-emerald-400'
                              : 'bg-emerald-600'
                          : isDarkTheme
                            ? 'bg-slate-500'
                            : 'bg-slate-400'
                      }`}
                    />
                  </div>
                  <div
                    data-testid="cloud-gpu-vram-budget-readout"
                    className={`font-mono-tabular text-[11px] font-semibold ${
                      isLiveVramVerified
                        ? isUnder48Gb
                          ? 'text-[var(--color-accent-amber-ink)]'
                          : isDarkTheme
                            ? 'text-emerald-400'
                            : 'text-emerald-700'
                        : mutedText
                    }`}
                  >
                    {isLiveVramVerified
                      ? `${liveUsedGiB} / ${telemetry?.vramTotalGiB} GiB · ${telemetry?.vramFreeGiB} GiB free`
                      : `${estimate.pipeline.peakVramGb} / 48.0 GB · ${estimate.headroomGb} GB free`}
                  </div>
                  <div
                    className={`flex items-center justify-between text-[11px] font-mono-tabular ${mutedText}`}
                  >
                    <span>Est. run: ~{estimate.estimatedSeconds}s</span>
                    <span>·</span>
                    <span>
                      Est. cost: ${estimate.estimatedCostUsd.toFixed(3)} / take
                    </span>
                  </div>
                  <p className={`text-[11px] leading-snug ${mutedText}`}>
                    {isLiveVramVerified
                      ? `Live telemetry verified (${telemetry?.gpuName}) · ${estimate.pipeline.vramNote48Gb}`
                      : 'Connect and probe a 48 GB pod to verify live VRAM.'}
                  </p>
                </div>
              );
            })()}

            {/* Wan 2.2 TeaRideSampler Motion Lock (0.62 / 0.72 / 0.82) */}
            {pipelineId === 'wan22_vace_48gb' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">VACE Motion Strength</span>
                  <span className={`font-mono-tabular text-[11px] ${mutedText}`}>
                    Clamped 0.55–0.85
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {VACE_MOTION_PRESETS.map((preset) => {
                    const selected = preset.id === vacePresetId;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setVacePresetId(preset.id)}
                        className={`px-2 py-1.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                          selected
                            ? isDarkTheme
                              ? 'bg-slate-100 text-slate-950 border-slate-100 font-semibold'
                              : 'bg-slate-900 text-white border-slate-900 font-semibold'
                            : `${surfaceBg} ${mutedText}`
                        }`}
                      >
                        {preset.vaceStrength.toFixed(2)} ·{' '}
                        {preset.id === 'closeup_acting'
                          ? 'Acting'
                          : preset.id === 'balanced_stage'
                            ? 'Balanced'
                            : 'Crane'}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Creative Direction Prompt & TorchCompile Toggle */}
            <div className="space-y-1.5">
              <label
                htmlFor="cloud-gpu-prompt"
                className="block text-xs font-semibold"
              >
                Shot / Material Direction
              </label>
              <textarea
                id="cloud-gpu-prompt"
                rows={2}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                placeholder="Describe lighting, camera lens, surface finish, or character look..."
                className={`w-full px-3 py-2 text-xs font-medium rounded-lg border border-border-control placeholder:font-normal placeholder:text-text-placeholder resize-none transition-colors ${
                  isDarkTheme
                    ? 'bg-[#121722] text-slate-100 focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400'
                    : 'bg-white text-slate-900 focus:border-slate-900 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-2 focus-visible:outline-blue-600'
                }`}
              />
              {pipelineId !== 'trellis2_glb_48gb' &&
                pipelineId !== 'seedvr2_4k_48gb' && (
                  <label className="flex items-center justify-between pt-1 text-[11px] cursor-pointer">
                    <span className={mutedText}>
                      Inject TorchCompile Inductor node (faster 2nd take)
                    </span>
                    <input
                      type="checkbox"
                      checked={enableTorchCompile}
                      onChange={(e) => setEnableTorchCompile(e.target.checked)}
                      className="rounded accent-sky-400 cursor-pointer"
                    />
                  </label>
                )}
            </div>

            {/* Active 3D Viewport Guide Capture */}
            <div className={`p-3 rounded-lg border space-y-2 ${surfaceBg}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold truncate">
                  Guide Source: {workspaceSourceLabel}
                </div>
                <button
                  type="button"
                  onClick={handleCaptureFrame}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isDarkTheme
                      ? 'bg-[#1a2233] border-slate-700 text-slate-200 hover:bg-slate-800'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <Camera className="w-3 h-3" />
                  {capturedFrameUrl ? 'Recapture 3D' : 'Capture 3D'}
                </button>
              </div>

              {injectedShotPack && pipelineId === 'wan22_vace_48gb' ? (
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      ['Start', injectedShotPack.startFrameDataUrl],
                      ['Mid', injectedShotPack.midFrameDataUrl],
                      ['End', injectedShotPack.endFrameDataUrl],
                      ['AOV', injectedShotPack.aovDepthNormalDataUrl],
                    ] as const
                  ).map(([lbl, url]) => (
                    <div
                      key={lbl}
                      className="rounded overflow-hidden border border-slate-700/70 bg-slate-950"
                    >
                      <img
                        src={url}
                        alt={`Shot Pack ${lbl}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-14 object-cover"
                      />
                      <div className="px-1 py-0.5 text-[10px] font-mono-tabular text-slate-300 bg-slate-900 text-center">
                        {lbl}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                capturedFrameUrl && (
                  <div className="relative rounded-md overflow-hidden border border-slate-700/70 h-24 bg-slate-950">
                    <img
                      src={capturedFrameUrl}
                      alt="Captured 3D studio blocking guide"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )
              )}

              <StatusAlertPair
                status={
                  submitMessage && !submitMessageIsError ? (
                    <p
                      data-testid="cloud-gpu-submit-message"
                      className={`text-[11px] font-mono-tabular leading-snug ${
                        isDarkTheme ? 'text-sky-300' : 'text-sky-700'
                      }`}
                    >
                      {submitMessage}
                    </p>
                  ) : null
                }
                alert={
                  submitMessage && submitMessageIsError ? (
                    <p
                      data-testid="cloud-gpu-submit-message"
                      className="text-[11px] font-mono-tabular leading-snug rounded-lg border p-2.5 bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)]"
                    >
                      {submitMessage}
                    </p>
                  ) : null
                }
              />
            </div>

            {/* Live Queued & Completed Pod Jobs */}
            <StatusRegion
              variant="status"
              className="sr-only"
              data-testid="cloud-gpu-job-status-live"
            >
              {jobStatusAnnouncement}
            </StatusRegion>
            {activeJobs.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold">48 GB Pod Job Queue</div>
                {activeJobs.map((job) => (
                  <div
                    key={job.promptId}
                    className={`p-2.5 rounded-lg border space-y-2 ${surfaceBg}`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold truncate">{job.title}</span>
                      <span
                        className={`font-mono-tabular text-[11px] shrink-0 ${
                          isDarkTheme ? 'text-sky-300' : 'text-sky-700'
                        }`}
                      >
                        {job.state}
                      </span>
                    </div>
                    <StatusRegion
                      variant="alert"
                      className={!job.error ? '!m-0' : undefined}
                    >
                      {job.error && (
                        <div
                          data-testid={`job-poll-error-${job.promptId}`}
                          className={`p-2.5 rounded-lg border text-[11px] leading-snug space-y-2 ${
                            isDarkTheme
                              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                              : 'border-rose-300 bg-rose-50 text-rose-900'
                          }`}
                        >
                          <p>{job.error}</p>
                          {job.pollPaused && (
                            <button
                              type="button"
                              onClick={() => handleRetryJobPoll(job.promptId)}
                              className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-3 py-2 rounded-md text-xs font-semibold border transition-colors motion-reduce:transition-none cursor-pointer studio-focus-ring ${
                                isDarkTheme
                                  ? 'bg-[var(--color-surface-high)] border-rose-400/50 text-rose-100 hover:bg-[var(--color-surface-highest)]'
                                  : 'bg-[var(--color-surface-low)] border-rose-400 text-rose-900 hover:bg-rose-100'
                              }`}
                            >
                              <RefreshCw aria-hidden="true" className="w-3.5 h-3.5" />
                              Retry Status Check
                            </button>
                          )}
                        </div>
                      )}
                    </StatusRegion>
                    {job.artifacts.length > 0 && (
                      <div className="space-y-1.5">
                        {job.artifacts.map((art) => (
                          <div
                            key={`${art.subfolder}/${art.filename}`}
                            className="flex items-center justify-between gap-2 text-[11px]"
                          >
                            <span className="font-mono-tabular truncate">
                              {art.filename}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {art.mediaKind === 'glb' && (
                                <button
                                  type="button"
                                  disabled={mountingFile === art.filename}
                                  onClick={() =>
                                    void handleFetchArtifact(art, true)
                                  }
                                  className="px-2 py-1 rounded bg-emerald-400 text-slate-950 font-semibold cursor-pointer"
                                >
                                  {mountingFile === art.filename
                                    ? 'Mounting...'
                                    : 'Mount in 3D'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={mountingFile === art.filename}
                                onClick={() =>
                                  void handleFetchArtifact(art, false)
                                }
                                className="px-2 py-1 rounded border border-slate-700 hover:bg-slate-800 cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
        </TabPanel>

        <TabPanel value="pod" className="space-y-4">
            {/* RunPod Control-Plane & Hugging Face Profile Card */}
            <div className={`p-3 rounded-lg border space-y-2 ${surfaceBg}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold">
                  RunPod Account ·{' '}
                  <span
                    data-testid="runpod-state"
                    className={
                      runpodState === 'connected'
                        ? isDarkTheme
                          ? 'text-emerald-300'
                          : 'text-emerald-700'
                        : runpodState === 'unreachable' || runpodState === 'config_error'
                          ? isDarkTheme
                            ? 'text-amber-300'
                            : 'text-amber-700'
                          : mutedText
                    }
                  >
                    {RUNPOD_STATE_LABELS[runpodState]}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={loadingPods}
                  onClick={() => void refreshRunpodPods()}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    isDarkTheme
                      ? 'bg-[#1a2233] border-slate-700 text-slate-200 hover:bg-slate-800'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={`w-3 h-3 ${loadingPods ? 'animate-spin motion-reduce:animate-none' : ''}`}
                  />
                  {hasRunpodApiKey ? 'Refresh Pods' : 'Check Account'}
                </button>
              </div>

              <p className={`text-[11px] leading-snug ${mutedText}`}>
                {runpodState === 'connected'
                  ? 'Authenticated via server-side RunPod credentials. Select any running pod below to auto-fill its port 8188 HTTPS proxy.'
                  : runpodState === 'unreachable'
                    ? 'A RunPod API key was found on the Hub server, but RunPod did not answer. Reason below.'
                    : runpodState === 'config_error'
                      ? 'RunPod status is unknown because the Hub server check failed. Reason below.'
                      : runpodState === 'checking'
                        ? 'Checking RunPod configuration…'
                        : 'Not configured: no RunPod API key on the Hub server. Set the RUNPOD_API_KEY environment variable, or sign in with the RunPod CLI (it writes ~/.runpod/config.toml), then restart the Hub.'}
              </p>
              <p
                data-testid="hf-token-state"
                className={`text-[11px] leading-snug ${mutedText}`}
              >
                Hugging Face token:{' '}
                {hasHfToken === null ? 'unknown' : hasHfToken ? 'set' : 'not set'}
              </p>

              <StatusRegion
                variant="alert"
                className={
                  !(
                    podsMessage &&
                    (runpodState === 'unreachable' ||
                      runpodState === 'config_error')
                  )
                    ? '!m-0'
                    : undefined
                }
              >
                {podsMessage &&
                  (runpodState === 'unreachable' ||
                    runpodState === 'config_error') && (
                    <p
                      data-testid="runpod-reason"
                      className={`text-[11px] font-mono-tabular leading-snug ${
                        isDarkTheme ? 'text-amber-300' : 'text-amber-700'
                      }`}
                    >
                      {podsMessage}
                    </p>
                  )}
              </StatusRegion>
              <StatusRegion
                variant="status"
                className={
                  !(
                    podsMessage &&
                    runpodState !== 'unreachable' &&
                    runpodState !== 'config_error'
                  )
                    ? '!m-0'
                    : undefined
                }
              >
                {podsMessage &&
                  runpodState !== 'unreachable' &&
                  runpodState !== 'config_error' && (
                    <p
                      data-testid="runpod-reason"
                      className={`text-[11px] font-mono-tabular leading-snug ${
                        isDarkTheme ? 'text-sky-300' : 'text-sky-700'
                      }`}
                    >
                      {podsMessage}
                    </p>
                  )}
              </StatusRegion>

              {discoveredPods.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {discoveredPods.map((pod) => (
                    <div
                      key={pod.id}
                      className={`p-2 rounded border flex items-center justify-between gap-2 text-[11px] ${
                        isDarkTheme
                          ? 'bg-slate-950/60 border-slate-800'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">
                          {pod.name} · {pod.gpuDisplayName}
                        </div>
                        <div className={`font-mono-tabular ${mutedText}`}>
                          {pod.desiredStatus} · ${pod.costPerHr.toFixed(2)}/hr
                        </div>
                      </div>
                      {pod.comfyProxyUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            handleSaveEndpointInput(pod.comfyProxyUrl!)
                          }
                          className={`px-2 py-1 rounded font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                            isDarkTheme
                              ? 'bg-sky-400 text-slate-950 hover:bg-sky-300'
                              : 'bg-slate-900 text-white hover:bg-slate-800'
                          }`}
                        >
                          Use :8188
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <FormField
              id="runpod-endpoint-url"
              label="RunPod or Vast.ai HTTPS Pod URL (Port 8188)"
              labelClassName="block text-xs font-semibold"
              hint={`Supports RunPod HTTPS proxy (\`*.proxy.runpod.net\`) and Vast.ai Cloudflare tunnels (\`*.trycloudflare.com\`).${
                hasServerAuthToken
                  ? ' Server bearer token active via CLOUD_GPU_AUTH_TOKEN.'
                  : ' Optional bearer auth stays strictly on the server via CLOUD_GPU_AUTH_TOKEN.'
              }`}
              hintClassName={`text-[11px] leading-snug ${mutedText}`}
              error={urlValidation && !urlValidation.ok ? urlValidation.error : null}
              errorTextClassName={`text-[11px] leading-snug font-medium ${
                isDarkTheme ? 'text-amber-400' : 'text-amber-700'
              }`}
              className="space-y-1.5"
            >
              {(controlProps) => (
                <input
                  {...controlProps}
                  type="url"
                  value={endpointUrl}
                  onChange={(e) => handleSaveEndpointInput(e.target.value)}
                  placeholder="https://<pod-id>-8188.proxy.runpod.net"
                  className={`w-full min-h-[44px] px-3 py-2 text-xs font-mono font-medium rounded-lg border border-border-control placeholder:font-normal placeholder:text-text-placeholder transition-colors ${
                    isDarkTheme
                      ? 'bg-[#121722] text-slate-100 focus:border-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-2 focus-visible:outline-sky-400'
                      : 'bg-white text-slate-900 focus:border-slate-900 focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-2 focus-visible:outline-blue-600'
                  }`}
                />
              )}
            </FormField>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={probing}
                onClick={() => void handleProbePod()}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  isDarkTheme
                    ? 'bg-sky-400 text-slate-950 hover:bg-sky-300'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                {probing ? (
                  <>
                    <Loader2
                      aria-hidden="true"
                      className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
                    />
                    Probing /system_stats...
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Connect &amp; Probe 48 GB Pod
                  </>
                )}
              </button>

              {telemetry?.connected && (
                <button
                  type="button"
                  disabled={freeingVram}
                  onClick={() => void handleFreeVram()}
                  className={`px-3 py-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    isDarkTheme
                      ? 'bg-[#171e2c] border-slate-700 text-slate-200 hover:bg-slate-800'
                      : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  {freeingVram ? 'Freeing...' : 'Free Memory'}
                </button>
              )}
            </div>

            <StatusRegion
              variant="alert"
              className={!podError ? '!m-0' : undefined}
            >
              {podError && (
                <div
                  data-testid="pod-error-banner"
                  className={`p-3 rounded-lg border text-xs leading-snug ${
                    isDarkTheme
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                      : 'border-rose-300 bg-rose-50 text-rose-900'
                  }`}
                >
                  {podError}
                </div>
              )}
            </StatusRegion>

            {telemetry && (
              <div className={`p-3.5 rounded-lg border space-y-2.5 ${surfaceBg}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">
                    {telemetry.gpuName}
                  </span>
                  <span
                    className={`font-mono-tabular text-[11px] ${
                      telemetry.tierVerdict === 'unverified_vram'
                        ? 'text-[var(--color-accent-primary)]'
                        : 'text-[var(--color-status-healthy)]'
                    }`}
                  >
                    ComfyUI {telemetry.comfyVersion}
                    {probeLatencyMs !== null ? ` · ${probeLatencyMs}ms` : ''}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-mono-tabular">
                  <div className="p-2 rounded bg-[var(--color-surface-low)] border border-[var(--border-hairline)]">
                    <div className={`text-[10px] ${mutedText}`}>Free / Total</div>
                    <div className="font-semibold mt-0.5">
                      {telemetry.vramFreeGiB} / {telemetry.vramTotalGiB} GiB
                    </div>
                  </div>
                  <div className="p-2 rounded bg-[var(--color-surface-low)] border border-[var(--border-hairline)]">
                    <div className={`text-[10px] ${mutedText}`}>Comfy Queue</div>
                    <div className="font-semibold mt-0.5">
                      {telemetry.queueRunning} run · {telemetry.queuePending} wait
                    </div>
                  </div>
                </div>
              </div>
            )}

            <StatusAlertPair
              status={
                telemetry &&
                telemetry.tierVerdict !== 'under_48gb_warning' &&
                telemetry.tierVerdict !== 'unverified_vram' ? (
                  <p
                    data-testid="vram-tier-summary"
                    className={`p-3 rounded-lg border text-[11px] leading-snug text-[var(--color-status-healthy)] ${surfaceBg}`}
                  >
                    {telemetry.tierSummary}
                  </p>
                ) : null
              }
              alert={
                telemetry &&
                (telemetry.tierVerdict === 'under_48gb_warning' ||
                  telemetry.tierVerdict === 'unverified_vram') ? (
                  <p
                    data-testid="vram-tier-summary"
                    className={`p-3 rounded-lg border text-[11px] leading-snug text-[var(--color-accent-primary)] ${surfaceBg}`}
                  >
                    {telemetry.tierSummary}
                  </p>
                ) : null
              }
            />
        </TabPanel>

        <TabPanel value="bootkit" className="space-y-3.5">
            <div className={`p-3.5 rounded-lg border space-y-2 ${surfaceBg}`}>
              <h3 className="text-xs font-semibold">
                01. Why Dedicated 48 GB RunPod VRAM Wins
              </h3>
              <p className={`text-[11px] leading-relaxed ${mutedText}`}>
                Guaranteed 48 GB cards (A40 at $0.34/hr or L40S / 6000 Ada at $0.79–$0.99/hr) mount a persistent{' '}
                <code
                  className={`font-mono ${
                    isDarkTheme ? 'text-slate-200' : 'text-slate-900 font-medium'
                  }`}
                >
                  /workspace/models
                </code>{' '}
                NVMe volume—eliminating Google Drive cold copies and exposing port 8188 directly over HTTPS.
              </p>
            </div>

            <div className={`p-3.5 rounded-lg border space-y-2 ${surfaceBg}`}>
              <h3 className="text-xs font-semibold">
                02. Three Built-In 48 GB Safeguards
              </h3>
              <ul className={`space-y-1.5 text-[11px] leading-snug ${mutedText}`}>
                <li>
                  <strong className={isDarkTheme ? 'text-slate-200' : 'text-slate-900'}>
                    Smart Model Swap:
                  </strong>{' '}
                  Omits <code className="font-mono">--highvram</code> so dual-14B Wan 2.2 VACE High &amp; Low Noise UNETs peak at 36.4 GB instead of 67 GB.
                </li>
                <li>
                  <strong className={isDarkTheme ? 'text-slate-200' : 'text-slate-900'}>
                    44,000 MiB Floor:
                  </strong>{' '}
                  Refuses accidental 15 GB T4 or 24 GB boots before jobs run.
                </li>
                <li>
                  <strong className={isDarkTheme ? 'text-slate-200' : 'text-slate-900'}>
                    17-Frame 4K Chunks:
                  </strong>{' '}
                  Keeps SeedVR2 3840×2160 VAE decode under 39 GB without seams.
                </li>
              </ul>
            </div>

            <div
              className={`p-2.5 rounded-lg border text-[11px] space-y-1.5 ${surfaceBg}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={mutedText}>Required Pod env variable:</span>
                <code
                  className={`font-mono font-semibold px-1.5 py-0.5 rounded ${
                    isDarkTheme
                      ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      : 'bg-amber-50 text-amber-900 border border-amber-300'
                  }`}
                >
                  CLOUD_GPU_AUTH_TOKEN
                </code>
              </div>
              <p className={`leading-snug ${mutedText}`}>
                The exported script fails closed unless{' '}
                <code className="font-mono">CLOUD_GPU_AUTH_TOKEN</code> (or{' '}
                <code className="font-mono">NORTHBARN_API_TOKEN</code>) is set.
                ComfyUI binds to <code className="font-mono">127.0.0.1:8189</code>{' '}
                behind a Bearer-token proxy on{' '}
                <code className="font-mono">TCP 8188</code>.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleCopyBootScript()}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  isDarkTheme
                    ? 'bg-sky-400 text-slate-950 hover:bg-sky-300'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                {copiedBootScript ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Copied Script
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Boot Script
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadBootScript}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  isDarkTheme
                    ? 'bg-[#171e2c] border-slate-700 text-slate-200 hover:bg-slate-800'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                }`}
              >
                <Download className="w-3.5 h-3.5" />
                Save .sh File
              </button>
            </div>

            <div
              className={`p-2.5 rounded-lg border text-[11px] flex items-center justify-between ${surfaceBg}`}
            >
              <span className={mutedText}>Expose HTTP port on pod template:</span>
              <span className="font-mono-tabular font-semibold flex items-center gap-1">
                TCP 8188
                <ExternalLink className="w-3 h-3 opacity-60" />
              </span>
            </div>
        </TabPanel>
      </div>
      </Tabs>

      {/* Sticky Primary Dispatch Footer for Forge & Queue */}
      {tab === 'forge' && (
        <div
          className={`p-3 border-t shrink-0 space-y-2 ${
            isDarkTheme
              ? 'border-slate-800 bg-[#0B0E14]'
              : 'border-slate-200 bg-white'
          }`}
        >
          <button
            type="button"
            disabled={submitting}
            onClick={handleQueueOnPod}
            className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              isDarkTheme
                ? 'bg-sky-400 text-slate-950 hover:bg-sky-300'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            {submitting ? (
              <>
                <Loader2
                  aria-hidden="true"
                  className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
                />
                Uploading 3D Guide &amp; Queuing...
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                {telemetry?.connected
                  ? 'Capture & Run on 48 GB Pod'
                  : 'Connect & Run on 48 GB Pod'}
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleExportWorkflowBundle}
            className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
              isDarkTheme
                ? 'bg-[#151c29] border-slate-700 text-slate-200 hover:bg-slate-800'
                : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            Export 48 GB Workflow + 3D Guide
          </button>
        </div>
      )}
    </aside>
  );
}

export const CloudGpuDrawer = React.memo(CloudGpuDrawerImpl);
CloudGpuDrawer.displayName = 'CloudGpuDrawer';
