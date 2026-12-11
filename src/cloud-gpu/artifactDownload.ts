export const MAX_CLOUD_GPU_ARTIFACT_BYTES = 120 * 1024 * 1024;

/**
 * Parses an HTTP Content-Length header strictly as a non-negative safe integer.
 * - Returns the parsed byte count when valid and within Number.MAX_SAFE_INTEGER.
 * - Returns `Infinity` when composed strictly of ASCII digits that overflow
 *   Number.MAX_SAFE_INTEGER (so callers treat it as exceeding any byte cap).
 * - Returns `null` when missing or non-numeric/malformed (callers still enforce
 *   the streaming byte cap incrementally as chunks arrive).
 */
export function parseStrictContentLength(
  rawHeader: string | null | undefined
): number | null {
  if (typeof rawHeader !== 'string') return null;
  const trimmed = rawHeader.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return Infinity;
  return parsed;
}

export type BoundedResponseBodyResult =
  | { ok: true; buffer: Buffer; byteLength: number }
  | {
      ok: false;
      reason: 'empty_body' | 'size_limit_exceeded';
      bytesRead: number;
    };

/**
 * Incrementally reads a Fetch Response ReadableStream up to `maxBytes`.
 * As soon as cumulative bytes exceed `maxBytes`, immediately aborts `controller`
 * and cancels the reader without buffering past the limit.
 */
export async function readBoundedResponseBody(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  controller: AbortController
): Promise<BoundedResponseBodyResult> {
  if (!body) {
    controller.abort();
    return { ok: false, reason: 'empty_body', bytesRead: 0 };
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        controller.abort();
        await reader.cancel().catch(() => {
          // intentional: stream reader may already be closed or aborted during size-limit cancel
        });
        return {
          ok: false,
          reason: 'size_limit_exceeded',
          bytesRead: totalBytes,
        };
      }

      chunks.push(value);
    }

    return {
      ok: true,
      buffer: Buffer.concat(chunks, totalBytes),
      byteLength: totalBytes,
    };
  } finally {
    reader.releaseLock();
  }
}
