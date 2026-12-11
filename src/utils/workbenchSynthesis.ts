export type SynthesisErrorKind = 'http' | 'parse' | 'payload' | 'network';

export type SynthesisRequestResult<TData> =
  | {
      ok: true;
      data: TData;
      status: number;
    }
  | {
      ok: false;
      kind: SynthesisErrorKind;
      error: string;
      status?: number;
    };

export interface PostSynthesisJsonOptions<TKey extends string> {
  url: string;
  body: Record<string, unknown>;
  requiredKey: TKey;
  label: string;
  fallbackHttpError: string;
  networkError: string;
  fetchFn?: typeof fetch;
}

function summarizeNonJsonBody(rawText: string): string {
  const withoutHtml = rawText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutHtml) return '';
  return withoutHtml.length > 160
    ? `${withoutHtml.slice(0, 157)}...`
    : withoutHtml;
}

function formatHttpStatus(status: number, statusText?: string): string {
  const cleanStatusText = (statusText ?? '').trim();
  return cleanStatusText ? `HTTP ${status} ${cleanStatusText}` : `HTTP ${status}`;
}

/**
 * Shared JSON POST helper for all workbench synthesis endpoints.
 * Checks `res.ok` before parsing JSON, safely extracts JSON or plain-text/HTML
 * error bodies with HTTP status context, and validates that the expected
 * payload key is present on HTTP 200 responses.
 */
export async function postSynthesisJson<
  TData extends Record<string, unknown>,
  TKey extends keyof TData & string,
>(
  options: PostSynthesisJsonOptions<TKey>
): Promise<SynthesisRequestResult<TData & Record<TKey, NonNullable<TData[TKey]>>>> {
  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  let res: Response;
  try {
    res = await fetchImpl(options.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options.body),
    });
  } catch {
    return {
      ok: false,
      kind: 'network',
      error: options.networkError,
    };
  }

  const rawText = await res.text().catch(() => '');

  if (!res.ok) {
    const statusLabel = formatHttpStatus(res.status, res.statusText);
    if (rawText.trim().length > 0) {
      try {
        const parsed: unknown = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const record = parsed as Record<string, unknown>;
          const serverError =
            typeof record.error === 'string' && record.error.trim().length > 0
              ? record.error.trim()
              : typeof record.message === 'string' &&
                  record.message.trim().length > 0
                ? record.message.trim()
                : null;
          if (serverError) {
            return {
              ok: false,
              kind: 'http',
              status: res.status,
              error: serverError,
            };
          }
        }
      } catch {
        // Non-JSON error body (e.g. reverse proxy HTML/plain text)
      }
      const snippet = summarizeNonJsonBody(rawText);
      if (snippet) {
        return {
          ok: false,
          kind: 'http',
          status: res.status,
          error: `${options.fallbackHttpError} (${statusLabel}): ${snippet}`,
        };
      }
    }
    return {
      ok: false,
      kind: 'http',
      status: res.status,
      error: `${options.fallbackHttpError} (${statusLabel}).`,
    };
  }

  let parsed: unknown;
  try {
    parsed = rawText.trim().length > 0 ? JSON.parse(rawText) : null;
  } catch {
    return {
      ok: false,
      kind: 'parse',
      status: res.status,
      error: `Invalid JSON response from ${options.label} server (${formatHttpStatus(res.status, res.statusText)}).`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      kind: 'payload',
      status: res.status,
      error: `Invalid ${options.label} response: expected a JSON object containing "${options.requiredKey}".`,
    };
  }

  const record = parsed as TData;
  const requiredValue = record[options.requiredKey];
  if (
    requiredValue === null ||
    requiredValue === undefined ||
    typeof requiredValue !== 'object'
  ) {
    return {
      ok: false,
      kind: 'payload',
      status: res.status,
      error: `Invalid ${options.label} response: missing required "${options.requiredKey}" payload.`,
    };
  }

  return {
    ok: true,
    data: record as TData & Record<TKey, NonNullable<TData[TKey]>>,
    status: res.status,
  };
}

