import {
  buildCharacterForgeGlb,
  ELVEN_QUEEN_SAMPLE_SPEC,
} from '../src/engine/characterForge/characterForgeApi';
import { SEED_ARCHETYPES } from '../src/engine/archetypes';
import { compileSemanticGenome } from '../src/engine/meshCompiler';
import { DEFAULT_LATENT_MODULATORS } from '../src/engine/semanticGenome';
import { DEFAULT_TRAINED_POLICY } from '../src/physics-engine/aiTrainer';
import { GAME_TEMPLATES } from '../src/physics-engine/spgWire';
import {
  forkParallelFutures,
  TimelineRecorder,
} from '../src/physics-engine/timeTravelRuntime';

interface BenchmarkResult {
  name: string;
  metricLabel: string;
  measuredMs: number;
  targetMs: number;
  withinTarget: boolean;
  details: string;
  samplesMs?: number[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function formatMs(ms: number): string {
  return `${ms.toFixed(2)} ms`;
}

async function benchHeroCharacterForge(): Promise<BenchmarkResult> {
  const targetMs = 5000;
  const t0 = performance.now();
  const built = await buildCharacterForgeGlb({
    ...ELVEN_QUEEN_SAMPLE_SPEC,
    preferCpuBackend: true,
  });
  const elapsedMs = performance.now() - t0;

  const { report, glbBytes } = built;

  if (
    !report.gltfValidation.valid ||
    report.gltfValidation.numErrors !== 0 ||
    glbBytes.byteLength === 0
  ) {
    throw new Error(
      `Hero Character Forge benchmark failed glTF-Validator quality floor: valid=${report.gltfValidation.valid}, numErrors=${report.gltfValidation.numErrors}, byteLength=${glbBytes.byteLength}`
    );
  }

  if (report.effectiveGridResolution < 256) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: effectiveGridResolution (${report.effectiveGridResolution}) < 256`
    );
  }

  if (report.activeSparseBricks <= 0) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: activeSparseBricks (${report.activeSparseBricks}) <= 0`
    );
  }

  if (report.triangleCount < 40000 || report.triangleCount > 80000) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: triangleCount (${report.triangleCount}) outside [40000, 80000]`
    );
  }

  if (report.boneCount < 50) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: boneCount (${report.boneCount}) < 50`
    );
  }

  if (report.clipCount < 5) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: clipCount (${report.clipCount}) < 5`
    );
  }

  if (report.textureWidth < 2048 || report.textureHeight < 2048) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: texture dimensions (${report.textureWidth}x${report.textureHeight}) < 2048x2048`
    );
  }

  if (report.physicsMetrics.walkGownMaxDisplacementM <= 0.025) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: walkGownMaxDisplacementM (${report.physicsMetrics.walkGownMaxDisplacementM}) <= 0.025`
    );
  }

  if (report.physicsMetrics.walkBraidMaxSwingRad <= 0.06) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: walkBraidMaxSwingRad (${report.physicsMetrics.walkBraidMaxSwingRad}) <= 0.06`
    );
  }

  if (report.physicsMetrics.bodyCollisionsResolved <= 0) {
    throw new Error(
      `Hero Character Forge benchmark failed quality floor: bodyCollisionsResolved (${report.physicsMetrics.bodyCollisionsResolved}) <= 0`
    );
  }

  return {
    name: 'Hero Character Forge Build Time',
    metricLabel: 'build',
    measuredMs: elapsedMs,
    targetMs,
    withinTarget: elapsedMs <= targetMs,
    details: `${report.triangleCount.toLocaleString()} tris, ${report.effectiveGridResolution}^3 grid, ${report.boneCount} bones, ${report.clipCount} clips, ${(glbBytes.byteLength / (1024 * 1024)).toFixed(2)} MB GLB (0 glTF errors)`,
  };
}

function benchLoom3dSeedArchetypes(): BenchmarkResult {
  const targetMs = 80;
  const iterations = 5;
  const samplesMs: number[] = [];
  let totalTriangles = 0;

  for (let i = 0; i < iterations; i++) {
    let iterTriangles = 0;
    const t0 = performance.now();
    for (const arch of SEED_ARCHETYPES) {
      const compiled = compileSemanticGenome(
        arch,
        DEFAULT_LATENT_MODULATORS,
        'hybrid'
      );
      iterTriangles += compiled.totalTriangles;
    }
    const elapsedMs = performance.now() - t0;
    samplesMs.push(elapsedMs);
    totalTriangles = iterTriangles;
  }

  if (totalTriangles <= 0) {
    throw new Error('Loom 3D Seed Archetypes benchmark compiled 0 triangles');
  }

  const medianMs = median(samplesMs);
  return {
    name: 'Loom 3D Seed Archetypes Compile Time',
    metricLabel: `median of ${iterations}x`,
    measuredMs: medianMs,
    targetMs,
    withinTarget: medianMs <= targetMs,
    samplesMs,
    details: `${SEED_ARCHETYPES.length} archetypes (${totalTriangles.toLocaleString()} total tris/iter), runs: [${samplesMs.map((v) => v.toFixed(2)).join(', ')}] ms`,
  };
}

function benchGameStudioForkLatency(): BenchmarkResult {
  const targetMs = 35;
  const iterations = 5;
  const hockey = structuredClone(GAME_TEMPLATES[0]);
  const recorder = new TimelineRecorder();
  const snap = recorder.seedWithLiveBurst(
    hockey,
    DEFAULT_TRAINED_POLICY,
    'u14',
    2.5
  );
  const currentIndex = recorder.getMeta().currentIndex;

  const samplesMs: number[] = [];
  let branchCount = 0;
  let totalSimulatedTicks = 0;

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    const report = forkParallelFutures(
      snap,
      currentIndex,
      hockey,
      DEFAULT_TRAINED_POLICY,
      'u14',
      2.5
    );
    const elapsedMs = performance.now() - t0;
    samplesMs.push(elapsedMs);
    branchCount = report.branches.length;
    totalSimulatedTicks = report.totalSimulatedTicks;
  }

  if (branchCount !== 12) {
    throw new Error(
      `Game Studio 12-Future Fork benchmark expected 12 branches, got ${branchCount}`
    );
  }

  const medianMs = median(samplesMs);
  return {
    name: 'Game Studio 12-Future Fork Latency',
    metricLabel: `median of ${iterations}x`,
    measuredMs: medianMs,
    targetMs,
    withinTarget: medianMs <= targetMs,
    samplesMs,
    details: `${branchCount} branches (${totalSimulatedTicks.toLocaleString()} sim ticks/fork), runs: [${samplesMs.map((v) => v.toFixed(2)).join(', ')}] ms`,
  };
}

async function main(): Promise<void> {
  console.log('=== NorthBarn Studio — Optimize System Performance Benchmarks ===\n');

  const results: BenchmarkResult[] = [
    await benchHeroCharacterForge(),
    benchLoom3dSeedArchetypes(),
    benchGameStudioForkLatency(),
  ];

  for (const r of results) {
    const status = r.withinTarget ? 'PASS' : 'OVER TARGET';
    console.log(`[${status}] ${r.name}`);
    console.log(
      `  Measured (${r.metricLabel}): ${formatMs(r.measuredMs)}  |  Target: <= ${r.targetMs} ms`
    );
    console.log(`  Details: ${r.details}\n`);
  }

  const passCount = results.filter((r) => r.withinTarget).length;
  console.log(
    `Summary: ${passCount}/${results.length} benchmarks within target threshold.`
  );
}

await main();
