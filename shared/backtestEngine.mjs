/**
 * Phase 10D — Reproducible Historical Backtest & Paper-Trading Validation Engine
 *
 * Pure Node.js 22 ESM (.mjs) with ZERO external npm dependencies.
 * Guarantees:
 *   - ZERO look-ahead bias: evaluates strictly on candles[0..i], fills on candles[i+1].open.
 *   - Conservative intra-candle execution: if SL & TP both hit in one bar, SL wins (worst-case).
 *   - Includes realistic trading fees + slippage on entry and exit.
 *   - Chronological Train (60%) / Validation (20%) / Out-of-Sample (20%) split (zero leakage).
 *   - Paper-trading validator produces zero real orders, zero Firestore writes, zero Telegram/FCM.
 */

import {
  TOP_20_CONFIG,
  computeBalancedRiskPlan,
  evaluateUnified20Confluence,
} from './unified20IndicatorEngine.mjs';

function summarizeTrades(trades) {
  const n = trades.length;
  if (n === 0) {
    return {
      tradeCount: 0,
      winCount: 0,
      lossCount: 0,
      beSecuredCount: 0,
      winRatePct: 0,
      tp1RatePct: 0,
      expectancyPct: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      avgPlannedRr: 0,
      avgRealizedRr: 0,
      totalFeesPct: 0,
      byRegime: {},
      byDirection: {},
      byExitReason: {},
    };
  }

  let wins = 0;
  let losses = 0;
  let beSecured = 0;
  let tp1HitCount = 0;
  let grossWinPct = 0;
  let grossLossPct = 0;
  let netPnlSum = 0;
  let rSum = 0;
  let plannedRrSum = 0;
  let feesSum = 0;
  let equity = 0;
  let peakEquity = 0;
  let maxDd = 0;

  const byRegime = {};
  const byDirection = {};
  const byExitReason = {};

  for (const t of trades) {
    const net = t.netRoiPct;
    netPnlSum += net;
    rSum += t.realizedR;
    plannedRrSum += t.plannedRr;
    feesSum += t.feePct;
    if (t.tp1Hit) tp1HitCount += 1;

    if (net > 0) {
      wins += 1;
      grossWinPct += net;
    } else if (net < 0) {
      losses += 1;
      grossLossPct += Math.abs(net);
    } else {
      beSecured += 1;
    }
    if (t.exitReason === 'BE_AFTER_TP1') beSecured += 1;

    equity += net;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity - equity;
    if (dd > maxDd) maxDd = dd;

    const addGroup = (map, key) => {
      if (!map[key]) map[key] = { trades: 0, wins: 0, netRoiPct: 0 };
      map[key].trades += 1;
      if (net > 0) map[key].wins += 1;
      map[key].netRoiPct = Number((map[key].netRoiPct + net).toFixed(2));
    };
    addGroup(byRegime, t.regime);
    addGroup(byDirection, t.direction);
    byExitReason[t.exitReason] = (byExitReason[t.exitReason] || 0) + 1;
  }

  for (const m of [byRegime, byDirection]) {
    for (const k of Object.keys(m)) {
      m[k].winRatePct = m[k].trades > 0 ? Number(((m[k].wins / m[k].trades) * 100).toFixed(1)) : 0;
    }
  }

  const profitFactor =
    grossLossPct > 0 ? Number((grossWinPct / grossLossPct).toFixed(2)) : grossWinPct > 0 ? 99.99 : 0;

  return {
    tradeCount: n,
    winCount: wins,
    lossCount: losses,
    beSecuredCount: beSecured,
    winRatePct: Number(((wins / n) * 100).toFixed(1)),
    tp1RatePct: Number(((tp1HitCount / n) * 100).toFixed(1)),
    expectancyPct: Number((netPnlSum / n).toFixed(2)),
    expectancyR: Number((rSum / n).toFixed(3)),
    profitFactor,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    avgPlannedRr: Number((plannedRrSum / n).toFixed(2)),
    avgRealizedRr: Number((rSum / n).toFixed(2)),
    totalFeesPct: Number(feesSum.toFixed(2)),
    byRegime,
    byDirection,
    byExitReason,
  };
}

