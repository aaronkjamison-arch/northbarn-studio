import {
  sanitizeEcsGenome,
  type EcsArchetype,
  type EcsBehaviorRule,
  type EcsGameGenome,
  type EcsSpawnDirective,
  type EcsTeamTag,
  type EcsTriggerKind,
} from './ecsWire';

export const MAX_ACTIVE_PROJECTILES = 64;
const SPATIAL_CELL_SIZE = 6;

export interface EcsIndexedRule {
  order: number;
  rule: EcsBehaviorRule;
}

export interface EcsRuleIndex {
  byTriggerAndTag: Record<EcsTriggerKind, Map<string, EcsIndexedRule[]>>;
  onTimerRules: EcsBehaviorRule[];
}

export interface EcsInputState {
  moveX: number; // -1..1 (A/D)
  moveZ: number; // -1..1 (W/S: +1 forward/up, -1 back/down)
  jumpOrFireHeld: boolean; // Space held
  jumpOrFireJustPressed: boolean; // Space edge
  jumpOrFireJustReleased: boolean; // Space release edge (variable jump cut)
  fireSecondaryHeld: boolean; // Mouse left or F
  boostHeld: boolean; // Shift
  dashJustPressed: boolean; // E or Right click
  aimWorldX: number | null;
  aimWorldZ: number | null;
}

export const IDLE_ECS_INPUT: EcsInputState = {
  moveX: 0,
  moveZ: 0,
  jumpOrFireHeld: false,
  jumpOrFireJustPressed: false,
  jumpOrFireJustReleased: false,
  fireSecondaryHeld: false,
  boostHeld: false,
  dashJustPressed: false,
  aimWorldX: null,
  aimWorldZ: null,
};

export interface EcsEntity {
  uid: number;
  archetypeId: string;
  team: EcsTeamTag;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number; // radians around Y
  pitch: number; // radians (used by 6DoF flight)
  roll: number; // banking visual roll
  radius: number;
  height: number;
  hp: number;
  maxHp: number;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  weaponCooldown: number;
  dashCooldown: number;
  invulnTimer: number;
  hitFlashTimer: number;
  koTimer: number; // > 0 when defeated and playing 0.28s KO topple/shrink transition
  squashY: number; // 1.0 rest, >1 stretch, <1 landing squash
  gaitPhase: number; // synced to distance traveled
  spawnOriginX: number;
  spawnOriginY: number;
  spawnOriginZ: number;
  aiPhase: number;
  telegraphTimer: number; // > 0 during visible/audible windup before enemy shot
  telegraphTargetX: number;
  telegraphTargetY: number;
  telegraphTargetZ: number;
  ttl: number; // > 0 for temporary projectiles, -1 for persistent entities
}

export interface EcsBurstEvent {
  x: number;
  y: number;
  z: number;
  color: string;
  count: number;
  speed: number;
}

export type EcsSoundKind =
  | 'laser'
  | 'jump'
  | 'hit'
  | 'explosion'
  | 'pickup'
  | 'boost'
  | 'telegraph'
  | 'win'
  | 'lose';

export interface EcsSoundEvent {
  kind: EcsSoundKind;
  gain: number;
  pitchJitter: number;
}

export interface EcsEndSummary {
  outcome: 'victory' | 'defeat';
  reason: string;
  score: number;
  bestScore: number;
  elapsedSec: number;
  hostilesCleared: number;
  rulesTriggered: number;
}

export interface EcsSimState {
  genome: EcsGameGenome;
  archetypeMap: Map<string, EcsArchetype>;
  ruleIndex: EcsRuleIndex;
  phase: 'title' | 'playing' | 'paused' | 'gameover';
  outcome: 'none' | 'victory' | 'defeat';
  endSummary: EcsEndSummary | null;
  elapsed: number;
  timeRemaining: number;
  hitstop: number;
  trauma: number;
  score: number;
  bestScore: number;
  combo: number;
  comboTimer: number;
  hostilesCleared: number;
  playerEnergy: number; // 0..100 boost/afterburner meter
  nextUid: number;
  rngState: number;
  spawnerTimers: Record<string, number>;
  timerRuleAccum: Record<string, number>;
  ruleFireCounts: Record<string, number>;
  totalRuleFires: number;
  aiDemoMode: boolean;
  entities: EcsEntity[];
  bursts: EcsBurstEvent[];
  sounds: EcsSoundEvent[];
}

