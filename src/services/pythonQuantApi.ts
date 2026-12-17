import type { TechnicalCandle } from '../utils/technicalEngine';

export interface PythonQuantPostMortemRequest {
  symbol: string;
  mode: 'TP' | 'SL';
  direction: 'LONG' | 'SHORT';
  timeframe: string;
  entryPrice: number;
  stopLoss: number;
  originalStopLoss?: number;
  tpTargets?: Array<{ level: number; price: number; hit?: boolean; hitTimestamp?: number }>;
  tp1?: number;
  entryTimestamp: number;
  hitTimestamp?: number;
  hitPrice?: number;
  leverage: number;
  candles: TechnicalCandle[];
  btcCandles?: TechnicalCandle[];
  entryIndicatorSnapshot?: Array<{
    id: string;
    name?: string;
    category?: string;
    signal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
    badge: string;
    reading: string;
  }>;
  orderflowSnapshot?: Record<string, unknown>;
}

export interface PythonQuantAuditItem {
  id: string;
  name: string;
  category: string;
  classification: 'CONFIRMED' | 'OPPOSED' | 'MISLEADING' | 'WARNED' | 'NEUTRAL';
  entrySignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  entryBadge: string;
  entryReading: string;
  hitSignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  hitBadge: string;
  hitReading: string;
  auditVerdict: string;
  auditReason: string;
  reliabilityPct: number;
  historicalAccuracyPct: number;
  currentRegimeFitPct: number;
  hybridWeightScorePct: number;
  falseVetoRatePct: number;
  needsCalibration: boolean;
  wins: number;
  losses: number;
  falseVetoes: number;
  correctVetoes: number;
}

export interface PythonQuantPostMortemResponse {
  engine: string;
  symbol: string;
  mode: 'TP' | 'SL';
  direction: 'LONG' | 'SHORT';
  timeframe: string;
  entryIdx: number;
  hitIdx: number;
  entryCandleTime: number;
  hitCandleTime: number;
  exactEntryFound: boolean;
  candlesToHit: number;
  entryPrice: number;
  stopLoss: number;
  tp1Price: number;
  highestTpLevel: number;
  hitPrice: number;
  slBreachedBeforeTp1: boolean;
  resolvedOutcome: 'TP_HIT' | 'SL_HIT' | 'SL_HIT_BEFORE_TP1';
  mfePct: number;
  maePct: number;
  actualChangePct: number;
  leveragedRoiPct: number;
  netGainPct: number;
  netLeveragedRoiPct: number;
  riskDistancePct: number;
  achievedRr: number;
  impulseVelocity: number;
  velocityClass: 'FAST_IMPULSE' | 'SLOW_GRIND';
  velocityLabel: 'Fast Impulse' | 'Slow Grind';
  edgeRatio: number;
  entryAtrPct: number;
  hitAtrPct: number;
  atrExpansionRatio: number;
  btcMovePct: number | null;
  auditItems: PythonQuantAuditItem[];
  updatedWeights: Record<
    string,
    {
      indicatorId: string;
      wins: number;
      losses: number;
      falseVetoes: number;
      correctVetoes: number;
      historicalWinRatePct: number;
      regimeFitPct: number;
      hybridWeightScore: number;
      falseVetoRatePct: number;
      needsCalibration: boolean;
    }
  >;
  pricePath: Array<{
    index: number;
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    isEntry: boolean;
    isTp1Hit: boolean;
    isHighestTpHit: boolean;
    isSlBreach: boolean;
  }>;
}

export async function fetchPythonQuantPostMortem(
  payload: PythonQuantPostMortemRequest,
  timeoutMs = 8000
): Promise<PythonQuantPostMortemResponse | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch('/api/quant/post-mortem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as PythonQuantPostMortemResponse;
    return data &&
      (data.engine === 'PYTHON_FASTAPI_PANDAS_QUANT' || data.engine === 'PYTHON_FASTAPI_PANDAS_ML')
      ? data
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPythonQuantAnalyze(payload: {
  symbol: string;
  timeframe: string;
  direction?: 'LONG' | 'SHORT';
  candles: TechnicalCandle[];
  btcCandles?: TechnicalCandle[];
  orderflow?: Record<string, unknown>;
}): Promise<any | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5500);
  try {
    const res = await fetch('/api/quant/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
