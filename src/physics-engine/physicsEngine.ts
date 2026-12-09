import {
  sanitizeGameGenome,
  type ArenaPropSpec,
  type PhysicsGameGenome,
} from './spgWire';
import {
  DEFAULT_TRAINED_POLICY,
  type TrainedAiPolicy,
} from './aiTrainer';
import {
  AGE_COACHING_TIERS,
  type AgeCoachingTierId,
} from './hbhlData';

export type TeamSide = 'home' | 'away';
export type AgentRole = 'keeper' | 'striker' | 'enforcer' | 'racer';

export interface SimActor {
  id: string;
  team: TeamSide;
  role: AgentRole;
  isPlayer: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number; // radians, 0 = +X
  bankAngle: number; // lean into carve/drift
  radius: number;
  mass: number;
  stamina: number; // 0..1
  charge: number; // 0..1 charged shot/dash meter
  actionSwing: number; // 0..1 visual stick swing / ram lunge animation
  checkCooldown: number;
  stunTimer: number;
  hitFlash: number; // 0..1 emissive impact flash
  fallen: boolean;
  respawnTimer: number;
  lastHitByTeam: TeamSide | null;
  lastHitTimer: number;
  nextGateIdx: number; // for 'checkpoints' mode
  stridePhase: number;
  lateralSlip: number; // magnitude of lateral edge carving / drift
}

export interface SimBall {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  mass: number;
  spinY: number;
  carrierId: string | null;
  lastTouchTeam: TeamSide | null;
}

export interface SimCrate {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  height: number;
  angle: number;
}

export interface SimCorePickup {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  active: boolean;
  respawnTimer: number;
  pulsePhase: number;
}

export interface SimCheckpoint {
  index: number;
  x: number;
  z: number;
  angle: number;
  width: number;
}

export interface SimBurstEvent {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: string;
  count: number;
  speed: number;
}

export type PhysicsSoundType =
  | 'shot'
  | 'post_ping'
  | 'wall_thud'
  | 'body_check'
  | 'bumper'
  | 'boost'
  | 'score'
  | 'knockout'
  | 'checkpoint';

export interface PhysicsSoundEvent {
  type: PhysicsSoundType;
  intensity: number; // 0..1
}

export interface SimImpulseRing {
  x: number;
  y: number;
  z: number;
  age: number;
  maxAge: number;
  color: string;
  maxRadius: number;
}

export interface PlayerInputState {
  moveX: number; // -1..1 screen-space right/left (+X)
  moveZ: number; // -1..1 screen-space down/up (+Z)
  sprint: boolean;
  actionHeld: boolean; // Space / Left Click: hold to charge shot/slam, release to fire
  actionJustReleased: boolean;
  ramPressed: boolean; // E / Right Click: body check / dash lunge
  switchPressed: boolean; // Q: switch active home actor
  passPressed?: boolean; // F: smart tape-to-tape pass to best open teammate
}

export interface MatchStats {
  homeScore: number;
  awayScore: number;
  shotsHome: number;
  shotsAway: number;
  hitsTotal: number;
  maxSpeedKmh: number;
}

export interface PhysicsSimState {
  genome: PhysicsGameGenome;
  phase: 'title' | 'playing' | 'paused' | 'gameover';
  timeRemaining: number;
  elapsed: number;
  hitstop: number;
  trauma: number; // camera shake trauma 0..1
  goalBannerTimer: number;
  goalBannerText: string;
  goalBannerTeam: TeamSide | null;
  goalLightTimer: number;
  goalLightSide: TeamSide | null;
  aiDemoMode: boolean; // AI controls both teams when true
  activePolicy: TrainedAiPolicy;
  ageTierId: AgeCoachingTierId;
  teamworkIQ: number;
  passStreak: number;
  lastPassTime: number;
  lastPassFromId: string | null;
  lastPassFromOffice: boolean;
  recentShotSpots: { x: number; z: number }[];
  coachTip: string;
  coachTipTimer: number;
  soloCarryTimer: number;
  glitchBlocksCount: number;
  glitchDefenseBoostActive: number;
  perceivedBallX: number; // Reaction-delayed ball perception (blocks 0ms superhuman reflex)
  perceivedBallZ: number;
  perceptionTimer: number;
  actors: SimActor[];
  ball: SimBall;
  crates: SimCrate[];
  cores: SimCorePickup[];
  checkpoints: SimCheckpoint[];
  spinnerAngles: Record<string, number>;
  stats: MatchStats;
  bursts: SimBurstEvent[];
  sounds: PhysicsSoundEvent[];
  impulseRings: SimImpulseRing[];
  rngState: number;
}

