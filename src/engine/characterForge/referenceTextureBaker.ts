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

const STRICT_HEX_COLOR_PATTERN = /^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function parseHexRgb(hex: string): [number, number, number] {
  if (typeof hex !== 'string') {
    throw new Error(
      `Invalid hex color: expected a 3-digit or 6-digit hex string (received ${String(hex)}).`
    );
  }
  const trimmed = hex.trim();
  if (!STRICT_HEX_COLOR_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid hex color "${hex}": expected a 3-digit or 6-digit hex string (e.g. "#174866" or "#abc").`
    );
  }
  const clean = trimmed.replace(/^#/, '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0]! + clean[0]!, 16),
      parseInt(clean[1]! + clean[1]!, 16),
      parseInt(clean[2]! + clean[2]!, 16),
    ];
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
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
  if (
    typeof slot !== 'string' ||
    !Object.prototype.hasOwnProperty.call(DEFAULT_REFERENCE_CAMERAS, slot)
  ) {
    throw new Error(
      `Unknown reference view slot "${String(slot)}": expected one of ${Object.keys(DEFAULT_REFERENCE_CAMERAS).join(', ')}.`
    );
  }
  const base = DEFAULT_REFERENCE_CAMERAS[slot];
  if (override !== undefined && override !== null) {
    const overrideFields: ReadonlyArray<keyof ReferenceCameraAlignment> = [
      'yawDeg',
      'pitchDeg',
      'fovDeg',
      'offsetX',
      'offsetY',
      'scale',
    ];
    for (const field of overrideFields) {
      const val = override[field];
      if (val !== undefined && !Number.isFinite(val)) {
        throw new Error(
          `Invalid reference camera override for slot "${slot}": "${field}" must be a finite number (received ${String(val)}).`
        );
      }
    }
  }
  return {
    yawDeg: override?.yawDeg ?? base.yawDeg,
    pitchDeg: clamp(override?.pitchDeg ?? base.pitchDeg, -89, 89, base.pitchDeg),
    fovDeg: clamp(override?.fovDeg ?? base.fovDeg, 10, 75, base.fovDeg),
    offsetX: clamp(override?.offsetX ?? base.offsetX, -1, 1, base.offsetX),
    offsetY: clamp(override?.offsetY ?? base.offsetY, -1, 1, base.offsetY),
    scale: clamp(override?.scale ?? base.scale, 0.25, 4, base.scale),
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

  const limitedInputs = inputs.slice(0, 4);
  for (let i = 0; i < limitedInputs.length; i++) {
    const item = limitedInputs[i];
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(
        `Invalid reference image at index ${i}: entry must be an object.`
      );
    }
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

interface PreparedReferenceCamera {
  dirX: number;
  dirY: number;
  dirZ: number;
  camX: number;
  camY: number;
  camZ: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
  tanHalf: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface ReferenceProjectionScratch {
  imgU: number;
  imgV: number;
  weight: number;
}

interface PreparedReferenceView {
  width: number;
  maxX: number;
  maxY: number;
  rgba: Uint8Array;
  camera: PreparedReferenceCamera;
}

function prepareReferenceCamera(
  camera: ReferenceCameraAlignment,
  heightM: number
): PreparedReferenceCamera {
  const yaw = (camera.yawDeg * Math.PI) / 180;
  const pitch = (camera.pitchDeg * Math.PI) / 180;
  const fov = (camera.fovDeg * Math.PI) / 180;

  // Camera orbits character center (0, heightM * 0.51, 0); yaw=0 sits on +Z looking toward -Z
  const dirX = Math.sin(yaw) * Math.cos(pitch);
  const dirY = Math.sin(pitch);
  const dirZ = Math.cos(yaw) * Math.cos(pitch);

  const tanHalf = Math.tan(fov * 0.5);
  const halfSpan = heightM * 0.54;
  const camDist = halfSpan / Math.max(0.08, tanHalf);
  const targetY = heightM * 0.51;

  const camX = dirX * camDist;
  const camY = targetY + dirY * camDist;
  const camZ = dirZ * camDist;

  // Camera basis: forward = -dir, right = cross(up, dir), camUp = cross(dir, right)
  let rx = dirZ;
  const ry = 0;
  let rz = -dirX;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  rz /= rLen;

  const ux = dirY * rz - dirZ * ry;
  const uy = dirZ * rx - dirX * rz;
  const uz = dirX * ry - dirY * rx;

  return {
    dirX,
    dirY,
    dirZ,
    camX,
    camY,
    camZ,
    rx,
    ry,
    rz,
    ux,
    uy,
    uz,
    tanHalf,
    scale: camera.scale,
    offsetX: camera.offsetX,
    offsetY: camera.offsetY,
  };
}

function projectSurfacePointWithPreparedCamera(
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  camera: PreparedReferenceCamera,
  out: ReferenceProjectionScratch
): void {
  const facing = nx * camera.dirX + ny * camera.dirY + nz * camera.dirZ;
  if (facing <= 0.12) {
    out.imgU = 0;
    out.imgV = 0;
    out.weight = 0;
    return;
  }

  const vx = px - camera.camX;
  const vy = py - camera.camY;
  const vz = pz - camera.camZ;

  const depth = -(vx * camera.dirX + vy * camera.dirY + vz * camera.dirZ);
  if (depth <= 0.05) {
    out.imgU = 0;
    out.imgV = 0;
    out.weight = 0;
    return;
  }

  const ndcX =
    ((vx * camera.rx + vy * camera.ry + vz * camera.rz) /
      (depth * camera.tanHalf)) *
      camera.scale +
    camera.offsetX;
  const ndcY =
    ((vx * camera.ux + vy * camera.uy + vz * camera.uz) /
      (depth * camera.tanHalf)) *
      camera.scale +
    camera.offsetY;

  const imgU = ndcX * 0.5 + 0.5;
  const imgV = 0.5 - ndcY * 0.5;

  if (imgU < 0.002 || imgU > 0.998 || imgV < 0.002 || imgV > 0.998) {
    out.imgU = imgU;
    out.imgV = imgV;
    out.weight = 0;
    return;
  }

  // Smooth edge vignette + normal incidence power weight
  const borderFade =
    clamp(Math.min(imgU, 1 - imgU) * 14, 0, 1) *
    clamp(Math.min(imgV, 1 - imgV) * 14, 0, 1);
  const weight = Math.pow((facing - 0.12) / 0.88, 2.2) * borderFade;
  out.imgU = imgU;
  out.imgV = imgV;
  out.weight = weight;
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
  const prepared = prepareReferenceCamera(camera, heightM);
  const out: ReferenceProjectionScratch = { imgU: 0, imgV: 0, weight: 0 };
  projectSurfacePointWithPreparedCamera(px, py, pz, nx, ny, nz, prepared, out);
  return out;
}

function sampleBilinearRgbaInto(
  ref: PreparedReferenceView,
  u: number,
  v: number,
  out: Float64Array
): void {
  const fx = clamp(u, 0, 1) * ref.maxX;
  const fy = clamp(v, 0, 1) * ref.maxY;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(ref.maxX, x0 + 1);
  const y1 = Math.min(ref.maxY, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const width = ref.width;
  const rgba = ref.rgba;
  const idx00 = (y0 * width + x0) * 4;
  const idx10 = (y0 * width + x1) * 4;
  const idx01 = (y1 * width + x0) * 4;
  const idx11 = (y1 * width + x1) * 4;

  out[0] = lerp(
    lerp(rgba[idx00]!, rgba[idx10]!, tx),
    lerp(rgba[idx01]!, rgba[idx11]!, tx),
    ty
  );
  out[1] = lerp(
    lerp(rgba[idx00 + 1]!, rgba[idx10 + 1]!, tx),
    lerp(rgba[idx01 + 1]!, rgba[idx11 + 1]!, tx),
    ty
  );
  out[2] = lerp(
    lerp(rgba[idx00 + 2]!, rgba[idx10 + 2]!, tx),
    lerp(rgba[idx01 + 2]!, rgba[idx11 + 2]!, tx),
    ty
  );
  out[3] = lerp(
    lerp(rgba[idx00 + 3]!, rgba[idx10 + 3]!, tx),
    lerp(rgba[idx01 + 3]!, rgba[idx11 + 3]!, tx),
    ty
  );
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

type NodeZlibDeflateSync = (
  buf: Uint8Array,
  options?: { level?: number }
) => Uint8Array;

let cachedNodeDeflateSync: NodeZlibDeflateSync | null | undefined;

async function getNodeDeflateSync(): Promise<NodeZlibDeflateSync | null> {
  if (cachedNodeDeflateSync !== undefined) {
    return cachedNodeDeflateSync;
  }
  const proc = (
    globalThis as unknown as {
      process?: { versions?: { node?: string } };
    }
  ).process;
  if (typeof proc?.versions?.node !== 'string') {
    cachedNodeDeflateSync = null;
    return null;
  }
  try {
    const nodeZlibSpecifier = 'node:zlib';
    const zlibMod = (await import(/* @vite-ignore */ nodeZlibSpecifier)) as {
      deflateSync?: NodeZlibDeflateSync;
    };
    cachedNodeDeflateSync =
      typeof zlibMod.deflateSync === 'function' ? zlibMod.deflateSync : null;
  } catch {
    cachedNodeDeflateSync = null;
  }
  return cachedNodeDeflateSync;
}

async function zlibCompressIsomorphic(raw: Uint8Array): Promise<Uint8Array> {
  // Fastest path in Node: native C++ zlib deflateSync at level 1 (deterministic, low latency)
  const nodeDeflateSync = await getNodeDeflateSync();
  if (nodeDeflateSync) {
    try {
      const deflated = nodeDeflateSync(raw, { level: 1 });
      return new Uint8Array(
        deflated.buffer,
        deflated.byteOffset,
        deflated.byteLength
      );
    } catch {
      // Fall through to Web CompressionStream / stored blocks
    }
  }

  // Browser & non-Node fallback: native C++ deflate via Web CompressionStream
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

export interface EncodePngOptions {
  opaqueRgb?: boolean;
}

export async function encodeRgbaToPngBytes(
  rgba: Uint8Array,
  width: number,
  height: number,
  options?: EncodePngOptions
): Promise<Uint8Array> {
  const opaqueRgb = options?.opaqueRgb === true;
  const channels = opaqueRgb ? 3 : 4;
  const rowBytes = width * channels;
  const rgbaRowBytes = width * 4;
  // Filter type 1 (Sub filter) dramatically compresses smooth gradients & 2048^2 skin/silk charts!
  const filtered = new Uint8Array((rowBytes + 1) * height);

  if (opaqueRgb) {
    for (let y = 0; y < height; y++) {
      const dstRow = y * (rowBytes + 1);
      const srcRow = y * rgbaRowBytes;
      filtered[dstRow] = 1; // PNG Sub filter
      if (width > 0) {
        let prevR = rgba[srcRow]!;
        let prevG = rgba[srcRow + 1]!;
        let prevB = rgba[srcRow + 2]!;
        let dst = dstRow + 1;
        filtered[dst++] = prevR;
        filtered[dst++] = prevG;
        filtered[dst++] = prevB;
        const srcEnd = srcRow + rgbaRowBytes;
        for (let src = srcRow + 4; src < srcEnd; src += 4) {
          const r = rgba[src]!;
          const g = rgba[src + 1]!;
          const b = rgba[src + 2]!;
          filtered[dst++] = (r - prevR) & 0xff;
          filtered[dst++] = (g - prevG) & 0xff;
          filtered[dst++] = (b - prevB) & 0xff;
          prevR = r;
          prevG = g;
          prevB = b;
        }
      }
    }
  } else {
    for (let y = 0; y < height; y++) {
      const dstRow = y * (rowBytes + 1);
      const srcRow = y * rgbaRowBytes;
      filtered[dstRow] = 1; // PNG Sub filter
      if (width > 0) {
        filtered[dstRow + 1] = rgba[srcRow]!;
        filtered[dstRow + 2] = rgba[srcRow + 1]!;
        filtered[dstRow + 3] = rgba[srcRow + 2]!;
        filtered[dstRow + 4] = rgba[srcRow + 3]!;
        for (let x = 4; x < rowBytes; x++) {
          filtered[dstRow + 1 + x] =
            (rgba[srcRow + x]! - rgba[srcRow + x - 4]!) & 0xff;
        }
      }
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
  ihdr[9] = opaqueRgb ? 2 : 6; // color type 2 = RGB, 6 = RGBA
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
  includePreview?: boolean;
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
  const sizeMinus1 = size - 1;
  const uTable = new Float64Array(size);
  let uEyeStart = -1;
  let uHalfEnd = size;
  let uSilkEnd = size;
  for (let px = 0; px < size; px++) {
    const u = px / sizeMinus1;
    uTable[px] = u;
    if (uEyeStart < 0 && u > 0.36) uEyeStart = px;
    if (uHalfEnd === size && !(u < 0.5)) uHalfEnd = px;
    if (uSilkEnd === size && !(u < 0.58)) uSilkEnd = px;
  }
  if (uEyeStart < 0 || uEyeStart > uHalfEnd) uEyeStart = uHalfEnd;

  // Precomputed column LUTs for FaceSkin (0 <= px < uHalfEnd)
  const sinPoreCol = new Float64Array(uHalfEnd);
  const faceCenterDist6 = new Float64Array(uHalfEnd);
  const cheekDx1Sq = new Float64Array(uHalfEnd);
  const cheekDx2Sq = new Float64Array(uHalfEnd);
  const browDx1Sq = new Float64Array(uHalfEnd);
  const browDx2Sq = new Float64Array(uHalfEnd);
  const browY1Col = new Float64Array(uHalfEnd);
  const browY2Col = new Float64Array(uHalfEnd);
  const lashDx1Sq = new Float64Array(uHalfEnd);
  const lashDx2Sq = new Float64Array(uHalfEnd);
  for (let px = 0; px < uHalfEnd; px++) {
    const u = uTable[px]!;
    sinPoreCol[px] = 0.015 * Math.sin(px * 0.37);
    faceCenterDist6[px] = Math.abs(u - 0.25) * 6;
    const cd1 = (u - 0.195) / 0.042;
    const cd2 = (u - 0.305) / 0.042;
    cheekDx1Sq[px] = cd1 * cd1;
    cheekDx2Sq[px] = cd2 * cd2;
    const bd1 = (u - 0.214) / 0.024;
    const bd2 = (u - 0.286) / 0.024;
    browDx1Sq[px] = bd1 * bd1;
    browDx2Sq[px] = bd2 * bd2;
    browY1Col[px] = 0.268 - (u - 0.205) * 0.18;
    browY2Col[px] = 0.268 + (u - 0.295) * 0.18;
    const ld1 = (u - 0.218) / 0.018;
    const ld2 = (u - 0.282) / 0.018;
    lashDx1Sq[px] = ld1 * ld1;
    lashDx2Sq[px] = ld2 * ld2;
  }

  // Precomputed column LUTs for Silk Gown (0 <= px < uSilkEnd)
  const sinU260 = new Float64Array(uSilkEnd);
  const sinU420 = new Float64Array(uSilkEnd);
  const sinU44 = new Float64Array(uSilkEnd);
  for (let px = 0; px < uSilkEnd; px++) {
    const u = uTable[px]!;
    sinU260[px] = 0.16 * Math.sin(u * 260);
    sinU420[px] = 0.05 * Math.sin(u * 420);
    sinU44[px] = 0.07 * Math.sin(u * 44);
  }

  // Precomputed column LUTs for Hair & Royal Circlet (uSilkEnd <= px < size)
  const hairCols = size - uSilkEnd;
  const circletR = new Uint8Array(hairCols);
  const circletG = new Uint8Array(hairCols);
  const circletB = new Uint8Array(hairCols);
  const sinU620 = new Float64Array(hairCols);
  const cosU620 = new Float64Array(hairCols);
  const trimR = trimRgb[0];
  const trimG = trimRgb[1];
  const trimB = trimRgb[2];
  for (let i = 0; i < hairCols; i++) {
    const u = uTable[uSilkEnd + i]!;
    const sheen = 0.92 + 0.14 * Math.cos(u * 90);
    const cr = Math.round(trimR * sheen);
    const cg = Math.round(trimG * sheen);
    const cb = Math.round(trimB * sheen);
    circletR[i] = cr < 0 ? 0 : cr > 255 ? 255 : cr;
    circletG[i] = cg < 0 ? 0 : cg > 255 ? 255 : cg;
    circletB[i] = cb < 0 ? 0 : cb > 255 ? 255 : cb;
    const u620 = u * 620;
    sinU620[i] = Math.sin(u620);
    cosU620[i] = Math.cos(u620);
  }

  const skinR = skinRgb[0];
  const skinG = skinRgb[1];
  const skinB = skinRgb[2];
  const silkR = silkRgb[0];
  const silkG = silkRgb[1];
  const silkB = silkRgb[2];
  const hairR = hairRgb[0];
  const hairG = hairRgb[1];
  const hairB = hairRgb[2];
  const irisR = irisRgb[0];
  const irisG = irisRgb[1];
  const irisB = irisRgb[2];
  const browR = Math.round(hairR * 0.42);
  const browG = Math.round(hairG * 0.36);
  const browB = Math.round(hairB * 0.3);

  // Squared-distance cutoff for Gaussian cheek/brow/lash masks: exp(-25) ~= 1.4e-11, well below 8-bit rounding precision
  const GAUSS_SQ_CUTOFF = 25;

  for (let py = 0; py < size; py++) {
    const v = py / sizeMinus1;
    const rowDstBase = py * size * 4;

    if (v < 0.5) {
      // 1. FaceSkin (+ optional Eyeball sub-chart when v < 0.155)
      const faceEndX = v < 0.155 ? uEyeStart : uHalfEnd;
      const cosPoreRow = Math.cos(py * 0.41);
      const dyCheek = (v - 0.315) / 0.042;
      const dyCheek2 = dyCheek * dyCheek;
      const hasCheekRow = dyCheek2 < GAUSS_SQ_CUTOFF;
      const dyLash = (v - 0.289) / 0.005;
      const dyLash2 = dyLash * dyLash;
      const hasLashRow = dyLash2 < GAUSS_SQ_CUTOFF;
      // Brow y spans roughly [0.215, 0.321]; skip brow math completely outside padded row band
      const hasBrowRow = v > 0.17 && v < 0.36;

      let dst = rowDstBase;
      for (let px = 0; px < faceEndX; px++) {
        let cheekBlush = 0;
        if (hasCheekRow) {
          const d1 = cheekDx1Sq[px]! + dyCheek2;
          if (d1 < GAUSS_SQ_CUTOFF) cheekBlush += Math.exp(-d1);
          const d2 = cheekDx2Sq[px]! + dyCheek2;
          if (d2 < GAUSS_SQ_CUTOFF) cheekBlush += Math.exp(-d2);
        }

        let browMask = 0;
        if (hasBrowRow) {
          const bdx1 = browDx1Sq[px]!;
          if (bdx1 < GAUSS_SQ_CUTOFF) {
            const bdy1 = (v - browY1Col[px]!) / 0.0065;
            const d1 = bdx1 + bdy1 * bdy1;
            if (d1 < GAUSS_SQ_CUTOFF) browMask += Math.exp(-d1);
          }
          const bdx2 = browDx2Sq[px]!;
          if (bdx2 < GAUSS_SQ_CUTOFF) {
            const bdy2 = (v - browY2Col[px]!) / 0.0065;
            const d2 = bdx2 + bdy2 * bdy2;
            if (d2 < GAUSS_SQ_CUTOFF) browMask += Math.exp(-d2);
          }
        }

        let lashMask = 0;
        if (hasLashRow) {
          const d1 = lashDx1Sq[px]! + dyLash2;
          if (d1 < GAUSS_SQ_CUTOFF) lashMask += Math.exp(-d1);
          const d2 = lashDx2Sq[px]! + dyLash2;
          if (d2 < GAUSS_SQ_CUTOFF) lashMask += Math.exp(-d2);
        }

        const poreMicro = 0.985 + sinPoreCol[px]! * cosPoreRow;
        let baseR = Math.round((skinR + cheekBlush * 16) * poreMicro);
        let baseG = Math.round(
          (skinG - cheekBlush * 12 - faceCenterDist6[px]!) * poreMicro
        );
        let baseB = Math.round((skinB - cheekBlush * 10) * poreMicro);
        baseR = baseR < 0 ? 0 : baseR > 255 ? 255 : baseR;
        baseG = baseG < 0 ? 0 : baseG > 255 ? 255 : baseG;
        baseB = baseB < 0 ? 0 : baseB > 255 ? 255 : baseB;

        if (browMask > 0 || lashMask > 0) {
          let browDark = browMask * 0.52 + lashMask * 0.62;
          if (browDark > 0.72) browDark = 0.72;
          let r = Math.round(baseR + (browR - baseR) * browDark);
          let g = Math.round(baseG + (browG - baseG) * browDark);
          let b = Math.round(baseB + (browB - baseB) * browDark);
          rgba[dst] = r < 0 ? 0 : r > 255 ? 255 : r;
          rgba[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
          rgba[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
        } else {
          rgba[dst] = baseR;
          rgba[dst + 1] = baseG;
          rgba[dst + 2] = baseB;
        }
        rgba[dst + 3] = 255;
        dst += 4;
      }

      // 2. Eyeball sub-chart: v < 0.155 && u > 0.36 && u < 0.5
      if (v < 0.155) {
        const dy = (v - 0.085) / 0.048;
        const dyCatch = dy + 0.17;
        const catchRowActive = Math.abs(dyCatch) < 0.085;
        for (let px = uEyeStart; px < uHalfEnd; px++) {
          const u = uTable[px]!;
          const cu = u < 0.428 ? 0.395 : 0.46;
          const dx = (u - cu) / 0.024;
          const rad = Math.hypot(dx, dy);
          let r: number;
          let g: number;
          let b: number;
          if (rad < 0.27) {
            r = 12;
            g = 15;
            b = 20;
          } else if (rad < 0.68) {
            const ang = Math.atan2(dy, dx);
            const fiber = 0.86 + 0.18 * Math.sin(ang * 26) * Math.cos(rad * 18);
            const limbal =
              rad > 0.56 ? 1 + (0.28 - 1) * ((rad - 0.56) / 0.12) : 1;
            const scale = fiber * limbal;
            const ir = Math.round(irisR * scale);
            const ig = Math.round(irisG * scale);
            const ib = Math.round(irisB * scale);
            r = ir < 0 ? 0 : ir > 255 ? 255 : ir;
            g = ig < 0 ? 0 : ig > 255 ? 255 : ig;
            b = ib < 0 ? 0 : ib > 255 ? 255 : ib;
          } else {
            let shade = 0.96 - rad * 0.14;
            if (shade < 0.72) shade = 0.72;
            else if (shade > 0.94) shade = 0.94;
            r = Math.round(232 * shade);
            g = Math.round(226 * shade);
            b = Math.round(222 * shade);
          }
          if (catchRowActive) {
            const dxCatch = dx + 0.16;
            if (Math.hypot(dxCatch, dyCatch) < 0.085) {
              r = 252;
              g = 253;
              b = 255;
            }
          }
          rgba[dst] = r;
          rgba[dst + 1] = g;
          rgba[dst + 2] = b;
          rgba[dst + 3] = 255;
          dst += 4;
        }
      }

      // 3. BodySkin chart (row-invariant across u >= 0.5)
      const grad = 0.96 + 0.04 * (1 - v * 2);
      const rawBodyR = Math.round(skinR * grad);
      const rawBodyG = Math.round(skinG * grad);
      const rawBodyB = Math.round(skinB * grad);
      const bodyR = rawBodyR < 0 ? 0 : rawBodyR > 255 ? 255 : rawBodyR;
      const bodyG = rawBodyG < 0 ? 0 : rawBodyG > 255 ? 255 : rawBodyG;
      const bodyB = rawBodyB < 0 ? 0 : rawBodyB > 255 ? 255 : rawBodyB;
      for (let px = uHalfEnd; px < size; px++) {
        rgba[dst] = bodyR;
        rgba[dst + 1] = bodyG;
        rgba[dst + 2] = bodyB;
        rgba[dst + 3] = 255;
        dst += 4;
      }
    } else {
      // 4. Flowing Silk Gown weave + gold embroidery trim band (0 <= px < uSilkEnd)
      let dst = rowDstBase;
      if (v > 0.955 || (v > 0.64 && v < 0.662)) {
        const sinV340 = Math.sin(v * 340);
        for (let px = 0; px < uSilkEnd; px++) {
          const fil = 0.88 + sinU260[px]! * sinV340;
          const r = Math.round(trimR * fil);
          const g = Math.round(trimG * fil);
          const b = Math.round(trimB * fil);
          rgba[dst] = r < 0 ? 0 : r > 255 ? 255 : r;
          rgba[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
          rgba[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
          rgba[dst + 3] = 255;
          dst += 4;
        }
      } else {
        const cosV420 = Math.cos(v * 420);
        for (let px = 0; px < uSilkEnd; px++) {
          const weave = 0.95 + sinU420[px]! * cosV420 + sinU44[px]!;
          const r = Math.round(silkR * weave);
          const g = Math.round(silkG * weave);
          const b = Math.round(silkB * weave);
          rgba[dst] = r < 0 ? 0 : r > 255 ? 255 : r;
          rgba[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
          rgba[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
          rgba[dst + 3] = 255;
          dst += 4;
        }
      }

      // 5. Woven Twin Braids, Back Hair & Royal Circlet (uSilkEnd <= px < size)
      if (v < 0.565) {
        for (let i = 0; i < hairCols; i++) {
          rgba[dst] = circletR[i]!;
          rgba[dst + 1] = circletG[i]!;
          rgba[dst + 2] = circletB[i]!;
          rgba[dst + 3] = 255;
          dst += 4;
        }
      } else {
        const phase = Math.sin(v * 85) * 2.4;
        const cosPhase = Math.cos(phase);
        const sinPhase = Math.sin(phase);
        const baseStrand = 0.86 + 0.07 * Math.cos(v * 95);
        for (let i = 0; i < hairCols; i++) {
          const strand =
            baseStrand +
            0.14 * (sinU620[i]! * cosPhase + cosU620[i]! * sinPhase);
          const r = Math.round(hairR * strand);
          const g = Math.round(hairG * strand);
          const b = Math.round(hairB * strand);
          rgba[dst] = r < 0 ? 0 : r > 255 ? 255 : r;
          rgba[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
          rgba[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
          rgba[dst + 3] = 255;
          dst += 4;
        }
      }
    }
  }

  const decodedRefs = await decodeReferenceImages(options.referenceImages);
  const preparedRefs: PreparedReferenceView[] = decodedRefs.map((refImg) => ({
    width: refImg.width,
    maxX: refImg.width - 1,
    maxY: refImg.height - 1,
    rgba: refImg.rgba,
    camera: prepareReferenceCamera(refImg.camera, params.heightM),
  }));
  const projectedTexelCounts = new Uint32Array(preparedRefs.length);
  const texelContributed = new Uint8Array(preparedRefs.length);
  const projScratch: ReferenceProjectionScratch = {
    imgU: 0,
    imgV: 0,
    weight: 0,
  };
  const sampleScratch = new Float64Array(4);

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
      preparedRefs.length > 0 ||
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

        if (preparedRefs.length > 0) {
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
          let contributedCount = 0;

          for (let r = 0; r < preparedRefs.length; r++) {
            const refView = preparedRefs[r]!;
            projectSurfacePointWithPreparedCamera(
              wx,
              wy,
              wz,
              nx,
              ny,
              nz,
              refView.camera,
              projScratch
            );
            if (!Number.isFinite(projScratch.weight) || projScratch.weight <= 1e-4) {
              continue;
            }
            sampleBilinearRgbaInto(
              refView,
              projScratch.imgU,
              projScratch.imgV,
              sampleScratch
            );
            const alphaW = projScratch.weight * (sampleScratch[3]! / 255);
            if (!Number.isFinite(alphaW) || alphaW <= 1e-4) continue;
            accR += sampleScratch[0]! * alphaW;
            accG += sampleScratch[1]! * alphaW;
            accB += sampleScratch[2]! * alphaW;
            accW += alphaW;
            texelContributed[contributedCount++] = r;
          }

          if (accW > 1e-3) {
            for (let c = 0; c < contributedCount; c++) {
              projectedTexelCounts[texelContributed[c]!]!++;
            }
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

  const projectedViews: ReferenceViewSlot[] = [];
  for (let r = 0; r < decodedRefs.length; r++) {
    if (projectedTexelCounts[r]! > 0) {
      projectedViews.push(decodedRefs[r]!.slot);
    }
  }

  const pngBytes = await encodeRgbaToPngBytes(rgba, size, size, {
    opaqueRgb: true,
  });

  // Build compact 512x512 PNG preview DataURL for fast UI inspection without copying 16MB strings in React state
  const includePreview = options.includePreview ?? true;
  let previewDataUrl = '';
  if (includePreview) {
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
    const prevPng = await encodeRgbaToPngBytes(prevRgba, prevSize, prevSize, {
      opaqueRgb: true,
    });
    previewDataUrl = uint8ToBase64DataUrl(prevPng, 'image/png');
  }

  return {
    width: size,
    height: size,
    rgbaPixels: rgba,
    pngBytes,
    previewDataUrl,
    projectedViews,
  };
}
