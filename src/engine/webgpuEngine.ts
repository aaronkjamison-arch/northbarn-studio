import * as THREE from 'three';
import * as THREE_WEBGPU from 'three/webgpu';
import {
  Fn,
  If,
  clamp,
  float,
  hash,
  instancedArray,
  instanceIndex,
  mix,
  uniform,
  vec3,
} from 'three/tsl';

export type RendererBackendPreference = 'auto' | 'webgpu' | 'webgl2';
export type ActiveRendererBackend = 'webgpu' | 'webgl2';

export interface WebGpuProbeReport {
  supported: boolean;
  hardwareAccelerated: boolean;
  adapterLabel: string;
  maxBufferMiB: number;
  maxStorageMiB: number;
  maxWorkgroupSize: number;
  features: string[];
  recommendedBackend: ActiveRendererBackend;
  requiredLimits: Record<string, number>;
  fallbackReason?: string;
}

export function formatWebGpuInitFallbackReason(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return err.trim();
  }
  return 'WebGPURenderer.init() failed';
}

export function buildWebGpuFallbackProbeReport(
  probe: WebGpuProbeReport,
  reason: string
): WebGpuProbeReport {
  const cleanReason =
    reason.trim().length > 0 ? reason.trim() : 'WebGPURenderer.init() failed';
  return {
    ...probe,
    recommendedBackend: 'webgl2',
    fallbackReason: cleanReason,
    adapterLabel: probe.adapterLabel.includes('WebGL2 fallback')
      ? probe.adapterLabel
      : `${probe.adapterLabel} (WebGL2 fallback: ${cleanReason})`,
  };
}

export interface WgslRelaxResult {
  positions: Float32Array;
  executedOn: 'webgpu-wgsl' | 'cpu-fallback';
  elapsedMs: number;
  vertexCount: number;
  rmsDisplacement: number;
  fallbackReason?: string;
}

export interface CsrAdjacency {
  vertexCount: number;
  rowOffsets: Uint32Array;
  neighbors: Uint32Array;
}

interface MinimalGpuAdapterInfo {
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
  isFallbackAdapter?: boolean;
}

interface MinimalGpuDeviceLostInfo {
  reason?: string;
  message?: string;
}

interface MinimalGpuBuffer {
  destroy(): void;
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
}

interface MinimalGpuDevice {
  lost: Promise<MinimalGpuDeviceLostInfo>;
  destroy(): void;
  createBuffer(desc: {
    size: number;
    usage: number;
    mappedAtCreation?: boolean;
  }): MinimalGpuBuffer;
  createShaderModule(desc: { code: string }): unknown;
  createComputePipeline(desc: {
    layout: 'auto';
    compute: { module: unknown; entryPoint: string };
  }): {
    getBindGroupLayout(index: number): unknown;
  };
  createBindGroup(desc: {
    layout: unknown;
    entries: Array<{
      binding: number;
      resource: { buffer: MinimalGpuBuffer };
    }>;
  }): unknown;
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(pipeline: unknown): void;
      setBindGroup(index: number, group: unknown): void;
      dispatchWorkgroups(x: number): void;
      end(): void;
    };
    copyBufferToBuffer(
      src: MinimalGpuBuffer,
      srcOffset: number,
      dst: MinimalGpuBuffer,
      dstOffset: number,
      size: number
    ): void;
    finish(): unknown;
  };
  queue: {
    writeBuffer(
      buffer: MinimalGpuBuffer,
      bufferOffset: number,
      data: ArrayBufferView
    ): void;
    submit(commands: unknown[]): void;
  };
}

interface MinimalGpuAdapter {
  info?: MinimalGpuAdapterInfo;
  isFallbackAdapter?: boolean;
  features: Set<string>;
  limits: Record<string, number>;
  requestDevice(desc?: {
    requiredLimits?: Record<string, number>;
  }): Promise<MinimalGpuDevice>;
}

interface NavigatorWithGpu {
  gpu?: {
    requestAdapter(options?: {
      powerPreference?: 'high-performance' | 'low-power';
    }): Promise<MinimalGpuAdapter | null>;
  };
}

const GPU_BUFFER_USAGE = {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
} as const;

const GPU_MAP_MODE_READ = 0x0001;

