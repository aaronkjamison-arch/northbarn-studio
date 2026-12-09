import {
  isStudioStageUnlocked,
  STUDIO_STAGE_DEFINITIONS,
  type IsolatedStudioId,
  type IsolatedStudioRoomState,
  type SnapDockTabId,
} from '../../hub/northBarnStudioStore';
import { ResponsiveTopBar } from '../a11y/ResponsiveLayout';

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
      <ResponsiveTopBar
        id="studio-topbar"
        className="bg-[#111116] border-b border-[#252530] px-3"
      >
        {/* Zone 1: Brand wordmark */}
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => onNavigateRoute('hub')}
            className="min-h-9 py-1.5 px-2.5 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/50 text-[#FEF3C7] text-xs font-extrabold tracking-wide break-words"
          >
            NB · North Barn Studio
          </button>
          <span className="text-xs text-[#A1A1AA] hidden 2xl:inline">
            Single Hub · Isolated Studio Brains
          </span>
        </div>

        {/* Zone 2: Studio rooms navigation */}
        <nav
          aria-label="Studios inside this Hub"
          className="flex flex-wrap items-center gap-1.5 min-w-0"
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
                className={`min-h-9 py-1.5 px-2.5 rounded-lg text-xs font-semibold border transition-colors break-words ${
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
            className="min-h-9 py-1.5 px-2.5 rounded-lg text-xs font-semibold bg-[#17171F] border border-[#252530] text-[#F4F4F5] hover:border-[#38BDF8]/60 transition-colors break-words"
          >
            3D Stage
          </button>
          <button
            type="button"
            onClick={onOpen3DSculptor}
            className="min-h-9 py-1.5 px-2.5 rounded-lg text-xs font-semibold bg-[#17171F] border border-[#252530] text-[#F4F4F5] hover:border-[#38BDF8]/60 transition-colors break-words"
          >
            3D Rig & Sculpt
          </button>
        </nav>

        {/* Zone 3: Built-in SQLite WAL Status + AI Agent Guide + RunPod GPU + Hub Jarvis */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span
            title="Built-in Node 22 SQLite (WAL + STRICT tables)"
            className="text-xs text-[#D1FAE5] px-2.5 py-1.5 rounded-lg bg-[#0E221B] border border-[#34D399]/50 tabular-nums break-words"
          >
            {sqliteHydrated
              ? `SQLite WAL · ${sqliteSavedCount} saved`
              : 'SQLite WAL · Syncing…'}
          </span>
          {onOpenAgentManual && (
            <button
              type="button"
              onClick={onOpenAgentManual}
              className="min-h-9 py-1.5 px-2.5 rounded-lg text-xs font-semibold bg-[#17171F] border border-[#38BDF8]/55 text-[#E0F2FE] hover:bg-[#1E2533] transition-colors break-words"
            >
              Agent Guide
            </button>
          )}
          {onOpenRunpodGpu && (
            <button
              type="button"
              aria-expanded={runpodOpen}
              onClick={onOpenRunpodGpu}
              className={`min-h-9 py-1.5 px-2.5 rounded-lg text-xs font-semibold border transition-colors break-words ${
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
            className={`min-h-9 py-1.5 px-3 rounded-lg text-xs font-bold border transition-colors break-words ${
              hubJarvisOpen
                ? 'bg-[#F59E0B] border-[#F59E0B] text-[#09090B]'
                : 'bg-[#17171F] border-[#F59E0B]/60 text-[#FEF3C7] hover:bg-[#22222E]'
            }`}
          >
            Jarvis Chat
          </button>
        </div>
      </ResponsiveTopBar>
    );
  }

  const stages = STUDIO_STAGE_DEFINITIONS[activeRoom.studioId];
  const maxStages = stages.length;
  const isFinalStage = activeRoom.activeStage === maxStages;

  return (
    <ResponsiveTopBar
      id="studio-topbar"
      className="bg-[#111116] border-b border-[#252530] px-2.5 gap-x-1.5 gap-y-2"
    >
      {/* Left: Back to Hub + Active Project Title + You Are Here */}
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={() => onNavigateRoute('hub')}
          title="Return to Unified Studio Hub"
          className="min-h-9 py-1.5 px-2.5 rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-extrabold tracking-tight hover:bg-[#FBBF24] transition-colors break-words"
        >
          Studio Hub
        </button>
        <button
          type="button"
          onClick={() => onNavigateRoute('hub')}
          className="min-h-9 py-1.5 px-2 rounded-lg bg-[#17171F] border border-[#252530] text-[#F4F4F5] text-[11px] font-semibold hover:border-[#38BDF8]/60 transition-colors max-w-[160px] 2xl:max-w-[205px] truncate"
          title={`Switch Studio or Project in Hub (${activeRoom.projectTitle})`}
        >
          {activeRoom.projectTitle}
        </button>
        <span className="min-h-9 py-1.5 px-2 rounded-lg bg-[#17171F] border border-[#38BDF8]/35 text-[#38BDF8] text-[11px] font-bold inline-flex items-center tabular-nums break-words">
          <span className="hidden 2xl:inline mr-1">You are here:</span>
          Stage {activeRoom.activeStage}
        </span>
      </div>

      {/* Center: Sequential Stage Gates (Future stages locked until approved) */}
      <nav
        aria-label="Sequential Studio Stages"
        className="flex flex-wrap items-center gap-1 min-w-0"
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
              className={`min-h-9 py-1.5 px-1.5 2xl:px-2.5 rounded-lg text-[11px] font-semibold border transition-colors break-words tabular-nums ${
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
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <button
          type="button"
          aria-pressed={activeRoom.guideVisible}
          onClick={onToggleGuide}
          className={`min-h-9 py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-colors break-words ${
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
          className="flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg bg-[#09090B] border border-[#252530] max-w-full"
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
                className={`min-h-9 py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors break-words ${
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
          className="min-h-9 py-1.5 px-2 rounded-lg bg-[#17171F] border border-[#252530] text-[#A1A1AA] hover:text-[#F4F4F5] hover:border-[#38BDF8]/60 text-[11px] font-semibold transition-colors break-words hidden 2xl:inline-flex items-center"
        >
          History
        </button>

        <button
          type="button"
          onClick={onApproveCurrentStage}
          className="min-h-9 py-1.5 px-3 rounded-lg bg-[#38BDF8] text-[#06131F] hover:bg-[#7DD3FC] text-xs font-extrabold transition-colors break-words tabular-nums"
        >
          {isFinalStage
            ? `Sign Off Stage ${maxStages} ✓`
            : `Approve Stage ${activeRoom.activeStage} →`}
        </button>
      </div>
    </ResponsiveTopBar>
  );
}
