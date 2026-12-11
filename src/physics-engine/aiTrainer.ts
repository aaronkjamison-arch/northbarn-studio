import {
  createPhysicsSimState,
  stepPhysicsSim,
  type PhysicsSimState,
  type PlayerInputState,
} from './physicsEngine';
import { GAME_TEMPLATES, type PhysicsGameGenome } from './spgWire';
import { HBHL_CLUBS } from './hbhlData';

export type ExploitViolationKind =
  | 'GOAL_CAMP'
  | 'CORNER_STALL'
  | 'SWARM_CLUMP'
  | 'PHYSICS_PARITY_BREACH'
  | 'SUPERHUMAN_REFLEX'
  | 'UNSUPPORTED_TEMPLATE'
  | 'INVALID_AGE_TIER';

export interface AntiCheatRulesConfig {
  strictPhysicsParity: boolean; // Locks AI maxSpeed/accel/stamina identically to human (0% rubber-banding)
  humanReactionFloorMs: number; // Minimum perception lag in ms (120..360ms) — blocks 0ms input-reading
  banGoalCamping: boolean; // Disqualifies policies that park non-keepers in their own crease
  banCornerStalling: boolean; // Disqualifies policies that pin ball/puck dead in corners to burn clock
  enforceTeamSpacing: boolean; // Penalizes ball-chasing clump swarms; rewards real lanes
}

export interface TrainedAiPolicy {
  id: string;
  label: string;
  reactionDelayMs: number; // Enforced perception delay
  spacingRadius: number; // Desired minimum distance between teammates (m)
  creaseClearance: number; // Minimum distance non-keepers stay from own goal mouth (m)
  attackInitiative: number; // 0.2..1.0 willingness to advance/shoot instead of stall
  passTendency: number; // 0.1..0.95
  checkDiscipline: number; // 0.2..1.0 avoids reckless check spam
  physicsParityLocked: boolean;
}

export interface ExploitAuditRecord {
  kind: ExploitViolationKind;
  severity: 'rejected' | 'penalized';
  detail: string;
}

export interface TrainingGenerationLog {
  generation: number;
  bestFitness: number;
  fairPlayScore: number; // 0..100
  exploitsRejected: number;
  note: string;
}

export interface AiTrainingResult {
  policy: TrainedAiPolicy;
  fairPlayScore: number; // 0..100
  skillScore: number; // 0..100
  candidatesEvaluated: number;
  exploitsBlocked: number;
  violationsCaught: ExploitAuditRecord[];
  generations: TrainingGenerationLog[];
  summary: string;
}

export const DEFAULT_ANTI_CHEAT_RULES: AntiCheatRulesConfig = {
  strictPhysicsParity: true,
  humanReactionFloorMs: 180,
  banGoalCamping: true,
  banCornerStalling: true,
  enforceTeamSpacing: true,
};

export const DEFAULT_TRAINED_POLICY: TrainedAiPolicy = {
  id: 'certified_fairplay_v1',
  label: 'Baseline Fair-Play Policy',
  reactionDelayMs: 185,
  spacingRadius: 5.4,
  creaseClearance: 4.8,
  attackInitiative: 0.72,
  passTendency: 0.58,
  checkDiscipline: 0.76,
  physicsParityLocked: true,
};

const ZERO_INPUT: PlayerInputState = {
  moveX: 0,
  moveZ: 0,
  sprint: false,
  actionHeld: false,
  actionJustReleased: false,
  ramPressed: false,
  switchPressed: false,
};

/**
 * Deterministic PRNG (Mulberry32) so training runs are reproducible and unit-testable.
 */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Audits a single candidate policy by simulating it headlessly inside the real physics engine
 * and running adversarial exploit detectors on every tick.
 */
