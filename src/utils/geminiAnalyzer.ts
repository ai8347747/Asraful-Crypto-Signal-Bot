export interface MarketSnapshot {
  symbol: string;
  timeframe: string;
  currentPrice: number;
  direction: 'LONG' | 'SHORT' | 'WAIT';
  algorithmicConfidence: number;
  smc: {
    trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    latestBreak: string;
    activeZones: string[];
  };
  indicators: {
    emaAlignment: string;
    rsi14: number;
    adx14: number;
    vwapPosition: 'ABOVE_VWAP' | 'BELOW_VWAP';
    volumeRatio: number;
  };
  derivatives: {
    openInterestTotal: number;
    openInterestChange24h: number;
    oiInterpretation: string;
    nearestLongLiq: number;
    nearestShortLiq: number;
    squeezeRisk: string;
    putCallRatio: number;
  };
  futuresSentiment: {
    fundingRatePercent: number;
    openInterestChange24h: number;
  };
  tradeLevels: {
    entry: number;
    tp1: number;
    tp2: number;
    tp3: number;
    stopLoss: number;
    rrRatio: string;
  };
  language: 'English' | 'Bengali';
}

export interface AITradeAnalysis {
  verdict: 'STRONG EXECUTE' | 'CAUTIOUS ENTRY' | 'AVOID / TRAP WARNING';
  aiAdjustedConfidence: number;
  marketStory: string;
  riskWarning: string;
  invalidationLevel: number;
  executionPlan: {
    tp1Action: string;
    tp2Action: string;
    stopLossManagement: string;
  };
  telegramSummaryLine: string;
}

export async function analyzeTradeWithGemini(
  snapshot: MarketSnapshot
): Promise<AITradeAnalysis> {
  const res = await fetch('/api/gemini/structured-analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(snapshot),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || 'Failed to analyze trade with Gemini.');
  }

  return await res.json();
}
