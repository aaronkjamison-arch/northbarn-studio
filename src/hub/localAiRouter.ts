import {
  parseStrictFiniteNumber,
  splitWireLines,
  stripWireCodeFences,
} from '../wire/wireCodecCore';

export { stripWireCodeFences };

export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_TEXT_MODEL = 'qwen3:14b';
export const DEFAULT_OLLAMA_VISION_MODEL = 'qwen3-vl:8b';
export const DEFAULT_OLLAMA_KEEP_ALIVE = '5m';

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);

/**
 * Typed fail-closed error for local AI routing and validation failures.
 */
export class LocalAiError extends Error {
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'LocalAiError';
    this.statusCode = statusCode;
  }
}

export interface LocalOllamaConfig {
  baseUrl: string;
  textModel: string;
  visionModel: string;
  keepAlive: string;
}

export interface LocalOllamaStatus {
  reachable: boolean;
  baseUrl: string;
  textModel: string;
  visionModel: string;
  textModelInstalled: boolean;
  visionModelInstalled: boolean;
  installedModels: string[];
  loadedModels: string[];
  keepAlive: string;
  error?: string;
}

export interface LocalOllamaUnloadResult {
  unloaded: string[];
  activeModelsAfter: string[];
}

export interface LocalOllamaChatRequest {
  systemInstruction: string;
  userText: string;
  imagesBase64?: string[];
  jsonSchema?: Record<string, unknown>;
  temperature?: number;
  timeoutMs?: number;
}

export interface LocalOllamaChatResponse {
  text: string;
  model: string;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
}

export interface LocalOllamaJsonResponse<T> {
  data: T;
  rawText: string;
  model: string;
  latencyMs: number;
  promptTokens: number;
  outputTokens: number;
}

/**
 * Resolves and validates local Ollama settings from environment variables.
 * Rejects non-loopback hosts unless OLLAMA_ALLOW_REMOTE=1 is explicitly set.
 */