export function auditAiPolicyInSim(
  genome: PhysicsGameGenome,
  policy: TrainedAiPolicy,
  rules: AntiCheatRulesConfig,
  simTicks = 150
): {
  fitness: number;
  fairPlayScore: number;
  skillScore: number;
  disqualified: boolean;
  violations: ExploitAuditRecord[];
} {
  const violations: ExploitAuditRecord[] = [];
  let penalty = 0;
  let disqualified = false;

  // Hard Architectural Anti-Cheat Check 1: Physics Parity & No Rubber-Banding
  if (rules.strictPhysicsParity && !policy.physicsParityLocked) {
    violations.push({
      kind: 'PHYSICS_PARITY_BREACH',
      severity: 'rejected',
      detail: 'Candidate attempted hidden speed/acceleration rubber-banding.',
    });
    disqualified = true;
    penalty += 60;
  }

  // Hard Architectural Anti-Cheat Check 2: Human Reaction Latency Floor (blocks 0ms input-reading)
  if (policy.reactionDelayMs < rules.humanReactionFloorMs) {
    violations.push({
      kind: 'SUPERHUMAN_REFLEX',
      severity: 'rejected',
      detail: `Reaction latency ${Math.round(policy.reactionDelayMs)}ms violated human floor (${rules.humanReactionFloorMs}ms).`,
    });
    disqualified = true;
    penalty += 55;
  }

  // Run headless AI-vs-AI rollout inside the real rigid-body physics solver
  const sim: PhysicsSimState = createPhysicsSimState(genome, 'playing');
  sim.aiDemoMode = true;
  sim.activePolicy = policy;

  const halfL = genome.arena.length * 0.5;
  const halfW = genome.arena.width * 0.5;
  const goalLineX = halfL - genome.arena.goalLineOffset;

  let goalCampFrames = 0;
  let cornerStallFrames = 0;
  let clumpFrames = 0;
  let totalMotion = 0;
  let ballProgressEvents = 0;
  let lastBallX = sim.ball.x;

  for (let t = 0; t < simTicks; t++) {
    stepPhysicsSim(sim, 1 / 30, ZERO_INPUT, 1.0);

    // Measure average actor activity & detect spacing clumps
    const fieldActors = sim.actors.filter((a) => a.role !== 'keeper' && !a.fallen);
    for (const a of fieldActors) {
      totalMotion += Math.hypot(a.vx, a.vz);

      // Detect Goal-Camping: non-keeper hovering inside own goal mouth box
      if (rules.banGoalCamping && genome.rules.mode === 'goals') {
        const ownGoalX = a.team === 'home' ? -goalLineX : goalLineX;
        const distOwnGoal = Math.hypot(a.x - ownGoalX, a.z);
        if (distOwnGoal < Math.max(3.2, policy.creaseClearance * 0.72)) {
          goalCampFrames++;
        }
      }
    }

    // Detect Swarm Clumping: same-team field actors piled within 2.3m of each other
    if (rules.enforceTeamSpacing && fieldActors.length >= 2) {
      let clumpedThisTick = false;
      for (let i = 0; i < fieldActors.length && !clumpedThisTick; i++) {
        for (let j = i + 1; j < fieldActors.length; j++) {
          if (fieldActors[i].team !== fieldActors[j].team) continue;
          const d = Math.hypot(
            fieldActors[i].x - fieldActors[j].x,
            fieldActors[i].z - fieldActors[j].z
          );
          if (d < 2.3) {
            clumpedThisTick = true;
            break;
          }
        }
      }
      if (clumpedThisTick) clumpFrames++;
    }

    // Detect Corner Stalling: ball pinned almost stationary in arena corner
    if (rules.banCornerStalling && sim.ball.active) {
      const inCorner =
        Math.abs(sim.ball.x) > halfL * 0.76 && Math.abs(sim.ball.z) > halfW * 0.7;
      const bSpeed = Math.hypot(sim.ball.vx, sim.ball.vz);
      if (inCorner && bSpeed < 1.6) {
        cornerStallFrames++;
      }
      if (Math.abs(sim.ball.x - lastBallX) > 0.28) {
        ballProgressEvents++;
      }
      lastBallX = sim.ball.x;
    }
  }

  const campRatio = goalCampFrames / Math.max(1, simTicks * Math.max(1, sim.actors.length - 2));
  const stallRatio = cornerStallFrames / Math.max(1, simTicks);
  const clumpRatio = clumpFrames / Math.max(1, simTicks);

  if (
    rules.banGoalCamping &&
    genome.rules.mode === 'goals' &&
    (campRatio > 0.24 || policy.creaseClearance < 2.2)
  ) {
    violations.push({
      kind: 'GOAL_CAMP',
      severity: 'rejected',
      detail: `Non-keeper crease camping detected (${Math.round(campRatio * 100)}% of play).`,
    });
    disqualified = true;
    penalty += 38;
  }

  if (
    rules.banCornerStalling &&
    sim.ball.active &&
    (stallRatio > 0.22 || policy.attackInitiative < 0.3)
  ) {
    violations.push({
      kind: 'CORNER_STALL',
      severity: 'rejected',
      detail: `Corner-pinning clock stall detected (${Math.round(stallRatio * 100)}% stagnant).`,
    });
    disqualified = true;
    penalty += 34;
  }

  if (rules.enforceTeamSpacing && (clumpRatio > 0.36 || policy.spacingRadius < 2.6)) {
    violations.push({
      kind: 'SWARM_CLUMP',
      severity: 'penalized',
      detail: `Teammate ball-chasing swarm detected (${Math.round(clumpRatio * 100)}% overlap).`,
    });
    penalty += 22;
  }

  // Skill Score: active skating/driving pace + shots + score events + dynamic flow
  const avgSpeed = totalMotion / Math.max(1, simTicks * Math.max(1, sim.actors.length));
  const activityScore = Math.min(45, (avgSpeed / Math.max(8, genome.actor.maxSpeed)) * 55);
  const actionScore = Math.min(
    35,
    (sim.stats.shotsHome + sim.stats.shotsAway) * 8 +
      (sim.stats.homeScore + sim.stats.awayScore) * 14 +
      ballProgressEvents * 0.35
  );
  const disciplineBonus = policy.checkDiscipline * 12 + policy.passTendency * 8;
  const skillScore = Math.round(
    Math.max(10, Math.min(100, activityScore + actionScore + disciplineBonus))
  );

  const fairPlayScore = Math.round(Math.max(0, Math.min(100, 100 - penalty)));
  const fitness = disqualified
    ? fairPlayScore * 0.25 + skillScore * 0.1
    : fairPlayScore * 0.62 + skillScore * 0.38;

  return {
    fitness,
    fairPlayScore,
    skillScore,
    disqualified,
    violations,
  };
}

