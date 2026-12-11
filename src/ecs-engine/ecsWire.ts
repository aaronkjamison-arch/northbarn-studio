import {
  ECS_WIRE_LIMITS,
  allocateUniqueWireId,
  decodeTrimmedWireField,
  escapeWireField,
  fmtWireNumber,
  parseStrictFiniteNumber,
  parseWireBoolean,
  prependCappedRecord,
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

export type EcsSpaceType =
  | 'void_space'
  | 'ground_plane'
  | 'sky_islands'
  | 'dungeon_grid'
  | 'canyon_corridor';

export type EcsCameraRig =
  | 'flight_6dof'
  | 'chase_3d'
  | 'side_platform'
  | 'top_tactical';

export type EcsWinRule =
  | 'score_target'
  | 'reach_goal'
  | 'clear_hostiles'
  | 'survive_timer';

export type EcsSilhouetteKind =
  | 'starfighter'
  | 'platform_hero'
  | 'mech_walker'
  | 'hover_racer'
  | 'drone_orbiter'
  | 'turret_tower'
  | 'asteroid_rock'
  | 'floating_pad'
  | 'wall_pillar'
  | 'crystal_shard'
  | 'warp_gate'
  | 'plasma_bolt';

export type EcsBodyKind = 'dynamic' | 'kinematic' | 'static' | 'trigger';

export type EcsControllerKind =
  | 'none'
  | 'flight_3d'
  | 'platformer_jump'
  | 'top_twin_stick'
  | 'hover_thrust';

export type EcsAiBrainKind =
  | 'none'
  | 'chaser'
  | 'orbiter_kiter'
  | 'patrol_sweeper'
  | 'turret_sniper'
  | 'homing_seeker';

export type EcsWeaponKind =
  | 'none'
  | 'rapid_blaster'
  | 'heavy_cannon'
  | 'spread_pulse'
  | 'dash_strike';

export type EcsTeamTag =
  | 'player'
  | 'ally'
  | 'enemy'
  | 'neutral'
  | 'pickup'
  | 'hazard'
  | 'goal'
  | 'projectile';

export type EcsSpawnPattern =
  | 'origin'
  | 'ring'
  | 'asteroid_field'
  | 'staircase_islands'
  | 'dungeon_rooms'
  | 'canyon_course'
  | 'summit_goal'
  | 'perimeter_turrets';

export type EcsTriggerKind =
  | 'ON_COLLIDE'
  | 'ON_DESTROY'
  | 'ON_TIMER'
  | 'ON_LOW_HP';

export type EcsEffectKind =
  | 'DAMAGE'
  | 'SCORE'
  | 'HEAL'
  | 'BOUNCE_IMPULSE'
  | 'DESTROY_SUBJECT'
  | 'DESTROY_TARGET'
  | 'SPAWN_BURST'
  | 'WIN_MATCH';

export interface EcsWorldConfig {
  spaceType: EcsSpaceType;
  gravity: number; // 0 for 6DoF space, 9.8..20 for platformers/crawlers
  boundX: number; // half-extent X in meters (20..120)
  boundY: number; // half-extent Y in meters (12..60)
  boundZ: number; // half-extent Z in meters (20..140)
  cameraRig: EcsCameraRig;
  winRule: EcsWinRule;
  winTarget: number; // target score, survive seconds, or 1 for goal
  timeLimitSec: number; // 45..240
  skyColor: string;
  groundColor: string;
  accentColor: string;
}

export interface EcsArchetype {
  id: string;
  name: string;
  team: EcsTeamTag;
  silhouette: EcsSilhouetteKind;
  body: EcsBodyKind;
  radius: number; // collision & visual half-width (0.25..8.0)
  height: number; // collision height (0.25..8.0)
  mass: number; // 0.1..10
  drag: number; // 0..6
  restitution: number; // 0..1.2
  useGravity: boolean;
  controller: EcsControllerKind;
  speed: number; // m/s (0..42)
  jumpOrBoost: number; // jump impulse or afterburner multiplier (0..24)
  aiBrain: EcsAiBrainKind;
  weapon: EcsWeaponKind;
  projectileId: string; // archetype id spawned on fire, or 'none'
  fireCooldown: number; // seconds (0.12..3.5)
  hp: number; // 1..500
  primaryColor: string;
  accentColor: string;
}

export interface EcsSpawnDirective {
  id: string;
  archetypeId: string;
  pattern: EcsSpawnPattern;
  count: number; // 1..32
  spreadRadius: number; // meters
  baseY: number; // meters
  respawnSec: number; // 0 = no respawn, >0 = wave interval
}

export interface EcsBehaviorRule {
  id: string;
  enabled: boolean;
  trigger: EcsTriggerKind;
  subjectTag: EcsTeamTag | string; // team tag OR specific archetypeId
  targetTag: EcsTeamTag | string; // team tag, archetypeId, or 'any'
  effect: EcsEffectKind;
  amount: number; // damage, points, heal, impulse, or timer interval
  spawnArchetypeId: string; // optional entity spawned on effect, or 'none'
}

export interface EcsGameGenome {
  id: string;
  name: string;
  genre: string;
  pitch: string;
  controlsHint: string;
  world: EcsWorldConfig;
  archetypes: EcsArchetype[];
  spawners: EcsSpawnDirective[];
  rules: EcsBehaviorRule[];
}

export interface EcsTokenEconomy {
  wireTokens: number;
  wireChars: number;
  traditionalEngineTokens: number;
  compressionRatio: number;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function fmt(n: number, d = 2): string {
  return fmtWireNumber(n, d);
}

function sanitizeHex(hex: string | undefined, fallback: string): string {
  if (typeof hex !== 'string') return fallback;
  const t = hex.trim();
  return /^#[0-9a-fA-F]{6}$/.test(t) ? t : fallback;
}

// ============================================================================
// 4 DIVERSE BUILT-IN ECS-WIRE CARTRIDGES (Space Fighter, Platformer, Dungeon, Hover-Raid)
// ============================================================================
export const ECS_GAME_CARTRIDGES: EcsGameGenome[] = [
  // 1. 3D 6DoF Space Dogfighter
  {
    id: 'nebula_viper_6dof',
    name: 'Nebula Viper 6DoF',
    genre: '3D Space Dogfighter',
    pitch:
      'Zero-gravity 3D starfighter dogfight through an asteroid sector against orbiting interceptor drones and laser-telegraphing capital turrets.',
    controlsHint:
      'WASD Pitch & Bank · Space Fire Plasma · Shift Afterburner · E Barrel Dash · P Pause',
    world: {
      spaceType: 'void_space',
      gravity: 0,
      boundX: 72,
      boundY: 36,
      boundZ: 84,
      cameraRig: 'flight_6dof',
      winRule: 'score_target',
      winTarget: 500,
      timeLimitSec: 120,
      skyColor: '#070b16',
      groundColor: '#111b33',
      accentColor: '#38bdf8',
    },
    archetypes: [
      {
        id: 'viper_ship',
        name: 'Viper Mk-IV',
        team: 'player',
        silhouette: 'starfighter',
        body: 'dynamic',
        radius: 1.35,
        height: 1.1,
        mass: 1.2,
        drag: 1.35,
        restitution: 0.65,
        useGravity: false,
        controller: 'flight_3d',
        speed: 26,
        jumpOrBoost: 1.65,
        aiBrain: 'none',
        weapon: 'rapid_blaster',
        projectileId: 'player_plasma',
        fireCooldown: 0.16,
        hp: 100,
        primaryColor: '#e2e8f0',
        accentColor: '#38bdf8',
      },
      {
        id: 'player_plasma',
        name: 'Ion Bolt',
        team: 'projectile',
        silhouette: 'plasma_bolt',
        body: 'kinematic',
        radius: 0.42,
        height: 0.42,
        mass: 0.1,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 58,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#38bdf8',
        accentColor: '#bae6fd',
      },
      {
        id: 'enemy_plasma',
        name: ' Crimson Pulse',
        team: 'hazard',
        silhouette: 'plasma_bolt',
        body: 'kinematic',
        radius: 0.45,
        height: 0.45,
        mass: 0.1,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 36,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#fb7185',
        accentColor: '#fecdd3',
      },
      {
        id: 'raider_drone',
        name: 'Talon Interceptor',
        team: 'enemy',
        silhouette: 'drone_orbiter',
        body: 'dynamic',
        radius: 1.45,
        height: 1.3,
        mass: 1.0,
        drag: 1.4,
        restitution: 0.7,
        useGravity: false,
        controller: 'none',
        speed: 17,
        jumpOrBoost: 0,
        aiBrain: 'orbiter_kiter',
        weapon: 'rapid_blaster',
        projectileId: 'enemy_plasma',
        fireCooldown: 1.45,
        hp: 45,
        primaryColor: '#be123c',
        accentColor: '#fb7185',
      },
      {
        id: 'aegis_turret',
        name: 'Capital Beam Turret',
        team: 'enemy',
        silhouette: 'turret_tower',
        body: 'static',
        radius: 2.1,
        height: 3.2,
        mass: 6.0,
        drag: 0,
        restitution: 0.8,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'turret_sniper',
        weapon: 'heavy_cannon',
        projectileId: 'enemy_plasma',
        fireCooldown: 2.4,
        hp: 80,
        primaryColor: '#475569',
        accentColor: '#f59e0b',
      },
      {
        id: 'iron_asteroid',
        name: 'Ferrite Asteroid',
        team: 'neutral',
        silhouette: 'asteroid_rock',
        body: 'static',
        radius: 2.8,
        height: 2.8,
        mass: 8.0,
        drag: 0.2,
        restitution: 0.85,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 60,
        primaryColor: '#64748b',
        accentColor: '#94a3b8',
      },
      {
        id: 'shield_cell',
        name: 'Nanite Core',
        team: 'pickup',
        silhouette: 'crystal_shard',
        body: 'trigger',
        radius: 1.1,
        height: 1.4,
        mass: 0.2,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#10b981',
        accentColor: '#6ee7b7',
      },
    ],
    spawners: [
      { id: 'sp_player', archetypeId: 'viper_ship', pattern: 'origin', count: 1, spreadRadius: 0, baseY: 4, respawnSec: 0 },
      { id: 'sp_drones', archetypeId: 'raider_drone', pattern: 'ring', count: 5, spreadRadius: 34, baseY: 8, respawnSec: 9 },
      { id: 'sp_turrets', archetypeId: 'aegis_turret', pattern: 'perimeter_turrets', count: 3, spreadRadius: 44, baseY: 2, respawnSec: 0 },
      { id: 'sp_rocks', archetypeId: 'iron_asteroid', pattern: 'asteroid_field', count: 14, spreadRadius: 56, baseY: 6, respawnSec: 0 },
      { id: 'sp_cells', archetypeId: 'shield_cell', pattern: 'ring', count: 5, spreadRadius: 24, baseY: 5, respawnSec: 12 },
    ],
    rules: [
      { id: 'r1', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'projectile', targetTag: 'enemy', effect: 'DAMAGE', amount: 25, spawnArchetypeId: 'none' },
      { id: 'r2', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'projectile', targetTag: 'neutral', effect: 'DAMAGE', amount: 20, spawnArchetypeId: 'none' },
      { id: 'r3', enabled: true, trigger: 'ON_DESTROY', subjectTag: 'enemy', targetTag: 'any', effect: 'SCORE', amount: 100, spawnArchetypeId: 'shield_cell' },
      { id: 'r4', enabled: true, trigger: 'ON_DESTROY', subjectTag: 'neutral', targetTag: 'any', effect: 'SCORE', amount: 40, spawnArchetypeId: 'none' },
      { id: 'r5', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'hazard', effect: 'DAMAGE', amount: 14, spawnArchetypeId: 'none' },
      { id: 'r6', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'pickup', effect: 'HEAL', amount: 25, spawnArchetypeId: 'none' },
      { id: 'r7', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'pickup', effect: 'SCORE', amount: 50, spawnArchetypeId: 'none' },
    ],
  },

  // 2. 3D Sky-Island Action Platformer
  {
    id: 'skyspire_ruins',
    name: 'Skyspire Ruins',
    genre: '3D Action Platformer',
    pitch:
      'Ascend floating sky-stone islands with coyote-time jumps, air dashes, sun-shard pickups, patrolling sentinels, and a summit Warp Gate.',
    controlsHint:
      'WASD Run & Steer · Space Jump (Hold Higher) · Shift Air-Dash · E Pulse Strike · P Pause',
    world: {
      spaceType: 'sky_islands',
      gravity: 19.5,
      boundX: 48,
      boundY: 42,
      boundZ: 56,
      cameraRig: 'chase_3d',
      winRule: 'reach_goal',
      winTarget: 1,
      timeLimitSec: 120,
      skyColor: '#1e293b',
      groundColor: '#334155',
      accentColor: '#f59e0b',
    },
    archetypes: [
      {
        id: 'sky_runner',
        name: 'Aether Strider',
        team: 'player',
        silhouette: 'platform_hero',
        body: 'dynamic',
        radius: 0.72,
        height: 1.65,
        mass: 1.0,
        drag: 2.2,
        restitution: 0.05,
        useGravity: true,
        controller: 'platformer_jump',
        speed: 11.5,
        jumpOrBoost: 11.8,
        aiBrain: 'none',
        weapon: 'dash_strike',
        projectileId: 'none',
        fireCooldown: 0.45,
        hp: 100,
        primaryColor: '#38bdf8',
        accentColor: '#fde047',
      },
      {
        id: 'stone_pad',
        name: 'Skyolith Platform',
        team: 'neutral',
        silhouette: 'floating_pad',
        body: 'static',
        radius: 3.9,
        height: 1.2,
        mass: 10,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 999,
        primaryColor: '#64748b',
        accentColor: '#38bdf8',
      },
      {
        id: 'sun_shard',
        name: 'Sun Shard',
        team: 'pickup',
        silhouette: 'crystal_shard',
        body: 'trigger',
        radius: 0.85,
        height: 1.25,
        mass: 0.1,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#f59e0b',
        accentColor: '#fef08a',
      },
      {
        id: 'ruin_sweeper',
        name: 'Bronze Sentinel',
        team: 'enemy',
        silhouette: 'drone_orbiter',
        body: 'kinematic',
        radius: 0.95,
        height: 1.2,
        mass: 1.5,
        drag: 1.0,
        restitution: 0.8,
        useGravity: false,
        controller: 'none',
        speed: 5.5,
        jumpOrBoost: 0,
        aiBrain: 'patrol_sweeper',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1.5,
        hp: 30,
        primaryColor: '#dc2626',
        accentColor: '#fca5a5',
      },
      {
        id: 'summit_portal',
        name: 'Ascension Gate',
        team: 'goal',
        silhouette: 'warp_gate',
        body: 'trigger',
        radius: 2.2,
        height: 3.8,
        mass: 5,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 999,
        primaryColor: '#10b981',
        accentColor: '#a7f3d0',
      },
    ],
    spawners: [
      { id: 'sp_pads', archetypeId: 'stone_pad', pattern: 'staircase_islands', count: 12, spreadRadius: 28, baseY: 0, respawnSec: 0 },
      { id: 'sp_hero', archetypeId: 'sky_runner', pattern: 'origin', count: 1, spreadRadius: 0, baseY: 2.1, respawnSec: 0 },
      { id: 'sp_shards', archetypeId: 'sun_shard', pattern: 'staircase_islands', count: 10, spreadRadius: 28, baseY: 1.8, respawnSec: 0 },
      { id: 'sp_sentinels', archetypeId: 'ruin_sweeper', pattern: 'ring', count: 4, spreadRadius: 16, baseY: 5.5, respawnSec: 0 },
      { id: 'sp_gate', archetypeId: 'summit_portal', pattern: 'summit_goal', count: 1, spreadRadius: 28, baseY: 12.2, respawnSec: 0 },
    ],
    rules: [
      { id: 'r1', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'pickup', effect: 'SCORE', amount: 100, spawnArchetypeId: 'none' },
      { id: 'r2', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'pickup', effect: 'DESTROY_TARGET', amount: 1, spawnArchetypeId: 'none' },
      { id: 'r3', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'enemy', effect: 'DAMAGE', amount: 18, spawnArchetypeId: 'none' },
      { id: 'r4', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'enemy', effect: 'BOUNCE_IMPULSE', amount: 10, spawnArchetypeId: 'none' },
      { id: 'r5', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'goal', effect: 'WIN_MATCH', amount: 500, spawnArchetypeId: 'none' },
    ],
  },

  // 3. Top-Down Tactical Twin-Stick Mech Dungeon
  {
    id: 'iron_crypt_tactics',
    name: 'Iron Crypt Mechs',
    genre: 'Twin-Stick Dungeon Crawler',
    pitch:
      'Pilot an armored walker through a pillared obsidian vault against 3 enemy archetypes: chaser hounds, kiter wisps, and sniper obelisks.',
    controlsHint:
      'WASD Strafe · Mouse / Space Fire Autocannon · Shift Thruster Dodge · P Pause',
    world: {
      spaceType: 'dungeon_grid',
      gravity: 16,
      boundX: 34,
      boundY: 16,
      boundZ: 34,
      cameraRig: 'top_tactical',
      winRule: 'clear_hostiles',
      winTarget: 8,
      timeLimitSec: 120,
      skyColor: '#0f172a',
      groundColor: '#1e293b',
      accentColor: '#a855f7',
    },
    archetypes: [
      {
        id: 'aegis_mech',
        name: 'Vanguard Walker',
        team: 'player',
        silhouette: 'mech_walker',
        body: 'dynamic',
        radius: 1.05,
        height: 2.1,
        mass: 1.8,
        drag: 4.2,
        restitution: 0.2,
        useGravity: true,
        controller: 'top_twin_stick',
        speed: 13.5,
        jumpOrBoost: 1.7,
        aiBrain: 'none',
        weapon: 'rapid_blaster',
        projectileId: 'autocannon_shell',
        fireCooldown: 0.18,
        hp: 120,
        primaryColor: '#38bdf8',
        accentColor: '#e0f2fe',
      },
      {
        id: 'autocannon_shell',
        name: 'Kinetic Slug',
        team: 'projectile',
        silhouette: 'plasma_bolt',
        body: 'kinematic',
        radius: 0.35,
        height: 0.35,
        mass: 0.15,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 42,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#fde047',
        accentColor: '#ffffff',
      },
      {
        id: 'void_orb',
        name: 'Void Bolt',
        team: 'hazard',
        silhouette: 'plasma_bolt',
        body: 'kinematic',
        radius: 0.4,
        height: 0.4,
        mass: 0.1,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 24,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#c084fc',
        accentColor: '#f3e8ff',
      },
      {
        id: 'stalker_golem',
        name: 'Obsidian Chaser',
        team: 'enemy',
        silhouette: 'mech_walker',
        body: 'dynamic',
        radius: 1.0,
        height: 1.9,
        mass: 1.6,
        drag: 3.5,
        restitution: 0.4,
        useGravity: true,
        controller: 'none',
        speed: 7.8,
        jumpOrBoost: 0,
        aiBrain: 'chaser',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1.2,
        hp: 50,
        primaryColor: '#e11d48',
        accentColor: '#fda4af',
      },
      {
        id: 'arcane_wisp',
        name: 'Phase Kiter',
        team: 'enemy',
        silhouette: 'drone_orbiter',
        body: 'dynamic',
        radius: 0.9,
        height: 1.4,
        mass: 0.9,
        drag: 2.8,
        restitution: 0.6,
        useGravity: false,
        controller: 'none',
        speed: 9.5,
        jumpOrBoost: 0,
        aiBrain: 'orbiter_kiter',
        weapon: 'rapid_blaster',
        projectileId: 'void_orb',
        fireCooldown: 1.6,
        hp: 35,
        primaryColor: '#9333ea',
        accentColor: '#e9d5ff',
      },
      {
        id: 'sniper_obelisk',
        name: 'Rune Obelisk',
        team: 'enemy',
        silhouette: 'turret_tower',
        body: 'static',
        radius: 1.3,
        height: 2.8,
        mass: 6,
        drag: 0,
        restitution: 0.5,
        useGravity: true,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'turret_sniper',
        weapon: 'heavy_cannon',
        projectileId: 'void_orb',
        fireCooldown: 2.3,
        hp: 65,
        primaryColor: '#475569',
        accentColor: '#c084fc',
      },
      {
        id: 'vault_pillar',
        name: 'Basalt Pillar',
        team: 'neutral',
        silhouette: 'wall_pillar',
        body: 'static',
        radius: 1.75,
        height: 3.6,
        mass: 12,
        drag: 0,
        restitution: 0.3,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 999,
        primaryColor: '#334155',
        accentColor: '#94a3b8',
      },
      {
        id: 'repair_shard',
        name: 'Alloy Cell',
        team: 'pickup',
        silhouette: 'crystal_shard',
        body: 'trigger',
        radius: 0.85,
        height: 1.2,
        mass: 0.1,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#22c55e',
        accentColor: '#bbf7d0',
      },
    ],
    spawners: [
      { id: 'sp_mech', archetypeId: 'aegis_mech', pattern: 'origin', count: 1, spreadRadius: 0, baseY: 0, respawnSec: 0 },
      { id: 'sp_pillars', archetypeId: 'vault_pillar', pattern: 'dungeon_rooms', count: 8, spreadRadius: 20, baseY: 0, respawnSec: 0 },
      { id: 'sp_golems', archetypeId: 'stalker_golem', pattern: 'ring', count: 3, spreadRadius: 19, baseY: 0, respawnSec: 11 },
      { id: 'sp_wisps', archetypeId: 'arcane_wisp', pattern: 'ring', count: 3, spreadRadius: 22, baseY: 1.4, respawnSec: 13 },
      { id: 'sp_obelisks', archetypeId: 'sniper_obelisk', pattern: 'perimeter_turrets', count: 2, spreadRadius: 24, baseY: 0, respawnSec: 0 },
    ],
    rules: [
      { id: 'r1', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'projectile', targetTag: 'enemy', effect: 'DAMAGE', amount: 22, spawnArchetypeId: 'none' },
      { id: 'r2', enabled: true, trigger: 'ON_DESTROY', subjectTag: 'enemy', targetTag: 'any', effect: 'SCORE', amount: 100, spawnArchetypeId: 'repair_shard' },
      { id: 'r3', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'enemy', effect: 'DAMAGE', amount: 15, spawnArchetypeId: 'none' },
      { id: 'r4', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'hazard', effect: 'DAMAGE', amount: 14, spawnArchetypeId: 'none' },
      { id: 'r5', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'pickup', effect: 'HEAL', amount: 24, spawnArchetypeId: 'none' },
    ],
  },

  // 4. Canyon Hover-Raid (High-Speed Trench Runner & Shooter)
  {
    id: 'canyon_hover_raid',
    name: 'Redline Canyon Raid',
    genre: 'Hover-Skimmer Combat Racer',
    pitch:
      'Bank a supersonic twin-turbine hovercraft down a desert canyon trench, blasting blockade drones and threading energy gates.',
    controlsHint:
      'WASD Thrust & Carve · Space Twin Lasers · Shift Overdrive Boost · P Pause',
    world: {
      spaceType: 'canyon_corridor',
      gravity: 12,
      boundX: 24,
      boundY: 22,
      boundZ: 120,
      cameraRig: 'chase_3d',
      winRule: 'score_target',
      winTarget: 600,
      timeLimitSec: 90,
      skyColor: '#27151d',
      groundColor: '#7c2d12',
      accentColor: '#fb923c',
    },
    archetypes: [
      {
        id: 'sand_skimmer',
        name: 'Mirage Hover-GT',
        team: 'player',
        silhouette: 'hover_racer',
        body: 'dynamic',
        radius: 1.2,
        height: 1.1,
        mass: 1.15,
        drag: 1.6,
        restitution: 0.55,
        useGravity: true,
        controller: 'hover_thrust',
        speed: 28,
        jumpOrBoost: 1.6,
        aiBrain: 'none',
        weapon: 'rapid_blaster',
        projectileId: 'laser_lance',
        fireCooldown: 0.15,
        hp: 100,
        primaryColor: '#f97316',
        accentColor: '#38bdf8',
      },
      {
        id: 'laser_lance',
        name: 'Pulse Lance',
        team: 'projectile',
        silhouette: 'plasma_bolt',
        body: 'kinematic',
        radius: 0.38,
        height: 0.38,
        mass: 0.1,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 62,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#38bdf8',
        accentColor: '#e0f2fe',
      },
      {
        id: 'blockade_drone',
        name: 'Canyon Interceptor',
        team: 'enemy',
        silhouette: 'drone_orbiter',
        body: 'kinematic',
        radius: 1.35,
        height: 1.4,
        mass: 1.2,
        drag: 1.0,
        restitution: 0.7,
        useGravity: false,
        controller: 'none',
        speed: 9.0,
        jumpOrBoost: 0,
        aiBrain: 'patrol_sweeper',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1.5,
        hp: 35,
        primaryColor: '#e11d48',
        accentColor: '#fde047',
      },
      {
        id: 'boost_prism',
        name: 'Solar Prism',
        team: 'pickup',
        silhouette: 'crystal_shard',
        body: 'trigger',
        radius: 1.25,
        height: 1.6,
        mass: 0.1,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 1,
        primaryColor: '#38bdf8',
        accentColor: '#fef08a',
      },
      {
        id: 'canyon_spire',
        name: 'Sandstone Spire',
        team: 'neutral',
        silhouette: 'wall_pillar',
        body: 'static',
        radius: 1.9,
        height: 5.2,
        mass: 10,
        drag: 0,
        restitution: 0.65,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 80,
        primaryColor: '#9a3412',
        accentColor: '#fdba74',
      },
      {
        id: 'finish_arch',
        name: 'Horizon Warp Arch',
        team: 'goal',
        silhouette: 'warp_gate',
        body: 'trigger',
        radius: 3.4,
        height: 5.0,
        mass: 10,
        drag: 0,
        restitution: 0,
        useGravity: false,
        controller: 'none',
        speed: 0,
        jumpOrBoost: 0,
        aiBrain: 'none',
        weapon: 'none',
        projectileId: 'none',
        fireCooldown: 1,
        hp: 999,
        primaryColor: '#10b981',
        accentColor: '#6ee7b7',
      },
    ],
    spawners: [
      { id: 'sp_skimmer', archetypeId: 'sand_skimmer', pattern: 'origin', count: 1, spreadRadius: 0, baseY: 1.0, respawnSec: 0 },
      { id: 'sp_prisms', archetypeId: 'boost_prism', pattern: 'canyon_course', count: 10, spreadRadius: 95, baseY: 1.5, respawnSec: 0 },
      { id: 'sp_drones', archetypeId: 'blockade_drone', pattern: 'canyon_course', count: 7, spreadRadius: 92, baseY: 2.0, respawnSec: 0 },
      { id: 'sp_spires', archetypeId: 'canyon_spire', pattern: 'canyon_course', count: 8, spreadRadius: 90, baseY: 0, respawnSec: 0 },
      { id: 'sp_arch', archetypeId: 'finish_arch', pattern: 'summit_goal', count: 1, spreadRadius: 102, baseY: 0, respawnSec: 0 },
    ],
    rules: [
      { id: 'r1', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'projectile', targetTag: 'enemy', effect: 'DAMAGE', amount: 25, spawnArchetypeId: 'none' },
      { id: 'r2', enabled: true, trigger: 'ON_DESTROY', subjectTag: 'enemy', targetTag: 'any', effect: 'SCORE', amount: 100, spawnArchetypeId: 'none' },
      { id: 'r3', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'pickup', effect: 'SCORE', amount: 75, spawnArchetypeId: 'none' },
      { id: 'r4', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'pickup', effect: 'DESTROY_TARGET', amount: 1, spawnArchetypeId: 'none' },
      { id: 'r5', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'enemy', effect: 'DAMAGE', amount: 18, spawnArchetypeId: 'none' },
      { id: 'r6', enabled: true, trigger: 'ON_COLLIDE', subjectTag: 'player', targetTag: 'goal', effect: 'WIN_MATCH', amount: 300, spawnArchetypeId: 'none' },
    ],
  },
];

const VALID_SPACE: EcsSpaceType[] = [
  'void_space',
  'ground_plane',
  'sky_islands',
  'dungeon_grid',
  'canyon_corridor',
];
const VALID_CAM: EcsCameraRig[] = [
  'flight_6dof',
  'chase_3d',
  'side_platform',
  'top_tactical',
];
const VALID_WIN: EcsWinRule[] = [
  'score_target',
  'reach_goal',
  'clear_hostiles',
  'survive_timer',
];
const VALID_SILHOUETTE: EcsSilhouetteKind[] = [
  'starfighter',
  'platform_hero',
  'mech_walker',
  'hover_racer',
  'drone_orbiter',
  'turret_tower',
  'asteroid_rock',
  'floating_pad',
  'wall_pillar',
  'crystal_shard',
  'warp_gate',
  'plasma_bolt',
];
const VALID_BODY: EcsBodyKind[] = ['dynamic', 'kinematic', 'static', 'trigger'];
const VALID_CTRL: EcsControllerKind[] = [
  'none',
  'flight_3d',
  'platformer_jump',
  'top_twin_stick',
  'hover_thrust',
];
const VALID_BRAIN: EcsAiBrainKind[] = [
  'none',
  'chaser',
  'orbiter_kiter',
  'patrol_sweeper',
  'turret_sniper',
  'homing_seeker',
];
const VALID_WEAPON: EcsWeaponKind[] = [
  'none',
  'rapid_blaster',
  'heavy_cannon',
  'spread_pulse',
  'dash_strike',
];
const VALID_TEAM: EcsTeamTag[] = [
  'player',
  'ally',
  'enemy',
  'neutral',
  'pickup',
  'hazard',
  'goal',
  'projectile',
];
const VALID_PATTERN: EcsSpawnPattern[] = [
  'origin',
  'ring',
  'asteroid_field',
  'staircase_islands',
  'dungeon_rooms',
  'canyon_course',
  'summit_goal',
  'perimeter_turrets',
];
const VALID_TRIGGER: EcsTriggerKind[] = [
  'ON_COLLIDE',
  'ON_DESTROY',
  'ON_TIMER',
  'ON_LOW_HP',
];
const VALID_EFFECT: EcsEffectKind[] = [
  'DAMAGE',
  'SCORE',
  'HEAL',
  'BOUNCE_IMPULSE',
  'DESTROY_SUBJECT',
  'DESTROY_TARGET',
  'SPAWN_BURST',
  'WIN_MATCH',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeArchetypeId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, ECS_WIRE_LIMITS.maxArchetypeIdLen);
}

function allocateUniqueArchetypeId(baseId: string, usedIds: Set<string>): string {
  return allocateUniqueWireId(baseId, usedIds, ECS_WIRE_LIMITS.maxArchetypeIdLen, 'arch');
}

export function sanitizeEcsGenome(
  input: Partial<EcsGameGenome> | null | undefined,
  fallbackName = 'Synthesized ECS World'
): EcsGameGenome {
  const base = ECS_GAME_CARTRIDGES[0];
  const safeInput = isRecord(input) ? (input as Partial<EcsGameGenome>) : undefined;
  const w = isRecord(safeInput?.world) ? (safeInput.world as EcsGameGenome['world']) : base.world;

  const spaceType = VALID_SPACE.includes(w.spaceType)
    ? w.spaceType
    : base.world.spaceType;
  const cameraRig = VALID_CAM.includes(w.cameraRig)
    ? w.cameraRig
    : spaceType === 'void_space'
      ? 'flight_6dof'
      : spaceType === 'dungeon_grid'
        ? 'top_tactical'
        : 'chase_3d';
  const winRule = VALID_WIN.includes(w.winRule)
    ? w.winRule
    : base.world.winRule;

  const validInputArchs = Array.isArray(safeInput?.archetypes)
    ? safeInput.archetypes.filter(isRecord)
    : [];
  const rawArchs = (
    validInputArchs.length > 0 ? validInputArchs : base.archetypes
  ) as EcsArchetype[];

  const rawToCanonicalId = new Map<string, string>();
  const usedCanonicalIds = new Set<string>();
  const archetypes: EcsArchetype[] = rawArchs.slice(0, ECS_WIRE_LIMITS.maxArchetypes).map((a, idx) => {
    const team = VALID_TEAM.includes(a.team) ? a.team : 'neutral';
    const silhouette = VALID_SILHOUETTE.includes(a.silhouette)
      ? a.silhouette
      : team === 'player'
        ? 'starfighter'
        : team === 'enemy'
          ? 'drone_orbiter'
          : 'crystal_shard';
    const rawId = typeof a.id === 'string' ? a.id.trim() : '';
    const baseCanonicalId = normalizeArchetypeId(rawId) || `arch_${idx + 1}`;
    const canonicalId = allocateUniqueArchetypeId(baseCanonicalId, usedCanonicalIds);
    if (rawId && !rawToCanonicalId.has(rawId)) {
      rawToCanonicalId.set(rawId, canonicalId);
    }
    return {
      id: canonicalId,
      name:
        typeof a.name === 'string' && a.name.trim()
          ? a.name.trim().slice(0, 28)
          : `Entity ${idx + 1}`,
      team,
      silhouette,
      body: VALID_BODY.includes(a.body) ? a.body : 'dynamic',
      radius: clamp(Number(a.radius ?? 1.0), 0.25, 8.0),
      height: clamp(Number(a.height ?? 1.2), 0.25, 8.0),
      mass: clamp(Number(a.mass ?? 1.0), 0.1, 15.0),
      drag: clamp(Number(a.drag ?? 1.2), 0, 8.0),
      restitution: clamp(Number(a.restitution ?? 0.4), 0, 1.2),
      useGravity: Boolean(a.useGravity),
      controller: VALID_CTRL.includes(a.controller) ? a.controller : 'none',
      speed: clamp(Number(a.speed ?? 12), 0, 75),
      jumpOrBoost: clamp(Number(a.jumpOrBoost ?? 1.5), 0, 26),
      aiBrain: VALID_BRAIN.includes(a.aiBrain) ? a.aiBrain : 'none',
      weapon: VALID_WEAPON.includes(a.weapon) ? a.weapon : 'none',
      projectileId:
        typeof a.projectileId === 'string' && a.projectileId.trim()
          ? a.projectileId.trim()
          : 'none',
      fireCooldown: clamp(Number(a.fireCooldown ?? 0.25), 0.1, 4.0),
      hp: Math.round(clamp(Number(a.hp ?? 50), 1, 999)),
      primaryColor: sanitizeHex(a.primaryColor, '#38bdf8'),
      accentColor: sanitizeHex(a.accentColor, '#e0f2fe'),
    };
  });

  // Guarantee at least one playable player archetype exists without exceeding the record cap
  if (!archetypes.some((a) => a.team === 'player')) {
    const fallbackPlayer = structuredClone(base.archetypes[0]);
    const fallbackBaseId = normalizeArchetypeId(fallbackPlayer.id) || 'player_1';
    fallbackPlayer.id = allocateUniqueArchetypeId(fallbackBaseId, usedCanonicalIds);
    prependCappedRecord(archetypes, fallbackPlayer, ECS_WIRE_LIMITS.maxArchetypes);
  }

  const archIds = new Set(archetypes.map((a) => a.id));
  const resolveArchetypeRef = (raw: unknown): string | null => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'none') return null;
    const mapped = rawToCanonicalId.get(trimmed) ?? normalizeArchetypeId(trimmed);
    return mapped && archIds.has(mapped) ? mapped : null;
  };

  for (const arch of archetypes) {
    arch.projectileId = resolveArchetypeRef(arch.projectileId) ?? 'none';
  }

  const playerArch = archetypes.find((a) => a.team === 'player')!;

  const validInputSpawners = Array.isArray(safeInput?.spawners)
    ? safeInput.spawners.filter(isRecord)
    : [];
  const rawSpawners = (
    validInputSpawners.length > 0 ? validInputSpawners : base.spawners
  ) as EcsSpawnDirective[];

  const spawners: EcsSpawnDirective[] = [];
  const usedSpawnerIds = new Set<string>();
  for (const s of rawSpawners.slice(0, ECS_WIRE_LIMITS.maxSpawners)) {
    const resolvedArchId = resolveArchetypeRef(s.archetypeId);
    if (!resolvedArchId) continue;
    const rawSpawnerId = typeof s.id === 'string' ? s.id.trim() : '';
    const spawnerId = allocateUniqueWireId(
      rawSpawnerId || `sp_${spawners.length + 1}`,
      usedSpawnerIds,
      ECS_WIRE_LIMITS.maxSpawnerIdLen,
      'sp'
    );
    spawners.push({
      id: spawnerId,
      archetypeId: resolvedArchId,
      pattern: VALID_PATTERN.includes(s.pattern) ? s.pattern : 'ring',
      count: Math.round(clamp(Number(s.count ?? 1), ECS_WIRE_LIMITS.spawnCount[0], ECS_WIRE_LIMITS.spawnCount[1])),
      spreadRadius: clamp(Number(s.spreadRadius ?? 24), ECS_WIRE_LIMITS.spreadRadius[0], ECS_WIRE_LIMITS.spreadRadius[1]),
      baseY: clamp(Number(s.baseY ?? 0), ECS_WIRE_LIMITS.baseY[0], ECS_WIRE_LIMITS.baseY[1]),
      respawnSec: clamp(Number(s.respawnSec ?? 0), ECS_WIRE_LIMITS.respawnSec[0], ECS_WIRE_LIMITS.respawnSec[1]),
    });
  }

  if (!spawners.some((s) => s.archetypeId === playerArch.id)) {
    const fallbackSpawnerId = allocateUniqueWireId(
      'sp_player',
      usedSpawnerIds,
      ECS_WIRE_LIMITS.maxSpawnerIdLen,
      'sp'
    );
    prependCappedRecord(
      spawners,
      {
        id: fallbackSpawnerId,
        archetypeId: playerArch.id,
        pattern: 'origin',
        count: 1,
        spreadRadius: 0,
        baseY: spaceType === 'void_space' ? 4 : 1.5,
        respawnSec: 0,
      },
      ECS_WIRE_LIMITS.maxSpawners
    );
  }

  const rawRules = (
    Array.isArray(safeInput?.rules) ? safeInput.rules.filter(isRecord) : base.rules
  ) as EcsBehaviorRule[];

  const sanitizeRuleTag = (raw: unknown, fallback: string): string => {
    if (typeof raw !== 'string') return fallback;
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    if (trimmed === 'any' || VALID_TEAM.includes(trimmed as EcsTeamTag)) {
      return trimmed;
    }
    const resolvedArch = resolveArchetypeRef(trimmed);
    if (resolvedArch) return resolvedArch;
    return fallback;
  };

  const usedRuleIds = new Set<string>();
  const rules: EcsBehaviorRule[] = rawRules
    .slice(0, ECS_WIRE_LIMITS.maxRules)
    .map((r, idx) => {
      const rawRuleId = typeof r.id === 'string' ? r.id.trim() : '';
      const ruleId = allocateUniqueWireId(
        rawRuleId || `r${idx + 1}`,
        usedRuleIds,
        ECS_WIRE_LIMITS.maxRuleIdLen,
        'r'
      );
      return {
        id: ruleId,
        enabled: r.enabled !== false,
        trigger: VALID_TRIGGER.includes(r.trigger) ? r.trigger : 'ON_COLLIDE',
        subjectTag: sanitizeRuleTag(r.subjectTag, 'player'),
        targetTag: sanitizeRuleTag(r.targetTag, 'enemy'),
        effect: VALID_EFFECT.includes(r.effect) ? r.effect : 'SCORE',
        amount: clamp(Number(r.amount ?? 25), ECS_WIRE_LIMITS.ruleAmount[0], ECS_WIRE_LIMITS.ruleAmount[1]),
        spawnArchetypeId: resolveArchetypeRef(r.spawnArchetypeId) ?? 'none',
      };
    });

  const safeFallbackName =
    typeof fallbackName === 'string' && fallbackName.trim()
      ? fallbackName.trim().slice(0, ECS_WIRE_LIMITS.maxNameLen)
      : 'Synthesized ECS World';

  return {
    id:
      typeof safeInput?.id === 'string' && safeInput.id.trim()
        ? safeInput.id.trim().slice(0, ECS_WIRE_LIMITS.maxIdLen)
        : `ecs_${spaceType}_${Date.now().toString(36)}`,
    name:
      typeof safeInput?.name === 'string' && safeInput.name.trim()
        ? safeInput.name.trim().slice(0, ECS_WIRE_LIMITS.maxNameLen)
        : safeFallbackName,
    genre:
      typeof safeInput?.genre === 'string' && safeInput.genre.trim()
        ? safeInput.genre.trim().slice(0, 34)
        : 'Universal 3D ECS Game',
    pitch:
      typeof safeInput?.pitch === 'string' && safeInput.pitch.trim()
        ? safeInput.pitch.trim().slice(0, 220)
        : base.pitch,
    controlsHint:
      typeof safeInput?.controlsHint === 'string' && safeInput.controlsHint.trim()
        ? safeInput.controlsHint.trim().slice(0, 120)
        : 'WASD Move · Space Primary Action · Shift Boost/Dash · P Pause',
    world: {
      spaceType,
      gravity: clamp(Number(w.gravity ?? (spaceType === 'void_space' ? 0 : 14)), 0, 26),
      boundX: clamp(Number(w.boundX ?? 54), 18, 120),
      boundY: clamp(Number(w.boundY ?? 32), 12, 70),
      boundZ: clamp(Number(w.boundZ ?? 64), 18, 140),
      cameraRig,
      winRule,
      winTarget: Math.round(clamp(Number(w.winTarget ?? 400), 1, 5000)),
      timeLimitSec: Math.round(clamp(Number(w.timeLimitSec ?? 120), 40, 240)),
      skyColor: sanitizeHex(w.skyColor, '#0b1020'),
      groundColor: sanitizeHex(w.groundColor, '#1e293b'),
      accentColor: sanitizeHex(w.accentColor, '#38bdf8'),
    },
    archetypes,
    spawners,
    rules,
  };
}

