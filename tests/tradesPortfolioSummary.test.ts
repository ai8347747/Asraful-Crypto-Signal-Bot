import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeTodayTradesPortfolioSummary,
  deduplicateSignalsBySymbolWindow,
  deduplicateTradesBySignalId,
  getTradesPortfolioBstBounds,
  overlayTradesPortfolioRowOntoSignal,
} from '../src/utils/tradesPortfolioSummary.ts';

test('computeTodayTradesPortfolioSummary deduplicates by signal_id/id and enforces exact trades_portfolio buckets', () => {
  const nowMs = Date.parse('2026-12-24T10:00:00.000Z'); // 2026-12-24 BST
  const { dateKey, dayStartMs } = getTradesPortfolioBstBounds(nowMs);
  assert.equal(dateKey, '2026-12-24');

  const rows: Record<string, unknown>[] = [
    // Duplicate WIN row for same signal_id -> must count ONCE as 10%+ ROI
    {
      id: 'row_win_old',
      signal_id: 'sig_BTCUSDT_LONG_1',
      symbol: 'BTCUSDT',
      date_key: dateKey,
      hit_10_pct_roi: false,
      sl_hit_before_10: false,
      final_roi_pct: null,
      created_at_ms: dayStartMs + 60_000,
    },
    {
      id: 'row_win_new',
      signal_id: 'sig_BTCUSDT_LONG_1',
      symbol: 'BTCUSDT',
      date_key: dateKey,
      hit_10_pct_roi: true,
      sl_hit_before_10: false,
      final_roi_pct: -0.01, // hit_10_pct_roi=true ALWAYS wins over negative legacy ROI
      created_at_ms: dayStartMs + 60_000,
    },
    // LOSS via sl_hit_before_10 = true
    {
      id: 'row_loss_sl',
      signal_id: 'sig_SOLUSDT_LONG_2',
      symbol: 'SOLUSDT',
      date_key: dateKey,
      hit_10_pct_roi: false,
      sl_hit_before_10: true,
      final_roi_pct: -5.0,
      created_at_ms: dayStartMs + 120_000,
    },
    // LOSS via final_roi_pct < 0 (even if sl_hit_before_10 is false)
    {
      id: 'row_loss_neg_roi',
      signal_id: 'sig_ETHUSDT_SHORT_3',
      symbol: 'ETHUSDT',
      date_key: dateKey,
      hit_10_pct_roi: false,
      sl_hit_before_10: false,
      final_roi_pct: -2.4,
      created_at_ms: dayStartMs + 180_000,
    },
    // PENDING (neither win nor loss)
    {
      id: 'row_pending_1',
      signal_id: 'sig_XRPUSDT_LONG_4',
      symbol: 'XRPUSDT',
      date_key: dateKey,
      hit_10_pct_roi: false,
      sl_hit_before_10: false,
      final_roi_pct: null,
      created_at_ms: dayStartMs + 240_000,
    },
    // PENDING with 0 ROI (neither win nor negative)
    {
      id: 'row_pending_2',
      symbol: 'ADAUSDT', // falls back to `id` for deduplication
      date_key: dateKey,
      hit_10_pct_roi: false,
      sl_hit_before_10: false,
      final_roi_pct: 0,
      created_at_ms: dayStartMs + 300_000,
    },
    // Yesterday's row -> excluded
    {
      id: 'row_yesterday',
      signal_id: 'sig_DOGEUSDT_LONG_0',
      symbol: 'DOGEUSDT',
      date_key: '2026-12-23',
      hit_10_pct_roi: true,
      sl_hit_before_10: false,
      final_roi_pct: 10.5,
      created_at_ms: dayStartMs - 60_000,
    },
    // TradFi row -> excluded
    {
      id: 'row_tradfi',
      signal_id: 'sig_BZUSDT_SHORT_9',
      symbol: 'BZUSDT',
      date_key: dateKey,
      hit_10_pct_roi: false,
      sl_hit_before_10: true,
      final_roi_pct: -5.0,
      created_at_ms: dayStartMs + 360_000,
    },
  ];

  const summary = computeTodayTradesPortfolioSummary(rows, nowMs);
  assert.equal(summary.dateKey, '2026-12-24');
  assert.equal(summary.gainers10Count, 1);
  assert.equal(summary.lossCount, 2);
  assert.equal(summary.pendingCount, 2);
  assert.equal(summary.beCount, 0);
  assert.equal(summary.totalCoinsToday, 5);
  assert.equal(summary.source, 'trades_portfolio');
});

test('computeTodayTradesPortfolioSummary classifies closed fee-adjusted Break-Even rows in beCount', () => {
  const nowMs = Date.parse('2026-12-24T10:00:00.000Z');
  const { dateKey, dayStartMs } = getTradesPortfolioBstBounds(nowMs);
  const summary = computeTodayTradesPortfolioSummary(
    [
      {
        id: 'be_row_1',
        signal_id: 'sig_LINKUSDT_LONG_1',
        symbol: 'LINKUSDT',
        date_key: dateKey,
        hit_10_pct_roi: false,
        sl_hit_before_10: false,
        final_roi_pct: -0.08,
        closed_at_ms: dayStartMs + 90_000,
        created_at_ms: dayStartMs + 60_000,
      },
      {
        id: 'be_row_2',
        signal_id: 'sig_AVAXUSDT_SHORT_2',
        symbol: 'AVAXUSDT',
        date_key: dateKey,
        hit_10_pct_roi: false,
        sl_hit_before_10: false,
        final_roi_pct: 0.15,
        closed_at_ms: dayStartMs + 150_000,
        created_at_ms: dayStartMs + 120_000,
      },
      {
        id: 'loss_row_beyond_be',
        signal_id: 'sig_SUIUSDT_LONG_3',
        symbol: 'SUIUSDT',
        date_key: dateKey,
        hit_10_pct_roi: false,
        sl_hit_before_10: false,
        final_roi_pct: -0.35,
        closed_at_ms: dayStartMs + 210_000,
        created_at_ms: dayStartMs + 180_000,
      },
    ],
    nowMs
  );
  assert.equal(summary.beCount, 2);
  assert.equal(summary.lossCount, 1);
  assert.equal(summary.gainers10Count, 0);
  assert.equal(summary.pendingCount, 0);
  assert.equal(summary.totalCoinsToday, 3);
});

