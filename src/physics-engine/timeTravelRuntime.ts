import type { TrainedAiPolicy } from './aiTrainer';
import type { AgeCoachingTierId } from './hbhlData';
import {
  createPhysicsSimState,
  findBestPassTarget,
  stepPhysicsSim,
  type MatchStats,
  type PhysicsSimState,
  type PlayerInputState,
  type SimActor,
  type SimBall,
  type SimCorePickup,
  type SimCrate,
  type TeamSide,
} from './physicsEngine';
import type { PhysicsGameGenome } from './spgWire';

export interface SimFrameSnapshot {
  tick: number;
  elapsed: number;
  timeRemaining: number;
  actors: SimActor[];
  ball: SimBall;
  crates: SimCrate[];
  cores: SimCorePickup[];
  stats: MatchStats;
  teamworkIQ: number;
  passStreak: number;
  lastPassTime: number;
  lastPassFromId: string | null;
  lastPassFromOffice: boolean;
  recentShotSpots: { x: number; z: number }[];
  soloCarryTimer: number;
  glitchDefenseBoostActive: number;
  glitchBlocksCount: number;
  perceivedBallX: number;
  perceivedBallZ: number;
  perceptionTimer: number;
  coachTip: string;
  coachTipTimer: number;
  goalBannerText: string;
  goalBannerTimer: number;
  goalBannerTeam: TeamSide | null;
  rngState: number;
}

export interface TimelineMeta {
  frameCount: number;
  currentIndex: number;
  currentElapsed: number;
  durationSec: number;
}

export interface Vec3Point {
  x: number;
  y: number;
  z: number;
}

export interface ForkBranchOutcome {
  homeGoalsDelta: number;
  awayGoalsDelta: number;
  shotsHomeDelta: number;
  hitsDelta: number;
  teamworkDelta: number;
  peakBallSpeedKmh: number;
  ballTravelM: number;
  minHomeSpacingM: number;
  invariantErrors: number;
}

export interface ForkedFutureBranch {
  id: string;
  label: string;
  category: 'baseline' | 'physics' | 'tactics';
  color: string;
  rationale: string;
  ballPath: Vec3Point[];
  playerPath: Vec3Point[];
  outcome: ForkBranchOutcome;
  fitnessScore: number;
  isRecommended: boolean;
  genomePhysicsPatch?: Partial<PhysicsGameGenome['physics']>;
  genomeActorPatch?: Partial<PhysicsGameGenome['actor']>;
  policyPatch?: Partial<TrainedAiPolicy>;
  endSnapshot: SimFrameSnapshot;
}

export interface ParallelForkReport {
  originFrameIndex: number;
  originElapsed: number;
  horizonSec: number;
  computeMs: number;
  totalSimulatedTicks: number;
  recommendedId: string;
  branches: ForkedFutureBranch[];
}

export interface AiGroundTruthPacket {
  schema: 'loom3d.ground_truth.v1';
  gameId: string;
  gameName: string;
  mode: PhysicsGameGenome['rules']['mode'];
  elapsedSec: number;
  score: { home: number; away: number };
  arenaMeters: { length: number; width: number };
  ball: {
    active: boolean;
    x: number;
    y: number;
    z: number;
    speedKmh: number;
    carrierId: string | null;
    inBounds: boolean;
  };
  spatial: {
    homeSpacingM: number;
    awaySpacingM: number;
    nearestOpponentM: number;
    openPassTargetId: string | null;
    openPassDistM: number | null;
  };
  fairPlay: {
    teamworkIQ: number;
    passStreak: number;
    glitchGuardActive: boolean;
    glitchBlocks: number;
    policyLabel: string;
  };
  invariants: {
    status: 'PASS' | 'WARN';
    nanCount: number;
    outOfBoundsCount: number;
    notes: string[];
  };
  topForkWinner?: {
    label: string;
    fitnessScore: number;
    homeGoalsDelta: number;
    peakBallSpeedKmh: number;
  };
}

export const IDLE_AI_INPUT: PlayerInputState = {
  moveX: 0,
  moveZ: 0,
  sprint: false,
  actionHeld: false,
  actionJustReleased: false,
  ramPressed: false,
  switchPressed: false,
  passPressed: false,
};

const MAX_TIMELINE_FRAMES = 360; // 12 seconds @ 30Hz snapshot cadence

