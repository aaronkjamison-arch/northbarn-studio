import { SWG_WIRE_LIMITS, clampWireNumberInward } from '../wire/wireCodecCore';

export type WorldGenre =
  | 'Alpine Fantasy'
  | 'Sci-Fi Desert'
  | 'Volcanic Obsidian'
  | 'Bioluminescent Tropics'
  | 'Arctic Frontier'
  | 'Mythic Sky-Citadel';

export type LandmarkKind =
  | 'monolith_arch'
  | 'citadel_spire'
  | 'observatory_dome'
  | 'aqueduct_span'
  | 'orbital_ring'
  | 'basalt_temple';

export type FloraStyle = 'pine' | 'palm' | 'cypress' | 'crystal' | 'ash_pine';

export type WaterStyle = 'ocean' | 'lava' | 'glacier_ice' | 'cloud_sea';

export type CinemaRigMode = 'free' | 'crane' | 'dolly' | 'orbit' | 'canyon';

export type GeologyObjective =
  | 'hydraulic_erosion'
  | 'thermal_weathering'
  | 'carve_game_paths'
  | 'tectonic_uplift';

export interface TerrainParams {
  seed: number;
  elevation: number; // 6..32m max vertical relief
  roughness: number; // 0.3..0.85 fractal persistence
  frequency: number; // 0.012..0.036 base spatial frequency
  ridgeWeight: number; // 0..1 sharp ridged multifractal blend
  terraceSteps: number; // 0 = smooth, 3..10 = stepped mesas/plateaus
  basinDepth: number; // 0..1 central valley/caldera depression
  waterLevel: number; // -2..10m water/lava/cloud plane height
  erosionPasses: number; // accumulated zero-token hydraulic erosion passes
  pathCarveStrength: number; // 0..1 walkable arena & trail flattening
}

export interface AtmosphereParams {
  timeOfDay: number; // 0..24 hours (6.5 dawn, 12 noon, 17.8 golden hour, 22 night)
  sunAzimuth: number; // 0..360 deg
  fogDensity: number; // 0.002..0.018
  skyZenith: string;
  skyHorizon: string;
  fogColor: string;
  sunColor: string;
  waterColor: string;
  waterStyle: WaterStyle;
  moteColor: string;
}

export interface BiomePalette {
  lowland: string; // shore / valley floor
  midland: string; // grass / sand / tundra
  highland: string; // cliff / rock
  peak: string; // snow / ash / bleached stone
  floraPrimary: string;
  floraAccent: string;
  floraStyle: FloraStyle;
  floraDensity: number; // 0.1..1.0
  rockColor: string;
  landmarkPrimary: string;
  landmarkAccent: string;
}

export interface WorldLandmark {
  id: string;
  name: string;
  kind: LandmarkKind;
  x: number; // -48..48m
  z: number; // -48..48m
  scale: number; // 0.7..2.2
  rotationY: number; // radians
}

export interface WorldActorSpec {
  id: string;
  archetypeId: string; // references Loom3D SEED_ARCHETYPES id
  motionMode: 'walk' | 'flight' | 'surge';
  count: number; // 1..4 instances patrolling
  patrolRadius: number; // 10..42m
  altitudeOffset: number; // 0 for ground walkers, 6..18m for fliers
  scale: number; // 0.7..1.8
}

export interface WorldGenome {
  id: string;
  name: string;
  genre: WorldGenre;
  description: string;
  latentCoords: [number, number]; // [-1, 1] x [-1, 1] (Wild<->Constructed, Arid/Volcanic<->Lush/Aquatic)
  terrain: TerrainParams;
  atmosphere: AtmosphereParams;
  biome: BiomePalette;
  landmarks: WorldLandmark[];
  actors: WorldActorSpec[];
}

export interface CinemaState {
  rigMode: CinemaRigMode;
  playing: boolean;
  progress: number; // 0..1 along camera spline
  focalLengthMm: 24 | 35 | 50 | 85;
  letterbox: boolean;
}