/**
 * ECS-Wire v1: Composable AI-Native Entity-Component-System & Behavior Graph DSL (~190 tokens for ANY genre)
 *
 * #Title|Genre|Pitch|ControlsHint
 * W:spaceType|gravity|boundX,boundY,boundZ|cameraRig|winRule|winTarget|timeLimitSec|skyHex,groundHex,accentHex
 * A:id|Name|team|silhouette|body|radius,height,mass,drag,rest,grav(1/0)|ctrl,speed,jumpBoost|aiBrain|weapon,projId,cd|hp|primHex,accHex
 * S:id|archetypeId|pattern|count|spreadRadius|baseY|respawnSec
 * G:id|trigger|subjectTag|targetTag|effect|amount|spawnArchetypeId
 */
export function encodeEcsWire(genome: EcsGameGenome): string {
  const g = sanitizeEcsGenome(genome);
  const lines: string[] = [
    `#${escapeWireField(g.name)}|${escapeWireField(g.genre)}|${escapeWireField(g.pitch)}|${escapeWireField(g.controlsHint)}`,
    `W:${g.world.spaceType}|${fmt(g.world.gravity, 1)}|${fmt(g.world.boundX, 0)},${fmt(g.world.boundY, 0)},${fmt(g.world.boundZ, 0)}|${g.world.cameraRig}|${g.world.winRule}|${g.world.winTarget}|${g.world.timeLimitSec}|${g.world.skyColor},${g.world.groundColor},${g.world.accentColor}`,
  ];

  for (const a of g.archetypes) {
    lines.push(
      `A:${escapeWireField(a.id)}|${escapeWireField(a.name)}|${a.team}|${a.silhouette}|${a.body}|${fmt(a.radius, 2)},${fmt(a.height, 2)},${fmt(a.mass, 2)},${fmt(a.drag, 2)},${fmt(a.restitution, 2)},${a.useGravity ? 1 : 0}|${a.controller},${fmt(a.speed, 1)},${fmt(a.jumpOrBoost, 2)}|${a.aiBrain}|${a.weapon},${escapeWireField(a.projectileId)},${fmt(a.fireCooldown, 2)}|${a.hp}|${a.primaryColor},${a.accentColor}`
    );
  }

  for (const s of g.spawners) {
    lines.push(
      `S:${escapeWireField(s.id)}|${escapeWireField(s.archetypeId)}|${s.pattern}|${s.count}|${fmt(s.spreadRadius, 1)}|${fmt(s.baseY, 1)}|${fmt(s.respawnSec, 1)}`
    );
  }

  for (const r of g.rules) {
    const enabledSuffix = r.enabled ? '' : '|0';
    lines.push(
      `G:${escapeWireField(r.id)}|${r.trigger}|${escapeWireField(r.subjectTag)}|${escapeWireField(r.targetTag)}|${r.effect}|${fmt(r.amount, 1)}|${escapeWireField(r.spawnArchetypeId)}${enabledSuffix}`
    );
  }

  return lines.join('\n');
}

