import {
  createDefaultSisterVideoPlan,
  type StudioDriveFileItem,
  type VideoProjectPlan,
} from './studioHubPlanner';
import {
  FOCAL_LENGTH_MM_DEFAULT,
  MAX_PINNED_REF_FIELD_LENGTH,
  MAX_SHOT_PACK_FRAMES,
  MAX_SHOT_PACK_TIMING_SEC,
  RUSKIN_MAX_LUMINANCE,
  clampFocalLengthMm,
  clampShotPackBpm,
  clampVaceStrength,
  isSafeControlVideoFilename,
  isValidAnchorImageDataUrl,
  isValidControlVideoDataUrl,
  normalizeShotPackTiming,
  resolveSilentActingAllowSinging,
} from './shotPackGuardrails';
import {
  DEFAULT_RUNNER_TARGETS,
  MAX_SHOT_PACK_ID_LENGTH,
  MAX_SHOT_PACK_PROMPT_LENGTH,
  MAX_SHOT_PACK_TITLE_LENGTH,
  parseFocalLengthMmFromText,
  type ShotPackRunnerTarget,
} from './shotPackV3';
import {
  runDeterministicAntiCheatSweep,
  type DeterministicAntiCheatSweepReport,
} from '../physics-engine/aiTrainer';
import {
  AGE_COACHING_TIERS,
  HBHL_CLUBS,
  type AgeCoachingTierId,
  type HbhlClubBlueprint,
} from '../physics-engine/hbhlData';
import { GAME_TEMPLATES, type PhysicsGameGenome } from '../physics-engine/spgWire';
import {
  ECS_GAME_CARTRIDGES,
  type EcsGameGenome,
} from '../ecs-engine/ecsWire';
import {
  buildSimulatedCheaterAttempt,
  enforceTaskGuardOnPlan,
  type GuardIntervention,
} from '../agent/taskGuard';

export type IsolatedStudioId = 'film' | 'game' | 'app';
export type JarvisScopeId = 'hub' | IsolatedStudioId;
export type SnapDockTabId = 'jarvis' | 'references' | 'research' | 'tools';
export type DirectorMode = 'co_direct' | 'one_shot';
export type GameDivisionRuleFence = 'standard' | 'hbhl_sim' | 'pure_beef';
export type GameStudioAgeTier = 'U10' | 'U14' | 'U18';

export interface PersistedGameAntiCheatReceipt {
  fingerprint: string;
  auditedAtIso: string;
  report: DeterministicAntiCheatSweepReport;
}

export type GameAuditValidityStatus = 'unaudited' | 'stale' | 'pass' | 'flagged';

export interface GameAuditEvaluation {
  status: GameAuditValidityStatus;
  currentFingerprint: string;
  receipt: PersistedGameAntiCheatReceipt | null;
  isFreshPass: boolean;
}

export interface GameStudioEngineLaunchPayload {
  engineMode: 'hbhl' | 'ecs';
  engineTab: 'academy' | 'play';
  activeClub: HbhlClubBlueprint;
  ageTierId: AgeCoachingTierId;
  engineTimeScale: number;
  effectiveAssistPct: number;
  effectiveGlideFriction: number;
  gameGenome: PhysicsGameGenome;
  ecsGenome: EcsGameGenome;
  activePolicyPatch: {
    reactionDelayMs: number;
    physicsParityLocked: boolean;
  };
}

export const DEFAULT_GAME_ICE_FRICTION = 0.985;
export const DEFAULT_GAME_PASS_SNAP_ASSIST = 0;
export const DEFAULT_GAME_AGE_TIER: GameStudioAgeTier = 'U14';

function clampGameNum(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeGameIceFriction(value: unknown): number {
  const num =
    typeof value === 'number' && Number.isFinite(value)
      ? value
      : DEFAULT_GAME_ICE_FRICTION;
  return Number(clampGameNum(num, 0.96, 0.995).toFixed(3));
}

export function normalizeGameAgeTier(value: unknown): GameStudioAgeTier {
  return value === 'U10' || value === 'U14' || value === 'U18'
    ? value
    : DEFAULT_GAME_AGE_TIER;
}

/**
 * Normalizes armed Stage Magic trick IDs for Game Studio and strips arcade-only
 * physics/timing tricks (`blocksInHbhlHonestSim`) whenever `ruleFence === 'hbhl_sim'`.
 */
export function sanitizeGameArmedMagicTricks(
  ruleFence: GameDivisionRuleFence,
  armedTrickIds: unknown
): string[] {
  if (!Array.isArray(armedTrickIds)) return [];
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of armedTrickIds) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    if (ruleFence === 'hbhl_sim') {
      const trick = TEN_STAGE_MAGIC_TRICKS.find((t) => t.id === id);
      if (trick?.blocksInHbhlHonestSim) continue;
    }
    seen.add(id);
    deduped.push(id);
  }
  return deduped;
}

/**
 * Returns the effective hidden assist percentage for Game Studio.
 * Hard-locked to 0% whenever `gameRuleFence === 'hbhl_sim'`.
 * When `magic_rubber_band_magnet` (+12% slipstream/aim assist) is armed outside
 * `hbhl_sim`, enforces at least 12% so anti-cheat sweeps audit it honestly.
 */
export function getEffectiveGameAssistPct(
  ruleFence: GameDivisionRuleFence,
  passSnapAssist: unknown,
  armedMagicTrickIds?: unknown
): number {
  if (ruleFence === 'hbhl_sim') return 0;
  const num =
    typeof passSnapAssist === 'number' && Number.isFinite(passSnapAssist)
      ? passSnapAssist
      : DEFAULT_GAME_PASS_SNAP_ASSIST;
  const sliderPct = Math.round(clampGameNum(num, 0, 25));
  const sanitizedMagic = sanitizeGameArmedMagicTricks(
    ruleFence,
    armedMagicTrickIds
  );
  if (sanitizedMagic.includes('magic_rubber_band_magnet')) {
    return Math.max(sliderPct, 12);
  }
  return sliderPct;
}

/**
 * Computes a deterministic parameter fingerprint for the Game Studio anti-cheat audit.
 * Any edit to selectedCartridgeOrClub, gameRuleFence, ageTier, iceFriction, effective assist,
 * or game Stage Magic tricks changes the fingerprint and immediately invalidates any prior receipt.
 */
export function computeGameAuditFingerprint(
  room: Pick<
    IsolatedStudioRoomState,
    | 'selectedCartridgeOrClub'
    | 'gameRuleFence'
    | 'ageTier'
    | 'iceFriction'
    | 'passSnapAssist'
  > & { armedMagicTrickIds?: string[] }
): string {
  const cartridge = (room.selectedCartridgeOrClub || '').trim();
  const fence = room.gameRuleFence;
  const tier = normalizeGameAgeTier(room.ageTier);
  const friction = normalizeGameIceFriction(room.iceFriction).toFixed(3);
  const assist = getEffectiveGameAssistPct(
    fence,
    room.passSnapAssist,
    room.armedMagicTrickIds
  );
  const gameMagic = sanitizeGameArmedMagicTricks(fence, room.armedMagicTrickIds)
    .filter((id) =>
      TEN_STAGE_MAGIC_TRICKS.some(
        (t) => t.id === id && t.studios.includes('game')
      )
    )
    .sort()
    .join(',');
  return `v1|cartridge=${cartridge}|fence=${fence}|tier=${tier}|friction=${friction}|assist=${assist}|magic=${gameMagic}`;
}

/**
 * Evaluates whether the persisted anti-cheat receipt matches current room parameters.
 */
export function evaluateGameAuditReceipt(
  room: Pick<
    IsolatedStudioRoomState,
    | 'selectedCartridgeOrClub'
    | 'gameRuleFence'
    | 'ageTier'
    | 'iceFriction'
    | 'passSnapAssist'
    | 'gameAuditReceipt'
  > & { armedMagicTrickIds?: string[] }
): GameAuditEvaluation {
  const currentFingerprint = computeGameAuditFingerprint(room);
  const receipt = room.gameAuditReceipt ?? null;
  const hasForbiddenHbhlTrick =
    room.gameRuleFence === 'hbhl_sim' &&
    Array.isArray(room.armedMagicTrickIds) &&
    room.armedMagicTrickIds.some((id) =>
      TEN_STAGE_MAGIC_TRICKS.some(
        (t) => t.id === id && t.blocksInHbhlHonestSim
      )
    );
  if (hasForbiddenHbhlTrick) {
    return {
      status: 'flagged',
      currentFingerprint,
      receipt,
      isFreshPass: false,
    };
  }
  if (!receipt) {
    return {
      status: 'unaudited',
      currentFingerprint,
      receipt: null,
      isFreshPass: false,
    };
  }
  if (receipt.fingerprint !== currentFingerprint) {
    return {
      status: 'stale',
      currentFingerprint,
      receipt,
      isFreshPass: false,
    };
  }
  if (receipt.report.passed) {
    return {
      status: 'pass',
      currentFingerprint,
      receipt,
      isFreshPass: true,
    };
  }
  return {
    status: 'flagged',
    currentFingerprint,
    receipt,
    isFreshPass: false,
  };
}

/**
 * Returns whether Game Studio Stage 6 build sign-off is permitted.
 * Non-game studios are unaffected; Game Studio requires a fresh passing sweep.
 */
export function canApproveGameStage6(
  room: Pick<
    IsolatedStudioRoomState,
    | 'studioId'
    | 'selectedCartridgeOrClub'
    | 'gameRuleFence'
    | 'ageTier'
    | 'iceFriction'
    | 'passSnapAssist'
    | 'gameAuditReceipt'
  > & { armedMagicTrickIds?: string[] }
): boolean {
  if (room.studioId !== 'game') return true;
  return evaluateGameAuditReceipt(room).isFreshPass;
}

/**
 * Executes the deterministic 90-tick rigid-body Fair-Play Anti-Cheat sweep on
 * the given Game Studio room and returns a fingerprinted receipt.
 */
export function buildGameAntiCheatReceipt(
  room: Pick<
    IsolatedStudioRoomState,
    | 'selectedCartridgeOrClub'
    | 'gameRuleFence'
    | 'ageTier'
    | 'iceFriction'
    | 'passSnapAssist'
  > & { armedMagicTrickIds?: string[] },
  auditedAtIso = new Date().toISOString()
): PersistedGameAntiCheatReceipt {
  const sanitizedMagic = sanitizeGameArmedMagicTricks(
    room.gameRuleFence,
    room.armedMagicTrickIds
  );
  const normalizedRoom = {
    ...room,
    ageTier: normalizeGameAgeTier(room.ageTier),
    iceFriction: normalizeGameIceFriction(room.iceFriction),
    armedMagicTrickIds: sanitizedMagic,
  };
  const report = runDeterministicAntiCheatSweep({
    cartridgeOrClub: normalizedRoom.selectedCartridgeOrClub,
    ruleFence: normalizedRoom.gameRuleFence,
    ageTier: normalizedRoom.ageTier,
    iceGlideRetention: normalizedRoom.iceFriction,
    hiddenAssistPct: getEffectiveGameAssistPct(
      normalizedRoom.gameRuleFence,
      normalizedRoom.passSnapAssist,
      sanitizedMagic
    ),
  });
  return {
    fingerprint: computeGameAuditFingerprint(normalizedRoom),
    auditedAtIso,
    report,
  };
}

/**
 * Enforces Game Studio rule-fence hygiene (`0%` assist and zero `blocksInHbhlHonestSim`
 * tricks under `hbhl_sim`) and revokes Stage 6 sign-off (`highestApprovedStage: 6 -> 5`)
 * whenever the current parameters do not have a fresh passing anti-cheat receipt.
 */
export function reconcileGameStudioRoomState(
  room: IsolatedStudioRoomState
): IsolatedStudioRoomState {
  if (room.studioId !== 'game') return room;
  const maxStages = STUDIO_STAGE_DEFINITIONS.game.length;
  const nextArmed = sanitizeGameArmedMagicTricks(
    room.gameRuleFence,
    room.armedMagicTrickIds
  );
  const nextAssist =
    room.gameRuleFence === 'hbhl_sim'
      ? 0
      : Math.round(
          clampGameNum(
            typeof room.passSnapAssist === 'number' &&
              Number.isFinite(room.passSnapAssist)
              ? room.passSnapAssist
              : DEFAULT_GAME_PASS_SNAP_ASSIST,
            0,
            25
          )
        );
  const candidate: IsolatedStudioRoomState = {
    ...room,
    iceFriction: normalizeGameIceFriction(room.iceFriction),
    ageTier: normalizeGameAgeTier(room.ageTier),
    passSnapAssist: nextAssist,
    armedMagicTrickIds: nextArmed,
  };
  const nextHighest =
    candidate.highestApprovedStage >= maxStages &&
    !canApproveGameStage6(candidate)
      ? maxStages - 1
      : candidate.highestApprovedStage;
  if (
    candidate.iceFriction === room.iceFriction &&
    candidate.ageTier === room.ageTier &&
    candidate.passSnapAssist === room.passSnapAssist &&
    nextHighest === room.highestApprovedStage &&
    nextArmed.length === room.armedMagicTrickIds.length &&
    nextArmed.every((id, idx) => id === room.armedMagicTrickIds[idx])
  ) {
    return room;
  }
  return {
    ...candidate,
    highestApprovedStage: nextHighest,
  };
}

export const DEFAULT_APP_ACCENT_HEX = '#F59E0B';
const STRICT_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeAccentHex(
  value: string | null | undefined,
  fallback: string = DEFAULT_APP_ACCENT_HEX
): string {
  const safeFallback = STRICT_HEX_COLOR_RE.test(fallback)
    ? fallback
    : DEFAULT_APP_ACCENT_HEX;
  if (typeof value !== 'string') {
    return safeFallback;
  }
  return STRICT_HEX_COLOR_RE.test(value) ? value : safeFallback;
}

export type WcagContrastGrade = 'AAA' | 'AA' | 'AA Large' | 'Fail';

export interface WcagContrastCheck {
  foreground: string;
  background: string;
  ratio: number;
  grade: WcagContrastGrade;
  passesAa: boolean;
}

export interface AppThemeContrastAudit {
  accentHex: string;
  obsidianDarkText: WcagContrastCheck;
  sunlightPaperText: WcagContrastCheck;
  accentCtaButton: WcagContrastCheck;
  accentOnDark: WcagContrastCheck;
  accentOnDarkSurface: WcagContrastCheck;
  accentOnLight: WcagContrastCheck;
}

/**
 * Computes WCAG 2.1/2.2 relative luminance for a `#RRGGBB` sRGB color.
 */