export function captureSimSnapshot(
  sim: PhysicsSimState,
  tick: number
): SimFrameSnapshot {
  return {
    tick,
    elapsed: sim.elapsed,
    timeRemaining: sim.timeRemaining,
    actors: sim.actors.map((a) => ({ ...a })),
    ball: { ...sim.ball },
    crates: sim.crates.map((c) => ({ ...c })),
    cores: sim.cores.map((c) => ({ ...c })),
    stats: { ...sim.stats },
    teamworkIQ: sim.teamworkIQ,
    passStreak: sim.passStreak,
    lastPassTime: sim.lastPassTime,
    lastPassFromId: sim.lastPassFromId,
    lastPassFromOffice: sim.lastPassFromOffice,
    recentShotSpots: sim.recentShotSpots.map((s) => ({ ...s })),
    soloCarryTimer: sim.soloCarryTimer,
    glitchDefenseBoostActive: sim.glitchDefenseBoostActive,
    glitchBlocksCount: sim.glitchBlocksCount,
    perceivedBallX: sim.perceivedBallX,
    perceivedBallZ: sim.perceivedBallZ,
    perceptionTimer: sim.perceptionTimer,
    coachTip: sim.coachTip,
    coachTipTimer: sim.coachTipTimer,
    goalBannerText: sim.goalBannerText,
    goalBannerTimer: sim.goalBannerTimer,
    goalBannerTeam: sim.goalBannerTeam,
    rngState: sim.rngState,
  };
}

export function restoreSimSnapshot(
  sim: PhysicsSimState,
  snap: SimFrameSnapshot
): void {
  sim.elapsed = snap.elapsed;
  sim.timeRemaining = snap.timeRemaining;
  sim.actors = snap.actors.map((a) => ({ ...a }));
  sim.ball = { ...snap.ball };
  sim.crates = snap.crates.map((c) => ({ ...c }));
  sim.cores = snap.cores.map((c) => ({ ...c }));
  sim.stats = { ...snap.stats };
  sim.teamworkIQ = snap.teamworkIQ;
  sim.passStreak = snap.passStreak;
  sim.lastPassTime = snap.lastPassTime;
  sim.lastPassFromId = snap.lastPassFromId;
  sim.lastPassFromOffice = snap.lastPassFromOffice;
  sim.recentShotSpots = snap.recentShotSpots.map((s) => ({ ...s }));
  sim.soloCarryTimer = snap.soloCarryTimer;
  sim.glitchDefenseBoostActive = snap.glitchDefenseBoostActive;
  sim.glitchBlocksCount = snap.glitchBlocksCount;
  sim.perceivedBallX = snap.perceivedBallX;
  sim.perceivedBallZ = snap.perceivedBallZ;
  sim.perceptionTimer = snap.perceptionTimer;
  sim.coachTip = snap.coachTip;
  sim.coachTipTimer = snap.coachTipTimer;
  sim.goalBannerText = snap.goalBannerText;
  sim.goalBannerTimer = snap.goalBannerTimer;
  sim.goalBannerTeam = snap.goalBannerTeam;
  sim.rngState = snap.rngState;
  sim.bursts.length = 0;
  sim.sounds.length = 0;
  sim.hitstop = 0;
  sim.trauma = 0;
}

function copyActor(dst: SimActor, src: SimActor): void {
  dst.id = src.id;
  dst.team = src.team;
  dst.role = src.role;
  dst.isPlayer = src.isPlayer;
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.vx = src.vx;
  dst.vy = src.vy;
  dst.vz = src.vz;
  dst.heading = src.heading;
  dst.bankAngle = src.bankAngle;
  dst.radius = src.radius;
  dst.mass = src.mass;
  dst.stamina = src.stamina;
  dst.charge = src.charge;
  dst.actionSwing = src.actionSwing;
  dst.checkCooldown = src.checkCooldown;
  dst.stunTimer = src.stunTimer;
  dst.hitFlash = src.hitFlash;
  dst.fallen = src.fallen;
  dst.respawnTimer = src.respawnTimer;
  dst.lastHitByTeam = src.lastHitByTeam;
  dst.lastHitTimer = src.lastHitTimer;
  dst.nextGateIdx = src.nextGateIdx;
  dst.stridePhase = src.stridePhase;
  dst.lateralSlip = src.lateralSlip;
}

function copyBall(dst: SimBall, src: SimBall): void {
  dst.active = src.active;
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.vx = src.vx;
  dst.vy = src.vy;
  dst.vz = src.vz;
  dst.radius = src.radius;
  dst.mass = src.mass;
  dst.spinY = src.spinY;
  dst.carrierId = src.carrierId;
  dst.lastTouchTeam = src.lastTouchTeam;
}

function copyCrate(dst: SimCrate, src: SimCrate): void {
  dst.id = src.id;
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.vx = src.vx;
  dst.vy = src.vy;
  dst.vz = src.vz;
  dst.radius = src.radius;
  dst.height = src.height;
  dst.angle = src.angle;
}