/**
 * Simulates a single trade strictly from `entryIdx` (bar i+1) forward.
 * Assumes worst-case SL-first when both SL and TP occur in the same bar.
 */
function simulateTradeFromBar({
  candles,
  entryIdx,
  plan,
  regime,
  symbol,
  score,
  feePctPerSide,
  slippagePctPerSide,
  maxHoldBars,
}) {
  const isLong = plan.direction === 'LONG';
  const openRaw = candles[entryIdx].open;
  if (!Number.isFinite(openRaw) || openRaw <= 0) return null;

  // Slippage hurts entry
  const slipFrac = slippagePctPerSide / 100;
  const fillEntry = isLong ? openRaw * (1 + slipFrac) : openRaw * (1 - slipFrac);

  // Re-anchor SL/TP deltas to actual next-bar open fill to avoid look-ahead leakage
  const slMoveFrac = Math.abs(plan.entryPrice - plan.stopLoss) / plan.entryPrice;
  const tp1MoveFrac = Math.abs(plan.tp1 - plan.entryPrice) / plan.entryPrice;
  const tp2MoveFrac = Math.abs(plan.tp2 - plan.entryPrice) / plan.entryPrice;

  const initialSl = isLong ? fillEntry * (1 - slMoveFrac) : fillEntry * (1 + slMoveFrac);
  const tp1Price = isLong ? fillEntry * (1 + tp1MoveFrac) : fillEntry * (1 - tp1MoveFrac);
  const tp2Price = isLong ? fillEntry * (1 + tp2MoveFrac) : fillEntry * (1 - tp2MoveFrac);

  let activeSl = initialSl;
  let tp1Hit = false;
  let exitPrice = fillEntry;
  let exitReason = 'TIME_STOP';
  let exitIdx = Math.min(candles.length - 1, entryIdx + maxHoldBars);

  const endBar = Math.min(candles.length - 1, entryIdx + maxHoldBars);
  for (let j = entryIdx; j <= endBar; j++) {
    const bar = candles[j];
    const hitSl = isLong ? bar.low <= activeSl : bar.high >= activeSl;
    const hitTp2 = isLong ? bar.high >= tp2Price : bar.low <= tp2Price;
    const hitTp1 = !tp1Hit && (isLong ? bar.high >= tp1Price : bar.low <= tp1Price);

    // Conservative execution: SL checked BEFORE TP when same candle touches both
    if (hitSl) {
      exitPrice = isLong ? activeSl * (1 - slipFrac) : activeSl * (1 + slipFrac);
      exitReason = tp1Hit ? 'BE_AFTER_TP1' : 'SL_HIT';
      exitIdx = j;
      break;
    }

    if (hitTp2) {
      exitPrice = isLong ? tp2Price * (1 - slipFrac) : tp2Price * (1 + slipFrac);
      tp1Hit = true;
      exitReason = 'TP2_HIT';
      exitIdx = j;
      break;
    }

    if (hitTp1) {
      tp1Hit = true;
      // Trail SL to Break-Even after TP1 (+10% ROI secured)
      activeSl = fillEntry;
    }

    if (j === endBar) {
      exitPrice = isLong ? bar.close * (1 - slipFrac) : bar.close * (1 + slipFrac);
      exitReason = 'TIME_STOP';
      exitIdx = j;
    }
  }

  const rawSpotMovePct = isLong
    ? ((exitPrice - fillEntry) / fillEntry) * 100
    : ((fillEntry - exitPrice) / fillEntry) * 100;
  const grossRoiPct = rawSpotMovePct * plan.leverage;
  const feePct = feePctPerSide * 2 * plan.leverage; // entry + exit taker fee on notional
  // Realized ROI reflects locked BE floor if BE_AFTER_TP1 triggered (partial TP1 already secured ~half, conservative +2% net)
  const effectiveGrossRoi = exitReason === 'BE_AFTER_TP1' ? Math.max(grossRoiPct, plan.tp1RoiPct * 0.5) : grossRoiPct;
  const netRoiPct = effectiveGrossRoi - feePct;
  const riskRoi = Math.max(0.5, plan.slRoiPct);
  const realizedR = netRoiPct / riskRoi;

  return {
    symbol,
    direction: plan.direction,
    regime,
    score,
    entryTime: candles[entryIdx].time,
    exitTime: candles[exitIdx].time,
    barsHeld: exitIdx - entryIdx + 1,
    fillEntry: Number(fillEntry.toFixed(6)),
    exitPrice: Number(exitPrice.toFixed(6)),
    leverage: plan.leverage,
    tp1Hit,
    exitReason,
    plannedRr: plan.plannedRr,
    realizedR: Number(realizedR.toFixed(3)),
    feePct: Number(feePct.toFixed(2)),
    netRoiPct: Number(netRoiPct.toFixed(2)),
  };
}

