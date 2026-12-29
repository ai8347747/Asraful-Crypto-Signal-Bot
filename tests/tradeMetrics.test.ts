import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ROUND_TRIP_FEE_RATE,
  calculateTradeMetrics,
  clampLeverage,
  classifyTradeOutcomeBucket,
  computeBreakEvenPrice,
  computeStrictWinRatePct,
  isBreakEvenNetRoi,
  isValidCryptoTicker,
} from '../src/utils/tradeMetrics.ts';

function approxEqual(actual: number, expected: number, eps = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `Expected ${actual} to be within ${eps} of ${expected}`
  );
}

test('ROUND_TRIP_FEE_RATE defaults to 0.001 (0.10%)', () => {
  assert.equal(ROUND_TRIP_FEE_RATE, 0.001);
});

test('calculateTradeMetrics computes exact LONG fee-adjusted TP, SL, ROI, and auto-close triggers (5x max leverage)', () => {
  const entry = 100;
  const leverage = 5;
  const feeOnMarginPct = ROUND_TRIP_FEE_RATE * leverage * 100; // 0.5%

  const expectedTp = entry * (1 + (12 + feeOnMarginPct) / (leverage * 100)); // +2.50%
  const expectedSl = entry * (1 - (6 - feeOnMarginPct) / (leverage * 100)); // -1.10% breathing room

  const open = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: entry,
    currentPrice: 100.5,
    leverage,
    feeRate: ROUND_TRIP_FEE_RATE,
  });

  approxEqual(open.feeOnMarginPct, 0.5);
  approxEqual(open.rawRoiPct, 2.5);
  approxEqual(open.netRoiPct, 2.0);
  approxEqual(open.tpPrice, expectedTp, 1e-4);
  approxEqual(open.slPrice, expectedSl, 1e-4);
  assert.equal(open.autoCloseAction, null);
  assert.equal(open.status, 'PENDING');

  // New signals clamp leverage to 5x via clampLeverage(), while calculateTradeMetrics()
  // preserves a trade's exact recorded leverage (e.g. 6x, 10x) for accurate fee-adjusted ROI & SL/TP.
  assert.equal(clampLeverage(10), 5);
  assert.equal(clampLeverage(6), 5);
  const lev6 = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: entry,
    currentPrice: 100,
    leverage: 6,
    feeRate: ROUND_TRIP_FEE_RATE,
  });
  assert.equal(lev6.leverage, 6);
  approxEqual(lev6.feeOnMarginPct, 0.6);
  approxEqual(lev6.slPrice, entry * (1 - (6 - 0.6) / 600), 1e-3);

  const lev10 = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: entry,
    currentPrice: 100,
    leverage: 10,
    feeRate: ROUND_TRIP_FEE_RATE,
  });
  assert.equal(lev10.leverage, 10);
  approxEqual(lev10.feeOnMarginPct, 1.0);
  approxEqual(lev10.slPrice, 99.5, 1e-4);

  // Historical closed LOSS_5 row uses exact entry_price, exit_price, leverage (6x), and fees
  const taoHistorical = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: 100,
    closedPrice: 98.34,
    leverage: 6,
    feeRate: ROUND_TRIP_FEE_RATE,
    status: 'SL_HIT',
  });
  assert.equal(taoHistorical.status, 'LOSS_5');
  approxEqual(taoHistorical.netRoiPct, -10.56, 1e-2);

  const hitTp = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: entry,
    currentPrice: expectedTp,
    leverage,
    feeRate: ROUND_TRIP_FEE_RATE,
  });
  assert.equal(hitTp.autoCloseAction, 'WIN_10');
  assert.equal(hitTp.status, 'WIN_10');
  assert.equal(hitTp.closeReason, 'NET_TP_10');
  assert.ok(hitTp.netRoiPct >= 12.0);

  const hitSl = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: entry,
    currentPrice: expectedSl,
    leverage,
    feeRate: ROUND_TRIP_FEE_RATE,
  });
  assert.equal(hitSl.autoCloseAction, 'LOSS_5');
  assert.equal(hitSl.status, 'LOSS_5');
  assert.equal(hitSl.closeReason, 'NET_SL_5');
  assert.ok(hitSl.netRoiPct <= -6.0);
});

test('calculateTradeMetrics computes exact SHORT fee-adjusted TP, SL, ROI, and auto-close triggers (5x max leverage)', () => {
  const entry = 200;
  const leverage = 5;
  const feeOnMarginPct = ROUND_TRIP_FEE_RATE * leverage * 100; // 0.5%

  const expectedTp = entry * (1 - (12 + feeOnMarginPct) / (leverage * 100)); // +12% Net target
  const expectedSl = entry * (1 + (6 - feeOnMarginPct) / (leverage * 100)); // -6% Net target

  const hitTp = calculateTradeMetrics({
    direction: 'SHORT',
    entryPrice: entry,
    currentPrice: expectedTp,
    leverage,
    feeRate: ROUND_TRIP_FEE_RATE,
  });
  approxEqual(hitTp.tpPrice, expectedTp, 1e-4);
  approxEqual(hitTp.slPrice, expectedSl, 1e-4);
  assert.equal(hitTp.autoCloseAction, 'WIN_10');
  assert.equal(hitTp.status, 'WIN_10');
  assert.equal(hitTp.closeReason, 'NET_TP_10');

  const hitSl = calculateTradeMetrics({
    direction: 'SHORT',
    entryPrice: entry,
    currentPrice: expectedSl,
    leverage,
    feeRate: ROUND_TRIP_FEE_RATE,
  });
  assert.equal(hitSl.autoCloseAction, 'LOSS_5');
  assert.equal(hitSl.status, 'LOSS_5');
  assert.equal(hitSl.closeReason, 'NET_SL_5');
});