export function resolveLocalOllamaConfig(
  env: NodeJS.ProcessEnv = process.env
): LocalOllamaConfig {
  const rawBaseUrl = env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new LocalAiError(
      400,
      `Invalid OLLAMA_BASE_URL "${rawBaseUrl}". Expected http://127.0.0.1:11434.`
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new LocalAiError(
      400,
      `Unsupported OLLAMA_BASE_URL protocol "${parsed.protocol}". Only http/https are allowed.`
    );
  }

  const allowRemote = env.OLLAMA_ALLOW_REMOTE?.trim() === '1';
  if (!allowRemote && !LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
    throw new LocalAiError(
      400,
      `Blocked non-loopback OLLAMA_BASE_URL "${parsed.hostname}". Use 127.0.0.1/localhost or set OLLAMA_ALLOW_REMOTE=1.`
    );
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  const baseUrl = `${parsed.origin}${normalizedPath}`;

  return {
    baseUrl,
    textModel: env.OLLAMA_TEXT_MODEL?.trim() || DEFAULT_OLLAMA_TEXT_MODEL,
    visionModel: env.OLLAMA_VISION_MODEL?.trim() || DEFAULT_OLLAMA_VISION_MODEL,
    keepAlive: env.OLLAMA_KEEP_ALIVE?.trim() || DEFAULT_OLLAMA_KEEP_ALIVE,
  };
}

/**
 * Strips an optional `data:<mime>;base64,` prefix so raw base64 goes to Ollama vision APIs.
 */
export function stripBase64DataUrlPrefix(raw: string): string {
  return raw.replace(/^data:[^;]+;base64,/i, '').trim();
}

function normalizeModelTag(name: string): string {
  return name.includes(':') ? name : `${name}:latest`;
}

function isModelInstalled(installed: string[], target: string): boolean {
  const normalizedTarget = normalizeModelTag(target);
  return installed.some(
    (name) => name === target || normalizeModelTag(name) === normalizedTarget
  );
}

function extractModelNames(
  payload: unknown
): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const models = (payload as { models?: unknown }).models;
  if (!Array.isArray(models)) return [];
  const names: string[] = [];
  for (const item of models) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { name?: unknown; model?: unknown };
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim()
        : typeof rec.model === 'string' && rec.model.trim()
          ? rec.model.trim()
          : '';
    if (name && !names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

async function readErrorDetail(res: Response): Promise<string> {
  const raw = await res.text().catch(() => '');
  if (!raw) return `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim().slice(0, 240);
    }
  } catch {
    // Plain-text error body
  }
  return raw.trim().slice(0, 240);
}

async function fetchLoadedModels(
  baseUrl: string,
  fetchImpl: typeof fetch
): Promise<string[]> {
  let psRes: Response;
  try {
    psRes = await fetchImpl(`${baseUrl}/api/ps`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new LocalAiError(
      503,
      `Local Ollama (${baseUrl}) is unreachable: ${msg}. Start Ollama and verify it is running.`
    );
  }
  if (!psRes.ok) {
    const detail = await readErrorDetail(psRes);
    throw new LocalAiError(
      503,
      `Local Ollama /api/ps failed with HTTP ${psRes.status}: ${detail}`
    );
  }
  let psJson: unknown;
  try {
    psJson = await psRes.json();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new LocalAiError(
      502,
      `Local Ollama /api/ps returned malformed JSON: ${msg}`
    );
  }
  return extractModelNames(psJson);
}

export async function fetchLoadedOllamaModels(
  baseUrl?: string,
  fetchImpl: typeof fetch = fetch
): Promise<string[]> {
  const resolvedBaseUrl = baseUrl ?? resolveLocalOllamaConfig().baseUrl;
  return fetchLoadedModels(resolvedBaseUrl, fetchImpl);
}

/**
 * Probes local Ollama for reachability, installed models, and currently loaded VRAM models.
 */
export async function getOllamaStatus(
  fetchImpl: typeof fetch = fetch
): Promise<LocalOllamaStatus> {
  const cfg = resolveLocalOllamaConfig();
  try {
    const [tagsRes, psRes] = await Promise.all([
      fetchImpl(`${cfg.baseUrl}/api/tags`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      }),
      fetchImpl(`${cfg.baseUrl}/api/ps`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      }),
    ]);

    if (!tagsRes.ok) {
      const detail = await readErrorDetail(tagsRes);
      return {
        reachable: false,
        baseUrl: cfg.baseUrl,
        textModel: cfg.textModel,
        visionModel: cfg.visionModel,
        textModelInstalled: false,
        visionModelInstalled: false,
        installedModels: [],
        loadedModels: [],
        keepAlive: cfg.keepAlive,
        error: `Local Ollama /api/tags returned HTTP ${tagsRes.status}: ${detail}`,
      };
    }

    let tagsJson: unknown;
    try {
      tagsJson = await tagsRes.json();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        reachable: false,
        baseUrl: cfg.baseUrl,
        textModel: cfg.textModel,
        visionModel: cfg.visionModel,
        textModelInstalled: false,
        visionModelInstalled: false,
        installedModels: [],
        loadedModels: [],
        keepAlive: cfg.keepAlive,
        error: `Local Ollama /api/tags returned malformed JSON: ${msg}`,
      };
    }

    if (!psRes.ok) {
      const detail = await readErrorDetail(psRes);
      return {
        reachable: false,
        baseUrl: cfg.baseUrl,
        textModel: cfg.textModel,
        visionModel: cfg.visionModel,
        textModelInstalled: false,
        visionModelInstalled: false,
        installedModels: [],
        loadedModels: [],
        keepAlive: cfg.keepAlive,
        error: `Local Ollama /api/ps returned HTTP ${psRes.status}: ${detail}`,
      };
    }

    let psJson: unknown;
    try {
      psJson = await psRes.json();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        reachable: false,
        baseUrl: cfg.baseUrl,
        textModel: cfg.textModel,
        visionModel: cfg.visionModel,
        textModelInstalled: false,
        visionModelInstalled: false,
        installedModels: [],
        loadedModels: [],
        keepAlive: cfg.keepAlive,
        error: `Local Ollama /api/ps returned malformed JSON: ${msg}`,
      };
    }

    const installedModels = extractModelNames(tagsJson);
    const loadedModels = extractModelNames(psJson);
    const textModelInstalled = isModelInstalled(installedModels, cfg.textModel);
    const visionModelInstalled = isModelInstalled(
      installedModels,
      cfg.visionModel
    );

    const missing: string[] = [];
    if (!textModelInstalled) missing.push(cfg.textModel);
    if (!visionModelInstalled) missing.push(cfg.visionModel);

    return {
      reachable: true,
      baseUrl: cfg.baseUrl,
      textModel: cfg.textModel,
      visionModel: cfg.visionModel,
      textModelInstalled,
      visionModelInstalled,
      installedModels,
      loadedModels,
      keepAlive: cfg.keepAlive,
      ...(missing.length > 0
        ? {
            error: `Missing required Ollama model(s): ${missing.join(', ')}. Run: ${missing
              .map((m) => `ollama pull ${m}`)
              .join(' && ')}`,
          }
        : {}),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      reachable: false,
      baseUrl: cfg.baseUrl,
      textModel: cfg.textModel,
      visionModel: cfg.visionModel,
      textModelInstalled: false,
      visionModelInstalled: false,
      installedModels: [],
      loadedModels: [],
      keepAlive: cfg.keepAlive,
      error: `Local Ollama (${cfg.baseUrl}) is unreachable: ${msg}. Start Ollama locally to enable AI routes.`,
    };
  }
}

/**
 * Unloads currently active models from local Ollama VRAM via keep_alive: 0.
 */
export async function unloadOllamaModels(
  fetchImpl: typeof fetch = fetch
): Promise<LocalOllamaUnloadResult> {
  const cfg = resolveLocalOllamaConfig();
  const loaded = await fetchLoadedModels(cfg.baseUrl, fetchImpl);
  const candidates = new Set<string>(loaded);
  for (const configured of [cfg.textModel, cfg.visionModel]) {
    if (isModelInstalled(loaded, configured)) {
      candidates.add(configured);
    }
  }
  const toUnload = Array.from(candidates);

  for (const model of toUnload) {
    let unloadRes: Response;
    try {
      unloadRes = await fetchImpl(`${cfg.baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [],
          keep_alive: 0,
          stream: false,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new LocalAiError(
        503,
        `Failed to reach local Ollama (${cfg.baseUrl}) while unloading "${model}": ${msg}`
      );
    }

    if (!unloadRes.ok && unloadRes.status !== 404) {
      const detail = await readErrorDetail(unloadRes);
      throw new LocalAiError(
        502,
        `Local Ollama failed to unload "${model}" (HTTP ${unloadRes.status}): ${detail}`
      );
    }
  }

  const activeModelsAfter = await fetchLoadedModels(cfg.baseUrl, fetchImpl);
  return {
    unloaded: toUnload,
    activeModelsAfter,
  };
}

/**
 * Sends a single non-streaming chat completion request to local Ollama with think:false.
 * Fails closed on unreachable host, missing model, HTTP errors, or empty responses.
 */
export async function runLocalOllamaChat(
  req: LocalOllamaChatRequest,
  fetchImpl: typeof fetch = fetch
): Promise<LocalOllamaChatResponse> {
  const cfg = resolveLocalOllamaConfig();
  const cleanImages = (req.imagesBase64 ?? [])
    .map(stripBase64DataUrlPrefix)
    .filter((s) => s.length > 0);
  const selectedModel = cleanImages.length > 0 ? cfg.visionModel : cfg.textModel;

  const body: Record<string, unknown> = {
    model: selectedModel,
    stream: false,
    think: false,
    keep_alive: cfg.keepAlive,
    options: {
      temperature: req.temperature ?? 0.3,
      num_ctx: 8192,
    },
    messages: [
      { role: 'system', content: req.systemInstruction },
      {
        role: 'user',
        content: req.userText,
        ...(cleanImages.length > 0 ? { images: cleanImages } : {}),
      },
    ],
  };

  if (req.jsonSchema) {
    body.format = req.jsonSchema;
  }

  const t0 = Date.now();
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(req.timeoutMs ?? 90_000),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new LocalAiError(
      503,
      `Local Ollama (${cfg.baseUrl}) is unreachable: ${msg}. Start Ollama and verify ${selectedModel} is available.`
    );
  }

  if (res.status === 404) {
    const detail = await readErrorDetail(res);
    throw new LocalAiError(
      503,
      `Local Ollama model "${selectedModel}" is not installed (${detail}). Run: ollama pull ${selectedModel}`
    );
  }

  if (!res.ok) {
    const detail = await readErrorDetail(res);
    throw new LocalAiError(
      502,
      `Local Ollama (${selectedModel}) stopped with HTTP ${res.status}: ${detail}`
    );
  }

  let payload: {
    message?: { content?: unknown };
    prompt_eval_count?: unknown;
    eval_count?: unknown;
  };
  try {
    payload = (await res.json()) as {
      message?: { content?: unknown };
      prompt_eval_count?: unknown;
      eval_count?: unknown;
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new LocalAiError(
      502,
      `Local Ollama (${selectedModel}) returned invalid JSON envelope: ${msg}. Stopped without fallback.`
    );
  }

  const text =
    typeof payload.message?.content === 'string'
      ? payload.message.content.trim()
      : '';
  if (!text) {
    throw new LocalAiError(
      502,
      `Local Ollama (${selectedModel}) returned an empty response. Stopped without fallback.`
    );
  }

  const latencyMs = Date.now() - t0;
  const promptTokens =
    typeof payload.prompt_eval_count === 'number' &&
    Number.isFinite(payload.prompt_eval_count)
      ? payload.prompt_eval_count
      : Math.ceil((req.systemInstruction.length + req.userText.length) / 3.8);
  const outputTokens =
    typeof payload.eval_count === 'number' && Number.isFinite(payload.eval_count)
      ? payload.eval_count
      : Math.ceil(text.length / 3.8);

  return {
    text,
    model: selectedModel,
    latencyMs,
    promptTokens,
    outputTokens,
  };
}

/**
 * Executes a schema-constrained local Ollama chat request and strictly parses JSON.
 */
export async function runLocalOllamaJson<T>(
  req: LocalOllamaChatRequest & { jsonSchema: Record<string, unknown> },
  fetchImpl: typeof fetch = fetch
): Promise<LocalOllamaJsonResponse<T>> {
  const res = await runLocalOllamaChat(req, fetchImpl);
  let parsed: unknown;
  try {
    parsed = JSON.parse(res.text);
  } catch (err: unknown) {
    const parseMsg = err instanceof Error ? err.message : String(err);
    throw new LocalAiError(
      502,
      `Local Ollama (${res.model}) returned malformed JSON: ${parseMsg}. Stopped without fallback.`
    );
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new LocalAiError(
      502,
      `Local Ollama (${res.model}) returned non-object JSON payload. Stopped without fallback.`
    );
  }

  return {
    data: parsed as T,
    rawText: res.text,
    model: res.model,
    latencyMs: res.latencyMs,
    promptTokens: res.promptTokens,
    outputTokens: res.outputTokens,
  };
}

function hasFiniteNumericFields(
  values: string[],
  indices: number[]
): boolean {
  return indices.every((idx) => parseStrictFiniteNumber(values[idx]) !== null);
}

/**
 * Validates SMG-Wire syntax before parsing so malformed output never degrades silently.
 */
export function assertValidSmgWireOutput(raw: string): string {
  const cleaned = stripWireCodeFences(raw);
  const lines = splitWireLines(cleaned);
  let validParts = 0;

  for (const line of lines) {
    const isNeg = line.startsWith('P-:');
    if (!line.startsWith('P:') && !isNeg) continue;
    const cols = line.slice(isNeg ? 3 : 2).split('|');
    if (cols.length < 8) continue;

    if (
      !cols[0].trim() ||
      !cols[1].trim() ||
      !cols[2].trim() ||
      !cols[3].trim() ||
      !cols[4].trim() ||
      parseStrictFiniteNumber(cols[5]) === null
    ) {
      continue;
    }

    const matTokens = cols[6].split(',');
    if (
      matTokens.length < 3 ||
      !matTokens[0].trim() ||
      parseStrictFiniteNumber(matTokens[1]) === null ||
      parseStrictFiniteNumber(matTokens[2]) === null ||
      (matTokens.length >= 4 &&
        matTokens[3].trim().length > 0 &&
        parseStrictFiniteNumber(matTokens[3]) === null)
    ) {
      continue;
    }

    const nodeTokens = cols[7]
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const validNodes = nodeTokens.filter((token) => {
      const f = token.split(',');
      if (f.length < 4) return false;
      const x = parseStrictFiniteNumber(f[0]);
      const y = parseStrictFiniteNumber(f[1]);
      const z = parseStrictFiniteNumber(f[2]);
      const r = parseStrictFiniteNumber(f[3]);
      if (x === null || y === null || z === null || r === null || r <= 0) {
        return false;
      }
      if (f.length >= 5 && parseStrictFiniteNumber(f[4]) === null) return false;
      if (f.length >= 7 && parseStrictFiniteNumber(f[6]) === null) return false;
      if (f.length >= 8 && parseStrictFiniteNumber(f[7]) === null) return false;
      return true;
    });

    if (validNodes.length >= 2) {
      validParts += 1;
    }
  }

  if (validParts === 0) {
    throw new LocalAiError(
      422,
      'Synthesized SMG-Wire failed structural validation (requires >=1 P: part with >=8 fields and >=2 valid nodes with radius > 0). Stopped without fallback.'
    );
  }
  return cleaned;
}

/**
 * Validates SWG-Wire syntax before parsing so missing world lines fail closed.
 */
export function assertValidSwgWireOutput(raw: string): string {
  const cleaned = stripWireCodeFences(raw);
  const lines = splitWireLines(cleaned);

  const hasHeader = lines.some(
    (line) => line.startsWith('#') && line.slice(1).trim().length > 0
  );
  const hasTerrain = lines.some((line) => {
    if (!line.startsWith('T:')) return false;
    const fields = line.slice(2).split(',');
    if (fields.length < 8) return false;
    return fields
      .slice(0, Math.min(fields.length, 10))
      .every((v) => parseStrictFiniteNumber(v) !== null);
  });
  const hasAtmosphere = lines.some((line) => {
    if (!line.startsWith('A:')) return false;
    const fields = line.slice(2).split(',').map((v) => v.trim());
    return (
      fields.length >= 9 &&
      fields.slice(0, 9).every(Boolean) &&
      hasFiniteNumericFields(fields, [0, 1, 2])
    );
  });
  const hasBiome = lines.some((line) => {
    if (!line.startsWith('B:')) return false;
    const fields = line.slice(2).split(',').map((v) => v.trim());
    return (
      fields.length >= 9 &&
      fields.slice(0, 9).every(Boolean) &&
      parseStrictFiniteNumber(fields[7]) !== null
    );
  });
  const hasLandmark = lines.some((line) => {
    if (!line.startsWith('L:')) return false;
    const cols = line.slice(2).split('|').map((v) => v.trim());
    if (cols.length !== 4 || !cols.every(Boolean)) return false;
    const coords = cols[3].split(',');
    return (
      coords.length >= 4 &&
      coords.slice(0, 4).every((v) => parseStrictFiniteNumber(v) !== null)
    );
  });

  if (
    !hasHeader ||
    !hasTerrain ||
    !hasAtmosphere ||
    !hasBiome ||
    !hasLandmark
  ) {
    throw new LocalAiError(
      422,
      'Synthesized SWG-Wire failed structural validation (requires # header, T:, A:, B:, and >=1 L: landmark line). Stopped without fallback.'
    );
  }
  return cleaned;
}

/**
 * Validates SPG-Wire syntax before parsing so incomplete game specs fail closed.
 */
export function assertValidSpgWireOutput(raw: string): string {
  const cleaned = stripWireCodeFences(raw);
  const lines = splitWireLines(cleaned);

  const hasArena = lines.some((line) => {
    if (!line.startsWith('A:')) return false;
    const cols = line.slice(2).split('|');
    return (
      cols.length >= 10 &&
      cols[0].trim().length > 0 &&
      cols[1].trim().length > 0 &&
      hasFiniteNumericFields(cols, [2, 3, 4, 5, 6, 7, 8, 9])
    );
  });
  const hasPhysics = lines.some((line) => {
    if (!line.startsWith('W:')) return false;
    const cols = line.slice(2).split('|');
    return cols.length >= 6 && hasFiniteNumericFields(cols, [0, 1, 2, 3, 4, 5]);
  });
  const hasChassis = lines.some((line) => {
    if (!line.startsWith('C:')) return false;
    const cols = line.slice(2).split('|');
    return (
      cols.length >= 9 &&
      cols[0].trim().length > 0 &&
      hasFiniteNumericFields(cols, [1, 2, 3, 4, 5, 6, 7, 8])
    );
  });
  const hasBall = lines.some((line) => {
    if (!line.startsWith('B:')) return false;
    const cols = line.slice(2).split('|');
    return (
      cols.length >= 5 &&
      cols[0].trim().length > 0 &&
      hasFiniteNumericFields(cols, [1, 2, 3, 4])
    );
  });
  const hasRules = lines.some((line) => {
    if (!line.startsWith('R:')) return false;
    const cols = line.slice(2).split('|');
    return (
      cols.length >= 8 &&
      cols[0].trim().length > 0 &&
      cols[2].trim().length > 0 &&
      cols[7].trim().length > 0 &&
      hasFiniteNumericFields(cols, [1, 3, 4, 5, 6])
    );
  });

  if (!hasArena || !hasPhysics || !hasChassis || !hasBall || !hasRules) {
    throw new LocalAiError(
      422,
      'Synthesized SPG-Wire failed structural validation (requires valid A:, W:, C:, B:, and R: sections). Stopped without fallback.'
    );
  }
  return cleaned;
}

/**
 * Validates ECS-Wire syntax before parsing so missing player/spawners/rules fail closed.
 */
export function assertValidEcsWireOutput(raw: string): string {
  const cleaned = stripWireCodeFences(raw);
  const lines = splitWireLines(cleaned);

  const hasWorld = lines.some((line) => {
    if (!line.startsWith('W:')) return false;
    const cols = line.slice(2).split('|');
    if (cols.length < 8) return false;
    if (
      !cols[0].trim() ||
      !cols[3].trim() ||
      !cols[4].trim() ||
      !hasFiniteNumericFields(cols, [1, 5, 6])
    ) {
      return false;
    }
    const bounds = cols[2].split(',');
    const colors = cols[7].split(',').map((v) => v.trim());
    return (
      bounds.length === 3 &&
      bounds.every((v) => parseStrictFiniteNumber(v) !== null) &&
      colors.length >= 3 &&
      colors.slice(0, 3).every(Boolean)
    );
  });

  const archetypeCols = lines
    .filter((line) => line.startsWith('A:'))
    .map((line) => line.slice(2).split('|').map((v) => v.trim()))
    .filter((cols) => {
      if (cols.length < 11 || !cols.slice(0, 11).every(Boolean)) return false;
      const phys = cols[5].split(',');
      const ctrl = cols[6].split(',');
      const wpn = cols[8].split(',');
      const colors = cols[10].split(',').map((v) => v.trim());
      return (
        phys.length >= 6 &&
        hasFiniteNumericFields(phys, [0, 1, 2, 3, 4]) &&
        phys[5].trim().length > 0 &&
        ctrl.length >= 3 &&
        ctrl[0].trim().length > 0 &&
        hasFiniteNumericFields(ctrl, [1, 2]) &&
        wpn.length >= 3 &&
        wpn[0].trim().length > 0 &&
        wpn[1].trim().length > 0 &&
        parseStrictFiniteNumber(wpn[2]) !== null &&
        parseStrictFiniteNumber(cols[9]) !== null &&
        colors.length >= 2 &&
        colors.slice(0, 2).every(Boolean)
      );
    });

  const hasPlayerArchetype = archetypeCols.some((cols) => cols[2] === 'player');

  const hasSpawner = lines.some((line) => {
    if (!line.startsWith('S:')) return false;
    const cols = line.slice(2).split('|');
    return (
      cols.length >= 7 &&
      cols[0].trim().length > 0 &&
      cols[1].trim().length > 0 &&
      cols[2].trim().length > 0 &&
      hasFiniteNumericFields(cols, [3, 4, 5, 6])
    );
  });
  const hasRule = lines.some((line) => {
    if (!line.startsWith('G:')) return false;
    const cols = line.slice(2).split('|');
    return (
      cols.length >= 7 &&
      cols[0].trim().length > 0 &&
      cols[1].trim().length > 0 &&
      cols[2].trim().length > 0 &&
      cols[3].trim().length > 0 &&
      cols[4].trim().length > 0 &&
      parseStrictFiniteNumber(cols[5]) !== null &&
      cols[6].trim().length > 0
    );
  });

  if (!hasWorld || archetypeCols.length === 0 || !hasPlayerArchetype || !hasSpawner || !hasRule) {
    throw new LocalAiError(
      422,
      'Synthesized ECS-Wire failed structural validation (requires W:, >=1 A: with team=player, >=1 S:, and >=1 G: rule). Stopped without fallback.'
    );
  }
  return cleaned;
}
