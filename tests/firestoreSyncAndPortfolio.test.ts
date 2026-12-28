import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFirestoreSignalCreatePayload,
  buildFirestoreSignalUpdatePatch,
  mapFirestoreDocToSignal,
  normalizeFirestoreSignalStatus,
  parseFirestoreEpochMs,
} from '../src/services/firestoreSignalsSync.ts';
import {
  buildDailySummaryFirestorePayload,
  classifyTodayPortfolioSignal,
  computeBstDatePartitionAndStats,
  computeCanonicalPortfolioSummary,
  filterTodayBstSignals,
  getBstDateInfo,
  getCanonicalBstDayBounds,
  groupSignalsByBstDate,
  mapGlobalPortfolioDoc,
  partitionTodayPortfolioSignals,
} from '../src/services/globalPortfolioSync.ts';

test('parseFirestoreEpochMs handles Timestamp, seconds, ISO string, and epoch seconds/ms', () => {
  const sampleMs = 1_766_000_000_000;
  assert.equal(parseFirestoreEpochMs(sampleMs), sampleMs);
  assert.equal(parseFirestoreEpochMs(Math.floor(sampleMs / 1000)), sampleMs);
  assert.equal(parseFirestoreEpochMs(String(sampleMs)), sampleMs);
  assert.equal(parseFirestoreEpochMs({ toMillis: () => sampleMs }), sampleMs);
  assert.equal(parseFirestoreEpochMs({ seconds: Math.floor(sampleMs / 1000), nanoseconds: 0 }), sampleMs);
  assert.equal(parseFirestoreEpochMs('2026-12-17T12:00:00.000Z'), Date.parse('2026-12-17T12:00:00.000Z'));
});

test('normalizeFirestoreSignalStatus normalizes PENDING, OPEN, ACTIVE, TP_HIT, SL_HIT case-insensitively', () => {
  assert.equal(normalizeFirestoreSignalStatus('PENDING'), 'ACTIVE');
  assert.equal(normalizeFirestoreSignalStatus('open'), 'ACTIVE');
  assert.equal(normalizeFirestoreSignalStatus('active'), 'ACTIVE');
  assert.equal(normalizeFirestoreSignalStatus('TP_HIT'), 'TP HIT');
  assert.equal(normalizeFirestoreSignalStatus('sl_hit'), 'SL HIT');
  assert.equal(normalizeFirestoreSignalStatus('COMPLETED', true), 'ACTIVE');
  assert.equal(normalizeFirestoreSignalStatus('COMPLETED', false), 'COMPLETED');
});

test('mapFirestoreDocToSignal hydrates Firestore Timestamp and status aliases cleanly', () => {
  const tsMs = Date.parse('2026-12-17T10:00:00.000Z');
  const sig = mapFirestoreDocToSignal('sig_test_1', {
    symbol: 'solusdt',
    direction: 'long',
    status: 'pending',
    entryPrice: 180,
    stopLoss: 175,
    tp1: 181.8,
    recommendedLeverage: 10,
    createdAt: { toMillis: () => tsMs },
    sharedFeed: true,
  });

  assert.equal(sig.id, 'sig_test_1');
  assert.equal(sig.symbol, 'SOLUSDT');
  assert.equal(sig.direction, 'LONG');
  assert.equal(sig.signalStatus, 'ACTIVE');
  assert.equal(sig.createdAt, tsMs);
  assert.equal(sig.entryPrice, 180);
  assert.equal(sig.stopLoss, 175);
});

