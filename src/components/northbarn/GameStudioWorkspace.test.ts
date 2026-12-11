import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  approveStudioStage,
  autoFinishStudioStages,
  buildGameAntiCheatReceipt,
  canApproveGameStage6,
  computeGameAuditFingerprint,
  createInitialNorthBarnMultiStudioState,
  DEFAULT_GAME_AGE_TIER,
  DEFAULT_GAME_ICE_FRICTION,
  DEFAULT_GAME_PASS_SNAP_ASSIST,
  evaluateGameAuditReceipt,
  getEffectiveGameAssistPct,
  isStudioStageUnlocked,
  reconcileGameStudioRoomState,
  resolveGameStudioEngineLaunchPayload,
  sanitizeGameArmedMagicTricks,
  selectStudioProjectPreset,
  toggleArmedStageMagicTrick,
  type IsolatedStudioRoomState,
  type PersistedGameAntiCheatReceipt,
} from '../../hub/northBarnStudioStore';
import {
  loadAllPersistedStudioStateFromSqlite,
  saveStudioRoomBlueprintToSqlite,
  setSqliteReadOnlyMode,
  type ClientSqliteHubStatus,
} from '../../hub/studioSqlitePersistence';
import {
  GameStudioWorkspace,
  getGameStage6AntiCheatBanner,
} from './GameStudioWorkspace';

const MOCK_SQLITE_STATUS: ClientSqliteHubStatus = {
  engine: 'node:sqlite',
  dbPath: path.join('data', 'test-northbarn-hub.db'),
  runpodTargetDbPath: '/workspace/data/northbarn-hub.db',
  journalMode: 'wal',
  foreignKeysEnabled: true,
  strictTables: ['studio_rooms', 'continuity_entities', 'agent_memories'],
  counts: { rooms: 1, entities: 2, memories: 1, total: 4 },
};

function makeReceiptForRoom(
  room: IsolatedStudioRoomState
): PersistedGameAntiCheatReceipt {
  return buildGameAntiCheatReceipt(room, '2026-12-09T12:00:00.000Z');
}

function renderGameWorkspace(
  room: IsolatedStudioRoomState,
  overrides: Partial<React.ComponentProps<typeof GameStudioWorkspace>> = {}
): string {
  return renderToStaticMarkup(
    React.createElement(GameStudioWorkspace, {
      room,
      onUpdateRoom: () => {},
      onSelectDirectorMode: () => {},
      onChangeRuleFence: () => {},
      onOpenSnapTab: () => {},
      onAskJarvisQuickPrompt: () => {},
      onAutoFinishAllStages: () => {},
      onApproveCurrentStage: () => {},
      onBounceBackStage: () => {},
      onAddVaultEntity: () => {},
      onRemoveVaultEntity: () => {},
      onTogglePinVaultEntity: () => {},
      onInspectVaultEntity: () => {},
      onToggleStageMagicArm: () => null,
      onLaunchLive60fpsEngine: () => {},
      onOpen3DSculptor: () => {},
      ...overrides,
    })
  );
}

test('Game Studio audit fingerprint invalidates prior PASS receipt on any physics, tier, fence, or cartridge edit', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const baseRoom: IsolatedStudioRoomState = {
    ...initial.studios.game,
    gameRuleFence: 'hbhl_sim',
    selectedCartridgeOrClub: 'BSM · Barnstormers U14',
    ageTier: 'U14',
    iceFriction: 0.985,
    passSnapAssist: 0,
  };

  // Unaudited initially
  assert.equal(evaluateGameAuditReceipt(baseRoom).status, 'unaudited');
  assert.equal(evaluateGameAuditReceipt(baseRoom).isFreshPass, false);

  // Run fresh passing sweep
  const receipt = makeReceiptForRoom(baseRoom);
  assert.equal(receipt.report.passed, true);
  const auditedRoom: IsolatedStudioRoomState = {
    ...baseRoom,
    gameAuditReceipt: receipt,
  };
  assert.equal(evaluateGameAuditReceipt(auditedRoom).status, 'pass');
  assert.equal(evaluateGameAuditReceipt(auditedRoom).isFreshPass, true);

  // Hard-lock effective assist to 0% under hbhl_sim
  assert.equal(getEffectiveGameAssistPct('hbhl_sim', 20), 0);
  assert.equal(getEffectiveGameAssistPct('pure_beef', 20), 20);

  // 1. Edit iceFriction -> immediately stale
  const editedFriction = { ...auditedRoom, iceFriction: 0.97 };
  assert.equal(evaluateGameAuditReceipt(editedFriction).status, 'stale');
  assert.equal(evaluateGameAuditReceipt(editedFriction).isFreshPass, false);

  // 2. Edit ageTier -> immediately stale
  const editedTier = { ...auditedRoom, ageTier: 'U18' as const };
  assert.equal(evaluateGameAuditReceipt(editedTier).status, 'stale');

  // 3. Edit gameRuleFence -> immediately stale
  const editedFence = { ...auditedRoom, gameRuleFence: 'pure_beef' as const };
  assert.equal(evaluateGameAuditReceipt(editedFence).status, 'stale');

  // 4. Edit selectedCartridgeOrClub -> immediately stale
  const editedCartridge = {
    ...auditedRoom,
    selectedCartridgeOrClub: 'HBH · Harbour Huskies U16',
  };
  assert.equal(evaluateGameAuditReceipt(editedCartridge).status, 'stale');

  // 5. Under pure_beef, edit passSnapAssist -> immediately stale
  const pureBeefBase: IsolatedStudioRoomState = {
    ...baseRoom,
    gameRuleFence: 'pure_beef',
    selectedCartridgeOrClub: 'ECS · Starfighter Canyon Run',
    passSnapAssist: 0,
  };
  const pureBeefAudited: IsolatedStudioRoomState = {
    ...pureBeefBase,
    gameAuditReceipt: makeReceiptForRoom(pureBeefBase),
  };
  assert.equal(evaluateGameAuditReceipt(pureBeefAudited).status, 'pass');
  const editedAssist = { ...pureBeefAudited, passSnapAssist: 10 };
  assert.equal(evaluateGameAuditReceipt(editedAssist).status, 'stale');

  // Verify Stage 3 SSR switches from PASS to Audit Stale (no PASS badge)
  const stage3PassHtml = renderGameWorkspace({ ...auditedRoom, activeStage: 3 });
  assert.ok(stage3PassHtml.includes('data-audit-status="pass"'));
  assert.ok(stage3PassHtml.includes('>PASS<'));

  const stage3StaleHtml = renderGameWorkspace({
    ...editedFriction,
    activeStage: 3,
  });
  assert.ok(stage3StaleHtml.includes('data-audit-status="stale"'));
  assert.ok(stage3StaleHtml.includes('Audit Stale'));
  assert.ok(!stage3StaleHtml.includes('>PASS<'));
});