export function parseEcsWire(
  rawWire: string,
  fallbackName = 'Synthesized ECS Game'
): EcsGameGenome {
  const draft: Partial<EcsGameGenome> = {
    id: `ecs_${Date.now().toString(36)}`,
    name: fallbackName,
    archetypes: [],
    spawners: [],
  };
  const parsedRules: EcsBehaviorRule[] = [];
  let sawAnyRecord = false;

  const lines = splitWireLines(rawWire);

  for (const line of lines) {
    if (line.startsWith('#')) {
      sawAnyRecord = true;
      const [name, genre, pitch, controlsHint] = line.slice(1).split('|');
      const dName = decodeTrimmedWireField(name);
      const dGenre = decodeTrimmedWireField(genre);
      const dPitch = decodeTrimmedWireField(pitch);
      const dControls = decodeTrimmedWireField(controlsHint);
      if (dName) draft.name = dName;
      if (dGenre) draft.genre = dGenre;
      if (dPitch) draft.pitch = dPitch;
      if (dControls) draft.controlsHint = dControls;
    } else if (line.startsWith('W:')) {
      sawAnyRecord = true;
      const f = line.slice(2).split('|');
      if (f.length >= 8) {
        const [bx, by, bz] = f[2].split(',').map(parseStrictFiniteNumber);
        const [sky, ground, acc] = f[7].split(',');
        draft.world = {
          spaceType: f[0].trim() as EcsSpaceType,
          gravity: parseStrictFiniteNumber(f[1]) ?? Number.NaN,
          boundX: bx ?? 54,
          boundY: by ?? 32,
          boundZ: bz ?? 64,
          cameraRig: f[3].trim() as EcsCameraRig,
          winRule: f[4].trim() as EcsWinRule,
          winTarget: parseStrictFiniteNumber(f[5]) ?? Number.NaN,
          timeLimitSec: parseStrictFiniteNumber(f[6]) ?? Number.NaN,
          skyColor: sky?.trim() || '#0b1020',
          groundColor: ground?.trim() || '#1e293b',
          accentColor: acc?.trim() || '#38bdf8',
        };
      }
    } else if (line.startsWith('A:')) {
      sawAnyRecord = true;
      const f = line.slice(2).split('|');
      if (f.length >= 11) {
        const [rad, h, mass, drag, rest, grav] = f[5].split(',');
        const [ctrl, spd, jb] = f[6].split(',');
        const [wpn, projId, cd] = f[8].split(',');
        const [prim, acc] = f[10].split(',');
        draft.archetypes!.push({
          id: decodeTrimmedWireField(f[0]),
          name: decodeTrimmedWireField(f[1]),
          team: f[2].trim() as EcsTeamTag,
          silhouette: f[3].trim() as EcsSilhouetteKind,
          body: f[4].trim() as EcsBodyKind,
          radius: parseStrictFiniteNumber(rad) ?? Number.NaN,
          height: parseStrictFiniteNumber(h) ?? Number.NaN,
          mass: parseStrictFiniteNumber(mass) ?? Number.NaN,
          drag: parseStrictFiniteNumber(drag) ?? Number.NaN,
          restitution: parseStrictFiniteNumber(rest) ?? Number.NaN,
          useGravity: parseWireBoolean(grav, true),
          controller: (ctrl?.trim() || 'none') as EcsControllerKind,
          speed: parseStrictFiniteNumber(spd) ?? Number.NaN,
          jumpOrBoost: parseStrictFiniteNumber(jb) ?? Number.NaN,
          aiBrain: f[7].trim() as EcsAiBrainKind,
          weapon: (wpn?.trim() || 'none') as EcsWeaponKind,
          projectileId: decodeTrimmedWireField(projId) || 'none',
          fireCooldown: parseStrictFiniteNumber(cd) ?? Number.NaN,
          hp: parseStrictFiniteNumber(f[9]) ?? Number.NaN,
          primaryColor: prim?.trim() || '#38bdf8',
          accentColor: acc?.trim() || '#e0f2fe',
        });
      }
    } else if (line.startsWith('S:')) {
      sawAnyRecord = true;
      const f = line.slice(2).split('|');
      if (f.length >= 7) {
        draft.spawners!.push({
          id: decodeTrimmedWireField(f[0]),
          archetypeId: decodeTrimmedWireField(f[1]),
          pattern: f[2].trim() as EcsSpawnPattern,
          count: parseStrictFiniteNumber(f[3]) ?? Number.NaN,
          spreadRadius: parseStrictFiniteNumber(f[4]) ?? Number.NaN,
          baseY: parseStrictFiniteNumber(f[5]) ?? Number.NaN,
          respawnSec: parseStrictFiniteNumber(f[6]) ?? Number.NaN,
        });
      }
    } else if (line.startsWith('G:')) {
      sawAnyRecord = true;
      const f = line.slice(2).split('|');
      if (f.length >= 7) {
        parsedRules.push({
          id: decodeTrimmedWireField(f[0]),
          enabled: parseWireBoolean(f[7], true),
          trigger: f[1].trim() as EcsTriggerKind,
          subjectTag: decodeTrimmedWireField(f[2]),
          targetTag: decodeTrimmedWireField(f[3]),
          effect: f[4].trim() as EcsEffectKind,
          amount: parseStrictFiniteNumber(f[5]) ?? Number.NaN,
          spawnArchetypeId: decodeTrimmedWireField(f[6]),
        });
      }
    }
  }

  if (sawAnyRecord) {
    draft.rules = parsedRules;
  }

  return sanitizeEcsGenome(draft, fallbackName);
}

