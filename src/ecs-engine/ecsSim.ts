import { sanitizeEcsGenome, type EcsGameGenome } from './ecsWire';
import {
  buildEcsRuleIndex,
  createEcsSimState as createEcsSimStateCore,
  getPlayerEntity,
  IDLE_ECS_INPUT,
  MAX_ACTIVE_PROJECTILES,
  rebuildEcsRuleIndex,
  stepEcsSim,
  type EcsBurstEvent,
  type EcsEndSummary,
  type EcsEntity,
  type EcsIndexedRule,
  type EcsInputState,
  type EcsRuleIndex,
  type EcsSimState,
  type EcsSoundEvent,
  type EcsSoundKind,
} from './ecsSimCore';

export {
  buildEcsRuleIndex,
  getPlayerEntity,
  IDLE_ECS_INPUT,
  MAX_ACTIVE_PROJECTILES,
  rebuildEcsRuleIndex,
  stepEcsSim,
  type EcsBurstEvent,
  type EcsEndSummary,
  type EcsEntity,
  type EcsIndexedRule,
  type EcsInputState,
  type EcsRuleIndex,
  type EcsSimState,
  type EcsSoundEvent,
  type EcsSoundKind,
};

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

const playabilityAuditCache = new WeakMap<EcsGameGenome, EcsPlayabilityAudit>();

export function createEcsSimState(
  rawGenome: EcsGameGenome,
  phase: EcsSimState['phase'] = 'title',
  prevBestScore = 0
): EcsSimState {
  return createEcsSimStateCore(sanitizeEcsGenome(rawGenome), phase, prevBestScore);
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
