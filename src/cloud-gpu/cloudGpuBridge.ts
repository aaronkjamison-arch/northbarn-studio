/**
 * 48 GB Cloud GPU & Headless ComfyUI Bridge (RunPod / Vast.ai Creative Sweet Spot)
 *
 * Compiles deterministic, 48 GB-safe ComfyUI API node graphs (zero node spaghetti):
 *  1. wan22_vace_48gb     — Stage 5 Cinema Video (Wan 2.2 VACE 14B BF16 Dual High/Low Noise + TeaRideSampler 0.55–0.85)
 *  2. trellis2_glb_48gb   — Stage 3 3D Mesh Forge (TRELLIS.2 / Pixal3D -> Remesh 768 -> PBR Bake -> SaveGLB; TorchCompile stripped)
 *  3. wan22_s2v_48gb      — Stage 5 Singing & Dialogue Lip-Sync (Wan 2.2 S2V 14B + wav2vec2)
 *  4. seedvr2_4k_48gb     — Stage 7 Native 4K Master (SeedVR2 7B Sharp FP16, 17-frame 48 GB safe temporal chunks)
 *
 * Enforces strict HTTPS allowlist & private-IP blocking for outbound Cloud GPU requests.
 */

import {
  clampVaceStrength,
  isSafeControlVideoFilename,
  SHOT_PACK_FPS,
} from '../hub/shotPackGuardrails';
import {
  SHOT_PACK_V3_SCHEMA,
  normalizeShotPackToV3,
  type CanonicalShotPackPipelineId,
  type NorthBarnShotPackV3,
} from '../hub/shotPackV3';
import {
  DomainValidationError,
  getCloudGpuFrameCountBounds,
  parseCloudGpuCardId,
  parseCloudGpuFrameCount,
  parseCloudPipelineId,
  parseVaceMotionPresetId,
} from '../hub/studioValidators';
export { clampVaceStrength };

export type CloudGpuCardId = 'a40_48gb' | 'l40s_48gb' | 'rtx6000_ada_48gb';

export type ZeroApiStyleEngineId =
  | 'qwen_image_edit_style_48gb'
  | 'flux_kontext_style_48gb';

export type CloudPipelineId =
  | 'wan22_vace_48gb'
  | 'trellis2_glb_48gb'
  | 'wan22_s2v_48gb'
  | 'seedvr2_4k_48gb'
  | ZeroApiStyleEngineId;

export type VaceMotionPresetId = 'closeup_acting' | 'balanced_stage' | 'wide_crane';

export interface CloudGpuCardSpec {
  id: CloudGpuCardId;
  label: string;
  shortLabel: string;
  architecture: string;
  vramGb: number;
  hourlyUsd: number;
  providerNote: string;
  /** Relative throughput multiplier for BF16/FP8 video & 3D diffusion */
  diffusionSpeedMult: number;
  bestFor: string;
}

export const CLOUD_GPU_CARDS: CloudGpuCardSpec[] = [
  {
    id: 'a40_48gb',
    label: 'NVIDIA A40 · 48 GB',
    shortLabel: 'A40 48GB',
    architecture: 'Ampere · 48 GB GDDR6',
    vramGb: 48,
    hourlyUsd: 0.34,
    providerNote: 'RunPod Community / Vast.ai (~$0.33–$0.35/hr)',
    diffusionSpeedMult: 1.0,
    bestFor: 'All-day 3D forging, Blender 5.2 staging, 6-stem audio & budget video takes',
  },
  {
    id: 'l40s_48gb',
    label: 'NVIDIA L40S · 48 GB',
    shortLabel: 'L40S 48GB',
    architecture: 'Ada Lovelace · 48 GB GDDR6 + FP8',
    vramGb: 48,
    hourlyUsd: 0.79,
    providerNote: 'RunPod Secure / Community (~$0.74–$0.89/hr)',
    diffusionSpeedMult: 2.15,
    bestFor: 'Heavy Wan 2.2 14B video shoots & SeedVR2 4K mastering (~2.2× faster)',
  },
  {
    id: 'rtx6000_ada_48gb',
    label: 'RTX 6000 Ada · 48 GB',
    shortLabel: '6000 Ada 48GB',
    architecture: 'Ada Lovelace · 48 GB ECC',
    vramGb: 48,
    hourlyUsd: 0.99,
    providerNote: 'RunPod Secure (~$0.89–$1.09/hr)',
    diffusionSpeedMult: 2.25,
    bestFor: 'Peak interactive turnaround on multi-take Cinema + 4K mastering',
  },
];

export interface VaceMotionPreset {
  id: VaceMotionPresetId;
  label: string;
  vaceStrength: number;
  sd3Shift: number;
  cfgScale: number;
  summary: string;
}

export const VACE_MOTION_PRESETS: VaceMotionPreset[] = [
  {
    id: 'closeup_acting',
    label: 'Micro-Acting (0.62)',
    vaceStrength: 0.62,
    sd3Shift: 5.0,
    cfgScale: 4.5,
    summary: 'Frees facial expression and cloth motion while keeping head & lens framing locked.',
  },
  {
    id: 'balanced_stage',
    label: 'Balanced Blocking (0.72)',
    vaceStrength: 0.72,
    sd3Shift: 6.0,
    cfgScale: 5.2,
    summary: 'Default Stage 5 balance between 3D Depth/Normal guide geometry and natural physics.',
  },
  {
    id: 'wide_crane',
    label: 'Wide Crane Rail (0.82)',
    vaceStrength: 0.82,
    sd3Shift: 6.8,
    cfgScale: 5.8,
    summary: 'Locks sweeping 3D camera parallax and architectural lines without stiff 0.96 polygon lock.',
  },
];

export interface CloudPipelineSpec {
  id: CloudPipelineId;
  title: string;
  stageLabel: string;
  peakVramGb: number;
  baseSecondsOnA40: number;
  summary: string;
  modelsUsed: string[];
  vramNote48Gb: string;
  outputKind: 'video_mp4' | 'mesh_glb' | 'image_png';
}

export const CLOUD_PIPELINES: CloudPipelineSpec[] = [
  {
    id: 'wan22_vace_48gb',
    title: 'Cinema Blocking → Wan 2.2 VACE',
    stageLabel: 'Stage 5 Video',
    peakVramGb: 36.4,
    baseSecondsOnA40: 185,
    summary:
      'Turns your live 3D Cinema or Game viewport blocking into a 1280×720 24fps shot using dual High/Low-Noise 14B BF16 samplers.',
    modelsUsed: [
      'wan2.2_fun_vace_high_noise_14B_bf16.safetensors',
      'wan2.2_fun_vace_low_noise_14B_bf16.safetensors',
      'umt5_xxl_fp16.safetensors',
      'wan_2.1_vae.safetensors',
    ],
    vramNote48Gb:
      'Smart VRAM swap unloads High-Noise 14B before Low-Noise 14B (36.4 GB peak vs 67 GB pinned).',
    outputKind: 'video_mp4',
  },
  {
    id: 'trellis2_glb_48gb',
    title: '3D Hero Mesh Forge → Textured Asset',
    stageLabel: 'Stage 3 & Game 3D',
    peakVramGb: 29.8,
    baseSecondsOnA40: 95,
    summary:
      'Runs 3-stage TRELLIS.2 structure, high-res shape, and 4K voxel PBR texture/AO/normal baking into a ready-to-mount 3D asset.',
    modelsUsed: [
      'trellis_2_int8_convrot.safetensors',
      'dino_v3_L_naf_fp32.safetensors',
      'trellis_2_shape_vae_bf16.safetensors',
      'trellis_2_texture_vae_bf16.safetensors',
    ],
    vramNote48Gb:
      'TorchCompile automatically stripped on sparse-voxel 3D nodes to prevent Inductor stalls.',
    outputKind: 'mesh_glb',
  },
  {
    id: 'wan22_s2v_48gb',
    title: 'Vocal & Dialogue Performance',
    stageLabel: 'Stage 5 Lip-Sync',
    peakVramGb: 33.2,
    baseSecondsOnA40: 150,
    summary:
      'Drives expressive singing or character dialogue lip-sync from an isolated 16 kHz vocal stem and reference frame.',
    modelsUsed: [
      'wan2.2_s2v_14B_bf16.safetensors',
      'wav2vec2_large_english_fp16.safetensors',
      'umt5_xxl_fp16.safetensors',
      'wan_2.1_vae.safetensors',
    ],
    vramNote48Gb: 'Fits comfortably in 33.2 GB BF16 with SageAttention2 enabled.',
    outputKind: 'video_mp4',
  },
  {
    id: 'seedvr2_4k_48gb',
    title: 'Native 4K Cinema Master (3840×2160)',
    stageLabel: 'Stage 7 Master',
    peakVramGb: 38.6,
    baseSecondsOnA40: 130,
    summary:
      '1-step diffusion temporal upscale from 720p take to razor-sharp 3840×2160 4K with wavelet color lock.',
    modelsUsed: [
      'seedvr2_7b_sharp_fp16.safetensors',
      'seedvr2_ema_vae_fp16.safetensors',
    ],
    vramNote48Gb:
      'Uses 17-frame temporal chunks (4-frame overlap) tuned so 4K VAE decode stays under 39 GB.',
    outputKind: 'video_mp4',
  },
  {
    id: 'qwen_image_edit_style_48gb',
    title: 'Zero-API Auto Style Switch · Qwen-Image-Edit 2511 (20B)',
    stageLabel: 'Stage 1 & 3 Style Switch',
    peakVramGb: 34.8,
    baseSecondsOnA40: 26,
    summary:
      'Zero-API ComfyUI replacement for Nano Banana Pro: natural-language style switching, multi-reference character/wardrobe stitching, and crisp typography in 2048px.',
    modelsUsed: [
      'qwen_image_edit_2511_20b_bf16.safetensors',
      'qwen_2.5_vl_7b_bf16.safetensors',
      'qwen_image_vae_fp16.safetensors',
    ],
    vramNote48Gb:
      'Runs full 20B BF16 in 34.8 GB VRAM on A40/L40S/6000 Ada with zero cloud API fees.',
    outputKind: 'image_png',
  },
  {
    id: 'flux_kontext_style_48gb',
    title: 'Zero-API Auto Style Switch · FLUX.1 Kontext Dev',
    stageLabel: 'Stage 1 & 3 Style Switch',
    peakVramGb: 26.4,
    baseSecondsOnA40: 21,
    summary:
      'Locks 3D viewport geometry, camera framing, and character pose while restyling lighting, foliage, and surface materials to the active Art Style Pack.',
    modelsUsed: [
      'flux1-kontext-dev-bf16.safetensors',
      't5xxl_fp16.safetensors',
      'clip_l.safetensors',
      'ae.safetensors',
    ],
    vramNote48Gb:
      '26.4 GB BF16 footprint leaves >21 GB headroom on 48 GB pods for instant batch turns.',
    outputKind: 'image_png',
  },
];