function copyCore(dst: SimCorePickup, src: SimCorePickup): void {
  dst.id = src.id;
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.vx = src.vx;
  dst.vz = src.vz;
  dst.active = src.active;
  dst.respawnTimer = src.respawnTimer;
  dst.pulsePhase = src.pulsePhase;
}

function copyStats(dst: MatchStats, src: MatchStats): void {
  dst.homeScore = src.homeScore;
  dst.awayScore = src.awayScore;
  dst.shotsHome = src.shotsHome;
  dst.shotsAway = src.shotsAway;
  dst.hitsTotal = src.hitsTotal;
  dst.maxSpeedKmh = src.maxSpeedKmh;
}

function copySimIntoSnapshot(
  dst: SimFrameSnapshot,
  sim: PhysicsSimState,
  tick: number
): void {
  dst.tick = tick;
  dst.elapsed = sim.elapsed;
  dst.timeRemaining = sim.timeRemaining;

  const srcActors = sim.actors;
  const dstActors = dst.actors;
  for (let i = 0; i < srcActors.length; i++) {
    if (i < dstActors.length) {
      copyActor(dstActors[i], srcActors[i]);
    } else {
      dstActors.push({ ...srcActors[i] });
    }
  }
  if (dstActors.length > srcActors.length) {
    dstActors.length = srcActors.length;
  }

  copyBall(dst.ball, sim.ball);

  const srcCrates = sim.crates;
  const dstCrates = dst.crates;
  for (let i = 0; i < srcCrates.length; i++) {
    if (i < dstCrates.length) {
      copyCrate(dstCrates[i], srcCrates[i]);
    } else {
      dstCrates.push({ ...srcCrates[i] });
    }
  }
  if (dstCrates.length > srcCrates.length) {
    dstCrates.length = srcCrates.length;
  }

  const srcCores = sim.cores;
  const dstCores = dst.cores;
  for (let i = 0; i < srcCores.length; i++) {
    if (i < dstCores.length) {
      copyCore(dstCores[i], srcCores[i]);
    } else {
      dstCores.push({ ...srcCores[i] });
    }
  }
  if (dstCores.length > srcCores.length) {
    dstCores.length = srcCores.length;
  }

  copyStats(dst.stats, sim.stats);

  dst.teamworkIQ = sim.teamworkIQ;
  dst.passStreak = sim.passStreak;
  dst.lastPassTime = sim.lastPassTime;
  dst.lastPassFromId = sim.lastPassFromId;
  dst.lastPassFromOffice = sim.lastPassFromOffice;

  const srcSpots = sim.recentShotSpots;
  const dstSpots = dst.recentShotSpots;
  for (let i = 0; i < srcSpots.length; i++) {
    if (i < dstSpots.length) {
      dstSpots[i].x = srcSpots[i].x;
      dstSpots[i].z = srcSpots[i].z;
    } else {
      dstSpots.push({ x: srcSpots[i].x, z: srcSpots[i].z });
    }
  }
  if (dstSpots.length > srcSpots.length) {
    dstSpots.length = srcSpots.length;
  }

  dst.soloCarryTimer = sim.soloCarryTimer;
  dst.glitchDefenseBoostActive = sim.glitchDefenseBoostActive;
  dst.glitchBlocksCount = sim.glitchBlocksCount;
  dst.perceivedBallX = sim.perceivedBallX;
  dst.perceivedBallZ = sim.perceivedBallZ;
  dst.perceptionTimer = sim.perceptionTimer;
  dst.coachTip = sim.coachTip;
  dst.coachTipTimer = sim.coachTipTimer;
  dst.goalBannerText = sim.goalBannerText;
  dst.goalBannerTimer = sim.goalBannerTimer;
  dst.goalBannerTeam = sim.goalBannerTeam;
  dst.rngState = sim.rngState;
}

