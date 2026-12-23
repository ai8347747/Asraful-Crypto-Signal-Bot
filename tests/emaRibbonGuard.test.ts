import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calcSmaAndStdDev,
  evaluateEmaRibbonGuard,
} from '../src/utils/technicalEngine.ts';

test('Rule 1: Directional EMA20 stretch blocks chasing entries but allows pullback side', () => {
  // LONG stretched 2.2% above EMA20 (low ATR) -> blocked
  const longRes = evaluateEmaRibbonGuard({
    close: 102.2,
    ema20: 100.0,
    ema50: 99.0,
    ema200: 95.0,
    sma20: 100.5,
    stdDev20: 1.5,
    adx14: 28,
    atrPct: 0.8,
    direction: 'LONG',
  });
  assert.equal(longRes.isAllowed, false);
  assert.equal(longRes.stretchBlocked, true);
  assert.ok(longRes.ema20StretchPct > 1.8);
  assert.equal(longRes.flag, 'EMA20_STRETCHED_WAIT_PULLBACK');
  assert.ok(longRes.flags.includes('EMA20_STRETCHED_WAIT_PULLBACK'));

  // Same 2.2% stretch on a high-ATR pair (atrPct = 1.5 => cap 2.7%) -> allowed
  const highVolLong = evaluateEmaRibbonGuard({
    close: 102.2,
    ema20: 100.0,
    ema50: 99.0,
    ema200: 95.0,
    sma20: 100.5,
    stdDev20: 1.5,
    adx14: 28,
    atrPct: 1.5,
    direction: 'LONG',
  });
  assert.equal(highVolLong.stretchBlocked, false);
  assert.equal(highVolLong.isAllowed, true);

  // SHORT stretched 2.2% below EMA20 (low ATR) -> blocked
  const shortRes = evaluateEmaRibbonGuard({
    close: 97.8,
    ema20: 100.0,
    ema50: 101.0,
    ema200: 105.0,
    sma20: 99.5,
    stdDev20: 1.5,
    adx14: 28,
    atrPct: 0.8,
    direction: 'SHORT',
  });
  assert.equal(shortRes.isAllowed, false);
  assert.equal(shortRes.stretchBlocked, true);
  assert.ok(shortRes.ema20StretchPct > 1.8);
  assert.equal(shortRes.flag, 'EMA20_STRETCHED_WAIT_PULLBACK');

  // SHORT above EMA20 (counter-bounce pullback, not chasing down) -> stretch NOT blocked
  const shortPullback = evaluateEmaRibbonGuard({
    close: 102.5,
    ema20: 100.0,
    ema50: 101.0,
    ema200: 105.0,
    sma20: 100.0,
    stdDev20: 1.0,
    adx14: 28,
    direction: 'SHORT',
  });
  assert.equal(shortPullback.stretchBlocked, false);
  assert.equal(shortPullback.zScoreBlocked, false);
});

test('Rule 2: Directional Z-Score beyond ±2.0σ blocks chasing with ZSCORE_ANTI_CHASE_BLOCKED', () => {
  // LONG with Z-score > 2.0 even though EMA20 stretch is small (<1.8%)
  const longRes = evaluateEmaRibbonGuard({
    close: 101.0,
    ema20: 100.0,
    ema50: 99.2,
    ema200: 96.0,
    sma20: 100.0,
    stdDev20: 0.4, // Z = +2.5
    adx14: 30,
    direction: 'LONG',
  });
  assert.equal(longRes.isAllowed, false);
  assert.equal(longRes.zScoreBlocked, true);
  assert.ok(longRes.zScore > 2.0);
  assert.equal(longRes.flag, 'ZSCORE_ANTI_CHASE_BLOCKED');

  // SHORT with Z-score < -2.0 even though EMA20 stretch is small (<1.8%)
  const shortRes = evaluateEmaRibbonGuard({
    close: 99.0,
    ema20: 100.0,
    ema50: 100.8,
    ema200: 104.0,
    sma20: 100.0,
    stdDev20: 0.4, // Z = -2.5
    adx14: 30,
    direction: 'SHORT',
  });
  assert.equal(shortRes.isAllowed, false);
  assert.equal(shortRes.zScoreBlocked, true);
  assert.ok(shortRes.zScore < -2.0);
  assert.equal(shortRes.flag, 'ZSCORE_ANTI_CHASE_BLOCKED');
});

test('Rule 3: Ribbon gap < 0.12% marks alignment as NEUTRAL_TANGLED and blocks entry', () => {
  const tangled = evaluateEmaRibbonGuard({
    close: 100.3,
    ema20: 100.08,
    ema50: 100.0, // gap = 0.08% < 0.12%
    ema200: 98.0,
    sma20: 100.1,
    stdDev20: 0.5,
    adx14: 26,
    direction: 'LONG',
  });
  assert.equal(tangled.isTangled, true);
  assert.equal(tangled.alignment, 'NEUTRAL_TANGLED');
  assert.equal(tangled.isAllowed, false);
  assert.ok(tangled.flags.includes('NEUTRAL_TANGLED'));
});

test('Rule 4: Non-bypassable confluence blocks ADX < 18 and allows healthy aligned pullbacks', () => {
  const lowAdx = evaluateEmaRibbonGuard({
    close: 100.5,
    ema9: 100.4,
    ema20: 100.0,
    ema21: 99.9,
    ema50: 99.0,
    ema200: 95.0,
    emaCrossBull: true,
    sma20: 100.0,
    stdDev20: 0.8,
    adx14: 17.5,
    direction: 'LONG',
  });
  assert.equal(lowAdx.isAllowed, false);
  assert.equal(lowAdx.lowAdxBlocked, true);
  assert.ok(lowAdx.flags.includes('LOW_ADX_BLOCKED'));

  const cleanLong = evaluateEmaRibbonGuard({
    close: 101.0,
    ema20: 100.0, // stretch = 1.0% <= 1.8%
    ema50: 99.0,  // gap = 1.01% >= 0.12%
    ema200: 95.0,
    sma20: 100.1,
    stdDev20: 0.6, // Z = +1.5 <= 2.0
    adx14: 20,
    direction: 'LONG',
  });
  assert.equal(cleanLong.alignment, 'BULLISH');
  assert.equal(cleanLong.isAllowed, true);
  assert.equal(cleanLong.flag, 'NONE');
  assert.deepEqual(cleanLong.flags, []);

  const series = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 98 : 102));
  const { sma, stdDev } = calcSmaAndStdDev(series, 20);
  assert.equal(sma, 100);
  assert.equal(stdDev, 2);
});