test('Stage 6 sign-off is gated in store and UI until a fresh passing sweep exists for current settings', () => {
  let state = createInitialNorthBarnMultiStudioState();
  // Advance Game Studio through Stages 1..5
  for (let stage = 1; stage <= 5; stage += 1) {
    state = approveStudioStage(state, 'game', stage);
  }
  assert.equal(state.studios.game.highestApprovedStage, 5);
  assert.equal(state.studios.game.activeStage, 6);

  // Without audit receipt -> Stage 6 approval blocked
  assert.equal(canApproveGameStage6(state.studios.game), false);
  const blockedUnaudited = approveStudioStage(state, 'game', 6);
  assert.equal(blockedUnaudited.studios.game.highestApprovedStage, 5);

  const stage6UnauditedHtml = renderGameWorkspace(state.studios.game);
  assert.ok(stage6UnauditedHtml.includes('id="game-stage6-anticheat-banner"'));
  assert.ok(stage6UnauditedHtml.includes('data-anticheat-status="unaudited"'));
  assert.ok(stage6UnauditedHtml.includes('data-testid="game-stage6-jump-stage3"'));
  assert.match(
    stage6UnauditedHtml,
    /data-testid="game-stage6-signoff-button"[^>]*disabled=""[^>]*aria-describedby="game-stage6-anticheat-banner"/
  );

  // With flagged receipt (hidden assist under pure_beef) -> blocked
  const flaggedRoom: IsolatedStudioRoomState = {
    ...state.studios.game,
    gameRuleFence: 'pure_beef',
    passSnapAssist: 15,
  };
  const flaggedState = {
    ...state,
    studios: {
      ...state.studios,
      game: {
        ...flaggedRoom,
        gameAuditReceipt: makeReceiptForRoom(flaggedRoom),
      },
    },
  };
  assert.equal(flaggedState.studios.game.gameAuditReceipt?.report.passed, false);
  assert.equal(canApproveGameStage6(flaggedState.studios.game), false);
  assert.equal(
    approveStudioStage(flaggedState, 'game', 6).studios.game
      .highestApprovedStage,
    5
  );

  // With fresh passing receipt -> enabled & approved
  const passingReceipt = makeReceiptForRoom(state.studios.game);
  const passingState = {
    ...state,
    studios: {
      ...state.studios,
      game: {
        ...state.studios.game,
        gameAuditReceipt: passingReceipt,
      },
    },
  };
  assert.equal(canApproveGameStage6(passingState.studios.game), true);
  const approved = approveStudioStage(passingState, 'game', 6);
  assert.equal(approved.studios.game.highestApprovedStage, 6);

  const stage6PassHtml = renderGameWorkspace(passingState.studios.game);
  assert.ok(stage6PassHtml.includes('id="game-stage6-anticheat-banner"'));
  assert.ok(stage6PassHtml.includes('data-anticheat-status="pass"'));
  assert.ok(!stage6PassHtml.includes('data-testid="game-stage6-jump-stage3"'));
  assert.doesNotMatch(
    stage6PassHtml,
    /data-testid="game-stage6-signoff-button"[^>]*disabled=""/
  );
  assert.doesNotMatch(
    stage6PassHtml,
    /data-testid="game-stage6-signoff-button"[^>]*aria-describedby=/
  );

  // Editing iceFriction AFTER Stage 6 sign-off revokes highestApprovedStage 6 -> 5 while keeping Stage 6 unlocked
  const postSignOffEditedRoom = reconcileGameStudioRoomState({
    ...approved.studios.game,
    iceFriction: 0.965,
  });
  assert.equal(postSignOffEditedRoom.highestApprovedStage, 5);
  assert.equal(isStudioStageUnlocked(postSignOffEditedRoom, 6), true);

  const staleState = {
    ...approved,
    studios: {
      ...approved.studios,
      game: postSignOffEditedRoom,
    },
  };
  assert.equal(canApproveGameStage6(staleState.studios.game), false);
  assert.equal(
    approveStudioStage(staleState, 'game', 6).studios.game.highestApprovedStage,
    5
  );
  const staleBanner = getGameStage6AntiCheatBanner(passingReceipt.report, {
    isStale: true,
  });
  assert.equal(staleBanner.status, 'stale');
  assert.equal(staleBanner.prefix, 'Audit Stale');

  const stage6StaleHtml = renderGameWorkspace(staleState.studios.game);
  assert.ok(stage6StaleHtml.includes('id="game-stage6-anticheat-banner"'));
  assert.ok(stage6StaleHtml.includes('data-anticheat-status="stale"'));
  assert.ok(stage6StaleHtml.includes('Audit Stale'));
  assert.ok(stage6StaleHtml.includes('data-testid="game-stage6-jump-stage3"'));
  assert.match(
    stage6StaleHtml,
    /data-testid="game-stage6-signoff-button"[^>]*disabled=""[^>]*aria-describedby="game-stage6-anticheat-banner"/
  );

  // Auto-Finish runs a real deterministic sweep and blocks Stage 6 sign-off when flagged
  const honestAutoFinished = autoFinishStudioStages(
    createInitialNorthBarnMultiStudioState(),
    'game'
  );
  assert.equal(honestAutoFinished.studios.game.highestApprovedStage, 6);
  assert.equal(
    evaluateGameAuditReceipt(honestAutoFinished.studios.game).isFreshPass,
    true
  );

  const flaggedAutoFinished = autoFinishStudioStages(
    {
      ...state,
      studios: {
        ...state.studios,
        game: {
          ...state.studios.game,
          gameRuleFence: 'pure_beef',
          passSnapAssist: 20,
          gameAuditReceipt: null,
        },
      },
    },
    'game'
  );
  assert.equal(flaggedAutoFinished.studios.game.activeStage, 6);
  assert.equal(flaggedAutoFinished.studios.game.highestApprovedStage, 5);
  assert.equal(
    evaluateGameAuditReceipt(flaggedAutoFinished.studios.game).status,
    'flagged'
  );
});

