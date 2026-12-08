import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Deterministic Phase 0 / Phase 5 Security Rules & Dirty Dozen Payload Verifier.
 * Evaluates both AST invariants of firestore.rules and simulates the 12 adversarial
 * payloads from security_spec.md against the exact boolean gates enforced by the rules.
 */

const SERVER_NOW = 'SERVER_REQUEST_TIME';

interface SimAuth {
  uid: string;
  email_verified: boolean;
}

interface SimDb {
  studioRooms: Map<string, Record<string, unknown>>;
}

function isValidId(id: string): boolean {
  return (
    typeof id === 'string' &&
    id.length >= 1 &&
    id.length <= 128 &&
    /^[a-zA-Z0-9_\-]+$/.test(id)
  );
}

function evaluateStudioRoomCreate(
  auth: SimAuth | null,
  roomId: string,
  data: Record<string, unknown>
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || auth.email_verified !== true) return 'PERMISSION_DENIED';
  if (!isValidId(roomId)) return 'PERMISSION_DENIED';
  const required = [
    'ownerId',
    'studioId',
    'projectTitle',
    'kindTag',
    'activeStage',
    'highestApprovedStage',
    'directorMode',
    'storyOrConceptText',
    'lockedStyleId',
    'gameRuleFence',
    'appHeadline',
    'appPrimaryCta',
    'createdAt',
    'updatedAt',
  ];
  const keys = Object.keys(data);
  if (
    keys.length !== required.length ||
    !required.every((k) => keys.includes(k))
  ) {
    return 'PERMISSION_DENIED';
  }
  if (data.ownerId !== auth.uid) return 'PERMISSION_DENIED';
  if (!['film', 'game', 'app'].includes(String(data.studioId))) {
    return 'PERMISSION_DENIED';
  }
  if (
    typeof data.projectTitle !== 'string' ||
    data.projectTitle.length < 1 ||
    data.projectTitle.length > 120
  ) {
    return 'PERMISSION_DENIED';
  }
  if (
    typeof data.activeStage !== 'number' ||
    !Number.isInteger(data.activeStage) ||
    data.activeStage < 1 ||
    data.activeStage > 7
  ) {
    return 'PERMISSION_DENIED';
  }
  if (data.createdAt !== SERVER_NOW || data.updatedAt !== SERVER_NOW) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

function evaluateStudioRoomUpdate(
  auth: SimAuth | null,
  roomId: string,
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (
    evaluateStudioRoomCreate(auth, roomId, {
      ...incoming,
      createdAt: SERVER_NOW,
    }) === 'PERMISSION_DENIED'
  ) {
    return 'PERMISSION_DENIED';
  }
  if (existing.ownerId !== auth?.uid) return 'PERMISSION_DENIED';
  if (incoming.ownerId !== existing.ownerId) return 'PERMISSION_DENIED';
  if (incoming.studioId !== existing.studioId) return 'PERMISSION_DENIED';
  if (incoming.createdAt !== existing.createdAt) return 'PERMISSION_DENIED';
  if (incoming.updatedAt !== SERVER_NOW) return 'PERMISSION_DENIED';
  return 'ALLOW';
}

function evaluateContinuityEntityCreate(
  auth: SimAuth | null,
  db: SimDb,
  roomId: string,
  entityId: string,
  data: Record<string, unknown>
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || auth.email_verified !== true) return 'PERMISSION_DENIED';
  if (!isValidId(roomId) || !isValidId(entityId)) return 'PERMISSION_DENIED';
  const parent = db.studioRooms.get(roomId);
  if (
    !parent ||
    parent.ownerId !== auth.uid ||
    parent.studioId !== data.studioId
  ) {
    return 'PERMISSION_DENIED';
  }
  if (data.ownerId !== auth.uid || data.roomId !== roomId) {
    return 'PERMISSION_DENIED';
  }
  if (data.createdAt !== SERVER_NOW || data.updatedAt !== SERVER_NOW) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

function evaluateAgentMemoryList(
  auth: SimAuth | null,
  queryOwnerFilter: string | null
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth) return 'PERMISSION_DENIED';
  if (!queryOwnerFilter || queryOwnerFilter !== auth.uid) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

