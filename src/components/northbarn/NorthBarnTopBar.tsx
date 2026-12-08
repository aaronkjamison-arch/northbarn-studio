import {
  isStudioStageUnlocked,
  STUDIO_STAGE_DEFINITIONS,
  type IsolatedStudioId,
  type IsolatedStudioRoomState,
  type SnapDockTabId,
} from '../../hub/northBarnStudioStore';

export interface NorthBarnTopBarProps {
  activeRoute: 'hub' | IsolatedStudioId;
  activeRoom: IsolatedStudioRoomState | null;
  onNavigateRoute: (route: 'hub' | IsolatedStudioId) => void;
  onSelectStage: (stage: number) => void;
  onApproveCurrentStage: () => void;
  onToggleGuide: () => void;
  snapDockOpen: boolean;
  snapDockTab: SnapDockTabId;
  onToggleSnapTab: (tab: SnapDockTabId) => void;
  hubJarvisOpen: boolean;
  onToggleHubJarvis: () => void;
  onOpenHistoryModal: () => void;
  onOpen3DCinemaStage: () => void;
  onOpen3DSculptor: () => void;
  onOpen3DGameEngine: () => void;
  driveConnected: boolean;
  sqliteSavedCount?: number;
  sqliteHydrated?: boolean;
  onOpenAgentManual?: () => void;
  onGoogleSignIn: () => void;
  runpodOpen?: boolean;
  onOpenRunpodGpu?: () => void;
}

