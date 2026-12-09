import { useEffect, useRef, useState } from 'react';
import {
  computeGameAuditFingerprint,
  evaluateGameAuditReceipt,
  getEffectiveGameAssistPct,
  normalizeGameAgeTier,
  normalizeGameIceFriction,
  STUDIO_STAGE_DEFINITIONS,
  TEN_STAGE_MAGIC_TRICKS,
  type DirectorMode,
  type GameDivisionRuleFence,
  type IsolatedStudioRoomState,
  type SnapDockTabId,
  type VaultEntitySheet,
} from '../../hub/northBarnStudioStore';
import {
  uploadVaultImageFile,
  VAULT_SAVE_ERROR_EVENT,
  type VaultSaveErrorDetail,
} from '../../hub/studioSqlitePersistence';
import {
  runDeterministicAntiCheatSweep,
  type DeterministicAntiCheatSweepReport,
} from '../../physics-engine/aiTrainer';
import { VaultImage } from './VaultImage';
import { StudioPageShell } from './StudioPageShell';
import { ToggleButton } from '../ui/ToggleButton';
import { StatusRegion } from '../ui/StatusRegion';

export interface GameStage6AntiCheatBanner {
  status: 'pass' | 'flagged' | 'unaudited' | 'stale';
  prefix: string;
  toneClass: string;
  antiCheatSummary: string;
}

export function getGameStage6AntiCheatBanner(
  sweepReport: DeterministicAntiCheatSweepReport | null,
  options?: { isStale?: boolean }
): GameStage6AntiCheatBanner {
  if (!sweepReport) {
    return {
      status: 'unaudited',
      prefix: 'Audit Pending',
      toneClass:
        'text-[var(--color-accent-amber-ink)] bg-[var(--color-accent-amber-bg)] border-[#F59E0B]/60',
      antiCheatSummary:
        'Fair-Play Anti-Cheat not audited yet — run Stage 3 sweep.',
    };
  }
  if (options?.isStale) {
    return {
      status: 'stale',
      prefix: 'Audit Stale',
      toneClass:
        'text-[var(--color-accent-amber-ink)] bg-[var(--color-accent-amber-bg)] border-[#F59E0B]/60',
      antiCheatSummary:
        'Settings changed since the last sweep — re-run the Stage 3 Fair-Play Anti-Cheat sweep before signing off.',
    };
  }
  if (sweepReport.passed) {
    return {
      status: 'pass',
      prefix: 'Verified Front-to-Back',
      toneClass:
        'text-[var(--color-status-ok-ink)] bg-[var(--color-status-ok-bg)] border-[#34D399]/50',
      antiCheatSummary: `Fair-Play Anti-Cheat PASS (${sweepReport.fairPlayScore}/100, ${sweepReport.ticksSimulated} ticks).`,
    };
  }
  const violationCount = sweepReport.violations.length;
  return {
    status: 'flagged',
    prefix: 'Anti-Cheat Flagged',
    toneClass:
      'text-[var(--color-status-danger-ink)] bg-[var(--color-status-danger-bg)] border-[#F87171]/60',
    antiCheatSummary: `Fair-Play Anti-Cheat FLAGGED (${violationCount} ${
      violationCount === 1 ? 'violation' : 'violations'
    } — review Stage 3 sweep).`,
  };
}

export interface GameStudioWorkspaceProps {
  room: IsolatedStudioRoomState;
  onUpdateRoom: (patch: Partial<IsolatedStudioRoomState>) => void;
  onSelectDirectorMode: (mode: DirectorMode) => void;
  onChangeRuleFence: (fence: GameDivisionRuleFence) => void;
  onOpenSnapTab: (tab: SnapDockTabId) => void;
  onAskJarvisQuickPrompt: (prompt: string) => void;
  onAutoFinishAllStages: () => void;
  onApproveCurrentStage: () => void;
  onBounceBackStage: (targetStage: number, revisionNote: string) => void;
  onAddVaultEntity: (entity: Omit<VaultEntitySheet, 'id' | 'studioId'>) => void;
  onRemoveVaultEntity?: (entityId: string) => void;
  onTogglePinVaultEntity?: (entityId: string) => void;
  onInspectVaultEntity?: (entity: VaultEntitySheet) => void;
  onToggleStageMagicArm: (trickId: string) => string | null;
  onLaunchLive60fpsEngine: (division: 'hbhl_sim' | 'pure_beef') => void;
  onOpen3DSculptor: () => void;
}

