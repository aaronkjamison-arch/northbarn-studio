import type { CompiledAssembly } from './meshCompiler';
import type { SemanticGenome } from './semanticGenome';

/**
 * Serializes a CompiledAssembly into standard Wavefront .OBJ format with groups,
 * vertex normals, and UVs.
 */
export function serializeAssemblyToOBJ(
  assembly: CompiledAssembly,
  modelName: string
): string {
  const lines: string[] = [
    `# Loom3D Semantic Mesh Export`,
    `# Model: ${modelName}`,
    `# Vertices: ${assembly.totalVertices} | Triangles: ${assembly.totalTriangles}`,
    '',
  ];

  let vertexOffset = 1;

  for (const part of assembly.parts) {
    const safeName = part.instanceId.replace(/[^a-zA-Z0-9_-]/g, '_');
    lines.push(`o ${safeName}`);
    lines.push(`g ${safeName}`);

    const vCount = part.positions.length / 3;
    for (let i = 0; i < vCount; i++) {
      const x = part.positions[i * 3].toFixed(5);
      const y = part.positions[i * 3 + 1].toFixed(5);
      const z = part.positions[i * 3 + 2].toFixed(5);
      lines.push(`v ${x} ${y} ${z}`);
    }

    for (let i = 0; i < vCount; i++) {
      const nx = part.normals[i * 3].toFixed(5);
      const ny = part.normals[i * 3 + 1].toFixed(5);
      const nz = part.normals[i * 3 + 2].toFixed(5);
      lines.push(`vn ${nx} ${ny} ${nz}`);
    }

    for (let i = 0; i < vCount; i++) {
      const u = part.uvs[i * 2].toFixed(5);
      const v = part.uvs[i * 2 + 1].toFixed(5);
      lines.push(`vt ${u} ${v}`);
    }

    for (let i = 0; i < part.indices.length; i += 3) {
      const a = part.indices[i] + vertexOffset;
      const b = part.indices[i + 1] + vertexOffset;
      const c = part.indices[i + 2] + vertexOffset;
      lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
    }

    lines.push('');
    vertexOffset += vCount;
  }

  return lines.join('\n');
}

/**
 * Serializes a CompiledAssembly into ASCII STL format for 3D printing / CAD workflows.
 */
export function serializeAssemblyToSTL(
  assembly: CompiledAssembly,
  modelName: string
): string {
  const safeName = modelName.replace(/[^a-zA-Z0-9_-]/g, '_') || 'loom3d_mesh';
  const lines: string[] = [`solid ${safeName}`];

  for (const part of assembly.parts) {
    const pos = part.positions;
    const idx = part.indices;
    for (let i = 0; i < idx.length; i += 3) {
      const i0 = idx[i] * 3;
      const i1 = idx[i + 1] * 3;
      const i2 = idx[i + 2] * 3;

      const ax = pos[i0];
      const ay = pos[i0 + 1];
      const az = pos[i0 + 2];
      const bx = pos[i1];
      const by = pos[i1 + 1];
      const bz = pos[i1 + 2];
      const cx = pos[i2];
      const cy = pos[i2 + 1];
      const cz = pos[i2 + 2];

      const e1x = bx - ax;
      const e1y = by - ay;
      const e1z = bz - az;
      const e2x = cx - ax;
      const e2y = cy - ay;
      const e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      lines.push(`  facet normal ${nx.toFixed(5)} ${ny.toFixed(5)} ${nz.toFixed(5)}`);
      lines.push('    outer loop');
      lines.push(`      vertex ${ax.toFixed(5)} ${ay.toFixed(5)} ${az.toFixed(5)}`);
      lines.push(`      vertex ${bx.toFixed(5)} ${by.toFixed(5)} ${bz.toFixed(5)}`);
      lines.push(`      vertex ${cx.toFixed(5)} ${cy.toFixed(5)} ${cz.toFixed(5)}`);
      lines.push('    endloop');
      lines.push('  endfacet');
    }
  }

  lines.push(`endsolid ${safeName}`);
  return lines.join('\n');
}

export function serializeGenomeToJSON(genome: SemanticGenome): string {
  return JSON.stringify(genome, null, 2);
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
