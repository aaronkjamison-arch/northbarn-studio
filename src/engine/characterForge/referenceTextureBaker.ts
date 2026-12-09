import {
  AnatomicalRegion,
  DEFAULT_REFERENCE_CAMERAS,
  type AnatomicalRegionId,
  type CharacterReferenceImageInput,
  type CharacterSculptParams,
  type ForgedOrganicMesh,
  type ReferenceCameraAlignment,
  type ReferenceViewSlot,
} from './types';

function clamp(v: number, lo: number, hi: number, fallback = lo): number {
  if (!Number.isFinite(v)) {
    return fallback < lo ? lo : fallback > hi ? hi : fallback;
  }
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16);
    const g = parseInt(clean[1]! + clean[1]!, 16);
    const b = parseInt(clean[2]! + clean[2]!, 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [220, 200, 185];
}

export interface UnwrappedCharacterMesh {
  positions: Float32Array;
  normals: Float32Array;
  regions: Uint8Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

function getChartGroup(region: AnatomicalRegionId): number {
  switch (region) {
    case AnatomicalRegion.EyeBall:
      return 0;
    case AnatomicalRegion.FaceSkin:
    case AnatomicalRegion.Lips:
      return 1;
    case AnatomicalRegion.BodySkin:
      return 2;
    case AnatomicalRegion.SilkGown:
    case AnatomicalRegion.GownGoldTrim:
      return 3;
    case AnatomicalRegion.LeftBraid:
    case AnatomicalRegion.RightBraid:
    case AnatomicalRegion.BackHair:
    case AnatomicalRegion.RoyalCirclet:
    default:
      return 4;
  }
}

function computeRawVertexUv(
  x: number,
  y: number,
  z: number,
  region: AnatomicalRegionId,
  heightScale: number
): [number, number, number] {
  const sx = x / heightScale;
  const sy = y / heightScale;
  const sz = z / heightScale;

  // glTF TEXCOORD_0: (0,0) = top-left of PNG, (1,1) = bottom-right
  if (region === AnatomicalRegion.EyeBall) {
    // Dedicated sub-chart [0.36..0.49] x [0.02..0.15] for Left & Right eyeballs
    const isLeftEye = sx >= 0;
    const cx = isLeftEye ? 0.032 : -0.032;
    const cy = 1.606;
    const dx = clamp((sx - cx) / 0.0135, -1, 1);
    const dy = clamp((sy - cy) / 0.0135, -1, 1);
    const uMin = isLeftEye ? 0.365 : 0.43;
    const uMax = isLeftEye ? 0.425 : 0.49;
    const u = lerp(uMin, uMax, dx * 0.5 + 0.5);
    const v = lerp(0.145, 0.025, dy * 0.5 + 0.5);
    return [u, v, 0];
  }

  if (region === AnatomicalRegion.FaceSkin || region === AnatomicalRegion.Lips) {
    // High-density Face, Lips & Pointed Ears chart: u in [0.02, 0.48], v in [0.16, 0.48]
    const theta = Math.atan2(sx, sz); // 0 at front (+Z), +-PI at back (-Z)
    const uNorm = clamp(theta / Math.PI, -1, 1) * 0.5 + 0.5;
    const vNorm = clamp((1.725 - sy) / 0.295, 0, 1);
    return [lerp(0.025, 0.475, uNorm), lerp(0.16, 0.485, vNorm), theta];
  }

  if (region === AnatomicalRegion.BodySkin) {
    // Body Skin, Neck, Arms & 5-Finger Hands chart: u in [0.52, 0.98], v in [0.02, 0.48]
    if (Math.abs(sx) > 0.165 && sy > 0.84) {
      // Arms & Hands planar-unfolded sub-strip: u in [0.53, 0.97], v in [0.03, 0.24]
      const sideOffset = sx >= 0 ? 0.53 : 0.76;
      const armSpan = clamp((Math.abs(sx) - 0.165) / 0.43, 0, 1);
      const zWrap = clamp((sz + 0.07) / 0.2, 0, 1);
      const u = sideOffset + armSpan * 0.21;
      const v = lerp(0.03, 0.24, zWrap);
      return [u, v, 0];
    }
    const theta = Math.atan2(sx, sz);
    const uNorm = clamp(theta / Math.PI, -1, 1) * 0.5 + 0.5;
    const vNorm = clamp((1.54 - sy) / 1.54, 0, 1);
    return [lerp(0.525, 0.975, uNorm), lerp(0.255, 0.485, vNorm), theta];
  }

  if (
    region === AnatomicalRegion.SilkGown ||
    region === AnatomicalRegion.GownGoldTrim
  ) {
    // Flowing Silk Gown & Gold Trim chart: u in [0.02, 0.56], v in [0.52, 0.98]
    const theta = Math.atan2(sx, sz);
    const uNorm = clamp(theta / Math.PI, -1, 1) * 0.5 + 0.5;
    const vNorm = clamp((1.41 - sy) / 1.41, 0, 1);
    return [lerp(0.025, 0.555, uNorm), lerp(0.525, 0.975, vNorm), theta];
  }

  // Twin Front Braids, Back Hair & Royal Circlet: u in [0.60, 0.98], v in [0.52, 0.98]
  if (region === AnatomicalRegion.RoyalCirclet) {
    const theta = Math.atan2(sx, sz);
    const uNorm = clamp(theta / Math.PI, -1, 1) * 0.5 + 0.5;
    return [lerp(0.61, 0.97, uNorm), 0.545, theta];
  }
  if (region === AnatomicalRegion.LeftBraid) {
    const vNorm = clamp((1.63 - sy) / 0.65, 0, 1);
    const uLocal = clamp((sx - 0.04) / 0.09, 0, 1);
    return [lerp(0.605, 0.715, uLocal), lerp(0.58, 0.97, vNorm), 0];
  }
  if (region === AnatomicalRegion.RightBraid) {
    const vNorm = clamp((1.63 - sy) / 0.65, 0, 1);
    const uLocal = clamp((-sx - 0.04) / 0.09, 0, 1);
    return [lerp(0.73, 0.84, uLocal), lerp(0.58, 0.97, vNorm), 0];
  }
  // BackHair
  const uBack = clamp(sx / 0.18, -1, 1) * 0.5 + 0.5;
  const vBack = clamp((1.7 - sy) / 0.78, 0, 1);
  return [lerp(0.855, 0.975, uBack), lerp(0.58, 0.97, vBack), 0];
}

/**
 * Automatic non-overlapping multi-chart UV unwrapper.
 * Splits UV seam vertices cleanly across chart boundaries and cylindrical -Z wrap seams
 * so no triangle ever stretches across atlas islands.
 */
export function unwrapCharacterMeshUvs(
  mesh: Pick<ForgedOrganicMesh, 'positions' | 'normals' | 'regions' | 'indices'>,
  heightM: number
): UnwrappedCharacterMesh {
  const heightScale = clamp(heightM / 1.74, 0.82, 1.25);
  const vCount = mesh.positions.length / 3;

  const outPos: number[] = Array.from(mesh.positions);
  const outNorm: number[] = Array.from(mesh.normals);
  const outReg: number[] = Array.from(mesh.regions);
  const outUvs: number[] = new Array(vCount * 2);
  const thetas = new Float32Array(vCount);
  const groups = new Uint8Array(vCount);

  for (let i = 0; i < vCount; i++) {
    const r = mesh.regions[i]! as AnatomicalRegionId;
    const [u, v, th] = computeRawVertexUv(
      mesh.positions[i * 3]!,
      mesh.positions[i * 3 + 1]!,
      mesh.positions[i * 3 + 2]!,
      r,
      heightScale
    );
    outUvs[i * 2] = u;
    outUvs[i * 2 + 1] = v;
    thetas[i] = th;
    groups[i] = getChartGroup(r);
  }

  const outIdx = new Uint32Array(mesh.indices.length);
  const seamCloneCache = new Map<string, number>();

  const cloneVertexWithUv = (
    origIdx: number,
    u: number,
    v: number,
    targetRegion: number
  ): number => {
    const key = `${origIdx}:${targetRegion}:${Math.round(u * 4096)}:${Math.round(v * 4096)}`;
    const cached = seamCloneCache.get(key);
    if (cached !== undefined) return cached;
    const nid = outReg.length;
    outPos.push(
      mesh.positions[origIdx * 3]!,
      mesh.positions[origIdx * 3 + 1]!,
      mesh.positions[origIdx * 3 + 2]!
    );
    outNorm.push(
      mesh.normals[origIdx * 3]!,
      mesh.normals[origIdx * 3 + 1]!,
      mesh.normals[origIdx * 3 + 2]!
    );
    outReg.push(mesh.regions[origIdx]!);
    outUvs.push(clamp(u, 0.001, 0.999), clamp(v, 0.001, 0.999));
    seamCloneCache.set(key, nid);
    return nid;
  };

  for (let t = 0; t < mesh.indices.length; t += 3) {
    const i0 = mesh.indices[t]!;
    const i1 = mesh.indices[t + 1]!;
    const i2 = mesh.indices[t + 2]!;

    const g0 = groups[i0]!;
    const g1 = groups[i1]!;
    const g2 = groups[i2]!;

    // Dominant chart region of triangle
    const domReg = mesh.regions[i0]! as AnatomicalRegionId;
    const domGroup = g0;

    const triOrig = [i0, i1, i2];
    const triU = [0, 0, 0];
    const triV = [0, 0, 0];
    const triTh = [0, 0, 0];
    let needsClone = false;

    for (let k = 0; k < 3; k++) {
      const vi = triOrig[k]!;
      if (groups[vi] !== domGroup) {
        needsClone = true;
        const [u, v, th] = computeRawVertexUv(
          mesh.positions[vi * 3]!,
          mesh.positions[vi * 3 + 1]!,
          mesh.positions[vi * 3 + 2]!,
          domReg,
          heightScale
        );
        triU[k] = u;
        triV[k] = v;
        triTh[k] = th;
      } else {
        triU[k] = outUvs[vi * 2]!;
        triV[k] = outUvs[vi * 2 + 1]!;
        triTh[k] = thetas[vi]!;
      }
    }

    // Check azimuthal -Z wrap seam (where one vertex has theta near +PI and another near -PI)
    const maxU = Math.max(triU[0]!, triU[1]!, triU[2]!);
    const minU = Math.min(triU[0]!, triU[1]!, triU[2]!);
    const chartSpan =
      domGroup === 1 ? 0.45 : domGroup === 3 ? 0.53 : domGroup === 2 ? 0.45 : 0;

    if (chartSpan > 0 && maxU - minU > chartSpan * 0.62) {
      needsClone = true;
      for (let k = 0; k < 3; k++) {
        if (triU[k]! - minU < chartSpan * 0.35) {
          triU[k] = Math.min(0.995, triU[k]! + chartSpan);
        }
      }
    }

    if (!needsClone) {
      outIdx[t] = i0;
      outIdx[t + 1] = i1;
      outIdx[t + 2] = i2;
    } else {
      for (let k = 0; k < 3; k++) {
        const vi = triOrig[k]!;
        if (
          groups[vi] === domGroup &&
          Math.abs(triU[k]! - outUvs[vi * 2]!) < 1e-5 &&
          Math.abs(triV[k]! - outUvs[vi * 2 + 1]!) < 1e-5
        ) {
          outIdx[t + k] = vi;
        } else {
          outIdx[t + k] = cloneVertexWithUv(vi, triU[k]!, triV[k]!, domReg);
        }
      }
    }
  }

  return {
    positions: new Float32Array(outPos),
    normals: new Float32Array(outNorm),
    regions: new Uint8Array(outReg),
    uvs: new Float32Array(outUvs),
    indices: outIdx,
  };
}

export interface DecodedReferenceImage {
  slot: ReferenceViewSlot;
  width: number;
  height: number;
  rgba: Uint8Array;
  camera: ReferenceCameraAlignment;
}

export function resolveReferenceCamera(
  slot: ReferenceViewSlot,
  override?: Partial<ReferenceCameraAlignment>
): ReferenceCameraAlignment {
  const base = DEFAULT_REFERENCE_CAMERAS[slot] ?? DEFAULT_REFERENCE_CAMERAS.front;
  return {
    yawDeg: override?.yawDeg ?? base.yawDeg,
    pitchDeg: override?.pitchDeg ?? base.pitchDeg,
    fovDeg: clamp(override?.fovDeg ?? base.fovDeg, 10, 75),
    offsetX: clamp(override?.offsetX ?? base.offsetX, -1, 1),
    offsetY: clamp(override?.offsetY ?? base.offsetY, -1, 1),
    scale: clamp(override?.scale ?? base.scale, 0.25, 4),
  };
}

/**
 * Decodes 1 to 4 user reference images from raw RGBA buffers or browser DataURLs.
 */
export async function decodeReferenceImages(
  inputs?: CharacterReferenceImageInput[]
): Promise<DecodedReferenceImage[]> {
  if (!inputs || inputs.length === 0) return [];
  const out: DecodedReferenceImage[] = [];

  for (const item of inputs.slice(0, 4)) {
    const resolvedSlot: ReferenceViewSlot = item.slot ?? item.view ?? 'front';
    const imageLabel = item.name
      ? `"${item.name}" (slot: ${resolvedSlot})`
      : `slot "${resolvedSlot}"`;
    const camera = resolveReferenceCamera(resolvedSlot, item.camera);

    if (item.rgbaPixels !== undefined) {
      const w = item.width;
      const h = item.height;
      if (
        typeof w !== 'number' ||
        typeof h !== 'number' ||
        !Number.isInteger(w) ||
        !Number.isInteger(h) ||
        w <= 0 ||
        h <= 0
      ) {
        throw new Error(
          `Invalid reference image ${imageLabel}: width (${String(w)}) and height (${String(h)}) must be positive integers.`
        );
      }
      const requiredBytes = w * h * 4;
      if (item.rgbaPixels.length < requiredBytes) {
        throw new Error(
          `Invalid reference image ${imageLabel}: rgbaPixels length (${item.rgbaPixels.length}) is smaller than required ${requiredBytes} bytes for ${w}x${h} RGBA.`
        );
      }
      out.push({
        slot: resolvedSlot,
        width: w,
        height: h,
        rgba:
          item.rgbaPixels instanceof Uint8Array
            ? item.rgbaPixels
            : new Uint8Array(
                item.rgbaPixels.buffer,
                item.rgbaPixels.byteOffset,
                item.rgbaPixels.byteLength
              ),
        camera,
      });
      continue;
    }

    if (item.dataUrl && item.dataUrl.trim().length > 0) {
      if (typeof document === 'undefined' || typeof Image === 'undefined') {
        throw new Error(
          `Failed to decode reference image ${imageLabel}: browser Image/Canvas APIs are unavailable for dataUrl decoding.`
        );
      }
      try {
        const decoded = await new Promise<{
          width: number;
          height: number;
          rgba: Uint8Array;
        }>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            try {
              const w = Math.min(2048, Math.max(1, img.naturalWidth || img.width));
              const h = Math.min(2048, Math.max(1, img.naturalHeight || img.height));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                reject(
                  new Error(
                    `Failed to decode reference image ${imageLabel}: unable to acquire 2D canvas context.`
                  )
                );
                return;
              }
              ctx.drawImage(img, 0, 0, w, h);
              const data = ctx.getImageData(0, 0, w, h).data;
              resolve({
                width: w,
                height: h,
                rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
              });
            } catch (err) {
              reject(err instanceof Error ? err : new Error(String(err)));
            }
          };
          img.onerror = () =>
            reject(
              new Error(
                `Failed to decode reference image ${imageLabel}: image failed to load or dataUrl is corrupt.`
              )
            );
          img.src = item.dataUrl!;
        });