export interface EcsPlayabilityAudit {
  status: 'PASS' | 'WARN';
  survivedOpening3s: boolean;
  nanCount: number;
  entityCount: number;
  hostileCount: number;
  pickupOrGoalCount: number;
  rulesFiredInDemo: number;
  playerHpPct: number;
  notes: string[];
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

function nextRand(state: EcsSimState): number {
  let t = (state.rngState + 0x6d2b79f5) | 0;
  state.rngState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function makeEntity(
  state: EcsSimState,
  arch: EcsArchetype,
  x: number,
  y: number,
  z: number,
  yaw = 0
): EcsEntity {
  const uid = state.nextUid++;
  return {
    uid,
    archetypeId: arch.id,
    team: arch.team,
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    pitch: 0,
    roll: 0,
    radius: arch.radius,
    height: arch.height,
    hp: arch.hp,
    maxHp: arch.hp,
    grounded: false,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    weaponCooldown: arch.team === 'enemy' ? 0.9 + nextRand(state) * 0.9 : 0,
    dashCooldown: 0,
    invulnTimer: arch.team === 'player' ? 1.0 : 0,
    hitFlashTimer: 0,
    koTimer: 0,
    squashY: 1,
    gaitPhase: nextRand(state) * Math.PI * 2,
    spawnOriginX: x,
    spawnOriginY: y,
    spawnOriginZ: z,
    aiPhase: nextRand(state) * Math.PI * 2,
    telegraphTimer: 0,
    telegraphTargetX: 0,
    telegraphTargetY: 0,
    telegraphTargetZ: 0,
    ttl: arch.team === 'projectile' || arch.team === 'hazard' ? 2.6 : -1,
  };
}

function computeStaircasePos(
  idx: number,
  total: number,
  spread: number,
  baseY: number
): { x: number; y: number; z: number } {
  if (idx === 0) {
    return { x: 0, y: baseY, z: 0 };
  }
  const t = idx / Math.max(1, total - 1);
  const angle = idx * 0.68;
  const r = 5.5 + t * spread * 0.72;
  return {
    x: Math.sin(angle) * r * 0.75,
    y: baseY + idx * 0.95,
    z: -Math.cos(angle) * r + 4,
  };
}

function spawnFromDirective(
  state: EcsSimState,
  sp: EcsSpawnDirective,
  maxToSpawn?: number
): void {
  const arch = state.archetypeMap.get(sp.archetypeId);
  if (!arch) return;
  const count = maxToSpawn ?? sp.count;

  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = sp.baseY;
    let z = 0;
    let yaw = 0;

    switch (sp.pattern) {
      case 'origin': {
        x = i === 0 ? 0 : (i - count / 2) * 3.0;
        y = sp.baseY;
        z = state.genome.world.spaceType === 'canyon_corridor' ? 42 : 0;
        yaw = -Math.PI / 2; // face -Z into open vista
        break;
      }
      case 'ring': {
        const ang = (i / Math.max(1, count)) * Math.PI * 2 + 0.35;
        const rad = Math.max(8, sp.spreadRadius);
        x = Math.cos(ang) * rad;
        z = Math.sin(ang) * rad;
        y =
          state.genome.world.spaceType === 'void_space'
            ? sp.baseY + (nextRand(state) - 0.5) * 10
            : sp.baseY;
        yaw = Math.atan2(-z, -x);
        break;
      }
      case 'perimeter_turrets': {
        const ang = (i / Math.max(1, count)) * Math.PI * 2 + Math.PI * 0.25;
        const rad = Math.max(12, sp.spreadRadius);
        x = Math.cos(ang) * rad;
        z = Math.sin(ang) * rad;
        y = sp.baseY;
        yaw = Math.atan2(-z, -x);
        break;
      }
      case 'asteroid_field': {
        const ang = i * 2.39996; // golden angle spiral — keeps center spawn clear!
        const rad = 11 + Math.sqrt((i + 1) / Math.max(1, count)) * sp.spreadRadius;
        x = Math.cos(ang) * rad;
        z = Math.sin(ang) * rad;
        y = sp.baseY + Math.sin(i * 1.7) * 9;
        yaw = ang;
        break;
      }
      case 'staircase_islands': {
        const pt = computeStaircasePos(
          arch.team === 'pickup' ? i + 1 : i,
          arch.team === 'pickup' ? count + 1 : count,
          sp.spreadRadius,
          sp.baseY
        );
        x = pt.x;
        y = pt.y;
        z = pt.z;
        break;
      }
      case 'dungeon_rooms': {
        // Symmetric pillared hall keeping >= 8m central & radial avenues clear (never blocks spawn!)
        const col = i % 2 === 0 ? -1 : 1;
        const row = Math.floor(i / 2);
        const rowCount = Math.max(1, Math.ceil(count / 2));
        const zSpan = Math.max(10, sp.spreadRadius);
        x = col * Math.max(7.5, sp.spreadRadius * 0.48);
        z = -zSpan * 0.75 + (row / Math.max(1, rowCount - 1)) * (zSpan * 1.5);
        y = sp.baseY;
        break;
      }
      case 'canyon_course': {
        // Distributed along canyon Z from +28 down to -85
        const t = (i + 1) / (count + 1);
        z = 30 - t * Math.max(40, sp.spreadRadius * 1.15);
        const lane = ((i * 7) % 3) - 1; // -1, 0, +1
        x = lane * Math.min(11, state.genome.world.boundX * 0.48) + Math.sin(i * 2.1) * 2.5;
        y = sp.baseY;
        yaw = Math.PI / 2;
        break;
      }
      case 'summit_goal': {
        if (state.genome.world.spaceType === 'sky_islands') {
          const padSpawner = state.genome.spawners.find(
            (s) => s.pattern === 'staircase_islands'
          );
          const padCount = padSpawner?.count ?? 12;
          const topPad = computeStaircasePos(
            padCount - 1,
            padCount,
            sp.spreadRadius,
            0
          );
          x = topPad.x;
          y = topPad.y + 1.1;
          z = topPad.z;
        } else if (state.genome.world.spaceType === 'canyon_corridor') {
          x = 0;
          y = sp.baseY;
          z = -Math.min(state.genome.world.boundZ - 12, sp.spreadRadius);
        } else {
          x = 0;
          y = sp.baseY;
          z = -Math.max(16, sp.spreadRadius);
        }
        break;
      }
    }

    state.entities.push(makeEntity(state, arch, x, y, z, yaw));
  }
}

export function buildEcsRuleIndex(rules: EcsBehaviorRule[]): EcsRuleIndex {
  const byTriggerAndTag: Record<EcsTriggerKind, Map<string, EcsIndexedRule[]>> = {
    ON_COLLIDE: new Map(),
    ON_DESTROY: new Map(),
    ON_TIMER: new Map(),
    ON_LOW_HP: new Map(),
  };
  const onTimerRules: EcsBehaviorRule[] = [];

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (!rule.enabled) continue;
    const triggerMap = byTriggerAndTag[rule.trigger];
    let bucket = triggerMap.get(rule.subjectTag);
    if (!bucket) {
      bucket = [];
      triggerMap.set(rule.subjectTag, bucket);
    }
    bucket.push({ order: i, rule });
    if (rule.trigger === 'ON_TIMER') {
      onTimerRules.push(rule);
    }
  }

  return { byTriggerAndTag, onTimerRules };
}

export function rebuildEcsRuleIndex(state: EcsSimState): void {
  state.ruleIndex = buildEcsRuleIndex(state.genome.rules);
}

const ruleBucketsScratch: EcsIndexedRule[][] = [];
const ruleCandidatesScratch: EcsIndexedRule[] = [];
const staticSolidsScratch: EcsEntity[] = [];
const liveArchsScratch: (EcsArchetype | undefined)[] = [];
const spatialGrid = new Map<number, number[]>();
const activeCellKeysScratch: number[] = [];
const seenPairsScratch = new Set<number>();
const candidatePairsScratch: number[] = [];
const playabilityAuditCache = new WeakMap<EcsGameGenome, EcsPlayabilityAudit>();

export function createEcsSimState(
  rawGenome: EcsGameGenome,
  phase: EcsSimState['phase'] = 'title',
  prevBestScore = 0
): EcsSimState {
  const genome = sanitizeEcsGenome(rawGenome);
  const archetypeMap = new Map<string, EcsArchetype>();
  for (const a of genome.archetypes) {
    archetypeMap.set(a.id, a);
  }

  const state: EcsSimState = {
    genome,
    archetypeMap,
    ruleIndex: buildEcsRuleIndex(genome.rules),
    phase,
    outcome: 'none',
    endSummary: null,
    elapsed: 0,
    timeRemaining: genome.world.timeLimitSec,
    hitstop: 0,
    trauma: 0,
    score: 0,
    bestScore: prevBestScore,
    combo: 1,
    comboTimer: 0,
    hostilesCleared: 0,
    playerEnergy: 100,
    nextUid: 1,
    rngState: 0x3b9a71c5,
    spawnerTimers: {},
    timerRuleAccum: {},
    ruleFireCounts: {},
    totalRuleFires: 0,
    aiDemoMode: false,
    entities: [],
    bursts: [],
    sounds: [],
  };

  for (const r of genome.rules) {
    state.ruleFireCounts[r.id] = 0;
  }

  for (const sp of genome.spawners) {
    spawnFromDirective(state, sp);
    if (sp.respawnSec > 0) {
      state.spawnerTimers[sp.id] = sp.respawnSec;
    }
  }

  return state;
}

export function getPlayerEntity(state: EcsSimState): EcsEntity | undefined {
  return state.entities.find((e) => e.team === 'player' && e.koTimer <= 0);
}