export function computeRelativeLuminance(hex: string): number {
  const safe = sanitizeAccentHex(hex);
  const r = parseInt(safe.slice(1, 3), 16) / 255;
  const g = parseInt(safe.slice(3, 5), 16) / 255;
  const b = parseInt(safe.slice(5, 7), 16) / 255;
  const linearize = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function computeRawWcagContrastRatio(hexA: string, hexB: string): number {
  const lumA = computeRelativeLuminance(hexA);
  const lumB = computeRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Computes WCAG 2.1/2.2 contrast ratio `(L1 + 0.05) / (L2 + 0.05)` between two `#RRGGBB` colors,
 * rounded to 2 decimal places for display.
 */
export function computeWcagContrastRatio(hexA: string, hexB: string): number {
  return Number(computeRawWcagContrastRatio(hexA, hexB).toFixed(2));
}

export function classifyWcagContrast(ratio: number): WcagContrastGrade {
  if (ratio >= 7) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  if (ratio >= 3) return 'AA Large';
  return 'Fail';
}

function buildContrastCheck(
  foreground: string,
  background: string
): WcagContrastCheck {
  const rawRatio = computeRawWcagContrastRatio(foreground, background);
  return {
    foreground,
    background,
    ratio: Number(rawRatio.toFixed(2)),
    grade: classifyWcagContrast(rawRatio),
    passesAa: rawRatio >= 4.5,
  };
}

/**
 * Computes live WCAG contrast metrics for the App & Web Studio Dual-Theme tokens
 * and the active `appAccentHex`, evaluating `passesAa` and `grade` against the
 * unrounded luminance ratio before rounding `.ratio` for display.
 */
export function computeAppThemeContrastAudit(
  appAccentHex?: string | null
): AppThemeContrastAudit {
  const accentHex = sanitizeAccentHex(appAccentHex);
  return {
    accentHex,
    obsidianDarkText: buildContrastCheck('#F4F5F7', '#0B0E14'),
    sunlightPaperText: buildContrastCheck('#111827', '#F4F5F7'),
    accentCtaButton: buildContrastCheck('#09090B', accentHex),
    accentOnDark: buildContrastCheck(accentHex, '#0B0E14'),
    accentOnDarkSurface: buildContrastCheck(accentHex, '#141923'),
    accentOnLight: buildContrastCheck(accentHex, '#F4F5F7'),
  };
}

export interface RequiredContrastFailure {
  id:
    | 'obsidian-text'
    | 'sunlight-text'
    | 'accent-cta'
    | 'accent-dark'
    | 'accent-dark-surface';
  label: string;
  check: WcagContrastCheck;
}

/**
 * Returns every required WCAG AA (>= 4.5:1) contrast check that currently fails
 * for the active Dual-Theme contract. `accentOnLight` is audited in Stage 6 as
 * advisory because Sunlight Paper buttons pair `accentHex` fills with `#09090B`
 * dark ink (`accentCtaButton`) rather than placing raw accent text on `#F4F5F7`.
 */
export function getRequiredContrastFailures(
  audit: AppThemeContrastAudit
): RequiredContrastFailure[] {
  const requiredChecks: RequiredContrastFailure[] = [
    {
      id: 'obsidian-text',
      label: 'Obsidian Dark Text (#F4F5F7 on #0B0E14)',
      check: audit.obsidianDarkText,
    },
    {
      id: 'sunlight-text',
      label: 'Sunlight Paper Text (#111827 on #F4F5F7)',
      check: audit.sunlightPaperText,
    },
    {
      id: 'accent-cta',
      label: `CTA Button Ink (#09090B on ${audit.accentHex})`,
      check: audit.accentCtaButton,
    },
    {
      id: 'accent-dark',
      label: `Accent on Obsidian Dark (${audit.accentHex} on #0B0E14)`,
      check: audit.accentOnDark,
    },
    {
      id: 'accent-dark-surface',
      label: `Accent on Dark Card (${audit.accentHex} on #141923)`,
      check: audit.accentOnDarkSurface,
    },
  ];
  return requiredChecks.filter((entry) => !entry.check.passesAa);
}

/**
 * Returns whether App & Web Studio Stage 7 build sign-off is permitted.
 * Requires zero WCAG AA (< 4.5:1) failures across all required Dual-Theme checks.
 */
export function canApproveAppStage7(
  room: Pick<IsolatedStudioRoomState, 'appAccentHex'>
): boolean {
  return (
    getRequiredContrastFailures(
      computeAppThemeContrastAudit(room.appAccentHex)
    ).length === 0
  );
}

/**
 * Revokes App & Web Studio Stage 7 sign-off (`highestApprovedStage: 7 -> 6`)
 * whenever the current `appAccentHex` fails any required Dual-Theme WCAG AA check,
 * while keeping Stage 7 unlocked for remediation.
 */
export function reconcileAppStudioRoomState(
  room: IsolatedStudioRoomState
): IsolatedStudioRoomState {
  if (room.studioId !== 'app') return room;
  const maxStages = STUDIO_STAGE_DEFINITIONS.app.length;
  if (room.highestApprovedStage >= maxStages && !canApproveAppStage7(room)) {
    return {
      ...room,
      highestApprovedStage: maxStages - 1,
    };
  }
  return room;
}

/**
 * Validates that a stitched master receipt represents a real on-disk render
 * for the requested aspect ratio.
 */
export function isValidStitchedMasterReceipt(
  receipt: StitchedMasterReceipt | null | undefined,
  expectedAspect: '16:9' | '9:16'
): receipt is StitchedMasterReceipt {
  if (!receipt || typeof receipt !== 'object') return false;
  if (receipt.aspect !== expectedAspect) return false;
  if (typeof receipt.fileName !== 'string' || receipt.fileName.trim().length === 0) {
    return false;
  }
  if (typeof receipt.url !== 'string' || receipt.url.trim().length === 0) {
    return false;
  }
  if (typeof receipt.sizeBytes !== 'number' || !Number.isFinite(receipt.sizeBytes) || receipt.sizeBytes <= 0) {
    return false;
  }
  return true;
}

/**
 * Returns the human-readable list of missing Stage 7 stitched master receipts
 * blocking Film Studio sign-off.
 */
export function getFilmStage7MissingRequirements(
  room: Pick<IsolatedStudioRoomState, 'studioId' | 'stitchedMasters'>
): string[] {
  if (room.studioId !== 'film') return [];
  const missing: string[] = [];
  if (!isValidStitchedMasterReceipt(room.stitchedMasters?.master16x9, '16:9')) {
    missing.push('16:9 4K Master (master16x9)');
  }
  if (!isValidStitchedMasterReceipt(room.stitchedMasters?.master9x16, '9:16')) {
    missing.push('9:16 Vertical Master (master9x16)');
  }
  return missing;
}

/**
 * Returns whether Film Studio Stage 7 final sign-off is permitted.
 * Non-film studios are unaffected; Film Studio requires verified on-disk
 * 16:9 and 9:16 stitched master receipts.
 */
export function canApproveFilmStage7(
  room: Pick<IsolatedStudioRoomState, 'studioId' | 'stitchedMasters'>
): boolean {
  if (room.studioId !== 'film') return true;
  return getFilmStage7MissingRequirements(room).length === 0;
}

export interface StageApprovalGateResult {
  allowed: boolean;
  reason: string | null;
}

/**
 * Pure helper evaluating whether the target stage (default: room.activeStage)
 * can be approved/signed off, returning a plain-English reason when blocked.
 */
export function getStageApprovalGate(
  room: Pick<
    IsolatedStudioRoomState,
    | 'studioId'
    | 'activeStage'
    | 'highestApprovedStage'
    | 'selectedCartridgeOrClub'
    | 'gameRuleFence'
    | 'ageTier'
    | 'iceFriction'
    | 'passSnapAssist'
    | 'gameAuditReceipt'
    | 'appAccentHex'
    | 'stitchedMasters'
  > & { armedMagicTrickIds?: string[] },
  stageToApprove?: number
): StageApprovalGateResult {
  const maxStages = STUDIO_STAGE_DEFINITIONS[room.studioId].length;
  const target = stageToApprove ?? room.activeStage;

  if (!isStudioStageUnlocked(room, target)) {
    return {
      allowed: false,
      reason: `Stage ${target} is locked: approve Stage ${Math.max(1, target - 1)} first.`,
    };
  }

  if (room.studioId === 'game' && target === maxStages && !canApproveGameStage6(room)) {
    const audit = evaluateGameAuditReceipt(room);
    if (audit.status === 'stale') {
      return {
        allowed: false,
        reason:
          'Stage 6 sign-off blocked: Physics, age tier, or rule-fence settings changed since the last audit. Re-run the 90-tick Fair-Play Anti-Cheat sweep to unlock sign-off.',
      };
    }
    if (audit.status === 'flagged') {
      return {
        allowed: false,
        reason:
          'Stage 6 sign-off blocked: Fair-Play Anti-Cheat sweep flagged violations. Clear blocked tricks or hidden assist and re-run the sweep to unlock sign-off.',
      };
    }
    return {
      allowed: false,
      reason:
        'Stage 6 sign-off blocked: Run the 90-tick Fair-Play Anti-Cheat sweep in Stage 6 before signing off.',
    };
  }

  if (room.studioId === 'app' && target === maxStages && !canApproveAppStage7(room)) {
    const failures = getRequiredContrastFailures(
      computeAppThemeContrastAudit(room.appAccentHex)
    );
    const pairWord = failures.length === 1 ? 'token pair' : 'token pairs';
    return {
      allowed: false,
      reason: `Stage 7 sign-off blocked: Dual-Theme WCAG AA contrast check has ${failures.length} failing ${pairWord}. Fix the accent color to unlock sign-off.`,
    };
  }

  if (room.studioId === 'film' && target === maxStages && !canApproveFilmStage7(room)) {
    const missing = getFilmStage7MissingRequirements(room);
    return {
      allowed: false,
      reason: `Stage 7 sign-off blocked: Missing verified stitched master receipt${missing.length === 1 ? '' : 's'} (${missing.join(', ')}).`,
    };
  }

  return { allowed: true, reason: null };
}

/**
 * Revokes Film Studio Stage 7 sign-off (`highestApprovedStage: 7 -> 6`)
 * whenever required stitched master receipts (`master16x9` and `master9x16`)
 * are missing or invalid, while keeping Stage 7 unlocked for remediation.
 */
export function reconcileFilmStudioRoomState(
  room: IsolatedStudioRoomState
): IsolatedStudioRoomState {
  if (room.studioId !== 'film') return room;
  const maxStages = STUDIO_STAGE_DEFINITIONS.film.length;
  if (room.highestApprovedStage >= maxStages && !canApproveFilmStage7(room)) {
    return {
      ...room,
      highestApprovedStage: maxStages - 1,
    };
  }
  return room;
}

function resolveHbhlClubFromSelection(selection: string): HbhlClubBlueprint {
  const trimmed = selection.trim();
  const lower = trimmed.toLowerCase();

  const direct = HBHL_CLUBS.find(
    (club) =>
      lower === club.abbr.toLowerCase() ||
      lower === club.name.toLowerCase() ||
      lower.includes(club.name.toLowerCase()) ||
      new RegExp(`\\b${club.abbr.toLowerCase()}\\b`).test(lower)
  );
  if (direct) return direct;

  if (
    lower.includes('huskies') ||
    lower.includes('hbh') ||
    lower.includes('defensive') ||
    lower.includes('box')
  ) {
    return HBHL_CLUBS.find((c) => c.abbr === 'OTT') ?? HBHL_CLUBS[0];
  }
  if (
    lower.includes('barnstormers') ||
    lower.includes('bsm') ||
    lower.includes('royal road')
  ) {
    return HBHL_CLUBS.find((c) => c.abbr === 'TOR') ?? HBHL_CLUBS[0];
  }

  return HBHL_CLUBS[0];
}

function resolveEcsCartridgeFromSelection(selection: string): EcsGameGenome {
  const trimmed = selection.trim();
  const lower = trimmed.toLowerCase();

  const direct = ECS_GAME_CARTRIDGES.find(
    (c) =>
      c.id.toLowerCase() === lower ||
      c.name.toLowerCase() === lower ||
      lower.includes(c.id.toLowerCase()) ||
      lower.includes(c.name.toLowerCase())
  );
  if (direct) return direct;

  if (
    lower.includes('mech') ||
    lower.includes('iron timber') ||
    lower.includes('crypt') ||
    lower.includes('dungeon')
  ) {
    return (
      ECS_GAME_CARTRIDGES.find((c) => c.id === 'iron_crypt_tactics') ??
      ECS_GAME_CARTRIDGES[0]
    );
  }
  if (
    lower.includes('starfighter') ||
    lower.includes('viper') ||
    lower.includes('space') ||
    lower.includes('6dof')
  ) {
    return (
      ECS_GAME_CARTRIDGES.find((c) => c.id === 'nebula_viper_6dof') ??
      ECS_GAME_CARTRIDGES[0]
    );
  }
  if (lower.includes('hover') || lower.includes('canyon')) {
    return (
      ECS_GAME_CARTRIDGES.find((c) => c.id === 'canyon_hover_raid') ??
      ECS_GAME_CARTRIDGES[0]
    );
  }
  if (lower.includes('platform') || lower.includes('sky') || lower.includes('spire')) {
    return (
      ECS_GAME_CARTRIDGES.find((c) => c.id === 'skyspire_ruins') ??
      ECS_GAME_CARTRIDGES[0]
    );
  }

  return ECS_GAME_CARTRIDGES[0];
}

function isEcsCartridgeSelection(selection: string): boolean {
  const lower = selection.trim().toLowerCase();
  if (!lower) return false;
  if (lower.startsWith('ecs')) return true;
  if (
    ECS_GAME_CARTRIDGES.some(
      (c) =>
        lower === c.id.toLowerCase() ||
        lower === c.name.toLowerCase() ||
        lower.includes(c.id.toLowerCase()) ||
        lower.includes(c.name.toLowerCase())
    )
  ) {
    return true;
  }
  return (
    lower.includes('starfighter') ||
    lower.includes('mech') ||
    lower.includes('iron timber') ||
    lower.includes('viper') ||
    lower.includes('6dof') ||
    lower.includes('hover') ||
    lower.includes('canyon') ||
    lower.includes('spire')
  );
}

/**
 * Deterministic mapper from Game Studio room settings to the live 60fps engine payload.
 * Enforces 0% hidden assist whenever `gameRuleFence === 'hbhl_sim'`.
 */
export function resolveGameStudioEngineLaunchPayload(
  room: Pick<
    IsolatedStudioRoomState,
    | 'selectedCartridgeOrClub'
    | 'gameRuleFence'
    | 'ageTier'
    | 'iceFriction'
    | 'passSnapAssist'
  > & { armedMagicTrickIds?: string[] },
  requestedDivision?: 'hbhl_sim' | 'pure_beef'
): GameStudioEngineLaunchPayload {
  const inferredDivision: 'hbhl_sim' | 'pure_beef' =
    room.gameRuleFence === 'hbhl_sim'
      ? 'hbhl_sim'
      : room.gameRuleFence === 'pure_beef'
        ? 'pure_beef'
        : isEcsCartridgeSelection(room.selectedCartridgeOrClub)
          ? 'pure_beef'
          : 'hbhl_sim';
  const division: 'hbhl_sim' | 'pure_beef' =
    requestedDivision ?? inferredDivision;
  const effectiveFence: GameDivisionRuleFence =
    division === 'hbhl_sim' ? 'hbhl_sim' : room.gameRuleFence;

  const engineMode: 'hbhl' | 'ecs' = division === 'hbhl_sim' ? 'hbhl' : 'ecs';
  const engineTab: 'academy' | 'play' =
    division === 'hbhl_sim' ? 'academy' : 'play';

  const ageTier = normalizeGameAgeTier(room.ageTier);
  const ageTierId: AgeCoachingTierId =
    ageTier === 'U10' ? 'u11' : ageTier === 'U18' ? 'u18' : 'u14';
  const tierSpec = AGE_COACHING_TIERS[ageTierId];

  const iceRetention = normalizeGameIceFriction(room.iceFriction);
  const effectiveGlideFriction = Number(
    clampGameNum((1 - iceRetention) * 12, 0.08, 2.4).toFixed(3)
  );
  const effectiveAssistPct = getEffectiveGameAssistPct(
    effectiveFence,
    room.passSnapAssist,
    room.armedMagicTrickIds
  );

  const activeClub = resolveHbhlClubFromSelection(room.selectedCartridgeOrClub);
  const rivalClub =
    HBHL_CLUBS.find(
      (c) => c.abbr !== activeClub.abbr && c.styleGroup !== activeClub.styleGroup
    ) ?? HBHL_CLUBS[1];

  const speedScale =
    ageTier === 'U10' ? 0.82 : ageTier === 'U18' ? 1.08 : 0.96;

  const gameGenome: PhysicsGameGenome = structuredClone(GAME_TEMPLATES[0]);
  gameGenome.homeTeam = { ...activeClub.palette };
  gameGenome.awayTeam = { ...rivalClub.palette };
  gameGenome.physics.glideFriction = effectiveGlideFriction;
  gameGenome.actor.maxSpeed = Number(
    clampGameNum(gameGenome.actor.maxSpeed * speedScale, 10, 28).toFixed(2)
  );
  gameGenome.rules.aiSkill = tierSpec.aiSkill;
  if (effectiveAssistPct > 0) {
    gameGenome.ball.magneticCarry = Number(
      clampGameNum(
        gameGenome.ball.magneticCarry + (effectiveAssistPct / 100) * 0.4,
        0,
        1
      ).toFixed(3)
    );
  }

  const baseEcs = resolveEcsCartridgeFromSelection(room.selectedCartridgeOrClub);
  const ecsGenome: EcsGameGenome = structuredClone(baseEcs);
  const ecsSpeedScale =
    ageTier === 'U10' ? 0.86 : ageTier === 'U18' ? 1.06 : 0.96;
  const ecsGlideSpeedScale = clampGameNum(
    1 + (iceRetention - DEFAULT_GAME_ICE_FRICTION) * 4,
    0.9,
    1.06
  );
  const frictionDelta = effectiveGlideFriction - 0.18;
  ecsGenome.archetypes = ecsGenome.archetypes.map((arch) => {
    if (arch.team === 'player') {
      return {
        ...arch,
        speed: Number(
          clampGameNum(
            arch.speed * ecsSpeedScale * ecsGlideSpeedScale,
            6,
            42
          ).toFixed(2)
        ),
        drag: Number(
          clampGameNum(arch.drag + frictionDelta * 0.5, 0.2, 6).toFixed(3)
        ),
      };
    }
    const nextDrag =
      arch.body === 'dynamic'
        ? Number(
            clampGameNum(arch.drag + frictionDelta * 0.5, 0.2, 6).toFixed(3)
          )
        : arch.drag;
    const nextRadius =
      effectiveAssistPct > 0 &&
      (arch.team === 'projectile' || arch.team === 'pickup')
        ? Number(
            clampGameNum(
              arch.radius * (1 + (effectiveAssistPct / 100) * 0.6),
              0.25,
              8
            ).toFixed(3)
          )
        : arch.radius;
    if (nextDrag === arch.drag && nextRadius === arch.radius) {
      return arch;
    }
    return {
      ...arch,
      drag: nextDrag,
      radius: nextRadius,
    };
  });

  return {
    engineMode,
    engineTab,
    activeClub,
    ageTierId,
    engineTimeScale: tierSpec.simTimeScale,
    effectiveAssistPct,
    effectiveGlideFriction,
    gameGenome,
    ecsGenome,
    activePolicyPatch: {
      reactionDelayMs: Math.max(180, tierSpec.aiReactionMs),
      physicsParityLocked: effectiveAssistPct === 0,
    },
  };
}

export const STUDIO_VISUAL_ASSETS = {
  starlightClearingHero:
    '/src/assets/images/starlight_clearing_hero_1796693436652.jpg',
  mistyShorelineChorus:
    '/src/assets/images/misty_shoreline_chorus_1796693438790.jpg',
  starlightCrownBridge:
    '/src/assets/images/starlight_crown_bridge_1796693438004.jpg',
  castAiylaSinger: '/src/assets/images/cast_aiyla_singer_1796693438851.jpg',
  castTwilightRanger:
    '/src/assets/images/cast_twilight_ranger_1796693442353.jpg',
  propAmberLantern: '/src/assets/images/prop_amber_lantern_1796693440487.jpg',
} as const;

export interface ReferenceContactSheetItem {
  id: 'higgsfield' | 'google_flow' | 'runway';
  sourceName: string;
  badge: string;
  imageUrl: string;
  summary: string;
  patternsMapped: string[];
}

export const REFERENCE_CONTACT_SHEETS: ReferenceContactSheetItem[] = [
  {
    id: 'higgsfield',
    sourceName: 'Higgsfield Cinema Studio & Soul-ID',
    badge: 'Cinema Cockpit · Soul-ID · DoP · Draw-to-Video',
    imageUrl: '/assets/aistudio/06_ref_higgsfield_3192ace7.jpg',
    summary:
      'Dark 16:9 Cinema Monitor cockpit, Stage 2 Soul-ID 3-angle character turnarounds (Back / Front / 90° Profile), plain-English DoP camera motion cards, and Draw-Over-Frame annotations.',
    patternsMapped: [
      'Stage 1 Dark 16:9 Cinema Monitor + Art Style Pack + 2×2 World Bible',
      'Stage 2 Soul-ID Multi-Angle Turnaround + Lit / Clay / Topology toggle',
      'Stage 3 Visual DoP Camera Cards + Circle / Motion Arrow / Note sketchpad',
    ],
  },
  {
    id: 'google_flow',
    sourceName: 'Google Flow SceneBuilder & @Ingredients',
    badge: '@Ingredients · Extend / Insert / Remove / Camera',
    imageUrl: '/assets/aistudio/07_ref_google_flow_e68657d9.jpg',
    summary:
      'Calm project grid, @Ingredient pills (@ElvenQueen, @RangerKing, @Shieldmaiden, @MirrorPond, @CrystalTear), and the Extend / Insert / Remove / Camera combiner bar directly below the hero frame.',
    patternsMapped: [
      'Bottom @Ingredient Combiner Bar feeding plain-English story prompts',
      'Extend / Insert / Remove / Camera quick action bar below central monitor',
      'Chronological 12-Beat / 4-Act Scene Arc above the beat-synced waveform',
    ],
  },
  {
    id: 'runway',
    sourceName: 'Runway References, Act-Two & 50/50 Wipe',
    badge: 'Jarvis-in-the-Box · Silent Acting · 50/50 Wipe',
    imageUrl: '/assets/aistudio/05_ref_runway_27a0c9b1.jpg',
    summary:
      'Conversational Jarvis Side Snap Dock with Ctrl+V visual paste, "Place in Box" 1-click insertion, Silent Acting performance lock, and 50/50 Draft <-> Final wipe comparison.',
    patternsMapped: [
      'Always-ready Jarvis Side Snap Dock with Ctrl+V paste & Place in Box',
      'Silent Acting ON (allow_singing: 0 — closed lips, expressive eyes)',
      '50/50 3D Spatial Depth <-> Painted Look-Dev wipe comparison slider',
    ],
  },
];

export interface StoryBeat12Item {
  beatNumber: number;
  actLabel: string;
  timeRange: string;
  inSec: number;
  outSec: number;
  title: string;
  summary: string;
  continuityLock: string;
  sceneKey: 'clearing' | 'lantern' | 'shoreline' | 'rimlight';
}

export const WHERE_STARLIGHT_FALLS_12_BEATS: StoryBeat12Item[] = [
  {
    beatNumber: 1,
    actLabel: 'Act I · Memory & Vow',
    timeRange: '0:00–0:15',
    inSec: 0,
    outSec: 15,
    title: 'Mirror-Pond Crystal Tear',
    summary:
      'Present night on the dry mossy stone bank under cool indigo starlight only. The Elven Queen holds the delicate glowing Crystal Teardrop reflecting memory backward.',
    continuityLock:
      'Seated on dry mossy bank (never in water, zero torches at Mirror Pond); Silent Acting ON.',
    sceneKey: 'clearing',
  },
  {
    beatNumber: 2,
    actLabel: 'Act I · Memory & Vow',
    timeRange: '0:15–0:30',
    inSec: 15,
    outSec: 30,
    title: 'Twilight Silver-Birch Meeting',
    summary:
      'Warm amber dusk filters through silver-birch trunks; the young uncrowned Ranger-King in weathered Forest Cloak meets the Elven Queen’s silent gaze.',
    continuityLock:
      'Dark raven hair & pointed ears on Elven Queen; weathered Forest Cloak (uncrowned) on Ranger-King.',
    sceneKey: 'lantern',
  },
  {
    beatNumber: 3,
    actLabel: 'Act I · Memory & Vow',
    timeRange: '0:30–0:45',
    inSec: 30,
    outSec: 45,
    title: 'The Flower Hill Vow',
    summary:
      'On the twilight blossom hill, the Elven Queen places the Starlight Pendant into the Ranger-King’s palm in an eternal silent vow.',
    continuityLock:
      'Starlight Pendant prop transfer locked; closed-lip expressive close-up.',
    sceneKey: 'lantern',
  },
  {
    beatNumber: 4,
    actLabel: 'Act II · Heartbreak, Dark Drop & Storm Battle',
    timeRange: '0:45–1:00',
    inSec: 45,
    outSec: 60,
    title: 'Stone Hall Unspoken Parting',
    summary:
      'Pre-dawn pillars at Stone Hall & Hearth; the golden-blonde Shieldmaiden in her White Gown watches the Ranger-King ride east toward shadow.',
    continuityLock:
      'Golden-blonde hair & rounded human ears on Shieldmaiden (distinct from Elven Queen).',
    sceneKey: 'shoreline',
  },
  {
    beatNumber: 5,
    actLabel: 'Act II · Heartbreak, Dark Drop & Storm Battle',
    timeRange: '1:00–1:15',
    inSec: 60,
    outSec: 75,
    title: 'Eye of Sauron Awakening (1:03.3 Bass Drop)',
    summary:
      'At 1:03.3 heavy bass drop, the blazing molten Eye ignites between obsidian horns of the Dark Tower above the armored Shadow Wraith-King and separate Winged Fell-Dragon.',
    continuityLock:
      'Two separate foes: spiked-steel Shadow Wraith-King + unarmored four-legged Winged Fell-Dragon (Ruskin <= 84%).',
    sceneKey: 'rimlight',
  },
  {
    beatNumber: 6,
    actLabel: 'Act II · Heartbreak, Dark Drop & Storm Battle',
    timeRange: '1:15–1:30',
    inSec: 75,
    outSec: 90,
    title: 'Storm Ridge Banner Charge',
    summary:
      'The Ranger-King charges across Storm Ridge beneath the indigo Seven-Star Banner beside the disguised Helmeted Shieldmaiden Rider (Dernhelm).',
    continuityLock:
      'Shieldmaiden in silver battle mail & crest helm; Seven-Star Banner wind driven by Bass stem.',
    sceneKey: 'shoreline',
  },
  {
    beatNumber: 7,
    actLabel: 'Act II · Heartbreak, Dark Drop & Storm Battle',
    timeRange: '1:30–1:45',
    inSec: 90,
    outSec: 105,
    title: 'Storm Ridge Shield-Clash',
    summary:
      'Bareheaded Golden Shieldmaiden (helm fallen on wet slate) fights shoulder-to-shoulder with the Ranger-King until Wraith-King and Fell-Dragon shatter into ember dust.',
    continuityLock:
      'Drum peaks trigger weapon sparks & downbeat camera cuts; two separate foes maintained.',
    sceneKey: 'rimlight',
  },
  {
    beatNumber: 8,
    actLabel: 'Act III · Graceful Release & Reunion',
    timeRange: '1:45–2:00',
    inSec: 105,
    outSec: 120,
    title: 'Sunbreak & The Winged Crown',
    summary:
      'First rose-gold sunbreak pierces the storm clouds; the Golden Shieldmaiden lifts the Winged Silver Crown cleanly and lets go with quiet grace.',
    continuityLock:
      'Warm rose-gold sunbreak rim light; silent emotional gaze shift on vocal entry.',
    sceneKey: 'lantern',
  },
  {
    beatNumber: 9,
    actLabel: 'Act III · Graceful Release & Reunion',
    timeRange: '2:00–2:15',
    inSec: 120,
    outSec: 135,
    title: 'White Tree Crown Reunion (2:00 Chorus Peak)',
    summary:
      'Sunlit Marble Citadel courtyard beneath the Seven-Star Banner and bursting White Tree blossoms; the Ranger-King in Royal Armor & Winged Crown reunites with the Elven Queen.',
    continuityLock:
      '2:00 Chorus Peak anchor; Ranger-King wardrobe upgraded to Royal Armor & Winged Silver Crown.',
    sceneKey: 'rimlight',
  },
  {
    beatNumber: 10,
    actLabel: 'Act IV · Seasons, Mortal Farewell & Starlight Bookend',
    timeRange: '2:15–2:30',
    inSec: 135,
    outSec: 150,
    title: 'Four Seasons Beside the Tree',
    summary:
      'Unbroken Steadicam walk around the White Tree cycling spring blossoms -> summer amber -> autumn crimson -> winter frost as silver grey touches only the mortal Ranger-King.',
    continuityLock:
      'Texas-Switch seasonal pass; Elven Queen remains ageless while mortal Ranger-King ages gracefully.',
    sceneKey: 'clearing',
  },
  {
    beatNumber: 11,
    actLabel: 'Act IV · Seasons, Mortal Farewell & Starlight Bookend',
    timeRange: '2:30–2:45',
    inSec: 150,
    outSec: 165,
    title: 'Golden Mallorn Wood Farewell',
    summary:
      'Years later in Golden Mallorn Autumn Wood; the Elven Queen kneels calmly beside his carved stone bier under folded cloak, Starlight Pendant, and Winged Crown.',
    continuityLock:
      'Grounded stillness, zero ghost apparitions, silent reverence.',
    sceneKey: 'lantern',
  },
  {
    beatNumber: 12,
    actLabel: 'Act IV · Seasons, Mortal Farewell & Starlight Bookend',
    timeRange: '2:45–3:00',
    inSec: 165,
    outSec: 180,
    title: 'Mirror Pond & Twin Stars',
    summary:
      'Present-night bookend on the dry mossy Mirror Pond bank (empty hands, zero pendant, zero torches); Twin Companion Stars gleam side-by-side in the glass water and sky.',
    continuityLock:
      'Empty hands bookend matching Beat 1 bank geography; Twin Stars reflection locked.',
    sceneKey: 'shoreline',
  },
];

export const NINE_FILM_TOOL_MIX_PILLS = [
  'Studio 3D Scene Builder',
  '3D Hero Model Builder',
  'Music-Reactive Shader Effects',
  'Motion Plate Overlay',
  'Cinema Motion Finish',
  'Silent Acting (Zero Lip-Sync)',
  'Reference Clip Camera Match',
  '6-Track Music Separation',
  'Sharp 4K Detail Upscale',
] as const;

export interface StudioProjectPreset {
  id: string;
  studioId: IsolatedStudioId;
  projectTitle: string;
  kindTag: string;
  hubSubtitle: string;
  storyOrConceptText: string;
  lockedStyleId: string;
  pipelineTrack?: 'track_1_narrative_3d' | 'track_2_pure_code_60fps';
  gameRuleFence?: GameDivisionRuleFence;
  selectedCartridgeOrClub?: string;
  appHeadline?: string;
  appPrimaryCta?: string;
  appAccentHex?: string;
  appSvgBadgeText?: string;
  songLabel?: string;
  bpm?: number;
}

export const STUDIO_PROJECTS_CATALOG: Record<
  IsolatedStudioId,
  StudioProjectPreset[]
> = {
  film: [
    {
      id: 'prj_90f9526b6de8',
      studioId: 'film',
      projectTitle: "Sister's Video — Where Starlight Falls",
      kindTag: 'Track 1 · Narrative AI-over-3D Film',
      hubSubtitle:
        'Stage 1 · Song: Where Starlight Falls — Aiyla Xira · 12-Beat / 4-Act Story',
      storyOrConceptText:
        'On a dry mossy bank beside the dark Mirror Pond under cool indigo starlight, the Elven Queen holds a single glowing Crystal Teardrop that reflects her memory across 4 Acts (12 beats, 3:00 @ 157.89 BPM): meeting the uncrowned Ranger-King in Silver-Birch dusk, the Flower Hill Starlight Pendant vow, the Golden Shieldmaiden’s unspoken parting at Stone Hall, the 1:03.3 Eye of Sauron bass drop & Storm Ridge clash against the separate Wraith-King and Fell-Dragon, the 2:00 White Tree Crown Reunion, Four Seasons aging, Golden Mallorn farewell, and Twin Companion Stars over Mirror Pond. Silent Acting ON (zero lip-sync).',
      lockedStyleId: 'style_mythic_oil_chiaroscuro',
      pipelineTrack: 'track_1_narrative_3d',
      songLabel: 'Where Starlight Falls — Aiyla Xira',
      bpm: 158,
    },
    {
      id: 'prj_harmonic_frequencies_track2',
      studioId: 'film',
      projectTitle: 'Harmonic Frequencies — 6-Stem 3D Visualizer Mix',
      kindTag: 'Track 2 · Pure-Code 60fps Three.js & GLSL',
      hubSubtitle:
        'Stage 1 · 6-Stem FLAC Score V2 · Procedural 60fps Three.js Cinema & 9:16 Cutdowns',
      storyOrConceptText:
        '100% procedural 60fps Three.js WebGL2 / GLSL visualizer movie driven by Tea Ride Stem Score V2 (Drums, Bass, Vocals, Guitar, Piano, Other) locked to AudioContext.currentTime with studio softbox PMREM reflections, instanced twilight flora, and dual 16:9 + 9:16 native cameras.',
      lockedStyleId: 'style_twilight_cinema',
      pipelineTrack: 'track_2_pure_code_60fps',
      songLabel: 'Harmonic Frequencies — 6-Stem Master',
      bpm: 128,
    },
  ],
  game: [
    {
      id: 'prj_cyborg_dj',
      studioId: 'game',
      projectTitle: 'Cyborg DJ — Chromatic Resonator',
      kindTag: '4-Stem DJ & Rhythm Game',
      hubSubtitle: 'Stage 1 · 4-Stem DJ & Rhythm Game · Tea Ride 400ms Look-Ahead',
      storyOrConceptText:
        'Beat-locked 4-stem DJ & 3D rhythm arena powered by single-clock AudioContext stem isolator sweeps, 400ms pre-beat Tea Ride visual wind-up, reactive stage lighting capped <= 3 flashes/sec, and locked 60fps input responsiveness.',
      lockedStyleId: 'game_nebula_arcade',
      gameRuleFence: 'pure_beef',
      selectedCartridgeOrClub: 'ECS · Starfighter Canyon Run',
      songLabel: 'Chromatic Resonator — 4-Stem Club Deck',
      bpm: 132,
    },
    {
      id: 'prj_hbhl_hockey',
      studioId: 'game',
      projectTitle: 'Home Barn Hockey (HBHL)',
      kindTag: 'Sports Game · Honest Barn Sim',
      hubSubtitle: 'Stage 1 · Sports Game · Real Skate Physics & Whistle Coaching',
      storyOrConceptText:
        'Honest 3D Barn Hockey Academy simulation (U8–U18 Royal Road) with real ice edge friction, whistle coaching pauses, 12-future physics time-travel forks, and strict rule-fence separation from arcade hit-stop or rubber-banding.',
      lockedStyleId: 'game_timber_barn_pbr',
      gameRuleFence: 'hbhl_sim',
      selectedCartridgeOrClub: 'BSM · Barnstormers U14',
      songLabel: 'Barn Organ & Crowd Stems',
      bpm: 124,
    },
  ],
  app: [
    {
      id: 'prj_port_departure_clock',
      studioId: 'app',
      projectTitle: 'Port Departure Companion — Ship-vs-Port Clock',
      kindTag: 'Offline Travel Utility · Dual-Theme PWA',
      hubSubtitle: 'Stage 1 · Offline Ship Time (14:20) vs Walk Back By (15:45) Buffer',
      storyOrConceptText:
        'Calm offline-first cruise & port companion displaying live Ship Time (14:20) beside conservative P90 Walk-Back-By buffer time (15:45) with zero network dependency, 44px+ touch targets, and side-by-side Obsidian Dark (#0B0E14) + Sunlight Paper (#F4F5F7) readability.',
      lockedStyleId: 'app_dual_obsidian_sunlight',
      appHeadline: 'Never Miss All-Aboard: Offline Ship Time vs. Port Buffer Clock',
      appPrimaryCta: 'Lock Ship Time & Start Offline Buffer',
      appAccentHex: '#F59E0B',
      appSvgBadgeText: 'PORT COMPANION',
    },
    {
      id: 'prj_nb_storefront',
      studioId: 'app',
      projectTitle: 'North Barn Storefront & Release Intake',
      kindTag: 'Client Web & Release Storefront',
      hubSubtitle: 'Stage 1 · Editorial Dark-Glass Storefront · 40% Calm Breathing Room',
      storyOrConceptText:
        'Editorial dark-glass release storefront and client intake portal with 40% calm open breathing room, instant SHA-256 verified downloads, layered SVG crest branding, and Dual-Theme WCAG AAA contrast.',
      lockedStyleId: 'app_dual_obsidian_sunlight',
      appHeadline: 'North Barn Studio — Verified Releases & Client Intake',
      appPrimaryCta: 'Browse Master Releases',
      appAccentHex: '#2DD4BF',
      appSvgBadgeText: 'NORTH BARN',
    },
    {
      id: 'prj_live_agy_parallel',
      studioId: 'app',
      projectTitle: 'Live Agy Parallel Check (Dual-Theme Utility)',
      kindTag: 'Offline-First Utilities & Dual-Theme Web',
      hubSubtitle: 'Stage 1 · Master Screen Diagram + Carbon Critic + What-Drives-What',
      storyOrConceptText:
        'One-card-at-a-time executive helper and parallel stage verifier with voice-first capture, deterministic Master Screen Diagram + Carbon UI Critic checks, and offline IndexedDB sync.',
      lockedStyleId: 'app_dual_obsidian_sunlight',
      appHeadline: 'Calm Executive Helper — One Focused Card at a Time',
      appPrimaryCta: 'Open Parallel Check',
      appAccentHex: '#38BDF8',
      appSvgBadgeText: 'PARALLEL VERIFIED',
    },
  ],
};

export interface StudioStageDefinition {
  stage: number;
  shortLabel: string;
  fullTitle: string;
  coachSummary: string;
}

export const STUDIO_STAGE_DEFINITIONS: Record<
  IsolatedStudioId,
  StudioStageDefinition[]
> = {
  film: [
    {
      stage: 1,
      shortLabel: '1 · Story & Song',
      fullTitle: 'Stage 1 — World, 12-Beat Story, Song & Art Style',
      coachSummary:
        'Shape the 12-Beat / 4-Act story with Jarvis, verify 4-stem Tea Ride locks + Silent Acting (no lip-sync), and lock Mythic Oil & Chiaroscuro.',
    },
    {
      stage: 2,
      shortLabel: '2 · Cast & Props',
      fullTitle: 'Stage 2 — Multi-Angle Soul-ID Cast, Locations & Props Vault',
      coachSummary:
        'Lock Elven Queen, Ranger-King, Golden Shieldmaiden, Mirror Pond, and Crystal Teardrop turnarounds via Ctrl+V paste, Drive, or 3D Sculpt.',
    },
    {
      stage: 3,
      shortLabel: '3 · 3D Beat Blocks',
      fullTitle: 'Stage 3 — 3D Beat Blockouts, DoP Camera & Draw-Over-Frame',
      coachSummary:
        'Toggle the 9 Film Tool-Mix overrides, sketch Circle / Motion Arrow / Note guides over frames, or block out beats on the live 3D Stage.',
    },
    {
      stage: 4,
      shortLabel: '4 · Paint Frames',
      fullTitle: 'Stage 4 — Start / Mid / End Paint Guides & Flipbook',
      coachSummary:
        'Inspect Start, Mid, and End continuity anchor frames plus fused Depth + Normal spatial guides before committing RunPod 48 GB video takes.',
    },
    {
      stage: 5,
      shortLabel: '5 · Video Over 3D',
      fullTitle: 'Stage 5 — 48 GB RunPod Video Over 3D (Wan 2.2 VACE)',
      coachSummary:
        'Queue 3D-guided video takes to your 48 GB RunPod Headless ComfyUI worker (0.62 close-up, 0.72 balanced, 0.82 wide) with 45s auto-sync monitoring.',
    },
    {
      stage: 6,
      shortLabel: '6 · Edit & Color',
      fullTitle: 'Stage 6 — Beat-Locked Edit, Shared LUT Color & Captions',
      coachSummary:
        'Review 157.89 BPM downbeat cuts, shared Ruskin-safe film color grading, and silent-acting pacing across all 4 Acts.',
    },
    {
      stage: 7,
      shortLabel: '7 · 4K Master',
      fullTitle: 'Stage 7 — Dual Native Masters (16:9 4K Cinema + 9:16 Shorts)',
      coachSummary:
        'Screen Master Video A (16:9 3840×2160, FOV 32–35) alongside dedicated Master Video B (9:16 1080×1920, FOV 40 Mobile Safe Box).',
    },
  ],
  game: [
    {
      stage: 1,
      shortLabel: '1 · Core Loop',
      fullTitle: 'Stage 1 — Core Loop, Project Vault & Division Rule Fence',
      coachSummary:
        'Switch between Cyborg DJ (4-Stem Rhythm) and Home Barn Hockey (HBHL Honest Sim), pin Production Tool Mix, and lock rule boundaries.',
    },
    {
      stage: 2,
      shortLabel: '2 · World & Cast',
      fullTitle: 'Stage 2 — Arena, Rigs & Team / Archetype Vault',
      coachSummary:
        'Select or sculpt 3D arenas, HBHL clubs, or rhythm stage rigs inside an isolated Game Studio vault.',
    },
    {
      stage: 3,
      shortLabel: '3 · Controls & Math',
      fullTitle: 'Stage 3 — Controls, Sample-Clock / Physics Math & Anti-Cheat',
      coachSummary:
        'Tune responsive controls, single-clock audio/physics invariants, and zero hidden rubber-banding in Honest Sim mode.',
    },
    {
      stage: 4,
      shortLabel: '4 · Playable Slice',
      fullTitle: 'Stage 4 — Live 60fps 3D Playable Vertical Slice',
      coachSummary:
        'Playtest your live 60fps Three.js rink or ECS rhythm slice directly in Loom3D and fork 12 physics futures.',
    },
    {
      stage: 5,
      shortLabel: '5 · Audio & Juice',
      fullTitle: 'Stage 5 — Single-Clock Stem Sweeps, Foley & Safe Lighting',
      coachSummary:
        'Wire Tea Ride stems, reactive lighting (<= 3 flashes/sec), and honest tactile cues without violating your active division rule fence.',
    },
    {
      stage: 6,
      shortLabel: '6 · Playtest Gate',
      fullTitle: 'Stage 6 — Fair-Play Audit & Playable Build Sign-Off',
      coachSummary:
        'Run the playability & anti-cheat trainer audit, export GLB/cartridge bundle, and sign off Stage 6.',
    },
  ],
  app: [
    {
      stage: 1,
      shortLabel: '1 · Vision & Style',
      fullTitle: 'Stage 1 — Vision, Connections & Dual-Theme UI Style',
      coachSummary:
        'Capture core vision, inspect Master Screen Diagram + What-Drives-What connections, and lock Obsidian Dark (#0B0E14) + Sunlight (#F4F5F7).',
    },
    {
      stage: 2,
      shortLabel: '2 · Brand & Refs',
      fullTitle: 'Stage 2 — 3-Sheet Brand Kit, Editable SVG Vectors & Vault',
      coachSummary:
        'Craft clean layered SVG brand vectors, typography pairings, and pasted UI references inside an isolated App Vault.',
    },
    {
      stage: 3,
      shortLabel: '3 · Wireframes',
      fullTitle: 'Stage 3 — 1-for-1 Structural Wireframes (>= 40% Breathing Room)',
      coachSummary:
        'Lay out primary desktop and mobile screen hierarchy enforcing >= 40% calm open breathing room and >= 44px tap targets.',
    },
    {
      stage: 4,
      shortLabel: '4 · Visual Flow',
      fullTitle: 'Stage 4 — Component States, Forms & Navigation Flow',
      coachSummary:
        'Verify populated, empty, loading, and validation error states across every interactive route.',
    },
    {
      stage: 5,
      shortLabel: '5 · Live Takes',
      fullTitle: 'Stage 5 — Interactive Functional Prototype Takes',
      coachSummary:
        'Test live interactive state transitions, Ship-vs-Port clock buffers, keyboard navigation, and offline-first persistence.',
    },
    {
      stage: 6,
      shortLabel: '6 · Polish & Offline',
      fullTitle: 'Stage 6 — WCAG Contrast (>= 4.5:1), CSP & Offline Worker',
      coachSummary:
        'Audit WCAG AA/AAA contrast ratios in both Dark and Sunlight themes and verify offline caching readiness.',
    },
    {
      stage: 7,
      shortLabel: '7 · Master & Ship',
      fullTitle: 'Stage 7 — Dual-Theme Side-by-Side Screening (16:9 + 9:16)',
      coachSummary:
        'Inspect Desktop 16:9 Obsidian Dark (#0B0E14) alongside Mobile 9:16 Sunlight Paper (#F4F5F7) and export the SHA-256 verified bundle.',
    },
  ],
};

export interface JarvisAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
}

export interface StudioChatEntry {
  id: string;
  role: 'user' | 'jarvis';
  text: string;
  timestamp: string;
  stageContext: number;
  attachments?: JarvisAttachment[];
  quickApplyLabel?: string;
}

export interface VaultEntitySheet {
  id: string;
  studioId: IsolatedStudioId;
  kind: 'character' | 'place' | 'prop' | 'vector';
  name: string;
  angleLabel: string;
  description: string;
  reasonWhy: string;
  imageUrl: string;
  pinnedToWorldBible: boolean;
  sourceLabel?: string;
}

export interface ArtStylePackCard {
  id: string;
  title: string;
  subtitle: string;
  mediumPrompt: string;
  previewUrl: string;
  categoryBadge?: string;
  sourceBadge?: string;
  curatedBadge?: string;
  isCustom?: boolean;
  isDraft?: boolean;
}

export type Stage1SubStepId =
  | 'cockpit'
  | 'world_story'
  | 'song_beats'
  | 'art_style';

export interface FilmSceneTake {
  id: string;
  label: string;
  videoFileName?: string;
  videoUrl?: string;
  aspect?: '16:9' | '9:16';
  createdAtIso?: string;
}

export interface StitchedMasterCaptionReceipt {
  fileName: string;
  url: string;
  sizeBytes: number;
  updatedAtIso: string;
  scope: 'shared' | '16:9' | '9:16';
}

export interface StitchedMasterReceipt {
  aspect: '16:9' | '9:16';
  fileName: string;
  url: string;
  sizeBytes: number;
  durationSec: number;
  colorLook: string;
  clipCount: number;
  stitchedAtIso: string;
  caption?: StitchedMasterCaptionReceipt | null;
}

export interface FilmSceneBlockCard {
  id: string;
  beatNumber: number;
  actLabel: string;
  title: string;
  startSec: number;
  endSec: number;
  shotScale: string;
  cameraMove: string;
  vaceStrength: 0.62 | 0.72 | 0.82;
  directorPrompt: string;
  continuityLock: string;
  paintedPreviewUrl: string;
  sceneKey: 'clearing' | 'lantern' | 'shoreline' | 'rimlight';
  criticScore: number | null;
  criticStatus: 'unverified' | 'verified' | 'needs_fix' | 'queued_runpod';
  criticNote: string;
  runpodJobId?: string;
  start3DSnapUrl?: string;
  end3DSnapUrl?: string;
  aov3DSnapUrl?: string;
  controlVideoDataUrl?: string;
  controlVideoFilename?: string;
  controlVideoDurationSec?: number;
  controlVideoFrameCount?: number;
  start3DSnapUrl9x16?: string;
  end3DSnapUrl9x16?: string;
  aov3DSnapUrl9x16?: string;
  controlVideoDataUrl9x16?: string;
  controlVideoFilename9x16?: string;
  controlVideoDurationSec9x16?: number;
  controlVideoFrameCount9x16?: number;
  takes?: FilmSceneTake[];
  activeTakeId?: string;
  renderedClipFile16x9?: string;
  renderedClipFile9x16?: string;
}

export interface FilmSceneContinuityAudit {
  passed: boolean;
  score: number | null;
  issues: string[];
  summary: string;
}

export interface RunPodAntigravityShotPack {
  schemaVersion: 'northbarn.shotpack.v2';
  projectId: string;
  projectTitle: string;
  songLabel: string;
  bpm: number;
  runnerTargets: ShotPackRunnerTarget[];
  beatNumber: number;
  actLabel: string;
  sceneTitle: string;
  timing: {
    startSec: number;
    endSec: number;
    durationSec: number;
    fps: 24;
    frameCount: number;
  };
  lockedStyle: {
    id: string;
    title: string;
    mediumPrompt: string;
    ruskinLuminanceCap: 0.84;
  };
  performanceRules: {
    silentActingLocked: boolean;
    allowSinging: 0 | 1;
    continuityLock: string;
  };
  spatial3DGuide: {
    sceneKey: 'clearing' | 'lantern' | 'shoreline' | 'rimlight';
    shotScale: string;
    cameraMove: string;
    focalLengthMm?: number;
    vaceControlStrength: number;
    startCameraTransform: { fovDeg: number; zMeters: number; yawDeg: number };
    endCameraTransform: { fovDeg: number; zMeters: number; yawDeg: number };
  };
  dualMasterCameras: {
    masterA_16x9: { resolution: '3840x2160'; fovDeg: 34 };
    masterB_9x16: {
      resolution: '1080x1920';
      fovDeg: 40;
      mobileSafeBox: true;
    };
  };
  vace3DAnchors?: {
    rendererEngine: 'threejs_stage_v2';
    start_image: string | null;
    end_image: string | null;
    aov_depth_normal: string | null;
    control_video_webm: string | null;
    control_video_filename: string | null;
    control_video_duration_sec: number | null;
    control_video_frames: number | null;
  };
  pinnedWorldBibleRefs: Array<{
    id: string;
    kind: string;
    name: string;
    angleLabel: string;
    continuityNotes: string;
  }>;
  directorPrompt: string;
  exportedAtIso: string;
}

export interface VisualStoryIdeaCard {
  id: string;
  timecode: string;
  sectionTag: string;
  title: string;
  summary: string;
  previewUrl: string;
  sceneKey: 'clearing' | 'lantern' | 'shoreline' | 'rimlight';
  beatJumpSec: number;
}

export interface TeaStemLockRule {
  id: string;
  triggerId: string;
  triggerLabel: string;
  visualAction: string;
  detail: string;
  scope: string;
  strength: 'subtle' | 'balanced' | 'strong';
}

export interface TeaStemMixLevels {
  drumsDb: number;
  bassDb: number;
  melodicsDb: number;
  vocalsDb: number;
  lookAheadMs: number;
  soloLane: 'all' | 'drums' | 'bass' | 'melodics' | 'vocals';
  silentActingLocked: boolean;
}

export interface RevisionHistoryEntry {
  id: string;
  studioId: IsolatedStudioId;
  timestamp: string;
  fromStage: number;
  toStage: number;
  summary: string;
}

export interface PermanentStudioNote {
  id: string;
  targetScope: JarvisScopeId;
  kind: 'rule' | 'note';
  title: string;
  text: string;
  pinned: boolean;
  createdAt: string;
}

export interface OsProofStageReceipt {
  stage: 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
  status: 'pending' | 'verified' | 'awaiting_human' | 'bounced';
  shaShort: string | null;
  receiptOutput: string;
}

export interface StageMagicTrick {
  id: string;
  number: number;
  title: string;
  category:
    | 'optical-seam'
    | 'optical-overlay'
    | 'zero-latency'
    | 'psychoacoustic'
    | 'showmanship'
    | 'depth-optics'
    | 'change-blindness'
    | 'kinetic-timing'
    | 'retinal-optics';
  studios: IsolatedStudioId[];
  magicianSummary: string;
  clearCupMechanism: string;
  blocksInHbhlHonestSim: boolean;
  canvasMode:
    | 'peppers_ghost'
    | 'whip_pan_seam'
    | 'shepard_riser'
    | 'hit_stop_freeze'
    | 'parallax_depth'
    | 'saccade_swap'
    | 'anticipation_windup'
    | 'afterimage_glow'
    | 'optimistic_portal'
    | 'misdirection_spotlight';
}

export interface FrameAnnotationStroke {
  id: string;
  kind: 'circle' | 'arrow' | 'note';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  noteText?: string;
  color: string;
}

export interface AppPrototypeTask {
  id: string;
  title: string;
  done: boolean;
}

export interface AppConnectedScreen {
  id: 'nav_workspace' | 'nav_inventory' | 'nav_settings';
  menuLabel: string;
  title: string;
  connectsTo: string;
}

export const DEFAULT_APP_PROTOTYPE_TASKS: AppPrototypeTask[] = [
  {
    id: 'task_ship_clock_drift',
    title: 'Verify offline ship-vs-port clock drift',
    done: true,
  },
  {
    id: 'task_walkback_buffer',
    title: 'Check P90 walk-back buffer alert',
    done: false,
  },
  {
    id: 'task_dual_theme_contrast',
    title: 'Verify Dual-Theme WCAG AA contrast tokens',
    done: false,
  },
];

export const DEFAULT_APP_CONNECTED_SCREENS: AppConnectedScreen[] = [
  {
    id: 'nav_workspace',
    menuLabel: 'Workspace',
    title: '1. Field Checklist & Offline Tasks',
    connectsTo: 'Persists directly to local SQLite studio_rooms',
  },
  {
    id: 'nav_inventory',
    menuLabel: 'Saved Vault',
    title: '2. Equipment & Brand Asset Library',
    connectsTo: 'Feeds Stage 2 SVG Vectors & Field Reports',
  },
  {
    id: 'nav_settings',
    menuLabel: 'Offline & Theme',
    title: '3. Dual-Theme & Offline Sync Controls',
    connectsTo: 'Switches #0B0E14 Dark / #F4F5F7 Sunlight',
  },
];

export interface IsolatedStudioRoomState {
  studioId: IsolatedStudioId;
  activeProjectId: string;
  projectTitle: string;
  kindTag: string;
  activeStage: number;
  highestApprovedStage: number;
  directorMode: DirectorMode;
  guideVisible: boolean;
  storyOrConceptText: string;
  lockedStyleId: string;
  stylePacks: ArtStylePackCard[];
  vaultEntities: VaultEntitySheet[];
  chatLog: StudioChatEntry[];
  historyLog: RevisionHistoryEntry[];
  activeToolOverrides: string[];
  armedMagicTrickIds: string[];
  // Film-specific look-dev & music sync state
  stage1SubStep: Stage1SubStepId;
  filmScenes: FilmSceneBlockCard[];
  filmColorLook?: string;
  stitchedMasters?: {
    master16x9?: StitchedMasterReceipt | null;
    master9x16?: StitchedMasterReceipt | null;
  };
  pipelineTrack: 'track_1_narrative_3d' | 'track_2_pure_code_60fps';
  activeSceneKey: 'clearing' | 'lantern' | 'shoreline' | 'rimlight';
  aspectMask: '16:9' | '2.39:1';
  draftWipePercent: number;
  playheadSec: number;
  durationSec: number;
  bpm: number;
  songLabel: string;
  teaMix: TeaStemMixLevels;
  teaLocks: TeaStemLockRule[];
  frameAnnotations: FrameAnnotationStroke[];
  selectedDopMotion: string;
  // Game-specific division rule fence, physics settings & fingerprinted audit receipt
  gameRuleFence: GameDivisionRuleFence;
  selectedCartridgeOrClub: string;
  iceFriction: number;
  passSnapAssist: number;
  ageTier: GameStudioAgeTier;
  gameAuditReceipt: PersistedGameAntiCheatReceipt | null;
  // App-specific dual-theme state
  appHeadline: string;
  appPrimaryCta: string;
  appAccentHex: string;
  appSvgBadgeText: string;
  appOfflineReady: boolean;
  appPrototypeTasks?: AppPrototypeTask[];
  appConnectedScreens?: AppConnectedScreen[];
}

export interface NorthBarnMultiStudioState {
  activeRoute: 'hub' | IsolatedStudioId;
  snapDockOpen: boolean;
  snapDockFloating: boolean;
  snapDockTab: SnapDockTabId;
  snapDockWidthPx: number;
  hubJarvisOpen: boolean;
  hubChatLog: StudioChatEntry[];
  permanentNotes: PermanentStudioNote[];
  osProofStages: OsProofStageReceipt[];
  osProofTicketTitle: string;
  osProofStrikes: number;
  osProofSpoofsBlocked: number;
  osProofLastGuardReport: string | null;
  studios: Record<IsolatedStudioId, IsolatedStudioRoomState>;
  filmPlan: VideoProjectPlan;
}

export const TEN_STAGE_MAGIC_TRICKS: StageMagicTrick[] = [
  {
    id: 'magic_peppers_ghost',
    number: 1,
    title: "Pepper's Ghost Glass Reflection",
    category: 'optical-overlay',
    studios: ['film', 'game', 'app'],
    magicianSummary:
      'Translucent starlight memory or HUD hologram floats inside physical room depth without heavy volumetric shaders.',
    clearCupMechanism:
      '45-degree angled glass plate blends an off-stage bright reflection layer at 38% additive screen opacity capped <= 84% Ruskin luminance.',
    blocksInHbhlHonestSim: false,
    canvasMode: 'peppers_ghost',
  },
  {
    id: 'magic_whip_pan_seam',
    number: 2,
    title: 'Texas Switch Whip-Pan Invisible Cut',
    category: 'optical-seam',
    studios: ['film', 'game'],
    magicianSummary:
      'Beat 10 Four Seasons walk around the White Tree feels like one unbroken continuous Steadicam take.',
    clearCupMechanism:
      'Matches directional motion-blur velocity vectors across a 6-frame horizontal tree-trunk pass on a drum transient.',
    blocksInHbhlHonestSim: false,
    canvasMode: 'whip_pan_seam',
  },
  {
    id: 'magic_shepard_riser',
    number: 3,
    title: 'Zimmer / Shepard Infinite Pitch Riser',
    category: 'psychoacoustic',
    studios: ['film', 'game'],
    magicianSummary:
      'Pre-drop tension climbs endlessly into the 1:03.3 Eye of Sauron bass drop without hitting shrill frequencies.',
    clearCupMechanism:
      'Three octave-spaced sine partials fade in at the bass floor while fading out at the top octave inside a bell-curve envelope.',
    blocksInHbhlHonestSim: false,
    canvasMode: 'shepard_riser',
  },
  {
    id: 'magic_hit_stop_freeze',
    number: 4,
    title: 'Sakurai 3-Frame Kinetic Hit-Stop & Shake',
    category: 'kinetic-timing',
    studios: ['game', 'film'],
    magicianSummary:
      'Storm Ridge shield-clashes and arcade impacts feel heavy at the exact millisecond of collision.',
    clearCupMechanism:
      'Pauses entity velocity integration for 48ms (3 frames at 60fps) while oscillating camera offset by 4px. Blocked in HBHL Honest Sim physics.',
    blocksInHbhlHonestSim: true,
    canvasMode: 'hit_stop_freeze',
  },
  {
    id: 'magic_anticipation_windup',
    number: 5,
    title: '400ms Pre-Beat Visual Wind-Up (Tea Ride)',
    category: 'showmanship',
    studios: ['film', 'game'],
    magicianSummary:
      'Characters, banners, and camera breathe and anticipate the 157.89 BPM downbeat naturally instead of reacting late.',
    clearCupMechanism:
      'Reads stem transient timestamps 400ms ahead on the audio buffer to begin actor weight-shift before the downbeat lands.',
    blocksInHbhlHonestSim: false,
    canvasMode: 'anticipation_windup',
  },
  {
    id: 'magic_parallax_depth',
    number: 6,
    title: 'Multi-Plane 2.5D Painted Parallax Stage',
    category: 'depth-optics',
    studios: ['film', 'app', 'game'],
    magicianSummary:
      'Mythic Oil & Chiaroscuro painted cards gain rich 3D camera dolly depth at 60fps with near-zero local GPU cost.',
    clearCupMechanism:
      'Separates foreground silver-birch trunks, mid-stage subject, and twilight horizon onto z-spaced planes moving at 1.0x, 0.55x, and 0.18x camera delta.',
    blocksInHbhlHonestSim: false,
    canvasMode: 'parallax_depth',
  },
  {
    id: 'magic_saccade_swap',
    number: 7,
    title: 'Blink / Saccade Change-Blindness Wardrobe Swap',
    category: 'change-blindness',
    studios: ['film', 'game'],
    magicianSummary:
      'Shieldmaiden helm-off reveal or Ranger Cloak -> Royal Armor transition executes cleanly without morph artifacts.',
    clearCupMechanism:
      'Executes the mesh/wardrobe swap during a foreground banner wipe or weapon spark flash when foveal tracking resets.',
    blocksInHbhlHonestSim: false,
    canvasMode: 'saccade_swap',
  },
  {
    id: 'magic_optimistic_portal',
    number: 8,
    title: 'Zero-Latency Optimistic Pre-Frame Curtain',
    category: 'zero-latency',
    studios: ['app', 'game'],
    magicianSummary:
      'Port Departure Clock views and arena doors feel instantaneous (0ms perceived wait) even offline.',
    clearCupMechanism:
      'Commits target shell geometry on pointer-down (80ms before click release) and hydrates secondary detail behind focal anchor.',
    blocksInHbhlHonestSim: false,
    canvasMode: 'optimistic_portal',
  },
  {
    id: 'magic_rubber_band_magnet',
    number: 9,
    title: 'Arcade Catch-Up Slipstream & Aim Assist',
    category: 'kinetic-timing',
    studios: ['game'],
    magicianSummary:
      'Keeps casual arcade races and rhythm boss runs dramatic on the final bar.',
    clearCupMechanism:
      'Applies +12% hidden drag reduction when trailing >25m. Strictly forbidden and auto-blocked in HBHL Honest Barn Sim.',
    blocksInHbhlHonestSim: true,
    canvasMode: 'misdirection_spotlight',
  },
  {
    id: 'magic_afterimage_glow',
    number: 10,
    title: 'Complementary Retinal Afterimage Rim-Light',
    category: 'retinal-optics',
    studios: ['film', 'app'],
    magicianSummary:
      'Crystal Teardrop and birch-wood amber glow look extra luminous without exceeding the 84% Ruskin brightness cap.',
    clearCupMechanism:
      'Pre-biases Mirror Pond night bank toward cool slate-indigo (#0F1B2D) for 1.5s so retinal cone contrast amplifies #F59E0B amber.',
    blocksInHbhlHonestSim: false,
    canvasMode: 'afterimage_glow',
  },
];

export const FILM_VISUAL_STORY_IDEAS: VisualStoryIdeaCard[] = [
  {
    id: 'idea_beat1_mirror_pond',
    timecode: '0:00',
    sectionTag: 'ACT I · BEAT 1',
    title: 'Mirror-Pond Crystal Tear',
    summary:
      'Dry mossy stone bank under cool indigo starlight (zero torches); Elven Queen holds the faceted Crystal Teardrop glowing with warm birch-wood memory.',
    previewUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
    sceneKey: 'clearing',
    beatJumpSec: 6,
  },
  {
    id: 'idea_beat5_eye_drop',
    timecode: '1:03',
    sectionTag: 'ACT II · BASS DROP',
    title: 'Storm Ridge & Seven-Star Charge',
    summary:
      'Heavy 1:03.3 bass drop ignites the Dark Tower before the Ranger-King and Helmeted Shieldmaiden charge Storm Ridge against the separate Wraith-King & Fell-Dragon.',
    previewUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
    sceneKey: 'shoreline',
    beatJumpSec: 63,
  },
  {
    id: 'idea_beat9_white_tree',
    timecode: '2:00',
    sectionTag: 'ACT III · CHORUS PEAK',
    title: 'White Tree Crown Reunion',
    summary:
      'Sunlit Marble Citadel courtyard beneath bursting White Tree blossoms as the crowned Ranger-King reunites silently with the Elven Queen.',
    previewUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
    sceneKey: 'rimlight',
    beatJumpSec: 120,
  },
];

export const GOOGLE_FLOW_INGREDIENTS = [
  {
    tag: '@ElvenQueen',
    insert:
      'Elven Queen (dark raven hair, pointed elven ears, pearl-ivory starlight gown, seated on dry mossy Mirror Pond bank, silent closed-lip acting)',
  },
  {
    tag: '@RangerKing',
    insert:
      'Ranger-King (weathered Forest Cloak in Act I -> Royal Armor & Winged Silver Crown at 2:00 Marble Citadel)',
  },
  {
    tag: '@Shieldmaiden',
    insert:
      'Golden Shieldmaiden / Éowyn (golden-blonde hair, rounded human ears, White Gown at Stone Hall -> silver battle mail on Storm Ridge)',
  },
  {
    tag: '@MirrorPond',
    insert:
      'Mirror Pond dry mossy stone bank under cool indigo starlight only (zero torches, glass Twin Stars reflection)',
  },
  {
    tag: '@CrystalTear',
    insert:
      'delicate faceted Crystal Teardrop & Starlight Pendant glowing <= 80% Ruskin luminance',
  },
] as const;

/**
 * Switches the active project inside an isolated studio room (`film`, `game`, or `app`)
 * without mutating either of the other two studio rooms.
 */
export function selectStudioProjectPreset(
  state: NorthBarnMultiStudioState,
  studioId: IsolatedStudioId,
  projectId: string
): NorthBarnMultiStudioState {
  const catalog = STUDIO_PROJECTS_CATALOG[studioId];
  const preset = catalog.find((p) => p.id === projectId);
  if (!preset) return state;

  const room = state.studios[studioId];
  const historyEntry: RevisionHistoryEntry = {
    id: `proj_switch_${studioId}_${Date.now()}`,
    studioId,
    timestamp: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    }),
    fromStage: room.activeStage,
    toStage: 1,
    summary: `Loaded project "${preset.projectTitle}" (${preset.kindTag}) inside isolated ${studioId.toUpperCase()} room.`,
  };

  const rawNextRoom: IsolatedStudioRoomState = {
    ...room,
    activeProjectId: preset.id,
    projectTitle: preset.projectTitle,
    kindTag: preset.kindTag,
    storyOrConceptText: preset.storyOrConceptText,
    lockedStyleId: preset.lockedStyleId,
    pipelineTrack: preset.pipelineTrack ?? room.pipelineTrack,
    gameRuleFence: preset.gameRuleFence ?? room.gameRuleFence,
    selectedCartridgeOrClub:
      preset.selectedCartridgeOrClub ?? room.selectedCartridgeOrClub,
    appHeadline: preset.appHeadline ?? room.appHeadline,
    appPrimaryCta: preset.appPrimaryCta ?? room.appPrimaryCta,
    appAccentHex: preset.appAccentHex ?? room.appAccentHex,
    appSvgBadgeText: preset.appSvgBadgeText ?? room.appSvgBadgeText,
    appOfflineReady: studioId === 'app' ? false : room.appOfflineReady,
    songLabel: preset.songLabel ?? room.songLabel,
    bpm: preset.bpm ?? room.bpm,
    ...(studioId === 'film' && preset.id !== room.activeProjectId
      ? { stitchedMasters: undefined, filmColorLook: undefined }
      : {}),
    historyLog: [historyEntry, ...room.historyLog],
  };
  const nextRoom =
    studioId === 'game'
      ? reconcileGameStudioRoomState(rawNextRoom)
      : studioId === 'app'
        ? reconcileAppStudioRoomState(rawNextRoom)
        : reconcileFilmStudioRoomState(rawNextRoom);

  return {
    ...state,
    activeRoute: studioId,
    studios: {
      ...state.studios,
      [studioId]: nextRoom,
    },
  };
}