const SOFTWARE_ADAPTER_REGEX =
  /SwiftShader|llvmpipe|softpipe|Software|Basic Render|lavapipe|WARP/i;

/**
 * Probes browser WebGPU support, checks hardware vs software/fallback adapter,
 * negotiates safe device limits (per WebGPU spec: only request limits supported
 * by the adapter), and lists optional GPU features.
 */
export async function probeWebGpuHardware(
  isSoftwareWebGl = false
): Promise<WebGpuProbeReport> {
  if (typeof navigator === 'undefined') {
    return {
      supported: false,
      hardwareAccelerated: false,
      adapterLabel: 'Node / Headless Runtime',
      maxBufferMiB: 0,
      maxStorageMiB: 0,
      maxWorkgroupSize: 0,
      features: [],
      recommendedBackend: 'webgl2',
      requiredLimits: {},
    };
  }

  const nav = navigator as unknown as NavigatorWithGpu;
  if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') {
    return {
      supported: false,
      hardwareAccelerated: false,
      adapterLabel: 'WebGPU API unavailable (WebGL2 active)',
      maxBufferMiB: 0,
      maxStorageMiB: 0,
      maxWorkgroupSize: 0,
      features: [],
      recommendedBackend: 'webgl2',
      requiredLimits: {},
    };
  }

  try {
    const adapter = await nav.gpu.requestAdapter({
      powerPreference: 'high-performance',
    });
    if (!adapter) {
      return {
        supported: false,
        hardwareAccelerated: false,
        adapterLabel: 'No WebGPU adapter returned (WebGL2 active)',
        maxBufferMiB: 0,
        maxStorageMiB: 0,
        maxWorkgroupSize: 0,
        features: [],
        recommendedBackend: 'webgl2',
        requiredLimits: {},
      };
    }

    const info = adapter.info ?? {};
    const rawDesc = [info.description, info.device, info.vendor, info.architecture]
      .filter((s) => Boolean(s && String(s).trim()))
      .join(' · ');
    const isFallback =
      Boolean(adapter.isFallbackAdapter) ||
      Boolean(info.isFallbackAdapter) ||
      isSoftwareWebGl ||
      SOFTWARE_ADAPTER_REGEX.test(rawDesc);

    const maxBufBytes = Number(adapter.limits?.maxBufferSize ?? 268435456);
    const maxStorageBytes = Number(
      adapter.limits?.maxStorageBufferBindingSize ?? 134217728
    );
    const maxWg = Number(
      adapter.limits?.maxComputeInvocationsPerWorkgroup ?? 256
    );

    // Safe pattern: check adapter limits before requesting higher limits
    const requiredLimits: Record<string, number> = {};
    const desiredBuffer = 512 * 1024 * 1024; // 512 MiB
    const desiredStorage = 256 * 1024 * 1024; // 256 MiB
    if (maxBufBytes >= desiredBuffer) {
      requiredLimits.maxBufferSize = desiredBuffer;
    }
    if (maxStorageBytes >= desiredStorage) {
      requiredLimits.maxStorageBufferBindingSize = desiredStorage;
    }

    const notableFeatures = [
      'shader-f16',
      'float32-filterable',
      'subgroups',
      'timestamp-query',
      'texture-compression-bc',
      'dual-source-blending',
    ].filter((feat) => adapter.features?.has?.(feat));

    const hardwareAccelerated = !isFallback;
    return {
      supported: true,
      hardwareAccelerated,
      adapterLabel:
        rawDesc ||
        (hardwareAccelerated
          ? 'Hardware WebGPU Adapter'
          : 'Software WebGPU Fallback Adapter'),
      maxBufferMiB: Math.round(maxBufBytes / (1024 * 1024)),
      maxStorageMiB: Math.round(maxStorageBytes / (1024 * 1024)),
      maxWorkgroupSize: maxWg,
      features: notableFeatures,
      recommendedBackend: hardwareAccelerated ? 'webgpu' : 'webgl2',
      requiredLimits,
    };
  } catch (err) {
    const fallbackReason = formatWebGpuInitFallbackReason(err);
    return {
      supported: false,
      hardwareAccelerated: false,
      adapterLabel: 'WebGPU adapter probe blocked (WebGL2 active)',
      maxBufferMiB: 0,
      maxStorageMiB: 0,
      maxWorkgroupSize: 0,
      features: [],
      recommendedBackend: 'webgl2',
      requiredLimits: {},
      fallbackReason,
    };
  }
}