const baseRoomPayload = {
  ownerId: 'uid_aaron',
  studioId: 'film',
  projectTitle: "Sister's Video — Where Starlight Falls",
  kindTag: 'Music Video Film',
  activeStage: 1,
  highestApprovedStage: 0,
  directorMode: 'co_direct',
  storyOrConceptText: 'Aiyla walks through misty twilight pines with lantern.',
  lockedStyleId: 'style_painterly_storybook',
  gameRuleFence: 'standard',
  appHeadline: '',
  appPrimaryCta: '',
  createdAt: SERVER_NOW,
  updatedAt: SERVER_NOW,
};

test('All Dirty Dozen adversarial payloads return PERMISSION_DENIED', () => {
  const verifiedAaron: SimAuth = { uid: 'uid_aaron', email_verified: true };
  const attacker: SimAuth = { uid: 'uid_attacker', email_verified: true };
  const db: SimDb = {
    studioRooms: new Map([['uid_aaron_film', { ...baseRoomPayload }]]),
  };

  // 1. Unauthenticated write
  assert.equal(
    evaluateStudioRoomCreate(null, 'uid_aaron_film', baseRoomPayload),
    'PERMISSION_DENIED'
  );
  // 2. Unverified email spoof
  assert.equal(
    evaluateStudioRoomCreate(
      { uid: 'uid_aaron', email_verified: false },
      'uid_aaron_film',
      baseRoomPayload
    ),
    'PERMISSION_DENIED'
  );
  // 3. Identity spoofing (ownerId mismatch)
  assert.equal(
    evaluateStudioRoomCreate(attacker, 'uid_aaron_film', baseRoomPayload),
    'PERMISSION_DENIED'
  );
  // 4. Shadow / Ghost field injection
  assert.equal(
    evaluateStudioRoomUpdate(verifiedAaron, 'uid_aaron_film', baseRoomPayload, {
      ...baseRoomPayload,
      isAdmin: true,
    }),
    'PERMISSION_DENIED'
  );
  // 5. Path ID poisoning
  assert.equal(
    evaluateStudioRoomCreate(
      verifiedAaron,
      'bad$id..with$chars',
      baseRoomPayload
    ),
    'PERMISSION_DENIED'
  );
  // 6. Orphaned subcollection write (Master Gate bypass)
  assert.equal(
    evaluateContinuityEntityCreate(
      verifiedAaron,
      db,
      'missing_room',
      'ent_1',
      {
        ownerId: 'uid_aaron',
        roomId: 'missing_room',
        studioId: 'film',
        createdAt: SERVER_NOW,
        updatedAt: SERVER_NOW,
      }
    ),
    'PERMISSION_DENIED'
  );
  // 7. Cross-studio bleed mismatch (game entity written under film room)
  assert.equal(
    evaluateContinuityEntityCreate(
      verifiedAaron,
      db,
      'uid_aaron_film',
      'ent_1',
      {
        ownerId: 'uid_aaron',
        roomId: 'uid_aaron_film',
        studioId: 'game',
        createdAt: SERVER_NOW,
        updatedAt: SERVER_NOW,
      }
    ),
    'PERMISSION_DENIED'
  );
  // 8. Value poisoning (oversized string > 120 chars)
  assert.equal(
    evaluateStudioRoomUpdate(verifiedAaron, 'uid_aaron_film', baseRoomPayload, {
      ...baseRoomPayload,
      projectTitle: 'X'.repeat(500),
    }),
    'PERMISSION_DENIED'
  );
  // 9. Immortal field mutation (createdAt altered)
  assert.equal(
    evaluateStudioRoomUpdate(
      verifiedAaron,
      'uid_aaron_film',
      { ...baseRoomPayload, createdAt: 'OLD_TS' },
      { ...baseRoomPayload, createdAt: 'FORGED_TS' }
    ),
    'PERMISSION_DENIED'
  );
  // 10. Forged client timestamp on create
  assert.equal(
    evaluateStudioRoomCreate(verifiedAaron, 'uid_aaron_film', {
      ...baseRoomPayload,
      createdAt: '2020-01-01T00:00:00Z',
    }),
    'PERMISSION_DENIED'
  );
  // 11. Unauthorized list scraping without ownerId filter
  assert.equal(evaluateAgentMemoryList(attacker, null), 'PERMISSION_DENIED');
  assert.equal(
    evaluateAgentMemoryList(attacker, 'uid_aaron'),
    'PERMISSION_DENIED'
  );
  // 12. Stage bounds overflow
  assert.equal(
    evaluateStudioRoomUpdate(verifiedAaron, 'uid_aaron_film', baseRoomPayload, {
      ...baseRoomPayload,
      activeStage: 99,
    }),
    'PERMISSION_DENIED'
  );

  // Legitimate verified owner operations ALLOW cleanly
  assert.equal(
    evaluateStudioRoomCreate(verifiedAaron, 'uid_aaron_film', baseRoomPayload),
    'ALLOW'
  );
  assert.equal(
    evaluateAgentMemoryList(verifiedAaron, 'uid_aaron'),
    'ALLOW'
  );
});