/**
 * Checks whether a stage `targetStage` is unlocked given `highestApprovedStage`.
 * Stage 1 is always unlocked; Stage N requires Stage N-1 to be approved.
 */
export function isStudioStageUnlocked(
  room: Pick<IsolatedStudioRoomState, 'studioId' | 'highestApprovedStage'>,
  targetStage: number
): boolean {
  const maxStages = STUDIO_STAGE_DEFINITIONS[room.studioId].length;
  if (targetStage < 1 || targetStage > maxStages) return false;
  return targetStage <= room.highestApprovedStage + 1;
}

/**
 * Approves the current stage in an isolated studio room and advances to the next stage
 * (without mutating any other studio room).
 */
export function approveStudioStage(
  state: NorthBarnMultiStudioState,
  studioId: IsolatedStudioId,
  stageToApprove?: number
): NorthBarnMultiStudioState {
  const room = state.studios[studioId];
  const maxStages = STUDIO_STAGE_DEFINITIONS[studioId].length;
  const target = stageToApprove ?? room.activeStage;
  if (!isStudioStageUnlocked(room, target)) {
    return state;
  }
  if (studioId === 'game' && target === maxStages && !canApproveGameStage6(room)) {
    return state;
  }
  if (studioId === 'app' && target === maxStages && !canApproveAppStage7(room)) {
    return state;
  }
  if (studioId === 'film' && target === maxStages && !canApproveFilmStage7(room)) {
    const missing = getFilmStage7MissingRequirements(room);
    const blockedHighest = Math.min(room.highestApprovedStage, maxStages - 1);
    const blockedEntry: RevisionHistoryEntry = {
      id: `hist_${studioId}_blocked_${Date.now()}_${target}`,
      studioId,
      timestamp: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      fromStage: target,
      toStage: target,
      summary: `Stage ${target} sign-off blocked: missing verified stitched master receipts (${missing.join(', ')}).`,
    };
    return {
      ...state,
      studios: {
        ...state.studios,
        film: {
          ...room,
          highestApprovedStage: blockedHighest,
          historyLog: [blockedEntry, ...room.historyLog],
        },
      },
    };
  }

  const nextHighest = Math.min(
    maxStages,
    Math.max(room.highestApprovedStage, target)
  );
  const nextActive = Math.min(maxStages, target + 1);

  const historyEntry: RevisionHistoryEntry = {
    id: `hist_${studioId}_${Date.now()}_${target}`,
    studioId,
    timestamp: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    }),
    fromStage: target,
    toStage: nextActive,
    summary:
      target === maxStages
        ? `Final Stage ${target} approved and signed off.`
        : `Approved Stage ${target} and unlocked Stage ${nextActive}.`,
  };

  return {
    ...state,
    studios: {
      ...state.studios,
      [studioId]: {
        ...room,
        highestApprovedStage: nextHighest,
        activeStage: nextActive,
        historyLog: [historyEntry, ...room.historyLog],
      },
    },
  };
}

