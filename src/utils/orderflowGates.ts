/**
 * Real-Time Orderflow, Volatility & Macro Regime Gates
 * Zero-dependency pure TypeScript module (erasable TS syntax for Node.js 22 strip-types, tsx, and Vite).
 *
 * Implements the 5 strict pre-entry gates replacing inactive ai_gemini, ai_finbert_guard, and check_spot_perp_basis:
 *   1. Taker Buy/Sell CVD (Cumulative Volume Delta) from Binance kline index 9 (takerBuyBaseAssetVolume)
 *   2. Real Spot-Perp Basis Spread (Spot /api/v3/ticker/price vs Futures mark/last price)
 *   3. Funding Rate + Open Interest (OI) Delta (/fapi/v1/fundingRate + /futures/data/openInterestHist)
 *   4. ATR-to-SL Volatility Gate (15m ATR % vs -5.0% Net SL @ max 5x leverage ≈ 0.90% room)
 *   5. Stricter BTC Macro Regime Filter (15m & 1H EMA20/EMA50 structure + >0.60% 15–60m shock block)
 */

export type GateDirection = 'LONG' | 'SHORT';
export type GateVote = 'LONG' | 'SHORT' | 'NEUTRAL';

export interface OrderflowCandle {
  time?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyBaseAssetVolume?: number;
}

export interface OpenInterestPoint {
  timestamp?: number;
  sumOpenInterest?: number;
  sumOpenInterestValue?: number;
}

export interface BaseGateResult {
  id: string;
  name: string;
  passed: boolean;
  dataAvailable: boolean;
  vote: GateVote;
  strength: number;
  reason: string;
  metrics: Record<string, number | string | boolean | null>;
}

export interface TakerCvdGateResult extends BaseGateResult {
  id: 'cvd_taker_delta';
  cvdSum: number | null;
  recentSlope: number | null;
  buyRatio: number | null;
  currentCandleDelta: number | null;
  barsUsed: number;
}

export interface SpotPerpBasisGateResult extends BaseGateResult {
  id: 'real_spot_perp_basis';
  basisPct: number | null;
  spotPrice: number | null;
  futuresPrice: number | null;
}

export interface FundingOiGateResult extends BaseGateResult {
  id: 'funding_oi_delta';
  fundingRatePct: number | null;
  oiDeltaPct: number | null;
  oiConfirmed: boolean | null;
  crowdedSide: 'LONG' | 'SHORT' | null;
}

export type AtrGateAction = 'ALLOW_FULL' | 'CAP_LEVERAGE' | 'SKIP_EXTREME_VOL';

export interface AtrVolatilityGateResult extends BaseGateResult {
  id: 'atr_sl_volatility_gate';
  atr14: number | null;
  atrPct: number | null;
  requestedLeverage: number;
  cappedLeverage: number;
  action: AtrGateAction;
}

export interface BtcMacroRegimeGateResult extends BaseGateResult {
  id: 'btc_macro_regime_gate';
  ema20_15m: number | null;
  ema50_15m: number | null;
  close15m: number | null;
  ema20_1h: number | null;
  ema50_1h: number | null;
  close1h: number | null;
  change15mPct: number | null;
  change30mPct: number | null;
  change45mPct: number | null;
  change60mPct: number | null;
  worstDropPct15to60: number | null;
  bestRallyPct15to60: number | null;
  trend15mBullish: boolean | null;
  trend15mBearish: boolean | null;
  trend1hBullish: boolean | null;
  trend1hBearish: boolean | null;
}