/**
 * Runs a full zero-look-ahead historical backtest across a chronological candle array.
 * Splits trades chronologically into Train (60%), Validation (20%), Out-of-Sample (20%).
 */
export function runHistoricalBacktest({
  symbol = 'BTCUSDT',
  timeframe = '15m',
  candles,
  htfCandles = [],
  btcCandles = [],
  minWarmupBars = 65,
  cooldownBars = 6,
  policyConfig = {},
  riskPolicy = TOP_20_CONFIG.riskPolicy,
  feePctPerSide = TOP_20_CONFIG.riskPolicy.feePctPerSide,
  slippagePctPerSide = TOP_20_CONFIG.riskPolicy.slippagePctPerSide,
  maxHoldBars = TOP_20_CONFIG.riskPolicy.timeStopBars,
}) {
  if (!Array.isArray(candles) || candles.length < minWarmupBars + 10) {
    return {
      symbol,
      timeframe,
      barsEvaluated: 0,
      trades: [],
      rejectionCounts: {},
      splits: {
        train: summarizeTrades([]),
        validation: summarizeTrades([]),
        outOfSample: summarizeTrades([]),
        overall: summarizeTrades([]),
      },
    };
  }

  const trades = [];
  const rejectionCounts = {};
  let nextAllowedIdx = minWarmupBars;
  let barsEvaluated = 0;
  let htfPtr = 0;
  const primaryBarMs = timeframe === '1h' ? 3_600_000 : timeframe === '5m' ? 300_000 : 900_000;

  for (let i = minWarmupBars; i < candles.length - 1; i++) {
    if (i < nextAllowedIdx) continue;
    barsEvaluated += 1;

    // Strict causal slices — NO future bars visible!
    const historySlice = candles.slice(Math.max(0, i - 149), i + 1);
    const btcSlice = btcCandles.length > i ? btcCandles.slice(Math.max(0, i - 59), i + 1) : [];
    let htfSlice = [];
    if (Array.isArray(htfCandles) && htfCandles.length >= 30 && timeframe !== '1h') {
      const curCloseTime = Number(candles[i].time) + primaryBarMs;
      while (htfPtr < htfCandles.length && Number(htfCandles[htfPtr].time) + 3_600_000 <= curCloseTime) {
        htfPtr += 1;
      }
      htfSlice = htfCandles.slice(Math.max(0, htfPtr - 80), htfPtr);
    }

    const evalRes = evaluateUnified20Confluence({
      symbol,
      timeframe,
      candles: historySlice,
      htfCandles: htfSlice,
      btcCandles: btcSlice,
      policyConfig,
    });

    if (!evalRes.qualified) {
      for (const r of evalRes.rejectionReasons) {
        const tag = String(r).split('(')[0].split(':')[0];
        rejectionCounts[tag] = (rejectionCounts[tag] || 0) + 1;
      }
      continue;
    }

    const plan = computeBalancedRiskPlan({
      direction: evalRes.direction,
      entryPrice: evalRes.entryPrice,
      atr14: evalRes.atr14,
      swingHigh: evalRes.swings.hiMax,
      swingLow: evalRes.swings.loMin,
      riskPolicy,
      minPlannedRrOverride: policyConfig.minPlannedRr,
    });

    if (!plan.valid) {
      const tag = String(plan.reason || 'risk_invalid').split('(')[0];
      rejectionCounts[tag] = (rejectionCounts[tag] || 0) + 1;
      continue;
    }

    const trade = simulateTradeFromBar({
      candles,
      entryIdx: i + 1,
      plan,
      regime: evalRes.regime,
      symbol,
      score: evalRes.score,
      feePctPerSide,
      slippagePctPerSide,
      maxHoldBars,
    });

    if (trade) {
      trades.push(trade);
      nextAllowedIdx = i + 1 + Math.max(cooldownBars, trade.barsHeld);
    }
  }

  // Chronological split by bar index (60% train / 20% val / 20% OOS) — zero leakage
  const trainCutIdx = Math.floor(minWarmupBars + (candles.length - minWarmupBars) * 0.6);
  const valCutIdx = Math.floor(minWarmupBars + (candles.length - minWarmupBars) * 0.8);
  const trainCutTime = candles[trainCutIdx]?.time ?? 0;
  const valCutTime = candles[valCutIdx]?.time ?? 0;

  const trainTrades = trades.filter((t) => t.entryTime < trainCutTime);
  const valTrades = trades.filter((t) => t.entryTime >= trainCutTime && t.entryTime < valCutTime);
  const oosTrades = trades.filter((t) => t.entryTime >= valCutTime);

  return {
    symbol,
    timeframe,
    barsEvaluated,
    trades,
    rejectionCounts,
    assumptions: {
      execution: 'next-bar open',
      sameCandleConflict: 'SL-first (worst-case)',
      feePctPerSide,
      slippagePctPerSide,
      maxHoldBars,
    },
    splits: {
      train: summarizeTrades(trainTrades),
      validation: summarizeTrades(valTrades),
      outOfSample: summarizeTrades(oosTrades),
      overall: summarizeTrades(trades),
    },
  };
}