/**
 * Builds a deterministic CSR (Compressed Sparse Row) vertex neighbor graph
 * from an indexed triangle mesh for WGSL GPU compute & CPU Taubin smoothing.
 */
export function buildVertexCsrAdjacency(
  vertexCount: number,
  indices: ArrayLike<number>
): CsrAdjacency {
  const adjSets: Array<Set<number>> = Array.from(
    { length: vertexCount },
    () => new Set<number>()
  );

  const triCount = Math.floor(indices.length / 3);
  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3]!;
    const b = indices[t * 3 + 1]!;
    const c = indices[t * 3 + 2]!;
    if (
      a >= 0 &&
      b >= 0 &&
      c >= 0 &&
      a < vertexCount &&
      b < vertexCount &&
      c < vertexCount
    ) {
      if (a !== b) {
        adjSets[a]!.add(b);
        adjSets[b]!.add(a);
      }
      if (b !== c) {
        adjSets[b]!.add(c);
        adjSets[c]!.add(b);
      }
      if (c !== a) {
        adjSets[c]!.add(a);
        adjSets[a]!.add(c);
      }
    }
  }

  const rowOffsets = new Uint32Array(vertexCount + 1);
  let totalEdges = 0;
  for (let v = 0; v < vertexCount; v++) {
    rowOffsets[v] = totalEdges;
    totalEdges += adjSets[v]!.size;
  }
  rowOffsets[vertexCount] = totalEdges;

  const neighbors = new Uint32Array(Math.max(1, totalEdges));
  let cursor = 0;
  for (let v = 0; v < vertexCount; v++) {
    for (const nb of adjSets[v]!) {
      neighbors[cursor++] = nb;
    }
  }

  return { vertexCount, rowOffsets, neighbors };
}

/**
 * Pure CPU Taubin volume-preserving Laplacian step (lambda > 0 smooths,
 * mu < 0 inflates slightly so organic meshes never shrink into thin sticks).
 */
export function runCpuTaubinRelax(
  positions: Float32Array,
  csr: CsrAdjacency,
  iterations = 2,
  lambda = 0.42,
  mu = -0.44
): Float32Array {
  const vCount = csr.vertexCount;
  let src = new Float32Array(positions);
  let dst = new Float32Array(positions.length);

  const applyFactor = (factor: number) => {
    for (let v = 0; v < vCount; v++) {
      const start = csr.rowOffsets[v]!;
      const end = csr.rowOffsets[v + 1]!;
      const degree = end - start;
      const base = v * 3;
      if (degree === 0) {
        dst[base] = src[base]!;
        dst[base + 1] = src[base + 1]!;
        dst[base + 2] = src[base + 2]!;
        continue;
      }
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let e = start; e < end; e++) {
        const nb = csr.neighbors[e]! * 3;
        sx += src[nb]!;
        sy += src[nb + 1]!;
        sz += src[nb + 2]!;
      }
      const inv = 1 / degree;
      const px = src[base]!;
      const py = src[base + 1]!;
      const pz = src[base + 2]!;
      dst[base] = px + factor * (sx * inv - px);
      dst[base + 1] = py + factor * (sy * inv - py);
      dst[base + 2] = pz + factor * (sz * inv - pz);
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  };

  const safeIters = Math.max(1, Math.min(12, Math.round(iterations)));
  for (let i = 0; i < safeIters; i++) {
    applyFactor(lambda);
    applyFactor(mu);
  }
  return src;
}