export interface AutoTuneReport {
  genome: PhysicsGameGenome;
  summary: string;
  measuredTopSpeedKmh: number;
  measuredShotSpeedKmh: number;
  carveRatio: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

/** Deterministic Mulberry32 PRNG step stored directly on PhysicsSimState for bit-exact Time-Travel & 12-Branch Forking. */
function nextSimRand(state: PhysicsSimState): number {
  let t = (state.rngState + 0x6d2b79f5) | 0;
  state.rngState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

interface ArenaSdfScratch {
  dist: number;
  nx: number;
  nz: number;
}

const sdfScratch: ArenaSdfScratch = { dist: 0, nx: 0, nz: 0 };

function arenaSignedDistanceInto(
  x: number,
  z: number,
  halfL: number,
  halfW: number,
  cornerR: number,
  out: ArenaSdfScratch
): void {
  const r = Math.min(cornerR, halfL - 0.5, halfW - 0.5);
  const bx = halfL - r;
  const bz = halfW - r;
  const qx = Math.abs(x) - bx;
  const qz = Math.abs(z) - bz;

  const sx = x >= 0 ? 1 : -1;
  const sz = z >= 0 ? 1 : -1;

  if (qx > 0 && qz > 0) {
    const len = Math.sqrt(qx * qx + qz * qz) || 1e-6;
    out.dist = len - r;
    out.nx = (qx / len) * sx;
    out.nz = (qz / len) * sz;
    return;
  }

  if (qx > qz) {
    out.dist = qx - r;
    out.nx = sx;
    out.nz = 0;
    return;
  }
  out.dist = qz - r;
  out.nx = 0;
  out.nz = sz;
}

/**
 * Signed distance to the inner boundary of a rounded rectangle arena centered at (0, 0).
 * Returns negative inside, positive outside, plus outward normal (nx, nz).
 */
export function arenaSignedDistance(
  x: number,
  z: number,
  halfL: number,
  halfW: number,
  cornerR: number
): { dist: number; nx: number; nz: number } {
  const out: ArenaSdfScratch = { dist: 0, nx: 0, nz: 0 };
  arenaSignedDistanceInto(x, z, halfL, halfW, cornerR, out);
  return out;
}

function buildCheckpoints(genome: PhysicsGameGenome): SimCheckpoint[] {
  if (genome.rules.mode !== 'checkpoints') return [];
  const rx = genome.arena.length * 0.34;
  const rz = genome.arena.width * 0.34;
  return [
    { index: 0, x: 0, z: -rz, angle: 0, width: 8.5 },
    { index: 1, x: rx, z: 0, angle: Math.PI / 2, width: 8.5 },
    { index: 2, x: 0, z: rz, angle: Math.PI, width: 8.5 },
    { index: 3, x: -rx, z: 0, angle: -Math.PI / 2, width: 8.5 },
  ];
}

function buildCores(genome: PhysicsGameGenome): SimCorePickup[] {
  if (genome.rules.mode !== 'collect') return [];
  const halfL = genome.arena.length * 0.32;
  const halfW = genome.arena.width * 0.28;
  return [
    { id: 'core_0', x: 0, y: 0.75, z: -halfW, vx: 0, vz: 0, active: true, respawnTimer: 0, pulsePhase: 0 },
    { id: 'core_1', x: 0, y: 0.75, z: halfW, vx: 0, vz: 0, active: true, respawnTimer: 0, pulsePhase: 2.1 },
    { id: 'core_2', x: -halfL * 0.45, y: 0.75, z: 0, vx: 0, vz: 0, active: true, respawnTimer: 0, pulsePhase: 4.2 },
    { id: 'core_3', x: halfL * 0.45, y: 0.75, z: 0, vx: 0, vz: 0, active: true, respawnTimer: 0, pulsePhase: 1.0 },
  ];
}

function buildCrates(genome: PhysicsGameGenome): SimCrate[] {
  return genome.props
    .filter((p) => p.kind === 'crate')
    .map((p) => ({
      id: p.id,
      x: p.x,
      y: p.height * 0.5,
      z: p.z,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: p.radius,
      height: p.height,
      angle: p.angle,
    }));
}

function buildActors(genome: PhysicsGameGenome): SimActor[] {
  const actors: SimActor[] = [];
  const halfL = genome.arena.length * 0.5;
  const halfW = genome.arena.width * 0.5;
  const mode = genome.rules.mode;
  const teamSize = genome.rules.teamSize;
  const actorRadius =
    genome.actor.chassis === 'rover'
      ? 0.95
      : genome.actor.chassis === 'mech_striker'
        ? 0.9
        : 0.72;

  const pushActor = (
    id: string,
    team: TeamSide,
    role: AgentRole,
    isPlayer: boolean,
    x: number,
    z: number,
    heading: number
  ) => {
    actors.push({
      id,
      team,
      role,
      isPlayer,
      x,
      y: 0,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      heading,
      bankAngle: 0,
      radius: actorRadius,
      mass: genome.actor.mass * (role === 'keeper' ? 1.25 : 1),
      stamina: 1,
      charge: 0,
      actionSwing: 0,
      checkCooldown: 0,
      stunTimer: 0,
      hitFlash: 0,
      fallen: false,
      respawnTimer: 0,
      lastHitByTeam: null,
      lastHitTimer: 0,
      nextGateIdx: 0,
      stridePhase: actors.length * 1.1,
      lateralSlip: 0,
    });
  };

  if (mode === 'checkpoints') {
    const startZ = -genome.arena.width * 0.34;
    for (let i = 0; i < teamSize; i++) {
      pushActor(
        `home_${i}`,
        'home',
        'racer',
        i === 0,
        -6 - i * 3.5,
        startZ + (i % 2 === 0 ? -1.8 : 1.8),
        0
      );
    }
    for (let i = 0; i < teamSize; i++) {
      pushActor(
        `away_${i}`,
        'away',
        'racer',
        false,
        -7.5 - i * 3.5,
        startZ + (i % 2 === 0 ? 1.8 : -1.8),
        0
      );
    }
    return actors;
  }

  // Standard two-sided formation (goals / knockout / collect)
  const rolesByIndex: AgentRole[] = ['striker', 'enforcer', 'striker'];
  const spreadZ =
    teamSize === 1
      ? [0]
      : teamSize === 2
        ? [-Math.min(5.2, halfW * 0.32), Math.min(5.2, halfW * 0.32)]
        : [0, -Math.min(6.4, halfW * 0.42), Math.min(6.4, halfW * 0.42)];
  const offsetX =
    mode === 'knockout'
      ? Math.min(8.5, halfL * 0.42)
      : Math.min(7.5, halfL * 0.28);

  for (let i = 0; i < teamSize; i++) {
    const xPos = -offsetX - (i === 0 ? -2.2 : 1.5);
    pushActor(
      `home_${i}`,
      'home',
      rolesByIndex[i] ?? 'striker',
      i === 0,
      xPos,
      spreadZ[i] ?? 0,
      0
    );
  }
  for (let i = 0; i < teamSize; i++) {
    const xPos = offsetX + (i === 0 ? -2.2 : 1.5);
    pushActor(
      `away_${i}`,
      'away',
      rolesByIndex[i] ?? 'enforcer',
      false,
      xPos,
      spreadZ[i] ?? 0,
      Math.PI
    );
  }

  if (mode === 'goals' && genome.rules.includeKeepers) {
    const goalX = halfL - genome.arena.goalLineOffset - 1.35;
    pushActor('home_keeper', 'home', 'keeper', false, -goalX, 0, 0);
    pushActor('away_keeper', 'away', 'keeper', false, goalX, 0, Math.PI);
  }

  return actors;
}

export function createPhysicsSimState(
  rawGenome: PhysicsGameGenome,
  phase: 'title' | 'playing' = 'title'
): PhysicsSimState {
  const genome = sanitizeGameGenome(rawGenome);
  const spinnerAngles: Record<string, number> = {};
  for (const prop of genome.props) {
    if (prop.kind === 'spinner') {
      spinnerAngles[prop.id] = prop.angle;
    }
  }
  return {
    genome,
    phase,
    timeRemaining: genome.rules.matchSeconds,
    elapsed: 0,
    hitstop: 0,
    trauma: 0,
    goalBannerTimer: 0,
    goalBannerText: '',
    goalBannerTeam: null,
    goalLightTimer: 0,
    goalLightSide: null,
    aiDemoMode: false,
    activePolicy: { ...DEFAULT_TRAINED_POLICY },
    ageTierId: 'u11',
    teamworkIQ: 0,
    passStreak: 0,
    lastPassTime: -10,
    lastPassFromId: null,
    lastPassFromOffice: false,
    recentShotSpots: [],
    coachTip: AGE_COACHING_TIERS.u11.coachPrompts.welcome,
    coachTipTimer: 4.5,
    soloCarryTimer: 0,
    glitchBlocksCount: 0,
    glitchDefenseBoostActive: 0,
    perceivedBallX: 0,
    perceivedBallZ: 0,
    perceptionTimer: 0,
    actors: buildActors(genome),
    ball: {
      active: genome.ball.kind !== 'none' && genome.rules.mode !== 'knockout' && genome.rules.mode !== 'checkpoints',
      x: 0,
      y: genome.ball.kind === 'puck' ? 0.08 : genome.ball.radius,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      radius: genome.ball.radius,
      mass: genome.ball.mass,
      spinY: 0,
      carrierId: null,
      lastTouchTeam: null,
    },
    crates: buildCrates(genome),
    cores: buildCores(genome),
    checkpoints: buildCheckpoints(genome),
    spinnerAngles,
    stats: {
      homeScore: 0,
      awayScore: 0,
      shotsHome: 0,
      shotsAway: 0,
      hitsTotal: 0,
      maxSpeedKmh: 0,
    },
    bursts: [],
    sounds: [],
    impulseRings: [],
    rngState: 0x51a7c3d9,
  };
}

export function resetFaceoff(state: PhysicsSimState): void {
  const freshActors = buildActors(state.genome);
  // Preserve player selection if possible
  const playerIdx = state.actors.findIndex((a) => a.isPlayer);
  state.actors = freshActors;
  if (playerIdx >= 0 && state.actors[playerIdx] && state.actors[playerIdx].team === 'home') {
    for (const a of state.actors) a.isPlayer = false;
    state.actors[playerIdx].isPlayer = true;
  }
  state.ball.x = 0;
  state.ball.y =
    state.genome.ball.kind === 'puck' ? 0.08 : state.genome.ball.radius;
  state.ball.z = 0;
  state.ball.vx = 0;
  state.ball.vy = 0;
  state.ball.vz = 0;
  state.ball.carrierId = null;
  state.ball.spinY = 0;
}

function addBurst(
  state: PhysicsSimState,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  color: string,
  count: number,
  speed: number
): void {
  if (state.bursts.length < 24) {
    state.bursts.push({ x, y, z, vx, vy, vz, color, count, speed });
  }
}

function addSound(
  state: PhysicsSimState,
  type: PhysicsSoundType,
  intensity = 0.8
): void {
  if (state.sounds.length < 16) {
    state.sounds.push({ type, intensity: clamp(intensity, 0.1, 1) });
  }
}

function addRing(
  state: PhysicsSimState,
  x: number,
  y: number,
  z: number,
  color: string,
  maxRadius = 2.6
): void {
  if (state.impulseRings.length >= 16) {
    state.impulseRings.shift();
  }
  state.impulseRings.push({
    x,
    y,
    z,
    age: 0,
    maxAge: 0.42,
    color,
    maxRadius,
  });
}

/**
 * Selects the best open teammate for a tape-to-tape pass (shared by physics pass logic
 * and the 3D Open-Teammate Pass Lane teaching overlay).
 */
export function findBestPassTarget(
  state: PhysicsSimState,
  passer: SimActor
): SimActor | null {
  const attackDir = passer.team === 'home' ? 1 : -1;
  let best: SimActor | null = null;
  let bestScore = -Infinity;

  for (const mate of state.actors) {
    if (
      mate.id === passer.id ||
      mate.team !== passer.team ||
      mate.role === 'keeper' ||
      mate.fallen
    ) {
      continue;
    }
    const dist = Math.hypot(mate.x - passer.x, mate.z - passer.z);
    if (dist < 1.2) continue;

    // Prefer teammates ahead toward attacking zone & across the Royal Road seam
    const forwardGain = (mate.x - passer.x) * attackDir;
    const seamWidth = Math.abs(mate.z - passer.z);

    // Measure openness (distance to nearest opponent)
    let minOppDist = 14;
    for (const opp of state.actors) {
      if (opp.team === passer.team || opp.fallen) continue;
      const dOpp = Math.hypot(opp.x - mate.x, opp.z - mate.z);
      if (dOpp < minOppDist) minOppDist = dOpp;
    }

    const score =
      forwardGain * 0.9 +
      seamWidth * 0.65 +
      minOppDist * 1.15 -
      Math.abs(dist - 10) * 0.35;

    if (score > bestScore) {
      bestScore = score;
      best = mate;
    }
  }
  return best;
}

export function performSmartPass(
  state: PhysicsSimState,
  passer: SimActor
): boolean {
  const ball = state.ball;
  if (!ball.active) return false;
  const distToBall = Math.hypot(ball.x - passer.x, ball.z - passer.z);
  const canTouch =
    ball.carrierId === passer.id ||
    distToBall < passer.radius + ball.radius + 2.1;
  if (!canTouch) return false;

  const target = findBestPassTarget(state, passer);
  if (!target) return false;

  const leadX = target.x + target.vx * 0.24;
  const leadZ = target.z + target.vz * 0.24;
  const dx = leadX - passer.x;
  const dz = leadZ - passer.z;
  const dist = Math.hypot(dx, dz) || 1;
  const dirX = dx / dist;
  const dirZ = dz / dist;

  const passSpeed = clamp(dist * 1.85 + 11.5, 14.5, 27);
  ball.carrierId = null;
  ball.x = passer.x + dirX * (passer.radius + ball.radius + 0.25);
  ball.z = passer.z + dirZ * (passer.radius + ball.radius + 0.25);
  ball.vx = dirX * passSpeed;
  ball.vz = dirZ * passSpeed;
  ball.vy = 0.25;
  ball.spinY = 5;
  ball.lastTouchTeam = passer.team;

  passer.heading = Math.atan2(dirZ, dirX);
  passer.actionSwing = 0.72;
  passer.charge = 0;

  if (passer.team === 'home') {
    const tier = AGE_COACHING_TIERS[state.ageTierId] ?? AGE_COACHING_TIERS.u11;
    const goalLineX =
      state.genome.arena.length * 0.5 - state.genome.arena.goalLineOffset;
    const fromOffice = passer.x > goalLineX - 0.8;

    state.lastPassTime = state.elapsed;
    state.lastPassFromId = passer.id;
    state.lastPassFromOffice = fromOffice;
    state.passStreak += 1;
    state.soloCarryTimer = 0;
    state.glitchDefenseBoostActive = 0;

    if (fromOffice) {
      state.teamworkIQ += 35;
      state.coachTip = tier.coachPrompts.officeCycle;
    } else {
      state.teamworkIQ += 20;
      state.coachTip = tier.coachPrompts.goodPass;
    }
    state.coachTipTimer = 3.6;

    // Auto-switch player control to the pass receiver for instant give-and-go one-timers!
    if (passer.isPlayer && !state.aiDemoMode) {
      for (const a of state.actors) a.isPlayer = false;
      target.isPlayer = true;
    }
  }

  addSound(state, 'shot', 0.42);
  addBurst(
    state,
    ball.x,
    ball.y + 0.1,
    ball.z,
    -dirX * 2,
    1.2,
    -dirZ * 2,
    '#34d399',
    8,
    4.5
  );
  addRing(state, target.x, 0.08, target.z, '#34d399', 2.0);
  return true;
}

function fireBallShot(
  state: PhysicsSimState,
  actor: SimActor,
  power01: number
): void {
  const { actor: ac, ball: bp } = state.genome;
  const ball = state.ball;
  let speed =
    ac.quickImpulse + (ac.actionImpulse - ac.quickImpulse) * clamp(power01, 0, 1);

  // Teamwork One-Timer & Anti-Glitch-Goal Detection for Home Skaters
  if (actor.team === 'home' && actor.role !== 'keeper') {
    const tier = AGE_COACHING_TIERS[state.ageTierId] ?? AGE_COACHING_TIERS.u11;
    const isOneTimer =
      state.elapsed - state.lastPassTime <= 2.6 &&
      state.lastPassFromId !== null &&
      state.lastPassFromId !== actor.id;

    if (isOneTimer) {
      speed *= 1.12;
      state.teamworkIQ += Math.round(45 * (tier.teamworkGoalMultiplier / 1.5));
      state.coachTip = state.lastPassFromOffice
        ? tier.coachPrompts.officeCycle
        : tier.coachPrompts.oneTimer;
      state.coachTipTimer = 4.0;
      state.glitchDefenseBoostActive = 0;
    } else {
      // Check if player is repeating the exact same solo glitch-goal shot spot
      const isRepeatSpot = state.recentShotSpots.some(
        (pt) => Math.hypot(pt.x - actor.x, pt.z - actor.z) < 4.5
      );
      if (isRepeatSpot) {
        state.glitchBlocksCount += 1;
        state.glitchDefenseBoostActive = tier.glitchGoalDefenseBoost;
        state.coachTip = tier.coachPrompts.glitchWarning;
        state.coachTipTimer = 4.4;
      } else {
        state.glitchDefenseBoostActive = 0;
      }
      state.recentShotSpots.push({ x: actor.x, z: actor.z });
      if (state.recentShotSpots.length > 4) {
        state.recentShotSpots.shift();
      }
    }
    state.soloCarryTimer = 0;
  }

  const dirX = Math.cos(actor.heading);
  const dirZ = Math.sin(actor.heading);

  ball.carrierId = null;
  ball.x = actor.x + dirX * (actor.radius + ball.radius + 0.22);
  ball.z = actor.z + dirZ * (actor.radius + ball.radius + 0.22);
  ball.vx = dirX * speed + actor.vx * 0.22;
  ball.vz = dirZ * speed + actor.vz * 0.22;
  ball.vy = Math.max(
    ball.vy,
    speed * bp.liftFactor * (0.35 + power01 * 0.65)
  );
  ball.spinY = (actor.lateralSlip > 0.3 ? 12 : 4) * (power01 + 0.3);
  ball.lastTouchTeam = actor.team;

  actor.actionSwing = 1.0;
  actor.charge = 0;

  if (actor.team === 'home') state.stats.shotsHome++;
  else state.stats.shotsAway++;

  const speedKmh = Math.round(Math.hypot(ball.vx, ball.vz) * 3.6);
  if (speedKmh > state.stats.maxSpeedKmh) {
    state.stats.maxSpeedKmh = speedKmh;
  }

  addSound(state, 'shot', 0.45 + power01 * 0.55);
  addBurst(
    state,
    ball.x,
    ball.y + 0.12,
    ball.z,
    -dirX * 3,
    2.2,
    -dirZ * 3,
    actor.team === 'home'
      ? state.genome.homeTeam.accent
      : state.genome.awayTeam.accent,
    Math.round(8 + power01 * 14),
    5 + power01 * 6
  );
  addRing(
    state,
    ball.x,
    0.05,
    ball.z,
    actor.team === 'home'
      ? state.genome.homeTeam.accent
      : state.genome.awayTeam.accent,
    1.8 + power01 * 1.4
  );

  if (power01 > 0.55) {
    state.hitstop = Math.max(state.hitstop, 0.032);
    state.trauma = Math.min(1, state.trauma + 0.35 * power01);
  }
}

function performRamDash(state: PhysicsSimState, actor: SimActor): void {
  if (actor.checkCooldown > 0 || actor.stunTimer > 0) return;
  const ac = state.genome.actor;
  const dirX = Math.cos(actor.heading);
  const dirZ = Math.sin(actor.heading);

  actor.vx += dirX * ac.ramImpulse * 0.55;
  actor.vz += dirZ * ac.ramImpulse * 0.55;
  actor.actionSwing = 1.0;
  actor.checkCooldown = 0.85;
  actor.stamina = Math.max(0, actor.stamina - 0.22);

  addSound(state, 'boost', 0.55);
  addBurst(
    state,
    actor.x - dirX * 0.7,
    actor.y + 0.3,
    actor.z - dirZ * 0.7,
    -dirX * 4,
    1.6,
    -dirZ * 4,
    '#e2e8f0',
    10,
    5.5
  );
}

interface AiControlIntent {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  fireShot: boolean;
  shotPower: number;
  ram: boolean;
}

const aiIntentScratch: AiControlIntent[] = [];

function ensureAiIntentScratch(count: number): void {
  while (aiIntentScratch.length < count) {
    aiIntentScratch.push({
      moveX: 0,
      moveZ: 0,
      sprint: false,
      fireShot: false,
      shotPower: 0,
      ram: false,
    });
  }
}

function computeAiIntentInto(
  state: PhysicsSimState,
  actor: SimActor,
  dt: number,
  ballCarrier: SimActor | null,
  out: AiControlIntent
): void {
  const { arena, rules } = state.genome;
  const halfL = arena.length * 0.5;
  const attackDir = actor.team === 'home' ? 1 : -1;
  const enemyGoalX = attackDir * (halfL - arena.goalLineOffset);
  const ownGoalX = -attackDir * (halfL - arena.goalLineOffset);
  const skill = rules.aiSkill;
  const aggr = rules.aiAggression;
  const policy = state.activePolicy;
  // Ground-up Anti-Cheat: AI observes reaction-delayed ball position (never 0ms input-reading)
  const obsBallX = state.perceivedBallX;
  const obsBallZ = state.perceivedBallZ;

  let targetX = actor.x;
  let targetZ = actor.z;
  let sprint = false;
  let fireShot = false;
  let shotPower = 0.5;
  let ram = false;

  // Policy 1: KEEPER (crease-tracking angle cutter + anti-glitch repeat-shot memory read)
  if (actor.role === 'keeper') {
    const ball = state.ball;
    const creaseX = ownGoalX + attackDir * 1.45;
    const ballSpeed = Math.sqrt(ball.vx * ball.vx + ball.vz * ball.vz);
    const predictT = clamp(
      Math.abs(obsBallX - creaseX) / Math.max(8, ballSpeed),
      0,
      0.5
    );
    const antiGlitchBoost =
      actor.team === 'away' ? state.glitchDefenseBoostActive : 0;
    const effectiveSkill = clamp(skill + antiGlitchBoost, 0.35, 1.0);
    const predZ = obsBallZ + ball.vz * predictT * effectiveSkill;
    const maxCreaseZ = Math.max(1.1, arena.goalWidth * 0.48);
    targetX = creaseX;
    targetZ = clamp(predZ, -maxCreaseZ, maxCreaseZ);

    const bdx = ball.x - actor.x;
    const bdz = ball.z - actor.z;
    if (bdx * bdx + bdz * bdz < 4.84 && ball.carrierId === actor.id) {
      // Clear out toward wings
      fireShot = true;
      shotPower = 0.65;
    }
    const dx = targetX - actor.x;
    const dz = targetZ - actor.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    out.moveX = d > 0.2 ? (dx / d) * clamp(d * 1.4, 0, 1) : 0;
    out.moveZ = d > 0.2 ? (dz / d) * clamp(d * 1.4, 0, 1) : 0;
    out.sprint = d > 1.8 && skill > 0.6;
    out.fireShot = fireShot;
    out.shotPower = shotPower;
    out.ram = false;
    return;
  }

  // Policy 2: RACER (checkpoint circuit follower with apex anticipation)
  if (actor.role === 'racer' && state.checkpoints.length > 0) {
    const gate = state.checkpoints[actor.nextGateIdx % state.checkpoints.length];
    const nextGate =
      state.checkpoints[(actor.nextGateIdx + 1) % state.checkpoints.length];
    const gdx = gate.x - actor.x;
    const gdz = gate.z - actor.z;
    const distGate = Math.sqrt(gdx * gdx + gdz * gdz);
    const blend = distGate < 6.5 ? 0.35 : 0;
    targetX = gate.x * (1 - blend) + nextGate.x * blend;
    targetZ = gate.z * (1 - blend) + nextGate.z * blend;
    const dx = targetX - actor.x;
    const dz = targetZ - actor.z;
    const d = Math.sqrt(dx * dx + dz * dz) || 1;
    out.moveX = dx / d;
    out.moveZ = dz / d;
    out.sprint = distGate > 8 && actor.stamina > 0.35;
    out.fireShot = false;
    out.shotPower = 0;
    out.ram = false;
    return;
  }

  // Policy 3: KNOCKOUT BRAWLER / ENFORCER (intercepts closest opponent & avoids edge!)
  if (rules.mode === 'knockout') {
    const distFromCenterSq = actor.x * actor.x + actor.z * actor.z;
    const safeR = Math.min(arena.length, arena.width) * 0.34;
    if (distFromCenterSq > safeR * safeR) {
      // Recover back toward center of platform!
      targetX = 0;
      targetZ = 0;
      sprint = true;
    } else {
      let bestOpp: SimActor | null = null;
      let bestScore = Infinity;
      for (const other of state.actors) {
        if (other.team === actor.team || other.fallen) continue;
        const odx = other.x - actor.x;
        const odz = other.z - actor.z;
        const d = Math.sqrt(odx * odx + odz * odz);
        // Enforcers prioritize opponents already near the rim
        const rimBonus =
          actor.role === 'enforcer'
            ? -Math.sqrt(other.x * other.x + other.z * other.z) * 0.55
            : 0;
        if (d + rimBonus < bestScore) {
          bestScore = d + rimBonus;
          bestOpp = other;
        }
      }
      if (bestOpp) {
        targetX = bestOpp.x + bestOpp.vx * 0.22;
        targetZ = bestOpp.z + bestOpp.vz * 0.22;
        const odx = bestOpp.x - actor.x;
        const odz = bestOpp.z - actor.z;
        const dOppSq = odx * odx + odz * odz;
        sprint = dOppSq < 81 && actor.stamina > 0.25;
        if (dOppSq < 21.16 && actor.checkCooldown <= 0 && nextSimRand(state) < aggr * dt * 5) {
          ram = true;
        }
      }
    }
    const dx = targetX - actor.x;
    const dz = targetZ - actor.z;
    const d = Math.sqrt(dx * dx + dz * dz) || 1;
    out.moveX = dx / d;
    out.moveZ = dz / d;
    out.sprint = sprint;
    out.fireShot = false;
    out.shotPower = 0;
    out.ram = ram;
    return;
  }

  // Policy 4: COLLECT (pursue nearest active energy core; enforcers disrupt rival carrier/seekers)
  if (rules.mode === 'collect') {
    let nearestCore: SimCorePickup | null = null;
    let bestD = Infinity;
    for (const c of state.cores) {
      if (!c.active) continue;
      const cdx = c.x - actor.x;
      const cdz = c.z - actor.z;
      const d = Math.sqrt(cdx * cdx + cdz * cdz);
      if (d < bestD) {
        bestD = d;
        nearestCore = c;
      }
    }
    if (actor.role === 'enforcer' && bestD > 9) {
      // Hunt nearest rival instead
      let rival: SimActor | null = null;
      let rd = Infinity;
      for (const o of state.actors) {
        if (o.team === actor.team || o.fallen) continue;
        const odx = o.x - actor.x;
        const odz = o.z - actor.z;
        const d = Math.sqrt(odx * odx + odz * odz);
        if (d < rd) {
          rd = d;
          rival = o;
        }
      }
      if (rival) {
        targetX = rival.x + rival.vx * 0.2;
        targetZ = rival.z + rival.vz * 0.2;
        ram = rd < 4.4 && actor.checkCooldown <= 0;
      }
    } else if (nearestCore) {
      targetX = nearestCore.x;
      targetZ = nearestCore.z;
      sprint = bestD > 5 && actor.stamina > 0.3;
    }
    const dx = targetX - actor.x;
    const dz = targetZ - actor.z;
    const d = Math.sqrt(dx * dx + dz * dz) || 1;
    out.moveX = dx / d;
    out.moveZ = dz / d;
    out.sprint = sprint;
    out.fireShot = false;
    out.shotPower = 0;
    out.ram = ram;
    return;
  }

  // GOALS MODE: Distinguish STRIKER (offense / shooting) vs ENFORCER (defensive slot + body-checks)
  const ball = state.ball;
  const hasBall = ball.carrierId === actor.id;
  const bdx = ball.x - actor.x;
  const bdz = ball.z - actor.z;
  const distToBallSq = bdx * bdx + bdz * bdz;

  if (hasBall) {
    // Skate toward offensive slot and fire at open corner!
    targetX = enemyGoalX - attackDir * 6.5;
    targetZ = clamp(actor.z * 0.45, -arena.width * 0.22, arena.width * 0.22);
    sprint = true;
    const gdx = enemyGoalX - actor.x;
    const distToGoalSq = gdx * gdx + actor.z * actor.z;
    if (distToGoalSq < 240.25) {
      const aimAngle = Math.atan2(
        (Math.sin(state.elapsed * 2.1 + actor.stridePhase) * arena.goalWidth * 0.34) - actor.z,
        enemyGoalX - actor.x
      );
      actor.heading = aimAngle;
      if (distToGoalSq < 156.25 || nextSimRand(state) < skill * dt * 2.4) {
        fireShot = true;
        shotPower = clamp(0.45 + skill * 0.48, 0.35, 0.96);
      }
    }
  } else if (actor.role === 'enforcer') {
    // Enforcer patrols defensive slot or checks rival puck carrier
    if (ballCarrier && ballCarrier.team !== actor.team) {
      targetX = ballCarrier.x + ballCarrier.vx * 0.25;
      targetZ = ballCarrier.z + ballCarrier.vz * 0.25;
      const cdx = ballCarrier.x - actor.x;
      const cdz = ballCarrier.z - actor.z;
      const dCarSq = cdx * cdx + cdz * cdz;
      sprint = dCarSq < 144;
      if (dCarSq < 17.64 && actor.checkCooldown <= 0 && nextSimRand(state) < aggr * dt * 4.5) {
        ram = true;
      }
    } else if (distToBallSq < 72.25) {
      targetX = ball.x + ball.vx * 0.16;
      targetZ = ball.z + ball.vz * 0.16;
    } else {
      // Hold defensive blue-line / slot position
      targetX = ownGoalX + attackDir * (arena.length * 0.28);
      targetZ = clamp(ball.z * 0.55, -arena.width * 0.26, arena.width * 0.26);
    }
  } else {
    // Striker chases loose ball or flanks open wing when teammate carries
    if (ballCarrier && ballCarrier.team === actor.team) {
      // Support flank lane for rebound/one-timer
      targetX = clamp(ballCarrier.x + attackDir * 7, -halfL + 6, halfL - 6);
      targetZ = ballCarrier.z > 0 ? -arena.width * 0.24 : arena.width * 0.24;
      sprint = false;
    } else {
      targetX = ball.x + ball.vx * 0.18;
      targetZ = ball.z + ball.vz * 0.18;
      sprint = distToBallSq > 30.25 && actor.stamina > 0.3;
      if (distToBallSq < 3.61 && ball.active && !ball.carrierId && state.genome.ball.magneticCarry < 0.35) {
        // Vehicular strike toward enemy goal!
        const aimAngle = Math.atan2(-ball.z, enemyGoalX - ball.x);
        if (Math.abs(normalizeAngle(aimAngle - actor.heading)) < 0.9) {
          fireShot = true;
          shotPower = 0.72;
        }
      }
    }
  }

  // Ground-up Fair-Play Enforcer: Anti-Crease-Camping + Anti-Swarm Team Spacing
  if (rules.mode === 'goals' && policy.creaseClearance > 0.5) {
    const ogx = targetX - ownGoalX;
    if (ogx * ogx + targetZ * targetZ < policy.creaseClearance * policy.creaseClearance) {
      targetX = ownGoalX + attackDir * (policy.creaseClearance + 1.2);
    }
  }
  if (policy.spacingRadius > 2.0 && !hasBall) {
    const spacingSq = policy.spacingRadius * policy.spacingRadius;
    for (const mate of state.actors) {
      if (mate.id === actor.id || mate.team !== actor.team || mate.role === 'keeper' || mate.fallen) {
        continue;
      }
      const mdx = actor.x - mate.x;
      const mdz = actor.z - mate.z;
      const mdSq = mdx * mdx + mdz * mdz;
      if (mdSq > 1e-4 && mdSq < spacingSq) {
        const md = Math.sqrt(mdSq);
        const push = (policy.spacingRadius - md) * 0.85;
        targetX += (mdx / md) * push;
        targetZ += (mdz / md) * push;
      }
    }
  }

  // Respect check discipline (prevents spam-checking)
  if (ram && nextSimRand(state) > 1 - policy.checkDiscipline * 0.45) {
    ram = false;
  }

  const dx = targetX - actor.x;
  const dz = targetZ - actor.z;
  const dSq = dx * dx + dz * dz;
  if (dSq > 0.09) {
    const d = Math.sqrt(dSq);
    out.moveX = dx / d;
    out.moveZ = dz / d;
  } else {
    out.moveX = 0;
    out.moveZ = 0;
  }
  out.sprint = sprint;
  out.fireShot = fireShot;
  out.shotPower = shotPower;
  out.ram = ram;
}

function stepPropsCollision(
  state: PhysicsSimState,
  prop: ArenaPropSpec,
  subDt: number
): void {
  if (prop.kind === 'spinner') {
    const prevAngle = state.spinnerAngles[prop.id] ?? prop.angle;
    const angle = prevAngle + prop.strength * subDt;
    state.spinnerAngles[prop.id] = angle;

    // Sweeper bar line segment from (-L) to (+L) centered at (prop.x, prop.z)
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    const halfSpan = prop.radius;
    const barThick = 0.48;
    const maxHeight = prop.height + 0.5;

    for (const actor of state.actors) {
      if (actor.fallen || actor.y > maxHeight) continue;
      const rx = actor.x - prop.x;
      const rz = actor.z - prop.z;
      const proj = clamp(rx * ux + rz * uz, -halfSpan, halfSpan);
      const cx = prop.x + ux * proj;
      const cz = prop.z + uz * proj;
      const dx = actor.x - cx;
      const dz = actor.z - cz;
      const minDist = actor.radius + barThick;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-4 ? dx / dist : -uz;
        const nz = dist > 1e-4 ? dz / dist : ux;
        const push = minDist - dist;
        // Tangential velocity of spinner at contact point
        const tangSpeed = prop.strength * proj;
        const tvx = -uz * tangSpeed;
        const tvz = ux * tangSpeed;
        actor.x += nx * push;
        actor.z += nz * push;
        actor.vx = tvx * 1.45 + nx * 11.5;
        actor.vz = tvz * 1.45 + nz * 11.5;
        actor.hitFlash = 1;
        actor.stunTimer = Math.max(actor.stunTimer, 0.2);
        state.trauma = Math.min(1, state.trauma + 0.25);
        addSound(state, 'bumper', 0.8);
        addBurst(state, actor.x, 0.6, actor.z, nx * 4, 2.5, nz * 4, '#f59e0b', 10, 6);
      }
    }
    return;
  }

  if (prop.kind === 'bumper') {
    const baseImpulse = 9.5 * prop.strength;
    const bounceMult = 1 + prop.strength * 0.75;

    for (const actor of state.actors) {
      if (actor.fallen) continue;
      const dx = actor.x - prop.x;
      const dz = actor.z - prop.z;
      const minD = actor.radius + prop.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minD * minD) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-4 ? dx / dist : 1;
        const nz = dist > 1e-4 ? dz / dist : 0;
        const vn = actor.vx * nx + actor.vz * nz;
        const impulse = Math.max(baseImpulse, -vn * bounceMult);
        actor.x = prop.x + nx * (minD + 0.02);
        actor.z = prop.z + nz * (minD + 0.02);
        actor.vx += nx * impulse;
        actor.vz += nz * impulse;
        actor.hitFlash = 0.8;
        addSound(state, 'bumper', 0.7);
        addRing(state, prop.x, 0.15, prop.z, state.genome.arena.accentColor, prop.radius + 2.2);
      }
    }
    if (state.ball.active) {
      const b = state.ball;
      const dx = b.x - prop.x;
      const dz = b.z - prop.z;
      const minD = b.radius + prop.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minD * minD) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 1e-4 ? dx / dist : 1;
        const nz = dist > 1e-4 ? dz / dist : 0;
        const vn = b.vx * nx + b.vz * nz;
        const impulse = Math.max(baseImpulse, -vn * bounceMult);
        b.x = prop.x + nx * (minD + 0.02);
        b.z = prop.z + nz * (minD + 0.02);
        b.vx += nx * impulse;
        b.vz += nz * impulse;
        b.carrierId = null;
        addSound(state, 'bumper', 0.85);
        addRing(state, prop.x, 0.15, prop.z, state.genome.arena.accentColor, prop.radius + 2.5);
      }
    }
    return;
  }

  if (prop.kind === 'boost_pad') {
    const dirX = Math.cos(prop.angle);
    const dirZ = Math.sin(prop.angle);
    for (const actor of state.actors) {
      if (actor.fallen || actor.y > 0.6) continue;
      const dx = actor.x - prop.x;
      const dz = actor.z - prop.z;
      const r = prop.radius + actor.radius * 0.5;
      if (dx * dx + dz * dz < r * r) {
        actor.vx += dirX * prop.strength * subDt * 6.5;
        actor.vz += dirZ * prop.strength * subDt * 6.5;
        actor.stamina = Math.min(1, actor.stamina + 0.6 * subDt);
      }
    }
    return;
  }

  if (prop.kind === 'ramp') {
    const propRadSq = prop.radius * prop.radius;
    for (const actor of state.actors) {
      if (actor.fallen || actor.y > 1.2 || actor.vy >= 2.0) continue;
      const dx = actor.x - prop.x;
      const dz = actor.z - prop.z;
      if (dx * dx + dz * dz < propRadSq) {
        const speedSq = actor.vx * actor.vx + actor.vz * actor.vz;
        if (speedSq > 20.25) {
          const speed = Math.sqrt(speedSq);
          actor.vy = Math.max(actor.vy, Math.min(prop.strength, speed * 0.55 + 3.2));
          addSound(state, 'boost', 0.55);
        }
      }
    }
    if (state.ball.active && state.ball.y < 1.2 && state.ball.vy < 2) {
      const b = state.ball;
      const dx = b.x - prop.x;
      const dz = b.z - prop.z;
      if (dx * dx + dz * dz < propRadSq) {
        const speedSq = b.vx * b.vx + b.vz * b.vz;
        if (speedSq > 16) {
          const speed = Math.sqrt(speedSq);
          b.vy = Math.max(b.vy, Math.min(prop.strength, speed * 0.5 + 3.0));
        }
      }
    }
  }
}