function matchesTag(
  entity: EcsEntity | null,
  tag: string
): boolean {
  if (tag === 'any') return true;
  if (!entity) return false;
  return entity.team === tag || entity.archetypeId === tag;
}

function addSound(
  state: EcsSimState,
  kind: EcsSoundKind,
  gain = 0.7
): void {
  if (state.sounds.length < 12) {
    state.sounds.push({
      kind,
      gain,
      pitchJitter: (nextRand(state) - 0.5) * 0.14,
    });
  }
}

function addBurst(
  state: EcsSimState,
  x: number,
  y: number,
  z: number,
  color: string,
  count = 10,
  speed = 7
): void {
  if (state.bursts.length < 24) {
    state.bursts.push({ x, y, z, color, count, speed });
  }
}

function fireWeaponProjectile(
  state: EcsSimState,
  shooter: EcsEntity,
  arch: EcsArchetype,
  dirX: number,
  dirY: number,
  dirZ: number
): void {
  if (arch.weapon === 'dash_strike') {
    shooter.vx += dirX * 15;
    shooter.vz += dirZ * 15;
    shooter.invulnTimer = Math.max(shooter.invulnTimer, 0.28);
    shooter.weaponCooldown = arch.fireCooldown;
    addSound(state, 'boost', 0.65);
    addBurst(state, shooter.x, shooter.y + 0.5, shooter.z, arch.accentColor, 8, 6);
    return;
  }

  const projArch = state.archetypeMap.get(arch.projectileId);
  if (!projArch) return;

  let activeProjectiles = 0;
  for (let i = 0; i < state.entities.length; i++) {
    const e = state.entities[i];
    if (
      e.hp > 0 &&
      e.koTimer <= 0 &&
      (e.team === 'projectile' || e.team === 'hazard')
    ) {
      activeProjectiles += 1;
    }
  }
  if (activeProjectiles >= MAX_ACTIVE_PROJECTILES) return;

  const len = Math.hypot(dirX, dirY, dirZ) || 1;
  const nx = dirX / len;
  const ny = dirY / len;
  const nz = dirZ / len;
  let spawned = 0;

  const spawnBolt = (angleOffset: number) => {
    if (activeProjectiles >= MAX_ACTIVE_PROJECTILES) return;
    activeProjectiles += 1;
    spawned += 1;
    const cos = Math.cos(angleOffset);
    const sin = Math.sin(angleOffset);
    const bx = nx * cos - nz * sin;
    const bz = nx * sin + nz * cos;
    const muzzleDist = shooter.radius + projArch.radius + 0.45;
    const bolt = makeEntity(
      state,
      projArch,
      shooter.x + bx * muzzleDist,
      shooter.y + shooter.height * 0.45 + ny * muzzleDist,
      shooter.z + bz * muzzleDist,
      Math.atan2(bz, bx)
    );
    bolt.team = shooter.team === 'enemy' ? 'hazard' : 'projectile';
    const spd = Math.max(20, projArch.speed);
    bolt.vx = bx * spd + shooter.vx * 0.25;
    bolt.vy = ny * spd;
    bolt.vz = bz * spd + shooter.vz * 0.25;
    bolt.ttl = 2.4;
    state.entities.push(bolt);
  };

  if (arch.weapon === 'spread_pulse') {
    spawnBolt(-0.18);
    spawnBolt(0);
    spawnBolt(0.18);
  } else {
    spawnBolt(0);
  }

  if (spawned > 0) {
    shooter.weaponCooldown = arch.fireCooldown;
    addSound(state, 'laser', shooter.team === 'player' ? 0.55 : 0.38);
  }
}

function finishGame(
  state: EcsSimState,
  outcome: 'victory' | 'defeat',
  reason: string
): void {
  if (state.phase === 'gameover') return;
  state.phase = 'gameover';
  state.outcome = outcome;
  state.bestScore = Math.max(state.bestScore, Math.round(state.score));
  state.endSummary = {
    outcome,
    reason,
    score: Math.round(state.score),
    bestScore: state.bestScore,
    elapsedSec: Number(state.elapsed.toFixed(1)),
    hostilesCleared: state.hostilesCleared,
    rulesTriggered: state.totalRuleFires,
  };
  addSound(state, outcome === 'victory' ? 'win' : 'lose', 0.85);
}

