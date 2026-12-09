import React, { useMemo, useRef, useState } from 'react';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { Tab, TabList, TabPanel, Tabs } from '../ui/Tabs';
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

export function AgentManualModal({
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
              className="min-h-[44px] px-4 rounded-xl bg-[var(--color-ink-primary)] text-[var(--color-surface-canvas)] hover:opacity-90 text-xs font-semibold transition-opacity whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
            >
              {copiedId === 'agents_brief'
                ? 'Copied Role Prompt ✓'
                : 'Copy Agent System Prompt'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--color-surface-high)] border border-[var(--border-hairline)] text-xs font-semibold text-[var(--color-ink-primary)] hover:border-[var(--border-hairline-hover)] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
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
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === t.id
                    ? 'bg-[#F59E0B] text-[#09090B]'
                    : 'bg-[#17171F] text-[#A1A1AA] hover:text-[#F4F4F5]'
                }`}
              >
                {t.label}
              </Tab>
            ))}
          </TabList>

          <div className="flex items-center gap-2">
            <label
              htmlFor="agent-role-select"
              className="text-xs text-[#A1A1AA] whitespace-nowrap"
            >
              Agent Persona:
            </label>
            <select
              id="agent-role-select"
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value as AgentRoleId)}
              className="min-h-[36px] px-2.5 rounded-lg bg-[#17171F] border border-[#252530] text-xs text-[#F4F4F5]"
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
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 rounded-xl bg-[#111116] border border-[#252530] p-4 items-stretch">
            <div className="lg:col-span-2 space-y-2.5">
              <div className="text-xs text-[#38BDF8] font-mono">
                {activeRole.label} · {activeRole.targetWorkspace}
              </div>
              <p className="text-sm text-[#E4E4E7] leading-relaxed">
                {activeRole.primaryObjective}
              </p>
              <div className="space-y-1 pt-1">
                {activeRole.criticalInvariants.map((inv) => (
                  <p key={inv} className="text-xs text-[#A1A1AA]">
                    • {inv}
                  </p>
                ))}
              </div>
            </div>
            <div className="rounded-lg overflow-hidden border border-[#252530] bg-[#09090B]">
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
                    <button
                      key={pb.id}
                      type="button"
                      onClick={() => setSelectedPlaybookId(pb.id)}
                      className={`w-full text-left rounded-lg p-3 border transition-colors ${
                        active
                          ? 'bg-[#17171F] border-[#38BDF8] text-[#F4F4F5]'
                          : 'bg-[#111116] border-[#252530] text-[#A1A1AA] hover:text-[#F4F4F5]'
                      }`}
                    >
                      <div className="text-[11px] font-mono text-[#F59E0B] tabular-nums">
                        {pb.indexLabel}. {pb.subsystem}
                      </div>
                      <div className="text-xs font-bold mt-0.5">{pb.title}</div>
                    </button>
                  );
                })}
              </nav>

              <article className="lg:col-span-8 rounded-xl bg-[#111116] border border-[#252530] p-5 space-y-5">
                <header className="space-y-1.5 border-b border-[#252530] pb-4">
                  <div className="text-xs font-mono text-[#38BDF8]">
                    Chapter {activePlaybook.indexLabel} · {activePlaybook.readTime} ·{' '}
                    {activePlaybook.subsystem}
                  </div>
                  <h3 className="text-lg font-bold text-[#F4F4F5]">
                    {activePlaybook.title}
                  </h3>
                  <p className="text-xs text-[#A1A1AA] leading-relaxed">
                    {activePlaybook.subtitle}
                  </p>
                </header>

                {activePlaybook.visualAsset && (
                  <figure className="rounded-lg overflow-hidden border border-[#252530] bg-[#09090B]">
                    <img
                      src={activePlaybook.visualAsset.src}
                      alt={activePlaybook.visualAsset.alt}
                      referrerPolicy="no-referrer"
                      className="w-full max-h-56 object-cover"
                    />
                    <figcaption className="px-3.5 py-2 text-[11px] text-[#A1A1AA] border-t border-[#252530]">
                      {activePlaybook.visualAsset.caption}
                    </figcaption>
                  </figure>
                )}

                <div className="space-y-4">
                  {activePlaybook.steps.map((step) => (
                    <div
                      key={step.stepNumber}
                      className="rounded-lg bg-[#17171F] border border-[#252530] p-4 space-y-2.5"
                    >
                      <div className="text-xs font-bold text-[#F4F4F5] tabular-nums">
                        Step {step.stepNumber} — {step.title}
                      </div>
                      <p className="text-xs text-[#D4D4D8] leading-relaxed">
                        {step.rationale}
                      </p>
                      <p className="text-[11px] font-mono text-[#6EE7B7]">
                        Verify: {step.verificationCheck}
                      </p>
                      {step.codeBlock && (
                        <div className="rounded-lg bg-[#09090B] border border-[#252530] overflow-hidden">
                          <div className="flex items-center justify-between px-3 py-1.5 bg-[#111116] border-b border-[#252530] text-[11px] text-[#A1A1AA]">
                            <span>{step.codeBlock.label}</span>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyText(
                                  step.stepNumber,
                                  step.codeBlock!.content
                                )
                              }
                              className="text-[#38BDF8] hover:underline font-semibold"
                            >
                              {copiedId === step.stepNumber ? 'Copied ✓' : 'Copy'}
                            </button>
                          </div>
                          <pre className="p-3 text-[11px] font-mono text-[#E4E4E7] overflow-x-auto">
                            {step.codeBlock.content}
                          </pre>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {activePlaybook.failureModes.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <h4 className="text-xs font-bold text-[#F4F4F5]">
                      Failure Modes & Deterministic Recovery
                    </h4>
                    <div className="overflow-x-auto rounded-lg border border-[#252530]">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#17171F] text-[#A1A1AA]">
                          <tr>
                            <th className="p-2.5">Symptom</th>
                            <th className="p-2.5">Root Cause</th>
                            <th className="p-2.5">Deterministic Fix</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#252530] bg-[#0D0D12]">
                          {activePlaybook.failureModes.map((fm) => (
                            <tr key={fm.symptom}>
                              <td className="p-2.5 font-semibold text-[#FCA5A5]">
                                {fm.symptom}
                              </td>
                              <td className="p-2.5 text-[#A1A1AA]">
                                {fm.rootCause}
                              </td>
                              <td className="p-2.5 text-[#D1FAE5]">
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
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'All Specs' },
                      { id: 'live_tool', label: '14 Live Tools' },
                      { id: 'http_endpoint', label: 'HTTP Endpoints' },
                      { id: 'gpu_pipeline', label: '6 ComfyUI 48 GB Pipelines' },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setRefCategory(cat.id)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                        refCategory === cat.id
                          ? 'bg-[#38BDF8] text-[#06131F]'
                          : 'bg-[#17171F] text-[#A1A1AA] hover:text-[#F4F4F5]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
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
                    className="w-full min-h-[38px] px-3 rounded-lg bg-[#17171F] border border-[#252530] text-xs text-[#F4F4F5]"
                  />
                </div>
              </div>

              {filteredReferences.length === 0 ? (
                <div className="rounded-xl bg-[#111116] border border-[#252530] p-8 text-center space-y-3">
                  <p className="text-sm text-[#A1A1AA]">
                    No tools or endpoints matched "{searchQuery}".
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setRefCategory('all');
                      setSearchQuery('');
                    }}
                    className="min-h-[38px] px-4 rounded-lg bg-[#38BDF8] text-[#06131F] text-xs font-bold"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {filteredReferences.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl bg-[#111116] border border-[#252530] p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <code className="text-xs font-bold text-[#38BDF8]">
                          {item.name}
                        </code>
                        <span className="text-[11px] font-mono text-[#A1A1AA] tabular-nums">
                          {item.methodOrScope} · {item.metricBadge}
                        </span>
                      </div>
                      <p className="text-xs text-[#E4E4E7] leading-relaxed">
                        {item.summary}
                      </p>
                      <div className="text-[11px] font-mono text-[#A1A1AA] bg-[#09090B] rounded p-2 overflow-x-auto">
                        {item.parametersSchema}
                      </div>
                      <p className="text-[11px] text-[#FDE68A]">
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
                  className="rounded-xl bg-[#111116] border border-[#252530] p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#F4F4F5]">
                      {dsl.name}
                    </h3>
                    <span className="text-[11px] font-mono text-[#6EE7B7] tabular-nums">
                      {dsl.tokenReduction}
                    </span>
                  </div>
                  <p className="text-xs text-[#A1A1AA]">{dsl.purpose}</p>
                  <div className="text-[11px] text-[#38BDF8] font-mono">
                    {dsl.codeLookupSummary}
                  </div>
                  <pre className="rounded-lg bg-[#09090B] border border-[#252530] p-3 text-[11px] font-mono text-[#E4E4E7] overflow-x-auto">
                    {dsl.samplePayload}
                  </pre>
                </div>
              ))}
          </TabPanel>

          {/* TAB 4: SQLITE WAL + STRICT ARCHITECTURE */}
          <TabPanel value="sqlite_arch" className="rounded-xl bg-[#111116] border border-[#252530] p-5 space-y-4">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-[#F4F4F5]">
                  Built-In Node 22 SQLite (node:sqlite · WAL + STRICT Tables · Zero Firebase)
                </h3>
                <p className="text-xs text-[#A1A1AA] leading-relaxed">
                  NorthBarn Hub persists all isolated studio blueprints, Continuity Vault sheets, and Jarvis permanent rules directly to a local WAL-mode SQLite database on your RunPod persistent volume (/workspace/data/northbarn-hub.db) with zero cloud vendor lock-in.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
                <div className="rounded-lg bg-[#17171F] border border-[#252530] p-3">
                  <div className="text-[#A1A1AA]">Engine & Journal</div>
                  <div className="text-sm font-bold text-[#6EE7B7] mt-1">
                    {sqliteStatus?.engine ?? 'node:sqlite'} ·{' '}
                    {(sqliteStatus?.journalMode ?? 'wal').toUpperCase()}
                  </div>
                </div>
                <div className="rounded-lg bg-[#17171F] border border-[#252530] p-3">
                  <div className="text-[#A1A1AA]">Saved Rooms</div>
                  <div className="text-sm font-bold text-[#F4F4F5] mt-1">
                    {sqliteStatus?.counts.rooms ?? 0} STRICT rows
                  </div>
                </div>
                <div className="rounded-lg bg-[#17171F] border border-[#252530] p-3">
                  <div className="text-[#A1A1AA]">Vault Entities</div>
                  <div className="text-sm font-bold text-[#F4F4F5] mt-1">
                    {sqliteStatus?.counts.entities ?? 0} STRICT rows
                  </div>
                </div>
                <div className="rounded-lg bg-[#17171F] border border-[#252530] p-3">
                  <div className="text-[#A1A1AA]">Agent Memories</div>
                  <div className="text-sm font-bold text-[#F4F4F5] mt-1">
                    {sqliteStatus?.counts.memories ?? 0} STRICT rows
                  </div>
                </div>
              </div>

              <pre className="rounded-lg bg-[#09090B] border border-[#252530] p-4 text-[11px] font-mono text-[#E4E4E7] overflow-x-auto">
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
