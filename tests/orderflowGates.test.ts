import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrderflowSnapshotEntries,
  evaluateAtrVolatilityGate,
  evaluateBtcMacroRegimeGate,
  evaluateFundingOiGate,
  evaluateSpotPerpBasisGate,
  evaluateTakerCvdGate,
  type OrderflowCandle,
} from '../src/utils/orderflowGates.ts';

function makeTrendCandles(params: {
  count: number;
  startPrice: number;
  driftPerBar: number;
  barRangePct?: number;
  volume?: number;
  takerBuyRatio?: number | ((index: number) => number);
}): OrderflowCandle[] {
  const { count, startPrice, driftPerBar, barRangePct = 0.004, volume = 1000, takerBuyRatio } = params;
  const out: OrderflowCandle[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = open * (1 + driftPerBar);
    const high = Math.max(open, close) * (1 + barRangePct * 0.5);
    const low = Math.min(open, close) * (1 - barRangePct * 0.5);
    const ratio = typeof takerBuyRatio === 'function' ? takerBuyRatio(i) : takerBuyRatio;
    out.push({
      time: 1_750_000_000_000 + i * 900_000,
      open,
      high,
      low,
      close,
      volume,
      takerBuyBaseAssetVolume: typeof ratio === 'number' ? volume * ratio : undefined,
    });
    price = close;
  }
  return out;
}

// 1. Taker Buy/Sell CVD Gate
test('CVD gate passes LONG on positive/rising taker buy delta', () => {
  const candles: OrderflowCandle[] = [
    { open: 100, high: 101, low: 99, close: 100.5, volume: 1000, takerBuyBaseAssetVolume: 510 },
    { open: 100.5, high: 101.5, low: 100, close: 101, volume: 1000, takerBuyBaseAssetVolume: 560 },
    { open: 101, high: 102, low: 100.5, close: 101.5, volume: 1200, takerBuyBaseAssetVolume: 720 },
    { open: 101.5, high: 102.5, low: 101, close: 102, volume: 1400, takerBuyBaseAssetVolume: 896 },
  ];
  const res = evaluateTakerCvdGate({ candles, direction: 'LONG' });
  assert.equal(res.passed, true);
  assert.equal(res.dataAvailable, true);
  assert.equal(res.vote, 'LONG');
  assert.ok((res.cvdSum ?? 0) > 0);
  assert.ok((res.recentSlope ?? 0) > 0);
  assert.ok((res.buyRatio ?? 0) > 0.55);
});

test('CVD gate blocks LONG on aggressive taker selling / negative delta', () => {
  const candles: OrderflowCandle[] = [
    { open: 100, high: 100.5, low: 99.5, close: 100.1, volume: 1000, takerBuyBaseAssetVolume: 440 },
    { open: 100.1, high: 100.4, low: 99.4, close: 99.8, volume: 1100, takerBuyBaseAssetVolume: 430 },
    { open: 99.8, high: 100.2, low: 99.2, close: 99.6, volume: 1200, takerBuyBaseAssetVolume: 420 },
    { open: 99.6, high: 100.0, low: 99.0, close: 99.5, volume: 1300, takerBuyBaseAssetVolume: 455 },
  ];
  const res = evaluateTakerCvdGate({ candles, direction: 'LONG' });
  assert.equal(res.passed, false);
  assert.equal(res.dataAvailable, true);
  assert.equal(res.vote, 'SHORT');
  assert.ok((res.cvdSum ?? 0) < 0);
});

test('CVD gate passes neutrally when fallback exchange lacks takerBuyBaseAssetVolume', () => {
  const candles = makeTrendCandles({ count: 6, startPrice: 100, driftPerBar: 0.002 });
  const res = evaluateTakerCvdGate({ candles, direction: 'LONG' });
  assert.equal(res.passed, true);
  assert.equal(res.dataAvailable, false);
  assert.equal(res.vote, 'NEUTRAL');
});

// 2. Real Spot-Perp Basis Gate
test('Spot-Perp Basis gate allows healthy aligned basis for LONG', () => {
  const res = evaluateSpotPerpBasisGate({ spotPrice: 100, futuresPrice: 100.06, direction: 'LONG' });
  assert.equal(res.passed, true);
  assert.equal(res.dataAvailable, true);
  assert.equal(res.vote, 'LONG');
  assert.equal(res.basisPct, 0.06);
});