test('strict Asia/Dhaka (UTC+6) day boundary excludes previous BST day trades from Today and matches Calendar', () => {
  const nowMs = Date.parse('2026-12-18T10:00:00.000Z'); // 16:00 BST on Dec 18
  const { dateKey: todayKey, dayStartMs } = getCanonicalBstDayBounds(nowMs);
  const yesterdayMs = dayStartMs - 4 * 3600_000; // Dec 17 20:00 BST
  const yesterdayKey = getBstDateInfo(yesterdayMs).dateKey;

  assert.equal(todayKey, '2026-12-18');
  assert.equal(yesterdayKey, '2026-12-17');

  // Previous day open BE trade must stay on Dec 17 BST, NOT leak into Dec 18 BST "Today"
  const yesterdayActive = mapFirestoreDocToSignal('yesterday_active', {
    symbol: 'API3USDT',
    direction: 'LONG',
    signalStatus: 'ACTIVE',
    entryPrice: 1.0,
    stopLoss: 0.96,
    tp1: 1.01,
    recommendedLeverage: 10,
    slTrailedToBreakeven: true,
    createdAtMs: yesterdayMs,
  });

  // Today BST signals (1 Pending, 1 Live +10% ROI Win, 1 SL Hit Loss)
  const todayPending = mapFirestoreDocToSignal('today_pending', {
    symbol: '1000SHIBUSDT',
    direction: 'LONG',
    status: 'PENDING',
    entryPrice: 0.003185,
    stopLoss: 0.0031,
    tp1: 0.003217,
    recommendedLeverage: 10,
    createdAtMs: dayStartMs + 60_000, // 00:01 BST Dec 18
  });

  const todayLiveWin = mapFirestoreDocToSignal('today_live_win', {
    symbol: 'ENAUSDT',
    direction: 'LONG',
    signalStatus: 'ACTIVE',
    entryPrice: 1.0,
    stopLoss: 0.95,
    tp1: 1.01,
    recommendedLeverage: 10,
    createdAtMs: dayStartMs + 3600_000, // 01:00 BST Dec 18
  });

  const todaySlLoss = mapFirestoreDocToSignal('today_sl_loss', {
    symbol: 'BTCUSDT',
    direction: 'LONG',
    signalStatus: 'SL HIT',
    entryPrice: 90000,
    stopLoss: 88000,
    tp1: 91000,
    recommendedLeverage: 10,
    createdAtMs: dayStartMs + 7200_000, // 02:00 BST Dec 18
    slHitAt: dayStartMs + 9000_000,
    slHitPrice: 88000,
  });

  const livePrices = {
    API3USDT: 1.0055,
    '1000SHIBUSDT': 0.00321, // +7.8% ROI -> still PENDING
    ENAUSDT: 1.012, // +12.0% ROI -> WIN_10
    BTCUSDT: 88000, // SL HIT -> LOSS
  };

  const allSignals = [yesterdayActive, todayPending, todayLiveWin, todaySlLoss];

  const homeSummary = computeCanonicalPortfolioSummary(allSignals, livePrices, {}, nowMs);
  const portfolioPartition = partitionTodayPortfolioSignals(allSignals, { livePrices }, nowMs);
  const calendarGrouped = groupSignalsByBstDate(allSignals, { livePrices });
  const { stats: calendarToday } = computeBstDatePartitionAndStats(allSignals, { livePrices }, todayKey, nowMs);

  // Home === Portfolio === History Calendar (100% single source of truth)
  assert.equal(homeSummary.totalCoins, 3);
  assert.equal(homeSummary.gainers10Count, 1);
  assert.equal(homeSummary.lossCount, 1);
  assert.equal(homeSummary.pendingCount, 1);
  assert.equal(homeSummary.gainers10Count + homeSummary.lossCount + homeSummary.pendingCount, homeSummary.totalCoins);

  assert.equal(portfolioPartition.todaySignals.length, homeSummary.totalCoins);
  assert.equal(portfolioPartition.gainers10.length, homeSummary.gainers10Count);
  assert.equal(portfolioPartition.lossCoins.length, homeSummary.lossCount);
  assert.equal(portfolioPartition.pendingCoins.length, homeSummary.pendingCount);

  assert.equal(calendarToday.total, homeSummary.totalCoins);
  assert.equal(calendarToday.wins, homeSummary.gainers10Count);
  assert.equal(calendarToday.losses, homeSummary.lossCount);
  assert.equal(calendarToday.pending, homeSummary.pendingCount);
  assert.equal(calendarToday.wins + calendarToday.losses + calendarToday.pending, calendarToday.total);

  // Yesterday's signal remains tracked strictly on Dec 17 BST in Calendar
  assert.equal(calendarGrouped.byDate[yesterdayKey].total, 1);
  assert.equal(calendarGrouped.byDate[yesterdayKey].pending, 1);
});

test('getBstDateInfo splits UTC midnight transitions cleanly into Asia/Dhaka BST calendar days', () => {
  const bstLateNightMs = Date.parse('2026-12-18T17:30:00.000Z'); // 23:30 BST Dec 18
  const bstEarlyMorningMs = Date.parse('2026-12-18T18:30:00.000Z'); // 00:30 BST Dec 19

  assert.equal(getBstDateInfo(bstLateNightMs).dateKey, '2026-12-18');
  assert.equal(getBstDateInfo(bstEarlyMorningMs).dateKey, '2026-12-19');
});

