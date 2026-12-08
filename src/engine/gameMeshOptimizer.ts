import { compileSemanticGenome, type CompiledAssembly } from './meshCompiler';
import {
  DEFAULT_LATENT_MODULATORS,
  type LatentModulators,
  type SemanticGenome,
  type SemanticNode,
  type SemanticPart,
} from './semanticGenome';

export interface GameColliderCapsule {
  partId: string;
  role: SemanticPart['role'];
  start: [number, number, number];
  end: [number, number, number];
  radius: number;
}

export interface GameColliderRig {
  aabb: {
    center: [number, number, number];
    halfExtents: [number, number, number];
    size: [number, number, number];
  };
  rootCapsule: {
    center: [number, number, number];
    height: number;
    radius: number;
  };
  compoundCapsules: GameColliderCapsule[];
}

export interface GameLodTier {
  level: 'LOD0' | 'LOD1' | 'LOD2';
  label: string;
  screenHeightThreshold: number;
  genome: SemanticGenome;
  assembly: CompiledAssembly;
  triangleCount: number;
  vertexCount: number;
  drawCallBatches: number;
  reductionPct: number;
}

export interface GameReadyAssetPack {
  assetName: string;
  lods: [GameLodTier, GameLodTier, GameLodTier];
  colliders: GameColliderRig;
  engineBudgetStatus: 'HERO_READY' | 'MOBILE_READY' | 'HEAVY_CINEMA';
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function resampleNodes(nodes: SemanticNode[], maxNodes: number): SemanticNode[] {
  if (nodes.length <= maxNodes) {
    return nodes.map((n) => ({ ...n, pos: [...n.pos] as [number, number, number] }));
  }
  const count = Math.max(2, maxNodes);
  const out: SemanticNode[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const srcIdx = Math.min(nodes.length - 1, Math.round(t * (nodes.length - 1)));
    const src = nodes[srcIdx];
    out.push({
      ...src,
      id: `${src.id}_lod_${i}`,
      pos: [...src.pos] as [number, number, number],
    });
  }
  return out;
}

/**
 * Generates a decimated SemanticGenome for LOD1 (mid-distance) or LOD2 (crowd/mobile)
 * by resampling spine nodes, converting expensive SDF fusions to clean quad lofts,
 * and pruning micro-detail sensor/cutter parts on LOD2 while preserving primary silhouette.
 */
export function buildDecimatedLodGenome(
  genome: SemanticGenome,
  target: 'LOD1' | 'LOD2'
): SemanticGenome {
  const solidParts = genome.parts.filter((p) => p.booleanOp !== 'subtract');
  const keepRolesForLod2 = new Set<SemanticPart['role']>([
    'core',
    'limb',
    'armor',
    'engine',
    'appendage',
  ]);

  let candidateParts: SemanticPart[];
  if (target === 'LOD1') {
    // Keep solid parts only, convert secondary parts to quad loft & cap nodes to 3 so LOD1 < LOD0
    candidateParts = solidParts.map((part) => ({
      ...part,
      topology: part.role === 'core' ? part.topology : 'loft',
      nodes: resampleNodes(part.nodes, 3),
    }));
  } else {
    // LOD2: drop negative boolean carves & tiny sensor/crest accents (always keep >= 1 core part)
    const filtered = solidParts.filter(
      (p, idx) => idx === 0 || (keepRolesForLod2.has(p.role) && p.nodes.some((n) => n.radius >= 0.07))
    );
    const chosen = filtered.length > 0 ? filtered : solidParts.slice(0, 1);
    candidateParts = chosen.map((part) => ({
      ...part,
      topology: 'loft',
      nodes: resampleNodes(part.nodes, 2),
    }));
  }

  return {
    ...genome,
    id: `${genome.id}_${target.toLowerCase()}`,
    name: `${genome.name} (${target})`,
    parts: candidateParts,
  };
}

/**
 * Computes deterministic AABB, root CharacterController capsule, and compound bone capsules
 * directly from a compiled 3D mesh assembly.
 */
export function computeGameColliders(assembly: CompiledAssembly): GameColliderRig {
  const [sx, sy, sz] = assembly.bounds.size;
  const [cx, cy, cz] = assembly.bounds.center;

  const halfExtents: [number, number, number] = [
    round3(Math.max(0.05, sx * 0.5)),
    round3(Math.max(0.05, sy * 0.5)),
    round3(Math.max(0.05, sz * 0.5)),
  ];

  const horizSpan = Math.max(sx, sz);
  const capsuleRadius = round3(Math.max(0.08, horizSpan * 0.28));
  const capsuleHeight = round3(Math.max(capsuleRadius * 2, sy));

  const compoundCapsules: GameColliderCapsule[] = [];
  for (const bone of assembly.skeletonBones) {
    if (bone.isCutter) continue;
    const part = assembly.parts.find((p) => p.partId === bone.partId);
    compoundCapsules.push({
      partId: bone.partId,
      role: part?.role ?? 'core',
      start: [round3(bone.a[0]), round3(bone.a[1]), round3(bone.a[2])],
      end: [round3(bone.b[0]), round3(bone.b[1]), round3(bone.b[2])],
      radius: round3(Math.max(0.04, (bone.radiusA + bone.radiusB) * 0.5)),
    });
  }

  return {
    aabb: {
      center: [round3(cx), round3(cy), round3(cz)],
      halfExtents,
      size: [round3(sx), round3(sy), round3(sz)],
    },
    rootCapsule: {
      center: [round3(cx), round3(cy), round3(cz)],
      height: capsuleHeight,
      radius: capsuleRadius,
    },
    compoundCapsules: compoundCapsules.slice(0, 24),
  };
}

function countMaterialBatches(assembly: CompiledAssembly): number {
  const keys = new Set<string>();
  for (const p of assembly.parts) {
    keys.add(
      `${p.material.color}|${p.material.roughness.toFixed(2)}|${p.material.metalness.toFixed(2)}`
    );
  }
  return Math.max(1, keys.size);
}

/**
 * Compiles a complete 3-tier Game-Ready LOD Pack (LOD0, LOD1, LOD2) + Physics Colliders
 * to replace manual Blender retopology/decimation and collision hull setup.
 */
export function buildGameReadyAssetPack(
  genome: SemanticGenome,
  modulators: LatentModulators = DEFAULT_LATENT_MODULATORS,
  existingLod0?: CompiledAssembly
): GameReadyAssetPack {
  const cleanModulators: LatentModulators = {
    ...modulators,
    explodeAmount: 0,
  };

  const lod0Assembly =
    existingLod0 ?? compileSemanticGenome(genome, cleanModulators, 'hybrid');

  const lod1Genome = buildDecimatedLodGenome(genome, 'LOD1');
  const lod1Modulators: LatentModulators = {
    ...cleanModulators,
    fractalDepth: Math.min(cleanModulators.fractalDepth, 1),
  };
  const lod1Assembly = compileSemanticGenome(lod1Genome, lod1Modulators, 'loft');

  const lod2Genome = buildDecimatedLodGenome(genome, 'LOD2');
  const lod2Modulators: LatentModulators = {
    ...cleanModulators,
    fractalDepth: 0,
    harmonicAmp: 0,
  };
  const lod2Assembly = compileSemanticGenome(lod2Genome, lod2Modulators, 'loft');

  const baseTris = Math.max(1, lod0Assembly.totalTriangles);
  const lod1Reduction = Math.max(
    0,
    Math.round((1 - lod1Assembly.totalTriangles / baseTris) * 100)
  );
  const lod2Reduction = Math.max(
    0,
    Math.round((1 - lod2Assembly.totalTriangles / baseTris) * 100)
  );

  const colliders = computeGameColliders(lod0Assembly);

  const engineBudgetStatus: GameReadyAssetPack['engineBudgetStatus'] =
    lod0Assembly.totalTriangles <= 4500
      ? 'MOBILE_READY'
      : lod0Assembly.totalTriangles <= 18000
        ? 'HERO_READY'
        : 'HEAVY_CINEMA';

  return {
    assetName: genome.name,
    lods: [
      {
        level: 'LOD0',
        label: 'Hero Close-Up (SDF + Loft)',
        screenHeightThreshold: 0.45,
        genome,
        assembly: lod0Assembly,
        triangleCount: lod0Assembly.totalTriangles,
        vertexCount: lod0Assembly.totalVertices,
        drawCallBatches: countMaterialBatches(lod0Assembly),
        reductionPct: 0,
      },
      {
        level: 'LOD1',
        label: 'Mid-Range Gameplay (Quad Loft)',
        screenHeightThreshold: 0.18,
        genome: lod1Genome,
        assembly: lod1Assembly,
        triangleCount: lod1Assembly.totalTriangles,
        vertexCount: lod1Assembly.totalVertices,
        drawCallBatches: countMaterialBatches(lod1Assembly),
        reductionPct: lod1Reduction,
      },
      {
        level: 'LOD2',
        label: 'Crowd / Mobile Proxy',
        screenHeightThreshold: 0.05,
        genome: lod2Genome,
        assembly: lod2Assembly,
        triangleCount: lod2Assembly.totalTriangles,
        vertexCount: lod2Assembly.totalVertices,
        drawCallBatches: countMaterialBatches(lod2Assembly),
        reductionPct: lod2Reduction,
      },
    ],
    colliders,
    engineBudgetStatus,
  };
}
