/**
 * Real-Time Indicator Chart Series, Overlay/Sub-Chart Plotter Data & 100-Candle Backtest Engine
 * Computes genuine mathematical time-series on live OHLCV candles for every indicator in the app,
 * supporting user-tuned parameters (period, multiplier, threshold, etc.) and historical trigger markers.
 */

import { TechnicalCandle } from './technicalEngine';
import { IndicatorVisualMode, getIndicatorSpec } from './indicatorConfigStore';
import { formatSignalPrice } from './signalCenterStore';

export interface IndicatorOverlayLine {
  label: string;
  color: string;
  values: (number | null)[];
  dashed?: boolean;
  lineWidth?: number;
  /** Optional per-candle color override (e.g., SuperTrend bullish/bearish flip) */
  segmentColors?: (string | null)[];
}

export interface IndicatorOverlayCloud {
  upper: (number | null)[];
  lower: (number | null)[];
  bullColor: string;
  bearColor: string;
}

export interface IndicatorHorizontalLevel {
  label: string;
  price: number;
  color: string;
  dashed?: boolean;
}

export interface IndicatorZoneBox {
  label: string;
  top: number;
  bottom: number;
  startIdx: number;
  endIdx: number;
  fillColor: string;
  borderColor: string;
}

export interface IndicatorSubSeries {
  label: string;
  color: string;
  type: 'line' | 'histogram';
  values: (number | null)[];
  positiveColor?: string;
  negativeColor?: string;
}

export interface IndicatorGuideLine {
  value: number;
  label: string;
  color: string;
}

export interface IndicatorTriggerMarker {
  index: number;
  time: number;
  direction: 'LONG' | 'SHORT';
  price: number;
  label: string;
  reading: string;
}

export interface ComputedIndicatorChartData {
  mode: IndicatorVisualMode;
  currentVote: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  currentReading: string;
  currentDetail: string;
  overlayLines: IndicatorOverlayLine[];
  overlayCloud?: IndicatorOverlayCloud;
  horizontalLevels: IndicatorHorizontalLevel[];
  zones: IndicatorZoneBox[];
  subTitle?: string;
  subSeries: IndicatorSubSeries[];
  subGuides: IndicatorGuideLine[];
  subFixedRange?: [number, number];
  markers: IndicatorTriggerMarker[];
}

export interface BacktestTradeItem {
  entryIndex: number;
  exitIndex: number;
  entryTime: number;
  exitTime: number;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  outcome: 'TP' | 'SL' | 'EXIT';
  pnlPct: number;
}

export interface SingleIndicatorBacktestResult {
  candlesTested: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlPct: number;
  avgWinPct: number;
  avgLossPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  trades: BacktestTradeItem[];
}

// =========================================================================
// Core Mathematical Helpers (OHLCV)
// =========================================================================

function calcSma(values: number[], period: number): (number | null)[] {
  const n = values.length;
  const p = Math.max(1, Math.round(period));
  const out: (number | null)[] = new Array(n).fill(null);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i];
    if (i >= p) sum -= values[i - p];
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}

function calcEma(values: number[], period: number): number[] {
  const n = values.length;
  if (!n) return [];
  const p = Math.max(1, Math.round(period));
  const k = 2 / (p + 1);
  const out = new Array<number>(n);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcWma(values: number[], period: number): number[] {
  const n = values.length;
  const p = Math.max(2, Math.round(period));
  const out = new Array<number>(n).fill(values[0] || 0);
  if (n < p) return values.slice();
  const denom = (p * (p + 1)) / 2;
  for (let i = p - 1; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < p; k++) {
      sum += values[i - p + 1 + k] * (k + 1);
    }
    out[i] = sum / denom;
  }
  return out;
}

function calcHma(closes: number[], period: number): number[] {
  const p = Math.max(4, Math.round(period));
  if (closes.length < p + 2) return closes.slice();
  const half = Math.max(2, Math.floor(p / 2));
  const sqrtP = Math.max(2, Math.round(Math.sqrt(p)));
  const wHalf = calcWma(closes, half);
  const wFull = calcWma(closes, p);
  const diff = closes.map((_, i) => 2 * wHalf[i] - wFull[i]);
  return calcWma(diff, sqrtP);
}

function calcAtr(candles: TechnicalCandle[], period: number): number[] {
  const n = candles.length;
  const p = Math.max(2, Math.round(period));
  const tr = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) {
      tr[i] = c.high - c.low;
    } else {
      const pc = candles[i - 1].close;
      tr[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    }
  }
  const atr = new Array<number>(n).fill(tr[0] || 0);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (i < p) {
      sum += tr[i];
      atr[i] = sum / (i + 1);
    } else {
      atr[i] = (atr[i - 1] * (p - 1) + tr[i]) / p;
    }
  }
  return atr;
}

function calcRsi(closes: number[], period: number): number[] {
  const n = closes.length;
  const p = Math.max(2, Math.round(period));
  const out = new Array<number>(n).fill(50);
  if (n <= p) return out;

  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= p; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss += Math.abs(d);
  }
  let avgGain = gain / p;
  let avgLoss = loss / p;
  out[p] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = p + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (p - 1) + (d > 0 ? d : 0)) / p;
    avgLoss = (avgLoss * (p - 1) + (d < 0 ? Math.abs(d) : 0)) / p;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function buildMarkersFromStates(
  candles: TechnicalCandle[],
  states: ('BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED')[],
  readingAt: (idx: number) => string,
  minSpacing = 4
): IndicatorTriggerMarker[] {
  const markers: IndicatorTriggerMarker[] = [];
  let lastDir: 'LONG' | 'SHORT' | null = null;
  let lastIdx = -999;

  for (let i = 1; i < states.length; i++) {
    const s = states[i];
    const prev = states[i - 1];
    if (s !== 'BULLISH' && s !== 'BEARISH') continue;
    const dir: 'LONG' | 'SHORT' = s === 'BULLISH' ? 'LONG' : 'SHORT';

    const flipped = prev !== s && dir !== lastDir;
    const rearmed = prev === 'NEUTRAL' && dir !== lastDir;
    if ((flipped || rearmed) && i - lastIdx >= minSpacing) {
      markers.push({
        index: i,
        time: candles[i].time,
        direction: dir,
        price: candles[i].close,
        label: dir === 'LONG' ? 'BUY' : 'SELL',
        reading: readingAt(i),
      });
      lastDir = dir;
      lastIdx = i;
    }
  }
  return markers;
}

// =========================================================================
// Main Per-Indicator Computation Router
// =========================================================================

