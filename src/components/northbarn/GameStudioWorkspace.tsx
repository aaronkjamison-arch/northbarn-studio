import { useEffect, useRef, useState } from 'react';
import {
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
  status: 'pass' | 'flagged' | 'unaudited';
  prefix: string;
  toneClass: string;
  antiCheatSummary: string;
}

export function getGameStage6AntiCheatBanner(
  sweepReport: DeterministicAntiCheatSweepReport | null
): GameStage6AntiCheatBanner {
  if (!sweepReport) {
    return {
      status: 'unaudited',
      prefix: 'Audit Pending',
      toneClass: 'text-[#FEF3C7] bg-[#261B0A] border-[#F59E0B]/60',
      antiCheatSummary:
        'Fair-Play Anti-Cheat not audited yet — run Stage 3 sweep.',
    };
  }
  if (sweepReport.passed) {
    return {
      status: 'pass',
      prefix: 'Verified Front-to-Back',
      toneClass: 'text-[#D1FAE5] bg-[#0E221B] border-[#34D399]/50',
      antiCheatSummary: `Fair-Play Anti-Cheat PASS (${sweepReport.fairPlayScore}/100, ${sweepReport.ticksSimulated} ticks).`,
    };
  }
  const violationCount = sweepReport.violations.length;
  return {
    status: 'flagged',
    prefix: 'Anti-Cheat Flagged',
    toneClass: 'text-[#FEE2E2] bg-[#2A1215] border-[#F87171]/60',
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
  onToggleStageMagicArm,
  onLaunchLive60fpsEngine,
  onOpen3DSculptor,
}: GameStudioWorkspaceProps) {
  const [iceFriction, setIceFriction] = useState(0.985);
  const [passSnapAssist, setPassSnapAssist] = useState(0);
  const [ageTier, setAgeTier] = useState<'U10' | 'U14' | 'U18'>('U14');
  const [sweepReport, setSweepReport] =
    useState<DeterministicAntiCheatSweepReport | null>(null);
  const [magicAlert, setMagicAlert] = useState<string | null>(null);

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
          className="rounded-xl bg-[#111116] border border-[#252530] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="px-2.5 py-1 rounded-md bg-[#38BDF8]/15 border border-[#38BDF8]/50 text-[#38BDF8] text-xs font-bold tabular-nums">
              Step {room.activeStage} of 6
            </span>
            <strong className="text-xs font-bold text-[#F4F4F5]">
              {stageDef.fullTitle}
            </strong>
            <span className="text-xs text-[#A1A1AA]">
              — {stageDef.coachSummary}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onSelectDirectorMode(
                  room.directorMode === 'co_direct' ? 'one_shot' : 'co_direct'
                )
              }
              className="min-h-[34px] px-2.5 rounded-lg bg-[#17171F] border border-[#252530] text-xs font-semibold text-[#F4F4F5]"
            >
              Mode: {room.directorMode === 'co_direct' ? 'Co-Direct' : 'One-Shot'}
            </button>
            <button
              type="button"
              onClick={() => onOpenSnapTab('jarvis')}
              className="min-h-[34px] px-3 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/60 text-[#FEF3C7] text-xs font-bold"
            >
              Plan With Game Jarvis
            </button>
            <button
              type="button"
              onClick={onAutoFinishAllStages}
              className="min-h-[34px] px-3 rounded-lg bg-[#17171F] border border-[#38BDF8]/50 text-[#E0F2FE] text-xs font-bold"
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
          className="rounded-xl bg-[#2A1215] border border-[#F87171]/70 px-4 py-2.5 text-xs text-[#FEE2E2] flex items-start justify-between gap-3"
        >
          <span>
            <strong className="font-bold">Vault sheet NOT saved:</strong>{' '}
            {vaultSaveError}
          </span>
          <button
            type="button"
            onClick={() => setVaultSaveError(null)}
            className="px-2 py-0.5 rounded bg-[#3B191E] border border-[#F87171]/60 text-[11px] font-semibold text-[#FEE2E2] shrink-0"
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
          className="grid grid-cols-1 xl:grid-cols-12 gap-4"
        >
          <div className="xl:col-span-5 rounded-xl bg-[#111116] border border-[#252530] p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#F4F4F5]">
                Full Game Blueprint &amp; Division Rule Fence
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded text-[11px] font-bold border ${
                  isHonestHbhl
                    ? 'bg-[#0E221B] border-[#34D399] text-[#D1FAE5]'
                    : 'bg-[#F59E0B]/15 border-[#F59E0B] text-[#FEF3C7]'
                }`}
              >
                {isHonestHbhl ? 'HBHL Honest Physics ON' : 'Pure Beef Arcade ON'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <ToggleButton
                pressed={isHonestHbhl}
                onClick={() => {
                  onChangeRuleFence('hbhl_sim');
                  setPassSnapAssist(0);
                }}
                className={`text-left rounded-xl p-3 border-2 transition-colors ${
                  isHonestHbhl
                    ? 'bg-[#17171F] border-[#34D399]'
                    : 'bg-[#0D0D12] border-[#252530]'
                }`}
              >
                <strong className="block text-xs font-bold text-[#F4F4F5]">
                  HBHL Honest Barn Sim
                </strong>
                <span className="block text-[11px] text-[#34D399] mt-0.5">
                  Real Skate Physics · Zero Cheats
                </span>
                <p className="text-[11px] text-[#A1A1AA] mt-1">
                  Enforces honest momentum, real ice friction, and blocks arcade rubber-banding or hit-stop.
                </p>
              </ToggleButton>

              <ToggleButton
                pressed={room.gameRuleFence === 'pure_beef'}
                onClick={() => onChangeRuleFence('pure_beef')}
                className={`text-left rounded-xl p-3 border-2 transition-colors ${
                  room.gameRuleFence === 'pure_beef'
                    ? 'bg-[#17171F] border-[#F59E0B]'
                    : 'bg-[#0D0D12] border-[#252530]'
                }`}
              >
                <strong className="block text-xs font-bold text-[#F4F4F5]">
                  Pure Beef 3D Arcade
                </strong>
                <span className="block text-[11px] text-[#F59E0B] mt-0.5">
                  Universal 3D Action · Kinetic Juice
                </span>
                <p className="text-[11px] text-[#A1A1AA] mt-1">
                  Unlocks 3-frame hit-stop, space/mech/platformer ECS cartridges, and exaggerated FX.
                </p>
              </ToggleButton>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="game-concept-textarea"
                className="text-xs font-bold text-[#F4F4F5]"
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
                className="w-full rounded-lg bg-[#0D0D12] border border-[#252530] p-3 text-xs text-[#F4F4F5] leading-relaxed"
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
              className="w-full min-h-[40px] rounded-lg bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] text-xs font-bold"
            >
              Ask Game Jarvis to Expand Full Game Spec →
            </button>
          </div>

          {/* Connected Screen & Menu Flow Map */}
          <div className="xl:col-span-7 rounded-xl bg-[#111116] border border-[#252530] p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#F4F4F5]">
                Connected Menu, HUD &amp; Arena Flow Blueprint
              </h2>
              <button
                type="button"
                onClick={() =>
                  onLaunchLive60fpsEngine(
                    isHonestHbhl ? 'hbhl_sim' : 'pure_beef'
                  )
                }
                className="min-h-[36px] px-3 rounded-lg bg-[#38BDF8] text-[#06131F] text-xs font-extrabold"
              >
                Preview Live 60fps 3D Engine →
              </button>
            </div>

            <div className="space-y-2.5">
              {GAME_MENU_ARCHITECTURE.map((node) => (
                <div
                  key={node.screen}
                  className="rounded-xl bg-[#17171F] border border-[#252530] p-3.5 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <strong className="text-xs font-bold text-[#FEF3C7]">
                      {node.screen}
                    </strong>
                    <span className="text-[11px] text-[#38BDF8]">
                      Connects → {node.connectsTo}
                    </span>
                  </div>
                  <p className="text-xs text-[#A1A1AA]">{node.purpose}</p>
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
          <div className="lg:col-span-6 rounded-xl bg-[#111116] border border-[#252530] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#F4F4F5]">
                Select Club Roster or 3D Game Cartridge
              </h2>
              <button
                type="button"
                onClick={onOpen3DSculptor}
                className="min-h-[34px] px-3 rounded-lg bg-[#17171F] border border-[#38BDF8]/60 text-xs font-bold text-[#E0F2FE]"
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
                      onUpdateRoom({ selectedCartridgeOrClub: item.id });
                      onChangeRuleFence(item.division);
                    }}
                    className={`w-full text-left rounded-xl p-3 border transition-colors ${
                      selected
                        ? 'bg-[#17171F] border-[#F59E0B]'
                        : 'bg-[#0D0D12] border-[#252530] hover:border-[#38BDF8]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <strong className="text-xs font-bold text-[#F4F4F5]">
                        {item.title}
                      </strong>
                      <span className="text-[10px] font-bold text-[#38BDF8] uppercase">
                        {item.division === 'hbhl_sim'
                          ? 'HBHL Sim'
                          : 'Pure Beef'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#A1A1AA] mt-1">
                      {item.desc}
                    </p>
                  </ToggleButton>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-6 rounded-xl bg-[#111116] border border-[#252530] p-4 space-y-3">
            <h2 className="text-sm font-bold text-[#F4F4F5]">
              Isolated Game Continuity Vault ({room.vaultEntities.length} Rigs &amp; Arenas)
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {room.vaultEntities.map((ent) => (
                <div
                  key={ent.id}
                  className="rounded-xl bg-[#17171F] border border-[#252530] p-2.5 flex gap-2.5"
                >
                  <div className="h-16 w-16 rounded-lg overflow-hidden border border-[#252530] shrink-0">
                    <VaultImage src={ent.imageUrl} alt={ent.name} compact />
                  </div>
                  <div className="min-w-0">
                    <strong className="block text-xs text-[#F4F4F5] truncate">
                      {ent.name}
                    </strong>
                    <span className="text-[10px] text-[#38BDF8] font-bold uppercase">
                      {ent.kind} · {ent.angleLabel}
                    </span>
                    <p className="text-[11px] text-[#A1A1AA] line-clamp-2">
                      {ent.reasonWhy}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-[#252530] space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="h-12 w-12 rounded-lg overflow-hidden border border-[#252530] shrink-0">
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
                  className="min-h-[34px] px-3 rounded-lg bg-[#17171F] border border-[#252530] hover:border-[#38BDF8] text-xs font-semibold text-[#F4F4F5] disabled:opacity-50"
                >
                  {vaultImageBusy ? 'Uploading…' : 'Upload PNG / JPEG / WEBP'}
                </button>
                {rigImageUrl && (
                  <button
                    type="button"
                    onClick={() => setRigImageUrl('')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#0D0D12] border border-[#252530] text-xs text-[#A1A1AA]"
                  >
                    Clear Image
                  </button>
                )}
              </div>

              {vaultImageError && (
                <p
                  role="alert"
                  data-testid="game-vault-image-error"
                  className="rounded-lg bg-[#2A1215] border border-[#F87171]/70 px-3 py-2 text-[11px] text-[#FEE2E2]"
                >
                  Image not saved: {vaultImageError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  aria-label="Game asset kind"
                  value={rigKind}
                  onChange={(e) =>
                    setRigKind(e.target.value as VaultEntitySheet['kind'])
                  }
                  className="min-h-[38px] px-2.5 rounded-lg bg-[#0D0D12] border border-[#252530] text-xs text-[#F4F4F5]"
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
                  className="min-h-[38px] px-2.5 rounded-lg bg-[#0D0D12] border border-[#252530] text-xs text-[#F4F4F5]"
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
                  className="min-h-[38px] px-3 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold"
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
          className="rounded-xl bg-[#111116] border border-[#252530] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#F4F4F5]">
                Controls, Skate/Motion Math &amp; Anti-Cheat Enforcement
              </h2>
              <p className="text-xs text-[#A1A1AA]">
                WASD / Arrow Keys move skater or ship; Space passes/fires; Shift carves edge; C cycles camera rig.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {(['U10', 'U14', 'U18'] as const).map((tier) => (
                <ToggleButton
                  key={tier}
                  pressed={ageTier === tier}
                  onClick={() => setAgeTier(tier)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-bold border ${
                    ageTier === tier
                      ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                      : 'bg-[#17171F] border-[#252530] text-[#F4F4F5]'
                  }`}
                >
                  HBHL {tier} Pace
                </ToggleButton>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl bg-[#17171F] border border-[#252530] p-3.5 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="ice-glide-range" className="font-bold">
                  Ice Glide Retention (Honest Momentum)
                </label>
                <span className="font-mono text-[#38BDF8] tabular-nums">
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
                onChange={(e) => setIceFriction(Number(e.target.value))}
                className="w-full accent-[#38BDF8]"
              />

              <div className="flex items-center justify-between text-xs pt-2">
                <label htmlFor="assist-range" className="font-bold">
                  Hidden Aim / Rubber-Band Assist
                </label>
                <span className="font-mono text-[#34D399] tabular-nums">
                  {isHonestHbhl ? '0% (Hard-Locked by HBHL Fence)' : `${passSnapAssist}%`}
                </span>
              </div>
              <input
                id="assist-range"
                type="range"
                min={0}
                max={25}
                disabled={isHonestHbhl}
                value={isHonestHbhl ? 0 : passSnapAssist}
                onChange={(e) => setPassSnapAssist(Number(e.target.value))}
                className="w-full accent-[#F59E0B] disabled:opacity-40"
              />
            </div>

            <div className="rounded-xl bg-[#17171F] border border-[#252530] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs font-bold text-[#FEF3C7]">
                  Fair-Play &amp; Anti-Faker Physics Verifier
                </strong>
                {sweepReport && (
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                      sweepReport.passed
                        ? 'bg-[#0E221B] border-[#34D399] text-[#D1FAE5]'
                        : 'bg-[#2A1215] border-[#F87171] text-[#FEE2E2]'
                    }`}
                  >
                    {sweepReport.passed ? 'PASS' : 'FLAGGED'}
                  </span>
                )}
              </div>

              <StatusRegion variant="status">
                {sweepReport ? (
                  <div
                    data-testid="game-anticheat-sweep-result"
                    className={`text-xs rounded-lg p-2.5 border space-y-1.5 ${
                      sweepReport.passed
                        ? 'text-[#D1FAE5] bg-[#0E221B] border-[#34D399]/50'
                        : 'text-[#FEE2E2] bg-[#2A1215] border-[#F87171]/60'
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
                  <p className="text-xs text-[#A1A1AA] bg-[#0D0D12] border border-[#252530] rounded-lg p-2.5">
                    Not audited yet. Run a deterministic 90-tick rigid-body sweep to verify current glide friction, reaction floor, and zero hidden assist.
                  </p>
                )}
              </StatusRegion>

              <button
                type="button"
                onClick={() =>
                  setSweepReport(
                    runDeterministicAntiCheatSweep({
                      cartridgeOrClub: room.selectedCartridgeOrClub,
                      ruleFence: room.gameRuleFence,
                      ageTier,
                      iceGlideRetention: iceFriction,
                      hiddenAssistPct: isHonestHbhl ? 0 : passSnapAssist,
                    })
                  )
                }
                className="min-h-[38px] px-3.5 rounded-lg bg-[#38BDF8] text-[#06131F] text-xs font-extrabold"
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
          className="rounded-xl bg-[#111116] border border-[#252530] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 max-w-2xl">
              <span className="text-xs font-bold text-[#F59E0B]">
                Loom3D Built-In 60fps Three.js Game Engine
              </span>
              <h2 className="text-lg font-bold text-[#F4F4F5]">
                Playtest {room.selectedCartridgeOrClub} Live &amp; Fork 12 Physics Futures
              </h2>
              <p className="text-xs text-[#A1A1AA]">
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
              className="min-h-[44px] px-5 rounded-xl bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] text-sm font-extrabold"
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
          className="rounded-xl bg-[#111116] border border-[#252530] p-4 space-y-3.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#F4F4F5]">
              Stage Magic &amp; Tactile Feedback Fence ({isHonestHbhl ? 'HBHL Honest Sim' : 'Pure Beef Arcade'})
            </h2>
            <button
              type="button"
              onClick={() => onOpenSnapTab('tools')}
              className="min-h-[34px] px-3 rounded-lg bg-[#17171F] border border-[#252530] text-xs font-semibold text-[#E0F2FE]"
            >
              Open 4-Stem Audio Mixer
            </button>
          </div>

          <StatusRegion
            variant="alert"
            className={!magicAlert ? '!m-0' : undefined}
          >
            {magicAlert && (
              <div className="rounded-lg bg-[#291015] border border-[#F87171] p-2.5 text-xs text-[#FEE2E2]">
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
                  className="rounded-xl bg-[#17171F] border border-[#252530] p-3 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <strong className="text-xs text-[#F4F4F5]">
                      #{trick.number} · {trick.title}
                    </strong>
                    <p className="text-[11px] text-[#A1A1AA]">
                      {trick.magicianSummary}
                    </p>
                    {trick.blocksInHbhlHonestSim && (
                      <span className="inline-block text-[10px] font-bold text-[#F59E0B]">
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
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-bold shrink-0 border ${
                      armed
                        ? 'bg-[#0E221B] border-[#34D399] text-[#D1FAE5]'
                        : 'bg-[#09090B] border-[#252530] text-[#F4F4F5]'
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
          className="rounded-xl bg-[#111116] border border-[#252530] p-5 space-y-4"
        >
          <h2 className="text-lg font-bold text-[#F4F4F5]">
            Stage 6 Playtest Gate — {room.projectTitle}
          </h2>
          {(() => {
            const banner = getGameStage6AntiCheatBanner(sweepReport);
            return (
              <p
                data-testid="game-stage6-anticheat-banner"
                data-anticheat-status={banner.status}
                className={`text-xs border rounded-lg p-3 ${banner.toneClass}`}
              >
                {banner.prefix}: Division Fence ({room.gameRuleFence}),{' '}
                {room.vaultEntities.length} 3D Rigs/Arenas locked, ?autostart=1 instant playtest ready —{' '}
                {banner.antiCheatSummary}
              </p>
            );
          })()}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                onLaunchLive60fpsEngine(
                  isHonestHbhl ? 'hbhl_sim' : 'pure_beef'
                )
              }
              className="min-h-[42px] px-4 rounded-lg bg-[#17171F] border border-[#38BDF8]/60 text-xs font-bold text-[#E0F2FE]"
            >
              Launch Final 60fps 3D Playtest →
            </button>
            <button
              type="button"
              onClick={onApproveCurrentStage}
              className="min-h-[42px] px-5 rounded-lg bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24] text-xs font-extrabold"
            >
              Sign Off Game Build ✓
            </button>
          </div>
        </section>
      )}

      {/* Non-Destructive Bounce-Back (Stages 2..6) */}
      {room.activeStage > 1 && (
        <details className="rounded-xl bg-[#111116] border border-[#252530] p-3.5">
          <summary className="cursor-pointer text-xs font-bold text-[#A1A1AA] hover:text-[#F4F4F5] min-h-[30px] flex items-center justify-between">
            <span>
              Send Revision Note to an Earlier Game Stage (Preserves All{' '}
              {room.vaultEntities.length} Locked Rigs &amp; Arenas)
            </span>
            <span className="text-[11px] text-[#38BDF8]">Safe Re-Open</span>
          </summary>
          <div className="pt-3 flex flex-wrap items-center gap-2">
            <select
              aria-label="Target earlier game stage"
              value={bounceStage}
              onChange={(e) => setBounceStage(Number(e.target.value))}
              className="min-h-[38px] px-2.5 rounded-lg bg-[#0D0D12] border border-[#252530] text-xs text-[#F4F4F5]"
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
              className="flex-1 min-w-[220px] min-h-[38px] px-3 rounded-lg bg-[#0D0D12] border border-[#252530] text-xs text-[#F4F4F5]"
            />
            <button
              type="button"
              onClick={() => {
                if (!bounceNote.trim()) return;
                onBounceBackStage(bounceStage, bounceNote.trim());
                setBounceNote('');
              }}
              className="min-h-[38px] px-3.5 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold"
            >
              Re-Open Stage ↩
            </button>
          </div>
        </details>
      )}
    </StudioPageShell>
  );
}
