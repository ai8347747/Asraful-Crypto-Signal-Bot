import { formatSignalPrice } from './signalCenterStore';

export interface OrderflowCandleInput {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface AggTradeTick {
  id: string;
  price: number;
  qty: number;
  quoteQty: number;
  time: number;
  isBuyerMaker: boolean; // false = aggressive buyer (Ask), true = aggressive seller (Bid)
}

export interface OrderflowServerSnapshot {
  symbol: string;
  source: string;
  updatedAt: number;
  trades: AggTradeTick[];
  spotPrice: number | null;
  perpMarkPrice: number | null;
  basisPct: number | null;
  depth?: {
    bids: [number, number][];
    asks: [number, number][];
    bidUsd: number;
    askUsd: number;
    obiPct: number;
  };
}

export interface FootprintRow {
  priceLevel: number;
  askVolUsd: number;
  bidVolUsd: number;
  totalVolUsd: number;
  netDeltaUsd: number;
  imbalanceType: 'BUY_IMBALANCE' | 'SELL_IMBALANCE' | 'BALANCED';
  imbalanceRatio: number;
  isPoc: boolean;
}

export interface OrderflowCandleDelta {
  time: number;
  buyVolUsd: number;
  sellVolUsd: number;
  netDeltaUsd: number;
  cvdUsd: number;
  fromLiveAggTrades: boolean;
}

export interface OrderflowFootprintReport {
  symbol: string;
  timeframe: string;
  updatedAt: number;
  dataMode: 'LIVE_AGG_TRADES' | 'HYBRID_OHLCV';
  tradeCount: number;
  sourceLabel: string;
  // Module 1: Delta River
  latestCandleDeltaUsd: number;
  latestCandleDeltaFormatted: string;
  avgAbsDeltaUsd: number;
  cvdUsd: number;
  deltaRiverSlope: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  deltaRiverSeries: OrderflowCandleDelta[];
  // Module 2: Footprint Cluster & Stacked Imbalance (>= 300%)
  tickSize: number;
  stackedImbalanceType: 'STACKED_BUY' | 'STACKED_SELL' | 'NONE';
  stackedImbalanceCount: number;
  maxImbalanceRatio: number;
  footprintPocPrice: number;
  footprintRows: FootprintRow[];
  // Module 3: Absorption & Exhaustion Detector
  absorptionSignal: 'BULLISH_ABSORPTION' | 'BEARISH_ABSORPTION' | 'CLEAR';
  absorptionDetail: string;
  // Module 4: Trapped Traders Detector
  trappedTraders: 'TRAPPED_LONGS' | 'TRAPPED_SHORTS' | 'CLEAR';
  trappedDetail: string;
  // Module 5: Session Volume Profile Value Area
  sessionVah: number;
  sessionPoc: number;
  sessionVal: number;
  lvnLevels: number[];
  priceLocationInVa: 'ABOVE_VAH' | 'INSIDE_VA' | 'BELOW_VAL';
  // Module 6: Delta River Divergence Guard
  deltaDivergence: 'BEARISH_DELTA_DIVERGENCE' | 'BULLISH_DELTA_DIVERGENCE' | 'NONE';
  blocksLong: boolean;
  blocksShort: boolean;
  blockReason: string | null;
  confidenceBonus: number;
  // Unified telemetry line
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  summaryLine: string;
  spotPrice: number | null;
  perpMarkPrice: number | null;
  basisPct: number | null;
}

export function formatCompactUsdDelta(valueUsd: number): string {
  const abs = Math.abs(valueUsd);
  const sign = valueUsd > 0 ? '+' : valueUsd < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)}K`;
  return `${sign}${abs.toFixed(0)}`;
}

function getTimeframeMs(tf: string): number {
  const m: Record<string, number> = {
    '1m': 60_000,
    '3m': 180_000,
    '5m': 300_000,
    '15m': 900_000,
    '30m': 1_800_000,
    '1h': 3_600_000,
    '2h': 7_200_000,
    '4h': 14_400_000,
    '1d': 86_400_000,
  };
  return m[tf] || 900_000;
}

function computeNiceTickSize(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 1;
  const raw = price * 0.0006;
  const pow10 = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / pow10;
  let step = 1;
  if (norm >= 5) step = 5;
  else if (norm >= 2) step = 2;
  const result = step * pow10;
  return Number(result.toPrecision(4));
}

function snapToBucket(price: number, tickSize: number): number {
  if (tickSize <= 0) return price;
  const snapped = Math.round(price / tickSize) * tickSize;
  const decimals = tickSize < 1 ? Math.min(8, Math.ceil(-Math.log10(tickSize)) + 1) : 2;
  return Number(snapped.toFixed(decimals));
}

export async function fetchOrderflowSnapshot(
  symbol: string,
  timeframe: string = '15m',
  limit: number = 1000
): Promise<OrderflowServerSnapshot | null> {
  try {
    const res = await fetch(
      `/api/market/orderflow?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(timeframe)}&limit=${limit}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !Array.isArray(data.trades)) return null;
    return data as OrderflowServerSnapshot;
  } catch {
    return null;
  }
}