export interface CloudPipelineEstimate {
  card: CloudGpuCardSpec;
  pipeline: CloudPipelineSpec;
  estimatedSeconds: number;
  estimatedCostUsd: number;
  vramUtilizationPct: number;
  fitsIn48Gb: boolean;
  headroomGb: number;
}

export function estimate48GbJobRun(
  cardId: CloudGpuCardId,
  pipelineId: CloudPipelineId
): CloudPipelineEstimate {
  const validCardId = parseCloudGpuCardId(cardId, 'cardId');
  const validPipelineId = parseCloudPipelineId(pipelineId, 'pipelineId');
  const card = CLOUD_GPU_CARDS.find((c) => c.id === validCardId);
  if (!card) {
    throw new DomainValidationError(
      'cardId',
      `Unknown 48 GB Cloud GPU cardId "${String(cardId)}".`,
      { received: cardId, allowedValues: CLOUD_GPU_CARDS.map((c) => c.id) }
    );
  }
  const pipeline = CLOUD_PIPELINES.find((p) => p.id === validPipelineId);
  if (!pipeline) {
    throw new DomainValidationError(
      'pipelineId',
      `Unknown 48 GB Cloud GPU pipelineId "${String(pipelineId)}".`,
      { received: pipelineId, allowedValues: CLOUD_PIPELINES.map((p) => p.id) }
    );
  }

  const estimatedSeconds = Math.max(
    18,
    Math.round(pipeline.baseSecondsOnA40 / card.diffusionSpeedMult)
  );
  const estimatedCostUsd = Number(
    ((estimatedSeconds / 3600) * card.hourlyUsd).toFixed(4)
  );
  const vramUtilizationPct = Math.min(
    100,
    Math.round((pipeline.peakVramGb / card.vramGb) * 100)
  );
  const headroomGb = Number((card.vramGb - pipeline.peakVramGb).toFixed(1));

  return {
    card,
    pipeline,
    estimatedSeconds,
    estimatedCostUsd,
    vramUtilizationPct,
    fitsIn48Gb: pipeline.peakVramGb <= 44.5,
    headroomGb,
  };
}

/**
 * Trusted Cloud GPU HTTPS hostname suffixes for RunPod, Vast.ai, and dedicated cloud GPU tunnels.
 */
const ALLOWED_CLOUD_GPU_HOST_SUFFIXES = [
  '.proxy.runpod.net',
  '.runpod.net',
  '.runpod.ai',
  '.vast.ai',
  '.trycloudflare.com',
  '.modal.run',
  '.lambdalabs.com',
] as const;

function stripIpv6Brackets(value: string): string {
  if (value.startsWith('[') && value.endsWith(']')) {
    return value.slice(1, -1);
  }
  return value;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isPrivateOrReservedIpv4Octets(
  a: number,
  b: number,
  c: number,
  _d: number
): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // IETF Protocol Assignments 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1 192.0.2.0/24
  if (a === 192 && b === 168) return true; // RFC 1918 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3 203.0.113.0/24
  if (a >= 224) return true; // Multicast (224.0.0.0/4) & reserved/broadcast (240.0.0.0/4)
  return false;
}

function isPrivateOrReservedIpv4FromHextets(hi: number, lo: number): boolean {
  return isPrivateOrReservedIpv4Octets(
    (hi >> 8) & 0xff,
    hi & 0xff,
    (lo >> 8) & 0xff,
    lo & 0xff
  );
}

function parseIpv6GroupList(tokens: string[], allowTrailingIpv4: boolean): number[] | null {
  const hextets: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) return null;
    if (token.includes('.')) {
      if (!allowTrailingIpv4 || i !== tokens.length - 1) return null;
      const v4 = parseIpv4Octets(token);
      if (!v4) return null;
      hextets.push(((v4[0] << 8) | v4[1]) >>> 0);
      hextets.push(((v4[2] << 8) | v4[3]) >>> 0);
    } else {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      hextets.push(parseInt(token, 16));
    }
  }
  return hextets;
}

function parseIpv6Hextets(ip: string): number[] | null {
  if (!ip.includes(':')) return null;
  // Reject zone IDs or any unexpected characters
  if (!/^[0-9a-f:.]+$/.test(ip)) return null;
  // Reject leading or trailing single colon (e.g. ":1" or "1:")
  if (
    (ip.startsWith(':') && !ip.startsWith('::')) ||
    (ip.endsWith(':') && !ip.endsWith('::'))
  ) {
    return null;
  }

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  if (doubleColonParts.length === 1) {
    const tokens = doubleColonParts[0].split(':');
    const parsed = parseIpv6GroupList(tokens, true);
    if (!parsed || parsed.length !== 8) return null;
    return parsed;
  }

  const [leftRaw, rightRaw] = doubleColonParts;
  const leftTokens = leftRaw ? leftRaw.split(':') : [];
  const rightTokens = rightRaw ? rightRaw.split(':') : [];

  // Trailing dotted-decimal IPv4 is only valid at the very end of the address
  const leftHextets = parseIpv6GroupList(leftTokens, rightTokens.length === 0);
  if (!leftHextets) return null;
  const rightHextets = parseIpv6GroupList(rightTokens, true);
  if (!rightHextets) return null;

  const missingGroups = 8 - (leftHextets.length + rightHextets.length);
  if (missingGroups < 1) return null;

  return [
    ...leftHextets,
    ...new Array<number>(missingGroups).fill(0),
    ...rightHextets,
  ];
}

function isPrivateOrReservedIpv6Hextets(h: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = h;

  // Unspecified (::/128) and Loopback (::1/128)
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    (g7 === 0 || g7 === 1)
  ) {
    return true;
  }

  // IPv4-compatible (::/96, excluding :: and ::1 handled above)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPrivateOrReservedIpv4FromHextets(g6, g7);
  }

  // IPv4-mapped (::ffff:0:0/96)
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0xffff
  ) {
    return isPrivateOrReservedIpv4FromHextets(g6, g7);
  }

  // IPv4-translated (::ffff:0:0:0/96)
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0xffff &&
    g5 === 0
  ) {
    return isPrivateOrReservedIpv4FromHextets(g6, g7);
  }

  // NAT64 well-known prefix (64:ff9b::/96)
  if (
    g0 === 0x0064 &&
    g1 === 0xff9b &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0
  ) {
    return isPrivateOrReservedIpv4FromHextets(g6, g7);
  }

  // NAT64 local-use prefix (64:ff9b:1::/48, RFC 8215 — non-globally-routable)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) {
    return true;
  }

  // Discard-only (100::/64, RFC 6666)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
    return true;
  }

  // Documentation (2001:db8::/32, RFC 3849)
  if (g0 === 0x2001 && g1 === 0x0db8) {
    return true;
  }

  // 6to4 (2002::/16) — unwrap embedded IPv4 in bits 16..47
  if (g0 === 0x2002) {
    return isPrivateOrReservedIpv4FromHextets(g1, g2);
  }

  // Unique-local (fc00::/7)
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // Link-local (fe80::/10)
  if ((g0 & 0xffc0) === 0xfe80) {
    return true;
  }

  // Deprecated site-local (fec0::/10)
  if ((g0 & 0xffc0) === 0xfec0) {
    return true;
  }

  // Multicast (ff00::/8)
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

function isIpLiteralHostname(rawHostname: string): boolean {
  const lower = rawHostname.trim().toLowerCase();
  if (!lower) return false;
  if (lower.startsWith('[') || lower.endsWith(']') || lower.includes(':')) {
    return true;
  }
  if (parseIpv4Octets(lower) !== null) return true;
  if (/^[\d.]+$/.test(lower)) return true;
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.trim().toLowerCase();
  if (!cleaned) return true;

  const unbracketed = stripIpv6Brackets(cleaned);
  if (!unbracketed) return true;

  const v4Octets = parseIpv4Octets(unbracketed);
  if (v4Octets !== null) {
    return isPrivateOrReservedIpv4Octets(
      v4Octets[0],
      v4Octets[1],
      v4Octets[2],
      v4Octets[3]
    );
  }

  const v6Hextets = parseIpv6Hextets(unbracketed);
  if (v6Hextets !== null) {
    return isPrivateOrReservedIpv6Hextets(v6Hextets);
  }

  // Fail closed on any unparseable or malformed IP input
  return true;
}

export interface EndpointValidationResult {
  ok: boolean;
  normalizedOrigin?: string;
  hostname?: string;
  isTrustedLoopbackComfy?: boolean;
  error?: string;
  warning?: string;
}

const TRUSTED_SAME_POD_COMFY_ORIGINS = new Set([
  'http://127.0.0.1:8188',
  'http://127.0.0.1:8189',
]);

function isExactTrustedLoopbackComfyUrl(url: URL): boolean {
  return (
    url.protocol === 'http:' &&
    url.hostname === '127.0.0.1' &&
    (url.port === '8188' || url.port === '8189') &&
    !url.username &&
    !url.password &&
    TRUSTED_SAME_POD_COMFY_ORIGINS.has(url.origin)
  );
}

