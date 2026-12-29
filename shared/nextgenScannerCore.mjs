import {
  TOP_20_CONFIG,
  evaluateUnified20Confluence,
  computeBalancedRiskPlan,
} from "./unified20IndicatorEngine.mjs";

const INTERVAL_MS = { "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000 };
const MAX_CANDLE_COUNT = 500;

export function validateCandles(candles, timeframe, now = Date.now()) {
  const interval = INTERVAL_MS[timeframe];
  if (!interval || !Array.isArray(candles) || candles.length < 210 || candles.length > MAX_CANDLE_COUNT) {
    return { valid: false, reason: "INSUFFICIENT_OR_INVALID_CANDLE_COUNT" };
  }
  let previousTime = -Infinity;
  for (const candle of candles) {
    const values = [candle?.time, candle?.open, candle?.high, candle?.low, candle?.close, candle?.volume];
    if (!values.every(Number.isFinite) || candle.time <= previousTime ||
        candle.open <= 0 || candle.high <= 0 || candle.low <= 0 || candle.close <= 0 ||
        candle.volume < 0 || candle.high < Math.max(candle.open, candle.close) ||
        candle.low > Math.min(candle.open, candle.close) || candle.high < candle.low) {
      return { valid: false, reason: "INVALID_CANDLE_DATA" };
    }
    previousTime = candle.time;
  }
  const last = candles[candles.length - 1];
  if (last.time + interval > now || now - (last.time + interval) > interval * 2) {
    return { valid: false, reason: "STALE_OR_UNCLOSED_CANDLE" };
  }
  return { valid: true };
}

export function evaluateNextGenSymbol({ symbol, candles15m, candles1h, candles4h, btc15m, btc1h, btc4h, tickSize = 0, now = Date.now() }) {
  const normalized = String(symbol || "").toUpperCase();
  if (!/^[A-Z0-9]{2,14}USDT$/.test(normalized) || normalized.endsWith("USDCUSDT")) {
    return { qualified: false, reason: "UNSUPPORTED_SYMBOL" };
  }
  for (const [series, tf] of [
    [candles15m, "15m"], [candles1h, "1h"], [candles4h, "4h"],
    [btc15m, "15m"], [btc1h, "1h"], [btc4h, "4h"],
  ]) {
    const check = validateCandles(series, tf, now);
    if (!check.valid) return { qualified: false, reason: check.reason, timeframe: tf };
  }

  const common = { symbol: normalized, context: {}, policyConfig: { enabled: true, shadowMode: true } };
  const eval15m = evaluateUnified20Confluence({
    ...common, timeframe: "15m", candles: candles15m, htfCandles: candles1h, btcCandles: btc15m,
  });
  const eval1h = evaluateUnified20Confluence({
    ...common, timeframe: "1h", candles: candles1h, htfCandles: candles4h, btcCandles: btc1h,
  });

  const evaluations = [
    { timeframe: "15m", result: eval15m },
    { timeframe: "1h", result: eval1h },
  ];
  const candidates = [];
  for (const { timeframe, result } of evaluations) {
    if (!result?.qualified || !["LONG", "SHORT"].includes(result.direction)) continue;
    const risk = computeBalancedRiskPlan({
      direction: result.direction,
      entryPrice: result.entryPrice,
      atr14: result.atr14,
      swingHigh: result.swings?.hiMax,
      swingLow: result.swings?.loMin,
      tickSize,
      riskPolicy: TOP_20_CONFIG.riskPolicy,
    });
    if (!risk.valid) continue;
    candidates.push({
      symbol: normalized,
      timeframe,
      direction: result.direction,
      regime: result.regime,
      score: result.score,
      dataQualityCount: result.dataQualityCount,
      entryPrice: risk.entryPrice,
      stopLoss: risk.stopLoss,
      tp1: risk.tp1,
      tp2: risk.tp2,
      tp3: risk.tp3,
      leverage: Math.min(5, risk.leverage),
      slDistancePct: risk.slDistancePct,
      plannedRr: risk.plannedRr,
      configVersion: result.configVersion,
      indicators: result.indicators.map((item) => ({
        id: item.id, vote: item.vote, strength: item.strength,
        dataQualityOk: item.dataQualityOk, hardGateBlocked: item.hardGateBlocked,
      })),
    });
  }
  return {
    qualified: candidates.length > 0,
    candidates,
    evaluations: evaluations.map(({ timeframe, result }) => ({
      timeframe, direction: result.direction, score: result.score,
      regime: result.regime, qualified: result.qualified,
      rejectionReasons: result.rejectionReasons,
      dataQualityCount: result.dataQualityCount,
    })),
  };
}
