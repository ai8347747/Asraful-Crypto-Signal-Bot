export type SignalTier = 'PREMIUM' | 'HIGH_CONFIDENCE' | 'QUALIFIED' | 'REJECTED';

export interface EvaluatedSignal {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  confidenceScore: number;
  tier: SignalTier;
  tierLabel: string;
  entry: number;
  stopLoss: number;
  leverage: number;
  riskRewardRatio: string;
  isQualified: boolean;
  rejectionReason?: string;
  timestamp: number;
}

export function evaluateSignalConfidence(rawScore: number, symbol: string, direction: 'LONG' | 'SHORT'): EvaluatedSignal {
  const confidenceScore = Math.min(Math.max(Math.round(rawScore), 0), 100);
  let tier: SignalTier = 'REJECTED';
  let tierLabel = 'REJECT (<80%)';
  let isQualified = false;
  let rejectionReason: string | undefined;

  if (confidenceScore >= 90) {
    tier = 'PREMIUM';
    tierLabel = 'Premium Signal (90-100%)';
    isQualified = true;
  } else if (confidenceScore >= 85) {
    tier = 'HIGH_CONFIDENCE';
    tierLabel = 'High Confidence Signal (85-89%)';
    isQualified = true;
  } else if (confidenceScore >= 80) {
    tier = 'QUALIFIED';
    tierLabel = 'Qualified Signal (80-84%)';
    isQualified = true;
  } else {
    tier = 'REJECTED';
    tierLabel = 'REJECT (<80% Minimum Threshold)';
    isQualified = false;
    rejectionReason = `Confidence score ${confidenceScore}% is below the strict 80% minimum confidence threshold.`;
  }

  return {
    id: `sig_${symbol}_${Date.now()}`,
    symbol,
    direction,
    confidenceScore,
    tier,
    tierLabel,
    entry: 90000,
    stopLoss: 88000,
    leverage: 10,
    riskRewardRatio: '1 : 2.50',
    isQualified,
    rejectionReason,
    timestamp: Date.now(),
  };
}