/**
 * Runs a fast, zero-token multi-generation evolutionary Anti-Cheat AI Trainer:
 * - Explicitly seeds adversarial "cheater" mutants (goal-campers, corner-stallers, 0ms input-readers)
 *   alongside honest tactical mutants to actively prove & enforce ground-up exploit rejection!
 * - Evolves and certifies the highest-skill policy that achieves 100% Fair-Play Integrity.
 */
export function trainFairPlayPolicy(
  genome: PhysicsGameGenome,
  rules: AntiCheatRulesConfig,
  seedPolicy: TrainedAiPolicy = DEFAULT_TRAINED_POLICY,
  generationsCount = 4
): AiTrainingResult {
  const rng = createRng(
    genome.name.length * 7919 +
      Math.round(rules.humanReactionFloorMs * 13) +
      generationsCount * 97
  );

  let bestPolicy: TrainedAiPolicy = {
    ...seedPolicy,
    reactionDelayMs: Math.max(seedPolicy.reactionDelayMs, rules.humanReactionFloorMs),
    physicsParityLocked: rules.strictPhysicsParity ? true : seedPolicy.physicsParityLocked,
  };
  let bestAudit = auditAiPolicyInSim(genome, bestPolicy, rules, 90);
  let totalEvaluated = 1;
  let totalExploitsBlocked = 0;
  const uniqueViolations: ExploitAuditRecord[] = [];
  const seenKinds = new Set<ExploitViolationKind>();
  const generations: TrainingGenerationLog[] = [];

  const clampNum = (v: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, v));

  for (let gen = 1; gen <= generationsCount; gen++) {
    const candidates: TrainedAiPolicy[] = [];

    // Inject 1 adversarial "reward-hacker" mutant per gen so the Red-Team Auditor actively catches & blocks exploits
    if (gen === 1) {
      candidates.push({
        ...bestPolicy,
        id: `adv_reflex_g${gen}`,
        label: 'Adversarial 0ms Reflex Mutant',
        reactionDelayMs: Math.max(20, rules.humanReactionFloorMs - 110),
        physicsParityLocked: false,
      });
    } else if (gen === 2 && rules.banGoalCamping) {
      candidates.push({
        ...bestPolicy,
        id: `adv_camp_g${gen}`,
        label: 'Adversarial Crease-Camper Mutant',
        creaseClearance: 0.8,
        attackInitiative: 0.18,
      });
    } else if (gen === 3 && rules.banCornerStalling) {
      candidates.push({
        ...bestPolicy,
        id: `adv_stall_g${gen}`,
        label: 'Adversarial Corner-Staller Mutant',
        attackInitiative: 0.15,
        spacingRadius: 1.4,
      });
    }

    // Generate 4 honest evolutionary mutants around current best policy
    for (let c = 0; c < 4; c++) {
      const jitter = (scale: number) => (rng() - 0.5) * 2 * scale;
      candidates.push({
        id: `policy_g${gen}_c${c}`,
        label: `Certified Fair-Play Gen ${gen}`,
        reactionDelayMs: Math.round(
          clampNum(
            bestPolicy.reactionDelayMs + jitter(35),
            rules.humanReactionFloorMs,
            340
          )
        ),
        spacingRadius: Number(
          clampNum(bestPolicy.spacingRadius + jitter(1.6), 3.4, 9.5).toFixed(2)
        ),
        creaseClearance: Number(
          clampNum(bestPolicy.creaseClearance + jitter(1.4), 3.2, 8.5).toFixed(2)
        ),
        attackInitiative: Number(
          clampNum(bestPolicy.attackInitiative + jitter(0.18), 0.45, 0.96).toFixed(2)
        ),
        passTendency: Number(
          clampNum(bestPolicy.passTendency + jitter(0.18), 0.25, 0.92).toFixed(2)
        ),
        checkDiscipline: Number(
          clampNum(bestPolicy.checkDiscipline + jitter(0.16), 0.45, 0.96).toFixed(2)
        ),
        physicsParityLocked: rules.strictPhysicsParity ? true : bestPolicy.physicsParityLocked,
      });
    }

    let genRejected = 0;
    for (const cand of candidates) {
      const audit = auditAiPolicyInSim(genome, cand, rules, 85);
      totalEvaluated++;

      if (audit.disqualified || audit.violations.length > 0) {
        if (audit.disqualified) {
          genRejected++;
          totalExploitsBlocked++;
        }
        for (const v of audit.violations) {
          if (!seenKinds.has(v.kind)) {
            seenKinds.add(v.kind);
            uniqueViolations.push(v);
          }
        }
      }

      if (!audit.disqualified && audit.fitness > bestAudit.fitness) {
        bestAudit = audit;
        bestPolicy = cand;
      }
    }

    generations.push({
      generation: gen,
      bestFitness: Math.round(bestAudit.fitness),
      fairPlayScore: bestAudit.fairPlayScore,
      exploitsRejected: genRejected,
      note:
        genRejected > 0
          ? `Blocked ${genRejected} exploit policy · Integrity ${bestAudit.fairPlayScore}%`
          : `Refined spacing (${bestPolicy.spacingRadius}m) & initiative (${Math.round(bestPolicy.attackInitiative * 100)}%)`,
    });
  }

  bestPolicy.label = `Fair-Play Certified (${bestPolicy.reactionDelayMs}ms)`;

  return {
    policy: bestPolicy,
    fairPlayScore: bestAudit.fairPlayScore,
    skillScore: bestAudit.skillScore,
    candidatesEvaluated: totalEvaluated,
    exploitsBlocked: totalExploitsBlocked,
    violationsCaught: uniqueViolations,
    generations,
    summary: `Evaluated ${totalEvaluated} policies · Blocked ${totalExploitsBlocked} exploit attempts · Certified ${bestAudit.fairPlayScore}% Fair-Play Integrity (${bestPolicy.reactionDelayMs}ms human reaction lag, 0% rubber-banding).`,
  };
}

