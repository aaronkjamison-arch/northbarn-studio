import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import {
  DomainValidationError,
  isSafeStitchedMasterUrl,
  parseActiveStage,
  parseContinuityEntityKind,
  parseDirectorMode,
  parseGameRuleFence,
  parseHighestApprovedStage,
  parseMemoryKind,
  parseMemoryRole,
  parseStageContext,
  parseStudioId,
  parseStudioScope,
  type ValidContinuityEntityKind,
} from './studioValidators';

export { DomainValidationError };

export type PersistedStudioId = 'film' | 'game' | 'app';
export type PersistedScopeId = 'hub' | PersistedStudioId;
export type PersistedMemoryKind = 'rule' | 'note' | 'chat_turn';
export type PersistedMemoryRole = 'user' | 'jarvis';

export interface SqliteStudioRoomRecord {
  studioId: PersistedStudioId;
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

export interface SqliteContinuityEntityRecord {
  id: string;
  studioId: PersistedStudioId;
  kind: string;
  name: string;
  angleLabel: string;
  description: string;
  reasonWhy: string;
  imageUrl: string;
  pinnedToWorldBible: boolean;
  sourceLabel: string;
  updatedAt: string;
}

export interface SqliteAgentMemoryRecord {
  id: string;
  targetScope: PersistedScopeId;
  kind: PersistedMemoryKind;
  role: PersistedMemoryRole;
  title: string;
  text: string;
  stageContext: number;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SqliteHubStatus {
  engine: 'node:sqlite';
  dbPath: string;
  runpodTargetDbPath: '/workspace/data/northbarn-hub.db';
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

export interface SqliteHubSnapshot {
  status: SqliteHubStatus;
  rooms: SqliteStudioRoomRecord[];
  entities: SqliteContinuityEntityRecord[];
  memories: SqliteAgentMemoryRecord[];
}

export const RUNPOD_DEFAULT_DB_PATH = '/workspace/data/northbarn-hub.db';

/**
 * Resolves the active SQLite database path:
 * 1. Explicit override argument (for isolated unit tests)
 * 2. NORTHBARN_DB_PATH environment variable
 * 3. /workspace/data/northbarn-hub.db automatically when /workspace exists on RunPod
 * 4. <cwd>/data/northbarn-hub.db in local development / container preview
 */
export function resolveNorthBarnDbPath(overridePath?: string): string {
  if (overridePath && overridePath.trim()) {
    return path.resolve(overridePath.trim());
  }
  const envPath = process.env.NORTHBARN_DB_PATH?.trim();
  if (envPath) {
    return path.resolve(envPath);
  }
  if (process.platform !== 'win32' && fs.existsSync('/workspace')) {
    return RUNPOD_DEFAULT_DB_PATH;
  }
  return path.resolve(process.cwd(), 'data', 'northbarn-hub.db');
}

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen) || fallback;
}

export const MAX_INLINE_IMAGE_URL_CHARS = 262144;
export const MAX_ROOM_EXTRA_BYTES = 524_288;

/**
 * Thrown when a studio room's roomExtra payload exceeds 512 KiB (HTTP 413)
 * or cannot be serialized / parsed as a JSON object (HTTP 400).
 * Existing database rows are preserved untouched.
 */
export class RoomExtraValidationError extends Error {
  public readonly statusCode: 400 | 413;
  public readonly byteLength?: number;

