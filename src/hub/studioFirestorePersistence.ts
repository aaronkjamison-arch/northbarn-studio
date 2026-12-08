import { getApps, initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  IsolatedStudioId,
  IsolatedStudioRoomState,
  JarvisScopeId,
  NorthBarnMultiStudioState,
  PermanentStudioNote,
  StudioChatEntry,
  VaultEntitySheet,
} from './northBarnStudioStore';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testFirestoreConnectionOnce(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

const knownExistingDocPaths = new Set<string>();
let cachedKnownPathsUid: string | null = null;

function ensureKnownPathsForUid(uid: string): void {
  if (cachedKnownPathsUid !== uid) {
    knownExistingDocPaths.clear();
    cachedKnownPathsUid = uid;
  }
}

export function subscribeToFirebaseAuthReady(
  onReady: (user: User | null) => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      ensureKnownPathsForUid(user.uid);
    } else {
      knownExistingDocPaths.clear();
      cachedKnownPathsUid = null;
    }
    onReady(user);
  });
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

function isNotFoundFirestoreError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: string }).code;
  return code === 'not-found' || code === 'firestore/not-found';
}

function clampString(val: string, minLen: number, maxLen: number, fallback = 'Untitled'): string {
  const trimmed = (val ?? '').trim();
  if (trimmed.length < minLen) return fallback.slice(0, maxLen);
  return trimmed.slice(0, maxLen);
}

/**
 * Persists a studio room's front-to-back stage blueprint to `/studioRooms/{uid}_{studioId}`.
 * Strictly adheres to `firebase-blueprint.json` bounds and uses `updateDoc` when the doc exists.
 */
