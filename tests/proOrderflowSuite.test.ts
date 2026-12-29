import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_INDICATORS_STOPPED_FLAG,
  areAllIndicatorsStopped,
  isIndicatorEnabled,
  restoreAllIndicatorsMap,
  stopAllIndicatorsMap,
  TOP_20_INDICATOR_DEFINITIONS,
  CORE_INDICATOR_DEFINITIONS,
} from '../src/utils/indicatorRegistry';
import {
  DEFAULT_GOSHA_PARAMS,
  PRO_SUITE_FEATURE_CATALOG,
  analyzeBookmapMicrostructure,
  analyzeCoinGlassPro,
  analyzeDeltaRiverGosha,
  classifyDeltaRiverBars,
  generateTriPlatformProfitSignal,
  runFullProSuiteAnalysis,
  type ProSuiteServerPayload,
} from '../src/utils/proOrderflowSuiteEngine';

function buildFixturePayload(): ProSuiteServerPayload {
  const now = 1_735_300_000_000;
  const futuresCandles = [];
  const spotCandles = [];
  let px = 95000;
  for (let i = 0; i < 60; i++) {
    const t = now - (60 - i) * 15 * 60_000;
    const isBullPush = i === 57 || i === 58 || i === 59;
    const isAbsorption = i === 42 || i === 56;
    const open = px;
    const deltaMove = isBullPush ? 420 : i % 3 === 0 ? -180 : 120;
    const close = open + deltaMove;
    const high = Math.max(open, close) + (isAbsorption ? 60 : 160);
    const low = Math.min(open, close) - (isAbsorption ? 520 : 110);
    const volume = isAbsorption ? 2600 : isBullPush ? 1900 : 800;
    const takerBuyVolume = isBullPush ? volume * 0.78 : isAbsorption ? volume * 0.45 : volume * 0.56;
    futuresCandles.push({ time: t, open, high, low, close, volume, takerBuyVolume });
    spotCandles.push({
      time: t,
      open,
      high,
      low,
      close,
      volume: volume * 0.6,
      takerBuyVolume: isBullPush ? volume * 0.6 * 0.8 : volume * 0.6 * 0.58,
    });
    px = close;
  }

  const mid = futuresCandles[futuresCandles.length - 1].close;
  const bids: [number, number][] = Array.from({ length: 25 }, (_, i) => [mid - (i + 1) * 8, i === 2 ? 12 : 2.5]);
  const asks: [number, number][] = Array.from({ length: 25 }, (_, i) => [mid + (i + 1) * 8, i === 4 ? 2.0 : 1.0]);
  const trades = Array.from({ length: 60 }, (_, i) => ({
    id: `tr_${i}`,
    price: mid + (i % 5 === 0 ? -16 : i * 2),
    qty: i % 6 === 0 ? 1.8 : 0.4,
    quoteQty: (mid + i * 2) * (i % 6 === 0 ? 1.8 : 0.4),
    time: now - (60 - i) * 1000,
    isBuyerMaker: i % 4 === 0,
  }));

  return {
    symbol: 'BTCUSDT',
    baseCoin: 'BTC',
    interval: '15m',
    fetchedAt: now,
    sourcesOnline: ['Binance Futures', 'Binance Liq WS', 'Bybit V5', 'OKX V5', 'Hyperliquid DEX', 'Deribit Options'],
    markPrice: mid,
    indexPrice: mid - 12,
    spotPrice: mid - 25,
    basisPct: 0.026,
    fundingByExchange: [
      { exchange: 'Binance', ratePct: -0.018, oiUsd: 8_200_000_000 },
      { exchange: 'Bybit', ratePct: -0.012, oiUsd: 4_100_000_000 },
      { exchange: 'OKX', ratePct: -0.008, oiUsd: 2_800_000_000 },
      { exchange: 'Hyperliquid', ratePct: -0.022, oiUsd: 1_900_000_000 },
    ],
    oiHistory: Array.from({ length: 12 }, (_, i) => ({
      time: now - (12 - i) * 3_600_000,
      oiUsd: 8_000_000_000 + i * 45_000_000,
      oiCoins: 82_000 + i * 350,
    })),
    topPositionHistory: [{ time: now, ratio: 1.5, longPct: 60.0 }],
    topAccountHistory: [{ time: now, ratio: 1.38, longPct: 58.0 }],
    globalAccountHistory: [{ time: now, ratio: 1.04, longPct: 51.0 }],
    takerHistory: [{ time: now, buySellRatio: 1.24, buyVol: 58000, sellVol: 46700 }],
    depth: { bids, asks },
    trades,
    futuresCandles,
    spotCandles,
    hyperliquid: { markPx: mid, fundingPct: -0.022, oiUsd: 1_900_000_000, dayVolUsd: 3_400_000_000 },
    hyperliquidWhaleTrades: [
      { id: 'hl_1', price: mid, size: 1.5, usdValue: Math.round(mid * 1.5), side: 'BUY', time: now, exchange: 'Hyperliquid', walletAddress: '0x1234...abcd', isWhale: true },
    ],
    deribitOptions: {
      currency: 'BTC',
      totalCallOi: 240_000,
      totalPutOi: 155_000,
      putCallRatio: 0.646,
      maxPainPrice: 96000,
    },
    voloEvents: [
      { id: 'v1', price: mid - 24, side: 'BID', action: 'ADDED', usdValue: 500_000, deltaUsd: 500_000, time: now, durationSec: 0 },
    ],
    liveLiquidations: [
      { id: 'l1', symbol: 'BTCUSDT', side: 'SHORT_LIQ', price: mid, qty: 2.0, usdValue: Math.round(mid * 2), time: now, exchange: 'Binance' },
    ],
    streamHealth: { forceOrderConnected: true, markPriceConnected: true },
  };
}