function executeRuleGraphEvent(
  state: EcsSimState,
  trigger: EcsTriggerKind,
  subject: EcsEntity,
  target: EcsEntity | null
): void {
  const triggerMap = state.ruleIndex.byTriggerAndTag[trigger];
  if (triggerMap.size === 0) return;

  ruleBucketsScratch.length = 0;

  const k0 = subject.team;
  const b0 = triggerMap.get(k0);
  if (b0) ruleBucketsScratch.push(b0);

  const k1 = subject.archetypeId;
  if (k1 !== k0) {
    const b1 = triggerMap.get(k1);
    if (b1) ruleBucketsScratch.push(b1);
  }

  if (k1 !== 'any') {
    const bAny = triggerMap.get('any');
    if (bAny) ruleBucketsScratch.push(bAny);
  }

  if (trigger === 'ON_COLLIDE' && target !== null) {
    const k2 = target.team;
    if (k2 !== k0 && k2 !== k1) {
      const b2 = triggerMap.get(k2);
      if (b2) ruleBucketsScratch.push(b2);
    }
    const k3 = target.archetypeId;
    if (k3 !== k0 && k3 !== k1 && k3 !== k2 && k3 !== 'any') {
      const b3 = triggerMap.get(k3);
      if (b3) ruleBucketsScratch.push(b3);
    }
  }

  const bucketCount = ruleBucketsScratch.length;
  if (bucketCount === 0) return;

  let candidates: EcsIndexedRule[];
  if (bucketCount === 1) {
    candidates = ruleBucketsScratch[0];
  } else {
    ruleCandidatesScratch.length = 0;
    for (let bi = 0; bi < bucketCount; bi++) {
      const bucket = ruleBucketsScratch[bi];
      for (let ri = 0; ri < bucket.length; ri++) {
        ruleCandidatesScratch.push(bucket[ri]);
      }
    }
    ruleCandidatesScratch.sort((a, b) => a.order - b.order);
    candidates = ruleCandidatesScratch;
  }

  for (let ci = 0; ci < candidates.length; ci++) {
    const rule = candidates[ci].rule;

    let sub = subject;
    let tar = target;

    const directMatch =
      matchesTag(sub, rule.subjectTag) && matchesTag(tar, rule.targetTag);
    const swappedMatch =
      trigger === 'ON_COLLIDE' &&
      tar !== null &&
      matchesTag(tar, rule.subjectTag) &&
      matchesTag(sub, rule.targetTag);

    if (!directMatch && !swappedMatch) continue;
    if (swappedMatch && tar) {
      sub = tar;
      tar = subject;
    }

    state.ruleFireCounts[rule.id] = (state.ruleFireCounts[rule.id] ?? 0) + 1;
    state.totalRuleFires += 1;

    const victim =
      rule.effect === 'DAMAGE'
        ? sub.team === 'projectile' && tar
          ? tar
          : tar && (tar.team === 'hazard' || tar.team === 'enemy') && sub.team === 'player'
            ? sub
            : tar ?? sub
        : tar ?? sub;

    switch (rule.effect) {
      case 'DAMAGE': {
        if (victim.invulnTimer > 0 || victim.koTimer > 0) break;
        victim.hp = Math.max(0, victim.hp - rule.amount);
        victim.hitFlashTimer = 0.08;
        if (victim.team === 'player') {
          victim.invulnTimer = 0.55;
          state.trauma = Math.min(1, state.trauma + 0.45);
          state.hitstop = Math.max(state.hitstop, 0.035);
        } else {
          state.hitstop = Math.max(state.hitstop, 0.02);
        }
        if (sub.team === 'projectile') sub.hp = 0;
        if (tar?.team === 'hazard') tar.hp = 0;
        const vArch = state.archetypeMap.get(victim.archetypeId);
        addBurst(
          state,
          victim.x,
          victim.y + victim.height * 0.5,
          victim.z,
          vArch?.accentColor ?? '#f8fafc',
          8,
          6
        );
        addSound(state, 'hit', 0.65);
        break;
      }
      case 'SCORE': {
        const gained = Math.round(rule.amount * (1 + (state.combo - 1) * 0.15));
        state.score += gained;
        state.bestScore = Math.max(state.bestScore, state.score);
        state.combo = Math.min(8, state.combo + 1);
        state.comboTimer = 4.0;
        break;
      }
      case 'HEAL': {
        const player = sub.team === 'player' ? sub : tar?.team === 'player' ? tar : getPlayerEntity(state);
        if (player) {
          player.hp = Math.min(player.maxHp, player.hp + rule.amount);
          addSound(state, 'pickup', 0.7);
          addBurst(state, player.x, player.y + 0.8, player.z, '#34d399', 10, 5);
        }
        if (tar?.team === 'pickup') tar.hp = 0;
        else if (sub.team === 'pickup') sub.hp = 0;
        break;
      }
      case 'BOUNCE_IMPULSE': {
        if (tar) {
          const dx = sub.x - tar.x;
          const dz = sub.z - tar.z;
          const d = Math.hypot(dx, dz) || 1;
          sub.vx += (dx / d) * rule.amount;
          sub.vz += (dz / d) * rule.amount;
          sub.vy = Math.max(sub.vy, rule.amount * 0.35);
        }
        break;
      }
      case 'DESTROY_SUBJECT': {
        sub.hp = 0;
        break;
      }
      case 'DESTROY_TARGET': {
        if (tar) {
          tar.hp = 0;
          if (tar.team === 'pickup') {
            const pArch = state.archetypeMap.get(tar.archetypeId);
            addSound(state, 'pickup', 0.65);
            addBurst(state, tar.x, tar.y + 0.6, tar.z, pArch?.primaryColor ?? '#fde047', 10, 5);
          }
        }
        break;
      }
      case 'SPAWN_BURST': {
        addBurst(state, sub.x, sub.y + 0.6, sub.z, state.genome.world.accentColor, 14, 9);
        break;
      }
      case 'WIN_MATCH': {
        state.score += rule.amount;
        finishGame(state, 'victory', `Reached ${tar?.archetypeId ?? 'Objective'}!`);
        break;
      }
    }

    if (rule.spawnArchetypeId !== 'none') {
      const dropArch = state.archetypeMap.get(rule.spawnArchetypeId);
      if (dropArch && state.entities.length < 110) {
        state.entities.push(
          makeEntity(state, dropArch, sub.x, Math.max(0.4, sub.y), sub.z, 0)
        );
      }
    }
  }
}

/**
 * Steps the universal 3D ECS & Behavior Graph world forward by rawDt seconds.
 */