export function subscribeBinanceAggTrades(
  symbol: string,
  onTradesUpdate: (trades: AggTradeTick[]) => void
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const buffer: AggTradeTick[] = [];

  const flush = () => {
    flushTimer = null;
    if (closed || buffer.length === 0) return;
    onTradesUpdate(buffer.slice(-2000));
  };

  const connect = () => {
    if (closed) return;
    const streamName = `${symbol.toLowerCase()}@aggTrade`;
    try {
      ws = new WebSocket(`wss://fstream.binance.com/ws/${streamName}`);
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          const price = parseFloat(msg?.p);
          const qty = parseFloat(msg?.q);
          const time = Number(msg?.T);
          if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) return;
          buffer.push({
            id: String(msg?.a ?? `${time}_${price}`),
            price,
            qty,
            quoteQty: price * qty,
            time: Number.isFinite(time) ? time : Date.now(),
            isBuyerMaker: Boolean(msg?.m),
          });
          if (buffer.length > 2500) {
            buffer.splice(0, buffer.length - 2000);
          }
          if (!flushTimer) {
            flushTimer = setTimeout(flush, 450);
          }
        } catch {
          // ignore malformed tick
        }
      };
      ws.onclose = () => {
        if (!closed) {
          reconnectTimer = setTimeout(connect, 4000);
        }
      };
      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          // ignore
        }
      };
    } catch {
      if (!closed) {
        reconnectTimer = setTimeout(connect, 5000);
      }
    }
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (flushTimer) clearTimeout(flushTimer);
    try {
      ws?.close();
    } catch {
      // ignore
    }
  };
}

