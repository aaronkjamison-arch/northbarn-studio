import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectVaultImageType } from './projectMediaStore';

export class AgyCliError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'AgyCliError';
    this.statusCode = statusCode;
  }
}

export interface AgySpawnRunOptions {
  cwd: string;
  stdinInput?: string;
  timeoutMs: number;
  maxBufferBytes: number;
}

export interface AgySpawnRunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

export type AgySpawnRunner = (
  file: string,
  args: string[],
  options: AgySpawnRunOptions
) => Promise<AgySpawnRunResult>;

export interface AgyImageAttachmentInput {
  mimeType: string;
  base64Data: string;
  name?: string;
}

export interface AgyTurnOptions {
  model?: string;
  systemInstruction: string;
  userText: string;
  images?: AgyImageAttachmentInput[];
  timeoutMs?: number;
  spawnRunner?: AgySpawnRunner;
}

export interface AgyJsonTurnOptions extends AgyTurnOptions {
  jsonSchema: Record<string, unknown>;
}

export interface AgyTextTurnResult {
  text: string;
  model: string;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface AgyJsonTurnResult<T> {
  data: T;
  rawText: string;
  model: string;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface AgyCliStatus {
  reachable: boolean;
  binaryPath: string;
  availableModels: string[];
  hasCarbonHigh: boolean;
  hasHydrogenHigh: boolean;
  hasHydrogenLow: boolean;
  hasNeonHigh: boolean;
}

interface RawAgyResultEnvelope {
  conversation_id?: unknown;
  status?: unknown;
  response?: unknown;
  duration_seconds?: unknown;
  structured_output?: unknown;
  error?: unknown;
  usage?: {
    input_tokens?: unknown;
    output_tokens?: unknown;
    cache_read_tokens?: unknown;
  };
}

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
};

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_PROMPT_CHARS = 24000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

export function resolveAgyBinaryPath(): string {
  const fromEnv = process.env.AGY_BIN?.trim();
  if (fromEnv) return fromEnv;

  const localAppData =
    process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
  const binName = process.platform === 'win32' ? 'agy.exe' : 'agy';
  const defaultLocalPath = path.join(localAppData, 'agy', 'bin', binName);
  if (fs.existsSync(defaultLocalPath)) {
    return defaultLocalPath;
  }
  return binName;
}

const defaultSpawnRunner: AgySpawnRunner = (file, args, options) =>
  new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let bufferExceeded = false;

    const child = spawn(file, args, {
      cwd: options.cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const killChild = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        try {
          child.kill();
        } catch {
          // Process already exited
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, options.timeoutMs);

    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    const finishResolve = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode, timedOut });
    };

    child.on('error', (err) => finishReject(err));

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString();
      if (Buffer.byteLength(stdout, 'utf8') > options.maxBufferBytes) {
        bufferExceeded = true;
        killChild();
        finishReject(
          new AgyCliError(
            'Antigravity CLI output exceeded maximum 8 MB buffer.',
            502
          )
        );
      }
    });

    child.stderr?.on('data', (chunk: Buffer | string) => {
      if (Buffer.byteLength(stderr, 'utf8') < 65536) {
        stderr += chunk.toString();
      }
    });

    child.on('close', (code) => {
      if (bufferExceeded) return;
      finishResolve(code);
    });

    if (options.stdinInput !== undefined) {
      child.stdin?.on('error', () => {
        // Ignore EPIPE if child closed early
      });
      child.stdin?.write(options.stdinInput, 'utf8');
    }
    child.stdin?.end();
  });

export function stageAttachmentImages(
  callDir: string,
  images?: AgyImageAttachmentInput[]
): string[] {
  if (!Array.isArray(images) || images.length === 0) return [];
  const staged: string[] = [];
  for (let i = 0; i < Math.min(3, images.length); i += 1) {
    const img = images[i];
    if (!img || typeof img.base64Data !== 'string') continue;
    const ext = ALLOWED_IMAGE_MIMES[String(img.mimeType || '').toLowerCase()];
    if (!ext) {
      throw new AgyCliError(
        `Unsupported attachment MIME type "${img.mimeType}". Allowed: PNG, JPEG, WEBP.`,
        400
      );
    }
    const cleaned = img.base64Data.includes(',')
      ? img.base64Data.slice(img.base64Data.indexOf(',') + 1)
      : img.base64Data;
    const buf = Buffer.from(cleaned, 'base64');
    if (buf.byteLength === 0) {
      throw new AgyCliError('Attached image decoded to 0 bytes.', 400);
    }
    if (buf.byteLength > MAX_IMAGE_BYTES) {
      throw new AgyCliError('Attached image exceeds 6 MB limit.', 400);
    }
    const detected = detectVaultImageType(buf);
    if (!detected) {
      throw new AgyCliError(
        'Attached image bytes do not match a valid PNG, JPEG, or WEBP signature.',
        415
      );
    }
    if (detected.ext !== `.${ext}`) {
      throw new AgyCliError(
        `Attached image bytes (${detected.mime}) do not match declared MIME type "${img.mimeType}".`,
        415
      );
    }
    const filePath = path.join(callDir, `attachment_${i + 1}.${ext}`);
    fs.writeFileSync(filePath, buf);
    staged.push(filePath);
  }
  return staged;
}

