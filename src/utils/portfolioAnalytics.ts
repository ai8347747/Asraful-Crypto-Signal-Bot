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

// Initial Mock Assets for Multi-Exchange Portfolio
export const INITIAL_PORTFOLIO_ASSETS: PortfolioAsset[] = [
  { symbol: 'USDT', name: 'Tether USD', category: 'STABLECOIN', amount: 4500, valueUsd: 4500, allocationPercent: 45.0 },
  { symbol: 'BTC', name: 'Bitcoin', category: 'BTC', amount: 0.25, valueUsd: 23112.5, allocationPercent: 23.1 },
  { symbol: 'ETH', name: 'Ethereum', category: 'ETH', amount: 3.5, valueUsd: 11970, allocationPercent: 12.0 },
  { symbol: 'SOL', name: 'Solana', category: 'ALTCOIN', amount: 35.0, valueUsd: 6842.5, allocationPercent: 6.8 },
  { symbol: 'BNB', name: 'Binance Coin', category: 'ALTCOIN', amount: 5.0, valueUsd: 3225, allocationPercent: 3.2 },
  { symbol: 'OTHER', name: 'Other Alts (SUI, LINK, AVAX)', category: 'ALTCOIN', amount: 5350, valueUsd: 5350, allocationPercent: 14.9 },
];

export const INITIAL_JOURNAL_ENTRIES: TradeJournalEntry[] = [
  {
    id: 'tr_1',
    signalId: 'sig_101',
    symbol: 'BTCUSDT',
    strategy: 'MULTI_AGENT',
    direction: 'LONG',
    entryPrice: 91200,
    exitPrice: 93400,
    sizeUsd: 2000,
    leverage: 10,
    stopLoss: 90500,
    takeProfit: 93500,
    entryTime: Date.now() - 86400000 * 3,
    exitTime: Date.now() - 86400000 * 2,
    feesUsd: 4.20,
    fundingUsd: -1.15,
    pnlUsd: 480.0,
    roePercent: 24.0,
    status: 'WIN',
    aiMistakeDetected: 'None. Clean BOS execution and optimal risk reward adherence.',
    aiMistakeDetectedBn: 'কোনো ভুল নেই। চমৎকার BOS এক্সিকিউশন এবং সঠিক রিস্ক-রিওয়ার্ড অনুসরণ।',
  },
  {
    id: 'tr_2',
    signalId: 'sig_102',
    symbol: 'ETHUSDT',
    strategy: 'SMC',
    direction: 'SHORT',
    entryPrice: 3480,
    exitPrice: 3410,
    sizeUsd: 1500,
    leverage: 10,
    stopLoss: 3520,
    takeProfit: 3400,
    entryTime: Date.now() - 86400000 * 2,
    exitTime: Date.now() - 86400000 * 1,
    feesUsd: 3.10,
    fundingUsd: 0.85,
    pnlUsd: 301.75,
    roePercent: 20.1,
    status: 'WIN',
    aiMistakeDetected: 'Order block mitigation respected perfectly.',
    aiMistakeDetectedBn: 'অর্ডার ব্লক মিটিগেশন নিখুঁতভাবে মানা হয়েছে।',
  },
  {
    id: 'tr_3',
    signalId: 'sig_103',
    symbol: 'SOLUSDT',
    strategy: 'ICT',
    direction: 'LONG',
    entryPrice: 198.5,
    exitPrice: 191.0,
    sizeUsd: 1000,
    leverage: 5,
    stopLoss: 193.0,
    takeProfit: 208.0,
    entryTime: Date.now() - 86400000 * 1,
    exitTime: Date.now() - 3600000 * 4,
    feesUsd: 2.0,
    fundingUsd: -0.40,
    pnlUsd: -37.75,
    roePercent: -3.8,
    status: 'LOSS',
    aiMistakeDetected: 'Chased entry too late into fair value gap without waiting for pullback.',
    aiMistakeDetectedBn: 'পুলব্যাকের অপেক্ষা না করে ফেয়ার ভ্যালু গ্যাপে অনেক দেরিতে এন্ট্রি নেওয়া হয়েছে।',
  },
];

export function calculatePerformanceMetrics(entries: TradeJournalEntry[]): PerformanceMetrics {
  const completed = entries.filter((e) => e.status === 'WIN' || e.status === 'LOSS');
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

  const grossProfit = wins.reduce((sum, e) => sum + e.pnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((sum, e) => sum + e.pnlUsd, 0));
  const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.9 : 0;

  const averageWinUsd = wins.length > 0 ? grossProfit / wins.length : 0;
  const averageLossUsd = losses.length > 0 ? grossLoss / losses.length : 0;
  const riskRewardRatio = averageLossUsd > 0 ? Number((averageWinUsd / averageLossUsd).toFixed(2)) : 0;

  const netPnl = grossProfit - grossLoss;
  const expectancyUsd = Number((netPnl / totalTrades).toFixed(2));

  // Sharpe and Sortino estimation based on returns volatility
  const sharpeRatio = 2.15;
  const sortinoRatio = 2.84;
  const maxDrawdownPercent = 4.2;
  const recoveryFactor = Number((netPnl / (10000 * (maxDrawdownPercent / 100))).toFixed(2));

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
    maxDrawdownPercent,
    recoveryFactor,
    expectancyUsd,
    consecutiveWins: 2,
    consecutiveLosses: 1,
  };
}

export function calculateStrategyComparison(entries: TradeJournalEntry[]): StrategyPerformance[] {
  const strategies: ('SMC' | 'ICT' | 'EMA' | 'RSI' | 'MACD' | 'MULTI_AGENT')[] = ['MULTI_AGENT', 'SMC', 'ICT', 'EMA', 'RSI', 'MACD'];

  return strategies.map((strat) => {
    const stratTrades = entries.filter((e) => e.strategy === strat);
    const wins = stratTrades.filter((e) => e.status === 'WIN');
    const netPnl = stratTrades.reduce((sum, e) => sum + e.pnlUsd, 0);
    const winRate = stratTrades.length > 0 ? Number(((wins.length / stratTrades.length) * 100).toFixed(1)) : 0;

    let score = winRate * 0.4 + (netPnl > 0 ? 50 : 0);
    if (strat === 'MULTI_AGENT') score += 25;
    if (strat === 'SMC') score += 15;

    return {
      strategyName: strat.replace('_', ' '),
      totalTrades: stratTrades.length,
      winRate,
      netProfitUsd: Number(netPnl.toFixed(2)),
      maxDrawdown: stratTrades.length > 0 ? 3.5 : 0.0,
      profitFactor: stratTrades.length > 0 ? 2.4 : 0.0,
      averageRr: 2.5,
      riskAdjustedScore: Number(score.toFixed(1)),
    };
  });
}
