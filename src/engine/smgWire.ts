import type {
  CrossSectionType,
  PartRole,
  SemanticGenome,
  SemanticNode,
  SemanticPart,
} from './semanticGenome';
import { sanitizeGenome } from './semanticGenome';
import {
  escapeWireField,
  fmtWireNumber,
  parseStrictFiniteNumber,
  parseWireBoolean,
  splitIndexedWireLines,
  splitWireLines,
  unescapeWireField,
  validateWireBoolean,
  validateWireEnum,
  validateWireHexColor,
  validateWireNumberRange,
  type WireValidationError,
} from '../wire/wireCodecCore';

export type SmgWireValidationError = WireValidationError;

export type SmgWireStrictParseResult =
  | { ok: true; genome: SemanticGenome; errors: [] }
  | { ok: false; errors: SmgWireValidationError[] };

export const VALID_SMG_PROFILE_CODES = ['C', 'O', 'B', 'H', 'A', 'D', 'R'] as const;

export const VALID_SMG_ROLES: readonly PartRole[] = [
  'core',
  'limb',
  'appendage',
  'crest',
  'armor',
  'engine',
  'sensor',
] as const;

export const VALID_SMG_TOPOLOGY_CODES = ['L', 'S', 'C', 'SUB', '-'] as const;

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

function fmt(n: number, d = 2): string {
  return fmtWireNumber(n, d, true);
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
  const g = sanitizeGenome(genome, genome.name || 'Latent Sculpture');
  const lines: string[] = [
    `#${escapeWireField(g.name)}|${escapeWireField(g.category)}|${fmt(g.latentCoords[0])},${fmt(g.latentCoords[1])}|${escapeWireField(g.description)}`,
  ];

  for (const part of g.parts) {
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
          fmt(n.radius, 3),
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
      `P:${escapeWireField(part.id)}|${escapeWireField(part.name)}|${part.role}|${mFlag}|${tFlag}|${fmt(part.blendSmoothness)}|${matStr}|${nodesStr}`
    );
  }

  return lines.join('\n');
}

/**
 * Decodes an SMG-Wire string (including noisy LLM outputs with markdown fences)
 * into a validated, sanitized SemanticGenome.
 */