export const DEFAULT_CINEMA_STATE: CinemaState = {
  rigMode: 'free',
  playing: false,
  progress: 0.15,
  focalLengthMm: 35,
  letterbox: false,
};

const VALID_LANDMARKS = new Set<LandmarkKind>([
  'monolith_arch',
  'citadel_spire',
  'observatory_dome',
  'aqueduct_span',
  'orbital_ring',
  'basalt_temple',
]);

const VALID_FLORA = new Set<FloraStyle>([
  'pine',
  'palm',
  'cypress',
  'crystal',
  'ash_pine',
]);

export const ACTOR_ARCHETYPE_ALIASES: Record<string, string> = {
  kestrel_mech: 'kestrel_walker',
  monolith_sentinel: 'monolith_vessel',
};

export const CANONICAL_ACTOR_ARCHETYPES: ReadonlySet<string> = new Set([
  'mantis_automaton',
  'valkyrie_vtol',
  'alpine_stag',
  'kestrel_walker',
  'abyssal_manta',
  'monolith_vessel',
]);

/**
 * Resolves both canonical SEED_ARCHETYPES IDs and legacy actor archetype aliases
 * (e.g. kestrel_mech -> kestrel_walker, monolith_sentinel -> monolith_vessel)
 * to a valid renderable archetype ID, or returns null when missing or unknown.
 */
export function resolveActorArchetypeId(
  rawId: string | undefined | null
): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!trimmed) return null;
  const canonical = ACTOR_ARCHETYPE_ALIASES[trimmed] ?? trimmed;
  return CANONICAL_ACTOR_ARCHETYPES.has(canonical) ? canonical : null;
}

const VALID_WATER = new Set<WaterStyle>([
  'ocean',
  'lava',
  'glacier_ice',
  'cloud_sea',
]);

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo;
}

function safeHex(val: unknown, fallback: string): string {
  if (typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim())) {
    return val.trim();
  }
  return fallback;
}

