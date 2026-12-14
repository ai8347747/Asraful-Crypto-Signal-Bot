export interface RiskConfig {
  maxRiskPerTradePercent: number; // e.g. 1.0%
  maxDailyLossPercent: number; // e.g. 3.0%
  maxWeeklyLossPercent: number; // e.g. 7.0%
  maxMonthlyLossPercent: number; // e.g. 15.0%
  maxPortfolioDrawdownPercent: number; // e.g. 10.0%
  maxConcurrentPositions: number; // e.g. 5
  maxTotalExposurePercent: number; // e.g. 200%
  maxLeverage: number; // e.g. 20x
  maxMarginUtilizationPercent: number; // e.g. 60%
  maxConsecutiveLosses: number; // e.g. 3
  coinBlacklist: string[];
  correlationExposureLimit: number; // e.g. 50%
  btcVolatilityGuardEnabled: boolean;
  fundingRateRiskGuardEnabled: boolean;
  liquidationRiskGuardEnabled: boolean;
}

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  maxRiskPerTradePercent: 1.0,
  maxDailyLossPercent: 3.0,
  maxWeeklyLossPercent: 7.0,
  maxMonthlyLossPercent: 15.0,
  maxPortfolioDrawdownPercent: 10.0,
  maxConcurrentPositions: 5,
  maxTotalExposurePercent: 200,
  maxLeverage: 20,
  maxMarginUtilizationPercent: 60,
  maxConsecutiveLosses: 3,
  coinBlacklist: [],
  correlationExposureLimit: 50,
  btcVolatilityGuardEnabled: true,
  fundingRateRiskGuardEnabled: true,
  liquidationRiskGuardEnabled: true,
};

export type RiskDecisionStatus = 'APPROVED' | 'REJECTED' | 'WARNING' | 'REQUIRES_MANUAL_APPROVAL';

export interface PositionSizeInput {
  accountEquity: number;
  availableBalance: number;
  entryPrice: number;
  stopLossPrice: number;
  leverage: number;
  sizingMode: 'FIXED_USDT' | 'FIXED_PERCENTAGE' | 'RISK_BASED' | 'STOP_LOSS_BASED' | 'VOLATILITY_BASED' | 'ATR_BASED';
  fixedUsdtAmount?: number;
  riskPercentage?: number;
  atrValue?: number;
  minQty?: number;
  qtyPrecision?: number;
  minNotional?: number;
}

export interface PositionSizeResult {
  marginRequired: number;
  positionNotional: number;
  positionSizeQty: number;
  riskAmount: number;
  stopLossDistancePct: number;
  effectiveLeverage: number;
  error?: string;
}

export interface RiskEvaluationInput {
  signalId: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrices: number[];
  leverage: number;
  sizingMode: PositionSizeInput['sizingMode'];
  riskPercentage: number;
  fixedUsdtAmount?: number;
  accountEquity: number;
  availableBalance: number;
  usedMargin: number;
  openPositionsCount: number;
  dailyPnL: number;
  weeklyPnL: number;
  monthlyPnL: number;
  currentDrawdown: number;
  consecutiveLosses: number;
  btcVolatility: number; // % in 1h
  fundingRate: number; // %
  liquidationDistancePct: number; // %
  existingCorrelatedExposure: number; // %
  tradingMode: 'PAPER' | 'TESTNET' | 'LIVE';
  config: RiskConfig;
  circuitBreakerActive: boolean;
  killSwitchActive: boolean;
}

export interface RiskEvaluationResult {
  status: RiskDecisionStatus;
  decisionTitle: string;
  reasonEnglish: string;
  reasonBengali: string;
  calculatedPosition?: PositionSizeResult;
  violations: string[];
  warnings: string[];
  timestamp: string;
}

export interface RiskAuditLogEntry {
  id: string;
  signalId: string;
  symbol: string;
  requestedSizeUsdt: number;
  approvedSizeUsdt: number;
  riskPercentage: number;
  leverage: number;
  stopLoss: number;
  decision: RiskDecisionStatus;
  rejectionReason: string;
  timestamp: string;
  tradingMode: 'PAPER' | 'TESTNET' | 'LIVE';
}

