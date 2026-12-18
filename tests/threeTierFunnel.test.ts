import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkFunnelEarlyExitTrigger,
  evaluateThreeTierFunnel,
  type FunnelCandle,
} from '../src/utils/threeTierFunnelEngine.ts';

function buildSteadyUptrend(bars = 600, base = 100): FunnelCandle[] {
  const start = 1_700_000_000_000;
  const candles: FunnelCandle[] = [];
  let price = base;
  for (let i = 0; i < bars; i++) {
    // Gentle cyclic pullbacks inside a healthy uptrend so win rates stay realistic & price clears past highs
    const step = i % 9 === 0 ? -0.12 : 0.24;
    const open = price;
    const close = Math.max(10, price + step);
    const high = Math.max(open, close) + 0.14;
    const low = Math.min(open, close) - 0.12;
    const volume = i >= bars - 5 ? 2400 : 1200 + (i % 7) * 60;
    candles.push({
      time: start + i * 900_000,
      open: Number(open.toFixed(4)),
      high: Number(high.toFixed(4)),
      low: Number(low.toFixed(4)),
      close: Number(close.toFixed(4)),
      volume,
    });
    price = close;
  }
  return candles;
}

function buildDowntrend(bars = 600, base = 300): FunnelCandle[] {
  const start = 1_700_000_000_000;
  const candles: FunnelCandle[] = [];
  let price = base;
  for (let i = 0; i < bars; i++) {
    const step = i % 10 === 0 ? 0.1 : -0.22;
    const open = price;
    const close = Math.max(10, price + step);
    const high = Math.max(open, close) + 0.12;
    const low = Math.min(open, close) - 0.14;
    const volume = 1300 + (i % 5) * 80;
    candles.push({
      time: start + i * 900_000,
      open: Number(open.toFixed(4)),
      high: Number(high.toFixed(4)),
      low: Number(low.toFixed(4)),
      close: Number(close.toFixed(4)),
      volume,
    });
    price = close;
  }
  return candles;
}

test('3-Tier Funnel evaluates all 39 indicators explicitly across Groups A–D and enforces Group D <= 20 cap', () => {
  const candles = buildSteadyUptrend(620, 100);
  const report = evaluateThreeTierFunnel({
    symbol: 'SOLUSDT',
    timeframe: '15m',
    candles,
    isLowLiquiditySession: false,
  });

  const longEval = report.longEval;
  assert.equal(longEval.indicators.length, 39, 'Must evaluate all 39 indicators with zero skips');

  const indices = longEval.indicators.map((ind) => ind.index).sort((a, b) => a - b);
  for (let idx = 1; idx <= 39; idx++) {
    assert.equal(indices[idx - 1], idx, `Indicator #${idx} must exist`);
  }

  assert.equal(longEval.indicators.filter((i) => i.group === 'A').length, 5);
  assert.equal(longEval.indicators.filter((i) => i.group === 'B').length, 8);
  assert.equal(longEval.indicators.filter((i) => i.group === 'C').length, 12);
  assert.equal(longEval.indicators.filter((i) => i.group === 'D').length, 14);

  assert.ok(longEval.groupScores.groupA <= 30, 'Group A capped at 30');
  assert.ok(longEval.groupScores.groupB <= 25, 'Group B capped at 25');
  assert.ok(longEval.groupScores.groupC <= 25, 'Group C capped at 25');
  assert.ok(longEval.groupScores.groupD <= 20, 'Group D strictly capped at 20 pts max');
  assert.ok(longEval.groupScores.totalScore <= 100, 'Total score capped at 100');
  assert.ok(longEval.structuralStopLoss < candles[candles.length - 1].close, 'LONG structural SL must sit below entry');
  assert.ok(longEval.funnelLogs.length >= 3, 'Must produce structured Tier 1/2/3 audit logs');
});

