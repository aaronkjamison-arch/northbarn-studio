import type {
  CrossSectionType,
  PartRole,
  SemanticGenome,
  SemanticNode,
  SemanticPart,
} from './semanticGenome';
import { sanitizeGenome } from './semanticGenome';
import {
  SMG_WIRE_LIMITS,
  decodeTrimmedWireField,
  escapeWireField,
  fmtWireNumber,
  parseStrictFiniteNumber,
  parseWireBoolean,
  splitIndexedWireLines,
  splitWireLines,
  validateWireBoolean,
  validateWireColumnCount,
  validateWireEnum,
  validateWireHexColor,
  validateWireNumberRange,
  validateWireRecordCap,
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
      .map((n, idx) => {
        const pCode = PROFILE_TO_CODE[n.profile ?? 'circle'] ?? 'C';
        const fields = [
          fmt(n.pos[0]),
          fmt(n.pos[1]),
          fmt(n.pos[2]),
          fmt(n.radius, 3),
          fmt(n.aspect ?? 1),
          pCode,
        ];
        const defaultNodeId = `${part.id}_${idx}`;
        const customNodeId = typeof n.id === 'string' ? n.id.trim() : '';
        const hasCustomId = customNodeId.length > 0 && customNodeId !== defaultNodeId;
        if (hasCustomId) {
          fields.push(fmt(n.sharpness ?? 0.15));
          fields.push(fmt(n.roll ?? 0));
          fields.push(escapeWireField(customNodeId));
        } else if ((n.sharpness ?? 0.15) !== 0.15 || (n.roll ?? 0) !== 0) {
          fields.push(fmt(n.sharpness ?? 0.15));
          if ((n.roll ?? 0) !== 0) fields.push(fmt(n.roll ?? 0));
        }
        return fields.join(',');
      })
      .join(';');

    const edgesSuffix =
      Array.isArray(part.edges) && part.edges.length > 0
        ? `|${part.edges.map(([a, b]) => `${a}-${b}`).join(',')}`
        : '';

    lines.push(
      `P:${escapeWireField(part.id)}|${escapeWireField(part.name)}|${part.role}|${mFlag}|${tFlag}|${fmt(part.blendSmoothness)}|${matStr}|${nodesStr}${edgesSuffix}`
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
      const hName = decodeTrimmedWireField(header[0]);
      const hCategory = decodeTrimmedWireField(header[1]);
      if (hName) name = hName;
      if (hCategory) category = hCategory;
      if (header[2]?.includes(',')) {
        const [lxRaw, lyRaw] = header[2].split(',');
        const lx = parseStrictFiniteNumber(lxRaw);
        const ly = parseStrictFiniteNumber(lyRaw);
        if (lx !== null && ly !== null) {
          latentCoords = [lx, ly];
        }
      }
      const hDesc = decodeTrimmedWireField(header[3]);
      if (hDesc) description = hDesc;
      continue;
    }

    const isNegPrefix = line.startsWith('P-:');
    if (!line.startsWith('P:') && !isNegPrefix) continue;
    const cols = line.slice(isNegPrefix ? 3 : 2).split('|');
    if (cols.length < 8) continue;

    const [idRaw, nameRaw, roleRaw, mirrorRaw, topoRaw, blendRaw, matRaw, nodesRaw, edgesRaw] = cols;
    const partId = decodeTrimmedWireField(idRaw);
    const partName = decodeTrimmedWireField(nameRaw);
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
        const customNodeId = f.length >= 9 ? decodeTrimmedWireField(f[8]) : '';

        return {
          id: customNodeId || `${partId || 'p'}_${idx}`,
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

    let edges: [number, number][] | undefined;
    if (edgesRaw !== undefined && edgesRaw.trim().length > 0) {
      const parsedEdges: [number, number][] = [];
      for (const token of edgesRaw.split(',')) {
        const pair = token.trim().split('-');
        if (pair.length !== 2) continue;
        const a = parseStrictFiniteNumber(pair[0]);
        const b = parseStrictFiniteNumber(pair[1]);
        if (
          a !== null &&
          b !== null &&
          Number.isInteger(a) &&
          Number.isInteger(b) &&
          a >= 0 &&
          a < nodes.length &&
          b >= 0 &&
          b < nodes.length &&
          a !== b
        ) {
          parsedEdges.push([a, b]);
        }
      }
      if (parsedEdges.length > 0) {
        edges = parsedEdges;
      }
    }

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
      ...(edges ? { edges } : {}),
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
  let partCount = 0;
  const seenPartIds = new Map<string, number>();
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
      if (header.length > 4) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'columns',
          received: String(header.length),
          message: `expected at most 4 pipe-delimited header fields, got ${header.length}.`,
        });
      }
      const hName = decodeTrimmedWireField(header[0]);
      const hCategory = decodeTrimmedWireField(header[1]);
      if (hName) name = hName.slice(0, 48);
      if (hCategory) category = hCategory.slice(0, 28);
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
      const hDesc = decodeTrimmedWireField(header[3]);
      if (hDesc) description = hDesc.slice(0, 180);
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
    partCount++;
    if (
      !validateWireRecordCap(
        errors,
        lineNumber,
        section,
        partCount,
        SMG_WIRE_LIMITS.maxParts,
        'part records'
      )
    ) {
      continue;
    }
    const cols = line.slice(isNegPrefix ? 3 : 2).split('|');
    if (
      !validateWireColumnCount(
        errors,
        lineNumber,
        section,
        cols.length,
        8,
        9,
        'columns',
        'pipe-delimited columns'
      )
    ) {
      continue;
    }

    const [idRaw, nameRaw, roleRaw, mirrorRaw, topoRaw, blendRaw, matRaw, nodesRaw, edgesRaw] = cols;
    const partId = decodeTrimmedWireField(idRaw);
    let isDuplicatePartId = false;
    if (!partId) {
      errors.push({
        line: lineNumber,
        section,
        field: 'id',
        received: idRaw.trim(),
        message: 'part id must not be empty.',
      });
    } else if (seenPartIds.has(partId)) {
      isDuplicatePartId = true;
      errors.push({
        line: lineNumber,
        section,
        field: 'id',
        received: partId,
        message: `duplicate part id '${partId}' (already defined on line ${seenPartIds.get(partId)}).`,
      });
    } else {
      seenPartIds.set(partId, lineNumber);
    }

    const partName = decodeTrimmedWireField(nameRaw).slice(0, 40);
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
    let withinNodeCap = true;
    if (nodeTokens.length < SMG_WIRE_LIMITS.minNodesPerPart) {
      errors.push({
        line: lineNumber,
        section,
        field: 'nodes',
        received: String(nodeTokens.length),
        message: `part requires at least ${SMG_WIRE_LIMITS.minNodesPerPart} valid nodes, got ${nodeTokens.length}.`,
      });
    } else if (
      !validateWireRecordCap(
        errors,
        lineNumber,
        section,
        nodeTokens.length,
        SMG_WIRE_LIMITS.maxNodesPerPart,
        'nodes in part',
        'nodes'
      )
    ) {
      withinNodeCap = false;
    }

    for (let idx = 0; idx < (withinNodeCap ? nodeTokens.length : 0); idx++) {
      const f = nodeTokens[idx].split(',').map((s) => s.trim());
      const nodeField = `nodes[${idx}]`;
      if (f.length < 4 || f.length > 9) {
        errors.push({
          line: lineNumber,
          section,
          field: nodeField,
          received: nodeTokens[idx],
          message: `expected 4 to 9 comma-separated node fields (x,y,z,r[,aspect[,profile[,sharpness[,roll[,id]]]]]), got ${f.length}.`,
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

      let nodeId: string | null = `${partId || 'p'}_${idx}`;
      if (f.length === 9) {
        const decodedNodeId = decodeTrimmedWireField(f[8]);
        if (!decodedNodeId) {
          errors.push({
            line: lineNumber,
            section,
            field: `${nodeField}.id`,
            received: f[8],
            message: 'node id must not be empty when specified.',
          });
          nodeId = null;
        } else {
          nodeId = decodedNodeId;
        }
      }

      if (
        x !== null &&
        y !== null &&
        z !== null &&
        r !== null &&
        aspect !== null &&
        profileCode !== null &&
        sharpness !== null &&
        roll !== null &&
        nodeId !== null
      ) {
        nodes.push({
          id: nodeId,
          pos: [x, y, z],
          radius: r,
          aspect,
          profile: CODE_TO_PROFILE[profileCode],
          sharpness,
          roll,
        });
      }
    }

    if (withinNodeCap && nodeTokens.length >= SMG_WIRE_LIMITS.minNodesPerPart && nodes.length < SMG_WIRE_LIMITS.minNodesPerPart) {
      errors.push({
        line: lineNumber,
        section,
        field: 'nodes',
        received: String(nodes.length),
        message: `part requires at least 2 valid nodes, only ${nodes.length} passed validation.`,
      });
    }

    let edges: [number, number][] | undefined;
    let edgesValid = true;
    if (cols.length === 9) {
      const trimmedEdges = (edgesRaw ?? '').trim();
      if (!trimmedEdges) {
        edgesValid = false;
        errors.push({
          line: lineNumber,
          section,
          field: 'edges',
          received: edgesRaw ?? '',
          message: 'edges column must not be empty when present.',
        });
      } else {
        const edgeTokens = trimmedEdges.split(',');
        const parsedEdges: [number, number][] = [];
        for (let eIdx = 0; eIdx < edgeTokens.length; eIdx++) {
          const token = edgeTokens[eIdx].trim();
          const match = /^(\d+)-(\d+)$/.exec(token);
          if (!match) {
            edgesValid = false;
            errors.push({
              line: lineNumber,
              section,
              field: `edges[${eIdx}]`,
              received: token,
              message: `invalid edge token '${token}'. Expected 'a-b' integer node indices.`,
            });
            continue;
          }
          const a = Number(match[1]);
          const b = Number(match[2]);
          if (a === b || a < 0 || a >= nodes.length || b < 0 || b >= nodes.length) {
            edgesValid = false;
            errors.push({
              line: lineNumber,
              section,
              field: `edges[${eIdx}]`,
              received: token,
              message: `edge '${token}' references out-of-range or self-loop node index (nodes.length=${nodes.length}).`,
            });
            continue;
          }
          parsedEdges.push([a, b]);
        }
        if (parsedEdges.length > 0 && edgesValid) {
          edges = parsedEdges;
        }
      }
    }

    if (
      partId &&
      !isDuplicatePartId &&
      partName &&
      role !== null &&
      mirrorX !== null &&
      topoCode !== null &&
      blendSmoothness !== null &&
      matColor !== null &&
      matRoughness !== null &&
      matMetalness !== null &&
      matClearcoat !== null &&
      withinNodeCap &&
      nodes.length >= SMG_WIRE_LIMITS.minNodesPerPart &&
      edgesValid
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
        ...(edges ? { edges } : {}),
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
