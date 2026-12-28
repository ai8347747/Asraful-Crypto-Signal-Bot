/**
 * Phase 10B + Phase 10C — Unified 20-Indicator Evaluation, Balanced Confluence & Risk Engine
 *
 * Pure Node.js 22 ESM (.mjs) with ZERO external npm dependencies.
 * Runs identically in:
 *   - scanner.js (GitHub Actions cron & Termux standalone runtime)
 *   - serverScannerWorker.ts (Express 24/7 server scanner runtime)
 *   - tests/phase10/ backtest & paper-trading validation harness
 *
 * Design principles:
 *   - Loads the single authoritative Top 20 config from ./top20IndicatorConfig.json.
 *   - Every indicator returns a strict contract: { id, rank, cluster, vote: 'LONG'|'SHORT'|'NEUTRAL', ... }.
 *   - Never fabricates missing external inputs (unavailable Gemini/basis/funding/BTC stays NEUTRAL).
 *   - Correlation clusters cap effective group weight so correlated signals cannot double-count.
 *   - Separates essential hard safety gates from normalized weighted confluence scoring.
 *   - Balanced LONG & SHORT symmetry across market regimes (TRENDING, RANGING, HIGH_VOL_SHOCK).
 *   - Volatility-aware ATR + structural SL/TP with min/max clamps and explicit R:R validation.
 *   - Safe default-OFF feature flag (PHASE10_UNIFIED_ENABLED=false).
 */

import fs from 'node:fs';

const CONFIG_URL = new URL('./top20IndicatorConfig.json', import.meta.url);
export const TOP_20_CONFIG = Object.freeze(JSON.parse(fs.readFileSync(CONFIG_URL, 'utf8')));
export const TOP_20_INDICATORS = Object.freeze(TOP_20_CONFIG.indicators);
export const TOP_20_INDICATOR_IDS = Object.freeze(TOP_20_INDICATORS.map((x) => x.id));

function parseBoolEnv(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const v = String(raw).trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes' || v === 'on') return true;
  if (v === 'false' || v === '0' || v === 'no' || v === 'off') return false;
  return fallback;
}