        out.push({
          slot: resolvedSlot,
          width: decoded.width,
          height: decoded.height,
          rgba: decoded.rgba,
          camera,
        });
        continue;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (reason.includes(imageLabel)) {
          throw err instanceof Error ? err : new Error(reason);
        }
        throw new Error(
          `Failed to decode reference image ${imageLabel}: ${reason}`
        );
      }
    }

    throw new Error(
      `Invalid reference image ${imageLabel}: must provide either valid rgbaPixels with dimensions or a non-empty dataUrl.`
    );
  }

  return out;
}

/**
 * Projects a 3D surface point & normal into a calibrated ReferenceCameraAlignment view,
 * returning normalized image UV [0..1]^2 and angular visibility weight.
 */
export function projectSurfacePointToReferenceView(
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  camera: ReferenceCameraAlignment,
  heightM: number
): { imgU: number; imgV: number; weight: number } {
  const yaw = (camera.yawDeg * Math.PI) / 180;
  const pitch = (camera.pitchDeg * Math.PI) / 180;
  const fov = (camera.fovDeg * Math.PI) / 180;

  // Camera orbits character center (0, heightM * 0.51, 0); yaw=0 sits on +Z looking toward -Z
  const dirX = Math.sin(yaw) * Math.cos(pitch);
  const dirY = Math.sin(pitch);
  const dirZ = Math.cos(yaw) * Math.cos(pitch);

  const facing = nx * dirX + ny * dirY + nz * dirZ;
  if (facing <= 0.12) {
    return { imgU: 0, imgV: 0, weight: 0 };
  }

  const halfSpan = heightM * 0.54;
  const camDist = halfSpan / Math.max(0.08, Math.tan(fov * 0.5));
  const targetY = heightM * 0.51;

  const camX = dirX * camDist;
  const camY = targetY + dirY * camDist;
  const camZ = dirZ * camDist;

  // Camera basis: forward = -dir, right = cross(up, dir), camUp = cross(dir, right)
  let rx = dirZ;
  let ry = 0;
  let rz = -dirX;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  rz /= rLen;

  const ux = dirY * rz - dirZ * ry;
  const uy = dirZ * rx - dirX * rz;
  const uz = dirX * ry - dirY * rx;

  const vx = px - camX;
  const vy = py - camY;
  const vz = pz - camZ;

  const depth = -(vx * dirX + vy * dirY + vz * dirZ);
  if (depth <= 0.05) {
    return { imgU: 0, imgV: 0, weight: 0 };
  }

  const tanHalf = Math.tan(fov * 0.5);
  const ndcX =
    ((vx * rx + vy * ry + vz * rz) / (depth * tanHalf)) * camera.scale +
    camera.offsetX;
  const ndcY =
    ((vx * ux + vy * uy + vz * uz) / (depth * tanHalf)) * camera.scale +
    camera.offsetY;

  const imgU = ndcX * 0.5 + 0.5;
  const imgV = 0.5 - ndcY * 0.5;

  if (imgU < 0.002 || imgU > 0.998 || imgV < 0.002 || imgV > 0.998) {
    return { imgU, imgV, weight: 0 };
  }

  // Smooth edge vignette + normal incidence power weight
  const borderFade =
    clamp(Math.min(imgU, 1 - imgU) * 14, 0, 1) *
    clamp(Math.min(imgV, 1 - imgV) * 14, 0, 1);
  const weight = Math.pow((facing - 0.12) / 0.88, 2.2) * borderFade;
  return { imgU, imgV, weight };
}

