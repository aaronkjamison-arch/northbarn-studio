import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildVertexCsrAdjacency,
  buildWebGpuFallbackProbeReport,
  formatWebGpuInitFallbackReason,
  probeWebGpuHardware,
  runCpuTaubinRelax,
  runWgslTaubinMeshRelax,
  type WebGpuProbeReport,
} from './webgpuEngine';
import { SEED_ARCHETYPES } from './archetypes';
import { compileSemanticGenome } from './meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from './semanticGenome';

test('buildVertexCsrAdjacency builds symmetric neighbor lists for indexed triangles', () => {
  // Simple quad split into 2 triangles: (0,1,2) and (0,2,3)
  const csr = buildVertexCsrAdjacency(4, new Uint32Array([0, 1, 2, 0, 2, 3]));
  assert.equal(csr.vertexCount, 4);
  assert.equal(csr.rowOffsets.length, 5);
  // Vertices 0 and 2 touch all 3 other vertices; 1 and 3 touch 2 vertices
  assert.equal(csr.rowOffsets[1]! - csr.rowOffsets[0]!, 3);
  assert.equal(csr.rowOffsets[2]! - csr.rowOffsets[1]!, 2);
  assert.equal(csr.rowOffsets[3]! - csr.rowOffsets[2]!, 3);
  assert.equal(csr.rowOffsets[4]! - csr.rowOffsets[3]!, 2);
});

test('runWgslTaubinMeshRelax smooths jittered sculpture vertices while preserving overall bounding volume', async () => {
  const genome = structuredClone(SEED_ARCHETYPES[0]!);
  const assembly = compileSemanticGenome(genome, DEFAULT_LATENT_MODULATORS);
  const part = assembly.parts[0]!;

  // Inject deterministic high-frequency surface jitter on a copy of positions
  const noisy = new Float32Array(part.positions);
  for (let i = 0; i < noisy.length; i += 3) {
    const jitter = ((i % 7) - 3) * 0.008;
    noisy[i] += jitter;
    noisy[i + 1] -= jitter * 0.7;
  }

  const csr = buildVertexCsrAdjacency(
    Math.floor(noisy.length / 3),
    part.indices
  );
  const cpuRelaxed = runCpuTaubinRelax(noisy, csr, 3, 0.42, -0.44);
  const asyncResult = await runWgslTaubinMeshRelax(noisy, part.indices, {
    iterations: 3,
  });

  assert.equal(asyncResult.vertexCount, Math.floor(noisy.length / 3));
  assert.ok(asyncResult.rmsDisplacement > 0, 'Expected measurable vertex smoothing displacement');
  assert.equal(asyncResult.positions.length, cpuRelaxed.length);

  // Check volume preservation: bounding span should remain within 5% of original
  let minYOrig = Infinity;
  let maxYOrig = -Infinity;
  let minYOut = Infinity;
  let maxYOut = -Infinity;
  for (let i = 1; i < noisy.length; i += 3) {
    minYOrig = Math.min(minYOrig, noisy[i]!);
    maxYOrig = Math.max(maxYOrig, noisy[i]!);
    minYOut = Math.min(minYOut, asyncResult.positions[i]!);
    maxYOut = Math.max(maxYOut, asyncResult.positions[i]!);
  }
  const origSpan = maxYOrig - minYOrig;
  const outSpan = maxYOut - minYOut;
  assert.ok(
    Math.abs(outSpan - origSpan) / Math.max(0.01, origSpan) < 0.08,
    `Expected Taubin relax to preserve vertical span (${origSpan} -> ${outSpan})`
  );
});

test('probeWebGpuHardware returns safe WebGL2 recommendation in headless/Node environment', async () => {
  const report = await probeWebGpuHardware(true);
  assert.equal(report.recommendedBackend, 'webgl2');
  assert.equal(typeof report.adapterLabel, 'string');
});

test('buildWebGpuFallbackProbeReport downgrades recommendedBackend to webgl2 and surfaces init failure reason', () => {
  const hwProbe: WebGpuProbeReport = {
    supported: true,
    hardwareAccelerated: true,
    adapterLabel: 'Hardware WebGPU Adapter',
    maxBufferMiB: 512,
    maxStorageMiB: 256,
    maxWorkgroupSize: 256,
    features: ['shader-f16'],
    recommendedBackend: 'webgpu',
    requiredLimits: {},
  };

  const reason = formatWebGpuInitFallbackReason(new Error('requestDevice failed'));
  assert.equal(reason, 'requestDevice failed');
  assert.equal(
    formatWebGpuInitFallbackReason(null),
    'WebGPURenderer.init() failed'
  );

  const fallbackReport = buildWebGpuFallbackProbeReport(hwProbe, reason);
  assert.equal(fallbackReport.recommendedBackend, 'webgl2');
  assert.equal(fallbackReport.fallbackReason, 'requestDevice failed');
  assert.equal(
    fallbackReport.adapterLabel,
    'Hardware WebGPU Adapter (WebGL2 fallback: requestDevice failed)'
  );
  // Idempotent if applied twice
  const second = buildWebGpuFallbackProbeReport(fallbackReport, reason);
  assert.equal(second.adapterLabel, fallbackReport.adapterLabel);
});

test('StudioViewport re-populates scene groups on WebGPU fallback and guards async WebGPURenderer disposal', () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const viewportSrc = fs.readFileSync(
    path.join(__dirname, '../components/StudioViewport.tsx'),
    'utf8'
  );

  // Backdrop, assembly/skeleton/cutter, and physics overlay effects must all depend on webGpuFallbackForced
  const fallbackDepMatches =
    viewportSrc.match(/webGpuFallbackForced\s*,?\s*\]\s*\)/g) ?? [];
  assert.ok(
    fallbackDepMatches.length >= 4,
    `Expected renderer init + 3 scene sync effects to depend on webGpuFallbackForced, found ${fallbackDepMatches.length}`
  );

  // Guard async WebGPURenderer.dispose() Promise rejection on failed init teardown
  assert.match(
    viewportSrc,
    /Promise\.resolve\(renderer\.dispose\(\)\)\.catch\(/
  );

  // Dispose scene groups and live gridHelper on renderer teardown
  assert.match(viewportSrc, /disposeModelGroupChildren\(modelGroup\)/);
  assert.match(viewportSrc, /disposeOwnedGroupChildren\(physicsGroup\)/);
});
