import {
  getEffectiveGameAssistPct,
  normalizeGameAgeTier,
  normalizeGameIceFriction,
  reconcileGameStudioRoomState,
  sanitizeGameArmedMagicTricks,
  type FilmSceneBlockCard,
  type GameDivisionRuleFence,
  type GameStudioAgeTier,
  type IsolatedStudioId,
  type IsolatedStudioRoomState,
  type JarvisScopeId,
  type NorthBarnMultiStudioState,
  type PermanentStudioNote,
  type PersistedGameAntiCheatReceipt,
  type RevisionHistoryEntry,
  type StitchedMasterReceipt,
  type StudioChatEntry,
  type TeaStemMixLevels,
  type VaultEntitySheet,
} from './northBarnStudioStore';
import { isSafeStitchedMasterUrl } from './studioValidators';

export interface ClientSqliteHubStatus {
  engine: 'node:sqlite';
  dbPath: string;
  runpodTargetDbPath: string;
  journalMode: string;
  foreignKeysEnabled: boolean;
  strictTables: string[];
  counts: {
    rooms: number;
    entities: number;
    memories: number;
    total: number;
  };
}

export type SqlitePersistenceFailureKind =
  | 'http_error'
  | 'network_error'
  | 'parse_error'
  | 'read_only';

export interface SqlitePersistenceError {
  ok: false;
  kind: SqlitePersistenceFailureKind;
  message: string;
  httpStatus?: number;
  entityId?: string | null;
}

export type SqlitePersistenceResult<T = ClientSqliteHubStatus> =
  | { ok: true; status: T }
  | SqlitePersistenceError;

export interface SqliteHydrationSuccess {
  ok: true;
  hydratedState: NorthBarnMultiStudioState;
  loadedDocsCount: number;
  status: ClientSqliteHubStatus;
}

export type SqliteHydrationResult =
  | SqliteHydrationSuccess
  | SqlitePersistenceError;

interface SqliteRoomPayload {
  studioId: IsolatedStudioId;
  projectTitle: string;
  kindTag: string;
  activeStage: number;
  highestApprovedStage: number;
  directorMode: 'co_direct' | 'one_shot';
  storyOrConceptText: string;
  lockedStyleId: string;
  gameRuleFence: 'standard' | 'hbhl_sim' | 'pure_beef';
  appHeadline: string;
  appPrimaryCta: string;
  roomExtraJson: string;
  updatedAt: string;
}

interface SqliteEntityPayload {
  id: string;
  studioId: IsolatedStudioId;
  kind: VaultEntitySheet['kind'];
  name: string;
  angleLabel: string;
  description: string;
  reasonWhy: string;
  imageUrl: string;
  pinnedToWorldBible: boolean;
  sourceLabel: string;
  updatedAt: string;
}

interface SqliteMemoryPayload {
  id: string;
  targetScope: JarvisScopeId;
  kind: 'rule' | 'note' | 'chat_turn';
  role: 'user' | 'jarvis';
  title: string;
  text: string;
  stageContext: number;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

interface PersistedRoomExtra {
  guideVisible?: boolean;
  armedMagicTrickIds?: string[];
  teaMix?: TeaStemMixLevels;
  filmScenes?: FilmSceneBlockCard[];
  filmColorLook?: string;
  stitchedMasters?: {
    master16x9?: StitchedMasterReceipt | null;
    master9x16?: StitchedMasterReceipt | null;
  };
  historyLog?: RevisionHistoryEntry[];
  selectedCartridgeOrClub?: string;
  iceFriction?: number;
  passSnapAssist?: number;
  ageTier?: GameStudioAgeTier;
  gameAuditReceipt?: PersistedGameAntiCheatReceipt | null;
  appAccentHex?: string;
  appSvgBadgeText?: string;
}

function sanitizeHydratedStitchedMasterReceipt(
  val: unknown
): StitchedMasterReceipt | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const candidate = val as Partial<StitchedMasterReceipt>;
  if (!isSafeStitchedMasterUrl(candidate.url)) return null;
  return candidate as StitchedMasterReceipt;
}

