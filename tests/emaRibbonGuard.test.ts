import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calcSmaAndStdDev,
  evaluateEmaRibbonGuard,
} from '../src/utils/technicalEngine.ts';

test('Rule 1: EMA20 stretch > 1.2% blocks LONG and SHORT entries with EMA20_STRETCHED_WAIT_PULLBACK', () => {
  // LONG stretched 1.5% above EMA20
  const longRes = evaluateEmaRibbonGuard({
    close: 101.5,
    ema20: 100.0,
    ema50: 99.0,
    ema200: 95.0,
    sma20: 100.5,
    stdDev20: 1.5,
    adx14: 28,
    direction: 'LONG',
  });
  assert.equal(longRes.isAllowed, false);
  assert.equal(longRes.stretchBlocked, true);
  assert.ok(longRes.ema20StretchPct > 1.2);
  assert.equal(longRes.flag, 'EMA20_STRETCHED_WAIT_PULLBACK');
  assert.ok(longRes.flags.includes('EMA20_STRETCHED_WAIT_PULLBACK'));

  // SHORT stretched 1.5% below EMA20
  const shortRes = evaluateEmaRibbonGuard({
    close: 98.5,
    ema20: 100.0,
    ema50: 101.0,
    ema200: 105.0,
    sma20: 99.5,
    stdDev20: 1.5,
    adx14: 28,
    direction: 'SHORT',
  });
  assert.equal(shortRes.isAllowed, false);
  assert.equal(shortRes.stretchBlocked, true);
  assert.ok(shortRes.ema20StretchPct > 1.2);
  assert.equal(shortRes.flag, 'EMA20_STRETCHED_WAIT_PULLBACK');
  assert.ok(shortRes.flags.includes('EMA20_STRETCHED_WAIT_PULLBACK'));
});

test('Rule 2: Z-Score beyond ±1.5σ blocks EMA Ribbon confirmation with ZSCORE_ANTI_CHASE_BLOCKED', () => {
  // LONG with Z-score > 1.5 even though EMA20 stretch is small (<1.2%)
  const longRes = evaluateEmaRibbonGuard({
    close: 100.8,
    ema20: 100.0,
    ema50: 99.2,
    ema200: 96.0,
    sma20: 100.0,
    stdDev20: 0.4, // Z = +2.0
    adx14: 30,
    direction: 'LONG',
  });
  assert.equal(longRes.isAllowed, false);
  assert.equal(longRes.zScoreBlocked, true);
  assert.ok(longRes.zScore > 1.5);
  assert.equal(longRes.flag, 'ZSCORE_ANTI_CHASE_BLOCKED');

  // SHORT with Z-score < -1.5 even though EMA20 stretch is small (<1.2%)
  const shortRes = evaluateEmaRibbonGuard({
    close: 99.2,
    ema20: 100.0,
    ema50: 100.8,
    ema200: 104.0,
    sma20: 100.0,
    stdDev20: 0.4, // Z = -2.0
    adx14: 30,
    direction: 'SHORT',
  });
  assert.equal(shortRes.isAllowed, false);
  assert.equal(shortRes.zScoreBlocked, true);
  assert.ok(shortRes.zScore < -1.5);
  assert.equal(shortRes.flag, 'ZSCORE_ANTI_CHASE_BLOCKED');
});

test('Rule 3: Ribbon gap < 0.15% marks alignment as NEUTRAL_TANGLED and blocks entry', () => {
  const tangled = evaluateEmaRibbonGuard({
    close: 100.3,
    ema20: 100.1,
    ema50: 100.0, // gap = 0.10% < 0.15%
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

test('Rule 4: Non-bypassable confluence blocks ADX < 22 and allows healthy aligned pullbacks', () => {
  // Low ADX (<22) blocks even with perfect stack, fresh cross, tight stretch, and neutral Z-score
  const lowAdx = evaluateEmaRibbonGuard({
    close: 100.5,
    ema9: 100.4,
    ema20: 100.0,
    ema21: 99.9,
    ema50: 99.0,
    ema200: 95.0,
    emaCrossBull: true,
    sma20: 100.0,
    stdDev20: 0.8, // Z = +0.625
    adx14: 21.5,
    direction: 'LONG',
  });
  assert.equal(lowAdx.isAllowed, false);
  assert.equal(lowAdx.lowAdxBlocked, true);
  assert.ok(lowAdx.flags.includes('LOW_ADX_BLOCKED'));

  // Healthy aligned pullback passes all 4 guards
  const cleanLong = evaluateEmaRibbonGuard({
    close: 100.6,
    ema20: 100.0, // stretch = 0.6% <= 1.2%
    ema50: 99.0,  // gap = 1.01% >= 0.15%
    ema200: 95.0,
    sma20: 100.1,
    stdDev20: 0.6, // Z = +0.83 <= 1.5
    adx14: 27,
    direction: 'LONG',
  });
  assert.equal(cleanLong.alignment, 'BULLISH');
  assert.equal(cleanLong.isAllowed, true);
  assert.equal(cleanLong.flag, 'NONE');
  assert.deepEqual(cleanLong.flags, []);

  // Verify calcSmaAndStdDev helper computes exact population SMA/StdDev over last 20 values
  const series = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 98 : 102));
  const { sma, stdDev } = calcSmaAndStdDev(series, 20);
  assert.equal(sma, 100);
  assert.equal(stdDev, 2);
});