const GAME_MENU_ARCHITECTURE = [
  {
    screen: '1. Title & Division Gate',
    purpose:
      'Clean instant launch into HBHL Honest Barn Academy or Pure Beef 3D Arcade (?autostart=1 ready).',
    connectsTo: 'Club / Archetype Locker Room',
  },
  {
    screen: '2. Locker Room & Roster Select',
    purpose:
      'Pick BSM Barnstormers U8–U18 tier or 3D Mech/Space cartridge with locked 6-view Loom3D rigs.',
    connectsTo: 'Coach Whistle Briefing & Live 60fps Rink',
  },
  {
    screen: '3. Live 60fps Arena & Whistle HUD',
    purpose:
      'Minimalist corner HUD keeping center ice 100% unobstructed + 12-Future Physics Time-Travel fork.',
    connectsTo: 'Post-Period Honest Telemetry & Fair-Play Replay',
  },
] as const;

const ROSTER_AND_CARTRIDGE_OPTIONS = [
  {
    id: 'BSM · Barnstormers U14',
    division: 'hbhl_sim' as const,
    title: 'BSM · North Barnstormers (U14 Royal Road)',
    desc: 'Honest skate edge friction, Royal Road pass lanes, whistle coaching pauses, zero arcade boosts.',
  },
  {
    id: 'HBH · Harbour Huskies U16',
    division: 'hbhl_sim' as const,
    title: 'HBH · Harbour Huskies (U16 Defensive Box)',
    desc: 'Gap-control defensive positioning drill + honest goalie angle coverage.',
  },
  {
    id: 'ECS · Starfighter Canyon Run',
    division: 'pure_beef' as const,
    title: 'Pure Beef · 3D Starfighter Trench Cartridge',
    desc: 'High-speed 60fps 3D ECS flight action where Sakurai 3-frame hit-stop & arcade juice are allowed.',
  },
  {
    id: 'ECS · Iron Timber Mech Arena',
    division: 'pure_beef' as const,
    title: 'Pure Beef · Iron Timber Mech Arena',
    desc: 'Heavy 3D mech impact physics with destructible arena props and reactive bass stems.',
  },
] as const;