test('deduplicateSignalsBySymbolWindow collapses duplicate GRAMUSDT opened 30m apart and keeps entries >= 4h apart', () => {
  const t0 = Date.parse('2026-12-24T02:31:00.000Z'); // 08:31 BST
  const t1 = Date.parse('2026-12-24T03:01:00.000Z'); // 09:01 BST (30m later -> duplicate!)
  const t2 = Date.parse('2026-12-24T07:05:00.000Z'); // 13:05 BST (4h4m after 09:01 -> allowed)
  const deduped = deduplicateSignalsBySymbolWindow([
    { id: 'gram_1', symbol: 'GRAMUSDT', createdAt: t0 },
    { id: 'gram_2', symbol: 'GRAMUSDT', createdAt: t1 },
    { id: 'gram_3', symbol: 'GRAMUSDT', createdAt: t2 },
    { id: 'btc_1', symbol: 'BTCUSDT', createdAt: t0 },
  ]);
  assert.equal(deduped.length, 3);
  const ids = deduped.map((x) => x.id).sort();
  assert.deepEqual(ids, ['btc_1', 'gram_2', 'gram_3']);
});

test('deduplicateTradesBySignalId keeps distinct signal_ids on the same symbol and deduplicates identical signal_id', () => {
  const deduped = deduplicateTradesBySignalId([
    { id: 'sig_DOGEUSDT_LONG_499473', signal_id: 'sig_DOGEUSDT_LONG_499473', updatedAt: 1000, portfolioBucket: 'LOSS' },
    { id: 'sig_DOGEUSDT_LONG_499474', signal_id: 'sig_DOGEUSDT_LONG_499474', updatedAt: 2000, portfolioBucket: 'LOSS' },
    { id: 'dup_old', signal_id: 'sig_DOGEUSDT_LONG_499473', updatedAt: 500, portfolioBucket: 'PENDING' },
  ]);
  assert.equal(deduped.length, 2);
  const ids = deduped.map((x) => x.signal_id).sort();
  assert.deepEqual(ids, ['sig_DOGEUSDT_LONG_499473', 'sig_DOGEUSDT_LONG_499474']);
  const kept499473 = deduped.find((x) => x.signal_id === 'sig_DOGEUSDT_LONG_499473');
  assert.equal(kept499473?.portfolioBucket, 'LOSS');
});

test('overlayTradesPortfolioRowOntoSignal promotes PENDING signals_history row to authoritative trades_portfolio LOSS and caps legacy wide SL to -5% Net', () => {
  const baseSignal = {
    id: 'sig_DOGEUSDT_LONG_499474',
    symbol: 'DOGEUSDT',
    direction: 'LONG',
    entryPrice: 0.0505,
    status: 'PENDING',
    signalStatus: 'ACTIVE',
    recommendedLeverage: 8,
    stopLoss: 0.0499,
  };
  const tradeRow = {
    id: 'sig_DOGEUSDT_LONG_499474',
    signal_id: 'sig_DOGEUSDT_LONG_499474',
    symbol: 'DOGEUSDT',
    direction: 'LONG',
    entry_price: 0.0505,
    date_key: '2026-12-24',
    hit_10_pct_roi: false,
    sl_hit_before_10: true,
    final_roi_pct: -10.24,
    exit_price: 0.0499,
    close_reason: 'SL_HIT',
    closed_at_ms: Date.parse('2026-12-24T06:00:00.000Z'),
    recommended_leverage: 8,
    stop_loss: 0.0499,
  };
  // At 8x with 0.10% round-trip fee (0.80% on margin), -5.0% Net SL move = (5.0 - 0.8) / 8 = 0.525%
  // 0.0505 * (1 - 0.00525) = 0.050234875 -> rounded to 0.05023
  const expectedSlPrice = 0.05023;

  const apiResult = overlayTradesPortfolioRowOntoSignal(baseSignal, tradeRow, { apiFormat: true });
  assert.equal(apiResult.portfolioBucket, 'LOSS');
  assert.equal(apiResult.portfolioSource, 'trades_portfolio');
  assert.equal(apiResult.status, 'LOSS_5');
  assert.equal(apiResult.signalStatus, 'LOSS_5');
  assert.equal(apiResult.sl_hit_before_10, true);
  assert.equal(apiResult.finalRoiPct, -5.0);
  assert.equal(apiResult.closeReason, 'NET_SL_5');
  assert.equal(apiResult.stopLoss, expectedSlPrice);
  assert.equal(apiResult.closedPrice, expectedSlPrice);
  assert.equal(apiResult.dateKey, '2026-12-24');

  const browserResult = overlayTradesPortfolioRowOntoSignal(baseSignal, tradeRow, { apiFormat: false });
  assert.equal(browserResult.portfolioBucket, 'LOSS');
  assert.equal(browserResult.signalStatus, 'SL HIT');
  assert.equal(browserResult.status, 'LOSS_5');
  assert.equal(browserResult.finalRoiPct, -5.0);
  assert.equal(browserResult.closeReason, 'NET_SL_5');
  assert.equal(browserResult.stopLoss, expectedSlPrice);
  assert.equal(browserResult.closedPrice, expectedSlPrice);
});

