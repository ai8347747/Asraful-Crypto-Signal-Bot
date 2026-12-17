# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Device Token Ownership**: A `device_tokens/{tokenId}` record can only be read, created, updated, or deleted by the authenticated, email-verified user whose `request.auth.uid` matches `ownerId`, or by the bootstrapped admin (`ai8347747@gmail.com`).
2. **Valid Document IDs**: All `tokenId` and `signalId` path variables must satisfy `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
3. **Immutable Ownership & Timestamps**: `ownerId`, `createdAt`, and (for signals) `id` / `createdAtMs` cannot be altered after creation. `createdAt` and `updatedAt` must equal `request.time`.
4. **Terminal State Locking**: Signals reaching `COMPLETED` or `EXPIRED` cannot be modified by non-admin clients.
5. **Strict Field Allowlisting**: Both `create` and `update` enforce strict `hasAll` / `hasOnly` / `affectedKeys().hasOnly()` gates to prevent shadow fields and payload poisoning.
6. **Global Portfolio Summary Integrity**: `/global_portfolio/{summaryId}` allows real-time reads where `existing().sharedFeed == true` so all devices (Web Preview & Android APK) sync identically, while mutations strictly require `isVerifiedUser()`, `isValidGlobalPortfolioSummary(incoming())`, valid `YYYY-MM-DD` `dateKey`, non-negative bounded numeric counters, immutable `id`/`ownerId`/`createdAt`, and server `updatedAt == request.time`.
7. **Self-Learning Indicator Weights Integrity**: `/indicator_weights/{indicatorId}` allows real-time reads where `existing().sharedFeed == true`, while creates/updates require `isVerifiedUser()`, `isValidIndicatorWeight(incoming())`, bounded numeric counters (`wins`, `losses`, `falseVetoes`, `correctVetoes` in `0..1,000,000`), bounded `voteWeight` (`0.5..5.0`), immutable `indicatorId`/`ownerId`/`createdAt`, and server `updatedAt == request.time`.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Token Create**: `request.auth == null` writing to `/device_tokens/fcm_123`.
2. **Unverified Email Token Create**: `request.auth.token.email_verified == false` writing to `/device_tokens/fcm_123`.
3. **Spoofed Owner Token Create**: `incoming.ownerId != request.auth.uid` on `/device_tokens/fcm_123`.
4. **Shadow Field Injection on Token**: Adding `isAdmin: true` to `/device_tokens/fcm_123`.
5. **Oversized Token String**: `token.size() > 512` on `/device_tokens/fcm_123`.
6. **Client-Forged Timestamp on Token**: `createdAt != request.time` on `/device_tokens/fcm_123`.
7. **Cross-User Token Read/Delete**: Non-admin user reading another user's `/device_tokens/{otherTokenId}`.
8. **Invalid Document ID Poisoning**: `tokenId`, `signalId`, `summaryId`, or `indicatorId` containing `/` or >128 chars or special characters.
9. **Invalid Signal Symbol Format**: `symbol: "INVALID_TICKER"` violating `^[A-Z0-9]{2,20}USDT$`.
10. **Non-Admin Modifying Shared Cloud Signal Core Prices**: Non-admin attempting `update` on `entryPrice` or `recommendedLeverage` of `/signals/{signalId}`.
11. **Updating Terminal Signal**: Non-admin attempting to modify a signal whose `signalStatus == 'COMPLETED'`.
12. **Unauthenticated or Poisoned Global Portfolio Write**: Any unauthenticated write, negative `totalCoins`, invalid `dateKey`, shadow field, or `ownerId` mutation on `/global_portfolio/summary`.
13. **Poisoned Indicator Weight Write**: Any unauthenticated write, out-of-range `voteWeight` (`>5.0` or `<0.5`), negative win/loss counters, or `ownerId` tampering on `/indicator_weights/{indicatorId}`.
