/**
 * Consolidated Phase 10 Complete Test Suite (10B + 10C + 10D + Integration Parity)
 * Zero external npm dependencies; runs directly on Node.js 22.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  TOP_20_CONFIG,
  TOP_20_INDICATORS,
  TOP_20_INDICATOR_IDS,
  computeBalancedRiskPlan,
  detectMarketRegime,
  evaluateUnified20Confluence,
  loadPhase10UnifiedConfig,
} from '../../shared/unified20IndicatorEngine.mjs';
import {
  runHistoricalBacktest,
  runPaperTradeValidation,
} from '../../shared/backtestEngine.mjs';
import {
  buildCanonicalSignalId,
  loadPhase10AConfig,
} from '../../shared/signalClaimReconciler.mjs';

function genSyntheticTrendCandles(count, startPrice, driftPerBar, volPct = 0.006, startTime = 1_750_000_000_000) {
  const out = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 5) * volPct * 0.6;
    const open = price;
    const close = open * (1 + driftPerBar + wave * 0.3);
    const high = Math.max(open, close) * (1 + volPct * 0.7);
    const low = Math.min(open, close) * (1 - volPct * 0.7);
    const volume = 1000 + (i % 7 === 0 ? 900 : 120);
    out.push({ time: startTime + i * 900_000, open, high, low, close, volume });
    price = close;
  }
  return out;
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS [${passed}]: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL [${failed}]: ${name} -> ${err.message}`);
  }
}

await test('Default Phase 10A + 10B/C flags keep production dispatch & unified override OFF', () => {
  const p10a = loadPhase10AConfig({});
  const p10u = loadPhase10UnifiedConfig({});
  assert.equal(p10a.claimEnabled, false);
  assert.equal(p10a.shadowMode, true);
  assert.equal(p10u.enabled, false);
  assert.equal(p10u.shadowMode, true);
});

await test('Authoritative Top 20 indicator config has exact 20 unique entries matching UI order', async () => {
  assert.equal(TOP_20_INDICATORS.length, 20);
  assert.equal(new Set(TOP_20_INDICATOR_IDS).size, 20);
  assert.deepEqual(
    TOP_20_INDICATORS.map((x) => x.rank),
    Array.from({ length: 20 }, (_, i) => i + 1),
    'Top 20 ranks must be contiguous 1..20'
  );
  assert.equal(TOP_20_INDICATOR_IDS[0], 'cvd_taker_delta');
  assert.equal(TOP_20_INDICATOR_IDS[6], 'funding_oi_delta');
  assert.equal(TOP_20_INDICATOR_IDS[8], 'real_spot_perp_basis');
  assert.equal(TOP_20_INDICATOR_IDS[13], 'zscore_20');
  assert.equal(TOP_20_INDICATOR_IDS[16], 'supertrend');
  assert.equal(TOP_20_INDICATOR_IDS[19], 'ai_gaf_matrix');

  // Verify real source-of-truth import & zero duplicate hardcoded Top 20 list
  const registrySrc = fs.readFileSync(new URL('../../src/utils/indicatorRegistry.ts', import.meta.url), 'utf8');
  assert.match(
    registrySrc,
    /import\s+top20IndicatorConfig\s+from\s+['"]\.\.\/\.\.\/shared\/top20IndicatorConfig\.json['"]/,
    'indicatorRegistry.ts must import shared/top20IndicatorConfig.json as its single source of truth'
  );
  assert.ok(
    registrySrc.includes('top20IndicatorConfig.indicators'),
    'indicatorRegistry.ts must derive Top 20 exports from top20IndicatorConfig.indicators'
  );

  // Verify overlapping CORE_INDICATOR_DEFINITIONS match authoritative id, name, and category exactly
  const coreById = new Map();
  const entryRe = /\{\s*id:\s*'([^']+)',\s*name:\s*'([^']+)',\s*category:\s*'([^']+)'\s*\}/g;
  let m;
  while ((m = entryRe.exec(registrySrc)) !== null) {
    assert.equal(coreById.has(m[1]), false, `Duplicate CORE_INDICATOR_DEFINITIONS id: ${m[1]}`);
    coreById.set(m[1], { id: m[1], name: m[2], category: m[3] });
  }
  const overlapping = TOP_20_INDICATORS.filter((ind) => coreById.has(ind.id));
  assert.equal(overlapping.length, 6, 'Expected 6 shared core/Top-20 indicators');
  for (const ind of overlapping) {
    const core = coreById.get(ind.id);
    assert.equal(core.name, ind.name, `Name mismatch on ${ind.id}`);
    assert.equal(core.category, ind.category, `Category mismatch on ${ind.id}`);
  }
});

await test('Legacy CLOUD_SCANNER loop is disabled and serverScannerWorker.ts (CLASSIC_SCANNER) wires unified engine & reconciler', () => {
  const scannerSrc = fs.readFileSync(new URL('../../scanner.js', import.meta.url), 'utf8');
  const workerSrc = fs.readFileSync(new URL('../../serverScannerWorker.ts', import.meta.url), 'utf8');
  assert.ok(scannerSrc.includes('LEGACY_CLOUD_SCANNER_DISABLED = true'), 'scanner.js must remain disabled');
  assert.equal(scannerSrc.includes('startContinuousLoop'), false, 'scanner.js must not run a background loop');
  assert.ok(workerSrc.includes('./shared/signalClaimReconciler.mjs'), 'serverScannerWorker.ts missing reconciler import');
  assert.ok(workerSrc.includes('./shared/unified20IndicatorEngine.mjs'), 'serverScannerWorker.ts missing unified engine import');
  assert.equal(buildCanonicalSignalId('BTCUSDT', 'LONG', 1_800_000_000_000), buildCanonicalSignalId('btcusdt', 'long', 1_800_000_000_000));
});

await test('All 20 indicators return valid LONG/SHORT/NEUTRAL contract with honest missing-data handling', () => {
  const bullCandles = genSyntheticTrendCandles(120, 100, 0.0028, 0.004);
  const res = evaluateUnified20Confluence({ symbol: 'ETHUSDT', timeframe: '15m', candles: bullCandles });
  assert.equal(res.indicators.length, 20);
  for (const ind of res.indicators) {
    assert.ok(['LONG', 'SHORT', 'NEUTRAL'].includes(ind.vote), `Invalid vote on ${ind.id}`);
    assert.ok(ind.strength >= 0 && ind.strength <= 1);
  }
  // Missing external feeds stay honestly NEUTRAL + dataQualityOk=false
  const cvd = res.indicators.find((i) => i.id === 'cvd_taker_delta');
  const fundingOi = res.indicators.find((i) => i.id === 'funding_oi_delta');
  const basis = res.indicators.find((i) => i.id === 'real_spot_perp_basis');
  assert.equal(cvd.vote, 'NEUTRAL');
  assert.equal(cvd.dataQualityOk, false);
  assert.equal(fundingOi.vote, 'NEUTRAL');
  assert.equal(fundingOi.dataQualityOk, false);
  assert.equal(basis.vote, 'NEUTRAL');
  assert.equal(basis.dataQualityOk, false);
  assert.ok(res.dataQualityCount >= TOP_20_CONFIG.scoring.minDataQualityIndicators);
});

await test('LONG and SHORT directional scoring is symmetric and regime-aware', () => {
  const bull = genSyntheticTrendCandles(120, 100, 0.0032, 0.004);
  const bear = genSyntheticTrendCandles(120, 100, -0.0032, 0.004);
  const bullRes = evaluateUnified20Confluence({ symbol: 'SOLUSDT', candles: bull, htfCandles: bull });
  const bearRes = evaluateUnified20Confluence({ symbol: 'SOLUSDT', candles: bear, htfCandles: bear });
  assert.equal(bullRes.direction, 'LONG');
  assert.ok(bullRes.longScore > bullRes.shortScore);
  assert.equal(bearRes.direction, 'SHORT');
  assert.ok(bearRes.shortScore > bearRes.longScore);
  assert.equal(detectMarketRegime(bull).regime, 'TRENDING');
  assert.ok(Object.keys(bullRes.componentScores).length === Object.keys(TOP_20_CONFIG.clusterCaps).length);
});

await test('Correlation cluster caps prevent correlated indicators from exceeding cluster max', () => {
  const bull = genSyntheticTrendCandles(120, 100, 0.004, 0.003);
  const res = evaluateUnified20Confluence({ symbol: 'BTCUSDT', candles: bull });
  for (const [cluster, comp] of Object.entries(res.componentScores)) {
    assert.ok(comp.long <= comp.cap + 0.01, `Cluster ${cluster} long exceeded cap`);
    assert.ok(comp.short <= comp.cap + 0.01, `Cluster ${cluster} short exceeded cap`);
  }
});

await test('Hard safety gates block BTC crash & extreme wick manipulation without suppressing clean trends', () => {
  const altBull = genSyntheticTrendCandles(100, 50, 0.0025, 0.004);
  const btcCrash = genSyntheticTrendCandles(100, 90000, -0.0005, 0.003);
  btcCrash[btcCrash.length - 1].close = btcCrash[btcCrash.length - 5].close * 0.96; // -4% shock

  const blocked = evaluateUnified20Confluence({ symbol: 'SOLUSDT', candles: altBull, btcCandles: btcCrash });
  assert.ok(blocked.hardBlocksLong.some((b) => b.startsWith('check_btc_guard')));
  assert.equal(blocked.qualified, false);

  // Wick manipulation spike anchored at current bar close price
  const spikeCandles = structuredClone(altBull);
  const last = spikeCandles[spikeCandles.length - 1];
  const baseP = last.close;
  last.open = baseP;
  last.close = baseP * 1.001;
  last.high = baseP * 1.08; // huge upper wick outlier (~8% vs ~0.6% normal ATR)
  last.low = baseP * 0.999;
  const spikeRes = evaluateUnified20Confluence({ symbol: 'SOLUSDT', candles: spikeCandles });
  assert.ok(spikeRes.hardBlocksLong.some((b) => b.startsWith('ai_manipulation_guard')));
});

await test('Volatility-aware SL/TP enforces min floor, max cap, mirrored LONG/SHORT, and min planned R:R', () => {
  const longPlan = computeBalancedRiskPlan({
    direction: 'LONG',
    entryPrice: 100,
    atr14: 0.7,
    swingLow: 98.8,
  });
  const shortPlan = computeBalancedRiskPlan({
    direction: 'SHORT',
    entryPrice: 100,
    atr14: 0.7,
    swingHigh: 101.2,
  });
  assert.equal(longPlan.valid, true);
  assert.equal(shortPlan.valid, true);
  assert.ok(longPlan.stopLoss < 100 && longPlan.tp1 > 100 && longPlan.tp2 > longPlan.tp1 && longPlan.tp3 > longPlan.tp2);
  assert.ok(shortPlan.stopLoss > 100 && shortPlan.tp1 < 100 && shortPlan.tp2 < shortPlan.tp1 && shortPlan.tp3 < shortPlan.tp2);
  assert.equal(longPlan.slDistancePct, shortPlan.slDistancePct);
  assert.equal(longPlan.leverage, shortPlan.leverage);
  assert.ok(longPlan.plannedRr >= 2.0);
  assert.ok(longPlan.tp1RoiPct >= 9.9 && longPlan.tp1RoiPct <= 10.2);

  // Reject excessively wide SL (>2.6%)
  const tooWide = computeBalancedRiskPlan({ direction: 'LONG', entryPrice: 100, atr14: 3.0 });
  assert.equal(tooWide.valid, false);
  assert.ok(tooWide.reason.startsWith('sl_too_wide'));

  // Tight ATR clamped up to minSlDistancePct floor (0.60%)
  const tight = computeBalancedRiskPlan({ direction: 'LONG', entryPrice: 100, atr14: 0.05 });
  assert.equal(tight.valid, true);
  assert.equal(tight.slDistancePct, TOP_20_CONFIG.riskPolicy.minSlDistancePct);

  // Exchange tickSize precision snapping
  const ticked = computeBalancedRiskPlan({ direction: 'LONG', entryPrice: 0.123456, atr14: 0.0012, tickSize: 0.0001 });
  assert.equal(ticked.valid, true);
  assert.ok(ticked.stopLoss < ticked.entryPrice && ticked.tp1 > ticked.entryPrice);
  assert.ok(Number.isInteger(Math.round(ticked.stopLoss / 0.0001)));

  // Reject collapsed zero-distance SL/TP geometry caused by coarse tickSize
  const collapsed = computeBalancedRiskPlan({ direction: 'LONG', entryPrice: 1.0, atr14: 0.005, tickSize: 0.5 });
  assert.equal(collapsed.valid, false);
  assert.equal(collapsed.reason, 'invalid_sl_tp_geometry');
});

await test('Historical backtest prevents look-ahead bias, applies fees/slippage, and splits train/val/OOS', () => {
  const candles = [
    ...genSyntheticTrendCandles(110, 100, 0.0025, 0.004, 1_750_000_000_000),
    ...genSyntheticTrendCandles(110, 130, -0.0022, 0.004, 1_750_000_000_000 + 110 * 900_000),
    ...genSyntheticTrendCandles(110, 102, 0.0028, 0.004, 1_750_000_000_000 + 220 * 900_000),
  ];
  // Verify anti-chase entryTiming blocks monotone extended synthetic ramps by default
  const guarded = runHistoricalBacktest({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    candles,
    policyConfig: { minConfluenceScore: 38, minPlannedRr: 2.0 },
  });
  assert.ok((guarded.rejectionCounts.ema20_extended || 0) > 0, 'expected entryTiming ema20_extended guard to trigger');

  // Exercise backtest fill/fee/slippage/split plumbing with disableEntryTiming on synthetic ramp
  const bt = runHistoricalBacktest({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    candles,
    policyConfig: { minConfluenceScore: 38, minPlannedRr: 2.0, disableEntryTiming: true },
  });
  console.log(`   Synthetic BT diagnostics: bars=${bt.barsEvaluated}, trades=${bt.splits.overall.tradeCount}, win=${bt.splits.overall.winRatePct}%, expR=${bt.splits.overall.expectancyR}, PF=${bt.splits.overall.profitFactor}, maxDD=${bt.splits.overall.maxDrawdownPct}%, rejections=${JSON.stringify(bt.rejectionCounts)}`);
  assert.ok(bt.barsEvaluated >= 30);
  assert.equal(bt.assumptions.execution, 'next-bar open');
  assert.equal(bt.assumptions.sameCandleConflict, 'SL-first (worst-case)');
  assert.ok(bt.splits.overall.tradeCount >= 1);
  assert.ok(bt.splits.overall.totalFeesPct > 0);
  assert.equal(
    bt.splits.train.tradeCount + bt.splits.validation.tradeCount + bt.splits.outOfSample.tradeCount,
    bt.splits.overall.tradeCount
  );

  // Verify paper-trading validator stays strictly read-only
  const paper = runPaperTradeValidation({ symbol: 'BTCUSDT', timeframe: '15m', candles: candles.slice(0, 100), policyConfig: { minConfluenceScore: 38, disableEntryTiming: true } });
  assert.equal(paper.paperMode, true);
  assert.equal(paper.liveOrderExecuted, false);
});

console.log(`\nPHASE 10 COMPLETE SUITE: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
