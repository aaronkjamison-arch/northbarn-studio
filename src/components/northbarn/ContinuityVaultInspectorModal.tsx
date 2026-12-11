import React, { useRef } from 'react';
import type {
  IsolatedStudioId,
  VaultEntitySheet,
} from '../../hub/northBarnStudioStore';
import {
  describeVaultEntityPersistence,
  type SqlitePersistenceStatusModel,
  type VaultEntityPersistenceState,
} from '../../hub/studioSqlitePersistence';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { ViewportOverlayFrame } from '../a11y/ResponsiveLayout';
import { VaultImage } from './VaultImage';

export interface ContinuityVaultInspectorModalProps {
  entity: VaultEntitySheet | null;
  persistenceState?: VaultEntityPersistenceState;
  persistenceStatus?: SqlitePersistenceStatusModel | null;
  onClose: () => void;
  onTogglePin: (studioId: IsolatedStudioId, entityId: string) => void;
  onOpenInStudio: (studioId: IsolatedStudioId) => void;
}

const STUDIO_LABELS: Record<IsolatedStudioId, string> = {
  film: 'Music & Video Studio',
  game: 'Game Studio',
  app: 'App & Web Studio',
};

const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]';

function ContinuityVaultInspectorModalImpl({
  entity,
  persistenceState = 'stock_default',
  persistenceStatus = null,
  onClose,
  onTogglePin,
  onOpenInStudio,
}: ContinuityVaultInspectorModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({
    open: entity !== null,
    onClose,
    containerRef: dialogRef,
  });

  if (!entity) return null;

  const studioLabel = STUDIO_LABELS[entity.studioId];
  const isLocked = entity.pinnedToWorldBible;
  const persistenceDescriptor = describeVaultEntityPersistence(
    persistenceState,
    persistenceStatus
  );
  const persistenceTextClass =
    persistenceDescriptor.tone === 'danger'
      ? 'text-[var(--color-status-danger)]'
      : persistenceDescriptor.tone === 'warn'
        ? 'text-[var(--color-accent-amber-ink)]'
        : 'text-[var(--color-status-healthy)]';

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="continuity-vault-inspector-title"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <ViewportOverlayFrame
        as="div"
        className="w-full max-w-5xl rounded-2xl bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] text-[var(--color-ink-primary)] shadow-2xl overflow-hidden"
      >
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 bg-[var(--color-surface-low)] border-b border-[var(--border-divider)] shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-mono text-[var(--color-text-muted)]">
                North Barn Studio / Continuity Vault
              </p>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                  isLocked
                    ? 'bg-[var(--color-status-ok-bg)] border-[var(--color-status-emerald)]/50 text-[var(--color-status-ok-ink)]'
                    : 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-text-muted)]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isLocked
                      ? 'bg-[var(--color-status-emerald)]'
                      : 'bg-[var(--color-text-muted)]'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {isLocked
                    ? 'Locked in Continuity Vault'
                    : 'Unlocked Vault Sheet'}
                </span>
              </span>
            </div>
            <h2
              id="continuity-vault-inspector-title"
              className="font-display text-base sm:text-lg font-semibold text-[var(--color-ink-primary)] truncate"
            >
              {entity.name} · {entity.angleLabel}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <button
              type="button"
              aria-pressed={isLocked}
              aria-label="Lock to World Bible"
              onClick={() => onTogglePin(entity.studioId, entity.id)}
              className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold transition-colors ${FOCUS_RING} ${
                isLocked
                  ? 'bg-[var(--color-accent-amber-bg)] border-[var(--color-accent-container)]/60 text-[var(--color-accent-amber-ink)] hover:opacity-90'
                  : 'bg-[var(--color-surface-high)] border-[var(--border-hairline)] text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)]'
              }`}
            >
              {isLocked ? 'Lock to World Bible ✓' : 'Lock to World Bible'}
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenInStudio(entity.studioId);
                onClose();
              }}
              className={`min-h-[44px] px-3.5 rounded-xl bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)] hover:brightness-105 text-xs font-bold transition-all ${FOCUS_RING}`}
            >
              Open in {studioLabel} →
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Continuity Vault Inspector"
              className={`min-h-[44px] min-w-[44px] px-3.5 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] transition-colors ${FOCUS_RING}`}
            >
              Close
            </button>
          </div>
        </div>

        {/* 12-Column Inspector Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* 8-Column Media Viewport & Continuity Notes */}
            <div className="lg:col-span-8 space-y-4">
              <div className="relative rounded-2xl overflow-hidden border border-[var(--border-hairline)] bg-[#0E0E10] aspect-[16/10]">
                <VaultImage
                  src={entity.imageUrl}
                  alt={`${entity.name} (${entity.angleLabel})`}
                  className="w-full h-full object-contain bg-[#0E0E10]"
                />
                <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
                  <span className="px-2.5 py-1 rounded-full bg-[#0E0E10]/85 border border-white/15 text-[11px] font-mono font-semibold text-[#F4F4F5] backdrop-blur-sm">
                    {entity.studioId.toUpperCase()} · {entity.kind.toUpperCase()}
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-[#0E0E10]/85 border border-white/15 text-[11px] font-mono text-[#FFC174] backdrop-blur-sm">
                    {entity.angleLabel}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <section className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-1.5">
                  <h3 className="text-[11px] font-mono uppercase tracking-wider text-[var(--color-text-muted)]">
                    Visual Specification
                  </h3>
                  <p className="text-xs text-[var(--color-ink-primary)] leading-relaxed">
                    {entity.description || 'No visual specification recorded yet.'}
                  </p>
                </section>

                <section className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-1.5">
                  <h3 className="text-[11px] font-mono uppercase tracking-wider text-[var(--color-text-muted)]">
                    Why Locked Across Stages
                  </h3>
                  <p className="text-xs text-[var(--color-ink-primary)] leading-relaxed">
                    {entity.reasonWhy ||
                      'Maintains canonical character, prop, or location continuity across stages.'}
                  </p>
                </section>
              </div>
            </div>

            {/* 4-Column Continuity Vault Metadata Card */}
            <aside
              aria-labelledby="continuity-vault-metadata-heading"
              className="lg:col-span-4 rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-4"
            >
              <div className="space-y-0.5 pb-3 border-b border-[var(--border-divider)]">
                <h3
                  id="continuity-vault-metadata-heading"
                  className="font-display text-sm font-semibold text-[var(--color-ink-primary)]"
                >
                  Continuity Vault Metadata
                </h3>
                <p
                  data-testid="vault-entity-persistence-status"
                  className={`text-[11px] font-medium ${persistenceTextClass}`}
                >
                  {persistenceDescriptor.label}
                </p>
              </div>

              <dl className="divide-y divide-[var(--border-divider)] text-xs">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-muted)]">Asset ID</dt>
                  <dd className="font-mono text-[11px] text-[var(--color-ink-primary)] truncate max-w-[180px]" title={entity.id}>
                    {entity.id}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-muted)]">STRICT Table</dt>
                  <dd className="font-mono text-[11px] text-[var(--color-accent-sky)]">
                    continuity_entities
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-muted)]">
                    Studio Partition
                  </dt>
                  <dd className="font-mono text-[11px] text-[var(--color-ink-primary)]">
                    {entity.studioId}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-muted)]">Sheet Kind</dt>
                  <dd className="font-mono text-[11px] uppercase text-[var(--color-ink-primary)]">
                    {entity.kind}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-muted)]">Angle / View</dt>
                  <dd className="font-mono text-[11px] text-[var(--color-ink-primary)]">
                    {entity.angleLabel}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[var(--color-text-muted)]">Origin</dt>
                  <dd className="font-mono text-[11px] text-[var(--color-ink-primary)] truncate max-w-[180px]" title={entity.sourceLabel || 'SQLite Vault'}>
                    {entity.sourceLabel || 'SQLite Vault'}
                  </dd>
                </div>
              </dl>

              <div className="rounded-xl bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3 space-y-1">
                <p className="text-[11px] font-semibold text-[var(--color-ink-primary)]">
                  Isolated Vault Guarantee
                </p>
                <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
                  This sheet is strictly partitioned to{' '}
                  <span className="font-mono text-[var(--color-ink-primary)]">
                    {entity.studioId}
                  </span>{' '}
                  inside{' '}
                  <span className="font-mono text-[var(--color-ink-primary)]">
                    continuity_entities
                  </span>{' '}
                  with zero cross-studio bleed into other rooms.
                </p>
              </div>
            </aside>
          </div>
        </div>
      </ViewportOverlayFrame>
    </div>
  );
}

export const ContinuityVaultInspectorModal = React.memo(
  ContinuityVaultInspectorModalImpl
);
ContinuityVaultInspectorModal.displayName = 'ContinuityVaultInspectorModal';
