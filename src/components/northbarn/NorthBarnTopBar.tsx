import React from 'react';
import { AlertCircle, Lock, Moon, Sun } from 'lucide-react';
import {
  getStageApprovalGate,
  isStudioStageUnlocked,
  STUDIO_STAGE_DEFINITIONS,
  type IsolatedStudioId,
  type IsolatedStudioRoomState,
  type SnapDockTabId,
} from '../../hub/northBarnStudioStore';
import { ResponsiveTopBar } from '../a11y/ResponsiveLayout';
import { StatusRegion } from '../ui/StatusRegion';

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
  sqliteSaveError?: string | null;
  sqliteErrorKind?: 'boot_load' | 'save' | null;
  unsavedRoomCount?: number;
  readOnlyMode?: boolean;
  sqliteInspectorOpen?: boolean;
  onOpenSqliteInspector?: () => void;
  isDarkTheme?: boolean;
  onToggleTheme?: () => void;
  onOpenAgentManual?: () => void;
  onGoogleSignIn: () => void;
  runpodOpen?: boolean;
  onOpenRunpodGpu?: () => void;
  backendDriftWarning?: string | null;
  onRecheckSync?: () => void | Promise<unknown>;
  recheckingSync?: boolean;
  stageGateAlert?: string | null;
}

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]';