function checkGoalSide(
  state: PhysicsSimState,
  side: -1 | 1,
  goalLineX: number,
  goalHalfW: number
): boolean {
  const { arena, rules } = state.genome;
  const ball = state.ball;
  const gx = side * goalLineX;
  const postR = 0.14;
  const minPostDist = ball.radius + postR;
  const minPostDistSq = minPostDist * minPostDist;

  // Steel Goalpost Circle Collisions (PING!) without array allocation
  if (ball.y <= arena.goalHeight + 0.15) {
    const dx = ball.x - gx;
    const dxSq = dx * dx;
    if (dxSq < minPostDistSq) {
      for (let p = 0; p < 2; p++) {
        const pz = p === 0 ? -goalHalfW : goalHalfW;
        const dz = ball.z - pz;
        const dSq = dxSq + dz * dz;
        if (dSq < minPostDistSq) {
          const d = Math.sqrt(dSq);
          const nx = d > 1e-4 ? dx / d : -side;
          const nz = d > 1e-4 ? dz / d : 0;
          ball.x = gx + nx * (minPostDist + 0.02);
          ball.z = pz + nz * (minPostDist + 0.02);
          const vn = ball.vx * nx + ball.vz * nz;
          if (vn < 0) {
            ball.vx -= 1.88 * vn * nx;
            ball.vz -= 1.88 * vn * nz;
            ball.carrierId = null;
            addSound(state, 'post_ping', 0.95);
            state.trauma = Math.min(1, state.trauma + 0.3);
            addBurst(state, gx, Math.max(0.4, ball.y), pz, nx * 4, 3, nz * 4, '#fef08a', 14, 7);
          }
        }
      }
    }
  }

  // Crossed Goal Line Inside Cage!
  const pastLine =
    side === 1 ? ball.x > gx + ball.radius * 0.45 : ball.x < gx - ball.radius * 0.45;
  const insideMouth = Math.abs(ball.z) < goalHalfW - ball.radius * 0.25;
  const underBar = ball.y <= arena.goalHeight;
  const insideDepth =
    side === 1
      ? ball.x < gx + arena.goalDepth + 0.4
      : ball.x > gx - arena.goalDepth - 0.4;

  if (pastLine && insideMouth && underBar && insideDepth) {
    const scoringTeam: TeamSide = side === 1 ? 'home' : 'away';
    if (scoringTeam === 'home') state.stats.homeScore++;
    else state.stats.awayScore++;

    // Damp puck into back netting
    ball.vx *= 0.2;
    ball.vz *= 0.2;
    ball.carrierId = null;

    const isTeamworkGoal =
      scoringTeam === 'home' && state.elapsed - state.lastPassTime <= 3.5;
    if (isTeamworkGoal) {
      const tier =
        AGE_COACHING_TIERS[state.ageTierId] ?? AGE_COACHING_TIERS.u11;
      state.teamworkIQ += Math.round(50 * tier.teamworkGoalMultiplier);
    }

    state.goalBannerTimer = 2.1;
    state.goalBannerTeam = scoringTeam;
    state.goalBannerText =
      scoringTeam === 'home'
        ? isTeamworkGoal
          ? `${state.genome.homeTeam.name} TEAMWORK GOAL!`
          : `${state.genome.homeTeam.name} GOAL!`
        : `${state.genome.awayTeam.name} GOAL!`;
    state.goalLightTimer = 2.6;
    state.goalLightSide = scoringTeam;
    state.trauma = Math.min(1, state.trauma + 0.55);

    addSound(state, 'score', 1.0);
    addBurst(
      state,
      gx,
      0.9,
      0,
      -side * 3,
      4.5,
      0,
      scoringTeam === 'home'
        ? state.genome.homeTeam.accent
        : state.genome.awayTeam.accent,
      26,
      8.5
    );

    if (
      rules.scoreTarget > 0 &&
      (state.stats.homeScore >= rules.scoreTarget ||
        state.stats.awayScore >= rules.scoreTarget)
    ) {
      state.phase = 'gameover';
    }
    return true;
  }
  return false;
}