function buildCombinedPrompt(params: {
  systemInstruction: string;
  userText: string;
  stagedImagePaths: string[];
}): string {
  const toolDirective =
    params.stagedImagePaths.length > 0
      ? `Attached reference image file(s) staged locally for inspection:\n${params.stagedImagePaths
          .map((p) => `- ${p}`)
          .join('\n')}\nInspect only those image file(s) via read_file if visual details are needed; do NOT inspect or modify workspace files.`
      : 'Do NOT call any tools, file readers, or shell commands; reply directly from the prompt context below.';

  const combined = `${params.systemInstruction.trim()}

${toolDirective}

${params.userText.trim()}`;

  return combined.slice(0, MAX_PROMPT_CHARS);
}

function parseStreamJsonResult(stdout: string): {
  conversationId: string | null;
  resultEnvelope: RawAgyResultEnvelope;
} {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new AgyCliError(
      'Antigravity CLI returned empty stdout instead of stream-json NDJSON.',
      502
    );
  }

  let conversationId: string | null = null;
  let resultEnvelope: RawAgyResultEnvelope | null = null;

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('{')) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (
      typeof parsed.conversation_id === 'string' &&
      parsed.conversation_id.trim()
    ) {
      conversationId = parsed.conversation_id.trim();
    }

    if (
      parsed.event === 'result' &&
      parsed.result &&
      typeof parsed.result === 'object'
    ) {
      resultEnvelope = parsed.result as RawAgyResultEnvelope;
      if (
        typeof resultEnvelope.conversation_id === 'string' &&
        resultEnvelope.conversation_id.trim()
      ) {
        conversationId = resultEnvelope.conversation_id.trim();
      }
    } else if (
      resultEnvelope === null &&
      typeof parsed.status === 'string' &&
      'response' in parsed
    ) {
      // Single-object JSON envelope fallback compatibility if emitted
      resultEnvelope = parsed as RawAgyResultEnvelope;
    }
  }

  if (!resultEnvelope) {
    throw new AgyCliError(
      `Antigravity CLI stream-json output did not emit a result event: ${trimmed.slice(0, 180)}`,
      502
    );
  }

  return { conversationId, resultEnvelope };
}

function mapExecErrorToAgyError(err: unknown, agyBin: string): AgyCliError {
  if (err instanceof AgyCliError) return err;
  const info = err as NodeJS.ErrnoException & {
    killed?: boolean;
    signal?: string;
    stderr?: string;
  };
  if (info?.code === 'ENOENT') {
    return new AgyCliError(
      `Antigravity CLI binary ("${agyBin}") was not found on this machine.`,
      503
    );
  }
  if (info?.killed || info?.code === 'ETIMEDOUT' || info?.signal === 'SIGTERM') {
    return new AgyCliError(
      'Antigravity CLI timed out waiting for a model response. Stopped without fallback.',
      504
    );
  }
  const detail = String(info?.stderr || info?.message || 'Unknown agy CLI error')
    .trim()
    .slice(0, 260);
  return new AgyCliError(
    `Antigravity CLI execution failed: ${detail}`,
    502
  );
}