function sampleBilinearRgba(
  img: DecodedReferenceImage,
  u: number,
  v: number
): [number, number, number, number] {
  const fx = clamp(u, 0, 1) * (img.width - 1);
  const fy = clamp(v, 0, 1) * (img.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const idx00 = (y0 * img.width + x0) * 4;
  const idx10 = (y0 * img.width + x1) * 4;
  const idx01 = (y1 * img.width + x0) * 4;
  const idx11 = (y1 * img.width + x1) * 4;

  const out: [number, number, number, number] = [0, 0, 0, 255];
  for (let c = 0; c < 4; c++) {
    const top = lerp(img.rgba[idx00 + c]!, img.rgba[idx10 + c]!, tx);
    const bot = lerp(img.rgba[idx01 + c]!, img.rgba[idx11 + c]!, tx);
    out[c] = lerp(top, bot, ty);
  }
  return out;
}

// ============================================================================
// ISOMORPHIC PNG ENCODER (Works identically in Browser Vite & Node tsx tests)
// ============================================================================
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start = 0, len = bytes.length - start): number {
  let c = 0xffffffff;
  const end = start + len;
  for (let i = start; i < end; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  let i = 0;
  const len = bytes.length;
  while (i < len) {
    const chunkEnd = Math.min(len, i + 5550);
    for (; i < chunkEnd; i++) {
      a += bytes[i]!;
      b += a;
    }
    a %= MOD;
    b %= MOD;
  }
  return ((b << 16) | a) >>> 0;
}

async function zlibCompressIsomorphic(raw: Uint8Array): Promise<Uint8Array> {
  // Fast native C++ deflate via Web CompressionStream (supported in Node 20+ and modern browsers)
  const CS = (globalThis as unknown as {
    CompressionStream?: new (format: string) => {
      writable: WritableStream<Uint8Array>;
      readable: ReadableStream<Uint8Array>;
    };
  }).CompressionStream;

  if (typeof CS === 'function') {
    try {
      const cs = new CS('deflate');
      const writer = cs.writable.getWriter();
      const writePromise = writer
        .write(raw)
        .then(() => writer.close());

      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = cs.readable.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
      await writePromise;
      const merged = new Uint8Array(total);
      let off = 0;
      for (const ch of chunks) {
        merged.set(ch, off);
        off += ch.byteLength;
      }
      return merged;
    } catch {
      // Fall through to pure-TS RFC-1950 stored blocks
    }
  }

  // Fallback: Pure-TypeScript RFC-1950 zlib stream with RFC-1951 uncompressed BTYPE=00 blocks
  const MAX_BLOCK = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let srcOff = 0;

  for (let b = 0; b < numBlocks; b++) {
    const isLast = b === numBlocks - 1;
    const blockLen = Math.min(MAX_BLOCK, raw.length - srcOff);
    out[pos++] = isLast ? 0x01 : 0x00;
    out[pos++] = blockLen & 0xff;
    out[pos++] = (blockLen >>> 8) & 0xff;
    const nlen = ~blockLen & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(srcOff, srcOff + blockLen), pos);
    pos += blockLen;
    srcOff += blockLen;
  }

  const ad = adler32(raw);
  out[pos++] = (ad >>> 24) & 0xff;
  out[pos++] = (ad >>> 16) & 0xff;
  out[pos++] = (ad >>> 8) & 0xff;
  out[pos++] = ad & 0xff;
  return out;
}

