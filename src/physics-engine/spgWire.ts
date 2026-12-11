import {
  SPG_WIRE_LIMITS,
  allocateUniqueWireId,
  clampWireNumberInward,
  decodeTrimmedWireField,
  escapeWireField,
  fmtWireNumber,
  parseStrictFiniteNumber,
  parseWireBoolean,
  splitIndexedWireLines,
  splitWireLines,
  unescapeWireField,
  validateWireBoolean,
  validateWireColumnCount,
  validateWireEnum,
  validateWireHexColor,
  validateWireNumberRange,
  validateWireRecordCap,
  type WireValidationError,
} from '../wire/wireCodecCore';

export type ArenaShape =
  | 'stadium_rink'
  | 'walled_court'
  | 'floating_platform'
  | 'open_circuit';

export type SurfaceMaterial =
  | 'ice'
  | 'turf'
  | 'asphalt'
  | 'lunar_regolith'
  | 'neon_grid';

export type GameRuleMode = 'goals' | 'knockout' | 'collect' | 'checkpoints';

export type ActorChassis = 'skater' | 'rover' | 'hovercraft' | 'mech_striker';

export type BallKind = 'puck' | 'ball' | 'orb' | 'none';

export type ArenaPropKind = 'bumper' | 'ramp' | 'crate' | 'spinner' | 'boost_pad';

export type TacticalPolicyId =
  | 'balanced_122'
  | 'aggressive_press'
  | 'defensive_counter'
  | 'chaos_brawl';

export interface ArenaPropSpec {
  id: string;
  kind: ArenaPropKind;
  x: number;
  z: number;
  radius: number; // collision radius or half-extent
  height: number;
  angle: number; // radians (ramp facing / boost dir / spinner phase)
  strength: number; // bounce restitution, boost impulse, or spin rad/s
}

export interface ArenaConfig {
  shape: ArenaShape;
  surface: SurfaceMaterial;
  length: number; // X axis total length in meters (34..68)
  width: number; // Z axis total width in meters (22..44)
  cornerRadius: number; // Rounded corner radius (0..14)
  wallHeight: number; // Perimeter barrier height (0 for open falloff)
  goalLineOffset: number; // Distance from end edge to goal line
  goalWidth: number;
  goalDepth: number;
  goalHeight: number;
  skyColor: string;
  accentColor: string;
}

export interface PhysicsWorldParams {
  gravity: number; // m/s^2 (1.5..18)
  glideFriction: number; // Forward damping (0.08..2.4)
  lateralGrip: number; // Sideways edge/tire carving grip (1.2..16)
  objectDrag: number; // Puck/ball surface drag (0.04..1.4)
  wallRestitution: number; // Bounce off walls/bumpers (0.3..0.98)
  objectRestitution: number; // Vertical ground bounce for ball/orb (0.1..0.92)
}

export interface ActorPhysicsParams {
  chassis: ActorChassis;
  mass: number; // kg-normalized (0.6..2.8)
  maxSpeed: number; // m/s (10..28)
  acceleration: number; // m/s^2 (16..62)
  boostMultiplier: number; // Shift sprint/turbo boost (1.15..1.85)
  turnRate: number; // rad/s (4..14)
  actionImpulse: number; // Charged shot / slam / dash power (12..54)
  quickImpulse: number; // Tap wristshot / pass / hop power (8..34)
  ramImpulse: number; // Body-check / collision ram force (8..32)
}

export interface BallPhysicsParams {
  kind: BallKind;
  radius: number; // meters (0.28..1.35)
  mass: number; // relative mass (0.15..1.4)
  magneticCarry: number; // 0..1 how strongly skater stick/nose guides the ball
  liftFactor: number; // 0..1 vertical launch loft on charged shots
}

export interface GameRulesConfig {
  mode: GameRuleMode;
  teamSize: number; // Actors per side excluding keeper (1..3)
  includeKeepers: boolean; // Goalies in 'goals' mode
  matchSeconds: number; // Match clock in seconds (45..240)
  scoreTarget: number; // First to N goals/KO/cores/laps (0 = timer only)
  aiSkill: number; // 0.3..1.0
  aiAggression: number; // 0.2..1.0
  tactic: TacticalPolicyId;
}

export interface TeamPalette {
  name: string;
  abbr: string;
  primary: string;
  secondary: string;
  accent: string;
}

export interface PhysicsGameGenome {
  id: string;
  name: string;
  genre: string;
  pitch: string;
  arena: ArenaConfig;
  physics: PhysicsWorldParams;
  actor: ActorPhysicsParams;
  ball: BallPhysicsParams;
  rules: GameRulesConfig;
  props: ArenaPropSpec[];
  homeTeam: TeamPalette;
  awayTeam: TeamPalette;
}

export interface GameTokenEconomy {
  wireTokens: number;
  wireChars: number;
  traditionalEngineTokens: number;
  compressionRatio: number;
}

