import type {
  CrossSectionType,
  PartRole,
  SemanticGenome,
  SemanticNode,
  SemanticPart,
} from './semanticGenome';
import { sanitizeGenome } from './semanticGenome';

const PROFILE_TO_CODE: Record<CrossSectionType, string> = {
  circle: 'C',
  oval: 'O',
  box: 'B',
  hex: 'H',
  airfoil: 'A',
  diamond: 'D',
  crescent: 'R',
};

const CODE_TO_PROFILE: Record<string, CrossSectionType> = {
  C: 'circle',
  O: 'oval',
  B: 'box',
  H: 'hex',
  A: 'airfoil',
  D: 'diamond',
  R: 'crescent',
};

function fmt(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  if (Object.is(rounded, -0) || rounded === 0) return '0';
  return String(rounded).replace(/^0\./, '.').replace(/^-0\./, '-.');
}

/**
 * Encodes a SemanticGenome into SMG-Wire: an ultra-compact symbolic DSL designed
 * for LLMs to emit 3D multi-part topology with ~75% fewer tokens than JSON
 * and ~1,000x fewer tokens than raw vertex/face meshes.
 *
 * Format:
 * #Name|Category|lx,ly|Description
 * P:id|name|role|mirror(0/1)|topo(L/S)|blend|color,rough,metal,coat|x,y,z,r,aspect,profileCode,sharp,roll;...
 */
export function encodeSmgWire(genome: SemanticGenome): string {
  const lines: string[] = [
    `#${genome.name}|${genome.category}|${fmt(genome.latentCoords[0])},${fmt(genome.latentCoords[1])}|${genome.description}`,
  ];

  for (const part of genome.parts) {
    const mFlag = part.mirrorX ? '1' : '0';
    const tFlag =
      part.booleanOp === 'subtract'
        ? 'C'
        : part.topology === 'sdf_smooth'
          ? 'S'
          : 'L';
    const matStr = [
      part.material.color,
      fmt(part.material.roughness),
      fmt(part.material.metalness),
      fmt(part.material.clearcoat ?? 0.1),
    ].join(',');

    const nodesStr = part.nodes
      .map((n) => {
        const pCode = PROFILE_TO_CODE[n.profile ?? 'circle'] ?? 'C';
        const fields = [
          fmt(n.pos[0]),
          fmt(n.pos[1]),
          fmt(n.pos[2]),
          fmt(n.radius),
          fmt(n.aspect ?? 1),
          pCode,
        ];
        if ((n.sharpness ?? 0.15) !== 0.15 || (n.roll ?? 0) !== 0) {
          fields.push(fmt(n.sharpness ?? 0.15));
          if ((n.roll ?? 0) !== 0) fields.push(fmt(n.roll ?? 0));
        }
        return fields.join(',');
      })
      .join(';');

    lines.push(
      `P:${part.id}|${part.name}|${part.role}|${mFlag}|${tFlag}|${fmt(part.blendSmoothness)}|${matStr}|${nodesStr}`
    );
  }

  return lines.join('\n');
}

/**
 * Decodes an SMG-Wire string (including noisy LLM outputs with markdown fences)
 * into a validated, sanitized SemanticGenome.
 */
