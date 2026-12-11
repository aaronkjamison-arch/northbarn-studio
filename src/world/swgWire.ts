import {
  ACTOR_ARCHETYPE_ALIASES,
  CANONICAL_ACTOR_ARCHETYPES,
  sanitizeWorldGenome,
  type AtmosphereParams,
  type BiomePalette,
  type FloraStyle,
  type LandmarkKind,
  type TerrainParams,
  type WaterStyle,
  type WorldActorSpec,
  type WorldGenre,
  type WorldGenome,
  type WorldLandmark,
} from './worldGenome';
import {
  SWG_WIRE_LIMITS,
  decodeTrimmedWireField,
  escapeWireField,
  fmtWireNumber,
  parseStrictFiniteNumber,
  splitIndexedWireLines,
  splitWireLines,
  validateWireColumnCount,
  validateWireEnum,
  validateWireHexColor,
  validateWireNumberRange,
  validateWireRecordCap,
  type WireValidationError,
} from '../wire/wireCodecCore';

export type SwgWireValidationError = WireValidationError;

export type SwgWireStrictParseResult =
  | { ok: true; genome: WorldGenome; errors: [] }
  | { ok: false; errors: SwgWireValidationError[] };

export const VALID_SWG_WATER_CODES = ['OC', 'LV', 'IC', 'CL'] as const;
export const VALID_SWG_FLORA_CODES = ['PN', 'PM', 'CY', 'CR', 'AP'] as const;
export const VALID_SWG_LANDMARK_CODES = ['MA', 'CS', 'OD', 'AQ', 'OR', 'BT'] as const;
export const VALID_SWG_MOTION_MODES = ['walk', 'flight', 'surge'] as const;
const VALID_SWG_ACTOR_TOKENS: readonly string[] = [
  'custom_asset',
  ...CANONICAL_ACTOR_ARCHETYPES,
  ...Object.keys(ACTOR_ARCHETYPE_ALIASES),
];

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
  const fallbackName =
    world && typeof world.name === 'string' && world.name
      ? world.name
      : 'Synthesized World';
  const w = sanitizeWorldGenome(world, fallbackName);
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
      const dName = decodeTrimmedWireField(segs[0]);
      const dGenre = decodeTrimmedWireField(segs[1]);
      if (dName) partial.name = dName;
      if (dGenre) partial.genre = dGenre as WorldGenre;
      if (segs[2]) {
        const [lxRaw, lyRaw] = segs[2].split(',');
        const lx = parseStrictFiniteNumber(lxRaw);
        const ly = parseStrictFiniteNumber(lyRaw);
        if (lx !== null && ly !== null) {
          partial.latentCoords = [lx, ly];
        }
      }
      const dDesc = decodeTrimmedWireField(segs[3]);
      if (dDesc) partial.description = dDesc;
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
        id: decodeTrimmedWireField(segs[0]) || `lm_${partial.landmarks!.length}`,
        name: decodeTrimmedWireField(segs[1]) || `Landmark ${partial.landmarks!.length + 1}`,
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
        id: decodeTrimmedWireField(segs[0]) || `act_${partial.actors!.length}`,
        archetypeId: decodeTrimmedWireField(segs[1]) || 'valkyrie_vtol',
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

/**
 * Strictly parses SWG-Wire with fail-closed validation and line-level diagnostics.
 * Requires T:, A:, B:, and >=1 L: section; allows zero E: actor lines without
 * fabricating a default valkyrie_vtol actor or Alpine Fantasy world.
 */
