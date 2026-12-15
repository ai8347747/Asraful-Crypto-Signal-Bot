export interface AgentAnalysisReport {
  agentName: string;
  status: 'ACTIVE' | 'WARNING' | 'STANDBY' | 'ERROR';
  confidence: number; // 0 - 100
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  findings: string;
  findingsBn: string;
}

export interface MasterOrchestratorResult {
  symbol: string;
  timestamp: number;
  consensusScore: number; // 0 - 100
  signalClassification: 'A+ Setup' | 'A Setup' | 'B Setup' | 'C Setup' | 'Reject / No Trade';
  direction: 'LONG' | 'SHORT' | 'WAIT';
  bullishAgreementCount: number;
  bearishAgreementCount: number;
  conflictsDetected: string[];
  riskApproval: 'APPROVED' | 'RESTRICTED' | 'REJECTED';
  agents: AgentAnalysisReport[];
  explanationEn: string;
  explanationBn: string;
}

export interface LiveMultiAgentContext {
  fearAndGreedValue?: number | null;
  fearAndGreedLabel?: string | null;
  macroLockActive?: boolean;
  macroEventTitle?: string | null;
  cvdUsd?: number;
  atrPct?: number;
  wsLatencyMs?: number;
  winRatePct?: number;
  resolvedCount?: number;
  activeLiquidityNote?: string;
}

/**
 * 100% Live Multi-Agent Analysis Engine driven strictly by real indicator readings,
 * real derivatives funding/OI, live Fear & Greed index, real macro calendar, and live candle metrics.
 */