export const GAME_TEMPLATES: PhysicsGameGenome[] = [
  // 1. Flagship Ice Hockey (the user's original example — crisp pro simulation)
  {
    id: 'pro_ice_hockey',
    name: 'Northstar Pro Hockey',
    genre: 'Ice Sports Physics',
    pitch:
      'Glassy indoor hockey rink with anisotropic skate edge-carving, 45 m/s slapshots, metallic goalpost rebounds, and 3v3 + goalie AI.',
    arena: {
      shape: 'stadium_rink',
      surface: 'ice',
      length: 54,
      width: 26,
      cornerRadius: 7.4,
      wallHeight: 1.15,
      goalLineOffset: 4.3,
      goalWidth: 2.65,
      goalDepth: 1.25,
      goalHeight: 1.38,
      skyColor: '#121a28',
      accentColor: '#38bdf8',
    },
    physics: {
      gravity: 9.81,
      glideFriction: 0.32,
      lateralGrip: 7.6,
      objectDrag: 0.22,
      wallRestitution: 0.8,
      objectRestitution: 0.38,
    },
    actor: {
      chassis: 'skater',
      mass: 1.0,
      maxSpeed: 15.5,
      acceleration: 32,
      boostMultiplier: 1.32,
      turnRate: 9.4,
      actionImpulse: 38,
      quickImpulse: 24,
      ramImpulse: 16,
    },
    ball: {
      kind: 'puck',
      radius: 0.34,
      mass: 0.22,
      magneticCarry: 0.86,
      liftFactor: 0.24,
    },
    rules: {
      mode: 'goals',
      teamSize: 3,
      includeKeepers: true,
      matchSeconds: 120,
      scoreTarget: 5,
      aiSkill: 0.74,
      aiAggression: 0.62,
      tactic: 'balanced_122',
    },
    props: [],
    homeTeam: {
      name: 'Northstar Wolves',
      abbr: 'NSW',
      primary: '#1d4ed8',
      secondary: '#f8fafc',
      accent: '#38bdf8',
    },
    awayTeam: {
      name: 'Ironforge Titans',
      abbr: 'IFT',
      primary: '#b91c1c',
      secondary: '#fef2f2',
      accent: '#f59e0b',
    },
  },

  // 2. Rocket Physics Car Soccer (oversized bouncy ball + ramps + boost pads)
  {
    id: 'rocket_arena',
    name: 'Turbo Rocket Arena',
    genre: 'Vehicular Ball Physics',
    pitch:
      'High-octane physics car soccer with turbo drift rovers, launch ramps, boost pads, and a giant high-restitution stadium ball.',
    arena: {
      shape: 'stadium_rink',
      surface: 'turf',
      length: 60,
      width: 34,
      cornerRadius: 8.5,
      wallHeight: 2.2,
      goalLineOffset: 2.0,
      goalWidth: 6.4,
      goalDepth: 2.4,
      goalHeight: 3.1,
      skyColor: '#0e1d2f',
      accentColor: '#f97316',
    },
    physics: {
      gravity: 9.81,
      glideFriction: 0.62,
      lateralGrip: 9.5,
      objectDrag: 0.18,
      wallRestitution: 0.86,
      objectRestitution: 0.78,
    },
    actor: {
      chassis: 'rover',
      mass: 1.45,
      maxSpeed: 21.0,
      acceleration: 40,
      boostMultiplier: 1.52,
      turnRate: 8.2,
      actionImpulse: 44,
      quickImpulse: 28,
      ramImpulse: 22,
    },
    ball: {
      kind: 'ball',
      radius: 1.25,
      mass: 0.48,
      magneticCarry: 0.18,
      liftFactor: 0.56,
    },
    rules: {
      mode: 'goals',
      teamSize: 2,
      includeKeepers: true,
      matchSeconds: 120,
      scoreTarget: 5,
      aiSkill: 0.72,
      aiAggression: 0.74,
      tactic: 'aggressive_press',
    },
    props: [
      { id: 'bp1', kind: 'boost_pad', x: -12, z: -10, radius: 1.9, height: 0.12, angle: 0, strength: 16 },
      { id: 'bp2', kind: 'boost_pad', x: 12, z: 10, radius: 1.9, height: 0.12, angle: Math.PI, strength: 16 },
      { id: 'bp3', kind: 'boost_pad', x: -12, z: 10, radius: 1.9, height: 0.12, angle: 0, strength: 16 },
      { id: 'bp4', kind: 'boost_pad', x: 12, z: -10, radius: 1.9, height: 0.12, angle: Math.PI, strength: 16 },
      { id: 'rmp1', kind: 'ramp', x: 0, z: -11.5, radius: 2.8, height: 1.0, angle: Math.PI / 2, strength: 11 },
      { id: 'rmp2', kind: 'ramp', x: 0, z: 11.5, radius: 2.8, height: 1.0, angle: -Math.PI / 2, strength: 11 },
    ],
    homeTeam: {
      name: 'Cobalt Striker',
      abbr: 'CBL',
      primary: '#0284c7',
      secondary: '#e0f2fe',
      accent: '#38bdf8',
    },
    awayTeam: {
      name: 'Solaris Drift',
      abbr: 'SLR',
      primary: '#ea580c',
      secondary: '#fff7ed',
      accent: '#fbbf24',
    },
  },

  // 3. Titan Sumo Knockout (floating platform + rotating sweeper + bumpers + pure momentum impulse)
  {
    id: 'sumo_knockout',
    name: 'Titan Sumo Knockout',
    genre: 'Impulse Brawler Physics',
    pitch:
      'Suspended lunar-rock knockout platform with a rotating kinetic sweeper bar, elastic bumpers, and heavy momentum-transfer mech rams.',
    arena: {
      shape: 'floating_platform',
      surface: 'lunar_regolith',
      length: 36,
      width: 36,
      cornerRadius: 14,
      wallHeight: 0,
      goalLineOffset: 0,
      goalWidth: 0,
      goalDepth: 0,
      goalHeight: 0,
      skyColor: '#1a1523',
      accentColor: '#f59e0b',
    },
    physics: {
      gravity: 7.4,
      glideFriction: 0.55,
      lateralGrip: 6.4,
      objectDrag: 0.25,
      wallRestitution: 0.94,
      objectRestitution: 0.4,
    },
    actor: {
      chassis: 'mech_striker',
      mass: 1.8,
      maxSpeed: 14.5,
      acceleration: 34,
      boostMultiplier: 1.45,
      turnRate: 9.8,
      actionImpulse: 34,
      quickImpulse: 22,
      ramImpulse: 29,
    },
    ball: {
      kind: 'none',
      radius: 0.5,
      mass: 0.3,
      magneticCarry: 0,
      liftFactor: 0.2,
    },
    rules: {
      mode: 'knockout',
      teamSize: 3,
      includeKeepers: false,
      matchSeconds: 90,
      scoreTarget: 8,
      aiSkill: 0.76,
      aiAggression: 0.88,
      tactic: 'chaos_brawl',
    },
    props: [
      { id: 'sp1', kind: 'spinner', x: 0, z: 0, radius: 7.2, height: 0.9, angle: 0, strength: 1.15 },
      { id: 'bm1', kind: 'bumper', x: -8.5, z: -7.5, radius: 1.5, height: 1.4, angle: 0, strength: 1.35 },
      { id: 'bm2', kind: 'bumper', x: 8.5, z: 7.5, radius: 1.5, height: 1.4, angle: 0, strength: 1.35 },
      { id: 'bm3', kind: 'bumper', x: -8.5, z: 7.5, radius: 1.5, height: 1.4, angle: 0, strength: 1.35 },
      { id: 'bm4', kind: 'bumper', x: 8.5, z: -7.5, radius: 1.5, height: 1.4, angle: 0, strength: 1.35 },
      { id: 'cr1', kind: 'crate', x: 0, z: -11, radius: 1.0, height: 1.1, angle: 0, strength: 1.0 },
      { id: 'cr2', kind: 'crate', x: 0, z: 11, radius: 1.0, height: 1.1, angle: 0, strength: 1.0 },
    ],
    homeTeam: {
      name: 'Vanguard Heavy',
      abbr: 'VNG',
      primary: '#0f766e',
      secondary: '#ccfbf1',
      accent: '#2dd4bf',
    },
    awayTeam: {
      name: 'Obsidian Maulers',
      abbr: 'OBS',
      primary: '#9f1239',
      secondary: '#ffe4e6',
      accent: '#fb7185',
    },
  },

  // 4. Orbital Zero-G Core Rush (low gravity thruster drift + collect & bank orbs + pinball bumpers)
  {
    id: 'orbital_core_rush',
    name: 'Orbital Core Rush',
    genre: 'Zero-G Thruster Physics',
    pitch:
      'Low-gravity orbital deck where thruster hovercrafts drift between pinball bumpers to snatch, guard, and bank kinetic energy cores.',
    arena: {
      shape: 'walled_court',
      surface: 'neon_grid',
      length: 50,
      width: 32,
      cornerRadius: 4.5,
      wallHeight: 1.5,
      goalLineOffset: 3.5,
      goalWidth: 4.0,
      goalDepth: 1.5,
      goalHeight: 1.8,
      skyColor: '#090d1a',
      accentColor: '#22d3ee',
    },
    physics: {
      gravity: 2.8,
      glideFriction: 0.18,
      lateralGrip: 3.2,
      objectDrag: 0.12,
      wallRestitution: 0.94,
      objectRestitution: 0.85,
    },
    actor: {
      chassis: 'hovercraft',
      mass: 0.95,
      maxSpeed: 19.5,
      acceleration: 30,
      boostMultiplier: 1.55,
      turnRate: 7.8,
      actionImpulse: 38,
      quickImpulse: 24,
      ramImpulse: 21,
    },
    ball: {
      kind: 'orb',
      radius: 0.65,
      mass: 0.25,
      magneticCarry: 0.45,
      liftFactor: 0.45,
    },
    rules: {
      mode: 'collect',
      teamSize: 2,
      includeKeepers: false,
      matchSeconds: 90,
      scoreTarget: 12,
      aiSkill: 0.72,
      aiAggression: 0.7,
      tactic: 'chaos_brawl',
    },
    props: [
      { id: 'bm1', kind: 'bumper', x: 0, z: 0, radius: 2.0, height: 1.6, angle: 0, strength: 1.45 },
      { id: 'bm2', kind: 'bumper', x: -13, z: -7, radius: 1.4, height: 1.4, angle: 0, strength: 1.3 },
      { id: 'bm3', kind: 'bumper', x: 13, z: 7, radius: 1.4, height: 1.4, angle: 0, strength: 1.3 },
      { id: 'bm4', kind: 'bumper', x: -13, z: 7, radius: 1.4, height: 1.4, angle: 0, strength: 1.3 },
      { id: 'bm5', kind: 'bumper', x: 13, z: -7, radius: 1.4, height: 1.4, angle: 0, strength: 1.3 },
      { id: 'bp1', kind: 'boost_pad', x: 0, z: -11, radius: 1.8, height: 0.12, angle: 0, strength: 18 },
      { id: 'bp2', kind: 'boost_pad', x: 0, z: 11, radius: 1.8, height: 0.12, angle: Math.PI, strength: 18 },
    ],
    homeTeam: {
      name: 'Ion Gliders',
      abbr: 'ION',
      primary: '#0891b2',
      secondary: '#ecfeff',
      accent: '#22d3ee',
    },
    awayTeam: {
      name: 'Pulse Raiders',
      abbr: 'PLS',
      primary: '#7c3aed',
      secondary: '#f5f3ff',
      accent: '#c084fc',
    },
  },

  // 5. Apex Drift Circuit (physics checkpoint racing with ramps, boost pads & lateral tire drift)
  {
    id: 'apex_drift_circuit',
    name: 'Apex Drift Circuit',
    genre: 'Arcade Drift Physics',
    pitch:
      'High-speed oval circuit with counter-steer drift physics, turbo boost strips, jump ramps, and aggressive AI pack racers.',
    arena: {
      shape: 'open_circuit',
      surface: 'asphalt',
      length: 64,
      width: 38,
      cornerRadius: 13.5,
      wallHeight: 1.1,
      goalLineOffset: 0,
      goalWidth: 0,
      goalDepth: 0,
      goalHeight: 0,
      skyColor: '#18202c',
      accentColor: '#eab308',
    },
    physics: {
      gravity: 11.0,
      glideFriction: 0.46,
      lateralGrip: 6.2,
      objectDrag: 0.3,
      wallRestitution: 0.62,
      objectRestitution: 0.3,
    },
    actor: {
      chassis: 'rover',
      mass: 1.25,
      maxSpeed: 24.5,
      acceleration: 44,
      boostMultiplier: 1.48,
      turnRate: 7.4,
      actionImpulse: 24,
      quickImpulse: 16,
      ramImpulse: 18,
    },
    ball: {
      kind: 'none',
      radius: 0.4,
      mass: 0.2,
      magneticCarry: 0,
      liftFactor: 0,
    },
    rules: {
      mode: 'checkpoints',
      teamSize: 2,
      includeKeepers: false,
      matchSeconds: 120,
      scoreTarget: 12, // 3 laps x 4 gates
      aiSkill: 0.78,
      aiAggression: 0.6,
      tactic: 'aggressive_press',
    },
    props: [
      { id: 'bp1', kind: 'boost_pad', x: 0, z: -13.5, radius: 2.2, height: 0.12, angle: 0, strength: 18 },
      { id: 'bp2', kind: 'boost_pad', x: 0, z: 13.5, radius: 2.2, height: 0.12, angle: Math.PI, strength: 18 },
      { id: 'rmp1', kind: 'ramp', x: 12, z: -13.5, radius: 2.8, height: 0.95, angle: 0, strength: 10 },
      { id: 'rmp2', kind: 'ramp', x: -12, z: 13.5, radius: 2.8, height: 0.95, angle: Math.PI, strength: 10 },
      { id: 'bm1', kind: 'bumper', x: -10, z: 0, radius: 2.4, height: 1.3, angle: 0, strength: 1.2 },
      { id: 'bm2', kind: 'bumper', x: 10, z: 0, radius: 2.4, height: 1.3, angle: 0, strength: 1.2 },
    ],
    homeTeam: {
      name: 'Apex GT',
      abbr: 'APX',
      primary: '#ca8a04',
      secondary: '#fefce8',
      accent: '#fde047',
    },
    awayTeam: {
      name: 'Carbon Rivals',
      abbr: 'CRB',
      primary: '#dc2626',
      secondary: '#fef2f2',
      accent: '#f87171',
    },
  },
];

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function fmt(n: number, d = 2): string {
  return fmtWireNumber(n, d);
}

