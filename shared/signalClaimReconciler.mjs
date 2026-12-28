/**
 * Phase 10A — Shared Atomic Claim-First Signal Reconciliation Module
 *
 * Pure Node.js 22 ESM (.mjs) with ZERO external npm dependencies.
 * Safe to import identically from:
 *   - scanner.js (GitHub Actions cron & Termux standalone runtime)
 *   - serverScannerWorker.ts (Express 24/7 server scanner runtime)
 *
 * Safety Guarantees:
 *   - Feature flag defaults OFF (PHASE10A_CLAIM_ENABLED=false) to preserve
 *     100% existing behavior until explicitly authorized.
 *   - Shadow mode defaults ON (PHASE10A_SHADOW_MODE!=false) so enabling 10A
 *     produces diagnostics ONLY (zero Telegram, FCM, or Firestore writes).
 *   - Uses ONLY existing firestore.rules `isValidSignal` fields (no schema or
 *     security rules modifications required).
 *   - Atomic Firestore runTransaction() claim-first lock with TTL expiration,
 *     crash recovery, ownership fencing, and failed-dispatch retry cooldown.
 */

export const PHASE10A_ALLOWED_SOURCES = Object.freeze([
  'CLASSIC_SCANNER',
  'AUTO_SCANNER',
  'LIVE_SCANNER',
  'TEST_SIGNAL',
]);

export const PHASE10A_ALLOWED_SIGNAL_STATUSES = Object.freeze([
  'GENERATED',
  'QUALIFIED',
  'REJECTED',
  'ACTIVE',
  'COMPLETED',
  'TP HIT',
  'SL HIT',
  'SL_HIT',
  'CLOSED_BE_TP1',
  'TP1_SECURED',
  'EXPIRED',
]);

export const PHASE10A_ALLOWED_TELEGRAM_STATUSES = Object.freeze([
  'SENDING',
  'SENT',
  'FAILED',
  'PENDING',
  'REJECTED',
]);

/** Exact mirror of `isValidSignal` hasOnly() allowlist in firestore.rules */
export const PHASE10A_SIGNAL_FIELD_ALLOWLIST = Object.freeze([
  'id', 'symbol', 'direction', 'timeframe', 'exchange', 'confidence',
  'entryPrice', 'recommendedLeverage', 'marginMode', 'stopLoss', 'originalStopLoss',
  'slBasisLabel', 'livePriceAtSignal',
  'tp1', 'tp2', 'tp3', 'tpLevelsHit', 'tp1HitAt',
  'slHitAt', 'slHitPrice', 'slHitReasonSummary',
  'roiPct', 'peakRoiPct', 'finalRoiPct', 'maxFavorableExcursionPct',
  'highSinceSignal', 'lowSinceSignal', 'tp1Hit',
  'closedAt', 'closedPrice', 'closeReason',
  'slDistancePct', 'tp1RoiPct', 'riskRewardRatio',
  'signalTier', 'signalStatus', 'telegramStatus', 'source', 'smcReason',
  'telegramMessageId', 'newAlertSent', 'tp1AlertSent', 'tp2AlertSent', 'beAlertSent', 'slAlertSent',
  'formattedDhakaTime', 'ownerId', 'sharedFeed', 'slTrailedToBreakeven',
  'timeStopTriggered', 'timeStopAlertAt', 'earlyExitReason',
  'createdAtMs', 'createdAt', 'updatedAt',
]);

const ALLOWED_FIELD_SET = new Set(PHASE10A_SIGNAL_FIELD_ALLOWLIST);
const ALLOWED_SOURCE_SET = new Set(PHASE10A_ALLOWED_SOURCES);
const ALLOWED_SIGNAL_STATUS_SET = new Set(PHASE10A_ALLOWED_SIGNAL_STATUSES);
const ALLOWED_TELEGRAM_STATUS_SET = new Set(PHASE10A_ALLOWED_TELEGRAM_STATUSES);
const DOC_ID_RE = /^[a-zA-Z0-9_\-]+$/;
const SYMBOL_RE = /^[A-Z0-9]{2,20}USDT$/;