function NorthBarnTopBarImpl({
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
  sqliteSaveError = null,
  sqliteErrorKind = null,
  unsavedRoomCount = 0,
  readOnlyMode = false,
  sqliteInspectorOpen = false,
  onOpenSqliteInspector,
  isDarkTheme = true,
  onToggleTheme,
  onOpenAgentManual,
  runpodOpen = false,
  onOpenRunpodGpu,
  backendDriftWarning = null,
  onRecheckSync,
  recheckingSync = false,
  stageGateAlert = null,
}: NorthBarnTopBarProps) {
  const hasUnsavedRooms = unsavedRoomCount > 0;
  const sqliteDotClass = sqliteSaveError
    ? 'bg-[var(--color-status-danger)]'
    : readOnlyMode || hasUnsavedRooms || !sqliteHydrated
      ? 'bg-[var(--color-accent-container)]'
      : 'bg-[var(--color-status-emerald)]';

  const sqliteStatusText = sqliteSaveError
    ? sqliteErrorKind === 'boot_load'
      ? 'SQLite WAL · Load Failed'
      : 'SQLite WAL · Save Failed'
    : readOnlyMode
      ? 'SQLite WAL · Read-Only'
      : hasUnsavedRooms
        ? `SQLite WAL · ${unsavedRoomCount} Unsaved`
        : sqliteHydrated
          ? `SQLite WAL · ${sqliteSavedCount} saved`
          : 'SQLite WAL · Syncing…';

  const sqliteCompactLabel = sqliteSaveError
    ? sqliteErrorKind === 'boot_load'
      ? 'Load Failed'
      : 'Save Failed'
    : readOnlyMode
      ? 'Read-Only'
      : hasUnsavedRooms
        ? 'Unsaved'
        : 'WAL';

  const isHubTopBar = activeRoute === 'hub' || !activeRoom;
  const stages = activeRoom ? STUDIO_STAGE_DEFINITIONS[activeRoom.studioId] : [];
  const maxStages = stages.length;
  const isFinalStage = activeRoom ? activeRoom.activeStage === maxStages : false;
  const approvalGate = activeRoom
    ? getStageApprovalGate(activeRoom)
    : { allowed: true, reason: null };
  const isSignOffBlocked = isFinalStage && !approvalGate.allowed;
  const activeStageGateBanner = !isHubTopBar
    ? stageGateAlert || (isSignOffBlocked ? approvalGate.reason : null)
    : null;

  return (
    <>
      {isHubTopBar ? (
        <ResponsiveTopBar
          id="studio-topbar"
          className="relative z-20 bg-[var(--color-surface-canvas)] border-b border-[var(--border-divider)] px-4 sm:px-6"
        >
        <div className="w-full max-w-7xl mx-auto flex flex-wrap xl:flex-nowrap items-center justify-between gap-2">
          {/* Left: Minimalist Brand Wordmark + Studio Nav Links */}
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigateRoute('hub')}
              className={`min-h-[44px] inline-flex items-center gap-2 text-sm font-display font-semibold tracking-tight text-[var(--color-ink-primary)] hover:opacity-90 transition-opacity whitespace-nowrap ${FOCUS_RING}`}
            >
              <span
                className="w-2 h-2 rounded-full bg-[var(--color-accent-container)] shrink-0"
                aria-hidden="true"
              />
              <span>North Barn Studio</span>
            </button>

            <nav
              aria-label="Studios inside this Hub"
              className="flex flex-wrap items-center gap-0.5 min-w-0"
            >
              {(
                [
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
                    className={`min-h-[44px] px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${FOCUS_RING} ${
                      active
                        ? 'text-[var(--color-ink-primary)] bg-[var(--color-surface-low)] border border-[var(--border-hairline)]'
                        : 'text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-low)]/70'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
              <a
                href="#hub-os-proof-bar"
                className={`min-h-[44px] px-2.5 rounded-lg inline-flex items-center text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-low)]/70 transition-colors whitespace-nowrap ${FOCUS_RING}`}
              >
                Proof Relay
              </a>
              <button
                type="button"
                onClick={onOpen3DCinemaStage}
                className={`min-h-[44px] px-2.5 rounded-lg text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-low)]/70 transition-colors whitespace-nowrap ${FOCUS_RING}`}
              >
                3D Stage
              </button>
              <button
                type="button"
                onClick={onOpen3DSculptor}
                className={`min-h-[44px] px-2.5 rounded-lg text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-low)]/70 transition-colors whitespace-nowrap ${FOCUS_RING}`}
              >
                3D Sculpt
              </button>
            </nav>
          </div>

          {/* Right: Subtle Status Triggers & Theme Toggle */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            {onOpenSqliteInspector ? (
              <button
                type="button"
                aria-expanded={sqliteInspectorOpen}
                onClick={onOpenSqliteInspector}
                title="Inspect Built-in Node 22 SQLite (WAL + STRICT tables)"
                className={`min-h-[44px] inline-flex items-center gap-2 px-3 rounded-full bg-[var(--color-surface-low)] border text-xs font-medium tabular-nums transition-colors ${FOCUS_RING} ${
                  sqliteSaveError
                    ? 'border-[var(--color-status-danger)] text-[var(--color-status-danger)]'
                    : hasUnsavedRooms
                      ? 'border-[var(--color-accent-container)]/60 text-[var(--color-accent-primary)]'
                      : sqliteInspectorOpen
                        ? 'border-[var(--border-hairline-hover)] text-[var(--color-ink-primary)]'
                        : 'border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)]'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${sqliteDotClass}`} />
                <span>{sqliteStatusText}</span>
              </button>
            ) : (
              <span
                title="Built-in Node 22 SQLite (WAL + STRICT tables)"
                className="min-h-[44px] inline-flex items-center gap-2 px-3 rounded-full bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--color-text-muted)] tabular-nums"
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${sqliteDotClass}`} />
                <span>{sqliteStatusText}</span>
              </span>
            )}

            {onOpenRunpodGpu && (
              <button
                type="button"
                aria-expanded={runpodOpen}
                onClick={onOpenRunpodGpu}
                className={`min-h-[44px] inline-flex items-center gap-2 px-3 rounded-full border text-xs font-medium transition-colors ${FOCUS_RING} ${
                  runpodOpen
                    ? 'bg-[var(--color-surface-high)] border-[var(--border-hairline-hover)] text-[var(--color-ink-primary)]'
                    : 'bg-[var(--color-surface-low)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)]'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] shrink-0" />
                <span>RunPod GPU</span>
              </button>
            )}

            {onOpenAgentManual && (
              <button
                type="button"
                onClick={onOpenAgentManual}
                className={`min-h-[44px] inline-flex items-center px-3 rounded-full bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] transition-colors ${FOCUS_RING}`}
              >
                AGENTS.md
              </button>
            )}

            <button
              type="button"
              aria-expanded={hubJarvisOpen}
              onClick={onToggleHubJarvis}
              className={`min-h-[44px] inline-flex items-center gap-2 px-3.5 rounded-full border text-xs font-medium transition-colors ${FOCUS_RING} ${
                hubJarvisOpen
                  ? 'bg-[var(--color-accent-container)] border-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] font-semibold'
                  : 'bg-[var(--color-surface-low)] border-[var(--border-hairline)] text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  hubJarvisOpen ? 'bg-[var(--color-accent-amber-on-fill)]' : 'bg-[var(--color-accent-container)]'
                }`}
              />
              <span>Jarvis Chat</span>
            </button>

            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={
                  isDarkTheme
                    ? 'Switch to Sunlight Paper light theme'
                    : 'Switch to Obsidian Studio dark theme'
                }
                title={
                  isDarkTheme
                    ? 'Switch to Sunlight Paper (#F4F5F7)'
                    : 'Switch to Obsidian Studio Dark (#131315)'
                }
                className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] transition-colors ${FOCUS_RING}`}
              >
                {isDarkTheme ? (
                  <Sun className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
        </div>
      </ResponsiveTopBar>
      ) : (
        <ResponsiveTopBar
          id="studio-topbar"
          className="relative z-20 bg-[var(--color-surface-canvas)] border-b border-[var(--border-divider)] px-3 sm:px-5 gap-x-2 gap-y-2"
        >
      {/* Left: Back to Hub + Active Project Title + Stage Indicator */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={() => onNavigateRoute('hub')}
          title="Return to Unified Studio Hub"
          className={`min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[var(--color-ink-primary)] text-xs font-display font-semibold hover:border-[var(--border-hairline-hover)] transition-colors inline-flex items-center gap-2 ${FOCUS_RING}`}
        >
          <span
            className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] shrink-0"
            aria-hidden="true"
          />
          <span>Studio Hub</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigateRoute('hub')}
          className={`min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] text-[var(--color-ink-primary)] text-xs font-medium hover:border-[var(--border-hairline-hover)] transition-colors max-w-[180px] 2xl:max-w-[230px] truncate ${FOCUS_RING}`}
          title={`Switch Studio or Project in Hub (${activeRoom.projectTitle})`}
        >
          {activeRoom.projectTitle}
        </button>
        <span className="min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[var(--color-accent-primary)] text-xs font-medium inline-flex items-center gap-1.5 tabular-nums">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)]" />
          Stage {activeRoom.activeStage}/{maxStages}
        </span>
      </div>

      {/* Center: Sequential Stage Gates */}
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
              className={`min-h-[44px] px-2.5 rounded-lg text-xs font-medium border transition-colors tabular-nums inline-flex items-center gap-1.5 ${FOCUS_RING} ${
                isCurrent
                  ? 'bg-[var(--color-surface-high)] border-[var(--color-accent-container)]/70 text-[var(--color-ink-primary)]'
                  : isApproved
                    ? 'bg-[var(--color-surface-low)] border-[var(--border-hairline)] text-[var(--color-status-healthy)] hover:border-[var(--border-hairline-hover)]'
                    : unlocked
                      ? 'bg-[var(--color-surface-lowest)] border-[var(--border-hairline)] text-[var(--color-ink-soft)] hover:border-[var(--border-hairline-hover)]'
                      : 'bg-[var(--color-surface-lowest)] border-dashed border-[var(--border-hairline)] text-[var(--color-text-muted)] opacity-60 cursor-not-allowed'
              }`}
            >
              {isApproved && !isCurrent && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-status-emerald)] shrink-0" />
              )}
              {isCurrent && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent-container)] shrink-0" />
              )}
              <span>{st.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Guide toggle, Side Snap Dock, SQLite Inspector, Theme Toggle & Approve CTA */}
      <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
        <button
          type="button"
          aria-pressed={activeRoom.guideVisible}
          aria-label="Stage Guide"
          onClick={onToggleGuide}
          className={`min-h-[44px] px-2.5 rounded-lg text-xs font-medium border transition-colors ${FOCUS_RING} ${
            activeRoom.guideVisible
              ? 'bg-[var(--color-surface-high)] border-[var(--border-hairline-hover)] text-[var(--color-ink-primary)]'
              : 'bg-[var(--color-surface-low)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
          }`}
        >
          {activeRoom.guideVisible ? 'Stage Guide ✓' : 'Stage Guide'}
        </button>

        <div
          role="group"
          aria-label="Jarvis Chat and Studio Side Snap Dock"
          className="flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] max-w-full"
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
                className={`min-h-[44px] px-2.5 rounded-md text-xs font-medium transition-colors ${FOCUS_RING} ${
                  expanded
                    ? 'bg-[var(--color-surface-high)] text-[var(--color-ink-primary)] border border-[var(--border-hairline-hover)]'
                    : 'text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-low)]'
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
          className={`min-h-[44px] px-2.5 rounded-lg bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] text-xs font-medium transition-colors inline-flex whitespace-nowrap items-center ${FOCUS_RING}`}
        >
          History
        </button>

        {onOpenSqliteInspector && (
          <button
            type="button"
            aria-expanded={sqliteInspectorOpen}
            onClick={onOpenSqliteInspector}
            aria-label={`${sqliteCompactLabel} — ${sqliteStatusText} (Open SQLite Sync Inspector)`}
            title={sqliteStatusText}
            className={`min-h-[44px] min-w-[44px] px-2.5 rounded-lg bg-[var(--color-surface-low)] border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${FOCUS_RING} ${
              sqliteSaveError
                ? 'border-[var(--color-status-danger)] text-[var(--color-status-danger)]'
                : hasUnsavedRooms
                  ? 'border-[var(--color-accent-container)]/60 text-[var(--color-accent-primary)]'
                  : 'border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)]'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${sqliteDotClass}`} />
            <span
              className={
                sqliteSaveError || hasUnsavedRooms || readOnlyMode
                  ? 'inline'
                  : 'hidden xl:inline'
              }
            >
              {sqliteCompactLabel}
            </span>
          </button>
        )}

        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={
              isDarkTheme
                ? 'Switch to Sunlight Paper light theme'
                : 'Switch to Obsidian Studio dark theme'
            }
            className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] transition-colors ${FOCUS_RING}`}
          >
            {isDarkTheme ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        )}

        <button
          type="button"
          aria-disabled={isSignOffBlocked ? 'true' : undefined}
          title={
            isSignOffBlocked && approvalGate.reason
              ? approvalGate.reason
              : undefined
          }
          onClick={onApproveCurrentStage}
          className={`min-h-[44px] px-3.5 rounded-lg text-xs font-bold transition-all tabular-nums inline-flex items-center gap-1.5 ${FOCUS_RING} ${
            isSignOffBlocked
              ? 'cursor-not-allowed bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-[var(--color-text-muted)] opacity-80'
              : 'bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] hover:brightness-105'
          }`}
        >
          {isSignOffBlocked && (
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>
            {isFinalStage
              ? isSignOffBlocked
                ? `Sign Off Stage ${maxStages} (Blocked)`
                : `Sign Off Stage ${maxStages} ✓`
              : `Approve Stage ${activeRoom.activeStage} →`}
          </span>
        </button>
      </div>
    </ResponsiveTopBar>
      )}
      <StatusRegion
        variant="alert"
        collapseWhenEmpty
        data-testid="stage-gate-alert-region"
        className={
          activeStageGateBanner
            ? 'relative z-20 w-full shrink-0 bg-[var(--color-status-danger-bg)] border-b border-[var(--color-status-danger)]/40 px-4 sm:px-6 py-2'
            : 'w-full shrink-0'
        }
      >
        {activeStageGateBanner && (
          <div className="w-full max-w-7xl mx-auto flex items-center gap-2.5 text-xs font-medium text-[var(--color-status-danger-ink)]">
            <AlertCircle
              className="w-4 h-4 shrink-0 text-[var(--color-status-danger)]"
              aria-hidden="true"
            />
            <p className="break-words">{activeStageGateBanner}</p>
          </div>
        )}
      </StatusRegion>
      <StatusRegion
        variant="alert"
        collapseWhenEmpty
        className={
          backendDriftWarning
            ? 'relative z-20 w-full shrink-0 bg-[var(--color-status-danger-bg)] border-b border-[var(--color-status-danger)]/50 px-4 sm:px-6 py-2'
            : 'w-full shrink-0'
        }
      >
        {backendDriftWarning && (
          <div className="w-full max-w-7xl mx-auto min-h-[44px] flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[var(--color-status-danger-ink)]">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-2 h-2 rounded-full bg-[var(--color-status-danger)] shrink-0"
                aria-hidden="true"
              />
              <span className="break-words">{backendDriftWarning}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                void onRecheckSync?.();
              }}
              disabled={recheckingSync}
              className="min-h-[44px] px-3.5 rounded-lg border border-[var(--color-status-danger)]/60 bg-[var(--color-surface-low)] text-[var(--color-status-danger-ink)] hover:border-[var(--color-status-danger)] disabled:opacity-60 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 studio-focus-ring"
            >
              {recheckingSync ? 'Rechecking…' : 'Recheck Sync'}
            </button>
          </div>
        )}
      </StatusRegion>
    </>
  );
}

export const NorthBarnTopBar = React.memo(NorthBarnTopBarImpl);
NorthBarnTopBar.displayName = 'NorthBarnTopBar';