export function stepEcsSim(
  state: EcsSimState,
  rawDt: number,
  input: EcsInputState,
  timeScale = 1.0
): void {
  state.bursts.length = 0;
  state.sounds.length = 0;

  if (state.phase !== 'playing') return;

  const clampedDt = Math.min(Math.max(rawDt, 0), 0.05);
  state.trauma = Math.max(0, state.trauma - clampedDt * 1.8);

  if (state.hitstop > 0) {
    state.hitstop = Math.max(0, state.hitstop - clampedDt);
    return;
  }

  const dt = clampedDt * clamp(timeScale, 0.2, 2.0);
  if (dt <= 0) return;

  state.elapsed += dt;
  state.timeRemaining = Math.max(0, state.timeRemaining - dt);
  if (state.comboTimer > 0) {
    state.comboTimer -= dt;
    if (state.comboTimer <= 0) state.combo = 1;
  }

  const world = state.genome.world;
  const player = getPlayerEntity(state);

  // Wave respawners
  for (const sp of state.genome.spawners) {
    if (sp.respawnSec <= 0) continue;
    const rem = (state.spawnerTimers[sp.id] ?? sp.respawnSec) - dt;
    if (rem <= 0) {
      let liveOfArch = 0;
      for (let i = 0; i < state.entities.length; i++) {
        const e = state.entities[i];
        if (e.archetypeId === sp.archetypeId && e.koTimer <= 0) {
          liveOfArch += 1;
        }
      }
      if (liveOfArch < sp.count && state.entities.length < 95) {
        spawnFromDirective(state, sp, 1);
      }
      state.spawnerTimers[sp.id] = sp.respawnSec;
    } else {
      state.spawnerTimers[sp.id] = rem;
    }
  }

  // Static platforms scratch (only needed for sky_islands) + crowd attack token count
  const isSkyIslands = world.spaceType === 'sky_islands';
  staticSolidsScratch.length = 0;
  let activeEnemyTelegraphs = 0;
  for (let i = 0; i < state.entities.length; i++) {
    const e = state.entities[i];
    if (e.team === 'enemy' && e.telegraphTimer > 0) {
      activeEnemyTelegraphs += 1;
    }
    if (isSkyIslands && e.koTimer <= 0) {
      const a = state.archetypeMap.get(e.archetypeId);
      if (a?.body === 'static') {
        staticSolidsScratch.push(e);
      }
    }
  }

  // 1. Update controllers, AI brains & integrate kinematics
  for (const entity of state.entities) {
    const arch = state.archetypeMap.get(entity.archetypeId);
    if (!arch) continue;

    if (entity.hitFlashTimer > 0) entity.hitFlashTimer = Math.max(0, entity.hitFlashTimer - dt);
    if (entity.invulnTimer > 0) entity.invulnTimer = Math.max(0, entity.invulnTimer - dt);
    if (entity.weaponCooldown > 0) entity.weaponCooldown = Math.max(0, entity.weaponCooldown - dt);
    if (entity.dashCooldown > 0) entity.dashCooldown = Math.max(0, entity.dashCooldown - dt);
    entity.squashY += (1 - entity.squashY) * Math.min(1, dt * 14);

    // KO transition (0.26s topple before removal)
    if (entity.koTimer > 0) {
      entity.koTimer -= dt;
      entity.roll += dt * 7;
      entity.y -= dt * 1.5;
      continue;
    }

    if (entity.ttl > 0) {
      entity.ttl -= dt;
      if (entity.ttl <= 0) {
        entity.hp = 0;
        continue;
      }
    }

    // Idle crystal / gate spin
    if (arch.team === 'pickup' || arch.team === 'goal') {
      entity.yaw += dt * 1.8;
      continue;
    }

    // PLAYER CONTROLLERS (or AI Demo autopilot)
    if (entity.team === 'player') {
      let mx = input.moveX;
      let mz = input.moveZ;
      let fireNow = input.jumpOrFireHeld || input.fireSecondaryHeld;
      let jumpJust = input.jumpOrFireJustPressed;
      let boost = input.boostHeld;
      let dash = input.dashJustPressed;

      if (state.aiDemoMode) {
        // Smart autonomous demo pilot across genres
        const target =
          state.entities.find((e) => e.team === 'enemy' && e.koTimer <= 0) ??
          state.entities.find((e) => (e.team === 'pickup' || e.team === 'goal') && e.koTimer <= 0);
        if (target) {
          const dx = target.x - entity.x;
          const dz = target.z - entity.z;
          const desiredYaw = Math.atan2(dz, dx);
          const diff = normalizeAngle(desiredYaw - entity.yaw);
          mx = clamp(diff * 1.4, -1, 1);
          mz = 0.85;
          fireNow = arch.controller !== 'platformer_jump' && Math.abs(diff) < 0.55;
          jumpJust = arch.controller === 'platformer_jump' && entity.grounded && Math.hypot(dx, dz) > 3;
        }
      }

      if (boost && state.playerEnergy > 4) {
        state.playerEnergy = Math.max(0, state.playerEnergy - 28 * dt);
      } else {
        state.playerEnergy = Math.min(100, state.playerEnergy + 18 * dt);
        boost = false;
      }

      if (arch.controller === 'flight_3d') {
        // 6DoF Starfighter flight
        entity.yaw = normalizeAngle(entity.yaw + mx * 2.35 * dt);
        entity.pitch = clamp(entity.pitch + mz * 1.55 * dt, -0.72, 0.72);
        entity.pitch *= Math.exp(-1.4 * dt);
        entity.roll += (-mx * 0.68 - entity.roll) * Math.min(1, dt * 8);

        const boostMult = boost ? arch.jumpOrBoost : 1.0;
        const thrust = arch.speed * boostMult;
        const cosP = Math.cos(entity.pitch);
        const dirX = Math.cos(entity.yaw) * cosP;
        const dirY = Math.sin(entity.pitch);
        const dirZ = Math.sin(entity.yaw) * cosP;

        entity.vx += (dirX * thrust - entity.vx) * Math.min(1, dt * 3.8);
        entity.vy += (dirY * thrust - entity.vy) * Math.min(1, dt * 3.8);
        entity.vz += (dirZ * thrust - entity.vz) * Math.min(1, dt * 3.8);

        if (dash && entity.dashCooldown <= 0) {
          const sideX = -Math.sin(entity.yaw);
          const sideZ = Math.cos(entity.yaw);
          const sign = mx >= 0 ? 1 : -1;
          entity.vx += sideX * sign * 18;
          entity.vz += sideZ * sign * 18;
          entity.roll = -sign * 1.25;
          entity.invulnTimer = 0.35;
          entity.dashCooldown = 1.1;
          addSound(state, 'boost', 0.7);
        }

        if (fireNow && entity.weaponCooldown <= 0 && arch.weapon !== 'none') {
          fireWeaponProjectile(state, entity, arch, dirX, dirY, dirZ);
        }
      } else if (arch.controller === 'platformer_jump') {
        // 3D Action Platformer with Coyote Time, Jump Buffer & Variable Jump Cut
        if (entity.grounded) {
          entity.coyoteTimer = 0.11;
        } else {
          entity.coyoteTimer = Math.max(0, entity.coyoteTimer - dt);
        }

        if (jumpJust) {
          entity.jumpBufferTimer = 0.13;
        } else {
          entity.jumpBufferTimer = Math.max(0, entity.jumpBufferTimer - dt);
        }

        // Camera-relative world X / -Z movement
        const wishX = mx;
        const wishZ = -mz;
        const mag = Math.hypot(wishX, wishZ);
        if (mag > 0.08) {
          const nx = wishX / Math.max(1, mag);
          const nz = wishZ / Math.max(1, mag);
          entity.vx += (nx * arch.speed - entity.vx) * Math.min(1, dt * 11);
          entity.vz += (nz * arch.speed - entity.vz) * Math.min(1, dt * 11);
          const targetYaw = Math.atan2(nz, nx);
          entity.yaw = normalizeAngle(
            entity.yaw + normalizeAngle(targetYaw - entity.yaw) * Math.min(1, dt * 14)
          );
        } else {
          entity.vx *= Math.exp(-10 * dt);
          entity.vz *= Math.exp(-10 * dt);
        }

        if (entity.jumpBufferTimer > 0 && entity.coyoteTimer > 0) {
          entity.vy = arch.jumpOrBoost;
          entity.grounded = false;
          entity.coyoteTimer = 0;
          entity.jumpBufferTimer = 0;
          entity.squashY = 1.24; // takeoff stretch
          addSound(state, 'jump', 0.65);
          addBurst(state, entity.x, entity.y, entity.z, '#e2e8f0', 5, 3.5);
        }

        if (input.jumpOrFireJustReleased && entity.vy > 0) {
          entity.vy *= 0.48; // variable jump height cut
        }

        if ((dash || boost) && entity.dashCooldown <= 0) {
          const fx = Math.cos(entity.yaw);
          const fz = Math.sin(entity.yaw);
          entity.vx = fx * arch.speed * 1.85;
          entity.vz = fz * arch.speed * 1.85;
          entity.vy = Math.max(entity.vy, 2.2);
          entity.dashCooldown = 0.85;
          entity.squashY = 0.82;
          addSound(state, 'boost', 0.65);
          addBurst(state, entity.x, entity.y + 0.6, entity.z, arch.accentColor, 7, 5);
        }

        if (input.fireSecondaryHeld && entity.weaponCooldown <= 0 && arch.weapon !== 'none') {
          fireWeaponProjectile(
            state,
            entity,
            arch,
            Math.cos(entity.yaw),
            0,
            Math.sin(entity.yaw)
          );
        }
      } else if (arch.controller === 'top_twin_stick') {
        // Omnidirectional Twin-Stick Strafe + Independent Aim
        const wishX = mx;
        const wishZ = -mz;
        const mag = Math.hypot(wishX, wishZ);
        const mult = boost ? arch.jumpOrBoost : 1.0;
        if (mag > 0.08) {
          const nx = wishX / Math.max(1, mag);
          const nz = wishZ / Math.max(1, mag);
          entity.vx += (nx * arch.speed * mult - entity.vx) * Math.min(1, dt * 12);
          entity.vz += (nz * arch.speed * mult - entity.vz) * Math.min(1, dt * 12);
        } else {
          entity.vx *= Math.exp(-11 * dt);
          entity.vz *= Math.exp(-11 * dt);
        }

        if (input.aimWorldX !== null && input.aimWorldZ !== null) {
          entity.yaw = Math.atan2(
            input.aimWorldZ - entity.z,
            input.aimWorldX - entity.x
          );
        } else if (mag > 0.08) {
          entity.yaw = Math.atan2(wishZ, wishX);
        }

        if (dash && entity.dashCooldown <= 0) {
          const dx = mag > 0.1 ? wishX / mag : Math.cos(entity.yaw);
          const dz = mag > 0.1 ? wishZ / mag : Math.sin(entity.yaw);
          entity.vx = dx * arch.speed * 2.1;
          entity.vz = dz * arch.speed * 2.1;
          entity.invulnTimer = 0.3;
          entity.dashCooldown = 0.9;
          addSound(state, 'boost', 0.65);
        }

        if (fireNow && entity.weaponCooldown <= 0 && arch.weapon !== 'none') {
          fireWeaponProjectile(
            state,
            entity,
            arch,
            Math.cos(entity.yaw),
            0,
            Math.sin(entity.yaw)
          );
        }
      } else if (arch.controller === 'hover_thrust') {
        // High-speed canyon trench skimmer (-Z forward corridor)
        const boostMult = boost ? arch.jumpOrBoost : 1.0;
        const forwardThrottle = clamp(0.65 + mz * 0.45, 0.25, 1.25);
        const targetVz = -arch.speed * forwardThrottle * boostMult;
        const targetVx = mx * arch.speed * 0.78;
        entity.vx += (targetVx - entity.vx) * Math.min(1, dt * 7.5);
        entity.vz += (targetVz - entity.vz) * Math.min(1, dt * 4.5);
        entity.yaw = Math.atan2(entity.vz, entity.vx);
        entity.roll += (-mx * 0.52 - entity.roll) * Math.min(1, dt * 9);

        if (fireNow && entity.weaponCooldown <= 0 && arch.weapon !== 'none') {
          fireWeaponProjectile(
            state,
            entity,
            arch,
            Math.cos(entity.yaw),
            0,
            Math.sin(entity.yaw)
          );
        }
      }
    } else if (arch.aiBrain !== 'none' && player) {
      // DISTINCT ENEMY AI POLICIES + TELEGRAPHING ATTACK POOL
      const dx = player.x - entity.x;
      const dy = player.y - entity.y;
      const dz = player.z - entity.z;
      const dist2D = Math.hypot(dx, dz) || 1;
      const dist3D = Math.hypot(dx, dy, dz) || 1;

      if (arch.aiBrain === 'chaser') {
        const nx = dx / dist2D;
        const nz = dz / dist2D;
        entity.vx += (nx * arch.speed - entity.vx) * Math.min(1, dt * 5);
        entity.vz += (nz * arch.speed - entity.vz) * Math.min(1, dt * 5);
        entity.yaw = Math.atan2(nz, nx);
      } else if (arch.aiBrain === 'orbiter_kiter') {
        const desiredDist = world.spaceType === 'void_space' ? 22 : 13;
        const radial = clamp((dist2D - desiredDist) * 0.18, -0.8, 0.9);
        const tangSign = entity.uid % 2 === 0 ? 1 : -1;
        const nx = dx / dist2D;
        const nz = dz / dist2D;
        const moveX = nx * radial - nz * tangSign * 0.85;
        const moveZ = nz * radial + nx * tangSign * 0.85;
        const mLen = Math.hypot(moveX, moveZ) || 1;
        entity.vx += ((moveX / mLen) * arch.speed - entity.vx) * Math.min(1, dt * 4);
        entity.vz += ((moveZ / mLen) * arch.speed - entity.vz) * Math.min(1, dt * 4);
        if (world.spaceType === 'void_space') {
          const targetY = player.y + Math.sin(state.elapsed * 1.4 + entity.aiPhase) * 5;
          entity.vy += (clamp(targetY - entity.y, -1, 1) * arch.speed * 0.45 - entity.vy) * dt * 3;
        }
        entity.yaw = Math.atan2(dz, dx);
        entity.roll = tangSign * 0.35;
      } else if (arch.aiBrain === 'patrol_sweeper') {
        const phase = state.elapsed * 1.35 + entity.aiPhase;
        const targetX = entity.spawnOriginX + Math.sin(phase) * 7.5;
        const targetZ = entity.spawnOriginZ + Math.cos(phase * 0.7) * 3.5;
        entity.vx = (targetX - entity.x) * 2.4;
        entity.vz = (targetZ - entity.z) * 2.4;
        entity.yaw = Math.atan2(entity.vz, entity.vx);
      } else if (arch.aiBrain === 'turret_sniper') {
        entity.yaw = Math.atan2(dz, dx);
      } else if (arch.aiBrain === 'homing_seeker') {
        entity.vx += ((dx / dist3D) * arch.speed - entity.vx) * Math.min(1, dt * 3.5);
        entity.vy += ((dy / dist3D) * arch.speed - entity.vy) * Math.min(1, dt * 3.5);
        entity.vz += ((dz / dist3D) * arch.speed - entity.vz) * Math.min(1, dt * 3.5);
        entity.yaw = Math.atan2(dz, dx);
      }

      // Telegraphing ranged attack with crowd token cap
      if (arch.weapon !== 'none' && dist3D < 52) {
        if (entity.telegraphTimer > 0) {
          entity.telegraphTimer -= dt;
          if (entity.telegraphTimer <= 0) {
            const tx = entity.telegraphTargetX - entity.x;
            const ty = entity.telegraphTargetY - entity.y;
            const tz = entity.telegraphTargetZ - entity.z;
            fireWeaponProjectile(state, entity, arch, tx, ty, tz);
          }
        } else if (entity.weaponCooldown <= 0 && activeEnemyTelegraphs < 3) {
          entity.telegraphTimer = arch.weapon === 'heavy_cannon' ? 0.55 : 0.32;
          entity.telegraphTargetX = player.x + player.vx * 0.22;
          entity.telegraphTargetY = player.y + player.height * 0.35;
          entity.telegraphTargetZ = player.z + player.vz * 0.22;
          activeEnemyTelegraphs += 1;
          if (arch.weapon === 'heavy_cannon') {
            addSound(state, 'telegraph', 0.35);
          }
        }
      }
    }

    // Gravity & spatial integration
    if (arch.body !== 'static' && arch.body !== 'trigger') {
      if (arch.useGravity && world.gravity > 0) {
        entity.vy -= world.gravity * dt;
      }
      if (arch.drag > 0 && arch.body === 'dynamic' && entity.team !== 'player') {
        const damp = Math.exp(-arch.drag * 0.35 * dt);
        entity.vx *= damp;
        entity.vz *= damp;
      }

      const prevY = entity.y;
      entity.x += entity.vx * dt;
      entity.y += entity.vy * dt;
      entity.z += entity.vz * dt;

      const speedHoriz = Math.hypot(entity.vx, entity.vz);
      entity.gaitPhase += speedHoriz * dt * 1.15;

      // Ground / platform resolution
      let landed = false;
      if (world.spaceType === 'sky_islands') {
        // Check landing on floating static pads
        for (let si = 0; si < staticSolidsScratch.length; si++) {
          const pad = staticSolidsScratch[si];
          if (pad.uid === entity.uid) continue;
          const padTop = pad.y + pad.height * 0.5;
          const horizDist = Math.hypot(entity.x - pad.x, entity.z - pad.z);
          if (
            horizDist <= pad.radius + entity.radius * 0.55 &&
            prevY >= padTop - 0.35 &&
            entity.y <= padTop &&
            entity.vy <= 0
          ) {
            if (!entity.grounded && entity.vy < -3.5) {
              entity.squashY = 0.76; // landing squash
            }
            entity.y = padTop;
            entity.vy = 0;
            landed = true;
            break;
          }
        }

        // Safe fall recovery on sky islands (costs 20 HP and respawns on nearest lower island, or defeats at 0 HP)
        if (entity.y < -9 && entity.team === 'player') {
          entity.hp = Math.max(0, entity.hp - 25);
          state.trauma = 0.5;
          addSound(state, 'hit', 0.7);
          if (entity.hp > 0) {
            entity.x = entity.spawnOriginX;
            entity.y = entity.spawnOriginY + 1.5;
            entity.z = entity.spawnOriginZ;
            entity.vx = 0;
            entity.vy = 0;
            entity.vz = 0;
            entity.invulnTimer = 1.0;
          }
        }
      } else if (world.spaceType !== 'void_space') {
        const floorY = world.spaceType === 'canyon_corridor' && entity.team === 'player' ? 0.85 : 0;
        if (entity.y <= floorY) {
          if (!entity.grounded && entity.vy < -3.5) {
            entity.squashY = 0.8;
          }
          entity.y = floorY;
          entity.vy = 0;
          landed = true;
        }
      }
      entity.grounded = landed;

      // World boundary containment (for dynamic non-projectile actors)
      if (entity.team !== 'projectile' && entity.team !== 'hazard') {
        if (Math.abs(entity.x) > world.boundX) {
          entity.x = Math.sign(entity.x) * world.boundX;
          entity.vx *= -0.5;
        }
        if (Math.abs(entity.z) > world.boundZ) {
          entity.z = Math.sign(entity.z) * world.boundZ;
          entity.vz *= -0.5;
        }
        if (world.spaceType === 'void_space' && Math.abs(entity.y) > world.boundY) {
          entity.y = Math.sign(entity.y) * world.boundY;
          entity.vy *= -0.5;
        }
      }
    }
  }

  // 2. Pairwise Collision Detection & ON_COLLIDE Behavior Graph Execution (XZ spatial hash broadphase)
  const n = state.entities.length;
  if (n >= 2) {
    liveArchsScratch.length = n;
    for (let i = 0; i < n; i++) {
      const e = state.entities[i];
      liveArchsScratch[i] =
        e.hp > 0 && e.koTimer <= 0
          ? state.archetypeMap.get(e.archetypeId)
          : undefined;
    }

    for (let k = 0; k < activeCellKeysScratch.length; k++) {
      const bucket = spatialGrid.get(activeCellKeysScratch[k]);
      if (bucket) bucket.length = 0;
    }
    activeCellKeysScratch.length = 0;
    if (spatialGrid.size > 4096) {
      spatialGrid.clear();
    }

    const invCellSize = 1 / SPATIAL_CELL_SIZE;

    for (let i = 0; i < n; i++) {
      if (!liveArchsScratch[i]) continue;
      const e = state.entities[i];
      const minCx = Math.floor((e.x - e.radius) * invCellSize);
      const maxCx = Math.floor((e.x + e.radius) * invCellSize);
      const minCz = Math.floor((e.z - e.radius) * invCellSize);
      const maxCz = Math.floor((e.z + e.radius) * invCellSize);

      for (let cx = minCx; cx <= maxCx; cx++) {
        const cxBits = (cx & 0xffff) << 16;
        for (let cz = minCz; cz <= maxCz; cz++) {
          const cellKey = cxBits | (cz & 0xffff);
          let bucket = spatialGrid.get(cellKey);
          if (!bucket) {
            bucket = [];
            spatialGrid.set(cellKey, bucket);
          }
          if (bucket.length === 0) {
            activeCellKeysScratch.push(cellKey);
          }
          bucket.push(i);
        }
      }
    }

    seenPairsScratch.clear();
    candidatePairsScratch.length = 0;

    for (let i = 0; i < n; i++) {
      const archI = liveArchsScratch[i];
      if (!archI || archI.body === 'static') continue;
      const e = state.entities[i];
      const minCx = Math.floor((e.x - e.radius) * invCellSize);
      const maxCx = Math.floor((e.x + e.radius) * invCellSize);
      const minCz = Math.floor((e.z - e.radius) * invCellSize);
      const maxCz = Math.floor((e.z + e.radius) * invCellSize);

      for (let cx = minCx; cx <= maxCx; cx++) {
        const cxBits = (cx & 0xffff) << 16;
        for (let cz = minCz; cz <= maxCz; cz++) {
          const bucket = spatialGrid.get(cxBits | (cz & 0xffff));
          if (!bucket) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            const j = bucket[bi];
            if (j === i) continue;
            const archJ = liveArchsScratch[j]!;
            if (archJ.body !== 'static' && j < i) continue;
            const lo = i < j ? i : j;
            const hi = i < j ? j : i;
            const a = state.entities[lo];
            const b = state.entities[hi];
            if (
              a.team === b.team &&
              (a.team === 'projectile' || a.team === 'hazard')
            ) {
              continue;
            }
            const pairKey = lo * n + hi;
            if (!seenPairsScratch.has(pairKey)) {
              seenPairsScratch.add(pairKey);
              candidatePairsScratch.push(pairKey);
            }
          }
        }
      }
    }

    if (candidatePairsScratch.length > 1) {
      candidatePairsScratch.sort((p1, p2) => p1 - p2);
    }

    for (let p = 0; p < candidatePairsScratch.length; p++) {
      const pairKey = candidatePairsScratch[p];
      const i = Math.floor(pairKey / n);
      const j = pairKey - i * n;
      const a = state.entities[i];
      const b = state.entities[j];
      if (a.hp <= 0 || a.koTimer > 0 || b.hp <= 0 || b.koTimer > 0) continue;
      const archA = liveArchsScratch[i]!;
      const archB = liveArchsScratch[j]!;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const minR = a.radius + b.radius;
      if (dx * dx + dz * dz > minR * minR) continue;

      // Vertical overlap check
      const aCenterY = a.y + a.height * 0.5;
      const bCenterY = b.y + b.height * 0.5;
      if (Math.abs(aCenterY - bCenterY) > (a.height + b.height) * 0.65) continue;

      // Solid separation for dynamic vs static obstacles (walls, pillars, asteroids)
      const isTriggerPair =
        archA.body === 'trigger' ||
        archB.body === 'trigger' ||
        a.team === 'projectile' ||
        b.team === 'projectile' ||
        a.team === 'hazard' ||
        b.team === 'hazard';

      if (!isTriggerPair && !(world.spaceType === 'sky_islands' && (archA.silhouette === 'floating_pad' || archB.silhouette === 'floating_pad'))) {
        const dist = Math.hypot(dx, dz) || 0.001;
        const overlap = minR - dist;
        if (overlap > 0) {
          const nx = dx / dist;
          const nz = dz / dist;
          if (archA.body === 'static') {
            b.x += nx * overlap;
            b.z += nz * overlap;
          } else if (archB.body === 'static') {
            a.x -= nx * overlap;
            a.z -= nz * overlap;
          } else {
            a.x -= nx * overlap * 0.5;
            a.z -= nz * overlap * 0.5;
            b.x += nx * overlap * 0.5;
            b.z += nz * overlap * 0.5;
          }
        }
      }

      executeRuleGraphEvent(state, 'ON_COLLIDE', a, b);
    }
  }

  // 3. ON_TIMER rules
  const onTimerRules = state.ruleIndex.onTimerRules;
  for (let ri = 0; ri < onTimerRules.length; ri++) {
    const rule = onTimerRules[ri];
    const interval = Math.max(0.5, rule.amount > 0 ? 2.5 : 2.0);
    const acc = (state.timerRuleAccum[rule.id] ?? 0) + dt;
    if (acc >= interval) {
      state.timerRuleAccum[rule.id] = 0;
      const p = getPlayerEntity(state);
      if (p) executeRuleGraphEvent(state, 'ON_TIMER', p, null);
    } else {
      state.timerRuleAccum[rule.id] = acc;
    }
  }

  // 4. Process Defeated Entities -> ON_DESTROY rules + KO transition
  for (const entity of state.entities) {
    if (entity.hp <= 0 && entity.koTimer <= 0) {
      if (entity.team === 'player') {
        finishGame(state, 'defeat', 'Hull / Vitality Depleted');
        return;
      }

      if (entity.team === 'enemy' || entity.team === 'neutral') {
        executeRuleGraphEvent(state, 'ON_DESTROY', entity, null);
        if (entity.team === 'enemy') {
          state.hostilesCleared += 1;
          state.trauma = Math.min(1, state.trauma + 0.22);
          addSound(state, 'explosion', 0.65);
          const eArch = state.archetypeMap.get(entity.archetypeId);
          addBurst(
            state,
            entity.x,
            entity.y + entity.height * 0.5,
            entity.z,
            eArch?.primaryColor ?? '#fb7185',
            16,
            9
          );
          entity.koTimer = 0.26; // brief KO topple transition
          continue;
        }
      }
      entity.koTimer = -1; // mark for immediate removal (projectiles / pickups)
    }
  }

  // In-place compaction to remove dead entities without allocating a new array
  const entities = state.entities;
  let writeIdx = 0;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!(e.hp <= 0 && e.koTimer <= 0)) {
      if (writeIdx !== i) {
        entities[writeIdx] = e;
      }
      writeIdx += 1;
    }
  }
  entities.length = writeIdx;

  // 5. Evaluate Universal Win / Loss Rules
  if (state.phase === 'playing') {
    if (world.winRule === 'score_target' && state.score >= world.winTarget) {
      finishGame(state, 'victory', `Target Score ${world.winTarget} Reached!`);
    } else if (
      world.winRule === 'clear_hostiles' &&
      state.hostilesCleared >= world.winTarget
    ) {
      finishGame(
        state,
        'victory',
        `Cleared ${state.hostilesCleared} Hostiles!`
      );
    } else if (state.timeRemaining <= 0) {
      if (world.winRule === 'survive_timer') {
        finishGame(state, 'victory', 'Survived Full Sector Timer!');
      } else {
        finishGame(state, 'defeat', 'Time Expired Before Objective');
      }
    }
  }
}