export const DEFAULT_CLAIM_TTL_MS = 120_000;          // 2 minutes before stale SENDING claim expires
export const DEFAULT_FAILED_RETRY_COOLDOWN_MS = 60_000; // 1 minute before FAILED dispatch may retry
export const DEFAULT_IDEMPOTENCY_BUCKET_MS = 3_600_000; // 60-minute canonical window

function clampInt(raw, fallback, min, max) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function parseBoolEnv(raw, defaultValue) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultValue;
  const val = String(raw).trim().toLowerCase();
  if (val === 'true' || val === '1' || val === 'yes' || val === 'on') return true;
  if (val === 'false' || val === '0' || val === 'no' || val === 'off') return false;
  return defaultValue;
}

/**
 * Loads Phase 10A runtime flags safely.
 * Defaults: claimEnabled=false, shadowMode=true.
 */
export function loadPhase10AConfig(env = process.env) {
  const claimEnabled = parseBoolEnv(env?.PHASE10A_CLAIM_ENABLED, false);
  const shadowMode = parseBoolEnv(env?.PHASE10A_SHADOW_MODE, true);
  const claimTtlMs = clampInt(env?.PHASE10A_CLAIM_TTL_MS, DEFAULT_CLAIM_TTL_MS, 15_000, 600_000);
  const failedRetryCooldownMs = clampInt(
    env?.PHASE10A_FAILED_RETRY_COOLDOWN_MS,
    DEFAULT_FAILED_RETRY_COOLDOWN_MS,
    10_000,
    600_000
  );
  const bucketMs = clampInt(
    env?.PHASE10A_BUCKET_MS,
    DEFAULT_IDEMPOTENCY_BUCKET_MS,
    60_000,
    86_400_000
  );

  return {
    claimEnabled,
    shadowMode,
    claimTtlMs,
    failedRetryCooldownMs,
    bucketMs,
  };
}

export function isValidFirestoreSignalId(id) {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && DOC_ID_RE.test(id);
}

export function isValidCryptoPairSymbol(symbol) {
  return typeof symbol === 'string' && symbol.length >= 4 && symbol.length <= 24 && SYMBOL_RE.test(symbol);
}

export function normalizeDirection(direction) {
  const up = String(direction || '').trim().toUpperCase();
  if (up === 'LONG' || up === 'SHORT') return up;
  throw new Error(`Invalid signal direction for Phase 10A identity: "${direction}"`);
}

export function normalizeScannerSource(source) {
  const up = String(source || '').trim().toUpperCase();
  if (up === 'CLOUD_SCANNER') {
    throw new Error('Legacy CLOUD_SCANNER is permanently disabled. Only CLASSIC_SCANNER may claim signals.');
  }
  if (!ALLOWED_SOURCE_SET.has(up)) {
    throw new Error(`Disallowed scanner source owner: "${source}"`);
  }
  return up;
}

/**
 * Canonical cross-engine idempotency ID (shared by scanner.js & serverScannerWorker.ts).
 * Format: sig_${SYMBOL}_${DIRECTION}_${bucket60m}
 * Matches firestore.rules isValidId() regex `^[a-zA-Z0-9_\-]+$` (<= 128 chars).
 */
export function buildCanonicalSignalId(symbol, direction, timestampMs = Date.now(), bucketMs = DEFAULT_IDEMPOTENCY_BUCKET_MS) {
  const cleanSym = String(symbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!isValidCryptoPairSymbol(cleanSym)) {
    throw new Error(`Invalid symbol for canonical signalId: "${symbol}"`);
  }
  const cleanDir = normalizeDirection(direction);
  const ts = Number.isFinite(Number(timestampMs)) && Number(timestampMs) > 0 ? Number(timestampMs) : Date.now();
  const safeBucketMs = clampInt(bucketMs, DEFAULT_IDEMPOTENCY_BUCKET_MS, 60_000, 86_400_000);
  const bucket = Math.floor(ts / safeBucketMs);
  const id = `sig_${cleanSym}_${cleanDir}_${bucket}`;
  if (!isValidFirestoreSignalId(id)) {
    throw new Error(`Generated invalid Firestore signalId: "${id}"`);
  }
  return id;
}