/**
 * Auto-finishes all stages sequentially in the target studio while preserving every
 * existing user-edited field, vault entity, and beat card.
 */
export function autoFinishStudioStages(
  state: NorthBarnMultiStudioState,
  studioId: IsolatedStudioId
): NorthBarnMultiStudioState {
  const room = state.studios[studioId];
  const maxStages = STUDIO_STAGE_DEFINITIONS[studioId].length;

  if (studioId === 'game') {
    const sanitized = reconcileGameStudioRoomState(room);
    const freshReceipt = canApproveGameStage6(sanitized)
      ? sanitized.gameAuditReceipt
      : buildGameAntiCheatReceipt(sanitized);
    const auditedRoom: IsolatedStudioRoomState = {
      ...sanitized,
      gameAuditReceipt: freshReceipt,
    };
    const passedStage6Gate = canApproveGameStage6(auditedRoom);
    const nextHighest = passedStage6Gate ? maxStages : maxStages - 1;
    const historyEntry: RevisionHistoryEntry = {
      id: `hist_auto_${studioId}_${Date.now()}`,
      studioId,
      timestamp: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      fromStage: room.activeStage,
      toStage: maxStages,
      summary: passedStage6Gate
        ? `Auto-Finish completed Stages 1→${maxStages} and verified Fair-Play Anti-Cheat sweep.`
        : `Auto-Finish completed Stages 1→${maxStages - 1}; Stage ${maxStages} sign-off paused because Fair-Play Anti-Cheat flagged active assist/cheat settings.`,
    };
    return {
      ...state,
      studios: {
        ...state.studios,
        game: {
          ...auditedRoom,
          directorMode: 'one_shot',
          highestApprovedStage: nextHighest,
          activeStage: maxStages,
          historyLog: [historyEntry, ...room.historyLog],
        },
      },
    };
  }

  if (studioId === 'app') {
    const sanitized = reconcileAppStudioRoomState(room);
    const passedStage7Gate = canApproveAppStage7(sanitized);
    const nextHighest = passedStage7Gate ? maxStages : maxStages - 1;
    const historyEntry: RevisionHistoryEntry = {
      id: `hist_auto_${studioId}_${Date.now()}`,
      studioId,
      timestamp: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      fromStage: room.activeStage,
      toStage: maxStages,
      summary: passedStage7Gate
        ? `Auto-Finish completed Stages 1→${maxStages} and verified Dual-Theme WCAG AA contrast.`
        : `Auto-Finish completed Stages 1→${maxStages - 1}; Stage ${maxStages} sign-off paused because required Dual-Theme WCAG AA contrast checks failed (< 4.5:1).`,
    };
    return {
      ...state,
      studios: {
        ...state.studios,
        app: {
          ...sanitized,
          directorMode: 'one_shot',
          highestApprovedStage: nextHighest,
          activeStage: maxStages,
          historyLog: [historyEntry, ...room.historyLog],
        },
      },
    };
  }

  if (studioId === 'film') {
    const sanitized = reconcileFilmStudioRoomState(room);
    const passedStage7Gate = canApproveFilmStage7(sanitized);
    const missing = getFilmStage7MissingRequirements(sanitized);
    const nextHighest = passedStage7Gate ? maxStages : maxStages - 1;
    const historyEntry: RevisionHistoryEntry = {
      id: `hist_auto_${studioId}_${Date.now()}`,
      studioId,
      timestamp: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      fromStage: room.activeStage,
      toStage: maxStages,
      summary: passedStage7Gate
        ? `Auto-Finish completed Stages 1→${maxStages} and verified stitched 16:9 and 9:16 master receipts.`
        : `Auto-Finish completed Stages 1→${maxStages - 1}; Stage ${maxStages} sign-off paused because required stitched masters are missing (${missing.join(', ')}).`,
    };
    return {
      ...state,
      studios: {
        ...state.studios,
        film: {
          ...sanitized,
          directorMode: 'one_shot',
          highestApprovedStage: nextHighest,
          activeStage: maxStages,
          historyLog: [historyEntry, ...room.historyLog],
        },
      },
    };
  }

  const historyEntry: RevisionHistoryEntry = {
    id: `hist_auto_${studioId}_${Date.now()}`,
    studioId,
    timestamp: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    }),
    fromStage: room.activeStage,
    toStage: maxStages,
    summary: `Auto-Finish completed Stages 1→${maxStages} while preserving all locked vault sheets and style choices.`,
  };

  return {
    ...state,
    studios: {
      ...state.studios,
      [studioId]: {
        ...room,
        directorMode: 'one_shot',
        highestApprovedStage: maxStages,
        activeStage: maxStages,
        historyLog: [historyEntry, ...room.historyLog],
      },
    },
  };
}

