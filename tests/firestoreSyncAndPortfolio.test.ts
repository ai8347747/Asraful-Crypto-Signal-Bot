import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mapFirestoreDocToSignal,
  normalizeFirestoreSignalStatus,
  parseFirestoreEpochMs,
} from '../src/services/firestoreSignalsSync.ts';
import {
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
  assert.equal(day.breakevenEarlyExitCount, 2); // 1 BE + 1 STALE_TRADE
  assert.equal(day.beTrailedCount, 1);
  assert.equal(day.staleTradeCount, 1);
  assert.equal(day.netRoiPct, 9.0); // 14 - 10 + 4 + 1
  assert.equal(day.avgRoiPct, 2.3); // 9 / 4 = 2.25 -> 2.3

  assert.deepEqual(day.longBreakdown, { wins: 1, losses: 1, pending: 1, resolved: 2, total: 3 });
  assert.deepEqual(day.shortBreakdown, { wins: 0, losses: 0, pending: 1, resolved: 0, total: 1 });

  assert.equal(day.bestCoin?.symbol, 'SOLUSDT');
  assert.equal(day.bestCoin?.roiPct, 14);
  assert.equal(day.worstCoin?.symbol, 'XRPUSDT');
  assert.equal(day.worstCoin?.roiPct, -10);
});