/**
 * Extracts a reliable millisecond timestamp from a Firestore Timestamp, Date, or number.
 */
export function extractTimestampMs(val, fallbackMs = 0) {
  if (!val) return fallbackMs;
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
  if (typeof val?.toMillis === 'function') {
    const ms = val.toMillis();
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  if (typeof val?._seconds === 'number') {
    return val._seconds * 1000 + Math.round((val._nanoseconds || 0) / 1e6);
  }
  if (typeof val?.seconds === 'number') {
    return val.seconds * 1000 + Math.round((val.nanoseconds || 0) / 1e6);
  }
  return fallbackMs;
}

/**
 * Strips `undefined` values and any keys outside firestore.rules `isValidSignal` allowlist.
 * Guarantees Phase 10A claim writes remain 100% compatible with strict security rules.
 */
export function sanitizeSignalClaimPayload(rawPayload = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(rawPayload)) {
    if (value === undefined) continue;
    if (!ALLOWED_FIELD_SET.has(key)) continue;
    clean[key] = value;
  }
  if (clean.signalStatus !== undefined && !ALLOWED_SIGNAL_STATUS_SET.has(clean.signalStatus)) {
    throw new Error(`Invalid signalStatus for claim payload: "${clean.signalStatus}"`);
  }
  if (clean.telegramStatus !== undefined && !ALLOWED_TELEGRAM_STATUS_SET.has(clean.telegramStatus)) {
    throw new Error(`Invalid telegramStatus for claim payload: "${clean.telegramStatus}"`);
  }
  return clean;
}

/**
 * Detects whether an existing ACTIVE signal (including legacy `cloud_*` and `srv_*` docs)
 * already represents the same symbol + direction inside the idempotency window.
 */
export function findActiveDuplicateSignal(activeSignals, symbol, direction, nowMs = Date.now(), windowMs = DEFAULT_IDEMPOTENCY_BUCKET_MS) {
  if (!Array.isArray(activeSignals) || activeSignals.length === 0) return null;
  const cleanSym = String(symbol || '').trim().toUpperCase();
  const cleanDir = String(direction || '').trim().toUpperCase();

  for (const s of activeSignals) {
    if (!s || typeof s !== 'object') continue;
    const status = String(s.signalStatus || '').toUpperCase();
    if (status !== 'ACTIVE') continue;
    if (String(s.symbol || '').toUpperCase() !== cleanSym) continue;
    if (String(s.direction || '').toUpperCase() !== cleanDir) continue;
    const createdMs = extractTimestampMs(s.createdAtMs ?? s.createdAt, 0);
    if (createdMs > 0 && nowMs - createdMs <= windowMs) {
      return {
        id: String(s.id || ''),
        source: String(s.source || 'UNKNOWN'),
        createdAtMs: createdMs,
        ageMs: Math.max(0, nowMs - createdMs),
      };
    }
  }
  return null;
}

/**
 * Pure read-only claim decision classifier (shared by both shadow mode and transactions).
 */