test('Tier 1 Macro Context blocks counter-trend LONG when EMA200 Dominance < 35% & Major Swing High < 1% away', () => {
  const downCandles = buildDowntrend(600, 320);
  const reportDown = evaluateThreeTierFunnel({
    symbol: 'ETHUSDT',
    timeframe: '15m',
    candles: downCandles,
    directionHint: 'LONG',
    isLowLiquiditySession: false,
  });
  assert.equal(reportDown.longEval.tier1.passed, false);
  assert.equal(reportDown.longEval.verdict, 'WAIT_PULLBACK / BLOCKED');
  assert.ok(reportDown.longEval.tier1.ema200DominancePct < 35);

  // Build range with an earlier 500-bar Major Swing High right overhead (< 1% away)
  const capCandles = buildSteadyUptrend(600, 100);
  const latestClose = capCandles[capCandles.length - 1].close;
  capCandles[250].high = Number((latestClose * 1.005).toFixed(4)); // 0.5% overhead resistance
  const reportCap = evaluateThreeTierFunnel({
    symbol: 'AVAXUSDT',
    timeframe: '15m',
    candles: capCandles,
    directionHint: 'LONG',
    isLowLiquiditySession: false,
  });
  assert.equal(reportCap.longEval.tier1.passed, false);
  assert.equal(reportCap.longEval.qualified, false);
  assert.ok(
    reportCap.longEval.tier1.blocks.some((b) => b.includes('Macro Resistance Proximity') || b.includes('Major High')),
    'Must block LONG < 1.0% below Major Swing High'
  );
});

test('Tier 2 Anti-Chase Veto forces WAIT_PULLBACK / BLOCKED on parabolic spike & upper wicks', () => {
  const candles = buildSteadyUptrend(580, 100);
  const lastIdx = candles.length - 1;
  // Inject a violent parabolic pump + blow-off upper wicks on last 3 bars
  for (let k = 2; k >= 0; k--) {
    const idx = lastIdx - k;
    const base = candles[idx - 1].close;
    const spikeClose = base * 1.022;
    candles[idx] = {
      time: candles[idx].time,
      open: base,
      high: spikeClose * 1.022, // > 45% upper wick
      low: base * 0.998,
      close: spikeClose,
      volume: 1500, // modest volume -> also weak against TTM or wick guard
    };
  }
  const report = evaluateThreeTierFunnel({
    symbol: 'DOGEUSDT',
    timeframe: '15m',
    candles,
    directionHint: 'LONG',
    isLowLiquiditySession: false,
  });

  assert.equal(report.longEval.tier2.passed, false);
  assert.equal(report.longEval.qualified, false);
  assert.equal(report.longEval.verdict, 'WAIT_PULLBACK / BLOCKED');
  assert.ok(report.longEval.tier2.vetoes.length > 0, 'Must populate Tier 2 veto codes');
});

test('Rolling 500–1000 bar backtest zeroes weight when AI model win-rate < 52%', () => {
  // Alternating choppy noise series where directional trend predictors fail (<52% WR)
  const start = 1_700_000_000_000;
  const choppy: FunnelCandle[] = [];
  for (let i = 0; i < 600; i++) {
    const px = 100 + Math.sin(i * 1.45) * 2.5;
    choppy.push({
      time: start + i * 900_000,
      open: px - 0.1,
      high: px + 0.3,
      low: px - 0.3,
      close: px,
      volume: 1000,
    });
  }
  const report = evaluateThreeTierFunnel({
    symbol: 'LINKUSDT',
    timeframe: '15m',
    candles: choppy,
    directionHint: 'LONG',
    isLowLiquiditySession: false,
  });
  const groupD = report.longEval.indicators.filter((i) => i.group === 'D');
  assert.ok(groupD.some((ind) => ind.weightZeroed && ind.pointsAwarded === 0), 'Underperforming AI models must be dropped to 0% weight');
  assert.ok(report.longEval.groupScores.groupD <= 20);
});

test('Early Exit check detects Supertrend(10, 2.5/2.0) and Chandelier(22, 2.5) bearish flip', () => {
  const candles = buildSteadyUptrend(120, 100);
  // Sharp breakdown over last 4 bars below trailing stops
  const n = candles.length;
  for (let k = 4; k >= 1; k--) {
    const idx = n - k;
    const prevClose = candles[idx - 1].close;
    const dropClose = prevClose * 0.96;
    candles[idx] = {
      time: candles[idx].time,
      open: prevClose,
      high: prevClose * 1.001,
      low: dropClose * 0.995,
      close: dropClose,
      volume: 5000,
    };
  }
  const exitRes = checkFunnelEarlyExitTrigger(candles, 'LONG');
  assert.equal(exitRes.triggered, true);
  assert.ok(exitRes.reason && exitRes.reason.startsWith('EARLY_EXIT:'));
});