export function validateCloudGpuEndpoint(
  rawUrl: string,
  configuredEnvUrl?: string
): EndpointValidationResult {
  const candidate = (rawUrl || configuredEnvUrl || '').trim();
  if (!candidate) {
    return {
      ok: false,
      error:
        'Enter your RunPod or Vast.ai HTTPS Pod URL (for example https://<pod-id>-8188.proxy.runpod.net).',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    if (!rawUrl.trim() && configuredEnvUrl && configuredEnvUrl.trim()) {
      return {
        ok: false,
        error:
          'Configured server Cloud GPU endpoint URL (CLOUD_GPU_COMFY_URL / CLOUD_GPU_ENDPOINT_URL) is malformed. Include https:// and your pod proxy hostname.',
      };
    }
    return {
      ok: false,
      error: 'Invalid URL format. Include https:// and your pod proxy hostname.',
    };
  }

  let envWarning: string | undefined;
  if (configuredEnvUrl && configuredEnvUrl.trim()) {
    try {
      const envParsed = new URL(configuredEnvUrl.trim());
      if (
        isExactTrustedLoopbackComfyUrl(envParsed) &&
        isExactTrustedLoopbackComfyUrl(parsed) &&
        envParsed.origin === parsed.origin
      ) {
        return {
          ok: true,
          normalizedOrigin: parsed.origin,
          hostname: '127.0.0.1',
          isTrustedLoopbackComfy: true,
        };
      }
    } catch {
      envWarning =
        'Configured server Cloud GPU endpoint URL (CLOUD_GPU_COMFY_URL / CLOUD_GPU_ENDPOINT_URL) is malformed and could not be parsed.';
    }
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Cloud GPU endpoint must use https:// (RunPod proxy or Cloudflare tunnel).',
      ...(envWarning ? { warning: envWarning } : {}),
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Do not embed credentials inside the URL. Configure tokens in server environment variables.',
    };
  }

  const rawHost = parsed.hostname.toLowerCase();
  const host = stripIpv6Brackets(rawHost).replace(/\.+$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return {
      ok: false,
      error: 'Loopback, local network, and private metadata addresses are blocked.',
    };
  }

  if (isIpLiteralHostname(rawHost)) {
    if (isPrivateOrReservedIp(host)) {
      return {
        ok: false,
        error: 'Loopback, local network, and private metadata addresses are blocked.',
      };
    }
    return {
      ok: false,
      error: 'Raw IP addresses are not allowed for Cloud GPU endpoints. Use an approved HTTPS hostname.',
    };
  }

  if (parsed.port && !['443', '8188', '8443'].includes(parsed.port)) {
    return {
      ok: false,
      error: 'Unsupported port. Use standard HTTPS (443) or ComfyUI proxy port (8188 / 8443).',
    };
  }

  let envAllowedHost: string | null = null;
  if (configuredEnvUrl && configuredEnvUrl.trim()) {
    try {
      const envParsed = new URL(configuredEnvUrl.trim());
      const envRawHost = envParsed.hostname.toLowerCase();
      const envH = stripIpv6Brackets(envRawHost).replace(/\.+$/, '');
      if (
        envParsed.protocol === 'https:' &&
        envH &&
        !isIpLiteralHostname(envRawHost) &&
        envH !== 'localhost' &&
        !envH.endsWith('.localhost') &&
        !envH.endsWith('.local') &&
        !envH.endsWith('.internal')
      ) {
        envAllowedHost = envH;
      }
    } catch {
      envAllowedHost = null;
    }
  }

  const matchesTrustedSuffix = ALLOWED_CLOUD_GPU_HOST_SUFFIXES.some((suffix) =>
    host.endsWith(suffix)
  );
  const matchesEnvHost = envAllowedHost !== null && host === envAllowedHost;

  if (!matchesTrustedSuffix && !matchesEnvHost) {
    return {
      ok: false,
      error:
        'Host must be an approved GPU cloud proxy (*.proxy.runpod.net, *.vast.ai, *.trycloudflare.com) or match CLOUD_GPU_COMFY_URL.',
      ...(envWarning ? { warning: envWarning } : {}),
    };
  }

  return {
    ok: true,
    normalizedOrigin: parsed.origin,
    hostname: host,
    ...(envWarning ? { warning: envWarning } : {}),
  };
}

export interface NormalizedGpuTelemetry {
  connected: boolean;
  comfyVersion: string;
  gpuName: string;
  vramTotalGiB: number;
  vramFreeGiB: number;
  vramTotalMiB: number;
  vramFreeMiB: number;
  queueRunning: number;
  queuePending: number;
  tierVerdict:
    | 'sweet_spot_48gb'
    | 'ultra_80gb_plus'
    | 'under_48gb_warning'
    | 'unverified_vram';
  tierSummary: string;
}

export function parseComfySystemStats(
  statsJson: unknown,
  queueJson?: unknown
): NormalizedGpuTelemetry {
  const root =
    statsJson && typeof statsJson === 'object' && !Array.isArray(statsJson)
      ? (statsJson as Record<string, unknown>)
      : {};
  const sys =
    root.system && typeof root.system === 'object' && !Array.isArray(root.system)
      ? (root.system as Record<string, unknown>)
      : {};
  const devices = Array.isArray(root.devices) ? root.devices : [];
  const hasValidDevice =
    devices.length > 0 &&
    devices[0] !== null &&
    typeof devices[0] === 'object' &&
    !Array.isArray(devices[0]);
  const dev0 = hasValidDevice ? (devices[0] as Record<string, unknown>) : {};

  const comfyVersion =
    typeof sys.comfyui_version === 'string' ? sys.comfyui_version : 'unknown';
  const rawName =
    typeof dev0.name === 'string' ? dev0.name : 'Unverified GPU';
  const gpuName = hasValidDevice
    ? rawName.replace(/^cuda:\d+\s*/i, '').split(':')[0].trim() || rawName
    : 'Unverified GPU';

  const rawTotalBytes = Number(dev0.vram_total);
  const rawFreeBytes = Number(dev0.vram_free);
  const vramTotalBytes =
    Number.isFinite(rawTotalBytes) && rawTotalBytes > 0 ? rawTotalBytes : 0;
  const vramFreeBytes =
    Number.isFinite(rawFreeBytes) && rawFreeBytes > 0 ? rawFreeBytes : 0;

  const vramTotalMiB = Math.round(vramTotalBytes / (1024 * 1024));
  const vramFreeMiB = Math.round(vramFreeBytes / (1024 * 1024));
  const vramTotalGiB = Number((vramTotalBytes / 1024 ** 3).toFixed(1));
  const vramFreeGiB = Number((vramFreeBytes / 1024 ** 3).toFixed(1));

  let queueRunning = 0;
  let queuePending = 0;
  if (queueJson && typeof queueJson === 'object' && !Array.isArray(queueJson)) {
    const q = queueJson as Record<string, unknown>;
    if (Array.isArray(q.queue_running)) queueRunning = q.queue_running.length;
    if (Array.isArray(q.queue_pending)) queuePending = q.queue_pending.length;
  }

  const isVramVerified = hasValidDevice && vramTotalMiB > 0;

  let tierVerdict: NormalizedGpuTelemetry['tierVerdict'] = 'sweet_spot_48gb';
  let tierSummary =
    '48 GB Creative Sweet Spot verified — ready for Wan 2.2 14B, TRELLIS.2 & SeedVR2 4K.';

  if (!isVramVerified) {
    tierVerdict = 'unverified_vram';
    tierSummary =
      'Unverified VRAM — ComfyUI /system_stats did not report a CUDA device with valid total VRAM. Re-probe pod before launching heavy renders.';
  } else if (vramTotalMiB < 43000) {
    tierVerdict = 'under_48gb_warning';
    tierSummary = `Detected ${vramTotalGiB} GiB VRAM (< 44 GiB target). Switch pod to A40, L40S, or RTX 6000 Ada 48 GB.`;
  } else if (vramTotalMiB >= 78000) {
    tierVerdict = 'ultra_80gb_plus';
    tierSummary = `Detected ${vramTotalGiB} GiB VRAM — supports all 14B video & 3D pipelines with extra headroom.`;
  }

  return {
    connected: isVramVerified,
    comfyVersion,
    gpuName,
    vramTotalGiB,
    vramFreeGiB,
    vramTotalMiB,
    vramFreeMiB,
    queueRunning,
    queuePending,
    tierVerdict,
    tierSummary,
  };
}

export interface ParsedRunpodPodsContract<TPod = unknown> {
  state: 'not_configured' | 'unreachable' | 'connected' | 'config_error';
  hasRunpodApiKey: boolean | null;
  pods: TPod[];
  message: string | null;
}

/**
 * Strictly validates the /api/runpod/pods response contract.
 * Only transitions to `connected` when HTTP is OK and the body is a plain JSON
 * object with `state === 'connected'` and an array `pods`.
 */
export function parseRunpodPodsResponse<TPod = unknown>(
  resOk: boolean,
  status: number,
  data: unknown
): ParsedRunpodPodsContract<TPod> {
  const obj =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  const rawState = obj?.state;
  const rawReason =
    (typeof obj?.reason === 'string' && obj.reason.trim()) ||
    (typeof obj?.error === 'string' && obj.error.trim()) ||
    null;

  if (!resOk) {
    if (rawState === 'not_configured') {
      return {
        state: 'not_configured',
        hasRunpodApiKey: false,
        pods: [],
        message: rawReason || `RunPod status check failed (HTTP ${status}).`,
      };
    }
    if (rawState === 'unreachable') {
      return {
        state: 'unreachable',
        hasRunpodApiKey: true,
        pods: [],
        message: rawReason || `RunPod status check failed (HTTP ${status}).`,
      };
    }
    return {
      state: 'config_error',
      hasRunpodApiKey: null,
      pods: [],
      message: rawReason || `RunPod status check failed (HTTP ${status}).`,
    };
  }

  if (!obj || rawState !== 'connected' || !Array.isArray(obj.pods)) {
    if (rawState === 'not_configured') {
      return {
        state: 'not_configured',
        hasRunpodApiKey: false,
        pods: [],
        message: rawReason,
      };
    }
    if (rawState === 'unreachable') {
      return {
        state: 'unreachable',
        hasRunpodApiKey: true,
        pods: [],
        message: rawReason || 'RunPod account could not be reached.',
      };
    }
    return {
      state: 'config_error',
      hasRunpodApiKey: null,
      pods: [],
      message:
        rawReason ||
        'Hub server returned an invalid RunPod pods response (expected JSON with state "connected" and a pods array).',
    };
  }

  const pods = obj.pods as TPod[];
  let message: string | null = rawReason;
  if (pods.length === 0) {
    const balanceLabel =
      typeof obj.clientBalance === 'number' && Number.isFinite(obj.clientBalance)
        ? ` ($${obj.clientBalance.toFixed(2)} credit)`
        : '';
    message = `RunPod connected${balanceLabel} — 0 pods on this account right now.`;
  }

  return {
    state: 'connected',
    hasRunpodApiKey: true,
    pods,
    message,
  };
}

export type ParsedRunpodDispatchResult =
  | { outcome: 'queued'; jobId: string }
  | { outcome: 'error'; error: string }
  | { outcome: 'local_only'; message: string | null };

/**
 * Strictly validates POST /api/runpod/dispatch responses for FilmStudioWorkspace.
 * Requires `resOk`, `dispatched === true`, and a non-empty string `jobId`
 * before a beat may transition to `queued_runpod`.
 */