test('filterTodayBstSignals & mapFirestoreDocToSignal exclude historical/undated signals and bind strict BST dateKey', () => {
  const nowMs = Date.parse('2026-12-18T10:00:00.000Z'); // 16:00 BST Dec 18
  const { dateKey: todayKey, dayStartMs, dayEndMs } = getCanonicalBstDayBounds(nowMs);

  // Historical doc missing createdAt/createdAtMs (only updatedAt today) must NOT leak into Today
  const undatedUpdatedToday = mapFirestoreDocToSignal('legacy_updated_only', {
    symbol: 'ETHUSDT',
    direction: 'LONG',
    entryPrice: 3000,
    stopLoss: 2900,
    tp1: 3030,
    updatedAt: { toMillis: () => nowMs },
  });
  assert.equal(undatedUpdatedToday.createdAt, 0);

  const justBeforeMidnightBst = mapFirestoreDocToSignal('yesterday_23_59', {
    symbol: 'XRPUSDT',
    direction: 'LONG',
    entryPrice: 2.0,
    stopLoss: 1.9,
    tp1: 2.02,
    createdAtMs: dayStartMs - 1000,
  });

  const insideTodayBst = mapFirestoreDocToSignal('today_00_00', {
    symbol: 'SOLUSDT',
    direction: 'LONG',
    entryPrice: 180,
    stopLoss: 175,
    tp1: 181.8,
    createdAtMs: dayStartMs,
  });

  const tomorrowBst = mapFirestoreDocToSignal('tomorrow_00_00', {
    symbol: 'ADAUSDT',
    direction: 'LONG',
    entryPrice: 1.0,
    stopLoss: 0.95,
    tp1: 1.01,
    createdAtMs: dayEndMs,
  });

  const todayOnly = filterTodayBstSignals(
    [undatedUpdatedToday, justBeforeMidnightBst, insideTodayBst, tomorrowBst],
    nowMs
  );
  assert.equal(todayOnly.length, 1);
  assert.equal(todayOnly[0].id, 'today_00_00');

  // mapGlobalPortfolioDoc must preserve exact date / dateKey and never fabricate today's dateKey when absent
  const missingDateDoc = mapGlobalPortfolioDoc({ totalCoins: 42 }, false);
  assert.equal(missingDateDoc.dateKey, '');
  assert.notEqual(missingDateDoc.dateKey, todayKey);

  const dateAliasDoc = mapGlobalPortfolioDoc({ date: todayKey, totalCoins: 5, gainers10Count: 2, lossCount: 1 }, false);
  assert.equal(dateAliasDoc.dateKey, todayKey);
  assert.equal(dateAliasDoc.pendingCount, 2);
});