export async function encodeRgbaToPngBytes(
  rgba: Uint8Array,
  width: number,
  height: number
): Promise<Uint8Array> {
  const rowBytes = width * 4;
  // Filter type 1 (Sub filter) dramatically compresses smooth gradients & 2048^2 skin/silk charts!
  const filtered = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const dstRow = y * (rowBytes + 1);
    const srcRow = y * rowBytes;
    filtered[dstRow] = 1; // PNG Sub filter
    for (let x = 0; x < rowBytes; x++) {
      const cur = rgba[srcRow + x]!;
      const left = x >= 4 ? rgba[srcRow + x - 4]! : 0;
      filtered[dstRow + 1 + x] = (cur - left) & 0xff;
    }
  }

  const idatPayload = await zlibCompressIsomorphic(filtered);

  const totalLen = 8 + (12 + 13) + (12 + idatPayload.length) + 12;
  const png = new Uint8Array(totalLen);
  const view = new DataView(png.buffer);

  // PNG 8-byte signature
  png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  let off = 8;

  const writeChunk = (typeAscii: string, data: Uint8Array) => {
    view.setUint32(off, data.length, false);
    png[off + 4] = typeAscii.charCodeAt(0);
    png[off + 5] = typeAscii.charCodeAt(1);
    png[off + 6] = typeAscii.charCodeAt(2);
    png[off + 7] = typeAscii.charCodeAt(3);
    png.set(data, off + 8);
    const crc = crc32(png, off + 4, 4 + data.length);
    view.setUint32(off + 8 + data.length, crc, false);
    off += 12 + data.length;
  };

  // IHDR
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth 8
  ihdr[9] = 6; // color type 6 = RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  writeChunk('IHDR', ihdr);
  writeChunk('IDAT', idatPayload);
  writeChunk('IEND', new Uint8Array(0));

  return png;
}

