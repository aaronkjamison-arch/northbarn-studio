import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Download,
  Lock,
  RefreshCw,
  X,
} from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { ViewportOverlayFrame } from '../a11y/ResponsiveLayout';
import { StatusRegion } from '../ui/StatusRegion';
import {
  deriveSqlitePersistenceStatus,
  type ClientSqliteHubStatus,
  type SqlitePersistenceActionResult,
  type SqlitePersistenceStatusModel,
  type SqliteStrictTableName,
} from '../../hub/studioSqlitePersistence';
import type { IsolatedStudioId } from '../../hub/northBarnStudioStore';

const STUDIO_LABELS: Record<IsolatedStudioId, string> = {
  film: 'Music & Video',
  game: 'Game Studio',
  app: 'App & Web',
};

export interface SqliteWalLogEntry {
  id: string;
  timestamp: string;
  label: string;
  status: 'ok' | 'warn' | 'error';
}

export interface SqliteSyncInspectorDrawerProps {
  open: boolean;
  docked?: boolean;
  onClose: () => void;
  sqliteStatus: ClientSqliteHubStatus | null;
  sqliteSaveError: string | null;
  sqliteErrorKind?: 'boot_load' | 'save' | null;
  unsavedRoomStudios?: IsolatedStudioId[];
  unsavedEntityCount?: number;
  failedTable?: SqliteStrictTableName | null;
  persistenceStatus?: SqlitePersistenceStatusModel;
  readOnlyMode: boolean;
  onToggleReadOnlyMode: () => void;
  onRefreshStatus: () => Promise<SqlitePersistenceActionResult | void>;
  onRetryPersistence?: () => Promise<SqlitePersistenceActionResult | void>;
  onDismissSaveError: () => void;
  onExportSnapshot: () => void;
  walLog: SqliteWalLogEntry[];
  verifiedProofCount: number;
}

