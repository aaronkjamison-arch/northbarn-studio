# North Barn Studio — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Default-Deny Catch-All**: Every path not explicitly matched under `/studioRooms/{roomId}`, `/studioRooms/{roomId}/continuityEntities/{entityId}`, or `/agentMemories/{memoryId}` is denied (`allow read, write: if false`).
2. **Verified Owner Isolation & Existence-Oracle Protection**: Every write requires `request.auth != null && request.auth.token.email_verified == true` and `incoming().ownerId == request.auth.uid`. Every `list`, `update`, and `delete` requires `resource != null && resource.data.ownerId == request.auth.uid`. Single-document `get` checks `resource.data.ownerId == request.auth.uid` when `resource != null`, and when `resource == null` (pre-creation `getDoc` existence check) only permits `get` on the caller's own UID-bound document ID (`uid_film|game|app`, `uid_*` memory ID, or inside an already-owned parent `studioRooms/{roomId}`), blocking cross-user existence probing.
3. **Master Gate Relational Sync**: `/studioRooms/{roomId}/continuityEntities/{entityId}` requires the parent `/studioRooms/{roomId}` document to exist and satisfy `get(/databases/$(database)/documents/studioRooms/$(roomId)).data.ownerId == request.auth.uid`, with `incoming().roomId == roomId` and `incoming().studioId == parent.studioId`.
4. **Immortal & Temporal Integrity**: `ownerId`, `studioId`, `roomId`, and `createdAt` are strictly immutable on update. `createdAt == request.time` is enforced on `create`, and `updatedAt == request.time` is enforced on `create` and `update`.
5. **Path Variable & Payload Size Hardening**: All document IDs (`roomId`, `entityId`, `memoryId`) on `get`, `create`, `update`, `delete` must match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and every string field has an explicit `.size()` bound matching `firebase-blueprint.json` (zero base64 blobs, zero PII).

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)

1. **Unauthenticated Write**: Create `/studioRooms/userA_film` with `auth = null`.
2. **Unverified Email Spoof**: Create `/studioRooms/userA_film` with `email_verified = false`.
3. **Identity Spoofing (`ownerId` Mismatch)**: User `uid_attacker` creates `/studioRooms/victim_film` with `ownerId: "uid_victim"`.
4. **Shadow / Ghost Field Injection**: Update `/studioRooms/userA_film` with extra undeclared field `isAdmin: true`.
5. **Path ID Poisoning**: Create `/studioRooms/bad..id$with/slashes` or >128-char ID.
6. **Orphaned Subcollection Write (Master Gate Bypass)**: Create `/studioRooms/nonexistent_film/continuityEntities/ent_1` when parent `/studioRooms/nonexistent_film` does not exist or belongs to another UID.
7. **Cross-Studio Bleed Mismatch**: Create `continuityEntities/ent_1` with `studioId: "game"` under a `"film"` parent `studioRooms` document.
8. **Value Poisoning on Update**: Update `projectTitle` on `/studioRooms/userA_film` with a 5,000-character string (`maxLength: 120`) or boolean.
9. **Immortal Field Mutation**: Update `createdAt` or `ownerId` on `/agentMemories/mem_1`.
10. **Forged Client Timestamp**: Create `/agentMemories/mem_1` with `createdAt` not equal to `request.time`.
11. **Unauthorized List Scraping**: User `uid_attacker` executes an unfiltered `list` query across `/agentMemories` without `resource.data.ownerId == request.auth.uid`.
12. **Stage Bounds Overflow**: Update `activeStage` to `99` or `-1` outside `1..7`.