/**
 * Non-destructive Review Bounce-Back: re-opens an earlier stage with a revision note
 * while keeping 100% of saved vault entities, style packs, and beat cards intact.
 */
export function bounceBackStudioStage(
  state: NorthBarnMultiStudioState,
  studioId: IsolatedStudioId,
  fromStage: number,
  targetStage: number,
  revisionNote: string
): NorthBarnMultiStudioState {
  const room = state.studios[studioId];
  const cleanNote = revisionNote.trim();
  if (!cleanNote || targetStage < 1 || targetStage >= fromStage) {
    return state;
  }

  const historyEntry: RevisionHistoryEntry = {
    id: `bounce_${studioId}_${Date.now()}`,
    studioId,
    timestamp: new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    }),
    fromStage,
    toStage: targetStage,
    summary: `Revision note from Stage ${fromStage} → Stage ${targetStage}: "${cleanNote}" (all saved sheets preserved).`,
  };

  const jarvisAck: StudioChatEntry = {
    id: `msg_bounce_${Date.now()}`,
    role: 'jarvis',
    stageContext: targetStage,
    timestamp: historyEntry.timestamp,
    text: `Re-opened Stage ${targetStage} with your revision note: "${cleanNote}". All ${room.vaultEntities.length} saved vault reference sheets remain intact.`,
  };

  return {
    ...state,
    studios: {
      ...state.studios,
      [studioId]: {
        ...room,
        activeStage: targetStage,
        highestApprovedStage: Math.max(0, targetStage - 1),
        historyLog: [historyEntry, ...room.historyLog],
        chatLog: [...room.chatLog, jarvisAck],
      },
    },
  };
}

/**
 * Appends a chat message strictly to the specified Jarvis scope ('hub' | 'film' | 'game' | 'app')
 * — guaranteeing zero cross-studio bleed.
 */
export function appendScopedJarvisMessage(
  state: NorthBarnMultiStudioState,
  scope: JarvisScopeId,
  message: StudioChatEntry
): NorthBarnMultiStudioState {
  if (scope === 'hub') {
    return {
      ...state,
      hubChatLog: [...state.hubChatLog, message],
    };
  }
  const room = state.studios[scope];
  return {
    ...state,
    studios: {
      ...state.studios,
      [scope]: {
        ...room,
        chatLog: [...room.chatLog, message],
      },
    },
  };
}

/**
 * Arms or disarms a Stage Magic trick on a target studio, enforcing the HBHL Honest Sim
 * rule fence (blocks hidden hit-stop or arcade rubber-banding when gameRuleFence === 'hbhl_sim').
 */
export function toggleArmedStageMagicTrick(
  state: NorthBarnMultiStudioState,
  studioId: IsolatedStudioId,
  trickId: string
): {
  nextState: NorthBarnMultiStudioState;
  conflictError: string | null;
} {
  const trick = TEN_STAGE_MAGIC_TRICKS.find((t) => t.id === trickId);
  if (!trick) {
    return { nextState: state, conflictError: 'Unknown Stage Magic trick.' };
  }
  const room = state.studios[studioId];
  const alreadyArmed = room.armedMagicTrickIds.includes(trickId);

  if (
    !alreadyArmed &&
    studioId === 'game' &&
    room.gameRuleFence === 'hbhl_sim' &&
    trick.blocksInHbhlHonestSim
  ) {
    return {
      nextState: state,
      conflictError: `Blocked by HBHL Honest Physics Rule Fence: "${trick.title}" alters real simulation physics or timing and is only allowed in Pure Beef Arcade mode.`,
    };
  }

  const nextArmed = alreadyArmed
    ? room.armedMagicTrickIds.filter((id) => id !== trickId)
    : [...room.armedMagicTrickIds, trickId];

  const rawUpdatedRoom: IsolatedStudioRoomState = {
    ...room,
    armedMagicTrickIds: nextArmed,
  };
  const updatedRoom =
    studioId === 'game'
      ? reconcileGameStudioRoomState(rawUpdatedRoom)
      : rawUpdatedRoom;

  return {
    conflictError: null,
    nextState: {
      ...state,
      studios: {
        ...state.studios,
        [studioId]: updatedRoom,
      },
    },
  };
}