  constructor(statusCode: 400 | 413, message: string, byteLength?: number) {
    super(message);
    this.name = 'RoomExtraValidationError';
    this.statusCode = statusCode;
    this.byteLength = byteLength;
  }
}

function validateRoomExtraStitchedMasters(
  roomExtraObj: Record<string, unknown>
): void {
  const rawMasters = roomExtraObj.stitchedMasters;
  if (rawMasters === undefined || rawMasters === null) {
    return;
  }
  if (typeof rawMasters !== 'object' || Array.isArray(rawMasters)) {
    throw new RoomExtraValidationError(
      400,
      'roomExtra.stitchedMasters must be a JSON object. Existing room data was preserved.'
    );
  }
  const masters = rawMasters as Record<string, unknown>;
  for (const key of ['master16x9', 'master9x16'] as const) {
    const entry = masters[key];
    if (entry === undefined || entry === null) {
      continue;
    }
    const url =
      typeof entry === 'object' && !Array.isArray(entry)
        ? (entry as Record<string, unknown>).url
        : undefined;
    if (!isSafeStitchedMasterUrl(url)) {
      throw new RoomExtraValidationError(
        400,
        `roomExtra.stitchedMasters.${key}.url must be a canonical /api/film/<projectId>/master/master-(16x9|9x16).mp4 path. Existing room data was preserved.`
      );
    }
  }
}

export function serializeAndValidateRoomExtra(roomExtra: unknown): string {
  if (roomExtra === undefined || roomExtra === null) {
    return '{}';
  }

  if (typeof roomExtra === 'string') {
    const byteLength = Buffer.byteLength(roomExtra, 'utf8');
    if (byteLength > MAX_ROOM_EXTRA_BYTES) {
      throw new RoomExtraValidationError(
        413,
        `roomExtra payload is ${byteLength} bytes (max ${MAX_ROOM_EXTRA_BYTES} bytes / 512 KiB). Existing room data was preserved.`,
        byteLength
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(roomExtra);
    } catch {
      throw new RoomExtraValidationError(
        400,
        'roomExtra string is not valid JSON. Existing room data was preserved.'
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new RoomExtraValidationError(
        400,
        'roomExtra JSON must represent a JSON object. Existing room data was preserved.'
      );
    }
    validateRoomExtraStitchedMasters(parsed as Record<string, unknown>);
    return roomExtra;
  }

  if (typeof roomExtra !== 'object' || Array.isArray(roomExtra)) {
    throw new RoomExtraValidationError(
      400,
      'roomExtra must be a serializable JSON object. Existing room data was preserved.'
    );
  }

  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(roomExtra);
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'unserializable value';
    throw new RoomExtraValidationError(
      400,
      `roomExtra could not be serialized to JSON (${reason}). Existing room data was preserved.`
    );
  }

  if (typeof serialized !== 'string') {
    throw new RoomExtraValidationError(
      400,
      'roomExtra could not be serialized to JSON. Existing room data was preserved.'
    );
  }

  const byteLength = Buffer.byteLength(serialized, 'utf8');
  if (byteLength > MAX_ROOM_EXTRA_BYTES) {
    throw new RoomExtraValidationError(
      413,
      `roomExtra payload is ${byteLength} bytes (max ${MAX_ROOM_EXTRA_BYTES} bytes / 512 KiB). Existing room data was preserved.`,
      byteLength
    );
  }

  validateRoomExtraStitchedMasters(roomExtra as Record<string, unknown>);

  return serialized;
}

/**
 * Thrown when a continuity sheet's imageUrl can't be stored as-is.
 * Never swap in a stock picture: the caller must surface this error.
 */
export class ContinuityImageRejectedError extends Error {
  public readonly entityId: string;

  constructor(entityId: string, reason: string) {
    super(`Image rejected for vault sheet "${entityId}": ${reason}`);
    this.name = 'ContinuityImageRejectedError';
    this.entityId = entityId;
  }
}

/**
 * Validates a continuity sheet imageUrl with zero substitution.
 * - Empty / missing -> '' (the UI shows an honest "No image yet" state).
 * - Site paths (/...), http(s) URLs, and small PNG/JPEG/WEBP data URLs are kept unchanged.
 * - Anything else throws ContinuityImageRejectedError naming the entity.
 */
export function validateContinuityImageUrl(val: unknown, entityId: string): string {
  if (val === undefined || val === null) return '';
  if (typeof val !== 'string') {
    throw new ContinuityImageRejectedError(entityId, 'imageUrl must be a string.');
  }
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_INLINE_IMAGE_URL_CHARS) {
    throw new ContinuityImageRejectedError(
      entityId,
      `imageUrl is ${trimmed.length} characters (max ${MAX_INLINE_IMAGE_URL_CHARS}). Upload the picture as a file instead of pasting it inline.`
    );
  }
  if (trimmed.startsWith('data:')) {
    if (!/^data:image\/(png|jpeg|webp)[;,]/i.test(trimmed)) {
      throw new ContinuityImageRejectedError(
        entityId,
        'Inline image type not allowed. Use PNG, JPEG, or WEBP.'
      );
    }
    return trimmed;
  }
  if (
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  ) {
    return trimmed;
  }
  throw new ContinuityImageRejectedError(
    entityId,
    'imageUrl must be a site path (/...), an http(s) URL, or a PNG/JPEG/WEBP data URL.'
  );
}

function sanitizeId(raw: unknown, prefix: string): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  const cleaned = str.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 128);
  return cleaned || `${prefix}_${Date.now()}`;
}

