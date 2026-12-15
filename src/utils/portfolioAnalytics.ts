export interface PortfolioAsset {
  symbol: string;
  name: string;
  category: 'BTC' | 'ETH' | 'ALTCOIN' | 'STABLECOIN';
  amount: number;
  valueUsd: number;
  allocationPercent: number;
}

export interface PortfolioSummary {
  totalEquityUsd: number;
  availableBalanceUsd: number;
  usedMarginUsd: number;
  usdtBalanceUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  totalTradingFeesUsd: number;
  totalFundingFeesUsd: number;
  portfolioExposurePercent: number;
}

export interface TradeJournalEntry {
  id: string;
  signalId: string;
  symbol: string;
  strategy: 'SMC' | 'ICT' | 'EMA' | 'RSI' | 'MACD' | 'MULTI_AGENT' | 'CUSTOM';
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  sizeUsd: number;
  leverage: number;
  stopLoss: number;
  takeProfit: number;
  entryTime: number;
  exitTime: number;
  feesUsd: number;
  fundingUsd: number;
  pnlUsd: number;
  roePercent: number;
  status: 'WIN' | 'LOSS' | 'BREAKEVEN' | 'OPEN';
  aiMistakeDetected?: string;
  aiMistakeDetectedBn?: string;
}

export interface PerformanceMetrics {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePercent: number;
  averageWinUsd: number;
  averageLossUsd: number;
  profitFactor: number;
  riskRewardRatio: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPercent: number;
  recoveryFactor: number;
  expectancyUsd: number;
  consecutiveWins: number;
  consecutiveLosses: number;
}

export interface StrategyPerformance {
  strategyName: string;
  totalTrades: number;
  winRate: number;
  netProfitUsd: number;
  maxDrawdown: number;
  profitFactor: number;
  averageRr: number;
  riskAdjustedScore: number;
}

// Zero mock assets or fake journal entries — starts completely clean until real user/live records exist.
export const INITIAL_PORTFOLIO_ASSETS: PortfolioAsset[] = [];
export const INITIAL_JOURNAL_ENTRIES: TradeJournalEntry[] = [];