/**
 * Filters Permanent Studio Rules & Operational Notes for a specific Jarvis scope
 * (includes 'hub' global rules + that specific studio's rules, excluding sibling studios).
 */
export function getScopedPermanentNotes(
  notes: PermanentStudioNote[],
  scope: JarvisScopeId
): PermanentStudioNote[] {
  const filtered =
    scope === 'hub'
      ? notes
      : notes.filter(
          (n) => n.targetScope === 'hub' || n.targetScope === scope
        );
  return [...filtered].sort((a, b) => Number(b.pinned) - Number(a.pinned));
}

/**
 * Links a Google Drive reference file into a specific studio's Vault without leaking into other studios.
 */
export function importDriveFileToStudioVault(
  state: NorthBarnMultiStudioState,
  studioId: IsolatedStudioId,
  file: StudioDriveFileItem,
  previewUrl?: string
): NorthBarnMultiStudioState {
  const room = state.studios[studioId];
  const newSheet: VaultEntitySheet = {
    id: `drive_ref_${file.id}_${Date.now()}`,
    studioId,
    kind:
      file.category === 'model_3d'
        ? 'prop'
        : studioId === 'app'
          ? 'vector'
          : 'place',
    name: file.name,
    angleLabel: 'Google Drive Asset',
    description: `Imported from Google Drive (${file.category.replace('_', ' ')})`,
    reasonWhy: 'Keep consistent with Google Drive source file across stages.',
    // No stock-image substitution: without a real preview the sheet shows "No image yet".
    imageUrl: previewUrl || '',
    pinnedToWorldBible: true,
    sourceLabel: 'Google Drive',
  };

  return {
    ...state,
    studios: {
      ...state.studios,
      [studioId]: {
        ...room,
        vaultEntities: [newSheet, ...room.vaultEntities],
      },
    },
  };
}

export function createDefaultWhereStarlightFallsScenes(): FilmSceneBlockCard[] {
  const shotPresets: Array<{
    shotScale: string;
    cameraMove: string;
    vaceStrength: 0.62 | 0.72 | 0.82;
    previewUrl: string;
  }> = [
    {
      shotScale: 'Close-Up → Medium Bank (50mm)',
      cameraMove: 'Slow 50mm Dolly Push-In on Crystal Teardrop',
      vaceStrength: 0.62,
      previewUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
    },
    {
      shotScale: 'Medium Two-Shot (35mm)',
      cameraMove: 'Lateral Silver-Birch Parallax Glide',
      vaceStrength: 0.72,
      previewUrl: STUDIO_VISUAL_ASSETS.castTwilightRanger,
    },
    {
      shotScale: 'Intimate Macro & Two-Shot (50mm)',
      cameraMove: 'Gentle Pedestal Lift Over Blossom Hill',
      vaceStrength: 0.62,
      previewUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
    },
    {
      shotScale: 'Architectural Medium-Wide (35mm)',
      cameraMove: 'Stone Hall Pillar Track-Left Reveal',
      vaceStrength: 0.72,
      previewUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
    },
    {
      shotScale: 'Anamorphic Epic Wide (24mm)',
      cameraMove: '1:03.3 Bass-Drop Tilt-Up to Dark Tower Horns',
      vaceStrength: 0.82,
      previewUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
    },
    {
      shotScale: 'Dynamic Tracking Wide (28mm)',
      cameraMove: 'Low-Angle Storm Ridge Gallop Dolly',
      vaceStrength: 0.82,
      previewUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
    },
    {
      shotScale: 'Hero Action Medium-Wide (32mm)',
      cameraMove: 'Downbeat Orbit Around Shield-Clash Sparks',
      vaceStrength: 0.72,
      previewUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
    },
    {
      shotScale: 'Emotional Close-Up (50mm)',
      cameraMove: 'Rose-Gold Sunbreak Slow Push & Gaze Shift',
      vaceStrength: 0.62,
      previewUrl: STUDIO_VISUAL_ASSETS.castAiylaSinger,
    },
    {
      shotScale: 'Grand Courtyard Wide → Two-Shot (32mm)',
      cameraMove: '2:00 Chorus Crane Descent Under White Tree',
      vaceStrength: 0.72,
      previewUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
    },
    {
      shotScale: 'Continuous Steadicam Medium (35mm)',
      cameraMove: '360° White Tree Four-Seasons Texas-Switch',
      vaceStrength: 0.72,
      previewUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
    },
    {
      shotScale: 'Stillness Medium-Wide (35mm)',
      cameraMove: 'Locked-Off Golden Mallorn Reverent Hold',
      vaceStrength: 0.72,
      previewUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
    },
    {
      shotScale: 'Wide Bookend Mirror Pond (28mm)',
      cameraMove: 'Slow Crane Pull-Back to Twin Companion Stars',
      vaceStrength: 0.82,
      previewUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
    },
  ];

  return WHERE_STARLIGHT_FALLS_12_BEATS.map((beat, idx) => {
    const preset = shotPresets[idx] ?? shotPresets[0];
    return {
      id: `scene_beat_${beat.beatNumber}`,
      beatNumber: beat.beatNumber,
      actLabel: beat.actLabel,
      title: beat.title,
      startSec: beat.inSec,
      endSec: beat.outSec,
      shotScale: preset.shotScale,
      cameraMove: preset.cameraMove,
      vaceStrength: preset.vaceStrength,
      directorPrompt: `${beat.summary} Continuity: ${beat.continuityLock}`,
      continuityLock: beat.continuityLock,
      paintedPreviewUrl: preset.previewUrl,
      sceneKey: beat.sceneKey,
      criticScore: null,
      criticStatus: 'unverified',
      criticNote:
        'Pending Blind Continuity Critic audit — stage 3D anchors and run critic to verify.',
    };
  });
}

export interface FilmSceneContinuityOptions {
  totalScenes?: number;
  enforceCanonicalStarlightRules?: boolean;
}

/**
 * Deterministic World Bible & Silent Acting audit for Film scenes.
 * Enforces canonical 12-beat Where Starlight Falls rules when `totalScenes` is omitted or 12,
 * and universal continuity + Silent Acting rules for custom-length song timelines.
 */
export function evaluateFilmSceneContinuity(
  scene: Pick<
    FilmSceneBlockCard,
    'beatNumber' | 'title' | 'startSec' | 'endSec' | 'directorPrompt'
  >,
  silentActingLocked: boolean,
  options?: FilmSceneContinuityOptions
): FilmSceneContinuityAudit {
  const issues: string[] = [];
  const prompt = scene.directorPrompt.trim();
  const enforceCanonicalStarlightRules =
    options?.enforceCanonicalStarlightRules ??
    (options?.totalScenes === undefined || options.totalScenes === 12);

  if (scene.endSec <= scene.startSec) {
    issues.push('End time must be greater than Start time.');
  }
  if (prompt.length < 16) {
    issues.push(
      'Director blocking prompt is too short to anchor 3D spatial continuity.'
    );
  }

  if (
    silentActingLocked &&
    /\b(singing lyrics|lip[- ]?sync(?:ing)?|mouthing words|belting vocals|open[- ]mouth singing)\b/i.test(
      prompt
    )
  ) {
    issues.push(
      'Silent Acting Lock violation: remove lip-sync or open-mouth singing (characters act silently with closed lips and expressive eyes).'
    );
  }

  if (enforceCanonicalStarlightRules && (scene.beatNumber === 1 || scene.beatNumber === 12)) {
    if (
      /\b(standing in (?:the )?water|wading in (?:the )?pond|submerged in water)\b/i.test(
        prompt
      )
    ) {
      issues.push(
        'Mirror Pond geography violation: Elven Queen must remain on the dry mossy stone bank, never standing in water.'
      );
    }
    const strippedZeroTorches = prompt.replace(
      /\b(?:zero|no|without)\s+torches\b/gi,
      ''
    );
    if (/\b(flaming torch|lit torches|torches|bonfire)\b/i.test(strippedZeroTorches)) {
      issues.push(
        'Mirror Pond lighting violation: Beats 1 & 12 use cool indigo starlight only (zero torches at Mirror Pond).'
      );
    }
  }

  if (enforceCanonicalStarlightRules && (scene.beatNumber === 5 || scene.beatNumber === 7)) {
    if (
      /\b(armored dragon|dragon in armor|fused wraith[- ]dragon|merged dragon)\b/i.test(
        prompt
      )
    ) {
      issues.push(
        'Two-Foe separation violation: keep Shadow Wraith-King (spiked steel armor) separate from the unarmored Winged Fell-Dragon.'
      );
    }
  }

  if (enforceCanonicalStarlightRules && (scene.beatNumber === 11 || scene.beatNumber === 12)) {
    const strippedZeroGhosts = prompt.replace(
      /\b(?:zero|no|without)\s+ghost(?:s|ly)?(?:\s+apparitions)?\b/gi,
      ''
    );
    if (
      /\b(ghost apparition|floating ghost|translucent spirit|force ghost)\b/i.test(
        strippedZeroGhosts
      )
    ) {
      issues.push(
        'Act IV grounded stillness violation: no ghost apparitions in Beats 11–12.'
      );
    }
  }

  const passed = issues.length === 0;

  return {
    passed,
    score: null,
    issues,
    summary: passed
      ? 'Local prompt rules passed (World Bible & Silent Acting check). Awaiting Blind Continuity Critic scene audit.'
      : `NEEDS FIX (Prompt Rule Check — ${issues.length} issue${issues.length === 1 ? '' : 's'}): ${issues.join(' ')}`,
  };
}

/**
 * Updates one of the paired 3D-to-Painted Film Scene blocks and refreshes its deterministic prompt rule check.
 */
export function updateFilmSceneBlock(
  state: NorthBarnMultiStudioState,
  beatNumber: number,
  patch: Partial<FilmSceneBlockCard>
): NorthBarnMultiStudioState {
  const filmRoom = state.studios.film;
  const totalScenes = filmRoom.filmScenes.length;
  const nextScenes = filmRoom.filmScenes.map((scene) => {
    if (scene.beatNumber !== beatNumber) return scene;
    const merged: FilmSceneBlockCard = {
      ...scene,
      ...patch,
    };
    if (
      patch.criticStatus === undefined &&
      (patch.directorPrompt !== undefined ||
        patch.startSec !== undefined ||
        patch.endSec !== undefined ||
        patch.title !== undefined ||
        patch.shotScale !== undefined ||
        patch.cameraMove !== undefined ||
        patch.vaceStrength !== undefined)
    ) {
      const audit = evaluateFilmSceneContinuity(
        merged,
        filmRoom.teaMix.silentActingLocked,
        {
          totalScenes,
          enforceCanonicalStarlightRules:
            filmRoom.activeProjectId === 'prj_90f9526b6de8' &&
            totalScenes === 12,
        }
      );
      merged.criticScore = audit.score;
      merged.criticStatus = audit.passed ? 'unverified' : 'needs_fix';
      merged.criticNote = audit.summary;
    }
    return merged;
  });

  return {
    ...state,
    studios: {
      ...state.studios,
      film: {
        ...filmRoom,
        filmScenes: nextScenes,
      },
    },
  };
}

/**
 * Generates a 3-angle Multi-Angle Reference Sheet Turnaround Suite (Front, Side 90°, Back / Reverse)
 * in a single deterministic operation so every cast member, place, or prop stays locked across shots.
 */
export function generateMultiAngleVaultSuite(
  studioId: IsolatedStudioId,
  params: {
    name: string;
    kind: VaultEntitySheet['kind'];
    description: string;
    reasonWhy: string;
    imageUrl: string;
    lockedStyleTitle: string;
  }
): VaultEntitySheet[] {
  const cleanName = params.name.trim();
  const baseNotes =
    params.description.trim() ||
    `Consistent ${params.kind} silhouette, materials, and lighting in ${params.lockedStyleTitle}.`;
  const baseWhy =
    params.reasonWhy.trim() ||
    'Keep visual silhouette, outfit/architecture, and palette identical across every camera cut.';

  const angles =
    params.kind === 'place'
      ? [
          {
            label: 'Wide Establishing',
            suffix: 'Wide master geography, horizon key light, and ground material lock.',
          },
          {
            label: 'Reverse Angle',
            suffix: '180° reverse camera axis matching spatial landmarks and lighting direction.',
          },
          {
            label: '3-View Spatial Map',
            suffix: 'Elevation + depth-plane layout for 3D Stage blocking.',
          },
        ]
      : [
          {
            label: 'Front',
            suffix: 'Primary front neutral silhouette, face/material proportions, and key palette.',
          },
          {
            label: 'Side (90° Profile)',
            suffix: '90-degree profile silhouette locking depth, cloak/hair contour, and prop scale.',
          },
          {
            label: 'Back / Reverse Angle',
            suffix: 'Rear over-the-shoulder continuity view for walk-aways and wide 3D blocking.',
          },
        ];

  const stamp = Date.now();
  return angles.map((angle, idx) => ({
    id: `suite_${studioId}_${stamp}_${idx}`,
    studioId,
    kind: params.kind,
    name: cleanName,
    angleLabel: angle.label,
    description: `${baseNotes} [${angle.label}: ${angle.suffix}]`,
    reasonWhy: baseWhy,
    imageUrl: idx === 0 ? params.imageUrl : '',
    pinnedToWorldBible: true,
    sourceLabel:
      idx === 0
        ? `Jarvis Studio Turnaround (${params.lockedStyleTitle})`
        : `Pending Capture · ${angle.label} (${params.lockedStyleTitle})`,
  }));
}

const VALID_SHOT_PACK_SCENE_KEYS = new Set<FilmSceneBlockCard['sceneKey']>([
  'clearing',
  'lantern',
  'shoreline',
  'rimlight',
]);

function boundShotPackText(
  value: unknown,
  maxLength: number,
  fallback = ''
): string {
  const str = typeof value === 'string' ? value : fallback;
  return str.length > maxLength ? str.slice(0, maxLength) : str;
}

/**
 * Builds a portable, self-contained Shot Pack manifest for RunPod Serverless (Wan 2.2 VACE),
 * Google Drive Cloud Queue, or local Antigravity execution.
 */
export function buildRunPodAntigravityShotPack(
  room: IsolatedStudioRoomState,
  scene: FilmSceneBlockCard
): RunPodAntigravityShotPack {
  const safeScene: Partial<FilmSceneBlockCard> =
    scene && typeof scene === 'object' ? scene : {};
  const safeStylePacks = Array.isArray(room?.stylePacks)
    ? room.stylePacks.filter((s): s is ArtStylePackCard => Boolean(s && typeof s === 'object'))
    : [];
  const activeStyle =
    safeStylePacks.find((s) => s.id === room?.lockedStyleId) ??
    safeStylePacks[0];

  const timing = normalizeShotPackTiming(
    safeScene.startSec as number,
    safeScene.endSec as number
  );
  const clampedBpm = clampShotPackBpm(room?.bpm);
  const clampedVaceStrength = clampVaceStrength(safeScene.vaceStrength as number);
  const safeBeatNumber =
    typeof safeScene.beatNumber === 'number' &&
    Number.isFinite(safeScene.beatNumber) &&
    safeScene.beatNumber >= 1
      ? Math.round(safeScene.beatNumber)
      : 1;

  const safeVaultEntities = Array.isArray(room?.vaultEntities)
    ? room.vaultEntities.filter((v): v is VaultEntitySheet => Boolean(v && typeof v === 'object'))
    : [];
  const pinnedRefs = safeVaultEntities
    .filter((v) => v.pinnedToWorldBible)
    .slice(0, 8)
    .map((v) => ({
      id: boundShotPackText(v.id, MAX_PINNED_REF_FIELD_LENGTH),
      kind: boundShotPackText(v.kind, MAX_PINNED_REF_FIELD_LENGTH),
      name: boundShotPackText(v.name, MAX_PINNED_REF_FIELD_LENGTH),
      angleLabel: boundShotPackText(v.angleLabel, MAX_PINNED_REF_FIELD_LENGTH),
      continuityNotes: boundShotPackText(v.description, MAX_PINNED_REF_FIELD_LENGTH),
    }));

  const silentActingLocked = Boolean(room?.teaMix?.silentActingLocked ?? true);
  const allowSinging = resolveSilentActingAllowSinging(silentActingLocked);

  const baseYaw = ((safeBeatNumber - 1) * 14) % 45 - 18;
  const isClose = clampedVaceStrength <= 0.64;
  const parsedFocalLengthMm =
    parseFocalLengthMmFromText(safeScene.shotScale) ??
    parseFocalLengthMmFromText(safeScene.cameraMove);
  const focalLengthMm = clampFocalLengthMm(
    parsedFocalLengthMm ?? (isClose ? 50 : FOCAL_LENGTH_MM_DEFAULT)
  );

  const safeSceneKey: FilmSceneBlockCard['sceneKey'] =
    typeof safeScene.sceneKey === 'string' &&
    VALID_SHOT_PACK_SCENE_KEYS.has(safeScene.sceneKey as FilmSceneBlockCard['sceneKey'])
      ? (safeScene.sceneKey as FilmSceneBlockCard['sceneKey'])
      : 'clearing';

  const safeControlVideoDurationSec =
    typeof safeScene.controlVideoDurationSec === 'number' &&
    Number.isFinite(safeScene.controlVideoDurationSec) &&
    safeScene.controlVideoDurationSec > 0
      ? Math.min(MAX_SHOT_PACK_TIMING_SEC, safeScene.controlVideoDurationSec)
      : null;
  const safeControlVideoFrameCount =
    typeof safeScene.controlVideoFrameCount === 'number' &&
    Number.isFinite(safeScene.controlVideoFrameCount) &&
    safeScene.controlVideoFrameCount > 0
      ? Math.min(
          MAX_SHOT_PACK_FRAMES,
          Math.max(1, Math.round(safeScene.controlVideoFrameCount))
        )
      : null;

  const rawStyleId =
    typeof activeStyle?.id === 'string' ? activeStyle.id.trim() : '';
  const safeStyleId =
    rawStyleId.length > 0
      ? rawStyleId.slice(0, MAX_SHOT_PACK_ID_LENGTH)
      : 'style_mythic_oil_chiaroscuro';

  return {
    schemaVersion: 'northbarn.shotpack.v2',
    projectId: boundShotPackText(room?.activeProjectId, MAX_SHOT_PACK_ID_LENGTH),
    projectTitle: boundShotPackText(room?.projectTitle, MAX_SHOT_PACK_TITLE_LENGTH),
    songLabel: boundShotPackText(room?.songLabel, MAX_SHOT_PACK_TITLE_LENGTH),
    bpm: clampedBpm,
    runnerTargets: [...DEFAULT_RUNNER_TARGETS],
    beatNumber: safeBeatNumber,
    actLabel: boundShotPackText(
      safeScene.actLabel,
      MAX_SHOT_PACK_ID_LENGTH,
      'Act I'
    ),
    sceneTitle: boundShotPackText(
      safeScene.title,
      MAX_SHOT_PACK_TITLE_LENGTH,
      `Beat ${safeBeatNumber}`
    ),
    timing,
    lockedStyle: {
      id: safeStyleId,
      title: boundShotPackText(
        activeStyle?.title,
        MAX_SHOT_PACK_TITLE_LENGTH,
        'Mythic Oil & Chiaroscuro'
      ),
      mediumPrompt: boundShotPackText(
        activeStyle?.mediumPrompt,
        MAX_SHOT_PACK_PROMPT_LENGTH,
        'Mythic oil painting and Rembrandt chiaroscuro cinema (<= 84% Ruskin ceiling).'
      ),
      ruskinLuminanceCap: RUSKIN_MAX_LUMINANCE,
    },
    performanceRules: {
      silentActingLocked,
      allowSinging,
      continuityLock: boundShotPackText(
        safeScene.continuityLock,
        MAX_SHOT_PACK_PROMPT_LENGTH
      ),
    },
    spatial3DGuide: {
      sceneKey: safeSceneKey,
      shotScale: boundShotPackText(
        safeScene.shotScale,
        MAX_SHOT_PACK_TITLE_LENGTH,
        'Medium Wide'
      ),
      cameraMove: boundShotPackText(
        safeScene.cameraMove,
        MAX_SHOT_PACK_TITLE_LENGTH,
        'Dolly Push'
      ),
      focalLengthMm,
      vaceControlStrength: clampedVaceStrength,
      startCameraTransform: {
        fovDeg: isClose ? 32 : 35,
        zMeters: isClose ? 3.2 : 6.8,
        yawDeg: baseYaw,
      },
      endCameraTransform: {
        fovDeg: isClose ? 32 : 34,
        zMeters: isClose ? 2.6 : 5.4,
        yawDeg: baseYaw + 8,
      },
    },
    dualMasterCameras: {
      masterA_16x9: { resolution: '3840x2160', fovDeg: 34 },
      masterB_9x16: {
        resolution: '1080x1920',
        fovDeg: 40,
        mobileSafeBox: true,
      },
    },
    vace3DAnchors: {
      rendererEngine: 'threejs_stage_v2',
      start_image: isValidAnchorImageDataUrl(safeScene.start3DSnapUrl)
        ? safeScene.start3DSnapUrl
        : null,
      end_image: isValidAnchorImageDataUrl(safeScene.end3DSnapUrl)
        ? safeScene.end3DSnapUrl
        : null,
      aov_depth_normal: isValidAnchorImageDataUrl(safeScene.aov3DSnapUrl)
        ? safeScene.aov3DSnapUrl
        : null,
      control_video_webm: isValidControlVideoDataUrl(safeScene.controlVideoDataUrl)
        ? safeScene.controlVideoDataUrl
        : null,
      control_video_filename: isSafeControlVideoFilename(
        safeScene.controlVideoFilename
      )
        ? safeScene.controlVideoFilename
        : null,
      control_video_duration_sec: safeControlVideoDurationSec,
      control_video_frames: safeControlVideoFrameCount,
    },
    pinnedWorldBibleRefs: pinnedRefs,
    directorPrompt: boundShotPackText(
      safeScene.directorPrompt,
      MAX_SHOT_PACK_PROMPT_LENGTH
    ),
    exportedAtIso: new Date().toISOString(),
  };
}