function sanitizeHex(hex: string | undefined, fallback: string): string {
  if (typeof hex !== 'string') return fallback;
  const trimmed = hex.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback;
}

export function sanitizeGameGenome(
  input: Partial<PhysicsGameGenome> | null | undefined,
  fallbackName = 'Custom Physics Game'
): PhysicsGameGenome {
  const base = GAME_TEMPLATES[0];
  const validShapes: ArenaShape[] = [
    'stadium_rink',
    'walled_court',
    'floating_platform',
    'open_circuit',
  ];
  const validSurfaces: SurfaceMaterial[] = [
    'ice',
    'turf',
    'asphalt',
    'lunar_regolith',
    'neon_grid',
  ];
  const validModes: GameRuleMode[] = [
    'goals',
    'knockout',
    'collect',
    'checkpoints',
  ];
  const validChassis: ActorChassis[] = [
    'skater',
    'rover',
    'hovercraft',
    'mech_striker',
  ];
  const validBalls: BallKind[] = ['puck', 'ball', 'orb', 'none'];
  const validProps: ArenaPropKind[] = [
    'bumper',
    'ramp',
    'crate',
    'spinner',
    'boost_pad',
  ];
  const validTactics: TacticalPolicyId[] = [
    'balanced_122',
    'aggressive_press',
    'defensive_counter',
    'chaos_brawl',
  ];

  const a = input?.arena ?? base.arena;
  const p = input?.physics ?? base.physics;
  const ac = input?.actor ?? base.actor;
  const b = input?.ball ?? base.ball;
  const r = input?.rules ?? base.rules;
  const ht = input?.homeTeam ?? base.homeTeam;
  const at = input?.awayTeam ?? base.awayTeam;

  const shape =
    a.shape && validShapes.includes(a.shape) ? a.shape : base.arena.shape;
  const surface =
    a.surface && validSurfaces.includes(a.surface)
      ? a.surface
      : base.arena.surface;
  const mode =
    r.mode && validModes.includes(r.mode) ? r.mode : base.rules.mode;
  const chassis =
    ac.chassis && validChassis.includes(ac.chassis)
      ? ac.chassis
      : base.actor.chassis;
  const ballKind =
    b.kind && validBalls.includes(b.kind) ? b.kind : base.ball.kind;

  const safeFallbackName =
    typeof fallbackName === 'string' && fallbackName.trim()
      ? fallbackName.trim().slice(0, SPG_WIRE_LIMITS.maxNameLen)
      : 'Synthesized Physics Game';

  const length = clamp(
    Number(a.length ?? base.arena.length),
    SPG_WIRE_LIMITS.arenaLength[0],
    SPG_WIRE_LIMITS.arenaLength[1]
  );
  const width = clamp(
    Number(a.width ?? base.arena.width),
    SPG_WIRE_LIMITS.arenaWidth[0],
    SPG_WIRE_LIMITS.arenaWidth[1]
  );
  const encodedLength = Number(fmt(length, 1));
  const encodedWidth = Number(fmt(width, 1));
  const minDimForMax = Math.min(length, width, encodedLength, encodedWidth);
  const minDimForMin = Math.max(
    Math.min(length, width),
    Math.min(encodedLength, encodedWidth)
  );
  const maxCorner = Math.min(
    SPG_WIRE_LIMITS.maxCornerRadius,
    minDimForMax * SPG_WIRE_LIMITS.maxCornerRatio
  );
  const minCorner =
    shape === 'floating_platform'
      ? Math.min(maxCorner, minDimForMin * SPG_WIRE_LIMITS.floatingMinCornerRatio)
      : 0;
  const maxPropX = Math.min(length, encodedLength) * SPG_WIRE_LIMITS.propCoordRatio;
  const maxPropZ = Math.min(width, encodedWidth) * SPG_WIRE_LIMITS.propCoordRatio;

  const rawProps = Array.isArray(input?.props) ? input.props : [];
  const usedPropIds = new Set<string>();
  const props: ArenaPropSpec[] = rawProps
    .slice(0, SPG_WIRE_LIMITS.maxProps)
    .map((pr, idx) => {
      const kind =
        pr?.kind && validProps.includes(pr.kind) ? pr.kind : 'bumper';
      const rawPropId = typeof pr?.id === 'string' ? pr.id.trim() : '';
      const id = allocateUniqueWireId(
        rawPropId || `pr${idx + 1}`,
        usedPropIds,
        SPG_WIRE_LIMITS.maxPropIdLen,
        'pr'
      );
      return {
        id,
        kind,
        x: clampWireNumberInward(Number(pr?.x ?? 0), -maxPropX, maxPropX, 1, 0),
        z: clampWireNumberInward(Number(pr?.z ?? 0), -maxPropZ, maxPropZ, 1, 0),
        radius: clamp(
          Number(pr?.radius ?? (kind === 'spinner' ? 6.5 : 1.6)),
          SPG_WIRE_LIMITS.propRadiusMin,
          kind === 'spinner'
            ? SPG_WIRE_LIMITS.propRadiusMaxSpinner
            : SPG_WIRE_LIMITS.propRadiusMaxDefault
        ),
        height: clamp(
          Number(pr?.height ?? 1.2),
          SPG_WIRE_LIMITS.propHeight[0],
          SPG_WIRE_LIMITS.propHeight[1]
        ),
        angle: Number.isFinite(Number(pr?.angle)) ? Number(pr?.angle) : 0,
        strength: clamp(
          Number(pr?.strength ?? 1.2),
          SPG_WIRE_LIMITS.propStrength[0],
          SPG_WIRE_LIMITS.propStrength[1]
        ),
      };
    });

  return {
    id:
      typeof input?.id === 'string' && input.id.trim()
        ? input.id.trim().slice(0, SPG_WIRE_LIMITS.maxIdLen)
        : `spg_${mode}_${Math.round(length)}`,
    name:
      typeof input?.name === 'string' && input.name.trim()
        ? input.name.trim().slice(0, SPG_WIRE_LIMITS.maxNameLen)
        : safeFallbackName,
    genre:
      typeof input?.genre === 'string' && input.genre.trim()
        ? input.genre.trim().slice(0, SPG_WIRE_LIMITS.maxGenreLen)
        : 'Physics Game',
    pitch:
      typeof input?.pitch === 'string' && input.pitch.trim()
        ? input.pitch.trim().slice(0, SPG_WIRE_LIMITS.maxPitchLen)
        : base.pitch,
    arena: {
      shape,
      surface,
      length,
      width,
      cornerRadius: clampWireNumberInward(
        Number(a.cornerRadius ?? base.arena.cornerRadius),
        minCorner,
        maxCorner,
        1,
        minCorner
      ),
      wallHeight:
        shape === 'floating_platform'
          ? 0
          : clamp(Number(a.wallHeight ?? base.arena.wallHeight), 0.5, 3.2),
      goalLineOffset: clamp(
        Number(a.goalLineOffset ?? base.arena.goalLineOffset),
        0,
        6.5
      ),
      goalWidth: clamp(Number(a.goalWidth ?? base.arena.goalWidth), 0, 8.5),
      goalDepth: clamp(Number(a.goalDepth ?? base.arena.goalDepth), 0, 3.2),
      goalHeight: clamp(Number(a.goalHeight ?? base.arena.goalHeight), 0, 3.8),
      skyColor: sanitizeHex(a.skyColor, base.arena.skyColor),
      accentColor: sanitizeHex(a.accentColor, base.arena.accentColor),
    },
    physics: {
      gravity: clamp(Number(p.gravity ?? base.physics.gravity), 1.5, 18),
      glideFriction: clamp(
        Number(p.glideFriction ?? base.physics.glideFriction),
        0.08,
        2.4
      ),
      lateralGrip: clamp(
        Number(p.lateralGrip ?? base.physics.lateralGrip),
        1.2,
        16
      ),
      objectDrag: clamp(
        Number(p.objectDrag ?? base.physics.objectDrag),
        0.04,
        1.4
      ),
      wallRestitution: clamp(
        Number(p.wallRestitution ?? base.physics.wallRestitution),
        0.3,
        0.98
      ),
      objectRestitution: clamp(
        Number(p.objectRestitution ?? base.physics.objectRestitution),
        0.1,
        0.92
      ),
    },
    actor: {
      chassis,
      mass: clamp(Number(ac.mass ?? base.actor.mass), 0.6, 2.8),
      maxSpeed: clamp(Number(ac.maxSpeed ?? base.actor.maxSpeed), 10, 28),
      acceleration: clamp(
        Number(ac.acceleration ?? base.actor.acceleration),
        16,
        62
      ),
      boostMultiplier: clamp(
        Number(ac.boostMultiplier ?? base.actor.boostMultiplier),
        1.15,
        1.85
      ),
      turnRate: clamp(Number(ac.turnRate ?? base.actor.turnRate), 4.0, 14),
      actionImpulse: clamp(
        Number(ac.actionImpulse ?? base.actor.actionImpulse),
        12,
        54
      ),
      quickImpulse: clamp(
        Number(ac.quickImpulse ?? base.actor.quickImpulse),
        8,
        34
      ),
      ramImpulse: clamp(
        Number(ac.ramImpulse ?? base.actor.ramImpulse),
        8,
        32
      ),
    },
    ball: {
      kind: mode === 'goals' && ballKind === 'none' ? 'ball' : ballKind,
      radius: clamp(Number(b.radius ?? base.ball.radius), 0.28, 1.45),
      mass: clamp(Number(b.mass ?? base.ball.mass), 0.15, 1.4),
      magneticCarry: clamp(
        Number(b.magneticCarry ?? base.ball.magneticCarry),
        0,
        0.95
      ),
      liftFactor: clamp(Number(b.liftFactor ?? base.ball.liftFactor), 0, 0.9),
    },
    rules: {
      mode,
      teamSize: Math.round(
        clamp(Number(r.teamSize ?? base.rules.teamSize), 1, 3)
      ),
      includeKeepers:
        mode === 'goals'
          ? typeof r.includeKeepers === 'boolean'
            ? r.includeKeepers
            : true
          : false,
      matchSeconds: Math.round(
        clamp(Number(r.matchSeconds ?? base.rules.matchSeconds), 45, 240)
      ),
      scoreTarget: Math.round(
        clamp(Number(r.scoreTarget ?? base.rules.scoreTarget), 0, 20)
      ),
      aiSkill: clamp(Number(r.aiSkill ?? base.rules.aiSkill), 0.3, 1.0),
      aiAggression: clamp(
        Number(r.aiAggression ?? base.rules.aiAggression),
        0.2,
        1.0
      ),
      tactic:
        r.tactic && validTactics.includes(r.tactic)
          ? r.tactic
          : base.rules.tactic,
    },
    props,
    homeTeam: {
      name:
        typeof ht.name === 'string' && ht.name.trim()
          ? ht.name.trim().slice(0, 26)
          : base.homeTeam.name,
      abbr:
        typeof ht.abbr === 'string' && ht.abbr.trim()
          ? ht.abbr.trim().toUpperCase().slice(0, 3)
          : base.homeTeam.abbr,
      primary: sanitizeHex(ht.primary, base.homeTeam.primary),
      secondary: sanitizeHex(ht.secondary, base.homeTeam.secondary),
      accent: sanitizeHex(ht.accent, base.homeTeam.accent),
    },
    awayTeam: {
      name:
        typeof at.name === 'string' && at.name.trim()
          ? at.name.trim().slice(0, 26)
          : base.awayTeam.name,
      abbr:
        typeof at.abbr === 'string' && at.abbr.trim()
          ? at.abbr.trim().toUpperCase().slice(0, 3)
          : base.awayTeam.abbr,
      primary: sanitizeHex(at.primary, base.awayTeam.primary),
      secondary: sanitizeHex(at.secondary, base.awayTeam.secondary),
      accent: sanitizeHex(at.accent, base.awayTeam.accent),
    },
  };
}