// Position Size Calculator
export function calculatePositionSize(input: PositionSizeInput): PositionSizeResult {
  const {
    accountEquity,
    availableBalance,
    entryPrice,
    stopLossPrice,
    leverage,
    sizingMode,
    fixedUsdtAmount = 100,
    riskPercentage = 1.0,
    atrValue = 0,
    minQty = 0.001,
    qtyPrecision = 3,
    minNotional = 5.0,
  } = input;

  const stopLossDistancePct = Math.abs(entryPrice - stopLossPrice) / entryPrice;
  if (stopLossDistancePct <= 0) {
    return {
      marginRequired: 0,
      positionNotional: 0,
      positionSizeQty: 0,
      riskAmount: 0,
      stopLossDistancePct: 0,
      effectiveLeverage: 0,
      error: 'Stop loss distance cannot be zero or negative.',
    };
  }

  let riskAmount = (accountEquity * riskPercentage) / 100;
  let positionNotional = 0;

  switch (sizingMode) {
    case 'FIXED_USDT':
      positionNotional = Math.min(fixedUsdtAmount * leverage, availableBalance * leverage);
      riskAmount = (positionNotional * stopLossDistancePct);
      break;
    case 'FIXED_PERCENTAGE':
    case 'RISK_BASED':
    case 'STOP_LOSS_BASED':
      // Risk Amount = Equity * risk%
      // Position Notional = Risk Amount / Stop Loss Distance %
      positionNotional = riskAmount / stopLossDistancePct;
      break;
    case 'VOLATILITY_BASED':
    case 'ATR_BASED':
      const atrRiskFactor = atrValue > 0 ? (atrValue * 2) / entryPrice : stopLossDistancePct;
      positionNotional = riskAmount / Math.max(atrRiskFactor, 0.005);
      break;
  }

  // Cap by available balance * leverage
  const maxNotionalByBalance = availableBalance * leverage;
  if (positionNotional > maxNotionalByBalance) {
    positionNotional = maxNotionalByBalance;
  }

  const marginRequired = positionNotional / Math.max(leverage, 1);
  let positionSizeQty = positionNotional / entryPrice;

  // Round quantity precision
  positionSizeQty = Number(positionSizeQty.toFixed(qtyPrecision));
  if (positionSizeQty < minQty) {
    positionSizeQty = minQty;
    positionNotional = positionSizeQty * entryPrice;
  }

  if (positionNotional < minNotional) {
    return {
      marginRequired: 0,
      positionNotional: 0,
      positionSizeQty: 0,
      riskAmount: 0,
      stopLossDistancePct,
      effectiveLeverage: leverage,
      error: `Position notional $${positionNotional.toFixed(2)} is below exchange minimum $${minNotional}.`,
    };
  }

  return {
    marginRequired: Number(marginRequired.toFixed(2)),
    positionNotional: Number(positionNotional.toFixed(2)),
    positionSizeQty,
    riskAmount: Number(riskAmount.toFixed(2)),
    stopLossDistancePct: Number((stopLossDistancePct * 100).toFixed(2)),
    effectiveLeverage: leverage,
  };
}