function uint8ToBase64DataUrl(bytes: Uint8Array, mime: string): string {
  if (typeof Buffer !== 'undefined') {
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  }
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return `data:${mime};base64,${btoa(bin)}`;
}

/**
 * Synthesizes high-detail 2048x2048 base anatomical & fabric UV charts and projects
 * 1 to 4 user reference images (front, side, back, three_quarter) using calibrated camera alignments.
 */
export async function bakeCharacterAlbedo2048(options: {
  mesh: UnwrappedCharacterMesh;
  params: CharacterSculptParams;
  referenceImages?: CharacterReferenceImageInput[];
  textureSize?: number;
}): Promise<{
  width: number;
  height: number;
  rgbaPixels: Uint8Array;
  pngBytes: Uint8Array;
  previewDataUrl: string;
  projectedViews: ReferenceViewSlot[];
}> {
  const size = clamp(Math.round(options.textureSize ?? 2048), 512, 4096, 2048);
  const { mesh, params } = options;
  const rgba = new Uint8Array(size * size * 4);

  const skinRgb = parseHexRgb(params.skinToneHex);
  const silkRgb = parseHexRgb(params.gownSilkHex);
  const trimRgb = parseHexRgb(params.gownTrimHex);
  const hairRgb = parseHexRgb(params.hairHex);
  const irisRgb = parseHexRgb(params.eyeIrisHex);
  const lipRgb: [number, number, number] = [
    clamp(Math.round(skinRgb[0] * 0.84 + 28), 90, 235),
    clamp(Math.round(skinRgb[1] * 0.52 + 12), 45, 165),
    clamp(Math.round(skinRgb[2] * 0.58 + 18), 55, 175),
  ];

  // Step 1: Paint full 2048x2048 multi-chart base materials with rich micro-texture so UV islands have clean padding
  for (let py = 0; py < size; py++) {
    const v = py / (size - 1);
    for (let px = 0; px < size; px++) {
      const u = px / (size - 1);
      const dst = (py * size + px) * 4;

      let r = skinRgb[0];
      let g = skinRgb[1];
      let b = skinRgb[2];

      if (v < 0.5 && u < 0.5) {
        if (v < 0.155 && u > 0.36) {
          // Eyeball chart: sclera, limbal ring, emerald-teal iris fibers, dark pupil, dual catchlights
          const isLeft = u < 0.428;
          const cu = isLeft ? 0.395 : 0.46;
          const cv = 0.085;
          const dx = (u - cu) / 0.024;
          const dy = (v - cv) / 0.048;
          const rad = Math.hypot(dx, dy);
          if (rad < 0.27) {
            // Deep dark pupil
            r = 12;
            g = 15;
            b = 20;
          } else if (rad < 0.68) {
            // Iris with radial striations & dark limbal ring
            const ang = Math.atan2(dy, dx);
            const fiber = 0.86 + 0.18 * Math.sin(ang * 26) * Math.cos(rad * 18);
            const limbal = rad > 0.56 ? lerp(1, 0.28, (rad - 0.56) / 0.12) : 1;
            r = clamp(Math.round(irisRgb[0] * fiber * limbal), 0, 255);
            g = clamp(Math.round(irisRgb[1] * fiber * limbal), 0, 255);
            b = clamp(Math.round(irisRgb[2] * fiber * limbal), 0, 255);
          } else {
            // Warm off-white sclera with subtle eyelid shadow
            const shade = clamp(0.96 - rad * 0.14, 0.72, 0.94);
            r = Math.round(232 * shade);
            g = Math.round(226 * shade);
            b = Math.round(222 * shade);
          }
          // Specular cornea catchlight
          if (Math.hypot(dx + 0.16, dy + 0.17) < 0.085) {
            r = 252;
            g = 253;
            b = 255;
          }
        } else {
          // FaceSkin & Cheek Blush + Sculpted Elven Brow Arch & Upper Lash Line
          const faceCenterDist = Math.abs(u - 0.25);
          const cheekBlush =
            Math.exp(-(((u - 0.195) / 0.042) ** 2 + ((v - 0.315) / 0.042) ** 2)) +
            Math.exp(-(((u - 0.305) / 0.042) ** 2 + ((v - 0.315) / 0.042) ** 2));
          // Brow arches in UV space around u=0.215 / 0.285, v=0.268
          const browMask =
            Math.exp(-(((u - 0.214) / 0.024) ** 2 + ((v - (0.268 - (u - 0.205) * 0.18)) / 0.0065) ** 2)) +
            Math.exp(-(((u - 0.286) / 0.024) ** 2 + ((v - (0.268 + (u - 0.295) * 0.18)) / 0.0065) ** 2));
          // Upper lash / orbital shadow around u=0.218 / 0.282, v=0.288
          const lashMask =
            Math.exp(-(((u - 0.218) / 0.018) ** 2 + ((v - 0.289) / 0.005) ** 2)) +
            Math.exp(-(((u - 0.282) / 0.018) ** 2 + ((v - 0.289) / 0.005) ** 2));
          const browDark = clamp(browMask * 0.52 + lashMask * 0.62, 0, 0.72);
          const poreMicro = 0.985 + 0.015 * Math.sin(px * 0.37) * Math.cos(py * 0.41);
          const baseR = clamp(Math.round((skinRgb[0] + cheekBlush * 16) * poreMicro), 0, 255);
          const baseG = clamp(Math.round((skinRgb[1] - cheekBlush * 12 - faceCenterDist * 6) * poreMicro), 0, 255);
          const baseB = clamp(Math.round((skinRgb[2] - cheekBlush * 10) * poreMicro), 0, 255);
          const browR = Math.round(hairRgb[0] * 0.42);
          const browG = Math.round(hairRgb[1] * 0.36);
          const browB = Math.round(hairRgb[2] * 0.3);
          r = clamp(Math.round(lerp(baseR, browR, browDark)), 0, 255);
          g = clamp(Math.round(lerp(baseG, browG, browDark)), 0, 255);
          b = clamp(Math.round(lerp(baseB, browB, browDark)), 0, 255);
        }
      } else if (v < 0.5 && u >= 0.5) {
        // BodySkin chart
        const grad = 0.96 + 0.04 * (1 - v * 2);
        r = clamp(Math.round(skinRgb[0] * grad), 0, 255);
        g = clamp(Math.round(skinRgb[1] * grad), 0, 255);
        b = clamp(Math.round(skinRgb[2] * grad), 0, 255);
      } else if (v >= 0.5 && u < 0.58) {
        // Flowing Silk Gown weave + subtle vertical sheen + gold hem border
        const weave =
          0.95 +
          0.05 * Math.sin(u * 420) * Math.cos(v * 420) +
          0.07 * Math.sin(u * 44);
        if (v > 0.955 || (v > 0.64 && v < 0.662)) {
          // Gold embroidery trim band
          const fil = 0.88 + 0.16 * Math.sin(u * 260) * Math.sin(v * 340);
          r = clamp(Math.round(trimRgb[0] * fil), 0, 255);
          g = clamp(Math.round(trimRgb[1] * fil), 0, 255);
          b = clamp(Math.round(trimRgb[2] * fil), 0, 255);
        } else {
          r = clamp(Math.round(silkRgb[0] * weave), 0, 255);
          g = clamp(Math.round(silkRgb[1] * weave), 0, 255);
          b = clamp(Math.round(silkRgb[2] * weave), 0, 255);
        }
      } else {
        // Woven Twin Braids, Back Hair & Royal Circlet
        if (v < 0.565) {
          const sheen = 0.92 + 0.14 * Math.cos(u * 90);
          r = clamp(Math.round(trimRgb[0] * sheen), 0, 255);
          g = clamp(Math.round(trimRgb[1] * sheen), 0, 255);
          b = clamp(Math.round(trimRgb[2] * sheen), 0, 255);
        } else {
          const strand =
            0.86 +
            0.14 * Math.sin(u * 620 + Math.sin(v * 85) * 2.4) +
            0.07 * Math.cos(v * 95);
          r = clamp(Math.round(hairRgb[0] * strand), 0, 255);
          g = clamp(Math.round(hairRgb[1] * strand), 0, 255);
          b = clamp(Math.round(hairRgb[2] * strand), 0, 255);
        }
      }

      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = 255;
    }
  }

  const decodedRefs = await decodeReferenceImages(options.referenceImages);
  const projectedViews = decodedRefs.map((d) => d.slot);

  // Step 2: Rasterize UV triangles to paint exact region details (Lips, Gold Trim)
  // AND project 1 to 4 camera-aligned reference images directly onto the 3D surface texels!
  const { positions, normals, regions, uvs, indices } = mesh;

  for (let t = 0; t < indices.length; t += 3) {
    const i0 = indices[t]!;
    const i1 = indices[t + 1]!;
    const i2 = indices[t + 2]!;

    const r0 = regions[i0]! as AnatomicalRegionId;
    if (r0 === AnatomicalRegion.EyeBall) {
      // Preserve crisp 2048^2 iris fibers, pupil, limbal ring, and specular catchlight on eyeballs
      continue;
    }
    const needsVertexRaster =
      decodedRefs.length > 0 ||
      r0 === AnatomicalRegion.Lips ||
      r0 === AnatomicalRegion.GownGoldTrim ||
      r0 === AnatomicalRegion.RoyalCirclet;

    if (!needsVertexRaster) continue;

    const u0 = uvs[i0 * 2]! * (size - 1);
    const v0 = uvs[i0 * 2 + 1]! * (size - 1);
    const u1 = uvs[i1 * 2]! * (size - 1);
    const v1 = uvs[i1 * 2 + 1]! * (size - 1);
    const u2 = uvs[i2 * 2]! * (size - 1);
    const v2 = uvs[i2 * 2 + 1]! * (size - 1);

    const minX = Math.max(0, Math.floor(Math.min(u0, u1, u2) - 1));
    const maxX = Math.min(size - 1, Math.ceil(Math.max(u0, u1, u2) + 1));
    const minY = Math.max(0, Math.floor(Math.min(v0, v1, v2) - 1));
    const maxY = Math.min(size - 1, Math.ceil(Math.max(v0, v1, v2) + 1));

    // Skip degenerate or huge wrap-artifact triangles
    if (maxX - minX > size * 0.65 || maxY - minY > size * 0.65) continue;

    const denom = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2);
    if (Math.abs(denom) < 1e-5) continue;
    const invDenom = 1 / denom;

    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        let w0 = ((v1 - v2) * (px - u2) + (u2 - u1) * (py - v2)) * invDenom;
        let w1 = ((v2 - v0) * (px - u2) + (u0 - u2) * (py - v2)) * invDenom;
        let w2 = 1 - w0 - w1;

        // 1px conservative dilation margin to eliminate UV seam bleed
        if (w0 < -0.06 || w1 < -0.06 || w2 < -0.06) continue;
        w0 = clamp(w0, 0, 1);
        w1 = clamp(w1, 0, 1);
        w2 = clamp(w2, 0, 1);
        const wSum = w0 + w1 + w2 || 1;
        w0 /= wSum;
        w1 /= wSum;
        w2 /= wSum;

        const dst = (py * size + px) * 4;

        if (r0 === AnatomicalRegion.Lips) {
          const ny =
            normals[i0 * 3 + 1]! * w0 +
            normals[i1 * 3 + 1]! * w1 +
            normals[i2 * 3 + 1]! * w2;
          const sheen = clamp(0.88 + ny * 0.16, 0.72, 1.08);
          rgba[dst] = clamp(Math.round(lipRgb[0] * sheen), 0, 255);
          rgba[dst + 1] = clamp(Math.round(lipRgb[1] * sheen), 0, 255);
          rgba[dst + 2] = clamp(Math.round(lipRgb[2] * sheen), 0, 255);
        } else if (
          r0 === AnatomicalRegion.GownGoldTrim ||
          r0 === AnatomicalRegion.RoyalCirclet
        ) {
          rgba[dst] = trimRgb[0];
          rgba[dst + 1] = trimRgb[1];
          rgba[dst + 2] = trimRgb[2];
        }

        if (decodedRefs.length > 0) {
          const wx =
            positions[i0 * 3]! * w0 +
            positions[i1 * 3]! * w1 +
            positions[i2 * 3]! * w2;
          const wy =
            positions[i0 * 3 + 1]! * w0 +
            positions[i1 * 3 + 1]! * w1 +
            positions[i2 * 3 + 1]! * w2;
          const wz =
            positions[i0 * 3 + 2]! * w0 +
            positions[i1 * 3 + 2]! * w1 +
            positions[i2 * 3 + 2]! * w2;

          let nx =
            normals[i0 * 3]! * w0 +
            normals[i1 * 3]! * w1 +
            normals[i2 * 3]! * w2;
          let ny =
            normals[i0 * 3 + 1]! * w0 +
            normals[i1 * 3 + 1]! * w1 +
            normals[i2 * 3 + 1]! * w2;
          let nz =
            normals[i0 * 3 + 2]! * w0 +
            normals[i1 * 3 + 2]! * w1 +
            normals[i2 * 3 + 2]! * w2;
          const nLen = Math.hypot(nx, ny, nz) || 1;
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;

          let accR = 0;
          let accG = 0;
          let accB = 0;
          let accW = 0;

          for (const refImg of decodedRefs) {
            const proj = projectSurfacePointToReferenceView(
              wx,
              wy,
              wz,
              nx,
              ny,
              nz,
              refImg.camera,
              params.heightM
            );
            if (proj.weight <= 1e-4) continue;
            const [sr, sg, sb, sa] = sampleBilinearRgba(
              refImg,
              proj.imgU,
              proj.imgV
            );
            const alphaW = proj.weight * (sa / 255);
            if (alphaW <= 1e-4) continue;
            accR += sr * alphaW;
            accG += sg * alphaW;
            accB += sb * alphaW;
            accW += alphaW;
          }

          if (accW > 1e-3) {
            const projR = accR / accW;
            const projG = accG / accW;
            const projB = accB / accW;
            const regionMaxBlend =
              r0 === AnatomicalRegion.Lips ||
              r0 === AnatomicalRegion.RoyalCirclet ||
              r0 === AnatomicalRegion.GownGoldTrim
                ? 0.42
                : 0.88;
            const blend = clamp(accW * 1.25, 0, regionMaxBlend);
            rgba[dst] = clamp(
              Math.round(lerp(rgba[dst]!, projR, blend)),
              0,
              255
            );
            rgba[dst + 1] = clamp(
              Math.round(lerp(rgba[dst + 1]!, projG, blend)),
              0,
              255
            );
            rgba[dst + 2] = clamp(
              Math.round(lerp(rgba[dst + 2]!, projB, blend)),
              0,
              255
            );
          }
        }
      }
    }
  }

  const pngBytes = await encodeRgbaToPngBytes(rgba, size, size);

  // Build compact 512x512 PNG preview DataURL for fast UI inspection without copying 16MB strings in React state
  const prevSize = Math.min(512, size);
  const step = size / prevSize;
  const prevRgba = new Uint8Array(prevSize * prevSize * 4);
  for (let y = 0; y < prevSize; y++) {
    const sy = Math.min(size - 1, Math.floor(y * step));
    for (let x = 0; x < prevSize; x++) {
      const sx = Math.min(size - 1, Math.floor(x * step));
      const sOff = (sy * size + sx) * 4;
      const dOff = (y * prevSize + x) * 4;
      prevRgba[dOff] = rgba[sOff]!;
      prevRgba[dOff + 1] = rgba[sOff + 1]!;
      prevRgba[dOff + 2] = rgba[sOff + 2]!;
      prevRgba[dOff + 3] = 255;
    }
  }
  const prevPng = await encodeRgbaToPngBytes(prevRgba, prevSize, prevSize);
  const previewDataUrl = uint8ToBase64DataUrl(prevPng, 'image/png');

  return {
    width: size,
    height: size,
    rgbaPixels: rgba,
    pngBytes,
    previewDataUrl,
    projectedViews,
  };
}