export class NorthBarnSqliteHubStore {
  public readonly dbPath: string;
  private readonly db: DatabaseSync;
  private readonly getJournalModeStmt: StatementSync;
  private readonly getForeignKeysStmt: StatementSync;
  private readonly getSchemaVersionStmt: StatementSync;
  private readonly verifyStrictTablesStmt: StatementSync;
  private readonly getStatusCountsStmt: StatementSync;
  private readonly upsertStudioRoomStmt: StatementSync;
  private readonly upsertContinuityEntityStmt: StatementSync;
  private readonly deleteContinuityEntityStmt: StatementSync;
  private readonly upsertAgentMemoryStmt: StatementSync;
  private readonly deleteAgentMemoryStmt: StatementSync;
  private readonly loadRoomsStmt: StatementSync;
  private readonly loadEntitiesStmt: StatementSync;
  private readonly loadMemoriesStmt: StatementSync;
  private readonly loadRoomsByStudioStmt: StatementSync;
  private readonly loadEntitiesByStudioStmt: StatementSync;
  private readonly loadMemoriesByStudioStmt: StatementSync;
  private cachedSchemaVersion: number | null = null;
  private cachedStrictTables: string[] | null = null;

  constructor(overridePath?: string) {
    this.dbPath = resolveNorthBarnDbPath(overridePath);
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.initializeSchema();

    this.getJournalModeStmt = this.db.prepare('PRAGMA journal_mode');
    this.getForeignKeysStmt = this.db.prepare('PRAGMA foreign_keys');
    this.getSchemaVersionStmt = this.db.prepare('PRAGMA schema_version');
    this.verifyStrictTablesStmt = this.db.prepare(
      `SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name IN ('studio_rooms', 'continuity_entities', 'agent_memories') ORDER BY name ASC`
    );

    this.getStatusCountsStmt = this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM studio_rooms) AS rooms,
        (SELECT COUNT(*) FROM continuity_entities) AS entities,
        (SELECT COUNT(*) FROM agent_memories) AS memories
    `);

    this.upsertStudioRoomStmt = this.db.prepare(`
      INSERT INTO studio_rooms (
        studio_id,
        project_title,
        kind_tag,
        active_stage,
        highest_approved_stage,
        director_mode,
        story_or_concept_text,
        locked_style_id,
        game_rule_fence,
        app_headline,
        app_primary_cta,
        room_extra_json,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(studio_id) DO UPDATE SET
        project_title = excluded.project_title,
        kind_tag = excluded.kind_tag,
        active_stage = excluded.active_stage,
        highest_approved_stage = excluded.highest_approved_stage,
        director_mode = excluded.director_mode,
        story_or_concept_text = excluded.story_or_concept_text,
        locked_style_id = excluded.locked_style_id,
        game_rule_fence = excluded.game_rule_fence,
        app_headline = excluded.app_headline,
        app_primary_cta = excluded.app_primary_cta,
        room_extra_json = excluded.room_extra_json,
        updated_at = excluded.updated_at
    `);

    this.upsertContinuityEntityStmt = this.db.prepare(`
      INSERT INTO continuity_entities (
        id,
        studio_id,
        kind,
        name,
        angle_label,
        description,
        reason_why,
        image_url,
        pinned_to_world_bible,
        source_label,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        studio_id = excluded.studio_id,
        kind = excluded.kind,
        name = excluded.name,
        angle_label = excluded.angle_label,
        description = excluded.description,
        reason_why = excluded.reason_why,
        image_url = excluded.image_url,
        pinned_to_world_bible = excluded.pinned_to_world_bible,
        source_label = excluded.source_label,
        updated_at = excluded.updated_at
    `);

    this.deleteContinuityEntityStmt = this.db.prepare(
      'DELETE FROM continuity_entities WHERE id = ?'
    );

    this.upsertAgentMemoryStmt = this.db.prepare(`
      INSERT INTO agent_memories (
        id,
        target_scope,
        kind,
        role,
        title,
        text,
        stage_context,
        pinned,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        target_scope = excluded.target_scope,
        kind = excluded.kind,
        role = excluded.role,
        title = excluded.title,
        text = excluded.text,
        stage_context = excluded.stage_context,
        pinned = excluded.pinned,
        updated_at = excluded.updated_at
    `);

    this.deleteAgentMemoryStmt = this.db.prepare(
      'DELETE FROM agent_memories WHERE id = ?'
    );

    this.loadRoomsStmt = this.db.prepare(
      'SELECT * FROM studio_rooms ORDER BY studio_id ASC'
    );
    this.loadEntitiesStmt = this.db.prepare(
      'SELECT * FROM continuity_entities ORDER BY updated_at DESC LIMIT 200'
    );
    this.loadMemoriesStmt = this.db.prepare(
      'SELECT * FROM agent_memories ORDER BY updated_at ASC LIMIT 300'
    );

    this.loadRoomsByStudioStmt = this.db.prepare(
      'SELECT * FROM studio_rooms WHERE studio_id = ?'
    );
    this.loadEntitiesByStudioStmt = this.db.prepare(
      'SELECT * FROM continuity_entities WHERE studio_id = ? ORDER BY updated_at DESC LIMIT 200'
    );
    this.loadMemoriesByStudioStmt = this.db.prepare(
      'SELECT * FROM agent_memories WHERE target_scope = ? ORDER BY updated_at ASC LIMIT 300'
    );
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS studio_rooms (
        studio_id TEXT PRIMARY KEY CHECK (studio_id IN ('film', 'game', 'app')),
        project_title TEXT NOT NULL,
        kind_tag TEXT NOT NULL,
        active_stage INTEGER NOT NULL CHECK (active_stage >= 1 AND active_stage <= 10),
        highest_approved_stage INTEGER NOT NULL CHECK (highest_approved_stage >= 0 AND highest_approved_stage <= 10),
        director_mode TEXT NOT NULL CHECK (director_mode IN ('co_direct', 'one_shot')),
        story_or_concept_text TEXT NOT NULL,
        locked_style_id TEXT NOT NULL,
        game_rule_fence TEXT NOT NULL CHECK (game_rule_fence IN ('standard', 'hbhl_sim', 'pure_beef')),
        app_headline TEXT NOT NULL,
        app_primary_cta TEXT NOT NULL,
        room_extra_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS continuity_entities (
        id TEXT PRIMARY KEY,
        studio_id TEXT NOT NULL CHECK (studio_id IN ('film', 'game', 'app')),
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        angle_label TEXT NOT NULL,
        description TEXT NOT NULL,
        reason_why TEXT NOT NULL,
        image_url TEXT NOT NULL,
        pinned_to_world_bible INTEGER NOT NULL CHECK (pinned_to_world_bible IN (0, 1)),
        source_label TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_continuity_entities_studio
        ON continuity_entities (studio_id, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_continuity_entities_updated_at
        ON continuity_entities (updated_at DESC);

      CREATE TABLE IF NOT EXISTS agent_memories (
        id TEXT PRIMARY KEY,
        target_scope TEXT NOT NULL CHECK (target_scope IN ('hub', 'film', 'game', 'app')),
        kind TEXT NOT NULL CHECK (kind IN ('rule', 'note', 'chat_turn')),
        role TEXT NOT NULL CHECK (role IN ('user', 'jarvis')),
        title TEXT NOT NULL,
        text TEXT NOT NULL,
        stage_context INTEGER NOT NULL,
        pinned INTEGER NOT NULL CHECK (pinned IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;

      CREATE INDEX IF NOT EXISTS idx_agent_memories_scope
        ON agent_memories (target_scope, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_agent_memories_updated_at
        ON agent_memories (updated_at ASC);
    `);
  }

  private readLivePragmas(): {
    journalMode: string;
    foreignKeysEnabled: boolean;
  } {
    const jmRow = this.getJournalModeStmt.get();
    const fkRow = this.getForeignKeysStmt.get();
    const rawJournalMode = jmRow?.journal_mode;
    const journalMode =
      typeof rawJournalMode === 'string' && rawJournalMode.trim().length > 0
        ? rawJournalMode.trim().toLowerCase()
        : 'unknown';
    const rawForeignKeys = fkRow?.foreign_keys;
    const foreignKeysEnabled =
      rawForeignKeys !== undefined &&
      rawForeignKeys !== null &&
      Number(rawForeignKeys) === 1;
    return { journalMode, foreignKeysEnabled };
  }

  public getStatus(): SqliteHubStatus {
    const countsRow = this.getStatusCountsStmt.get();
    const roomsCount = Number(countsRow?.rooms ?? 0);
    const entitiesCount = Number(countsRow?.entities ?? 0);
    const memoriesCount = Number(countsRow?.memories ?? 0);
    const { journalMode, foreignKeysEnabled } = this.readLivePragmas();
    const verifiedStrictSet = new Set(this.verifyStrictTablesInSchema());
    const strictTables = [
      'studio_rooms',
      'continuity_entities',
      'agent_memories',
    ].filter((tableName) => verifiedStrictSet.has(tableName));

    return {
      engine: 'node:sqlite',
      dbPath: this.dbPath,
      runpodTargetDbPath: RUNPOD_DEFAULT_DB_PATH,
      journalMode,
      foreignKeysEnabled,
      strictTables,
      counts: {
        rooms: roomsCount,
        entities: entitiesCount,
        memories: memoriesCount,
        total: roomsCount + entitiesCount + memoriesCount,
      },
    };
  }

  public verifyStrictTablesInSchema(): string[] {
    const schemaRow = this.getSchemaVersionStmt.get();
    const rawVersion = schemaRow?.schema_version;
    const hasValidSchemaVersion =
      typeof rawVersion === 'number' && Number.isFinite(rawVersion);

    if (
      hasValidSchemaVersion &&
      this.cachedSchemaVersion === rawVersion &&
      this.cachedStrictTables !== null
    ) {
      return [...this.cachedStrictTables];
    }

    const rows = this.verifyStrictTablesStmt.all();
    const verified = rows
      .filter((r) => /\bSTRICT\s*$/i.test(String(r.sql ?? '').trim()))
      .map((r) => String(r.name));

    if (hasValidSchemaVersion) {
      this.cachedSchemaVersion = rawVersion;
      this.cachedStrictTables = verified;
    }

    return [...verified];
  }

  public upsertStudioRoom(input: {
    studioId: unknown;
    projectTitle?: unknown;
    kindTag?: unknown;
    activeStage?: unknown;
    highestApprovedStage?: unknown;
    directorMode?: unknown;
    storyOrConceptText?: unknown;
    lockedStyleId?: unknown;
    gameRuleFence?: unknown;
    appHeadline?: unknown;
    appPrimaryCta?: unknown;
    roomExtra?: unknown;
  }): SqliteStudioRoomRecord {
    const studioId = parseStudioId(input.studioId, 'studioId');
    const activeStage = parseActiveStage(input.activeStage, 'activeStage', {
      defaultValue: 1,
    });
    const highestApprovedStage = parseHighestApprovedStage(
      input.highestApprovedStage,
      'highestApprovedStage',
      { defaultValue: 0 }
    );
    const directorMode = parseDirectorMode(input.directorMode, 'directorMode', {
      defaultValue: 'co_direct',
    });
    const gameRuleFence = parseGameRuleFence(
      input.gameRuleFence,
      'gameRuleFence',
      { defaultValue: 'standard' }
    );

    const roomExtraJson = serializeAndValidateRoomExtra(input.roomExtra);

    const updatedAt = new Date().toISOString();
    const record: SqliteStudioRoomRecord = {
      studioId,
      projectTitle: clampStr(input.projectTitle, 180, 'Untitled NorthBarn Project'),
      kindTag: clampStr(input.kindTag, 120, 'Studio Project'),
      activeStage,
      highestApprovedStage,
      directorMode,
      storyOrConceptText: clampStr(input.storyOrConceptText, 12000, ''),
      lockedStyleId: clampStr(input.lockedStyleId, 120, 'mythic_oil'),
      gameRuleFence,
      appHeadline: clampStr(input.appHeadline, 240, ''),
      appPrimaryCta: clampStr(input.appPrimaryCta, 120, ''),
      roomExtraJson,
      updatedAt,
    };

    this.upsertStudioRoomStmt.run(
      record.studioId,
      record.projectTitle,
      record.kindTag,
      record.activeStage,
      record.highestApprovedStage,
      record.directorMode,
      record.storyOrConceptText,
      record.lockedStyleId,
      record.gameRuleFence,
      record.appHeadline,
      record.appPrimaryCta,
      record.roomExtraJson,
      record.updatedAt
    );

    return record;
  }

  public upsertContinuityEntity(input: {
    id?: unknown;
    studioId: unknown;
    kind?: unknown;
    name?: unknown;
    angleLabel?: unknown;
    description?: unknown;
    reasonWhy?: unknown;
    imageUrl?: unknown;
    pinnedToWorldBible?: unknown;
    sourceLabel?: unknown;
  }): SqliteContinuityEntityRecord {
    const studioId = parseStudioId(input.studioId, 'studioId');
    const kind: ValidContinuityEntityKind = parseContinuityEntityKind(
      input.kind,
      'kind',
      { defaultValue: 'character' }
    );
    const id = sanitizeId(input.id, `vault_${studioId}`);
    const updatedAt = new Date().toISOString();
    const imageUrl = validateContinuityImageUrl(input.imageUrl, id);

    const record: SqliteContinuityEntityRecord = {
      id,
      studioId,
      kind,
      name: clampStr(input.name, 160, 'Saved Continuity Sheet'),
      angleLabel: clampStr(input.angleLabel, 80, 'Front'),
      description: clampStr(input.description, 4000, ''),
      reasonWhy: clampStr(input.reasonWhy, 2000, ''),
      imageUrl,
      pinnedToWorldBible: Boolean(input.pinnedToWorldBible),
      sourceLabel: clampStr(input.sourceLabel, 80, 'SQLite Vault'),
      updatedAt,
    };

    this.upsertContinuityEntityStmt.run(
      record.id,
      record.studioId,
      record.kind,
      record.name,
      record.angleLabel,
      record.description,
      record.reasonWhy,
      record.imageUrl,
      record.pinnedToWorldBible ? 1 : 0,
      record.sourceLabel,
      record.updatedAt
    );

    return record;
  }

  /**
   * All-or-nothing batch save: if any sheet is rejected (bad image, bad studioId),
   * nothing in the batch is written and the error names the failing entity.
   */
  public upsertContinuityEntitiesBatch(
    inputs: Array<Parameters<NorthBarnSqliteHubStore['upsertContinuityEntity']>[0]>
  ): SqliteContinuityEntityRecord[] {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const saved = inputs.map((input) => this.upsertContinuityEntity(input));
      this.db.exec('COMMIT');
      return saved;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public deleteContinuityEntity(id: string): boolean {
    const cleanId = sanitizeId(id, 'none');
    const res = this.deleteContinuityEntityStmt.run(cleanId);
    return Number(res.changes) > 0;
  }

  public upsertAgentMemory(input: {
    id?: unknown;
    targetScope?: unknown;
    kind?: unknown;
    role?: unknown;
    title?: unknown;
    text?: unknown;
    stageContext?: unknown;
    pinned?: unknown;
    createdAt?: unknown;
  }): SqliteAgentMemoryRecord {
    const targetScope = parseStudioScope(input.targetScope, 'targetScope', {
      defaultValue: 'hub',
    });

    const kind = parseMemoryKind(input.kind, 'kind', {
      defaultValue: 'note',
    });

    const role = parseMemoryRole(input.role, 'role', {
      defaultValue: 'user',
    });

    const id = sanitizeId(input.id, `mem_${targetScope}`);
    const nowIso = new Date().toISOString();
    const createdAt = clampStr(input.createdAt, 64, nowIso);
    const stageContext = parseStageContext(input.stageContext, 'stageContext', {
      defaultValue: 1,
    });

    const record: SqliteAgentMemoryRecord = {
      id,
      targetScope,
      kind,
      role,
      title: clampStr(input.title, 180, 'Studio Memory'),
      text: clampStr(input.text, 16000, ''),
      stageContext,
      pinned: Boolean(input.pinned),
      createdAt,
      updatedAt: nowIso,
    };

    this.upsertAgentMemoryStmt.run(
      record.id,
      record.targetScope,
      record.kind,
      record.role,
      record.title,
      record.text,
      record.stageContext,
      record.pinned ? 1 : 0,
      record.createdAt,
      record.updatedAt
    );

    return record;
  }

  public deleteAgentMemory(id: string): boolean {
    const cleanId = sanitizeId(id, 'none');
    const res = this.deleteAgentMemoryStmt.run(cleanId);
    return Number(res.changes) > 0;
  }

  public loadSnapshot(studioId?: unknown): SqliteHubSnapshot {
    const filteredStudioId =
      studioId !== undefined ? parseStudioId(studioId, 'studioId') : undefined;

    const roomRows = filteredStudioId
      ? this.loadRoomsByStudioStmt.all(filteredStudioId)
      : this.loadRoomsStmt.all();
    const entityRows = filteredStudioId
      ? this.loadEntitiesByStudioStmt.all(filteredStudioId)
      : this.loadEntitiesStmt.all();
    const memoryRows = filteredStudioId
      ? this.loadMemoriesByStudioStmt.all(filteredStudioId)
      : this.loadMemoriesStmt.all();

    const rooms: SqliteStudioRoomRecord[] = roomRows.map((r) => ({
      studioId: String(r.studio_id) as PersistedStudioId,
      projectTitle: String(r.project_title),
      kindTag: String(r.kind_tag),
      activeStage: Number(r.active_stage),
      highestApprovedStage: Number(r.highest_approved_stage),
      directorMode:
        String(r.director_mode) === 'one_shot' ? 'one_shot' : 'co_direct',
      storyOrConceptText: String(r.story_or_concept_text),
      lockedStyleId: String(r.locked_style_id),
      gameRuleFence:
        r.game_rule_fence === 'hbhl_sim' || r.game_rule_fence === 'pure_beef'
          ? (r.game_rule_fence as 'hbhl_sim' | 'pure_beef')
          : 'standard',
      appHeadline: String(r.app_headline),
      appPrimaryCta: String(r.app_primary_cta),
      roomExtraJson: String(r.room_extra_json || '{}'),
      updatedAt: String(r.updated_at),
    }));

    const entities: SqliteContinuityEntityRecord[] = entityRows.map((e) => ({
      id: String(e.id),
      studioId: String(e.studio_id) as PersistedStudioId,
      kind: String(e.kind),
      name: String(e.name),
      angleLabel: String(e.angle_label),
      description: String(e.description),
      reasonWhy: String(e.reason_why),
      imageUrl: String(e.image_url),
      pinnedToWorldBible: Number(e.pinned_to_world_bible) === 1,
      sourceLabel: String(e.source_label),
      updatedAt: String(e.updated_at),
    }));

    const memories: SqliteAgentMemoryRecord[] = memoryRows.map((m) => ({
      id: String(m.id),
      targetScope: String(m.target_scope) as PersistedScopeId,
      kind: String(m.kind) as PersistedMemoryKind,
      role: String(m.role) === 'jarvis' ? 'jarvis' : 'user',
      title: String(m.title),
      text: String(m.text),
      stageContext: Number(m.stage_context),
      pinned: Number(m.pinned) === 1,
      createdAt: String(m.created_at),
      updatedAt: String(m.updated_at),
    }));

    return {
      status: this.getStatus(),
      rooms,
      entities,
      memories,
    };
  }

  public close(): void {
    this.db.close();
  }
}

let _singletonStore: NorthBarnSqliteHubStore | null = null;

export function getSharedNorthBarnSqliteStore(): NorthBarnSqliteHubStore {
  if (!_singletonStore) {
    _singletonStore = new NorthBarnSqliteHubStore();
  }
  return _singletonStore;
}