/**
 * SPG-Wire v2: Universal Symbolic Physics Game Wire (~125-175 tokens for ANY playable 3D physics game)
 *
 * #GameName|Genre|One-sentence game pitch
 * A:shape|surface|length|width|cornerR|wallH|goalOff|goalW|goalD|goalH|skyHex|accentHex
 * W:gravity|glideFric|latGrip|objDrag|wallRest|objRest
 * C:chassis|mass|maxSpd|accel|boostMult|turnRate|actionImp|quickImp|ramImp
 * B:kind|radius|mass|carry|lift
 * R:mode|teamSize|keepers(1/0)|matchSec|scoreTarget|aiSkill|aiAggr|tactic
 * H:abbr|TeamName|primary|secondary|accent
 * V:abbr|TeamName|primary|secondary|accent
 * P:id|kind|x|z|radius|height|angle|strength   (0..10 interactive arena physics props)
 */
export function encodeSpgWire(genome: PhysicsGameGenome): string {
  const g = sanitizeGameGenome(genome);
  const lines: string[] = [
    `#${escapeWireField(g.name)}|${escapeWireField(g.genre)}|${escapeWireField(g.pitch)}`,
    `A:${g.arena.shape}|${g.arena.surface}|${fmt(g.arena.length, 1)}|${fmt(g.arena.width, 1)}|${fmt(g.arena.cornerRadius, 1)}|${fmt(g.arena.wallHeight, 2)}|${fmt(g.arena.goalLineOffset, 1)}|${fmt(g.arena.goalWidth, 2)}|${fmt(g.arena.goalDepth, 2)}|${fmt(g.arena.goalHeight, 2)}|${g.arena.skyColor}|${g.arena.accentColor}`,
    `W:${fmt(g.physics.gravity, 2)}|${fmt(g.physics.glideFriction, 2)}|${fmt(g.physics.lateralGrip, 2)}|${fmt(g.physics.objectDrag, 2)}|${fmt(g.physics.wallRestitution, 2)}|${fmt(g.physics.objectRestitution, 2)}`,
    `C:${g.actor.chassis}|${fmt(g.actor.mass, 2)}|${fmt(g.actor.maxSpeed, 1)}|${fmt(g.actor.acceleration, 1)}|${fmt(g.actor.boostMultiplier, 2)}|${fmt(g.actor.turnRate, 1)}|${fmt(g.actor.actionImpulse, 1)}|${fmt(g.actor.quickImpulse, 1)}|${fmt(g.actor.ramImpulse, 1)}`,
    `B:${g.ball.kind}|${fmt(g.ball.radius, 2)}|${fmt(g.ball.mass, 2)}|${fmt(g.ball.magneticCarry, 2)}|${fmt(g.ball.liftFactor, 2)}`,
    `R:${g.rules.mode}|${g.rules.teamSize}|${g.rules.includeKeepers ? 1 : 0}|${g.rules.matchSeconds}|${g.rules.scoreTarget}|${fmt(g.rules.aiSkill, 2)}|${fmt(g.rules.aiAggression, 2)}|${g.rules.tactic}`,
    `H:${escapeWireField(g.homeTeam.abbr)}|${escapeWireField(g.homeTeam.name)}|${g.homeTeam.primary}|${g.homeTeam.secondary}|${g.homeTeam.accent}`,
    `V:${escapeWireField(g.awayTeam.abbr)}|${escapeWireField(g.awayTeam.name)}|${g.awayTeam.primary}|${g.awayTeam.secondary}|${g.awayTeam.accent}`,
  ];
  for (const pr of g.props) {
    lines.push(
      `P:${escapeWireField(pr.id)}|${pr.kind}|${fmt(pr.x, 1)}|${fmt(pr.z, 1)}|${fmt(pr.radius, 2)}|${fmt(pr.height, 2)}|${fmt(pr.angle, 2)}|${fmt(pr.strength, 2)}`
    );
  }
  return lines.join('\n');
}