function SqliteSyncInspectorDrawerImpl({
  open,
  docked = false,
  onClose,
  sqliteStatus,
  sqliteSaveError,
  sqliteErrorKind = null,
  unsavedRoomStudios = [],
  unsavedEntityCount = 0,
  failedTable = null,
  persistenceStatus,
  readOnlyMode,
  onToggleReadOnlyMode,
  onRefreshStatus,
  onRetryPersistence,
  onDismissSaveError,
  onExportSnapshot,
  walLog,
  verifiedProofCount,
}: SqliteSyncInspectorDrawerProps) {
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: 'ok' | 'error';
  } | null>(null);

  useDialogA11y({ open: open && !docked, onClose, containerRef: drawerRef });

  if (!open) return null;

  const resolvedStatus =
    persistenceStatus ??
    deriveSqlitePersistenceStatus({
      sqliteStatus,
      sqliteSaveError,
      sqliteErrorKind,
      unsavedRoomStudios,
      unsavedEntityCount,
      failedTable,
      readOnlyMode,
    });
  const isBootLoadError = resolvedStatus.isBootLoadError;
  const hasUnsavedRooms = unsavedRoomStudios.length > 0;

  const showTransientFeedback = (message: string, tone: 'ok' | 'error') => {
    setFeedback({ message, tone });
    if (tone === 'ok') {
      window.setTimeout(() => {
        setFeedback((prev) =>
          prev?.message === message && prev.tone === 'ok' ? null : prev
        );
      }, 2400);
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await onRefreshStatus();
      if (res && !res.ok) {
        showTransientFeedback(
          res.message || 'WAL status check failed',
          'error'
        );
      } else {
        showTransientFeedback(res?.message || 'WAL status refreshed', 'ok');
      }
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : 'WAL status check failed';
      showTransientFeedback(detail, 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleRetryAction = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = onRetryPersistence
        ? await onRetryPersistence()
        : await onRefreshStatus();
      if (res && !res.ok) {
        showTransientFeedback(
          res.message ||
            (isBootLoadError ? 'Retry load failed' : 'Retry save failed'),
          'error'
        );
      } else {
        showTransientFeedback(
          res?.message ||
            (isBootLoadError ? 'SQLite state reloaded' : 'Retry save succeeded'),
          'ok'
        );
      }
    } catch (err) {
      const detail =
        err instanceof Error
          ? err.message
          : isBootLoadError
            ? 'Retry load failed'
            : 'Retry save failed';
      showTransientFeedback(detail, 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleExport = () => {
    onExportSnapshot();
    showTransientFeedback('Snapshot JSON exported', 'ok');
  };

  const dbPath =
    sqliteStatus?.dbPath ??
    sqliteStatus?.runpodTargetDbPath ??
    '/workspace/data/northbarn-hub.db';

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Subtle Backdrop Blur Overlay */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
      />

      {/* Right-side Slide-Over Panel (~440px wide) */}
      <ViewportOverlayFrame
        {...(docked
          ? { as: 'aside' as const, 'aria-labelledby': 'sqlite-inspector-title' }
          : { as: 'div' as const })}
        className="relative z-10 w-full sm:w-[440px] h-full max-h-full bg-[var(--color-surface-low)] text-[var(--color-ink-primary)] border-l border-[var(--border-hairline)] overflow-y-auto"
      >
        <div
          ref={drawerRef}
          role={docked ? undefined : 'dialog'}
          aria-modal={docked ? undefined : 'true'}
          aria-labelledby={docked ? undefined : 'sqlite-inspector-title'}
          tabIndex={docked ? undefined : -1}
          className="flex flex-col justify-between min-h-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
        >
        <div className="p-6 space-y-6">
          {/* Drawer Header */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <h2
                id="sqlite-inspector-title"
                className="font-display text-lg font-semibold tracking-tight text-[var(--color-ink-primary)]"
              >
                SQLite Sync Inspector
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium ${resolvedStatus.pillClass}`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${resolvedStatus.dotClass}`}
                />
                {resolvedStatus.shortLabel}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close SQLite Sync Inspector"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:bg-[var(--color-surface-container)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Honest Save Failed / Boot Load Failed / Unsaved Draft Banner inside Inspector */}
          <StatusRegion variant="alert" collapseWhenEmpty>
            {sqliteSaveError && (
              <div className="rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--color-status-danger)] p-4 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="w-4 h-4 text-[var(--color-status-danger)] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-semibold text-[var(--color-ink-primary)]">
                      {isBootLoadError
                        ? 'SQLite Boot Load Failed — Studio State Not Hydrated'
                        : 'SQLite Save Failed — Write Interrupted'}
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)] break-words">
                      {sqliteSaveError}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => void handleRetryAction()}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] text-xs font-semibold hover:brightness-105 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] disabled:opacity-60"
                  >
                    {isBootLoadError ? 'Retry Load' : 'Retry Save'}
                  </button>
                  <button
                    type="button"
                    onClick={onDismissSaveError}
                    className="min-h-[44px] px-3 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </StatusRegion>

          <StatusRegion variant="status" collapseWhenEmpty>
            {hasUnsavedRooms && (
              <div className="rounded-xl bg-[var(--color-surface-lowest)] border border-[#F59E0B]/40 p-4 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className="w-4 h-4 text-[var(--color-accent-container)] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs font-semibold text-[var(--color-ink-primary)]">
                      Unsaved Room Draft{unsavedRoomStudios.length > 1 ? 's' : ''}
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Local edits pending SQLite persistence:{' '}
                      {unsavedRoomStudios.map((id) => STUDIO_LABELS[id]).join(', ')}.
                    </p>
                  </div>
                </div>
                {!sqliteSaveError && (
                  <button
                    type="button"
                    disabled={refreshing}
                    onClick={() => void handleRetryAction()}
                    className="min-h-[44px] px-3.5 rounded-lg bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] text-xs font-semibold hover:brightness-105 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] disabled:opacity-60"
                  >
                    Retry Save
                  </button>
                )}
              </div>
            )}
          </StatusRegion>

          <StatusRegion variant="status" collapseWhenEmpty>
            {readOnlyMode && !sqliteSaveError && (
              <div className="rounded-xl bg-[var(--color-surface-lowest)] border border-[#F59E0B]/40 p-4 flex items-start gap-3">
                <Lock
                  className="w-4 h-4 text-[var(--color-accent-container)] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[var(--color-ink-primary)]">
                    Read-Only Recovery Mode Active
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Inspect Continuity Vault sheets and export a snapshot safely before resuming writes.
                  </p>
                </div>
              </div>
            )}
          </StatusRegion>

          {/* Database Path & Mode Chips */}
          <div className="p-4 rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-tabular text-xs text-[var(--color-ink-primary)] truncate">
                {dbPath}
              </span>
              <Database
                className="w-4 h-4 text-[var(--color-text-muted)] shrink-0"
                aria-hidden="true"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 rounded-md bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--color-text-muted)]">
                {sqliteStatus?.engine ?? 'node:sqlite'}
              </span>
              <span className="px-2.5 py-1 rounded-md bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--color-text-muted)]">
                {(sqliteStatus?.journalMode ?? 'unknown').toUpperCase()} Mode
              </span>
              <span className="px-2.5 py-1 rounded-md bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--color-text-muted)]">
                STRICT Tables
              </span>
              {sqliteStatus?.foreignKeysEnabled && (
                <span className="px-2.5 py-1 rounded-md bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--color-text-muted)]">
                  FK Enforced
                </span>
              )}
            </div>
          </div>

          {/* 3-Column Telemetry Strip */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)]">
              <p className="text-[11px] font-medium text-[var(--color-text-muted)] mb-1">
                Persisted Rows
              </p>
              <p className="font-mono-tabular text-lg font-medium text-[var(--color-ink-primary)]">
                {sqliteStatus ? sqliteStatus.counts.total : '—'}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)]">
              <p className="text-[11px] font-medium text-[var(--color-text-muted)] mb-1">
                Vault Entities
              </p>
              <p className="font-mono-tabular text-lg font-medium text-[var(--color-ink-primary)]">
                {sqliteStatus ? sqliteStatus.counts.entities : '—'}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)]">
              <p className="text-[11px] font-medium text-[var(--color-text-muted)] mb-1">
                Memories
              </p>
              <p className="font-mono-tabular text-lg font-medium text-[var(--color-status-healthy)]">
                {sqliteStatus ? sqliteStatus.counts.memories : '—'}
              </p>
            </div>
          </div>

          {/* Active Tables & Vaults List (Real STRICT Tables Only) */}
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-medium text-[var(--color-text-muted)]">
                  Active Tables &amp; Vaults
                </h3>
                <span className="text-[11px] text-[var(--color-text-muted)] tabular-nums">
                  {sqliteStatus ? sqliteStatus.strictTables.length : 0} / 3 STRICT Tables
                </span>
              </div>
              <div className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] divide-y divide-[var(--border-divider)]">
                {resolvedStatus.tables.map((table) => (
                  <div
                    key={table.tableName}
                    className="px-4 py-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-mono-tabular text-xs text-[var(--color-ink-primary)]">
                        {table.tableName}
                      </p>
                      <p className="text-[11px] text-[var(--color-text-muted)] mt-0.5 tabular-nums">
                        {table.countLabel}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium shrink-0 ${table.badgeClass}`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${table.dotClass}`}
                      />
                      {table.badgeLabel}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Separated Session-Only Controls Note for Proof Relay */}
            <div className="rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] px-4 py-3 space-y-1">
              <p className="text-[11px] font-semibold text-[var(--color-text-muted)]">
                Session-Only Controls
              </p>
              <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed tabular-nums">
                6-Stage OS Proof Relay ({verifiedProofCount} / 6 verified) is session-only and not stored in SQLite.
              </p>
            </div>
          </div>

          {/* Monospace Recent WAL Transactions Log */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-medium text-[var(--color-text-muted)]">
                Recent WAL Activity
              </h3>
              <span className="font-mono-tabular text-[11px] text-[var(--color-text-muted)]">
                live-tail
              </span>
            </div>
            <div className="rounded-xl bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] p-3.5 space-y-2.5 font-mono-tabular text-[11px]">
              {walLog.length === 0 ? (
                <p className="text-[var(--color-text-muted)]">
                  Waiting for SQLite WAL sync telemetry…
                </p>
              ) : (
                walLog.slice(0, 8).map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-start justify-between gap-3"
                  >
                    <p
                      className={
                        entry.status === 'error'
                          ? 'text-[var(--color-status-danger)] leading-relaxed'
                          : entry.status === 'warn'
                            ? 'text-[var(--color-accent-primary)] leading-relaxed'
                            : 'text-[var(--color-ink-soft)] leading-relaxed'
                      }
                    >
                      {entry.label}
                    </p>
                    <span className="text-[var(--color-text-muted)] shrink-0">
                      {entry.timestamp}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Drawer Footer Actions */}
        <div className="p-6 border-t border-[var(--border-divider)] bg-[var(--color-surface-low)] space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] text-xs font-semibold hover:brightness-105 transition-all inline-flex items-center justify-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
                aria-hidden="true"
              />
              {refreshing ? 'Syncing…' : 'Verify WAL Sync'}
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-[var(--color-ink-primary)] text-xs font-medium hover:border-[var(--border-hairline-hover)] transition-colors inline-flex items-center justify-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export Snapshot
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={onToggleReadOnlyMode}
              className="min-h-[44px] px-2 -ml-2 rounded-lg text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
            >
              {readOnlyMode
                ? 'Exit Read-Only Recovery'
                : 'Open Read-Only Recovery'}
            </button>
            <StatusRegion
              variant="status"
              collapseWhenEmpty
              className={`text-[11px] font-medium ${
                feedback?.tone === 'error'
                  ? 'text-[var(--color-status-danger)]'
                  : 'text-[var(--color-status-healthy)]'
              }`}
            >
              {feedback?.message ?? null}
            </StatusRegion>
          </div>
        </div>
        </div>
      </ViewportOverlayFrame>
    </div>
  );
}

export const SqliteSyncInspectorDrawer = React.memo(
  SqliteSyncInspectorDrawerImpl
);
SqliteSyncInspectorDrawer.displayName = 'SqliteSyncInspectorDrawer';