const WGSL_TAUBIN_RELAX_SHADER = /* wgsl */ `
struct RelaxParams {
  vertexCount : u32,
  factor : f32,
  pad0 : u32,
  pad1 : u32,
};

@group(0) @binding(0) var<uniform> params : RelaxParams;
@group(0) @binding(1) var<storage, read> posIn : array<f32>;
@group(0) @binding(2) var<storage, read_write> posOut : array<f32>;
@group(0) @binding(3) var<storage, read> rowOffsets : array<u32>;
@group(0) @binding(4) var<storage, read> neighbors : array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
  let v = gid.x;
  if (v >= params.vertexCount) {
    return;
  }
  let base = v * 3u;
  let px = posIn[base];
  let py = posIn[base + 1u];
  let pz = posIn[base + 2u];

  let start = rowOffsets[v];
  let end = rowOffsets[v + 1u];
  let degree = end - start;
  if (degree == 0u) {
    posOut[base] = px;
    posOut[base + 1u] = py;
    posOut[base + 2u] = pz;
    return;
  }

  var sx : f32 = 0.0;
  var sy : f32 = 0.0;
  var sz : f32 = 0.0;
  for (var e : u32 = start; e < end; e = e + 1u) {
    let nb = neighbors[e] * 3u;
    sx = sx + posIn[nb];
    sy = sy + posIn[nb + 1u];
    sz = sz + posIn[nb + 2u];
  }

  let inv = 1.0 / f32(degree);
  posOut[base] = px + params.factor * (sx * inv - px);
  posOut[base + 1u] = py + params.factor * (sy * inv - py);
  posOut[base + 2u] = pz + params.factor * (sz * inv - pz);
}
`;

function computeRmsDisplacement(a: Float32Array, b: Float32Array): number {
  const vCount = Math.floor(Math.min(a.length, b.length) / 3);
  if (vCount === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < vCount * 3; i += 3) {
    const dx = b[i]! - a[i]!;
    const dy = b[i + 1]! - a[i + 1]!;
    const dz = b[i + 2]! - a[i + 2]!;
    sumSq += dx * dx + dy * dy + dz * dz;
  }
  return Math.sqrt(sumSq / vCount);
}

/**
 * Executes volume-preserving Taubin mesh relaxation on WebGPU via a native WGSL
 * `@compute @workgroup_size(64)` compute shader, falling back cleanly to the
 * identical CSR CPU solver when WebGPU is unavailable or running on SwiftShader.
 */