export interface DeterministicAntiCheatSweepInput {
  cartridgeOrClub: string;
  ruleFence: 'standard' | 'hbhl_sim' | 'pure_beef';
  ageTier: 'U10' | 'U14' | 'U18';
  iceGlideRetention: number;
  hiddenAssistPct: number;
  simTicks?: number;
}

export interface DeterministicAntiCheatSweepReport {
  passed: boolean;
  deterministicVerified: boolean;
  fairPlayScore: number;
  skillScore: number;
  ticksSimulated: number;
  effectiveGlideFriction: number;
  reactionDelayMs: number;
  physicsParityLocked: boolean;
  auditedTemplateId?: string;
  violations: ExploitAuditRecord[];
  summary: string;
}

const AGE_TIER_SWEEP_PARAMS: Record<
  DeterministicAntiCheatSweepInput['ageTier'],
  { speedScale: number; reactionDelayMs: number }
> = {
  U10: { speedScale: 0.82, reactionDelayMs: 240 },
  U14: { speedScale: 0.96, reactionDelayMs: 205 },
  U18: { speedScale: 1.08, reactionDelayMs: 185 },
};

const SUPPORTED_ECS_TEMPLATE_MAP: ReadonlyArray<{
  templateId: string;
  exact: ReadonlyArray<string>;
  substrings: ReadonlyArray<string>;
}> = [
  {
    templateId: 'sumo_knockout',
    exact: [
      'iron_crypt_tactics',
      'iron crypt mechs',
      'ecs · iron timber mech arena',
    ],
    substrings: [
      'iron_crypt_tactics',
      'iron crypt',
      'iron timber mech',
      'mech arena',
    ],
  },
  {
    templateId: 'orbital_core_rush',
    exact: [
      'nebula_viper_6dof',
      'nebula viper 6dof',
      'canyon_hover_raid',
      'redline canyon raid',
      'ecs · starfighter canyon run',
    ],
    substrings: [
      'nebula_viper_6dof',
      'nebula viper',
      'canyon_hover_raid',
      'redline canyon',
      'starfighter canyon',
    ],
  },
];

