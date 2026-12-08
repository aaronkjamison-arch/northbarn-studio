import { SEED_ARCHETYPES } from './archetypes';
import type {
  CrossSectionType,
  LatentModulators,
  SemanticGenome,
  SemanticNode,
  SemanticPart,
} from './semanticGenome';
import { DEFAULT_LATENT_MODULATORS, MATERIAL_SWATCHES } from './semanticGenome';

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 6 ? clean : '9ba5b4', 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    ((1 << 24) | (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b))
      .toString(16)
      .slice(1)
  );
}

function lerpColor(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t));
}

function resampleNodes(nodes: SemanticNode[], count: number): SemanticNode[] {
  if (nodes.length === count) return nodes;
  const out: SemanticNode[] = [];
  const last = nodes.length - 1;
  for (let i = 0; i < count; i++) {
    const u = count > 1 ? i / (count - 1) : 0;
    const f = u * last;
    const idx0 = Math.floor(f);
    const idx1 = Math.min(last, idx0 + 1);
    const t = f - idx0;
    const a = nodes[idx0];
    const b = nodes[idx1];
    out.push({
      id: `m_${i}`,
      pos: [
        lerp(a.pos[0], b.pos[0], t),
        lerp(a.pos[1], b.pos[1], t),
        lerp(a.pos[2], b.pos[2], t),
      ],
      radius: lerp(a.radius, b.radius, t),
      aspect: lerp(a.aspect ?? 1, b.aspect ?? 1, t),
      roll: lerp(a.roll ?? 0, b.roll ?? 0, t),
      profile: t < 0.5 ? a.profile : b.profile,
      sharpness: lerp(a.sharpness ?? 0.2, b.sharpness ?? 0.2, t),
    });
  }
  return out;
}

export function interpolateGenomes(
  a: SemanticGenome,
  b: SemanticGenome,
  tRaw: number
): SemanticGenome {
  const t = Math.max(0, Math.min(1, tRaw));
  if (t <= 0.01) return structuredClone(a);
  if (t >= 0.99) return structuredClone(b);

  const maxParts = Math.max(a.parts.length, b.parts.length);
  const blendedParts: SemanticPart[] = [];

  for (let i = 0; i < maxParts; i++) {
    const pA = a.parts[i % a.parts.length];
    const pB = b.parts[i % b.parts.length];

    const scaleA = i < a.parts.length ? 1 : 0.12;
    const scaleB = i < b.parts.length ? 1 : 0.12;
    const radScale = lerp(scaleA, scaleB, t);

    const nodeCount = Math.max(pA.nodes.length, pB.nodes.length);
    const nA = resampleNodes(pA.nodes, nodeCount);
    const nB = resampleNodes(pB.nodes, nodeCount);

    const nodes: SemanticNode[] = [];
    for (let j = 0; j < nodeCount; j++) {
      nodes.push({
        id: `${pA.id}_n${j}`,
        pos: [
          lerp(nA[j].pos[0], nB[j].pos[0], t),
          lerp(nA[j].pos[1], nB[j].pos[1], t),
          lerp(nA[j].pos[2], nB[j].pos[2], t),
        ],
        radius: Math.max(0.018, lerp(nA[j].radius, nB[j].radius, t) * radScale),
        aspect: lerp(nA[j].aspect ?? 1, nB[j].aspect ?? 1, t),
        roll: lerp(nA[j].roll ?? 0, nB[j].roll ?? 0, t),
        profile: t < 0.5 ? nA[j].profile : nB[j].profile,
        sharpness: lerp(nA[j].sharpness ?? 0.2, nB[j].sharpness ?? 0.2, t),
      });
    }

    blendedParts.push({
      id: `latent_part_${i}`,
      name: t < 0.5 ? pA.name : pB.name,
      role: t < 0.5 ? pA.role : pB.role,
      mirrorX: t < 0.5 ? pA.mirrorX : pB.mirrorX,
      topology: t < 0.5 ? pA.topology : pB.topology,
      blendSmoothness: lerp(pA.blendSmoothness, pB.blendSmoothness, t),
      material: {
        color: lerpColor(pA.material.color, pB.material.color, t),
        roughness: lerp(pA.material.roughness, pB.material.roughness, t),
        metalness: lerp(pA.material.metalness, pB.material.metalness, t),
        clearcoat: lerp(pA.material.clearcoat ?? 0.1, pB.material.clearcoat ?? 0.1, t),
      },
      nodes,
    });
  }

  return {
    id: `latent_${a.id}_${b.id}_${Math.round(t * 100)}`,
    name:
      t < 0.25
        ? a.name
        : t > 0.75
          ? b.name
          : `${a.name.split(' ')[0]} × ${b.name.split(' ')[0]}`,
    category: 'Latent Hybrid',
    description: `Continuous semantic blend (${Math.round((1 - t) * 100)}% ${a.name}, ${Math.round(t * 100)}% ${b.name}).`,
    latentCoords: [
      lerp(a.latentCoords[0], b.latentCoords[0], t),
      lerp(a.latentCoords[1], b.latentCoords[1], t),
    ],
    parts: blendedParts,
  };
}