function sanitizeHydratedStitchedMasters(
  val: unknown
): IsolatedStudioRoomState['stitchedMasters'] {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    return undefined;
  }
  const raw = val as {
    master16x9?: unknown;
    master9x16?: unknown;
  };
  return {
    master16x9: sanitizeHydratedStitchedMasterReceipt(raw.master16x9),
    master9x16: sanitizeHydratedStitchedMasterReceipt(raw.master9x16),
  };
}

function hydrateGameAuditReceipt(
  val: unknown
): PersistedGameAntiCheatReceipt | null {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null;
  const candidate = val as Partial<PersistedGameAntiCheatReceipt>;
  if (
    typeof candidate.fingerprint !== 'string' ||
    !candidate.fingerprint.trim() ||
    typeof candidate.auditedAtIso !== 'string' ||
    !candidate.report ||
    typeof candidate.report !== 'object' ||
    Array.isArray(candidate.report)
  ) {
    return null;
  }
  const rep = candidate.report as Partial<
    PersistedGameAntiCheatReceipt['report']
  >;
  if (
    typeof rep.passed !== 'boolean' ||
    typeof rep.deterministicVerified !== 'boolean' ||
    typeof rep.fairPlayScore !== 'number' ||
    !Number.isFinite(rep.fairPlayScore) ||
    typeof rep.skillScore !== 'number' ||
    !Number.isFinite(rep.skillScore) ||
    typeof rep.ticksSimulated !== 'number' ||
    !Number.isFinite(rep.ticksSimulated) ||
    typeof rep.effectiveGlideFriction !== 'number' ||
    !Number.isFinite(rep.effectiveGlideFriction) ||
    typeof rep.reactionDelayMs !== 'number' ||
    !Number.isFinite(rep.reactionDelayMs) ||
    typeof rep.physicsParityLocked !== 'boolean' ||
    !Array.isArray(rep.violations) ||
    typeof rep.summary !== 'string'
  ) {
    return null;
  }
  const validatedViolations: PersistedGameAntiCheatReceipt['report']['violations'] =
    [];
  for (const item of rep.violations) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return null;
    }
    const v = item as Partial<
      PersistedGameAntiCheatReceipt['report']['violations'][number]
    >;
    if (
      typeof v.kind !== 'string' ||
      !v.kind.trim() ||
      typeof v.detail !== 'string' ||
      (v.severity !== 'rejected' && v.severity !== 'penalized')
    ) {
      return null;
    }
    validatedViolations.push({
      kind: v.kind,
      severity: v.severity,
      detail: v.detail,
    });
  }
  if (
    rep.passed &&
    (!rep.deterministicVerified || validatedViolations.length > 0)
  ) {
    return null;
  }
  return {
    fingerprint: candidate.fingerprint,
    auditedAtIso: candidate.auditedAtIso,
    report: {
      passed: rep.passed,
      deterministicVerified: rep.deterministicVerified,
      fairPlayScore: rep.fairPlayScore,
      skillScore: rep.skillScore,
      ticksSimulated: rep.ticksSimulated,
      effectiveGlideFriction: rep.effectiveGlideFriction,
      reactionDelayMs: rep.reactionDelayMs,
      physicsParityLocked: rep.physicsParityLocked,
      violations: validatedViolations,
      summary: rep.summary,
    },
  };
}

let sqliteReadOnlyMode = false;

export function setSqliteReadOnlyMode(enabled: boolean): void {
  sqliteReadOnlyMode = Boolean(enabled);
}

export function isSqliteReadOnlyMode(): boolean {
  return sqliteReadOnlyMode;
}

function readOnlyResult(entityId?: string | null): SqlitePersistenceError {
  return {
    ok: false,
    kind: 'read_only',
    message:
      'Read-Only Recovery Mode is active — SQLite writes are paused until you resume normal sync.',
    ...(entityId !== undefined ? { entityId } : {}),
  };
}

function isValidSqliteHubStatus(val: unknown): val is ClientSqliteHubStatus {
  if (!val || typeof val !== 'object') return false;
  const candidate = val as Partial<ClientSqliteHubStatus>;
  return (
    typeof candidate.dbPath === 'string' &&
    Boolean(candidate.counts) &&
    typeof candidate.counts?.total === 'number'
  );
}