export function NorthBarnTopBar({
  activeRoute,
  activeRoom,
  onNavigateRoute,
  onSelectStage,
  onApproveCurrentStage,
  onToggleGuide,
  snapDockOpen,
  snapDockTab,
  onToggleSnapTab,
  hubJarvisOpen,
  onToggleHubJarvis,
  onOpenHistoryModal,
  onOpen3DCinemaStage,
  onOpen3DSculptor,
  sqliteSavedCount = 0,
  sqliteHydrated = true,
  onOpenAgentManual,
  runpodOpen = false,
  onOpenRunpodGpu,
}: NorthBarnTopBarProps) {
  if (activeRoute === 'hub' || !activeRoom) {
    return (
      <header
        id="studio-topbar"
        className="h-[56px] min-h-[56px] w-full bg-[#111116] border-b border-[#252530] px-3 flex items-center justify-between gap-2 overflow-x-auto"
      >
        {/* Zone 1: Brand wordmark */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateRoute('hub')}
            className="h-9 px-2.5 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/50 text-[#FEF3C7] text-xs font-extrabold tracking-wide whitespace-nowrap shrink-0"
          >
            NB · North Barn Studio
          </button>
          <span className="text-xs text-[#A1A1AA] whitespace-nowrap hidden 2xl:inline">
            Single Hub · Isolated Studio Brains
          </span>
        </div>

        {/* Zone 2: Studio rooms navigation */}
        <nav
          aria-label="Studios inside this Hub"
          className="flex items-center gap-1.5 shrink-0"
        >
          {(
            [
              { id: 'hub', label: 'All Studios' },
              { id: 'film', label: 'Music & Video' },
              { id: 'game', label: 'Game Studio' },
              { id: 'app', label: 'App & Web' },
            ] as const
          ).map((item) => {
            const active = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigateRoute(item.id)}
                className={`h-9 px-2.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#F59E0B]/16 border-[#F59E0B] text-[#FEF3C7]'
                    : 'bg-[#09090B] border-[#252530] text-[#F4F4F5] hover:border-[#38BDF8]/60 hover:bg-[#17171F]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onOpen3DCinemaStage}
            className="h-9 px-2.5 rounded-lg text-xs font-semibold bg-[#17171F] border border-[#252530] text-[#F4F4F5] hover:border-[#38BDF8]/60 transition-colors whitespace-nowrap shrink-0"
          >
            3D Stage
          </button>
          <button
            type="button"
            onClick={onOpen3DSculptor}
            className="h-9 px-2.5 rounded-lg text-xs font-semibold bg-[#17171F] border border-[#252530] text-[#F4F4F5] hover:border-[#38BDF8]/60 transition-colors whitespace-nowrap shrink-0"
          >
            3D Rig & Sculpt
          </button>
        </nav>

        {/* Zone 3: Built-in SQLite WAL Status + AI Agent Guide + RunPod GPU + Hub Jarvis */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            title="Built-in Node 22 SQLite (WAL + STRICT tables)"
            className="text-xs text-[#D1FAE5] whitespace-nowrap px-2.5 py-1.5 rounded-lg bg-[#0E221B] border border-[#34D399]/50 tabular-nums"
          >
            {sqliteHydrated
              ? `SQLite WAL · ${sqliteSavedCount} saved`
              : 'SQLite WAL · Syncing…'}
          </span>
          {onOpenAgentManual && (
            <button
              type="button"
              onClick={onOpenAgentManual}
              className="h-9 px-2.5 rounded-lg text-xs font-semibold bg-[#17171F] border border-[#38BDF8]/55 text-[#E0F2FE] hover:bg-[#1E2533] transition-colors whitespace-nowrap shrink-0"
            >
              Agent Guide
            </button>
          )}
          {onOpenRunpodGpu && (
            <button
              type="button"
              aria-expanded={runpodOpen}
              onClick={onOpenRunpodGpu}
              className={`h-9 px-2.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                runpodOpen
                  ? 'bg-[#34D399] border-[#34D399] text-[#051B11]'
                  : 'bg-[#0E221B] border-[#34D399]/55 text-[#D1FAE5] hover:bg-[#132E24]'
              }`}
            >
              RunPod GPU
            </button>
          )}
          <button
            type="button"
            aria-expanded={hubJarvisOpen}
            onClick={onToggleHubJarvis}
            className={`h-9 px-3 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap shrink-0 ${
              hubJarvisOpen
                ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                : 'bg-[#17171F] border-[#F59E0B]/60 text-[#FEF3C7] hover:bg-[#22222E]'
            }`}
          >
            Jarvis Chat
          </button>
        </div>
      </header>
    );
  }

  const stages = STUDIO_STAGE_DEFINITIONS[activeRoom.studioId];
  const maxStages = stages.length;
  const isFinalStage = activeRoom.activeStage === maxStages;

  return (
    <header
      id="studio-topbar"
      className="h-[56px] min-h-[56px] w-full bg-[#111116] border-b border-[#252530] px-2.5 flex items-center justify-between gap-1.5 overflow-x-auto"
    >
      {/* Left: Back to Hub + Active Project Title + You Are Here */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onNavigateRoute('hub')}
          title="Return to Unified Studio Hub"
          className="h-9 px-2.5 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-extrabold tracking-tight hover:bg-[#FBBF24] transition-colors whitespace-nowrap shrink-0"
        >
          Studio Hub
        </button>
        <button
          type="button"
          onClick={() => onNavigateRoute('hub')}
          className="h-9 px-2 rounded-lg bg-[#17171F] border border-[#252530] text-[#F4F4F5] text-[11px] font-semibold hover:border-[#38BDF8]/60 transition-colors max-w-[92px] 2xl:max-w-[205px] truncate shrink-0"
          title={`Switch Studio or Project in Hub (${activeRoom.projectTitle})`}
        >
          {activeRoom.projectTitle}
        </button>
        <span className="h-9 px-2 rounded-lg bg-[#17171F] border border-[#38BDF8]/35 text-[#38BDF8] text-[11px] font-bold flex items-center whitespace-nowrap shrink-0 tabular-nums">
          <span className="hidden 2xl:inline mr-1">You are here:</span>
          Stage {activeRoom.activeStage}
        </span>
      </div>

      {/* Center: Sequential Stage Gates (Future stages locked until approved) */}
      <nav
        aria-label="Sequential Studio Stages"
        className="flex items-center gap-1 overflow-x-auto shrink-0"
      >
        {stages.map((st) => {
          const unlocked = isStudioStageUnlocked(activeRoom, st.stage);
          const isCurrent = activeRoom.activeStage === st.stage;
          const isApproved = st.stage <= activeRoom.highestApprovedStage;
          return (
            <button
              key={st.stage}
              type="button"
              aria-current={isCurrent ? 'step' : undefined}
              aria-disabled={!unlocked}
              onClick={() => {
                if (unlocked) onSelectStage(st.stage);
              }}
              title={
                unlocked
                  ? st.fullTitle
                  : `Finish and approve Stage ${st.stage - 1} first to unlock ${st.shortLabel}`
              }
              className={`h-9 px-1.5 2xl:px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                isCurrent
                  ? 'bg-[#F59E0B]/18 border-[#F59E0B] text-[#FEF3C7]'
                  : isApproved
                    ? 'bg-[#0E221B] border-[#34D399]/55 text-[#D1FAE5] hover:border-[#34D399]'
                    : unlocked
                      ? 'bg-[#09090B] border-[#252530] text-[#F4F4F5] hover:border-[#38BDF8]/60'
                      : 'bg-[#09090B] border-dashed border-[#252530] text-[#A1A1AA]/55 cursor-not-allowed'
              }`}
            >
              {st.shortLabel}
            </button>
          );
        })}
      </nav>

      {/* Right: Guide toggle, Side Snap Dock (Jarvis / Vault / Research / Tools), History & Primary Approve CTA */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          aria-pressed={activeRoom.guideVisible}
          onClick={onToggleGuide}
          className={`h-9 px-2 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 ${
            activeRoom.guideVisible
              ? 'bg-[#38BDF8]/15 border-[#38BDF8]/60 text-[#E0F2FE]'
              : 'bg-[#17171F] border-[#252530] text-[#A1A1AA] hover:text-[#F4F4F5]'
          }`}
        >
          Guide {activeRoom.guideVisible ? 'ON' : 'OFF'}
        </button>

        <div
          role="group"
          aria-label="Jarvis Chat and Studio Side Snap Dock"
          className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#09090B] border border-[#252530] shrink-0"
        >
          {(
            [
              { id: 'jarvis', label: 'Jarvis' },
              { id: 'references', label: 'Vault' },
              { id: 'research', label: 'Research' },
              { id: 'tools', label: 'Tools' },
            ] as const
          ).map((tab) => {
            const expanded = snapDockOpen && snapDockTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-expanded={expanded}
                onClick={() => onToggleSnapTab(tab.id)}
                className={`h-8 px-2 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  expanded
                    ? tab.id === 'jarvis'
                      ? 'bg-[#F59E0B]/25 text-[#FEF3C7] border border-[#F59E0B]'
                      : 'bg-[#38BDF8]/20 text-[#E0F2FE] border border-[#38BDF8]'
                    : tab.id === 'jarvis'
                      ? 'text-[#FEF3C7] hover:bg-[#17171F]'
                      : 'text-[#A1A1AA] hover:text-[#F4F4F5] hover:bg-[#17171F]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenHistoryModal}
          className="h-9 px-2 rounded-lg bg-[#17171F] border border-[#252530] text-[#A1A1AA] hover:text-[#F4F4F5] hover:border-[#38BDF8]/60 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 hidden 2xl:inline-flex items-center"
        >
          History
        </button>

        <button
          type="button"
          onClick={onApproveCurrentStage}
          className="h-9 px-3 rounded-lg bg-[#38BDF8] text-[#06131F] hover:bg-[#7DD3FC] text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 tabular-nums"
        >
          {isFinalStage
            ? `Sign Off Stage ${maxStages} ✓`
            : `Approve Stage ${activeRoom.activeStage} →`}
        </button>
      </div>
    </header>
  );
}