export function mergeAggTrades(restTrades: AggTradeTick[], wsTrades: AggTradeTick[]): AggTradeTick[] {
  if (wsTrades.length === 0) return restTrades.slice(-2500);
  if (restTrades.length === 0) return wsTrades.slice(-2500);
  const seen = new Set<string>();
  const merged: AggTradeTick[] = [];
  for (const t of [...restTrades, ...wsTrades]) {
    const key = `${t.id}_${t.time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(t);
  }
  merged.sort((a, b) => a.time - b.time);
  return merged.slice(-2500);
}

export function analyzeOrderflowFootprint(params: {
  symbol: string;
  timeframe: string;
  candles: OrderflowCandleInput[];
  trades?: AggTradeTick[];
  spotPrice?: number | null;
  perpMarkPrice?: number | null;
  basisPct?: number | null;
  sourceLabel?: string;
}): OrderflowFootprintReport {
  const {
    symbol,
    timeframe,
    candles,
    trades = [],
    spotPrice = null,
    perpMarkPrice = null,
    basisPct = null,
    sourceLabel = 'BINANCE_FUTURES_AGG',
  } = params;

  const now = Date.now();
  const lastCandle = candles[candles.length - 1];
  const livePrice = lastCandle?.close || perpMarkPrice || spotPrice || 0;

  if (!candles || candles.length < 10 || livePrice <= 0) {
    return {
      symbol,
      timeframe,
      updatedAt: now,
      dataMode: 'HYBRID_OHLCV',
      tradeCount: trades.length,
      sourceLabel,
      latestCandleDeltaUsd: 0,
      latestCandleDeltaFormatted: '+0',
      avgAbsDeltaUsd: 0,
      cvdUsd: 0,
      deltaRiverSlope: 'NEUTRAL',
      deltaRiverSeries: [],
      tickSize: 1,
      stackedImbalanceType: 'NONE',
      stackedImbalanceCount: 0,
      maxImbalanceRatio: 1,
      footprintPocPrice: livePrice,
      footprintRows: [],
      absorptionSignal: 'CLEAR',
      absorptionDetail: 'Awaiting sufficient OHLCV & trade history.',
      trappedTraders: 'CLEAR',
      trappedDetail: 'No trapped positions detected.',
      sessionVah: livePrice,
      sessionPoc: livePrice,
      sessionVal: livePrice,
      lvnLevels: [],
      priceLocationInVa: 'INSIDE_VA',
      deltaDivergence: 'NONE',
      blocksLong: false,
      blocksShort: false,
      blockReason: null,
      confidenceBonus: 0,
      bias: 'NEUTRAL',
      summaryLine: 'Delta +0 (Neutral) • Stacked Imbalance: None • Absorption: Clear',
      spotPrice,
      perpMarkPrice,
      basisPct,
    };
  }

  const tfMs = getTimeframeMs(timeframe);
  const recentCandles = candles.slice(-30);

  // Module 1: Delta River (Per-Candle Net Delta & CVD Flow)
  const candleTradeBuckets = new Map<number, { buyVolUsd: number; sellVolUsd: number; count: number }>();
  for (const t of trades) {
    const bucketTime = Math.floor(t.time / tfMs) * tfMs;
    const prev = candleTradeBuckets.get(bucketTime) || { buyVolUsd: 0, sellVolUsd: 0, count: 0 };
    if (t.isBuyerMaker) {
      prev.sellVolUsd += t.quoteQty;
    } else {
      prev.buyVolUsd += t.quoteQty;
    }
    prev.count += 1;
    candleTradeBuckets.set(bucketTime, prev);
  }

  let runningCvd = 0;
  let liveBucketCount = 0;
  const deltaRiverSeries: OrderflowCandleDelta[] = recentCandles.map((c) => {
    const bucketTime = Math.floor(c.time / tfMs) * tfMs;
    const realBucket = candleTradeBuckets.get(bucketTime);
    let buyVolUsd = 0;
    let sellVolUsd = 0;
    let fromLiveAggTrades = false;

    if (realBucket && realBucket.count >= 5) {
      buyVolUsd = realBucket.buyVolUsd;
      sellVolUsd = realBucket.sellVolUsd;
      fromLiveAggTrades = true;
      liveBucketCount += 1;
    } else {
      // Deterministic OHLCV body/wick volume delta approximation when trade tick history doesn't extend 30 bars back
      const totalQuoteVol = c.volume * c.close;
      const range = Math.max(1e-9, c.high - c.low);
      const buyRatio = Math.min(0.92, Math.max(0.08, (c.close - c.low) / range));
      buyVolUsd = totalQuoteVol * buyRatio;
      sellVolUsd = totalQuoteVol * (1 - buyRatio);
    }

    const netDeltaUsd = buyVolUsd - sellVolUsd;
    runningCvd += netDeltaUsd;
    return {
      time: c.time,
      buyVolUsd,
      sellVolUsd,
      netDeltaUsd,
      cvdUsd: runningCvd,
      fromLiveAggTrades,
    };
  });

  const dataMode: 'LIVE_AGG_TRADES' | 'HYBRID_OHLCV' =
    trades.length >= 25 || liveBucketCount > 0 ? 'LIVE_AGG_TRADES' : 'HYBRID_OHLCV';

  const latestDelta = deltaRiverSeries[deltaRiverSeries.length - 1];
  const latestCandleDeltaUsd = latestDelta?.netDeltaUsd ?? 0;
  const latestCandleDeltaFormatted = formatCompactUsdDelta(latestCandleDeltaUsd);

  const absDeltas = deltaRiverSeries.slice(-20).map((d) => Math.abs(d.netDeltaUsd));
  const avgAbsDeltaUsd =
    absDeltas.length > 0 ? absDeltas.reduce((acc, v) => acc + v, 0) / absDeltas.length : 0;

  const cvdTail = deltaRiverSeries.slice(-6);
  const cvdStart = cvdTail[0]?.cvdUsd ?? 0;
  const cvdEnd = cvdTail[cvdTail.length - 1]?.cvdUsd ?? 0;
  const cvdMove = cvdEnd - cvdStart;
  const deltaRiverSlope: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    cvdMove > avgAbsDeltaUsd * 0.35
      ? 'BULLISH'
      : cvdMove < -avgAbsDeltaUsd * 0.35
      ? 'BEARISH'
      : 'NEUTRAL';

  // Module 2: Footprint Cluster & Stacked Imbalance (>= 300%)
  const tickSize = computeNiceTickSize(livePrice);
  const activeTrades =
    trades.length > 0 ? trades.slice(-1500) : [];

  const levelMap = new Map<number, { askVolUsd: number; bidVolUsd: number }>();
  if (activeTrades.length >= 10) {
    for (const t of activeTrades) {
      const bucket = snapToBucket(t.price, tickSize);
      const prev = levelMap.get(bucket) || { askVolUsd: 0, bidVolUsd: 0 };
      if (t.isBuyerMaker) {
        prev.bidVolUsd += t.quoteQty; // Seller hit Bid
      } else {
        prev.askVolUsd += t.quoteQty; // Buyer lifted Ask
      }
      levelMap.set(bucket, prev);
    }
  } else {
    // Synthesize price-level distribution across recent 4 candles deterministically from OHLCV
    const last4 = recentCandles.slice(-4);
    for (const c of last4) {
      const steps = 6;
      const step = Math.max(tickSize, (c.high - c.low) / steps);
      const quoteVol = (c.volume * c.close) / steps;
      const bullFrac = Math.min(0.85, Math.max(0.15, (c.close - c.low) / Math.max(1e-9, c.high - c.low)));
      for (let s = 0; s < steps; s++) {
        const px = snapToBucket(c.low + s * step, tickSize);
        const prev = levelMap.get(px) || { askVolUsd: 0, bidVolUsd: 0 };
        prev.askVolUsd += quoteVol * bullFrac;
        prev.bidVolUsd += quoteVol * (1 - bullFrac);
        levelMap.set(px, prev);
      }
    }
  }

  const sortedPrices = Array.from(levelMap.keys()).sort((a, b) => a - b);
  let pocPrice = livePrice;
  let pocVol = -1;
  let maxImbalanceRatio = 1;

  const rawRows: FootprintRow[] = sortedPrices.map((priceLevel) => {
    const cell = levelMap.get(priceLevel)!;
    const totalVolUsd = cell.askVolUsd + cell.bidVolUsd;
    if (totalVolUsd > pocVol) {
      pocVol = totalVolUsd;
      pocPrice = priceLevel;
    }
    return {
      priceLevel,
      askVolUsd: cell.askVolUsd,
      bidVolUsd: cell.bidVolUsd,
      totalVolUsd,
      netDeltaUsd: cell.askVolUsd - cell.bidVolUsd,
      imbalanceType: 'BALANCED',
      imbalanceRatio: 1,
      isPoc: false,
    };
  });

  // Diagonal footprint comparison: Buy Imbalance compares Ask(i) vs Bid(i-1); Sell Imbalance compares Bid(i) vs Ask(i+1)
  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (row.priceLevel === pocPrice) row.isPoc = true;
    const lowerBid = i > 0 ? rawRows[i - 1].bidVolUsd : row.bidVolUsd;
    const upperAsk = i < rawRows.length - 1 ? rawRows[i + 1].askVolUsd : row.askVolUsd;

    const buyRatio = row.askVolUsd / Math.max(1, lowerBid);
    const sellRatio = row.bidVolUsd / Math.max(1, upperAsk);

    if (buyRatio >= 3.0 && row.askVolUsd > row.bidVolUsd * 1.5 && row.askVolUsd > 0) {
      row.imbalanceType = 'BUY_IMBALANCE';
      row.imbalanceRatio = Number(Math.min(99, buyRatio).toFixed(2));
      if (row.imbalanceRatio > maxImbalanceRatio) maxImbalanceRatio = row.imbalanceRatio;
    } else if (sellRatio >= 3.0 && row.bidVolUsd > row.askVolUsd * 1.5 && row.bidVolUsd > 0) {
      row.imbalanceType = 'SELL_IMBALANCE';
      row.imbalanceRatio = Number(Math.min(99, sellRatio).toFixed(2));
      if (row.imbalanceRatio > maxImbalanceRatio) maxImbalanceRatio = row.imbalanceRatio;
    } else {
      row.imbalanceRatio = Number(Math.max(buyRatio, sellRatio).toFixed(2));
    }
  }

  let maxBuyStreak = 0;
  let curBuyStreak = 0;
  let maxSellStreak = 0;
  let curSellStreak = 0;
  for (const row of rawRows) {
    if (row.imbalanceType === 'BUY_IMBALANCE') {
      curBuyStreak += 1;
      curSellStreak = 0;
      if (curBuyStreak > maxBuyStreak) maxBuyStreak = curBuyStreak;
    } else if (row.imbalanceType === 'SELL_IMBALANCE') {
      curSellStreak += 1;
      curBuyStreak = 0;
      if (curSellStreak > maxSellStreak) maxSellStreak = curSellStreak;
    } else {
      curBuyStreak = 0;
      curSellStreak = 0;
    }
  }

  let stackedImbalanceType: 'STACKED_BUY' | 'STACKED_SELL' | 'NONE' = 'NONE';
  let stackedImbalanceCount = 0;
  if (maxBuyStreak >= 3 && maxBuyStreak >= maxSellStreak) {
    stackedImbalanceType = 'STACKED_BUY';
    stackedImbalanceCount = maxBuyStreak;
  } else if (maxSellStreak >= 3) {
    stackedImbalanceType = 'STACKED_SELL';
    stackedImbalanceCount = maxSellStreak;
  }

  // Keep top ~14 rows centered around live price/POC for clean Footprint Matrix rendering
  const sortedDesc = [...rawRows].sort((a, b) => b.priceLevel - a.priceLevel);
  const nearestIdx = sortedDesc.reduce(
    (bestIdx, r, idx) =>
      Math.abs(r.priceLevel - livePrice) < Math.abs(sortedDesc[bestIdx].priceLevel - livePrice) ? idx : bestIdx,
    0
  );
  const windowStart = Math.max(0, nearestIdx - 7);
  const footprintRows = sortedDesc.slice(windowStart, windowStart + 14);

  // Module 3: Absorption & Exhaustion Detector
  const last2 = recentCandles.slice(-2);
  const last2Delta = deltaRiverSeries.slice(-2);
  const prevBar = last2[0];
  const curBar = last2[last2.length - 1];
  const curDeltaVal = last2Delta[last2Delta.length - 1]?.netDeltaUsd ?? 0;

  const recentLow = Math.min(...recentCandles.slice(-15).map((c) => c.low));
  const recentHigh = Math.max(...recentCandles.slice(-15).map((c) => c.high));
  const lowerWick = curBar ? Math.min(curBar.open, curBar.close) - curBar.low : 0;
  const upperWick = curBar ? curBar.high - Math.max(curBar.open, curBar.close) : 0;
  const bodySize = curBar ? Math.abs(curBar.close - curBar.open) : 0;

  let absorptionSignal: 'BULLISH_ABSORPTION' | 'BEARISH_ABSORPTION' | 'CLEAR' = 'CLEAR';
  let absorptionDetail = 'Balanced orderflow — no passive wall absorption detected.';

  if (
    curDeltaVal < -avgAbsDeltaUsd * 1.8 &&
    curBar &&
    curBar.low <= recentLow * 1.004 &&
    (lowerWick > bodySize * 0.9 || curBar.close >= curBar.open)
  ) {
    absorptionSignal = 'BULLISH_ABSORPTION';
    absorptionDetail = `Passive buyers absorbed heavy selling (${formatCompactUsdDelta(curDeltaVal)}) near ${formatSignalPrice(curBar.low)} support.`;
  } else if (
    curDeltaVal > avgAbsDeltaUsd * 1.8 &&
    curBar &&
    curBar.high >= recentHigh * 0.996 &&
    (upperWick > bodySize * 0.9 || curBar.close <= curBar.open)
  ) {
    absorptionSignal = 'BEARISH_ABSORPTION';
    absorptionDetail = `Passive sellers absorbed aggressive buying (${formatCompactUsdDelta(curDeltaVal)}) near ${formatSignalPrice(curBar.high)} resistance.`;
  }

  // Module 4: Trapped Traders Detector
  let trappedTraders: 'TRAPPED_LONGS' | 'TRAPPED_SHORTS' | 'CLEAR' = 'CLEAR';
  let trappedDetail = 'No high-delta breakout failure detected.';

  const prevDeltaVal = last2Delta[0]?.netDeltaUsd ?? 0;
  if (
    prevBar &&
    curBar &&
    (curDeltaVal > avgAbsDeltaUsd * 1.35 || prevDeltaVal > avgAbsDeltaUsd * 1.35) &&
    curBar.high >= recentHigh * 0.997 &&
    curBar.close < prevBar.close &&
    upperWick > bodySize * 0.6
  ) {
    trappedTraders = 'TRAPPED_LONGS';
    trappedDetail = `Aggressive late buyers trapped above ${formatSignalPrice(curBar.close)} after failed high sweep.`;
  } else if (
    prevBar &&
    curBar &&
    (curDeltaVal < -avgAbsDeltaUsd * 1.35 || prevDeltaVal < -avgAbsDeltaUsd * 1.35) &&
    curBar.low <= recentLow * 1.003 &&
    curBar.close > prevBar.close &&
    lowerWick > bodySize * 0.6
  ) {
    trappedTraders = 'TRAPPED_SHORTS';
    trappedDetail = `Aggressive late sellers trapped below ${formatSignalPrice(curBar.close)} after failed low sweep.`;
  }

  // Module 5: Session Volume Profile Value Area (70% Value Area -> VAH / POC / VAL + LVN)
  const vpSlice = candles.slice(-96);
  const vpMin = Math.min(...vpSlice.map((c) => c.low));
  const vpMax = Math.max(...vpSlice.map((c) => c.high));
  const bins = 28;
  const vpStep = Math.max(1e-9, (vpMax - vpMin) / bins);
  const vpVols = new Array<number>(bins).fill(0);
  let totalVpVol = 0;

  for (const c of vpSlice) {
    const tp = (c.high + c.low + c.close) / 3;
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((tp - vpMin) / vpStep)));
    const quoteV = c.volume * tp;
    vpVols[idx] += quoteV;
    totalVpVol += quoteV;
  }

  let pocIdx = 0;
  for (let i = 1; i < bins; i++) {
    if (vpVols[i] > vpVols[pocIdx]) pocIdx = i;
  }
  const sessionPoc = vpMin + (pocIdx + 0.5) * vpStep;

  let vaVol = vpVols[pocIdx];
  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  const targetVaVol = totalVpVol * 0.7;

  while (vaVol < targetVaVol && (lowIdx > 0 || highIdx < bins - 1)) {
    const leftVol = lowIdx > 0 ? vpVols[lowIdx - 1] : -1;
    const rightVol = highIdx < bins - 1 ? vpVols[highIdx + 1] : -1;
    if (rightVol >= leftVol && highIdx < bins - 1) {
      highIdx += 1;
      vaVol += vpVols[highIdx];
    } else if (lowIdx > 0) {
      lowIdx -= 1;
      vaVol += vpVols[lowIdx];
    } else {
      break;
    }
  }

  const sessionVah = vpMin + (highIdx + 1) * vpStep;
  const sessionVal = vpMin + lowIdx * vpStep;

  const avgBinVol = totalVpVol / bins;
  const lvnLevels: number[] = [];
  for (let i = 1; i < bins - 1; i++) {
    if (
      vpVols[i] > 0 &&
      vpVols[i] < avgBinVol * 0.55 &&
      vpVols[i] < vpVols[i - 1] &&
      vpVols[i] < vpVols[i + 1]
    ) {
      lvnLevels.push(vpMin + (i + 0.5) * vpStep);
    }
  }

  const priceLocationInVa: 'ABOVE_VAH' | 'INSIDE_VA' | 'BELOW_VAL' =
    livePrice > sessionVah ? 'ABOVE_VAH' : livePrice < sessionVal ? 'BELOW_VAL' : 'INSIDE_VA';

  // Module 6: Delta River Divergence Guard (Blocks Counter-Delta Signals)
  const priceWindow = recentCandles.slice(-8);
  const priceStart = priceWindow[0]?.close ?? livePrice;
  const priceMovePct = priceStart > 0 ? ((livePrice - priceStart) / priceStart) * 100 : 0;

  let deltaDivergence: 'BEARISH_DELTA_DIVERGENCE' | 'BULLISH_DELTA_DIVERGENCE' | 'NONE' = 'NONE';
  let blocksLong = false;
  let blocksShort = false;
  let blockReason: string | null = null;

  if (priceMovePct > 0.25 && deltaRiverSlope === 'BEARISH') {
    deltaDivergence = 'BEARISH_DELTA_DIVERGENCE';
    blocksLong = true;
    blockReason = `Delta River Divergence Guard: Price +${priceMovePct.toFixed(2)}% while CVD flowing Bearish (${formatCompactUsdDelta(cvdMove)})`;
  } else if (priceMovePct < -0.25 && deltaRiverSlope === 'BULLISH') {
    deltaDivergence = 'BULLISH_DELTA_DIVERGENCE';
    blocksShort = true;
    blockReason = `Delta River Divergence Guard: Price ${priceMovePct.toFixed(2)}% while CVD flowing Bullish (${formatCompactUsdDelta(cvdMove)})`;
  }

  if (absorptionSignal === 'BEARISH_ABSORPTION' || trappedTraders === 'TRAPPED_LONGS') {
    blocksLong = true;
    if (!blockReason) {
      blockReason = trappedTraders === 'TRAPPED_LONGS' ? trappedDetail : absorptionDetail;
    }
  }
  if (absorptionSignal === 'BULLISH_ABSORPTION' || trappedTraders === 'TRAPPED_SHORTS') {
    blocksShort = true;
    if (!blockReason) {
      blockReason = trappedTraders === 'TRAPPED_SHORTS' ? trappedDetail : absorptionDetail;
    }
  }

  let confidenceBonus = 0;
  if (stackedImbalanceType === 'STACKED_BUY' && deltaRiverSlope === 'BULLISH' && !blocksLong) {
    confidenceBonus += 3;
  } else if (stackedImbalanceType === 'STACKED_SELL' && deltaRiverSlope === 'BEARISH' && !blocksShort) {
    confidenceBonus += 3;
  }
  if (absorptionSignal !== 'CLEAR' || trappedTraders !== 'CLEAR') {
    confidenceBonus += 2;
  }

  const bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    deltaRiverSlope === 'BULLISH' && stackedImbalanceType !== 'STACKED_SELL'
      ? 'BULLISH'
      : deltaRiverSlope === 'BEARISH' && stackedImbalanceType !== 'STACKED_BUY'
      ? 'BEARISH'
      : 'NEUTRAL';

  const stackedSummary =
    stackedImbalanceType === 'STACKED_BUY'
      ? `Stacked Buy x${stackedImbalanceCount} (${Math.round(maxImbalanceRatio * 100)}%)`
      : stackedImbalanceType === 'STACKED_SELL'
      ? `Stacked Sell x${stackedImbalanceCount} (${Math.round(maxImbalanceRatio * 100)}%)`
      : 'No 3x Stacked Wall';

  const absSummary =
    absorptionSignal === 'BULLISH_ABSORPTION'
      ? 'Bullish Absorption'
      : absorptionSignal === 'BEARISH_ABSORPTION'
      ? 'Bearish Absorption'
      : 'Clear';

  const summaryLine = `Delta ${latestCandleDeltaFormatted} (${
    deltaRiverSlope === 'BULLISH' ? 'Rising' : deltaRiverSlope === 'BEARISH' ? 'Falling' : 'Flat'
  }) • ${stackedSummary} • Absorption: ${absSummary} • POC ${formatSignalPrice(sessionPoc)}`;

  return {
    symbol,
    timeframe,
    updatedAt: now,
    dataMode,
    tradeCount: trades.length,
    sourceLabel,
    latestCandleDeltaUsd,
    latestCandleDeltaFormatted,
    avgAbsDeltaUsd,
    cvdUsd: runningCvd,
    deltaRiverSlope,
    deltaRiverSeries,
    tickSize,
    stackedImbalanceType,
    stackedImbalanceCount,
    maxImbalanceRatio,
    footprintPocPrice: pocPrice,
    footprintRows,
    absorptionSignal,
    absorptionDetail,
    trappedTraders,
    trappedDetail,
    sessionVah,
    sessionPoc,
    sessionVal,
    lvnLevels,
    priceLocationInVa,
    deltaDivergence,
    blocksLong,
    blocksShort,
    blockReason,
    confidenceBonus,
    bias,
    summaryLine,
    spotPrice,
    perpMarkPrice,
    basisPct,
  };
}