export function parseSpgWire(
  rawWire: string,
  fallbackName = 'Synthesized Physics Game'
): PhysicsGameGenome {
  const base = structuredClone(GAME_TEMPLATES[0]);
  base.id = '';
  base.name = fallbackName;
  base.props = [];

  const lines = splitWireLines(rawWire);

  for (const line of lines) {
    if (line.startsWith('#')) {
      const [name, genre, pitch] = line.slice(1).split('|');
      if (name?.trim()) base.name = unescapeWireField(name.trim());
      if (genre?.trim()) base.genre = unescapeWireField(genre.trim());
      if (pitch?.trim()) base.pitch = unescapeWireField(pitch.trim());
    } else if (line.startsWith('A:')) {
      const f = line.slice(2).split('|');
      if (f.length >= 10) {
        base.arena.shape = f[0].trim() as ArenaShape;
        base.arena.surface = f[1].trim() as SurfaceMaterial;
        base.arena.length = parseStrictFiniteNumber(f[2]) ?? Number.NaN;
        base.arena.width = parseStrictFiniteNumber(f[3]) ?? Number.NaN;
        base.arena.cornerRadius = parseStrictFiniteNumber(f[4]) ?? Number.NaN;
        base.arena.wallHeight = parseStrictFiniteNumber(f[5]) ?? Number.NaN;
        base.arena.goalLineOffset = parseStrictFiniteNumber(f[6]) ?? Number.NaN;
        base.arena.goalWidth = parseStrictFiniteNumber(f[7]) ?? Number.NaN;
        base.arena.goalDepth = parseStrictFiniteNumber(f[8]) ?? Number.NaN;
        base.arena.goalHeight = parseStrictFiniteNumber(f[9]) ?? Number.NaN;
        if (f[10]) base.arena.skyColor = f[10].trim();
        if (f[11]) base.arena.accentColor = f[11].trim();
      }
    } else if (line.startsWith('W:')) {
      const f = line.slice(2).split('|').map(parseStrictFiniteNumber);
      if (f.length >= 6) {
        base.physics.gravity = f[0] ?? Number.NaN;
        base.physics.glideFriction = f[1] ?? Number.NaN;
        base.physics.lateralGrip = f[2] ?? Number.NaN;
        base.physics.objectDrag = f[3] ?? Number.NaN;
        base.physics.wallRestitution = f[4] ?? Number.NaN;
        base.physics.objectRestitution = f[5] ?? Number.NaN;
      }
    } else if (line.startsWith('C:')) {
      const f = line.slice(2).split('|');
      if (f.length >= 9) {
        base.actor.chassis = f[0].trim() as ActorChassis;
        base.actor.mass = parseStrictFiniteNumber(f[1]) ?? Number.NaN;
        base.actor.maxSpeed = parseStrictFiniteNumber(f[2]) ?? Number.NaN;
        base.actor.acceleration = parseStrictFiniteNumber(f[3]) ?? Number.NaN;
        base.actor.boostMultiplier = parseStrictFiniteNumber(f[4]) ?? Number.NaN;
        base.actor.turnRate = parseStrictFiniteNumber(f[5]) ?? Number.NaN;
        base.actor.actionImpulse = parseStrictFiniteNumber(f[6]) ?? Number.NaN;
        base.actor.quickImpulse = parseStrictFiniteNumber(f[7]) ?? Number.NaN;
        base.actor.ramImpulse = parseStrictFiniteNumber(f[8]) ?? Number.NaN;
      }
    } else if (line.startsWith('B:')) {
      const f = line.slice(2).split('|');
      if (f.length >= 5) {
        base.ball.kind = f[0].trim() as BallKind;
        base.ball.radius = parseStrictFiniteNumber(f[1]) ?? Number.NaN;
        base.ball.mass = parseStrictFiniteNumber(f[2]) ?? Number.NaN;
        base.ball.magneticCarry = parseStrictFiniteNumber(f[3]) ?? Number.NaN;
        base.ball.liftFactor = parseStrictFiniteNumber(f[4]) ?? Number.NaN;
      }
    } else if (line.startsWith('R:')) {
      const f = line.slice(2).split('|');
      if (f.length >= 8) {
        base.rules.mode = f[0].trim() as GameRuleMode;
        base.rules.teamSize = parseStrictFiniteNumber(f[1]) ?? Number.NaN;
        base.rules.includeKeepers = parseWireBoolean(f[2], true);
        base.rules.matchSeconds = parseStrictFiniteNumber(f[3]) ?? Number.NaN;
        base.rules.scoreTarget = parseStrictFiniteNumber(f[4]) ?? Number.NaN;
        base.rules.aiSkill = parseStrictFiniteNumber(f[5]) ?? Number.NaN;
        base.rules.aiAggression = parseStrictFiniteNumber(f[6]) ?? Number.NaN;
        base.rules.tactic = f[7].trim() as TacticalPolicyId;
      }
    } else if (line.startsWith('H:')) {
      const f = line.slice(2).split('|');
      if (f.length >= 5) {
        base.homeTeam.abbr = unescapeWireField(f[0].trim());
        base.homeTeam.name = unescapeWireField(f[1].trim());
        base.homeTeam.primary = f[2].trim();
        base.homeTeam.secondary = f[3].trim();
        base.homeTeam.accent = f[4].trim();
      }
    } else if (line.startsWith('V:')) {
      const f = line.slice(2).split('|');
      if (f.length >= 5) {
        base.awayTeam.abbr = unescapeWireField(f[0].trim());
        base.awayTeam.name = unescapeWireField(f[1].trim());
        base.awayTeam.primary = f[2].trim();
        base.awayTeam.secondary = f[3].trim();
        base.awayTeam.accent = f[4].trim();
      }
    } else if (line.startsWith('P:')) {
      const f = line.slice(2).split('|');
      if (f.length >= 8) {
        base.props.push({
          id: unescapeWireField(f[0].trim()),
          kind: f[1].trim() as ArenaPropKind,
          x: parseStrictFiniteNumber(f[2]) ?? Number.NaN,
          z: parseStrictFiniteNumber(f[3]) ?? Number.NaN,
          radius: parseStrictFiniteNumber(f[4]) ?? Number.NaN,
          height: parseStrictFiniteNumber(f[5]) ?? Number.NaN,
          angle: parseStrictFiniteNumber(f[6]) ?? Number.NaN,
          strength: parseStrictFiniteNumber(f[7]) ?? Number.NaN,
        });
      }
    }
  }

  return sanitizeGameGenome(base, fallbackName);
}

