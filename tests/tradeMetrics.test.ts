import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ROUND_TRIP_FEE_RATE,
  calculateTradeMetrics,
  computeStrictWinRatePct,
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

  const expectedTp = entry * (1 + (10 + feeOnMarginPct) / (leverage * 100)); // 102.1 (+2.10%)
  const expectedSl = entry * (1 - (5 - feeOnMarginPct) / (leverage * 100)); // 99.1 (-0.90% breathing room)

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

  // Verify leverage > 5x is capped at 5x to preserve ~0.90% SL breathing room
  const capped = calculateTradeMetrics({
    direction: 'LONG',
    entryPrice: entry,
    currentPrice: 100.5,
    leverage: 10,
    feeRate: ROUND_TRIP_FEE_RATE,
  });
  assert.equal(capped.leverage, 5);
  approxEqual(capped.slPrice, expectedSl, 1e-4);
  approxEqual(capped.tpPrice, expectedTp, 1e-4);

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
  assert.ok(hitTp.netRoiPct >= 9.99);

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
  assert.ok(hitSl.netRoiPct <= -4.99);
});

test('calculateTradeMetrics computes exact SHORT fee-adjusted TP, SL, ROI, and auto-close triggers (5x max leverage)', () => {
  const entry = 200;
  const leverage = 5;
  const feeOnMarginPct = ROUND_TRIP_FEE_RATE * leverage * 100; // 0.5%

  const expectedTp = entry * (1 - (10 + feeOnMarginPct) / (leverage * 100)); // 195.8
  const expectedSl = entry * (1 + (5 - feeOnMarginPct) / (leverage * 100)); // 201.8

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