test('Spot-Perp Basis gate blocks overheated perp premium above spot for LONG', () => {
  const res = evaluateSpotPerpBasisGate({ spotPrice: 100, futuresPrice: 100.42, direction: 'LONG' });
  assert.equal(res.passed, false);
  assert.equal(res.vote, 'SHORT');
  assert.ok((res.basisPct ?? 0) > 0.25);
  assert.match(res.reason, /Overheated perp premium/i);
});

test('Spot-Perp Basis gate blocks steep backwardation for LONG and handles missing spot price', () => {
  const back = evaluateSpotPerpBasisGate({ spotPrice: 100, futuresPrice: 99.85, direction: 'LONG' });
  assert.equal(back.passed, false);
  assert.match(back.reason, /backwardation/i);

  const missing = evaluateSpotPerpBasisGate({ spotPrice: null, futuresPrice: 100, direction: 'LONG' });
  assert.equal(missing.passed, true);
  assert.equal(missing.dataAvailable, false);
  assert.equal(missing.vote, 'NEUTRAL');
});

// 3. Funding Rate + Open Interest Delta Gate
test('Funding + OI gate confirms rising OI with healthy funding for LONG', () => {
  const res = evaluateFundingOiGate({
    fundingRatePct: 0.01,
    oiHistory: [
      { sumOpenInterestValue: 10_000_000 },
      { sumOpenInterestValue: 10_180_000 },
      { sumOpenInterestValue: 10_420_000 },
    ],
    direction: 'LONG',
  });
  assert.equal(res.passed, true);
  assert.equal(res.oiConfirmed, true);
  assert.equal(res.crowdedSide, null);
  assert.ok((res.oiDeltaPct ?? 0) > 4);
  assert.equal(res.vote, 'LONG');
});

test('Funding + OI gate blocks crowded-long funding squeeze and falling OI', () => {
  const crowded = evaluateFundingOiGate({
    fundingRatePct: 0.075,
    oiHistory: [{ sumOpenInterestValue: 10_000_000 }, { sumOpenInterestValue: 10_300_000 }],
    direction: 'LONG',
  });
  assert.equal(crowded.passed, false);
  assert.equal(crowded.crowdedSide, 'LONG');
  assert.equal(crowded.vote, 'SHORT');

  const unwinding = evaluateFundingOiGate({
    fundingRatePct: 0.01,
    oiHistory: [{ sumOpenInterestValue: 10_000_000 }, { sumOpenInterestValue: 9_650_000 }],
    direction: 'LONG',
  });
  assert.equal(unwinding.passed, false);
  assert.equal(unwinding.oiConfirmed, false);
  assert.ok((unwinding.oiDeltaPct ?? 0) < 0);
});

// 4. ATR-to-SL Volatility Gate
test('ATR volatility gate keeps full 5x leverage when 15m ATR% <= 0.90%', () => {
  const calm = makeTrendCandles({ count: 25, startPrice: 100, driftPerBar: 0.001, barRangePct: 0.005 });
  const res = evaluateAtrVolatilityGate({ candles15m: calm, requestedLeverage: 5 });
  assert.equal(res.passed, true);
  assert.equal(res.action, 'ALLOW_FULL');
  assert.equal(res.cappedLeverage, 5);
  assert.ok((res.atrPct ?? 99) <= 0.9);
});

test('ATR volatility gate caps leverage to 2x-3x when 15m ATR% exceeds 0.90%', () => {
  const modVol = makeTrendCandles({ count: 25, startPrice: 100, driftPerBar: 0.001, barRangePct: 0.012 });
  const resMod = evaluateAtrVolatilityGate({ candles15m: modVol, requestedLeverage: 5 });
  assert.equal(resMod.passed, true);
  assert.equal(resMod.action, 'CAP_LEVERAGE');
  assert.equal(resMod.cappedLeverage, 3);
  assert.ok((resMod.atrPct ?? 0) > 0.9 && (resMod.atrPct ?? 0) <= 1.35);

  const highVol = makeTrendCandles({ count: 25, startPrice: 100, driftPerBar: 0.001, barRangePct: 0.016 });
  const resHigh = evaluateAtrVolatilityGate({ candles15m: highVol, requestedLeverage: 5 });
  assert.equal(resHigh.passed, true);
  assert.equal(resHigh.action, 'CAP_LEVERAGE');
  assert.equal(resHigh.cappedLeverage, 2);
});