test('Deterministic 60fps engine launch mapper resolves HBHL clubs, ECS cartridges, physics, and HBHL 0% assist lock', () => {
  const base = createInitialNorthBarnMultiStudioState().studios.game;

  // HBHL Barnstormers U18 with custom glide friction and attempted non-zero assist
  const hbhlBarnstormers = resolveGameStudioEngineLaunchPayload(
    {
      ...base,
      gameRuleFence: 'hbhl_sim',
      selectedCartridgeOrClub: 'BSM · Barnstormers U14',
      ageTier: 'U18',
      iceFriction: 0.975,
      passSnapAssist: 20, // Must be hard-locked to 0% under hbhl_sim
    },
    'hbhl_sim'
  );
  assert.equal(hbhlBarnstormers.engineMode, 'hbhl');
  assert.equal(hbhlBarnstormers.engineTab, 'academy');
  assert.equal(hbhlBarnstormers.activeClub.abbr, 'TOR');
  assert.equal(hbhlBarnstormers.ageTierId, 'u18');
  assert.equal(hbhlBarnstormers.engineTimeScale, 1.0);
  assert.equal(hbhlBarnstormers.effectiveAssistPct, 0);
  assert.equal(hbhlBarnstormers.activePolicyPatch.physicsParityLocked, true);
  assert.ok(
    hbhlBarnstormers.activePolicyPatch.reactionDelayMs >= 180,
    'U18 launch reaction delay must respect >=180ms human floor'
  );
  assert.equal(hbhlBarnstormers.gameGenome.homeTeam.abbr, 'TOR');
  assert.equal(
    hbhlBarnstormers.gameGenome.physics.glideFriction,
    Number(((1 - 0.975) * 12).toFixed(3))
  );

  // HBHL Harbour Huskies U10 resolves to distinct defensive club OTT + u11 tier
  const hbhlHuskies = resolveGameStudioEngineLaunchPayload(
    {
      ...base,
      gameRuleFence: 'hbhl_sim',
      selectedCartridgeOrClub: 'HBH · Harbour Huskies U16',
      ageTier: 'U10',
      iceFriction: 0.99,
      passSnapAssist: 0,
    },
    'hbhl_sim'
  );
  assert.equal(hbhlHuskies.activeClub.abbr, 'OTT');
  assert.equal(hbhlHuskies.ageTierId, 'u11');
  assert.equal(hbhlHuskies.engineTimeScale, 0.86);
  assert.equal(hbhlHuskies.gameGenome.homeTeam.abbr, 'OTT');

  // Pure Beef Starfighter Canyon Run resolves to nebula_viper_6dof
  const ecsStarfighter = resolveGameStudioEngineLaunchPayload(
    {
      ...base,
      gameRuleFence: 'pure_beef',
      selectedCartridgeOrClub: 'ECS · Starfighter Canyon Run',
      ageTier: 'U14',
      iceFriction: 0.98,
      passSnapAssist: 12,
    },
    'pure_beef'
  );
  assert.equal(ecsStarfighter.engineMode, 'ecs');
  assert.equal(ecsStarfighter.engineTab, 'play');
  assert.equal(ecsStarfighter.ecsGenome.id, 'nebula_viper_6dof');
  assert.equal(ecsStarfighter.effectiveAssistPct, 12);

  // Pure Beef Iron Timber Mech Arena resolves to iron_crypt_tactics
  const ecsMech = resolveGameStudioEngineLaunchPayload(
    {
      ...base,
      gameRuleFence: 'pure_beef',
      selectedCartridgeOrClub: 'ECS · Iron Timber Mech Arena',
      ageTier: 'U18',
      iceFriction: 0.985,
      passSnapAssist: 0,
    },
    'pure_beef'
  );
  assert.equal(ecsMech.engineMode, 'ecs');
  assert.equal(ecsMech.ecsGenome.id, 'iron_crypt_tactics');
  assert.equal(ecsMech.ageTierId, 'u18');

  // Under standard fence with omitted requestedDivision, club selection infers hbhl and ECS selection infers ecs
  const standardClubLaunch = resolveGameStudioEngineLaunchPayload({
    ...base,
    gameRuleFence: 'standard',
    selectedCartridgeOrClub: 'BSM · Barnstormers U14',
  });
  assert.equal(standardClubLaunch.engineMode, 'hbhl');

  const standardEcsLaunch = resolveGameStudioEngineLaunchPayload({
    ...base,
    gameRuleFence: 'standard',
    selectedCartridgeOrClub: 'ECS · Starfighter Canyon Run',
  });
  assert.equal(standardEcsLaunch.engineMode, 'ecs');
});