function cloneSnapshot(snap: SimFrameSnapshot): SimFrameSnapshot {
  return {
    tick: snap.tick,
    elapsed: snap.elapsed,
    timeRemaining: snap.timeRemaining,
    actors: snap.actors.map((a) => ({ ...a })),
    ball: { ...snap.ball },
    crates: snap.crates.map((c) => ({ ...c })),
    cores: snap.cores.map((c) => ({ ...c })),
    stats: { ...snap.stats },
    teamworkIQ: snap.teamworkIQ,
    passStreak: snap.passStreak,
    lastPassTime: snap.lastPassTime,
    lastPassFromId: snap.lastPassFromId,
    lastPassFromOffice: snap.lastPassFromOffice,
    recentShotSpots: snap.recentShotSpots.map((s) => ({ x: s.x, z: s.z })),
    soloCarryTimer: snap.soloCarryTimer,
    glitchDefenseBoostActive: snap.glitchDefenseBoostActive,
    glitchBlocksCount: snap.glitchBlocksCount,
    perceivedBallX: snap.perceivedBallX,
    perceivedBallZ: snap.perceivedBallZ,
    perceptionTimer: snap.perceptionTimer,
    coachTip: snap.coachTip,
    coachTipTimer: snap.coachTipTimer,
    goalBannerText: snap.goalBannerText,
    goalBannerTimer: snap.goalBannerTimer,
    goalBannerTeam: snap.goalBannerTeam,
    rngState: snap.rngState,
  };
}

export class TimelineRecorder {
  private readonly slots: (SimFrameSnapshot | undefined)[] = new Array<
    SimFrameSnapshot | undefined
  >(MAX_TIMELINE_FRAMES);
  private head = 0;
  private count = 0;
  private tickCounter = 0;

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.tickCounter = 0;
  }

  recordTick(sim: PhysicsSimState, stride = 2): void {
    this.tickCounter += 1;
    if (this.count === 0 || this.tickCounter % stride === 0) {
      let writeIdx: number;
      if (this.count < MAX_TIMELINE_FRAMES) {
        writeIdx = (this.head + this.count) % MAX_TIMELINE_FRAMES;
        this.count += 1;
      } else {
        writeIdx = this.head;
        this.head = (this.head + 1) % MAX_TIMELINE_FRAMES;
      }
      const existing = this.slots[writeIdx];
      if (existing) {
        copySimIntoSnapshot(existing, sim, this.tickCounter);
      } else {
        this.slots[writeIdx] = captureSimSnapshot(sim, this.tickCounter);
      }
    }
  }

  seedWithLiveBurst(
    genome: PhysicsGameGenome,
    policy: TrainedAiPolicy,
    ageTierId: AgeCoachingTierId,
    seconds = 6.0
  ): SimFrameSnapshot {
    this.clear();
    const sim = createPhysicsSimState(genome, 'playing');
    sim.aiDemoMode = true;
    sim.activePolicy = { ...policy };
    sim.ageTierId = ageTierId;

    const totalTicks = Math.max(60, Math.round(seconds * 60));
    this.recordTick(sim, 1);
    for (let i = 0; i < totalTicks; i++) {
      stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);
      this.recordTick(sim, 2);
    }
    return this.getLatest()!;
  }

  getFrame(index: number): SimFrameSnapshot | null {
    if (this.count === 0) return null;
    const clamped = Math.max(0, Math.min(this.count - 1, index));
    const slot = this.slots[(this.head + clamped) % MAX_TIMELINE_FRAMES];
    return slot ? cloneSnapshot(slot) : null;
  }

  getLatest(): SimFrameSnapshot | null {
    if (this.count === 0) return null;
    const slot = this.slots[(this.head + this.count - 1) % MAX_TIMELINE_FRAMES];
    return slot ? cloneSnapshot(slot) : null;
  }

  getMeta(currentIndex?: number): TimelineMeta {
    const frameCount = this.count;
    if (frameCount === 0) {
      return {
        frameCount: 0,
        currentIndex: 0,
        currentElapsed: 0,
        durationSec: 0,
      };
    }
    const idx =
      currentIndex === undefined
        ? frameCount - 1
        : Math.max(0, Math.min(frameCount - 1, currentIndex));
    const first = this.slots[this.head]!;
    const last = this.slots[(this.head + frameCount - 1) % MAX_TIMELINE_FRAMES]!;
    const current = this.slots[(this.head + idx) % MAX_TIMELINE_FRAMES]!;
    return {
      frameCount,
      currentIndex: idx,
      currentElapsed: Number(current.elapsed.toFixed(2)),
      durationSec: Number(Math.max(0, last.elapsed - first.elapsed).toFixed(2)),
    };
  }
}