async function readHttpErrorDetails(
  res: Response,
  fallbackMessage: string
): Promise<{ message: string; entityId?: string }> {
  try {
    const data = (await res.json()) as { error?: unknown; entityId?: unknown };
    const message =
      typeof data?.error === 'string' && data.error.trim()
        ? data.error
        : fallbackMessage;
    const entityId =
      typeof data?.entityId === 'string' ? data.entityId : undefined;
    return { message, entityId };
  } catch {
    return { message: fallbackMessage };
  }
}

async function parseStatusEnvelope(
  res: Response,
  operationLabel: string
): Promise<SqlitePersistenceResult> {
  let json: unknown;
  try {
    json = await res.json();
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'malformed JSON';
    return {
      ok: false,
      kind: 'parse_error',
      httpStatus: res.status,
      message: `${operationLabel} returned unreadable JSON (${detail}).`,
    };
  }
  const envelope = json as { status?: unknown };
  if (!isValidSqliteHubStatus(envelope?.status)) {
    return {
      ok: false,
      kind: 'parse_error',
      httpStatus: res.status,
      message: `${operationLabel} response was missing valid SQLite status telemetry.`,
    };
  }
  return { ok: true, status: envelope.status };
}

export async function fetchSqliteHubStatus(): Promise<
  SqlitePersistenceResult<ClientSqliteHubStatus>
> {
  let res: Response;
  try {
    res = await fetch('/api/hub/sqlite-status');
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'server unreachable';
    return {
      ok: false,
      kind: 'network_error',
      message: `SQLite status check failed: ${detail}.`,
    };
  }

  if (!res.ok) {
    const { message } = await readHttpErrorDetails(
      res,
      `SQLite status check failed (HTTP ${res.status}).`
    );
    return {
      ok: false,
      kind: 'http_error',
      httpStatus: res.status,
      message,
    };
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'malformed JSON';
    return {
      ok: false,
      kind: 'parse_error',
      httpStatus: res.status,
      message: `SQLite status response was unreadable JSON (${detail}).`,
    };
  }

  if (!isValidSqliteHubStatus(json)) {
    return {
      ok: false,
      kind: 'parse_error',
      httpStatus: res.status,
      message: 'SQLite status response was missing required telemetry fields.',
    };
  }

  return { ok: true, status: json };
}