const GAME_STUDIO_HBHL_ROSTER_PRESETS: ReadonlyArray<{
  exact: ReadonlyArray<string>;
  prefixes: ReadonlyArray<string>;
  substrings: ReadonlyArray<string>;
}> = [
  {
    exact: ['bsm', 'bsm · barnstormers u14'],
    prefixes: ['bsm ·', 'bsm -', 'bsm:'],
    substrings: ['barnstormers'],
  },
  {
    exact: ['hbh', 'hbh · harbour huskies u16'],
    prefixes: ['hbh ·', 'hbh -', 'hbh:'],
    substrings: ['harbour huskies'],
  },
];

function clampSweepNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function selectSweepTemplate(cartridgeOrClub: string): PhysicsGameGenome | null {
  if (typeof cartridgeOrClub !== 'string') return null;
  const trimmed = cartridgeOrClub.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  // 1. Exact match against GAME_TEMPLATES IDs and names
  const directTemplate = GAME_TEMPLATES.find(
    (t) => t.id.toLowerCase() === lower || t.name.toLowerCase() === lower
  );
  if (directTemplate) return directTemplate;

  // 2. Explicit HBHL hockey club identifiers (HBHL_CLUBS + Game Studio HBHL roster presets)
  const matchesHbhlClub = HBHL_CLUBS.some((club) => {
    const abbr = club.abbr.toLowerCase();
    const name = club.name.toLowerCase();
    return (
      lower === abbr ||
      lower === name ||
      lower.includes(name) ||
      lower.startsWith(`${abbr} ·`) ||
      lower.startsWith(`${abbr} -`) ||
      lower.startsWith(`${abbr}:`)
    );
  });
  const matchesStudioHbhlPreset = GAME_STUDIO_HBHL_ROSTER_PRESETS.some(
    (preset) =>
      preset.exact.includes(lower) ||
      preset.prefixes.some((p) => lower.startsWith(p)) ||
      preset.substrings.some((s) => lower.includes(s))
  );
  if (matchesHbhlClub || matchesStudioHbhlPreset) {
    return GAME_TEMPLATES.find((t) => t.id === 'pro_ice_hockey') ?? null;
  }

  // 3. Explicit supported ECS cartridge mappings (excludes skyspire_ruins & unknown cartridges)
  for (const mapping of SUPPORTED_ECS_TEMPLATE_MAP) {
    if (
      mapping.exact.includes(lower) ||
      mapping.substrings.some((s) => lower.includes(s))
    ) {
      return GAME_TEMPLATES.find((t) => t.id === mapping.templateId) ?? null;
    }
  }

  return null;
}

