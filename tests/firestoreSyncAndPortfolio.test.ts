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
  getBstDateInfo,
  getCanonicalBstDayBounds,
  groupSignalsByBstDate,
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