export const VALID_ARENA_SHAPES: readonly ArenaShape[] = [
  'stadium_rink',
  'walled_court',
  'floating_platform',
  'open_circuit',
] as const;

export const VALID_SURFACE_MATERIALS: readonly SurfaceMaterial[] = [
  'ice',
  'turf',
  'asphalt',
  'lunar_regolith',
  'neon_grid',
] as const;

export const VALID_GAME_RULE_MODES: readonly GameRuleMode[] = [
  'goals',
  'knockout',
  'collect',
  'checkpoints',
] as const;

export const VALID_ACTOR_CHASSIS: readonly ActorChassis[] = [
  'skater',
  'rover',
  'hovercraft',
  'mech_striker',
] as const;

export const VALID_BALL_KINDS: readonly BallKind[] = [
  'puck',
  'ball',
  'orb',
  'none',
] as const;

export const VALID_ARENA_PROP_KINDS: readonly ArenaPropKind[] = [
  'bumper',
  'ramp',
  'crate',
  'spinner',
  'boost_pad',
] as const;

export const VALID_TACTICAL_POLICIES: readonly TacticalPolicyId[] = [
  'balanced_122',
  'aggressive_press',
  'defensive_counter',
  'chaos_brawl',
] as const;

export type SpgWireValidationError = WireValidationError;

export type SpgWireStrictParseResult =
  | { ok: true; genome: PhysicsGameGenome; errors: [] }
  | { ok: false; errors: SpgWireValidationError[] };

/**
 * Strictly parses SPG-Wire v2 with fail-closed validation and line-level
 * diagnostics. Never clones `GAME_TEMPLATES[0]` on invalid or incomplete input.
 */
