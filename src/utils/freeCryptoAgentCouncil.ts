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
import { ProIndicatorsSnapshot } from './proIndicators';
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

    const counterBtcHard =
      isAlt &&
      ((isLong && btcTrendBias === 'BEAR' && (proIndicators.rsVsBtcPct ?? 0) < 1.2) ||
        (!isLong && btcTrendBias === 'BULL' && (proIndicators.rsVsBtcPct ?? 0) > -1.2));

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
        reason: `BTC regime is ${btcTrendBias} — blocking opposing ${direction} on ${baseCoin}.`,
      });
    } else if (isLong && fngScore !== null && fngScore >= 84) {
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
        score: alignedBtc ? 88 : 76,
        reason: alignedBtc
          ? `BTC regime (${btcTrendBias}) & RS alpha (${proIndicators.rsVsBtcPct !== null ? `${proIndicators.rsVsBtcPct >= 0 ? '+' : ''}${proIndicators.rsVsBtcPct}%` : 'OK'}) aligned.`
          : 'No macro lock or security threat; neutral BTC regime.',
      });
    }
  }

  // AGENT 2: Institutional Trend & HTF Structure Agent
  {
    const emaAligned =
      (isLong && report.emaAlignment === 'BULLISH') || (!isLong && report.emaAlignment === 'BEARISH');
    const hmaAligned = proIndicators.hmaBias === targetBias;
    const htf1h = report.advancedTech?.htfAlignment?.tf1hBias;
    const htfConflict = (isLong && htf1h === 'BEAR') || (!isLong && htf1h === 'BULL');
    const adxOk = report.adx14 >= 20 && (isLong ? report.diPlus14 > report.diMinus14 : report.diMinus14 > report.diPlus14);

    if (htfConflict) {
      vetoReasons.push(`1H Higher-Timeframe bias (${htf1h}) opposes ${direction}`);
      agents.push({
        id: 'agent_trend',
        name: 'Trend & HTF Architect',
        role: 'EMA / HMA / 1H MTF',
        verdict: 'VETO',
        score: 28,
        reason: `1H HTF structure is ${htf1h}; refusing counter-trend ${direction}.`,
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
    } else if ((emaAligned || hmaAligned) && report.adx14 >= 18) {
      agents.push({
        id: 'agent_trend',
        name: 'Trend & HTF Architect',
        role: 'EMA / HMA / 1H MTF',
        verdict: 'APPROVE',
        score: 76,
        reason: `Primary trend aligned (${emaAligned ? 'EMA' : 'HMA'}) with ADX ${report.adx14.toFixed(1)}.`,
      });
    } else {
      agents.push({
        id: 'agent_trend',
        name: 'Trend & HTF Architect',
        role: 'EMA / HMA / 1H MTF',
        verdict: 'NEUTRAL',
        score: 50,
        reason: `Mixed EMA/HMA slope or weak ADX (${report.adx14.toFixed(1)}).`,
      });
    }
  }

  // AGENT 3: Momentum & Anti-Chase Agent
  {
    const rsi = report.rsi14;
    const overextendedLong = isLong && (rsi > 69 || proIndicators.zScore20 > 2.15 || proIndicators.cci20 > 220);
    const overextendedShort = !isLong && (rsi < 31 || proIndicators.zScore20 < -2.15 || proIndicators.cci20 < -220);
    const wickTrap = proIndicators.priceActionBias === 'BLOCKED';
    const macdAligned = isLong ? report.macdHistogram >= 0 && report.macdRising : report.macdHistogram <= 0 && report.macdFalling;

    if (overextendedLong || overextendedShort) {
      vetoReasons.push(
        `Anti-Chase veto: RSI ${rsi.toFixed(1)}, Z-Score ${proIndicators.zScore20.toFixed(2)}, CCI ${proIndicators.cci20.toFixed(0)}`
      );
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'VETO',
        score: 22,
        reason: `Overextended entry (RSI ${rsi.toFixed(1)} · Z ${proIndicators.zScore20.toFixed(2)}) — chasing risk.`,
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
      macdAligned &&
      proIndicators.stochRsiBias !== 'BLOCKED' &&
      proIndicators.priceActionBias !== oppositeBias
    ) {
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'APPROVE',
        score: 88,
        reason: `Clean momentum (RSI ${rsi.toFixed(1)} · StochK ${proIndicators.stochRsiK} · Z ${proIndicators.zScore20.toFixed(2)}).`,
      });
    } else if (proIndicators.stochRsiBias === targetBias || proIndicators.cciBias === targetBias) {
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'APPROVE',
        score: 74,
        reason: `StochRSI/CCI momentum supports ${direction} without overextension.`,
      });
    } else {
      agents.push({
        id: 'agent_momentum',
        name: 'Momentum & Anti-Chase',
        role: 'RSI / StochRSI / Z-Score',
        verdict: 'NEUTRAL',
        score: 54,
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
      funding !== null && ((isLong && funding >= 0.06) || (!isLong && funding <= -0.06));
    const orderflowBlock =
      (isLong && orderflowReport?.blocksLong) || (!isLong && orderflowReport?.blocksShort);
    const heavyOpposingTaker =
      taker !== null && ((isLong && taker < 0.78) || (!isLong && taker > 1.28));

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
        reason: `Binance Taker ratio ${taker!.toFixed(2)} shows strong opposing market orders.`,
      });
    } else {
      let flowScore = 72;
      const notes: string[] = [];
      if (taker !== null) {
        if ((isLong && taker >= 1.03) || (!isLong && taker <= 0.97)) {
          flowScore += 10;
          notes.push(`Taker ${taker.toFixed(2)}`);
        }
      }
      if (whaleRatio !== null) {
        if ((isLong && whaleRatio >= 1.05) || (!isLong && whaleRatio <= 0.95)) {
          flowScore += 6;
          notes.push(`Whale L/S ${whaleRatio.toFixed(2)}`);
        }
      }
      if (obi !== null && ((isLong && obi >= 5) || (!isLong && obi <= -5))) {
        flowScore += 6;
        notes.push(`OBI ${obi >= 0 ? '+' : ''}${obi.toFixed(0)}%`);
      }
      if (report.volumeRatio >= 1.2) {
        flowScore += 6;
        notes.push(`Vol ${report.volumeRatio.toFixed(2)}x`);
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
    const choppy = proIndicators.isChoppyMarket && proIndicators.ker14 < 0.28;
    const deadVolume = report.volumeRatio < 0.9;
    const extremeAtr = report.atrPct > 3.8 || report.atrPct < 0.18;

    if (choppy) {
      vetoReasons.push(`Sideways Chop Regime (CHOP ${proIndicators.choppiness14} · KER ${proIndicators.ker14})`);
      agents.push({
        id: 'agent_regime',
        name: 'Regime & Chop Guard',
        role: 'CHOP 14 / KER 14 / ATR',
        verdict: 'VETO',
        score: 24,
        reason: `Choppy range detected (CHOP ${proIndicators.choppiness14} · KER ${proIndicators.ker14}) — high SL trap risk.`,
      });
    } else if (deadVolume) {
      vetoReasons.push(`Low volume confirmation (${report.volumeRatio.toFixed(2)}x avg)`);
      agents.push({
        id: 'agent_regime',
        name: 'Regime & Chop Guard',
        role: 'CHOP 14 / KER 14 / ATR',
        verdict: 'VETO',
        score: 30,
        reason: `Volume ${report.volumeRatio.toFixed(2)}x too weak for clean TP1 follow-through.`,
      });
    } else if (extremeAtr) {
      agents.push({
        id: 'agent_regime',
        name: 'Regime & Chop Guard',
        role: 'CHOP 14 / KER 14 / ATR',
        verdict: 'NEUTRAL',
        score: 52,
        reason: `ATR ${report.atrPct.toFixed(2)}% outside optimal volatility band (0.18%–3.8%).`,
      });
    } else {
      const score = proIndicators.choppiness14 < 50 && proIndicators.ker14 >= 0.35 ? 90 : 78;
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
    const strongConsensus = indicatorConfidence >= 72 && voteLead >= 5 && blockedVotes <= 1;

    if (blockedVotes >= 3) {
      vetoReasons.push(`${blockedVotes} indicator safety blocks active`);
      agents.push({
        id: 'agent_risk',
        name: 'Risk & Win-Rate Chief',
        role: 'All-Indicator Consensus',
        verdict: 'VETO',
        score: 25,
        reason: `${blockedVotes} pro indicators triggered hard safety blocks.`,
      });
    } else if (strongConsensus && report.corePillarsPassed >= 4) {
      agents.push({
        id: 'agent_risk',
        name: 'Risk & Win-Rate Chief',
        role: 'All-Indicator Consensus',
        verdict: 'APPROVE',
        score: Math.min(96, Math.round((indicatorConfidence + voteDominance) / 2)),
        reason: `${bullVotes}B/${bearVotes}S (${voteDominance}% dominance) · ${report.corePillarsPassed}/6 Core Pillars confirmed.`,
      });
    } else if (indicatorConfidence >= 68 && voteLead >= 3 && blockedVotes <= 2) {
      agents.push({
        id: 'agent_risk',
        name: 'Risk & Win-Rate Chief',
        role: 'All-Indicator Consensus',
        verdict: 'NEUTRAL',
        score: 64,
        reason: `Moderate consensus (${indicatorConfidence}% · lead ${voteLead}) — waiting for stronger confirmation.`,
      });
    } else {
      agents.push({
        id: 'agent_risk',
        name: 'Risk & Win-Rate Chief',
        role: 'All-Indicator Consensus',
        verdict: 'VETO',
        score: 35,
        reason: `Insufficient indicator alignment (${indicatorConfidence}% · ${bullVotes}B/${bearVotes}S).`,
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

  const isSniper = vetoes === 0 && approvals === 6 && consensusScore >= 82;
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