test('Indicator stop/restore flags disable all indicators cleanly', () => {
  const stopped = stopAllIndicatorsMap();
  assert.equal(areAllIndicatorsStopped(stopped), true);
  assert.equal(stopped[ALL_INDICATORS_STOPPED_FLAG], true);
  for (const def of [...TOP_20_INDICATOR_DEFINITIONS, ...CORE_INDICATOR_DEFINITIONS]) {
    assert.equal(isIndicatorEnabled(stopped, def.id), false, `Expected ${def.id} to be stopped`);
  }

  const restored = restoreAllIndicatorsMap();
  assert.equal(areAllIndicatorsStopped(restored), false);
  assert.equal(isIndicatorEnabled(restored, 'ema_ribbon'), true);
});

test('proOrderflowSuiteEngine.ts contains zero standalone technical indicator implementations', () => {
  const source = fs.readFileSync(path.resolve('src/utils/proOrderflowSuiteEngine.ts'), 'utf8');
  const codeWithoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const forbiddenPatterns = [
    /\bcalcRSI\b|\bcomputeRSI\b|\bcalculateRsi\b/i,
    /\bcalcMACD\b|\bcomputeMACD\b|\bcalculateMacd\b/i,
    /\bcalcEMA\b|\bcomputeEMA\b|\bcalculateEma\b/i,
    /\bcalcSMA\b|\bcomputeSMA\b|\bcalculateSma\b/i,
    /\bbollingerBands\b|\bcalcATR\b|\bcalculateAtr\b/i,
    /\bsuperTrend\b|\bichimokuCloud\b|\bstochasticRsi\b/i,
  ];
  for (const pat of forbiddenPatterns) {
    assert.equal(pat.test(codeWithoutComments), false, `Forbidden indicator pattern matched: ${pat}`);
  }
});