test('Synchronous Stage Magic conflict reporting blocks HBHL arcade tricks without mutating state and App.tsx wires sync persistence', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  assert.equal(initial.studios.game.gameRuleFence, 'hbhl_sim');

  const blockedHitStop = toggleArmedStageMagicTrick(
    initial,
    'game',
    'magic_hit_stop_freeze'
  );
  assert.ok(blockedHitStop.conflictError);
  assert.equal(blockedHitStop.nextState, initial);

  const blockedRubberBand = toggleArmedStageMagicTrick(
    initial,
    'game',
    'magic_rubber_band_magnet'
  );
  assert.ok(blockedRubberBand.conflictError);
  assert.equal(blockedRubberBand.nextState, initial);

  const allowed = toggleArmedStageMagicTrick(
    initial,
    'game',
    'magic_peppers_ghost'
  );
  assert.equal(allowed.conflictError, null);
  assert.ok(
    allowed.nextState.studios.game.armedMagicTrickIds.includes(
      'magic_peppers_ghost'
    )
  );

  // Verify App.tsx evaluates toggleArmedStageMagicTrick synchronously and persists to SQLite
  const appSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'App.tsx'),
    'utf8'
  );
  assert.ok(
    appSource.includes('const handleToggleStageMagicArm = useCallback('),
    'App.tsx must define synchronous handleToggleStageMagicArm'
  );
  assert.ok(
    appSource.includes('onToggleStageMagicArm={handleToggleStageMagicArm}'),
    'UnifiedHubLanding must use synchronous handleToggleStageMagicArm'
  );
  assert.ok(
    appSource.includes("handleToggleStageMagicArm('game', trickId)"),
    'GameStudioWorkspace must use synchronous handleToggleStageMagicArm'
  );
  assert.ok(
    appSource.includes('onOpen3DGameEngine={() => handleLaunchGameStudioEngine()}'),
    'TopBar and UnifiedHubLanding must route 60fps Game Engine launches through handleLaunchGameStudioEngine'
  );

  // Arming arcade tricks in pure_beef and switching back to hbhl_sim strips forbidden tricks
  const pureBeefWithCheats: IsolatedStudioRoomState = {
    ...initial.studios.game,
    gameRuleFence: 'pure_beef',
    armedMagicTrickIds: [
      'magic_peppers_ghost',
      'magic_hit_stop_freeze',
      'magic_rubber_band_magnet',
    ],
  };
  assert.deepEqual(
    sanitizeGameArmedMagicTricks(
      'hbhl_sim',
      pureBeefWithCheats.armedMagicTrickIds
    ),
    ['magic_peppers_ghost']
  );
  const switchedToHbhl = selectStudioProjectPreset(
    {
      ...initial,
      studios: { ...initial.studios, game: pureBeefWithCheats },
    },
    'game',
    'prj_hbhl_hockey'
  );
  assert.deepEqual(switchedToHbhl.studios.game.armedMagicTrickIds, [
    'magic_peppers_ghost',
  ]);
});