export function classifyExistingClaimState(existingData, nowMs = Date.now(), config = loadPhase10AConfig()) {
  if (!existingData || typeof existingData !== 'object') {
    return { action: 'CREATE', reason: 'NEW_CLAIM', ageMs: 0 };
  }

  const tgStatus = String(existingData.telegramStatus || 'PENDING').toUpperCase();
  const alreadySent = existingData.newAlertSent === true || tgStatus === 'SENT';
  const lastUpdatedMs = extractTimestampMs(
    existingData.updatedAt ?? existingData.createdAtMs ?? existingData.createdAt,
    0
  );
  const ageMs = lastUpdatedMs > 0 ? Math.max(0, nowMs - lastUpdatedMs) : config.claimTtlMs + 1;

  if (alreadySent) {
    return {
      action: 'SKIP',
      reason: 'ALREADY_SENT',
      ownerSource: String(existingData.source || 'UNKNOWN'),
      ageMs,
    };
  }

  if (tgStatus === 'SENDING') {
    if (ageMs < config.claimTtlMs) {
      return {
        action: 'SKIP',
        reason: 'ACTIVE_CLAIM',
        ownerSource: String(existingData.source || 'UNKNOWN'),
        ageMs,
        remainingTtlMs: config.claimTtlMs - ageMs,
      };
    }
    return {
      action: 'RECOVER',
      reason: 'EXPIRED_CLAIM_RECOVERED',
      ownerSource: String(existingData.source || 'UNKNOWN'),
      ageMs,
      previousUpdatedAtMs: lastUpdatedMs,
    };
  }

  if (tgStatus === 'FAILED') {
    if (ageMs < config.failedRetryCooldownMs) {
      return {
        action: 'SKIP',
        reason: 'FAILED_COOLDOWN',
        ownerSource: String(existingData.source || 'UNKNOWN'),
        ageMs,
        remainingCooldownMs: config.failedRetryCooldownMs - ageMs,
      };
    }
    return {
      action: 'RETRY',
      reason: 'FAILED_RETRY_RECLAIMED',
      ownerSource: String(existingData.source || 'UNKNOWN'),
      ageMs,
      previousUpdatedAtMs: lastUpdatedMs,
    };
  }

  if (tgStatus === 'REJECTED') {
    return {
      action: 'SKIP',
      reason: 'REJECTED_STATUS',
      ownerSource: String(existingData.source || 'UNKNOWN'),
      ageMs,
    };
  }

  return {
    action: 'RETRY',
    reason: 'PENDING_CLAIMED',
    ownerSource: String(existingData.source || 'UNKNOWN'),
    ageMs,
    previousUpdatedAtMs: lastUpdatedMs,
  };
}

/**
 * Shadow-mode diagnostic evaluator (100% side-effect free: NO Firestore writes,
 * NO Telegram sends, NO FCM pushes).
 *
 * @param {{
 *   signalId: string,
 *   symbol: string,
 *   direction: string,
 *   ownerSource: string,
 *   existingDoc?: any,
 *   activeSignals?: any[],
 *   nowMs?: number,
 *   config?: any,
 * }} params
 */
export function evaluateShadowReconciliation({
  signalId,
  symbol,
  direction,
  ownerSource,
  existingDoc = null,
  activeSignals = [],
  nowMs = Date.now(),
  config = loadPhase10AConfig(),
}) {
  const cleanSource = normalizeScannerSource(ownerSource);
  const legacyDup = findActiveDuplicateSignal(activeSignals, symbol, direction, nowMs, config.bucketMs);
  if (!existingDoc && legacyDup && legacyDup.id !== signalId) {
    return {
      mode: 'SHADOW',
      wouldAcquire: false,
      decision: 'WOULD_SKIP_LEGACY_DUPLICATE',
      signalId,
      ownerSource: cleanSource,
      conflictingSignalId: legacyDup.id,
      conflictingSource: legacyDup.source,
      ageMs: legacyDup.ageMs,
    };
  }

  const state = classifyExistingClaimState(existingDoc, nowMs, config);
  if (state.action === 'SKIP') {
    return {
      mode: 'SHADOW',
      wouldAcquire: false,
      decision: `WOULD_SKIP_${state.reason}`,
      signalId,
      ownerSource: cleanSource,
      currentOwnerSource: state.ownerSource,
      ageMs: state.ageMs,
    };
  }

  return {
    mode: 'SHADOW',
    wouldAcquire: true,
    decision: `WOULD_${state.reason}`,
    signalId,
    ownerSource: cleanSource,
    previousOwnerSource: state.ownerSource || null,
    ageMs: state.ageMs,
  };
}

/**
 * Checks whether a Firestore error indicates an ALREADY_EXISTS conflict (gRPC code 6).
 */
