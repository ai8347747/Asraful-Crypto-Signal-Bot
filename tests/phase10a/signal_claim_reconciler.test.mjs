/**
 * Phase 10A Comprehensive Test Suite (Zero External Dependencies, Node 22 ESM)
 *
 * Tests:
 *   1. Safe default feature flags (claimEnabled=false, shadowMode=true)
 *   2. Shadow-mode zero-mutation guarantee (no Telegram, no FCM, no Firestore writes)
 *   3. Canonical ID consistency & firestore.rules regex/allowlist compliance
 *   4. Concurrent dual-scanner race (CLOUD_SCANNER vs AUTO_SCANNER -> exactly 1 winner)
 *   5. Duplicate signal prevention (SENT + legacy cloud_* / srv_* active dupes)
 *   6. Scanner crash & claim expiration recovery (within TTL blocked, past TTL reclaimed)
 *   7. Ownership fencing (slow crashed scanner cannot clobber peer claim/SENT state)
 *   8. Telegram dispatch failure cooldown & legitimate retry recovery (no permanent block)
 *   9. Firestore free-tier operation count telemetry per dispatch
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PHASE10A_SIGNAL_FIELD_ALLOWLIST,
  buildCanonicalSignalId,
  executeClaimFirstDispatch,
  finalizeSignalDispatchClaim,
  isValidFirestoreSignalId,
  loadPhase10AConfig,
  sanitizeSignalClaimPayload,
} from '../../shared/signalClaimReconciler.mjs';

/**
 * Serialized in-memory Firestore emulator mock supporting atomic `runTransaction`,
 * `tx.get`, `tx.create` (code 6 ALREADY_EXISTS), `tx.set(merge)`, and quota counters.
 */
function createMockFirestore() {
  const store = new Map();
  const metrics = { reads: 0, writes: 0, transactions: 0 };
  let txChain = Promise.resolve();

  const clone = (obj) => (obj ? structuredClone(obj) : obj);
  const makeSnap = (id) => ({
    id,
    exists: store.has(id),
    data: () => clone(store.get(id)),
  });

  const makeDocRef = (col, id) => ({
    _key: `${col}/${id}`,
    get: async () => {
      metrics.reads += 1;
      return makeSnap(`${col}/${id}`);
    },
  });

  const db = {
    metrics,
    store,
    collection: (col) => ({
      doc: (id) => makeDocRef(col, id),
    }),
    runTransaction: async (fn) => {
      const run = async () => {
        metrics.transactions += 1;
        const stagedWrites = [];
        const tx = {
          get: async (docRef) => {
            metrics.reads += 1;
            // Subtle async yield to interleave concurrent callers outside transaction lock
            await Promise.resolve();
            return makeSnap(docRef._key);
          },
          create: (docRef, data) => {
            stagedWrites.push({ type: 'create', key: docRef._key, data: clone(data) });
          },
          set: (docRef, data, opts = {}) => {
            stagedWrites.push({ type: 'set', key: docRef._key, data: clone(data), merge: Boolean(opts.merge) });
          },
        };
        const result = await fn(tx);
        for (const w of stagedWrites) {
          if (w.type === 'create') {
            if (store.has(w.key)) {
              const err = new Error(`ALREADY_EXISTS: Document ${w.key} already exists`);
              err.code = 6;
              throw err;
            }
            store.set(w.key, w.data);
          } else if (w.merge && store.has(w.key)) {
            store.set(w.key, { ...store.get(w.key), ...w.data });
          } else {
            store.set(w.key, w.data);
          }
          metrics.writes += 1;
        }
        return result;
      };

      const next = txChain.then(run, run);
      txChain = next.catch(() => {});
      return next;
    },
  };

  return db;
}