export async function saveStudioRoomBlueprintToFirestore(
  room: IsolatedStudioRoomState
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  ensureKnownPathsForUid(user.uid);

  const roomId = `${user.uid}_${room.studioId}`;
  const path = `studioRooms/${roomId}`;
  const roomRef = doc(db, 'studioRooms', roomId);

  const mutableFields = {
    projectTitle: clampString(room.projectTitle, 1, 120, 'North Barn Project'),
    kindTag: clampString(room.kindTag, 1, 64, 'Studio Build'),
    activeStage: Math.max(1, Math.min(7, Math.round(room.activeStage))),
    highestApprovedStage: Math.max(
      0,
      Math.min(7, Math.round(room.highestApprovedStage))
    ),
    directorMode: room.directorMode === 'one_shot' ? 'one_shot' : 'co_direct',
    storyOrConceptText: clampString(
      room.storyOrConceptText,
      1,
      4000,
      'Project concept blueprint.'
    ),
    lockedStyleId: clampString(room.lockedStyleId, 1, 80, 'default_style'),
    gameRuleFence: ['standard', 'hbhl_sim', 'pure_beef'].includes(
      room.gameRuleFence
    )
      ? room.gameRuleFence
      : 'standard',
    appHeadline: (room.appHeadline ?? '').slice(0, 160),
    appPrimaryCta: (room.appPrimaryCta ?? '').slice(0, 80),
    updatedAt: serverTimestamp(),
  };

  let existsSnap = knownExistingDocPaths.has(path);
  if (!existsSnap) {
    try {
      const snap = await getDoc(roomRef);
      existsSnap = snap.exists();
      if (existsSnap) knownExistingDocPaths.add(path);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  try {
    if (existsSnap) {
      try {
        await updateDoc(roomRef, mutableFields);
      } catch (updateErr) {
        if (isNotFoundFirestoreError(updateErr)) {
          knownExistingDocPaths.delete(path);
          await setDoc(roomRef, {
            ownerId: user.uid,
            studioId: room.studioId,
            ...mutableFields,
            createdAt: serverTimestamp(),
          });
        } else {
          throw updateErr;
        }
      }
    } else {
      await setDoc(roomRef, {
        ownerId: user.uid,
        studioId: room.studioId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
    knownExistingDocPaths.add(path);
    return true;
  } catch (error) {
    handleFirestoreError(
      error,
      existsSnap ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }
}

/**
 * Persists a character, scene, prop, menu, or SVG vector reference sheet into
 * `/studioRooms/{uid}_{studioId}/continuityEntities/{entityId}`.
 * Never writes base64 blobs > 500 chars to keep documents compact and quota-efficient.
 */
export async function saveContinuityEntityToFirestore(
  studioId: IsolatedStudioId,
  entity: VaultEntitySheet
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  ensureKnownPathsForUid(user.uid);

  const roomId = `${user.uid}_${studioId}`;
  const entityId = sanitizeDocId(entity.id);
  const path = `studioRooms/${roomId}/continuityEntities/${entityId}`;
  const entRef = doc(db, 'studioRooms', roomId, 'continuityEntities', entityId);

  // Compact URL guard: never store raw data:image base64 strings inside Firestore
  const safeImageUrl = entity.imageUrl.startsWith('data:')
    ? '/src/assets/images/starlight_clearing_hero_1796693436652.jpg'
    : entity.imageUrl.slice(0, 500);

  const mutableFields = {
    kind: ['character', 'place', 'prop', 'vector'].includes(entity.kind)
      ? entity.kind
      : 'prop',
    name: clampString(entity.name, 1, 100, 'Reference Sheet'),
    angleLabel: clampString(entity.angleLabel, 1, 80, 'Front'),
    description: (entity.description ?? '').slice(0, 600),
    reasonWhy: (entity.reasonWhy ?? '').slice(0, 400),
    imageUrl: safeImageUrl,
    pinnedToWorldBible: Boolean(entity.pinnedToWorldBible),
    updatedAt: serverTimestamp(),
  };

  let existsSnap = knownExistingDocPaths.has(path);
  if (!existsSnap) {
    try {
      const snap = await getDoc(entRef);
      existsSnap = snap.exists();
      if (existsSnap) knownExistingDocPaths.add(path);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  try {
    if (existsSnap) {
      try {
        await updateDoc(entRef, mutableFields);
      } catch (updateErr) {
        if (isNotFoundFirestoreError(updateErr)) {
          knownExistingDocPaths.delete(path);
          await setDoc(entRef, {
            ownerId: user.uid,
            roomId,
            studioId,
            ...mutableFields,
            createdAt: serverTimestamp(),
          });
        } else {
          throw updateErr;
        }
      }
    } else {
      await setDoc(entRef, {
        ownerId: user.uid,
        roomId,
        studioId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
    knownExistingDocPaths.add(path);
    return true;
  } catch (error) {
    handleFirestoreError(
      error,
      existsSnap ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }
}

/**
 * Saves a persistent Jarvis memory, permanent operational rule, or scoped chat turn
 * to `/agentMemories/{memoryId}` so each studio's Jarvis remembers decisions across sessions.
 */
export async function saveAgentMemoryToFirestore(params: {
  id: string;
  targetScope: JarvisScopeId;
  kind: 'rule' | 'note' | 'chat_turn';
  role: 'user' | 'jarvis' | 'director';
  title: string;
  text: string;
  stageContext: number;
  pinned: boolean;
}): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  ensureKnownPathsForUid(user.uid);

  const memoryId = `${user.uid}_${sanitizeDocId(params.id)}`;
  const path = `agentMemories/${memoryId}`;
  const memRef = doc(db, 'agentMemories', memoryId);

  let existsSnap = knownExistingDocPaths.has(path);
  if (!existsSnap) {
    try {
      const snap = await getDoc(memRef);
      existsSnap = snap.exists();
      if (existsSnap) knownExistingDocPaths.add(path);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  const cleanTitle = clampString(params.title, 1, 120, 'Studio Memory');
  const cleanText = clampString(params.text, 1, 2000, 'Saved studio rule.');
  const cleanStage = Math.max(
    1,
    Math.min(7, Math.round(params.stageContext || 1))
  );

  try {
    if (existsSnap) {
      try {
        await updateDoc(memRef, {
          title: cleanTitle,
          text: cleanText,
          pinned: Boolean(params.pinned),
          stageContext: cleanStage,
          updatedAt: serverTimestamp(),
        });
      } catch (updateErr) {
        if (isNotFoundFirestoreError(updateErr)) {
          knownExistingDocPaths.delete(path);
          await setDoc(memRef, {
            ownerId: user.uid,
            targetScope: params.targetScope,
            kind: params.kind,
            role: params.role,
            title: cleanTitle,
            text: cleanText,
            stageContext: cleanStage,
            pinned: Boolean(params.pinned),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          throw updateErr;
        }
      }
    } else {
      await setDoc(memRef, {
        ownerId: user.uid,
        targetScope: params.targetScope,
        kind: params.kind,
        role: params.role,
        title: cleanTitle,
        text: cleanText,
        stageContext: cleanStage,
        pinned: Boolean(params.pinned),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    knownExistingDocPaths.add(path);
    return true;
  } catch (error) {
    handleFirestoreError(
      error,
      existsSnap ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }
}

export async function deleteAgentMemoryFromFirestore(id: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  ensureKnownPathsForUid(user.uid);
  const memoryId = `${user.uid}_${sanitizeDocId(id)}`;
  const path = `agentMemories/${memoryId}`;
  const memRef = doc(db, 'agentMemories', memoryId);

  try {
    if (!knownExistingDocPaths.has(path)) {
      const snap = await getDoc(memRef);
      if (!snap.exists()) return;
    }
    await deleteDoc(memRef);
    knownExistingDocPaths.delete(path);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * One-time bounded hydrate on login (`limit(50)` per query, zero unbounded scans or loops).
 * Merges persisted studio blueprints, continuity entities, permanent rules, and Jarvis chat turns.
 */
export async function loadAllPersistedStudioState(
  baseState: NorthBarnMultiStudioState
): Promise<{
  hydratedState: NorthBarnMultiStudioState;
  loadedDocsCount: number;
}> {
  const user = auth.currentUser;
  if (!user) {
    return { hydratedState: baseState, loadedDocsCount: 0 };
  }
  ensureKnownPathsForUid(user.uid);

  const uid = user.uid;
  let loadedDocsCount = 0;
  const nextStudios = structuredClone(baseState.studios);

  // 1. Hydrate studioRooms blueprints owned by this user
  try {
    const roomsQ = query(
      collection(db, 'studioRooms'),
      where('ownerId', '==', uid),
      limit(10)
    );
    const roomsSnap = await getDocs(roomsQ);
    for (const docSnap of roomsSnap.docs) {
      knownExistingDocPaths.add(`studioRooms/${docSnap.id}`);
      const d = docSnap.data();
      const sId = d.studioId as IsolatedStudioId;
      if (sId === 'film' || sId === 'game' || sId === 'app') {
        loadedDocsCount += 1;
        nextStudios[sId] = {
          ...nextStudios[sId],
          projectTitle: String(d.projectTitle || nextStudios[sId].projectTitle),
          kindTag: String(d.kindTag || nextStudios[sId].kindTag),
          activeStage: Number(d.activeStage) || 1,
          highestApprovedStage: Number(d.highestApprovedStage) || 0,
          directorMode:
            d.directorMode === 'one_shot' ? 'one_shot' : 'co_direct',
          storyOrConceptText: String(
            d.storyOrConceptText || nextStudios[sId].storyOrConceptText
          ),
          lockedStyleId: String(
            d.lockedStyleId || nextStudios[sId].lockedStyleId
          ),
          gameRuleFence:
            d.gameRuleFence === 'hbhl_sim' || d.gameRuleFence === 'pure_beef'
              ? d.gameRuleFence
              : 'standard',
          appHeadline: String(d.appHeadline ?? nextStudios[sId].appHeadline),
          appPrimaryCta: String(
            d.appPrimaryCta ?? nextStudios[sId].appPrimaryCta
          ),
        };

        // Load continuityEntities subcollection for this existing room
        const roomId = docSnap.id;
        const entPath = `studioRooms/${roomId}/continuityEntities`;
        try {
          const entQ = query(
            collection(db, 'studioRooms', roomId, 'continuityEntities'),
            where('ownerId', '==', uid),
            limit(30)
          );
          const entSnap = await getDocs(entQ);
          if (!entSnap.empty) {
            const loadedEntities: VaultEntitySheet[] = entSnap.docs.map((e) => {
              knownExistingDocPaths.add(
                `studioRooms/${roomId}/continuityEntities/${e.id}`
              );
              const ed = e.data();
              loadedDocsCount += 1;
              return {
                id: e.id,
                studioId: sId,
                kind: (ed.kind as VaultEntitySheet['kind']) || 'prop',
                name: String(ed.name || 'Saved Sheet'),
                angleLabel: String(ed.angleLabel || 'Front'),
                description: String(ed.description || ''),
                reasonWhy: String(ed.reasonWhy || ''),
                imageUrl: String(
                  ed.imageUrl ||
                    '/src/assets/images/starlight_clearing_hero_1796693436652.jpg'
                ),
                pinnedToWorldBible: Boolean(ed.pinnedToWorldBible),
                sourceLabel: 'Cloud Memory',
              };
            });
            // Merge with seed entities by id
            const seen = new Set(loadedEntities.map((x) => x.id));
            nextStudios[sId].vaultEntities = [
              ...loadedEntities,
              ...nextStudios[sId].vaultEntities.filter((x) => !seen.has(x.id)),
            ];
          }
        } catch (entErr) {
          handleFirestoreError(entErr, OperationType.LIST, entPath);
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'studioRooms');
  }

  // 2. Hydrate persistent agentMemories (rules, notes, and scoped chat turns)
  let nextNotes = [...baseState.permanentNotes];
  let nextHubChat = [...baseState.hubChatLog];

  try {
    const memQ = query(
      collection(db, 'agentMemories'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const memSnap = await getDocs(memQ);
    if (!memSnap.empty) {
      const persistedRules: PermanentStudioNote[] = [];
      for (const mDoc of memSnap.docs) {
        knownExistingDocPaths.add(`agentMemories/${mDoc.id}`);
        const md = mDoc.data();
        loadedDocsCount += 1;
        const scope = (md.targetScope as JarvisScopeId) || 'hub';
        if (md.kind === 'chat_turn') {
          const entry: StudioChatEntry = {
            id: mDoc.id,
            role: md.role === 'user' ? 'user' : 'jarvis',
            text: String(md.text || ''),
            stageContext: Number(md.stageContext) || 1,
            timestamp: 'Saved Memory',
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
          const rawId = mDoc.id.startsWith(`${uid}_`)
            ? mDoc.id.slice(uid.length + 1)
            : mDoc.id;
          persistedRules.push({
            id: rawId,
            targetScope: scope,
            kind: md.kind === 'rule' ? 'rule' : 'note',
            title: String(md.title || 'Studio Rule'),
            text: String(md.text || ''),
            pinned: Boolean(md.pinned),
            createdAt: 'Cloud Memory',
          });
        }
      }
      const seenNoteIds = new Set(persistedRules.map((r) => r.id));
      nextNotes = [
        ...persistedRules,
        ...nextNotes.filter((n) => !seenNoteIds.has(n.id)),
      ];
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'agentMemories');
  }

  return {
    hydratedState: {
      ...baseState,
      permanentNotes: nextNotes,
      hubChatLog: nextHubChat,
      studios: nextStudios,
    },
    loadedDocsCount,
  };
}