export function parseSmgWire(wire: string, fallbackName = 'Latent Sculpture'): SemanticGenome {
  const lines = splitWireLines(wire);

  let name = fallbackName;
  let category = 'Experimental';
  let latentCoords: [number, number] = [0, 0];
  let description = 'Synthesized directly in SMG-Wire latent topology.';
  const parts: SemanticPart[] = [];

  for (const line of lines) {
    if (line.startsWith('#')) {
      const header = line.slice(1).split('|');
      if (header[0]?.trim()) name = unescapeWireField(header[0].trim());
      if (header[1]?.trim()) category = unescapeWireField(header[1].trim());
      if (header[2]?.includes(',')) {
        const [lxRaw, lyRaw] = header[2].split(',');
        const lx = parseStrictFiniteNumber(lxRaw);
        const ly = parseStrictFiniteNumber(lyRaw);
        if (lx !== null && ly !== null) {
          latentCoords = [lx, ly];
        }
      }
      if (header[3]?.trim()) description = unescapeWireField(header[3].trim());
      continue;
    }

    const isNegPrefix = line.startsWith('P-:');
    if (!line.startsWith('P:') && !isNegPrefix) continue;
    const cols = line.slice(isNegPrefix ? 3 : 2).split('|');
    if (cols.length < 8) continue;

    const [idRaw, nameRaw, roleRaw, mirrorRaw, topoRaw, blendRaw, matRaw, nodesRaw] = cols;
    const partId = unescapeWireField(idRaw.trim());
    const partName = unescapeWireField(nameRaw.trim());
    const matTokens = matRaw.split(',');
    const nodeTokens = nodesRaw.split(';').filter((s) => s.trim().length > 0);

    const nodes: SemanticNode[] = nodeTokens
      .map((nt, idx): SemanticNode | null => {
        const f = nt.split(',').map((s) => s.trim());
        if (f.length < 4) return null;
        const x = parseStrictFiniteNumber(f[0]);
        const y = parseStrictFiniteNumber(f[1]);
        const z = parseStrictFiniteNumber(f[2]);
        const r = parseStrictFiniteNumber(f[3]);
        if (x === null || y === null || z === null || r === null) return null;
        const aspect = parseStrictFiniteNumber(f[4]) ?? 1;
        const pCode = (f[5] ?? 'C').toUpperCase();
        const profile = CODE_TO_PROFILE[pCode] ?? 'circle';
        const sharpness = parseStrictFiniteNumber(f[6]) ?? 0.15;
        const roll = parseStrictFiniteNumber(f[7]) ?? 0;

        return {
          id: `${partId || 'p'}_${idx}`,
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
      id: partId || `part_${parts.length}`,
      name: partName || `Part ${parts.length + 1}`,
      role: (roleRaw.trim() || 'core') as PartRole,
      mirrorX: parseWireBoolean(mirrorRaw, false),
      topology: isSubtract || topoCode === 'S' ? 'sdf_smooth' : 'loft',
      booleanOp: isSubtract ? 'subtract' : 'add',
      blendSmoothness: parseStrictFiniteNumber(blendRaw) ?? 0.12,
      material: {
        color: matTokens[0]?.trim() || '#9ba5b4',
        roughness: parseStrictFiniteNumber(matTokens[1]) ?? 0.4,
        metalness: parseStrictFiniteNumber(matTokens[2]) ?? 0.3,
        clearcoat: parseStrictFiniteNumber(matTokens[3]) ?? 0.15,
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

/**
 * Strictly parses SMG-Wire with fail-closed validation and line-level diagnostics.
 * Never fabricates a fallback Central Core capsule on invalid or empty input.
 */
export function parseSmgWireStrict(
  rawWire: string,
  fallbackName = 'Latent Sculpture'
): SmgWireStrictParseResult {
  const errors: SmgWireValidationError[] = [];
  if (typeof rawWire !== 'string' || rawWire.trim().length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'wire',
      message: 'SMG-Wire input is empty.',
    });
    return { ok: false, errors };
  }

  const lines = splitIndexedWireLines(rawWire);
  if (lines.length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'wire',
      message: 'SMG-Wire input contains no record lines.',
    });
    return { ok: false, errors };
  }

  let name = fallbackName.trim().slice(0, 48) || 'Latent Sculpture';
  let category = 'Experimental';
  let latentCoords: [number, number] = [0, 0];
  let description = 'Synthesized directly in SMG-Wire latent topology.';
  const parts: SemanticPart[] = [];
  let seenHeaderLine: number | null = null;

  for (const { lineNumber, text: line } of lines) {
    if (line.startsWith('#')) {
      if (seenHeaderLine !== null) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'section',
          message: `duplicate '#' header section (already defined on line ${seenHeaderLine}).`,
        });
        continue;
      }
      seenHeaderLine = lineNumber;
      const header = line.slice(1).split('|');
      if (header[0]?.trim()) name = unescapeWireField(header[0].trim()).slice(0, 48);
      if (header[1]?.trim()) category = unescapeWireField(header[1].trim()).slice(0, 28);
      if (header[2] !== undefined && header[2].trim().length > 0) {
        const coordTokens = header[2].split(',');
        if (coordTokens.length !== 2) {
          errors.push({
            line: lineNumber,
            section: '#',
            field: 'latentCoords',
            received: header[2].trim(),
            message: `expected 2 comma-separated latent coordinates 'lx,ly', got '${header[2].trim()}'.`,
          });
        } else {
          const lx = validateWireNumberRange(errors, lineNumber, '#', 'latentCoords.x', coordTokens[0], -1, 1);
          const ly = validateWireNumberRange(errors, lineNumber, '#', 'latentCoords.y', coordTokens[1], -1, 1);
          if (lx !== null && ly !== null) {
            latentCoords = [lx, ly];
          }
        }
      }
      if (header[3]?.trim()) description = unescapeWireField(header[3].trim()).slice(0, 180);
      continue;
    }

    const isNegPrefix = line.startsWith('P-:');
    const isPartPrefix = line.startsWith('P:') || isNegPrefix;
    if (!isPartPrefix) {
      errors.push({
        line: lineNumber,
        section: 'line',
        field: 'prefix',
        received: line.slice(0, 16),
        message: `unrecognized SMG-Wire prefix '${line.slice(0, 16)}'. Expected '#', 'P:', or 'P-:'.`,
      });
      continue;
    }

    const section = isNegPrefix ? 'P-' : 'P';
    const cols = line.slice(isNegPrefix ? 3 : 2).split('|');
    if (cols.length < 8) {
      errors.push({
        line: lineNumber,
        section,
        field: 'columns',
        received: String(cols.length),
        message: `expected at least 8 pipe-delimited columns, got ${cols.length}.`,
      });
      continue;
    }

    const [idRaw, nameRaw, roleRaw, mirrorRaw, topoRaw, blendRaw, matRaw, nodesRaw] = cols;
    const partId = unescapeWireField(idRaw.trim());
    if (!partId) {
      errors.push({
        line: lineNumber,
        section,
        field: 'id',
        received: idRaw.trim(),
        message: 'part id must not be empty.',
      });
    }

    const partName = unescapeWireField(nameRaw.trim()).slice(0, 40);
    if (!partName) {
      errors.push({
        line: lineNumber,
        section,
        field: 'name',
        received: nameRaw.trim(),
        message: 'part name must not be empty.',
      });
    }

    const role = validateWireEnum(errors, lineNumber, section, 'role', roleRaw, VALID_SMG_ROLES);
    const mirrorX = validateWireBoolean(errors, lineNumber, section, 'mirrorX', mirrorRaw);
    const topoCode = validateWireEnum(
      errors,
      lineNumber,
      section,
      'topology',
      topoRaw.trim().toUpperCase(),
      VALID_SMG_TOPOLOGY_CODES
    );
    const blendSmoothness = validateWireNumberRange(
      errors,
      lineNumber,
      section,
      'blendSmoothness',
      blendRaw,
      0.03,
      0.35
    );

    const matTokens = matRaw.split(',');
    let matColor: string | null = null;
    let matRoughness: number | null = null;
    let matMetalness: number | null = null;
    let matClearcoat: number | null = 0.15;

    if (matTokens.length < 3 || matTokens.length > 4) {
      errors.push({
        line: lineNumber,
        section,
        field: 'material',
        received: matRaw.trim(),
        message: `expected 3 or 4 comma-separated material tokens (color,roughness,metalness[,clearcoat]), got ${matTokens.length}.`,
      });
    } else {
      matColor = validateWireHexColor(errors, lineNumber, section, 'material.color', matTokens[0]);
      matRoughness = validateWireNumberRange(
        errors,
        lineNumber,
        section,
        'material.roughness',
        matTokens[1],
        0.08,
        0.96
      );
      matMetalness = validateWireNumberRange(
        errors,
        lineNumber,
        section,
        'material.metalness',
        matTokens[2],
        0,
        0.98
      );
      if (matTokens.length === 4) {
        matClearcoat = validateWireNumberRange(
          errors,
          lineNumber,
          section,
          'material.clearcoat',
          matTokens[3],
          0,
          1
        );
      }
    }

    const nodeTokens = nodesRaw
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const nodes: SemanticNode[] = [];
    if (nodeTokens.length < 2) {
      errors.push({
        line: lineNumber,
        section,
        field: 'nodes',
        received: String(nodeTokens.length),
        message: `part requires at least 2 valid nodes, got ${nodeTokens.length}.`,
      });
    }

    for (let idx = 0; idx < nodeTokens.length; idx++) {
      const f = nodeTokens[idx].split(',').map((s) => s.trim());
      const nodeField = `nodes[${idx}]`;
      if (f.length < 4 || f.length > 8) {
        errors.push({
          line: lineNumber,
          section,
          field: nodeField,
          received: nodeTokens[idx],
          message: `expected 4 to 8 comma-separated node fields (x,y,z,r[,aspect[,profile[,sharpness[,roll]]]]), got ${f.length}.`,
        });
        continue;
      }

      const x = validateWireNumberRange(errors, lineNumber, section, `${nodeField}.x`, f[0], -3.5, 3.5);
      const y = validateWireNumberRange(errors, lineNumber, section, `${nodeField}.y`, f[1], -1.0, 4.5);
      const z = validateWireNumberRange(errors, lineNumber, section, `${nodeField}.z`, f[2], -3.5, 3.5);
      const r = validateWireNumberRange(errors, lineNumber, section, `${nodeField}.radius`, f[3], 0.025, 1.35);

      const aspect =
        f.length >= 5
          ? validateWireNumberRange(errors, lineNumber, section, `${nodeField}.aspect`, f[4], 0.25, 3.0)
          : 1;

      const profileCode =
        f.length >= 6
          ? validateWireEnum(
              errors,
              lineNumber,
              section,
              `${nodeField}.profile`,
              f[5].toUpperCase(),
              VALID_SMG_PROFILE_CODES
            )
          : 'C';

      const sharpness =
        f.length >= 7
          ? validateWireNumberRange(errors, lineNumber, section, `${nodeField}.sharpness`, f[6], 0, 1)
          : 0.15;

      const roll =
        f.length >= 8
          ? validateWireNumberRange(
              errors,
              lineNumber,
              section,
              `${nodeField}.roll`,
              f[7],
              -Math.PI * 2,
              Math.PI * 2
            )
          : 0;

      if (
        x !== null &&
        y !== null &&
        z !== null &&
        r !== null &&
        aspect !== null &&
        profileCode !== null &&
        sharpness !== null &&
        roll !== null
      ) {
        nodes.push({
          id: `${partId || 'p'}_${idx}`,
          pos: [x, y, z],
          radius: r,
          aspect,
          profile: CODE_TO_PROFILE[profileCode],
          sharpness,
          roll,
        });
      }
    }

    if (nodeTokens.length >= 2 && nodes.length < 2) {
      errors.push({
        line: lineNumber,
        section,
        field: 'nodes',
        received: String(nodes.length),
        message: `part requires at least 2 valid nodes, only ${nodes.length} passed validation.`,
      });
    }

    if (
      partId &&
      partName &&
      role !== null &&
      mirrorX !== null &&
      topoCode !== null &&
      blendSmoothness !== null &&
      matColor !== null &&
      matRoughness !== null &&
      matMetalness !== null &&
      matClearcoat !== null &&
      nodes.length >= 2
    ) {
      const isSubtract = isNegPrefix || topoCode === 'C' || topoCode === 'SUB' || topoCode === '-';
      parts.push({
        id: partId,
        name: partName,
        role,
        mirrorX,
        topology: isSubtract || topoCode === 'S' ? 'sdf_smooth' : 'loft',
        booleanOp: isSubtract ? 'subtract' : 'add',
        blendSmoothness,
        material: {
          color: matColor,
          roughness: matRoughness,
          metalness: matMetalness,
          clearcoat: matClearcoat,
        },
        nodes,
      });
    }
  }

  if (parts.length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'parts',
      message: 'SMG-Wire document requires at least one valid P: or P-: part.',
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    genome: {
      id: `wire_${Date.now()}`,
      name,
      category,
      description,
      latentCoords,
      parts,
    },
    errors: [],
  };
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