interface BranchVariantSpec {
  id: string;
  label: string;
  category: 'baseline' | 'physics' | 'tactics';
  color: string;
  rationale: string;
  genomePhysicsPatch?: (g: PhysicsGameGenome) => Partial<PhysicsGameGenome['physics']>;
  genomeActorPatch?: (g: PhysicsGameGenome) => Partial<PhysicsGameGenome['actor']>;
  policyPatch?: (p: TrainedAiPolicy) => Partial<TrainedAiPolicy>;
  initialKick?: (sim: PhysicsSimState) => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

const FORK_VARIANTS: BranchVariantSpec[] = [
  {
    id: 'baseline',
    label: 'Baseline (Current)',
    category: 'baseline',
    color: '#94a3b8',
    rationale: 'Unmodified continuation from this exact 60 Hz state.',
  },
  {
    id: 'crisp_edge',
    label: 'Crisp Edge Carve',
    category: 'physics',
    color: '#38bdf8',
    rationale: 'Increases lateral skate/tire grip by +35% for tighter slot cuts.',
    genomePhysicsPatch: (g) => ({
      lateralGrip: Number(clamp(g.physics.lateralGrip * 1.35, 2.0, 14.0).toFixed(2)),
    }),
  },
  {
    id: 'fast_glide',
    label: 'Fast Glass Glide',
    category: 'physics',
    color: '#22d3ee',
    rationale: 'Reduces glide friction by 40% for higher-tempo neutral zone flow.',
    genomePhysicsPatch: (g) => ({
      glideFriction: Number(clamp(g.physics.glideFriction * 0.6, 0.08, 1.8).toFixed(2)),
    }),
  },
  {
    id: 'lively_boards',
    label: 'Crisp Kickplate Bank',
    category: 'physics',
    color: '#f59e0b',
    rationale: 'Raises board restitution for cleaner corner rims and bank passes.',
    genomePhysicsPatch: (g) => ({
      wallRestitution: Number(clamp(g.physics.wallRestitution + 0.16, 0.4, 0.96).toFixed(2)),
    }),
  },
  {
    id: 'heavy_slapshot',
    label: 'Heavy One-Timer Impulse',
    category: 'physics',
    color: '#fb7185',
    rationale: 'Boosts power shot/slam impulse by +26% for lethal slot finishes.',
    genomeActorPatch: (g) => ({
      actionImpulse: Number(clamp(g.actor.actionImpulse * 1.26, 18, 52).toFixed(1)),
    }),
  },
  {
    id: 'royal_road_pass',
    label: 'Royal Road Pass Cycle',
    category: 'tactics',
    color: '#34d399',
    rationale: 'Prioritizes tape-to-tape passes and wider triangle spacing.',
    policyPatch: (p) => ({
      passTendency: Number(clamp(p.passTendency + 0.25, 0.1, 0.95).toFixed(2)),
      spacingRadius: Number(clamp(p.spacingRadius * 1.25, 4.0, 14.0).toFixed(1)),
    }),
    initialKick: (sim) => {
      const carrier =
        sim.actors.find((a) => a.id === sim.ball.carrierId && a.team === 'home') ??
        sim.actors.find((a) => a.isPlayer);
      const target = carrier ? findBestPassTarget(sim, carrier) : null;
      if (carrier && target && sim.ball.active) {
        const dx = target.x - carrier.x;
        const dz = target.z - carrier.z;
        const d = Math.hypot(dx, dz) || 1;
        sim.ball.carrierId = null;
        sim.ball.vx = (dx / d) * 26;
        sim.ball.vz = (dz / d) * 26;
        sim.teamworkIQ += 12;
      }
    },
  },
  {
    id: 'crease_lockdown',
    label: 'Anti-Glitch Crease Lock',
    category: 'tactics',
    color: '#a78bfa',
    rationale: 'Tightens crease clearance and disciplined goalie coverage.',
    policyPatch: (p) => ({
      creaseClearance: Number(clamp(p.creaseClearance + 1.2, 2.5, 9.0).toFixed(1)),
      checkDiscipline: Number(clamp(p.checkDiscipline + 0.16, 0.2, 1.0).toFixed(2)),
    }),
  },
  {
    id: 'high_forecheck',
    label: '2-1-2 Pressure Forecheck',
    category: 'tactics',
    color: '#f97316',
    rationale: 'Raises attack initiative & corner checking pressure.',
    policyPatch: (p) => ({
      attackInitiative: Number(clamp(p.attackInitiative + 0.18, 0.2, 1.0).toFixed(2)),
      checkDiscipline: Number(clamp(p.checkDiscipline - 0.14, 0.2, 1.0).toFixed(2)),
    }),
  },
  {
    id: 'low_grav_loft',
    label: 'Low-G Aerial Rebounds',
    category: 'physics',
    color: '#c084fc',
    rationale: 'Drops gravity by 40% for dramatic elevated rebounds and lofted passes.',
    genomePhysicsPatch: (g) => ({
      gravity: Number(clamp(g.physics.gravity * 0.6, 2.5, 16.0).toFixed(1)),
    }),
  },
  {
    id: 'wide_triangle',
    label: 'Wide Support Triangle',
    category: 'tactics',
    color: '#2dd4bf',
    rationale: 'Expands team anti-swarm spacing to open weak-side shooting lanes.',
    policyPatch: (p) => ({
      spacingRadius: Number(clamp(p.spacingRadius * 1.35, 5.0, 15.0).toFixed(1)),
      passTendency: Number(clamp(p.passTendency + 0.15, 0.1, 0.95).toFixed(2)),
    }),
  },
  {
    id: 'pro_balanced',
    label: 'HBHL Pro Calibrated',
    category: 'physics',
    color: '#60a5fa',
    rationale: 'Balanced ice friction, edge carve, and crisp kickplate rebound.',
    genomePhysicsPatch: (g) => ({
      glideFriction: Number(clamp(g.physics.glideFriction * 0.82, 0.12, 1.4).toFixed(2)),
      lateralGrip: Number(clamp(g.physics.lateralGrip * 1.18, 2.5, 13.0).toFixed(2)),
      wallRestitution: Number(clamp(g.physics.wallRestitution + 0.08, 0.45, 0.94).toFixed(2)),
    }),
  },
  {
    id: 'direct_rush',
    label: 'Direct Slot Attack',
    category: 'tactics',
    color: '#facc15',
    rationale: 'Quick-release shot-first rush driving straight to the net.',
    policyPatch: (p) => ({
      attackInitiative: Number(clamp(p.attackInitiative + 0.22, 0.2, 1.0).toFixed(2)),
      passTendency: Number(clamp(p.passTendency - 0.18, 0.1, 0.95).toFixed(2)),
    }),
  },
];

function computeTeamAverageSpacing(actors: SimActor[], team: TeamSide): number {
  const mates = actors.filter((a) => a.team === team && a.role !== 'keeper' && !a.fallen);
  if (mates.length < 2) return 0;
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < mates.length; i++) {
    for (let j = i + 1; j < mates.length; j++) {
      sum += Math.hypot(mates[i].x - mates[j].x, mates[i].z - mates[j].z);
      pairs += 1;
    }
  }
  return pairs > 0 ? sum / pairs : 0;
}