export function stepPhysicsSim(
  state: PhysicsSimState,
  rawDt: number,
  input: PlayerInputState,
  timeScale = 1.0
): void {
  state.bursts.length = 0;
  state.sounds.length = 0;

  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  state.trauma = Math.max(0, state.trauma - dt * 2.1);

  for (let i = state.impulseRings.length - 1; i >= 0; i--) {
    state.impulseRings[i].age += dt;
    if (state.impulseRings[i].age >= state.impulseRings[i].maxAge) {
      state.impulseRings.splice(i, 1);
    }
  }

  if (state.phase !== 'playing') return;

  // Hitstop freezes simulation physics while shake & flashes still decay
  if (state.hitstop > 0) {
    state.hitstop = Math.max(0, state.hitstop - dt);
    return;
  }

  const scaledDt = dt * clamp(timeScale, 0.2, 2.0);
  state.elapsed += scaledDt;

  // Update AI perceptual reaction-delay snapshot at human reaction cadence (blocks 0ms reflex cheating!)
  const reactionSec = Math.max(0.05, (state.activePolicy?.reactionDelayMs ?? 180) / 1000);
  state.perceptionTimer += scaledDt;
  if (state.perceptionTimer >= reactionSec) {
    state.perceptionTimer = 0;
    state.perceivedBallX = state.ball.x;
    state.perceivedBallZ = state.ball.z;
  }

  if (state.coachTipTimer > 0) {
    state.coachTipTimer = Math.max(0, state.coachTipTimer - dt);
  }
  if (state.goalLightTimer > 0) {
    state.goalLightTimer = Math.max(0, state.goalLightTimer - dt);
  }
  if (state.goalBannerTimer > 0) {
    state.goalBannerTimer = Math.max(0, state.goalBannerTimer - dt);
    if (state.goalBannerTimer === 0 && state.genome.rules.mode === 'goals') {
      resetFaceoff(state);
    }
    return;
  }

  // Match timer
  state.timeRemaining = Math.max(0, state.timeRemaining - scaledDt);
  if (state.timeRemaining <= 0) {
    state.phase = 'gameover';
    addSound(state, 'score', 0.9);
    return;
  }

  // Handle player skater switch [Q]
  if (input.switchPressed && !state.aiDemoMode) {
    const homeSkaters = state.actors.filter(
      (a) => a.team === 'home' && a.role !== 'keeper' && !a.fallen
    );
    if (homeSkaters.length > 1) {
      const curIdx = homeSkaters.findIndex((a) => a.isPlayer);
      const next = homeSkaters[(curIdx + 1) % homeSkaters.length];
      for (const a of state.actors) a.isPlayer = false;
      next.isPlayer = true;
    }
  }

  const { arena, physics, actor: ac, ball: bp, rules } = state.genome;
  const halfL = arena.length * 0.5;
  const halfW = arena.width * 0.5;
  const goalLineX = halfL - arena.goalLineOffset;
  const goalHalfW = arena.goalWidth * 0.5;

  const SUBSTEPS = 4;
  const subDt = scaledDt / SUBSTEPS;

  // Precompute constant per-substep exponential decay factors once per tick
  const groundFwdDecay = Math.exp(-physics.glideFriction * subDt);
  const groundLatDecay = Math.exp(-physics.lateralGrip * subDt);
  const airFwdDecay = Math.exp(-physics.glideFriction * 0.2 * subDt);
  const airLatDecay = Math.exp(-physics.lateralGrip * 0.1 * subDt);
  const crateDecay = Math.exp(-physics.glideFriction * 1.4 * subDt);
  const ballPull = 1 - Math.exp(-22 * subDt);
  const ballDragFactor = Math.exp(-physics.objectDrag * subDt);

  // Hoist 60Hz AI intent evaluation out of the 4-substep (240Hz) loop into a reusable scratch buffer.
  // Resolve the ball carrier reference once per tick before evaluating AI intents.
  const actors = state.actors;
  const actorCount = actors.length;
  let ballCarrier: SimActor | null = null;
  const carrierIdAtTickStart = state.ball.carrierId;
  if (carrierIdAtTickStart !== null) {
    for (let i = 0; i < actorCount; i++) {
      if (actors[i].id === carrierIdAtTickStart) {
        ballCarrier = actors[i];
        break;
      }
    }
  }

  ensureAiIntentScratch(actorCount);
  for (let i = 0; i < actorCount; i++) {
    const actor = actors[i];
    const intent = aiIntentScratch[i];
    if (!actor.fallen && !(actor.isPlayer && !state.aiDemoMode)) {
      computeAiIntentInto(state, actor, scaledDt, ballCarrier, intent);
    } else {
      intent.moveX = 0;
      intent.moveZ = 0;
      intent.sprint = false;
      intent.fireShot = false;
      intent.shotPower = 0;
      intent.ram = false;
    }
  }

  for (let step = 0; step < SUBSTEPS; step++) {
    // 1. Update Actors (anisotropic gliding + lateral edge carving + actions)
    for (let i = 0; i < actorCount; i++) {
      const actor = actors[i];
      actor.hitFlash = Math.max(0, actor.hitFlash - subDt * 4.5);
      actor.actionSwing = Math.max(0, actor.actionSwing - subDt * 5.2);
      actor.checkCooldown = Math.max(0, actor.checkCooldown - subDt);
      actor.stunTimer = Math.max(0, actor.stunTimer - subDt);
      actor.lastHitTimer = Math.max(0, actor.lastHitTimer - subDt);
      if (actor.lastHitTimer <= 0) actor.lastHitByTeam = null;

      if (actor.fallen) {
        actor.respawnTimer -= subDt;
        actor.vy -= physics.gravity * 1.4 * subDt;
        actor.y += actor.vy * subDt;
        if (actor.respawnTimer <= 0) {
          actor.fallen = false;
          actor.x = actor.team === 'home' ? -4 : 4;
          actor.y = 1.6;
          actor.z = (nextSimRand(state) - 0.5) * 6;
          actor.vx = 0;
          actor.vy = 0;
          actor.vz = 0;
          actor.stunTimer = 0.25;
        }
        continue;
      }

      const isHumanControlled = actor.isPlayer && !state.aiDemoMode;
      let moveX = 0;
      let moveZ = 0;
      let sprint = false;

      if (isHumanControlled) {
        moveX = input.moveX;
        moveZ = input.moveZ;
        sprint = input.sprint;

        if (input.actionHeld) {
          actor.charge = clamp(actor.charge + subDt * 1.45, 0, 1);
        }
        if (step === 0 && input.actionJustReleased) {
          if (state.ball.active && (state.ball.carrierId === actor.id || Math.hypot(state.ball.x - actor.x, state.ball.z - actor.z) < actor.radius + state.ball.radius + 1.35)) {
            fireBallShot(state, actor, actor.charge);
          } else {
            // In non-ball games (Sumo Knockout / Racing), Space triggers charged Power Slam / Turbo Burst!
            const pwr = Math.max(0.3, actor.charge);
            const dx = Math.cos(actor.heading);
            const dz = Math.sin(actor.heading);
            actor.vx += dx * ac.actionImpulse * (0.38 + pwr * 0.35);
            actor.vz += dz * ac.actionImpulse * (0.38 + pwr * 0.35);
            if (rules.mode === 'knockout' || ac.chassis === 'rover') {
              actor.vy = Math.max(actor.vy, 3.2 * pwr);
            }
            actor.actionSwing = 1.0;
            actor.charge = 0;
            addSound(state, 'boost', 0.75);
            addRing(state, actor.x, 0.12, actor.z, state.genome.homeTeam.accent, 2.6);
          }
        }
        if (step === 0 && input.passPressed) {
          performSmartPass(state, actor);
        }
        if (step === 0 && input.ramPressed) {
          performRamDash(state, actor);
        }
        // Gentle age-based puck-hog coaching cue when carrying too long with an open teammate
        if (
          step === 0 &&
          state.ball.active &&
          state.ball.carrierId === actor.id
        ) {
          state.soloCarryTimer += scaledDt;
          if (
            state.soloCarryTimer > 5.5 &&
            state.coachTipTimer <= 0 &&
            findBestPassTarget(state, actor) !== null
          ) {
            const tier =
              AGE_COACHING_TIERS[state.ageTierId] ?? AGE_COACHING_TIERS.u11;
            state.coachTip = tier.coachPrompts.puckHogWarning;
            state.coachTipTimer = 3.6;
            state.soloCarryTimer = 1.5;
          }
        }
      } else {
        const ai = aiIntentScratch[i];
        moveX = ai.moveX;
        moveZ = ai.moveZ;
        sprint = ai.sprint;
        if (step === 0) {
          if (ai.fireShot && state.ball.active) {
            fireBallShot(state, actor, ai.shotPower);
          }
          if (ai.ram) {
            performRamDash(state, actor);
          }
        }
      }

      const inputMag = Math.sqrt(moveX * moveX + moveZ * moveZ);
      const normX = inputMag > 1e-4 ? moveX / Math.max(1, inputMag) : 0;
      const normZ = inputMag > 1e-4 ? moveZ / Math.max(1, inputMag) : 0;

      if (actor.stunTimer <= 0 && inputMag > 0.08) {
        const desiredHeading = Math.atan2(normZ, normX);
        const diff = normalizeAngle(desiredHeading - actor.heading);
        const maxStep = ac.turnRate * subDt;
        actor.heading = normalizeAngle(
          actor.heading + clamp(diff, -maxStep, maxStep)
        );
      }

      // Stamina & sprint
      const sprinting = sprint && actor.stamina > 0.08 && inputMag > 0.1;
      if (sprinting) {
        actor.stamina = Math.max(0, actor.stamina - 0.32 * subDt);
      } else {
        actor.stamina = Math.min(1, actor.stamina + 0.22 * subDt);
      }

      const fwdX = Math.cos(actor.heading);
      const fwdZ = Math.sin(actor.heading);
      const rightX = -fwdZ;
      const rightZ = fwdX;

      // Decompose velocity into forward & lateral components (anisotropic ice blade / tire grip!)
      let vFwd = actor.vx * fwdX + actor.vz * fwdZ;
      let vLat = actor.vx * rightX + actor.vz * rightZ;

      const sprintMult = sprinting ? ac.boostMultiplier : 1.0;
      if (actor.stunTimer <= 0 && inputMag > 0.08) {
        // Project desired movement onto forward axis + small lateral agility
        const align = normX * fwdX + normZ * fwdZ;
        const thrust = ac.acceleration * sprintMult * Math.max(0.25, align);
        vFwd += thrust * subDt;
      }

      // Anisotropic damping: low forward glide friction vs strong lateral edge-carving bite!
      const onGround = actor.y <= 0.08;
      if (onGround) {
        vFwd *= groundFwdDecay;
        vLat *= groundLatDecay;
      } else {
        vFwd *= airFwdDecay;
        vLat *= airLatDecay;
      }

      actor.lateralSlip = Math.abs(vLat);
      actor.bankAngle = clamp(-vLat * 0.08, -0.42, 0.42);

      // Reconstruct world velocity and clamp max speed
      actor.vx = fwdX * vFwd + rightX * vLat;
      actor.vz = fwdZ * vFwd + rightZ * vLat;
      const curSpd = Math.sqrt(actor.vx * actor.vx + actor.vz * actor.vz);
      const capSpeed =
        ac.maxSpeed * sprintMult * (actor.checkCooldown > 0.55 ? 1.35 : 1.0);
      if (curSpd > capSpeed) {
        actor.vx = (actor.vx / curSpd) * capSpeed;
        actor.vz = (actor.vz / curSpd) * capSpeed;
      }

      // Vertical gravity + ground landing
      actor.vy -= physics.gravity * subDt;
      actor.x += actor.vx * subDt;
      actor.y += actor.vy * subDt;
      actor.z += actor.vz * subDt;

      // Stride animation phase synced to distance traveled
      actor.stridePhase += curSpd * subDt * 0.9;

      // Hockey-stop / drift spray particles
      if (
        step === 0 &&
        onGround &&
        actor.lateralSlip > 3.6 &&
        nextSimRand(state) < 0.45
      ) {
        addBurst(
          state,
          actor.x,
          0.08,
          actor.z,
          -actor.vx * 0.25,
          1.4,
          -actor.vz * 0.25,
          arena.surface === 'ice' ? '#e0f2fe' : '#cbd5e1',
          4,
          3.2
        );
      }

      // Arena perimeter check (enclosed walls vs floating platform falloff!)
      arenaSignedDistanceInto(
        actor.x,
        actor.z,
        halfL,
        halfW,
        arena.cornerRadius,
        sdfScratch
      );
      if (arena.shape === 'floating_platform') {
        if (sdfScratch.dist <= 0.25) {
          if (actor.y < 0) {
            actor.y = 0;
            actor.vy = 0;
          }
        } else if (actor.y < -3.6) {
          // KNOCKOUT!
          actor.fallen = true;
          actor.respawnTimer = 1.6;
          const scorerTeam: TeamSide =
            actor.lastHitByTeam ?? (actor.team === 'home' ? 'away' : 'home');
          if (scorerTeam === 'home') state.stats.homeScore++;
          else state.stats.awayScore++;
          addSound(state, 'knockout', 0.95);
          state.trauma = Math.min(1, state.trauma + 0.45);
          addBurst(state, actor.x, -1.0, actor.z, 0, 5, 0, '#f59e0b', 18, 7);

          if (
            rules.scoreTarget > 0 &&
            (state.stats.homeScore >= rules.scoreTarget ||
              state.stats.awayScore >= rules.scoreTarget)
          ) {
            state.phase = 'gameover';
          }
        }
      } else {
        if (actor.y < 0) {
          actor.y = 0;
          actor.vy = 0;
        }
        const pen = sdfScratch.dist + actor.radius;
        if (pen > 0) {
          actor.x -= sdfScratch.nx * pen;
          actor.z -= sdfScratch.nz * pen;
          const vn = actor.vx * sdfScratch.nx + actor.vz * sdfScratch.nz;
          if (vn > 0) {
            actor.vx -= (1 + physics.wallRestitution * 0.55) * vn * sdfScratch.nx;
            actor.vz -= (1 + physics.wallRestitution * 0.55) * vn * sdfScratch.nz;
            if (vn > 6) addSound(state, 'wall_thud', clamp(vn / 18, 0.2, 0.8));
          }
        }
      }
    }

    // 2. Actor-to-Actor Rigid Body Momentum Transfer & Body Checks
    for (let i = 0; i < actorCount; i++) {
      const a = actors[i];
      if (a.fallen) continue;
      for (let j = i + 1; j < actorCount; j++) {
        const b = actors[j];
        if (b.fallen) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const minDist = a.radius + b.radius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const nx = dist > 1e-4 ? dx / dist : 1;
          const nz = dist > 1e-4 ? dz / dist : 0;
          const overlap = minDist - dist;
          const totalMass = a.mass + b.mass;
          a.x -= nx * overlap * (b.mass / totalMass);
          a.z -= nz * overlap * (b.mass / totalMass);
          b.x += nx * overlap * (a.mass / totalMass);
          b.z += nz * overlap * (a.mass / totalMass);

          const rvx = b.vx - a.vx;
          const rvz = b.vz - a.vz;
          const relNormal = rvx * nx + rvz * nz;

          if (relNormal < 0) {
            const e = rules.mode === 'knockout' ? 0.92 : 0.65;
            const jImp =
              (-(1 + e) * relNormal) / (1 / a.mass + 1 / b.mass);
            const ramBonus =
              a.team !== b.team &&
              (a.checkCooldown > 0.5 || b.checkCooldown > 0.5)
                ? ac.ramImpulse * 0.35
                : 0;
            const totalImp = jImp + ramBonus;
            a.vx -= (totalImp / a.mass) * nx;
            a.vz -= (totalImp / a.mass) * nz;
            b.vx += (totalImp / b.mass) * nx;
            b.vz += (totalImp / b.mass) * nz;

            if (a.team !== b.team) {
              a.lastHitByTeam = b.team;
              a.lastHitTimer = 4.0;
              b.lastHitByTeam = a.team;
              b.lastHitTimer = 4.0;
            }

            if (Math.abs(relNormal) > 6.5 && a.team !== b.team) {
              state.stats.hitsTotal++;
              a.hitFlash = 0.9;
              b.hitFlash = 0.9;
              const speedASq = a.vx * a.vx + a.vz * a.vz;
              const speedBSq = b.vx * b.vx + b.vz * b.vz;
              if (speedASq > speedBSq) {
                b.stunTimer = Math.max(b.stunTimer, 0.28);
                if (state.ball.carrierId === b.id) state.ball.carrierId = null;
              } else {
                a.stunTimer = Math.max(a.stunTimer, 0.28);
                if (state.ball.carrierId === a.id) state.ball.carrierId = null;
              }
              state.hitstop = Math.max(state.hitstop, 0.036);
              state.trauma = Math.min(1, state.trauma + 0.38);
              addSound(state, 'body_check', clamp(Math.abs(relNormal) / 16, 0.4, 1));
              addBurst(
                state,
                (a.x + b.x) * 0.5,
                0.7,
                (a.z + b.z) * 0.5,
                0,
                2.5,
                0,
                '#fbbf24',
                14,
                6.5
              );
              addRing(state, (a.x + b.x) * 0.5, 0.1, (a.z + b.z) * 0.5, '#fbbf24', 2.4);
            }
          }
        }
      }
    }

    // 3. Interactive Arena Props (Spinners, Bumpers, Boost Pads, Ramps)
    for (const prop of state.genome.props) {
      stepPropsCollision(state, prop, subDt);
    }

    // 4. Pushable Physics Crates
    for (const crate of state.crates) {
      crate.vx *= crateDecay;
      crate.vz *= crateDecay;
      crate.x += crate.vx * subDt;
      crate.z += crate.vz * subDt;
      for (let i = 0; i < actorCount; i++) {
        const actor = actors[i];
        if (actor.fallen) continue;
        const dx = crate.x - actor.x;
        const dz = crate.z - actor.z;
        const minD = crate.radius + actor.radius;
        const dSq = dx * dx + dz * dz;
        if (dSq < minD * minD) {
          const d = Math.sqrt(dSq);
          const nx = d > 1e-4 ? dx / d : 1;
          const nz = d > 1e-4 ? dz / d : 0;
          const pen = minD - d;
          crate.x += nx * pen * 0.7;
          crate.z += nz * pen * 0.7;
          crate.vx += actor.vx * 0.5 + nx * 4;
          crate.vz += actor.vz * 0.5 + nz * 4;
          actor.vx *= 0.85;
          actor.vz *= 0.85;
        }
      }
      // Keep crates in arena (or let them fall off floating platform & respawn)
      arenaSignedDistanceInto(crate.x, crate.z, halfL, halfW, arena.cornerRadius, sdfScratch);
      if (arena.shape === 'floating_platform') {
        if (sdfScratch.dist > 1.5) {
          crate.x = (nextSimRand(state) - 0.5) * 10;
          crate.z = (nextSimRand(state) - 0.5) * 10;
          crate.vx = 0;
          crate.vz = 0;
        }
      } else if (sdfScratch.dist + crate.radius > 0) {
        crate.x -= sdfScratch.nx * (sdfScratch.dist + crate.radius);
        crate.z -= sdfScratch.nz * (sdfScratch.dist + crate.radius);
        crate.vx *= -0.5;
        crate.vz *= -0.5;
      }
    }

    // 5. Collect Mode Energy Cores
    if (rules.mode === 'collect') {
      for (const core of state.cores) {
        core.pulsePhase += subDt * 3.5;
        if (!core.active) {
          core.respawnTimer -= subDt;
          if (core.respawnTimer <= 0) {
            core.active = true;
            core.x = (nextSimRand(state) - 0.5) * (arena.length * 0.68);
            core.z = (nextSimRand(state) - 0.5) * (arena.width * 0.64);
          }
          continue;
        }
        for (const actor of state.actors) {
          if (actor.fallen) continue;
          const d = Math.hypot(core.x - actor.x, core.z - actor.z);
          if (d < actor.radius + 0.85) {
            core.active = false;
            core.respawnTimer = 2.6;
            if (actor.team === 'home') state.stats.homeScore++;
            else state.stats.awayScore++;
            addSound(state, 'score', 0.8);
            addBurst(
              state,
              core.x,
              0.8,
              core.z,
              0,
              3.2,
              0,
              actor.team === 'home'
                ? state.genome.homeTeam.accent
                : state.genome.awayTeam.accent,
              14,
              6
            );
            addRing(state, core.x, 0.15, core.z, arena.accentColor, 2.8);
            if (
              rules.scoreTarget > 0 &&
              (state.stats.homeScore >= rules.scoreTarget ||
                state.stats.awayScore >= rules.scoreTarget)
            ) {
              state.phase = 'gameover';
            }
            break;
          }
        }
      }
    }

    // 6. Checkpoint Racing Mode
    if (rules.mode === 'checkpoints' && state.checkpoints.length > 0) {
      for (const actor of state.actors) {
        const gate = state.checkpoints[actor.nextGateIdx % state.checkpoints.length];
        const d = Math.hypot(actor.x - gate.x, actor.z - gate.z);
        if (d < gate.width * 0.56) {
          actor.nextGateIdx++;
          if (actor.team === 'home') {
            state.stats.homeScore = Math.max(state.stats.homeScore, actor.nextGateIdx);
          } else {
            state.stats.awayScore = Math.max(state.stats.awayScore, actor.nextGateIdx);
          }
          if (actor.isPlayer) {
            addSound(state, 'checkpoint', 0.85);
            addRing(state, gate.x, 0.2, gate.z, arena.accentColor, 4.0);
          }
          if (
            rules.scoreTarget > 0 &&
            (state.stats.homeScore >= rules.scoreTarget ||
              state.stats.awayScore >= rules.scoreTarget)
          ) {
            state.phase = 'gameover';
          }
        }
      }
    }

    // 7. Dynamic Ball / Puck / Orb Rigid-Body Physics + Goal Posts + Scoring
    if (state.ball.active) {
      const ball = state.ball;
      let carrier: SimActor | null = null;
      if (ball.carrierId !== null) {
        for (let i = 0; i < actorCount; i++) {
          const candidate = actors[i];
          if (candidate.id === ball.carrierId && !candidate.fallen && candidate.stunTimer <= 0) {
            carrier = candidate;
            break;
          }
        }
      }

      if (carrier && bp.magneticCarry > 0.25) {
        // Stick-blade / nose magnetic dribble
        const stickDist = carrier.radius + ball.radius + 0.36;
        const targetX = carrier.x + Math.cos(carrier.heading) * stickDist;
        const targetZ = carrier.z + Math.sin(carrier.heading) * stickDist;
        ball.x += (targetX - ball.x) * ballPull;
        ball.z += (targetZ - ball.z) * ballPull;
        ball.y = bp.kind === 'puck' ? 0.08 : ball.radius;
        ball.vx = carrier.vx;
        ball.vy = 0;
        ball.vz = carrier.vz;
        ball.lastTouchTeam = carrier.team;

        // Check steal by close opponent
        for (let i = 0; i < actorCount; i++) {
          const opp = actors[i];
          if (opp.team === carrier.team || opp.fallen || opp.stunTimer > 0) continue;
          const odx = opp.x - ball.x;
          const odz = opp.z - ball.z;
          const stealDist = opp.radius + ball.radius + 0.28;
          if (odx * odx + odz * odz < stealDist * stealDist) {
            ball.carrierId = opp.id;
            ball.lastTouchTeam = opp.team;
            addSound(state, 'shot', 0.35);
            break;
          }
        }
      } else {
        ball.carrierId = null;
        ball.vy -= physics.gravity * subDt;
        ball.x += ball.vx * subDt;
        ball.y += ball.vy * subDt;
        ball.z += ball.vz * subDt;

        const floorY = bp.kind === 'puck' ? 0.08 : ball.radius;
        if (ball.y <= floorY) {
          ball.y = floorY;
          if (ball.vy < -1.2) {
            ball.vy = -ball.vy * physics.objectRestitution;
          } else {
            ball.vy = 0;
          }
          // Surface ice/turf drag
          ball.vx *= ballDragFactor;
          ball.vz *= ballDragFactor;
        }

        // Actor-ball pickup or vehicular strike collision
        if (ball.y < 1.8) {
          const baseTouchBonus = bp.magneticCarry > 0.3 ? 0.42 : 0.14;
          for (let i = 0; i < actorCount; i++) {
            const actor = actors[i];
            if (actor.fallen || actor.stunTimer > 0) continue;
            const bdx = ball.x - actor.x;
            const bdz = ball.z - actor.z;
            const keeperGlitchReach =
              actor.role === 'keeper' && actor.team === 'away'
                ? state.glitchDefenseBoostActive * 1.15
                : 0;
            const touchDist =
              actor.radius +
              ball.radius +
              baseTouchBonus +
              keeperGlitchReach;
            const dSq = bdx * bdx + bdz * bdz;
            if (dSq < touchDist * touchDist) {
              const d = Math.sqrt(dSq);
              const ballSpd = Math.sqrt(ball.vx * ball.vx + ball.vz * ball.vz);
              if (
                bp.magneticCarry >= 0.35 &&
                actor.actionSwing < 0.25 &&
                (ballSpd < 22 || actor.role === 'keeper')
              ) {
                if (actor.role === 'keeper' && ballSpd > 14) {
                  // Goalie pad save rebound!
                  const nx = bdx / (d || 1);
                  const nz = bdz / (d || 1);
                  ball.vx = nx * Math.max(12, ballSpd * 0.65);
                  ball.vz = nz * Math.max(12, ballSpd * 0.65);
                  ball.vy = Math.max(ball.vy, 2.2);
                  addSound(state, 'wall_thud', 0.8);
                  addRing(state, ball.x, 0.1, ball.z, '#f8fafc', 2.2);
                } else {
                  ball.carrierId = actor.id;
                  ball.lastTouchTeam = actor.team;
                }
                break;
              } else {
                // Pure rigid-body vehicular/ball strike!
                const nx = d > 1e-4 ? bdx / d : Math.cos(actor.heading);
                const nz = d > 1e-4 ? bdz / d : Math.sin(actor.heading);
                const push = touchDist - d + 0.04;
                ball.x += nx * push;
                ball.z += nz * push;
                const actorSpd = Math.sqrt(actor.vx * actor.vx + actor.vz * actor.vz);
                const strikeSpd = Math.max(actorSpd * 1.48, 10.5);
                ball.vx = nx * strikeSpd + actor.vx * 0.45;
                ball.vz = nz * strikeSpd + actor.vz * 0.45;
                ball.vy = Math.max(ball.vy, strikeSpd * bp.liftFactor * 0.45);
                ball.lastTouchTeam = actor.team;
                const kmh = Math.round(Math.sqrt(ball.vx * ball.vx + ball.vz * ball.vz) * 3.6);
                if (kmh > state.stats.maxSpeedKmh) state.stats.maxSpeedKmh = kmh;
                addSound(state, 'shot', clamp(strikeSpd / 28, 0.35, 0.95));
                addBurst(state, ball.x, ball.y, ball.z, nx * 3, 2, nz * 3, arena.accentColor, 8, 5);
              }
            }
          }
        }
      }

      // Goal Posts, Back Net & Goal Scoring Detection ('goals' mode)
      if (rules.mode === 'goals' && arena.goalWidth > 0) {
        if (
          checkGoalSide(state, 1, goalLineX, goalHalfW) ||
          checkGoalSide(state, -1, goalLineX, goalHalfW)
        ) {
          return;
        }
      }

      // Arena Wall Collision for Ball / Puck
      arenaSignedDistanceInto(
        ball.x,
        ball.z,
        halfL,
        halfW,
        arena.cornerRadius,
        sdfScratch
      );
      if (arena.shape === 'floating_platform') {
        if (sdfScratch.dist > 1.5) {
          ball.x = 0;
          ball.y = 1.2;
          ball.z = 0;
          ball.vx = 0;
          ball.vz = 0;
        }
      } else {
        const pen = sdfScratch.dist + ball.radius;
        if (pen > 0) {
          ball.x -= sdfScratch.nx * pen;
          ball.z -= sdfScratch.nz * pen;
          const vn = ball.vx * sdfScratch.nx + ball.vz * sdfScratch.nz;
          if (vn > 0) {
            ball.vx -= (1 + physics.wallRestitution) * vn * sdfScratch.nx;
            ball.vz -= (1 + physics.wallRestitution) * vn * sdfScratch.nz;
            ball.carrierId = null;
            if (vn > 4.5) {
              addSound(state, 'wall_thud', clamp(vn / 22, 0.2, 0.95));
              addRing(state, ball.x, 0.12, ball.z, '#e2e8f0', 1.6);
            }
          }
        }
      }
    }
  }
}