export interface LatentSampleResult {
  genome: SemanticGenome;
  weights: { archetype: SemanticGenome; weight: number }[];
}

export function sampleLatentManifold(
  lx: number,
  ly: number,
  archetypes: SemanticGenome[] = SEED_ARCHETYPES
): LatentSampleResult {
  const x = Math.max(-1, Math.min(1, lx));
  const y = Math.max(-1, Math.min(1, ly));

  const ranked = archetypes
    .map((arch) => {
      const dx = x - arch.latentCoords[0];
      const dy = y - arch.latentCoords[1];
      const dist = Math.hypot(dx, dy);
      return { arch, dist };
    })
    .sort((u, v) => u.dist - v.dist);

  const primary = ranked[0];
  const secondary = ranked[1];

  if (primary.dist < 0.08) {
    const clone = structuredClone(primary.arch);
    clone.latentCoords = [x, y];
    return {
      genome: clone,
      weights: [
        { archetype: primary.arch, weight: 1 },
        { archetype: secondary.arch, weight: 0 },
      ],
    };
  }

  const inv0 = 1 / Math.pow(primary.dist + 0.05, 1.8);
  const inv1 = 1 / Math.pow(secondary.dist + 0.05, 1.8);
  const total = inv0 + inv1;
  const wSecondary = inv1 / total;

  const hybrid = interpolateGenomes(primary.arch, secondary.arch, wSecondary);
  hybrid.latentCoords = [x, y];

  return {
    genome: hybrid,
    weights: [
      { archetype: primary.arch, weight: 1 - wSecondary },
      { archetype: secondary.arch, weight: wSecondary },
    ],
  };
}

export interface LatentOffspring {
  id: string;
  label: string;
  subtitle: string;
  genome: SemanticGenome;
  modulators: LatentModulators;
}

/**
 * Generates 4 radically distinct, zero-token experimental morphogenetic offspring
 * directly on-device so users & agents can branch creativity instantaneously.
 */
