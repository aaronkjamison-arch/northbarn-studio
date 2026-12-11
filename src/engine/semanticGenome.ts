import {
  SMG_WIRE_LIMITS,
  allocateUniqueWireId,
  clampWireNumberInward,
} from '../wire/wireCodecCore';

export type CrossSectionType =
  | 'circle'
  | 'oval'
  | 'box'
  | 'hex'
  | 'airfoil'
  | 'diamond'
  | 'crescent';

export type TopologyMode = 'loft' | 'sdf_smooth';

export type BooleanOp = 'add' | 'subtract';

export type PartRole =
  | 'core'
  | 'limb'
  | 'appendage'
  | 'crest'
  | 'armor'
  | 'engine'
  | 'sensor';

export interface SemanticMaterial {
  color: string;
  roughness: number;
  metalness: number;
  clearcoat?: number;
}

export interface SemanticNode {
  id: string;
  pos: [number, number, number];
  radius: number;
  aspect?: number;
  roll?: number;
  profile?: CrossSectionType;
  sharpness?: number;
}

export interface SemanticPart {
  id: string;
  name: string;
  role: PartRole;
  mirrorX: boolean;
  topology: TopologyMode;
  booleanOp?: BooleanOp;
  blendSmoothness: number;
  material: SemanticMaterial;
  nodes: SemanticNode[];
  edges?: [number, number][];
}

export interface SemanticGenome {
  id: string;
  name: string;
  category: string;
  description: string;
  latentCoords: [number, number];
  parts: SemanticPart[];
}

export type GlobalCompilerMode = 'hybrid' | 'loft' | 'sdf_smooth';
export type ViewportShadingMode = 'pbr' | 'clay' | 'wireframe' | 'normal';
export type StudioBackdropPreset = 'gallery' | 'foundry' | 'warm_atelier';

export interface LatentModulators {
  /** -1 = organic/soft, 0 = neutral, +1 = hard-surface/faceted */
  organicHardness: number;
  /** 0.65 = slender/delicate, 1.0 = neutral, 1.45 = monolithic/heavy */
  massScale: number;
  /** 0 = exact symmetry, 1 = sculptural pose asymmetry */
  symmetryBreak: number;
  /** 0 = smooth surface, 1 = spherical harmonic eigen-field resonance */
  harmonicAmp: number;
  /** Rotational symmetry group order: 1 = standard bilateral, 3/4/5/6/8 = radial C_n folding */
  radialSymmetry: number;
  /** Helical vertical torsion in radians (-2.4 to +2.4) */
  helicalTwist: number;
  /** 0 = base topology, 1..2 = golden-angle recursive phyllotaxis branching */
  fractalDepth: number;
  /** 0 = assembled, 1 = exploded semantic anatomy */
  explodeAmount: number;
}

export const DEFAULT_LATENT_MODULATORS: LatentModulators = {
  organicHardness: 0,
  massScale: 1,
  symmetryBreak: 0,
  harmonicAmp: 0.12,
  radialSymmetry: 1,
  helicalTwist: 0,
  fractalDepth: 0,
  explodeAmount: 0,
};

export interface MaterialSwatch {
  id: string;
  label: string;
  color: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
}

export const MATERIAL_SWATCHES: MaterialSwatch[] = [
  { id: 'sculpt_clay', label: 'Sculpt Clay', color: '#c9bdb2', roughness: 0.84, metalness: 0.02, clearcoat: 0.0 },
  { id: 'brushed_titanium', label: 'Titanium', color: '#aeb7c2', roughness: 0.28, metalness: 0.88, clearcoat: 0.15 },
  { id: 'obsidian', label: 'Obsidian', color: '#272c36', roughness: 0.22, metalness: 0.35, clearcoat: 0.65 },
  { id: 'alpine_ceramic', label: 'Ceramic', color: '#ece9e2', roughness: 0.26, metalness: 0.04, clearcoat: 0.72 },
  { id: 'oxidized_copper', label: 'Bronze', color: '#9c6b49', roughness: 0.36, metalness: 0.82, clearcoat: 0.1 },
  { id: 'cobalt_alloy', label: 'Cobalt', color: '#3b5c7d', roughness: 0.32, metalness: 0.76, clearcoat: 0.25 },
  { id: 'celadon_jade', label: 'Celadon', color: '#6b8c7d', roughness: 0.34, metalness: 0.12, clearcoat: 0.55 },
  { id: 'terracotta', label: 'Kiln Clay', color: '#b4674d', roughness: 0.78, metalness: 0.05, clearcoat: 0.0 },
];