export const VALID_ECS_SPACE_TYPES: readonly EcsSpaceType[] = VALID_SPACE;
export const VALID_ECS_CAMERA_RIGS: readonly EcsCameraRig[] = VALID_CAM;
export const VALID_ECS_WIN_RULES: readonly EcsWinRule[] = VALID_WIN;
export const VALID_ECS_SILHOUETTES: readonly EcsSilhouetteKind[] = VALID_SILHOUETTE;
export const VALID_ECS_BODY_KINDS: readonly EcsBodyKind[] = VALID_BODY;
export const VALID_ECS_CONTROLLERS: readonly EcsControllerKind[] = VALID_CTRL;
export const VALID_ECS_AI_BRAINS: readonly EcsAiBrainKind[] = VALID_BRAIN;
export const VALID_ECS_WEAPONS: readonly EcsWeaponKind[] = VALID_WEAPON;
export const VALID_ECS_TEAM_TAGS: readonly EcsTeamTag[] = VALID_TEAM;
export const VALID_ECS_SPAWN_PATTERNS: readonly EcsSpawnPattern[] = VALID_PATTERN;
export const VALID_ECS_TRIGGER_KINDS: readonly EcsTriggerKind[] = VALID_TRIGGER;
export const VALID_ECS_EFFECT_KINDS: readonly EcsEffectKind[] = VALID_EFFECT;