// Central Risk Engine Evaluation
export function evaluateRisk(input: RiskEvaluationInput): RiskEvaluationResult {
  const violations: string[] = [];
  const warnings: string[] = [];
  const timestamp = new Date().toISOString();

  // 1. Kill Switch Check
  if (input.killSwitchActive) {
    return {
      status: 'REJECTED',
      decisionTitle: 'Rejected by Emergency Kill Switch',
      reasonEnglish: 'Emergency kill switch is currently active. All new trading signals are blocked.',
      reasonBengali: 'জরুরী কিল সুইচ সক্রিয় রয়েছে। সমস্ত নতুন ট্রেডিং সিগন্যাল ব্লক করা হয়েছে।',
      violations: ['EMERGENCY_KILL_SWITCH_ACTIVE'],
      warnings: [],
      timestamp,
    };
  }

  // 2. Circuit Breaker Check
  if (input.circuitBreakerActive) {
    return {
      status: 'REJECTED',
      decisionTitle: 'Rejected by Active Circuit Breaker',
      reasonEnglish: 'An exchange or portfolio circuit breaker has been tripped due to volatility or drawdown limits.',
      reasonBengali: 'ভোলাটিলিটি বা ড্রডাউন সীমার কারণে একটি সার্কিট ব্রেকার সক্রিয় হয়েছে।',
      violations: ['CIRCUIT_BREAKER_TRIPPED'],
      warnings: [],
      timestamp,
    };
  }

  // 3. Coin Blacklist
  if (input.config.coinBlacklist.includes(input.symbol)) {
    violations.push(`COIN_BLACKLISTED: ${input.symbol}`);
  }

  // 4. Max Leverage Limit
  if (input.leverage > input.config.maxLeverage) {
    violations.push(`EXCESSIVE_LEVERAGE: Requested ${input.leverage}x exceeds max ${input.config.maxLeverage}x`);
  }

  // 5. Daily Loss Limit
  const dailyLossPct = (input.dailyPnL / input.accountEquity) * 100;
  if (dailyLossPct <= -input.config.maxDailyLossPercent) {
    violations.push(`DAILY_LOSS_LIMIT_REACHED: Daily loss at ${dailyLossPct.toFixed(2)}%`);
  } else if (dailyLossPct <= -(input.config.maxDailyLossPercent * 0.75)) {
    warnings.push(`Approaching daily loss limit (${dailyLossPct.toFixed(2)}%)`);
  }

  // 6. Weekly Loss Limit
  const weeklyLossPct = (input.weeklyPnL / input.accountEquity) * 100;
  if (weeklyLossPct <= -input.config.maxWeeklyLossPercent) {
    violations.push(`WEEKLY_LOSS_LIMIT_REACHED: Weekly loss at ${weeklyLossPct.toFixed(2)}%`);
  }

  // 7. Max Drawdown Limit
  if (input.currentDrawdown >= input.config.maxPortfolioDrawdownPercent) {
    violations.push(`MAX_DRAWDOWN_REACHED: Current drawdown ${input.currentDrawdown}% exceeds limit`);
  }

  // 8. Consecutive Losses
  if (input.consecutiveLosses >= input.config.maxConsecutiveLosses) {
    warnings.push(`High consecutive losses count (${input.consecutiveLosses}). Extra caution advised.`);
  }

  // 9. Concurrent Positions
  if (input.openPositionsCount >= input.config.maxConcurrentPositions) {
    violations.push(`MAX_POSITIONS_REACHED: Open positions (${input.openPositionsCount}) at max limit`);
  }

  // 10. Liquidation Distance Guard
  if (input.config.liquidationRiskGuardEnabled && input.liquidationDistancePct < 15.0) {
    violations.push(`LIQUIDATION_RISK_HIGH: Liquidation distance (${input.liquidationDistancePct}%) is dangerously close.`);
  } else if (input.liquidationDistancePct < 25.0) {
    warnings.push(`Liquidation distance is under 25% (${input.liquidationDistancePct}%).`);
  }

  // 11. Funding Rate Guard
  if (input.config.fundingRateRiskGuardEnabled && Math.abs(input.fundingRate) > 0.05) {
    warnings.push(`Extreme funding rate detected (${input.fundingRate}%). Holding costs/squeeze risk elevated.`);
  }

  // 12. Correlation Exposure
  if (input.existingCorrelatedExposure > input.config.correlationExposureLimit) {
    violations.push(`CORRELATION_LIMIT_EXCEEDED: Correlated exposure (${input.existingCorrelatedExposure}%) exceeds limit.`);
  }

  // Calculate Position Size
  const calcResult = calculatePositionSize({
    accountEquity: input.accountEquity,
    availableBalance: input.availableBalance,
    entryPrice: input.entryPrice,
    stopLossPrice: input.stopLossPrice,
    leverage: input.leverage,
    sizingMode: input.sizingMode,
    riskPercentage: input.riskPercentage,
    fixedUsdtAmount: input.fixedUsdtAmount,
  });

  if (calcResult.error) {
    violations.push(`POSITION_CALCULATION_ERROR: ${calcResult.error}`);
  }

  // Determine Final Status
  let status: RiskDecisionStatus = 'APPROVED';
  let decisionTitle = 'Signal Approved by Risk Engine';
  let reasonEnglish = 'All risk parameters, capital allocation rules, and safety guards are satisfied.';
  let reasonBengali = 'সমস্ত ঝুঁকি পরামিতি, মূলধন বরাদ্দ নিয়ম এবং নিরাপত্তা গার্ড সন্তুষ্ট।';

  if (violations.length > 0) {
    status = 'REJECTED';
    decisionTitle = 'Signal Rejected by Risk Engine';
    reasonEnglish = `Order rejected due to risk rule violations: ${violations.join('; ')}`;
    reasonBengali = `ঝুঁকি নিয়ম লঙ্ঘনের কারণে অর্ডার বাতিল করা হয়েছে: ${violations.join('; ')}`;
  } else if (warnings.length > 0) {
    status = 'WARNING';
    decisionTitle = 'Approved with Risk Warnings';
    reasonEnglish = `Approved with warnings: ${warnings.join('; ')}`;
    reasonBengali = `সতর্কতার সাথে অনুমোদিত: ${warnings.join('; ')}`;
  }

  return {
    status,
    decisionTitle,
    reasonEnglish,
    reasonBengali,
    calculatedPosition: calcResult,
    violations,
    warnings,
    timestamp,
  };
}