test('groupSignalsByBstDate computes all 8 detailed BST daily metrics accurately', () => {
  const nowMs = Date.parse('2026-12-18T12:00:00.000Z'); // 18:00 BST Dec 18
  const { dateKey, dayStartMs } = getCanonicalBstDayBounds(nowMs);

  // 1. LONG TP1 Hit + BE trailed (+14.0% ROI)
  const longWinBe = mapFirestoreDocToSignal('d_long_win_be', {
    symbol: 'SOLUSDT',
    direction: 'LONG',
    signalStatus: 'TP HIT',
    entryPrice: 100,
    stopLoss: 100,
    originalStopLoss: 95,
    tp1: 101,
    recommendedLeverage: 10,
    slTrailedToBreakeven: true,
    createdAtMs: dayStartMs + 60_000,
  });

  // 2. LONG Direct SL Hit before TP1 (-10.0% ROI)
  const longSl = mapFirestoreDocToSignal('d_long_sl', {
    symbol: 'XRPUSDT',
    direction: 'LONG',
    signalStatus: 'SL HIT',
    entryPrice: 2.0,
    stopLoss: 1.98,
    tp1: 2.02,
    recommendedLeverage: 10,
    slHitPrice: 1.98,
    createdAtMs: dayStartMs + 120_000,
  });

  // 3. LONG Still Running / Pending (+4.0% ROI)
  const longPending = mapFirestoreDocToSignal('d_long_pending', {
    symbol: 'ETHUSDT',
    direction: 'LONG',
    signalStatus: 'ACTIVE',
    entryPrice: 3000,
    stopLoss: 2940,
    tp1: 3030,
    recommendedLeverage: 10,
    createdAtMs: dayStartMs + 180_000,
  });

  // 4. SHORT STALE_TRADE Early Exit / Pending (+1.0% ROI)
  const shortStale = mapFirestoreDocToSignal('d_short_stale', {
    symbol: 'BTCUSDT',
    direction: 'SHORT',
    signalStatus: 'ACTIVE',
    entryPrice: 100000,
    stopLoss: 101000,
    tp1: 99000,
    recommendedLeverage: 10,
    timeStopTriggered: true,
    earlyExitReason: 'EARLY_EXIT / STALE_TRADE (>24 bars)',
    createdAtMs: dayStartMs + 240_000,
  });

  const livePrices = {
    SOLUSDT: 101.4, // +14.0%
    XRPUSDT: 1.98, // -10.0% SL
    ETHUSDT: 3012, // +4.0%
    BTCUSDT: 99900, // +1.0%
  };

  const grouped = groupSignalsByBstDate([longWinBe, longSl, longPending, shortStale], { livePrices });
  const day = grouped.byDate[dateKey];

  assert.equal(day.total, 4);
  assert.equal(day.wins, 1);
  assert.equal(day.losses, 1);
  assert.equal(day.pending, 2);
  assert.equal(day.resolvedCount, 2);
  assert.equal(day.winRatePct, 50); // 1 / (1 + 1) excluding pending
  assert.equal(day.breakevenEarlyExitCount, 1); // 1 STALE_TRADE (WIN_10 locks permanently at +10%, no BE trail)
  assert.equal(day.beTrailedCount, 0);
  assert.equal(day.staleTradeCount, 1);
  assert.equal(day.netRoiPct, 5); // (14-1.0) + (-10-1.0) + (4-1.0) + (1-1.0) = 13.0 - 11.0 + 3.0 + 0.0
  assert.equal(day.avgRoiPct, 1.25); // 5 / 4 = 1.25

  assert.deepEqual(day.longBreakdown, { wins: 1, losses: 1, beCount: 0, pending: 1, resolved: 2, total: 3 });
  assert.deepEqual(day.shortBreakdown, { wins: 0, losses: 0, beCount: 0, pending: 1, resolved: 0, total: 1 });

  assert.equal(day.bestCoin?.symbol, 'SOLUSDT');
  assert.equal(day.bestCoin?.roiPct, 13);
  assert.equal(day.worstCoin?.symbol, 'XRPUSDT');
  assert.equal(day.worstCoin?.roiPct, -11);
});

test('buildFirestoreSignalCreatePayload & buildFirestoreSignalUpdatePatch preserve immutable fields and persist TP1/SL outcomes permanently', () => {
  const createdMs = Date.parse('2026-12-18T08:00:00.000Z');
  const tp1HitMs = createdMs + 15 * 60_000;
  const slHitMs = createdMs + 45 * 60_000;

  const baseSig = mapFirestoreDocToSignal('perm_sig_1', {
    symbol: 'SOLUSDT',
    direction: 'LONG',
    entryPrice: 150,
    stopLoss: 147,
    tp1: 151.5,
    tp2: 153,
    tp3: 155,
    recommendedLeverage: 10,
    confidence: 88,
    source: 'LIVE_SCANNER',
    createdAtMs: createdMs,
  });

  const createPayload = buildFirestoreSignalCreatePayload(
    baseSig,
    'perm_sig_1',
    'user_uid_1',
    'ACTIVE',
    'SENT',
    'SERVER_TS'
  );

  assert.equal(createPayload.id, 'perm_sig_1');
  assert.equal(createPayload.entryPrice, 150);
  assert.equal(createPayload.originalStopLoss, 147);
  assert.equal(createPayload.tp1, 151.5);
  assert.equal(createPayload.sharedFeed, true);
  assert.equal(createPayload.createdAtMs, createdMs);

  // Simulate TP1 HIT update -> must NOT include immutable fields, MUST persist tp1HitAt, tpLevelsHit, BE stop, ROI & peakRoiPct
  const tpHitSig = {
    ...baseSig,
    signalStatus: 'TP HIT' as const,
    stopLoss: 150,
    slTrailedToBreakeven: true,
    tp1HitAt: tp1HitMs,
    livePriceAtSignal: 151.8,
    maxFavorableExcursionPct: 1.4,
    tpTargets: (baseSig.tpTargets || []).map((t, idx) =>
      idx === 0 ? { ...t, hit: true, hitTimestamp: tp1HitMs } : t
    ),
  };

  const tpPatch = buildFirestoreSignalUpdatePatch(
    tpHitSig,
    'TP HIT',
    'SENT',
    createPayload,
    'SERVER_TS_2'
  );

  assert.equal('createdAt' in tpPatch, false);
  assert.equal('createdAtMs' in tpPatch, false);
  assert.equal('entryPrice' in tpPatch, false);
  assert.equal('tp1' in tpPatch, false);
  assert.equal(tpPatch.signalStatus, 'TP HIT');
  assert.equal(tpPatch.originalStopLoss, 147);
  assert.equal(tpPatch.stopLoss, 150);
  assert.equal(tpPatch.slTrailedToBreakeven, true);
  assert.equal(tpPatch.tp1HitAt, tp1HitMs);
  assert.deepEqual(tpPatch.tpLevelsHit, [1]);
  assert.equal(tpPatch.roiPct, 12);
  assert.equal(tpPatch.peakRoiPct, 14);

  // Simulate SL HIT update on another record -> must save slHitAt, slHitPrice, negative roiPct
  const slSig = {
    ...baseSig,
    id: 'perm_sig_sl',
    signalStatus: 'SL HIT' as const,
    slHitAt: slHitMs,
    slHitPrice: 147,
    maxFavorableExcursionPct: 0.3,
  };
  const slPatch = buildFirestoreSignalUpdatePatch(
    slSig,
    'SL HIT',
    'SENT',
    createPayload,
    'SERVER_TS_3'
  );
  assert.equal(slPatch.signalStatus, 'SL HIT');
  assert.equal(slPatch.slHitAt, slHitMs);
  assert.equal(slPatch.slHitPrice, 147);
  assert.equal(slPatch.roiPct, -20);
});

