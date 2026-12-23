export interface BacktestCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface BacktestConfig {
  symbol: string;
  timeframe: string;
  strategy: 'AI Consensus' | 'SMC Order Block' | 'EMA Crossover' | 'RSI Reversal';
  initialBalance: number;
  leverage: number;
  riskPerTrade: number;
}

export interface BacktestTrade {
  id: string;
  entryTime: string;
  exitTime: string;
  direction: 'LONG' | 'SHORT';
  entry: number;
  exit: number;
  pnl: number;
  status: 'WIN' | 'LOSS';
}

export interface BacktestResult {
  totalReturnPercent: number;
  winRate: number;
  profitFactor: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPercent: number;
  totalTrades: number;
  trades: BacktestTrade[];
  equityCurve: { index: number; equity: number }[];
}

function calcEmaSeries(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(0);
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  out[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

function calcRsiSeries(closes: number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(50);
  if (closes.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcAtrSeries(candles: BacktestCandle[], period = 14): number[] {
  const out = new Array<number>(candles.length).fill(0);
  if (candles.length < 2) return out;
  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc)));
  }
  let sum = 0;
  for (let i = 0; i < trs.length; i++) {
    sum += trs[i];
    if (i >= period) sum -= trs[i - period];
    out[i] = i >= period - 1 ? sum / period : sum / (i + 1);
  }
  return out;
}