test('Bookmap Strength Levels, Cross-Instrument, VoLO, CoinGlass Liq Map, Aggregated OI & Live Signals work', () => {
  const payload = buildFixturePayload();
  const bookmap = analyzeBookmapMicrostructure(payload, DEFAULT_GOSHA_PARAMS);
  assert.equal(bookmap.strengthLevels.length, 3);
  assert.ok(bookmap.crossInstrument?.alignment === 'SELF_BTC');
  assert.equal(bookmap.voloEvents.length, 1);
  assert.ok(bookmap.absorptions.length >= 1);

  const coinglass = analyzeCoinGlassPro(payload, DEFAULT_GOSHA_PARAMS);
  assert.ok(coinglass.aggregatedOiUsd > 16_000_000_000);
  assert.equal(coinglass.exchangeOiShare.length, 4);
  assert.ok(coinglass.liquidationMapBuckets.length > 0);
  assert.equal(coinglass.cvdLeader, 'SPOT_LED_BULL');

  // Verify fixed FUTURES_FROTH_BEAR quadrant is now reachable (spot up, futures down)
  const divPayload = buildFixturePayload();
  divPayload.futuresCandles = divPayload.futuresCandles.map((c, i) => ({
    ...c,
    takerBuyVolume: i >= 45 ? c.volume * 0.15 : c.takerBuyVolume,
  }));
  divPayload.spotCandles = divPayload.spotCandles.map((c, i) => ({
    ...c,
    takerBuyVolume: i >= 45 ? c.volume * 0.85 : c.takerBuyVolume,
  }));
  const divCg = analyzeCoinGlassPro(divPayload, DEFAULT_GOSHA_PARAMS);
  assert.equal(divCg.cvdLeader, 'FUTURES_FROTH_BEAR');

  const bars = classifyDeltaRiverBars(payload.futuresCandles, DEFAULT_GOSHA_PARAMS);
  assert.ok(bars.some((b) => b.barType === 'ABSORPTION_BAR'));
  const gosha = analyzeDeltaRiverGosha(payload, DEFAULT_GOSHA_PARAMS);
  assert.ok(gosha.activeLevels.length >= 1);

  const signal = generateTriPlatformProfitSignal(payload, bookmap, coinglass, gosha, DEFAULT_GOSHA_PARAMS);
  assert.equal(signal.direction, 'LONG');
  assert.equal(signal.liveMode, true);
  assert.equal(signal.executionMode, 'REAL_TIME_LIVE');
  assert.equal(signal.indicatorFreeVerified, true);
  assert.equal(signal.leverage, 5);
  assert.equal(signal.slNetPct, -6);
  assert.equal(signal.tp2NetPct, 12);

  const full = runFullProSuiteAnalysis(payload);
  assert.equal(full.signal.direction, 'LONG');
  assert.equal(full.signal.pillarAgreement, 3);
  assert.equal(full.signal.guards.unanimous3of3, true);
  assert.equal(full.signal.guards.threshold5842, true);
  assert.ok(PRO_SUITE_FEATURE_CATALOG.length >= 25);

  // Strict 3/3 (58/42): 2/3 bullish + 1 neutral must NOT fire a signal (WATCHLIST only)
  const twoOfThree = generateTriPlatformProfitSignal(
    payload,
    { ...bookmap, bias: 'BULLISH', score: 66 },
    { ...coinglass, bias: 'NEUTRAL', score: 52 },
    { ...gosha, bias: 'BULLISH', score: 68 },
    DEFAULT_GOSHA_PARAMS
  );
  assert.equal(twoOfThree.direction, 'WAIT');
  assert.equal(twoOfThree.watchlistDirection, 'LONG');
  assert.equal(twoOfThree.guards.unanimous3of3, false);

  // BTC Master Filter vetoes altcoin LONG when BTC is dumping hard
  const altPayload: ProSuiteServerPayload = {
    ...payload,
    symbol: 'SOLUSDT',
    baseCoin: 'SOL',
    btcContext: {
      markPrice: 95000,
      fundingPct: -0.01,
      bookPressurePct: -55,
      cvdDeltaUsd: -900_000,
      updatedAt: payload.fetchedAt,
    },
  };
  const btcVetoed = generateTriPlatformProfitSignal(
    altPayload,
    { ...bookmap, bias: 'BULLISH', score: 70 },
    { ...coinglass, bias: 'BULLISH', score: 65 },
    { ...gosha, bias: 'BULLISH', score: 64 },
    DEFAULT_GOSHA_PARAMS
  );
  assert.equal(btcVetoed.direction, 'WAIT');
  assert.equal(btcVetoed.guards.btcCorrelationOk, false);
  assert.equal(btcVetoed.watchlistDirection, 'LONG');
  assert.ok(btcVetoed.guardBlockedReason?.includes('BTC Filter'));

  // Room-to-Target vetoes LONG when a massive opposing ask wall sits < 1.6% above entry
  const wallVetoed = generateTriPlatformProfitSignal(
    payload,
    {
      ...bookmap,
      bias: 'BULLISH',
      score: 70,
      liquidityTracker: {
        ...bookmap.liquidityTracker,
        largestAskWall: { price: bookmap.midPrice * 1.005, usdValue: 2_500_000, distPct: 0.5 },
      },
    },
    { ...coinglass, bias: 'BULLISH', score: 65 },
    { ...gosha, bias: 'BULLISH', score: 64 },
    DEFAULT_GOSHA_PARAMS
  );
  assert.equal(wallVetoed.direction, 'WAIT');
  assert.equal(wallVetoed.guards.roomToTargetOk, false);
  assert.ok(wallVetoed.guardBlockedReason?.includes('Room-to-Target'));
});
