import {
  sanitizeWorldGenome,
  type FloraStyle,
  type LandmarkKind,
  type WaterStyle,
  type WorldActorSpec,
  type WorldGenre,
  type WorldGenome,
  type WorldLandmark,
} from './worldGenome';
import {
  escapeWireField,
  fmtWireNumber,
  parseStrictFiniteNumber,
  splitWireLines,
  unescapeWireField,
} from '../wire/wireCodecCore';

const LANDMARK_TO_CODE: Record<LandmarkKind, string> = {
  monolith_arch: 'MA',
  citadel_spire: 'CS',
  observatory_dome: 'OD',
  aqueduct_span: 'AQ',
  orbital_ring: 'OR',
  basalt_temple: 'BT',
};

const CODE_TO_LANDMARK: Record<string, LandmarkKind> = {
  MA: 'monolith_arch',
  CS: 'citadel_spire',
  OD: 'observatory_dome',
  AQ: 'aqueduct_span',
  OR: 'orbital_ring',
  BT: 'basalt_temple',
};

const FLORA_TO_CODE: Record<FloraStyle, string> = {
  pine: 'PN',
  palm: 'PM',
  cypress: 'CY',
  crystal: 'CR',
  ash_pine: 'AP',
};

const CODE_TO_FLORA: Record<string, FloraStyle> = {
  PN: 'pine',
  PM: 'palm',
  CY: 'cypress',
  CR: 'crystal',
  AP: 'ash_pine',
};

const WATER_TO_CODE: Record<WaterStyle, string> = {
  ocean: 'OC',
  lava: 'LV',
  glacier_ice: 'IC',
  cloud_sea: 'CL',
};

const CODE_TO_WATER: Record<string, WaterStyle> = {
  OC: 'ocean',
  LV: 'lava',
  IC: 'glacier_ice',
  CL: 'cloud_sea',
};

function fmt(n: number, d = 2): string {
  return fmtWireNumber(n, d);
}

/**
 * Encodes an entire 3D WorldGenome (terrain, atmosphere, biome, landmarks, living actors)
 * into ultra-compact SWG-Wire (~160-240 tokens instead of 250,000+ tokens of scene geometry).
 */
export function encodeSwgWire(world: WorldGenome): string {
  const w = sanitizeWorldGenome(world, world.name || 'Synthesized World');
  const t = w.terrain;
  const a = w.atmosphere;
  const b = w.biome;

  const lines: string[] = [
    `#${escapeWireField(w.name)}|${escapeWireField(w.genre)}|${fmt(w.latentCoords[0])},${fmt(w.latentCoords[1])}|${escapeWireField(w.description)}`,
    `T:${t.seed},${fmt(t.elevation, 1)},${fmt(t.roughness)},${fmt(t.frequency, 3)},${fmt(t.ridgeWeight)},${t.terraceSteps},${fmt(t.basinDepth)},${fmt(t.waterLevel, 1)},${t.erosionPasses},${fmt(t.pathCarveStrength)}`,
    `A:${fmt(a.timeOfDay, 1)},${Math.round(a.sunAzimuth)},${fmt(a.fogDensity, 4)},${a.skyZenith},${a.skyHorizon},${a.fogColor},${a.sunColor},${a.waterColor},${WATER_TO_CODE[a.waterStyle] ?? 'OC'},${a.moteColor}`,
    `B:${b.lowland},${b.midland},${b.highland},${b.peak},${b.floraPrimary},${b.floraAccent},${FLORA_TO_CODE[b.floraStyle] ?? 'PN'},${fmt(b.floraDensity)},${b.rockColor},${b.landmarkPrimary},${b.landmarkAccent}`,
  ];

  for (const lm of w.landmarks) {
    lines.push(
      `L:${escapeWireField(lm.id)}|${escapeWireField(lm.name)}|${LANDMARK_TO_CODE[lm.kind] ?? 'MA'}|${fmt(lm.x, 1)},${fmt(lm.z, 1)},${fmt(lm.scale, 2)},${fmt(lm.rotationY, 2)}`
    );
  }

  for (const ac of w.actors) {
    lines.push(
      `E:${escapeWireField(ac.id)}|${escapeWireField(ac.archetypeId)}|${ac.motionMode}|${ac.count},${fmt(ac.patrolRadius, 1)},${fmt(ac.altitudeOffset, 1)},${fmt(ac.scale, 2)}`
    );
  }

  return lines.join('\n');
}

/**
 * Parses SWG-Wire text into a validated WorldGenome.
 */