export function calculatePerformanceMetrics(entries: TradeJournalEntry[]): PerformanceMetrics {
  const completed = entries
    .filter((e) => e.status === 'WIN' || e.status === 'LOSS')
    .sort((a, b) => (a.exitTime || a.entryTime) - (b.exitTime || b.entryTime));
  const totalTrades = completed.length;
  if (totalTrades === 0) {
    return {
      totalTrades: 0,
      winningTrades: 0,
      losingTrades: 0,
      winRatePercent: 0,
      averageWinUsd: 0,
      averageLossUsd: 0,
      profitFactor: 0,
      riskRewardRatio: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      maxDrawdownPercent: 0,
      recoveryFactor: 0,
      expectancyUsd: 0,
      consecutiveWins: 0,
      consecutiveLosses: 0,
    };
  }

  const wins = completed.filter((e) => e.status === 'WIN');
  const losses = completed.filter((e) => e.status === 'LOSS');
  const winRatePercent = Number(((wins.length / totalTrades) * 100).toFixed(1));

  const grossProfit = wins.reduce((sum, e) => sum + Math.max(0, e.pnlUsd), 0);
  const grossLoss = Math.abs(losses.reduce((sum, e) => sum + Math.min(0, e.pnlUsd), 0));
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? Number(grossProfit.toFixed(2)) : 0;

  const averageWinUsd = wins.length > 0 ? grossProfit / wins.length : 0;
  const averageLossUsd = losses.length > 0 ? grossLoss / losses.length : 0;
  const riskRewardRatio = averageLossUsd > 0 ? Number((averageWinUsd / averageLossUsd).toFixed(2)) : 0;

  const netPnl = grossProfit - grossLoss;
  const expectancyUsd = Number((netPnl / totalTrades).toFixed(2));

  // Real consecutive streaks, equity curve max drawdown, Sharpe & Sortino from actual trade returns
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;
  let curWins = 0;
  let curLosses = 0;

  const baseCapital = Math.max(
    1000,
    completed.reduce((maxSize, e) => Math.max(maxSize, Number(e.sizeUsd) || 0), 0) * 5
  );
  let equity = baseCapital;
  let peak = baseCapital;
  let maxDrawdownPercent = 0;
  const returns: number[] = [];

  for (const e of completed) {
    if (e.status === 'WIN') {
      curWins += 1;
      curLosses = 0;
      if (curWins > maxConsecutiveWins) maxConsecutiveWins = curWins;
    } else {
      curLosses += 1;
      curWins = 0;
      if (curLosses > maxConsecutiveLosses) maxConsecutiveLosses = curLosses;
    }
    const ret = equity > 0 ? e.pnlUsd / equity : 0;
    returns.push(ret);
    equity = Math.max(1, equity + e.pnlUsd);
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDrawdownPercent) maxDrawdownPercent = dd;
  }

  let sharpeRatio = 0;
  let sortinoRatio = 0;
  if (returns.length >= 2) {
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((acc, r) => acc + Math.pow(r - mean, 2), 0) / (returns.length - 1);
    const std = Math.sqrt(variance);
    const negs = returns.filter((r) => r < 0);
    const downStd =
      negs.length > 0 ? Math.sqrt(negs.reduce((acc, r) => acc + r * r, 0) / negs.length) : 0;
    const scale = Math.sqrt(returns.length);
    sharpeRatio = std > 0 ? Number(((mean / std) * scale).toFixed(2)) : 0;
    sortinoRatio = downStd > 0 ? Number(((mean / downStd) * scale).toFixed(2)) : sharpeRatio;
  }

  const maxDdUsd = baseCapital * (maxDrawdownPercent / 100);
  const recoveryFactor = maxDdUsd > 0 ? Number((netPnl / maxDdUsd).toFixed(2)) : 0;

  return {
    totalTrades,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRatePercent,
    averageWinUsd: Number(averageWinUsd.toFixed(2)),
    averageLossUsd: Number(averageLossUsd.toFixed(2)),
    profitFactor,
    riskRewardRatio,
    sharpeRatio,
    sortinoRatio,
    maxDrawdownPercent: Number(maxDrawdownPercent.toFixed(2)),
    recoveryFactor,
    expectancyUsd,
    consecutiveWins: maxConsecutiveWins,
    consecutiveLosses: maxConsecutiveLosses,
  };
}

export function calculateStrategyComparison(entries: TradeJournalEntry[]): StrategyPerformance[] {
  const strategies: ('SMC' | 'ICT' | 'EMA' | 'RSI' | 'MACD' | 'MULTI_AGENT')[] = [
    'MULTI_AGENT',
    'SMC',
    'ICT',
    'EMA',
    'RSI',
    'MACD',
  ];

  return strategies.map((strat) => {
    const stratTrades = entries.filter((e) => e.strategy === strat);
    const metrics = calculatePerformanceMetrics(stratTrades);
    const netPnl = stratTrades.reduce((sum, e) => sum + e.pnlUsd, 0);
    const score =
      metrics.totalTrades > 0
        ? Number(
            Math.min(
              100,
              Math.max(0, metrics.winRatePercent * 0.6 + Math.min(40, metrics.profitFactor * 10))
            ).toFixed(1)
          )
        : 0;

    return {
      strategyName: strat.replace('_', ' '),
      totalTrades: stratTrades.length,
      winRate: metrics.winRatePercent,
      netProfitUsd: Number(netPnl.toFixed(2)),
      maxDrawdown: metrics.maxDrawdownPercent,
      profitFactor: metrics.profitFactor,
      averageRr: metrics.riskRewardRatio,
      riskAdjustedScore: score,
    };
  });
}