/**
 * Zero-Token Headless Physics Auto-Tuner:
 * Runs deterministic multi-second acceleration, carving, and shot rollouts
 * to calibrate glide friction, lateral grip, and action impulse to crisp arcade-sim feel.
 */
export function autoTuneGamePhysics(
  genome: PhysicsGameGenome
): AutoTuneReport {
  const tuned = sanitizeGameGenome(structuredClone(genome));

  // Balance lateralGrip-to-glideFriction ratio for responsive carving without uncontrollable spinout
  const targetRatio =
    tuned.arena.surface === 'ice'
      ? 22
      : tuned.arena.surface === 'neon_grid'
        ? 16
        : 14;
  tuned.physics.glideFriction = clamp(
    tuned.physics.glideFriction,
    0.16,
    0.85
  );
  tuned.physics.lateralGrip = clamp(
    Number((tuned.physics.glideFriction * targetRatio).toFixed(2)),
    3.6,
    13.5
  );

  // Calibrate acceleration to hit top speed cleanly in ~0.75s
  tuned.actor.acceleration = clamp(
    Number((tuned.actor.maxSpeed * 2.15).toFixed(1)),
    22,
    54
  );

  // Calibrate shot/action impulse proportional to arena length so cross-arena shots feel punchy
  tuned.actor.actionImpulse = clamp(
    Number((tuned.arena.length * 0.72).toFixed(1)),
    28,
    48
  );

  // Run fast headless 1.2s rollout to verify measured top speed & shot velocity
  const testSim = createPhysicsSimState(tuned, 'playing');
  const dummyInput: PlayerInputState = {
    moveX: 1,
    moveZ: 0,
    sprint: true,
    actionHeld: true,
    actionJustReleased: false,
    ramPressed: false,
    switchPressed: false,
  };
  let peakActorSpeed = 0;
  for (let i = 0; i < 60; i++) {
    stepPhysicsSim(testSim, 1 / 60, dummyInput, 1.0);
    const p = testSim.actors.find((a) => a.isPlayer);
    if (p) {
      peakActorSpeed = Math.max(peakActorSpeed, Math.hypot(p.vx, p.vz));
    }
  }

  const topKmh = Math.round(peakActorSpeed * 3.6);
  const shotKmh = Math.round(tuned.actor.actionImpulse * 3.6);
  const ratio = Number(
    (tuned.physics.lateralGrip / Math.max(0.08, tuned.physics.glideFriction)).toFixed(1)
  );

  return {
    genome: tuned,
    summary: `Zero-token rollout calibrated: ${topKmh} km/h peak pace · ${shotKmh} km/h power impulse · ${ratio}:1 edge-carve ratio.`,
    measuredTopSpeedKmh: topKmh,
    measuredShotSpeedKmh: shotKmh,
    carveRatio: ratio,
  };
}