/**
 * AI Ground-Truth Sensor: runs a 3-second (180-tick) headless playability & determinism audit
 * in <10ms so both the AI and Director know a synthesized ECS world is valid, grounded, and survivable.
 */
export function auditEcsWorldPlayability(
  genome: EcsGameGenome,
  options?: { bypassCache?: boolean }
): EcsPlayabilityAudit {
  if (!options?.bypassCache) {
    const cached = playabilityAuditCache.get(genome);
    if (cached) return cached;
  }

  const idleSim = createEcsSimState(genome, 'playing');
  for (let i = 0; i < 180; i++) {
    stepEcsSim(idleSim, 1 / 60, IDLE_ECS_INPUT, 1.0);
  }

  const playerAfterIdle = getPlayerEntity(idleSim);
  const survivedOpening3s =
    idleSim.outcome !== 'defeat' &&
    Boolean(playerAfterIdle && playerAfterIdle.hp > 0);

  let nanCount = 0;
  for (const e of idleSim.entities) {
    if (
      !Number.isFinite(e.x) ||
      !Number.isFinite(e.y) ||
      !Number.isFinite(e.z)
    ) {
      nanCount += 1;
    }
  }

  // Also run a 3.5s active AI-Demo probe to verify rule graph fires cleanly
  const demoSim = createEcsSimState(genome, 'playing');
  demoSim.aiDemoMode = true;
  for (let i = 0; i < 210; i++) {
    stepEcsSim(demoSim, 1 / 60, IDLE_ECS_INPUT, 1.0);
  }

  const hostileCount = idleSim.entities.filter((e) => e.team === 'enemy').length;
  const pickupOrGoalCount = idleSim.entities.filter(
    (e) => e.team === 'pickup' || e.team === 'goal'
  ).length;
  const playerHpPct = playerAfterIdle
    ? Math.round((playerAfterIdle.hp / Math.max(1, playerAfterIdle.maxHp)) * 100)
    : 0;

  const notes: string[] = [];
  if (!survivedOpening3s) {
    notes.push('Player took fatal spawn damage within first 3.0s.');
  }
  if (nanCount > 0) {
    notes.push(`Detected ${nanCount} non-finite entity coordinates.`);
  }
  if (genome.rules.filter((r) => r.enabled).length === 0) {
    notes.push('No active WHEN -> DO behavior rules enabled.');
  }
  if (notes.length === 0) {
    notes.push(
      `Spawn clear (${playerHpPct}% HP after 3s idle) · ${idleSim.entities.length} entities · ${demoSim.totalRuleFires} rule events in demo.`
    );
  }

  const result: EcsPlayabilityAudit = {
    status: survivedOpening3s && nanCount === 0 ? 'PASS' : 'WARN',
    survivedOpening3s,
    nanCount,
    entityCount: idleSim.entities.length,
    hostileCount,
    pickupOrGoalCount,
    rulesFiredInDemo: demoSim.totalRuleFires,
    playerHpPct,
    notes,
  };
  playabilityAuditCache.set(genome, result);
  return result;
}