const VALID_PROFILES: Set<string> = new Set([
  'circle',
  'oval',
  'box',
  'hex',
  'airfoil',
  'diamond',
  'crescent',
]);

const VALID_ROLES: Set<string> = new Set([
  'core',
  'limb',
  'appendage',
  'crest',
  'armor',
  'engine',
  'sensor',
]);

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeHexColor(v: unknown, fallback = '#9ba5b4'): string {
  if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim())) {
    return v.trim();
  }
  return fallback;
}

/**
 * Validates and normalizes an untrusted or LLM-generated SemanticGenome object
 * into strict, bounded geometric invariants so the compiler never fails.
 */
export function sanitizeGenome(input: unknown, fallbackName = 'Synthesized Form'): SemanticGenome {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const safeFallbackName =
    typeof fallbackName === 'string' && fallbackName.trim()
      ? fallbackName.trim().slice(0, SMG_WIRE_LIMITS.maxNameLen)
      : 'Synthesized Form';
  const rawParts = Array.isArray(raw.parts) ? raw.parts : [];
  const usedPartIds = new Set<string>();

  const parts: SemanticPart[] = rawParts
    .slice(0, SMG_WIRE_LIMITS.maxParts)
    .map((pRaw, pIdx): SemanticPart | null => {
      if (!pRaw || typeof pRaw !== 'object') return null;
      const p = pRaw as Record<string, unknown>;
      const rawNodes = Array.isArray(p.nodes) ? p.nodes : [];
      if (rawNodes.length < SMG_WIRE_LIMITS.minNodesPerPart) return null;

      const nodes: SemanticNode[] = rawNodes.slice(0, SMG_WIRE_LIMITS.maxNodesPerPart).map((nRaw, nIdx) => {
        const n = (nRaw && typeof nRaw === 'object' ? nRaw : {}) as Record<string, unknown>;
        const posArr = Array.isArray(n.pos) ? n.pos : [0, nIdx * 0.4, 0];
        const profileStr = typeof n.profile === 'string' ? n.profile : 'circle';
        return {
          id: typeof n.id === 'string' && n.id.trim() ? n.id.trim() : `n_${pIdx}_${nIdx}`,
          pos: [
            clampNum(posArr[0], SMG_WIRE_LIMITS.nodeX[0], SMG_WIRE_LIMITS.nodeX[1], 0),
            clampNum(posArr[1], SMG_WIRE_LIMITS.nodeY[0], SMG_WIRE_LIMITS.nodeY[1], nIdx * 0.35),
            clampNum(posArr[2], SMG_WIRE_LIMITS.nodeZ[0], SMG_WIRE_LIMITS.nodeZ[1], 0),
          ],
          radius: clampNum(n.radius, SMG_WIRE_LIMITS.nodeRadius[0], SMG_WIRE_LIMITS.nodeRadius[1], 0.16),
          aspect: clampNum(n.aspect, SMG_WIRE_LIMITS.nodeAspect[0], SMG_WIRE_LIMITS.nodeAspect[1], 1.0),
          roll: clampWireNumberInward(
            typeof n.roll === 'number' ? n.roll : Number(n.roll),
            SMG_WIRE_LIMITS.nodeRoll[0],
            SMG_WIRE_LIMITS.nodeRoll[1],
            2,
            0
          ),
          profile: (VALID_PROFILES.has(profileStr) ? profileStr : 'circle') as CrossSectionType,
          sharpness: clampNum(n.sharpness, SMG_WIRE_LIMITS.nodeSharpness[0], SMG_WIRE_LIMITS.nodeSharpness[1], 0.15),
        };
      });

      const matRaw = (p.material && typeof p.material === 'object'
        ? p.material
        : {}) as Record<string, unknown>;

      let edges: [number, number][] | undefined;
      if (Array.isArray(p.edges) && p.edges.length > 0) {
        const validEdges: [number, number][] = [];
        for (const e of p.edges) {
          if (
            Array.isArray(e) &&
            e.length >= 2 &&
            typeof e[0] === 'number' &&
            typeof e[1] === 'number' &&
            Number.isInteger(e[0]) &&
            Number.isInteger(e[1]) &&
            e[0] >= 0 &&
            e[0] < nodes.length &&
            e[1] >= 0 &&
            e[1] < nodes.length &&
            e[0] !== e[1]
          ) {
            validEdges.push([e[0], e[1]]);
          }
        }
        if (validEdges.length > 0) edges = validEdges;
      }

      const roleStr = typeof p.role === 'string' ? p.role : 'core';
      const booleanOp: BooleanOp = p.booleanOp === 'subtract' ? 'subtract' : 'add';
      const topoStr =
        booleanOp === 'subtract' || p.topology === 'sdf_smooth'
          ? 'sdf_smooth'
          : 'loft';

      const rawPartId = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `part_${pIdx}`;
      const uniquePartId = allocateUniqueWireId(rawPartId, usedPartIds, undefined, `part_${pIdx}`);

      return {
        id: uniquePartId,
        name:
          typeof p.name === 'string' && p.name.trim()
            ? p.name.trim().slice(0, SMG_WIRE_LIMITS.maxPartNameLen)
            : `Segment ${pIdx + 1}`,
        role: (VALID_ROLES.has(roleStr) ? roleStr : 'core') as PartRole,
        mirrorX: Boolean(p.mirrorX),
        topology: topoStr,
        booleanOp,
        blendSmoothness: clampNum(p.blendSmoothness, 0.03, 0.35, 0.12),
        material: {
          color: sanitizeHexColor(matRaw.color, '#9ba5b4'),
          roughness: clampNum(matRaw.roughness, 0.08, 0.96, 0.42),
          metalness: clampNum(matRaw.metalness, 0.0, 0.98, 0.25),
          clearcoat: clampNum(matRaw.clearcoat, 0.0, 1.0, 0.1),
        },
        nodes,
        edges,
      };
    })
    .filter((p): p is SemanticPart => p !== null);

  if (parts.length === 0) {
    parts.push({
      id: 'core_spine',
      name: 'Central Core',
      role: 'core',
      mirrorX: false,
      topology: 'sdf_smooth',
      blendSmoothness: 0.15,
      material: { color: '#b4bcc7', roughness: 0.45, metalness: 0.3, clearcoat: 0.1 },
      nodes: [
        { id: 'n0', pos: [0, 0.2, 0], radius: 0.32, profile: 'circle' },
        { id: 'n1', pos: [0, 1.0, 0], radius: 0.42, profile: 'oval', aspect: 1.2 },
        { id: 'n2', pos: [0, 1.75, 0], radius: 0.22, profile: 'circle' },
      ],
    });
  }

  const rawCoords = Array.isArray(raw.latentCoords) ? raw.latentCoords : [0, 0];
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `gen_${Date.now()}`,
    name:
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, SMG_WIRE_LIMITS.maxNameLen)
        : safeFallbackName,
    category:
      typeof raw.category === 'string' && raw.category.trim()
        ? raw.category.trim().slice(0, 28)
        : 'Synthesized',
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim().slice(0, 180)
        : 'Generated directly from latent semantic topology.',
    latentCoords: [
      clampNum(rawCoords[0], -1, 1, 0),
      clampNum(rawCoords[1], -1, 1, 0),
    ],
    parts,
  };
}