export function loadPhase10UnifiedConfig(env = process.env) {
  return {
    enabled: parseBoolEnv(env?.PHASE10_UNIFIED_ENABLED, false),
    shadowMode: parseBoolEnv(env?.PHASE10_UNIFIED_SHADOW_MODE, true),
    minConfluenceScore: Number.isFinite(Number(env?.PHASE10_MIN_SCORE))
      ? Math.max(30, Math.min(95, Number(env.PHASE10_MIN_SCORE)))
      : TOP_20_CONFIG.scoring.minConfluenceScore,
    minPlannedRr: Number.isFinite(Number(env?.PHASE10_MIN_PLANNED_RR))
      ? Math.max(1.0, Math.min(5.0, Number(env.PHASE10_MIN_PLANNED_RR)))
      : TOP_20_CONFIG.riskPolicy.minPlannedRr,
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mean(arr) {
  if (!arr.length) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

function stdDev(arr, avg) {
  if (arr.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - avg;
    sum += d * d;
  }
  return Math.sqrt(sum / arr.length);
}

function emaSeries(values, period) {
  const n = values.length;
  if (!n) return [];
  const p = Math.max(1, Math.min(period, n));
  const k = 2 / (p + 1);
  const out = new Array(n);
  let seedSum = 0;
  for (let i = 0; i < p; i++) {
    seedSum += values[i];
    out[i] = seedSum / (i + 1);
  }
  let ema = seedSum / p;
  out[p - 1] = ema;
  for (let i = p; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function atrSeries(candles, period = 14) {
  const n = candles.length;
  if (n < 2) return candles.map((c) => Math.max(0, c.high - c.low));
  const tr = new Array(n);
  tr[0] = Math.max(0, candles[0].high - candles[0].low);
  for (let i = 1; i < n; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  const out = new Array(n);
  const seedLen = Math.min(period, n);
  let sum = 0;
  for (let i = 0; i < seedLen; i++) {
    sum += tr[i];
    out[i] = sum / (i + 1);
  }
  let atr = sum / seedLen;
  if (n > period) {
    // True Wilder RMA seed on bars 1..period
    let wSum = 0;
    for (let i = 1; i <= period; i++) wSum += tr[i];
    atr = wSum / period;
    out[period] = atr;
    for (let i = period + 1; i < n; i++) {
      atr = (atr * (period - 1) + tr[i]) / period;
      out[i] = atr;
    }
  }
  return out;
}

function adxAndDi(candles, period = 14) {
  const n = candles.length;
  if (n < period * 2 + 1) return { adx: 0, plusDi: 0, minusDi: 0, ok: false };
  let trSmooth = 0;
  let plusSmooth = 0;
  let minusSmooth = 0;
  const dxList = [];

  for (let i = 1; i < n; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    if (i <= period) {
      trSmooth += tr;
      plusSmooth += plusDm;
      minusSmooth += minusDm;
      if (i < period) continue;
    } else {
      trSmooth = trSmooth - trSmooth / period + tr;
      plusSmooth = plusSmooth - plusSmooth / period + plusDm;
      minusSmooth = minusSmooth - minusSmooth / period + minusDm;
    }
    const plusDi = trSmooth > 0 ? (plusSmooth / trSmooth) * 100 : 0;
    const minusDi = trSmooth > 0 ? (minusSmooth / trSmooth) * 100 : 0;
    const denom = plusDi + minusDi;
    dxList.push({ dx: denom > 0 ? (Math.abs(plusDi - minusDi) / denom) * 100 : 0, plusDi, minusDi });
  }
  if (dxList.length < period) return { adx: 0, plusDi: 0, minusDi: 0, ok: false };
  // Proper Wilder seed: SMA of first `period` DX values
  let adxSum = 0;
  for (let i = 0; i < period; i++) adxSum += dxList[i].dx;
  let adx = adxSum / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i].dx) / period;
  }
  const last = dxList[dxList.length - 1];
  return { adx, plusDi: last.plusDi, minusDi: last.minusDi, ok: true };
}

function calcSupertrend(candles, period = 10, multiplier = 3) {
  const n = candles.length;
  if (n < period + 5) return { dir: 'NEUTRAL', flip: false, band: 0, ok: false };
  const atrs = atrSeries(candles, period);
  let upperBand = 0;
  let lowerBand = 0;
  let dir = 1;
  let prevDir = 1;

  for (let i = period; i < n; i++) {
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + multiplier * atrs[i];
    const basicLower = hl2 - multiplier * atrs[i];
    if (i === period) {
      upperBand = basicUpper;
      lowerBand = basicLower;
      dir = candles[i].close >= hl2 ? 1 : -1;
      prevDir = dir;
      continue;
    }
    const prevClose = candles[i - 1].close;
    upperBand = basicUpper < upperBand || prevClose > upperBand ? basicUpper : upperBand;
    lowerBand = basicLower > lowerBand || prevClose < lowerBand ? basicLower : lowerBand;
    prevDir = dir;
    if (dir === 1 && candles[i].close < lowerBand) dir = -1;
    else if (dir === -1 && candles[i].close > upperBand) dir = 1;
  }
  return {
    dir: dir === 1 ? 'LONG' : 'SHORT',
    flip: dir !== prevDir,
    band: dir === 1 ? lowerBand : upperBand,
    ok: true,
  };
}

function calcMfi(candles, period = 14) {
  const n = candles.length;
  if (n < period + 2) return { mfi: 50, prevMfi: 50, ok: false };
  const computeAt = (endExclusive) => {
    let pos = 0;
    let neg = 0;
    for (let i = endExclusive - period; i < endExclusive; i++) {
      const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
      const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
      const mf = tp * Math.max(0, candles[i].volume);
      if (tp > prevTp) pos += mf;
      else if (tp < prevTp) neg += mf;
    }
    if (neg === 0) return pos > 0 ? 100 : 50;
    return 100 - 100 / (1 + pos / neg);
  };
  return { mfi: computeAt(n), prevMfi: computeAt(n - 1), ok: true };
}

function calcKer(closes, period = 14) {
  const n = closes.length;
  if (n < period + 1) return 0;
  const change = Math.abs(closes[n - 1] - closes[n - 1 - period]);
  let vol = 0;
  for (let i = n - period; i < n; i++) vol += Math.abs(closes[i] - closes[i - 1]);
  return vol > 0 ? change / vol : 0;
}

/**
 * Exact Wilder's Smoothed RSI (14) — matches TradingView/Binance.
 */
function calcRsi14(closes, period = 14) {
  const n = closes.length;
  if (n <= period + 1) return 50;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gainSum += d;
    else if (d < 0) lossSum -= d;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function calcZScore(closes, period = 20) {
  if (closes.length < period) return { z: 0, mean20: 0, sd20: 0, ok: false };
  const slice = closes.slice(-period);
  const avg = mean(slice);
  const sd = stdDev(slice, avg);
  if (sd <= 0) return { z: 0, mean20: avg, sd20: 0, ok: true };
  return { z: (closes[closes.length - 1] - avg) / sd, mean20: avg, sd20: sd, ok: true };
}

function findRecentSwings(candles, lookback = 36) {
  const slice = candles.slice(-Math.min(candles.length, lookback));
  const highs = [];
  const lows = [];
  for (let i = 2; i < slice.length - 2; i++) {
    const h = slice[i].high;
    const l = slice[i].low;
    if (h >= slice[i - 1].high && h >= slice[i - 2].high && h >= slice[i + 1].high && h >= slice[i + 2].high) {
      highs.push({ idx: i, price: h });
    }
    if (l <= slice[i - 1].low && l <= slice[i - 2].low && l <= slice[i + 1].low && l <= slice[i + 2].low) {
      lows.push({ idx: i, price: l });
    }
  }
  let hiMax = -Infinity;
  let loMin = Infinity;
  let hiIdx = 0;
  let loIdx = 0;
  for (let i = 0; i < slice.length; i++) {
    if (slice[i].high > hiMax) { hiMax = slice[i].high; hiIdx = i; }
    if (slice[i].low < loMin) { loMin = slice[i].low; loIdx = i; }
  }
  return { highs, lows, hiMax, loMin, hiIdx, loIdx, len: slice.length };
}

/**
 * Classifies market regime using pure OHLCV features (ADX14, ATR%, KER14).
 */
export function detectMarketRegime(candles) {
  if (!Array.isArray(candles) || candles.length < 30) {
    return { regime: 'RANGING', adx: 0, atrPct: 0, ker: 0, atr14: 0, priorAtr14: 0 };
  }
  const closes = candles.map((c) => c.close);
  const lastClose = closes[closes.length - 1] || 1;
  const atrs = atrSeries(candles, 14);
  const atr14 = atrs[atrs.length - 1] || 0;
  const priorAtr14 = atrs.length >= 2 ? atrs[atrs.length - 2] : atr14;
  const atrPct = lastClose > 0 ? (atr14 / lastClose) * 100 : 0;
  const { adx } = adxAndDi(candles, 14);
  const ker = calcKer(closes, 14);
  const cfg = TOP_20_CONFIG.regimes;

  if (atrPct >= cfg.atrHighVolPctThreshold) {
    return { regime: 'HIGH_VOL_SHOCK', adx, atrPct, ker, atr14, priorAtr14 };
  }
  const strongAdx = cfg.adxStrongTrendingThreshold ?? 28;
  if ((adx >= cfg.adxTrendingThreshold && ker >= cfg.kerTrendingThreshold) || adx >= strongAdx) {
    return { regime: 'TRENDING', adx, atrPct, ker, atr14, priorAtr14 };
  }
  return { regime: 'RANGING', adx, atrPct, ker, atr14, priorAtr14 };
}

function makeResult(def, vote, strength, dataQualityOk, reason, extra = {}) {
  return {
    id: def.id,
    rank: def.rank,
    name: def.name,
    category: def.category,
    cluster: def.cluster,
    role: def.role,
    isHardSafetyGate: Boolean(def.isHardSafetyGate),
    vote: vote === 'LONG' || vote === 'SHORT' ? vote : 'NEUTRAL',
    strength: clamp(Number.isFinite(strength) ? strength : 0, 0, 1),
    baseWeight: def.baseWeight,
    effectiveWeight: extra.effectiveWeight ?? def.baseWeight,
    dataQualityOk: Boolean(dataQualityOk),
    hardGateBlocked: Boolean(extra.hardGateBlocked),
    blockDirection: extra.blockDirection ?? null,
    reason: String(reason || ''),
  };
}

/**
 * Evaluates all 20 priority indicators uniformly over OHLCV + optional context.
 * Guaranteed zero look-ahead: only reads up to the final element of `candles`.
 *
 * @param {{
 *   symbol?: string,
 *   timeframe?: string,
 *   candles: Array<{ time: number, open: number, high: number, low: number, close: number, volume: number }>,
 *   htfCandles?: Array<{ time: number, open: number, high: number, low: number, close: number, volume: number }>,
 *   btcCandles?: Array<{ time: number, open: number, high: number, low: number, close: number, volume: number }>,
 *   context?: {
 *     basisPct?: number | null,
 *     fundingRatePct?: number | null,
 *     geminiVote?: 'LONG' | 'SHORT' | 'NEUTRAL' | null,
 *   },
 *   weightOverrides?: Record<string, number>,
 *   enabledOverrides?: Record<string, boolean>,
 *   policyConfig?: any,
 * }} input
 */
export function evaluateUnified20Confluence(input) {
  const candles = Array.isArray(input?.candles) ? input.candles : [];
  const htfCandles = Array.isArray(input?.htfCandles) ? input.htfCandles : [];
  const btcCandles = Array.isArray(input?.btcCandles) ? input.btcCandles : [];
  const ctx = input?.context || {};
  const symbol = String(input?.symbol || 'BTCUSDT').toUpperCase();
  const weightOverrides = input?.weightOverrides || {};
  const enabledOverrides = input?.enabledOverrides || {};
  const runtimeCfg = input?.policyConfig || loadPhase10UnifiedConfig();

  const closes = candles.map((c) => Number(c.close));
  const volumes = candles.map((c) => Number(c.volume) || 0);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const n = candles.length;

  const regimeInfo = detectMarketRegime(candles);
  const regime = regimeInfo.regime;
  const atr14 = regimeInfo.atr14;
  const lastClose = last ? Number(last.close) : 0;

  const ema20 = emaSeries(closes, 20);
  const ema50 = emaSeries(closes, 50);
  const adxInfo = adxAndDi(candles, 14);
  const stInfo = calcSupertrend(candles, 10, 3);
  const mfiInfo = calcMfi(candles, 14);
  const zInfo = calcZScore(closes, 20);
  const swings = findRecentSwings(candles, 40);
  const avgVol20 = n >= 20 ? mean(volumes.slice(-21, -1)) : mean(volumes);
  const volRatio = avgVol20 > 0 && last ? (Number(last.volume) || 0) / avgVol20 : 1;

  const gatesCfg = TOP_20_CONFIG.hardGates;
  const indicators = [];

  for (const def of TOP_20_INDICATORS) {
    const isEnabled = enabledOverrides[def.id] !== false && def.enabledDefault !== false;
    const regimeMult = def.regimeMultipliers?.[regime] ?? 1.0;
    const userWeight = Number.isFinite(Number(weightOverrides[def.id]))
      ? clamp(Number(weightOverrides[def.id]), 0, 5)
      : def.baseWeight;
    const effWeight = isEnabled ? userWeight * regimeMult : 0;

    if (!isEnabled) {
      indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Disabled by config', { effectiveWeight: 0 }));
      continue;
    }

    if (n < def.minBars && def.id !== 'real_spot_perp_basis' && def.id !== 'check_btc_guard' && def.id !== 'funding_oi_delta') {
      indicators.push(
        makeResult(def, 'NEUTRAL', 0, false, `Insufficient bars (${n}/${def.minBars})`, {
          effectiveWeight: effWeight,
        })
      );
      continue;
    }

    switch (def.id) {
      case 'cvd_taker_delta': {
        const win = candles.slice(-5).filter(
          (c) =>
            Number.isFinite(c.volume) &&
            c.volume > 0 &&
            typeof c.takerBuyBaseAssetVolume === 'number' &&
            Number.isFinite(c.takerBuyBaseAssetVolume)
        );
        if (win.length >= 3) {
          const deltas = win.map((c) => 2 * c.takerBuyBaseAssetVolume - c.volume);
          const cvdSum = deltas.reduce((s, d) => s + d, 0);
          const totalVol = win.reduce((s, c) => s + c.volume, 0);
          const totalBuy = win.reduce((s, c) => s + c.takerBuyBaseAssetVolume, 0);
          const buyRatio = totalVol > 0 ? totalBuy / totalVol : 0.5;
          const vote = buyRatio >= 0.51 && cvdSum > 0 ? 'LONG' : buyRatio <= 0.49 && cvdSum < 0 ? 'SHORT' : 'NEUTRAL';
          indicators.push(
            makeResult(def, vote, clamp(Math.abs(buyRatio - 0.5) * 4, 0, 1), true, `Taker buy ${(buyRatio * 100).toFixed(1)}% / CVD ${cvdSum >= 0 ? '+' : ''}${cvdSum.toFixed(1)}`, {
              effectiveWeight: effWeight,
            })
          );
        } else {
          indicators.push(
            makeResult(def, 'NEUTRAL', 0, false, 'Taker buy volume absent (neutral)', {
              effectiveWeight: effWeight,
            })
          );
        }
        break;
      }

      case 'ai_genetic_opt': {
        // Pure OHLCV adaptive trend-pullback fitness proxy across 10/30/50 lookbacks
        const r10 = n >= 11 ? (lastClose - closes[n - 11]) / closes[n - 11] : 0;
        const r30 = n >= 31 ? (lastClose - closes[n - 31]) / closes[n - 31] : 0;
        const aligned = r10 * r30 > 0;
        if (aligned && Math.abs(r10) > 0.002) {
          const v = r10 > 0 ? 'LONG' : 'SHORT';
          const str = clamp(Math.abs(r30) / 0.04, 0.35, 0.9);
          indicators.push(makeResult(def, v, str, true, `Multi-horizon drift aligned (${(r10 * 100).toFixed(2)}%/${(r30 * 100).toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Multi-horizon drift unaligned', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'ai_spectral_fft': {
        // Simple discrete cycle-phase approximation (short-cycle vs mid-cycle mean)
        const s8 = mean(closes.slice(-8));
        const s24 = mean(closes.slice(-24));
        const s48 = mean(closes.slice(-48));
        const fastPhase = s24 > 0 ? (s8 - s24) / s24 : 0;
        const slowPhase = s48 > 0 ? (s24 - s48) / s48 : 0;
        if (fastPhase > 0.002 && slowPhase >= -0.005) {
          indicators.push(makeResult(def, 'LONG', clamp(fastPhase / 0.015, 0.3, 0.9), true, `Cycle upswing (${(fastPhase * 100).toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else if (fastPhase < -0.002 && slowPhase <= 0.005) {
          indicators.push(makeResult(def, 'SHORT', clamp(Math.abs(fastPhase) / 0.015, 0.3, 0.9), true, `Cycle downswing (${(fastPhase * 100).toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Cycle phase flat', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'ai_liq_cascade': {
        // Real liquidity sweep & reclaim aligned with EMA20 (never blindly catches falling knives)
        const priorSlice = candles.slice(-Math.min(25, n), -1);
        const pLow = priorSlice.length ? priorSlice.reduce((m, c) => Math.min(m, c.low), Infinity) : swings.loMin;
        const pHigh = priorSlice.length ? priorSlice.reduce((m, c) => Math.max(m, c.high), -Infinity) : swings.hiMax;
        const bullSweep = Boolean(last && last.low < pLow && last.close > pLow && last.close > last.open && volRatio >= 1.1 && lastClose >= ema20[n - 1] * 0.996);
        const bearSweep = Boolean(last && last.high > pHigh && last.close < pHigh && last.close < last.open && volRatio >= 1.1 && lastClose <= ema20[n - 1] * 1.004);
        const distHigh = swings.hiMax > 0 ? (swings.hiMax - lastClose) / lastClose : 1;
        const distLow = swings.loMin > 0 ? (lastClose - swings.loMin) / lastClose : 1;
        if (bullSweep) {
          indicators.push(makeResult(def, 'LONG', clamp(0.6 + (volRatio - 1) * 0.25, 0.6, 0.95), true, 'Sell-side sweep & EMA20 reclaim', { effectiveWeight: effWeight }));
        } else if (bearSweep) {
          indicators.push(makeResult(def, 'SHORT', clamp(0.6 + (volRatio - 1) * 0.25, 0.6, 0.95), true, 'Buy-side sweep & EMA20 rejection', { effectiveWeight: effWeight }));
        } else if (distHigh > Math.max(0.015, distLow * 1.6) && last && last.close > ema20[n - 1] && ema20[n - 1] > ema50[n - 1]) {
          indicators.push(makeResult(def, 'LONG', 0.5, true, 'Open upside liquidity runway', { effectiveWeight: effWeight }));
        } else if (distLow > Math.max(0.015, distHigh * 1.6) && last && last.close < ema20[n - 1] && ema20[n - 1] < ema50[n - 1]) {
          indicators.push(makeResult(def, 'SHORT', 0.5, true, 'Open downside liquidity runway', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Balanced liquidity / no confirmed sweep', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'ai_manipulation_guard': {
        if (!last) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'No candle', { effectiveWeight: effWeight }));
          break;
        }
        const range = Math.max(1e-12, last.high - last.low);
        const body = Math.max(1e-12, Math.abs(last.close - last.open));
        const upperWick = last.high - Math.max(last.open, last.close);
        const lowerWick = Math.min(last.open, last.close) - last.low;
        const maxWickRatio = Math.max(upperWick, lowerWick) / body;
        const baseAtr = regimeInfo.priorAtr14 > 0 ? regimeInfo.priorAtr14 : atr14;
        const rangeAtrRatio = baseAtr > 0 ? range / baseAtr : 0;
        const spike = maxWickRatio >= gatesCfg.manipulationWickBodyRatio && rangeAtrRatio >= gatesCfg.manipulationRangeAtrMultiple;
        if (spike) {
          const blockDir = upperWick > lowerWick ? 'LONG' : 'SHORT';
          indicators.push(
            makeResult(def, blockDir === 'LONG' ? 'SHORT' : 'LONG', 0.7, true, `Extreme wick outlier (${maxWickRatio.toFixed(1)}x body, ${rangeAtrRatio.toFixed(1)}x ATR)`, {
              effectiveWeight: effWeight,
              hardGateBlocked: true,
              blockDirection: blockDir,
            })
          );
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Clean candle structure (no manipulation spike)', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'ai_gex_max_pain': {
        // Value-area POC acceptance & reclaim proxy using 40-bar volume-weighted mean
        const slice = candles.slice(-Math.min(40, n));
        let pv = 0;
        let vSum = 0;
        for (const c of slice) {
          const tp = (c.high + c.low + c.close) / 3;
          const vol = Math.max(0, Number(c.volume) || 0);
          pv += tp * vol;
          vSum += vol;
        }
        const poc = vSum > 0 ? pv / vSum : lastClose;
        const distPct = poc > 0 ? ((lastClose - poc) / poc) * 100 : 0;
        if (distPct >= 0.1 && distPct <= 2.2 && last && last.close > last.open && ema20[n - 1] >= ema50[n - 1]) {
          indicators.push(makeResult(def, 'LONG', clamp(0.45 + distPct / 4, 0.45, 0.85), true, `Accepted above value-area POC (+${distPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else if (distPct <= -0.1 && distPct >= -2.2 && last && last.close < last.open && ema20[n - 1] <= ema50[n - 1]) {
          indicators.push(makeResult(def, 'SHORT', clamp(0.45 + Math.abs(distPct) / 4, 0.45, 0.85), true, `Accepted below value-area POC (${distPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else if (distPct < -0.5 && last && last.close > last.open && last.close >= ema20[n - 1]) {
          indicators.push(makeResult(def, 'LONG', clamp(Math.abs(distPct) / 3, 0.35, 0.8), true, `Discount reclaim toward POC (${distPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else if (distPct > 0.5 && last && last.close < last.open && last.close <= ema20[n - 1]) {
          indicators.push(makeResult(def, 'SHORT', clamp(Math.abs(distPct) / 3, 0.35, 0.8), true, `Premium rejection toward POC (+${distPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, `At/extended from value area (${distPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'funding_oi_delta': {
        const fr = ctx.fundingRatePct;
        const oiDelta = ctx.oiDeltaPct;
        const hasFr = typeof fr === 'number' && Number.isFinite(fr);
        const hasOi = typeof oiDelta === 'number' && Number.isFinite(oiDelta);
        if (hasFr || hasOi) {
          let vote = 'NEUTRAL';
          let hardGateBlocked = false;
          let blockDirection = null;
          if (hasFr && fr >= 0.05) {
            vote = 'SHORT';
            hardGateBlocked = true;
            blockDirection = 'LONG';
          } else if (hasFr && fr <= -0.05) {
            vote = 'LONG';
            hardGateBlocked = true;
            blockDirection = 'SHORT';
          } else if (hasOi && oiDelta > 0) {
            vote = ema20[n - 1] >= ema50[n - 1] ? 'LONG' : 'SHORT';
          }
          indicators.push(
            makeResult(
              def,
              vote,
              hardGateBlocked ? 0.8 : hasOi ? clamp(Math.abs(oiDelta) / 3, 0.25, 0.8) : 0,
              true,
              `FR ${hasFr ? `${fr.toFixed(3)}%` : 'N/A'} / OI ${hasOi ? `${oiDelta >= 0 ? '+' : ''}${oiDelta.toFixed(2)}%` : 'N/A'}`,
              { effectiveWeight: effWeight, hardGateBlocked, blockDirection }
            )
          );
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Funding/OI feed unavailable (neutral)', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'ai_hmm': {
        // 3-state regime indicator: leans with trend only when regime is TRENDING
        if (regime === 'TRENDING') {
          const v = ema20[n - 1] > ema50[n - 1] ? 'LONG' : 'SHORT';
          indicators.push(makeResult(def, v, 0.75, true, `HMM TRENDING regime (ADX ${regimeInfo.adx.toFixed(1)}, KER ${regimeInfo.ker.toFixed(2)})`, { effectiveWeight: effWeight }));
        } else if (regime === 'HIGH_VOL_SHOCK') {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, `HMM HIGH_VOL_SHOCK regime (ATR ${regimeInfo.atrPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, `HMM RANGING regime (ADX ${regimeInfo.adx.toFixed(1)})`, { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'real_spot_perp_basis': {
        const bp = ctx.basisPct;
        if (typeof bp === 'number' && Number.isFinite(bp)) {
          const exactBlockDir = bp > 0.25 || bp < -0.05 ? 'LONG' : bp < -0.25 ? 'SHORT' : null;
          const vote = bp > 0.25 || bp < -0.05 ? 'SHORT' : bp < -0.25 ? 'LONG' : 'NEUTRAL';
          indicators.push(
            makeResult(
              def,
              vote,
              exactBlockDir ? 0.75 : 0,
              true,
              exactBlockDir ? `Spot-perp basis divergence (${bp.toFixed(3)}%)` : `Spot-perp basis normal (${bp.toFixed(3)}%)`,
              {
                effectiveWeight: effWeight,
                hardGateBlocked: Boolean(exactBlockDir),
                blockDirection: exactBlockDir,
              }
            )
          );
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Real spot-perp basis feed absent (pass-through neutral)', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'check_btc_guard': {
        if (symbol === 'BTCUSDT') {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Base asset is BTCUSDT', { effectiveWeight: effWeight }));
          break;
        }
        if (btcCandles.length < 10) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'BTC reference candles unavailable', { effectiveWeight: effWeight }));
          break;
        }
        const btcLast = btcCandles[btcCandles.length - 1].close;
        const btcRef = btcCandles[Math.max(0, btcCandles.length - 5)].close;
        const btcMovePct = btcRef > 0 ? ((btcLast - btcRef) / btcRef) * 100 : 0;
        const blockLong = gatesCfg.btcCorrelationGuardEnabled && btcMovePct <= -gatesCfg.btcShockReturnPct;
        const blockShort = gatesCfg.btcCorrelationGuardEnabled && btcMovePct >= gatesCfg.btcShockReturnPct;
        const btcVote = btcMovePct > 0.35 ? 'LONG' : btcMovePct < -0.35 ? 'SHORT' : 'NEUTRAL';
        indicators.push(
          makeResult(def, btcVote, clamp(Math.abs(btcMovePct) / 2, 0, 0.9), true, `BTC 4-bar move ${btcMovePct >= 0 ? '+' : ''}${btcMovePct.toFixed(2)}%`, {
            effectiveWeight: effWeight,
            hardGateBlocked: blockLong || blockShort,
            blockDirection: blockLong ? 'LONG' : blockShort ? 'SHORT' : null,
          })
        );
        break;
      }

      case 'check_fvg_breaker': {
        // Strictly check UNMITIGATED FVGs formed in last 20 bars and prefer the most recent active zone
        let bullIdx = -1;
        let bearIdx = -1;
        const start = Math.max(2, n - 20);
        for (let i = n - 1; i >= start; i--) {
          if (bullIdx === -1 && candles[i].low > candles[i - 2].high * 1.0005) {
            let filled = false;
            for (let k = i + 1; k < n; k++) {
              if (candles[k].low <= candles[i - 2].high) { filled = true; break; }
            }
            if (!filled) bullIdx = i;
          }
          if (bearIdx === -1 && candles[i].high < candles[i - 2].low * 0.9995) {
            let filled = false;
            for (let k = i + 1; k < n; k++) {
              if (candles[k].high >= candles[i - 2].low) { filled = true; break; }
            }
            if (!filled) bearIdx = i;
          }
          if (bullIdx !== -1 && bearIdx !== -1) break;
        }
        const activeBullFvg = bullIdx !== -1;
        const activeBearFvg = bearIdx !== -1;
        const trendUp = ema20[n - 1] >= ema50[n - 1];
        const trendDown = ema20[n - 1] <= ema50[n - 1];
        if (activeBullFvg && !activeBearFvg && trendUp && lastClose >= ema20[n - 1]) {
          indicators.push(makeResult(def, 'LONG', 0.82, true, 'Trend-aligned unmitigated bullish FVG support', { effectiveWeight: effWeight }));
        } else if (activeBearFvg && !activeBullFvg && trendDown && lastClose <= ema20[n - 1]) {
          indicators.push(makeResult(def, 'SHORT', 0.82, true, 'Trend-aligned unmitigated bearish FVG resistance', { effectiveWeight: effWeight }));
        } else if (activeBullFvg && activeBearFvg) {
          if (bullIdx > bearIdx && trendUp && lastClose >= ema20[n - 1]) {
            indicators.push(makeResult(def, 'LONG', 0.62, true, 'More recent trend-aligned bullish FVG', { effectiveWeight: effWeight }));
          } else if (bearIdx > bullIdx && trendDown && lastClose <= ema20[n - 1]) {
            indicators.push(makeResult(def, 'SHORT', 0.62, true, 'More recent trend-aligned bearish FVG', { effectiveWeight: effWeight }));
          } else {
            indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Conflicting / counter-trend FVGs — neutral', { effectiveWeight: effWeight }));
          }
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'No trend-aligned unmitigated FVG', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'check_fib_golden_pocket': {
        // Impulse-direction-aware 0.382–0.65 trend-pullback Fib zone with candle confirmation
        const range = swings.hiMax - swings.loMin;
        if (range <= 0) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Zero swing range', { effectiveWeight: effWeight }));
          break;
        }
        const impulseUp = swings.loIdx < swings.hiIdx;
        if (impulseUp) {
          const retrace = (swings.hiMax - lastClose) / range;
          if (retrace >= 0.382 && retrace <= 0.68 && last && last.close >= last.open && lastClose >= ema50[n - 1] * 0.996) {
            indicators.push(makeResult(def, 'LONG', retrace >= 0.5 ? 0.82 : 0.62, true, `Bullish Fib pullback bounce (${(retrace * 100).toFixed(0)}%)`, { effectiveWeight: effWeight }));
          } else {
            indicators.push(makeResult(def, 'NEUTRAL', 0, true, `Outside bull Fib zone (${(retrace * 100).toFixed(0)}%)`, { effectiveWeight: effWeight }));
          }
        } else {
          const retrace = (lastClose - swings.loMin) / range;
          if (retrace >= 0.382 && retrace <= 0.68 && last && last.close <= last.open && lastClose <= ema50[n - 1] * 1.004) {
            indicators.push(makeResult(def, 'SHORT', retrace >= 0.5 ? 0.82 : 0.62, true, `Bearish Fib pullback reject (${(retrace * 100).toFixed(0)}%)`, { effectiveWeight: effWeight }));
          } else {
            indicators.push(makeResult(def, 'NEUTRAL', 0, true, `Outside bear Fib zone (${(retrace * 100).toFixed(0)}%)`, { effectiveWeight: effWeight }));
          }
        }
        break;
      }

      case 'check_wyckoff': {
        if (!last || !prev) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Insufficient bars', { effectiveWeight: effWeight }));
          break;
        }
        const priorSlice = candles.slice(-Math.min(25, n), -2);
        const priorLow = priorSlice.reduce((m, c) => Math.min(m, c.low), Infinity);
        const priorHigh = priorSlice.reduce((m, c) => Math.max(m, c.high), -Infinity);
        const spring = ((last.low < priorLow && last.close > priorLow) || (prev.low < priorLow && last.close > priorLow)) && last.close > last.open;
        const utad = ((last.high > priorHigh && last.close < priorHigh) || (prev.high > priorHigh && last.close < priorHigh)) && last.close < last.open;
        const strongBear = regime === 'TRENDING' && regimeInfo.adx >= 25 && ema20[n - 1] < ema50[n - 1];
        const strongBull = regime === 'TRENDING' && regimeInfo.adx >= 25 && ema20[n - 1] > ema50[n - 1];
        if (spring && !utad && !strongBear) {
          indicators.push(makeResult(def, 'LONG', 0.88, true, 'Wyckoff Spring sweep & reclaim', { effectiveWeight: effWeight }));
        } else if (utad && !spring && !strongBull) {
          indicators.push(makeResult(def, 'SHORT', 0.88, true, 'Wyckoff UTAD sweep & rejection', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'No aligned Spring/UTAD trigger', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'zscore_20': {
        if (!zInfo.ok) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Insufficient bars for Z-Score', { effectiveWeight: effWeight }));
          break;
        }
        const z = zInfo.z;
        const extremeLong = z >= gatesCfg.zscoreExtremeAbs;
        const extremeShort = z <= -gatesCfg.zscoreExtremeAbs;
        // Regime-aware role: in TRENDING markets, moderate Z (+0.9..+2.0) is healthy momentum — do NOT counter-vote trend!
        let v = 'NEUTRAL';
        let str = 0;
        if (regime === 'RANGING') {
          if (z <= -1.0 && !extremeShort) { v = 'LONG'; str = clamp(Math.abs(z) / 2.2, 0.35, 0.85); }
          else if (z >= 1.0 && !extremeLong) { v = 'SHORT'; str = clamp(Math.abs(z) / 2.2, 0.35, 0.85); }
        }
        indicators.push(
          makeResult(def, v, str, true, `Z-Score(20)=${z.toFixed(2)} [${regime}]${extremeLong ? ' [anti-chase LONG]' : extremeShort ? ' [anti-chase SHORT]' : ''}`, {
            effectiveWeight: effWeight,
            hardGateBlocked: extremeLong || extremeShort,
            blockDirection: extremeLong ? 'LONG' : extremeShort ? 'SHORT' : null,
          })
        );
        break;
      }

      case 'ttm_squeeze': {
        // True TTM Squeeze: BB(20,2) vs KC(EMA20, 1.5*Wilder ATR20) with release check
        const atr20Arr = atrSeries(candles, 20);
        const isSqueezedAt = (endIdx) => {
          if (endIdx < 20) return false;
          const bbS = closes.slice(endIdx - 19, endIdx + 1);
          const m = mean(bbS);
          const sd = stdDev(bbS, m);
          const atrVal = atr20Arr[endIdx] || atr14;
          return sd * 4.0 < atrVal * 3.0 && atrVal > 0;
        };
        const sqzNow = isSqueezedAt(n - 1);
        const sqzFired = !sqzNow && (isSqueezedAt(n - 2) || isSqueezedAt(n - 3) || isSqueezedAt(n - 4));
        const momNow = n >= 13 ? lastClose - closes[n - 13] : 0;
        const momPrev = n >= 14 ? closes[n - 2] - closes[n - 14] : momNow;
        const momRising = momNow > momPrev;
        if (sqzNow) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Squeeze coiled (awaiting breakout release)', { effectiveWeight: effWeight }));
        } else if (sqzFired && momNow > 0 && momRising) {
          indicators.push(makeResult(def, 'LONG', 0.9, true, 'TTM Squeeze fired bullish', { effectiveWeight: effWeight }));
        } else if (sqzFired && momNow < 0 && !momRising) {
          indicators.push(makeResult(def, 'SHORT', 0.9, true, 'TTM Squeeze fired bearish', { effectiveWeight: effWeight }));
        } else if (momNow > 0 && momRising && volRatio >= 1.05) {
          indicators.push(makeResult(def, 'LONG', 0.55, true, 'Expanding bullish momentum', { effectiveWeight: effWeight }));
        } else if (momNow < 0 && !momRising && volRatio >= 1.05) {
          indicators.push(makeResult(def, 'SHORT', 0.55, true, 'Expanding bearish momentum', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'No active squeeze expansion', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'mfi_14': {
        if (!mfiInfo.ok) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Insufficient bars for MFI', { effectiveWeight: effWeight }));
          break;
        }
        const mfi = mfiInfo.mfi;
        const mfiRising = mfi >= mfiInfo.prevMfi;
        // Require turn confirmation at extremes — never blindly fade strong momentum breakouts
        if (mfi >= 53 && mfi <= 78 && (mfiRising || mfi >= 60)) {
          indicators.push(makeResult(def, 'LONG', clamp((mfi - 50) / 25, 0.35, 0.85), true, `MFI inflow (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
        } else if (mfi <= 47 && mfi >= 22 && (!mfiRising || mfi <= 40)) {
          indicators.push(makeResult(def, 'SHORT', clamp((50 - mfi) / 25, 0.35, 0.85), true, `MFI outflow (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
        } else if (mfi < 22 && mfiRising && last && last.close > last.open) {
          indicators.push(makeResult(def, 'LONG', 0.65, true, `MFI oversold turn up (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
        } else if (mfi > 78 && !mfiRising && last && last.close < last.open) {
          indicators.push(makeResult(def, 'SHORT', 0.65, true, `MFI overbought turn down (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, `MFI neutral (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'supertrend': {
        if (!stInfo.ok) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Insufficient bars for Supertrend', { effectiveWeight: effWeight }));
          break;
        }
        indicators.push(
          makeResult(def, stInfo.dir, stInfo.flip ? 0.95 : 0.78, true, `Supertrend ${stInfo.dir}${stInfo.flip ? ' (FRESH FLIP)' : ''}`, {
            effectiveWeight: effWeight,
          })
        );
        break;
      }

      case 'adx_filter': {
        if (!adxInfo.ok) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Insufficient bars for ADX', { effectiveWeight: effWeight }));
          break;
        }
        if (adxInfo.adx >= 18) {
          const v = adxInfo.plusDi > adxInfo.minusDi ? 'LONG' : adxInfo.minusDi > adxInfo.plusDi ? 'SHORT' : 'NEUTRAL';
          const str = clamp((adxInfo.adx - 15) / 25, 0.3, 0.95);
          indicators.push(
            makeResult(def, v, str, true, `ADX=${adxInfo.adx.toFixed(1)} (+DI ${adxInfo.plusDi.toFixed(1)} / -DI ${adxInfo.minusDi.toFixed(1)})`, {
              effectiveWeight: effWeight,
            })
          );
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, `Weak trend ADX=${adxInfo.adx.toFixed(1)}`, { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'smc_structure': {
        // Use latest CONFIRMED swing high/low for BOS (not stale second-to-last swing)
        const lastHigh = swings.highs.length ? swings.highs[swings.highs.length - 1].price : swings.hiMax;
        const lastLow = swings.lows.length ? swings.lows[swings.lows.length - 1].price : swings.loMin;
        const prevHigh = swings.highs.length >= 2 ? swings.highs[swings.highs.length - 2].price : lastHigh;
        const prevLow = swings.lows.length >= 2 ? swings.lows[swings.lows.length - 2].price : lastLow;
        const bosBull = lastClose > lastHigh && last && last.close > last.open && lastClose > ema20[n - 1];
        const bosBear = lastClose < lastLow && last && last.close < last.open && lastClose < ema20[n - 1];
        const hhhl = lastHigh > prevHigh && lastLow >= prevLow * 0.998 && lastClose >= ema20[n - 1];
        const lllh = lastLow < prevLow && lastHigh <= prevHigh * 1.002 && lastClose <= ema20[n - 1];
        if (bosBull || hhhl) {
          indicators.push(makeResult(def, 'LONG', bosBull ? 0.92 : 0.65, true, bosBull ? 'Bullish BOS close' : 'Bullish HH/HL structure', { effectiveWeight: effWeight }));
        } else if (bosBear || lllh) {
          indicators.push(makeResult(def, 'SHORT', bosBear ? 0.92 : 0.65, true, bosBear ? 'Bearish BOS close' : 'Bearish LL/LH structure', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Ranging market structure', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'ai_gaf_matrix': {
        // Gramian-inspired directional symmetry — rewards steady trend continuation, NOT parabolic 10/12 climax chasing
        const retSlice = [];
        for (let i = Math.max(1, n - 12); i < n; i++) {
          retSlice.push(closes[i - 1] > 0 ? (closes[i] - closes[i - 1]) / closes[i - 1] : 0);
        }
        const avgR = mean(retSlice);
        const posCount = retSlice.filter((r) => r > 0).length;
        const negCount = retSlice.filter((r) => r < 0).length;
        const notClimaxUp = posCount <= 9 && avgR <= 0.008;
        const notClimaxDn = negCount <= 9 && avgR >= -0.008;
        if (avgR > 0.0005 && posCount >= 6 && notClimaxUp && lastClose >= ema20[n - 1]) {
          indicators.push(makeResult(def, 'LONG', clamp(posCount / 11, 0.4, 0.82), true, `Steady bullish symmetry (${posCount}/12 up)`, { effectiveWeight: effWeight }));
        } else if (avgR < -0.0005 && negCount >= 6 && notClimaxDn && lastClose <= ema20[n - 1]) {
          indicators.push(makeResult(def, 'SHORT', clamp(negCount / 11, 0.4, 0.82), true, `Steady bearish symmetry (${negCount}/12 down)`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, posCount > 9 || negCount > 9 ? 'Climax streak — avoid chasing' : 'Mixed candle pattern matrix', { effectiveWeight: effWeight }));
        }
        break;
      }

      default:
        indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Unmapped indicator', { effectiveWeight: 0 }));
    }
  }

  // Higher-timeframe (HTF) confirmation component
  let htfBias = 'NEUTRAL';
  if (htfCandles.length >= 30) {
    const hc = htfCandles.map((c) => c.close);
    const he20 = emaSeries(hc, 20);
    const he50 = emaSeries(hc, 50);
    const hLast = hc[hc.length - 1];
    if (hLast > he20[hc.length - 1] && he20[hc.length - 1] >= he50[hc.length - 1] * 0.998) htfBias = 'LONG';
    else if (hLast < he20[hc.length - 1] && he20[hc.length - 1] <= he50[hc.length - 1] * 1.002) htfBias = 'SHORT';
  }

  // Correlation-deduplicated cluster aggregation
  // Sparse event indicators must not dilute clean trend breakouts when neutral
  const EVENT_INDICATOR_IDS = new Set([
    'check_wyckoff',
    'check_fib_golden_pocket',
    'check_fvg_breaker',
    'ai_liq_cascade',
    'ai_gex_max_pain',
  ]);
  const clusterCaps = TOP_20_CONFIG.clusterCaps;
  const clusterLongRaw = {};
  const clusterShortRaw = {};
  const clusterMaxPossible = {};

  for (const ind of indicators) {
    if (!ind.dataQualityOk || ind.effectiveWeight <= 0) continue;
    // Safety gates block unsafe setups when triggered; when clean & neutral they must not dilute evidence score
    if (ind.role === 'GATE' && ind.vote === 'NEUTRAL') continue;
    // Rare event triggers only contribute when firing; neutral absence does not penalize trend breakouts
    if (EVENT_INDICATOR_IDS.has(ind.id) && ind.vote === 'NEUTRAL') continue;
    const cl = ind.cluster;
    clusterMaxPossible[cl] = (clusterMaxPossible[cl] || 0) + ind.effectiveWeight;
    if (ind.vote === 'LONG') clusterLongRaw[cl] = (clusterLongRaw[cl] || 0) + ind.effectiveWeight * ind.strength;
    if (ind.vote === 'SHORT') clusterShortRaw[cl] = (clusterShortRaw[cl] || 0) + ind.effectiveWeight * ind.strength;
  }

  let longWeightedSum = 0;
  let shortWeightedSum = 0;
  let totalCapWeight = 0;
  const componentScores = {};

  for (const [cl, cap] of Object.entries(clusterCaps)) {
    const avail = clusterMaxPossible[cl] || 0;
    if (avail <= 0) {
      componentScores[cl] = { long: 0, short: 0, cap, availableWeight: 0 };
      continue;
    }
    const longRatio = clamp((clusterLongRaw[cl] || 0) / avail, 0, 1);
    const shortRatio = clamp((clusterShortRaw[cl] || 0) / avail, 0, 1);
    const longPts = longRatio * cap;
    const shortPts = shortRatio * cap;
    longWeightedSum += longPts;
    shortWeightedSum += shortPts;
    totalCapWeight += cap;
    componentScores[cl] = {
      long: Number(longPts.toFixed(2)),
      short: Number(shortPts.toFixed(2)),
      cap,
      availableWeight: Number(avail.toFixed(2)),
    };
  }

  // Normalize to 0–100 + modest HTF, Volume, and Pullback-to-EMA20 continuation bonuses
  let longScore = totalCapWeight > 0 ? (longWeightedSum / totalCapWeight) * 100 : 0;
  let shortScore = totalCapWeight > 0 ? (shortWeightedSum / totalCapWeight) * 100 : 0;

  if (htfBias === 'LONG') longScore = clamp(longScore + 8, 0, 100);
  if (htfBias === 'SHORT') shortScore = clamp(shortScore + 8, 0, 100);
  if (volRatio >= 1.15 && last) {
    if (last.close > last.open) longScore = clamp(longScore + 4, 0, 100);
    else if (last.close < last.open) shortScore = clamp(shortScore + 4, 0, 100);
  }

  const ema20Now = ema20[n - 1] || lastClose;
  const ema50Now = ema50[n - 1] || lastClose;
  const ema20StretchPct = ema20Now > 0 ? (Math.abs(lastClose - ema20Now) / ema20Now) * 100 : 0;
  const cleanPullbackZone = ema20StretchPct >= 0.15 && ema20StretchPct <= 0.85 && volRatio >= 1.0 && last;
  if (cleanPullbackZone) {
    if (ema20Now > ema50Now && lastClose >= ema20Now && last.close > last.open && (htfBias === 'LONG' || htfBias === 'NEUTRAL')) {
      longScore = clamp(longScore + 5, 0, 100);
    } else if (ema20Now < ema50Now && lastClose <= ema20Now && last.close < last.open && (htfBias === 'SHORT' || htfBias === 'NEUTRAL')) {
      shortScore = clamp(shortScore + 5, 0, 100);
    }
  }

  const dataQualityCount = indicators.filter((i) => i.dataQualityOk).length;
  const hardBlocksLong = indicators
    .filter((i) => i.isHardSafetyGate && i.hardGateBlocked && i.blockDirection === 'LONG')
    .map((i) => `${i.id}: ${i.reason}`);
  const hardBlocksShort = indicators
    .filter((i) => i.isHardSafetyGate && i.hardGateBlocked && i.blockDirection === 'SHORT')
    .map((i) => `${i.id}: ${i.reason}`);

  const direction = longScore >= shortScore ? 'LONG' : 'SHORT';
  const activeScore = direction === 'LONG' ? longScore : shortScore;
  const opposingScore = direction === 'LONG' ? shortScore : longScore;
  const activeDirectionalCount = indicators.filter(
    (i) => i.dataQualityOk && i.effectiveWeight > 0 && i.vote === direction
  ).length;
  const activeHardBlocks = direction === 'LONG' ? hardBlocksLong : hardBlocksShort;
  const regimeMinScores = TOP_20_CONFIG.scoring.minConfluenceByRegime || {};
  const explicitMinScore =
    Number.isFinite(Number(input?.policyConfig?.minConfluenceScore))
      ? Number(input.policyConfig.minConfluenceScore)
      : undefined;
  const minScore =
    explicitMinScore ??
    regimeMinScores[regime] ??
    runtimeCfg.minConfluenceScore ??
    TOP_20_CONFIG.scoring.minConfluenceScore;
  const minLead = TOP_20_CONFIG.scoring.requireDirectionalLeadPct;
  const dataQualityOk = dataQualityCount >= TOP_20_CONFIG.scoring.minDataQualityIndicators;

  const rsi14Now = calcRsi14(closes);

  const minDirCount = TOP_20_CONFIG.entryTiming?.minActiveDirectionalCount ?? 4;
  const rejectionReasons = [];
  if (!dataQualityOk) rejectionReasons.push(`data_quality(${dataQualityCount}/${TOP_20_CONFIG.scoring.minDataQualityIndicators})`);
  if (activeHardBlocks.length > 0) rejectionReasons.push(...activeHardBlocks);
  if (activeDirectionalCount < minDirCount) rejectionReasons.push(`weak_directional_evidence(${activeDirectionalCount}/${minDirCount})`);
  if (activeScore < minScore) rejectionReasons.push(`score_below_min(${activeScore.toFixed(1)}<${minScore})`);
  if (activeScore - opposingScore < minLead) rejectionReasons.push(`weak_directional_lead(${(activeScore - opposingScore).toFixed(1)}<${minLead})`);

  // Verified entry-timing quality guards (can be disabled explicitly for baseline ablations)
  const timingCfg = TOP_20_CONFIG.entryTiming;
  if (timingCfg && input?.policyConfig?.disableEntryTiming !== true && last) {
    const isLong = direction === 'LONG';
    if (timingCfg.blockRangingChop && regime === 'RANGING') {
      rejectionReasons.push(`ranging_chop_blocked(ADX=${regimeInfo.adx.toFixed(1)})`);
    }
    if (timingCfg.requireSupertrendAlign) {
      const stInd = indicators.find((i) => i.id === 'supertrend');
      if (stInd && stInd.dataQualityOk && stInd.vote !== direction) {
        rejectionReasons.push(`supertrend_mismatch(${stInd.vote})`);
      }
    }
    if (timingCfg.blockMfiOpposing) {
      const mfiInd = indicators.find((i) => i.id === 'mfi_14');
      if (mfiInd && mfiInd.dataQualityOk && mfiInd.vote !== 'NEUTRAL' && mfiInd.vote !== direction) {
        rejectionReasons.push(`mfi_opposing(${mfiInd.vote})`);
      }
    }
    if (timingCfg.requireHtfAlign && htfBias !== 'NEUTRAL' && htfBias !== direction) {
      rejectionReasons.push(`htf_counter_trend(${htfBias})`);
    }
    if (timingCfg.requireEmaTrendAlign) {
      if (isLong && ema20Now < ema50Now) rejectionReasons.push('ema_trend_bearish');
      if (!isLong && ema20Now > ema50Now) rejectionReasons.push('ema_trend_bullish');
    }
    if (timingCfg.requireCandleCloseConfirm) {
      if (isLong && last.close <= last.open) rejectionReasons.push('candle_not_bullish_confirm');
      if (!isLong && last.close >= last.open) rejectionReasons.push('candle_not_bearish_confirm');
    }
    // ATR-normalized EMA20 stretch limit (avoids blocking normal volatile crypto breakouts)
    const maxStretchDynamic = timingCfg.maxEma20StretchPct
      ? Math.min(
          timingCfg.maxEma20StretchCapPct ?? 3.0,
          Math.max(timingCfg.maxEma20StretchPct, regimeInfo.atrPct * (timingCfg.maxEma20StretchAtrMult ?? 1.8))
        )
      : 0;
    if (maxStretchDynamic > 0 && ema20StretchPct > maxStretchDynamic) {
      rejectionReasons.push(`ema20_extended(${ema20StretchPct.toFixed(2)}%>${maxStretchDynamic.toFixed(2)}%)`);
    }
    if (timingCfg.minAdxForTrendEntry && regimeInfo.adx < timingCfg.minAdxForTrendEntry) {
      rejectionReasons.push(`weak_trend_adx(${regimeInfo.adx.toFixed(1)}<${timingCfg.minAdxForTrendEntry})`);
    }
    const tfNorm = String(input?.timeframe || '15m').toLowerCase();
    if (tfNorm === '1h') {
      if (htfBias !== direction) {
        rejectionReasons.push(`1h_requires_4h_htf_align(${htfBias})`);
      }
      if (regimeInfo.adx < 28) {
        rejectionReasons.push(`1h_weak_adx(${regimeInfo.adx.toFixed(1)}<28)`);
      }
    }
    if (isLong && timingCfg.maxLongRsi && rsi14Now > timingCfg.maxLongRsi) {
      rejectionReasons.push(`rsi_chasing_long(${rsi14Now.toFixed(1)}>${timingCfg.maxLongRsi})`);
    }
    if (!isLong && timingCfg.minShortRsi && rsi14Now < timingCfg.minShortRsi) {
      rejectionReasons.push(`rsi_chasing_short(${rsi14Now.toFixed(1)}<${timingCfg.minShortRsi})`);
    }
  }

  const qualified = rejectionReasons.length === 0;

  return {
    configVersion: TOP_20_CONFIG.version,
    symbol,
    regime,
    regimeInfo,
    htfBias,
    rsi14: Number(rsi14Now.toFixed(1)),
    ema20StretchPct: Number(ema20StretchPct.toFixed(2)),
    volumeRatio: Number(volRatio.toFixed(2)),
    entryPrice: lastClose,
    atr14,
    swings: { hiMax: swings.hiMax, loMin: swings.loMin },
    longScore: Number(longScore.toFixed(2)),
    shortScore: Number(shortScore.toFixed(2)),
    direction,
    score: Number(activeScore.toFixed(2)),
    dataQualityCount,
    dataQualityOk,
    componentScores,
    indicators,
    hardBlocksLong,
    hardBlocksShort,
    qualified,
    rejectionReasons,
  };
}

function roundPrice(price, tickSize) {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const ts = Number(tickSize);
  if (Number.isFinite(ts) && ts > 0 && ts < price) {
    const snapped = Math.round(price / ts) * ts;
    const dec = ts >= 1 ? 0 : Math.min(10, Math.max(0, Math.ceil(-Math.log10(ts) - 1e-9)));
    return Number(snapped.toFixed(dec));
  }
  if (price >= 1000) return Number(price.toFixed(2));
  if (price >= 10) return Number(price.toFixed(3));
  if (price >= 1) return Number(price.toFixed(4));
  if (price >= 0.05) return Number(price.toFixed(5));
  return Number(price.toFixed(6));
}

/**
 * Balanced, volatility-aware SL/TP & Risk Engine (strictly mirrored for LONG & SHORT).
 * Preserves existing leverage bounds (3x–15x) and exact +10% ROI TP1 formula while
 * enforcing min/max SL bounds, optional exchange tickSize precision, non-zero geometry,
 * and minimum planned Risk/Reward.
 *
 * @param {{
 *   direction: 'LONG' | 'SHORT' | string,
 *   entryPrice: number,
 *   atr14: number,
 *   swingHigh?: number,
 *   swingLow?: number,
 *   tickSize?: number,
 *   riskPolicy?: any,
 *   minPlannedRrOverride?: number,
 * }} params
 */
export function computeBalancedRiskPlan({
  direction,
  entryPrice,
  atr14,
  swingHigh,
  swingLow,
  tickSize,
  riskPolicy = TOP_20_CONFIG.riskPolicy,
  minPlannedRrOverride,
}) {
  const dir = direction === 'SHORT' ? 'SHORT' : 'LONG';
  const isLong = dir === 'LONG';
  const entry = Number(entryPrice);
  const atr = Number(atr14);

  if (!Number.isFinite(entry) || entry <= 0) {
    return { valid: false, reason: 'invalid_entry_price' };
  }

  const atrDist = Number.isFinite(atr) && atr > 0 ? atr * riskPolicy.atrSlMultiplier : entry * 0.012;
  const buf = Number.isFinite(atr) && atr > 0 ? atr * riskPolicy.swingBufferAtrMultiplier : entry * 0.002;

  let structDist = atrDist;
  if (isLong && Number.isFinite(swingLow) && swingLow > 0 && swingLow < entry) {
    structDist = entry - (swingLow - buf);
  } else if (!isLong && Number.isFinite(swingHigh) && swingHigh > entry) {
    structDist = (swingHigh + buf) - entry;
  }

  // Blend ATR & structure safely: never tighter than minSlDistancePct, reject if > maxSlDistancePct
  const chosenDist = Math.max(atrDist * 0.85, Math.min(structDist, atrDist * 1.45));
  const rawSlPct = (chosenDist / entry) * 100;

  if (rawSlPct > riskPolicy.maxSlDistancePct) {
    return {
      valid: false,
      reason: `sl_too_wide(${rawSlPct.toFixed(2)}%>${riskPolicy.maxSlDistancePct}%)`,
      slDistancePct: Number(rawSlPct.toFixed(2)),
    };
  }

  const slDistancePct = Math.max(riskPolicy.minSlDistancePct, rawSlPct);
  const slDistPrice = entry * (slDistancePct / 100);
  const roundedEntry = roundPrice(entry, tickSize);
  const stopLoss = roundPrice(isLong ? Math.max(0.00001, entry - slDistPrice) : entry + slDistPrice, tickSize);

  const leverage = clamp(
    Math.round(riskPolicy.targetRiskRoiPct / slDistancePct),
    riskPolicy.minLeverage,
    riskPolicy.maxLeverage
  );
  const slRoiPct = slDistancePct * leverage;

  // Fee-adjusted NET +10% / +20% / +30% ROI targets (round-trip fee = 2 * feePctPerSide, default 0.10%)
  const roundTripFeePct = Number.isFinite(Number(riskPolicy.feePctPerSide))
    ? Number(riskPolicy.feePctPerSide) * 2
    : 0.10;
  const tp1NetMovePct = riskPolicy.tp1RoiPct / leverage;
  const tp1MovePct = tp1NetMovePct + roundTripFeePct;
  const tp2MovePct = tp1NetMovePct * riskPolicy.tp2MultipleOfTp1 + roundTripFeePct;
  const tp3MovePct = tp1NetMovePct * riskPolicy.tp3MultipleOfTp1 + roundTripFeePct;

  const tp1 = roundPrice(isLong ? entry * (1 + tp1MovePct / 100) : Math.max(0.00001, entry * (1 - tp1MovePct / 100)), tickSize);
  const tp2 = roundPrice(isLong ? entry * (1 + tp2MovePct / 100) : Math.max(0.00001, entry * (1 - tp2MovePct / 100)), tickSize);
  const tp3 = roundPrice(isLong ? entry * (1 + tp3MovePct / 100) : Math.max(0.00001, entry * (1 - tp3MovePct / 100)), tickSize);

  // Strict post-rounding geometry guard: never emit zero-distance or inverted SL/TP levels
  const validGeometry = isLong
    ? roundedEntry > 0 && stopLoss > 0 && stopLoss < roundedEntry && tp1 > roundedEntry && tp2 > tp1 && tp3 > tp2
    : roundedEntry > 0 && stopLoss > roundedEntry && tp1 > 0 && tp1 < roundedEntry && tp2 > 0 && tp2 < tp1 && tp3 > 0 && tp3 < tp2;
  if (!validGeometry) {
    return {
      valid: false,
      reason: 'invalid_sl_tp_geometry',
      entryPrice: roundedEntry,
      stopLoss,
      tp1,
      tp2,
      tp3,
    };
  }

  const tp1RoiPct = Number(((tp1MovePct - roundTripFeePct) * leverage).toFixed(1));
  const tp2RoiPct = Number(((tp2MovePct - roundTripFeePct) * leverage).toFixed(1));
  const tp3RoiPct = Number(((tp3MovePct - roundTripFeePct) * leverage).toFixed(1));

  const tp1Rr = tp1RoiPct / Math.max(0.01, slRoiPct);
  const plannedRr = tp2RoiPct / Math.max(0.01, slRoiPct); // planned target R:R at TP2
  const minPlannedRr = Number.isFinite(Number(minPlannedRrOverride))
    ? Number(minPlannedRrOverride)
    : riskPolicy.minPlannedRr;

  if (tp1Rr < riskPolicy.minTp1Rr) {
    return {
      valid: false,
      reason: `tp1_rr_below_min(${tp1Rr.toFixed(2)}<${riskPolicy.minTp1Rr})`,
      tp1Rr: Number(tp1Rr.toFixed(2)),
      plannedRr: Number(plannedRr.toFixed(2)),
    };
  }
  if (plannedRr < minPlannedRr) {
    return {
      valid: false,
      reason: `planned_rr_below_min(${plannedRr.toFixed(2)}<${minPlannedRr})`,
      tp1Rr: Number(tp1Rr.toFixed(2)),
      plannedRr: Number(plannedRr.toFixed(2)),
    };
  }

  const tp1DistPrice = Math.abs(tp1 - roundedEntry);
  let roomToSwingRatio = 1;
  if (isLong && Number.isFinite(swingHigh) && swingHigh > roundedEntry && tp1DistPrice > 0) {
    roomToSwingRatio = (swingHigh - roundedEntry) / tp1DistPrice;
  } else if (!isLong && Number.isFinite(swingLow) && swingLow > 0 && swingLow < roundedEntry && tp1DistPrice > 0) {
    roomToSwingRatio = (roundedEntry - swingLow) / tp1DistPrice;
  }

  return {
    valid: true,
    direction: dir,
    entryPrice: roundedEntry,
    stopLoss,
    tp1,
    tp2,
    tp3,
    leverage,
    slDistancePct: Number(slDistancePct.toFixed(2)),
    slRoiPct: Number(slRoiPct.toFixed(1)),
    tp1RoiPct,
    tp2RoiPct,
    tp3RoiPct,
    tp1Rr: Number(tp1Rr.toFixed(2)),
    plannedRr: Number(plannedRr.toFixed(2)),
    roomToSwingRatio: Number(clamp(roomToSwingRatio, 0, 5).toFixed(2)),
    riskRewardRatio: `1:${plannedRr.toFixed(2)}`,
    timeStopBars: riskPolicy.timeStopBars,
  };
}
