export interface LeverageCalculationInput {
  accountEquity: number;
  availableBalance: number;
  riskPercentage: number; // e.g., 1.0%
  entryPrice: number;
  stopLossPrice: number;
  maxConfiguredLeverage?: number; // Hard capped at 5x max
  marginMode: 'ISOLATED' | 'CROSS';
  confidenceScore?: number;
  isAdminAuthorizedCross?: boolean;
}

export interface LeverageCalculationResult {
  stopLossDistancePct: number;
  riskAmountUsd: number;
  positionNotionalUsd: number;
  recommendedLeverage: number; // Between 1x and 5x, default 2x
  requiredMarginUsd: number;
  estimatedLossUsd: number;
  estimatedProfitUsd: number;
  riskRewardRatio: string;
  marginMode: 'ISOLATED' | 'CROSS';
  isSafe: boolean;
  warningMessage?: string;
  warningMessageBn?: string;
  takeProfits: { level: number; price: number; profitPct: number; leveragedRoiPct: number; netProfitUsdt: number }[];
}

export function calculateIntelligentLeverage(input: LeverageCalculationInput): LeverageCalculationResult {
  const {
    accountEquity,
    availableBalance,
    riskPercentage,
    entryPrice,
    stopLossPrice,
    marginMode = 'ISOLATED',
    confidenceScore = 85,
    isAdminAuthorizedCross = false,
  } = input;

  // Enforce absolute hard limit max leverage = 5x, default = 2x
  let effectiveMarginMode: 'ISOLATED' | 'CROSS' = 'ISOLATED';
  if (marginMode === 'CROSS') {
    if (isAdminAuthorizedCross) {
      effectiveMarginMode = 'CROSS';
    } else {
      effectiveMarginMode = 'ISOLATED'; // Fallback to default ISOLATED unless explicitly authorized
    }
  }

  const stopLossDistancePct = Number((Math.abs(entryPrice - stopLossPrice) / entryPrice * 100).toFixed(3));
  if (stopLossDistancePct <= 0) {
    throw new Error('Stop loss distance must be greater than zero.');
  }

  const riskAmountUsd = (accountEquity * riskPercentage) / 100;
  const positionNotionalUsd = riskAmountUsd / (stopLossDistancePct / 100);

  // Optimal leverage calculation based on confidence, SL distance, and risk (safest between 1x and 5x, default 2x)
  let optimalLev = 2; // Default leverage = 2x
  if (confidenceScore >= 90 && stopLossDistancePct < 2.0) {
    optimalLev = 5;
  } else if (confidenceScore >= 85 && stopLossDistancePct < 3.5) {
    optimalLev = 4;
  } else if (confidenceScore >= 80 && stopLossDistancePct < 5.0) {
    optimalLev = 3;
  } else {
    optimalLev = 2;
  }

  // Absolute hard limit: never exceed 5x, minimum 1x
  const recommendedLeverage = Math.min(Math.max(optimalLev, 1), 5);

  const requiredMarginUsd = Number((positionNotionalUsd / recommendedLeverage).toFixed(2));
  const estimatedLossUsd = Number(riskAmountUsd.toFixed(2));
  const estimatedProfitUsd = Number((riskAmountUsd * 3.0).toFixed(2));

  let isSafe = true;
  let warningMessage: string | undefined;

  if (requiredMarginUsd > availableBalance) {
    isSafe = false;
    warningMessage = 'Required margin exceeds available balance. Trade rejected by Risk Engine.';
  } else if (stopLossDistancePct > 12.0) {
    isSafe = false;
    warningMessage = 'Stop loss distance exceeds safe threshold (>12%). High liquidation risk. Trade rejected.';
  } else if (recommendedLeverage > 5) {
    isSafe = false;
    warningMessage = 'Calculated leverage exceeds absolute 5x hard limit. Trade rejected.';
  }

  // Generate 8 Take Profit targets with price profit % and leveraged ROI
  const takeProfits = [];
  for (let i = 1; i <= 8; i++) {
    const profitPct = Number((i * 0.55).toFixed(2)); // e.g., +0.55%, +1.10%, etc.
    const tpPrice = entryPrice * (1 + (profitPct / 100));
    const leveragedRoiPct = Number((profitPct * recommendedLeverage).toFixed(2));
    const netProfitUsdt = Number((riskAmountUsd * (profitPct / stopLossDistancePct)).toFixed(2));
    takeProfits.push({
      level: i,
      price: Number(tpPrice.toFixed(3)),
      profitPct,
      leveragedRoiPct,
      netProfitUsdt,
    });
  }

  return {
    stopLossDistancePct,
    riskAmountUsd,
    positionNotionalUsd: Number(positionNotionalUsd.toFixed(2)),
    recommendedLeverage,
    requiredMarginUsd,
    estimatedLossUsd,
    estimatedProfitUsd,
    riskRewardRatio: `1 : ${(stopLossDistancePct > 0 ? (takeProfits[1].price - entryPrice) / (entryPrice - stopLossPrice) : 2.5).toFixed(2)}`,
    marginMode: effectiveMarginMode,
    isSafe,
    warningMessage,
    takeProfits,
  };
}
