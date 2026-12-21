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
  const k = 2 / (period + 1);
  const out = new Array(n);
  out[0] = values[0];
  for (let i = 1; i < n; i++) out[i] = values[i] * k + out[i - 1] * (1 - k);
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
  let cur = tr[0];
  out[0] = cur;
  const alpha = 1 / period;
  for (let i = 1; i < n; i++) {
    cur = cur * (1 - alpha) + tr[i] * alpha;
    out[i] = cur;
  }
  return out;
}

function adxAndDi(candles, period = 14) {
  const n = candles.length;
  if (n < period + 5) return { adx: 0, plusDi: 0, minusDi: 0, ok: false };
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
  if (!dxList.length) return { adx: 0, plusDi: 0, minusDi: 0, ok: false };
  let adx = dxList[0].dx;
  for (let i = 1; i < dxList.length; i++) {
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

  for (let i = 0; i < n; i++) {
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + multiplier * atrs[i];
    const basicLower = hl2 - multiplier * atrs[i];
    if (i === 0) {
      upperBand = basicUpper;
      lowerBand = basicLower;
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
  if (n < period + 2) return { mfi: 50, ok: false };
  let pos = 0;
  let neg = 0;
  for (let i = n - period; i < n; i++) {
    const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
    const mf = tp * Math.max(0, candles[i].volume);
    if (tp > prevTp) pos += mf;
    else if (tp < prevTp) neg += mf;
  }
  if (neg === 0) return { mfi: pos > 0 ? 100 : 50, ok: true };
  return { mfi: 100 - 100 / (1 + pos / neg), ok: true };
}

function calcKer(closes, period = 14) {
  const n = closes.length;
  if (n < period + 1) return 0;
  const change = Math.abs(closes[n - 1] - closes[n - 1 - period]);
  let vol = 0;
  for (let i = n - period; i < n; i++) vol += Math.abs(closes[i] - closes[i - 1]);
  return vol > 0 ? change / vol : 0;
}

function calcRsi14(closes) {
  const n = closes.length;
  if (n < 16) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = n - 14; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  if (losses === 0) return gains > 0 ? 100 : 50;
  return 100 - 100 / (1 + gains / losses);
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
  const hiMax = slice.reduce((m, c) => Math.max(m, c.high), -Infinity);
  const loMin = slice.reduce((m, c) => Math.min(m, c.low), Infinity);
  return { highs, lows, hiMax, loMin, len: slice.length };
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

    if (n < def.minBars && def.id !== 'check_spot_perp_basis' && def.id !== 'check_btc_guard') {
      indicators.push(
        makeResult(def, 'NEUTRAL', 0, false, `Insufficient bars (${n}/${def.minBars})`, {
          effectiveWeight: effWeight,
        })
      );
      continue;
    }

    switch (def.id) {
      case 'ai_gemini': {
        const gv = ctx.geminiVote;
        if (gv === 'LONG' || gv === 'SHORT') {
          indicators.push(makeResult(def, gv, 0.8, true, `External AI verdict: ${gv}`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(
            makeResult(def, 'NEUTRAL', 0, false, 'Live Gemini cross-check absent (neutral advisory)', {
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
        // Proximity to major recent liquidity pools + volume expansion
        const distHigh = swings.hiMax > 0 ? (swings.hiMax - lastClose) / lastClose : 1;
        const distLow = swings.loMin > 0 ? (lastClose - swings.loMin) / lastClose : 1;
        if (distLow < 0.012 && last && last.close > last.open && volRatio >= 1.05) {
          indicators.push(makeResult(def, 'LONG', clamp(0.45 + (volRatio - 1) * 0.35, 0.45, 0.95), true, 'Sell-side liquidity reclaim', { effectiveWeight: effWeight }));
        } else if (distHigh < 0.012 && last && last.close < last.open && volRatio >= 1.05) {
          indicators.push(makeResult(def, 'SHORT', clamp(0.45 + (volRatio - 1) * 0.35, 0.45, 0.95), true, 'Buy-side liquidity rejection', { effectiveWeight: effWeight }));
        } else if (distHigh > distLow * 1.6 && last && last.close > ema20[n - 1]) {
          indicators.push(makeResult(def, 'LONG', 0.45, true, 'Open upside liquidity magnet', { effectiveWeight: effWeight }));
        } else if (distLow > distHigh * 1.6 && last && last.close < ema20[n - 1]) {
          indicators.push(makeResult(def, 'SHORT', 0.45, true, 'Open downside liquidity magnet', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Balanced liquidity distance', { effectiveWeight: effWeight }));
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
        // Value-area POC proxy using typical-price volume-weighted mean over last 40 bars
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
        if (distPct < -0.5 && last && last.close > last.open) {
          indicators.push(makeResult(def, 'LONG', clamp(Math.abs(distPct) / 3, 0.35, 0.85), true, `Discount to value area (${distPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else if (distPct > 0.5 && last && last.close < last.open) {
          indicators.push(makeResult(def, 'SHORT', clamp(Math.abs(distPct) / 3, 0.35, 0.85), true, `Premium to value area (+${distPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, `Near value area (${distPct.toFixed(2)}%)`, { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'ai_finbert_guard': {
        const fr = ctx.fundingRatePct;
        if (typeof fr === 'number' && Number.isFinite(fr)) {
          if (fr >= 0.06) {
            indicators.push(makeResult(def, 'SHORT', 0.75, true, `Crowded long funding (+${fr.toFixed(3)}%)`, { effectiveWeight: effWeight }));
          } else if (fr <= -0.06) {
            indicators.push(makeResult(def, 'LONG', 0.75, true, `Crowded short funding (${fr.toFixed(3)}%)`, { effectiveWeight: effWeight }));
          } else {
            indicators.push(makeResult(def, 'NEUTRAL', 0, true, `Neutral funding (${fr.toFixed(3)}%)`, { effectiveWeight: effWeight }));
          }
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Funding/news feed unavailable (neutral)', { effectiveWeight: effWeight }));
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

      case 'check_spot_perp_basis': {
        const bp = ctx.basisPct;
        if (typeof bp === 'number' && Number.isFinite(bp)) {
          const blockDir = bp > gatesCfg.basisDivergenceMaxPct ? 'LONG' : bp < -gatesCfg.basisDivergenceMaxPct ? 'SHORT' : null;
          indicators.push(
            makeResult(
              def,
              blockDir === 'LONG' ? 'SHORT' : blockDir === 'SHORT' ? 'LONG' : 'NEUTRAL',
              blockDir ? 0.7 : 0,
              true,
              blockDir ? `Extreme basis divergence (${bp.toFixed(3)}%)` : `Basis normal (${bp.toFixed(3)}%)`,
              {
                effectiveWeight: effWeight,
                hardGateBlocked: Boolean(blockDir),
                blockDirection: blockDir,
              }
            )
          );
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Spot-perp basis feed absent (pass-through neutral)', { effectiveWeight: effWeight }));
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
        let bullFvg = false;
        let bearFvg = false;
        for (let i = Math.max(2, n - 12); i < n; i++) {
          if (candles[i].low > candles[i - 2].high) bullFvg = true;
          if (candles[i].high < candles[i - 2].low) bearFvg = true;
        }
        if (bullFvg && !bearFvg && lastClose >= ema20[n - 1] * 0.996) {
          indicators.push(makeResult(def, 'LONG', 0.8, true, 'Recent bullish FVG support', { effectiveWeight: effWeight }));
        } else if (bearFvg && !bullFvg && lastClose <= ema20[n - 1] * 1.004) {
          indicators.push(makeResult(def, 'SHORT', 0.8, true, 'Recent bearish FVG resistance', { effectiveWeight: effWeight }));
        } else if (bullFvg && bearFvg) {
          const v = lastClose > ema20[n - 1] ? 'LONG' : 'SHORT';
          indicators.push(makeResult(def, v, 0.4, true, 'Competing FVGs — bias by EMA20', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'No active FVG in last 12 bars', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'check_fib_golden_pocket': {
        const range = swings.hiMax - swings.loMin;
        if (range <= 0) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Zero swing range', { effectiveWeight: effWeight }));
          break;
        }
        const pos = (lastClose - swings.loMin) / range; // 0 = low, 1 = high
        if (pos >= 0.30 && pos <= 0.45 && last && last.close >= last.open) {
          indicators.push(makeResult(def, 'LONG', 0.78, true, `Bullish Fib golden pocket (retrace ${(1 - pos).toFixed(2)})`, { effectiveWeight: effWeight }));
        } else if (pos >= 0.55 && pos <= 0.70 && last && last.close <= last.open) {
          indicators.push(makeResult(def, 'SHORT', 0.78, true, `Bearish Fib golden pocket (retrace ${pos.toFixed(2)})`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, `Outside golden pocket (${(pos * 100).toFixed(0)}% of range)`, { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'check_wyckoff': {
        if (!last || !prev) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Insufficient bars', { effectiveWeight: effWeight }));
          break;
        }
        const priorSlice = candles.slice(-Math.min(35, n), -2);
        const priorLow = priorSlice.reduce((m, c) => Math.min(m, c.low), Infinity);
        const priorHigh = priorSlice.reduce((m, c) => Math.max(m, c.high), -Infinity);
        const spring = (last.low < priorLow && last.close > priorLow) || (prev.low < priorLow && last.close > priorLow);
        const utad = (last.high > priorHigh && last.close < priorHigh) || (prev.high > priorHigh && last.close < priorHigh);
        if (spring && !utad) {
          indicators.push(makeResult(def, 'LONG', 0.88, true, 'Wyckoff Spring sweep & reclaim', { effectiveWeight: effWeight }));
        } else if (utad && !spring) {
          indicators.push(makeResult(def, 'SHORT', 0.88, true, 'Wyckoff UTAD sweep & rejection', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'No Spring/UTAD trigger', { effectiveWeight: effWeight }));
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
        let v = 'NEUTRAL';
        let str = 0;
        if (z <= -0.9 && !extremeShort) { v = 'LONG'; str = clamp(Math.abs(z) / 2.2, 0.35, 0.85); }
        else if (z >= 0.9 && !extremeLong) { v = 'SHORT'; str = clamp(Math.abs(z) / 2.2, 0.35, 0.85); }
        indicators.push(
          makeResult(def, v, str, true, `Z-Score(20)=${z.toFixed(2)}${extremeLong ? ' [anti-chase LONG]' : extremeShort ? ' [anti-chase SHORT]' : ''}`, {
            effectiveWeight: effWeight,
            hardGateBlocked: extremeLong || extremeShort,
            blockDirection: extremeLong ? 'LONG' : extremeShort ? 'SHORT' : null,
          })
        );
        break;
      }

      case 'ttm_squeeze': {
        const bbSlice = closes.slice(-20);
        const bbMean = mean(bbSlice);
        const bbSd = stdDev(bbSlice, bbMean);
        const bbWidth = bbSd * 4;
        const kcWidth = atr14 * 3.0;
        const squeezing = bbWidth <= kcWidth && kcWidth > 0;
        const mom = n >= 13 ? lastClose - closes[n - 13] : 0;
        if (mom > 0 && (squeezing || volRatio >= 1.1)) {
          indicators.push(makeResult(def, 'LONG', squeezing ? 0.85 : 0.55, true, squeezing ? 'Squeeze fired/coiled bullish' : 'Bullish momentum', { effectiveWeight: effWeight }));
        } else if (mom < 0 && (squeezing || volRatio >= 1.1)) {
          indicators.push(makeResult(def, 'SHORT', squeezing ? 0.85 : 0.55, true, squeezing ? 'Squeeze fired/coiled bearish' : 'Bearish momentum', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'No active squeeze momentum', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'mfi_14': {
        if (!mfiInfo.ok) {
          indicators.push(makeResult(def, 'NEUTRAL', 0, false, 'Insufficient bars for MFI', { effectiveWeight: effWeight }));
          break;
        }
        const mfi = mfiInfo.mfi;
        if (mfi >= 53 && mfi <= 78) {
          indicators.push(makeResult(def, 'LONG', clamp((mfi - 50) / 25, 0.35, 0.85), true, `MFI inflow (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
        } else if (mfi <= 47 && mfi >= 22) {
          indicators.push(makeResult(def, 'SHORT', clamp((50 - mfi) / 25, 0.35, 0.85), true, `MFI outflow (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
        } else if (mfi < 22) {
          indicators.push(makeResult(def, 'LONG', 0.7, true, `MFI oversold rebound (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
        } else if (mfi > 78) {
          indicators.push(makeResult(def, 'SHORT', 0.7, true, `MFI overbought pullback (${mfi.toFixed(1)})`, { effectiveWeight: effWeight }));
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
          makeResult(def, stInfo.dir, stInfo.flip ? 0.95 : 0.75, true, `Supertrend ${stInfo.dir}${stInfo.flip ? ' (FRESH FLIP)' : ''}`, {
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
        const lastHigh = swings.highs.length ? swings.highs[swings.highs.length - 1].price : swings.hiMax;
        const lastLow = swings.lows.length ? swings.lows[swings.lows.length - 1].price : swings.loMin;
        const prevHigh = swings.highs.length >= 2 ? swings.highs[swings.highs.length - 2].price : lastHigh;
        const prevLow = swings.lows.length >= 2 ? swings.lows[swings.lows.length - 2].price : lastLow;
        const bosBull = lastClose > prevHigh && lastClose > ema20[n - 1];
        const bosBear = lastClose < prevLow && lastClose < ema20[n - 1];
        const hhhl = lastHigh > prevHigh && lastLow >= prevLow * 0.998;
        const lllh = lastLow < prevLow && lastHigh <= prevHigh * 1.002;
        if (bosBull || hhhl) {
          indicators.push(makeResult(def, 'LONG', bosBull ? 0.9 : 0.65, true, bosBull ? 'Bullish BOS' : 'Bullish HH/HL structure', { effectiveWeight: effWeight }));
        } else if (bosBear || lllh) {
          indicators.push(makeResult(def, 'SHORT', bosBear ? 0.9 : 0.65, true, bosBear ? 'Bearish BOS' : 'Bearish LL/LH structure', { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Ranging market structure', { effectiveWeight: effWeight }));
        }
        break;
      }

      case 'ai_gaf_matrix': {
        // Gramian-inspired normalized angular return symmetry across last 12 bars
        const retSlice = [];
        for (let i = Math.max(1, n - 12); i < n; i++) {
          retSlice.push(closes[i - 1] > 0 ? (closes[i] - closes[i - 1]) / closes[i - 1] : 0);
        }
        const avgR = mean(retSlice);
        const posCount = retSlice.filter((r) => r > 0).length;
        const negCount = retSlice.filter((r) => r < 0).length;
        if (avgR > 0.0008 && posCount >= 7) {
          indicators.push(makeResult(def, 'LONG', clamp(posCount / 12, 0.4, 0.85), true, `Bullish pattern symmetry (${posCount}/12 up)`, { effectiveWeight: effWeight }));
        } else if (avgR < -0.0008 && negCount >= 7) {
          indicators.push(makeResult(def, 'SHORT', clamp(negCount / 12, 0.4, 0.85), true, `Bearish pattern symmetry (${negCount}/12 down)`, { effectiveWeight: effWeight }));
        } else {
          indicators.push(makeResult(def, 'NEUTRAL', 0, true, 'Mixed candle pattern matrix', { effectiveWeight: effWeight }));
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
  const clusterCaps = TOP_20_CONFIG.clusterCaps;
  const clusterLongRaw = {};
  const clusterShortRaw = {};
  const clusterMaxPossible = {};

  for (const ind of indicators) {
    if (!ind.dataQualityOk || ind.effectiveWeight <= 0) continue;
    // Safety gates block unsafe setups when triggered; when clean & neutral they must not dilute evidence score
    if (ind.role === 'GATE' && ind.vote === 'NEUTRAL') continue;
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

  // Normalize to 0–100 + modest HTF & Volume confirmation bonuses
  let longScore = totalCapWeight > 0 ? (longWeightedSum / totalCapWeight) * 100 : 0;
  let shortScore = totalCapWeight > 0 ? (shortWeightedSum / totalCapWeight) * 100 : 0;

  if (htfBias === 'LONG') longScore = clamp(longScore + 8, 0, 100);
  if (htfBias === 'SHORT') shortScore = clamp(shortScore + 8, 0, 100);
  if (volRatio >= 1.15 && last) {
    if (last.close > last.open) longScore = clamp(longScore + 4, 0, 100);
    else if (last.close < last.open) shortScore = clamp(shortScore + 4, 0, 100);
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
  const ema20Now = ema20[n - 1] || lastClose;
  const ema50Now = ema50[n - 1] || lastClose;
  const ema20StretchPct = ema20Now > 0 ? (Math.abs(lastClose - ema20Now) / ema20Now) * 100 : 0;

  const rejectionReasons = [];
  if (!dataQualityOk) rejectionReasons.push(`data_quality(${dataQualityCount}/${TOP_20_CONFIG.scoring.minDataQualityIndicators})`);
  if (activeHardBlocks.length > 0) rejectionReasons.push(...activeHardBlocks);
  if (activeScore < minScore) rejectionReasons.push(`score_below_min(${activeScore.toFixed(1)}<${minScore})`);
  if (activeScore - opposingScore < minLead) rejectionReasons.push(`weak_directional_lead(${(activeScore - opposingScore).toFixed(1)}<${minLead})`);

  // Verified entry-timing quality guards (can be disabled explicitly for baseline ablations)
  const timingCfg = TOP_20_CONFIG.entryTiming;
  if (timingCfg && input?.policyConfig?.disableEntryTiming !== true && last) {
    const isLong = direction === 'LONG';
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
    if (timingCfg.maxEma20StretchPct && ema20StretchPct > timingCfg.maxEma20StretchPct) {
      rejectionReasons.push(`ema20_extended(${ema20StretchPct.toFixed(2)}%>${timingCfg.maxEma20StretchPct}%)`);
    }
    if (regime === 'TRENDING' && timingCfg.minAdxForTrendEntry && regimeInfo.adx < timingCfg.minAdxForTrendEntry) {
      rejectionReasons.push(`weak_trend_adx(${regimeInfo.adx.toFixed(1)}<${timingCfg.minAdxForTrendEntry})`);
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

  // Exact +10% ROI TP1 target (10 / leverage)
  const tp1MovePct = riskPolicy.tp1RoiPct / leverage;
  const tp2MovePct = tp1MovePct * riskPolicy.tp2MultipleOfTp1;
  const tp3MovePct = tp1MovePct * riskPolicy.tp3MultipleOfTp1;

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

  const tp1RoiPct = Number((tp1MovePct * leverage).toFixed(1));
  const tp2RoiPct = Number((tp2MovePct * leverage).toFixed(1));
  const tp3RoiPct = Number((tp3MovePct * leverage).toFixed(1));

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
    riskRewardRatio: `1:${plannedRr.toFixed(2)}`,
    timeStopBars: riskPolicy.timeStopBars,
  };
}