export function sanitizeWorldGenome(
  raw: Partial<WorldGenome> | null | undefined,
  fallbackName = 'Synthesized World'
): WorldGenome {
  const safeRaw: Partial<WorldGenome> =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const safeFallbackName =
    typeof fallbackName === 'string' && fallbackName.trim()
      ? fallbackName.trim().slice(0, 42)
      : 'Synthesized World';
  const t =
    safeRaw.terrain && typeof safeRaw.terrain === 'object' && !Array.isArray(safeRaw.terrain)
      ? safeRaw.terrain
      : ({} as Partial<TerrainParams>);
  const a =
    safeRaw.atmosphere &&
    typeof safeRaw.atmosphere === 'object' &&
    !Array.isArray(safeRaw.atmosphere)
      ? safeRaw.atmosphere
      : ({} as Partial<AtmosphereParams>);
  const b =
    safeRaw.biome && typeof safeRaw.biome === 'object' && !Array.isArray(safeRaw.biome)
      ? safeRaw.biome
      : ({} as Partial<BiomePalette>);

  const normalizeRotationY = (rawRot: unknown, fallback: number): number => {
    const n = Number(rawRot);
    const base = Number.isFinite(n) ? n : fallback;
    const wrapped = base % (Math.PI * 2);
    const zeroSafe = Object.is(wrapped, -0) ? 0 : wrapped;
    return clampWireNumberInward(
      zeroSafe,
      SWG_WIRE_LIMITS.landmarkRotationY[0],
      SWG_WIRE_LIMITS.landmarkRotationY[1],
      2,
      0
    );
  };

  const landmarks: WorldLandmark[] =
    Array.isArray(safeRaw.landmarks) && safeRaw.landmarks.length > 0
      ? safeRaw.landmarks.slice(0, SWG_WIRE_LIMITS.maxLandmarks).map((lmRaw, i) => {
          const lm =
            lmRaw && typeof lmRaw === 'object' && !Array.isArray(lmRaw)
              ? (lmRaw as Partial<WorldLandmark>)
              : {};
          const lmId = typeof lm.id === 'string' ? lm.id.trim() : '';
          const lmName = typeof lm.name === 'string' ? lm.name.trim() : '';
          return {
            id: lmId || `lm_${i}`,
            name: lmName
              ? lmName.slice(0, SWG_WIRE_LIMITS.maxLandmarkNameLen)
              : `Landmark ${i + 1}`,
            kind: VALID_LANDMARKS.has(lm.kind as LandmarkKind)
              ? (lm.kind as LandmarkKind)
              : 'monolith_arch',
            x: clamp(
              Number(lm.x ?? 0),
              SWG_WIRE_LIMITS.landmarkCoord[0],
              SWG_WIRE_LIMITS.landmarkCoord[1]
            ),
            z: clamp(
              Number(lm.z ?? 0),
              SWG_WIRE_LIMITS.landmarkCoord[0],
              SWG_WIRE_LIMITS.landmarkCoord[1]
            ),
            scale: clamp(
              Number(lm.scale ?? 1.2),
              SWG_WIRE_LIMITS.landmarkScale[0],
              SWG_WIRE_LIMITS.landmarkScale[1]
            ),
            rotationY: normalizeRotationY(lm.rotationY, i * 1.1),
          };
        })
      : [
          {
            id: 'lm_0',
            name: 'Horizon Gate',
            kind: 'monolith_arch',
            x: 0,
            z: -14,
            scale: 1.4,
            rotationY: 0.2,
          },
          {
            id: 'lm_1',
            name: 'Ridge Spire',
            kind: 'citadel_spire',
            x: 22,
            z: -24,
            scale: 1.25,
            rotationY: -0.6,
          },
        ];

  let actors: WorldActorSpec[];
  if (Array.isArray(safeRaw.actors)) {
    actors = [];
    for (const [i, acRaw] of safeRaw.actors.slice(0, SWG_WIRE_LIMITS.maxActors).entries()) {
      const ac =
        acRaw && typeof acRaw === 'object' && !Array.isArray(acRaw)
          ? (acRaw as Partial<WorldActorSpec>)
          : {};
      const acId = typeof ac.id === 'string' ? ac.id.trim() : '';
      const rawArchetypeId = typeof ac.archetypeId === 'string' ? ac.archetypeId.trim() : '';
      const resolvedArchetypeId =
        rawArchetypeId === 'custom_asset'
          ? 'custom_asset'
          : resolveActorArchetypeId(ac.archetypeId);
      if (!resolvedArchetypeId) {
        console.warn(
          `[worldGenome] Dropping actor "${acId || `act_${i}`}" with unknown archetypeId "${String(ac.archetypeId ?? '')}".`
        );
        continue;
      }
      actors.push({
        id: acId || `act_${i}`,
        archetypeId: resolvedArchetypeId,
        motionMode:
          ac.motionMode === 'walk' || ac.motionMode === 'flight' || ac.motionMode === 'surge'
            ? ac.motionMode
            : 'flight',
        count: Math.round(
          clamp(Number(ac.count ?? 2), SWG_WIRE_LIMITS.actorCount[0], SWG_WIRE_LIMITS.actorCount[1])
        ),
        patrolRadius: clamp(
          Number(ac.patrolRadius ?? 22),
          SWG_WIRE_LIMITS.actorPatrolRadius[0],
          SWG_WIRE_LIMITS.actorPatrolRadius[1]
        ),
        altitudeOffset: clamp(
          Number(ac.altitudeOffset ?? 0),
          SWG_WIRE_LIMITS.actorAltitudeOffset[0],
          SWG_WIRE_LIMITS.actorAltitudeOffset[1]
        ),
        scale: clamp(
          Number(ac.scale ?? 1.1),
          SWG_WIRE_LIMITS.actorScale[0],
          SWG_WIRE_LIMITS.actorScale[1]
        ),
      });
    }
  } else {
    actors = [
      {
        id: 'act_0',
        archetypeId: 'valkyrie_vtol',
        motionMode: 'flight',
        count: 2,
        patrolRadius: 26,
        altitudeOffset: 11,
        scale: 1.25,
      },
    ];
  }

  const lx = Array.isArray(safeRaw.latentCoords)
    ? clamp(Number(safeRaw.latentCoords[0] ?? 0), -1, 1)
    : 0;
  const ly = Array.isArray(safeRaw.latentCoords)
    ? clamp(Number(safeRaw.latentCoords[1] ?? 0), -1, 1)
    : 0;

  return {
    id:
      typeof safeRaw.id === 'string' && safeRaw.id.trim()
        ? safeRaw.id.trim()
        : `world_${Date.now()}`,
    name:
      typeof safeRaw.name === 'string' && safeRaw.name.trim()
        ? safeRaw.name.trim().slice(0, 42)
        : safeFallbackName,
    genre:
      typeof safeRaw.genre === 'string' && safeRaw.genre.trim()
        ? (safeRaw.genre.trim().slice(0, 42) as WorldGenre)
        : 'Alpine Fantasy',
    description:
      typeof safeRaw.description === 'string' && safeRaw.description.trim()
        ? safeRaw.description.trim().slice(0, 180)
        : 'Procedural 3D world compiled from symbolic latent topology.',
    latentCoords: [lx, ly],
    terrain: {
      seed: Math.round(clamp(Number(t.seed ?? 101), 1, 99999)),
      elevation: clamp(Number(t.elevation ?? 18), 6, 34),
      roughness: clamp(Number(t.roughness ?? 0.54), 0.25, 0.85),
      frequency: clamp(Number(t.frequency ?? 0.022), 0.011, 0.038),
      ridgeWeight: clamp(Number(t.ridgeWeight ?? 0.45), 0, 1),
      terraceSteps: Math.round(clamp(Number(t.terraceSteps ?? 0), 0, 12)),
      basinDepth: clamp(Number(t.basinDepth ?? 0.35), 0, 1),
      waterLevel: clamp(Number(t.waterLevel ?? 2.4), -3, 12),
      erosionPasses: Math.round(clamp(Number(t.erosionPasses ?? 0), 0, 12)),
      pathCarveStrength: clamp(Number(t.pathCarveStrength ?? 0.25), 0, 1),
    },
    atmosphere: {
      timeOfDay: clamp(Number(a.timeOfDay ?? 16.4), 0, 24),
      sunAzimuth: clamp(Number(a.sunAzimuth ?? 42), 0, 360),
      fogDensity: clamp(Number(a.fogDensity ?? 0.0075), 0.002, 0.02),
      skyZenith: safeHex(a.skyZenith, '#3b6ea8'),
      skyHorizon: safeHex(a.skyHorizon, '#d8e3ec'),
      fogColor: safeHex(a.fogColor, '#cfdbe5'),
      sunColor: safeHex(a.sunColor, '#ffe9c4'),
      waterColor: safeHex(a.waterColor, '#2e6f7e'),
      waterStyle: VALID_WATER.has(a.waterStyle as WaterStyle)
        ? (a.waterStyle as WaterStyle)
        : 'ocean',
      moteColor: safeHex(a.moteColor, '#fff4d6'),
    },
    biome: {
      lowland: safeHex(b.lowland, '#b8ab8e'),
      midland: safeHex(b.midland, '#54734d'),
      highland: safeHex(b.highland, '#666b73'),
      peak: safeHex(b.peak, '#e6ebf0'),
      floraPrimary: safeHex(b.floraPrimary, '#2f5239'),
      floraAccent: safeHex(b.floraAccent, '#4a6b48'),
      floraStyle: VALID_FLORA.has(b.floraStyle as FloraStyle)
        ? (b.floraStyle as FloraStyle)
        : 'pine',
      floraDensity: clamp(Number(b.floraDensity ?? 0.65), 0.08, 1),
      rockColor: safeHex(b.rockColor, '#6e737b'),
      landmarkPrimary: safeHex(b.landmarkPrimary, '#cfd4da'),
      landmarkAccent: safeHex(b.landmarkAccent, '#b8864b'),
    },
    landmarks,
    actors,
  };
}