export function isAlreadyExistsError(err) {
  if (!err) return false;
  const code = err?.code;
  const msg = String(err?.message || err || '');
  return code === 6 || String(code) === '6' || /ALREADY_EXISTS/i.test(msg);
}

/**
 * Atomic Claim-First Lock via Firestore `runTransaction()`.
 * Ensures ONLY ONE scanner instance (across GitHub Actions, Termux, and Express server)
 * may win dispatch rights for a given canonical `signalId`.
 *
 * Returns:
 *   { acquired: true, reason, claim: { signalId, ownerSource, attemptType, acquiredAtMs, fenceTokenMs } }
 *   OR
 *   { acquired: false, reason, ownerSource?, ageMs?, remainingTtlMs?, conflictingSignalId? }
 *
 * @param {{
 *   db: any,
 *   FieldValue?: any,
 *   signalId: string,
 *   symbol: string,
 *   direction: string,
 *   ownerSource: string,
 *   claimPayload: Record<string, any>,
 *   activeSignals?: any[],
 *   nowMs?: number,
 *   config?: any,
 *   collectionName?: string,
 * }} params
 */
export async function acquireSignalDispatchClaim({
  db,
  FieldValue,
  signalId,
  symbol,
  direction,
  ownerSource,
  claimPayload,
  activeSignals = [],
  nowMs = Date.now(),
  config = loadPhase10AConfig(),
  collectionName = 'signals',
}) {
  if (!db || typeof db.runTransaction !== 'function') {
    return { acquired: false, reason: 'DB_UNAVAILABLE' };
  }
  if (!isValidFirestoreSignalId(signalId)) {
    throw new Error(`Invalid signalId for claim: "${signalId}"`);
  }
  const cleanSource = normalizeScannerSource(ownerSource);
  const serverNow =
    FieldValue && typeof FieldValue.serverTimestamp === 'function'
      ? FieldValue.serverTimestamp()
      : nowMs;

  const docRef = db.collection(collectionName).doc(signalId);

  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(docRef);
      const existingData = snap && snap.exists ? snap.data() : null;

      if (!existingData) {
        const legacyDup = findActiveDuplicateSignal(activeSignals, symbol, direction, nowMs, config.bucketMs);
        if (legacyDup && legacyDup.id !== signalId) {
          return {
            acquired: false,
            reason: 'LEGACY_ACTIVE_DUPLICATE',
            conflictingSignalId: legacyDup.id,
            ownerSource: legacyDup.source,
            ageMs: legacyDup.ageMs,
          };
        }

        const sanitized = sanitizeSignalClaimPayload({
          ...claimPayload,
          id: signalId,
          source: cleanSource,
          telegramStatus: 'SENDING',
          newAlertSent: false,
          sharedFeed: true,
          createdAtMs: Number(claimPayload?.createdAtMs) > 0 ? Number(claimPayload.createdAtMs) : nowMs,
          createdAt: serverNow,
          updatedAt: serverNow,
        });

        tx.create(docRef, sanitized);
        return {
          acquired: true,
          reason: 'NEW_CLAIM',
          claim: {
            signalId,
            ownerSource: cleanSource,
            attemptType: 'CREATE',
            acquiredAtMs: nowMs,
            fenceTokenMs: serverNow === nowMs ? nowMs : null,
          },
        };
      }

      const decision = classifyExistingClaimState(existingData, nowMs, config);
      if (decision.action === 'SKIP') {
        return {
          acquired: false,
          reason: decision.reason,
          ownerSource: decision.ownerSource,
          ageMs: decision.ageMs,
          remainingTtlMs: decision.remainingTtlMs,
          remainingCooldownMs: decision.remainingCooldownMs,
        };
      }

      // Atomic reclaim (expired crashed SENDING claim OR FAILED retry after cooldown OR PENDING)
      const reclaimPatch = sanitizeSignalClaimPayload({
        source: cleanSource,
        telegramStatus: 'SENDING',
        newAlertSent: false,
        updatedAt: serverNow,
      });
      tx.set(docRef, reclaimPatch, { merge: true });

      return {
        acquired: true,
        reason: decision.reason,
        claim: {
          signalId,
          ownerSource: cleanSource,
          attemptType: decision.action,
          acquiredAtMs: nowMs,
          previousOwnerSource: decision.ownerSource,
          previousUpdatedAtMs: decision.previousUpdatedAtMs,
          fenceTokenMs: serverNow === nowMs ? nowMs : null,
        },
      };
    });
  } catch (err) {
    if (isAlreadyExistsError(err)) {
      return { acquired: false, reason: 'ALREADY_EXISTS_RACE' };
    }
    throw err;
  }
}