export interface EcsSynthesisTelemetryInput {
  latencyMs?: unknown;
  outputTokens?: unknown;
  measuredElapsedMs: number;
}

export interface ResolvedEcsSynthesisTelemetry {
  durationMs: number;
  outputTokens: number;
  latencyFromServer: boolean;
  tokensFromServer: boolean;
  telemetryNote: string | null;
}

/**
 * Resolves ECS synthesis trace telemetry without fabricating hardcoded defaults.
 * Falls back to locally measured elapsed duration when `latencyMs` is absent,
 * and records `0` output tokens with an explicit note when `outputTokens` is absent.
 */
export function resolveEcsSynthesisTelemetry(
  input: EcsSynthesisTelemetryInput
): ResolvedEcsSynthesisTelemetry {
  const latencyFromServer =
    typeof input.latencyMs === 'number' &&
    Number.isFinite(input.latencyMs) &&
    input.latencyMs >= 0;
  const tokensFromServer =
    typeof input.outputTokens === 'number' &&
    Number.isFinite(input.outputTokens) &&
    input.outputTokens >= 0;

  const safeMeasured =
    typeof input.measuredElapsedMs === 'number' &&
    Number.isFinite(input.measuredElapsedMs) &&
    input.measuredElapsedMs >= 0
      ? Math.round(input.measuredElapsedMs)
      : 0;

  const durationMs = latencyFromServer
    ? Math.round(input.latencyMs as number)
    : safeMeasured;
  const outputTokens = tokensFromServer
    ? Math.round(input.outputTokens as number)
    : 0;

  let telemetryNote: string | null = null;
  if (!latencyFromServer && !tokensFromServer) {
    telemetryNote = 'telemetry unavailable (client timing, 0 reported tokens)';
  } else if (!latencyFromServer) {
    telemetryNote = 'latency telemetry unavailable (client timing)';
  } else if (!tokensFromServer) {
    telemetryNote = 'token telemetry unavailable (0 reported tokens)';
  }

  return {
    durationMs,
    outputTokens,
    latencyFromServer,
    tokensFromServer,
    telemetryNote,
  };
}

export type ViewportCaptureResult =
  | {
      ok: true;
      dataUrl: string;
    }
  | {
      ok: false;
      reason: 'canvas_not_ready' | 'capture_failed';
      message: string;
    };

export interface CaptureCapableCanvas {
  __loomCapturePng?: () => string;
  toDataURL: (type?: string) => string;
}

/**
 * Captures a PNG data URL from a 3D viewport canvas, distinguishing an
 * uninitialized/missing canvas from a readback exception or empty capture.
 */
export function captureViewportCanvasPng(
  canvas: CaptureCapableCanvas | null | undefined
): ViewportCaptureResult {
  if (!canvas) {
    return {
      ok: false,
      reason: 'canvas_not_ready',
      message: '3D canvas is still initializing—try again in a moment.',
    };
  }

  try {
    const dataUrl =
      typeof canvas.__loomCapturePng === 'function'
        ? canvas.__loomCapturePng()
        : canvas.toDataURL('image/png');
    if (typeof dataUrl !== 'string' || dataUrl.trim().length === 0) {
      return {
        ok: false,
        reason: 'capture_failed',
        message: 'Failed to capture 3D viewport frame: canvas returned empty image data.',
      };
    }
    return {
      ok: true,
      dataUrl,
    };
  } catch (err) {
    const detail =
      err instanceof Error && err.message.trim().length > 0
        ? err.message.trim()
        : typeof err === 'string' && err.trim().length > 0
          ? err.trim()
          : 'Unexpected canvas readback error.';
    return {
      ok: false,
      reason: 'capture_failed',
      message: `Failed to capture 3D viewport frame: ${detail}`,
    };
  }
}