function makeBasePayload(id, overrides = {}) {
  return {
    id,
    symbol: 'BTCUSDT',
    direction: 'LONG',
    timeframe: '15M',
    exchange: 'Binance Futures',
    confidence: 84,
    entryPrice: 95000,
    livePriceAtSignal: 95000,
    recommendedLeverage: 6,
    marginMode: 'CROSS',
    stopLoss: 93800,
    originalStopLoss: 93800,
    slBasisLabel: 'Structural ATR Stop-Loss',
    tp1: 96583.33,
    tp2: 97533.33,
    tp3: 98800,
    tpLevelsHit: [],
    roiPct: 0,
    peakRoiPct: 0,
    maxFavorableExcursionPct: 0,
    slDistancePct: 1.26,
    tp1RoiPct: 10.0,
    riskRewardRatio: '1:1.32',
    signalTier: 'SNIPER',
    signalStatus: 'ACTIVE',
    tp1AlertSent: false,
    tp2AlertSent: false,
    beAlertSent: false,
    slAlertSent: false,
    smcReason: 'Phase 10A test payload',
    formattedDhakaTime: '21 Dec 2026, 11:00 AM BST',
    ownerId: 'classic_scanner_bot',
    sharedFeed: true,
    slTrailedToBreakeven: false,
    createdAtMs: 1_800_000_000_000,
    ...overrides,
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

// 1. Safe default feature flags
await test('Default feature flags keep production untouched (claimEnabled=false, shadowMode=true)', () => {
  const cfg = loadPhase10AConfig({});
  assert.equal(cfg.claimEnabled, false);
  assert.equal(cfg.shadowMode, true);
  assert.equal(cfg.claimTtlMs, 120_000);
  assert.equal(cfg.failedRetryCooldownMs, 60_000);
  assert.equal(cfg.bucketMs, 3_600_000);
});

// 2. Canonical ID & rules allowlist
await test('Canonical signalId is identical across engines and passes firestore.rules validation', () => {
  const ts = 1_800_000_000_000;
  const idA = buildCanonicalSignalId('BTCUSDT', 'LONG', ts);
  const idB = buildCanonicalSignalId('btcusdt', 'long', ts + 59_000);
  assert.equal(idA, idB);
  assert.ok(isValidFirestoreSignalId(idA));
  assert.match(idA, /^sig_BTCUSDT_LONG_\d+$/);

  const dirty = makeBasePayload(idA, {
    extraShadowField: 'should_be_stripped',
    entryAdx: 31,
    slBasisLabel: undefined,
  });
  const clean = sanitizeSignalClaimPayload(dirty);
  assert.equal('extraShadowField' in clean, false);
  assert.equal('entryAdx' in clean, false);
  assert.equal('slBasisLabel' in clean, false);
  for (const key of Object.keys(clean)) {
    assert.ok(PHASE10A_SIGNAL_FIELD_ALLOWLIST.includes(key), `Unexpected key: ${key}`);
  }
});

// 3. Shadow mode — zero mutations
await test('Shadow mode performs zero Telegram sends, zero FCM pushes, and zero Firestore writes', async () => {
  const db = createMockFirestore();
  let tgCalls = 0;
  let pushCalls = 0;
  const nowMs = 1_800_000_000_000;
  const signalId = buildCanonicalSignalId('ETHUSDT', 'SHORT', nowMs);

  const res = await executeClaimFirstDispatch({
    db,
    signalId,
    symbol: 'ETHUSDT',
    direction: 'SHORT',
    ownerSource: 'CLASSIC_SCANNER',
    claimPayload: makeBasePayload(signalId, { symbol: 'ETHUSDT', direction: 'SHORT' }),
    nowMs,
    config: { ...loadPhase10AConfig({ PHASE10A_CLAIM_ENABLED: 'true', PHASE10A_SHADOW_MODE: 'true' }) },
    sendTelegram: async () => { tgCalls += 1; return { sent: true, messageId: 101 }; },
    sendPush: async () => { pushCalls += 1; return { sentCount: 1 }; },
  });

  assert.equal(res.mode, 'SHADOW');
  assert.equal(res.shadow.decision, 'WOULD_NEW_CLAIM');
  assert.equal(res.dispatched, false);
  assert.equal(tgCalls, 0);
  assert.equal(pushCalls, 0);
  assert.equal(db.metrics.writes, 0);
  assert.equal(db.store.size, 0);
});

// 4. Concurrent dual-worker execution
await test('Concurrent CLASSIC_SCANNER vs AUTO_SCANNER race produces exactly 1 winner, 1 Telegram, 1 FCM', async () => {
  const db = createMockFirestore();
  const nowMs = 1_800_000_000_000;
  const signalId = buildCanonicalSignalId('SOLUSDT', 'LONG', nowMs);
  const cfg = loadPhase10AConfig({ PHASE10A_CLAIM_ENABLED: 'true', PHASE10A_SHADOW_MODE: 'false' });

  let tgCount = 0;
  let pushCount = 0;

  const [classicRes, serverRes] = await Promise.all([
    executeClaimFirstDispatch({
      db,
      signalId,
      symbol: 'SOLUSDT',
      direction: 'LONG',
      ownerSource: 'CLASSIC_SCANNER',
      claimPayload: makeBasePayload(signalId, { symbol: 'SOLUSDT' }),
      nowMs,
      config: cfg,
      sendTelegram: async () => { tgCount += 1; return { sent: true, messageId: 777 }; },
      sendPush: async () => { pushCount += 1; return { sentCount: 3 }; },
    }),
    executeClaimFirstDispatch({
      db,
      signalId,
      symbol: 'SOLUSDT',
      direction: 'LONG',
      ownerSource: 'AUTO_SCANNER',
      claimPayload: makeBasePayload(signalId, { symbol: 'SOLUSDT' }),
      nowMs,
      config: cfg,
      sendTelegram: async () => { tgCount += 1; return { sent: true, messageId: 778 }; },
      sendPush: async () => { pushCount += 1; return { sentCount: 3 }; },
    }),
  ]);

  const winners = [classicRes, serverRes].filter((r) => r.claimResult?.acquired);
  const losers = [classicRes, serverRes].filter((r) => !r.claimResult?.acquired);
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal(losers[0].claimResult.reason, 'ACTIVE_CLAIM');
  assert.equal(tgCount, 1);
  assert.equal(pushCount, 1);

  const stored = db.store.get(`signals/${signalId}`);
  assert.equal(stored.telegramStatus, 'SENT');
  assert.equal(stored.newAlertSent, true);
  assert.equal(stored.telegramMessageId, 777);
  // Free-tier quota check: 1 winner create + 1 finalize = 2 writes total, 2 reads total
  assert.equal(db.metrics.writes, 2);
  console.log(`   Quota metrics (concurrent dual-scanner): reads=${db.metrics.reads}, writes=${db.metrics.writes}, txs=${db.metrics.transactions}`);
});

// 5. Duplicate signal prevention (SENT + legacy active cloud_*/srv_*)
await test('Duplicate attempts after SENT and legacy active cloud_*/srv_* docs are blocked', async () => {
  const db = createMockFirestore();
  const nowMs = 1_800_000_000_000;
  const signalId = buildCanonicalSignalId('BNBUSDT', 'LONG', nowMs);
  const cfg = loadPhase10AConfig({ PHASE10A_CLAIM_ENABLED: 'true', PHASE10A_SHADOW_MODE: 'false' });

  // First dispatch succeeds
  await executeClaimFirstDispatch({
    db,
    signalId,
    symbol: 'BNBUSDT',
    direction: 'LONG',
    ownerSource: 'CLASSIC_SCANNER',
    claimPayload: makeBasePayload(signalId, { symbol: 'BNBUSDT' }),
    nowMs,
    config: cfg,
    sendTelegram: async () => ({ sent: true, messageId: 901 }),
  });

  // Repeat blocked with ALREADY_SENT
  let repeatTg = 0;
  const dupRes = await executeClaimFirstDispatch({
    db,
    signalId,
    symbol: 'BNBUSDT',
    direction: 'LONG',
    ownerSource: 'AUTO_SCANNER',
    claimPayload: makeBasePayload(signalId, { symbol: 'BNBUSDT' }),
    nowMs: nowMs + 60_000,
    config: cfg,
    sendTelegram: async () => { repeatTg += 1; return { sent: true, messageId: 902 }; },
  });
  assert.equal(dupRes.claimResult.acquired, false);
  assert.equal(dupRes.claimResult.reason, 'ALREADY_SENT');
  assert.equal(repeatTg, 0);

  // Legacy active cloud_* signal blocks new canonical sig_* in same 60m window
  const legacyBlockedId = buildCanonicalSignalId('XRPUSDT', 'SHORT', nowMs);
  const legacyRes = await executeClaimFirstDispatch({
    db,
    signalId: legacyBlockedId,
    symbol: 'XRPUSDT',
    direction: 'SHORT',
    ownerSource: 'AUTO_SCANNER',
    claimPayload: makeBasePayload(legacyBlockedId, { symbol: 'XRPUSDT', direction: 'SHORT' }),
    activeSignals: [
      { id: 'cloud_XRPUSDT_SHORT_499999', symbol: 'XRPUSDT', direction: 'SHORT', signalStatus: 'ACTIVE', source: 'CLOUD_SCANNER', createdAtMs: nowMs - 10 * 60_000 },
    ],
    nowMs,
    config: cfg,
    sendTelegram: async () => { repeatTg += 1; return { sent: true, messageId: 903 }; },
  });
  assert.equal(legacyRes.claimResult.acquired, false);
  assert.equal(legacyRes.claimResult.reason, 'LEGACY_ACTIVE_DUPLICATE');
  assert.equal(repeatTg, 0);
});

// 6. Scanner crash & claim expiration recovery + ownership fencing
await test('Expired SENDING claim recovers after TTL and fences out the crashed original owner', async () => {
  const db = createMockFirestore();
  const t0 = 1_800_000_000_000;
  const signalId = buildCanonicalSignalId('AVAXUSDT', 'LONG', t0);
  const cfg = loadPhase10AConfig({
    PHASE10A_CLAIM_ENABLED: 'true',
    PHASE10A_SHADOW_MODE: 'false',
    PHASE10A_CLAIM_TTL_MS: '60000',
  });

  // Simulate crashed CLASSIC_SCANNER holding SENDING claim at t0
  db.store.set(`signals/${signalId}`, {
    ...makeBasePayload(signalId, { symbol: 'AVAXUSDT' }),
    source: 'CLASSIC_SCANNER',
    telegramStatus: 'SENDING',
    newAlertSent: false,
    updatedAt: t0,
  });

  // Peer attempt at t0 + 30s (within TTL) -> blocked
  const earlyAttempt = await executeClaimFirstDispatch({
    db,
    signalId,
    symbol: 'AVAXUSDT',
    direction: 'LONG',
    ownerSource: 'AUTO_SCANNER',
    claimPayload: makeBasePayload(signalId, { symbol: 'AVAXUSDT' }),
    nowMs: t0 + 30_000,
    config: cfg,
    sendTelegram: async () => ({ sent: true, messageId: 500 }),
  });
  assert.equal(earlyAttempt.claimResult.acquired, false);
  assert.equal(earlyAttempt.claimResult.reason, 'ACTIVE_CLAIM');

  // Peer attempt at t0 + 61s (past TTL) -> recovers claim & dispatches
  let recoveredTg = 0;
  const recovered = await executeClaimFirstDispatch({
    db,
    signalId,
    symbol: 'AVAXUSDT',
    direction: 'LONG',
    ownerSource: 'AUTO_SCANNER',
    claimPayload: makeBasePayload(signalId, { symbol: 'AVAXUSDT' }),
    nowMs: t0 + 61_000,
    config: cfg,
    sendTelegram: async () => { recoveredTg += 1; return { sent: true, messageId: 501 }; },
  });
  assert.equal(recovered.claimResult.acquired, true);
  assert.equal(recovered.claimResult.reason, 'EXPIRED_CLAIM_RECOVERED');
  assert.equal(recovered.outcomeStatus, 'SENT');
  assert.equal(recoveredTg, 1);

  // Stalled original CLASSIC_SCANNER wakes up and attempts to overwrite with FAILED -> fenced out!
  const staleFinalize = await finalizeSignalDispatchClaim({
    db,
    claim: { signalId, ownerSource: 'CLASSIC_SCANNER', fenceTokenMs: t0 },
    outcomeStatus: 'FAILED',
    nowMs: t0 + 70_000,
  });
  assert.equal(staleFinalize.finalized, false);
  assert.equal(staleFinalize.reason, 'ALREADY_SENT');
  assert.equal(db.store.get(`signals/${signalId}`).telegramStatus, 'SENT');
  assert.equal(db.store.get(`signals/${signalId}`).newAlertSent, true);
});

// 7. Telegram failure cooldown & retry recovery
await test('Telegram dispatch failure cools down briefly then allows legitimate retry without duplicate push', async () => {
  const db = createMockFirestore();
  const t0 = 1_800_000_000_000;
  const signalId = buildCanonicalSignalId('LINKUSDT', 'SHORT', t0);
  const cfg = loadPhase10AConfig({
    PHASE10A_CLAIM_ENABLED: 'true',
    PHASE10A_SHADOW_MODE: 'false',
    PHASE10A_FAILED_RETRY_COOLDOWN_MS: '60000',
  });

  // Attempt 1 fails with transient Telegram error
  let pushCount = 0;
  const attempt1 = await executeClaimFirstDispatch({
    db,
    signalId,
    symbol: 'LINKUSDT',
    direction: 'SHORT',
    ownerSource: 'CLASSIC_SCANNER',
    claimPayload: makeBasePayload(signalId, { symbol: 'LINKUSDT', direction: 'SHORT' }),
    nowMs: t0,
    config: cfg,
    sendTelegram: async () => { throw new Error('ETIMEDOUT'); },
    sendPush: async () => { pushCount += 1; return { sentCount: 2 }; },
  });
  assert.equal(attempt1.outcomeStatus, 'FAILED');
  assert.equal(attempt1.pushDispatched, false);
  assert.equal(pushCount, 0);
  assert.equal(db.store.get(`signals/${signalId}`).telegramStatus, 'FAILED');

  // Attempt 2 too soon (10s) -> blocked by cooldown
  const attempt2 = await executeClaimFirstDispatch({
    db,
    signalId,
    symbol: 'LINKUSDT',
    direction: 'SHORT',
    ownerSource: 'AUTO_SCANNER',
    claimPayload: makeBasePayload(signalId, { symbol: 'LINKUSDT', direction: 'SHORT' }),
    nowMs: t0 + 10_000,
    config: cfg,
    sendTelegram: async () => ({ sent: true, messageId: 601 }),
  });
  assert.equal(attempt2.claimResult.acquired, false);
  assert.equal(attempt2.claimResult.reason, 'FAILED_COOLDOWN');

  // Attempt 3 after cooldown (65s) -> legitimate retry succeeds!
  const attempt3 = await executeClaimFirstDispatch({
    db,
    signalId,
    symbol: 'LINKUSDT',
    direction: 'SHORT',
    ownerSource: 'CLASSIC_SCANNER',
    claimPayload: makeBasePayload(signalId, { symbol: 'LINKUSDT', direction: 'SHORT' }),
    nowMs: t0 + 65_000,
    config: cfg,
    sendTelegram: async () => ({ sent: true, messageId: 602 }),
    sendPush: async () => { pushCount += 1; return { sentCount: 2 }; },
  });
  assert.equal(attempt3.claimResult.acquired, true);
  assert.equal(attempt3.claimResult.reason, 'FAILED_RETRY_RECLAIMED');
  assert.equal(attempt3.outcomeStatus, 'SENT');
  assert.equal(attempt3.pushDispatched, false); // at-most-once push guard on retry
  assert.equal(db.store.get(`signals/${signalId}`).telegramMessageId, 602);
});

// 8. Termux & GitHub Actions isolation check
await test('shared/signalClaimReconciler.mjs has zero external npm dependencies and legacy scanner/package.json is removed', () => {
  const src = fs.readFileSync(new URL('../../shared/signalClaimReconciler.mjs', import.meta.url), 'utf8');
  assert.equal(/(^|\n)\s*import\s+/.test(src), false, 'Expected zero ESM import statements for Termux/GitHub Actions isolation');
  assert.equal(/\brequire\s*\(/.test(src), false, 'Expected zero CommonJS require() calls');
  assert.equal(fs.existsSync(new URL('../../scanner/package.json', import.meta.url)), false, 'Legacy scanner/package.json must be removed');
  assert.equal(fs.existsSync(new URL('../../.github/workflows/scanner.yml', import.meta.url)), false, 'Legacy .github/workflows/scanner.yml must be removed');
});

console.log(`\nALL ${passed} PHASE 10A TESTS PASSED.`);
