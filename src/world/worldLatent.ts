import { WORLD_ARCHETYPES } from './worldArchetypes';
import type { WorldGenome } from './worldGenome';

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  if (!Number.isFinite(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toH = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${toH(r)}${toH(g)}${toH(b)}`;
}

function blendHexWeighted(colors: { hex: string; weight: number }[]): string {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const item of colors) {
    const [cr, cg, cb] = hexToRgb(item.hex);
    r += cr * item.weight;
    g += cg * item.weight;
    b += cb * item.weight;
  }
  return rgbToHex(r, g, b);
}

export interface LatentWorldSample {
  world: WorldGenome;
  weights: { archetype: WorldGenome; weight: number }[];
}

/**
 * Samples continuous 2D Latent World Space [-1, 1] x [-1, 1],
 * blending terrain tectonics, atmospheric palette, biome foliage, and architecture in real time (0 tokens).
 */
export function sampleLatentWorld(lx: number, ly: number): LatentWorldSample {
  const x = clamp(lx, -1, 1);
  const y = clamp(ly, -1, 1);

  const rawWeights = WORLD_ARCHETYPES.map((arch) => {
    const d = Math.hypot(x - arch.latentCoords[0], y - arch.latentCoords[1]);
    return { archetype: arch, w: 1 / (Math.pow(d, 2.3) + 0.04) };
  });

  const sumW = rawWeights.reduce((acc, item) => acc + item.w, 0);
  const weights = rawWeights
    .map((item) => ({ archetype: item.archetype, weight: item.w / sumW }))
    .sort((a, b) => b.weight - a.weight);

  const primary = weights[0].archetype;
  const secondary = weights[1].archetype;

  const numBlend = (pick: (w: WorldGenome) => number) =>
    weights.reduce((acc, item) => acc + pick(item.archetype) * item.weight, 0);

  const colorBlend = (pick: (w: WorldGenome) => string) =>
    blendHexWeighted(weights.map((item) => ({ hex: pick(item.archetype), weight: item.weight })));

  const hybridName =
    weights[0].weight > 0.72
      ? primary.name
      : `${primary.name.split(' ')[0]} × ${secondary.name.split(' ')[0]}`;

  const world: WorldGenome = {
    id: `latent_${Math.round((x + 1) * 50)}_${Math.round((y + 1) * 50)}`,
    name: hybridName,
    genre: primary.genre,
    description: `Latent world synthesis blending ${Math.round(weights[0].weight * 100)}% ${primary.name} and ${Math.round(weights[1].weight * 100)}% ${secondary.name}.`,
    latentCoords: [Number(x.toFixed(2)), Number(y.toFixed(2))],
    terrain: {
      seed: primary.terrain.seed,
      elevation: Number(numBlend((w) => w.terrain.elevation).toFixed(1)),
      roughness: Number(numBlend((w) => w.terrain.roughness).toFixed(2)),
      frequency: Number(numBlend((w) => w.terrain.frequency).toFixed(3)),
      ridgeWeight: Number(numBlend((w) => w.terrain.ridgeWeight).toFixed(2)),
      terraceSteps: Math.round(numBlend((w) => w.terrain.terraceSteps)),
      basinDepth: Number(numBlend((w) => w.terrain.basinDepth).toFixed(2)),
      waterLevel: Number(numBlend((w) => w.terrain.waterLevel).toFixed(1)),
      erosionPasses: Math.round(numBlend((w) => w.terrain.erosionPasses)),
      pathCarveStrength: Number(numBlend((w) => w.terrain.pathCarveStrength).toFixed(2)),
    },
    atmosphere: {
      timeOfDay: Number(numBlend((w) => w.atmosphere.timeOfDay).toFixed(1)),
      sunAzimuth: Math.round(numBlend((w) => w.atmosphere.sunAzimuth)),
      fogDensity: Number(numBlend((w) => w.atmosphere.fogDensity).toFixed(4)),
      skyZenith: colorBlend((w) => w.atmosphere.skyZenith),
      skyHorizon: colorBlend((w) => w.atmosphere.skyHorizon),
      fogColor: colorBlend((w) => w.atmosphere.fogColor),
      sunColor: colorBlend((w) => w.atmosphere.sunColor),
      waterColor: colorBlend((w) => w.atmosphere.waterColor),
      waterStyle: primary.atmosphere.waterStyle,
      moteColor: colorBlend((w) => w.atmosphere.moteColor),
    },
    biome: {
      lowland: colorBlend((w) => w.biome.lowland),
      midland: colorBlend((w) => w.biome.midland),
      highland: colorBlend((w) => w.biome.highland),
      peak: colorBlend((w) => w.biome.peak),
      floraPrimary: colorBlend((w) => w.biome.floraPrimary),
      floraAccent: colorBlend((w) => w.biome.floraAccent),
      floraStyle: primary.biome.floraStyle,
      floraDensity: Number(numBlend((w) => w.biome.floraDensity).toFixed(2)),
      rockColor: colorBlend((w) => w.biome.rockColor),
      landmarkPrimary: colorBlend((w) => w.biome.landmarkPrimary),
      landmarkAccent: colorBlend((w) => w.biome.landmarkAccent),
    },
    landmarks: structuredClone(primary.landmarks).map((lm, idx) => {
      const alt = secondary.landmarks[idx % secondary.landmarks.length];
      return {
        ...lm,
        scale: Number(lerp(lm.scale, alt.scale, weights[1].weight * 0.5).toFixed(2)),
      };
    }),
    actors: structuredClone(primary.actors),
  };

  return { world, weights };
}

export interface WorldVariant {
  id: string;
  label: string;
  subtitle: string;
  world: WorldGenome;
}

/**
 * Generates 4 distinct zero-token geological & atmospheric world mutations instantly.
 */
export function evolveWorldVariants(
  base: WorldGenome,
  generationSeed: number
): WorldVariant[] {
  const s = (generationSeed + 1) * 137;

  const v1 = structuredClone(base);
  v1.id = `${base.id}_canyon_${s}`;
  v1.name = `${base.name.split(' ')[0]} Gorge`;
  v1.terrain.seed = (base.terrain.seed + s + 19) % 9999;
  v1.terrain.terraceSteps = 7;
  v1.terrain.elevation = clamp(base.terrain.elevation + 4, 10, 32);
  v1.terrain.erosionPasses = Math.min(8, base.terrain.erosionPasses + 2);
  v1.atmosphere.timeOfDay = 17.6;

  const v2 = structuredClone(base);
  v2.id = `${base.id}_archipelago_${s}`;
  v2.name = `${base.name.split(' ')[0]} Archipelago`;
  v2.terrain.seed = (base.terrain.seed + s + 53) % 9999;
  v2.terrain.waterLevel = clamp(base.terrain.waterLevel + 3.2, 1.5, 9.5);
  v2.terrain.basinDepth = 0.58;
  v2.terrain.terraceSteps = 0;
  v2.atmosphere.timeOfDay = 14.2;

  const v3 = structuredClone(base);
  v3.id = `${base.id}_dusk_${s}`;
  v3.name = `${base.name.split(' ')[0]} Twilight`;
  v3.terrain.seed = (base.terrain.seed + s + 89) % 9999;
  v3.terrain.ridgeWeight = clamp(base.terrain.ridgeWeight + 0.25, 0.2, 0.95);
  v3.atmosphere.timeOfDay = 19.3;
  v3.atmosphere.skyZenith = '#1d2742';
  v3.atmosphere.skyHorizon = '#c77a58';
  v3.atmosphere.fogColor = '#8f5d52';
  v3.atmosphere.sunColor = '#ff9c63';

  const v4 = structuredClone(base);
  v4.id = `${base.id}_arena_${s}`;
  v4.name = `${base.name.split(' ')[0]} Citadel`;
  v4.terrain.seed = (base.terrain.seed + s + 131) % 9999;
  v4.terrain.pathCarveStrength = 0.85;
  v4.terrain.elevation = clamp(base.terrain.elevation * 0.85, 10, 26);
  v4.landmarks = v4.landmarks.map((lm) => ({
    ...lm,
    scale: Number(clamp(lm.scale * 1.18, 0.9, 2.2).toFixed(2)),
  }));

  return [
    {
      id: v1.id,
      label: 'Terraced Gorge',
      subtitle: 'Stepped mesas · Golden hour',
      world: v1,
    },
    {
      id: v2.id,
      label: 'Flooded Atoll',
      subtitle: 'High tide · Coastal basins',
      world: v2,
    },
    {
      id: v3.id,
      label: 'Twilight Ridge',
      subtitle: 'Sharp alpine peaks · Dusk',
      world: v3,
    },
    {
      id: v4.id,
      label: 'Game Arena',
      subtitle: 'Carved paths · Monumental',
      world: v4,
    },
  ];
}
