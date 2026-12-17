/**
 * 100% Free Autonomous 6-Agent Crypto Quantitative Consensus Council
 *
 * Runs locally in milliseconds with ZERO paid API keys, combining:
 *  - All Pro Technical Indicators (EMA/HMA/Supertrend/Ichimoku/ADX/RSI/StochRSI/MACD/CCI/CHOP/KER/Z-Score/RS-BTC)
 *  - Orderflow & SMC Structure
 *  - Live Free Crypto Public APIs (Binance Futures Whale Positions, Taker Buy/Sell Flow, Funding, OI, OBI, Bybit/OKX, Fear & Greed, BTC Regime)
 *
 * A trade signal is ONLY approved when >= 5 of 6 Agents APPROVE, 0 Hard Vetoes trigger,
 * and the weighted consensus score reaches >= 74%.
 */

import { TechnicalConfluenceReport } from './technicalEngine';
import {
  evaluateClimaxExhaustionGate,
  evaluateMarketBreadthConflict,
  ProIndicatorsSnapshot,
} from './proIndicators';
import { FreeCryptoProIntel } from '../services/freeCryptoIntelApi';
import { OrderflowFootprintReport } from './orderflowFootprintEngine';
import { NewsSentinelSnapshot } from '../services/freeNewsEngine';

export interface FreeAgentVote {
  id: string;
  name: string;
  role: string;
  verdict: 'APPROVE' | 'NEUTRAL' | 'VETO';
  score: number; // 0 - 100
  reason: string;
}

export interface FreeAgentCouncilVerdict {
  approved: boolean;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  consensusScore: number; // 0 - 100
  approvals: number;
  vetoes: number;
  totalAgents: number;
  tier: 'SNIPER' | 'HIGH_PROBABILITY' | 'WAIT';
  agents: FreeAgentVote[];
  vetoReasons: string[];
  summary: string;
}