/**
 * Ownership-verified finalization of a dispatch claim via Firestore `runTransaction()`.
 * Prevents a slow/stalled scanner whose claim expired and was reclaimed by a peer from
 * clobbering the peer's SENT state or reverting newAlertSent back to false.
 */
export async function finalizeSignalDispatchClaim({
  db,
  FieldValue,
  claim,
  outcomeStatus, // 'SENT' | 'FAILED' | 'PENDING'
  telegramMessageId,
  nowMs = Date.now(),
  collectionName = 'signals',
}) {
  if (!db || typeof db.runTransaction !== 'function') {
    return { finalized: false, reason: 'DB_UNAVAILABLE' };
  }
  if (!claim || !isValidFirestoreSignalId(claim.signalId)) {
    return { finalized: false, reason: 'INVALID_CLAIM' };
  }
  if (!['SENT', 'FAILED', 'PENDING'].includes(outcomeStatus)) {
    throw new Error(`Invalid finalize outcomeStatus: "${outcomeStatus}"`);
  }

  const serverNow =
    FieldValue && typeof FieldValue.serverTimestamp === 'function'
      ? FieldValue.serverTimestamp()
      : nowMs;
  const docRef = db.collection(collectionName).doc(claim.signalId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap || !snap.exists) {
      return { finalized: false, reason: 'DOC_MISSING' };
    }

    const existing = snap.data() || {};
    const existingTgStatus = String(existing.telegramStatus || '').toUpperCase();
    const existingSource = String(existing.source || '').toUpperCase();
    const existingUpdatedMs = extractTimestampMs(existing.updatedAt, 0);

    // Never overwrite a completed SENT dispatch
    if (existing.newAlertSent === true || existingTgStatus === 'SENT') {
      return { finalized: false, reason: 'ALREADY_SENT', ownerSource: existingSource };
    }

    // Ownership verification: claim must still be in SENDING state owned by this scanner
    if (existingTgStatus !== 'SENDING') {
      return { finalized: false, reason: 'CLAIM_NOT_SENDING', currentStatus: existingTgStatus };
    }
    if (existingSource !== claim.ownerSource) {
      return { finalized: false, reason: 'OWNERSHIP_LOST', currentOwnerSource: existingSource };
    }

    // Exact fence token verification when deterministic numeric timestamps are available
    if (
      typeof claim.fenceTokenMs === 'number' &&
      claim.fenceTokenMs > 0 &&
      existingUpdatedMs > 0 &&
      existingUpdatedMs !== claim.fenceTokenMs
    ) {
      return { finalized: false, reason: 'FENCE_TOKEN_MISMATCH', currentOwnerSource: existingSource };
    }

    const patch = {
      telegramStatus: outcomeStatus,
      newAlertSent: outcomeStatus === 'SENT',
      updatedAt: serverNow,
    };
    const msgIdNum = Number(telegramMessageId);
    if (Number.isInteger(msgIdNum) && msgIdNum > 0) {
      patch.telegramMessageId = msgIdNum;
    }

    tx.set(docRef, sanitizeSignalClaimPayload(patch), { merge: true });
    return { finalized: true, outcomeStatus, signalId: claim.signalId };
  });
}