test('Stage 2 renders accessible Pin and Remove vault controls and labeled rigConnects input', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const stage2Html = renderGameWorkspace({
    ...initial.studios.game,
    activeStage: 2,
  });

  // Labeled rigConnects input
  assert.ok(stage2Html.includes('for="game-rig-connects-input"'));
  assert.ok(stage2Html.includes('id="game-rig-connects-input"'));
  assert.ok(stage2Html.includes('Gameplay Connection Note'));

  // Accessible Pin & Remove controls with state-invariant aria-label + aria-pressed, 44x44px tap targets, focus-visible, and motion-reduce
  assert.ok(stage2Html.includes('aria-label="Pin North Barn Timber Arena'));
  assert.ok(stage2Html.includes('aria-pressed="true"'));
  assert.ok(stage2Html.includes('aria-label="Remove North Barn Timber Arena'));
  assert.ok(stage2Html.includes('min-h-[44px] min-w-[44px]'));
  assert.ok(stage2Html.includes('motion-reduce:transition-none'));
  assert.ok(stage2Html.includes('studio-focus-ring'));
});

test('SQLite round-trip persists Game Studio physics, cartridge, armed tricks, and fingerprinted receipt, and hydrates legacy rows cleanly', async (t) => {
  const originalFetch = globalThis.fetch;
  const storedRooms = new Map<string, Record<string, unknown>>();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input);
    const method = init?.method ?? 'GET';

    if (method === 'PUT' && url.startsWith('/api/hub/rooms/')) {
      const studioId = decodeURIComponent(url.split('/').pop() ?? '');
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >;
      storedRooms.set(studioId, {
        studioId,
        ...parsed,
        roomExtraJson: JSON.stringify(parsed.roomExtra ?? {}),
        updatedAt: '2026-12-09T12:00:00.000Z',
      });
      return new Response(
        JSON.stringify({ ok: true, status: MOCK_SQLITE_STATUS }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (method === 'GET' && url === '/api/hub/state') {
      return new Response(
        JSON.stringify({
          status: MOCK_SQLITE_STATUS,
          rooms: Array.from(storedRooms.values()),
          entities: [],
          memories: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  t.after(() => {
    setSqliteReadOnlyMode(false);
    globalThis.fetch = originalFetch;
  });

  // 1. Full round-trip with new Game Studio fields
  const baseState = createInitialNorthBarnMultiStudioState();
  const tunedGameRoom: IsolatedStudioRoomState = {
    ...baseState.studios.game,
    gameRuleFence: 'hbhl_sim',
    selectedCartridgeOrClub: 'HBH · Harbour Huskies U16',
    iceFriction: 0.975,
    passSnapAssist: 0,
    ageTier: 'U18',
    armedMagicTrickIds: ['magic_anticipation_windup', 'magic_peppers_ghost'],
  };
  tunedGameRoom.gameAuditReceipt = makeReceiptForRoom(tunedGameRoom);
  assert.equal(tunedGameRoom.gameAuditReceipt.report.passed, true);

  const saveRes = await saveStudioRoomBlueprintToSqlite(tunedGameRoom);
  assert.equal(saveRes.ok, true);

  const hydrated = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(hydrated.ok, true);
  const hydratedGame = hydrated.hydratedState.studios.game;
  assert.equal(
    hydratedGame.selectedCartridgeOrClub,
    'HBH · Harbour Huskies U16'
  );
  assert.equal(hydratedGame.iceFriction, 0.975);
  assert.equal(hydratedGame.passSnapAssist, 0);
  assert.equal(hydratedGame.ageTier, 'U18');
  assert.deepEqual(hydratedGame.armedMagicTrickIds, [
    'magic_anticipation_windup',
    'magic_peppers_ghost',
  ]);
  assert.ok(hydratedGame.gameAuditReceipt);
  assert.equal(evaluateGameAuditReceipt(hydratedGame).status, 'pass');
  assert.equal(evaluateGameAuditReceipt(hydratedGame).isFreshPass, true);

  // 2. Legacy row without new roomExtraJson fields falls back cleanly to safe defaults
  storedRooms.set('game', {
    studioId: 'game',
    projectTitle: 'Legacy HBHL Project',
    kindTag: 'HBHL',
    activeStage: 3,
    highestApprovedStage: 2,
    directorMode: 'co_direct',
    storyOrConceptText: 'Legacy concept',
    lockedStyleId: 'game_timber_barn_pbr',
    gameRuleFence: 'hbhl_sim',
    appHeadline: '',
    appPrimaryCta: '',
    roomExtraJson: JSON.stringify({
      guideVisible: true,
      armedMagicTrickIds: ['magic_anticipation_windup'],
    }),
    updatedAt: '2026-01-01T00:00:00.000Z',
  });

  const legacyHydrated = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(legacyHydrated.ok, true);
  const legacyGame = legacyHydrated.hydratedState.studios.game;
  assert.equal(legacyGame.projectTitle, 'Legacy HBHL Project');
  assert.equal(legacyGame.iceFriction, DEFAULT_GAME_ICE_FRICTION);
  assert.equal(legacyGame.passSnapAssist, DEFAULT_GAME_PASS_SNAP_ASSIST);
  assert.equal(legacyGame.ageTier, DEFAULT_GAME_AGE_TIER);
  assert.equal(legacyGame.gameAuditReceipt, null);
  assert.equal(legacyGame.selectedCartridgeOrClub, 'BSM · Barnstormers U14');
  assert.equal(evaluateGameAuditReceipt(legacyGame).status, 'unaudited');

  // 3. Legacy/corrupted row with highestApprovedStage=6 and malformed violations=[null] demotes approval to 5 and drops bad receipt
  storedRooms.set('game', {
    studioId: 'game',
    projectTitle: 'Corrupted Receipt Project',
    kindTag: 'HBHL',
    activeStage: 6,
    highestApprovedStage: 6,
    directorMode: 'co_direct',
    storyOrConceptText: 'Corrupted receipt test',
    lockedStyleId: 'game_timber_barn_pbr',
    gameRuleFence: 'hbhl_sim',
    appHeadline: '',
    appPrimaryCta: '',
    roomExtraJson: JSON.stringify({
      armedMagicTrickIds: [
        'magic_anticipation_windup',
        'magic_rubber_band_magnet',
      ],
      gameAuditReceipt: {
        fingerprint: 'v1|corrupt',
        auditedAtIso: '2026-12-09T00:00:00.000Z',
        report: {
          passed: false,
          deterministicVerified: true,
          fairPlayScore: 40,
          skillScore: 50,
          ticksSimulated: 90,
          effectiveGlideFriction: 0.18,
          reactionDelayMs: 205,
          physicsParityLocked: false,
          violations: [null],
          summary: 'Malformed violation item',
        },
      },
    }),
    updatedAt: '2026-01-01T00:00:00.000Z',
  });

  const corruptedHydrated = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(corruptedHydrated.ok, true);
  if (corruptedHydrated.ok) {
    const cleanedGame = corruptedHydrated.hydratedState.studios.game;
    assert.equal(cleanedGame.gameAuditReceipt, null);
    assert.equal(cleanedGame.highestApprovedStage, 5);
    assert.deepEqual(cleanedGame.armedMagicTrickIds, [
      'magic_anticipation_windup',
    ]);
    // Stage 3 SSR renders cleanly without throwing on malformed violations
    const stage3CleanedHtml = renderGameWorkspace({
      ...cleanedGame,
      activeStage: 3,
    });
    assert.ok(stage3CleanedHtml.includes('Audit Pending'));
  }
});

test('GameStudioWorkspace Stage 2 and bounce-back forms render persistent visible labels and pre-mounted FormField alert regions', () => {
  const initial = createInitialNorthBarnMultiStudioState();
  const stage2Html = renderGameWorkspace({
    ...initial.studios.game,
    activeStage: 2,
  });

  assert.match(
    stage2Html,
    /<label[^>]*for="game-rig-name-input"[^>]*>Asset or Arena Name<\/label>/
  );
  assert.match(stage2Html, /id="game-rig-name-input"[^>]*aria-required="true"/);
  assert.match(
    stage2Html,
    /role="alert"[^>]*aria-live="assertive"[^>]*id="game-rig-name-input-error"/
  );

  assert.match(
    stage2Html,
    /<label[^>]*for="game-bounce-note-input"[^>]*>Revision Note<\/label>/
  );
  assert.match(stage2Html, /id="game-bounce-note-input"[^>]*aria-required="true"/);
  assert.match(
    stage2Html,
    /role="alert"[^>]*aria-live="assertive"[^>]*id="game-bounce-note-input-error"/
  );
});

test('Unsupported cartridges (skyspire_ruins, unknown, empty) fail sweep and block Stage 6 sign-off while preserving valid sweeps and hbhl_sim fence', () => {
  let state = createInitialNorthBarnMultiStudioState();
  for (let stage = 1; stage <= 5; stage += 1) {
    state = approveStudioStage(state, 'game', stage);
  }
  assert.equal(state.studios.game.highestApprovedStage, 5);
  assert.equal(state.studios.game.activeStage, 6);

  // Unsupported cartridges fail sweep with UNSUPPORTED_TEMPLATE and block Stage 6 sign-off
  for (const unsupported of ['skyspire_ruins', 'unknown_arena_mod', '', '   ']) {
    const unsupportedRoom: IsolatedStudioRoomState = {
      ...state.studios.game,
      gameRuleFence: 'pure_beef',
      selectedCartridgeOrClub: unsupported,
      passSnapAssist: 0,
      gameAuditReceipt: null,
    };
    const receipt = makeReceiptForRoom(unsupportedRoom);
    assert.equal(receipt.report.passed, false);
    assert.equal(receipt.report.ticksSimulated, 0);
    assert.equal(receipt.report.auditedTemplateId, undefined);
    assert.ok(
      receipt.report.violations.some(
        (v) => v.kind === 'UNSUPPORTED_TEMPLATE' && v.severity === 'rejected'
      )
    );

    const flaggedRoom: IsolatedStudioRoomState = {
      ...unsupportedRoom,
      gameAuditReceipt: receipt,
    };
    assert.equal(evaluateGameAuditReceipt(flaggedRoom).status, 'flagged');
    assert.equal(evaluateGameAuditReceipt(flaggedRoom).isFreshPass, false);
    assert.equal(canApproveGameStage6(flaggedRoom), false);

    const blockedState = approveStudioStage(
      {
        ...state,
        studios: { ...state.studios, game: flaggedRoom },
      },
      'game',
      6
    );
    assert.equal(blockedState.studios.game.highestApprovedStage, 5);

    // Auto-finish also cannot sign off Stage 6 for an unsupported cartridge
    const autoFinished = autoFinishStudioStages(
      {
        ...state,
        studios: {
          ...state.studios,
          game: { ...unsupportedRoom, gameAuditReceipt: null },
        },
      },
      'game'
    );
    assert.equal(autoFinished.studios.game.highestApprovedStage, 5);
    assert.equal(
      evaluateGameAuditReceipt(autoFinished.studios.game).status,
      'flagged'
    );

    // Stage 3 & Stage 6 SSR reflect the UNSUPPORTED_TEMPLATE violation and disabled sign-off button
    const stage3Html = renderGameWorkspace({ ...flaggedRoom, activeStage: 3 });
    assert.ok(stage3Html.includes('UNSUPPORTED_TEMPLATE'));
    const stage6Html = renderGameWorkspace({ ...flaggedRoom, activeStage: 6 });
    assert.ok(stage6Html.includes('id="game-stage6-anticheat-banner"'));
    assert.ok(stage6Html.includes('data-anticheat-status="flagged"'));
    assert.match(
      stage6Html,
      /data-testid="game-stage6-signoff-button"[^>]*disabled=""[^>]*aria-describedby="game-stage6-anticheat-banner"/
    );
  }

  // Existing supported studio selections pass with expected auditedTemplateId and preserve hbhl_sim 0% assist fence
  const supportedStudioSelections: Array<{
    cartridge: string;
    fence: 'hbhl_sim' | 'pure_beef';
    expectedTemplateId: string;
  }> = [
    {
      cartridge: 'BSM · Barnstormers U14',
      fence: 'hbhl_sim',
      expectedTemplateId: 'pro_ice_hockey',
    },
    {
      cartridge: 'HBH · Harbour Huskies U16',
      fence: 'hbhl_sim',
      expectedTemplateId: 'pro_ice_hockey',
    },
    {
      cartridge: 'ECS · Starfighter Canyon Run',
      fence: 'pure_beef',
      expectedTemplateId: 'orbital_core_rush',
    },
    {
      cartridge: 'ECS · Iron Timber Mech Arena',
      fence: 'pure_beef',
      expectedTemplateId: 'sumo_knockout',
    },
  ];
  for (const { cartridge, fence, expectedTemplateId } of supportedStudioSelections) {
    const room: IsolatedStudioRoomState = {
      ...state.studios.game,
      gameRuleFence: fence,
      selectedCartridgeOrClub: cartridge,
      passSnapAssist: fence === 'hbhl_sim' ? 20 : 0, // hbhl_sim fence must still hard-lock assist to 0%
    };
    const receipt = makeReceiptForRoom(room);
    assert.equal(receipt.report.passed, true);
    assert.equal(receipt.report.physicsParityLocked, true);
    assert.equal(receipt.report.auditedTemplateId, expectedTemplateId);
    assert.ok(receipt.report.summary.includes(expectedTemplateId));
    assert.equal(
      canApproveGameStage6({ ...room, gameAuditReceipt: receipt }),
      true
    );
  }
});

test('SQLite receipt hydration preserves auditedTemplateId, keeps legacy receipts without it valid, and drops malformed auditedTemplateId', async (t) => {
  const originalFetch = globalThis.fetch;
  const storedRooms = new Map<string, Record<string, unknown>>();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input);
    const method = init?.method ?? 'GET';

    if (method === 'PUT' && url.startsWith('/api/hub/rooms/')) {
      const studioId = decodeURIComponent(url.split('/').pop() ?? '');
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >;
      storedRooms.set(studioId, {
        studioId,
        ...parsed,
        roomExtraJson: JSON.stringify(parsed.roomExtra ?? {}),
        updatedAt: '2026-12-09T12:00:00.000Z',
      });
      return new Response(
        JSON.stringify({ ok: true, status: MOCK_SQLITE_STATUS }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (method === 'GET' && url === '/api/hub/state') {
      return new Response(
        JSON.stringify({
          status: MOCK_SQLITE_STATUS,
          rooms: Array.from(storedRooms.values()),
          entities: [],
          memories: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  t.after(() => {
    setSqliteReadOnlyMode(false);
    globalThis.fetch = originalFetch;
  });

  // 1. New receipt with auditedTemplateId round-trips intact
  const baseState = createInitialNorthBarnMultiStudioState();
  const ecsRoom: IsolatedStudioRoomState = {
    ...baseState.studios.game,
    gameRuleFence: 'pure_beef',
    selectedCartridgeOrClub: 'ECS · Starfighter Canyon Run',
    ageTier: 'U14',
    iceFriction: 0.985,
    passSnapAssist: 0,
  };
  ecsRoom.gameAuditReceipt = makeReceiptForRoom(ecsRoom);
  assert.equal(
    ecsRoom.gameAuditReceipt.report.auditedTemplateId,
    'orbital_core_rush'
  );

  const saveRes = await saveStudioRoomBlueprintToSqlite(ecsRoom);
  assert.equal(saveRes.ok, true);

  const hydratedNew = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(hydratedNew.ok, true);
  assert.equal(
    hydratedNew.hydratedState.studios.game.gameAuditReceipt?.report
      .auditedTemplateId,
    'orbital_core_rush'
  );
  assert.equal(
    evaluateGameAuditReceipt(hydratedNew.hydratedState.studios.game).isFreshPass,
    true
  );

  // 2. Legacy SQLite receipt stored WITHOUT auditedTemplateId still hydrates cleanly and remains valid
  const legacyRoomParams = {
    selectedCartridgeOrClub: 'BSM · Barnstormers U14',
    gameRuleFence: 'hbhl_sim' as const,
    ageTier: 'U14' as const,
    iceFriction: 0.985,
    passSnapAssist: 0,
    armedMagicTrickIds: [] as string[],
  };
  const legacyFingerprint = computeGameAuditFingerprint(legacyRoomParams);
  storedRooms.set('game', {
    studioId: 'game',
    projectTitle: 'Legacy Audited HBHL Project',
    kindTag: 'HBHL',
    activeStage: 6,
    highestApprovedStage: 6,
    directorMode: 'co_direct',
    storyOrConceptText: 'Legacy receipt without auditedTemplateId',
    lockedStyleId: 'game_timber_barn_pbr',
    gameRuleFence: 'hbhl_sim',
    appHeadline: '',
    appPrimaryCta: '',
    roomExtraJson: JSON.stringify({
      selectedCartridgeOrClub: legacyRoomParams.selectedCartridgeOrClub,
      ageTier: legacyRoomParams.ageTier,
      iceFriction: legacyRoomParams.iceFriction,
      passSnapAssist: legacyRoomParams.passSnapAssist,
      armedMagicTrickIds: legacyRoomParams.armedMagicTrickIds,
      gameAuditReceipt: {
        fingerprint: legacyFingerprint,
        auditedAtIso: '2026-11-01T00:00:00.000Z',
        report: {
          passed: true,
          deterministicVerified: true,
          fairPlayScore: 100,
          skillScore: 76,
          ticksSimulated: 90,
          effectiveGlideFriction: 0.18,
          reactionDelayMs: 205,
          physicsParityLocked: true,
          violations: [],
          summary:
            'PASS (100/100 Fair-Play · 90 ticks): BSM · Barnstormers U14 (U14, hbhl_sim) passed deterministic rigid-body audit.',
        },
      },
    }),
    updatedAt: '2026-11-01T00:00:00.000Z',
  });

  const hydratedLegacy = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(hydratedLegacy.ok, true);
  const legacyGame = hydratedLegacy.hydratedState.studios.game;
  assert.ok(legacyGame.gameAuditReceipt);
  assert.equal(legacyGame.gameAuditReceipt.report.passed, true);
  assert.equal(legacyGame.gameAuditReceipt.report.auditedTemplateId, undefined);
  assert.equal(evaluateGameAuditReceipt(legacyGame).status, 'pass');
  assert.equal(evaluateGameAuditReceipt(legacyGame).isFreshPass, true);
  assert.equal(legacyGame.highestApprovedStage, 6);

  // 3. Receipt with malformed (blank) auditedTemplateId is dropped and revokes Stage 6 sign-off
  storedRooms.set('game', {
    studioId: 'game',
    projectTitle: 'Malformed Template ID Project',
    kindTag: 'HBHL',
    activeStage: 6,
    highestApprovedStage: 6,
    directorMode: 'co_direct',
    storyOrConceptText: 'Malformed auditedTemplateId',
    lockedStyleId: 'game_timber_barn_pbr',
    gameRuleFence: 'hbhl_sim',
    appHeadline: '',
    appPrimaryCta: '',
    roomExtraJson: JSON.stringify({
      selectedCartridgeOrClub: legacyRoomParams.selectedCartridgeOrClub,
      ageTier: legacyRoomParams.ageTier,
      iceFriction: legacyRoomParams.iceFriction,
      passSnapAssist: legacyRoomParams.passSnapAssist,
      armedMagicTrickIds: legacyRoomParams.armedMagicTrickIds,
      gameAuditReceipt: {
        fingerprint: legacyFingerprint,
        auditedAtIso: '2026-11-01T00:00:00.000Z',
        report: {
          passed: true,
          deterministicVerified: true,
          fairPlayScore: 100,
          skillScore: 76,
          ticksSimulated: 90,
          effectiveGlideFriction: 0.18,
          reactionDelayMs: 205,
          physicsParityLocked: true,
          auditedTemplateId: '   ',
          violations: [],
          summary: 'Malformed auditedTemplateId',
        },
      },
    }),
    updatedAt: '2026-11-01T00:00:00.000Z',
  });

  const hydratedMalformed = await loadAllPersistedStudioStateFromSqlite(
    createInitialNorthBarnMultiStudioState()
  );
  assert.equal(hydratedMalformed.ok, true);
  assert.equal(
    hydratedMalformed.hydratedState.studios.game.gameAuditReceipt,
    null
  );
  assert.equal(
    hydratedMalformed.hydratedState.studios.game.highestApprovedStage,
    5
  );
});