function checkPhysicsInvariants(sim: PhysicsSimState): {
  nanCount: number;
  outOfBoundsCount: number;
  notes: string[];
} {
  let nanCount = 0;
  let outOfBoundsCount = 0;
  const notes: string[] = [];
  const maxX = sim.genome.arena.length * 0.5 + 3.5;
  const maxZ = sim.genome.arena.width * 0.5 + 3.5;

  if (sim.ball.active) {
    if (
      !Number.isFinite(sim.ball.x) ||
      !Number.isFinite(sim.ball.y) ||
      !Number.isFinite(sim.ball.z) ||
      !Number.isFinite(sim.ball.vx) ||
      !Number.isFinite(sim.ball.vz)
    ) {
      nanCount += 1;
      notes.push('Ball kinematics NaN detected');
    } else if (
      sim.genome.arena.shape !== 'floating_platform' &&
      (Math.abs(sim.ball.x) > maxX || Math.abs(sim.ball.z) > maxZ)
    ) {
      outOfBoundsCount += 1;
      notes.push('Ball escaped rink bounds');
    }
  }

  for (const a of sim.actors) {
    if (
      !Number.isFinite(a.x) ||
      !Number.isFinite(a.y) ||
      !Number.isFinite(a.z) ||
      !Number.isFinite(a.vx) ||
      !Number.isFinite(a.vz)
    ) {
      nanCount += 1;
      notes.push(`Actor ${a.id} NaN kinematics`);
    } else if (
      sim.genome.arena.shape !== 'floating_platform' &&
      !a.fallen &&
      (Math.abs(a.x) > maxX || Math.abs(a.z) > maxZ)
    ) {
      outOfBoundsCount += 1;
      notes.push(`Actor ${a.id} outside perimeter`);
    }
  }

  return { nanCount, outOfBoundsCount, notes };
}