export type EcsWireValidationError = WireValidationError;

export type EcsWireStrictParseResult =
  | { ok: true; genome: EcsGameGenome; errors: [] }
  | { ok: false; errors: EcsWireValidationError[] };

/**
 * Strictly parses ECS-Wire v1 with fail-closed validation and line-level
 * diagnostics. Never clones `ECS_GAME_CARTRIDGES[0]` on invalid or incomplete input.
 */
export function parseEcsWireStrict(
  rawWire: string,
  fallbackName = 'Synthesized ECS Game'
): EcsWireStrictParseResult {
  const errors: EcsWireValidationError[] = [];
  if (typeof rawWire !== 'string' || rawWire.trim().length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'wire',
      message: 'ECS-Wire input is empty.',
    });
    return { ok: false, errors };
  }

  const lines = splitIndexedWireLines(rawWire);
  if (lines.length === 0) {
    errors.push({
      line: 0,
      section: 'document',
      field: 'wire',
      message: 'ECS-Wire input contains no record lines.',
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

  let name = fallbackName.trim().slice(0, 44) || 'Synthesized ECS Game';
  let genre = 'Universal 3D ECS Game';
  let pitch = 'Custom universal 3D ECS game world.';
  let controlsHint = 'WASD Move · Space Primary Action · Shift Boost/Dash · P Pause';

  let world: EcsWorldConfig | null = null;
  let seenHeaderLine: number | null = null;
  let seenWLine: number | null = null;
  let seenW = false;
  let seenA = false;
  let lastALine = 0;
  let seenS = false;
  let lastSLine = 0;
  let archetypeCount = 0;
  let spawnerCount = 0;
  let ruleCount = 0;

  const rawArchetypes: { line: number; archetype: EcsArchetype }[] = [];
  const rawSpawners: { line: number; directive: EcsSpawnDirective }[] = [];
  const rawRules: { line: number; rule: EcsBehaviorRule }[] = [];
  const rawToCanonicalId = new Map<string, string>();
  const seenCanonicalIds = new Map<string, number>();
  const seenSpawnerIds = new Map<string, number>();
  const seenRuleIds = new Map<string, number>();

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
      const headerCols = line.slice(1).split('|');
      if (headerCols.length > 4) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'columns',
          received: String(headerCols.length),
          message: `expected at most 4 pipe-delimited header fields, got ${headerCols.length}.`,
        });
      }
      const [rawName, rawGenre, rawPitch, rawControls] = headerCols;
      const dName = decodeTrimmedWireField(rawName);
      const dGenre = decodeTrimmedWireField(rawGenre);
      const dPitch = decodeTrimmedWireField(rawPitch);
      const dControls = decodeTrimmedWireField(rawControls);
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
        genre = dGenre.slice(0, 34);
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
      if (rawControls?.trim() && !dControls) {
        errors.push({
          line: lineNumber,
          section: '#',
          field: 'controlsHint',
          received: rawControls.trim(),
          message: 'header controlsHint must not be whitespace-only.',
        });
      } else if (dControls) {
        controlsHint = dControls.slice(0, 120);
      }
    } else if (line.startsWith('W:')) {
      seenW = true;
      if (seenWLine !== null) {
        errors.push({
          line: lineNumber,
          section: 'W',
          field: 'section',
          message: `duplicate 'W:' section (already defined on line ${seenWLine}).`,
        });
        continue;
      }
      seenWLine = lineNumber;
      const f = line.slice(2).split('|');
      if (f.length !== 8) {
        errors.push({
          line: lineNumber,
          section: 'W',
          field: 'columns',
          received: String(f.length),
          message: `expected 8 pipe-delimited fields, got ${f.length}.`,
        });
        continue;
      }
      const spaceType = pushEnumError(lineNumber, 'W', 'spaceType', f[0], VALID_ECS_SPACE_TYPES);
      const gravity = pushNumberError(lineNumber, 'W', 'gravity', f[1], 0, 26);

      const boundsParts = f[2].split(',');
      if (boundsParts.length !== 3) {
        errors.push({
          line: lineNumber,
          section: 'W',
          field: 'bounds',
          received: f[2],
          message: `expected 3 comma-separated bounds (boundX,boundY,boundZ), got ${boundsParts.length}.`,
        });
      }
      const boundX =
        boundsParts.length === 3
          ? pushNumberError(lineNumber, 'W', 'boundX', boundsParts[0], 18, 120)
          : null;
      const boundY =
        boundsParts.length === 3
          ? pushNumberError(lineNumber, 'W', 'boundY', boundsParts[1], 12, 70)
          : null;
      const boundZ =
        boundsParts.length === 3
          ? pushNumberError(lineNumber, 'W', 'boundZ', boundsParts[2], 18, 140)
          : null;

      const cameraRig = pushEnumError(lineNumber, 'W', 'cameraRig', f[3], VALID_ECS_CAMERA_RIGS);
      const winRule = pushEnumError(lineNumber, 'W', 'winRule', f[4], VALID_ECS_WIN_RULES);
      const winTarget = pushNumberError(lineNumber, 'W', 'winTarget', f[5], 1, 5000);
      const timeLimitSec = pushNumberError(lineNumber, 'W', 'timeLimitSec', f[6], 40, 240);

      const colorParts = f[7].split(',');
      if (colorParts.length !== 3) {
        errors.push({
          line: lineNumber,
          section: 'W',
          field: 'colors',
          received: f[7],
          message: `expected 3 comma-separated hex colors (sky,ground,accent), got ${colorParts.length}.`,
        });
      }
      const skyColor =
        colorParts.length === 3
          ? pushHexError(lineNumber, 'W', 'skyColor', colorParts[0])
          : null;
      const groundColor =
        colorParts.length === 3
          ? pushHexError(lineNumber, 'W', 'groundColor', colorParts[1])
          : null;
      const accentColor =
        colorParts.length === 3
          ? pushHexError(lineNumber, 'W', 'accentColor', colorParts[2])
          : null;

      if (
        spaceType !== null &&
        gravity !== null &&
        boundX !== null &&
        boundY !== null &&
        boundZ !== null &&
        cameraRig !== null &&
        winRule !== null &&
        winTarget !== null &&
        timeLimitSec !== null &&
        skyColor !== null &&
        groundColor !== null &&
        accentColor !== null
      ) {
        world = {
          spaceType,
          gravity,
          boundX,
          boundY,
          boundZ,
          cameraRig,
          winRule,
          winTarget: Math.round(winTarget),
          timeLimitSec: Math.round(timeLimitSec),
          skyColor,
          groundColor,
          accentColor,
        };
      }
    } else if (line.startsWith('A:')) {
      seenA = true;
      lastALine = lineNumber;
      archetypeCount++;
      if (!validateWireRecordCap(errors, lineNumber, 'A', archetypeCount, ECS_WIRE_LIMITS.maxArchetypes, 'archetype records')) {
        continue;
      }
      const f = line.slice(2).split('|');
      if (!validateWireColumnCount(errors, lineNumber, 'A', f.length, 11)) {
        continue;
      }
      const rawId = decodeTrimmedWireField(f[0]);
      const canonicalId = normalizeArchetypeId(rawId);
      let isDuplicateId = false;
      if (!canonicalId) {
        errors.push({
          line: lineNumber,
          section: 'A',
          field: 'id',
          received: rawId,
          message: 'archetype id must contain alphanumeric or underscore characters.',
        });
      } else if (seenCanonicalIds.has(canonicalId)) {
        isDuplicateId = true;
        errors.push({
          line: lineNumber,
          section: 'A',
          field: 'id',
          received: rawId,
          message: `duplicate archetype id '${canonicalId}' (already defined on line ${seenCanonicalIds.get(canonicalId)}).`,
        });
      } else {
        seenCanonicalIds.set(canonicalId, lineNumber);
      }
      const archName = decodeTrimmedWireField(f[1]).slice(0, 28);
      if (!archName) {
        errors.push({
          line: lineNumber,
          section: 'A',
          field: 'name',
          message: 'archetype name must not be empty.',
        });
      }
      const team = pushEnumError(lineNumber, 'A', 'team', f[2], VALID_ECS_TEAM_TAGS);
      const silhouette = pushEnumError(lineNumber, 'A', 'silhouette', f[3], VALID_ECS_SILHOUETTES);
      const body = pushEnumError(lineNumber, 'A', 'body', f[4], VALID_ECS_BODY_KINDS);

      const physParts = f[5].split(',');
      if (physParts.length !== 6) {
        errors.push({
          line: lineNumber,
          section: 'A',
          field: 'physics',
          received: f[5],
          message: `expected 6 comma-separated physics fields (radius,height,mass,drag,restitution,useGravity), got ${physParts.length}.`,
        });
      }
      const radius =
        physParts.length === 6
          ? pushNumberError(lineNumber, 'A', 'radius', physParts[0], 0.25, 8.0)
          : null;
      const height =
        physParts.length === 6
          ? pushNumberError(lineNumber, 'A', 'height', physParts[1], 0.25, 8.0)
          : null;
      const mass =
        physParts.length === 6
          ? pushNumberError(lineNumber, 'A', 'mass', physParts[2], 0.1, 15.0)
          : null;
      const drag =
        physParts.length === 6
          ? pushNumberError(lineNumber, 'A', 'drag', physParts[3], 0, 8.0)
          : null;
      const restitution =
        physParts.length === 6
          ? pushNumberError(lineNumber, 'A', 'restitution', physParts[4], 0, 1.2)
          : null;
      const useGravity =
        physParts.length === 6
          ? validateWireBoolean(errors, lineNumber, 'A', 'useGravity', physParts[5])
          : null;

      const ctrlParts = f[6].split(',');
      if (ctrlParts.length !== 3) {
        errors.push({
          line: lineNumber,
          section: 'A',
          field: 'control',
          received: f[6],
          message: `expected 3 comma-separated control fields (controller,speed,jumpOrBoost), got ${ctrlParts.length}.`,
        });
      }
      const controller =
        ctrlParts.length === 3
          ? pushEnumError(lineNumber, 'A', 'controller', ctrlParts[0], VALID_ECS_CONTROLLERS)
          : null;
      const speed =
        ctrlParts.length === 3
          ? pushNumberError(lineNumber, 'A', 'speed', ctrlParts[1], 0, 75)
          : null;
      const jumpOrBoost =
        ctrlParts.length === 3
          ? pushNumberError(lineNumber, 'A', 'jumpOrBoost', ctrlParts[2], 0, 26)
          : null;

      const aiBrain = pushEnumError(lineNumber, 'A', 'aiBrain', f[7], VALID_ECS_AI_BRAINS);

      const weaponParts = f[8].split(',');
      if (weaponParts.length !== 3) {
        errors.push({
          line: lineNumber,
          section: 'A',
          field: 'weapon',
          received: f[8],
          message: `expected 3 comma-separated weapon fields (weapon,projectileId,fireCooldown), got ${weaponParts.length}.`,
        });
      }
      const weapon =
        weaponParts.length === 3
          ? pushEnumError(lineNumber, 'A', 'weapon', weaponParts[0], VALID_ECS_WEAPONS)
          : null;
      let projectileIdValid = true;
      let projectileId = 'none';
      if (weaponParts.length === 3) {
        const decodedProj = decodeTrimmedWireField(weaponParts[1]);
        if (weaponParts[1].trim().length > 0 && !decodedProj) {
          projectileIdValid = false;
          errors.push({
            line: lineNumber,
            section: 'A',
            field: 'projectileId',
            received: weaponParts[1].trim(),
            message: 'projectileId must not be whitespace-only.',
          });
        } else {
          projectileId = decodedProj || 'none';
        }
      }
      const fireCooldown =
        weaponParts.length === 3
          ? pushNumberError(lineNumber, 'A', 'fireCooldown', weaponParts[2], 0.1, 4.0)
          : null;

      const hp = pushNumberError(lineNumber, 'A', 'hp', f[9], 1, 999);

      const colorParts = f[10].split(',');
      if (colorParts.length !== 2) {
        errors.push({
          line: lineNumber,
          section: 'A',
          field: 'colors',
          received: f[10],
          message: `expected 2 comma-separated hex colors (primary,accent), got ${colorParts.length}.`,
        });
      }
      const primaryColor =
        colorParts.length === 2
          ? pushHexError(lineNumber, 'A', 'primaryColor', colorParts[0])
          : null;
      const accentColor =
        colorParts.length === 2
          ? pushHexError(lineNumber, 'A', 'accentColor', colorParts[1])
          : null;

      if (
        canonicalId &&
        !isDuplicateId &&
        archName &&
        team !== null &&
        silhouette !== null &&
        body !== null &&
        radius !== null &&
        height !== null &&
        mass !== null &&
        drag !== null &&
        restitution !== null &&
        useGravity !== null &&
        controller !== null &&
        speed !== null &&
        jumpOrBoost !== null &&
        aiBrain !== null &&
        weapon !== null &&
        projectileIdValid &&
        fireCooldown !== null &&
        hp !== null &&
        primaryColor !== null &&
        accentColor !== null
      ) {
        if (!rawToCanonicalId.has(rawId)) {
          rawToCanonicalId.set(rawId, canonicalId);
        }
        rawArchetypes.push({
          line: lineNumber,
          archetype: {
            id: canonicalId,
            name: archName,
            team,
            silhouette,
            body,
            radius,
            height,
            mass,
            drag,
            restitution,
            useGravity,
            controller,
            speed,
            jumpOrBoost,
            aiBrain,
            weapon,
            projectileId,
            fireCooldown,
            hp: Math.round(hp),
            primaryColor,
            accentColor,
          },
        });
      }
    } else if (line.startsWith('S:')) {
      seenS = true;
      lastSLine = lineNumber;
      spawnerCount++;
      if (!validateWireRecordCap(errors, lineNumber, 'S', spawnerCount, ECS_WIRE_LIMITS.maxSpawners, 'spawner records')) {
        continue;
      }
      const f = line.slice(2).split('|');
      if (!validateWireColumnCount(errors, lineNumber, 'S', f.length, 7)) {
        continue;
      }
      const id = decodeTrimmedWireField(f[0]).slice(0, ECS_WIRE_LIMITS.maxSpawnerIdLen);
      let isDuplicateSpawnerId = false;
      if (!id) {
        errors.push({
          line: lineNumber,
          section: 'S',
          field: 'id',
          message: 'spawner id must not be empty.',
        });
      } else if (seenSpawnerIds.has(id)) {
        isDuplicateSpawnerId = true;
        errors.push({
          line: lineNumber,
          section: 'S',
          field: 'id',
          received: id,
          message: `duplicate spawner id '${id}' (already defined on line ${seenSpawnerIds.get(id)}).`,
        });
      } else {
        seenSpawnerIds.set(id, lineNumber);
      }
      const archetypeId = decodeTrimmedWireField(f[1]);
      if (!archetypeId) {
        errors.push({
          line: lineNumber,
          section: 'S',
          field: 'archetypeId',
          message: 'spawner archetypeId must not be empty.',
        });
      }
      const pattern = pushEnumError(lineNumber, 'S', 'pattern', f[2], VALID_ECS_SPAWN_PATTERNS);
      const count = pushNumberError(lineNumber, 'S', 'count', f[3], 1, 28);
      const spreadRadius = pushNumberError(lineNumber, 'S', 'spreadRadius', f[4], 0, 110);
      const baseY = pushNumberError(lineNumber, 'S', 'baseY', f[5], -10, 32);
      const respawnSec = pushNumberError(lineNumber, 'S', 'respawnSec', f[6], 0, 30);

      if (
        id &&
        !isDuplicateSpawnerId &&
        archetypeId &&
        pattern !== null &&
        count !== null &&
        spreadRadius !== null &&
        baseY !== null &&
        respawnSec !== null
      ) {
        rawSpawners.push({
          line: lineNumber,
          directive: {
            id,
            archetypeId,
            pattern,
            count: Math.round(count),
            spreadRadius,
            baseY,
            respawnSec,
          },
        });
      }
    } else if (line.startsWith('G:')) {
      ruleCount++;
      if (!validateWireRecordCap(errors, lineNumber, 'G', ruleCount, ECS_WIRE_LIMITS.maxRules, 'rule records')) {
        continue;
      }
      const f = line.slice(2).split('|');
      if (!validateWireColumnCount(errors, lineNumber, 'G', f.length, 7, 8)) {
        continue;
      }
      const id = decodeTrimmedWireField(f[0]).slice(0, ECS_WIRE_LIMITS.maxRuleIdLen);
      let isDuplicateRuleId = false;
      if (!id) {
        errors.push({
          line: lineNumber,
          section: 'G',
          field: 'id',
          message: 'rule id must not be empty.',
        });
      } else if (seenRuleIds.has(id)) {
        isDuplicateRuleId = true;
        errors.push({
          line: lineNumber,
          section: 'G',
          field: 'id',
          received: id,
          message: `duplicate rule id '${id}' (already defined on line ${seenRuleIds.get(id)}).`,
        });
      } else {
        seenRuleIds.set(id, lineNumber);
      }
      const trigger = pushEnumError(lineNumber, 'G', 'trigger', f[1], VALID_ECS_TRIGGER_KINDS);
      const subjectTag = decodeTrimmedWireField(f[2]);
      if (!subjectTag) {
        errors.push({
          line: lineNumber,
          section: 'G',
          field: 'subjectTag',
          message: 'rule subjectTag must not be empty.',
        });
      }
      const targetTag = decodeTrimmedWireField(f[3]);
      if (!targetTag) {
        errors.push({
          line: lineNumber,
          section: 'G',
          field: 'targetTag',
          message: 'rule targetTag must not be empty.',
        });
      }
      const effect = pushEnumError(lineNumber, 'G', 'effect', f[4], VALID_ECS_EFFECT_KINDS);
      const amount = pushNumberError(lineNumber, 'G', 'amount', f[5], 0, 2000);
      let spawnArchetypeIdValid = true;
      const decodedSpawnArch = decodeTrimmedWireField(f[6]);
      if (f[6].trim().length > 0 && !decodedSpawnArch) {
        spawnArchetypeIdValid = false;
        errors.push({
          line: lineNumber,
          section: 'G',
          field: 'spawnArchetypeId',
          received: f[6].trim(),
          message: 'rule spawnArchetypeId must not be whitespace-only.',
        });
      }
      const spawnArchetypeId = decodedSpawnArch || 'none';
      let enabled = true;
      if (f[7] !== undefined && f[7].trim().length > 0) {
        const parsedEnabled = validateWireBoolean(errors, lineNumber, 'G', 'enabled', f[7]);
        if (parsedEnabled !== null) {
          enabled = parsedEnabled;
        }
      }

      if (
        id &&
        !isDuplicateRuleId &&
        trigger !== null &&
        subjectTag &&
        targetTag &&
        effect !== null &&
        amount !== null &&
        spawnArchetypeIdValid
      ) {
        rawRules.push({
          line: lineNumber,
          rule: {
            id,
            enabled,
            trigger,
            subjectTag,
            targetTag,
            effect,
            amount,
            spawnArchetypeId,
          },
        });
      }
    } else {
      errors.push({
        line: lineNumber,
        section: 'record',
        field: 'prefix',
        received: line.slice(0, 12),
        allowedValues: ['#', 'W:', 'A:', 'S:', 'G:'],
        message: `unrecognized ECS-Wire record '${line.slice(0, 16)}'. Expected #, W:, A:, S:, or G:.`,
      });
    }
  }

  const archetypes = rawArchetypes.map((e) => e.archetype);

  if (!seenW) {
    errors.push({
      line: 0,
      section: 'W',
      field: 'section',
      message: "missing required 'W:' world configuration section.",
    });
  }
  if (!seenA) {
    errors.push({
      line: 0,
      section: 'A',
      field: 'section',
      message: "missing required 'A:' archetype section (must include a 'player' archetype).",
    });
  } else if (!archetypes.some((a) => a.team === 'player')) {
    errors.push({
      line: lastALine,
      section: 'A',
      field: 'team',
      message: "missing required 'player' archetype.",
    });
  }
  if (!seenS) {
    errors.push({
      line: 0,
      section: 'S',
      field: 'section',
      message: "missing required 'S:' spawner section.",
    });
  }

  const archIds = new Set(archetypes.map((a) => a.id));
  const resolveArchId = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'none') return null;
    const mapped = rawToCanonicalId.get(trimmed) ?? normalizeArchetypeId(trimmed);
    return mapped && archIds.has(mapped) ? mapped : null;
  };

  const spawners: EcsSpawnDirective[] = [];
  for (const entry of rawSpawners) {
    const resolved = resolveArchId(entry.directive.archetypeId);
    if (!resolved) {
      errors.push({
        line: entry.line,
        section: 'S',
        field: 'archetypeId',
        received: entry.directive.archetypeId,
        allowedValues: archetypes.map((a) => a.id),
        message: `unknown archetypeId '${entry.directive.archetypeId}'.`,
      });
      continue;
    }
    spawners.push({ ...entry.directive, archetypeId: resolved });
  }

  const playerArchIds = new Set(
    archetypes.filter((a) => a.team === 'player').map((a) => a.id)
  );
  if (
    playerArchIds.size > 0 &&
    seenS &&
    !spawners.some((s) => playerArchIds.has(s.archetypeId))
  ) {
    errors.push({
      line: lastSLine || 0,
      section: 'S',
      field: 'archetypeId',
      allowedValues: [...playerArchIds],
      message: "missing required spawner for a 'player' archetype.",
    });
  }

  const resolvedArchetypes: EcsArchetype[] = [];
  for (const entry of rawArchetypes) {
    const a = entry.archetype;
    if (a.projectileId === 'none') {
      resolvedArchetypes.push(a);
      continue;
    }
    const resolvedProj = resolveArchId(a.projectileId);
    if (!resolvedProj) {
      errors.push({
        line: entry.line,
        section: 'A',
        field: 'projectileId',
        received: a.projectileId,
        allowedValues: ['none', ...archetypes.map((x) => x.id)],
        message: `unknown projectileId '${a.projectileId}'.`,
      });
      continue;
    }
    resolvedArchetypes.push({ ...a, projectileId: resolvedProj });
  }

  const allowedRuleTags = ['any', ...VALID_ECS_TEAM_TAGS, ...archetypes.map((x) => x.id)];
  const resolveRuleTag = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed === 'any' || (VALID_ECS_TEAM_TAGS as readonly string[]).includes(trimmed)) {
      return trimmed;
    }
    return resolveArchId(trimmed);
  };

  const resolvedRules: EcsBehaviorRule[] = [];
  for (const entry of rawRules) {
    const r = entry.rule;
    const resolvedSubject = resolveRuleTag(r.subjectTag);
    const resolvedTarget = resolveRuleTag(r.targetTag);
    let ruleRefsValid = true;
    if (!resolvedSubject) {
      ruleRefsValid = false;
      errors.push({
        line: entry.line,
        section: 'G',
        field: 'subjectTag',
        received: r.subjectTag,
        allowedValues: allowedRuleTags,
        message: `unknown subjectTag '${r.subjectTag}'. Expected a team tag, 'any', or a defined archetype id.`,
      });
    }
    if (!resolvedTarget) {
      ruleRefsValid = false;
      errors.push({
        line: entry.line,
        section: 'G',
        field: 'targetTag',
        received: r.targetTag,
        allowedValues: allowedRuleTags,
        message: `unknown targetTag '${r.targetTag}'. Expected a team tag, 'any', or a defined archetype id.`,
      });
    }
    let resolvedSpawn = 'none';
    if (r.spawnArchetypeId !== 'none') {
      const resolved = resolveArchId(r.spawnArchetypeId);
      if (!resolved) {
        ruleRefsValid = false;
        errors.push({
          line: entry.line,
          section: 'G',
          field: 'spawnArchetypeId',
          received: r.spawnArchetypeId,
          allowedValues: ['none', ...archetypes.map((x) => x.id)],
          message: `unknown spawnArchetypeId '${r.spawnArchetypeId}'.`,
        });
      } else {
        resolvedSpawn = resolved;
      }
    }
    if (ruleRefsValid && resolvedSubject && resolvedTarget) {
      resolvedRules.push({
        ...r,
        subjectTag: resolvedSubject,
        targetTag: resolvedTarget,
        spawnArchetypeId: resolvedSpawn,
      });
    }
  }

  if (errors.length > 0 || !world || resolvedArchetypes.length === 0 || spawners.length === 0) {
    return { ok: false, errors };
  }

  const genome: EcsGameGenome = {
    id: `ecs_${world.spaceType}_${Date.now().toString(36)}`,
    name,
    genre,
    pitch,
    controlsHint,
    world,
    archetypes: resolvedArchetypes,
    spawners,
    rules: resolvedRules,
  };

  return { ok: true, genome, errors: [] };
}

export function computeEcsTokenEconomy(genome: EcsGameGenome): EcsTokenEconomy {
  const wire = encodeEcsWire(genome);
  const wireChars = wire.length;
  const wireTokens = Math.max(72, Math.ceil(wireChars / 3.7));
  const traditionalEngineTokens = 24_800; // Full Unity/Godot ECS prefabs + AI states + triggers + level spawners
  return {
    wireTokens,
    wireChars,
    traditionalEngineTokens,
    compressionRatio: Math.round(traditionalEngineTokens / wireTokens),
  };
}