async function executeAgyTurn(
  options: AgyTurnOptions & { jsonSchema?: Record<string, unknown> }
): Promise<{
  envelope: RawAgyResultEnvelope;
  model: string;
  latencyMs: number;
}> {
  const agyBin = resolveAgyBinaryPath();
  const model = options.model?.trim() || 'gemini-4-carbon-high';
  const runner = options.spawnRunner ?? defaultSpawnRunner;
  const timeoutMs = options.timeoutMs ?? 95000;
  const callDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-agy-turn-'));
  let conversationId: string | null = null;
  const t0 = Date.now();

  try {
    const stagedImagePaths = stageAttachmentImages(callDir, options.images);
    const args: string[] = [
      '--disable-slash-commands',
      '--model',
      model,
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
    ];

    if (options.jsonSchema) {
      const schemaPath = path.join(callDir, 'schema.json');
      fs.writeFileSync(schemaPath, JSON.stringify(options.jsonSchema), 'utf8');
      args.push('--json-schema', schemaPath);
    }

    if (stagedImagePaths.length > 0) {
      args.push('--add-dir', callDir);
    }

    const promptText = buildCombinedPrompt({
      systemInstruction: options.systemInstruction,
      userText: options.userText,
      stagedImagePaths,
    });
    const stdinInput = `${JSON.stringify({
      event: 'user',
      message: { role: 'user', content: promptText },
    })}\n`;

    const runRes = await runner(agyBin, args, {
      cwd: callDir,
      stdinInput,
      timeoutMs,
      maxBufferBytes: MAX_OUTPUT_BYTES,
    });

    if (runRes.timedOut) {
      throw new AgyCliError(
        'Antigravity CLI timed out waiting for a model response. Stopped without fallback.',
        504
      );
    }

    const parsed = parseStreamJsonResult(runRes.stdout);
    conversationId = parsed.conversationId;
    const envelope = parsed.resultEnvelope;

    if (envelope.status !== 'SUCCESS') {
      const errMsg =
        typeof envelope.error === 'string' && envelope.error.trim()
          ? envelope.error.trim()
          : runRes.stderr.trim() ||
            `agy CLI returned status "${String(envelope.status ?? 'UNKNOWN')}".`;
      throw new AgyCliError(errMsg, 502);
    }

    const measuredLatency =
      typeof envelope.duration_seconds === 'number' &&
      Number.isFinite(envelope.duration_seconds)
        ? Math.round(envelope.duration_seconds * 1000)
        : Date.now() - t0;

    return { envelope, model, latencyMs: Math.max(1, measuredLatency) };
  } catch (err) {
    throw mapExecErrorToAgyError(err, agyBin);
  } finally {
    if (conversationId) {
      try {
        await runner(agyBin, ['conversations', 'clean', '-y', conversationId], {
          cwd: callDir,
          timeoutMs: 10000,
          maxBufferBytes: 1024 * 1024,
        });
      } catch {
        // Best-effort temp conversation cleanup
      }
    }
    try {
      fs.rmSync(callDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp directory cleanup
    }
  }
}

export async function runAgyTextTurn(
  options: AgyTurnOptions
): Promise<AgyTextTurnResult> {
  const { envelope, model, latencyMs } = await executeAgyTurn(options);
  const text =
    typeof envelope.response === 'string' ? envelope.response.trim() : '';
  if (!text) {
    throw new AgyCliError(
      'Antigravity CLI returned an empty reply. Stopped without fallback.',
      422
    );
  }
  return {
    text,
    model,
    latencyMs,
    promptTokens: Number(envelope.usage?.input_tokens ?? 0) || 0,
    outputTokens: Number(envelope.usage?.output_tokens ?? 0) || 0,
    cachedTokens: Number(envelope.usage?.cache_read_tokens ?? 0) || 0,
  };
}

export async function runAgyJsonTurn<T>(
  options: AgyJsonTurnOptions
): Promise<AgyJsonTurnResult<T>> {
  const { envelope, model, latencyMs } = await executeAgyTurn(options);
  if (
    !envelope.structured_output ||
    typeof envelope.structured_output !== 'object'
  ) {
    throw new AgyCliError(
      'Antigravity CLI response did not contain valid structured_output.',
      422
    );
  }
  return {
    data: envelope.structured_output as T,
    rawText: typeof envelope.response === 'string' ? envelope.response.trim() : '',
    model,
    latencyMs,
    promptTokens: Number(envelope.usage?.input_tokens ?? 0) || 0,
    outputTokens: Number(envelope.usage?.output_tokens ?? 0) || 0,
    cachedTokens: Number(envelope.usage?.cache_read_tokens ?? 0) || 0,
  };
}

export async function getAgyCliStatus(
  spawnRunner?: AgySpawnRunner
): Promise<AgyCliStatus> {
  const binaryPath = resolveAgyBinaryPath();
  const runner = spawnRunner ?? defaultSpawnRunner;
  try {
    const res = await runner(binaryPath, ['models'], {
      cwd: os.tmpdir(),
      timeoutMs: 10000,
      maxBufferBytes: 1024 * 1024,
    });
    const availableModels = res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/)[0] || '')
      .filter((id) => /^(gemini|claude|gpt|o\d)[a-z0-9._-]*$/i.test(id));
    const unique = Array.from(new Set(availableModels));
    return {
      reachable: unique.length > 0,
      binaryPath,
      availableModels: unique,
      hasCarbonHigh: unique.includes('gemini-4-carbon-high'),
      hasHydrogenHigh: unique.includes('gemini-4-hydrogen-high'),
      hasHydrogenLow: unique.includes('gemini-4-hydrogen-low'),
      hasNeonHigh: unique.includes('gemini-4-neon-high'),
    };
  } catch {
    return {
      reachable: false,
      binaryPath,
      availableModels: [],
      hasCarbonHigh: false,
      hasHydrogenHigh: false,
      hasHydrogenLow: false,
      hasNeonHigh: false,
    };
  }
}