export function parseSpgWireStrict(
  rawWire: string,
  fallbackName = 'Synthesized Physics Game'
): SpgWireStrictParseResult {
  const errors: SpgWireValidationError[] = [];
  if (typeof rawWire !== 'string' || rawWire.trim().length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'wire',
      message: 'SPG-Wire input is empty.',
    });
    return { ok: false, errors };
  }

  const lines = splitIndexedWireLines(rawWire);
  if (lines.length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'wire',
      message: 'SPG-Wire input contains no record lines.',
    });
    return { ok: false, errors };
  }

  const pushEnumError = <T extends string>(
    line: number,
    section: string,
    field: string,
    raw: string | undefined,
    allowed: readonly T[]
  ): T | null => validateWireEnum(errors, line, section, field, raw, allowed);

  const pushNumberError = (
    line: number,
    section: string,
    field: string,
    raw: string | undefined,
    min: number,
    max: number
  ): number | null => validateWireNumberRange(errors, line, section, field, raw, min, max);

  const pushHexError = (
    line: number,
    section: string,
    field: string,
    raw: string | undefined
  ): string | null => validateWireHexColor(errors, line, section, field, raw);

  let name = fallbackName.trim().slice(0, 44) || 'Synthesized Physics Game';
  let genre = 'Physics Game';
  let pitch = 'Custom physics game arena.';

  let arena: ArenaConfig | null = null;
  let physics: PhysicsWorldParams | null = null;
  let actor: ActorPhysicsParams | null = null;
  let ball: BallPhysicsParams | null = null;
  let ballLine = 0;
  let rules: GameRulesConfig | null = null;
  let homeTeam: TeamPalette | null = null;
  let awayTeam: TeamPalette | null = null;
  const rawProps: { line: number; prop: ArenaPropSpec }[] = [];
  let propCount = 0;
  const seenPropIds = new Map<string, number>();
  const seenSections = new Set<string>();
  const seenSingletons = new Map<string, number>();

  const claimSingleton = (
    prefix: '#' | 'A:' | 'W:' | 'C:' | 'B:' | 'R:' | 'H:' | 'V:',
    section: string,
    lineNumber: number
  ): boolean => {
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
      const headerCols = line.slice(1).split('|');
      if (headerCols.length > 3) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'columns',
          received: String(headerCols.length),
          message: `expected at most 3 pipe-delimited header fields, got ${headerCols.length}.`,
        });
      }
      const [rawName, rawGenre, rawPitch] = headerCols;
      const dName = decodeTrimmedWireField(rawName);
      const dGenre = decodeTrimmedWireField(rawGenre);
      const dPitch = decodeTrimmedWireField(rawPitch);
      if (rawName?.trim() && !dName) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'name',
          received: rawName.trim(),
          message: 'header name must not be whitespace-only.',
        });
      } else if (dName) {
        name = dName.slice(0, 44);
      }
      if (rawGenre?.trim() && !dGenre) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'genre',
          received: rawGenre.trim(),
          message: 'header genre must not be whitespace-only.',
        });
      } else if (dGenre) {
        genre = dGenre.slice(0, 32);
      }
      if (rawPitch?.trim() && !dPitch) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'pitch',
          received: rawPitch.trim(),
          message: 'header pitch must not be whitespace-only.',
        });
      } else if (dPitch) {
        pitch = dPitch.slice(0, 220);
      }
    } else if (line.startsWith('A:')) {
      seenSections.add('A:');
      if (!claimSingleton('A:', 'A', lineNumber)) continue;
      const f = line.slice(2).split('|');
      if (f.length < 10 || f.length > 12) {
        errors.push({
          line: lineNumber,
          section: 'A',
          field: 'columns',
          received: String(f.length),
          message: `expected 10 to 12 pipe-delimited fields, got ${f.length}.`,
        });
        continue;
      }
      const shape = pushEnumError(lineNumber, 'A', 'shape', f[0], VALID_ARENA_SHAPES);
      const surface = pushEnumError(lineNumber, 'A', 'surface', f[1], VALID_SURFACE_MATERIALS);
      const length = pushNumberError(lineNumber, 'A', 'length', f[2], 30, 68);
      const width = pushNumberError(lineNumber, 'A', 'width', f[3], 20, 44);
      const cornerRadius = pushNumberError(lineNumber, 'A', 'cornerRadius', f[4], 0, 14.5);
      const wallHeight = pushNumberError(lineNumber, 'A', 'wallHeight', f[5], 0, 3.2);
      const goalLineOffset = pushNumberError(lineNumber, 'A', 'goalLineOffset', f[6], 0, 6.5);
      const goalWidth = pushNumberError(lineNumber, 'A', 'goalWidth', f[7], 0, 8.5);
      const goalDepth = pushNumberError(lineNumber, 'A', 'goalDepth', f[8], 0, 3.2);
      const goalHeight = pushNumberError(lineNumber, 'A', 'goalHeight', f[9], 0, 3.8);
      const skyColor =
        f[10] !== undefined && f[10].trim().length > 0
          ? pushHexError(lineNumber, 'A', 'skyColor', f[10])
          : '#121a28';
      const accentColor =
        f[11] !== undefined && f[11].trim().length > 0
          ? pushHexError(lineNumber, 'A', 'accentColor', f[11])
          : '#38bdf8';

      if (
        shape !== null &&
        surface !== null &&
        length !== null &&
        width !== null &&
        cornerRadius !== null &&
        wallHeight !== null &&
        goalLineOffset !== null &&
        goalWidth !== null &&
        goalDepth !== null &&
        goalHeight !== null &&
        skyColor !== null &&
        accentColor !== null
      ) {
        const maxCorner = Math.min(
          SPG_WIRE_LIMITS.maxCornerRadius,
          Math.min(length, width) * SPG_WIRE_LIMITS.maxCornerRatio
        );
        const minCorner =
          shape === 'floating_platform'
            ? Math.min(
                maxCorner,
                Math.min(length, width) * SPG_WIRE_LIMITS.floatingMinCornerRatio
              )
            : 0;
        let arenaCrossValid = true;
        if (cornerRadius < minCorner - 1e-6 || cornerRadius > maxCorner + 1e-6) {
          arenaCrossValid = false;
          errors.push({
            line: lineNumber,
            section: 'A',
            field: 'cornerRadius',
            received: String(cornerRadius),
            message: `cornerRadius ${cornerRadius} out of bounds [${Number(minCorner.toFixed(2))}, ${Number(maxCorner.toFixed(2))}] for ${shape} (${length}x${width}).`,
          });
        }
        if (shape === 'floating_platform' && wallHeight !== 0) {
          arenaCrossValid = false;
          errors.push({
            line: lineNumber,
            section: 'A',
            field: 'wallHeight',
            received: String(wallHeight),
            message: "wallHeight must be 0 for 'floating_platform' arenas.",
          });
        } else if (shape !== 'floating_platform' && wallHeight < 0.5) {
          arenaCrossValid = false;
          errors.push({
            line: lineNumber,
            section: 'A',
            field: 'wallHeight',
            received: String(wallHeight),
            message: `wallHeight ${wallHeight} out of range [0.5, 3.2] for '${shape}' arenas.`,
          });
        }
        if (arenaCrossValid) {
          arena = {
            shape,
            surface,
            length,
            width,
            cornerRadius,
            wallHeight,
            goalLineOffset,
            goalWidth,
            goalDepth,
            goalHeight,
            skyColor,
            accentColor,
          };
        }
      }
    } else if (line.startsWith('W:')) {
      seenSections.add('W:');
      if (!claimSingleton('W:', 'W', lineNumber)) continue;
      const f = line.slice(2).split('|');
      if (f.length !== 6) {
        errors.push({
          line: lineNumber,
          section: 'W',
          field: 'columns',
          received: String(f.length),
          message: `expected 6 pipe-delimited fields, got ${f.length}.`,
        });
        continue;
      }
      const gravity = pushNumberError(lineNumber, 'W', 'gravity', f[0], 1.5, 18);
      const glideFriction = pushNumberError(lineNumber, 'W', 'glideFriction', f[1], 0.08, 2.4);
      const lateralGrip = pushNumberError(lineNumber, 'W', 'lateralGrip', f[2], 1.2, 16);
      const objectDrag = pushNumberError(lineNumber, 'W', 'objectDrag', f[3], 0.04, 1.4);
      const wallRestitution = pushNumberError(lineNumber, 'W', 'wallRestitution', f[4], 0.3, 0.98);
      const objectRestitution = pushNumberError(
        lineNumber,
        'W',
        'objectRestitution',
        f[5],
        0.1,
        0.92
      );
      if (
        gravity !== null &&
        glideFriction !== null &&
        lateralGrip !== null &&
        objectDrag !== null &&
        wallRestitution !== null &&
        objectRestitution !== null
      ) {
        physics = {
          gravity,
          glideFriction,
          lateralGrip,
          objectDrag,
          wallRestitution,
          objectRestitution,
        };
      }
    } else if (line.startsWith('C:')) {
      seenSections.add('C:');
      if (!claimSingleton('C:', 'C', lineNumber)) continue;
      const f = line.slice(2).split('|');
      if (f.length !== 9) {
        errors.push({
          line: lineNumber,
          section: 'C',
          field: 'columns',
          received: String(f.length),
          message: `expected 9 pipe-delimited fields, got ${f.length}.`,
        });
        continue;
      }
      const chassis = pushEnumError(lineNumber, 'C', 'chassis', f[0], VALID_ACTOR_CHASSIS);
      const mass = pushNumberError(lineNumber, 'C', 'mass', f[1], 0.6, 2.8);
      const maxSpeed = pushNumberError(lineNumber, 'C', 'maxSpeed', f[2], 10, 28);
      const acceleration = pushNumberError(lineNumber, 'C', 'acceleration', f[3], 16, 62);
      const boostMultiplier = pushNumberError(lineNumber, 'C', 'boostMultiplier', f[4], 1.15, 1.85);
      const turnRate = pushNumberError(lineNumber, 'C', 'turnRate', f[5], 4.0, 14);
      const actionImpulse = pushNumberError(lineNumber, 'C', 'actionImpulse', f[6], 12, 54);
      const quickImpulse = pushNumberError(lineNumber, 'C', 'quickImpulse', f[7], 8, 34);
      const ramImpulse = pushNumberError(lineNumber, 'C', 'ramImpulse', f[8], 8, 32);
      if (
        chassis !== null &&
        mass !== null &&
        maxSpeed !== null &&
        acceleration !== null &&
        boostMultiplier !== null &&
        turnRate !== null &&
        actionImpulse !== null &&
        quickImpulse !== null &&
        ramImpulse !== null
      ) {
        actor = {
          chassis,
          mass,
          maxSpeed,
          acceleration,
          boostMultiplier,
          turnRate,
          actionImpulse,
          quickImpulse,
          ramImpulse,
        };
      }
    } else if (line.startsWith('B:')) {
      seenSections.add('B:');
      if (!claimSingleton('B:', 'B', lineNumber)) continue;
      ballLine = lineNumber;
      const f = line.slice(2).split('|');
      if (f.length !== 5) {
        errors.push({
          line: lineNumber,
          section: 'B',
          field: 'columns',
          received: String(f.length),
          message: `expected 5 pipe-delimited fields, got ${f.length}.`,
        });
        continue;
      }
      const kind = pushEnumError(lineNumber, 'B', 'kind', f[0], VALID_BALL_KINDS);
      const radius = pushNumberError(lineNumber, 'B', 'radius', f[1], 0.28, 1.45);
      const mass = pushNumberError(lineNumber, 'B', 'mass', f[2], 0.15, 1.4);
      const magneticCarry = pushNumberError(lineNumber, 'B', 'magneticCarry', f[3], 0, 0.95);
      const liftFactor = pushNumberError(lineNumber, 'B', 'liftFactor', f[4], 0, 0.9);
      if (
        kind !== null &&
        radius !== null &&
        mass !== null &&
        magneticCarry !== null &&
        liftFactor !== null
      ) {
        ball = { kind, radius, mass, magneticCarry, liftFactor };
      }
    } else if (line.startsWith('R:')) {
      seenSections.add('R:');
      if (!claimSingleton('R:', 'R', lineNumber)) continue;
      const f = line.slice(2).split('|');
      if (f.length !== 8) {
        errors.push({
          line: lineNumber,
          section: 'R',
          field: 'columns',
          received: String(f.length),
          message: `expected 8 pipe-delimited fields, got ${f.length}.`,
        });
        continue;
      }
      const mode = pushEnumError(lineNumber, 'R', 'mode', f[0], VALID_GAME_RULE_MODES);
      const teamSize = pushNumberError(lineNumber, 'R', 'teamSize', f[1], 1, 3);
      const includeKeepers = validateWireBoolean(errors, lineNumber, 'R', 'includeKeepers', f[2]);
      const matchSeconds = pushNumberError(lineNumber, 'R', 'matchSeconds', f[3], 45, 240);
      const scoreTarget = pushNumberError(lineNumber, 'R', 'scoreTarget', f[4], 0, 20);
      const aiSkill = pushNumberError(lineNumber, 'R', 'aiSkill', f[5], 0.3, 1.0);
      const aiAggression = pushNumberError(lineNumber, 'R', 'aiAggression', f[6], 0.2, 1.0);
      const tactic = pushEnumError(lineNumber, 'R', 'tactic', f[7], VALID_TACTICAL_POLICIES);
      if (mode !== null && includeKeepers !== null && mode !== 'goals' && includeKeepers) {
        errors.push({
          line: lineNumber,
          section: 'R',
          field: 'includeKeepers',
          received: String(includeKeepers),
          message: `includeKeepers must be false when mode is '${mode}'.`,
        });
      }
      if (
        mode !== null &&
        teamSize !== null &&
        includeKeepers !== null &&
        !(mode !== 'goals' && includeKeepers) &&
        matchSeconds !== null &&
        scoreTarget !== null &&
        aiSkill !== null &&
        aiAggression !== null &&
        tactic !== null
      ) {
        rules = {
          mode,
          teamSize: Math.round(teamSize),
          includeKeepers,
          matchSeconds: Math.round(matchSeconds),
          scoreTarget: Math.round(scoreTarget),
          aiSkill,
          aiAggression,
          tactic,
        };
      }
    } else if (line.startsWith('H:') || line.startsWith('V:')) {
      const section = line[0] as 'H' | 'V';
      if (!claimSingleton(section === 'H' ? 'H:' : 'V:', section, lineNumber)) continue;
      const f = line.slice(2).split('|');
      if (f.length !== 5) {
        errors.push({
          line: lineNumber,
          section,
          field: 'columns',
          received: String(f.length),
          message: `expected 5 pipe-delimited fields, got ${f.length}.`,
        });
        continue;
      }
      const abbr = decodeTrimmedWireField(f[0]).toUpperCase().slice(0, 3);
      const teamName = decodeTrimmedWireField(f[1]).slice(0, 26);
      if (!abbr) {
        errors.push({
          line: lineNumber,
          section,
          field: 'abbr',
          message: 'team abbreviation must not be empty.',
        });
      }
      if (!teamName) {
        errors.push({
          line: lineNumber,
          section,
          field: 'name',
          message: 'team name must not be empty.',
        });
      }
      const primary = pushHexError(lineNumber, section, 'primary', f[2]);
      const secondary = pushHexError(lineNumber, section, 'secondary', f[3]);
      const accent = pushHexError(lineNumber, section, 'accent', f[4]);
      if (abbr && teamName && primary && secondary && accent) {
        const team: TeamPalette = { name: teamName, abbr, primary, secondary, accent };
        if (section === 'H') homeTeam = team;
        else awayTeam = team;
      }
    } else if (line.startsWith('P:')) {
      propCount++;
      if (!validateWireRecordCap(errors, lineNumber, 'P', propCount, SPG_WIRE_LIMITS.maxProps, 'prop records')) {
        continue;
      }
      const f = line.slice(2).split('|');
      if (!validateWireColumnCount(errors, lineNumber, 'P', f.length, 8)) {
        continue;
      }
      const id = decodeTrimmedWireField(f[0]).slice(0, SPG_WIRE_LIMITS.maxPropIdLen);
      let isDuplicatePropId = false;
      if (!id) {
        errors.push({
          line: lineNumber,
          section: 'P',
          field: 'id',
          message: 'prop id must not be empty.',
        });
      } else if (seenPropIds.has(id)) {
        isDuplicatePropId = true;
        errors.push({
          line: lineNumber,
          section: 'P',
          field: 'id',
          received: id,
          message: `duplicate prop id '${id}' (already defined on line ${seenPropIds.get(id)}).`,
        });
      } else {
        seenPropIds.set(id, lineNumber);
      }
      const kind = pushEnumError(lineNumber, 'P', 'kind', f[1], VALID_ARENA_PROP_KINDS);
      const x = pushNumberError(lineNumber, 'P', 'x', f[2], -34, 34);
      const z = pushNumberError(lineNumber, 'P', 'z', f[3], -22, 22);
      const maxPropRadius = kind === 'spinner' ? 10 : 4.2;
      const radius = pushNumberError(lineNumber, 'P', 'radius', f[4], 0.7, maxPropRadius);
      const height = pushNumberError(lineNumber, 'P', 'height', f[5], 0.1, 3.0);
      const angle = parseStrictFiniteNumber(f[6]);
      if (angle === null) {
        errors.push({
          line: lineNumber,
          section: 'P',
          field: 'angle',
          received: (f[6] ?? '').trim(),
          message: `expected finite number for angle, got '${(f[6] ?? '').trim()}'.`,
        });
      }
      const strength = pushNumberError(lineNumber, 'P', 'strength', f[7], 0.2, 24);
      if (
        id &&
        !isDuplicatePropId &&
        kind !== null &&
        x !== null &&
        z !== null &&
        radius !== null &&
        height !== null &&
        angle !== null &&
        strength !== null
      ) {
        rawProps.push({ line: lineNumber, prop: { id, kind, x, z, radius, height, angle, strength } });
      }
    } else {
      errors.push({
        line: lineNumber,
        section: 'record',
        field: 'prefix',
        received: line.slice(0, 12),
        allowedValues: ['#', 'A:', 'W:', 'C:', 'B:', 'R:', 'H:', 'V:', 'P:'],
        message: `unrecognized SPG-Wire record '${line.slice(0, 16)}'. Expected #, A:, W:, C:, B:, R:, H:, V:, or P:.`,
      });
    }
  }

  for (const required of ['A:', 'W:', 'C:', 'B:', 'R:'] as const) {
    if (!seenSections.has(required)) {
      errors.push({
        line: 0,
        section: required.slice(0, 1),
        field: 'section',
        message: `missing required '${required}' section.`,
      });
    }
  }

  if (rules && ball && rules.mode === 'goals' && ball.kind === 'none') {
    errors.push({
      line: ballLine,
      section: 'B',
      field: 'kind',
      received: ball.kind,
      allowedValues: VALID_BALL_KINDS.filter((k) => k !== 'none'),
      message: "ball kind 'none' is not allowed when rules mode is 'goals'.",
    });
  }

  const props: ArenaPropSpec[] = [];
  if (arena) {
    const maxX = arena.length * SPG_WIRE_LIMITS.propCoordRatio;
    const maxZ = arena.width * SPG_WIRE_LIMITS.propCoordRatio;
    for (const entry of rawProps) {
      let withinBounds = true;
      if (entry.prop.x < -maxX - 1e-6 || entry.prop.x > maxX + 1e-6) {
        withinBounds = false;
        errors.push({
          line: entry.line,
          section: 'P',
          field: 'x',
          received: String(entry.prop.x),
          message: `prop x=${entry.prop.x} out of arena bounds [${Number((-maxX).toFixed(2))}, ${Number(maxX.toFixed(2))}].`,
        });
      }
      if (entry.prop.z < -maxZ - 1e-6 || entry.prop.z > maxZ + 1e-6) {
        withinBounds = false;
        errors.push({
          line: entry.line,
          section: 'P',
          field: 'z',
          received: String(entry.prop.z),
          message: `prop z=${entry.prop.z} out of arena bounds [${Number((-maxZ).toFixed(2))}, ${Number(maxZ.toFixed(2))}].`,
        });
      }
      if (withinBounds) {
        props.push(entry.prop);
      }
    }
  }

  if (errors.length > 0 || !arena || !physics || !actor || !ball || !rules) {
    return { ok: false, errors };
  }

  const genome: PhysicsGameGenome = {
    id: `spg_${rules.mode}_${Math.round(arena.length)}`,
    name,
    genre,
    pitch,
    arena,
    physics,
    actor,
    ball,
    rules,
    props,
    homeTeam: homeTeam ?? {
      name: 'Home Squad',
      abbr: 'HOM',
      primary: '#1d4ed8',
      secondary: '#f8fafc',
      accent: '#38bdf8',
    },
    awayTeam: awayTeam ?? {
      name: 'Away Squad',
      abbr: 'AWY',
      primary: '#b91c1c',
      secondary: '#fef2f2',
      accent: '#f59e0b',
    },
  };

  return { ok: true, genome, errors: [] };
}

export function computeGameTokenEconomy(
  genome: PhysicsGameGenome
): GameTokenEconomy {
  const wire = encodeSpgWire(genome);
  const wireChars = wire.length;
  const wireTokens = Math.max(54, Math.ceil(wireChars / 3.7));
  // Equivalent traditional Unity/Unreal C# rigidbody + arena prefabs + AI BT + rule manager codebase
  const traditionalEngineTokens = 16500;
  return {
    wireTokens,
    wireChars,
    traditionalEngineTokens,
    compressionRatio: Math.round(traditionalEngineTokens / wireTokens),
  };
}