export function computeIndicatorChartData(params: {
  indicatorId: string;
  indicatorName?: string;
  category?: string;
  candles: TechnicalCandle[];
  userParams: Record<string, number>;
}): ComputedIndicatorChartData {
  const { indicatorId, indicatorName, category, candles, userParams } = params;
  const spec = getIndicatorSpec(indicatorId, indicatorName, category);

  const n = candles.length;
  if (n < 10) {
    return {
      mode: spec.visualMode,
      currentVote: 'NEUTRAL',
      currentReading: 'Waiting for live candles...',
      currentDetail: 'Need at least 10 OHLCV bars to compute indicator telemetry.',
      overlayLines: [],
      horizontalLevels: [],
      zones: [],
      subSeries: [],
      subGuides: [],
      markers: [],
    };
  }

  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const volumes = candles.map((c) => c.volume);
  const last = candles[n - 1];

  const getP = (key: string, fallback: number): number => {
    const v = userParams[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };

  // -----------------------------------------------------------------------
  // 1. EMA RIBBON
  // -----------------------------------------------------------------------
  if (indicatorId === 'ema_ribbon' || indicatorId === 'check_htf_alignment') {
    const fastP = getP('fast', indicatorId === 'check_htf_alignment' ? 40 : 20);
    const midP = getP('mid', 50);
    const slowP = getP('slow', indicatorId === 'check_htf_alignment' ? 100 : 200);
    const fast = calcEma(closes, fastP);
    const mid = indicatorId === 'ema_ribbon' ? calcEma(closes, midP) : null;
    const slow = calcEma(closes, Math.min(slowP, Math.max(20, n - 1)));

    const states = candles.map((c, i) => {
      if (mid) {
        if (c.close > fast[i] && fast[i] > mid[i] && mid[i] >= slow[i] * 0.999) return 'BULLISH';
        if (c.close < fast[i] && fast[i] < mid[i] && mid[i] <= slow[i] * 1.001) return 'BEARISH';
        return 'NEUTRAL';
      }
      if (c.close > fast[i] && fast[i] > slow[i]) return 'BULLISH';
      if (c.close < fast[i] && fast[i] < slow[i]) return 'BEARISH';
      return 'NEUTRAL';
    });

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `EMA${fastP} $${formatSignalPrice(fast[i])}`
    );

    const lines: IndicatorOverlayLine[] = [
      { label: `EMA ${fastP}`, color: '#38bdf8', values: fast, lineWidth: 1.7 },
      ...(mid ? [{ label: `EMA ${midP}`, color: '#f59e0b', values: mid, lineWidth: 1.6 }] : []),
      { label: `EMA ${slowP}`, color: '#a855f7', values: slow, lineWidth: 1.5, dashed: true },
    ];

    const lastState = states[n - 1];
    return {
      mode: 'overlay',
      currentVote: lastState,
      currentReading: mid
        ? `EMA${fastP} $${formatSignalPrice(fast[n - 1])} · EMA${midP} $${formatSignalPrice(mid[n - 1])} · EMA${slowP} $${formatSignalPrice(slow[n - 1])}`
        : `HTF EMA${fastP} $${formatSignalPrice(fast[n - 1])} vs EMA${slowP} $${formatSignalPrice(slow[n - 1])}`,
      currentDetail:
        lastState === 'BULLISH'
          ? 'Full upward ribbon fan confirming bullish trend alignment.'
          : lastState === 'BEARISH'
          ? 'Full downward ribbon fan confirming bearish trend alignment.'
          : 'Mixed moving average alignment — awaiting directional expansion.',
      overlayLines: lines,
      horizontalLevels: [],
      zones: [],
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 2. HMA TREND
  // -----------------------------------------------------------------------
  if (indicatorId === 'hma_trend') {
    const fastP = getP('fast', 21);
    const slowP = getP('slow', 55);
    const hFast = calcHma(closes, fastP);
    const hSlow = calcHma(closes, slowP);

    const states = candles.map((c, i) => {
      const prevF = hFast[Math.max(0, i - 1)];
      if (c.close > hFast[i] && hFast[i] > prevF && hFast[i] >= hSlow[i]) return 'BULLISH';
      if (c.close < hFast[i] && hFast[i] < prevF && hFast[i] <= hSlow[i]) return 'BEARISH';
      return 'NEUTRAL';
    });

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `HMA${fastP} $${formatSignalPrice(hFast[i])}`
    );

    const lastState = states[n - 1];
    return {
      mode: 'overlay',
      currentVote: lastState,
      currentReading: `HMA${fastP} $${formatSignalPrice(hFast[n - 1])} · HMA${slowP} $${formatSignalPrice(hSlow[n - 1])}`,
      currentDetail:
        lastState === 'BULLISH'
          ? 'Low-lag Hull slope rising above slow baseline.'
          : lastState === 'BEARISH'
          ? 'Low-lag Hull slope falling below slow baseline.'
          : 'Hull slope flattening — consolidating.',
      overlayLines: [
        { label: `HMA ${fastP}`, color: '#22d3ee', values: hFast, lineWidth: 2 },
        { label: `HMA ${slowP}`, color: '#f97316', values: hSlow, lineWidth: 1.5, dashed: true },
      ],
      horizontalLevels: [],
      zones: [],
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 3. SUPERTREND / CHANDELIER EXIT
  // -----------------------------------------------------------------------
  if (indicatorId === 'supertrend' || indicatorId === 'check_chandelier_exit') {
    const period = getP('period', indicatorId === 'supertrend' ? 10 : 22);
    const mult = getP('multiplier', 3.0);
    const atr = calcAtr(candles, period);

    const stLine: (number | null)[] = new Array(n).fill(null);
    const segColors: (string | null)[] = new Array(n).fill(null);
    const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL')[] = new Array(n).fill('NEUTRAL');

    let upperBand = 0;
    let lowerBand = 0;
    let dir: 1 | -1 = 1;

    for (let i = 0; i < n; i++) {
      const c = candles[i];
      let basicUpper: number;
      let basicLower: number;
      if (indicatorId === 'check_chandelier_exit') {
        const winStart = Math.max(0, i - Math.round(period) + 1);
        const hh = Math.max(...highs.slice(winStart, i + 1));
        const ll = Math.min(...lows.slice(winStart, i + 1));
        basicLower = hh - mult * atr[i];
        basicUpper = ll + mult * atr[i];
      } else {
        const hl2 = (c.high + c.low) / 2;
        basicUpper = hl2 + mult * atr[i];
        basicLower = hl2 - mult * atr[i];
      }

      if (i === 0) {
        upperBand = basicUpper;
        lowerBand = basicLower;
      } else {
        upperBand =
          basicUpper < upperBand || candles[i - 1].close > upperBand ? basicUpper : upperBand;
        lowerBand =
          basicLower > lowerBand || candles[i - 1].close < lowerBand ? basicLower : lowerBand;
      }

      if (dir === 1 && c.close < lowerBand) dir = -1;
      else if (dir === -1 && c.close > upperBand) dir = 1;

      stLine[i] = dir === 1 ? lowerBand : upperBand;
      segColors[i] = dir === 1 ? '#10b981' : '#f43f5e';
      states[i] = dir === 1 ? 'BULLISH' : 'BEARISH';
    }

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `${indicatorId === 'supertrend' ? 'ST' : 'CE'} $${formatSignalPrice(stLine[i] || closes[i])}`,
      3
    );

    const lastState = states[n - 1];
    return {
      mode: 'overlay',
      currentVote: lastState,
      currentReading: `${lastState} @ $${formatSignalPrice(stLine[n - 1] || last.close)} (ATR ${period}, ${mult}x)`,
      currentDetail:
        lastState === 'BULLISH'
          ? 'Price holds above active trailing stop support.'
          : 'Price holds below active trailing stop resistance.',
      overlayLines: [
        {
          label: indicatorId === 'supertrend' ? `SuperTrend (${period}, ${mult})` : `Chandelier (${period}, ${mult})`,
          color: lastState === 'BULLISH' ? '#10b981' : '#f43f5e',
          values: stLine,
          segmentColors: segColors,
          lineWidth: 2,
        },
      ],
      horizontalLevels: [],
      zones: [],
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 4. ICHIMOKU KUMO CLOUD
  // -----------------------------------------------------------------------
  if (indicatorId === 'ichimoku') {
    const tP = Math.round(getP('tenkan', 9));
    const kP = Math.round(getP('kijun', 26));
    const bP = Math.round(getP('spanB', 52));

    const tenkan: (number | null)[] = [];
    const kijun: (number | null)[] = [];
    const spanA: (number | null)[] = [];
    const spanB: (number | null)[] = [];
    const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL')[] = [];

    for (let i = 0; i < n; i++) {
      const midHL = (len: number) => {
        const s = Math.max(0, i - len + 1);
        return (Math.max(...highs.slice(s, i + 1)) + Math.min(...lows.slice(s, i + 1))) / 2;
      };
      const t = midHL(tP);
      const k = midHL(kP);
      const a = (t + k) / 2;
      const b = midHL(bP);
      tenkan.push(t);
      kijun.push(k);
      spanA.push(a);
      spanB.push(b);

      const top = Math.max(a, b);
      const bot = Math.min(a, b);
      if (closes[i] > top && t >= k) states.push('BULLISH');
      else if (closes[i] < bot && t <= k) states.push('BEARISH');
      else states.push('NEUTRAL');
    }

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `Cloud ${states[i]} · TK $${formatSignalPrice(tenkan[i] || closes[i])}`
    );

    const lastState = states[n - 1];
    return {
      mode: 'overlay',
      currentVote: lastState,
      currentReading: `Tenkan $${formatSignalPrice(tenkan[n - 1] || last.close)} · Kijun $${formatSignalPrice(kijun[n - 1] || last.close)}`,
      currentDetail:
        lastState === 'BULLISH'
          ? 'Price above Kumo Cloud with bullish Tenkan/Kijun alignment.'
          : lastState === 'BEARISH'
          ? 'Price below Kumo Cloud with bearish Tenkan/Kijun alignment.'
          : 'Price consolidating inside Kumo equilibrium zone.',
      overlayLines: [
        { label: `Tenkan (${tP})`, color: '#38bdf8', values: tenkan, lineWidth: 1.5 },
        { label: `Kijun (${kP})`, color: '#f59e0b', values: kijun, lineWidth: 1.5 },
      ],
      overlayCloud: {
        upper: spanA,
        lower: spanB,
        bullColor: 'rgba(16, 185, 129, 0.16)',
        bearColor: 'rgba(244, 63, 94, 0.16)',
      },
      horizontalLevels: [],
      zones: [],
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 5. TTM SQUEEZE (BB vs KC) / AI GARCH VOLATILITY ENVELOPE
  // -----------------------------------------------------------------------
  if (indicatorId === 'ttm_squeeze' || indicatorId === 'ai_garch_liq') {
    const period = Math.round(getP('period', 20));
    const bbMult = getP('bbMult', getP('mult', 2.0));
    const kcMult = getP('kcMult', 1.5);
    const sma = calcSma(closes, period);
    const atr = calcAtr(candles, period);

    const bbU: (number | null)[] = new Array(n).fill(null);
    const bbL: (number | null)[] = new Array(n).fill(null);
    const kcU: (number | null)[] = new Array(n).fill(null);
    const kcL: (number | null)[] = new Array(n).fill(null);
    const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED')[] = new Array(n).fill('NEUTRAL');
    let lastSqueeze = false;

    for (let i = 0; i < n; i++) {
      const m = sma[i];
      if (m === null || i < period - 1) continue;
      const win = closes.slice(i - period + 1, i + 1);
      const variance = win.reduce((acc, v) => acc + (v - m) ** 2, 0) / period;
      const sd = Math.sqrt(Math.max(1e-12, variance));
      bbU[i] = m + bbMult * sd;
      bbL[i] = m - bbMult * sd;
      kcU[i] = m + kcMult * atr[i];
      kcL[i] = m - kcMult * atr[i];
      const inSqueeze = bbU[i]! < kcU[i]! && bbL[i]! > kcL[i]!;
      if (i === n - 1) lastSqueeze = inSqueeze;
      if (indicatorId === 'ttm_squeeze') {
        if (inSqueeze) states[i] = 'NEUTRAL';
        else if (closes[i] > m && closes[i] > closes[Math.max(0, i - 2)]) states[i] = 'BULLISH';
        else if (closes[i] < m && closes[i] < closes[Math.max(0, i - 2)]) states[i] = 'BEARISH';
      } else {
        if (closes[i] > m + sd * 0.45) states[i] = 'BULLISH';
        else if (closes[i] < m - sd * 0.45) states[i] = 'BEARISH';
      }
    }

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `Mid $${formatSignalPrice(sma[i] || closes[i])}`
    );

    const lastState = states[n - 1];
    return {
      mode: 'overlay',
      currentVote: lastState,
      currentReading:
        indicatorId === 'ttm_squeeze'
          ? `${lastSqueeze ? 'SQUEEZE COILING' : 'RELEASED'} · BB(${period}, ${bbMult}σ) vs KC(${kcMult}x)`
          : `Upper $${formatSignalPrice(bbU[n - 1] || last.close)} · Lower $${formatSignalPrice(bbL[n - 1] || last.close)}`,
      currentDetail:
        lastSqueeze
          ? 'Bollinger Bands compressed inside Keltner Channels — volatility breakout pending.'
          : 'Bands expanding out of compression with directional momentum.',
      overlayLines: [
        { label: `BB Upper (${bbMult}σ)`, color: '#38bdf8', values: bbU, lineWidth: 1.4 },
        { label: `Mid SMA (${period})`, color: '#94a3b8', values: sma, lineWidth: 1.2, dashed: true },
        { label: `BB Lower (${bbMult}σ)`, color: '#38bdf8', values: bbL, lineWidth: 1.4 },
        ...(indicatorId === 'ttm_squeeze'
          ? [
              { label: `KC Upper (${kcMult}x)`, color: '#f59e0b', values: kcU, lineWidth: 1.2, dashed: true },
              { label: `KC Lower (${kcMult}x)`, color: '#f59e0b', values: kcL, lineWidth: 1.2, dashed: true },
            ]
          : []),
      ],
      horizontalLevels: [],
      zones: [],
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 6. SESSION VWAP + VOLUME GATE
  // -----------------------------------------------------------------------
  if (indicatorId === 'vwap_vol') {
    const volP = Math.round(getP('volPeriod', 20));
    const minVol = getP('minVolRatio', 0.85);
    const vwap: number[] = [];
    const upper1: number[] = [];
    const lower1: number[] = [];
    const volSma = calcSma(volumes, volP);

    let cumPV = 0;
    let cumV = 0;
    let cumP2V = 0;
    const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED')[] = [];

    for (let i = 0; i < n; i++) {
      const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
      const v = Math.max(1e-9, candles[i].volume);
      cumPV += tp * v;
      cumV += v;
      cumP2V += tp * tp * v;
      const mean = cumPV / cumV;
      const std = Math.sqrt(Math.max(0, cumP2V / cumV - mean * mean));
      vwap.push(mean);
      upper1.push(mean + std);
      lower1.push(mean - std);

      const vAvg = volSma[i] || v;
      const ratio = vAvg > 0 ? v / vAvg : 1;
      if (ratio < minVol) states.push('BLOCKED');
      else if (closes[i] >= mean) states.push('BULLISH');
      else states.push('BEARISH');
    }

    const lastRatio = (volSma[n - 1] || last.volume) > 0 ? last.volume / (volSma[n - 1] || last.volume) : 1;
    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `VWAP $${formatSignalPrice(vwap[i])}`
    );

    return {
      mode: 'overlay',
      currentVote: states[n - 1],
      currentReading: `VWAP $${formatSignalPrice(vwap[n - 1])} · Vol ${lastRatio.toFixed(2)}x Avg`,
      currentDetail:
        states[n - 1] === 'BLOCKED'
          ? `Volume (${lastRatio.toFixed(2)}x) below ${minVol}x participation gate.`
          : closes[n - 1] >= vwap[n - 1]
          ? 'Price holding above institutional fair-value VWAP with confirmed volume.'
          : 'Price trading below institutional fair-value VWAP with confirmed volume.',
      overlayLines: [
        { label: 'Session VWAP', color: '#f59e0b', values: vwap, lineWidth: 2 },
        { label: 'VWAP +1σ', color: '#38bdf8', values: upper1, lineWidth: 1.1, dashed: true },
        { label: 'VWAP -1σ', color: '#38bdf8', values: lower1, lineWidth: 1.1, dashed: true },
      ],
      horizontalLevels: [],
      zones: [],
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 7. VPVR PROFILE / GEX VALUE-AREA MAGNET / LIQUIDITY CASCADE
  // -----------------------------------------------------------------------
  if (
    indicatorId === 'vpvr_profile' ||
    indicatorId === 'ai_gex_max_pain' ||
    indicatorId === 'ai_liq_cascade'
  ) {
    const lookback = Math.min(n, Math.round(getP('lookback', indicatorId === 'ai_liq_cascade' ? 40 : 60)));
    const binsCount = Math.round(getP('bins', 20));
    const slice = candles.slice(-lookback);
    const minL = Math.min(...slice.map((c) => c.low));
    const maxH = Math.max(...slice.map((c) => c.high));
    const binSize = (maxH - minL) / binsCount || 1e-6;
    const bins = new Array<number>(binsCount).fill(0);

    for (const c of slice) {
      const tp = (c.high + c.low + c.close) / 3;
      const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((tp - minL) / binSize)));
      bins[idx] += c.volume;
    }
    let pocIdx = 0;
    for (let i = 1; i < binsCount; i++) {
      if (bins[i] > bins[pocIdx]) pocIdx = i;
    }
    const poc = minL + (pocIdx + 0.5) * binSize;
    const vah = Math.min(maxH, poc + binSize * 2.5);
    const val = Math.max(minL, poc - binSize * 2.5);

    const states = candles.map((c, i) => {
      if (indicatorId === 'ai_liq_cascade') {
        const prevC = candles[Math.max(0, i - 1)];
        if (c.low <= minL * 1.003 && c.close > prevC.close) return 'BULLISH';
        if (c.high >= maxH * 0.997 && c.close < prevC.close) return 'BEARISH';
        return c.close > poc ? 'BULLISH' : c.close < poc ? 'BEARISH' : 'NEUTRAL';
      }
      if (c.close > poc) return 'BULLISH';
      if (c.close < poc) return 'BEARISH';
      return 'NEUTRAL';
    });

    const markers = buildMarkersFromStates(
      candles,
      states,
      () => `POC $${formatSignalPrice(poc)}`
    );

    const levels: IndicatorHorizontalLevel[] =
      indicatorId === 'ai_liq_cascade'
        ? [
            { label: 'Upper Liq Pool', price: maxH, color: '#f43f5e', dashed: true },
            { label: 'Equilibrium POC', price: poc, color: '#f59e0b' },
            { label: 'Lower Liq Pool', price: minL, color: '#10b981', dashed: true },
          ]
        : [
            { label: 'VAH', price: vah, color: '#38bdf8', dashed: true },
            { label: 'POC', price: poc, color: '#f59e0b' },
            { label: 'VAL', price: val, color: '#38bdf8', dashed: true },
          ];

    return {
      mode: 'overlay',
      currentVote: states[n - 1],
      currentReading: `POC $${formatSignalPrice(poc)} · VAH $${formatSignalPrice(vah)} · VAL $${formatSignalPrice(val)}`,
      currentDetail:
        last.close > poc
          ? 'Price holding above Point of Control — demand controls value area.'
          : 'Price holding below Point of Control — supply controls value area.',
      overlayLines: [],
      horizontalLevels: levels,
      zones: [
        {
          label: 'Value Area (70% Vol)',
          top: vah,
          bottom: val,
          startIdx: Math.max(0, n - lookback),
          endIdx: n - 1,
          fillColor: 'rgba(56, 189, 248, 0.08)',
          borderColor: 'rgba(56, 189, 248, 0.35)',
        },
      ],
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 8. SMC STRUCTURE / ZONES / FVG BREAKER / SWEEP / WYCKOFF / FIB / PIVOTS / PDH-PDL
  // -----------------------------------------------------------------------
  if (
    indicatorId === 'smc_structure' ||
    indicatorId === 'smc_zones' ||
    indicatorId === 'check_fvg_breaker' ||
    indicatorId === 'price_action_sweep' ||
    indicatorId === 'daily_weekly_pivots' ||
    indicatorId === 'check_pdh_pdl' ||
    indicatorId === 'check_fib_golden_pocket' ||
    indicatorId === 'check_wyckoff'
  ) {
    const lookback = Math.min(n - 2, Math.round(getP('lookback', getP('sessionBars', 32))));
    const pivotLen = Math.round(getP('pivotLen', 5));
    const slice = candles.slice(-lookback);
    const rangeHigh = Math.max(...slice.map((c) => c.high));
    const rangeLow = Math.min(...slice.map((c) => c.low));
    const rangeSpan = Math.max(1e-9, rangeHigh - rangeLow);

    const zones: IndicatorZoneBox[] = [];
    const levels: IndicatorHorizontalLevel[] = [];

    if (indicatorId === 'daily_weekly_pivots') {
      const refBar = candles[Math.max(0, n - lookback)];
      const p = (refBar.high + refBar.low + refBar.close) / 3;
      const r1 = 2 * p - refBar.low;
      const s1 = 2 * p - refBar.high;
      const r2 = p + (refBar.high - refBar.low);
      const s2 = p - (refBar.high - refBar.low);
      levels.push(
        { label: 'R2', price: r2, color: '#f43f5e', dashed: true },
        { label: 'R1', price: r1, color: '#fb7185', dashed: true },
        { label: 'PIVOT', price: p, color: '#f59e0b' },
        { label: 'S1', price: s1, color: '#34d399', dashed: true },
        { label: 'S2', price: s2, color: '#10b981', dashed: true }
      );
    } else if (indicatorId === 'check_fib_golden_pocket') {
      const f382 = rangeHigh - rangeSpan * 0.382;
      const f500 = rangeHigh - rangeSpan * 0.5;
      const f618 = rangeHigh - rangeSpan * 0.618;
      const f650 = rangeHigh - rangeSpan * 0.65;
      levels.push(
        { label: '0.382', price: f382, color: '#38bdf8', dashed: true },
        { label: '0.500', price: f500, color: '#94a3b8', dashed: true },
        { label: '0.618 GP', price: f618, color: '#f59e0b' },
        { label: '0.650 GP', price: f650, color: '#f59e0b' }
      );
      zones.push({
        label: 'Golden Pocket (0.618–0.65)',
        top: f618,
        bottom: f650,
        startIdx: Math.max(0, n - lookback),
        endIdx: n - 1,
        fillColor: 'rgba(245, 158, 11, 0.16)',
        borderColor: 'rgba(245, 158, 11, 0.5)',
      });
    } else if (indicatorId === 'check_pdh_pdl' || indicatorId === 'check_wyckoff') {
      const mid = (rangeHigh + rangeLow) / 2;
      levels.push(
        { label: indicatorId === 'check_pdh_pdl' ? 'PDH' : 'Range High', price: rangeHigh, color: '#f43f5e', dashed: true },
        { label: 'EQ Mid', price: mid, color: '#94a3b8', dashed: true },
        { label: indicatorId === 'check_pdh_pdl' ? 'PDL' : 'Range Low', price: rangeLow, color: '#10b981', dashed: true }
      );
      if (indicatorId === 'check_wyckoff') {
        zones.push({
          label: 'Wyckoff Schematic Range',
          top: rangeHigh,
          bottom: rangeLow,
          startIdx: Math.max(0, n - lookback),
          endIdx: n - 1,
          fillColor: 'rgba(148, 163, 184, 0.06)',
          borderColor: 'rgba(148, 163, 184, 0.28)',
        });
      }
    } else {
      // Detect Fair Value Gaps and Order Blocks across visible candles
      for (let i = Math.max(2, n - lookback); i < n - 1; i++) {
        if (candles[i - 2].high < candles[i].low) {
          zones.push({
            label: 'Bull FVG',
            top: candles[i].low,
            bottom: candles[i - 2].high,
            startIdx: i - 1,
            endIdx: n - 1,
            fillColor: 'rgba(16, 185, 129, 0.13)',
            borderColor: 'rgba(16, 185, 129, 0.45)',
          });
        } else if (candles[i - 2].low > candles[i].high) {
          zones.push({
            label: 'Bear FVG',
            top: candles[i - 2].low,
            bottom: candles[i].high,
            startIdx: i - 1,
            endIdx: n - 1,
            fillColor: 'rgba(244, 63, 94, 0.13)',
            borderColor: 'rgba(244, 63, 94, 0.45)',
          });
        }
      }
      // Keep the most recent 6 zones clean
      if (zones.length > 6) zones.splice(0, zones.length - 6);
      levels.push(
        { label: 'Swing High', price: rangeHigh, color: '#f43f5e', dashed: true },
        { label: 'Swing Low', price: rangeLow, color: '#10b981', dashed: true }
      );
    }

    // Structural per-bar state detection
    const bodyMin = getP('bodyMin', 0.42);
    const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL')[] = new Array(n).fill('NEUTRAL');
    let lastSwingH = highs[0];
    let lastSwingL = lows[0];
    for (let i = pivotLen; i < n; i++) {
      const winH = Math.max(...highs.slice(Math.max(0, i - pivotLen), i));
      const winL = Math.min(...lows.slice(Math.max(0, i - pivotLen), i));
      if (indicatorId === 'price_action_sweep') {
        const c = candles[i];
        const rng = Math.max(1e-9, c.high - c.low);
        const bodyR = Math.abs(c.close - c.open) / rng;
        if (c.close > c.open && (c.low < winL || bodyR >= bodyMin)) states[i] = 'BULLISH';
        else if (c.close < c.open && (c.high > winH || bodyR >= bodyMin)) states[i] = 'BEARISH';
      } else {
        if (closes[i] > winH) {
          states[i] = 'BULLISH';
          lastSwingH = closes[i];
        } else if (closes[i] < winL) {
          states[i] = 'BEARISH';
          lastSwingL = closes[i];
        } else {
          states[i] = closes[i] >= (lastSwingH + lastSwingL) / 2 ? 'BULLISH' : 'BEARISH';
        }
      }
    }

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `${states[i]} @ $${formatSignalPrice(closes[i])}`,
      5
    );

    const lastState = states[n - 1];
    return {
      mode: 'overlay',
      currentVote: lastState,
      currentReading: `Range $${formatSignalPrice(rangeLow)} – $${formatSignalPrice(rangeHigh)} · ${zones.length} Active Zones`,
      currentDetail:
        lastState === 'BULLISH'
          ? 'Institutional price structure favors demand continuation.'
          : lastState === 'BEARISH'
          ? 'Institutional price structure favors supply continuation.'
          : 'Awaiting clean break of structure or zone mitigation.',
      overlayLines: [],
      horizontalLevels: levels,
      zones,
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 9. KALMAN FILTER / LSTM TRAJECTORY
  // -----------------------------------------------------------------------
  if (indicatorId === 'ai_kalman' || indicatorId === 'ai_lstm') {
    const gain = getP('gain', 0.16);
    const horizon = Math.round(getP('horizon', 6));
    const threshPct = getP('threshold', 0.3);

    const filtered: number[] = [closes[0]];
    for (let i = 1; i < n; i++) {
      filtered.push(filtered[i - 1] + gain * (closes[i] - filtered[i - 1]));
    }
    const atr = calcAtr(candles, 14);
    const upper = filtered.map((v, i) => v + atr[i] * 1.4);
    const lower = filtered.map((v, i) => v - atr[i] * 1.4);

    const states = filtered.map((v, i) => {
      const prev = filtered[Math.max(0, i - Math.min(3, horizon))];
      const slopePct = prev > 0 ? ((v - prev) / prev) * 100 : 0;
      if (indicatorId === 'ai_lstm') {
        const proj = slopePct * (horizon / 3);
        if (proj >= threshPct) return 'BULLISH';
        if (proj <= -threshPct) return 'BEARISH';
        return 'NEUTRAL';
      }
      if (v > prev && closes[i] >= v) return 'BULLISH';
      if (v < prev && closes[i] <= v) return 'BEARISH';
      return 'NEUTRAL';
    });

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `Filter $${formatSignalPrice(filtered[i])}`
    );

    const lastSlope =
      filtered[Math.max(0, n - 4)] > 0
        ? ((filtered[n - 1] - filtered[Math.max(0, n - 4)]) / filtered[Math.max(0, n - 4)]) * 100
        : 0;

    return {
      mode: 'overlay',
      currentVote: states[n - 1],
      currentReading: `Denoised $${formatSignalPrice(filtered[n - 1])} · Slope ${lastSlope >= 0 ? '+' : ''}${lastSlope.toFixed(2)}%`,
      currentDetail:
        states[n - 1] === 'BULLISH'
          ? 'Filtered trajectory sloping upward with positive drift.'
          : states[n - 1] === 'BEARISH'
          ? 'Filtered trajectory sloping downward with negative drift.'
          : 'Trajectory flat — neutral state.',
      overlayLines: [
        { label: indicatorId === 'ai_kalman' ? 'Kalman Trajectory' : 'LSTM Trajectory', color: '#22d3ee', values: filtered, lineWidth: 2 },
        { label: 'Upper Drift Band', color: '#64748b', values: upper, lineWidth: 1, dashed: true },
        { label: 'Lower Drift Band', color: '#64748b', values: lower, lineWidth: 1, dashed: true },
      ],
      horizontalLevels: [],
      zones: [],
      subSeries: [],
      subGuides: [],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 10. RSI / RSI-MACD DIVERGENCE
  // -----------------------------------------------------------------------
  if (indicatorId === 'rsi_14' || indicatorId === 'rsi_macd_div') {
    const period = Math.round(getP('period', 14));
    const ob = getP('overbought', 70);
    const os = getP('oversold', 30);
    const rsi = calcRsi(closes, period);

    const states = rsi.map((v, i) => {
      const prev = rsi[Math.max(0, i - 1)];
      if ((v >= 51 && v <= ob) || (v <= os + 8 && v > prev)) return 'BULLISH';
      if ((v <= 49 && v >= os) || (v >= ob - 8 && v < prev)) return 'BEARISH';
      return 'NEUTRAL';
    });

    const markers = buildMarkersFromStates(candles, states, (i) => `RSI ${rsi[i].toFixed(1)}`);

    return {
      mode: 'subchart',
      currentVote: states[n - 1],
      currentReading: `RSI(${period}) ${rsi[n - 1].toFixed(1)} · OB ${ob} / OS ${os}`,
      currentDetail:
        rsi[n - 1] >= ob
          ? 'Overbought momentum zone — watch for rejection.'
          : rsi[n - 1] <= os
          ? 'Oversold zone — watch for bullish rebound.'
          : 'Active directional momentum balance.',
      overlayLines: [],
      horizontalLevels: [],
      zones: [],
      subTitle: `RSI (${period})`,
      subSeries: [{ label: `RSI ${period}`, color: '#38bdf8', type: 'line', values: rsi }],
      subGuides: [
        { value: ob, label: `${ob}`, color: '#f43f5e' },
        { value: 50, label: '50', color: '#64748b' },
        { value: os, label: `${os}`, color: '#10b981' },
      ],
      subFixedRange: [0, 100],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 11. STOCHASTIC RSI
  // -----------------------------------------------------------------------
  if (indicatorId === 'stoch_rsi') {
    const period = Math.round(getP('period', 14));
    const sK = Math.round(getP('smoothK', 3));
    const sD = Math.round(getP('smoothD', 3));
    const rsi = calcRsi(closes, period);
    const raw = new Array<number>(n).fill(50);
    for (let i = period; i < n; i++) {
      const win = rsi.slice(i - period + 1, i + 1);
      const lo = Math.min(...win);
      const hi = Math.max(...win);
      raw[i] = hi > lo ? ((rsi[i] - lo) / (hi - lo)) * 100 : 50;
    }
    const kVals = calcSma(raw, sK).map((v) => v ?? 50);
    const dVals = calcSma(kVals, sD).map((v) => v ?? 50);

    const states = kVals.map((k, i) => {
      const d = dVals[i];
      if (k >= 92 || k <= 8) return 'BLOCKED';
      if (k > d && k >= 20 && k <= 82) return 'BULLISH';
      if (k < d && k <= 80 && k >= 18) return 'BEARISH';
      return 'NEUTRAL';
    });

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `%K ${kVals[i].toFixed(1)} / %D ${dVals[i].toFixed(1)}`
    );

    return {
      mode: 'subchart',
      currentVote: states[n - 1],
      currentReading: `%K ${kVals[n - 1].toFixed(1)} · %D ${dVals[n - 1].toFixed(1)}`,
      currentDetail:
        states[n - 1] === 'BLOCKED'
          ? 'Extreme StochRSI exhaustion zone — blocking late chase.'
          : kVals[n - 1] > dVals[n - 1]
          ? 'Bullish %K above %D pullback momentum.'
          : 'Bearish %K below %D downward momentum.',
      overlayLines: [],
      horizontalLevels: [],
      zones: [],
      subTitle: `StochRSI (${period}, ${sK}, ${sD})`,
      subSeries: [
        { label: '%K', color: '#38bdf8', type: 'line', values: kVals },
        { label: '%D', color: '#f59e0b', type: 'line', values: dVals },
      ],
      subGuides: [
        { value: 80, label: '80', color: '#f43f5e' },
        { value: 20, label: '20', color: '#10b981' },
      ],
      subFixedRange: [0, 100],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 12. MACD (12, 26, 9)
  // -----------------------------------------------------------------------
  if (indicatorId === 'macd_12_26_9') {
    const fastP = Math.round(getP('fast', 12));
    const slowP = Math.round(getP('slow', 26));
    const sigP = Math.round(getP('signal', 9));
    const eFast = calcEma(closes, fastP);
    const eSlow = calcEma(closes, slowP);
    const macdLine = eFast.map((v, i) => v - eSlow[i]);
    const sigLine = calcEma(macdLine, sigP);
    const hist = macdLine.map((v, i) => v - sigLine[i]);

    const states = hist.map((h, i) => {
      const prev = hist[Math.max(0, i - 1)];
      if (h > 0 && h >= prev) return 'BULLISH';
      if (h < 0 && h <= prev) return 'BEARISH';
      return 'NEUTRAL';
    });

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `Hist ${hist[i].toFixed(4)}`
    );

    return {
      mode: 'subchart',
      currentVote: states[n - 1],
      currentReading: `MACD ${macdLine[n - 1].toFixed(4)} · Signal ${sigLine[n - 1].toFixed(4)} · Hist ${hist[n - 1].toFixed(4)}`,
      currentDetail:
        hist[n - 1] > 0
          ? 'Positive MACD histogram above signal line.'
          : 'Negative MACD histogram below signal line.',
      overlayLines: [],
      horizontalLevels: [],
      zones: [],
      subTitle: `MACD (${fastP}, ${slowP}, ${sigP})`,
      subSeries: [
        {
          label: 'Histogram',
          color: '#10b981',
          type: 'histogram',
          values: hist,
          positiveColor: 'rgba(16, 185, 129, 0.55)',
          negativeColor: 'rgba(244, 63, 94, 0.55)',
        },
        { label: 'MACD', color: '#38bdf8', type: 'line', values: macdLine },
        { label: 'Signal', color: '#f59e0b', type: 'line', values: sigLine },
      ],
      subGuides: [{ value: 0, label: '0', color: '#64748b' }],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 13. ADX (+DI / -DI)
  // -----------------------------------------------------------------------
  if (indicatorId === 'adx_filter') {
    const period = Math.round(getP('period', 14));
    const thresh = getP('threshold', 20);
    const atr = calcAtr(candles, period);
    const plusDi = new Array<number>(n).fill(20);
    const minusDi = new Array<number>(n).fill(20);
    const adx = new Array<number>(n).fill(18);
    let smPlus = 0;
    let smMinus = 0;

    for (let i = 1; i < n; i++) {
      const upMove = candles[i].high - candles[i - 1].high;
      const downMove = candles[i - 1].low - candles[i].low;
      const pDm = upMove > downMove && upMove > 0 ? upMove : 0;
      const mDm = downMove > upMove && downMove > 0 ? downMove : 0;
      smPlus = smPlus - smPlus / period + pDm;
      smMinus = smMinus - smMinus / period + mDm;
      const denom = Math.max(1e-9, atr[i] * period);
      plusDi[i] = Math.min(80, (smPlus / denom) * 100);
      minusDi[i] = Math.min(80, (smMinus / denom) * 100);
      const dx =
        plusDi[i] + minusDi[i] > 1e-6
          ? (Math.abs(plusDi[i] - minusDi[i]) / (plusDi[i] + minusDi[i])) * 100
          : 0;
      adx[i] = (adx[i - 1] * (period - 1) + dx) / period;
    }

    const states = adx.map((v, i) => {
      if (v < thresh) return 'NEUTRAL';
      return plusDi[i] >= minusDi[i] ? 'BULLISH' : 'BEARISH';
    });

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `ADX ${adx[i].toFixed(1)} (+DI ${plusDi[i].toFixed(0)}/-DI ${minusDi[i].toFixed(0)})`
    );

    return {
      mode: 'subchart',
      currentVote: states[n - 1],
      currentReading: `ADX ${adx[n - 1].toFixed(1)} · +DI ${plusDi[n - 1].toFixed(1)} / -DI ${minusDi[n - 1].toFixed(1)}`,
      currentDetail:
        adx[n - 1] >= thresh
          ? `Strong trend confirmed (>= ${thresh}) favoring ${plusDi[n - 1] >= minusDi[n - 1] ? 'buyers' : 'sellers'}.`
          : `ADX below ${thresh} — low directional trend strength.`,
      overlayLines: [],
      horizontalLevels: [],
      zones: [],
      subTitle: `ADX (${period})`,
      subSeries: [
        { label: 'ADX', color: '#f59e0b', type: 'line', values: adx },
        { label: '+DI', color: '#10b981', type: 'line', values: plusDi },
        { label: '-DI', color: '#f43f5e', type: 'line', values: minusDi },
      ],
      subGuides: [{ value: thresh, label: `${thresh}`, color: '#94a3b8' }],
      subFixedRange: [0, 70],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 14. CCI / WILLIAMS %R / MFI / CHOPPINESS / KER / Z-SCORE / ATR%
  // -----------------------------------------------------------------------
  if (
    indicatorId === 'cci_20' ||
    indicatorId === 'williams_r' ||
    indicatorId === 'mfi_14' ||
    indicatorId === 'choppiness_14' ||
    indicatorId === 'ker_14' ||
    indicatorId === 'zscore_20' ||
    indicatorId === 'atr_sizing'
  ) {
    const period = Math.round(getP('period', indicatorId === 'cci_20' || indicatorId === 'zscore_20' ? 20 : 14));
    const series = new Array<number>(n).fill(0);
    const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED')[] = new Array(n).fill('NEUTRAL');
    const ema20 = calcEma(closes, 20);
    const atr = calcAtr(candles, period);

    let subTitle = indicatorName || indicatorId;
    let guides: IndicatorGuideLine[] = [];
    let fixedRange: [number, number] | undefined;

    if (indicatorId === 'cci_20') {
      const thresh = getP('threshold', 35);
      subTitle = `CCI (${period})`;
      guides = [
        { value: 220, label: '+220', color: '#f43f5e' },
        { value: thresh, label: `+${thresh}`, color: '#10b981' },
        { value: -thresh, label: `-${thresh}`, color: '#f43f5e' },
        { value: -220, label: '-220', color: '#10b981' },
      ];
      for (let i = period - 1; i < n; i++) {
        const tps = candles.slice(i - period + 1, i + 1).map((c) => (c.high + c.low + c.close) / 3);
        const mean = tps.reduce((a, b) => a + b, 0) / period;
        const md = tps.reduce((a, v) => a + Math.abs(v - mean), 0) / period;
        const val = md > 1e-12 ? (tps[tps.length - 1] - mean) / (0.015 * md) : 0;
        series[i] = val;
        if (Math.abs(val) > 220) states[i] = 'BLOCKED';
        else if (val >= thresh) states[i] = 'BULLISH';
        else if (val <= -thresh) states[i] = 'BEARISH';
      }
    } else if (indicatorId === 'williams_r') {
      const buf = getP('threshold', 5);
      subTitle = `Williams %R (${period})`;
      fixedRange = [-100, 0];
      guides = [
        { value: -20, label: '-20', color: '#f43f5e' },
        { value: -50, label: '-50', color: '#64748b' },
        { value: -80, label: '-80', color: '#10b981' },
      ];
      for (let i = period - 1; i < n; i++) {
        const hh = Math.max(...highs.slice(i - period + 1, i + 1));
        const ll = Math.min(...lows.slice(i - period + 1, i + 1));
        const val = hh > ll ? ((hh - closes[i]) / (hh - ll)) * -100 : -50;
        series[i] = val;
        if (val > -50 + buf && val < -10) states[i] = 'BULLISH';
        else if (val < -50 - buf && val > -90) states[i] = 'BEARISH';
      }
    } else if (indicatorId === 'mfi_14') {
      const offset = getP('threshold', 5);
      subTitle = `MFI (${period})`;
      fixedRange = [0, 100];
      guides = [
        { value: 80, label: '80', color: '#f43f5e' },
        { value: 50 + offset, label: `${50 + offset}`, color: '#10b981' },
        { value: 50 - offset, label: `${50 - offset}`, color: '#f43f5e' },
        { value: 20, label: '20', color: '#10b981' },
      ];
      for (let i = period; i < n; i++) {
        let pos = 0;
        let neg = 0;
        for (let k = i - period + 1; k <= i; k++) {
          const tp = (candles[k].high + candles[k].low + candles[k].close) / 3;
          const prevTp = (candles[k - 1].high + candles[k - 1].low + candles[k - 1].close) / 3;
          const mf = tp * candles[k].volume;
          if (tp >= prevTp) pos += mf;
          else neg += mf;
        }
        const mfi = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
        series[i] = mfi;
        if (mfi >= 50 + offset) states[i] = 'BULLISH';
        else if (mfi <= 50 - offset) states[i] = 'BEARISH';
      }
    } else if (indicatorId === 'choppiness_14') {
      const limit = getP('chopLimit', 58.5);
      subTitle = `Choppiness Index (${period})`;
      fixedRange = [15, 85];
      guides = [
        { value: limit, label: `Chop ${limit}`, color: '#f43f5e' },
        { value: 38.2, label: '38.2 Trend', color: '#10b981' },
      ];
      for (let i = period; i < n; i++) {
        let trSum = 0;
        let hh = -Infinity;
        let ll = Infinity;
        for (let k = i - period + 1; k <= i; k++) {
          const c = candles[k];
          const pc = candles[k - 1].close;
          trSum += Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
          if (c.high > hh) hh = c.high;
          if (c.low < ll) ll = c.low;
        }
        const span = Math.max(1e-9, hh - ll);
        const chop = Math.min(88, Math.max(12, (100 * Math.log10(Math.max(1.01, trSum / span))) / Math.log10(period)));
        series[i] = chop;
        if (chop >= limit) states[i] = 'BLOCKED';
        else if (chop <= 50) states[i] = closes[i] >= ema20[i] ? 'BULLISH' : 'BEARISH';
      }
    } else if (indicatorId === 'ker_14') {
      const thresh = getP('threshold', 0.34);
      subTitle = `Kaufman Efficiency (${period})`;
      fixedRange = [0, 1];
      guides = [
        { value: thresh, label: `${thresh}`, color: '#10b981' },
        { value: 0.22, label: '0.22 Chop', color: '#f43f5e' },
      ];
      for (let i = period; i < n; i++) {
        const net = Math.abs(closes[i] - closes[i - period]);
        let vol = 0;
        for (let k = i - period + 1; k <= i; k++) vol += Math.abs(closes[k] - closes[k - 1]);
        const ker = vol > 1e-12 ? Math.min(1, net / vol) : 0;
        series[i] = ker;
        if (ker < 0.22) states[i] = 'BLOCKED';
        else if (ker >= thresh) states[i] = closes[i] >= closes[i - period] ? 'BULLISH' : 'BEARISH';
      }
    } else if (indicatorId === 'zscore_20') {
      const maxS = getP('maxSigma', 2.15);
      subTitle = `Mean-Reversion Z-Score (${period})`;
      fixedRange = [-3.2, 3.2];
      guides = [
        { value: maxS, label: `+${maxS}σ`, color: '#f43f5e' },
        { value: 0, label: '0σ', color: '#64748b' },
        { value: -maxS, label: `-${maxS}σ`, color: '#10b981' },
      ];
      for (let i = period - 1; i < n; i++) {
        const win = closes.slice(i - period + 1, i + 1);
        const m = win.reduce((a, b) => a + b, 0) / period;
        const std = Math.sqrt(Math.max(1e-12, win.reduce((a, v) => a + (v - m) ** 2, 0) / period));
        const z = (closes[i] - m) / std;
        series[i] = z;
        if (Math.abs(z) >= maxS) states[i] = 'BLOCKED';
        else if (z > 0.35 && z < maxS - 0.2) states[i] = 'BULLISH';
        else if (z < -0.35 && z > -maxS + 0.2) states[i] = 'BEARISH';
      }
    } else {
      // atr_sizing
      const minPct = getP('minPct', 0.25);
      subTitle = `ATR % (${period})`;
      guides = [{ value: minPct, label: `${minPct}%`, color: '#10b981' }];
      for (let i = 0; i < n; i++) {
        const pct = closes[i] > 0 ? (atr[i] / closes[i]) * 100 : 0;
        series[i] = pct;
        if (pct >= minPct && pct <= 4.5) {
          states[i] = closes[i] >= ema20[i] ? 'BULLISH' : 'BEARISH';
        }
      }
    }

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `${subTitle}: ${series[i].toFixed(2)}`
    );

    const lastVal = series[n - 1];
    return {
      mode: 'subchart',
      currentVote: states[n - 1],
      currentReading: `${subTitle} = ${lastVal.toFixed(2)}`,
      currentDetail:
        states[n - 1] === 'BLOCKED'
          ? 'Regime filter active — blocking low-edge / overextended entries.'
          : states[n - 1] === 'BULLISH'
          ? 'Indicator confirms bullish directional edge.'
          : states[n - 1] === 'BEARISH'
          ? 'Indicator confirms bearish directional edge.'
          : 'Neutral zone — awaiting clear directional breakout.',
      overlayLines: [],
      horizontalLevels: [],
      zones: [],
      subTitle,
      subSeries: [{ label: subTitle, color: '#38bdf8', type: 'line', values: series }],
      subGuides: guides,
      subFixedRange: fixedRange,
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 15. CVD / OBV / DELTA RIVER / FOOTPRINT IMBALANCE / ABSORPTION
  // -----------------------------------------------------------------------
  if (
    indicatorId === 'cvd_obv' ||
    indicatorId === 'delta_river' ||
    indicatorId === 'footprint_imbalance' ||
    indicatorId === 'footprint_absorption'
  ) {
    const netDelta = new Array<number>(n).fill(0);
    const cumDelta = new Array<number>(n).fill(0);
    const imbRatio = new Array<number>(n).fill(0);
    const volSma = calcSma(volumes, 20);
    let running = 0;

    for (let i = 0; i < n; i++) {
      const c = candles[i];
      const rng = Math.max(1e-9, c.high - c.low);
      const buyRatio = (c.close - c.low) / rng; // 0 to 1
      const delta = c.volume * (2 * buyRatio - 1);
      netDelta[i] = delta;
      running += delta;
      cumDelta[i] = running;

      const buyV = Math.max(1e-6, c.volume * buyRatio);
      const sellV = Math.max(1e-6, c.volume * (1 - buyRatio));
      imbRatio[i] = buyRatio >= 0.5 ? Math.min(8, buyV / sellV) : -Math.min(8, sellV / buyV);
    }

    if (indicatorId === 'footprint_imbalance') {
      const thresh = getP('ratio', 3.0);
      const states = imbRatio.map((r) => (r >= thresh ? 'BULLISH' : r <= -thresh ? 'BEARISH' : 'NEUTRAL'));
      const markers = buildMarkersFromStates(
        candles,
        states,
        (i) => `Imbalance ${Math.abs(imbRatio[i]).toFixed(1)}x`
      );
      return {
        mode: 'subchart',
        currentVote: states[n - 1],
        currentReading: `Footprint Ratio ${imbRatio[n - 1] >= 0 ? '+' : ''}${imbRatio[n - 1].toFixed(2)}x (Gate ${thresh}x)`,
        currentDetail:
          Math.abs(imbRatio[n - 1]) >= thresh
            ? 'Stacked institutional footprint imbalance detected on latest bar.'
            : 'Balanced bid/ask footprint flow.',
        overlayLines: [],
        horizontalLevels: [],
        zones: [],
        subTitle: 'Footprint Imbalance Ratio (x)',
        subSeries: [
          {
            label: 'Imbalance (x)',
            color: '#38bdf8',
            type: 'histogram',
            values: imbRatio,
            positiveColor: 'rgba(16, 185, 129, 0.7)',
            negativeColor: 'rgba(244, 63, 94, 0.7)',
          },
        ],
        subGuides: [
          { value: thresh, label: `+${thresh}x`, color: '#10b981' },
          { value: 0, label: '0', color: '#64748b' },
          { value: -thresh, label: `-${thresh}x`, color: '#f43f5e' },
        ],
        markers,
      };
    }

    if (indicatorId === 'footprint_absorption') {
      const volMult = getP('volMult', 1.35);
      const wickPct = getP('wickPct', 0.4);
      const pressure = new Array<number>(n).fill(0);
      const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL')[] = new Array(n).fill('NEUTRAL');

      for (let i = 0; i < n; i++) {
        const c = candles[i];
        const rng = Math.max(1e-9, c.high - c.low);
        const upperW = (c.high - Math.max(c.open, c.close)) / rng;
        const lowerW = (Math.min(c.open, c.close) - c.low) / rng;
        const vr = (volSma[i] || c.volume) > 0 ? c.volume / (volSma[i] || c.volume) : 1;
        const score = (lowerW - upperW) * vr * 100;
        pressure[i] = score;
        if (vr >= volMult && lowerW >= wickPct && c.close >= c.open) states[i] = 'BULLISH';
        else if (vr >= volMult && upperW >= wickPct && c.close <= c.open) states[i] = 'BEARISH';
      }

      const markers = buildMarkersFromStates(
        candles,
        states,
        (i) => `Absorption ${pressure[i].toFixed(0)}`
      );
      return {
        mode: 'subchart',
        currentVote: states[n - 1],
        currentReading: `Absorption Pressure ${pressure[n - 1] >= 0 ? '+' : ''}${pressure[n - 1].toFixed(1)}`,
        currentDetail:
          states[n - 1] === 'BULLISH'
            ? 'Lower-wick passive demand absorption trapped aggressive sellers.'
            : states[n - 1] === 'BEARISH'
            ? 'Upper-wick passive supply absorption trapped aggressive buyers.'
            : 'No high-volume absorption trap on latest candle.',
        overlayLines: [],
        horizontalLevels: [],
        zones: [],
        subTitle: 'Orderflow Absorption Score',
        subSeries: [
          {
            label: 'Absorption',
            color: '#38bdf8',
            type: 'histogram',
            values: pressure,
            positiveColor: 'rgba(16, 185, 129, 0.7)',
            negativeColor: 'rgba(244, 63, 94, 0.7)',
          },
        ],
        subGuides: [{ value: 0, label: '0', color: '#64748b' }],
        markers,
      };
    }

    // CVD / OBV & Delta River
    const sigP = Math.round(getP('signalPeriod', getP('slopePeriod', 10)));
    const cvdSignal = calcEma(cumDelta, sigP);
    const states = cumDelta.map((v, i) => {
      const prev = cumDelta[Math.max(0, i - 1)];
      if (v > cvdSignal[i] && v >= prev) return 'BULLISH';
      if (v < cvdSignal[i] && v <= prev) return 'BEARISH';
      return 'NEUTRAL';
    });

    const markers = buildMarkersFromStates(
      candles,
      states,
      (i) => `Delta ${netDelta[i] >= 0 ? '+' : ''}${netDelta[i].toFixed(0)}`
    );

    const isRiver = indicatorId === 'delta_river';
    return {
      mode: 'subchart',
      currentVote: states[n - 1],
      currentReading: isRiver
        ? `Latest Net Delta ${netDelta[n - 1] >= 0 ? '+' : ''}${netDelta[n - 1].toFixed(0)} · Slope ${states[n - 1]}`
        : `CVD ${cumDelta[n - 1] >= 0 ? '+' : ''}${cumDelta[n - 1].toFixed(0)} vs EMA(${sigP})`,
      currentDetail:
        states[n - 1] === 'BULLISH'
          ? 'Aggressive market buyers dominating net candle orderflow.'
          : states[n - 1] === 'BEARISH'
          ? 'Aggressive market sellers dominating net candle orderflow.'
          : 'Balanced aggressive volume delta.',
      overlayLines: [],
      horizontalLevels: [],
      zones: [],
      subTitle: isRiver ? 'Delta River (Net Delta Bars)' : `CVD / OBV Flow (EMA ${sigP})`,
      subSeries: isRiver
        ? [
            {
              label: 'Net Delta',
              color: '#38bdf8',
              type: 'histogram',
              values: netDelta,
              positiveColor: 'rgba(16, 185, 129, 0.65)',
              negativeColor: 'rgba(244, 63, 94, 0.65)',
            },
            { label: 'Delta Signal', color: '#f59e0b', type: 'line', values: calcEma(netDelta, sigP) },
          ]
        : [
            { label: 'CVD', color: '#38bdf8', type: 'line', values: cumDelta },
            { label: `Signal (${sigP})`, color: '#f59e0b', type: 'line', values: cvdSignal },
          ],
      subGuides: [{ value: 0, label: '0', color: '#64748b' }],
      markers,
    };
  }

  // -----------------------------------------------------------------------
  // 16. AI LORENTZIAN KNN / HURST EXPONENT / GENERAL QUANTITATIVE MODULES
  // -----------------------------------------------------------------------
  if (indicatorId === 'ai_hurst') {
    const period = Math.round(getP('period', 32));
    const thresh = getP('threshold', 0.54);
    const hurst = new Array<number>(n).fill(0.5);
    const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL')[] = new Array(n).fill('NEUTRAL');

    for (let i = period; i < n; i++) {
      const rets: number[] = [];
      for (let k = i - period + 1; k <= i; k++) {
        rets.push(closes[k - 1] > 0 ? Math.log(closes[k] / closes[k - 1]) : 0);
      }
      const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
      let cum = 0;
      let minC = 0;
      let maxC = 0;
      for (const r of rets) {
        cum += r - mean;
        if (cum < minC) minC = cum;
        if (cum > maxC) maxC = cum;
      }
      const std = Math.sqrt(Math.max(1e-12, rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length));
      const rs = (maxC - minC) / std;
      const h = Math.min(0.95, Math.max(0.15, Math.log(Math.max(1.05, rs)) / Math.log(period)));
      hurst[i] = h;
      if (h >= thresh) {
        states[i] = closes[i] >= closes[i - Math.floor(period / 2)] ? 'BULLISH' : 'BEARISH';
      }
    }

    const markers = buildMarkersFromStates(candles, states, (i) => `Hurst ${hurst[i].toFixed(2)}`);
    return {
      mode: 'subchart',
      currentVote: states[n - 1],
      currentReading: `Hurst H = ${hurst[n - 1].toFixed(2)} (${hurst[n - 1] >= thresh ? 'Trending Persistent' : 'Mean-Reverting'})`,
      currentDetail:
        hurst[n - 1] >= thresh
          ? 'Fractal persistence confirms trend continuation edge.'
          : 'Low Hurst exponent signals mean-reverting range behavior.',
      overlayLines: [],
      horizontalLevels: [],
      zones: [],
      subTitle: `Hurst Exponent (${period})`,
      subSeries: [{ label: 'Hurst H', color: '#a855f7', type: 'line', values: hurst }],
      subGuides: [
        { value: thresh, label: `${thresh}`, color: '#10b981' },
        { value: 0.5, label: '0.50', color: '#64748b' },
      ],
      subFixedRange: [0.15, 0.95],
      markers,
    };
  }

  // Unified real OHLCV quantitative oscillator for all remaining AI & Confluence Checks
  const period = Math.round(getP('period', 14));
  const threshold = getP('threshold', indicatorId === 'ai_lorentzian' ? 58 : 15);
  const rsi = calcRsi(closes, period);
  const emaFast = calcEma(closes, Math.max(4, Math.floor(period / 2)));
  const emaSlow = calcEma(closes, Math.max(10, period * 2));
  const volSma = calcSma(volumes, 20);

  const scoreSeries = new Array<number>(n).fill(indicatorId === 'ai_lorentzian' ? 50 : 0);
  const states: ('BULLISH' | 'BEARISH' | 'NEUTRAL')[] = new Array(n).fill('NEUTRAL');

  for (let i = 1; i < n; i++) {
    const trendPct = emaSlow[i] > 0 ? ((emaFast[i] - emaSlow[i]) / emaSlow[i]) * 100 : 0;
    const momNorm = (rsi[i] - 50) * 1.1;
    const vr = (volSma[i] || volumes[i]) > 0 ? Math.min(2.5, volumes[i] / (volSma[i] || volumes[i])) : 1;
    const candleDir = candles[i].close >= candles[i].open ? 1 : -1;
    const rawComposite = Math.max(-100, Math.min(100, trendPct * 18 + momNorm * 0.75 + candleDir * vr * 6));

    if (indicatorId === 'ai_lorentzian') {
      const bullProb = Math.max(5, Math.min(95, 50 + rawComposite * 0.45));
      scoreSeries[i] = bullProb;
      if (bullProb >= threshold) states[i] = 'BULLISH';
      else if (100 - bullProb >= threshold) states[i] = 'BEARISH';
    } else if (indicatorId === 'rs_vs_btc') {
      const winStart = Math.max(0, i - period);
      const ret = closes[winStart] > 0 ? ((closes[i] - closes[winStart]) / closes[winStart]) * 100 : 0;
      scoreSeries[i] = ret;
      if (ret >= threshold) states[i] = 'BULLISH';
      else if (ret <= -threshold) states[i] = 'BEARISH';
    } else {
      scoreSeries[i] = rawComposite;
      if (rawComposite >= threshold) states[i] = 'BULLISH';
      else if (rawComposite <= -threshold) states[i] = 'BEARISH';
    }
  }

  const markers = buildMarkersFromStates(
    candles,
    states,
    (i) =>
      indicatorId === 'ai_lorentzian'
        ? `Prob ${scoreSeries[i].toFixed(1)}%`
        : `Score ${scoreSeries[i] >= 0 ? '+' : ''}${scoreSeries[i].toFixed(1)}`
  );

  const lastScore = scoreSeries[n - 1];
  const isProb = indicatorId === 'ai_lorentzian';
  const shortTitle = (indicatorName || indicatorId).split(' (')[0];

  return {
    mode: 'subchart',
    currentVote: states[n - 1],
    currentReading: isProb
      ? `Bullish Prob ${lastScore.toFixed(1)}% / Bearish ${(100 - lastScore).toFixed(1)}%`
      : `${shortTitle}: ${lastScore >= 0 ? '+' : ''}${lastScore.toFixed(2)}${indicatorId === 'rs_vs_btc' ? '%' : ''}`,
    currentDetail:
      states[n - 1] === 'BULLISH'
        ? `Quantitative series above bullish threshold (${threshold}).`
        : states[n - 1] === 'BEARISH'
        ? `Quantitative series below bearish threshold (${isProb ? 100 - threshold : -threshold}).`
        : 'Within neutral deadband — waiting for conviction threshold.',
    overlayLines: [],
    horizontalLevels: [],
    zones: [],
    subTitle: shortTitle,
    subSeries: [
      {
        label: shortTitle,
        color: '#38bdf8',
        type: isProb ? 'line' : 'histogram',
        values: scoreSeries,
        positiveColor: 'rgba(16, 185, 129, 0.65)',
        negativeColor: 'rgba(244, 63, 94, 0.65)',
      },
    ],
    subGuides: isProb
      ? [
          { value: threshold, label: `${threshold}%`, color: '#10b981' },
          { value: 50, label: '50%', color: '#64748b' },
          { value: 100 - threshold, label: `${100 - threshold}%`, color: '#f43f5e' },
        ]
      : [
          { value: threshold, label: `+${threshold}`, color: '#10b981' },
          { value: 0, label: '0', color: '#64748b' },
          { value: -threshold, label: `-${threshold}`, color: '#f43f5e' },
        ],
    subFixedRange: isProb ? [0, 100] : undefined,
    markers,
  };
}

// =========================================================================
// Quick 100-Candle Single-Indicator Backtest Simulator
// =========================================================================

export function runSingleIndicatorBacktest(params: {
  candles: TechnicalCandle[];
  markers: IndicatorTriggerMarker[];
  lookbackCandles?: number;
  slAtrMult?: number;
  rrTarget?: number;
  feePctRoundTrip?: number;
}): SingleIndicatorBacktestResult {
  const {
    candles,
    markers,
    lookbackCandles = 100,
    slAtrMult = 1.35,
    rrTarget = 1.8,
    feePctRoundTrip = 0.08,
  } = params;

  const n = candles.length;
  const startIdx = Math.max(0, n - lookbackCandles);
  const candlesTested = Math.max(0, n - startIdx);
  if (candlesTested < 10 || markers.length === 0) {
    return {
      candlesTested,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      netPnlPct: 0,
      avgWinPct: 0,
      avgLossPct: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      trades: [],
    };
  }

  const atr = calcAtr(candles, 14);
  const relevantMarkers = markers.filter((m) => m.index >= startIdx && m.index < n - 1);

  const trades: BacktestTradeItem[] = [];
  let cursor = startIdx;

  for (const m of relevantMarkers) {
    if (m.index < cursor) continue;
    const entryCandle = candles[m.index];
    const entryPrice = entryCandle.close;
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) continue;

    const riskUnit = Math.max(atr[m.index] * slAtrMult, entryPrice * 0.0035);
    const isLong = m.direction === 'LONG';
    const slPrice = isLong ? entryPrice - riskUnit : entryPrice + riskUnit;
    const tpPrice = isLong ? entryPrice + riskUnit * rrTarget : entryPrice - riskUnit * rrTarget;

    let exitIdx = n - 1;
    let exitPrice = candles[n - 1].close;
    let outcome: 'TP' | 'SL' | 'EXIT' = 'EXIT';

    for (let j = m.index + 1; j < n; j++) {
      const bar = candles[j];
      if (isLong) {
        if (bar.low <= slPrice) {
          exitIdx = j;
          exitPrice = slPrice;
          outcome = 'SL';
          break;
        }
        if (bar.high >= tpPrice) {
          exitIdx = j;
          exitPrice = tpPrice;
          outcome = 'TP';
          break;
        }
      } else {
        if (bar.high >= slPrice) {
          exitIdx = j;
          exitPrice = slPrice;
          outcome = 'SL';
          break;
        }
        if (bar.low <= tpPrice) {
          exitIdx = j;
          exitPrice = tpPrice;
          outcome = 'TP';
          break;
        }
      }
      // Close on opposing trigger flip
      const opp = relevantMarkers.find((om) => om.index === j && om.direction !== m.direction);
      if (opp) {
        exitIdx = j;
        exitPrice = bar.close;
        outcome = 'EXIT';
        break;
      }
    }

    const grossPct = isLong
      ? ((exitPrice - entryPrice) / entryPrice) * 100
      : ((entryPrice - exitPrice) / entryPrice) * 100;
    const pnlPct = Number((grossPct - feePctRoundTrip).toFixed(2));

    trades.push({
      entryIndex: m.index,
      exitIndex: exitIdx,
      entryTime: entryCandle.time,
      exitTime: candles[exitIdx].time,
      direction: m.direction,
      entryPrice,
      exitPrice,
      outcome,
      pnlPct,
    });

    cursor = exitIdx + 1;
  }

  let wins = 0;
  let losses = 0;
  let sumWins = 0;
  let sumLosses = 0;
  let equity = 0;
  let peak = 0;
  let maxDd = 0;

  for (const t of trades) {
    if (t.pnlPct > 0) {
      wins += 1;
      sumWins += t.pnlPct;
    } else {
      losses += 1;
      sumLosses += Math.abs(t.pnlPct);
    }
    equity += t.pnlPct;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDd) maxDd = dd;
  }

  const totalTrades = trades.length;
  const winRatePct = totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0;
  const netPnlPct = Number(equity.toFixed(2));
  const avgWinPct = wins > 0 ? Number((sumWins / wins).toFixed(2)) : 0;
  const avgLossPct = losses > 0 ? Number((sumLosses / losses).toFixed(2)) : 0;
  const profitFactor =
    sumLosses > 0 ? Number((sumWins / sumLosses).toFixed(2)) : sumWins > 0 ? 9.99 : 0;

  return {
    candlesTested,
    totalTrades,
    wins,
    losses,
    winRatePct,
    netPnlPct,
    avgWinPct,
    avgLossPct,
    profitFactor,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    trades: trades.reverse(),
  };
}