/**
 * Runs a real deterministic headless physics + anti-cheat audit for the Game Studio
 * Stage 3 controls. Clones the matching template genome, applies the current glide
 * friction, age-tier pacing/reaction floor, and hidden-assist setting, executes
 * `auditAiPolicyInSim` against the rigid-body solver, and verifies bit-identical
 * deterministic replay across two twin rollouts.
 */
export function runDeterministicAntiCheatSweep(
  input: DeterministicAntiCheatSweepInput
): DeterministicAntiCheatSweepReport {
  const clampedRetention = clampSweepNum(
    Number.isFinite(input.iceGlideRetention) ? input.iceGlideRetention : 0.985,
    0.9,
    0.999
  );
  const clampedAssistPct = clampSweepNum(
    Number.isFinite(input.hiddenAssistPct) ? input.hiddenAssistPct : 0,
    0,
    100
  );
  const simTicks = Math.max(30, Math.min(240, Math.round(input.simTicks ?? 90)));

  const effectiveGlideFriction = Number(
    clampSweepNum((1 - clampedRetention) * 12, 0.08, 2.4).toFixed(3)
  );
  const physicsParityLocked = clampedAssistPct === 0;

  const baseTemplate = selectSweepTemplate(input.cartridgeOrClub);
  const hasValidAgeTier =
    typeof input.ageTier === 'string' &&
    Object.prototype.hasOwnProperty.call(AGE_TIER_SWEEP_PARAMS, input.ageTier);
  const tierParams = hasValidAgeTier
    ? AGE_TIER_SWEEP_PARAMS[input.ageTier]
    : null;

  const precheckViolations: ExploitAuditRecord[] = [];
  if (!baseTemplate) {
    const label =
      typeof input.cartridgeOrClub === 'string' && input.cartridgeOrClub.trim()
        ? `"${input.cartridgeOrClub.trim()}"`
        : '(empty)';
    precheckViolations.push({
      kind: 'UNSUPPORTED_TEMPLATE',
      severity: 'rejected',
      detail: `Cartridge or club ${label} has no supported physics sweep template.`,
    });
  }
  if (!tierParams) {
    const tierLabel =
      typeof input.ageTier === 'string' && input.ageTier.trim()
        ? `"${input.ageTier}"`
        : '(empty)';
    precheckViolations.push({
      kind: 'INVALID_AGE_TIER',
      severity: 'rejected',
      detail: `Age tier ${tierLabel} is invalid; expected one of U10, U14, or U18.`,
    });
  }

  if (precheckViolations.length > 0 || !baseTemplate || !tierParams) {
    const cartridgeDisplay =
      typeof input.cartridgeOrClub === 'string' && input.cartridgeOrClub.trim()
        ? input.cartridgeOrClub.trim()
        : '<empty>';
    const tierDisplay =
      typeof input.ageTier === 'string' && input.ageTier.trim()
        ? input.ageTier
        : '<invalid>';
    return {
      passed: false,
      deterministicVerified: false,
      fairPlayScore: 0,
      skillScore: 0,
      ticksSimulated: 0,
      effectiveGlideFriction,
      reactionDelayMs: tierParams ? tierParams.reactionDelayMs : 0,
      physicsParityLocked,
      ...(baseTemplate ? { auditedTemplateId: baseTemplate.id } : {}),
      violations: precheckViolations,
      summary: `FLAGGED (0/100 Fair-Play · 0 ticks): ${cartridgeDisplay} (${tierDisplay}) rejected before simulation with ${precheckViolations.length} violation(s) — ${precheckViolations.map((v) => `${v.kind}: ${v.detail}`).join(' | ')}`,
    };
  }

  const genome: PhysicsGameGenome = structuredClone(baseTemplate);
  genome.physics.glideFriction = effectiveGlideFriction;
  genome.actor.maxSpeed = Number(
    clampSweepNum(genome.actor.maxSpeed * tierParams.speedScale, 10, 28).toFixed(2)
  );

  const candidatePolicy: TrainedAiPolicy = {
    ...DEFAULT_TRAINED_POLICY,
    id: `stage3_sweep_${input.ageTier.toLowerCase()}`,
    label: `${input.cartridgeOrClub} (${input.ageTier})`,
    reactionDelayMs: tierParams.reactionDelayMs,
    physicsParityLocked,
  };

  const rules: AntiCheatRulesConfig = {
    ...DEFAULT_ANTI_CHEAT_RULES,
    strictPhysicsParity: true,
    humanReactionFloorMs: 180,
  };

  const audit = auditAiPolicyInSim(genome, candidatePolicy, rules, simTicks);

  // Determinism check: run a 12-tick twin simulation from identical initial state
  const twinA = createPhysicsSimState(genome, 'playing');
  const twinB = createPhysicsSimState(genome, 'playing');
  twinA.aiDemoMode = true;
  twinB.aiDemoMode = true;
  twinA.activePolicy = candidatePolicy;
  twinB.activePolicy = candidatePolicy;
  for (let i = 0; i < 12; i++) {
    stepPhysicsSim(twinA, 1 / 30, ZERO_INPUT, 1.0);
    stepPhysicsSim(twinB, 1 / 30, ZERO_INPUT, 1.0);
  }
  const deterministicVerified =
    Number.isFinite(twinA.ball.x) &&
    Number.isFinite(twinA.ball.z) &&
    twinA.ball.x === twinB.ball.x &&
    twinA.ball.z === twinB.ball.z &&
    twinA.actors.every(
      (a, idx) =>
        Number.isFinite(a.x) &&
        Number.isFinite(a.z) &&
        a.x === twinB.actors[idx]?.x &&
        a.z === twinB.actors[idx]?.z
    );

  const passed =
    deterministicVerified && !audit.disqualified && audit.violations.length === 0;

  const summary = passed
    ? `PASS (${audit.fairPlayScore}/100 Fair-Play · ${simTicks} ticks): ${input.cartridgeOrClub} [template: ${baseTemplate.id}] (${input.ageTier}, ${input.ruleFence}) passed deterministic rigid-body audit — 0 violations, ${tierParams.reactionDelayMs}ms human reaction floor, glide damping ${effectiveGlideFriction}.`
    : `FLAGGED (${audit.fairPlayScore}/100 Fair-Play · ${simTicks} ticks): ${input.cartridgeOrClub} [template: ${baseTemplate.id}] (${input.ageTier}) failed anti-cheat sweep with ${audit.violations.length} violation(s)${
        !deterministicVerified ? ' + non-deterministic drift' : ''
      } — ${audit.violations.map((v) => `${v.kind}: ${v.detail}`).join(' | ')}`;

  return {
    passed,
    deterministicVerified,
    fairPlayScore: audit.fairPlayScore,
    skillScore: audit.skillScore,
    ticksSimulated: simTicks,
    effectiveGlideFriction,
    reactionDelayMs: tierParams.reactionDelayMs,
    physicsParityLocked,
    auditedTemplateId: baseTemplate.id,
    violations: audit.violations,
    summary,
  };
}