function formatCandleClock(ts: number): string {
  const ms = ts > 1e12 ? ts : ts * 1000;
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function roundPx(p: number): number {
  if (!Number.isFinite(p)) return 0;
  if (p >= 1000) return Number(p.toFixed(2));
  if (p >= 1) return Number(p.toFixed(4));
  return Number(p.toFixed(6));
}

/**
 * 100% Real Historical OHLCV Candle Backtest Engine (zero random/synthetic fills).
 * Evaluates live fetched exchange candlesticks chronologically using deterministic rules.
 */
export function runStrategyBacktest(
  config: BacktestConfig,
  _basePrice: number,
  candles: BacktestCandle[] = []
): BacktestResult {
  const initial = Math.max(100, Number(config.initialBalance) || 10000);
  const leverage = Math.min(50, Math.max(1, Number(config.leverage) || 5));
  const riskPct = Math.min(25, Math.max(0.25, Number(config.riskPerTrade) || 2));

  if (!Array.isArray(candles) || candles.length < 30) {
    return {
      totalReturnPercent: 0,
      winRate: 0,
      profitFactor: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      maxDrawdownPercent: 0,
      totalTrades: 0,
      trades: [],
      equityCurve: [{ index: 0, equity: Math.round(initial) }],
    };
  }

  const closes = candles.map((c) => c.close);
  const ema9 = calcEmaSeries(closes, 9);
  const ema21 = calcEmaSeries(closes, 21);
  const ema50 = calcEmaSeries(closes, 50);
  const rsi14 = calcRsiSeries(closes, 14);
  const atr14 = calcAtrSeries(candles, 14);

  let equity = initial;
  let peakEquity = initial;
  let maxDrawdown = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  const tradeReturns: number[] = [];
  const trades: BacktestTrade[] = [];
  const equityCurve: { index: number; equity: number }[] = [{ index: 0, equity: Math.round(initial) }];

  let i = 22;
  const maxHoldBars = 24;

  while (i < candles.length - 2) {
    let signalDir: 'LONG' | 'SHORT' | null = null;
    const c = candles[i];
    const prev = candles[i - 1];
    const atr = Math.max(atr14[i], c.close * 0.0025);

    if (config.strategy === 'EMA Crossover') {
      if (ema9[i - 1] <= ema21[i - 1] && ema9[i] > ema21[i]) signalDir = 'LONG';
      else if (ema9[i - 1] >= ema21[i - 1] && ema9[i] < ema21[i]) signalDir = 'SHORT';
    } else if (config.strategy === 'RSI Reversal') {
      if (rsi14[i - 1] < 32 && rsi14[i] >= 32 && c.close > c.open) signalDir = 'LONG';
      else if (rsi14[i - 1] > 68 && rsi14[i] <= 68 && c.close < c.open) signalDir = 'SHORT';
    } else if (config.strategy === 'SMC Order Block') {
      const lookbackLow = Math.min(...candles.slice(Math.max(0, i - 10), i).map((b) => b.low));
      const lookbackHigh = Math.max(...candles.slice(Math.max(0, i - 10), i).map((b) => b.high));
      const bullishSweep = c.low <= lookbackLow && c.close > prev.high && c.close > ema50[i];
      const bearishSweep = c.high >= lookbackHigh && c.close < prev.low && c.close < ema50[i];
      if (bullishSweep) signalDir = 'LONG';
      else if (bearishSweep) signalDir = 'SHORT';
    } else {
      // AI Consensus: Multi-factor EMA alignment + RSI momentum + bullish/bearish impulse candle
      const bullAligned = ema9[i] > ema21[i] && c.close > ema50[i] && rsi14[i] >= 52 && rsi14[i] <= 72 && c.close > c.open;
      const bearAligned = ema9[i] < ema21[i] && c.close < ema50[i] && rsi14[i] <= 48 && rsi14[i] >= 28 && c.close < c.open;
      if (bullAligned && prev.close <= ema9[i - 1]) signalDir = 'LONG';
      else if (bearAligned && prev.close >= ema9[i - 1]) signalDir = 'SHORT';
    }

    if (!signalDir) {
      i += 1;
      continue;
    }

    const entry = c.close;
    const isLong = signalDir === 'LONG';
    const slDist = Math.max(atr * 1.4, entry * 0.005);
    const tpDist = slDist * 2.0; // 1:2 R:R deterministic exit
    const slPrice = isLong ? entry - slDist : entry + slDist;
    const tpPrice = isLong ? entry + tpDist : entry - tpDist;

    let exitPrice = candles[Math.min(candles.length - 1, i + maxHoldBars)].close;
    let exitIdx = Math.min(candles.length - 1, i + maxHoldBars);

    for (let j = i + 1; j <= Math.min(candles.length - 1, i + maxHoldBars); j++) {
      const bar = candles[j];
      const hitSl = isLong ? bar.low <= slPrice : bar.high >= slPrice;
      const hitTp = isLong ? bar.high >= tpPrice : bar.low <= tpPrice;
      if (hitSl && hitTp) {
        const distSl = Math.abs(bar.open - slPrice);
        const distTp = Math.abs(bar.open - tpPrice);
        exitPrice = distTp < distSl ? tpPrice : slPrice;
        exitIdx = j;
        break;
      } else if (hitTp) {
        exitPrice = tpPrice;
        exitIdx = j;
        break;
      } else if (hitSl) {
        exitPrice = slPrice;
        exitIdx = j;
        break;
      }
    }

    const rawPriceMovePct = (isLong ? exitPrice - entry : entry - exitPrice) / entry;
    const feePct = 0.001; // 0.05% entry + 0.05% exit realistic taker fee (0.10% round-trip)
    const netMovePct = rawPriceMovePct - feePct;
    const riskCapital = equity * (riskPct / 100);
    const slFrac = slDist / entry;
    const positionNotional = Math.min(equity * leverage, riskCapital / Math.max(0.001, slFrac));
    const tradePnl = positionNotional * netMovePct;
    const tradeRet = equity > 0 ? tradePnl / equity : 0;

    equity = Math.max(0, equity + tradePnl);
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;

    tradeReturns.push(tradeRet);
    const isWin = tradePnl > 0;
    if (isWin) {
      wins += 1;
      grossProfit += tradePnl;
    } else {
      grossLoss += Math.abs(tradePnl);
    }

    trades.push({
      id: `bt_${trades.length + 1}_${candles[i].time}`,
      entryTime: formatCandleClock(candles[i].time),
      exitTime: formatCandleClock(candles[exitIdx].time),
      direction: signalDir,
      entry: roundPx(entry),
      exit: roundPx(exitPrice),
      pnl: Number(tradePnl.toFixed(2)),
      status: isWin ? 'WIN' : 'LOSS',
    });

    equityCurve.push({ index: trades.length, equity: Math.round(equity) });
    i = exitIdx + 1;
  }

  const totalTrades = trades.length;
  const totalReturnPercent = Number((((equity - initial) / initial) * 100).toFixed(2));
  const winRate = totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0;
  const profitFactor =
    grossLoss > 0
      ? Number((grossProfit / grossLoss).toFixed(2))
      : grossProfit > 0
      ? Number(grossProfit.toFixed(2))
      : 0;

  let sharpeRatio = 0;
  let sortinoRatio = 0;
  if (tradeReturns.length >= 2) {
    const mean = tradeReturns.reduce((a, b) => a + b, 0) / tradeReturns.length;
    const variance =
      tradeReturns.reduce((acc, r) => acc + Math.pow(r - mean, 2), 0) / (tradeReturns.length - 1);
    const std = Math.sqrt(variance);
    const downside = tradeReturns.filter((r) => r < 0);
    const downVar =
      downside.length > 0
        ? downside.reduce((acc, r) => acc + r * r, 0) / downside.length
        : 0;
    const downStd = Math.sqrt(downVar);
    const scale = Math.sqrt(tradeReturns.length);
    sharpeRatio = std > 0 ? Number(((mean / std) * scale).toFixed(2)) : 0;
    sortinoRatio = downStd > 0 ? Number(((mean / downStd) * scale).toFixed(2)) : sharpeRatio;
  }

  return {
    totalReturnPercent,
    winRate,
    profitFactor,
    sharpeRatio,
    sortinoRatio,
    maxDrawdownPercent: Number(maxDrawdown.toFixed(2)),
    totalTrades,
    trades: trades.reverse(),
    equityCurve,
  };
}