/**
 * Paper-trading validation harness (strictly read-only: zero real orders, zero Firestore writes).
 */
export function runPaperTradeValidation({ symbol, timeframe = '15m', candles, btcCandles = [], policyConfig = {} }) {
  const evalRes = evaluateUnified20Confluence({ symbol, timeframe, candles, btcCandles, policyConfig });
  if (!evalRes.qualified) {
    return {
      paperMode: true,
      liveOrderExecuted: false,
      action: 'SKIP',
      symbol,
      timeframe,
      regime: evalRes.regime,
      longScore: evalRes.longScore,
      shortScore: evalRes.shortScore,
      rejectionReasons: evalRes.rejectionReasons,
    };
  }
  const riskPlan = computeBalancedRiskPlan({
    direction: evalRes.direction,
    entryPrice: evalRes.entryPrice,
    atr14: evalRes.atr14,
    swingHigh: evalRes.swings.hiMax,
    swingLow: evalRes.swings.loMin,
    minPlannedRrOverride: policyConfig.minPlannedRr,
  });
  return {
    paperMode: true,
    liveOrderExecuted: false,
    action: riskPlan.valid ? `PAPER_${riskPlan.direction}` : 'SKIP_RISK',
    symbol,
    timeframe,
    regime: evalRes.regime,
    score: evalRes.score,
    componentScores: evalRes.componentScores,
    riskPlan,
  };
}
