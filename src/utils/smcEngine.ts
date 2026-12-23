export interface SMCZone {
  id: string;
  type: 'bullish_ob' | 'bearish_ob' | 'bullish_fvg' | 'bearish_fvg';
  top: number;
  bottom: number;
  startIndex: number;
  startTime: number;
  mitigated: boolean;
}

export interface SMCStructureLine {
  id: string;
  type: 'bullish_bos' | 'bearish_bos' | 'bullish_choch' | 'bearish_choch';
  price: number;
  startIndex: number;
  startTime: number;
  endIndex: number;
  endTime: number;
}

export interface SMCAnalysisResult {
  zones: SMCZone[];
  structureLines: SMCStructureLine[];
  marketTrend: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  recentEvent: 'BOS' | 'CHoCH' | 'NONE';
  chochDetected: boolean;
  bosDetected: boolean;
}

export function analyzeSMC(candles: { time: number; open: number; high: number; low: number; close: number; volume: number }[]): SMCAnalysisResult {
  if (candles.length < 20) {
    return { zones: [], structureLines: [], marketTrend: 'NEUTRAL', recentEvent: 'NONE', chochDetected: false, bosDetected: false };
  }

  const zones: SMCZone[] = [];
  const structureLines: SMCStructureLine[] = [];

  let trSum = 0;
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  const atr = trSum / (candles.length - 1);

  // Swing Highs & Lows (5-bar fractal)
  interface SwingPoint {
    index: number;
    price: number;
    type: 'HIGH' | 'LOW';
    time: number;
  }
  const swings: SwingPoint[] = [];
  const lookback = 3;

  for (let i = lookback; i < candles.length - lookback; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (candles[i].high <= candles[i - j].high || candles[i].high <= candles[i + j].high) isHigh = false;
      if (candles[i].low >= candles[i - j].low || candles[i].low >= candles[i + j].low) isLow = false;
    }
    if (isHigh) swings.push({ index: i, price: candles[i].high, type: 'HIGH', time: candles[i].time });
    if (isLow) swings.push({ index: i, price: candles[i].low, type: 'LOW', time: candles[i].time });
  }

  let trend: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  let lastConfirmedHigh: SwingPoint | null = null;
  let lastConfirmedLow: SwingPoint | null = null;
  let chochDetected = false;
  let bosDetected = false;
  let recentEvent: 'BOS' | 'CHoCH' | 'NONE' = 'NONE';

  for (let i = 10; i < candles.length; i++) {
    const c = candles[i];
    const availableSwings = swings.filter(s => s.index + lookback <= i);
    const recentHighs = availableSwings.filter(s => s.type === 'HIGH');
    const recentLows = availableSwings.filter(s => s.type === 'LOW');

    const latestHigh = recentHighs[recentHighs.length - 1];
    const latestLow = recentLows[recentLows.length - 1];

    if (latestHigh) lastConfirmedHigh = latestHigh;
    if (latestLow) lastConfirmedLow = latestLow;

    if (lastConfirmedHigh && c.close > lastConfirmedHigh.price) {
      if (trend === 'BEARISH' || trend === 'NEUTRAL') {
        trend = 'BULLISH';
        chochDetected = true;
        recentEvent = 'CHoCH';
        structureLines.push({
          id: `choch_bull_${i}`,
          type: 'bullish_choch',
          price: lastConfirmedHigh.price,
          startIndex: lastConfirmedHigh.index,
          startTime: lastConfirmedHigh.time,
          endIndex: i,
          endTime: c.time
        });

        for (let k = i - 1; k >= lastConfirmedHigh.index; k--) {
          if (candles[k].close < candles[k].open) {
            zones.push({
              id: `ob_bull_choch_${i}`,
              type: 'bullish_ob',
              top: candles[k].high,
              bottom: candles[k].low,
              startIndex: k,
              startTime: candles[k].time,
              mitigated: false
            });
            break;
          }
        }
      } else if (trend === 'BULLISH') {
        bosDetected = true;
        recentEvent = 'BOS';
        structureLines.push({
          id: `bos_bull_${i}`,
          type: 'bullish_bos',
          price: lastConfirmedHigh.price,
          startIndex: lastConfirmedHigh.index,
          startTime: lastConfirmedHigh.time,
          endIndex: i,
          endTime: c.time
        });

        for (let k = i - 1; k >= lastConfirmedHigh.index; k--) {
          if (candles[k].close < candles[k].open) {
            zones.push({
              id: `ob_bull_bos_${i}`,
              type: 'bullish_ob',
              top: candles[k].high,
              bottom: candles[k].low,
              startIndex: k,
              startTime: candles[k].time,
              mitigated: false
            });
            break;
          }
        }
      }
    }

    if (lastConfirmedLow && c.close < lastConfirmedLow.price) {
      if (trend === 'BULLISH' || trend === 'NEUTRAL') {
        trend = 'BEARISH';
        chochDetected = true;
        recentEvent = 'CHoCH';
        structureLines.push({
          id: `choch_bear_${i}`,
          type: 'bearish_choch',
          price: lastConfirmedLow.price,
          startIndex: lastConfirmedLow.index,
          startTime: lastConfirmedLow.time,
          endIndex: i,
          endTime: c.time
        });

        for (let k = i - 1; k >= lastConfirmedLow.index; k--) {
          if (candles[k].close > candles[k].open) {
            zones.push({
              id: `ob_bear_choch_${i}`,
              type: 'bearish_ob',
              top: candles[k].high,
              bottom: candles[k].low,
              startIndex: k,
              startTime: candles[k].time,
              mitigated: false
            });
            break;
          }
        }
      } else if (trend === 'BEARISH') {
        bosDetected = true;
        recentEvent = 'BOS';
        structureLines.push({
          id: `bos_bear_${i}`,
          type: 'bearish_bos',
          price: lastConfirmedLow.price,
          startIndex: lastConfirmedLow.index,
          startTime: lastConfirmedLow.time,
          endIndex: i,
          endTime: c.time
        });

        for (let k = i - 1; k >= lastConfirmedLow.index; k--) {
          if (candles[k].close > candles[k].open) {
            zones.push({
              id: `ob_bear_bos_${i}`,
              type: 'bearish_ob',
              top: candles[k].high,
              bottom: candles[k].low,
              startIndex: k,
              startTime: candles[k].time,
              mitigated: false
            });
            break;
          }
        }
      }
    }
  }

  // FVGs
  for (let i = 2; i < candles.length; i++) {
    const c0 = candles[i - 2];
    const c1 = candles[i - 1];
    const c2 = candles[i];
    const body1 = Math.abs(c1.close - c1.open);

    if (body1 > 1.2 * atr) {
      if (c2.low > c0.high) {
        zones.push({
          id: `fvg_bull_${i}`,
          type: 'bullish_fvg',
          top: c2.low,
          bottom: c0.high,
          startIndex: i - 2,
          startTime: c0.time,
          mitigated: false
        });
      }
      if (c2.high < c0.low) {
        zones.push({
          id: `fvg_bear_${i}`,
          type: 'bearish_fvg',
          top: c0.low,
          bottom: c2.high,
          startIndex: i - 2,
          startTime: c0.time,
          mitigated: false
        });
      }
    }
  }

  // Mitigation (FVGs form across startIndex..startIndex+2, so scan starts at startIndex+3)
  for (const zone of zones) {
    const isFvg = zone.type.includes('fvg');
    const scanStart = isFvg ? zone.startIndex + 3 : zone.startIndex + 1;
    for (let k = scanStart; k < candles.length; k++) {
      const c = candles[k];
      if (zone.type.includes('bullish')) {
        if (c.low <= zone.bottom) { zone.mitigated = true; break; }
      } else {
        if (c.high >= zone.top) { zone.mitigated = true; break; }
      }
    }
  }

  return {
    zones,
    structureLines,
    marketTrend: trend,
    recentEvent,
    chochDetected,
    bosDetected
  };
}