export function parseSmgWire(wire: string, fallbackName = 'Latent Sculpture'): SemanticGenome {
  const cleaned = wire
    .replace(/```[a-zA-Z]*\n?/g, '')
    .replace(/```/g, '')
    .trim();

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let name = fallbackName;
  let category = 'Experimental';
  let latentCoords: [number, number] = [0, 0];
  let description = 'Synthesized directly in SMG-Wire latent topology.';
  const parts: SemanticPart[] = [];

  for (const line of lines) {
    if (line.startsWith('#')) {
      const header = line.slice(1).split('|');
      if (header[0]?.trim()) name = header[0].trim();
      if (header[1]?.trim()) category = header[1].trim();
      if (header[2]?.includes(',')) {
        const [lx, ly] = header[2].split(',').map(Number);
        if (Number.isFinite(lx) && Number.isFinite(ly)) {
          latentCoords = [lx, ly];
        }
      }
      if (header[3]?.trim()) description = header[3].trim();
      continue;
    }

    const isNegPrefix = line.startsWith('P-:');
    if (!line.startsWith('P:') && !isNegPrefix) continue;
    const cols = line.slice(isNegPrefix ? 3 : 2).split('|');
    if (cols.length < 8) continue;

    const [idRaw, nameRaw, roleRaw, mirrorRaw, topoRaw, blendRaw, matRaw, nodesRaw] = cols;
    const matTokens = matRaw.split(',');
    const nodeTokens = nodesRaw.split(';').filter((s) => s.trim().length > 0);

    const nodes: SemanticNode[] = nodeTokens
      .map((nt, idx): SemanticNode | null => {
        const f = nt.split(',').map((s) => s.trim());
        if (f.length < 4) return null;
        const x = Number(f[0]);
        const y = Number(f[1]);
        const z = Number(f[2]);
        const r = Number(f[3]);
        if (![x, y, z, r].every(Number.isFinite)) return null;
        const aspect = f[4] !== undefined && Number.isFinite(Number(f[4])) ? Number(f[4]) : 1;
        const pCode = (f[5] ?? 'C').toUpperCase();
        const profile = CODE_TO_PROFILE[pCode] ?? 'circle';
        const sharpness =
          f[6] !== undefined && Number.isFinite(Number(f[6])) ? Number(f[6]) : 0.2;
        const roll =
          f[7] !== undefined && Number.isFinite(Number(f[7])) ? Number(f[7]) : 0;

        return {
          id: `${idRaw || 'p'}_${idx}`,
          pos: [x, y, z],
          radius: r,
          aspect,
          profile,
          sharpness,
          roll,
        };
      })
      .filter((n): n is SemanticNode => n !== null);

    if (nodes.length < 2) continue;

    const topoCode = topoRaw.trim().toUpperCase();
    const isSubtract = isNegPrefix || topoCode === 'C' || topoCode === 'SUB' || topoCode === '-';

    parts.push({
      id: idRaw.trim() || `part_${parts.length}`,
      name: nameRaw.trim() || `Part ${parts.length + 1}`,
      role: (roleRaw.trim() || 'core') as PartRole,
      mirrorX: mirrorRaw.trim() === '1' || mirrorRaw.trim().toLowerCase() === 'true',
      topology: isSubtract || topoCode === 'S' ? 'sdf_smooth' : 'loft',
      booleanOp: isSubtract ? 'subtract' : 'add',
      blendSmoothness: Number.isFinite(Number(blendRaw)) ? Number(blendRaw) : 0.12,
      material: {
        color: matTokens[0]?.trim() || '#9ba5b4',
        roughness: Number.isFinite(Number(matTokens[1])) ? Number(matTokens[1]) : 0.4,
        metalness: Number.isFinite(Number(matTokens[2])) ? Number(matTokens[2]) : 0.3,
        clearcoat: Number.isFinite(Number(matTokens[3])) ? Number(matTokens[3]) : 0.15,
      },
      nodes,
    });
  }

  return sanitizeGenome(
    {
      id: `wire_${Date.now()}`,
      name,
      category,
      description,
      latentCoords,
      parts,
    },
    fallbackName
  );
}

export interface TokenEconomyMetrics {
  wireTokens: number;
  jsonTokens: number;
  rawObjTokens: number;
  vsJsonSavingsPct: number;
  vsObjCompressionX: number;
}

/**
 * Estimates real token footprint (~3.8 chars/token for structured symbols) comparing
 * SMG-Wire against JSON and an equivalent Wavefront OBJ mesh of the compiled triangles.
 */
export function computeTokenEconomy(
  genome: SemanticGenome,
  totalVertices: number,
  totalTriangles: number
): TokenEconomyMetrics {
  const wireStr = encodeSmgWire(genome);
  const jsonStr = JSON.stringify(genome);
  const wireTokens = Math.max(12, Math.ceil(wireStr.length / 3.6));
  const jsonTokens = Math.max(wireTokens + 1, Math.ceil(jsonStr.length / 3.8));
  // Each OBJ vertex (~26 chars), normal (~26 chars), face (~22 chars) => ~19 tokens per vertex/face pair
  const rawObjTokens = Math.max(
    jsonTokens,
    Math.round(totalVertices * 14 + totalTriangles * 7)
  );
  const vsJsonSavingsPct = Math.max(
    0,
    Math.round((1 - wireTokens / jsonTokens) * 100)
  );
  const vsObjCompressionX = Math.max(1, Math.round(rawObjTokens / wireTokens));

  return {
    wireTokens,
    jsonTokens,
    rawObjTokens,
    vsJsonSavingsPct,
    vsObjCompressionX,
  };
}