test('classifyTodayPortfolioSignal honors persisted tp1HitAt & peakRoiPct and buildDailySummaryFirestorePayload outputs valid daily fields', () => {
  const nowMs = Date.parse('2026-12-18T14:00:00.000Z');
  const { dateKey, dayStartMs } = getCanonicalBstDayBounds(nowMs);

  const persistedTpWin = mapFirestoreDocToSignal('persisted_tp1_win', {
    symbol: 'AVAXUSDT',
    direction: 'LONG',
    signalStatus: 'ACTIVE', // even if status stayed ACTIVE while peakRoiPct/tp1HitAt was stored
    entryPrice: 40,
    stopLoss: 38.8,
    tp1: 40.4,
    recommendedLeverage: 10,
    tp1HitAt: dayStartMs + 300_000,
    peakRoiPct: 14.5,
    createdAtMs: dayStartMs + 60_000,
  });

  // Live price pulled back to entry (40.0), but persisted tp1HitAt/peakRoiPct preserves WIN_10
  const classification = classifyTodayPortfolioSignal(persistedTpWin, { livePrices: { AVAXUSDT: 40 } });
  assert.equal(classification.bucket, 'WIN_10');
  assert.equal(classification.tp10Hit, true);

  const grouped = groupSignalsByBstDate([persistedTpWin], { livePrices: { AVAXUSDT: 40 } });
  const dayStats = grouped.byDate[dateKey];
  const allMetrics = computeCanonicalPortfolioSummary([persistedTpWin], { AVAXUSDT: 40 }, {}, nowMs);
  const firestoreSummary = buildDailySummaryFirestorePayload(dayStats, allMetrics);

  assert.equal(firestoreSummary.dateKey, dateKey);
  assert.equal(firestoreSummary.totalCoins, 1);
  assert.equal(firestoreSummary.gainers10Count, 1);
  assert.equal(firestoreSummary.lossCount, 0);
  assert.equal(firestoreSummary.pendingCount, 0);
  assert.equal(firestoreSummary.resolvedCount, 1);
  assert.equal(firestoreSummary.winRatePct, 100);
  assert.equal(firestoreSummary.longWins, 1);
  assert.equal(firestoreSummary.longTotal, 1);
  assert.equal(firestoreSummary.bestCoinSymbol, 'AVAXUSDT');

  // Regression: gross +10.5% (+1.05% spot at 10x = +9.5% NET after 0.10% fee) must NOT latch WIN_10
  const grossOnlyPeak = mapFirestoreDocToSignal('gross_only_peak', {
    symbol: 'DOGEUSDT',
    direction: 'LONG',
    signalStatus: 'ACTIVE',
    entryPrice: 0.10,
    stopLoss: 0.098,
    tp1: 0.10112,
    recommendedLeverage: 10,
    peakRoiPct: 10.5, // stale gross peak without server roi10Hit / tp1Hit
    maxFavorableExcursionPct: 1.05,
    createdAtMs: dayStartMs + 90_000,
  });
  const grossCheck = classifyTodayPortfolioSignal(grossOnlyPeak, { livePrices: { DOGEUSDT: 0.10105 } });
  assert.equal(grossCheck.bucket, 'PENDING');
  assert.equal(grossCheck.displayRoiPct, 9.5);
});