export function parseRunpodDispatchResponse(
  resOk: boolean,
  status: number,
  data: unknown
): ParsedRunpodDispatchResult {
  const obj =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;

  if (!resOk) {
    const errMsg =
      (typeof obj?.error === 'string' && obj.error.trim()) ||
      `RunPod dispatch failed (HTTP ${status}).`;
    return { outcome: 'error', error: errMsg };
  }

  const jobId = typeof obj?.jobId === 'string' ? obj.jobId.trim() : '';
  if (obj?.dispatched === true && jobId) {
    return { outcome: 'queued', jobId };
  }

  if (obj?.dispatched === true && !jobId) {
    return {
      outcome: 'error',
      error: 'RunPod dispatch succeeded without returning a valid jobId.',
    };
  }

  const message =
    typeof obj?.message === 'string' && obj.message.trim()
      ? obj.message.trim()
      : null;
  return { outcome: 'local_only', message };
}

export const MAX_CONSECUTIVE_JOB_POLL_FAILURES = 3;

export interface JobPollFailureUpdate {
  pollFailureCount: number;
  pollPaused: boolean;
  error?: string;
}

/**
 * Tracks consecutive status poll errors for an in-flight ComfyUI job and pauses
 * automatic retries after `maxFailures` (default 3) consecutive errors.
 */
export function nextJobPollFailureState(
  prevFailureCount: number,
  errorDetail: string,
  maxFailures = MAX_CONSECUTIVE_JOB_POLL_FAILURES
): JobPollFailureUpdate {
  const nextCount = Math.max(0, prevFailureCount) + 1;
  if (nextCount >= maxFailures) {
    return {
      pollFailureCount: nextCount,
      pollPaused: true,
      error: `Status polling paused after ${nextCount} consecutive failures (${errorDetail}).`,
    };
  }
  return {
    pollFailureCount: nextCount,
    pollPaused: false,
  };
}

export interface Build48GbWorkflowOptions {
  pipelineId: CloudPipelineId;
  prompt: string;
  negativePrompt?: string;
  seed?: number;
  inputImageName?: string;
  referenceImageNames?: string[];
  controlVideoName?: string;
  vocalAudioName?: string;
  vacePresetId?: VaceMotionPresetId;
  vaceStrengthOverride?: number;
  frameCount?: number;
  slug?: string;
  enableTorchCompile?: boolean;
}

export interface CompiledComfyWorkflowBundle {
  pipelineId: CloudPipelineId;
  clientId: string;
  vramProfile: 'northbarn-48gb-smart-swap';
  clampedVaceStrength?: number;
  torchCompileApplied: boolean;
  outputNodeId: string;
  promptGraph: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
}

