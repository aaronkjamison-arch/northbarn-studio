import React, { useMemo, useRef, useState } from 'react';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { Tab, TabList, TabPanel, Tabs } from '../ui/Tabs';
import { ToggleButton } from '../ui/ToggleButton';
import { StatusRegion } from '../ui/StatusRegion';
import {
  AGENT_PLAYBOOKS,
  AGENT_ROLE_PROFILES,
  GENERATED_MANUAL_IMAGES,
  REFERENCE_CATALOG,
  WIRE_DSL_SPECS,
  type AgentRoleId,
  type ReferenceCategory,
} from '../../data/northbarnCatalog';
import type { ClientSqliteHubStatus } from '../../hub/studioSqlitePersistence';

export interface AgentManualModalProps {
  open: boolean;
  sqliteStatus: ClientSqliteHubStatus | null;
  onClose: () => void;
}

type ManualTabId = 'playbooks' | 'reference' | 'wire_dsl' | 'sqlite_arch';

function AgentManualModalImpl({
  open,
  sqliteStatus,
  onClose,
}: AgentManualModalProps) {
  const [activeTab, setActiveTab] = useState<ManualTabId>('playbooks');
  const [selectedRole, setSelectedRole] = useState<AgentRoleId>('full_stack');
  const [selectedPlaybookId, setSelectedPlaybookId] = useState<string>(
    AGENT_PLAYBOOKS[0]?.id ?? 'pod-boot'
  );
  const [refCategory, setRefCategory] = useState<ReferenceCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({ open, onClose, containerRef: dialogRef });

  const activeRole = useMemo(
    () =>
      AGENT_ROLE_PROFILES.find((r) => r.id === selectedRole) ??
      AGENT_ROLE_PROFILES[0]!,
    [selectedRole]
  );

  const activePlaybook = useMemo(
    () =>
      AGENT_PLAYBOOKS.find((p) => p.id === selectedPlaybookId) ??
      AGENT_PLAYBOOKS[0]!,
    [selectedPlaybookId]
  );

  const filteredReferences = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return REFERENCE_CATALOG.filter((item) => {
      if (refCategory !== 'all' && item.category !== refCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.parametersSchema.toLowerCase().includes(q) ||
        item.guardrailNote.toLowerCase().includes(q)
      );
    });
  }, [refCategory, searchQuery]);

  if (!open) return null;

  const handleCopyText = (id: string, content: string) => {
    void navigator.clipboard?.writeText(content);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  const compiledAgentsMdSummary = `# NorthBarn Studio (${activeRole.label}) — AGENTS.md Quick Briefing
Target Scope: ${activeRole.targetWorkspace}
Persistence: Built-in node:sqlite (WAL + STRICT tables -> ${sqliteStatus?.runpodTargetDbPath ?? '/workspace/data/northbarn-hub.db'})

Objective:
${activeRole.primaryObjective}

Primary Tools & Routes:
${activeRole.coreTools.map((t) => `- ${t}`).join('\n')}

Non-Negotiable Mechanical Invariants:
${activeRole.criticalInvariants.map((inv, idx) => `${idx + 1}. ${inv}`).join('\n')}
- SQLite Persistence Routes: GET /api/hub/state, PUT /api/hub/rooms/:studioId, PUT /api/hub/entities/:id, PUT /api/hub/memories/:id
`;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="agent-manual-modal-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-6xl max-h-[92vh] flex flex-col rounded-2xl bg-[var(--color-surface-canvas)] border border-[var(--border-hairline)] text-[var(--color-ink-primary)] overflow-hidden shadow-2xl">
        <StatusRegion
          variant="status"
          className="sr-only"
          data-testid="agent-manual-copy-status"
        >
          {copiedId ? 'Copied to clipboard.' : ''}
        </StatusRegion>
        {/* Top Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 bg-[var(--color-surface-low)] border-b border-[var(--border-divider)] shrink-0">
          <div className="space-y-0.5">
            <h2
              id="agent-manual-modal-title"
              className="font-display text-base font-semibold text-[var(--color-ink-primary)]"
            >
              NorthBarn Studio — Extensive AI Agent How-To Guide (AGENTS.md)
            </h2>
            <p className="text-xs font-mono text-[var(--color-text-muted)] tabular-nums">
              14 Live 3D Tools · 5 Mechanical TaskGuard Cages · 4 Wire DSLs · Built-in SQLite WAL + STRICT · 6 RunPod 48 GB Pipelines
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                handleCopyText('agents_brief', compiledAgentsMdSummary)
              }
              className="min-h-[44px] px-4 rounded-xl bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] hover:opacity-90 text-xs font-semibold transition-opacity whitespace-nowrap studio-focus-ring"
            >
              {copiedId === 'agents_brief'
                ? 'Copied Role Prompt ✓'
                : 'Copy Agent System Prompt'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] transition-colors whitespace-nowrap studio-focus-ring"
            >
              Close Manual
            </button>
          </div>
        </div>

        {/* Role Selector + Section Tabs */}
        <Tabs
          value={activeTab}
          onValueChange={(next) => setActiveTab(next as ManualTabId)}
        >
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 bg-[var(--color-surface-lowest)] border-b border-[var(--border-divider)] shrink-0">
          <TabList
            aria-label="Agent Manual Sections"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                { id: 'playbooks', label: '7 Step-by-Step SOP Playbooks' },
                { id: 'reference', label: 'Tools, HTTP APIs & 48 GB Pipelines' },
                { id: 'wire_dsl', label: '4 Token-Compact Wire DSLs' },
                { id: 'sqlite_arch', label: 'SQLite WAL + STRICT Schema' },
              ] as const
            ).map((t) => (
              <Tab
                key={t.id}
                value={t.id}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap studio-focus-ring ${
                  activeTab === t.id
                    ? 'bg-[var(--color-accent-container)] text-[var(--color-accent-amber-on-fill)]'
                    : 'bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)]'
                }`}
              >
                {t.label}
              </Tab>
            ))}
          </TabList>

          <div className="flex items-center gap-2">
            <label
              htmlFor="agent-role-select"
              className="text-xs text-[var(--color-text-muted)] whitespace-nowrap"
            >
              Agent Persona:
            </label>
            <select
              id="agent-role-select"
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value as AgentRoleId)}
              className="min-h-[36px] px-2.5 rounded-lg bg-[var(--color-surface-low)] border border-border-control text-xs text-[var(--color-ink-primary)] studio-focus-ring"
            >
              {AGENT_ROLE_PROFILES.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Active Role Briefing Banner */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 items-stretch">
            <div className="lg:col-span-2 space-y-2.5">
              <div className="text-xs text-[var(--color-accent-sky)] font-mono">
                {activeRole.label} · {activeRole.targetWorkspace}
              </div>
              <p className="text-sm text-[var(--color-ink-primary)] leading-relaxed">
                {activeRole.primaryObjective}
              </p>
              <div className="space-y-1 pt-1">
                {activeRole.criticalInvariants.map((inv) => (
                  <p key={inv} className="text-xs text-[var(--color-text-muted)]">
                    • {inv}
                  </p>
                ))}
              </div>
            </div>
            <div className="rounded-lg overflow-hidden border border-[var(--border-hairline)] bg-[#0E0E10]">
              <img
                src={GENERATED_MANUAL_IMAGES.heroArchitecture}
                alt="NorthBarn Studio unified 48 GB GPU, Cinema Stage, 3D Character Forge, and HBHL Ice Engine diagram"
                referrerPolicy="no-referrer"
                className="w-full h-40 object-cover"
              />
            </div>
          </div>

          {/* TAB 1: PLAYBOOKS */}
          <TabPanel value="playbooks" className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <nav
                aria-label="SOP Playbook Chapters"
                className="lg:col-span-4 space-y-1.5"
              >
                {AGENT_PLAYBOOKS.map((pb) => {
                  const active = pb.id === activePlaybook.id;
                  return (
                    <ToggleButton
                      key={pb.id}
                      current={active ? 'page' : false}
                      onClick={() => setSelectedPlaybookId(pb.id)}
                      className={`w-full text-left rounded-lg p-3 border transition-colors studio-focus-ring ${
                        active
                          ? 'bg-[var(--color-surface-high)] border-2 border-l-4 border-[var(--color-accent-sky)] text-[var(--color-ink-primary)]'
                          : 'bg-[var(--color-surface-low)] border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--color-accent-primary)] tabular-nums">
                        <span>
                          {pb.indexLabel}. {pb.subsystem}
                        </span>
                        {active && (
                          <span aria-hidden="true" className="font-bold">
                            ✓
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-bold mt-0.5">{pb.title}</div>
                    </ToggleButton>
                  );
                })}
              </nav>

              <article className="lg:col-span-8 rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-5">
                <header className="space-y-1.5 border-b border-[var(--border-divider)] pb-4">
                  <div className="text-xs font-mono text-[var(--color-accent-sky)]">
                    Chapter {activePlaybook.indexLabel} · {activePlaybook.readTime} ·{' '}
                    {activePlaybook.subsystem}
                  </div>
                  <h3 className="text-lg font-bold text-[var(--color-ink-primary)]">
                    {activePlaybook.title}
                  </h3>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                    {activePlaybook.subtitle}
                  </p>
                </header>

                {activePlaybook.visualAsset && (
                  <figure className="rounded-lg overflow-hidden border border-[var(--border-hairline)] bg-[var(--color-surface-lowest)]">
                    <img
                      src={activePlaybook.visualAsset.src}
                      alt={activePlaybook.visualAsset.alt}
                      referrerPolicy="no-referrer"
                      className="w-full max-h-56 object-cover bg-[#0E0E10]"
                    />
                    <figcaption className="px-3.5 py-2 text-[11px] text-[var(--color-text-muted)] border-t border-[var(--border-divider)]">
                      {activePlaybook.visualAsset.caption}
                    </figcaption>
                  </figure>
                )}

                <div className="space-y-4">
                  {activePlaybook.steps.map((step) => (
                    <div
                      key={step.stepNumber}
                      className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-4 space-y-2.5"
                    >
                      <div className="text-xs font-bold text-[var(--color-ink-primary)] tabular-nums">
                        Step {step.stepNumber} — {step.title}
                      </div>
                      <p className="text-xs text-[var(--color-ink-soft)] leading-relaxed">
                        {step.rationale}
                      </p>
                      <p className="text-[11px] font-mono text-[var(--color-status-healthy)]">
                        Verify: {step.verificationCheck}
                      </p>
                      {step.codeBlock && (
                        <div className="rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] overflow-hidden">
                          <div className="flex items-center justify-between px-3 py-1.5 bg-[var(--color-surface-high)] border-b border-[var(--border-divider)] text-[11px] text-[var(--color-text-muted)]">
                            <span>{step.codeBlock.label}</span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyText(
                                  step.stepNumber,
                                  step.codeBlock!.content
                                )
                              }
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center px-2.5 rounded text-[var(--color-accent-sky)] hover:underline font-semibold studio-focus-ring"
                            >
                              {copiedId === step.stepNumber ? 'Copied ✓' : 'Copy'}
                            </button>
                          </div>
                          <pre
                            tabIndex={0}
                            role="region"
                            aria-label={`${step.codeBlock.label} code snippet`}
                            className="p-3 text-[11px] font-mono text-[var(--color-ink-primary)] overflow-x-auto studio-focus-ring"
                          >
                            {step.codeBlock.content}
                          </pre>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {activePlaybook.failureModes.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <h4 className="text-xs font-bold text-[var(--color-ink-primary)]">
                      Failure Modes & Deterministic Recovery
                    </h4>
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label={`Failure modes and deterministic recovery for ${activePlaybook.title}`}
                      className="overflow-x-auto rounded-lg border border-[var(--border-hairline)] studio-focus-ring"
                    >
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[var(--color-surface-high)] text-[var(--color-text-muted)]">
                          <tr>
                            <th className="p-2.5">Symptom</th>
                            <th className="p-2.5">Root Cause</th>
                            <th className="p-2.5">Deterministic Fix</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-divider)] bg-[var(--color-surface-container)]">
                          {activePlaybook.failureModes.map((fm) => (
                            <tr key={fm.symptom}>
                              <td className="p-2.5 font-semibold text-[var(--color-status-danger-ink)]">
                                {fm.symptom}
                              </td>
                              <td className="p-2.5 text-[var(--color-text-muted)]">
                                {fm.rootCause}
                              </td>
                              <td className="p-2.5 text-[var(--color-status-ok-ink)]">
                                {fm.deterministicFix}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </article>
          </TabPanel>

          {/* TAB 2: SEARCHABLE REFERENCE */}
          <TabPanel value="reference" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="group"
                  aria-label="Reference catalog category filters"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {(
                    [
                      { id: 'all', label: 'All Specs' },
                      { id: 'live_tool', label: '14 Live Tools' },
                      { id: 'http_endpoint', label: 'HTTP Endpoints' },
                      { id: 'gpu_pipeline', label: '6 ComfyUI 48 GB Pipelines' },
                    ] as const
                  ).map((cat) => {
                    const active = refCategory === cat.id;
                    return (
                      <ToggleButton
                        key={cat.id}
                        pressed={active}
                        onClick={() => setRefCategory(cat.id)}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors studio-focus-ring ${
                          active
                            ? 'bg-[var(--color-accent-sky)] text-[var(--color-accent-sky-on-fill)] border-2 border-[var(--color-accent-sky)] underline underline-offset-2'
                            : 'bg-[var(--color-surface-low)] border border-[var(--border-hairline)] text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)]'
                        }`}
                      >
                        {active && <span aria-hidden="true">✓ </span>}
                        {cat.label}
                      </ToggleButton>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 min-w-[260px]">
                  <label htmlFor="manual-ref-search" className="sr-only">
                    Filter tools, routes, and pipelines
                  </label>
                  <input
                    id="manual-ref-search"
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter tools, /api/* routes, VRAM..."
                    className="w-full min-h-[38px] px-3 rounded-lg bg-[var(--color-surface-low)] border border-border-control text-xs text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)] studio-focus-ring"
                  />
                </div>
              </div>

              <StatusRegion variant="status" collapseWhenEmpty>
                {filteredReferences.length === 0 ? (
                  <div className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-8 text-center space-y-3">
                    <p className="text-sm text-[var(--color-text-muted)]">
                      No tools or endpoints matched "{searchQuery}".
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setRefCategory('all');
                        setSearchQuery('');
                      }}
                      className="min-h-[44px] px-4 rounded-lg bg-[var(--color-accent-sky)] text-[var(--color-accent-sky-on-fill)] text-xs font-bold studio-focus-ring"
                    >
                      Reset Filters
                    </button>
                  </div>
                ) : searchQuery.trim().length > 0 || refCategory !== 'all' ? (
                  <p className="sr-only">
                    Showing {filteredReferences.length} matching reference{' '}
                    {filteredReferences.length === 1 ? 'item' : 'items'}.
                  </p>
                ) : null}
              </StatusRegion>

              {filteredReferences.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredReferences.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <code className="text-xs font-bold text-[var(--color-accent-sky)]">
                          {item.name}
                        </code>
                        <span className="text-[11px] font-mono text-[var(--color-text-muted)] tabular-nums">
                          {item.methodOrScope} · {item.metricBadge}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--color-ink-soft)] leading-relaxed">
                        {item.summary}
                      </p>
                      <div
                        tabIndex={0}
                        role="region"
                        aria-label={`${item.name} parameters schema`}
                        className="text-[11px] font-mono text-[var(--color-ink-soft)] bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] rounded p-2 overflow-x-auto studio-focus-ring"
                      >
                        {item.parametersSchema}
                      </div>
                      <p className="text-[11px] text-[var(--color-accent-amber-ink)]">
                        Guardrail: {item.guardrailNote}
                      </p>
                    </div>
                  ))}
                </div>
              )}
          </TabPanel>

          {/* TAB 3: WIRE DSLS */}
          <TabPanel value="wire_dsl" className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {WIRE_DSL_SPECS.map((dsl) => (
                <div
                  key={dsl.id}
                  className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[var(--color-ink-primary)]">
                      {dsl.name}
                    </h3>
                    <span className="text-[11px] font-mono text-[var(--color-status-healthy)] tabular-nums">
                      {dsl.tokenReduction}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)]">{dsl.purpose}</p>
                  <div className="text-[11px] text-[var(--color-accent-sky)] font-mono">
                    {dsl.codeLookupSummary}
                  </div>
                  <pre
                    tabIndex={0}
                    role="region"
                    aria-label={`${dsl.name} sample wire payload`}
                    className="rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] p-3 text-[11px] font-mono text-[var(--color-ink-primary)] overflow-x-auto studio-focus-ring"
                  >
                    {dsl.samplePayload}
                  </pre>
                </div>
              ))}
          </TabPanel>

          {/* TAB 4: SQLITE WAL + STRICT ARCHITECTURE */}
          <TabPanel value="sqlite_arch" className="rounded-xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-5 space-y-4">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[var(--color-ink-primary)]">
                  Built-In Node 22 SQLite (node:sqlite · WAL + STRICT Tables · Zero Firebase)
                </h3>
                <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                  NorthBarn Hub persists all isolated studio blueprints, Continuity Vault sheets, and Jarvis permanent rules directly to a local WAL-mode SQLite database on your RunPod persistent volume (/workspace/data/northbarn-hub.db) with zero cloud vendor lock-in.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3">
                  <div className="text-[var(--color-text-muted)]">Engine & Journal</div>
                  <div className="text-sm font-bold text-[var(--color-status-healthy)] mt-1">
                    {sqliteStatus?.engine ?? 'node:sqlite'} ·{' '}
                    {(sqliteStatus?.journalMode ?? 'wal').toUpperCase()}
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3">
                  <div className="text-[var(--color-text-muted)]">Saved Rooms</div>
                  <div className="text-sm font-bold text-[var(--color-ink-primary)] mt-1">
                    {sqliteStatus?.counts.rooms ?? 0} STRICT rows
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3">
                  <div className="text-[var(--color-text-muted)]">Vault Entities</div>
                  <div className="text-sm font-bold text-[var(--color-ink-primary)] mt-1">
                    {sqliteStatus?.counts.entities ?? 0} STRICT rows
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--color-surface-container)] border border-[var(--border-hairline)] p-3">
                  <div className="text-[var(--color-text-muted)]">Agent Memories</div>
                  <div className="text-sm font-bold text-[var(--color-ink-primary)] mt-1">
                    {sqliteStatus?.counts.memories ?? 0} STRICT rows
                  </div>
                </div>
              </div>

              <pre
                tabIndex={0}
                role="region"
                aria-label="SQLite WAL and STRICT schema routes"
                className="rounded-lg bg-[var(--color-surface-lowest)] border border-[var(--border-hairline)] p-4 text-[11px] font-mono text-[var(--color-ink-primary)] overflow-x-auto studio-focus-ring"
              >
{`-- Active DB File: ${sqliteStatus?.dbPath ?? '/workspace/data/northbarn-hub.db'}
-- RunPod Persistent Target: /workspace/data/northbarn-hub.db
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

-- 3 STRICT Tables: studio_rooms, continuity_entities, agent_memories
GET    /api/hub/sqlite-status
GET    /api/hub/state
PUT    /api/hub/rooms/:studioId
PUT    /api/hub/entities/:id
POST   /api/hub/entities/batch
DELETE /api/hub/entities/:id
PUT    /api/hub/memories/:id
DELETE /api/hub/memories/:id`}
              </pre>
          </TabPanel>
        </div>
        </Tabs>
      </div>
    </div>
  );
}

export const AgentManualModal = React.memo(AgentManualModalImpl);
AgentManualModal.displayName = 'AgentManualModal';