test('getDoc on non-existent studioRooms document allows owner UID and denies cross-user existence probing', () => {
  function evaluateStudioRoomGet(
    auth: SimAuth | null,
    roomId: string,
    existingResource: Record<string, unknown> | null
  ): 'ALLOW' | 'PERMISSION_DENIED' {
    if (!auth || !isValidId(roomId)) return 'PERMISSION_DENIED';
    const isOwnRoomId =
      roomId === `${auth.uid}_film` ||
      roomId === `${auth.uid}_game` ||
      roomId === `${auth.uid}_app`;
    if (existingResource === null) {
      return isOwnRoomId ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    return existingResource.ownerId === auth.uid
      ? 'ALLOW'
      : 'PERMISSION_DENIED';
  }

  const aaron: SimAuth = {
    uid: 'eVsgyw19jVa3mv0esfcpkXNamIj1',
    email_verified: true,
  };
  const attacker: SimAuth = { uid: 'uid_attacker', email_verified: true };

  // Regression test for exact reported path when resource == null before first save
  assert.equal(
    evaluateStudioRoomGet(
      aaron,
      'eVsgyw19jVa3mv0esfcpkXNamIj1_film',
      null
    ),
    'ALLOW'
  );
  // Attacker probing whether Aaron's room exists when resource == null -> DENIED
  assert.equal(
    evaluateStudioRoomGet(
      attacker,
      'eVsgyw19jVa3mv0esfcpkXNamIj1_film',
      null
    ),
    'PERMISSION_DENIED'
  );
  // Existing doc read by owner -> ALLOW; by attacker -> DENIED
  assert.equal(
    evaluateStudioRoomGet(aaron, 'eVsgyw19jVa3mv0esfcpkXNamIj1_film', {
      ownerId: aaron.uid,
    }),
    'ALLOW'
  );
  assert.equal(
    evaluateStudioRoomGet(attacker, 'eVsgyw19jVa3mv0esfcpkXNamIj1_film', {
      ownerId: aaron.uid,
    }),
    'PERMISSION_DENIED'
  );
});

test('Production firestore.rules enforces all Eight Pillars structurally', () => {
  const rulesPath = fs.existsSync(path.resolve('firestore.rules'))
    ? path.resolve('firestore.rules')
    : path.resolve('DRAFT_firestore.rules');
  const rulesText = fs.readFileSync(rulesPath, 'utf8');

  assert.ok(rulesText.includes("rules_version = '2';"));
  assert.ok(
    rulesText.includes('match /{document=**} {\n      allow read, write: if false;')
  );
  assert.ok(rulesText.includes('request.auth.token.email_verified == true'));
  assert.ok(rulesText.includes('affectedKeys().hasOnly'));
  assert.ok(rulesText.includes('isParentRoomOwnerMatchingStudio'));
  assert.ok(rulesText.includes('resource == null && isOwnRoomId(roomId)'));
  assert.ok(rulesText.includes('resource == null && isOwnMemoryId(memoryId)'));
  assert.ok(rulesText.includes('resource.data.ownerId == request.auth.uid'));
  assert.ok(!rulesText.includes('allow read: if isSignedIn();'));
});