export async function saveStudioRoomBlueprintToSqlite(
  room: IsolatedStudioRoomState
): Promise<SqlitePersistenceResult> {
  if (isSqliteReadOnlyMode()) {
    return readOnlyResult();
  }

  const isGameRoom = room.studioId === 'game';
  const sanitizedMagicIds = isGameRoom
    ? sanitizeGameArmedMagicTricks(room.gameRuleFence, room.armedMagicTrickIds)
    : room.armedMagicTrickIds;

  const roomExtra: PersistedRoomExtra = {
    guideVisible: room.guideVisible,
    armedMagicTrickIds: sanitizedMagicIds,
    teaMix: room.teaMix,
    filmScenes: room.filmScenes,
    ...(typeof room.filmColorLook === 'string' && room.filmColorLook.trim()
      ? { filmColorLook: room.filmColorLook }
      : {}),
    ...(room.stitchedMasters ? { stitchedMasters: room.stitchedMasters } : {}),
    historyLog: room.historyLog,
    ...(isGameRoom
      ? {
          selectedCartridgeOrClub: room.selectedCartridgeOrClub,
          iceFriction: normalizeGameIceFriction(room.iceFriction),
          passSnapAssist:
            room.gameRuleFence === 'hbhl_sim'
              ? 0
              : getEffectiveGameAssistPct(
                  room.gameRuleFence,
                  room.passSnapAssist
                ),
          ageTier: normalizeGameAgeTier(room.ageTier),
          gameAuditReceipt: room.gameAuditReceipt ?? null,
        }
      : {}),
    appAccentHex: room.appAccentHex,
    appSvgBadgeText: room.appSvgBadgeText,
  };

  let body: string;
  try {
    body = JSON.stringify({
      projectTitle: room.projectTitle,
      kindTag: room.kindTag,
      activeStage: room.activeStage,
      highestApprovedStage: room.highestApprovedStage,
      directorMode: room.directorMode,
      storyOrConceptText: room.storyOrConceptText,
      lockedStyleId: room.lockedStyleId,
      gameRuleFence: room.gameRuleFence,
      appHeadline: room.appHeadline,
      appPrimaryCta: room.appPrimaryCta,
      roomExtra,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'unserializable room state';
    return {
      ok: false,
      kind: 'parse_error',
      message: `Could not serialize "${room.studioId}" room blueprint (${detail}).`,
    };
  }

  let res: Response;
  try {
    res = await fetch(
      `/api/hub/rooms/${encodeURIComponent(room.studioId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
      }
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'server unreachable';
    return {
      ok: false,
      kind: 'network_error',
      message: `Room save failed for "${room.studioId}": ${detail}.`,
    };
  }

  if (!res.ok) {
    const { message } = await readHttpErrorDetails(
      res,
      `Room save failed for "${room.studioId}" (HTTP ${res.status}).`
    );
    return {
      ok: false,
      kind: 'http_error',
      httpStatus: res.status,
      message,
    };
  }

  return parseStatusEnvelope(res, `Room save for "${room.studioId}"`);
}

export const VAULT_SAVE_ERROR_EVENT = 'northbarn:vault-save-error';

export interface VaultSaveErrorDetail {
  studioId: IsolatedStudioId;
  entityId: string | null;
  message: string;
}

/**
 * Reports a failed vault sheet save loudly: console + a window event that the
 * Film workspace and Jarvis dock render as a visible error (never swallowed).
 */
function emitVaultSaveError(
  studioId: IsolatedStudioId,
  entityId: string | null,
  message: string
): void {
  console.error('[NorthBarn vault save error]', { studioId, entityId, message });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<VaultSaveErrorDetail>(VAULT_SAVE_ERROR_EVENT, {
        detail: { studioId, entityId, message },
      })
    );
  }
}

/**
 * Uploads a real image file to the vault on disk. Resolves with the saved URL
 * or throws an Error carrying the server's honest reason (too big, bad type, ...).
 */
export async function uploadVaultImageFile(
  studioId: IsolatedStudioId,
  file: Blob
): Promise<string> {
  if (isSqliteReadOnlyMode()) {
    throw new Error(
      'Read-Only Recovery Mode is active — exit Read-Only Recovery before uploading to the Continuity Vault.'
    );
  }
  const res = await fetch(
    `/api/vault/images/upload?studioId=${encodeURIComponent(studioId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    image?: { url?: string };
    error?: string;
  };
  if (!res.ok || !data.image?.url) {
    throw new Error(data.error || `Image upload failed (HTTP ${res.status}).`);
  }
  return data.image.url;
}

export async function saveContinuityEntityToSqlite(
  studioId: IsolatedStudioId,
  entity: VaultEntitySheet
): Promise<SqlitePersistenceResult> {
  if (isSqliteReadOnlyMode()) {
    return readOnlyResult(entity.id);
  }
  let res: Response;
  try {
    res = await fetch(
      `/api/hub/entities/${encodeURIComponent(entity.id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studioId,
          kind: entity.kind,
          name: entity.name,
          angleLabel: entity.angleLabel,
          description: entity.description,
          reasonWhy: entity.reasonWhy,
          imageUrl: entity.imageUrl,
          pinnedToWorldBible: entity.pinnedToWorldBible,
          sourceLabel: entity.sourceLabel || 'SQLite Vault',
        }),
      }
    );
  } catch (err) {
    const message =
      err instanceof Error
        ? `Vault save failed: ${err.message}`
        : 'Vault save failed: server unreachable.';
    emitVaultSaveError(studioId, entity.id, message);
    return {
      ok: false,
      kind: 'network_error',
      entityId: entity.id,
      message,
    };
  }

  if (!res.ok) {
    const { message, entityId } = await readHttpErrorDetails(
      res,
      `Vault save failed (HTTP ${res.status}).`
    );
    const resolvedEntityId = entityId ?? entity.id;
    emitVaultSaveError(studioId, resolvedEntityId, message);
    return {
      ok: false,
      kind: 'http_error',
      httpStatus: res.status,
      entityId: resolvedEntityId,
      message,
    };
  }

  const parsed = await parseStatusEnvelope(res, `Vault save for "${entity.id}"`);
  if (!parsed.ok) {
    emitVaultSaveError(studioId, entity.id, parsed.message);
    return { ...parsed, entityId: entity.id };
  }
  return parsed;
}

export async function saveContinuityEntitiesBatchToSqlite(
  studioId: IsolatedStudioId,
  entities: VaultEntitySheet[]
): Promise<SqlitePersistenceResult> {
  if (isSqliteReadOnlyMode()) {
    return readOnlyResult(null);
  }
  if (entities.length === 0) {
    return {
      ok: false,
      kind: 'parse_error',
      entityId: null,
      message: 'Cannot save an empty continuity entity batch.',
    };
  }
  let res: Response;
  try {
    res = await fetch('/api/hub/entities/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studioId,
        entities: entities.map((entity) => ({
          id: entity.id,
          studioId,
          kind: entity.kind,
          name: entity.name,
          angleLabel: entity.angleLabel,
          description: entity.description,
          reasonWhy: entity.reasonWhy,
          imageUrl: entity.imageUrl,
          pinnedToWorldBible: entity.pinnedToWorldBible,
          sourceLabel: entity.sourceLabel || 'SQLite Vault',
        })),
      }),
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? `Vault batch save failed: ${err.message}`
        : 'Vault batch save failed: server unreachable.';
    emitVaultSaveError(studioId, null, message);
    return {
      ok: false,
      kind: 'network_error',
      entityId: null,
      message,
    };
  }

  if (!res.ok) {
    const { message, entityId } = await readHttpErrorDetails(
      res,
      `Vault batch save failed (HTTP ${res.status}).`
    );
    const resolvedEntityId = entityId ?? null;
    emitVaultSaveError(studioId, resolvedEntityId, message);
    return {
      ok: false,
      kind: 'http_error',
      httpStatus: res.status,
      entityId: resolvedEntityId,
      message,
    };
  }

  const parsed = await parseStatusEnvelope(res, 'Vault batch save');
  if (!parsed.ok) {
    emitVaultSaveError(studioId, null, parsed.message);
    return { ...parsed, entityId: null };
  }
  return parsed;
}

export async function saveAgentMemoryToSqlite(params: {
  id: string;
  targetScope: JarvisScopeId;
  kind: 'rule' | 'note' | 'chat_turn';
  role: 'user' | 'jarvis';
  title: string;
  text: string;
  stageContext: number;
  pinned: boolean;
}): Promise<SqlitePersistenceResult> {
  if (isSqliteReadOnlyMode()) {
    return readOnlyResult();
  }
  let res: Response;
  try {
    res = await fetch(
      `/api/hub/memories/${encodeURIComponent(params.id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      }
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'server unreachable';
    return {
      ok: false,
      kind: 'network_error',
      message: `Memory save failed for "${params.id}": ${detail}.`,
    };
  }

  if (!res.ok) {
    const { message } = await readHttpErrorDetails(
      res,
      `Memory save failed for "${params.id}" (HTTP ${res.status}).`
    );
    return {
      ok: false,
      kind: 'http_error',
      httpStatus: res.status,
      message,
    };
  }

  return parseStatusEnvelope(res, `Memory save for "${params.id}"`);
}

export async function deleteContinuityEntityFromSqlite(
  id: string
): Promise<SqlitePersistenceResult> {
  if (isSqliteReadOnlyMode()) {
    return readOnlyResult(id);
  }
  let res: Response;
  try {
    res = await fetch(`/api/hub/entities/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'server unreachable';
    return {
      ok: false,
      kind: 'network_error',
      entityId: id,
      message: `Vault delete failed for "${id}": ${detail}.`,
    };
  }

  if (!res.ok) {
    const { message } = await readHttpErrorDetails(
      res,
      `Vault delete failed for "${id}" (HTTP ${res.status}).`
    );
    return {
      ok: false,
      kind: 'http_error',
      httpStatus: res.status,
      entityId: id,
      message,
    };
  }

  const parsed = await parseStatusEnvelope(res, `Vault delete for "${id}"`);
  if (!parsed.ok) {
    return { ...parsed, entityId: id };
  }
  return parsed;
}

export async function deleteAgentMemoryFromSqlite(
  id: string
): Promise<SqlitePersistenceResult> {
  if (isSqliteReadOnlyMode()) {
    return readOnlyResult();
  }
  let res: Response;
  try {
    res = await fetch(`/api/hub/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'server unreachable';
    return {
      ok: false,
      kind: 'network_error',
      message: `Memory delete failed for "${id}": ${detail}.`,
    };
  }

  if (!res.ok) {
    const { message } = await readHttpErrorDetails(
      res,
      `Memory delete failed for "${id}" (HTTP ${res.status}).`
    );
    return {
      ok: false,
      kind: 'http_error',
      httpStatus: res.status,
      message,
    };
  }

  return parseStatusEnvelope(res, `Memory delete for "${id}"`);
}

/**
 * Hydrates NorthBarn Hub state from built-in server SQLite (WAL + STRICT tables)
 * immediately on page load / Refresh with zero Firebase or sign-in gate.
 * Returns a typed SqliteHydrationResult so boot hydration failures are surfaced
 * honestly instead of silently falling back to stock defaults.
 */
export async function loadAllPersistedStudioStateFromSqlite(
  baseState: NorthBarnMultiStudioState
): Promise<SqliteHydrationResult> {
  let res: Response;
  try {
    res = await fetch('/api/hub/state');
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'server unreachable';
    return {
      ok: false,
      kind: 'network_error',
      message: `Failed to load persisted studio state from SQLite: ${detail}.`,
    };
  }

  if (!res.ok) {
    const { message } = await readHttpErrorDetails(
      res,
      `Failed to load persisted studio state from SQLite (HTTP ${res.status}).`
    );
    return {
      ok: false,
      kind: 'http_error',
      httpStatus: res.status,
      message,
    };
  }

  let rawData: unknown;
  try {
    rawData = await res.json();
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'malformed JSON';
    return {
      ok: false,
      kind: 'parse_error',
      httpStatus: res.status,
      message: `SQLite boot state response was unreadable JSON (${detail}).`,
    };
  }

  if (!rawData || typeof rawData !== 'object') {
    return {
      ok: false,
      kind: 'parse_error',
      httpStatus: res.status,
      message: 'SQLite boot state response was not a valid JSON object.',
    };
  }

  const data = rawData as {
    status?: unknown;
    rooms?: unknown;
    entities?: unknown;
    memories?: unknown;
  };

  if (!isValidSqliteHubStatus(data.status)) {
    return {
      ok: false,
      kind: 'parse_error',
      httpStatus: res.status,
      message: 'SQLite boot state response was missing valid status telemetry.',
    };
  }

  if (
    (data.rooms !== undefined && !Array.isArray(data.rooms)) ||
    (data.entities !== undefined && !Array.isArray(data.entities)) ||
    (data.memories !== undefined && !Array.isArray(data.memories))
  ) {
    return {
      ok: false,
      kind: 'parse_error',
      httpStatus: res.status,
      message: 'SQLite boot state response contained invalid collection payloads.',
    };
  }

  const rooms = (data.rooms ?? []) as SqliteRoomPayload[];
  const entities = (data.entities ?? []) as SqliteEntityPayload[];
  const memories = (data.memories ?? []) as SqliteMemoryPayload[];

  const nextStudios = structuredClone(baseState.studios);

  for (const r of rooms) {
    const sId = r.studioId;
    if (sId !== 'film' && sId !== 'game' && sId !== 'app') continue;

    let parsedExtra: unknown;
    try {
      parsedExtra = JSON.parse(r.roomExtraJson || '{}');
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'malformed JSON';
      return {
        ok: false,
        kind: 'parse_error',
        httpStatus: res.status,
        message: `Failed to parse persisted roomExtraJson for "${sId}" studio (${detail}).`,
      };
    }

    if (
      !parsedExtra ||
      typeof parsedExtra !== 'object' ||
      Array.isArray(parsedExtra)
    ) {
      return {
        ok: false,
        kind: 'parse_error',
        httpStatus: res.status,
        message: `Persisted roomExtraJson for "${sId}" studio must be a JSON object.`,
      };
    }

    const extra = parsedExtra as PersistedRoomExtra;
    const hydratedRuleFence: GameDivisionRuleFence =
      r.gameRuleFence === 'hbhl_sim' || r.gameRuleFence === 'pure_beef'
        ? r.gameRuleFence
        : 'standard';

    const rawHydratedRoom: IsolatedStudioRoomState = {
      ...nextStudios[sId],
      projectTitle: r.projectTitle || nextStudios[sId].projectTitle,
      kindTag: r.kindTag || nextStudios[sId].kindTag,
      activeStage: Number(r.activeStage) || 1,
      highestApprovedStage: Number(r.highestApprovedStage) || 0,
      directorMode: r.directorMode === 'one_shot' ? 'one_shot' : 'co_direct',
      storyOrConceptText:
        r.storyOrConceptText || nextStudios[sId].storyOrConceptText,
      lockedStyleId: r.lockedStyleId || nextStudios[sId].lockedStyleId,
      gameRuleFence: hydratedRuleFence,
      appHeadline: r.appHeadline ?? nextStudios[sId].appHeadline,
      appPrimaryCta: r.appPrimaryCta ?? nextStudios[sId].appPrimaryCta,
      guideVisible:
        typeof extra.guideVisible === 'boolean'
          ? extra.guideVisible
          : nextStudios[sId].guideVisible,
      armedMagicTrickIds: Array.isArray(extra.armedMagicTrickIds)
        ? sId === 'game'
          ? sanitizeGameArmedMagicTricks(
              hydratedRuleFence,
              extra.armedMagicTrickIds
            )
          : extra.armedMagicTrickIds
        : nextStudios[sId].armedMagicTrickIds,
      teaMix:
        extra.teaMix && typeof extra.teaMix === 'object'
          ? { ...nextStudios[sId].teaMix, ...extra.teaMix }
          : nextStudios[sId].teaMix,
      filmScenes:
        Array.isArray(extra.filmScenes) && extra.filmScenes.length > 0
          ? extra.filmScenes
          : nextStudios[sId].filmScenes,
      filmColorLook:
        typeof extra.filmColorLook === 'string' && extra.filmColorLook.trim()
          ? extra.filmColorLook
          : nextStudios[sId].filmColorLook,
      stitchedMasters:
        extra.stitchedMasters &&
        typeof extra.stitchedMasters === 'object' &&
        !Array.isArray(extra.stitchedMasters)
          ? sanitizeHydratedStitchedMasters(extra.stitchedMasters)
          : nextStudios[sId].stitchedMasters,
      historyLog:
        Array.isArray(extra.historyLog) && extra.historyLog.length > 0
          ? extra.historyLog
          : nextStudios[sId].historyLog,
      selectedCartridgeOrClub:
        typeof extra.selectedCartridgeOrClub === 'string'
          ? extra.selectedCartridgeOrClub
          : nextStudios[sId].selectedCartridgeOrClub,
      iceFriction:
        typeof extra.iceFriction === 'number' &&
        Number.isFinite(extra.iceFriction)
          ? normalizeGameIceFriction(extra.iceFriction)
          : nextStudios[sId].iceFriction,
      passSnapAssist:
        hydratedRuleFence === 'hbhl_sim'
          ? 0
          : typeof extra.passSnapAssist === 'number' &&
              Number.isFinite(extra.passSnapAssist)
            ? getEffectiveGameAssistPct(hydratedRuleFence, extra.passSnapAssist)
            : getEffectiveGameAssistPct(
                hydratedRuleFence,
                nextStudios[sId].passSnapAssist
              ),
      ageTier:
        extra.ageTier === 'U10' ||
        extra.ageTier === 'U14' ||
        extra.ageTier === 'U18'
          ? extra.ageTier
          : nextStudios[sId].ageTier,
      gameAuditReceipt:
        sId === 'game'
          ? extra.gameAuditReceipt !== undefined
            ? hydrateGameAuditReceipt(extra.gameAuditReceipt)
            : nextStudios[sId].gameAuditReceipt
          : null,
      appAccentHex:
        typeof extra.appAccentHex === 'string' && extra.appAccentHex.trim()
          ? extra.appAccentHex
          : nextStudios[sId].appAccentHex,
      appSvgBadgeText:
        typeof extra.appSvgBadgeText === 'string'
          ? extra.appSvgBadgeText
          : nextStudios[sId].appSvgBadgeText,
    };
    nextStudios[sId] =
      sId === 'game'
        ? reconcileGameStudioRoomState(rawHydratedRoom)
        : rawHydratedRoom;
  }

  // Merge continuity entities per studio
  for (const sId of ['film', 'game', 'app'] as const) {
    const studioEntities: VaultEntitySheet[] = entities
      .filter((e) => e.studioId === sId)
      .map((e) => ({
        id: e.id,
        studioId: sId,
        kind: e.kind || 'prop',
        name: e.name || 'Saved Sheet',
        angleLabel: e.angleLabel || 'Front',
        description: e.description || '',
        reasonWhy: e.reasonWhy || '',
        // No stock-image substitution: an empty imageUrl renders "No image yet".
        imageUrl: typeof e.imageUrl === 'string' ? e.imageUrl : '',
        pinnedToWorldBible: Boolean(e.pinnedToWorldBible),
        sourceLabel: e.sourceLabel || 'SQLite Vault',
      }));

    if (studioEntities.length > 0) {
      const seen = new Set(studioEntities.map((x) => x.id));
      nextStudios[sId].vaultEntities = [
        ...studioEntities,
        ...nextStudios[sId].vaultEntities.filter((x) => !seen.has(x.id)),
      ];
    }
  }

  // Merge permanent rules/notes and scoped chat turns
  let nextNotes = [...baseState.permanentNotes];
  let nextHubChat = [...baseState.hubChatLog];

  if (memories.length > 0) {
    const persistedRules: PermanentStudioNote[] = [];
    for (const m of memories) {
      const scope = m.targetScope || 'hub';
      if (m.kind === 'chat_turn') {
        const entry: StudioChatEntry = {
          id: m.id,
          role: m.role === 'user' ? 'user' : 'jarvis',
          text: m.text || '',
          stageContext: Number(m.stageContext) || 1,
          timestamp: 'SQLite WAL',
        };
        if (scope === 'hub') {
          if (!nextHubChat.some((c) => c.id === entry.id)) {
            nextHubChat = [...nextHubChat, entry];
          }
        } else if (nextStudios[scope]) {
          if (!nextStudios[scope].chatLog.some((c) => c.id === entry.id)) {
            nextStudios[scope].chatLog = [
              ...nextStudios[scope].chatLog,
              entry,
            ];
          }
        }
      } else {
        persistedRules.push({
          id: m.id,
          targetScope: scope,
          kind: m.kind === 'rule' ? 'rule' : 'note',
          title: m.title || 'Studio Rule',
          text: m.text || '',
          pinned: Boolean(m.pinned),
          createdAt: 'SQLite WAL',
        });
      }
    }

    const seenNoteIds = new Set(persistedRules.map((r) => r.id));
    nextNotes = [
      ...persistedRules,
      ...nextNotes.filter((n) => !seenNoteIds.has(n.id)),
    ];
  }

  const loadedDocsCount = rooms.length + entities.length + memories.length;

  return {
    ok: true,
    hydratedState: {
      ...baseState,
      permanentNotes: nextNotes,
      hubChatLog: nextHubChat,
      studios: nextStudios,
    },
    loadedDocsCount,
    status: data.status,
  };
}