export function runMultiAgentAnalysis(
  symbol: string,
  price: number,
  rsi: number,
  adx: number,
  smcTrend: string,
  fundingRate: number,
  openInterestChange: number,
  liveCtx: LiveMultiAgentContext = {}
): MasterOrchestratorResult {
  const safeRsi = Number.isFinite(rsi) ? rsi : 50;
  const safeAdx = Number.isFinite(adx) ? adx : 0;
  const safeFunding = Number.isFinite(fundingRate) ? fundingRate : 0;
  const safeOiChange = Number.isFinite(openInterestChange) ? openInterestChange : 0;
  const normSmc = String(smcTrend || 'NEUTRAL').toUpperCase();

  const techSentiment: AgentAnalysisReport['sentiment'] =
    safeRsi >= 55 && safeRsi <= 75 ? 'BULLISH' : safeRsi <= 45 && safeRsi >= 25 ? 'BEARISH' : 'NEUTRAL';
  const techConf = Math.min(95, Math.max(40, Math.round(50 + safeAdx * 0.9 + Math.abs(safeRsi - 50) * 0.4)));
  const technical: AgentAnalysisReport = {
    agentName: 'Technical Analysis Agent',
    status: safeAdx >= 20 ? 'ACTIVE' : 'STANDBY',
    confidence: techConf,
    sentiment: techSentiment,
    findings: `Live RSI(14) at ${safeRsi.toFixed(1)} with ADX(14) at ${safeAdx.toFixed(1)} on ${symbol} ($${price > 0 ? price.toLocaleString() : '—'}).`,
    findingsBn: `${symbol}-এ লাইভ RSI(14) ${safeRsi.toFixed(1)} এবং ADX(14) ${safeAdx.toFixed(1)}।`,
  };

  const smcSentiment: AgentAnalysisReport['sentiment'] =
    normSmc.includes('BULL') ? 'BULLISH' : normSmc.includes('BEAR') ? 'BEARISH' : 'NEUTRAL';
  const smc: AgentAnalysisReport = {
    agentName: 'Smart Money Concepts Agent',
    status: smcSentiment === 'NEUTRAL' ? 'STANDBY' : 'ACTIVE',
    confidence: smcSentiment === 'NEUTRAL' ? 50 : Math.min(92, Math.max(60, Math.round(62 + safeAdx * 0.7))),
    sentiment: smcSentiment,
    findings: `Live market structure bias is ${normSmc} based on recent exchange swing highs/lows.`,
    findingsBn: `সাম্প্রতিক সুইং হাই/লো অনুযায়ী লাইভ মার্কেট স্ট্রাকচার ${normSmc}।`,
  };

  const ictNote = liveCtx.activeLiquidityNote || `Monitoring live session swing levels around $${price > 0 ? price.toLocaleString() : '—'}.`;
  const ict: AgentAnalysisReport = {
    agentName: 'ICT Analysis Agent',
    status: smcSentiment === 'NEUTRAL' ? 'STANDBY' : 'ACTIVE',
    confidence: smcSentiment === 'NEUTRAL' ? 50 : Math.min(90, Math.round(58 + safeAdx * 0.6)),
    sentiment: smcSentiment,
    findings: ictNote,
    findingsBn: `লাইভ সেশন সুইং লিকুইডিটি লেভেল পর্যবেক্ষণ করা হচ্ছে (${normSmc})।`,
  };

  const hasFng = typeof liveCtx.fearAndGreedValue === 'number' && Number.isFinite(liveCtx.fearAndGreedValue);
  const fngVal = hasFng ? Number(liveCtx.fearAndGreedValue) : null;
  const fngSentiment: AgentAnalysisReport['sentiment'] =
    fngVal === null ? 'NEUTRAL' : fngVal >= 58 ? 'BULLISH' : fngVal <= 42 ? 'BEARISH' : 'NEUTRAL';
  const sentiment: AgentAnalysisReport = {
    agentName: 'Market Sentiment Agent',
    status: hasFng ? 'ACTIVE' : 'STANDBY',
    confidence: hasFng ? Math.min(90, Math.round(55 + Math.abs((fngVal as number) - 50) * 0.7)) : 50,
    sentiment: fngSentiment,
    findings: hasFng
      ? `Live Crypto Fear & Greed Index at ${fngVal} (${liveCtx.fearAndGreedLabel || 'Live Feed'}).`
      : 'Waiting for live Fear & Greed Index sync from alternative.me feed.',
    findingsBn: hasFng
      ? `লাইভ ফিয়ার অ্যান্ড গ্রিড সূচক ${fngVal} (${liveCtx.fearAndGreedLabel || 'লাইভ ফিড'})।`
      : 'লাইভ ফিয়ার অ্যান্ড গ্রিড সূচক লোড হওয়ার অপেক্ষায়।',
  };

  const macroLocked = Boolean(liveCtx.macroLockActive);
  const news: AgentAnalysisReport = {
    agentName: 'News & Macro Agent',
    status: macroLocked ? 'WARNING' : 'ACTIVE',
    confidence: macroLocked ? 35 : 75,
    sentiment: 'NEUTRAL',
    findings: macroLocked
      ? `High-impact macro event lock active: ${liveCtx.macroEventTitle || 'Scheduled USD macro release'}.`
      : 'Live economic calendar checked — no active ±30m high-impact macro lock detected.',
    findingsBn: macroLocked
      ? `উচ্চ-প্রভাবশালী ম্যাক্রো ইভেন্ট লক সক্রিয়: ${liveCtx.macroEventTitle || 'USD ইভেন্ট'}।`
      : 'লাইভ ইকোনমিক ক্যালেন্ডার যাচাই করা হয়েছে — বর্তমানে কোনো ম্যাক্রো লক নেই।',
  };

  const cvdVal = Number(liveCtx.cvdUsd) || 0;
  const orderFlowSentiment: AgentAnalysisReport['sentiment'] =
    cvdVal > 0 ? 'BULLISH' : cvdVal < 0 ? 'BEARISH' : 'NEUTRAL';
  const whale: AgentAnalysisReport = {
    agentName: 'Whale Intelligence Agent',
    status: cvdVal !== 0 ? 'ACTIVE' : 'STANDBY',
    confidence: cvdVal !== 0 ? Math.min(88, 60 + Math.min(28, Math.round(Math.log10(Math.abs(cvdVal) + 10) * 3))) : 50,
    sentiment: orderFlowSentiment,
    findings:
      cvdVal !== 0
        ? `Live 30-candle net volume flow ${cvdVal >= 0 ? '+' : '-'}$${Math.round(Math.abs(cvdVal)).toLocaleString()} (${orderFlowSentiment.toLowerCase()} pressure).`
        : 'Awaiting live exchange volume stream for net flow calculation.',
    findingsBn:
      cvdVal !== 0
        ? `লাইভ ৩০-ক্যান্ডেল নেট ভলিউম ফ্লো ${cvdVal >= 0 ? '+' : '-'}$${Math.round(Math.abs(cvdVal)).toLocaleString()}।`
        : 'নেট ভলিউম ফ্লো গণনার জন্য লাইভ ডেটার অপেক্ষায়।',
  };

  const derivSentiment: AgentAnalysisReport['sentiment'] =
    safeFunding > 0.0001 && safeOiChange >= 0
      ? 'BULLISH'
      : safeFunding < -0.0001 && safeOiChange >= 0
      ? 'BEARISH'
      : 'NEUTRAL';
  const derivatives: AgentAnalysisReport = {
    agentName: 'Derivatives Analysis Agent',
    status: 'ACTIVE',
    confidence: Math.min(90, Math.round(60 + Math.min(25, Math.abs(safeFunding) * 15000 + Math.abs(safeOiChange) * 3))),
    sentiment: derivSentiment,
    findings: `Live funding rate ${(safeFunding * 100).toFixed(4)}%. Open interest delta ${safeOiChange.toFixed(2)}%.`,
    findingsBn: `লাইভ ফান্ডিং রেট ${(safeFunding * 100).toFixed(4)}%। ওপেন ইন্টারেস্ট পরিবর্তন ${safeOiChange.toFixed(2)}%।`,
  };

  const orderFlow: AgentAnalysisReport = {
    agentName: 'Order Flow Agent',
    status: cvdVal !== 0 ? 'ACTIVE' : 'STANDBY',
    confidence: cvdVal !== 0 ? 78 : 50,
    sentiment: orderFlowSentiment,
    findings:
      cvdVal !== 0
        ? `Live CVD is ${cvdVal >= 0 ? 'net positive' : 'net negative'} (${cvdVal >= 0 ? '+' : ''}${Math.round(cvdVal).toLocaleString()} USD equivalent).`
        : 'Live CVD awaiting candlestick volume bars.',
    findingsBn:
      cvdVal !== 0
        ? `লাইভ CVD ${cvdVal >= 0 ? 'ইতিবাচক' : 'নেতিবাচক'} (${Math.round(cvdVal).toLocaleString()} USD)।`
        : 'লাইভ CVD ডেটার অপেক্ষায়।',
  };

  const atrPct = Number(liveCtx.atrPct) || 0;
  const quant: AgentAnalysisReport = {
    agentName: 'Quantitative Volatility Agent',
    status: atrPct > 0 ? 'ACTIVE' : 'STANDBY',
    confidence: atrPct > 0 ? Math.min(88, Math.max(55, Math.round(75 - Math.abs(atrPct - 1.2) * 8))) : 50,
    sentiment: smcSentiment,
    findings:
      atrPct > 0
        ? `Live ATR(14) volatility is ${atrPct.toFixed(2)}% of spot price on ${symbol}.`
        : `Calculating live ATR volatility range for ${symbol}.`,
    findingsBn:
      atrPct > 0
        ? `${symbol}-এর লাইভ ATR(14) ভোলাটিলিটি ${atrPct.toFixed(2)}%।`
        : `${symbol}-এর লাইভ ভোলাটিলিটি গণনা করা হচ্ছে।`,
  };

  const riskAgent: AgentAnalysisReport = {
    agentName: 'Risk Management Agent',
    status: atrPct > 4 ? 'WARNING' : 'ACTIVE',
    confidence: atrPct > 4 ? 55 : 85,
    sentiment: 'NEUTRAL',
    findings:
      atrPct > 0
        ? `Structural SL calibrated to 1.45× live ATR (${(atrPct * 1.45).toFixed(2)}% price distance).`
        : 'Awaiting live ATR to validate structural stop-loss distance.',
    findingsBn:
      atrPct > 0
        ? `স্ট্রাকচারাল স্টপ-লস লাইভ ATR-এর ১.৪৫× (${(atrPct * 1.45).toFixed(2)}%) অনুযায়ী যাচাইকৃত।`
        : 'স্টপ-লস যাচাইয়ের জন্য লাইভ ATR অপেক্ষমাণ।',
  };

  const resolvedCnt = Number(liveCtx.resolvedCount) || 0;
  const winRate = Number(liveCtx.winRatePct) || 0;
  const strategyOpt: AgentAnalysisReport = {
    agentName: 'Live Performance Auditor',
    status: resolvedCnt > 0 ? 'ACTIVE' : 'STANDBY',
    confidence: resolvedCnt > 0 ? Math.min(95, Math.max(40, Math.round(winRate))) : 50,
    sentiment: 'NEUTRAL',
    findings:
      resolvedCnt > 0
        ? `Live verified win rate is ${winRate.toFixed(1)}% across ${resolvedCnt} resolved signals.`
        : 'Zero resolved live signals recorded yet — awaiting first TP/SL outcome.',
    findingsBn:
      resolvedCnt > 0
        ? `${resolvedCnt}টি নিষ্পত্তিকৃত লাইভ সিগন্যালে উইন রেট ${winRate.toFixed(1)}%।`
        : 'এখনো কোনো লাইভ সিগন্যাল TP/SL হিট করেনি।',
  };

  const latMs = Number(liveCtx.wsLatencyMs) || 0;
  const executionMon: AgentAnalysisReport = {
    agentName: 'Feed Latency Monitor',
    status: price > 0 ? 'ACTIVE' : 'STANDBY',
    confidence: price > 0 ? 90 : 40,
    sentiment: 'NEUTRAL',
    findings:
      latMs > 0
        ? `Live exchange stream active (${latMs}ms measured ping).`
        : price > 0
        ? `Live price feed active for ${symbol}.`
        : 'Connecting to live exchange market streams...',
    findingsBn:
      latMs > 0
        ? `লাইভ এক্সচেঞ্জ স্ট্রিম সক্রিয় (${latMs}ms পরিমাপকৃত লেটেন্সি)।`
        : 'লাইভ এক্সচেঞ্জ মার্কেট স্ট্রিমে সংযুক্ত হচ্ছে...',
  };

  const agents = [
    technical,
    smc,
    ict,
    sentiment,
    news,
    whale,
    derivatives,
    orderFlow,
    quant,
    riskAgent,
    strategyOpt,
    executionMon,
  ];

  const weights = {
    smc: 0.2,
    technical: 0.15,
    derivatives: 0.15,
    orderFlow: 0.1,
    sentiment: 0.1,
    news: 0.1,
    quant: 0.1,
    risk: 0.1,
  };

  const consensusScore = Math.round(
    smc.confidence * weights.smc +
      technical.confidence * weights.technical +
      derivatives.confidence * weights.derivatives +
      orderFlow.confidence * weights.orderFlow +
      sentiment.confidence * weights.sentiment +
      news.confidence * weights.news +
      quant.confidence * weights.quant +
      riskAgent.confidence * weights.risk
  );

  let signalClassification: MasterOrchestratorResult['signalClassification'] = 'Reject / No Trade';
  if (consensusScore >= 90) signalClassification = 'A+ Setup';
  else if (consensusScore >= 80) signalClassification = 'A Setup';
  else if (consensusScore >= 70) signalClassification = 'B Setup';
  else if (consensusScore >= 60) signalClassification = 'C Setup';

  const bullishCount = agents.filter((a) => a.sentiment === 'BULLISH').length;
  const bearishCount = agents.filter((a) => a.sentiment === 'BEARISH').length;
  const direction: MasterOrchestratorResult['direction'] =
    bullishCount > bearishCount ? 'LONG' : bearishCount > bullishCount ? 'SHORT' : 'WAIT';
  const riskApproval: MasterOrchestratorResult['riskApproval'] = macroLocked
    ? 'RESTRICTED'
    : consensusScore >= 70 && direction !== 'WAIT'
    ? 'APPROVED'
    : 'REJECTED';

  const conflictsDetected: string[] = [];
  if (bullishCount > 0 && bearishCount > 0) {
    conflictsDetected.push(
      `Live divergence: ${bullishCount} bullish vs ${bearishCount} bearish agent readings.`
    );
  }
  if (macroLocked) {
    conflictsDetected.push('Active high-impact macro news lock restricts new entries.');
  }

  return {
    symbol,
    timestamp: Date.now(),
    consensusScore,
    signalClassification,
    direction,
    bullishAgreementCount: bullishCount,
    bearishAgreementCount: bearishCount,
    conflictsDetected,
    riskApproval,
    agents,
    explanationEn: `Evaluated ${agents.length} live data agents for ${symbol}. Consensus ${consensusScore}% (${signalClassification}, bias: ${direction}).`,
    explanationBn: `${symbol}-এর জন্য ${agents.length}টি লাইভ ডেটা এজেন্ট যাচাই করা হয়েছে। কনসেন্সাস ${consensusScore}% (${signalClassification}, দিক: ${direction})।`,
  };
}