export function GameStudioWorkspace({
  room,
  onUpdateRoom,
  onSelectDirectorMode,
  onChangeRuleFence,
  onOpenSnapTab,
  onAskJarvisQuickPrompt,
  onAutoFinishAllStages,
  onApproveCurrentStage,
  onBounceBackStage,
  onAddVaultEntity,
  onRemoveVaultEntity,
  onTogglePinVaultEntity,
  onInspectVaultEntity,
  onToggleStageMagicArm,
  onLaunchLive60fpsEngine,
  onOpen3DSculptor,
}: GameStudioWorkspaceProps) {
  const [magicAlert, setMagicAlert] = useState<string | null>(null);

  const iceFriction = normalizeGameIceFriction(room.iceFriction);
  const ageTier = normalizeGameAgeTier(room.ageTier);
  const effectiveAssistPct = getEffectiveGameAssistPct(
    room.gameRuleFence,
    room.passSnapAssist
  );
  const auditState = evaluateGameAuditReceipt(room);
  const sweepReport = auditState.receipt?.report ?? null;

  // Stage 2 Game Entity form + Vault upload
  const [rigName, setRigName] = useState('');
  const [rigKind, setRigKind] = useState<VaultEntitySheet['kind']>('character');
  const [rigConnects, setRigConnects] = useState('');
  const [rigImageUrl, setRigImageUrl] = useState('');
  const [vaultImageBusy, setVaultImageBusy] = useState(false);
  const [vaultImageError, setVaultImageError] = useState<string | null>(null);
  const [vaultSaveError, setVaultSaveError] = useState<string | null>(null);
  const vaultFileRef = useRef<HTMLInputElement | null>(null);

  // Bounce-back form
  const [bounceStage, setBounceStage] = useState(1);
  const [bounceNote, setBounceNote] = useState('');

  useEffect(() => {
    const onVaultSaveError = (evt: Event) => {
      const detail = (evt as CustomEvent<VaultSaveErrorDetail>).detail;
      if (!detail || detail.studioId !== 'game') return;
      setVaultSaveError(detail.message);
    };
    window.addEventListener(VAULT_SAVE_ERROR_EVENT, onVaultSaveError);
    return () =>
      window.removeEventListener(VAULT_SAVE_ERROR_EVENT, onVaultSaveError);
  }, []);

  const handleVaultImageUpload = async (file: File) => {
    if (vaultImageBusy) return;
    setVaultImageBusy(true);
    setVaultImageError(null);
    try {
      const savedUrl = await uploadVaultImageFile('game', file);
      setRigImageUrl(savedUrl);
      if (!rigName.trim() && file.name) {
        setRigName(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      setVaultImageError(
        err instanceof Error ? err.message : 'Image upload failed.'
      );
    } finally {
      setVaultImageBusy(false);
      if (vaultFileRef.current) vaultFileRef.current.value = '';
    }
  };

  const stageDef =
    STUDIO_STAGE_DEFINITIONS.game.find((s) => s.stage === room.activeStage) ??
    STUDIO_STAGE_DEFINITIONS.game[0];

  const isHonestHbhl = room.gameRuleFence === 'hbhl_sim';

  return (
    <StudioPageShell
      studioName="Game Studio"
      projectTitle={room.projectTitle}
      activeStage={room.activeStage}
      totalStages={6}
      stageTitle={stageDef.fullTitle}
    >
      {room.guideVisible && (
        <section
          aria-label="Game Studio Stage Guide"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-[11px] font-mono font-medium text-[var(--color-ink-primary)] tabular-nums">
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[var(--color-status-emerald)] shrink-0"
              />
              Step {room.activeStage} of 6
            </span>
            <strong className="font-display text-xs font-semibold text-[var(--color-ink-primary)]">
              {stageDef.fullTitle}
            </strong>
            <span className="text-xs text-[var(--color-text-muted)]">
              — {stageDef.coachSummary}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onLaunchLive60fpsEngine(
                  isHonestHbhl ? 'hbhl_sim' : 'pure_beef'
                )
              }
              className="min-h-[44px] px-4 rounded-xl bg-[#F59E0B] text-[#0E0E10] hover:opacity-95 text-xs font-bold transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Test Arena (60 FPS)
            </button>
            <button
              type="button"
              onClick={() =>
                onSelectDirectorMode(
                  room.directorMode === 'co_direct' ? 'one_shot' : 'co_direct'
                )
              }
              className="min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-medium text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Mode: {room.directorMode === 'co_direct' ? 'Co-Direct' : 'One-Shot'}
            </button>
            <button
              type="button"
              onClick={() => onOpenSnapTab('jarvis')}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-container)]/60 text-xs font-semibold text-[var(--color-accent-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Plan With Game Jarvis
            </button>
            <button
              type="button"
              onClick={onAutoFinishAllStages}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-medium text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Auto-Finish 1→6
            </button>
          </div>
        </section>
      )}

      {vaultSaveError && (
        <div
          role="alert"
          data-testid="game-vault-save-error"
          className="rounded-xl bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/70 px-4 py-2.5 text-xs text-[var(--color-status-danger-ink)] flex items-start justify-between gap-3"
        >
          <span>
            <strong className="font-bold">Vault sheet NOT saved:</strong>{' '}
            {vaultSaveError}
          </span>
          <button
            type="button"
            onClick={() => setVaultSaveError(null)}
            className="px-2 py-0.5 rounded bg-[var(--color-surface-high)] border border-[var(--color-status-danger)]/60 text-[11px] font-semibold text-[var(--color-status-danger-ink)] shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* STAGE 1 — CORE LOOP, DIVISION RULE FENCE & CONNECTED MENU ARCHITECTURE */}
      {room.activeStage === 1 && (
        <section
          data-stage-panel="1"
          aria-label="Game Stage 1 — Core Loop, Division Fence and Menu Flow"
          className="grid grid-cols-1 lg:grid-cols-12 gap-6"
        >
          <div className="lg:col-span-8 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[var(--color-ink-primary)]">
                Full Game Blueprint &amp; Division Rule Fence
              </h2>
              <span
                className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-mono font-medium border ${
                  isHonestHbhl
                    ? 'bg-[var(--color-surface-high)] border-[var(--color-status-emerald)]/50 text-[var(--color-status-healthy)]'
                    : 'bg-[var(--color-surface-high)] border-[var(--color-accent-container)]/50 text-[var(--color-accent-primary)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full ${
                    isHonestHbhl
                      ? 'bg-[var(--color-status-emerald)]'
                      : 'bg-[var(--color-accent-container)]'
                  }`}
                />
                {isHonestHbhl ? 'HBHL Honest Physics ON' : 'Pure Beef Arcade ON'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <ToggleButton
                pressed={isHonestHbhl}
                onClick={() => {
                  onUpdateRoom({ passSnapAssist: 0 });
                  onChangeRuleFence('hbhl_sim');
                }}
                className={`text-left rounded-xl p-4 border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                  isHonestHbhl
                    ? 'bg-[var(--color-surface-high)] border-[var(--color-status-emerald)]'
                    : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)]'
                }`}
              >
                <strong className="block font-display text-xs font-semibold text-[var(--color-ink-primary)]">
                  HBHL Honest Barn Sim
                </strong>
                <span className="block text-[11px] font-mono text-[var(--color-status-healthy)] mt-0.5">
                  Real Skate Physics · Zero Cheats
                </span>
                <p className="text-[11px] text-[var(--color-text-muted)] mt-1.5 leading-relaxed">
                  Enforces honest momentum, real ice friction, and blocks arcade rubber-banding or hit-stop.
                </p>
              </ToggleButton>

              <ToggleButton
                pressed={room.gameRuleFence === 'pure_beef'}
                onClick={() => onChangeRuleFence('pure_beef')}
                className={`text-left rounded-xl p-4 border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                  room.gameRuleFence === 'pure_beef'
                    ? 'bg-[var(--color-surface-high)] border-[var(--color-accent-container)]'
                    : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)]'
                }`}
              >
                <strong className="block font-display text-xs font-semibold text-[var(--color-ink-primary)]">
                  Pure Beef 3D Arcade
                </strong>
                <span className="block text-[11px] font-mono text-[var(--color-accent-primary)] mt-0.5">
                  Universal 3D Action · Kinetic Juice
                </span>
                <p className="text-[11px] text-[var(--color-text-muted)] mt-1.5 leading-relaxed">
                  Unlocks 3-frame hit-stop, space/mech/platformer ECS cartridges, and exaggerated FX.
                </p>
              </ToggleButton>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="game-concept-textarea"
                className="text-xs font-medium text-[var(--color-ink-primary)]"
              >
                Core Gameplay Loop, Rules &amp; Progression Vision
              </label>
              <textarea
                id="game-concept-textarea"
                rows={5}
                value={room.storyOrConceptText}
                onChange={(e) =>
                  onUpdateRoom({ storyOrConceptText: e.target.value })
                }
                className="w-full rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] p-3.5 text-xs text-[var(--color-ink-primary)] leading-relaxed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                onOpenSnapTab('jarvis');
                onAskJarvisQuickPrompt(
                  'Expand our Game Studio blueprint into a complete front-to-back design covering menus, arena rules, character rigs, and fair-play coaching.'
                );
              }}
              className="w-full min-h-[44px] rounded-xl bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] hover:opacity-90 text-xs font-semibold transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Ask Game Jarvis to Expand Full Game Spec →
            </button>
          </div>

          {/* Connected Screen & Menu Flow Map */}
          <div className="lg:col-span-4 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[var(--color-ink-primary)]">
                Connected Menu &amp; Arena Flow
              </h2>
              <button
                type="button"
                onClick={() =>
                  onLaunchLive60fpsEngine(
                    isHonestHbhl ? 'hbhl_sim' : 'pure_beef'
                  )
                }
                className="min-h-[44px] px-3 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--border-hairline-hover)] text-xs font-semibold text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                Live 60fps Engine →
              </button>
            </div>

            <div className="divide-y divide-[var(--border-divider)] border-y border-[var(--border-divider)]">
              {GAME_MENU_ARCHITECTURE.map((node) => (
                <div
                  key={node.screen}
                  className="py-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-xs font-semibold text-[var(--color-ink-primary)]">
                      {node.screen}
                    </strong>
                    <span className="text-[11px] font-mono text-[var(--color-accent-primary)]">
                      → {node.connectsTo}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">{node.purpose}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* STAGE 2 — ARENAS, ROSTERS & 3D CHARACTER RIG VAULT */}
      {room.activeStage === 2 && (
        <section
          data-stage-panel="2"
          aria-label="Game Stage 2 — Arenas, Rosters and 3D Character Rigs"
          className="grid grid-cols-1 lg:grid-cols-12 gap-4"
        >
          <div className="lg:col-span-6 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-[var(--color-ink-primary)]">
                Select Club Roster or 3D Game Cartridge
              </h2>
              <button
                type="button"
                onClick={onOpen3DSculptor}
                className="min-h-[34px] px-3 rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/60 text-xs font-bold text-[var(--color-accent-sky-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                Sculpt 3D Character / Stick →
              </button>
            </div>

            <div className="space-y-2">
              {ROSTER_AND_CARTRIDGE_OPTIONS.map((item) => {
                const selected = room.selectedCartridgeOrClub === item.id;
                return (
                  <ToggleButton
                    key={item.id}
                    pressed={selected}
                    onClick={() => {
                      onUpdateRoom({
                        selectedCartridgeOrClub: item.id,
                        ...(item.division === 'hbhl_sim'
                          ? { passSnapAssist: 0 }
                          : {}),
                      });
                      onChangeRuleFence(item.division);
                    }}
                    className={`w-full text-left rounded-xl p-3 border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                      selected
                        ? 'bg-[var(--color-surface-high)] border-[var(--color-accent-container)]'
                        : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <strong className="text-xs font-bold text-[var(--color-ink-primary)]">
                        {item.title}
                      </strong>
                      <span className="text-[10px] font-bold text-[var(--color-accent-sky)] uppercase">
                        {item.division === 'hbhl_sim'
                          ? 'HBHL Sim'
                          : 'Pure Beef'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                      {item.desc}
                    </p>
                  </ToggleButton>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-6 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3">
            <h2 className="font-display text-sm font-semibold text-[var(--color-ink-primary)]">
              Isolated Game Continuity Vault ({room.vaultEntities.length} Rigs &amp; Arenas)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {room.vaultEntities.map((ent) => (
                <div
                  key={ent.id}
                  className="rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-2.5 flex flex-col justify-between gap-2"
                >
                  <div className="flex gap-2.5">
                    <div className="h-16 w-16 rounded-lg overflow-hidden border border-[var(--border-hairline)] shrink-0">
                      <VaultImage src={ent.imageUrl} alt={ent.name} compact />
                    </div>
                    <div className="min-w-0">
                      <strong className="block text-xs text-[var(--color-ink-primary)] truncate">
                        {ent.name}
                      </strong>
                      <span className="text-[10px] text-[var(--color-accent-sky)] font-bold uppercase">
                        {ent.kind} · {ent.angleLabel}
                      </span>
                      <p className="text-[11px] text-[var(--color-text-muted)] line-clamp-2">
                        {ent.reasonWhy}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border-divider)]">
                    {onInspectVaultEntity && (
                      <button
                        type="button"
                        aria-label={`Inspect ${ent.name}`}
                        onClick={() => onInspectVaultEntity(ent)}
                        className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-accent-amber-bg)] border border-[var(--color-accent-container)]/60 hover:border-[var(--color-accent-container)] text-xs font-semibold text-[var(--color-accent-amber-ink)] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                      >
                        Inspect
                      </button>
                    )}
                    {onTogglePinVaultEntity && (
                      <button
                        type="button"
                        aria-pressed={ent.pinnedToWorldBible}
                        aria-label={`${
                          ent.pinnedToWorldBible ? 'Unpin' : 'Pin'
                        } ${ent.name}`}
                        onClick={() => onTogglePinVaultEntity(ent.id)}
                        className={`min-h-[44px] min-w-[44px] px-3 rounded-lg text-xs font-bold border transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                          ent.pinnedToWorldBible
                            ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                            : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] hover:border-[#F59E0B] text-[var(--color-ink-primary)]'
                        }`}
                      >
                        {ent.pinnedToWorldBible ? 'Pinned' : 'Pin'}
                      </button>
                    )}
                    {onRemoveVaultEntity && (
                      <button
                        type="button"
                        aria-label={`Remove ${ent.name}`}
                        onClick={() => onRemoveVaultEntity(ent.id)}
                        className="min-h-[44px] min-w-[44px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] hover:border-[var(--color-status-danger)] text-xs font-semibold text-[var(--color-ink-primary)] hover:text-[var(--color-status-danger-ink)] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-[var(--border-divider)] space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="h-12 w-12 rounded-lg overflow-hidden border border-[var(--border-hairline)] shrink-0">
                  <VaultImage
                    src={rigImageUrl}
                    alt="New game vault asset preview"
                    compact
                  />
                </div>
                <input
                  ref={vaultFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Upload game vault asset image"
                  hidden
                  data-testid="game-vault-image-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleVaultImageUpload(f);
                  }}
                />
                <button
                  type="button"
                  disabled={vaultImageBusy}
                  onClick={() => vaultFileRef.current?.click()}
                  className="min-h-[34px] px-3 rounded-lg bg-[var(--color-surface-high)] border border-[var(--border-hairline)] hover:border-[var(--color-accent-sky)] text-xs font-semibold text-[var(--color-ink-primary)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  {vaultImageBusy ? 'Uploading…' : 'Upload PNG / JPEG / WEBP'}
                </button>
                {rigImageUrl && (
                  <button
                    type="button"
                    onClick={() => setRigImageUrl('')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-text-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                  >
                    Clear Image
                  </button>
                )}
              </div>

              {vaultImageError && (
                <p
                  role="alert"
                  data-testid="game-vault-image-error"
                  className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/70 px-3 py-2 text-[11px] text-[var(--color-status-danger-ink)]"
                >
                  Image not saved: {vaultImageError}
                </p>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="game-rig-connects-input"
                  className="block text-[11px] font-semibold text-[var(--color-ink-primary)]"
                >
                  Gameplay Connection Note
                </label>
                <input
                  id="game-rig-connects-input"
                  type="text"
                  value={rigConnects}
                  onChange={(e) => setRigConnects(e.target.value)}
                  placeholder="How this rig or arena connects to gameplay (saved to reasonWhy)..."
                  className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  aria-label="Game asset kind"
                  value={rigKind}
                  onChange={(e) =>
                    setRigKind(e.target.value as VaultEntitySheet['kind'])
                  }
                  className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  <option value="character">3D Skater / Hero Rig</option>
                  <option value="place">3D Rink / Arena</option>
                  <option value="prop">Equipment / Puck / Prop</option>
                </select>
                <input
                  type="text"
                  value={rigName}
                  onChange={(e) => setRigName(e.target.value)}
                  placeholder="New rig or arena name..."
                  aria-label="New game rig or arena name"
                  className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!rigName.trim()) return;
                    onAddVaultEntity({
                      kind: rigKind,
                      name: rigName.trim(),
                      angleLabel: '6-View Game Rig',
                      description: 'Locked Game Studio 3D entity.',
                      reasonWhy:
                        rigConnects.trim() ||
                        'Mounted in Stage 4 60fps Game Engine.',
                      imageUrl: rigImageUrl,
                      pinnedToWorldBible: true,
                      sourceLabel: rigImageUrl
                        ? 'Game Vault Upload'
                        : 'Game Vault',
                    });
                    setRigName('');
                    setRigConnects('');
                    setRigImageUrl('');
                  }}
                  className="min-h-[44px] px-3 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                >
                  + Lock Game Asset
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* STAGE 3 — CONTROLS, PHYSICS CONSTANTS & FAIR-PLAY ANTI-CHEAT */}
      {room.activeStage === 3 && (
        <section
          data-stage-panel="3"
          aria-label="Game Stage 3 — Controls, Physics Constants and Fair-Play Guard"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--color-ink-primary)]">
                Controls, Skate/Motion Math &amp; Anti-Cheat Enforcement
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                WASD / Arrow Keys move skater or ship; Space passes/fires; Shift carves edge; C cycles camera rig.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {(['U10', 'U14', 'U18'] as const).map((tier) => (
                <ToggleButton
                  key={tier}
                  pressed={ageTier === tier}
                  onClick={() => onUpdateRoom({ ageTier: tier })}
                  className={`min-h-[44px] px-3 rounded-lg text-xs font-bold border transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                    ageTier === tier
                      ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                      : 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-ink-primary)]'
                  }`}
                >
                  HBHL {tier} Pace
                </ToggleButton>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-3.5 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="ice-glide-range" className="font-bold text-[var(--color-ink-primary)]">
                  Ice Glide Retention (Honest Momentum)
                </label>
                <span className="font-mono text-[var(--color-accent-sky)] tabular-nums">
                  {iceFriction.toFixed(3)}
                </span>
              </div>
              <input
                id="ice-glide-range"
                type="range"
                min={0.96}
                max={0.995}
                step={0.005}
                value={iceFriction}
                onChange={(e) =>
                  onUpdateRoom({ iceFriction: Number(e.target.value) })
                }
                className="w-full accent-[#38BDF8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              />

              <div className="flex items-center justify-between text-xs pt-2">
                <label htmlFor="assist-range" className="font-bold text-[var(--color-ink-primary)]">
                  Hidden Aim / Rubber-Band Assist
                </label>
                <span className="font-mono text-[var(--color-status-healthy)] tabular-nums">
                  {isHonestHbhl
                    ? '0% (Hard-Locked by HBHL Fence)'
                    : `${effectiveAssistPct}%`}
                </span>
              </div>
              <input
                id="assist-range"
                type="range"
                min={0}
                max={25}
                disabled={isHonestHbhl}
                value={effectiveAssistPct}
                onChange={(e) =>
                  onUpdateRoom({
                    passSnapAssist: isHonestHbhl ? 0 : Number(e.target.value),
                  })
                }
                className="w-full accent-[#F59E0B] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              />
            </div>

            <div className="rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs font-bold text-[var(--color-accent-amber-ink)]">
                  Fair-Play &amp; Anti-Faker Physics Verifier
                </strong>
                <span
                  data-testid="game-stage3-audit-badge"
                  data-audit-status={auditState.status}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                    auditState.status === 'pass'
                      ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-emerald)] text-[var(--color-status-ok-ink)]'
                      : auditState.status === 'flagged'
                        ? 'bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)] text-[var(--color-status-danger-ink)]'
                        : 'bg-[var(--color-accent-amber-bg)] border-[#F59E0B]/60 text-[var(--color-accent-amber-ink)]'
                  }`}
                >
                  {auditState.status === 'pass'
                    ? 'PASS'
                    : auditState.status === 'flagged'
                      ? 'FLAGGED'
                      : auditState.status === 'stale'
                        ? 'Audit Stale'
                        : 'Audit Pending'}
                </span>
              </div>

              <StatusRegion variant="status">
                {auditState.status === 'stale' ? (
                  <div
                    data-testid="game-anticheat-sweep-result"
                    data-audit-status="stale"
                    className="text-xs rounded-lg p-2.5 border space-y-1.5 text-[var(--color-accent-amber-ink)] bg-[var(--color-accent-amber-bg)] border-[#F59E0B]/60"
                  >
                    <p>
                      Audit Stale: Physics, age tier, rule fence, or cartridge settings changed since the previous sweep. Re-run the deterministic 90-tick sweep to verify current settings before Stage 6 sign-off.
                    </p>
                  </div>
                ) : sweepReport ? (
                  <div
                    data-testid="game-anticheat-sweep-result"
                    data-audit-status={auditState.status}
                    className={`text-xs rounded-lg p-2.5 border space-y-1.5 ${
                      sweepReport.passed
                        ? 'text-[var(--color-status-ok-ink)] bg-[var(--color-status-ok-bg)] border-[var(--color-status-emerald)]/50'
                        : 'text-[var(--color-status-danger-ink)] bg-[var(--color-status-danger-bg)] border-[var(--color-status-danger)]/60'
                    }`}
                  >
                    <p>{sweepReport.summary}</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono opacity-90 tabular-nums">
                      <span>Fair-Play: {sweepReport.fairPlayScore}/100</span>
                      <span>Skill: {sweepReport.skillScore}/100</span>
                      <span>Ticks: {sweepReport.ticksSimulated}</span>
                      <span>Reaction: {sweepReport.reactionDelayMs}ms</span>
                      <span>Damping: {sweepReport.effectiveGlideFriction}</span>
                    </div>
                    {sweepReport.violations.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                        {sweepReport.violations.map((v, idx) => (
                          <li key={`${v.kind}-${idx}`}>
                            <strong>{v.kind}</strong>: {v.detail}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--color-text-muted)] bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] rounded-lg p-2.5">
                    Audit Pending: Not audited yet. Run a deterministic 90-tick rigid-body sweep to verify current glide friction, reaction floor, and zero hidden assist.
                  </p>
                )}
              </StatusRegion>

              <button
                type="button"
                onClick={() => {
                  const fingerprint = computeGameAuditFingerprint(room);
                  const report = runDeterministicAntiCheatSweep({
                    cartridgeOrClub: room.selectedCartridgeOrClub,
                    ruleFence: room.gameRuleFence,
                    ageTier,
                    iceGlideRetention: iceFriction,
                    hiddenAssistPct: effectiveAssistPct,
                  });
                  onUpdateRoom({
                    gameAuditReceipt: {
                      fingerprint,
                      auditedAtIso: new Date().toISOString(),
                      report,
                    },
                  });
                }}
                className="min-h-[44px] px-3.5 rounded-lg bg-[#38BDF8] text-[#06131F] text-xs font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
              >
                Run Deterministic Anti-Cheat Sweep
              </button>
            </div>
          </div>
        </section>
      )}

      {/* STAGE 4 — LIVE 60FPS PLAYABLE 3D VERTICAL SLICE */}
      {room.activeStage === 4 && (
        <section
          data-stage-panel="4"
          aria-label="Game Stage 4 — Live 60fps 3D Playable Vertical Slice"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 max-w-2xl">
              <span className="text-xs font-bold text-[var(--color-accent-primary)]">
                Loom3D Built-In 60fps Three.js Game Engine
              </span>
              <h2 className="font-display text-lg font-semibold text-[var(--color-ink-primary)]">
                Playtest {room.selectedCartridgeOrClub} Live &amp; Fork 12 Physics Futures
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Launches your active roster/cartridge directly inside Loom3D&apos;s interactive 3D rink &amp; universal ECS arena with a 1-click return banner back to Stage 4.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onLaunchLive60fpsEngine(
                  isHonestHbhl ? 'hbhl_sim' : 'pure_beef'
                )
              }
              className="min-h-[44px] px-5 rounded-xl bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] text-sm font-extrabold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Launch Live 60fps 3D Playtest →
            </button>
          </div>
        </section>
      )}

      {/* STAGE 5 — REACTIVE STEM AUDIO, WHISTLE COACHING & STAGE MAGIC FENCE */}
      {room.activeStage === 5 && (
        <section
          data-stage-panel="5"
          aria-label="Game Stage 5 — Reactive Stem Audio and Stage Magic Fence"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--color-ink-primary)]">
              Stage Magic &amp; Tactile Feedback Fence ({isHonestHbhl ? 'HBHL Honest Sim' : 'Pure Beef Arcade'})
            </h2>
            <button
              type="button"
              onClick={() => onOpenSnapTab('tools')}
              className="min-h-[34px] px-3 rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/50 text-xs font-semibold text-[var(--color-accent-sky-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Open 4-Stem Audio Mixer
            </button>
          </div>

          <StatusRegion
            variant="alert"
            className={!magicAlert ? '!m-0' : undefined}
          >
            {magicAlert && (
              <div className="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)] p-2.5 text-xs text-[var(--color-status-danger-ink)]">
                {magicAlert}
              </div>
            )}
          </StatusRegion>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {TEN_STAGE_MAGIC_TRICKS.filter((t) =>
              t.studios.includes('game')
            ).map((trick) => {
              const armed = room.armedMagicTrickIds.includes(trick.id);
              return (
                <div
                  key={trick.id}
                  className="rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] p-3 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <strong className="text-xs text-[var(--color-ink-primary)]">
                      #{trick.number} · {trick.title}
                    </strong>
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      {trick.magicianSummary}
                    </p>
                    {trick.blocksInHbhlHonestSim && (
                      <span className="inline-block text-[10px] font-bold text-[var(--color-accent-primary)]">
                        Pure Beef Arcade Only (Blocked in HBHL Honest Sim)
                      </span>
                    )}
                  </div>
                  <ToggleButton
                    pressed={armed}
                    onClick={() => {
                      const err = onToggleStageMagicArm(trick.id);
                      setMagicAlert(err);
                    }}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-bold shrink-0 border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                      armed
                        ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-emerald)] text-[var(--color-status-ok-ink)]'
                        : 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] text-[var(--color-ink-primary)]'
                    }`}
                  >
                    {armed ? 'Armed ✓' : 'Arm'}
                  </ToggleButton>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* STAGE 6 — PLAYTEST GATE & FINAL BUILD SIGN-OFF */}
      {room.activeStage === 6 && (
        <section
          data-stage-panel="6"
          aria-label="Game Stage 6 — Fair-Play Audit and Build Sign-Off"
          className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4"
        >
          <h2 className="font-display text-lg font-semibold text-[var(--color-ink-primary)]">
            Stage 6 Playtest Gate — {room.projectTitle}
          </h2>
          {(() => {
            const banner = getGameStage6AntiCheatBanner(sweepReport, {
              isStale: auditState.status === 'stale',
            });
            const canSignOffStage6 = auditState.isFreshPass;
            return (
              <>
                <div
                  data-testid="game-stage6-anticheat-banner"
                  data-anticheat-status={banner.status}
                  className={`text-xs border rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 ${banner.toneClass}`}
                >
                  <p className="min-w-0 flex-1">
                    {banner.prefix}: Division Fence ({room.gameRuleFence}),{' '}
                    {room.vaultEntities.length} 3D Rigs/Arenas locked, ?autostart=1 instant playtest ready —{' '}
                    {banner.antiCheatSummary}
                  </p>
                  {!canSignOffStage6 && (
                    <button
                      type="button"
                      data-testid="game-stage6-jump-stage3"
                      onClick={() => onUpdateRoom({ activeStage: 3 })}
                      className="min-h-[44px] min-w-[44px] px-3.5 rounded-lg bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] text-xs font-extrabold shrink-0 transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                    >
                      Go to Stage 3 Audit →
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      onLaunchLive60fpsEngine(
                        isHonestHbhl ? 'hbhl_sim' : 'pure_beef'
                      )
                    }
                    className="min-h-[44px] px-4 rounded-lg bg-[var(--color-accent-sky-bg)] border border-[var(--color-accent-sky)]/60 text-xs font-bold text-[var(--color-accent-sky-ink)] transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                  >
                    Launch Final 60fps 3D Playtest →
                  </button>
                  <button
                    type="button"
                    data-testid="game-stage6-signoff-button"
                    disabled={!canSignOffStage6}
                    aria-disabled={!canSignOffStage6}
                    onClick={() => {
                      if (!canSignOffStage6) return;
                      onApproveCurrentStage();
                    }}
                    className="min-h-[44px] px-5 rounded-lg bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] disabled:opacity-50 disabled:cursor-not-allowed text-xs font-extrabold transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
                  >
                    Sign Off Game Build ✓
                  </button>
                </div>
              </>
            );
          })()}
        </section>
      )}

      {/* Non-Destructive Bounce-Back (Stages 2..6) */}
      {room.activeStage > 1 && (
        <details className="rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-3.5">
          <summary className="cursor-pointer text-xs font-bold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] min-h-[30px] flex items-center justify-between rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]">
            <span>
              Send Revision Note to an Earlier Game Stage (Preserves All{' '}
              {room.vaultEntities.length} Locked Rigs &amp; Arenas)
            </span>
            <span className="text-[11px] text-[var(--color-accent-sky)]">Safe Re-Open</span>
          </summary>
          <div className="pt-3 flex flex-wrap items-center gap-2">
            <select
              aria-label="Target earlier game stage"
              value={bounceStage}
              onChange={(e) => setBounceStage(Number(e.target.value))}
              className="min-h-[38px] px-2.5 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              {STUDIO_STAGE_DEFINITIONS.game
                .filter((s) => s.stage < room.activeStage)
                .map((s) => (
                  <option key={s.stage} value={s.stage}>
                    {s.shortLabel}
                  </option>
                ))}
            </select>
            <input
              type="text"
              value={bounceNote}
              onChange={(e) => setBounceNote(e.target.value)}
              placeholder="Describe control, physics, or menu adjustment..."
              aria-label="Game revision note"
              className="flex-1 min-w-[220px] min-h-[38px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            />
            <button
              type="button"
              onClick={() => {
                if (!bounceNote.trim()) return;
                onBounceBackStage(bounceStage, bounceNote.trim());
                setBounceNote('');
              }}
              className="min-h-[38px] px-3.5 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              Re-Open Stage ↩
            </button>
          </div>
        </details>
      )}
    </StudioPageShell>
  );
}