export function parseSwgWireStrict(
  rawWire: string,
  fallbackName = 'Synthesized World'
): SwgWireStrictParseResult {
  const errors: SwgWireValidationError[] = [];
  if (typeof rawWire !== 'string' || rawWire.trim().length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'wire',
      message: 'SWG-Wire input is empty.',
    });
    return { ok: false, errors };
  }

  const lines = splitIndexedWireLines(rawWire);
  if (lines.length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'wire',
      message: 'SWG-Wire input contains no record lines.',
    });
    return { ok: false, errors };
  }

  let name = fallbackName.trim().slice(0, 42) || 'Synthesized World';
  let genre: WorldGenre = 'Alpine Fantasy';
  let description = 'Procedural 3D world compiled from symbolic latent topology.';
  let latentCoords: [number, number] = [0, 0];

  let terrain: TerrainParams | null = null;
  let atmosphere: AtmosphereParams | null = null;
  let biome: BiomePalette | null = null;
  const landmarks: WorldLandmark[] = [];
  const actors: WorldActorSpec[] = [];
  let landmarkCount = 0;
  let actorCount = 0;
  const seenSections = new Set<string>();
  const seenSingletons = new Map<string, number>();

  const claimSingleton = (prefix: '#' | 'T:' | 'A:' | 'B:', section: string, lineNumber: number): boolean => {
    const firstLine = seenSingletons.get(prefix);
    if (firstLine !== undefined) {
      errors.push({
        line: lineNumber,
        section,
        field: 'section',
        message: `duplicate '${prefix}' section (already defined on line ${firstLine}).`,
      });
      return false;
    }
    seenSingletons.set(prefix, lineNumber);
    return true;
  };

  for (const { lineNumber, text: line } of lines) {
    if (line.startsWith('#')) {
      if (!claimSingleton('#', '#', lineNumber)) continue;
      const segs = line.slice(1).split('|');
      validateWireColumnCount(
        errors,
        lineNumber,
        '#',
        segs.length,
        1,
        4,
        'columns',
        'pipe-delimited header fields'
      );
      const dName = decodeTrimmedWireField(segs[0]);
      if (segs[0]?.trim() && !dName) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'name',
          received: segs[0].trim(),
          message: 'header name must not be whitespace-only.',
        });
      } else if (dName) {
        name = dName.slice(0, SWG_WIRE_LIMITS.maxNameLen);
      }
      const dGenre = decodeTrimmedWireField(segs[1]);
      if (segs[1]?.trim() && !dGenre) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'genre',
          received: segs[1].trim(),
          message: 'header genre must not be whitespace-only.',
        });
      } else if (dGenre) {
        genre = dGenre.slice(0, SWG_WIRE_LIMITS.maxGenreLen) as WorldGenre;
      }
      if (segs[2] !== undefined && segs[2].trim().length > 0) {
        const coordTokens = segs[2].split(',');
        if (coordTokens.length !== 2) {
          errors.push({
            line: lineNumber,
            section: '#',
            field: 'latentCoords',
            received: segs[2].trim(),
            message: `expected 2 comma-separated latent coordinates 'lx,ly', got '${segs[2].trim()}'.`,
          });
        } else {
          const lx = validateWireNumberRange(
            errors,
            lineNumber,
            '#',
            'latentCoords.x',
            coordTokens[0],
            SWG_WIRE_LIMITS.latentCoord[0],
            SWG_WIRE_LIMITS.latentCoord[1]
          );
          const ly = validateWireNumberRange(
            errors,
            lineNumber,
            '#',
            'latentCoords.y',
            coordTokens[1],
            SWG_WIRE_LIMITS.latentCoord[0],
            SWG_WIRE_LIMITS.latentCoord[1]
          );
          if (lx !== null && ly !== null) {
            latentCoords = [lx, ly];
          }
        }
      }
      const dDesc = decodeTrimmedWireField(segs[3]);
      if (segs[3]?.trim() && !dDesc) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'description',
          received: segs[3].trim(),
          message: 'header description must not be whitespace-only.',
        });
      } else if (dDesc) {
        description = dDesc.slice(0, SWG_WIRE_LIMITS.maxDescriptionLen);
      }
    } else if (line.startsWith('T:')) {
      seenSections.add('T:');
      if (!claimSingleton('T:', 'T', lineNumber)) continue;
      const vals = line.slice(2).split(',');
      if (
        !validateWireColumnCount(
          errors,
          lineNumber,
          'T',
          vals.length,
          10,
          10,
          'columns',
          'comma-separated terrain values'
        )
      ) {
        continue;
      }

      const seed = validateWireNumberRange(errors, lineNumber, 'T', 'seed', vals[0], 1, 99999);
      const elevation = validateWireNumberRange(errors, lineNumber, 'T', 'elevation', vals[1], 6, 34);
      const roughness = validateWireNumberRange(errors, lineNumber, 'T', 'roughness', vals[2], 0.25, 0.85);
      const frequency = validateWireNumberRange(errors, lineNumber, 'T', 'frequency', vals[3], 0.011, 0.038);
      const ridgeWeight = validateWireNumberRange(errors, lineNumber, 'T', 'ridgeWeight', vals[4], 0, 1);
      const terraceSteps = validateWireNumberRange(errors, lineNumber, 'T', 'terraceSteps', vals[5], 0, 12);
      const basinDepth = validateWireNumberRange(errors, lineNumber, 'T', 'basinDepth', vals[6], 0, 1);
      const waterLevel = validateWireNumberRange(errors, lineNumber, 'T', 'waterLevel', vals[7], -3, 12);
      const erosionPasses = validateWireNumberRange(errors, lineNumber, 'T', 'erosionPasses', vals[8], 0, 12);
      const pathCarveStrength = validateWireNumberRange(
        errors,
        lineNumber,
        'T',
        'pathCarveStrength',
        vals[9],
        0,
        1
      );

      if (
        seed !== null &&
        elevation !== null &&
        roughness !== null &&
        frequency !== null &&
        ridgeWeight !== null &&
        terraceSteps !== null &&
        basinDepth !== null &&
        waterLevel !== null &&
        erosionPasses !== null &&
        pathCarveStrength !== null
      ) {
        terrain = {
          seed: Math.round(seed),
          elevation,
          roughness,
          frequency,
          ridgeWeight,
          terraceSteps: Math.round(terraceSteps),
          basinDepth,
          waterLevel,
          erosionPasses: Math.round(erosionPasses),
          pathCarveStrength,
        };
      }
    } else if (line.startsWith('A:')) {
      seenSections.add('A:');
      if (!claimSingleton('A:', 'A', lineNumber)) continue;
      const vals = line.slice(2).split(',').map((s) => s.trim());
      if (
        !validateWireColumnCount(
          errors,
          lineNumber,
          'A',
          vals.length,
          10,
          10,
          'columns',
          'comma-separated atmosphere values'
        )
      ) {
        continue;
      }

      const timeOfDay = validateWireNumberRange(errors, lineNumber, 'A', 'timeOfDay', vals[0], 0, 24);
      const sunAzimuth = validateWireNumberRange(errors, lineNumber, 'A', 'sunAzimuth', vals[1], 0, 360);
      const fogDensity = validateWireNumberRange(errors, lineNumber, 'A', 'fogDensity', vals[2], 0.002, 0.02);
      const skyZenith = validateWireHexColor(errors, lineNumber, 'A', 'skyZenith', vals[3]);
      const skyHorizon = validateWireHexColor(errors, lineNumber, 'A', 'skyHorizon', vals[4]);
      const fogColor = validateWireHexColor(errors, lineNumber, 'A', 'fogColor', vals[5]);
      const sunColor = validateWireHexColor(errors, lineNumber, 'A', 'sunColor', vals[6]);
      const waterColor = validateWireHexColor(errors, lineNumber, 'A', 'waterColor', vals[7]);
      const waterCode = validateWireEnum(
        errors,
        lineNumber,
        'A',
        'waterStyle',
        vals[8],
        VALID_SWG_WATER_CODES
      );
      const moteColor = validateWireHexColor(errors, lineNumber, 'A', 'moteColor', vals[9]);

      if (
        timeOfDay !== null &&
        sunAzimuth !== null &&
        fogDensity !== null &&
        skyZenith !== null &&
        skyHorizon !== null &&
        fogColor !== null &&
        sunColor !== null &&
        waterColor !== null &&
        waterCode !== null &&
        moteColor !== null
      ) {
        atmosphere = {
          timeOfDay,
          sunAzimuth,
          fogDensity,
          skyZenith,
          skyHorizon,
          fogColor,
          sunColor,
          waterColor,
          waterStyle: CODE_TO_WATER[waterCode],
          moteColor,
        };
      }
    } else if (line.startsWith('B:')) {
      seenSections.add('B:');
      if (!claimSingleton('B:', 'B', lineNumber)) continue;
      const vals = line.slice(2).split(',').map((s) => s.trim());
      if (
        !validateWireColumnCount(
          errors,
          lineNumber,
          'B',
          vals.length,
          11,
          11,
          'columns',
          'comma-separated biome values'
        )
      ) {
        continue;
      }

      const lowland = validateWireHexColor(errors, lineNumber, 'B', 'lowland', vals[0]);
      const midland = validateWireHexColor(errors, lineNumber, 'B', 'midland', vals[1]);
      const highland = validateWireHexColor(errors, lineNumber, 'B', 'highland', vals[2]);
      const peak = validateWireHexColor(errors, lineNumber, 'B', 'peak', vals[3]);
      const floraPrimary = validateWireHexColor(errors, lineNumber, 'B', 'floraPrimary', vals[4]);
      const floraAccent = validateWireHexColor(errors, lineNumber, 'B', 'floraAccent', vals[5]);
      const floraCode = validateWireEnum(
        errors,
        lineNumber,
        'B',
        'floraStyle',
        vals[6],
        VALID_SWG_FLORA_CODES
      );
      const floraDensity = validateWireNumberRange(
        errors,
        lineNumber,
        'B',
        'floraDensity',
        vals[7],
        0.08,
        1
      );
      const rockColor = validateWireHexColor(errors, lineNumber, 'B', 'rockColor', vals[8]);
      const landmarkPrimary = validateWireHexColor(errors, lineNumber, 'B', 'landmarkPrimary', vals[9]);
      const landmarkAccent = validateWireHexColor(errors, lineNumber, 'B', 'landmarkAccent', vals[10]);

      if (
        lowland !== null &&
        midland !== null &&
        highland !== null &&
        peak !== null &&
        floraPrimary !== null &&
        floraAccent !== null &&
        floraCode !== null &&
        floraDensity !== null &&
        rockColor !== null &&
        landmarkPrimary !== null &&
        landmarkAccent !== null
      ) {
        biome = {
          lowland,
          midland,
          highland,
          peak,
          floraPrimary,
          floraAccent,
          floraStyle: CODE_TO_FLORA[floraCode],
          floraDensity,
          rockColor,
          landmarkPrimary,
          landmarkAccent,
        };
      }
    } else if (line.startsWith('L:')) {
      seenSections.add('L:');
      landmarkCount++;
      if (
        !validateWireRecordCap(
          errors,
          lineNumber,
          'L',
          landmarkCount,
          SWG_WIRE_LIMITS.maxLandmarks,
          'landmark records'
        )
      ) {
        continue;
      }
      const segs = line.slice(2).split('|');
      if (
        !validateWireColumnCount(
          errors,
          lineNumber,
          'L',
          segs.length,
          4,
          4,
          'columns',
          'pipe-delimited landmark columns'
        )
      ) {
        continue;
      }

      const id = decodeTrimmedWireField(segs[0]);
      if (!id) {
        errors.push({
          line: lineNumber,
          section: 'L',
          field: 'id',
          received: segs[0].trim(),
          message: 'landmark id must not be empty.',
        });
      }

      const lmName = decodeTrimmedWireField(segs[1]).slice(0, SWG_WIRE_LIMITS.maxLandmarkNameLen);
      if (!lmName) {
        errors.push({
          line: lineNumber,
          section: 'L',
          field: 'name',
          received: segs[1].trim(),
          message: 'landmark name must not be empty.',
        });
      }

      const kindCode = validateWireEnum(
        errors,
        lineNumber,
        'L',
        'kind',
        segs[2],
        VALID_SWG_LANDMARK_CODES
      );

      const coords = segs[3].split(',');
      if (
        !validateWireColumnCount(
          errors,
          lineNumber,
          'L',
          coords.length,
          4,
          4,
          'coords',
          'comma-separated landmark coordinates (x,z,scale,rotationY)'
        )
      ) {
        continue;
      }

      const x = validateWireNumberRange(
        errors,
        lineNumber,
        'L',
        'x',
        coords[0],
        SWG_WIRE_LIMITS.landmarkCoord[0],
        SWG_WIRE_LIMITS.landmarkCoord[1]
      );
      const z = validateWireNumberRange(
        errors,
        lineNumber,
        'L',
        'z',
        coords[1],
        SWG_WIRE_LIMITS.landmarkCoord[0],
        SWG_WIRE_LIMITS.landmarkCoord[1]
      );
      const scale = validateWireNumberRange(
        errors,
        lineNumber,
        'L',
        'scale',
        coords[2],
        SWG_WIRE_LIMITS.landmarkScale[0],
        SWG_WIRE_LIMITS.landmarkScale[1]
      );
      const rotationY = validateWireNumberRange(
        errors,
        lineNumber,
        'L',
        'rotationY',
        coords[3],
        SWG_WIRE_LIMITS.landmarkRotationY[0],
        SWG_WIRE_LIMITS.landmarkRotationY[1]
      );

      if (
        id &&
        lmName &&
        kindCode !== null &&
        x !== null &&
        z !== null &&
        scale !== null &&
        rotationY !== null
      ) {
        landmarks.push({
          id,
          name: lmName,
          kind: CODE_TO_LANDMARK[kindCode],
          x,
          z,
          scale,
          rotationY,
        });
      }
    } else if (line.startsWith('E:')) {
      actorCount++;
      if (
        !validateWireRecordCap(
          errors,
          lineNumber,
          'E',
          actorCount,
          SWG_WIRE_LIMITS.maxActors,
          'actor records'
        )
      ) {
        continue;
      }
      const segs = line.slice(2).split('|');
      if (
        !validateWireColumnCount(
          errors,
          lineNumber,
          'E',
          segs.length,
          4,
          4,
          'columns',
          'pipe-delimited actor columns'
        )
      ) {
        continue;
      }

      const id = decodeTrimmedWireField(segs[0]);
      if (!id) {
        errors.push({
          line: lineNumber,
          section: 'E',
          field: 'id',
          received: segs[0].trim(),
          message: 'actor id must not be empty.',
        });
      }

      const rawArchetype = decodeTrimmedWireField(segs[1]);
      const resolvedArchetype =
        rawArchetype === 'custom_asset'
          ? 'custom_asset'
          : (ACTOR_ARCHETYPE_ALIASES[rawArchetype] ?? rawArchetype);
      let validArchetype: string | null = null;
      if (
        rawArchetype &&
        (resolvedArchetype === 'custom_asset' || CANONICAL_ACTOR_ARCHETYPES.has(resolvedArchetype))
      ) {
        validArchetype = resolvedArchetype;
      } else {
        errors.push({
          line: lineNumber,
          section: 'E',
          field: 'archetypeId',
          received: rawArchetype,
          allowedValues: VALID_SWG_ACTOR_TOKENS,
          message: `unknown actor archetype '${rawArchetype}'. Allowed: ${VALID_SWG_ACTOR_TOKENS.join(', ')}.`,
        });
      }

      const motionMode = validateWireEnum(
        errors,
        lineNumber,
        'E',
        'motionMode',
        segs[2],
        VALID_SWG_MOTION_MODES
      );

      const params = segs[3].split(',');
      if (
        !validateWireColumnCount(
          errors,
          lineNumber,
          'E',
          params.length,
          4,
          4,
          'params',
          'comma-separated actor parameters (count,patrolRadius,altitudeOffset,scale)'
        )
      ) {
        continue;
      }

      const count = validateWireNumberRange(errors, lineNumber, 'E', 'count', params[0], 1, 4);
      const patrolRadius = validateWireNumberRange(
        errors,
        lineNumber,
        'E',
        'patrolRadius',
        params[1],
        8,
        44
      );
      const altitudeOffset = validateWireNumberRange(
        errors,
        lineNumber,
        'E',
        'altitudeOffset',
        params[2],
        0,
        22
      );
      const scale = validateWireNumberRange(errors, lineNumber, 'E', 'scale', params[3], 0.65, 2.0);

      if (
        id &&
        validArchetype !== null &&
        motionMode !== null &&
        count !== null &&
        patrolRadius !== null &&
        altitudeOffset !== null &&
        scale !== null
      ) {
        actors.push({
          id,
          archetypeId: validArchetype,
          motionMode,
          count: Math.round(count),
          patrolRadius,
          altitudeOffset,
          scale,
        });
      }
    } else {
      errors.push({
        line: lineNumber,
        section: 'line',
        field: 'prefix',
        received: line.slice(0, 16),
        message: `unrecognized SWG-Wire prefix '${line.slice(0, 16)}'. Expected '#', 'T:', 'A:', 'B:', 'L:', or 'E:'.`,
      });
    }
  }

  for (const required of ['T:', 'A:', 'B:', 'L:'] as const) {
    if (!seenSections.has(required)) {
      errors.push({
        line: 0,
        section: 'document',
        field: 'section',
        message: `missing required '${required}' section.`,
      });
    }
  }

  if (errors.length > 0 || !terrain || !atmosphere || !biome || landmarks.length === 0) {
    if (errors.length === 0) {
      errors.push({
        line: 0,
        section: 'document',
        field: 'wire',
        message: 'SWG-Wire document is incomplete.',
      });
    }
    return { ok: false, errors };
  }

  return {
    ok: true,
    genome: {
      id: `world_${Date.now()}`,
      name,
      genre,
      description,
      latentCoords,
      terrain,
      atmosphere,
      biome,
      landmarks,
      actors,
    },
    errors: [],
  };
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