test('computeStrictWinRatePct excludes BE_SL_HIT and pending trades from denominator', () => {
  assert.equal(computeStrictWinRatePct(0, 0), 0);
  assert.equal(computeStrictWinRatePct(3, 1), 75);
  assert.equal(computeStrictWinRatePct(2, 2), 50);
  assert.equal(computeStrictWinRatePct(5, 0), 100);
});

test('isValidCryptoTicker blocks TradFi, commodity, stock, and pre-IPO tickers', () => {
  assert.equal(isValidCryptoTicker('BTCUSDT'), true);
  assert.equal(isValidCryptoTicker('ETHUSDT'), true);
  assert.equal(isValidCryptoTicker('1000SHIBUSDT'), true);
  assert.equal(isValidCryptoTicker('BZUSDT'), false);
  assert.equal(isValidCryptoTicker('CLUSDT'), false);
  assert.equal(isValidCryptoTicker('ANTHROPICUSDT'), false);
  assert.equal(isValidCryptoTicker('SKHYUSDT'), false);
  assert.equal(isValidCryptoTicker('TSLAUSDT'), false);
  assert.equal(isValidCryptoTicker('NVDAUSDT'), false);
  assert.equal(isValidCryptoTicker('SPYUSDT'), false);
});

test('legacy BE_SL_HIT_AFTER_TP1 and roi10Hit rows permanently lock WIN_10 / NET_TP_10 >= +10.0%', () => {
  const rescued = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: 100,
    currentPrice: 99.99,
    closedPrice: 99.99,
    leverage: 5,
    feeRate: ROUND_TRIP_FEE_RATE,
    status: 'CLOSED_BE_TP1',
    closeReason: 'BE_SL_HIT_AFTER_TP1',
    slTrailedToBreakeven: true,
    roi10Hit: true,
    lockedNetRoiPct: -0.01,
  });
  assert.equal(rescued.status, 'WIN_10');
  assert.equal(rescued.closeReason, 'NET_TP_10');
  assert.ok(rescued.netRoiPct >= 12.0);
  assert.ok((rescued.lockedNetRoiPct ?? 0) >= 12.0);
});

test('SL_HIT polling overshoot past -6.0% Net closes cleanly at slPrice (-6.0% Net ROI)', () => {
  const slGap = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: 100,
    currentPrice: 98.374, // ~-8.63% raw+fee overshoot between polls at 5x
    leverage: 5,
    feeRate: ROUND_TRIP_FEE_RATE,
    status: 'PENDING',
  });
  assert.equal(slGap.autoCloseAction, 'LOSS_5');
  assert.equal(slGap.status, 'LOSS_5');
  assert.equal(slGap.closeReason, 'NET_SL_5');
  assert.equal(slGap.netRoiPct, -6.0);
  approxEqual(slGap.closedPrice ?? 0, slGap.slPrice, 1e-4);
});

test('computeBreakEvenPrice, isBreakEvenNetRoi, and classifyTradeOutcomeBucket align Win / Loss / BE / Pending', () => {
  approxEqual(computeBreakEvenPrice(100, 'LONG', 0.001), 100.1, 1e-4);
  approxEqual(computeBreakEvenPrice(100, 'SHORT', 0.001), 99.9, 1e-4);
  assert.equal(isBreakEvenNetRoi(0), true);
  assert.equal(isBreakEvenNetRoi(-0.2), true);
  assert.equal(isBreakEvenNetRoi(0.2), true);
  assert.equal(isBreakEvenNetRoi(-0.21), false);
  assert.equal(isBreakEvenNetRoi(0.21), false);

  assert.equal(classifyTradeOutcomeBucket({ hit10PctRoi: true, finalRoiPct: -0.05 }), 'WIN_10');
  assert.equal(classifyTradeOutcomeBucket({ isClosed: true, finalRoiPct: -0.05 }), 'BE_SL_HIT');
  assert.equal(classifyTradeOutcomeBucket({ isClosed: true, finalRoiPct: 0.12 }), 'BE_SL_HIT');
  assert.equal(classifyTradeOutcomeBucket({ isClosed: true, finalRoiPct: -0.5 }), 'LOSS');
  assert.equal(classifyTradeOutcomeBucket({ slHitBefore10: true, finalRoiPct: -5 }), 'LOSS');
  assert.equal(classifyTradeOutcomeBucket({ status: 'ACTIVE', finalRoiPct: null }), 'PENDING');
  assert.equal(classifyTradeOutcomeBucket({ status: 'ACTIVE', finalRoiPct: -1.5 }), 'PENDING');
});