export function forkParallelFutures(
  baseSnapshot: SimFrameSnapshot,
  originFrameIndex: number,
  genome: PhysicsGameGenome,
  basePolicy: TrainedAiPolicy,
  ageTierId: AgeCoachingTierId,
  horizonSec = 3.0
): ParallelForkReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const steps = Math.max(60, Math.round(horizonSec * 60));
  const sampleStride = 4; // ~45 crisp points per 3s 3D ribbon

  const branches: ForkedFutureBranch[] = FORK_VARIANTS.map((spec) => {
    const physicsPatch = spec.genomePhysicsPatch?.(genome);
    const actorPatch = spec.genomeActorPatch?.(genome);
    const policyPatch = spec.policyPatch?.(basePolicy);

    const branchGenome: PhysicsGameGenome = {
      ...genome,
      physics: { ...genome.physics, ...(physicsPatch ?? {}) },
      actor: { ...genome.actor, ...(actorPatch ?? {}) },
    };
    const branchPolicy: TrainedAiPolicy = {
      ...basePolicy,
      ...(policyPatch ?? {}),
    };

    const sim = createPhysicsSimState(branchGenome, 'playing');
    restoreSimSnapshot(sim, baseSnapshot);
    sim.aiDemoMode = true;
    sim.activePolicy = branchPolicy;
    sim.ageTierId = ageTierId;

    spec.initialKick?.(sim);

    const ballPath: Vec3Point[] = [];
    const playerPath: Vec3Point[] = [];
    let peakBallSpeed = 0;
    let ballTravelM = 0;
    let minHomeSpacingM = Infinity;
    let invariantErrors = 0;

    let prevBx = sim.ball.x;
    let prevBz = sim.ball.z;

    const pushSample = () => {
      const hero =
        sim.actors.find((a) => a.isPlayer) ??
        sim.actors.find((a) => a.team === 'home');
      if (sim.ball.active) {
        ballPath.push({
          x: Number(sim.ball.x.toFixed(2)),
          y: Number(Math.max(0.14, sim.ball.y + 0.14).toFixed(2)),
          z: Number(sim.ball.z.toFixed(2)),
        });
      } else if (hero) {
        ballPath.push({
          x: Number(hero.x.toFixed(2)),
          y: Number(Math.max(0.2, hero.y + 0.35).toFixed(2)),
          z: Number(hero.z.toFixed(2)),
        });
      }
      if (hero) {
        playerPath.push({
          x: Number(hero.x.toFixed(2)),
          y: Number(Math.max(0.1, hero.y + 0.12).toFixed(2)),
          z: Number(hero.z.toFixed(2)),
        });
      }
    };

    pushSample();
    for (let s = 1; s <= steps; s++) {
      stepPhysicsSim(sim, 1 / 60, IDLE_AI_INPUT, 1.0);

      if (sim.ball.active) {
        const bSpd = Math.hypot(sim.ball.vx, sim.ball.vz);
        if (bSpd > peakBallSpeed) peakBallSpeed = bSpd;
        ballTravelM += Math.hypot(sim.ball.x - prevBx, sim.ball.z - prevBz);
        prevBx = sim.ball.x;
        prevBz = sim.ball.z;
      }

      if (s % 12 === 0) {
        const spacing = computeTeamAverageSpacing(sim.actors, 'home');
        if (spacing > 0 && spacing < minHomeSpacingM) {
          minHomeSpacingM = spacing;
        }
        const inv = checkPhysicsInvariants(sim);
        invariantErrors += inv.nanCount + inv.outOfBoundsCount;
      }

      if (s % sampleStride === 0 || s === steps) {
        pushSample();
      }
    }

    const homeGoalsDelta = sim.stats.homeScore - baseSnapshot.stats.homeScore;
    const awayGoalsDelta = sim.stats.awayScore - baseSnapshot.stats.awayScore;
    const shotsHomeDelta = sim.stats.shotsHome - baseSnapshot.stats.shotsHome;
    const hitsDelta = sim.stats.hitsTotal - baseSnapshot.stats.hitsTotal;
    const teamworkDelta = sim.teamworkIQ - baseSnapshot.teamworkIQ;
    const peakBallSpeedKmh = Math.round(peakBallSpeed * 3.6);
    const cleanSpacing = Number.isFinite(minHomeSpacingM)
      ? Number(minHomeSpacingM.toFixed(1))
      : 0;

    // Composite deterministic fitness score for fair-play, exciting flow, and zero bugs
    const fitnessScore = Math.round(
      50 +
        homeGoalsDelta * 32 -
        awayGoalsDelta * 26 +
        shotsHomeDelta * 8 +
        teamworkDelta * 0.9 +
        Math.min(18, ballTravelM * 0.35) +
        Math.min(14, cleanSpacing * 1.4) +
        Math.min(10, peakBallSpeedKmh * 0.08) -
        invariantErrors * 50
    );

    return {
      id: spec.id,
      label: spec.label,
      category: spec.category,
      color: spec.color,
      rationale: spec.rationale,
      ballPath,
      playerPath,
      outcome: {
        homeGoalsDelta,
        awayGoalsDelta,
        shotsHomeDelta,
        hitsDelta,
        teamworkDelta,
        peakBallSpeedKmh,
        ballTravelM: Number(ballTravelM.toFixed(1)),
        minHomeSpacingM: cleanSpacing,
        invariantErrors,
      },
      fitnessScore,
      isRecommended: false,
      genomePhysicsPatch: physicsPatch,
      genomeActorPatch: actorPatch,
      policyPatch,
      endSnapshot: captureSimSnapshot(sim, baseSnapshot.tick + steps),
    };
  });

  // Identify winning branch (prefer non-baseline when tied)
  let best = branches[0];
  for (const b of branches) {
    if (
      b.fitnessScore > best.fitnessScore ||
      (b.fitnessScore === best.fitnessScore &&
        best.category === 'baseline' &&
        b.category !== 'baseline')
    ) {
      best = b;
    }
  }
  best.isRecommended = true;

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    originFrameIndex,
    originElapsed: Number(baseSnapshot.elapsed.toFixed(2)),
    horizonSec,
    computeMs: Math.max(1, Math.round(t1 - t0)),
    totalSimulatedTicks: steps * branches.length,
    recommendedId: best.id,
    branches,
  };
}