export async function runWgslTaubinMeshRelax(
  positions: Float32Array,
  indices: ArrayLike<number>,
  options: {
    iterations?: number;
    lambda?: number;
    mu?: number;
    preferCpuFallback?: boolean;
  } = {}
): Promise<WgslRelaxResult> {
  const t0 = performance.now();
  const vertexCount = Math.floor(positions.length / 3);
  const iterations = Math.max(1, Math.min(10, options.iterations ?? 2));
  const lambda = options.lambda ?? 0.42;
  const mu = options.mu ?? -0.44;

  if (vertexCount === 0 || indices.length < 3) {
    return {
      positions: new Float32Array(positions),
      executedOn: 'cpu-fallback',
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      vertexCount,
      rmsDisplacement: 0,
    };
  }

  const csr = buildVertexCsrAdjacency(vertexCount, indices);
  let fallbackReason: string | undefined;

  if (!options.preferCpuFallback && typeof navigator !== 'undefined') {
    const nav = navigator as unknown as NavigatorWithGpu;
    if (nav.gpu && typeof nav.gpu.requestAdapter === 'function') {
      let device: MinimalGpuDevice | null = null;
      try {
        // Always request a fresh adapter right before requestDevice()
        const adapter = await nav.gpu.requestAdapter({
          powerPreference: 'high-performance',
        });
        if (adapter && !adapter.isFallbackAdapter && !adapter.info?.isFallbackAdapter) {
          const byteLength = positions.byteLength;
          const requiredLimits: Record<string, number> = {};
          if (
            adapter.limits.maxStorageBufferBindingSize >= byteLength &&
            byteLength > 128 * 1024 * 1024
          ) {
            requiredLimits.maxStorageBufferBindingSize = byteLength;
          }
          device = await adapter.requestDevice({ requiredLimits });

          let unexpectedLoss = false;
          let deviceLostMessage = '';
          device.lost.then((info) => {
            if (info.reason === 'unknown') {
              unexpectedLoss = true;
              deviceLostMessage =
                typeof info.message === 'string' ? info.message.trim() : '';
            }
          });

          const posBufA = device.createBuffer({
            size: Math.max(16, positions.byteLength),
            usage:
              GPU_BUFFER_USAGE.STORAGE |
              GPU_BUFFER_USAGE.COPY_DST |
              GPU_BUFFER_USAGE.COPY_SRC,
          });
          const posBufB = device.createBuffer({
            size: Math.max(16, positions.byteLength),
            usage:
              GPU_BUFFER_USAGE.STORAGE |
              GPU_BUFFER_USAGE.COPY_DST |
              GPU_BUFFER_USAGE.COPY_SRC,
          });
          const rowBuf = device.createBuffer({
            size: Math.max(16, csr.rowOffsets.byteLength),
            usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
          });
          const nbBuf = device.createBuffer({
            size: Math.max(16, csr.neighbors.byteLength),
            usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
          });
          const paramLambdaBuf = device.createBuffer({
            size: 16,
            usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
          });
          const paramMuBuf = device.createBuffer({
            size: 16,
            usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
          });
          const readbackBuf = device.createBuffer({
            size: Math.max(16, positions.byteLength),
            usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
          });

          device.queue.writeBuffer(posBufA, 0, positions);
          device.queue.writeBuffer(rowBuf, 0, csr.rowOffsets);
          device.queue.writeBuffer(nbBuf, 0, csr.neighbors);

          const buildParamBytes = (factor: number): ArrayBuffer => {
            const buf = new ArrayBuffer(16);
            new Uint32Array(buf, 0, 1)[0] = vertexCount;
            new Float32Array(buf, 4, 1)[0] = factor;
            return buf;
          };
          device.queue.writeBuffer(
            paramLambdaBuf,
            0,
            new Uint8Array(buildParamBytes(lambda))
          );
          device.queue.writeBuffer(
            paramMuBuf,
            0,
            new Uint8Array(buildParamBytes(mu))
          );

          const shaderModule = device.createShaderModule({
            code: WGSL_TAUBIN_RELAX_SHADER,
          });
          const pipeline = device.createComputePipeline({
            layout: 'auto',
            compute: { module: shaderModule, entryPoint: 'main' },
          });
          const bgl = pipeline.getBindGroupLayout(0);

          const bgForward = device.createBindGroup({
            layout: bgl,
            entries: [
              { binding: 0, resource: { buffer: paramLambdaBuf } },
              { binding: 1, resource: { buffer: posBufA } },
              { binding: 2, resource: { buffer: posBufB } },
              { binding: 3, resource: { buffer: rowBuf } },
              { binding: 4, resource: { buffer: nbBuf } },
            ],
          });
          const bgBackward = device.createBindGroup({
            layout: bgl,
            entries: [
              { binding: 0, resource: { buffer: paramMuBuf } },
              { binding: 1, resource: { buffer: posBufB } },
              { binding: 2, resource: { buffer: posBufA } },
              { binding: 3, resource: { buffer: rowBuf } },
              { binding: 4, resource: { buffer: nbBuf } },
            ],
          });

          const workgroups = Math.max(1, Math.ceil(vertexCount / 64));
          const encoder = device.createCommandEncoder();
          const pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          for (let i = 0; i < iterations; i++) {
            pass.setBindGroup(0, bgForward);
            pass.dispatchWorkgroups(workgroups);
            pass.setBindGroup(0, bgBackward);
            pass.dispatchWorkgroups(workgroups);
          }
          pass.end();
          encoder.copyBufferToBuffer(
            posBufA,
            0,
            readbackBuf,
            0,
            positions.byteLength
          );
          device.queue.submit([encoder.finish()]);

          await readbackBuf.mapAsync(GPU_MAP_MODE_READ);
          const out = new Float32Array(
            readbackBuf.getMappedRange().slice(0, positions.byteLength)
          );
          readbackBuf.unmap();

          posBufA.destroy();
          posBufB.destroy();
          rowBuf.destroy();
          nbBuf.destroy();
          paramLambdaBuf.destroy();
          paramMuBuf.destroy();
          readbackBuf.destroy();
          device.destroy();
          device = null;

          if (!unexpectedLoss) {
            return {
              positions: out,
              executedOn: 'webgpu-wgsl',
              elapsedMs: Number((performance.now() - t0).toFixed(2)),
              vertexCount,
              rmsDisplacement: Number(
                computeRmsDisplacement(positions, out).toFixed(5)
              ),
            };
          }
          fallbackReason =
            deviceLostMessage || 'WebGPU device lost during WGSL Taubin relax';
        }
      } catch (err) {
        fallbackReason = formatWebGpuInitFallbackReason(err);
        try {
          device?.destroy();
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  const cpuOut = runCpuTaubinRelax(positions, csr, iterations, lambda, mu);
  return {
    positions: cpuOut,
    executedOn: 'cpu-fallback',
    elapsedMs: Number((performance.now() - t0).toFixed(2)),
    vertexCount,
    rmsDisplacement: Number(
      computeRmsDisplacement(positions, cpuOut).toFixed(5)
    ),
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

export interface TslFlowFieldHandle {
  points: THREE.Points;
  stepCompute: (renderer: THREE_WEBGPU.WebGPURenderer, dt: number) => void;
  dispose: () => void;
}

/**
 * Builds a Three.js TSL GPU Compute aerodynamic slipstream particle field
 * (`instancedArray` + `Fn(...).compute(count, [64])` + `PointsNodeMaterial`)
 * for WebGPURenderer viewports. Strictly uses TSL `.assign()` / `.addAssign()`
 * and `If()` buffer mutations (never JS variable reassignment).
 */
export function createTslAerodynamicFlowField(
  renderer: THREE_WEBGPU.WebGPURenderer,
  particleCount = 12288
): TslFlowFieldHandle {
  const count = Math.max(256, Math.min(65536, particleCount));
  const positions = instancedArray(count, 'vec3');
  const velocities = instancedArray(count, 'vec3');
  const dtUniform = uniform(0.016);
  const phaseUniform = uniform(0);

  const computeInit = Fn(() => {
    const pos = positions.element(instanceIndex);
    const vel = velocities.element(instanceIndex);

    const rx = hash(instanceIndex).mul(5.2).sub(2.6);
    const ry = hash(instanceIndex.add(17)).mul(2.4).add(0.06);
    const rz = hash(instanceIndex.add(43)).mul(6.4).sub(3.2);
    pos.assign(vec3(rx, ry, rz));

    const speed = hash(instanceIndex.add(91)).mul(1.3).add(0.85);
    vel.assign(vec3(float(0), float(0), speed));
  })().compute(count, [64]);

  const computeUpdate = Fn(() => {
    const pos = positions.element(instanceIndex);
    const vel = velocities.element(instanceIndex);

    // Aerodynamic vortex deflection around sculpted hero volume centered at (0, 0.85, 0)
    const center = vec3(0.0, 0.85, 0.0);
    const offset = pos.sub(center);
    const dist = offset.length().add(0.08);
    const swirl = vec3(
      offset.z.negate().mul(0.55),
      phaseUniform.add(pos.z.mul(1.8)).sin().mul(0.22),
      float(1.45)
    );
    const deflect = offset.normalize().div(dist.mul(dist).add(0.22)).mul(0.85);

    vel.assign(mix(vel, swirl.add(deflect), clamp(dtUniform.mul(3.5), 0.0, 1.0)));
    pos.addAssign(vel.mul(dtUniform));

    // Recycle particles exiting downstream (+Z > 3.4 or floor < 0.03)
    If(pos.z.greaterThan(3.4).or(pos.y.lessThan(0.02)), () => {
      const seed = float(instanceIndex).add(phaseUniform.mul(997.0));
      pos.x.assign(hash(seed).mul(4.8).sub(2.4));
      pos.y.assign(hash(seed.add(13.0)).mul(2.3).add(0.08));
      pos.z.assign(float(-3.3));
      vel.assign(vec3(0.0, 0.0, hash(seed.add(29.0)).mul(1.2).add(0.9)));
    });
  })().compute(count, [64]);

  renderer.compute(computeInit);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3)
  );

  const material = new THREE_WEBGPU.PointsNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  material.positionNode = positions.element(instanceIndex);
  material.sizeNode = float(2.8);
  const speedNorm = clamp(
    velocities.element(instanceIndex).length().sub(0.6).mul(0.55),
    0.0,
    1.0
  );
  material.colorNode = mix(
    vec3(0.18, 0.56, 0.98),
    vec3(0.56, 0.94, 1.0),
    speedNorm
  );
  material.opacityNode = float(0.62);

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.name = 'Loom3D_WebGPU_TSL_FlowField';

  let elapsed = 0;
  return {
    points,
    stepCompute: (activeRenderer, dt) => {
      const clampedDt = Math.min(0.05, Math.max(0.001, dt));
      elapsed += clampedDt;
      dtUniform.value = clampedDt;
      phaseUniform.value = elapsed;
      activeRenderer.compute(computeUpdate);
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