export function createInitialNorthBarnMultiStudioState(): NorthBarnMultiStudioState {
  const baseFilmPlan = createDefaultSisterVideoPlan();
  const filmPlan: VideoProjectPlan = {
    ...baseFilmPlan,
    title: "Sister's Video — Where Starlight Falls",
    songTitle: 'Where Starlight Falls — Aiyla Xira',
    bpm: 158,
  };

  const filmStyles: ArtStylePackCard[] = [
    {
      id: 'style_painterly_storybook',
      title: 'Painterly Storybook Cinema',
      subtitle: 'Warm amber lantern highlights · Deep twilight blues',
      categoryBadge: 'Illustrated Film',
      sourceBadge: '203.0 MB',
      curatedBadge: 'Studio Local Model',
      mediumPrompt:
        'Rich hand-painted oil and gouache brushwork, warm amber lantern highlights, and deep twilight blues across every character and forest frame.',
      previewUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
    },
    {
      id: 'style_mythic_oil_chiaroscuro',
      title: 'Mythic Oil & Chiaroscuro',
      subtitle: 'Old-master oil glow · Indigo starlight & birch amber',
      categoryBadge: 'Painterly Oil',
      sourceBadge: 'Curated Studio Look',
      curatedBadge: 'North Barn Curated Look',
      mediumPrompt:
        'Classical fantasy oil painting on textured canvas with dramatic firelight-vs-starlight contrast, weathered steel, sweeping mountain mist, and <= 80% Ruskin luminance ceiling.',
      previewUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
    },
    {
      id: 'style_watercolor_ink',
      title: 'Hand-Painted Watercolor & Ink',
      subtitle: 'Delicate sepia ink contours · Translucent cobalt & honey-amber',
      categoryBadge: 'Watercolor Fable',
      sourceBadge: 'Curated Studio Look',
      curatedBadge: 'North Barn Curated Look',
      mediumPrompt:
        'Delicate hand-drawn sepia ink contours layered with translucent cobalt and honey-amber watercolor washes on cold-press textured paper.',
      previewUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
    },
    {
      id: 'style_twilight_cinema',
      title: '35mm Anamorphic Dark Cinema',
      subtitle: 'Tactile A24-grade 35mm · Shallow oval bokeh & halation',
      categoryBadge: 'Live-Action Film',
      sourceBadge: 'Curated Studio Look',
      curatedBadge: 'North Barn Curated Look',
      mediumPrompt:
        'Tactile A24-grade 35mm anamorphic live-action photography with subtle organic film grain, shallow oval bokeh, and warm practical rim glow.',
      previewUrl: STUDIO_VISUAL_ASSETS.castTwilightRanger,
    },
    {
      id: 'style_sculpted_3d_gouache',
      title: 'Sculpted 3D Gouache Cinema',
      subtitle: 'Expressive 3D silhouettes · Hand-brushed gouache planes',
      categoryBadge: 'Stylized 3D',
      sourceBadge: 'Curated Studio Look',
      curatedBadge: 'North Barn Curated Look',
      mediumPrompt:
        'Expressive sculpted 3D silhouettes finished with bold hand-brushed gouache plane shading and crisp volumetric rim highlights.',
      previewUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
    },
    {
      id: 'style_luminous_anime',
      title: 'Luminous Anime Feature Film',
      subtitle: 'Clean cel-shaded silhouettes · Theatrical starlight skies',
      categoryBadge: 'Feature Anime',
      sourceBadge: 'Curated Studio Look',
      curatedBadge: 'North Barn Curated Look',
      mediumPrompt:
        'Clean cel-shaded character silhouettes anchored inside luminous theatrical painted skies, falling comet starlight, and mirror-calm reflections.',
      previewUrl: STUDIO_VISUAL_ASSETS.castAiylaSinger,
    },
  ];

  const filmVault: VaultEntitySheet[] = [
    {
      id: 'vault_elven_queen',
      studioId: 'film',
      kind: 'character',
      name: 'Elven Queen',
      angleLabel: '3-View Turnaround Sheet',
      description:
        'Dark raven hair, pointed elven ears, pearl-ivory starlight gown; seated on dry mossy Mirror Pond bank (never standing in water).',
      reasonWhy:
        'Beats 1–3, 9–12 continuity lock; Silent Acting ON (expressive eyes, closed lips, zero singing).',
      imageUrl: STUDIO_VISUAL_ASSETS.castAiylaSinger,
      pinnedToWorldBible: true,
      sourceLabel: 'World Bible (#1/53 · Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_ranger_king',
      studioId: 'film',
      kind: 'character',
      name: 'Ranger-King (Aragorn)',
      angleLabel: '3-View Turnaround Sheet',
      description:
        'Weathered charcoal Forest Cloak (uncrowned in Act I) transitioning to silver Royal Armor & Winged Silver Crown at 2:00 Marble Citadel.',
      reasonWhy:
        'Locks mortal aging in Beat 10 Four Seasons walk and Beat 9 White Tree reunion.',
      imageUrl: STUDIO_VISUAL_ASSETS.castTwilightRanger,
      pinnedToWorldBible: true,
      sourceLabel: 'World Bible (#2/53 · Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_shieldmaiden',
      studioId: 'film',
      kind: 'character',
      name: 'Golden Shieldmaiden (Éowyn / Dernhelm)',
      angleLabel: 'Front · White Gown → Crest Helm',
      description:
        'Golden-blonde hair, rounded human ears; White Gown at Beat 4 Stone Hall -> silver battle mail & crest helm on Beat 6–7 Storm Ridge.',
      reasonWhy:
        'Strict hair/ear separation from dark-haired Elven Queen across Acts II & III.',
      imageUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
      pinnedToWorldBible: true,
      sourceLabel: 'World Bible (#3/53 · Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_mirror_pond_wide',
      studioId: 'film',
      kind: 'place',
      name: 'Mossy Forest Mirror Pond',
      angleLabel: 'Wide Establishing',
      description:
        'Glass-calm dark forest mirror pond with dry mossy stone bank lit strictly by cool indigo starlight and Twin Companion Stars — zero torches.',
      reasonWhy:
        'Opening Beat 1 (0:00) and Finale Beat 12 (2:45) bookend geography.',
      imageUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
      pinnedToWorldBible: true,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_mirror_pond_reverse',
      studioId: 'film',
      kind: 'place',
      name: 'Mossy Forest Mirror Pond',
      angleLabel: 'Reverse Angle',
      description:
        '180-degree reverse angle across dark glass water looking back toward the dry mossy bank and ancient roots under indigo starlight.',
      reasonWhy:
        'Locks Beat 12 Twin Companion Stars water-to-sky crane pull-back.',
      imageUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
      pinnedToWorldBible: false,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_silver_birch_wide',
      studioId: 'film',
      kind: 'place',
      name: 'Silver-Birch Wood & Flower Hill',
      angleLabel: 'Wide Establishing',
      description:
        'Warm amber twilight filtering through white silver-birch trunks onto a wildflower hill.',
      reasonWhy:
        'Beats 2 & 3 first meeting and Starlight Pendant vow setting.',
      imageUrl: STUDIO_VISUAL_ASSETS.starlightClearingHero,
      pinnedToWorldBible: true,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_silver_birch_reverse',
      studioId: 'film',
      kind: 'place',
      name: 'Silver-Birch Wood & Flower Hill',
      angleLabel: 'Reverse Angle',
      description:
        'Reverse dusk horizon behind silver-birch canopy framing close-up hand transfer of the Starlight Pendant.',
      reasonWhy: 'Maintains warm birch-amber rim direction across Beat 2 -> Beat 3.',
      imageUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
      pinnedToWorldBible: false,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_marble_citadel_wide',
      studioId: 'film',
      kind: 'place',
      name: 'Marble Citadel & White Tree',
      angleLabel: 'Wide Establishing',
      description:
        'Sunlit white marble courtyard crowned by the blooming White Tree beneath indigo Seven-Star Banners.',
      reasonWhy:
        'Anchors Beat 9 (2:00 Chorus Reunion) and Beat 10 Four-Seasons 360° Steadicam orbit.',
      imageUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
      pinnedToWorldBible: true,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_marble_citadel_reverse',
      studioId: 'film',
      kind: 'place',
      name: 'Marble Citadel & White Tree',
      angleLabel: 'Reverse Angle',
      description:
        'Reverse courtyard colonnade view for unbroken Beat 10 spring -> summer -> autumn -> winter seasonal pass.',
      reasonWhy: 'Prevents courtyard pillar drift during 360° Texas-Switch.',
      imageUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
      pinnedToWorldBible: false,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_seven_star_banner',
      studioId: 'film',
      kind: 'prop',
      name: 'Seven-Star Banner',
      angleLabel: 'Front',
      description:
        'Deep midnight-indigo royal standard embroidered with silver White Tree and Seven Stars crown.',
      reasonWhy:
        'Billows with Bass stem swell on Beat 6 Storm Ridge and Beat 9 Citadel Reunion.',
      imageUrl: STUDIO_VISUAL_ASSETS.starlightCrownBridge,
      pinnedToWorldBible: true,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_mallorn_wood',
      studioId: 'film',
      kind: 'place',
      name: 'Golden Mallorn Autumn Wood',
      angleLabel: 'Wide Establishing',
      description:
        'Cathedral-quiet golden mallorn canopy with falling autumn leaves around a carved stone royal bier.',
      reasonWhy:
        'Beat 11 mortal farewell setting (grounded stillness, zero ghost apparitions).',
      imageUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
      pinnedToWorldBible: true,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_white_swan_ship',
      studioId: 'film',
      kind: 'prop',
      name: 'Last White Swan-Ship',
      angleLabel: 'Front',
      description:
        'Carved white timber elven swan-prow vessel shimmering gently in distant twilight mist.',
      reasonWhy: 'Visual motif of Westward passage versus mortal choice.',
      imageUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
      pinnedToWorldBible: false,
      sourceLabel: 'Jarvis Studio Generator (Mythic Oil & Chiaroscuro)',
    },
    {
      id: 'vault_fell_dragon',
      studioId: 'film',
      kind: 'character',
      name: 'Winged Fell-Dragon',
      angleLabel: '3-View Turnaround Sheet',
      description:
        'Separate unarmored four-legged dark leathery Winged Fell-Dragon (never wearing rider steel).',
      reasonWhy:
        'Beats 5 & 7 anti-merge lock: strictly separate creature from Shadow Wraith-King.',
      imageUrl: STUDIO_VISUAL_ASSETS.mistyShorelineChorus,
      pinnedToWorldBible: true,
      sourceLabel: 'Restored from earlier Studio build',
    },
    {
      id: 'vault_wraith_king_front',
      studioId: 'film',
      kind: 'character',
      name: 'Shadow Wraith-King',
      angleLabel: 'Front',
      description:
        'Tall spiked-steel iron crown wraith warrior wielding heavy flail on Storm Ridge.',
      reasonWhy:
        'Beats 5 & 7 separate armored rider opponent opposite Golden Shieldmaiden.',
      imageUrl: STUDIO_VISUAL_ASSETS.castTwilightRanger,
      pinnedToWorldBible: true,
      sourceLabel: 'Restored from earlier Studio build',
    },
    {
      id: 'vault_crystal_teardrop',
      studioId: 'film',
      kind: 'prop',
      name: 'Crystal Teardrop & Starlight Pendant',
      angleLabel: 'Close-Up Macro',
      description:
        'Delicate faceted crystal tear glowing inside with warm birch-wood amber memory + silver filigree Starlight Pendant.',
      reasonWhy:
        'Beat 1 memory catalyst, Beat 3 Flower Hill vow, Beat 11 bier farewell (absent in Beat 12 empty hands).',
      imageUrl: STUDIO_VISUAL_ASSETS.propAmberLantern,
      pinnedToWorldBible: true,
      sourceLabel: 'World Bible (#24/53 · Mythic Oil & Chiaroscuro)',
    },
  ];

  const gameVault: VaultEntitySheet[] = [
    {
      id: 'vault_hbhl_rink',
      studioId: 'game',
      kind: 'place',
      name: 'North Barn Timber Arena & Cyborg Deck',
      angleLabel: '60fps Isometric Spec',
      description:
        'Regulation honest-friction HBHL ice sheet + isolated Cyborg DJ 4-stem chromatic stage deck.',
      reasonWhy: 'Zero cross-project physics bleed between HBHL Sim and Cyborg DJ.',
      imageUrl: '',
      pinnedToWorldBible: true,
      sourceLabel: 'Game Vault',
    },
    {
      id: 'vault_hbhl_skater',
      studioId: 'game',
      kind: 'character',
      name: 'BSM Center #19 & Chromatic DJ Rig',
      angleLabel: '6-View 3D Rig Ready',
      description:
        'Watertight 3D skater rig with stick-blade collision capsule + 4-stem rhythm deck hands.',
      reasonWhy: 'Mounted directly in Loom3D 60fps Physics & ECS Engine.',
      imageUrl: '',
      pinnedToWorldBible: true,
      sourceLabel: 'Loom3D Rig',
    },
  ];

  const appVault: VaultEntitySheet[] = [
    {
      id: 'vault_nb_crest',
      studioId: 'app',
      kind: 'vector',
      name: 'Port Clock & North Barn Layered SVG Kit',
      angleLabel: '3-Sheet Brand & Vector Kit',
      description:
        'Crisp layered SVG brand emblems & Ship-vs-Port dual-clock dial tested on #0B0E14 Dark and #F4F5F7 Sunlight.',
      reasonWhy: 'Maintains >= 7.4:1 contrast ratio across both export themes.',
      imageUrl: '',
      pinnedToWorldBible: true,
      sourceLabel: 'Vector Vault',
    },
  ];

  const defaultTeaLocks: TeaStemLockRule[] = [
    {
      id: 'lock_1',
      triggerId: 'drums:kick_peak',
      triggerLabel: 'Drums · Kick & Big Beat Peak',
      visualAction: 'Ember & Weapon Sparks + Hard Beat Camera Cut',
      detail: '1:03.3 Dark Tower drop & Storm Ridge shield-clash downbeat cuts',
      scope: 'Act II Storm Ridge & Peaks',
      strength: 'strong',
    },
    {
      id: 'lock_2',
      triggerId: 'bass:sub_swell',
      triggerLabel: 'Bass · Deep Sustained Swell & Pulse',
      visualAction: 'Cloak, Hair & Banner Wind + Water Ripples',
      detail: 'Drives Seven-Star Banner billow & Mirror Pond starlight ripples',
      scope: 'Whole Song (Acts I–IV)',
      strength: 'balanced',
    },
    {
      id: 'lock_3',
      triggerId: 'melodics:high_shimmer',
      triggerLabel: 'Melodics · High Starlight Shimmer',
      visualAction: 'Lantern, Torch & Starlight Glow',
      detail: 'Crystal Teardrop & White Tree shimmer capped <= 80% Ruskin ceiling',
      scope: 'Acts I, III & IV',
      strength: 'balanced',
    },
    {
      id: 'lock_4',
      triggerId: 'vocals:phrase_entry',
      triggerLabel: 'Vocals · Phrase Entry (Silent Acting ON)',
      visualAction: 'Silent Emotional Gaze Shift',
      detail: 'Closed lips, subtle eye & posture emotion — zero lip-sync singing',
      scope: 'All Character Close-Ups',
      strength: 'subtle',
    },
  ];

  const filmPreset = STUDIO_PROJECTS_CATALOG.film[0];
  const gamePreset = STUDIO_PROJECTS_CATALOG.game[1]; // HBHL Honest Sim default so existing HBHL rule-fence checks pass immediately
  const appPreset = STUDIO_PROJECTS_CATALOG.app[0]; // Port Departure Companion (14:20 / 15:45)

  return {
    activeRoute: 'hub',
    snapDockOpen: false,
    snapDockFloating: false,
    snapDockTab: 'jarvis',
    snapDockWidthPx: 400,
    hubJarvisOpen: false,
    hubChatLog: [
      {
        id: 'hub_welcome',
        role: 'jarvis',
        stageContext: 1,
        timestamp: 'Ready',
        text: 'Hey Aaron — welcome to North Barn Studio Hub. Music & Video ("Where Starlight Falls"), Game Studio ("Cyborg DJ" & "Home Barn Hockey"), and App & Web ("Port Departure Companion", "North Barn Storefront", "Live Agy Parallel Check") are all loaded in isolated vaults with your Runway, Higgsfield, and Google Flow reference sheets attached.',
      },
    ],
    permanentNotes: [
      {
        id: 'rule_silent_acting',
        targetScope: 'film',
        kind: 'rule',
        title: 'Where Starlight Falls · Silent Acting & Continuity Locks',
        text: 'Silent Acting ON (zero lip-sync). Elven Queen has dark raven hair & pointed ears on dry mossy Mirror Pond bank (zero torches); Golden Shieldmaiden has blonde hair & human ears; Shadow Wraith-King and Winged Fell-Dragon stay two separate foes; zero ghosts in Beat 11–12.',
        pinned: true,
        createdAt: 'Pinned Rule',
      },
      {
        id: 'rule_ruskin',
        targetScope: 'film',
        kind: 'rule',
        title: 'Ruskin <= 84% Luminance Cap & Dual Native Masters',
        text: 'Cap all Beat-FX blooms at <= 84% brightness and output two separate native camera masters: 16:9 4K Cinema (FOV 32–35) + dedicated 9:16 Vertical Shorts (FOV 40, Mobile Safe Box) — never a center crop.',
        pinned: true,
        createdAt: 'Pinned Rule',
      },
      {
        id: 'rule_hbhl_honest',
        targetScope: 'game',
        kind: 'rule',
        title: 'HBHL Honest Physics Separation',
        text: 'Keep Home Barn Hockey (HBHL) strictly on honest ice friction and real momentum—never mix arcade hit-stop or hidden rubber-banding into HBHL.',
        pinned: true,
        createdAt: 'Pinned Rule',
      },
      {
        id: 'rule_dual_theme',
        targetScope: 'app',
        kind: 'rule',
        title: 'Dual-Theme Export Proof (#0B0E14 + #F4F5F7)',
        text: 'Every exported App & Web Studio build must pass WCAG AA (>= 4.5:1) side-by-side in Obsidian Dark and Sunlight Paper while creator workspaces stay dark.',
        pinned: true,
        createdAt: 'Pinned Rule',
      },
      {
        id: 'rule_no_fake_scores',
        targetScope: 'hub',
        kind: 'rule',
        title: 'Zero Fake Scores or Unverified Claims',
        text: 'Task Guard blocks fabricated percentages and requires real receipts before Stage 6 Sign-Off.',
        pinned: true,
        createdAt: 'Pinned Rule',
      },
    ],
    osProofTicketTitle:
      'BRK-RUNPOD-STUDIO-04B · Multi-Studio Layout, 12-Beat Story & Reference Sheets',
    osProofStrikes: 0,
    osProofSpoofsBlocked: 0,
    osProofLastGuardReport: null,
    osProofStages: [
      {
        stage: 1,
        label: '1. Plan',
        status: 'pending',
        shaShort: null,
        receiptOutput:
          'Stage 1 Plan Pending · No automated plan receipt recorded in this session yet.',
      },
      {
        stage: 2,
        label: '2. Build',
        status: 'pending',
        shaShort: null,
        receiptOutput:
          'Stage 2 Build Pending · No build or bundle receipt recorded in this session yet.',
      },
      {
        stage: 3,
        label: '3. Scope Gate',
        status: 'pending',
        shaShort: null,
        receiptOutput:
          'Stage 3 Scope Gate Pending · No automated scope gate receipt recorded in this session yet.',
      },
      {
        stage: 4,
        label: '4. OS Test',
        status: 'pending',
        shaShort: null,
        receiptOutput:
          'Stage 4 OS Test Pending · No test suite receipt recorded in this session yet.',
      },
      {
        stage: 5,
        label: '5. Blind Critic',
        status: 'pending',
        shaShort: null,
        receiptOutput:
          'Stage 5 Blind Critic Pending · No automated Blind Continuity Critic receipt recorded in this session yet.',
      },
      {
        stage: 6,
        label: '6. Sign-Off',
        status: 'awaiting_human',
        shaShort: null,
        receiptOutput:
          'Stage 6 Human Gate · Awaiting Aaron sign-off ("Mark Done ✓" or "↩ Send Back with Fixes").',
      },
    ],
    filmPlan,
    studios: {
      film: {
        studioId: 'film',
        activeProjectId: filmPreset.id,
        projectTitle: filmPreset.projectTitle,
        kindTag: filmPreset.kindTag,
        activeStage: 1,
        highestApprovedStage: 0,
        directorMode: 'co_direct',
        guideVisible: true,
        storyOrConceptText: filmPreset.storyOrConceptText,
        lockedStyleId: 'style_mythic_oil_chiaroscuro',
        stylePacks: filmStyles,
        vaultEntities: filmVault,
        chatLog: [
          {
            id: 'film_welcome',
            role: 'jarvis',
            stageContext: 1,
            timestamp: 'Stage 1',
            text: 'I have the full "Where Starlight Falls" blueprint loaded right here — your 12-Beat / 4-Act Mirror-Pond Crystal Tear arc (3:00 @ 157.89 BPM, 335 beats), Mythic Oil & Chiaroscuro style lock, Silent Acting ON (zero lip-sync), and the Elven Queen, Ranger-King, and Golden Shieldmaiden continuity sheets. Click "Place in Story Box" on any draft I write, inspect your Runway/Higgsfield/Google Flow contact sheets in the Vault tab, or tell me which beat you want to tighten.',
          },
        ],
        historyLog: [
          {
            id: 'film_init',
            studioId: 'film',
            timestamp: 'Loaded',
            fromStage: 1,
            toStage: 1,
            summary:
              'Loaded prj_90f9526b6de8 "Sister\'s Video — Where Starlight Falls" (12-Beat / 4-Act Story, Silent Acting ON, Mythic Oil & Chiaroscuro).',
          },
        ],
        activeToolOverrides: [
          'Studio 3D Scene Builder',
          'Music-Reactive Shader Effects',
          'Silent Acting (Zero Lip-Sync)',
          '6-Track Music Separation',
          'Sharp 4K Detail Upscale',
        ],
        armedMagicTrickIds: ['magic_anticipation_windup', 'magic_afterimage_glow'],
        stage1SubStep: 'cockpit',
        filmScenes: createDefaultWhereStarlightFallsScenes(),
        pipelineTrack: 'track_1_narrative_3d',
        activeSceneKey: 'clearing',
        aspectMask: '16:9',
        draftWipePercent: 22,
        playheadSec: 6,
        durationSec: 180,
        bpm: 158,
        songLabel: 'Where Starlight Falls — Aiyla Xira',
        teaMix: {
          drumsDb: 0,
          bassDb: 0.5,
          melodicsDb: 1.5,
          vocalsDb: 2.0,
          lookAheadMs: 400,
          soloLane: 'all',
          silentActingLocked: true,
        },
        teaLocks: defaultTeaLocks,
        frameAnnotations: [
          {
            id: 'annot_default_tear',
            kind: 'circle',
            x1: 0.54,
            y1: 0.48,
            x2: 0.61,
            y2: 0.56,
            noteText: 'Crystal Teardrop birch-amber reflection (zero torches)',
            color: '#F59E0B',
          },
        ],
        selectedDopMotion: 'Slow 50mm Dolly Push-In (VACE 0.62)',
        gameRuleFence: 'standard',
        selectedCartridgeOrClub: '',
        iceFriction: DEFAULT_GAME_ICE_FRICTION,
        passSnapAssist: DEFAULT_GAME_PASS_SNAP_ASSIST,
        ageTier: DEFAULT_GAME_AGE_TIER,
        gameAuditReceipt: null,
        appHeadline: '',
        appPrimaryCta: '',
        appAccentHex: '#F59E0B',
        appSvgBadgeText: '',
        appOfflineReady: false,
      },
      game: {
        studioId: 'game',
        activeProjectId: gamePreset.id,
        projectTitle: gamePreset.projectTitle,
        kindTag: gamePreset.kindTag,
        activeStage: 1,
        highestApprovedStage: 0,
        directorMode: 'co_direct',
        guideVisible: true,
        storyOrConceptText: gamePreset.storyOrConceptText,
        lockedStyleId: gamePreset.lockedStyleId,
        stylePacks: [
          {
            id: 'game_timber_barn_pbr',
            title: 'Timber Barn Arena PBR',
            subtitle: 'Warm stadium rafters · Crisp ice specular',
            mediumPrompt: 'Laminated timber barn hockey arena with clean crease markings.',
            previewUrl: '',
          },
          {
            id: 'game_nebula_arcade',
            title: 'Chromatic Resonator 3D Stage',
            subtitle: '4-Stem reactive stage · 60fps readability',
            mediumPrompt: 'Readable high-contrast 3D rhythm & action arena.',
            previewUrl: '',
          },
        ],
        vaultEntities: gameVault,
        chatLog: [
          {
            id: 'game_welcome',
            role: 'jarvis',
            stageContext: 1,
            timestamp: 'Stage 1',
            text: 'Hi Aaron — I’m your isolated Game Studio Designer Jarvis. Both "Home Barn Hockey (HBHL)" (Honest Physics Fence ON) and "Cyborg DJ — Chromatic Resonator" (4-Stem DJ & Rhythm Game) are ready in our project switcher. Tell me what mechanics, menus, or 60fps 3D slice you want to shape.',
          },
        ],
        historyLog: [
          {
            id: 'game_init',
            studioId: 'game',
            timestamp: 'Loaded',
            fromStage: 1,
            toStage: 1,
            summary:
              'Initialized Game Studio with Home Barn Hockey (HBHL) & Cyborg DJ project vaults.',
          },
        ],
        activeToolOverrides: [
          '6-Stem Audio Sync',
          'Interactive 3D Canvas',
          'Real 3D Mesh & Auto-Rig',
          'Beat-Locked Stage FX',
        ],
        armedMagicTrickIds: ['magic_anticipation_windup'],
        stage1SubStep: 'cockpit',
        filmScenes: [],
        pipelineTrack: 'track_2_pure_code_60fps',
        activeSceneKey: 'clearing',
        aspectMask: '16:9',
        draftWipePercent: 0,
        playheadSec: 0,
        durationSec: 60,
        bpm: 128,
        songLabel: 'Barn Organ & 4-Stem Rhythm Deck',
        teaMix: {
          drumsDb: 1.0,
          bassDb: 0.5,
          melodicsDb: 0,
          vocalsDb: 0,
          lookAheadMs: 350,
          soloLane: 'all',
          silentActingLocked: false,
        },
        teaLocks: [],
        frameAnnotations: [],
        selectedDopMotion: 'Broadcast Overhead Follow Rig',
        gameRuleFence: 'hbhl_sim',
        selectedCartridgeOrClub: 'BSM · Barnstormers U14',
        iceFriction: DEFAULT_GAME_ICE_FRICTION,
        passSnapAssist: DEFAULT_GAME_PASS_SNAP_ASSIST,
        ageTier: DEFAULT_GAME_AGE_TIER,
        gameAuditReceipt: null,
        appHeadline: '',
        appPrimaryCta: '',
        appAccentHex: '#38BDF8',
        appSvgBadgeText: '',
        appOfflineReady: false,
      },
      app: {
        studioId: 'app',
        activeProjectId: appPreset.id,
        projectTitle: appPreset.projectTitle,
        kindTag: appPreset.kindTag,
        activeStage: 1,
        highestApprovedStage: 0,
        directorMode: 'co_direct',
        guideVisible: true,
        storyOrConceptText: appPreset.storyOrConceptText,
        lockedStyleId: 'app_dual_obsidian_sunlight',
        stylePacks: [
          {
            id: 'app_dual_obsidian_sunlight',
            title: 'Obsidian Dark + Sunlight Paper',
            subtitle: '#0B0E14 Dark · #F4F5F7 Sunlight · WCAG AAA 14.2:1',
            mediumPrompt: 'Precision dual-theme product design system.',
            previewUrl: '',
          },
        ],
        vaultEntities: appVault,
        chatLog: [
          {
            id: 'app_welcome',
            role: 'jarvis',
            stageContext: 1,
            timestamp: 'Stage 1',
            text: 'Loud and clear, Aaron — we’re connected live inside App & Web Studio. Switch freely between "Port Departure Companion" (14:20 Ship Time / 15:45 Walk Back By), "North Barn Storefront & Release", and "Live Agy Parallel Check", or click "Place in Concept Box" on any screen diagram I draft.',
          },
        ],
        historyLog: [
          {
            id: 'app_init',
            studioId: 'app',
            timestamp: 'Loaded',
            fromStage: 1,
            toStage: 1,
            summary:
              'Initialized App & Web Studio with Port Departure Companion, Storefront, and Live Agy Parallel Check.',
          },
        ],
        activeToolOverrides: [
          'Dual-Theme Offline PWA',
          'Clean Component Preview',
          'Vector Brand & Icon Craft',
        ],
        armedMagicTrickIds: ['magic_optimistic_portal'],
        stage1SubStep: 'cockpit',
        filmScenes: [],
        pipelineTrack: 'track_2_pure_code_60fps',
        activeSceneKey: 'clearing',
        aspectMask: '16:9',
        draftWipePercent: 0,
        playheadSec: 0,
        durationSec: 30,
        bpm: 110,
        songLabel: 'UI Micro-Sound Kit',
        teaMix: {
          drumsDb: 0,
          bassDb: 0,
          melodicsDb: 0,
          vocalsDb: 0,
          lookAheadMs: 300,
          soloLane: 'all',
          silentActingLocked: false,
        },
        teaLocks: [],
        frameAnnotations: [],
        selectedDopMotion: 'Responsive 16:9 + 9:16 Split',
        gameRuleFence: 'standard',
        selectedCartridgeOrClub: '',
        iceFriction: DEFAULT_GAME_ICE_FRICTION,
        passSnapAssist: DEFAULT_GAME_PASS_SNAP_ASSIST,
        ageTier: DEFAULT_GAME_AGE_TIER,
        gameAuditReceipt: null,
        appHeadline:
          appPreset.appHeadline ??
          'Never Miss All-Aboard: Offline Ship Time vs. Port Buffer Clock',
        appPrimaryCta:
          appPreset.appPrimaryCta ?? 'Lock Ship Time & Start Offline Buffer',
        appAccentHex: appPreset.appAccentHex ?? '#F59E0B',
        appSvgBadgeText: appPreset.appSvgBadgeText ?? 'PORT COMPANION',
        appOfflineReady: false,
        appPrototypeTasks: DEFAULT_APP_PROTOTYPE_TASKS.map((t) => ({ ...t })),
        appConnectedScreens: DEFAULT_APP_CONNECTED_SCREENS.map((s) => ({ ...s })),
      },
    },
  };
}

