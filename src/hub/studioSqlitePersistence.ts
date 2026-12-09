import type {
  FilmSceneBlockCard,
  IsolatedStudioId,
  IsolatedStudioRoomState,
  JarvisScopeId,
  NorthBarnMultiStudioState,
  PermanentStudioNote,
  RevisionHistoryEntry,
  StudioChatEntry,
  TeaStemMixLevels,
  VaultEntitySheet,
} from './northBarnStudioStore';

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
  historyLog?: RevisionHistoryEntry[];
}

let sqliteReadOnlyMode = false;

export function setSqliteReadOnlyMode(enabled: boolean): void {
  sqliteReadOnlyMode = Boolean(enabled);
}

export function isSqliteReadOnlyMode(): boolean {
  return sqliteReadOnlyMode;
}

export async function fetchSqliteHubStatus(): Promise<ClientSqliteHubStatus | null> {
  try {
    const res = await fetch('/api/hub/sqlite-status');
    if (!res.ok) return null;
    return (await res.json()) as ClientSqliteHubStatus;
  } catch {
    return null;
  }
}

export async function saveStudioRoomBlueprintToSqlite(
  room: IsolatedStudioRoomState
): Promise<ClientSqliteHubStatus | null> {
  if (isSqliteReadOnlyMode()) {
    return null;
  }
  try {
    const roomExtra: PersistedRoomExtra = {
      guideVisible: room.guideVisible,
      armedMagicTrickIds: room.armedMagicTrickIds,
      teaMix: room.teaMix,
      filmScenes: room.filmScenes,
      historyLog: room.historyLog,
    };

    const res = await fetch(
      `/api/hub/rooms/${encodeURIComponent(room.studioId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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
        }),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { status?: ClientSqliteHubStatus };
    return json.status ?? null;
  } catch {
    return null;
  }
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
async function reportVaultSaveFailure(
  studioId: IsolatedStudioId,
  res: Response | null,
  fallbackEntityId: string | null,
  networkError?: unknown
): Promise<void> {
  let message: string;
  let entityId: string | null = fallbackEntityId;
  if (res) {
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      entityId?: string;
    };
    message = data.error || `Vault save failed (HTTP ${res.status}).`;
    if (typeof data.entityId === 'string') entityId = data.entityId;
  } else {
    message =
      networkError instanceof Error
        ? `Vault save failed: ${networkError.message}`
        : 'Vault save failed: server unreachable.';
  }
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
): Promise<ClientSqliteHubStatus | null> {
  if (isSqliteReadOnlyMode()) {
    return null;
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
    await reportVaultSaveFailure(studioId, null, entity.id, err);
    return null;
  }
  if (!res.ok) {
    await reportVaultSaveFailure(studioId, res, entity.id);
    return null;
  }
  const json = (await res.json().catch(() => ({}))) as {
    status?: ClientSqliteHubStatus;
  };
  return json.status ?? null;
}

export async function saveContinuityEntitiesBatchToSqlite(
  studioId: IsolatedStudioId,
  entities: VaultEntitySheet[]
): Promise<ClientSqliteHubStatus | null> {
  if (isSqliteReadOnlyMode()) {
    return null;
  }
  if (entities.length === 0) return null;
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
    await reportVaultSaveFailure(studioId, null, null, err);
    return null;
  }
  if (!res.ok) {
    await reportVaultSaveFailure(studioId, res, null);
    return null;
  }
  const json = (await res.json().catch(() => ({}))) as {
    status?: ClientSqliteHubStatus;
  };
  return json.status ?? null;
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
}): Promise<ClientSqliteHubStatus | null> {
  if (isSqliteReadOnlyMode()) {
    return null;
  }
  try {
    const res = await fetch(
      `/api/hub/memories/${encodeURIComponent(params.id)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { status?: ClientSqliteHubStatus };
    return json.status ?? null;
  } catch {
    return null;
  }
}

export async function deleteContinuityEntityFromSqlite(
  id: string
): Promise<ClientSqliteHubStatus | null> {
  if (isSqliteReadOnlyMode()) {
    return null;
  }
  try {
    const res = await fetch(`/api/hub/entities/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { status?: ClientSqliteHubStatus };
    return json.status ?? null;
  } catch {
    return null;
  }
}

export async function deleteAgentMemoryFromSqlite(
  id: string
): Promise<ClientSqliteHubStatus | null> {
  if (isSqliteReadOnlyMode()) {
    return null;
  }
  try {
    const res = await fetch(`/api/hub/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { status?: ClientSqliteHubStatus };
    return json.status ?? null;
  } catch {
    return null;
  }
}

/**
 * Hydrates NorthBarn Hub state from built-in server SQLite (WAL + STRICT tables)
 * immediately on page load / Refresh with zero Firebase or sign-in gate.
 */
export async function loadAllPersistedStudioStateFromSqlite(
  baseState: NorthBarnMultiStudioState
): Promise<{
  hydratedState: NorthBarnMultiStudioState;
  loadedDocsCount: number;
  status: ClientSqliteHubStatus | null;
}> {
  const res = await fetch('/api/hub/state');
  if (!res.ok) {
    return { hydratedState: baseState, loadedDocsCount: 0, status: null };
  }

  const data = (await res.json()) as {
    status?: ClientSqliteHubStatus;
    rooms?: SqliteRoomPayload[];
    entities?: SqliteEntityPayload[];
    memories?: SqliteMemoryPayload[];
  };

  const rooms = Array.isArray(data.rooms) ? data.rooms : [];
  const entities = Array.isArray(data.entities) ? data.entities : [];
  const memories = Array.isArray(data.memories) ? data.memories : [];

  const nextStudios = structuredClone(baseState.studios);

  for (const r of rooms) {
    const sId = r.studioId;
    if (sId !== 'film' && sId !== 'game' && sId !== 'app') continue;

    let extra: PersistedRoomExtra = {};
    try {
      extra = JSON.parse(r.roomExtraJson || '{}') as PersistedRoomExtra;
    } catch {
      extra = {};
    }

    nextStudios[sId] = {
      ...nextStudios[sId],
      projectTitle: r.projectTitle || nextStudios[sId].projectTitle,
      kindTag: r.kindTag || nextStudios[sId].kindTag,
      activeStage: Number(r.activeStage) || 1,
      highestApprovedStage: Number(r.highestApprovedStage) || 0,
      directorMode: r.directorMode === 'one_shot' ? 'one_shot' : 'co_direct',
      storyOrConceptText:
        r.storyOrConceptText || nextStudios[sId].storyOrConceptText,
      lockedStyleId: r.lockedStyleId || nextStudios[sId].lockedStyleId,
      gameRuleFence:
        r.gameRuleFence === 'hbhl_sim' || r.gameRuleFence === 'pure_beef'
          ? r.gameRuleFence
          : 'standard',
      appHeadline: r.appHeadline ?? nextStudios[sId].appHeadline,
      appPrimaryCta: r.appPrimaryCta ?? nextStudios[sId].appPrimaryCta,
      guideVisible:
        typeof extra.guideVisible === 'boolean'
          ? extra.guideVisible
          : nextStudios[sId].guideVisible,
      armedMagicTrickIds: Array.isArray(extra.armedMagicTrickIds)
        ? extra.armedMagicTrickIds
        : nextStudios[sId].armedMagicTrickIds,
      teaMix:
        extra.teaMix && typeof extra.teaMix === 'object'
          ? { ...nextStudios[sId].teaMix, ...extra.teaMix }
          : nextStudios[sId].teaMix,
      filmScenes:
        Array.isArray(extra.filmScenes) && extra.filmScenes.length > 0
          ? extra.filmScenes
          : nextStudios[sId].filmScenes,
      historyLog:
        Array.isArray(extra.historyLog) && extra.historyLog.length > 0
          ? extra.historyLog
          : nextStudios[sId].historyLog,
    };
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
    hydratedState: {
      ...baseState,
      permanentNotes: nextNotes,
      hubChatLog: nextHubChat,
      studios: nextStudios,
    },
    loadedDocsCount,
    status: data.status ?? null,
  };
}