export function evaluateFreeCryptoAgentCouncil(params: {
  symbol: string;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  indicatorConfidence: number;
  bullVotes: number;
  bearVotes: number;
  blockedVotes: number;
  warnedAgainstCount?: number;
  supertrendWarned?: boolean;
  btcGuardWarned?: boolean;
  marketBreadthBullPct?: number | null;
  marketBreadthBearPct?: number | null;
  report: TechnicalConfluenceReport;
  proIndicators: ProIndicatorsSnapshot;
  orderflowReport?: OrderflowFootprintReport;
  proIntel?: FreeCryptoProIntel | null;
  newsSentinel?: NewsSentinelSnapshot | null;
  btcTrendBias?: 'BULL' | 'BEAR' | 'NEUTRAL';
}): FreeAgentCouncilVerdict {
  const {
    symbol,
    direction,
    indicatorConfidence,
    bullVotes,
    bearVotes,
    blockedVotes,
    warnedAgainstCount,
    supertrendWarned,
    btcGuardWarned,
    marketBreadthBullPct,
    marketBreadthBearPct,
    report,
    proIndicators,
    orderflowReport,
    proIntel,
    newsSentinel,
    btcTrendBias = 'NEUTRAL',
  } = params;

  if (direction === 'NEUTRAL') {
    return {
      approved: false,
      direction: 'NEUTRAL',
      consensusScore: 0,
      approvals: 0,
      vetoes: 1,
      totalAgents: 6,
      tier: 'WAIT',
      agents: [],
      vetoReasons: ['No clear directional bias across indicators.'],
      summary: 'Council on standby — awaiting directional consensus.',
    };
  }

  const isLong = direction === 'LONG';
  const targetBias = isLong ? 'BULLISH' : 'BEARISH';
  const oppositeBias = isLong ? 'BEARISH' : 'BULLISH';
  const agents: FreeAgentVote[] = [];
  const vetoReasons: string[] = [];

  // AGENT 1: Macro & BTC Regime Sentinel
  {
    const baseCoin = symbol.replace(/USDT$/, '');
    const securityAlert = Boolean(newsSentinel?.securityBlockedCoins?.[baseCoin]);
    const macroLock = Boolean(newsSentinel?.macroLockActive);
    const fngScore = newsSentinel?.fng?.score ?? null;
    const isAlt = symbol !== 'BTCUSDT';

    const btcGuard = report.advancedTech?.btcGuard;
    const isBtcDumpBlock = Boolean(
      btcGuard &&
        (btcGuard.regime === 'BTC_DUMP' ||
          /DUMP\s*BLOCK/i.test(btcGuard.label) ||
          btcGuard.blocksAltLong)
    );
    const btcGuardOpposes = Boolean(
      btcGuardWarned ||
        (isAlt &&
          btcGuard &&
          ((isLong && (isBtcDumpBlock || btcGuard.regime === 'BTC_BEAR')) ||
            (!isLong &&
              (btcGuard.blocksAltShort ||
                btcGuard.regime === 'BTC_PUMP' ||
                btcGuard.regime === 'BTC_BULL'))))
    );

    const breadthConflict = evaluateMarketBreadthConflict({
      direction,
      bullPct:
        marketBreadthBullPct ??
        report.marketBreadthBullPct ??
        report.advancedTech?.altBreadth?.altBreadthPct ??
        null,
      bearPct: marketBreadthBearPct,
    });

    const counterBtcHard =
      isAlt &&
      ((isLong && btcTrendBias === 'BEAR' && (proIndicators.rsVsBtcPct ?? 0) < 0.75) ||
        (!isLong && btcTrendBias === 'BULL' && (proIndicators.rsVsBtcPct ?? 0) > -0.75));

    if (macroLock) {
      vetoReasons.push('USD High-Impact Macro News Lock active');
      agents.push({
        id: 'agent_macro',
        name: 'Macro & BTC Sentinel',
        role: 'Macro / BTC Guard',
        verdict: 'VETO',
        score: 20,
        reason: 'High-impact USD macro event within ±30m window.',
      });
    } else if (breadthConflict.blocked) {
      vetoReasons.push(breadthConflict.reason || 'Market Breadth Conflict Guard veto');
      agents.push({
        id: 'agent_macro',
        name: 'Macro & BTC Sentinel',
        role: 'Macro / BTC Guard',
        verdict: 'VETO',
        score: 18,
        reason: breadthConflict.reason || `Market Breadth opposes ${direction}.`,
      });
    } else if (isLong && isBtcDumpBlock) {
      vetoReasons.push(
        `BTC Guard DUMP BLOCK active (${btcGuard?.detail || 'BTC dump'}) — all LONG signals strictly vetoed`
      );
      agents.push({
        id: 'agent_macro',
        name: 'Macro & BTC Sentinel',
        role: 'Macro / BTC Guard',
        verdict: 'VETO',
        score: 12,
        reason: `BTC Guard is in DUMP BLOCK status (${btcGuard?.label || 'BTC_DUMP'}) — all LONG signals blocked regardless of TA score.`,
      });
    } else if (btcGuardOpposes) {
      vetoReasons.push(
        `NO_TRADE / VETOED: BTC Correlation & Dominance Guard warned against ${direction} (${btcGuard?.label || 'BTC conflict'})`
      );
      agents.push({
        id: 'agent_macro',
        name: 'Macro & BTC Sentinel',
        role: 'Macro / BTC Guard',
        verdict: 'VETO',
        score: 20,
        reason: `BTC Correlation & Dominance Guard (${btcGuard?.label || 'Conflict'}) warned against ${direction}.`,
      });
    } else if (isLong && securityAlert) {
      vetoReasons.push(`Security/exploit alert active on ${baseCoin}`);
      agents.push({
        id: 'agent_macro',
        name: 'Macro & BTC Sentinel',
        role: 'Macro / BTC Guard',
        verdict: 'VETO',
        score: 15,
        reason: `Breaking security/delist alert detected on ${baseCoin}.`,
      });
    } else if (counterBtcHard) {
      vetoReasons.push(`Counter-BTC regime (${btcTrendBias}) without strong RS alpha`);
      agents.push({
        id: 'agent_macro',
        name: 'Macro & BTC Sentinel',
        role: 'Macro / BTC Guard',
        verdict: 'VETO',
        score: 30,
        reason: `Strong BTC ${btcTrendBias} trend (≥0.9% swing) opposes ${direction} on ${baseCoin}.`,
      });
    } else if (isLong && fngScore !== null && fngScore >= 88) {
      agents.push({
        id: 'agent_macro',
        name: 'Macro & BTC Sentinel',
        role: 'Macro / BTC Guard',
        verdict: 'NEUTRAL',
        score: 58,
        reason: `Extreme Greed (${fngScore}/100) — elevated long pullback risk.`,
      });
    } else {
      const alignedBtc =
        !isAlt ||
        (isLong && btcTrendBias === 'BULL') ||
        (!isLong && btcTrendBias === 'BEAR') ||
        proIndicators.rsVsBtcBias === targetBias;
      agents.push({
        id: 'agent_macro',
        name: 'Macro & BTC Sentinel',
        role: 'Macro / BTC Guard',
        verdict: 'APPROVE',
        score: alignedBtc ? 88 : 78,
        reason: alignedBtc
          ? `BTC regime (${btcTrendBias}) & RS alpha (${proIndicators.rsVsBtcPct !== null ? `${proIndicators.rsVsBtcPct >= 0 ? '+' : ''}${proIndicators.rsVsBtcPct}%` : 'OK'}) aligned.`
          : 'No macro lock or security threat; clean BTC backdrop.',
      });
    }
  }

  // AGENT 2: Institutional Trend & HTF Structure Agent
  {
    const emaAligned =
      (isLong && report.emaAlignment === 'BULLISH') || (!isLong && report.emaAlignment === 'BEARISH');
    const hmaAligned = proIndicators.hmaBias === targetBias;
    const htf1h = report.advancedTech?.htfAlignment?.tf1hBias;
    const htf4h = report.advancedTech?.htfAlignment?.tf4hBias;
    const isHigherTfChart = report.timeframe === '4h' || report.timeframe === '1d';
    const htfConflict = isHigherTfChart
      ? (isLong && htf1h === 'BEAR' && htf4h === 'BEAR') || (!isLong && htf1h === 'BULL' && htf4h === 'BULL')
      : (isLong && htf1h === 'BEAR') || (!isLong && htf1h === 'BULL');
    const adxOk = report.adx14 >= 17 && (isLong ? report.diPlus14 >= report.diMinus14 : report.diMinus14 >= report.diPlus14);

    const supertrendDir = report.advancedTech?.supertrend?.direction;
    const supertrendOpposes = Boolean(
      supertrendWarned ||
        (supertrendDir &&
          ((isLong && supertrendDir !== 'BULLISH') || (!isLong && supertrendDir !== 'BEARISH')))
    );

    if (supertrendOpposes) {
      vetoReasons.push(`NO_TRADE / VETOED: Supertrend(10,3) (${supertrendDir || 'OPPOSING'}) warns against ${direction}`);
      agents.push({
        id: 'agent_trend',
        name: 'Trend & HTF Architect',
        role: 'EMA / HMA / 1H MTF',
        verdict: 'VETO',
        score: 22,
        reason: `Supertrend(10,3) is ${supertrendDir || 'opposing'}; strictly refusing counter-Supertrend ${direction}.`,
      });
    } else if (htfConflict) {
      vetoReasons.push(`1H Higher-Timeframe bias (${htf1h}) opposes ${direction}`);
      agents.push({
        id: 'agent_trend',
        name: 'Trend & HTF Architect',
        role: 'EMA / HMA / 1H MTF',
        verdict: 'VETO',
        score: 28,
        reason: `Higher-timeframe 1H structure is ${htf1h}; refusing counter-trend ${direction}.`,
      });
    } else if (emaAligned && hmaAligned && adxOk) {
      agents.push({
        id: 'agent_trend',
        name: 'Trend & HTF Architect',
        role: 'EMA / HMA / 1H MTF',
        verdict: 'APPROVE',
        score: 92,
        reason: `EMA Ribbon + HMA(21/55) + ADX ${report.adx14.toFixed(1)} aligned ${direction}.`,
      });
    } else if ((emaAligned || hmaAligned) && report.adx14 >= 15) {
      agents.push({
        id: 'agent_trend',
        name: 'Trend & HTF Architect',
        role: 'EMA / HMA / 1H MTF',
        verdict: 'APPROVE',
        score: 78,
        reason: `Primary trend aligned (${emaAligned ? 'EMA' : 'HMA'}) with ADX ${report.adx14.toFixed(1)}.`,
      });
    } else {
      agents.push({
        id: 'agent_trend',
        name: 'Trend & HTF Architect',
        role: 'EMA / HMA / 1H MTF',
        verdict: 'NEUTRAL',
        score: 54,
        reason: `Mixed EMA/HMA slope or developing ADX (${report.adx14.toFixed(1)}).`,
      });
    }
  }

  // AGENT 3: Momentum & Anti-Chase Agent
  {
    const rsi = report.rsi14;
    const climaxGate = evaluateClimaxExhaustionGate({
      direction,
      rsi14: rsi,
      mfi14: proIndicators.mfi14,
      cci20: proIndicators.cci20,
      williamsR14: proIndicators.williamsR14,
      stochRsiK: proIndicators.stochRsiK,
      volumeRatio: report.volumeRatio,
    });
    const overextendedLong = isLong && (rsi > 76 || proIndicators.zScore20 > 2.6 || proIndicators.cci20 > 245);
    const overextendedShort = !isLong && (rsi < 24 || proIndicators.zScore20 < -2.6 || proIndicators.cci20 < -245);
    const wickTrap = proIndicators.priceActionBias === 'BLOCKED';
    const macdAligned = isLong ? report.macdHistogram >= 0 && report.macdRising : report.macdHistogram <= 0 && report.macdFalling;
    const oscAligned =
      proIndicators.stochRsiBias === targetBias ||
      proIndicators.cciBias === targetBias ||
      proIndicators.williamsBias === targetBias;

    if (climaxGate.blocked) {
      vetoReasons.push(climaxGate.reason || 'CLIMAX_EXHAUSTION_BLOCKED');
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'VETO',
        score: 18,
        reason: climaxGate.reason || 'CLIMAX_EXHAUSTION_BLOCKED: multi-oscillator climax on >=2.0x volume.',
      });
    } else if (overextendedLong || overextendedShort) {
      vetoReasons.push(
        `Anti-Chase veto: RSI ${rsi.toFixed(1)}, Z-Score ${proIndicators.zScore20.toFixed(2)}, CCI ${proIndicators.cci20.toFixed(0)}`
      );
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'VETO',
        score: 22,
        reason: `Extreme climax entry (RSI ${rsi.toFixed(1)} · Z ${proIndicators.zScore20.toFixed(2)} · CCI ${proIndicators.cci20.toFixed(0)}) — chasing risk.`,
      });
    } else if (wickTrap) {
      vetoReasons.push(`Rejection candle veto (${proIndicators.priceActionLabel})`);
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'VETO',
        score: 30,
        reason: `${proIndicators.priceActionLabel} warns of immediate reversal.`,
      });
    } else if (
      (macdAligned || oscAligned) &&
      proIndicators.stochRsiBias !== 'BLOCKED' &&
      proIndicators.priceActionBias !== oppositeBias
    ) {
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'APPROVE',
        score: macdAligned ? 88 : 78,
        reason: `Clean momentum (RSI ${rsi.toFixed(1)} · StochK ${proIndicators.stochRsiK} · Z ${proIndicators.zScore20.toFixed(2)}).`,
      });
    } else {
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'NEUTRAL',
        score: 56,
        reason: `Momentum slope cooling (RSI ${rsi.toFixed(1)} · MACD ${report.macdStateLabel}).`,
      });
    }
  }

  // AGENT 4: Whale, Orderflow & Free-API Derivatives Agent
  {
    const taker = proIntel?.takerBuySellRatio ?? null;
    const funding = proIntel?.fundingRatePct ?? null;
    const obi = proIntel?.obiPct ?? null;
    const whaleRatio = proIntel?.whaleLongShortRatio ?? null;

    const crowdedFundingVeto =
      funding !== null && ((isLong && funding >= 0.08) || (!isLong && funding <= -0.08));
    const orderflowBlock =
      (isLong && orderflowReport?.blocksLong) || (!isLong && orderflowReport?.blocksShort);
    const heavyOpposingTaker =
      taker !== null && ((isLong && taker < 0.72) || (!isLong && taker > 1.38));

    if (crowdedFundingVeto) {
      vetoReasons.push(`Extreme crowded funding (${funding!.toFixed(3)}%) squeeze risk`);
      agents.push({
        id: 'agent_whale',
        name: 'Whale & Orderflow Desk',
        role: 'Free Derivatives & Flow APIs',
        verdict: 'VETO',
        score: 25,
        reason: `Extreme funding ${funding!.toFixed(3)}% signals crowded ${direction} squeeze trap.`,
      });
    } else if (orderflowBlock) {
      vetoReasons.push(orderflowReport?.blockReason || 'Orderflow delta divergence block');
      agents.push({
        id: 'agent_whale',
        name: 'Whale & Orderflow Desk',
        role: 'Free Derivatives & Flow APIs',
        verdict: 'VETO',
        score: 26,
        reason: orderflowReport?.blockReason || 'Aggressive orderflow opposes direction.',
      });
    } else if (heavyOpposingTaker) {
      vetoReasons.push(`Aggressive Taker Buy/Sell ratio (${taker!.toFixed(2)}) opposes ${direction}`);
      agents.push({
        id: 'agent_whale',
        name: 'Whale & Orderflow Desk',
        role: 'Free Derivatives & Flow APIs',
        verdict: 'VETO',
        score: 32,
        reason: `Binance Taker ratio ${taker!.toFixed(2)} shows heavy opposing market orders.`,
      });
    } else {
      let flowScore = 74;
      const notes: string[] = [];
      if (taker !== null && ((isLong && taker >= 1.02) || (!isLong && taker <= 0.98))) {
        flowScore += 8;
        notes.push(`Taker ${taker.toFixed(2)}`);
      }
      if (whaleRatio !== null && ((isLong && whaleRatio >= 1.04) || (!isLong && whaleRatio <= 0.96))) {
        flowScore += 6;
        notes.push(`Whale L/S ${whaleRatio.toFixed(2)}`);
      }
      if (obi !== null && ((isLong && obi >= 4) || (!isLong && obi <= -4))) {
        flowScore += 6;
        notes.push(`OBI ${obi >= 0 ? '+' : ''}${obi.toFixed(0)}%`);
      }
      if (orderflowReport?.deltaRiverSlope === targetBias || orderflowReport?.bias === targetBias) {
        flowScore += 5;
        notes.push(`Delta ${orderflowReport.deltaRiverSlope}`);
      }
      if (report.volumeRatio >= 1.1) {
        flowScore += 4;
        notes.push(`Vol ${report.volumeRatio.toFixed(2)}x`);
      }
      const vwapAligned = (isLong && report.aboveVwap) || (!isLong && !report.aboveVwap);
      const hasAnyOpposingFlow =
        (orderflowReport?.bias === oppositeBias && !vwapAligned) ||
        (taker !== null && ((isLong && taker < 0.88) || (!isLong && taker > 1.14)));
      if (hasAnyOpposingFlow) {
        flowScore = Math.min(flowScore, 68);
      }
      const clamped = Math.min(96, flowScore);
      agents.push({
        id: 'agent_whale',
        name: 'Whale & Orderflow Desk',
        role: 'Free Derivatives & Flow APIs',
        verdict: clamped >= 74 ? 'APPROVE' : 'NEUTRAL',
        score: clamped,
        reason:
          notes.length > 0
            ? `Live flow confirmed: ${notes.join(' · ')}.`
            : `Orderflow & VWAP (${report.aboveVwap ? 'Above' : 'Below'}) clean.`,
      });
    }
  }

  // AGENT 5: Volatility & Chop-Regime Filter Agent
  {
    const choppy = proIndicators.choppiness14 >= 62 && proIndicators.ker14 < 0.24;
    const deadVolume = report.volumeRatio < 0.5;
    const lowVolume = report.volumeRatio >= 0.5 && report.volumeRatio < 0.72;
    const extremeAtr = report.atrPct > 5.0 || report.atrPct < 0.14;

    if (choppy) {
      vetoReasons.push(`Sideways Chop Regime (CHOP ${proIndicators.choppiness14} · KER ${proIndicators.ker14})`);
      agents.push({
        id: 'agent_regime',
        name: 'Regime & Chop Guard',
        role: 'CHOP 14 / KER 14 / ATR',
        verdict: 'VETO',
        score: 24,
        reason: `Sideways chop detected (CHOP ${proIndicators.choppiness14} · KER ${proIndicators.ker14}) — elevated SL sweep risk.`,
      });
    } else if (deadVolume) {
      vetoReasons.push(`Illiquid dead volume (${report.volumeRatio.toFixed(2)}x avg < 0.50x)`);
      agents.push({
        id: 'agent_regime',
        name: 'Regime & Chop Guard',
        role: 'CHOP 14 / KER 14 / ATR',
        verdict: 'VETO',
        score: 30,
        reason: `Volume ${report.volumeRatio.toFixed(2)}x below 0.50x minimum liquidity floor.`,
      });
    } else if (lowVolume || extremeAtr) {
      agents.push({
        id: 'agent_regime',
        name: 'Regime & Chop Guard',
        role: 'CHOP 14 / KER 14 / ATR',
        verdict: 'NEUTRAL',
        score: 58,
        reason: lowVolume
          ? `Volume ${report.volumeRatio.toFixed(2)}x moderate — awaiting expansion above 0.72x.`
          : `ATR ${report.atrPct.toFixed(2)}% outside optimal volatility band (0.14%–5.0%).`,
      });
    } else {
      const score = proIndicators.choppiness14 < 53 && proIndicators.ker14 >= 0.3 ? 90 : 80;
      agents.push({
        id: 'agent_regime',
        name: 'Regime & Chop Guard',
        role: 'CHOP 14 / KER 14 / ATR',
        verdict: 'APPROVE',
        score,
        reason: `Trending regime (CHOP ${proIndicators.choppiness14} · KER ${proIndicators.ker14} · ATR ${report.atrPct.toFixed(2)}%).`,
      });
    }
  }

  // AGENT 6: Risk & TP1 Win-Probability Chief Agent
  {
    const voteLead = Math.abs(bullVotes - bearVotes);
    const totalVotes = Math.max(1, bullVotes + bearVotes);
    const voteDominance = Math.round((Math.max(bullVotes, bearVotes) / totalVotes) * 100);
    const effectiveWarnedCount =
      typeof warnedAgainstCount === 'number'
        ? warnedAgainstCount
        : (isLong ? bearVotes : bullVotes) + blockedVotes;
    const strongConsensus =
      indicatorConfidence >= 72 &&
      voteLead >= 4 &&
      blockedVotes <= 2 &&
      effectiveWarnedCount < 3 &&
      (report.corePillarsPassed >= 3 || indicatorConfidence >= 76);

    if (effectiveWarnedCount >= 3 || blockedVotes >= 3) {
      vetoReasons.push(
        `NO_TRADE / VETOED: ${effectiveWarnedCount} active indicators warned against ${direction} (limit < 3)`
      );
      agents.push({
        id: 'agent_risk',
        name: 'Risk & Win-Rate Chief',
        role: 'All-Indicator Consensus',
        verdict: 'VETO',
        score: 20,
        reason: `NO_TRADE / VETOED: ${effectiveWarnedCount} active indicators warned against ${direction} (${blockedVotes} hard blocks).`,
      });
    } else if (strongConsensus) {
      agents.push({
        id: 'agent_risk',
        name: 'Risk & Win-Rate Chief',
        role: 'All-Indicator Consensus',
        verdict: 'APPROVE',
        score: Math.min(96, Math.round((indicatorConfidence + voteDominance) / 2)),
        reason: `${bullVotes}B/${bearVotes}S (${voteDominance}% dominance) · ${report.corePillarsPassed}/6 Core Pillars confirmed.`,
      });
    } else if (indicatorConfidence >= 65 && voteLead >= 2 && blockedVotes <= 2) {
      agents.push({
        id: 'agent_risk',
        name: 'Risk & Win-Rate Chief',
        role: 'All-Indicator Consensus',
        verdict: 'NEUTRAL',
        score: 64,
        reason: `Moderate consensus (${indicatorConfidence}% · lead ${voteLead}) — waiting for ≥72% & lead ≥4.`,
      });
    } else {
      agents.push({
        id: 'agent_risk',
        name: 'Risk & Win-Rate Chief',
        role: 'All-Indicator Consensus',
        verdict: 'VETO',
        score: 35,
        reason: `Low indicator alignment (${indicatorConfidence}% · ${bullVotes}B/${bearVotes}S).`,
      });
      vetoReasons.push(`Low indicator alignment (${indicatorConfidence}%)`);
    }
  }

  const approvals = agents.filter((a) => a.verdict === 'APPROVE').length;
  const vetoes = agents.filter((a) => a.verdict === 'VETO').length;
  const avgAgentScore = Math.round(agents.reduce((s, a) => s + a.score, 0) / agents.length);
  const consensusScore = Math.max(
    0,
    Math.min(98, Math.round(avgAgentScore * 0.65 + indicatorConfidence * 0.35 - vetoes * 14))
  );

  const isSniper = vetoes === 0 && approvals === 6 && consensusScore >= 80;
  const isHighProb = vetoes === 0 && approvals >= 5 && consensusScore >= 74;
  const approved = isSniper || isHighProb;
  const tier: 'SNIPER' | 'HIGH_PROBABILITY' | 'WAIT' = isSniper
    ? 'SNIPER'
    : isHighProb
    ? 'HIGH_PROBABILITY'
    : 'WAIT';

  const summary = approved
    ? `${approvals}/6 Free Agents APPROVED ${direction} (${consensusScore}% Consensus)`
    : vetoes > 0
    ? `${vetoes} Agent Veto (${vetoReasons[0] || 'Risk Filter'})`
    : `${approvals}/6 Agents aligned — waiting for ≥5/6 confirmation`;

  return {
    approved,
    direction,
    consensusScore,
    approvals,
    vetoes,
    totalAgents: 6,
    tier,
    agents,
    vetoReasons,
    summary,
  };
}