test('ATR volatility gate skips trade when 15m ATR% is extreme (> 1.80%)', () => {
  const extreme = makeTrendCandles({ count: 25, startPrice: 100, driftPerBar: 0.002, barRangePct: 0.025 });
  const res = evaluateAtrVolatilityGate({ candles15m: extreme, requestedLeverage: 5 });
  assert.equal(res.passed, false);
  assert.equal(res.action, 'SKIP_EXTREME_VOL');
  assert.ok((res.atrPct ?? 0) > 1.8);
});

// 5. Stricter BTC Macro Regime Filter
test('BTC macro gate allows altcoin LONG when both 15m and 1H are bullish with no >0.60% drop', () => {
  const btc15m = makeTrendCandles({ count: 60, startPrice: 90_000, driftPerBar: 0.0012, barRangePct: 0.003 });
  const btc1h = makeTrendCandles({ count: 60, startPrice: 88_000, driftPerBar: 0.002, barRangePct: 0.005 });
  const res = evaluateBtcMacroRegimeGate({ btc15m, btc1h, direction: 'LONG' });
  assert.equal(res.passed, true);
  assert.equal(res.trend15mBullish, true);
  assert.equal(res.trend1hBullish, true);
  assert.equal(res.vote, 'LONG');
});

test('BTC macro gate hard-blocks altcoin LONG on >0.60% drop in last 15-60m', () => {
  const btc15m = makeTrendCandles({ count: 60, startPrice: 90_000, driftPerBar: 0.0012, barRangePct: 0.003 });
  const btc1h = makeTrendCandles({ count: 60, startPrice: 88_000, driftPerBar: 0.002, barRangePct: 0.005 });
  // Sharp -0.85% drop on the latest 15m candle
  btc15m[btc15m.length - 1].close = btc15m[btc15m.length - 2].close * 0.9915;
  const res = evaluateBtcMacroRegimeGate({ btc15m, btc1h, direction: 'LONG' });
  assert.equal(res.passed, false);
  assert.ok((res.worstDropPct15to60 ?? 0) < -0.6);
  assert.match(res.reason, /dropped/i);
});

test('BTC macro gate hard-blocks altcoin LONG when 1H structure is bearish even if 15m is green', () => {
  const btc15m = makeTrendCandles({ count: 60, startPrice: 90_000, driftPerBar: 0.001, barRangePct: 0.003 });
  const btc1h = makeTrendCandles({ count: 60, startPrice: 95_000, driftPerBar: -0.0015, barRangePct: 0.004 });
  const res = evaluateBtcMacroRegimeGate({ btc15m, btc1h, direction: 'LONG' });
  assert.equal(res.passed, false);
  assert.equal(res.trend15mBullish, true);
  assert.equal(res.trend1hBullish, false);
  assert.match(res.reason, /1H below trend/i);
});

test('buildOrderflowSnapshotEntries includes all 5 live gate keys with ok/vote/metrics', () => {
  const calm = makeTrendCandles({ count: 60, startPrice: 100, driftPerBar: 0.001, barRangePct: 0.004, takerBuyRatio: 0.58 });
  const btc1h = makeTrendCandles({ count: 60, startPrice: 90_000, driftPerBar: 0.0015, barRangePct: 0.004 });
  const snap = buildOrderflowSnapshotEntries({
    cvd: evaluateTakerCvdGate({ candles: calm, direction: 'LONG' }),
    basis: evaluateSpotPerpBasisGate({ spotPrice: 100, futuresPrice: 100.05, direction: 'LONG' }),
    fundingOi: evaluateFundingOiGate({
      fundingRatePct: 0.01,
      oiHistory: [{ sumOpenInterestValue: 1000 }, { sumOpenInterestValue: 1050 }],
      direction: 'LONG',
    }),
    atrVol: evaluateAtrVolatilityGate({ candles15m: calm, requestedLeverage: 5 }),
    btcMacro: evaluateBtcMacroRegimeGate({ btc15m: btc1h, btc1h, direction: 'LONG' }),
  });

  for (const key of [
    'cvd_taker_delta',
    'real_spot_perp_basis',
    'funding_oi_delta',
    'atr_sl_volatility_gate',
    'btc_macro_regime_gate',
  ]) {
    assert.ok(snap[key], `Missing snapshot key: ${key}`);
    assert.equal(snap[key].passed, true);
    assert.equal(snap[key].ok, true);
    assert.ok(snap[key].metrics && typeof snap[key].metrics === 'object');
  }
});