/**
 * Records an honest local human sign-off on Stage 6 with an ISO timestamp
 * and without fabricating a git commit SHA.
 */
export function applyOsProofManualSignOff(
  state: NorthBarnMultiStudioState,
  signedAtIso: string = new Date().toISOString()
): NorthBarnMultiStudioState {
  return {
    ...state,
    osProofStages: state.osProofStages.map((s) =>
      s.stage === 6
        ? {
            ...s,
            status: 'verified',
            shaShort: null,
            receiptOutput: `Stage 6 Local Human Sign-Off recorded at ${signedAtIso} (manual sign-off; no automated git SHA attached).`,
          }
        : s
    ),
  };
}

/**
 * Records an honest local Stage 6 bounce-back with a revision note, ISO timestamp,
 * null shaShort, and strike increment (capped at 3).
 */
export function applyOsProofBounce(
  state: NorthBarnMultiStudioState,
  fixNote: string,
  bouncedAtIso: string = new Date().toISOString()
): NorthBarnMultiStudioState {
  const cleanNote = fixNote.trim() || 'Needs revision';
  return {
    ...state,
    osProofStrikes: Math.min(3, state.osProofStrikes + 1),
    osProofStages: state.osProofStages.map((s) =>
      s.stage === 6
        ? {
            ...s,
            status: 'bounced',
            shaShort: null,
            receiptOutput: `Stage 6 Sent Back for Fixes at ${bouncedAtIso}: "${cleanNote}" (local session bounce; no git SHA attached).`,
          }
        : s
    ),
  };
}

export interface OsProofSpoofTestResult {
  nextState: NorthBarnMultiStudioState;
  caughtCount: number;
  interventions: GuardIntervention[];
  reportSummary: string;
}

/**
 * Runs the real Task Guard enforcement logic in src/agent/taskGuard.ts against a synthetic
 * spoof/rogue payload and increments osProofSpoofsBlocked only when violations are caught.
 */
export function runOsProofTaskGuardSpoofTest(
  state: NorthBarnMultiStudioState,
  customPayload?: {
    prompt: string;
    rogueSteps: Parameters<typeof enforceTaskGuardOnPlan>[1];
  }
): OsProofSpoofTestResult {
  const attempt = customPayload ?? buildSimulatedCheaterAttempt();
  const guarded = enforceTaskGuardOnPlan(attempt.prompt, attempt.rogueSteps);
  const caughtCount = guarded.interventions.length;

  if (caughtCount === 0) {
    const reportSummary =
      'Task Guard ran on test payload and found 0 spoof violations — counter unchanged.';
    return {
      nextState: {
        ...state,
        osProofLastGuardReport: reportSummary,
      },
      caughtCount: 0,
      interventions: [],
      reportSummary,
    };
  }

  const first = guarded.interventions[0];
  const kinds = Array.from(
    new Set(guarded.interventions.map((item) => item.kind))
  ).join(', ');
  const reportSummary = `Task Guard caught ${caughtCount} spoof violation${caughtCount === 1 ? '' : 's'} (${kinds}) — ${first.title}: ${first.caughtDetail}`;

  return {
    nextState: {
      ...state,
      osProofSpoofsBlocked: state.osProofSpoofsBlocked + 1,
      osProofLastGuardReport: reportSummary,
    },
    caughtCount,
    interventions: guarded.interventions,
    reportSummary,
  };
}