/**
 * Convenience coordinator implementing the exact Phase 10A workflow shared by
 * both `scanner.js` and `serverScannerWorker.ts`:
 *   1. Shadow mode -> zero mutations, logs/returns shadow decision only.
 *   2. Active mode -> atomic claim-first -> execute Telegram -> ownership-verified
 *      finalize -> optional FCM dispatch (ONLY on confirmed winner).
 *
 * @param {{
 *   db: any,
 *   FieldValue?: any,
 *   signalId: string,
 *   symbol: string,
 *   direction: string,
 *   ownerSource: string,
 *   claimPayload: Record<string, any>,
 *   activeSignals?: any[],
 *   sendTelegram: () => Promise<any>,
 *   sendPush?: (() => Promise<any>) | undefined,
 *   nowMs?: number,
 *   clock?: () => number,
 *   config?: any,
 *   collectionName?: string,
 * }} params
 */
export async function executeClaimFirstDispatch({
  db,
  FieldValue,
  signalId,
  symbol,
  direction,
  ownerSource,
  claimPayload,
  activeSignals = [],
  sendTelegram,
  sendPush,
  nowMs,
  clock,
  config = loadPhase10AConfig(),
  collectionName = 'signals',
}) {
  const hasExplicitNow = typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0;
  const resolveNow = () => (typeof clock === 'function' ? clock() : hasExplicitNow ? nowMs : Date.now());
  const startNowMs = resolveNow();
  if (config.shadowMode) {
    let existingDoc = null;
    if (db && typeof db.collection === 'function') {
      try {
        const snap = await db.collection(collectionName).doc(signalId).get();
        existingDoc = snap && snap.exists ? snap.data() : null;
      } catch {
        existingDoc = null;
      }
    }
    const shadow = evaluateShadowReconciliation({
      signalId,
      symbol,
      direction,
      ownerSource,
      existingDoc,
      activeSignals,
      nowMs: startNowMs,
      config,
    });
    return {
      mode: 'SHADOW',
      dispatched: false,
      pushDispatched: false,
      shadow,
    };
  }

  const claimResult = await acquireSignalDispatchClaim({
    db,
    FieldValue,
    signalId,
    symbol,
    direction,
    ownerSource,
    claimPayload,
    activeSignals,
    nowMs: startNowMs,
    config,
    collectionName,
  });

  if (!claimResult.acquired) {
    return {
      mode: 'CLAIM_FIRST',
      dispatched: false,
      pushDispatched: false,
      claimResult,
    };
  }

  let outcomeStatus = 'FAILED';
  let telegramMessageId;
  let telegramError = null;
  try {
    const tg = await sendTelegram();
    if (tg && (tg.sent === true || tg.status === 'SENT')) {
      outcomeStatus = 'SENT';
      telegramMessageId = tg.messageId;
    } else if (tg && tg.status === 'PENDING') {
      outcomeStatus = 'PENDING';
    } else {
      outcomeStatus = 'FAILED';
    }
  } catch (err) {
    outcomeStatus = 'FAILED';
    telegramError = err instanceof Error ? err.message : String(err);
  }

  const finalizeResult = await finalizeSignalDispatchClaim({
    db,
    FieldValue,
    claim: claimResult.claim,
    outcomeStatus,
    telegramMessageId,
    nowMs: resolveNow(),
    collectionName,
  });

  let pushDispatched = false;
  let pushResult = null;
  const shouldPush =
    typeof sendPush === 'function' &&
    finalizeResult.finalized === true &&
    (outcomeStatus === 'SENT' || outcomeStatus === 'PENDING') &&
    claimResult.reason !== 'FAILED_RETRY_RECLAIMED';

  if (shouldPush) {
    try {
      pushResult = await sendPush();
      pushDispatched = true;
    } catch (err) {
      pushResult = { error: err instanceof Error ? err.message : String(err) };
    }
  }

  return {
    mode: 'CLAIM_FIRST',
    dispatched: outcomeStatus === 'SENT',
    outcomeStatus,
    telegramMessageId,
    telegramError,
    pushDispatched,
    pushResult,
    claimResult,
    finalizeResult,
  };
}