function validateOptionalControlVideoName(
  raw: unknown,
  field = 'controlVideoName'
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new DomainValidationError(
      field,
      `${field} must be a flat safe basename string.`,
      { received: raw }
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (!isSafeControlVideoFilename(trimmed)) {
    throw new DomainValidationError(
      field,
      `${field} must be a flat safe basename matching ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$ with no "..", "/", or "\\".`,
      { received: raw }
    );
  }
  return trimmed;
}

export function build48GbComfyWorkflow(
  opts: Build48GbWorkflowOptions
): CompiledComfyWorkflowBundle {
  const pipelineId = parseCloudPipelineId(opts.pipelineId, 'pipelineId');
  const validatedVacePresetId =
    opts.vacePresetId !== undefined
      ? parseVaceMotionPresetId(opts.vacePresetId, 'vacePresetId')
      : undefined;
  const validatedControlVideoName = validateOptionalControlVideoName(
    opts.controlVideoName,
    'controlVideoName'
  );
  const seed =
    typeof opts.seed === 'number' && Number.isFinite(opts.seed)
      ? Math.max(1, Math.floor(opts.seed))
      : 482026;
  const cleanPrompt =
    (opts.prompt || '').trim() ||
    'Cinematic anamorphic studio lighting, rich physical materials, crisp motion';
  const negativePrompt =
    (opts.negativePrompt || '').trim() ||
    'blurry, warped anatomy, watermark, overexposed glare, compression artifacts';
  const inputImage = (opts.inputImageName || 'loom3d_stage_capture.png').trim();
  const slug =
    (opts.slug || 'northbarn_take')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .slice(0, 48) || 'northbarn_take';

  if (pipelineId === 'trellis2_glb_48gb') {
    // Safety Guard: NEVER inject TorchCompileModel into TRELLIS.2 / Pixal3D sparse-voxel 3D graphs
    const promptGraph: CompiledComfyWorkflowBundle['promptGraph'] = {
      '1': {
        class_type: 'LoadImage',
        inputs: { image: inputImage },
      },
      '2': {
        class_type: 'CLIPVisionLoader',
        inputs: { clip_name: 'dino_v3_L_naf_fp32.safetensors' },
      },
      '3': {
        class_type: 'Trellis2ModelLoader',
        inputs: {
          model_name: 'trellis_2_int8_convrot.safetensors',
          shape_vae: 'trellis_2_shape_vae_bf16.safetensors',
          texture_vae: 'trellis_2_texture_vae_bf16.safetensors',
        },
      },
      '4': {
        class_type: 'Trellis2Conditioning',
        inputs: {
          image: ['1', 0],
          clip_vision: ['2', 0],
        },
      },
      '5': {
        class_type: 'Trellis2StructureAndShapeSampler',
        inputs: {
          model: ['3', 0],
          conditioning: ['4', 0],
          seed,
          steps: 24,
          cfg: 5.5,
        },
      },
      '6': {
        class_type: 'Trellis2TextureStage',
        inputs: {
          model: ['3', 0],
          shape_latent: ['5', 0],
          conditioning: ['4', 0],
          seed: seed + 1,
          steps: 20,
          texture_resolution: 2048,
        },
      },
      '7': {
        class_type: 'RemeshAndBakePBR',
        inputs: {
          voxel_mesh: ['6', 0],
          remesh_resolution: 768,
          target_faces: 180000,
          bake_ao: true,
          bake_normal: true,
        },
      },
      '8': {
        class_type: 'SaveGLB',
        inputs: {
          mesh: ['7', 0],
          filename_prefix: `assets3d/${slug}`,
        },
      },
    };

    return {
      pipelineId: opts.pipelineId,
      clientId: 'loom3d-northbarn-48gb',
      vramProfile: 'northbarn-48gb-smart-swap',
      torchCompileApplied: false,
      outputNodeId: '8',
      promptGraph,
    };
  }

  if (pipelineId === 'wan22_s2v_48gb') {
    const vocalFile = (opts.vocalAudioName || 'lead_vocal_16k.wav').trim();
    const frameLength = parseCloudGpuFrameCount(opts.frameCount, 'frameCount', {
      defaultValue: 81,
      pipelineId: 'wan22_s2v_48gb',
    });
    const promptGraph: CompiledComfyWorkflowBundle['promptGraph'] = {
      '1': {
        class_type: 'CLIPLoader',
        inputs: { clip_name: 'umt5_xxl_fp16.safetensors', type: 'wan' },
      },
      '2': {
        class_type: 'VAELoader',
        inputs: { vae_name: 'wan_2.1_vae.safetensors' },
      },
      '3': {
        class_type: 'UNETLoader',
        inputs: {
          unet_name: 'wan2.2_s2v_14B_bf16.safetensors',
          weight_dtype: 'default',
        },
      },
      '4': {
        class_type: 'LoadImage',
        inputs: { image: inputImage },
      },
      '5': {
        class_type: 'AudioEncoderLoader',
        inputs: { audio_encoder_name: 'wav2vec2_large_english_fp16.safetensors' },
      },
      '6': {
        class_type: 'LoadAudio',
        inputs: { audio: vocalFile },
      },
      '7': {
        class_type: 'AudioEncoderEncode',
        inputs: { audio_encoder: ['5', 0], audio: ['6', 0] },
      },
      '8': {
        class_type: 'CLIPTextEncode',
        inputs: { clip: ['1', 0], text: cleanPrompt },
      },
      '9': {
        class_type: 'CLIPTextEncode',
        inputs: { clip: ['1', 0], text: negativePrompt },
      },
      '10': {
        class_type: 'WanSoundImageToVideo',
        inputs: {
          positive: ['8', 0],
          negative: ['9', 0],
          vae: ['2', 0],
          ref_image: ['4', 0],
          audio_encoder_output: ['7', 0],
          width: 1280,
          height: 720,
          length: frameLength,
        },
      },
      '11': {
        class_type: 'ModelSamplingSD3',
        inputs: { model: ['3', 0], shift: 5.5 },
      },
      '12': {
        class_type: 'KSampler',
        inputs: {
          model: ['11', 0],
          seed,
          steps: 20,
          cfg: 5.0,
          sampler_name: 'uni_pc',
          scheduler: 'simple',
          positive: ['10', 0],
          negative: ['10', 1],
          latent_image: ['10', 2],
          denoise: 1.0,
        },
      },
      '13': {
        class_type: 'VAEDecode',
        inputs: { samples: ['12', 0], vae: ['2', 0] },
      },
      '14': {
        class_type: 'VHS_VideoCombine',
        inputs: {
          images: ['13', 0],
          audio: ['6', 0],
          frame_rate: 24,
          format: 'video/h264-mp4',
          filename_prefix: `takes/${slug}_s2v`,
          save_output: true,
        },
      },
    };

    return {
      pipelineId: opts.pipelineId,
      clientId: 'loom3d-northbarn-48gb',
      vramProfile: 'northbarn-48gb-smart-swap',
      torchCompileApplied: false,
      outputNodeId: '14',
      promptGraph,
    };
  }

  if (pipelineId === 'seedvr2_4k_48gb') {
    const srcVideo = validatedControlVideoName || `${slug}_720p_take.mp4`;
    const promptGraph: CompiledComfyWorkflowBundle['promptGraph'] = {
      '1': {
        class_type: 'LoadVideo',
        inputs: { file: srcVideo },
      },
      '2': {
        class_type: 'GetVideoComponents',
        inputs: { video: ['1', 0] },
      },
      '3': {
        class_type: 'UNETLoader',
        inputs: {
          unet_name: 'seedvr2_7b_sharp_fp16.safetensors',
          weight_dtype: 'default',
        },
      },
      '4': {
        class_type: 'VAELoader',
        inputs: { vae_name: 'seedvr2_ema_vae_fp16.safetensors' },
      },
      '5': {
        class_type: 'SeedVR2Preprocess',
        inputs: {
          images: ['2', 0],
          target_width: 3840,
          target_height: 2160,
        },
      },
      '6': {
        class_type: 'VAEEncode',
        inputs: { pixels: ['5', 0], vae: ['4', 0] },
      },
      '7': {
        class_type: 'SeedVR2TemporalChunk',
        inputs: {
          samples: ['6', 0],
          // 17-frame temporal window keeps 4K VAE peak VRAM at ~38.6 GB (safe on 48 GB cards)
          chunk_size: 17,
          overlap: 4,
        },
      },
      '8': {
        class_type: 'KSampler',
        inputs: {
          model: ['3', 0],
          seed,
          steps: 1,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          positive: ['7', 1],
          negative: ['7', 2],
          latent_image: ['7', 0],
          denoise: 1.0,
        },
      },
      '9': {
        class_type: 'SeedVR2TemporalMerge',
        inputs: { chunks: ['8', 0], overlap: 4 },
      },
      '10': {
        class_type: 'VAEDecode',
        inputs: { samples: ['9', 0], vae: ['4', 0] },
      },
      '11': {
        class_type: 'SeedVR2PostProcessing',
        inputs: {
          upscaled: ['10', 0],
          reference: ['2', 0],
          color_fix: 'wavelet',
        },
      },
      '12': {
        class_type: 'VHS_VideoCombine',
        inputs: {
          images: ['11', 0],
          audio: ['2', 1],
          frame_rate: 24,
          format: 'video/h264-mp4',
          filename_prefix: `exports/${slug}_4k_master`,
          save_output: true,
        },
      },
    };

    return {
      pipelineId: opts.pipelineId,
      clientId: 'loom3d-northbarn-48gb',
      vramProfile: 'northbarn-48gb-smart-swap',
      torchCompileApplied: false,
      outputNodeId: '12',
      promptGraph,
    };
  }

  if (pipelineId === 'qwen_image_edit_style_48gb') {
    const ref2 = (opts.referenceImageNames?.[0] || inputImage).trim();
    const ref3 = (opts.referenceImageNames?.[1] || ref2).trim();
    const promptGraph: CompiledComfyWorkflowBundle['promptGraph'] = {
      '1': {
        class_type: 'CLIPLoader',
        inputs: {
          clip_name: 'qwen_2.5_vl_7b_bf16.safetensors',
          type: 'qwen_image',
        },
      },
      '2': {
        class_type: 'VAELoader',
        inputs: { vae_name: 'qwen_image_vae_fp16.safetensors' },
      },
      '3': {
        class_type: 'UNETLoader',
        inputs: {
          unet_name: 'qwen_image_edit_2511_20b_bf16.safetensors',
          weight_dtype: 'default',
        },
      },
      '4': {
        class_type: 'LoadImage',
        inputs: { image: inputImage },
      },
      '5': {
        class_type: 'LoadImage',
        inputs: { image: ref2 },
      },
      '6': {
        class_type: 'LoadImage',
        inputs: { image: ref3 },
      },
      '7': {
        class_type: 'TextEncodeQwenImageEditPlus',
        inputs: {
          clip: ['1', 0],
          vae: ['2', 0],
          image1: ['4', 0],
          image2: ['5', 0],
          image3: ['6', 0],
          prompt: cleanPrompt,
        },
      },
      '8': {
        class_type: 'TextEncodeQwenImageEditPlus',
        inputs: {
          clip: ['1', 0],
          vae: ['2', 0],
          image1: ['4', 0],
          prompt: negativePrompt,
        },
      },
      '9': {
        class_type: 'VAEEncode',
        inputs: { pixels: ['4', 0], vae: ['2', 0] },
      },
      '10': {
        class_type: 'ModelSamplingAuraFlow',
        inputs: { model: ['3', 0], shift: 3.1 },
      },
      '11': {
        class_type: 'KSampler',
        inputs: {
          model: ['10', 0],
          seed,
          steps: 24,
          cfg: 4.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          positive: ['7', 0],
          negative: ['8', 0],
          latent_image: ['9', 0],
          denoise: 0.78,
        },
      },
      '12': {
        class_type: 'VAEDecode',
        inputs: { samples: ['11', 0], vae: ['2', 0] },
      },
      '13': {
        class_type: 'SaveImage',
        inputs: {
          images: ['12', 0],
          filename_prefix: `styles/${slug}_qwen2511`,
        },
      },
    };

    return {
      pipelineId: 'qwen_image_edit_style_48gb',
      clientId: 'loom3d-northbarn-48gb',
      vramProfile: 'northbarn-48gb-smart-swap',
      torchCompileApplied: false,
      outputNodeId: '13',
      promptGraph,
    };
  }

  if (pipelineId === 'flux_kontext_style_48gb') {
    const styleRef = (opts.referenceImageNames?.[0] || inputImage).trim();
    const promptGraph: CompiledComfyWorkflowBundle['promptGraph'] = {
      '1': {
        class_type: 'DualCLIPLoader',
        inputs: {
          clip_name1: 'clip_l.safetensors',
          clip_name2: 't5xxl_fp16.safetensors',
          type: 'flux',
        },
      },
      '2': {
        class_type: 'VAELoader',
        inputs: { vae_name: 'ae.safetensors' },
      },
      '3': {
        class_type: 'UNETLoader',
        inputs: {
          unet_name: 'flux1-kontext-dev-bf16.safetensors',
          weight_dtype: 'default',
        },
      },
      '4': {
        class_type: 'LoadImage',
        inputs: { image: inputImage },
      },
      '5': {
        class_type: 'LoadImage',
        inputs: { image: styleRef },
      },
      '6': {
        class_type: 'ImageStitch',
        inputs: {
          image1: ['4', 0],
          image2: ['5', 0],
          direction: 'right',
          match_image_size: true,
        },
      },
      '7': {
        class_type: 'FluxKontextImageScale',
        inputs: { image: ['6', 0] },
      },
      '8': {
        class_type: 'VAEEncode',
        inputs: { pixels: ['7', 0], vae: ['2', 0] },
      },
      '9': {
        class_type: 'CLIPTextEncode',
        inputs: { clip: ['1', 0], text: cleanPrompt },
      },
      '10': {
        class_type: 'ReferenceLatent',
        inputs: { conditioning: ['9', 0], latent: ['8', 0] },
      },
      '11': {
        class_type: 'FluxGuidance',
        inputs: { conditioning: ['10', 0], guidance: 2.6 },
      },
      '12': {
        class_type: 'ConditioningZeroOut',
        inputs: { conditioning: ['9', 0] },
      },
      '13': {
        class_type: 'KSampler',
        inputs: {
          model: ['3', 0],
          seed,
          steps: 20,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          positive: ['11', 0],
          negative: ['12', 0],
          latent_image: ['8', 0],
          denoise: 1.0,
        },
      },
      '14': {
        class_type: 'VAEDecode',
        inputs: { samples: ['13', 0], vae: ['2', 0] },
      },
      '15': {
        class_type: 'SaveImage',
        inputs: {
          images: ['14', 0],
          filename_prefix: `styles/${slug}_kontext`,
        },
      },
    };

    return {
      pipelineId: 'flux_kontext_style_48gb',
      clientId: 'loom3d-northbarn-48gb',
      vramProfile: 'northbarn-48gb-smart-swap',
      torchCompileApplied: false,
      outputNodeId: '15',
      promptGraph,
    };
  }

  if (pipelineId !== 'wan22_vace_48gb') {
    throw new DomainValidationError(
      'pipelineId',
      `Unsupported 48 GB Cloud GPU pipelineId "${String(opts.pipelineId)}".`,
      { received: opts.pipelineId, allowedValues: CLOUD_PIPELINES.map((p) => p.id) }
    );
  }

  // Stage 5 Cinema Video — Wan 2.2 VACE 14B BF16 (48 GB Smart Swap Dual High/Low Noise)
  const resolvedPresetId = validatedVacePresetId ?? 'balanced_stage';
  const preset = VACE_MOTION_PRESETS.find((p) => p.id === resolvedPresetId);
  if (!preset) {
    throw new DomainValidationError(
      'vacePresetId',
      `Unknown VACE motion preset "${String(opts.vacePresetId)}".`,
      {
        received: opts.vacePresetId,
        allowedValues: VACE_MOTION_PRESETS.map((p) => p.id),
      }
    );
  }
  const vaceStrength = clampVaceStrength(
    typeof opts.vaceStrengthOverride === 'number'
      ? opts.vaceStrengthOverride
      : preset.vaceStrength
  );
  const frameLength = parseCloudGpuFrameCount(opts.frameCount, 'frameCount', {
    defaultValue: 81,
    pipelineId: 'wan22_vace_48gb',
  });
  const controlVideoName = validatedControlVideoName ?? undefined;

  const promptGraph: CompiledComfyWorkflowBundle['promptGraph'] = {
    '1': {
      class_type: 'CLIPLoader',
      inputs: { clip_name: 'umt5_xxl_fp16.safetensors', type: 'wan' },
    },
    '2': {
      class_type: 'VAELoader',
      inputs: { vae_name: 'wan_2.1_vae.safetensors' },
    },
    '3': {
      class_type: 'UNETLoader',
      inputs: {
        unet_name: 'wan2.2_fun_vace_high_noise_14B_bf16.safetensors',
        weight_dtype: 'default',
      },
    },
    '4': {
      class_type: 'UNETLoader',
      inputs: {
        unet_name: 'wan2.2_fun_vace_low_noise_14B_bf16.safetensors',
        weight_dtype: 'default',
      },
    },
    '5': {
      class_type: 'LoadImage',
      inputs: { image: inputImage },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: { clip: ['1', 0], text: cleanPrompt },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: { clip: ['1', 0], text: negativePrompt },
    },
    '8': {
      class_type: 'WanVaceToVideo',
      inputs: {
        positive: ['6', 0],
        negative: ['7', 0],
        vae: ['2', 0],
        reference_image: ['5', 0],
        ...(controlVideoName ? { control_video: ['15', 0] } : {}),
        strength: vaceStrength,
        width: 1280,
        height: 720,
        length: frameLength,
        batch_size: 1,
      },
    },
    '9': {
      class_type: 'ModelSamplingSD3',
      inputs: { model: ['3', 0], shift: preset.sd3Shift },
    },
    '10': {
      class_type: 'ModelSamplingSD3',
      inputs: { model: ['4', 0], shift: preset.sd3Shift },
    },
    '11': {
      class_type: 'KSamplerAdvanced',
      inputs: {
        model: ['9', 0],
        add_noise: 'enable',
        noise_seed: seed,
        steps: 24,
        cfg: preset.cfgScale,
        sampler_name: 'uni_pc',
        scheduler: 'simple',
        positive: ['8', 0],
        negative: ['8', 1],
        latent_image: ['8', 2],
        start_at_step: 0,
        end_at_step: 12,
        return_with_leftover_noise: 'enable',
      },
    },
    '12': {
      class_type: 'KSamplerAdvanced',
      inputs: {
        model: ['10', 0],
        add_noise: 'disable',
        noise_seed: seed,
        steps: 24,
        cfg: preset.cfgScale,
        sampler_name: 'uni_pc',
        scheduler: 'simple',
        positive: ['8', 0],
        negative: ['8', 1],
        latent_image: ['11', 0],
        start_at_step: 12,
        end_at_step: 24,
        return_with_leftover_noise: 'disable',
      },
    },
    '13': {
      class_type: 'VAEDecode',
      inputs: { samples: ['12', 0], vae: ['2', 0] },
    },
    '14': {
      class_type: 'VHS_VideoCombine',
      inputs: {
        images: ['13', 0],
        frame_rate: 24,
        format: 'video/h264-mp4',
        filename_prefix: `takes/${slug}_vace`,
        save_output: true,
      },
    },
  };

  if (controlVideoName) {
    promptGraph['15'] = {
      class_type: 'LoadVideo',
      inputs: {
        file: controlVideoName,
      },
    };
  }

  if (opts.enableTorchCompile) {
    promptGraph['90'] = {
      class_type: 'TorchCompileModel',
      inputs: { model: ['9', 0], backend: 'inductor' },
    };
    promptGraph['91'] = {
      class_type: 'TorchCompileModel',
      inputs: { model: ['10', 0], backend: 'inductor' },
    };
    promptGraph['11'].inputs.model = ['90', 0];
    promptGraph['12'].inputs.model = ['91', 0];
  }

  return {
    pipelineId: 'wan22_vace_48gb',
    clientId: 'loom3d-northbarn-48gb',
    vramProfile: 'northbarn-48gb-smart-swap',
    clampedVaceStrength: vaceStrength,
    torchCompileApplied: Boolean(opts.enableTorchCompile),
    outputNodeId: '14',
    promptGraph,
  };
}

export const MAX_48GB_VACE_SEGMENT_FRAMES = 121;
export const MIN_48GB_VACE_SEGMENT_FRAMES = 33;
export const DEFAULT_SEGMENT_OVERLAP_FRAMES = 9;
export const MAX_48GB_COMPILED_SEGMENTS = 64;
export const MIN_48GB_VRAM_FLOOR_MIB = 44000;
export const MAX_48GB_VACE_PEAK_VRAM_GB = 36.4;

export interface CompileShotPack48GbOptions {
  inputImageName?: string;
  controlVideoName?: string;
  vocalAudioName?: string;
  vacePresetId?: VaceMotionPresetId;
  overlapFrames?: number;
  seed?: number;
  slug?: string;
  enableTorchCompile?: boolean;
  vramTotalMiB?: number;
}

export interface ShotPackTrimRange {
  startFrame: number;
  endFrame: number;
}

export interface ShotPackCompiledSegment {
  segmentIndex: number;
  totalSegments: number;
  startFrame: number;
  endFrame: number;
  frameCount: number;
  requestedFrameCount: number;
  renderedFrameCount: number;
  paddedFrames: number;
  trimRequired: boolean;
  trimRange: ShotPackTrimRange;
  overlapWithPreviousFrames: number;
  overlapWithNextFrames: number;
  workflow: CompiledComfyWorkflowBundle;
}

export interface CompiledShotPack48GbPlan {
  schemaVersion: typeof SHOT_PACK_V3_SCHEMA;
  pipelineId: CanonicalShotPackPipelineId;
  beatNumber: number;
  sceneTitle: string;
  totalFrames: number;
  requestedFrameCount: number;
  renderedFrameCount: number;
  paddedFrames: number;
  trimRequired: boolean;
  trimRange: ShotPackTrimRange;
  fps: typeof SHOT_PACK_FPS;
  maxSegmentFrames: typeof MAX_48GB_VACE_SEGMENT_FRAMES;
  overlapFrames: number;
  minVramFloorMiB: typeof MIN_48GB_VRAM_FLOOR_MIB;
  estimatedPeakVramGb: number;
  allowHighVramFlag: false;
  vramProfile: 'northbarn-48gb-smart-swap';
  controlVideoName: string | null;
  segments: ShotPackCompiledSegment[];
}

/**
 * Deterministic 48 GB ComfyUI workflow compiler consuming a canonical
 * `northbarn.shotpack.v3` manifest (or normalizing supported legacy packs
 * fail-closed). Wires `controlVideoName` into `LoadVideo` + `WanVaceToVideo`,
 * pads short single-segment scenes below the pipeline minimum frame floor with
 * explicit trim metadata, splits scenes > 121 frames into deterministic
 * overlapping segments (<= 121 frames each), enforces >= 44,000 MiB VRAM floor,
 * never passes `--highvram`, and stays <= 36.4 GB peak VRAM.
 */
export function compileShotPackTo48GbWorkflows(
  shotPackInput: NorthBarnShotPackV3 | unknown,
  opts: CompileShotPack48GbOptions = {}
): CompiledShotPack48GbPlan {
  const normalized = normalizeShotPackToV3(shotPackInput);
  if (!normalized.valid || !normalized.shotPack) {
    throw new DomainValidationError(
      'shotPack',
      `Cannot compile invalid shot pack for 48 GB ComfyUI: ${normalized.violations
        .map((v) => `${v.field}: ${v.message}`)
        .join('; ')}`
    );
  }

  if (
    opts.vramTotalMiB !== undefined &&
    (!Number.isFinite(opts.vramTotalMiB) ||
      opts.vramTotalMiB < MIN_48GB_VRAM_FLOOR_MIB)
  ) {
    throw new DomainValidationError(
      'vramTotalMiB',
      `GPU VRAM ${String(opts.vramTotalMiB)} MiB is below the ${MIN_48GB_VRAM_FLOOR_MIB} MiB 48 GB RunPod floor.`,
      { received: opts.vramTotalMiB }
    );
  }

  const pack = normalized.shotPack;
  const totalFrames = pack.timing.frameCount;
  const minSegmentFrames = getCloudGpuFrameCountBounds(pack.pipelineId).min;
  const rawOverlap =
    typeof opts.overlapFrames === 'number' && Number.isFinite(opts.overlapFrames)
      ? Math.round(opts.overlapFrames)
      : DEFAULT_SEGMENT_OVERLAP_FRAMES;
  const overlapFrames = Math.max(
    1,
    Math.min(MAX_48GB_VACE_SEGMENT_FRAMES - minSegmentFrames, rawOverlap)
  );

  // Build deterministic [startFrame, endFrame] windows covering [0 .. totalFrames - 1]
  const rawRanges: Array<{ startFrame: number; endFrame: number }> = [];
  if (totalFrames <= MAX_48GB_VACE_SEGMENT_FRAMES) {
    rawRanges.push({ startFrame: 0, endFrame: totalFrames - 1 });
  } else {
    const stride = MAX_48GB_VACE_SEGMENT_FRAMES - overlapFrames;
    let start = 0;
    while (start < totalFrames) {
      if (rawRanges.length >= MAX_48GB_COMPILED_SEGMENTS) {
        throw new DomainValidationError(
          'timing.frameCount',
          `Shot pack requires more than the maximum ${MAX_48GB_COMPILED_SEGMENTS} compiled 48 GB segments per request (${totalFrames} frames).`,
          { received: totalFrames }
        );
      }
      let end = Math.min(totalFrames - 1, start + MAX_48GB_VACE_SEGMENT_FRAMES - 1);
      if (
        end === totalFrames - 1 &&
        end - start + 1 < minSegmentFrames &&
        totalFrames >= minSegmentFrames
      ) {
        start = Math.max(0, totalFrames - minSegmentFrames);
      }
      rawRanges.push({ startFrame: start, endFrame: end });
      if (end >= totalFrames - 1) break;
      start += stride;
    }
  }

  const controlVideoName =
    validateOptionalControlVideoName(opts.controlVideoName, 'controlVideoName') ??
    validateOptionalControlVideoName(
      pack.vace3DAnchors.control_video_filename,
      'vace3DAnchors.control_video_filename'
    );

  const baseSeed =
    typeof opts.seed === 'number' && Number.isFinite(opts.seed)
      ? Math.max(1, Math.floor(opts.seed))
      : 482026 + pack.beatNumber * 100;

  const baseSlug =
    (opts.slug || `${pack.projectId || 'northbarn'}_b${String(pack.beatNumber).padStart(2, '0')}`)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .slice(0, 34) || 'northbarn_take';

  const vaceStrength = pack.spatial3DGuide.vaceControlStrength;
  const inferredPreset: VaceMotionPresetId =
    opts.vacePresetId ??
    (vaceStrength <= 0.66
      ? 'closeup_acting'
      : vaceStrength >= 0.78
        ? 'wide_crane'
        : 'balanced_stage');

  const promptText = [pack.directorPrompt, pack.lockedStyle.mediumPrompt]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(' · ');

  const totalSegments = rawRanges.length;
  const isShortSingleSegment =
    totalSegments === 1 && totalFrames < minSegmentFrames;
  const planRequestedFrameCount = totalFrames;
  const planRenderedFrameCount = isShortSingleSegment
    ? Math.max(totalFrames, minSegmentFrames)
    : totalFrames;
  const planPaddedFrames = planRenderedFrameCount - planRequestedFrameCount;
  const planTrimRequired = planPaddedFrames > 0;
  const planTrimRange: ShotPackTrimRange = {
    startFrame: 0,
    endFrame: totalFrames - 1,
  };

  const segments: ShotPackCompiledSegment[] = rawRanges.map((range, idx) => {
    const requestedFrameCount = range.endFrame - range.startFrame + 1;
    const renderFrameCount =
      totalSegments === 1
        ? Math.max(requestedFrameCount, minSegmentFrames)
        : requestedFrameCount;
    const paddedFrames = renderFrameCount - requestedFrameCount;
    const trimRequired = paddedFrames > 0;
    const trimRange: ShotPackTrimRange = {
      startFrame: 0,
      endFrame: requestedFrameCount - 1,
    };
    const prev = idx > 0 ? rawRanges[idx - 1] : null;
    const next = idx + 1 < totalSegments ? rawRanges[idx + 1] : null;
    const overlapWithPreviousFrames = prev
      ? Math.max(0, prev.endFrame - range.startFrame + 1)
      : 0;
    const overlapWithNextFrames = next
      ? Math.max(0, range.endFrame - next.startFrame + 1)
      : 0;

    const segSlug =
      totalSegments > 1
        ? `${baseSlug}_s${String(idx + 1).padStart(2, '0')}of${String(totalSegments).padStart(2, '0')}`
        : baseSlug;

    const workflow = build48GbComfyWorkflow({
      pipelineId: pack.pipelineId,
      prompt: promptText,
      seed: baseSeed + idx,
      inputImageName: opts.inputImageName,
      controlVideoName: controlVideoName ?? undefined,
      vocalAudioName: opts.vocalAudioName,
      vacePresetId: inferredPreset,
      vaceStrengthOverride: vaceStrength,
      frameCount: renderFrameCount,
      slug: segSlug,
      enableTorchCompile: opts.enableTorchCompile,
    });

    return {
      segmentIndex: idx,
      totalSegments,
      startFrame: range.startFrame,
      endFrame: range.endFrame,
      frameCount: renderFrameCount,
      requestedFrameCount,
      renderedFrameCount: renderFrameCount,
      paddedFrames,
      trimRequired,
      trimRange,
      overlapWithPreviousFrames,
      overlapWithNextFrames,
      workflow,
    };
  });

  const estimatedPeakVramGb =
    pack.pipelineId === 'wan22_s2v_48gb' ? 34.8 : MAX_48GB_VACE_PEAK_VRAM_GB;

  return {
    schemaVersion: SHOT_PACK_V3_SCHEMA,
    pipelineId: pack.pipelineId,
    beatNumber: pack.beatNumber,
    sceneTitle: pack.sceneTitle,
    totalFrames,
    requestedFrameCount: planRequestedFrameCount,
    renderedFrameCount: planRenderedFrameCount,
    paddedFrames: planPaddedFrames,
    trimRequired: planTrimRequired,
    trimRange: planTrimRange,
    fps: SHOT_PACK_FPS,
    maxSegmentFrames: MAX_48GB_VACE_SEGMENT_FRAMES,
    overlapFrames,
    minVramFloorMiB: MIN_48GB_VRAM_FLOOR_MIB,
    estimatedPeakVramGb,
    allowHighVramFlag: false,
    vramProfile: 'northbarn-48gb-smart-swap',
    controlVideoName,
    segments,
  };
}

export interface AutoStyleSwitchOptions {
  engineId: ZeroApiStyleEngineId;
  styleTitle: string;
  styleLockPrompt: string;
  negativeLockPrompt?: string;
  subjectDescription?: string;
  sourceImageName?: string;
  referenceImageNames?: string[];
  seed?: number;
  slug?: string;
}

/**
 * Zero-API ComfyUI Automatic Style Switch compiler:
 * Restyles any 3D stage snapshot or character turnaround sheet into the active Art Style Pack
 * locally on a 48 GB ComfyUI worker (Qwen-Image-Edit 2511 20B or FLUX.1 Kontext Dev) with zero paid API calls.
 */
export function buildAutoStyleSwitchWorkflow(
  options: AutoStyleSwitchOptions
): CompiledComfyWorkflowBundle {
  const subjectClause = options.subjectDescription?.trim()
    ? `Preserve exact character anatomy, pose, camera framing, and silhouette of ${options.subjectDescription.trim()}. `
    : 'Preserve exact 3D stage camera framing, character silhouette, and spatial blocking. ';

  const instructionPrompt = `${subjectClause}Restyle lighting, surface materials, foliage, and atmosphere into ${options.styleTitle}: ${options.styleLockPrompt.trim()}`;

  return build48GbComfyWorkflow({
    pipelineId: options.engineId,
    prompt: instructionPrompt,
    negativePrompt:
      options.negativeLockPrompt?.trim() ||
      'altered pose, deformed face, extra limbs, watermark, blurry textures, washed-out contrast',
    inputImageName: options.sourceImageName || 'loom3d_stage_capture.png',
    referenceImageNames: options.referenceImageNames,
    seed: options.seed,
    slug:
      options.slug ||
      `style_${options.styleTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
  });
}

export const POD_PINNED_REPOS = {
  comfyUi: {
    name: 'ComfyUI',
    url: 'https://github.com/comfyanonymous/ComfyUI.git',
    commit: 'f45d1ff5174be3a5afe6fa5e4921434438075069',
  },
  videoHelperSuite: {
    name: 'ComfyUI-VideoHelperSuite',
    url: 'https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite.git',
    commit: '775ae691ecbab6a6d09a2c186f95d130cf8a10d3',
  },
  kjNodes: {
    name: 'ComfyUI-KJNodes',
    url: 'https://github.com/kijai/ComfyUI-KJNodes.git',
    commit: '7e3db9e2f50d5ac05dfe1d317fdd8baaf10c6365',
  },
  seedVr2: {
    name: 'ComfyUI-SeedVR2_VideoUpscaler',
    url: 'https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler.git',
    commit: 'f7362118d67db1045f4374428a0f5c814c7d0b7a',
  },
} as const;

/**
 * Generates a ready-to-run 48 GB RunPod / Vast.ai startup script (A40, L40S, RTX 6000 Ada)
 * configured without --highvram so dual-14B Wan 2.2 VACE & SeedVR2 4K never OOM.
 * Fails closed unless CLOUD_GPU_AUTH_TOKEN or NORTHBARN_API_TOKEN is set, pins ComfyUI
 * and custom nodes to immutable 40-hex commit SHAs, binds ComfyUI strictly to 127.0.0.1:8189,
 * and fronts 0.0.0.0:8188 with a constant-time Bearer proxy.
 */
export function build48GbPodBootstrapScript(): string {
  return `#!/usr/bin/env bash
# North Barn Studio — 48 GB Creative Sweet Spot Worker (A40 / L40S / RTX 6000 Ada)
# Persistent Volume layout: /workspace/models & /workspace/cache
# Security: Fails closed without CLOUD_GPU_AUTH_TOKEN (or NORTHBARN_API_TOKEN),
# pins ComfyUI + custom nodes to immutable 40-hex commit SHAs,
# binds ComfyUI strictly to 127.0.0.1:8189, and fronts 0.0.0.0:8188 with Bearer auth.
set -euo pipefail

trim_ws() {
  local val="$1"
  val="\${val#"\${val%%[![:space:]]*}"}"
  val="\${val%"\${val##*[![:space:]]}"}"
  printf '%s' "\${val}"
}

COMFY_AUTH_TOKEN="$(trim_ws "\${CLOUD_GPU_AUTH_TOKEN:-}")"
if [ -z "\${COMFY_AUTH_TOKEN}" ]; then
  COMFY_AUTH_TOKEN="$(trim_ws "\${NORTHBARN_API_TOKEN:-}")"
fi

if [ -z "\${COMFY_AUTH_TOKEN}" ]; then
  echo "ERROR: CLOUD_GPU_AUTH_TOKEN or NORTHBARN_API_TOKEN must be set before launching ComfyUI." >&2
  echo "Set CLOUD_GPU_AUTH_TOKEN (or NORTHBARN_API_TOKEN) in your Pod Environment Variables and restart the pod." >&2
  exit 1
fi

echo "==> Checking GPU memory floor (>= 44,000 MiB required for 14B BF16 + 4K pipelines)..."
if ! command -v nvidia-smi >/dev/null 2>&1; then
  echo "ERROR: nvidia-smi not found; refusing to boot without >= 44,000 MiB GPU VRAM verification." >&2
  exit 1
fi

VRAM_MIB="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits 2>/dev/null | head -n 1 | tr -d '[:space:]' || true)"
GPU_NAME="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | head -n 1 || true)"

if [ -z "\${VRAM_MIB}" ] || [[ ! "\${VRAM_MIB}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: Unable to read numeric GPU VRAM from nvidia-smi (got: '\${VRAM_MIB}'). Refusing to boot without >= 44,000 MiB GPU verification." >&2
  exit 1
fi

echo "Detected GPU: \${GPU_NAME:-unknown} (\${VRAM_MIB} MiB)"
if [ "\${VRAM_MIB}" -lt 44000 ]; then
  echo "ERROR: Pod has only \${VRAM_MIB} MiB. Boot an A40 (48GB), L40S (48GB), or RTX 6000 Ada (48GB)." >&2
  exit 1
fi

export WORKSPACE_DIR="\${WORKSPACE_DIR:-/workspace}"
export HF_USER="\${HF_USER:-}"
export HF_HOME="\${WORKSPACE_DIR}/cache/huggingface"
export HF_HUB_ENABLE_HF_TRANSFER=1
export TORCHINDUCTOR_CACHE_DIR="\${WORKSPACE_DIR}/cache/torchinductor"
export TRITON_CACHE_DIR="\${WORKSPACE_DIR}/cache/triton"
mkdir -p "\${HF_HOME}" "\${TORCHINDUCTOR_CACHE_DIR}" "\${TRITON_CACHE_DIR}" "\${WORKSPACE_DIR}/models"

COMFYUI_REPO="${POD_PINNED_REPOS.comfyUi.url}"
COMFYUI_COMMIT="${POD_PINNED_REPOS.comfyUi.commit}"
VHS_REPO="${POD_PINNED_REPOS.videoHelperSuite.url}"
VHS_COMMIT="${POD_PINNED_REPOS.videoHelperSuite.commit}"
KJNODES_REPO="${POD_PINNED_REPOS.kjNodes.url}"
KJNODES_COMMIT="${POD_PINNED_REPOS.kjNodes.commit}"
SEEDVR2_REPO="${POD_PINNED_REPOS.seedVr2.url}"
SEEDVR2_COMMIT="${POD_PINNED_REPOS.seedVr2.commit}"

sync_pinned_repo() {
  local repo_url="$1"
  local target_dir="$2"
  local pinned_sha="$3"

  if [[ ! "\${pinned_sha}" =~ ^[0-9a-f]{40}$ ]]; then
    echo "ERROR: Invalid pinned commit SHA for \${target_dir}: \${pinned_sha}" >&2
    exit 1
  fi

  if [ ! -d "\${target_dir}" ]; then
    git clone "\${repo_url}" "\${target_dir}"
  else
    if ! git -C "\${target_dir}" cat-file -e "\${pinned_sha}^{commit}" 2>/dev/null; then
      git -C "\${target_dir}" fetch --tags origin "\${pinned_sha}" || git -C "\${target_dir}" fetch --tags origin
    fi
  fi

  git -C "\${target_dir}" checkout --detach "\${pinned_sha}"
  local actual_sha
  actual_sha="$(git -C "\${target_dir}" rev-parse HEAD)"
  if [ "\${actual_sha}" != "\${pinned_sha}" ]; then
    echo "ERROR: Commit verification failed for \${target_dir}: expected \${pinned_sha}, got \${actual_sha}" >&2
    exit 1
  fi
}

sync_pinned_repo "\${COMFYUI_REPO}" "\${WORKSPACE_DIR}/ComfyUI" "\${COMFYUI_COMMIT}"

mkdir -p "\${WORKSPACE_DIR}/ComfyUI/custom_nodes"
sync_pinned_repo "\${VHS_REPO}" "\${WORKSPACE_DIR}/ComfyUI/custom_nodes/ComfyUI-VideoHelperSuite" "\${VHS_COMMIT}"
sync_pinned_repo "\${KJNODES_REPO}" "\${WORKSPACE_DIR}/ComfyUI/custom_nodes/ComfyUI-KJNodes" "\${KJNODES_COMMIT}"
sync_pinned_repo "\${SEEDVR2_REPO}" "\${WORKSPACE_DIR}/ComfyUI/custom_nodes/ComfyUI-SeedVR2_VideoUpscaler" "\${SEEDVR2_COMMIT}"

SAGE_FLAG=""
if python3 -c "import sageattention" >/dev/null 2>&1; then
  SAGE_FLAG="--use-sage-attention"
fi

COMFY_PID=""
PROXY_PID=""
cleanup() {
  if [ -n "\${PROXY_PID}" ]; then
    kill "\${PROXY_PID}" 2>/dev/null || true
  fi
  if [ -n "\${COMFY_PID}" ]; then
    kill "\${COMFY_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# NOTE: --highvram is intentionally OMITTED on 48 GB cards so ComfyUI smart-swaps
# Wan 2.2 VACE High-Noise 14B (28 GB) -> Low-Noise 14B (28 GB) -> SeedVR2 7B cleanly in system RAM.
echo "==> Starting Headless ComfyUI (127.0.0.1:8189) in 48 GB Smart-Swap Mode..."
python3 "\${WORKSPACE_DIR}/ComfyUI/main.py" \\
  --listen 127.0.0.1 \\
  --port 8189 \\
  --disable-auto-launch \\
  --fast \\
  \${SAGE_FLAG} \\
  > "\${WORKSPACE_DIR}/comfyui.log" 2>&1 &
COMFY_PID=$!

export COMFY_PROXY_HOST="\${COMFY_PROXY_HOST:-0.0.0.0}"
export COMFY_PROXY_PORT="\${COMFY_PROXY_PORT:-8188}"
export COMFY_UPSTREAM_HOST="127.0.0.1"
export COMFY_UPSTREAM_PORT="8189"

HUB_DIR="\${NORTHBARN_HUB_DIR:-\${WORKSPACE_DIR}/northbarn-studio}"
USE_NODE_PROXY=0
if [ -f "\${HUB_DIR}/src/cloud-gpu/comfyAuthProxy.ts" ] && [ -f "\${HUB_DIR}/node_modules/tsx/dist/cli.mjs" ] && command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p "parseInt(process.versions.node.split('.')[0], 10)" 2>/dev/null || echo 0)"
  if [ "\${NODE_MAJOR}" -ge 22 ]; then
    USE_NODE_PROXY=1
  fi
fi

if [ "\${USE_NODE_PROXY}" -eq 1 ]; then
  echo "==> Launching ComfyUI Bearer-token reverse proxy (\${COMFY_PROXY_HOST}:\${COMFY_PROXY_PORT} -> 127.0.0.1:8189 via comfyAuthProxy.ts)..."
  node "\${HUB_DIR}/node_modules/tsx/dist/cli.mjs" "\${HUB_DIR}/src/cloud-gpu/comfyAuthProxy.ts" &
  PROXY_PID=$!
else
  echo "==> Launching ComfyUI Bearer-token reverse proxy (\${COMFY_PROXY_HOST}:\${COMFY_PROXY_PORT} -> 127.0.0.1:8189 via embedded Python proxy)..."
  python3 - <<'PYEOF' &
import hashlib
import hmac
import http.client
import http.server
import json
import os
import re
import select
import socket
import sys

def resolve_token():
    for key in ("CLOUD_GPU_AUTH_TOKEN", "NORTHBARN_API_TOKEN"):
        val = (os.environ.get(key) or "").strip()
        if val:
            return val, key
    sys.stderr.write(
        "ERROR: Refusing to start ComfyUI Bearer-token reverse proxy without CLOUD_GPU_AUTH_TOKEN or NORTHBARN_API_TOKEN.\\n"
    )
    sys.exit(1)

EXPECTED_TOKEN, TOKEN_SOURCE = resolve_token()
EXPECTED_DIGEST = hashlib.sha256(EXPECTED_TOKEN.encode("utf-8")).digest()
LISTEN_HOST = (os.environ.get("COMFY_PROXY_HOST") or "0.0.0.0").strip() or "0.0.0.0"
LISTEN_PORT = int((os.environ.get("COMFY_PROXY_PORT") or "8188").strip() or "8188")
UPSTREAM_HOST = "127.0.0.1"
UPSTREAM_PORT = 8189

BEARER_RE = re.compile(r"^\\s*Bearer\\s+(.+?)\\s*$", re.IGNORECASE)
HOP_BY_HOP = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
}

def is_authorized(auth_header):
    if not auth_header:
        return False
    m = BEARER_RE.match(auth_header)
    if not m or not m.group(1):
        return False
    provided_digest = hashlib.sha256(m.group(1).encode("utf-8")).digest()
    return hmac.compare_digest(provided_digest, EXPECTED_DIGEST)

class ComfyBearerProxyHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        return

    def _drain_request_body(self):
        cl = self.headers.get("Content-Length")
        if cl and cl.isdigit():
            remaining = int(cl)
            while remaining > 0:
                chunk = self.rfile.read(min(remaining, 65536))
                if not chunk:
                    break
                remaining -= len(chunk)

    def _send_json_error(self, status, payload, extra_headers=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        self.close_connection = True

    def _read_chunked_body(self):
        chunks = []
        while True:
            line = self.rfile.readline()
            if not line:
                break
            size_hex = line.split(b";", 1)[0].strip()
            size = int(size_hex, 16)
            if size == 0:
                while True:
                    trailer = self.rfile.readline()
                    if not trailer or trailer in (b"\\r\\n", b"\\n"):
                        break
                break
            data = self.rfile.read(size)
            chunks.append(data)
            self.rfile.read(2)
        return b"".join(chunks)

    def _handle_websocket_upgrade(self):
        upstream = None
        try:
            upstream = socket.create_connection((UPSTREAM_HOST, UPSTREAM_PORT), timeout=15)
            upstream.settimeout(None)
            lines = [f"{self.command} {self.path} HTTP/1.1"]
            for k, v in self.headers.items():
                lk = k.lower()
                if lk in ("authorization", "host"):
                    continue
                lines.append(f"{k}: {v}")
            lines.append(f"Host: {UPSTREAM_HOST}:{UPSTREAM_PORT}")
            raw_req = ("\\r\\n".join(lines) + "\\r\\n\\r\\n").encode("latin-1")
            upstream.sendall(raw_req)

            client_sock = self.connection
            sockets = [client_sock, upstream]
            while True:
                readable, _, exceptional = select.select(sockets, [], sockets, 60)
                if exceptional or not readable:
                    if exceptional:
                        break
                    continue
                for sock in readable:
                    data = sock.recv(65536)
                    if not data:
                        return
                    target = upstream if sock is client_sock else client_sock
                    target.sendall(data)
        except OSError:
            self._send_json_error(
                502, {"error": "Upstream ComfyUI service is unavailable."}
            )
        finally:
            self.close_connection = True
            if upstream is not None:
                try:
                    upstream.close()
                except OSError:
                    pass

    def _proxy_request(self):
        if not is_authorized(self.headers.get("Authorization")):
            self._drain_request_body()
            self._send_json_error(
                401,
                {
                    "error": "Authentication required. Provide a valid Authorization: Bearer token."
                },
                {
                    "WWW-Authenticate": 'Bearer realm="NorthBarn ComfyUI Proxy"',
                    "Cache-Control": "no-store",
                },
            )
            return

        if (self.headers.get("Upgrade") or "").strip().lower() == "websocket":
            self._handle_websocket_upgrade()
            return

        forward_headers = {}
        for k, v in self.headers.items():
            lk = k.lower()
            if lk in HOP_BY_HOP or lk in ("authorization", "host"):
                continue
            forward_headers[k] = v
        forward_headers["Host"] = f"{UPSTREAM_HOST}:{UPSTREAM_PORT}"
        forward_headers["Connection"] = "close"

        te = (self.headers.get("Transfer-Encoding") or "").lower()
        body = None
        if "chunked" in te:
            body = self._read_chunked_body()
            forward_headers["Content-Length"] = str(len(body))
        elif self.headers.get("Content-Length"):
            cl = int(self.headers["Content-Length"])
            body = self.rfile.read(cl) if cl > 0 else b""

        conn = http.client.HTTPConnection(UPSTREAM_HOST, UPSTREAM_PORT, timeout=600)
        try:
            conn.request(self.command, self.path, body=body, headers=forward_headers)
            resp = conn.getresponse()
            self.send_response(resp.status, resp.reason)
            has_content_length = False
            for k, v in resp.getheaders():
                lk = k.lower()
                if lk in HOP_BY_HOP:
                    continue
                if lk == "content-length":
                    has_content_length = True
                self.send_header(k, v)
            self.send_header("Connection", "close")
            self.end_headers()
            if self.command != "HEAD":
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
            self.close_connection = True
        except (OSError, http.client.HTTPException):
            self._send_json_error(
                502, {"error": "Upstream ComfyUI service is unavailable."}
            )
        finally:
            conn.close()

    def do_GET(self): self._proxy_request()
    def do_POST(self): self._proxy_request()
    def do_PUT(self): self._proxy_request()
    def do_DELETE(self): self._proxy_request()
    def do_PATCH(self): self._proxy_request()
    def do_HEAD(self): self._proxy_request()
    def do_OPTIONS(self): self._proxy_request()

class ThreadingProxyServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

server = ThreadingProxyServer((LISTEN_HOST, LISTEN_PORT), ComfyBearerProxyHandler)
sys.stdout.write(
    f"ComfyUI Bearer-token proxy listening on http://{LISTEN_HOST}:{LISTEN_PORT} -> http://{UPSTREAM_HOST}:{UPSTREAM_PORT} (token source: {TOKEN_SOURCE})\\n"
)
sys.stdout.flush()
try:
    server.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    server.server_close()
PYEOF
  PROXY_PID=$!
fi

wait "\${PROXY_PID}"
`;
}