export function evolveLatentOffspring(
  parent: SemanticGenome,
  baseModulators: LatentModulators = DEFAULT_LATENT_MODULATORS,
  seed = 1
): LatentOffspring[] {
  const s = Math.abs(seed) % 7;

  // 1. C_n Radial Mandala Fold (non-human rotational architecture)
  const radialGenome = structuredClone(parent);
  radialGenome.id = `${parent.id}_radial_${seed}`;
  radialGenome.name = `${parent.name.split(' ')[0]} Mandala`;
  radialGenome.category = 'Radial Fold';
  const radialOrder = [3, 4, 5, 6][s % 4];
  radialGenome.parts.forEach((p, idx) => {
    const sw = MATERIAL_SWATCHES[(idx + s + 1) % MATERIAL_SWATCHES.length];
    p.material = {
      color: sw.color,
      roughness: sw.roughness,
      metalness: sw.metalness,
      clearcoat: sw.clearcoat,
    };
  });

  // 2. Phyllotaxis Dendrite Bloom (recursive organic branching + harmonic eigen-field)
  const dendriteGenome = structuredClone(parent);
  dendriteGenome.id = `${parent.id}_dendrite_${seed}`;
  dendriteGenome.name = `${parent.name.split(' ')[0]} Flora`;
  dendriteGenome.category = 'Morphogenesis';
  dendriteGenome.parts.forEach((p) => {
    if (p.role === 'core') p.topology = 'sdf_smooth';
    p.nodes.forEach((n, ni) => {
      n.pos[1] *= 1.12;
      n.radius *= ni === p.nodes.length - 1 ? 0.72 : 0.94;
      n.profile = p.role === 'core' ? 'oval' : 'airfoil';
    });
  });

  // 3. Helical Crystalline Spire (non-Euclidean torsion + faceted diamond cross-sections)
  const helixGenome = structuredClone(parent);
  helixGenome.id = `${parent.id}_helix_${seed}`;
  helixGenome.name = `${parent.name.split(' ')[0]} Helix`;
  helixGenome.category = 'Non-Euclidean';
  const facetProfiles: CrossSectionType[] = ['diamond', 'hex', 'box', 'crescent'];
  helixGenome.parts.forEach((p, pi) => {
    p.topology = 'loft';
    p.nodes.forEach((n) => {
      n.profile = facetProfiles[(pi + s) % facetProfiles.length];
      n.sharpness = 0.85;
      n.pos[1] *= 1.18;
      n.pos[0] *= 0.88;
    });
    if (pi % 2 === 0) {
      p.material = { color: '#272c36', roughness: 0.2, metalness: 0.55, clearcoat: 0.75 };
    } else {
      p.material = { color: '#9c6b49', roughness: 0.3, metalness: 0.86, clearcoat: 0.2 };
    }
  });

  // 4. Latent Chimera Crossbreed (splices current form with a distant archetype)
  const distant = SEED_ARCHETYPES
    .slice()
    .sort((a, b) => {
      const da = Math.hypot(
        a.latentCoords[0] - parent.latentCoords[0],
        a.latentCoords[1] - parent.latentCoords[1]
      );
      const db = Math.hypot(
        b.latentCoords[0] - parent.latentCoords[0],
        b.latentCoords[1] - parent.latentCoords[1]
      );
      return db - da;
    })[s % 3];
  const chimera = interpolateGenomes(parent, distant, 0.45);
  chimera.id = `${parent.id}_chimera_${seed}`;
  chimera.category = 'Chimera';

  return [
    {
      id: 'radial',
      label: `${radialOrder}-Fold Radial`,
      subtitle: `C${radialOrder} rotational fold`,
      genome: radialGenome,
      modulators: {
        ...baseModulators,
        radialSymmetry: radialOrder,
        helicalTwist: 0.35,
        harmonicAmp: 0.25,
        fractalDepth: 0,
      },
    },
    {
      id: 'dendrite',
      label: 'Phyllotaxis Bloom',
      subtitle: 'Golden-angle recursion',
      genome: dendriteGenome,
      modulators: {
        ...baseModulators,
        radialSymmetry: 1,
        organicHardness: -0.55,
        harmonicAmp: 0.55,
        fractalDepth: 1,
        helicalTwist: 0,
      },
    },
    {
      id: 'helix',
      label: 'Helical Torsion',
      subtitle: 'Faceted spiral warp',
      genome: helixGenome,
      modulators: {
        ...baseModulators,
        radialSymmetry: 1,
        organicHardness: 0.85,
        helicalTwist: 1.45,
        harmonicAmp: 0.3,
        fractalDepth: 0,
      },
    },
    {
      id: 'chimera',
      label: `Cross × ${distant.name.split(' ')[0]}`,
      subtitle: 'Latent topology splice',
      genome: chimera,
      modulators: {
        ...DEFAULT_LATENT_MODULATORS,
        harmonicAmp: 0.22,
      },
    },
  ];
}
