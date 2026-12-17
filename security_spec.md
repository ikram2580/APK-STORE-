# Security Specification & Threat Model

## 1. Data Invariants
1. **RSVP Ownership & PII Isolation**: An RSVP document at `/rsvps/{rsvpId}` contains guest PII (`guestName`, `email`, `dietaryNotes`). Only the owning authenticated, email-verified guest (`request.auth.uid == rsvpId && incoming().uid == request.auth.uid`) or the verified Host Admin (`isAdmin()`) may read (`get`) or write that document.
2. **Host-Only Roster Listing**: Only `isAdmin()` may perform `list` queries on `/rsvps`. Guests cannot scrape the guest list or view other guests' dietary preferences.
3. **Public Non-PII Event Configuration**: `/events/{eventId}` stores zero PII (only event title, date, venue, dress code, schedule). Public `get` is permitted for validated document IDs; `list` is disabled; writes are strictly limited to `isAdmin()`.
4. **Party Size & Status Consistency**: When `status == 'declined'`, `partySize` must equal `0` and `additionalGuests` must be empty. When `status == 'attending'`, `partySize` must be an integer between `1` and `8`.
5. **Temporal Integrity & Immutability**: `createdAt` must equal `request.time` on creation and remain immutable (`incoming().createdAt == existing().createdAt`) on update. `uid` is immutable after creation.

6. **Admin-Only Bot Cloud Backup Isolation**: `/botBackups/{backupId}` stores Telegram Bot Studio configuration (`studioPolicy`), extra admins, tracked user stats, and build metadata using native maps and bounded arrays. Only `isAdmin()` (email-verified host `ikramxtm@gmail.com` or `/admins/{uid}`) can read or write `/botBackups/{backupId}`. `ownerUid` must equal `request.auth.uid` on create and remain immutable on update; `updatedAt` must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read/list on `/rsvps` -> Denied (default-deny + `isAdmin()` required for `list`).
2. Unverified email (`email_verified: false`) pretending to have host email `ikramxtm@gmail.com` -> Denied (`email_verified == true` enforced).
3. Guest A trying to `get` `/rsvps/guestB_uid` -> Denied (`request.auth.uid == rsvpId` fails).
4. Guest A trying to `list` `/rsvps` -> Denied (`allow list: if isAdmin();`).
5. Guest A trying to `create` `/rsvps/guestB_uid` with `uid: "guestA"` -> Denied (`rsvpId == request.auth.uid` fails).
6. Guest trying to inject a shadow field (`isAdmin: true`, `vip: true`) into `/rsvps/{uid}` -> Denied (`keys().hasOnly(...)` rejects shadow keys).
7. Guest trying to pass oversized `guestName` (e.g., 5,000 chars) or oversized document ID -> Denied (`isValidId` + `.size() <= 100`).
8. Guest trying to set `partySize: 500` or `status: "attending"` with `partySize: 0` -> Denied (range and status invariants fail).
9. Guest trying to pass arbitrary unapproved `dietaryTags` string or 50 items -> Denied (`dietaryTags.size() <= 10` and `hasOnly([...])`).
10. Guest trying to forge `createdAt` to a past date or mutate `createdAt` on update -> Denied (`createdAt == request.time` on create; `incoming().createdAt == existing().createdAt` on update).
11. Guest trying to overwrite `/events/main` -> Denied (write restricted to `isAdmin()`).
12. Guest trying to create `/admins/{uid}` to escalate privileges -> Denied (`allow write: if false;` on `/admins`).
13. Non-admin guest trying to read/write `/botBackups/main` or inject >500 users / mismatched `ownerUid` -> Denied (`isAdmin()` + `isValidBotBackup()` + `ownerUid == request.auth.uid`).
14. Non-admin user trying to list/get/create/update `/managedApps/{appId}` or subcollections `releases`/`devices` -> Denied (`isAdmin()` + `ownerUid == request.auth.uid` enforced).
15. Attacker trying to inject an arbitrary `sourceCode` > 350KB, mismatched `appId`, or shadow field into `/managedApps/{appId}/releases/{releaseId}` -> Denied (Master Gate `exists()` + `isValidAppRelease()` strict keys + size bounds).
16. Attacker trying to list `/managedApps/{appId}/devices` without ownership -> Denied (`resource.data.ownerUid == request.auth.uid` enforced on list queries).