export function buildAiGroundTruthPacket(
  sim: PhysicsSimState,
  forkReport?: ParallelForkReport | null
): AiGroundTruthPacket {
  const hero =
    sim.actors.find((a) => a.isPlayer) ??
    sim.actors.find((a) => a.team === 'home');
  const openMate = hero ? findBestPassTarget(sim, hero) : null;
  let nearestOpp = Infinity;
  if (hero) {
    for (const a of sim.actors) {
      if (a.team !== hero.team && !a.fallen) {
        const d = Math.hypot(a.x - hero.x, a.z - hero.z);
        if (d < nearestOpp) nearestOpp = d;
      }
    }
  }

  const inv = checkPhysicsInvariants(sim);
  const ballSpdKmh = sim.ball.active
    ? Math.round(Math.hypot(sim.ball.vx, sim.ball.vz) * 3.6)
    : 0;
  const maxX = sim.genome.arena.length * 0.5 + 2.0;
  const maxZ = sim.genome.arena.width * 0.5 + 2.0;
  const ballInBounds =
    !sim.ball.active ||
    (Math.abs(sim.ball.x) <= maxX && Math.abs(sim.ball.z) <= maxZ);

  const winner = forkReport
    ? forkReport.branches.find((b) => b.id === forkReport.recommendedId)
    : null;

  return {
    schema: 'loom3d.ground_truth.v1',
    gameId: sim.genome.id,
    gameName: sim.genome.name,
    mode: sim.genome.rules.mode,
    elapsedSec: Number(sim.elapsed.toFixed(2)),
    score: {
      home: sim.stats.homeScore,
      away: sim.stats.awayScore,
    },
    arenaMeters: {
      length: sim.genome.arena.length,
      width: sim.genome.arena.width,
    },
    ball: {
      active: sim.ball.active,
      x: Number(sim.ball.x.toFixed(2)),
      y: Number(sim.ball.y.toFixed(2)),
      z: Number(sim.ball.z.toFixed(2)),
      speedKmh: ballSpdKmh,
      carrierId: sim.ball.carrierId,
      inBounds: ballInBounds,
    },
    spatial: {
      homeSpacingM: Number(computeTeamAverageSpacing(sim.actors, 'home').toFixed(1)),
      awaySpacingM: Number(computeTeamAverageSpacing(sim.actors, 'away').toFixed(1)),
      nearestOpponentM: Number.isFinite(nearestOpp)
        ? Number(nearestOpp.toFixed(1))
        : 0,
      openPassTargetId: openMate ? openMate.id : null,
      openPassDistM:
        hero && openMate
          ? Number(Math.hypot(openMate.x - hero.x, openMate.z - hero.z).toFixed(1))
          : null,
    },
    fairPlay: {
      teamworkIQ: sim.teamworkIQ,
      passStreak: sim.passStreak,
      glitchGuardActive: sim.glitchDefenseBoostActive > 0,
      glitchBlocks: sim.glitchBlocksCount,
      policyLabel: sim.activePolicy.label,
    },
    invariants: {
      status: inv.nanCount === 0 && inv.outOfBoundsCount === 0 ? 'PASS' : 'WARN',
      nanCount: inv.nanCount,
      outOfBoundsCount: inv.outOfBoundsCount,
      notes: inv.notes,
    },
    ...(winner
      ? {
          topForkWinner: {
            label: winner.label,
            fitnessScore: winner.fitnessScore,
            homeGoalsDelta: winner.outcome.homeGoalsDelta,
            peakBallSpeedKmh: winner.outcome.peakBallSpeedKmh,
          },
        }
      : {}),
  };
}