export function parseSwgWire(wire: string, fallbackName = 'Synthesized World'): WorldGenome {
  const lines = splitWireLines(wire);

  const partial: Partial<WorldGenome> = {
    landmarks: [],
    actors: [],
  };

  for (const line of lines) {
    if (line.startsWith('#')) {
      const segs = line.slice(1).split('|');
      if (segs[0]?.trim()) partial.name = unescapeWireField(segs[0].trim());
      if (segs[1]?.trim()) partial.genre = unescapeWireField(segs[1].trim()) as WorldGenre;
      if (segs[2]) {
        const [lxRaw, lyRaw] = segs[2].split(',');
        const lx = parseStrictFiniteNumber(lxRaw);
        const ly = parseStrictFiniteNumber(lyRaw);
        if (lx !== null && ly !== null) {
          partial.latentCoords = [lx, ly];
        }
      }
      if (segs[3]?.trim()) partial.description = unescapeWireField(segs[3].trim());
    } else if (line.startsWith('T:')) {
      const vals = line.slice(2).split(',').map(parseStrictFiniteNumber);
      partial.terrain = {
        seed: vals[0] ?? 402,
        elevation: vals[1] ?? 19,
        roughness: vals[2] ?? 0.52,
        frequency: vals[3] ?? 0.021,
        ridgeWeight: vals[4] ?? 0.48,
        terraceSteps: vals[5] ?? 0,
        basinDepth: vals[6] ?? 0.36,
        waterLevel: vals[7] ?? 2.6,
        erosionPasses: vals[8] ?? 1,
        pathCarveStrength: vals[9] ?? 0.35,
      };
    } else if (line.startsWith('A:')) {
      const vals = line.slice(2).split(',').map((s) => s.trim());
      partial.atmosphere = {
        timeOfDay: parseStrictFiniteNumber(vals[0]) ?? 16.5,
        sunAzimuth: parseStrictFiniteNumber(vals[1]) ?? 50,
        fogDensity: parseStrictFiniteNumber(vals[2]) ?? 0.007,
        skyZenith: vals[3] || '#386799',
        skyHorizon: vals[4] || '#d9e5ee',
        fogColor: vals[5] || '#d0dee8',
        sunColor: vals[6] || '#ffe7bf',
        waterColor: vals[7] || '#256c7d',
        waterStyle: CODE_TO_WATER[vals[8] ?? 'OC'] ?? 'ocean',
        moteColor: vals[9] || '#fff5dc',
      };
    } else if (line.startsWith('B:')) {
      const vals = line.slice(2).split(',').map((s) => s.trim());
      partial.biome = {
        lowland: vals[0] || '#b9ac90',
        midland: vals[1] || '#4d7049',
        highland: vals[2] || '#696f78',
        peak: vals[3] || '#e8eef3',
        floraPrimary: vals[4] || '#2a4d36',
        floraAccent: vals[5] || '#3f6948',
        floraStyle: CODE_TO_FLORA[vals[6] ?? 'PN'] ?? 'pine',
        floraDensity: parseStrictFiniteNumber(vals[7]) ?? 0.68,
        rockColor: vals[8] || '#6d747e',
        landmarkPrimary: vals[9] || '#d2d5d9',
        landmarkAccent: vals[10] || '#b48752',
      };
    } else if (line.startsWith('L:')) {
      const segs = line.slice(2).split('|');
      const coords = (segs[3] ?? '').split(',').map(parseStrictFiniteNumber);
      const lm: WorldLandmark = {
        id: (segs[0]?.trim() ? unescapeWireField(segs[0].trim()) : '') || `lm_${partial.landmarks!.length}`,
        name:
          (segs[1]?.trim() ? unescapeWireField(segs[1].trim()) : '') ||
          `Landmark ${partial.landmarks!.length + 1}`,
        kind: CODE_TO_LANDMARK[segs[2]?.trim() ?? 'MA'] ?? 'monolith_arch',
        x: coords[0] ?? 0,
        z: coords[1] ?? -14,
        scale: coords[2] ?? 1.35,
        rotationY: coords[3] ?? 0,
      };
      partial.landmarks!.push(lm);
    } else if (line.startsWith('E:')) {
      const segs = line.slice(2).split('|');
      const params = (segs[3] ?? '').split(',').map(parseStrictFiniteNumber);
      const ac: WorldActorSpec = {
        id: (segs[0]?.trim() ? unescapeWireField(segs[0].trim()) : '') || `act_${partial.actors!.length}`,
        archetypeId:
          (segs[1]?.trim() ? unescapeWireField(segs[1].trim()) : '') || 'valkyrie_vtol',
        motionMode:
          segs[2]?.trim() === 'walk' || segs[2]?.trim() === 'surge'
            ? (segs[2].trim() as 'walk' | 'surge')
            : 'flight',
        count: params[0] ?? 2,
        patrolRadius: params[1] ?? 24,
        altitudeOffset: params[2] ?? 10,
        scale: params[3] ?? 1.3,
      };
      partial.actors!.push(ac);
    }
  }

  return sanitizeWorldGenome(partial, fallbackName);
}

export interface WorldTokenEconomy {
  wireTokens: number;
  jsonTokens: number;
  usdSceneTokens: number;
  vsJsonSavingsPct: number;
  vsSceneCompressionX: number;
}

export function computeWorldTokenEconomy(
  world: WorldGenome,
  totalTriangles: number
): WorldTokenEconomy {
  const wire = encodeSwgWire(world);
  const json = JSON.stringify(world);
  const wireTokens = Math.max(40, Math.ceil(wire.length / 3.7));
  const jsonTokens = Math.max(wireTokens + 1, Math.ceil(json.length / 3.7));
  // Equivalent ASCII USD/OBJ scene tokens (~14 tokens per triangle/instance record)
  const usdSceneTokens = Math.max(12000, Math.round(totalTriangles * 13.5));

  return {
    wireTokens,
    jsonTokens,
    usdSceneTokens,
    vsJsonSavingsPct: Math.round((1 - wireTokens / jsonTokens) * 100),
    vsSceneCompressionX: Math.round(usdSceneTokens / wireTokens),
  };
}