export interface OrderflowSnapshotEntry {
  name: string;
  decision: GateVote;
  vote: GateVote;
  ok: boolean;
  passed: boolean;
  dataAvailable: boolean;
  strength: number;
  value: string;
  reason: string;
  metrics: Record<string, number | string | boolean | null>;
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function computeEma(values: number[], period: number): number[] {
  if (!values.length || period <= 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = new Array(values.length);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeAtr14(candles: OrderflowCandle[], period = 14): number | null {
  if (!Array.isArray(candles) || candles.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    if (
      !Number.isFinite(cur.high) ||
      !Number.isFinite(cur.low) ||
      !Number.isFinite(cur.close) ||
      !Number.isFinite(prev.close)
    ) {
      continue;
    }
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trs.push(tr);
  }
  if (trs.length < period) return null;
  let atr = trs.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return Number.isFinite(atr) && atr > 0 ? atr : null;
}

/**
 * 1. Taker Buy/Sell CVD (Cumulative Volume Delta) Gate
 * Uses Binance kline field index 9 (takerBuyBaseAssetVolume):
 *   takerSell = volume - takerBuy
 *   delta     = takerBuy - takerSell = 2 * takerBuy - volume
 */
export function evaluateTakerCvdGate(params: {
  candles: OrderflowCandle[];
  direction: GateDirection;
  lookbackBars?: number;
}): TakerCvdGateResult {
  const { candles, direction } = params;
  const lookback = Math.min(5, Math.max(3, Math.round(params.lookbackBars ?? 4)));
  const isLong = direction === 'LONG';

  if (!Array.isArray(candles) || candles.length < 3) {
    return {
      id: 'cvd_taker_delta',
      name: 'Taker Buy/Sell CVD Delta',
      passed: true,
      dataAvailable: false,
      vote: 'NEUTRAL',
      strength: 0,
      cvdSum: null,
      recentSlope: null,
      buyRatio: null,
      currentCandleDelta: null,
      barsUsed: 0,
      reason: 'Insufficient candles for taker CVD (neutral pass-through)',
      metrics: { barsUsed: 0, cvdSum: null, recentSlope: null, buyRatio: null, currentCandleDelta: null },
    };
  }

  // Take the last (lookback + 1) bars if available so we include both recent closed bars and current candle
  const windowSlice = candles.slice(-(lookback + 1));
  const validBars = windowSlice.filter(
    (c) =>
      Number.isFinite(c.volume) &&
      c.volume > 0 &&
      typeof c.takerBuyBaseAssetVolume === 'number' &&
      Number.isFinite(c.takerBuyBaseAssetVolume) &&
      c.takerBuyBaseAssetVolume >= 0 &&
      c.takerBuyBaseAssetVolume <= c.volume * 1.001
  );

  if (validBars.length < 3) {
    return {
      id: 'cvd_taker_delta',
      name: 'Taker Buy/Sell CVD Delta',
      passed: true,
      dataAvailable: false,
      vote: 'NEUTRAL',
      strength: 0,
      cvdSum: null,
      recentSlope: null,
      buyRatio: null,
      currentCandleDelta: null,
      barsUsed: validBars.length,
      reason: 'Taker buy volume unavailable on fallback feed (neutral pass-through)',
      metrics: {
        barsUsed: validBars.length,
        cvdSum: null,
        recentSlope: null,
        buyRatio: null,
        currentCandleDelta: null,
      },
    };
  }

  const deltas = validBars.map((c) => 2 * (c.takerBuyBaseAssetVolume as number) - c.volume);
  const totalVol = validBars.reduce((s, c) => s + c.volume, 0);
  const totalBuy = validBars.reduce((s, c) => s + (c.takerBuyBaseAssetVolume as number), 0);
  const cvdSum = deltas.reduce((s, d) => s + d, 0);
  const buyRatio = totalVol > 0 ? totalBuy / totalVol : 0.5;
  const currentCandleDelta = deltas[deltas.length - 1];

  // Compare average delta of the newer half vs older half to detect rising/falling pressure
  const splitIdx = Math.max(1, Math.floor(deltas.length / 2));
  const earlierAvg = deltas.slice(0, splitIdx).reduce((s, d) => s + d, 0) / splitIdx;
  const newerSlice = deltas.slice(splitIdx);
  const newerAvg = newerSlice.reduce((s, d) => s + d, 0) / newerSlice.length;
  const recentSlope = newerAvg - earlierAvg;

  const isPositiveRising = cvdSum > 0 || (currentCandleDelta > 0 && recentSlope > 0);
  const isNegativeFalling = cvdSum < 0 || (currentCandleDelta < 0 && recentSlope < 0);

  const normalizedBias = Math.min(1, Math.abs(buyRatio - 0.5) * 4);
  let passed: boolean;
  let vote: GateVote;
  let reason: string;

  if (isLong) {
    passed = isPositiveRising && buyRatio >= 0.48 && currentCandleDelta >= -0.05 * (totalVol / validBars.length);
    vote = cvdSum > 0 && recentSlope >= 0 ? 'LONG' : cvdSum < 0 && recentSlope <= 0 ? 'SHORT' : currentCandleDelta > 0 ? 'LONG' : 'NEUTRAL';
    reason = passed
      ? `Aggressive taker buying confirmed (Buy ${(buyRatio * 100).toFixed(1)}%, CVD ${cvdSum >= 0 ? '+' : ''}${roundTo(cvdSum, 2)}, slope ${recentSlope >= 0 ? '+' : ''}${roundTo(recentSlope, 2)})`
      : `Weak/negative taker CVD for LONG (Buy ${(buyRatio * 100).toFixed(1)}%, CVD ${cvdSum >= 0 ? '+' : ''}${roundTo(cvdSum, 2)}, cur ${currentCandleDelta >= 0 ? '+' : ''}${roundTo(currentCandleDelta, 2)})`;
  } else {
    passed = isNegativeFalling && buyRatio <= 0.52 && currentCandleDelta <= 0.05 * (totalVol / validBars.length);
    vote = cvdSum < 0 && recentSlope <= 0 ? 'SHORT' : cvdSum > 0 && recentSlope >= 0 ? 'LONG' : currentCandleDelta < 0 ? 'SHORT' : 'NEUTRAL';
    reason = passed
      ? `Aggressive taker selling confirmed (Buy ${(buyRatio * 100).toFixed(1)}%, CVD ${cvdSum >= 0 ? '+' : ''}${roundTo(cvdSum, 2)}, slope ${recentSlope >= 0 ? '+' : ''}${roundTo(recentSlope, 2)})`
      : `Weak/positive taker CVD for SHORT (Buy ${(buyRatio * 100).toFixed(1)}%, CVD ${cvdSum >= 0 ? '+' : ''}${roundTo(cvdSum, 2)}, cur ${currentCandleDelta >= 0 ? '+' : ''}${roundTo(currentCandleDelta, 2)})`;
  }

  return {
    id: 'cvd_taker_delta',
    name: 'Taker Buy/Sell CVD Delta',
    passed,
    dataAvailable: true,
    vote,
    strength: roundTo(normalizedBias, 3),
    cvdSum: roundTo(cvdSum, 4),
    recentSlope: roundTo(recentSlope, 4),
    buyRatio: roundTo(buyRatio, 4),
    currentCandleDelta: roundTo(currentCandleDelta, 4),
    barsUsed: validBars.length,
    reason,
    metrics: {
      barsUsed: validBars.length,
      cvdSum: roundTo(cvdSum, 4),
      recentSlope: roundTo(recentSlope, 4),
      buyRatioPct: roundTo(buyRatio * 100, 2),
      currentCandleDelta: roundTo(currentCandleDelta, 4),
    },
  };
}

/**
 * 2. Real Spot-Perp Basis Spread Gate
 * Compares live Binance Spot price vs Futures/Perp mark or last price.
 * Blocks overheated futures-driven pumps above spot for LONGs (and steep backwardation).
 */
export function evaluateSpotPerpBasisGate(params: {
  spotPrice: number | null | undefined;
  futuresPrice: number | null | undefined;
  direction: GateDirection;
  maxLongPremiumPct?: number;
  minLongBasisPct?: number;
  maxShortDiscountPct?: number;
  maxShortBasisPct?: number;
}): SpotPerpBasisGateResult {
  const spotPrice =
    typeof params.spotPrice === 'number' && Number.isFinite(params.spotPrice) && params.spotPrice > 0
      ? params.spotPrice
      : null;
  const futuresPrice =
    typeof params.futuresPrice === 'number' && Number.isFinite(params.futuresPrice) && params.futuresPrice > 0
      ? params.futuresPrice
      : null;

  if (spotPrice === null || futuresPrice === null) {
    return {
      id: 'real_spot_perp_basis',
      name: 'Real Spot-Perp Basis Spread',
      passed: true,
      dataAvailable: false,
      vote: 'NEUTRAL',
      strength: 0,
      basisPct: null,
      spotPrice,
      futuresPrice,
      reason: 'Spot or Perp price unavailable (neutral pass-through)',
      metrics: { spotPrice, futuresPrice, basisPct: null },
    };
  }

  const maxLongPremiumPct = params.maxLongPremiumPct ?? 0.25;
  const minLongBasisPct = params.minLongBasisPct ?? -0.05;
  const maxShortDiscountPct = params.maxShortDiscountPct ?? -0.25;
  const maxShortBasisPct = params.maxShortBasisPct ?? 0.05;

  const basisPct = roundTo(((futuresPrice - spotPrice) / spotPrice) * 100, 4);
  const isLong = params.direction === 'LONG';

  let passed = true;
  let vote: GateVote = 'NEUTRAL';
  let reason: string;

  if (isLong) {
    if (basisPct > maxLongPremiumPct) {
      passed = false;
      vote = 'SHORT';
      reason = `Overheated perp premium (+${basisPct.toFixed(3)}% > +${maxLongPremiumPct.toFixed(2)}%) — fake futures-driven pump risk`;
    } else if (basisPct < minLongBasisPct) {
      passed = false;
      vote = 'SHORT';
      reason = `Steep backwardation (${basisPct.toFixed(3)}% < ${minLongBasisPct.toFixed(2)}%) — spot diverging below perp`;
    } else {
      passed = true;
      vote = 'LONG';
      reason = `Healthy spot-perp basis (${basisPct >= 0 ? '+' : ''}${basisPct.toFixed(3)}%)`;
    }
  } else {
    if (basisPct < maxShortDiscountPct) {
      passed = false;
      vote = 'LONG';
      reason = `Overheated perp discount (${basisPct.toFixed(3)}% < ${maxShortDiscountPct.toFixed(2)}%) — short squeeze risk`;
    } else if (basisPct > maxShortBasisPct) {
      passed = false;
      vote = 'LONG';
      reason = `Spot-led premium (+${basisPct.toFixed(3)}% > +${maxShortBasisPct.toFixed(2)}%) opposes SHORT`;
    } else {
      passed = true;
      vote = 'SHORT';
      reason = `Healthy spot-perp basis for SHORT (${basisPct >= 0 ? '+' : ''}${basisPct.toFixed(3)}%)`;
    }
  }

  return {
    id: 'real_spot_perp_basis',
    name: 'Real Spot-Perp Basis Spread',
    passed,
    dataAvailable: true,
    vote,
    strength: roundTo(Math.min(1, Math.abs(basisPct) / 0.35), 3),
    basisPct,
    spotPrice,
    futuresPrice,
    reason,
    metrics: {
      spotPrice,
      futuresPrice,
      basisPct,
      maxLongPremiumPct,
      minLongBasisPct,
    },
  };
}

/**
 * 3. Funding Rate + Open Interest (OI) Delta Gate
 * Confirms fresh capital (rising OI delta) and blocks crowded-long / crowded-short squeeze setups.
 */
export function evaluateFundingOiGate(params: {
  fundingRatePct: number | null | undefined;
  oiHistory: OpenInterestPoint[] | null | undefined;
  direction: GateDirection;
  maxLongFundingPct?: number;
  minShortFundingPct?: number;
  minOiDeltaPctForLong?: number;
  minOiDeltaPctForShort?: number;
}): FundingOiGateResult {
  const fundingRatePct =
    typeof params.fundingRatePct === 'number' && Number.isFinite(params.fundingRatePct)
      ? roundTo(params.fundingRatePct, 4)
      : null;

  const validOiValues: number[] = Array.isArray(params.oiHistory)
    ? params.oiHistory
        .map((pt) => {
          const val = Number(pt?.sumOpenInterestValue ?? pt?.sumOpenInterest);
          return Number.isFinite(val) && val > 0 ? val : NaN;
        })
        .filter((v) => Number.isFinite(v))
    : [];

  let oiDeltaPct: number | null = null;
  if (validOiValues.length >= 2) {
    const first = validOiValues[0];
    const last = validOiValues[validOiValues.length - 1];
    if (first > 0) {
      oiDeltaPct = roundTo(((last - first) / first) * 100, 3);
    }
  }

  if (fundingRatePct === null && oiDeltaPct === null) {
    return {
      id: 'funding_oi_delta',
      name: 'Funding Rate & OI Delta Guard',
      passed: true,
      dataAvailable: false,
      vote: 'NEUTRAL',
      strength: 0,
      fundingRatePct: null,
      oiDeltaPct: null,
      oiConfirmed: null,
      crowdedSide: null,
      reason: 'Funding rate and OI history unavailable (neutral pass-through)',
      metrics: { fundingRatePct: null, oiDeltaPct: null, oiSamples: 0 },
    };
  }

  const maxLongFundingPct = params.maxLongFundingPct ?? 0.05;
  const minShortFundingPct = params.minShortFundingPct ?? -0.05;
  const minOiDeltaPctForLong = params.minOiDeltaPctForLong ?? 0.0;
  const minOiDeltaPctForShort = params.minOiDeltaPctForShort ?? 0.0;
  const isLong = params.direction === 'LONG';

  const crowdedSide: 'LONG' | 'SHORT' | null =
    fundingRatePct !== null && fundingRatePct >= maxLongFundingPct
      ? 'LONG'
      : fundingRatePct !== null && fundingRatePct <= minShortFundingPct
      ? 'SHORT'
      : null;

  const oiConfirmed = oiDeltaPct !== null ? oiDeltaPct > (isLong ? minOiDeltaPctForLong : minOiDeltaPctForShort) : null;

  let passed = true;
  const reasons: string[] = [];

  if (isLong) {
    if (crowdedSide === 'LONG') {
      passed = false;
      reasons.push(`crowded long funding (+${fundingRatePct!.toFixed(3)}% >= +${maxLongFundingPct.toFixed(2)}%)`);
    } else if (fundingRatePct !== null) {
      reasons.push(`funding ${fundingRatePct >= 0 ? '+' : ''}${fundingRatePct.toFixed(3)}% ok`);
    }
    if (oiDeltaPct !== null) {
      if (oiDeltaPct <= minOiDeltaPctForLong) {
        passed = false;
        reasons.push(`OI not expanding (${oiDeltaPct.toFixed(2)}% <= ${minOiDeltaPctForLong.toFixed(2)}%)`);
      } else {
        reasons.push(`fresh OI inflow (+${oiDeltaPct.toFixed(2)}%)`);
      }
    }
  } else {
    if (crowdedSide === 'SHORT') {
      passed = false;
      reasons.push(`crowded short funding (${fundingRatePct!.toFixed(3)}% <= ${minShortFundingPct.toFixed(2)}%)`);
    } else if (fundingRatePct !== null) {
      reasons.push(`funding ${fundingRatePct >= 0 ? '+' : ''}${fundingRatePct.toFixed(3)}% ok`);
    }
    if (oiDeltaPct !== null) {
      if (oiDeltaPct <= minOiDeltaPctForShort) {
        passed = false;
        reasons.push(`OI not expanding (${oiDeltaPct.toFixed(2)}% <= ${minOiDeltaPctForShort.toFixed(2)}%)`);
      } else {
        reasons.push(`fresh OI inflow (+${oiDeltaPct.toFixed(2)}%)`);
      }
    }
  }

  let vote: GateVote = 'NEUTRAL';
  if (crowdedSide === 'LONG') vote = 'SHORT';
  else if (crowdedSide === 'SHORT') vote = 'LONG';
  else if (oiConfirmed) vote = params.direction;

  const strength = roundTo(
    Math.min(
      1,
      (crowdedSide ? 0.65 : 0) + (oiDeltaPct !== null ? Math.min(0.65, Math.abs(oiDeltaPct) / 2.5) : 0)
    ),
    3
  );

  return {
    id: 'funding_oi_delta',
    name: 'Funding Rate & OI Delta Guard',
    passed,
    dataAvailable: true,
    vote,
    strength,
    fundingRatePct,
    oiDeltaPct,
    oiConfirmed,
    crowdedSide,
    reason: reasons.join(' • '),
    metrics: {
      fundingRatePct,
      oiDeltaPct,
      oiConfirmed,
      crowdedSide,
      oiSamples: validOiValues.length,
    },
  };
}

/**
 * 4. ATR-to-SL Volatility Gate
 * Strict policy: -5.0% Net ROI SL at max 5x leverage gives only ~0.90% spot room after 0.10% fee.
 *   - 15m ATR% <= 0.90%: allow full requested leverage (capped 1x–5x)
 *   - 0.90% < ATR% <= 1.80%: dynamically cap/reduce leverage to 2x–3x (keeps risk capped at -5% Net ROI)
 *   - ATR% > 1.80%: skip trade (extreme noise wicks out SL even at 2x)
 */
export function evaluateAtrVolatilityGate(params: {
  candles15m: OrderflowCandle[];
  requestedLeverage: number;
  maxSpotSlMovePct?: number;
  extremeAtrPct?: number;
  maxLeverage?: number;
  minCappedLeverage?: number;
  maxCappedLeverage?: number;
}): AtrVolatilityGateResult {
  const maxSpotSlMovePct = params.maxSpotSlMovePct ?? 0.9;
  const extremeAtrPct = params.extremeAtrPct ?? 1.8;
  const maxLeverage = Math.min(5, Math.max(1, Math.round(params.maxLeverage ?? 5)));
  const minCappedLeverage = Math.max(1, Math.min(maxLeverage, Math.round(params.minCappedLeverage ?? 2)));
  const maxCappedLeverage = Math.max(minCappedLeverage, Math.min(maxLeverage, Math.round(params.maxCappedLeverage ?? 3)));
  const reqLev = Math.min(maxLeverage, Math.max(1, Math.round(params.requestedLeverage || maxLeverage)));

  const atr14 = computeAtr14(params.candles15m, 14);
  const lastClose =
    Array.isArray(params.candles15m) && params.candles15m.length > 0
      ? params.candles15m[params.candles15m.length - 1].close
      : NaN;

  if (atr14 === null || !Number.isFinite(lastClose) || lastClose <= 0) {
    return {
      id: 'atr_sl_volatility_gate',
      name: 'ATR-to-SL Volatility Gate',
      passed: true,
      dataAvailable: false,
      vote: 'NEUTRAL',
      strength: 0,
      atr14: null,
      atrPct: null,
      requestedLeverage: reqLev,
      cappedLeverage: Math.min(reqLev, maxCappedLeverage),
      action: 'CAP_LEVERAGE',
      reason: '15m ATR(14) unavailable — capped leverage conservatively',
      metrics: { atr14: null, atrPct: null, requestedLeverage: reqLev, cappedLeverage: Math.min(reqLev, maxCappedLeverage), action: 'CAP_LEVERAGE' },
    };
  }

  const atrPct = roundTo((atr14 / lastClose) * 100, 3);

  if (atrPct > extremeAtrPct) {
    return {
      id: 'atr_sl_volatility_gate',
      name: 'ATR-to-SL Volatility Gate',
      passed: false,
      dataAvailable: true,
      vote: 'NEUTRAL',
      strength: roundTo(Math.min(1, atrPct / (extremeAtrPct * 1.5)), 3),
      atr14: roundTo(atr14, 6),
      atrPct,
      requestedLeverage: reqLev,
      cappedLeverage: minCappedLeverage,
      action: 'SKIP_EXTREME_VOL',
      reason: `Extreme 15m ATR (${atrPct.toFixed(2)}% > ${extremeAtrPct.toFixed(2)}%) — skipped to protect -5% Net SL`,
      metrics: {
        atr14: roundTo(atr14, 6),
        atrPct,
        maxSpotSlMovePct,
        extremeAtrPct,
        requestedLeverage: reqLev,
        cappedLeverage: minCappedLeverage,
        action: 'SKIP_EXTREME_VOL',
      },
    };
  }

  if (atrPct > maxSpotSlMovePct) {
    // At 3x leverage, -5% Net SL after 0.10% fee = (5.0 - 0.3)/3 = 1.567% spot room
    // At 2x leverage, -5% Net SL after 0.10% fee = (5.0 - 0.2)/2 = 2.400% spot room
    const targetCap = atrPct <= 1.35 ? maxCappedLeverage : minCappedLeverage;
    const cappedLeverage = Math.min(reqLev, targetCap);
    return {
      id: 'atr_sl_volatility_gate',
      name: 'ATR-to-SL Volatility Gate',
      passed: true,
      dataAvailable: true,
      vote: 'NEUTRAL',
      strength: roundTo(Math.min(1, atrPct / extremeAtrPct), 3),
      atr14: roundTo(atr14, 6),
      atrPct,
      requestedLeverage: reqLev,
      cappedLeverage,
      action: 'CAP_LEVERAGE',
      reason: `Elevated 15m ATR (${atrPct.toFixed(2)}% > ${maxSpotSlMovePct.toFixed(2)}%) — capped leverage ${reqLev}x -> ${cappedLeverage}x`,
      metrics: {
        atr14: roundTo(atr14, 6),
        atrPct,
        maxSpotSlMovePct,
        extremeAtrPct,
        requestedLeverage: reqLev,
        cappedLeverage,
        action: 'CAP_LEVERAGE',
      },
    };
  }

  return {
    id: 'atr_sl_volatility_gate',
    name: 'ATR-to-SL Volatility Gate',
    passed: true,
    dataAvailable: true,
    vote: 'NEUTRAL',
    strength: roundTo(atrPct / maxSpotSlMovePct, 3),
    atr14: roundTo(atr14, 6),
    atrPct,
    requestedLeverage: reqLev,
    cappedLeverage: reqLev,
    action: 'ALLOW_FULL',
    reason: `Healthy 15m ATR (${atrPct.toFixed(2)}% <= ${maxSpotSlMovePct.toFixed(2)}%) — leverage ${reqLev}x allowed`,
    metrics: {
      atr14: roundTo(atr14, 6),
      atrPct,
      maxSpotSlMovePct,
      extremeAtrPct,
      requestedLeverage: reqLev,
      cappedLeverage: reqLev,
      action: 'ALLOW_FULL',
    },
  };
}

/**
 * 5. Stricter BTC Macro Regime Filter
 * Tracks BTCUSDT on both 15m and 1H using EMA20/EMA50 and recent 15–60 minute % change.
 * Hard-blocks ALL altcoin LONG entries whenever BTC breaks below its 15m or 1H trend structure
 * OR drops more than 0.60% within the last 15–60 minutes. (Mirrored for SHORT.)
 */
export function evaluateBtcMacroRegimeGate(params: {
  btc15m: OrderflowCandle[];
  btc1h: OrderflowCandle[];
  direction: GateDirection;
  maxDropPct?: number;
  isBtcSymbol?: boolean;
}): BtcMacroRegimeGateResult {
  const maxDropPct = Math.abs(params.maxDropPct ?? 0.6);
  const closes15 = Array.isArray(params.btc15m)
    ? params.btc15m.map((c) => Number(c.close)).filter((v) => Number.isFinite(v) && v > 0)
    : [];
  const closes1h = Array.isArray(params.btc1h)
    ? params.btc1h.map((c) => Number(c.close)).filter((v) => Number.isFinite(v) && v > 0)
    : [];

  if (closes15.length < 50 && closes1h.length < 50) {
    return {
      id: 'btc_macro_regime_gate',
      name: 'BTC Macro Regime Filter (15m/1H)',
      passed: params.isBtcSymbol ? true : false,
      dataAvailable: false,
      vote: 'NEUTRAL',
      strength: 0,
      ema20_15m: null,
      ema50_15m: null,
      close15m: closes15.length ? closes15[closes15.length - 1] : null,
      ema20_1h: null,
      ema50_1h: null,
      close1h: closes1h.length ? closes1h[closes1h.length - 1] : null,
      change15mPct: null,
      change30mPct: null,
      change45mPct: null,
      change60mPct: null,
      worstDropPct15to60: null,
      bestRallyPct15to60: null,
      trend15mBullish: null,
      trend15mBearish: null,
      trend1hBullish: null,
      trend1hBearish: null,
      reason: params.isBtcSymbol
        ? 'BTC self-symbol — macro block skipped'
        : 'BTC 15m/1H macro history insufficient (fail-safe block for altcoins)',
      metrics: { dataAvailable: false },
    };
  }

  let ema20_15m: number | null = null;
  let ema50_15m: number | null = null;
  let close15m: number | null = null;
  let trend15mBullish: boolean | null = null;
  let trend15mBearish: boolean | null = null;

  if (closes15.length >= 50) {
    const e20 = computeEma(closes15, 20);
    const e50 = computeEma(closes15, 50);
    close15m = roundTo(closes15[closes15.length - 1], 2);
    ema20_15m = roundTo(e20[e20.length - 1], 2);
    ema50_15m = roundTo(e50[e50.length - 1], 2);
    trend15mBullish = close15m >= ema20_15m && ema20_15m >= ema50_15m;
    trend15mBearish = close15m <= ema20_15m && ema20_15m <= ema50_15m;
  }

  let ema20_1h: number | null = null;
  let ema50_1h: number | null = null;
  let close1h: number | null = null;
  let trend1hBullish: boolean | null = null;
  let trend1hBearish: boolean | null = null;

  if (closes1h.length >= 50) {
    const e20 = computeEma(closes1h, 20);
    const e50 = computeEma(closes1h, 50);
    close1h = roundTo(closes1h[closes1h.length - 1], 2);
    ema20_1h = roundTo(e20[e20.length - 1], 2);
    ema50_1h = roundTo(e50[e50.length - 1], 2);
    trend1hBullish = close1h >= ema20_1h && ema20_1h >= ema50_1h;
    trend1hBearish = close1h <= ema20_1h && ema20_1h <= ema50_1h;
  }

  const pctAgo = (bars: number): number | null => {
    if (closes15.length <= bars) return null;
    const prev = closes15[closes15.length - 1 - bars];
    const cur = closes15[closes15.length - 1];
    if (!Number.isFinite(prev) || prev <= 0) return null;
    return roundTo(((cur - prev) / prev) * 100, 3);
  };

  const change15mPct = pctAgo(1);
  const change30mPct = pctAgo(2);
  const change45mPct = pctAgo(3);
  const change60mPct = pctAgo(4);
  const recentChanges = [change15mPct, change30mPct, change45mPct, change60mPct].filter(
    (v): v is number => v !== null
  );
  const worstDropPct15to60 = recentChanges.length ? Math.min(...recentChanges) : null;
  const bestRallyPct15to60 = recentChanges.length ? Math.max(...recentChanges) : null;

  const isLong = params.direction === 'LONG';
  const blockReasons: string[] = [];

  if (!params.isBtcSymbol) {
    if (isLong) {
      if (trend15mBullish === false) {
        blockReasons.push(`BTC 15m below trend (${close15m}/${ema20_15m}/${ema50_15m})`);
      }
      if (trend1hBullish === false) {
        blockReasons.push(`BTC 1H below trend (${close1h}/${ema20_1h}/${ema50_1h})`);
      }
      if (worstDropPct15to60 !== null && worstDropPct15to60 < -maxDropPct) {
        blockReasons.push(`BTC dropped ${worstDropPct15to60.toFixed(2)}% in last 15–60m (< -${maxDropPct.toFixed(2)}%)`);
      }
    } else {
      if (trend15mBearish === false) {
        blockReasons.push(`BTC 15m not bearish (${close15m}/${ema20_15m}/${ema50_15m})`);
      }
      if (trend1hBearish === false) {
        blockReasons.push(`BTC 1H not bearish (${close1h}/${ema20_1h}/${ema50_1h})`);
      }
      if (bestRallyPct15to60 !== null && bestRallyPct15to60 > maxDropPct) {
        blockReasons.push(`BTC rallied +${bestRallyPct15to60.toFixed(2)}% in last 15–60m (> +${maxDropPct.toFixed(2)}%)`);
      }
    }
  }

  const passed = blockReasons.length === 0;
  const vote: GateVote =
    trend15mBullish && trend1hBullish
      ? 'LONG'
      : trend15mBearish && trend1hBearish
      ? 'SHORT'
      : 'NEUTRAL';

  const reason = passed
    ? `BTC macro aligned (15m ${trend15mBullish ? 'BULL' : trend15mBearish ? 'BEAR' : 'MIX'}, 1H ${trend1hBullish ? 'BULL' : trend1hBearish ? 'BEAR' : 'MIX'}, 60m ${change60mPct !== null ? `${change60mPct >= 0 ? '+' : ''}${change60mPct.toFixed(2)}%` : 'N/A'})`
    : blockReasons.join(' | ');

  return {
    id: 'btc_macro_regime_gate',
    name: 'BTC Macro Regime Filter (15m/1H)',
    passed,
    dataAvailable: true,
    vote,
    strength: passed ? 0.8 : 1.0,
    ema20_15m,
    ema50_15m,
    close15m,
    ema20_1h,
    ema50_1h,
    close1h,
    change15mPct,
    change30mPct,
    change45mPct,
    change60mPct,
    worstDropPct15to60,
    bestRallyPct15to60,
    trend15mBullish,
    trend15mBearish,
    trend1hBullish,
    trend1hBearish,
    reason,
    metrics: {
      close15m,
      ema20_15m,
      ema50_15m,
      close1h,
      ema20_1h,
      ema50_1h,
      change15mPct,
      change30mPct,
      change45mPct,
      change60mPct,
      worstDropPct15to60,
      bestRallyPct15to60,
      trend15mBullish,
      trend1hBullish,
    },
  };
}

/**
 * Formats all 5 live gate results into the Supabase `indicators_snapshot` JSON schema
 * for live win-rate attribution & forensic auditing.
 */
export function buildOrderflowSnapshotEntries(gates: {
  cvd: TakerCvdGateResult;
  basis: SpotPerpBasisGateResult;
  fundingOi: FundingOiGateResult;
  atrVol: AtrVolatilityGateResult;
  btcMacro: BtcMacroRegimeGateResult;
}): Record<string, OrderflowSnapshotEntry> {
  const { cvd, basis, fundingOi, atrVol, btcMacro } = gates;
  return {
    cvd_taker_delta: {
      name: cvd.name,
      decision: cvd.vote,
      vote: cvd.vote,
      ok: cvd.passed && cvd.dataAvailable,
      passed: cvd.passed,
      dataAvailable: cvd.dataAvailable,
      strength: cvd.strength,
      value:
        cvd.buyRatio !== null
          ? `Buy ${(cvd.buyRatio * 100).toFixed(1)}% / CVD ${cvd.cvdSum !== null && cvd.cvdSum >= 0 ? '+' : ''}${cvd.cvdSum ?? 'N/A'}`
          : 'N/A',
      reason: cvd.reason,
      metrics: cvd.metrics,
    },
    real_spot_perp_basis: {
      name: basis.name,
      decision: basis.vote,
      vote: basis.vote,
      ok: basis.passed && basis.dataAvailable,
      passed: basis.passed,
      dataAvailable: basis.dataAvailable,
      strength: basis.strength,
      value: basis.basisPct !== null ? `${basis.basisPct >= 0 ? '+' : ''}${basis.basisPct.toFixed(3)}%` : 'N/A',
      reason: basis.reason,
      metrics: basis.metrics,
    },
    funding_oi_delta: {
      name: fundingOi.name,
      decision: fundingOi.vote,
      vote: fundingOi.vote,
      ok: fundingOi.passed && fundingOi.dataAvailable,
      passed: fundingOi.passed,
      dataAvailable: fundingOi.dataAvailable,
      strength: fundingOi.strength,
      value: `FR ${fundingOi.fundingRatePct !== null ? `${fundingOi.fundingRatePct.toFixed(3)}%` : 'N/A'} / OI ${fundingOi.oiDeltaPct !== null ? `${fundingOi.oiDeltaPct >= 0 ? '+' : ''}${fundingOi.oiDeltaPct.toFixed(2)}%` : 'N/A'}`,
      reason: fundingOi.reason,
      metrics: fundingOi.metrics,
    },
    atr_sl_volatility_gate: {
      name: atrVol.name,
      decision: atrVol.vote,
      vote: atrVol.vote,
      ok: atrVol.passed && atrVol.dataAvailable,
      passed: atrVol.passed,
      dataAvailable: atrVol.dataAvailable,
      strength: atrVol.strength,
      value: atrVol.atrPct !== null ? `ATR ${atrVol.atrPct.toFixed(2)}% -> ${atrVol.cappedLeverage}x` : 'N/A',
      reason: atrVol.reason,
      metrics: atrVol.metrics,
    },
    btc_macro_regime_gate: {
      name: btcMacro.name,
      decision: btcMacro.vote,
      vote: btcMacro.vote,
      ok: btcMacro.passed && btcMacro.dataAvailable,
      passed: btcMacro.passed,
      dataAvailable: btcMacro.dataAvailable,
      strength: btcMacro.strength,
      value: `60m ${btcMacro.change60mPct !== null ? `${btcMacro.change60mPct >= 0 ? '+' : ''}${btcMacro.change60mPct.toFixed(2)}%` : 'N/A'} (15m ${btcMacro.trend15mBullish ? 'BULL' : btcMacro.trend15mBearish ? 'BEAR' : 'MIX'} / 1H ${btcMacro.trend1hBullish ? 'BULL' : btcMacro.trend1hBearish ? 'BEAR' : 'MIX'})`,
      reason: btcMacro.reason,
      metrics: btcMacro.metrics,
    },
  };
}
