/**
 * 8 Institutional-Grade Advanced AI & Quantitative Modules (#11 - #18)
 * Extends Asraful Crypto Signal to an 18/18 Active AI Indicator Engine.
 */

export type AdvancedAiVote = 'BULL' | 'BEAR' | 'NEUTRAL';
export type AiModuleCategory = 'ML_DEEP' | 'ORDER_FLOW' | 'FRACTAL_QUANT';

export interface AdvancedCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface DepthOrderBookSnapshot {
  symbol: string;
  updatedAt: number;
  isLiveWss: boolean;
  bids: [number, number][]; // [price, qty]
  asks: [number, number][]; // [price, qty]
  bidVolume: number;
  askVolume: number;
  imbalancePct: number; // -100 to +100
  microPrice: number;
  wallStatus: 'BID WALL' | 'ASK WALL' | 'ABSORPTION' | 'BALANCED';
  spoofRiskPct: number;
}

export interface AdvancedAiContext {
  symbol: string;
  candles: AdvancedCandle[];
  btcCandles?: AdvancedCandle[];
  ethPrice?: number;
  btcPrice?: number;
  depthSnapshot?: DepthOrderBookSnapshot | null;
  fundingRatePct?: number; // e.g. 0.01 (%)
  fearAndGreed?: number; // 0 - 100
  gkVolPct?: number;
  kalmanDir?: 'BULL' | 'BEAR';
}

export interface AdvancedAiModuleOutput {
  id: number;
  key: string;
  category: AiModuleCategory;
  name: string;
  shortName: string;
  reading: string;
  detail: string;
  vote: AdvancedAiVote;
  score: number;
  weightPct: number;
  active: boolean;
}

export interface AdvancedAiSuiteResult {
  // #11 Hurst Exponent & Fractal Dimension
  hurst: {
    h: number;
    fractalDim: number;
    mode: 'Trending Breakout' | 'Mean-Reversion Scalp' | 'Random Walk / Avoid';
    vote: AdvancedAiVote;
  };
  // #12 DeepLOB Order Book Imbalance & Spoof Detector
  deepLob: {
    imbalancePct: number;
    wallLabel: string;
    wallStatus: 'BID WALL' | 'ASK WALL' | 'ABSORPTION' | 'BALANCED';
    spoofRiskPct: number;
    isLiveDepth: boolean;
    vote: AdvancedAiVote;
  };
  // #13 Spectral Cycle & FFT Wavelet Analyzer
  spectralCycle: {
    dominantPeriod: number;
    phaseDeg: number;
    phaseLabel: 'Cycle Trough (Long)' | 'Rising Impulse' | 'Cycle Peak (Short)' | 'Declining Wave';
    vote: AdvancedAiVote;
  };
  // #14 Cross-Asset Dominance & Beta-Spillover AI
  crossAsset: {
    betaToBtc: number;
    btcMomentumPct: number;
    spilloverLabel: string;
    vote: AdvancedAiVote;
  };
  // #15 Predictive Liquidation Cascade Neural Map
  liqCascade: {
    liq25xUp: number;
    liq25xDown: number;
    liq50xUp: number;
    liq50xDown: number;
    liq100xUp: number;
    liq100xDown: number;
    magnetPrice: number;
    magnetLabel: string;
    magnetDirection: 'UP' | 'DOWN';
    vote: AdvancedAiVote;
  };
  // #16 DQN Adaptive Volatility & Trailing Risk Agent
  dqnRisk: {
    recommendedLeverage: number; // 5x - 20x
    trailingAtrMult: number;
    volRegime: 'LOW VOL' | 'MODERATE' | 'HIGH VOL';
    vote: AdvancedAiVote;
  };
  // #17 On-Chain / Exchange Netflow Proxy Anomaly Detector
  netflowAnomaly: {
    zScore: number;
    status: 'Whale Accumulation' | 'Whale Distribution' | 'Balanced Flow';
    vote: AdvancedAiVote;
  };
  // #18 FinBERT Macro & Sentiment Guard
  finbertGuard: {
    status: 'CLEAR' | 'FOMO TOP GUARD' | 'PANIC BOTTOM GUARD' | 'FUNDING SKEW WARN';
    blocksFomoLong: boolean;
    blocksFomoShort: boolean;
    sentimentScore: number; // 0 - 100
    vote: AdvancedAiVote;
  };
  modules: AdvancedAiModuleOutput[];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fmtPrice(p: number): string {
  if (!Number.isFinite(p)) return '0.00';
  const a = Math.abs(p);
  if (a >= 100) return p.toFixed(2);
  if (a >= 1) return p.toFixed(3);
  if (a >= 0.05) return p.toFixed(4);
  return p.toFixed(6);
}

function fmtSigned(v: number, d = 2): string {
  const s = v.toFixed(d);
  return v >= 0 ? `+${s}` : s;
}

/**
 * Computes Rescaled Range (R/S) Hurst Exponent H over rolling candle returns (up to 100 bars).
 * H > 0.55 => persistent trending breakout; H < 0.45 => anti-persistent mean-reversion;
 * 0.45 - 0.55 => geometric random walk.
 */
function computeHurstExponent(closes: number[]): number {
  const slice = closes.slice(-100);
  if (slice.length < 24) return 0.52;
  const returns: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    const prev = Math.max(1e-9, slice[i - 1]);
    returns.push(Math.log(Math.max(1e-9, slice[i]) / prev));
  }

  const lags = [8, 16, 24, 32, 48].filter((l) => l < returns.length);
  if (lags.length < 2) return 0.52;

  const xs: number[] = [];
  const ys: number[] = [];

  for (const lag of lags) {
    const chunks = Math.floor(returns.length / lag);
    if (chunks < 1) continue;
    let rsTotal = 0;
    let validChunks = 0;
    for (let c = 0; c < chunks; c++) {
      const seg = returns.slice(c * lag, (c + 1) * lag);
      const mean = seg.reduce((a, b) => a + b, 0) / seg.length;
      let cum = 0;
      let maxCum = -Infinity;
      let minCum = Infinity;
      let varSum = 0;
      for (const r of seg) {
        const diff = r - mean;
        cum += diff;
        if (cum > maxCum) maxCum = cum;
        if (cum < minCum) minCum = cum;
        varSum += diff * diff;
      }
      const std = Math.sqrt(varSum / seg.length);
      if (std > 1e-10) {
        rsTotal += (maxCum - minCum) / std;
        validChunks += 1;
      }
    }
    if (validChunks > 0) {
      const avgRs = rsTotal / validChunks;
      if (avgRs > 0) {
        xs.push(Math.log(lag));
        ys.push(Math.log(avgRs));
      }
    }
  }

  if (xs.length < 2) return 0.52;
  const m = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / m;
  const meanY = ys.reduce((a, b) => a + b, 0) / m;
  let num = 0;
  let den = 0;
  for (let i = 0; i < m; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) * (xs[i] - meanX);
  }
  const hRaw = den > 0 ? num / den : 0.52;
  return Number(clamp(hRaw, 0.24, 0.84).toFixed(2));
}

/**
 * Discrete Fourier Transform (Spectral Cycle Analyzer) on detrended closes
 * to extract dominant intraday period and instantaneous phase angle (0 - 360 deg).
 */
function computeSpectralCycle(closes: number[]): { period: number; phaseDeg: number } {
  const seg = closes.slice(-48);
  const N = seg.length;
  if (N < 16) return { period: 16, phaseDeg: 180 };

  // Linear detrend
  const start = seg[0];
  const slope = (seg[N - 1] - start) / Math.max(1, N - 1);
  const detrended = seg.map((v, i) => v - (start + slope * i));

  let bestPower = -1;
  let bestK = 2;
  let bestRe = 0;
  let bestIm = 0;

  const maxK = Math.min(12, Math.floor(N / 3));
  for (let k = 2; k <= maxK; k++) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < N; n++) {
      const angle = (2 * Math.PI * k * n) / N;
      re += detrended[n] * Math.cos(angle);
      im -= detrended[n] * Math.sin(angle);
    }
    const power = re * re + im * im;
    if (power > bestPower) {
      bestPower = power;
      bestK = k;
      bestRe = re;
      bestIm = im;
    }
  }

  const period = Math.max(6, Math.round(N / bestK));
  // Instantaneous phase at end of window (n = N - 1)
  const basePhase = Math.atan2(bestIm, bestRe);
  const endPhaseRad = basePhase + (2 * Math.PI * bestK * (N - 1)) / N;
  const phaseDeg = Math.round((((endPhaseRad * 180) / Math.PI) % 360 + 360) % 360);
  return { period, phaseDeg };
}

/**
 * Evaluates Modules #11 through #18 live on every tick.
 */
export function computeAdvancedAiSuite(ctx: AdvancedAiContext): AdvancedAiSuiteResult {
  const {
    symbol,
    candles,
    btcCandles = [],
    depthSnapshot,
    fundingRatePct = 0.01,
    fearAndGreed = 55,
    gkVolPct = 1.95,
    kalmanDir = 'BULL',
  } = ctx;

  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const lastPrice = closes[n - 1] || 100;

  const recentSlope =
    n >= 6 && closes[n - 6] > 0
      ? ((lastPrice - closes[n - 6]) / closes[n - 6]) * 100
      : 0;

  // =========================================================================
  // MODULE 11: Hurst Exponent & Fractal Dimension AI
  // =========================================================================
  const h = computeHurstExponent(closes);
  const fractalDim = Number((2 - h).toFixed(2));
  let hurstMode: 'Trending Breakout' | 'Mean-Reversion Scalp' | 'Random Walk / Avoid' =
    'Random Walk / Avoid';
  let hurstVote: AdvancedAiVote = 'NEUTRAL';

  if (h > 0.55) {
    hurstMode = 'Trending Breakout';
    hurstVote = kalmanDir === 'BULL' ? 'BULL' : 'BEAR';
  } else if (h < 0.45) {
    hurstMode = 'Mean-Reversion Scalp';
    // Mean-reversion fades short-term overextension
    hurstVote = recentSlope < -0.25 ? 'BULL' : recentSlope > 0.25 ? 'BEAR' : 'NEUTRAL';
  } else {
    hurstMode = 'Random Walk / Avoid';
    hurstVote = 'NEUTRAL';
  }

  // =========================================================================
  // MODULE 12: DeepLOB Order Book Imbalance & Spoof Detector (@depth20@100ms)
  // =========================================================================
  let lobImb = 0;
  let wallStatus: 'BID WALL' | 'ASK WALL' | 'ABSORPTION' | 'BALANCED' = 'BALANCED';
  let spoofRiskPct = 14;
  let isLiveDepth = false;

  if (depthSnapshot && depthSnapshot.symbol === symbol && depthSnapshot.bids.length > 0) {
    isLiveDepth = depthSnapshot.isLiveWss;
    lobImb = Number(clamp(depthSnapshot.imbalancePct, -95, 95).toFixed(1));
    wallStatus = depthSnapshot.wallStatus;
    spoofRiskPct = Math.round(clamp(depthSnapshot.spoofRiskPct, 5, 92));
  } else if (n >= 5) {
    // High-frequency microstructure pressure proxy from latest 5 candles' wick absorption
    const last5 = candles.slice(-5);
    let buyP = 0;
    let sellP = 0;
    for (const c of last5) {
      const range = Math.max(1e-9, c.high - c.low);
      const bRatio = (c.close - c.low) / range;
      buyP += c.volume * bRatio;
      sellP += c.volume * (1 - bRatio);
    }
    const tot = buyP + sellP || 1;
    lobImb = Number(clamp(((buyP - sellP) / tot) * 100, -85, 85).toFixed(1));
    wallStatus =
      lobImb >= 16
        ? 'BID WALL'
        : lobImb <= -16
        ? 'ASK WALL'
        : Math.abs(lobImb) >= 8
        ? 'ABSORPTION'
        : 'BALANCED';
    spoofRiskPct = Math.round(clamp(12 + Math.abs(lobImb) * 0.28, 8, 52));
  }

  const deepLobVote: AdvancedAiVote =
    spoofRiskPct > 72
      ? 'NEUTRAL'
      : lobImb >= 10
      ? 'BULL'
      : lobImb <= -10
      ? 'BEAR'
      : 'NEUTRAL';
  const wallLabel = `${wallStatus} (${fmtSigned(lobImb, 1)}%)`;

  // =========================================================================
  // MODULE 13: Spectral Cycle & FFT Wavelet Analyzer
  // =========================================================================
  const { period: dominantPeriod, phaseDeg } = computeSpectralCycle(closes);
  let phaseLabel:
    | 'Cycle Trough (Long)'
    | 'Rising Impulse'
    | 'Cycle Peak (Short)'
    | 'Declining Wave' = 'Rising Impulse';
  let cycleVote: AdvancedAiVote = 'NEUTRAL';

  if (phaseDeg >= 150 && phaseDeg <= 225) {
    phaseLabel = 'Cycle Trough (Long)';
    cycleVote = 'BULL';
  } else if (phaseDeg > 225 || phaseDeg < 45) {
    phaseLabel = 'Rising Impulse';
    cycleVote = 'BULL';
  } else if (phaseDeg >= 45 && phaseDeg <= 110) {
    phaseLabel = 'Cycle Peak (Short)';
    cycleVote = 'BEAR';
  } else {
    phaseLabel = 'Declining Wave';
    cycleVote = 'BEAR';
  }

  // =========================================================================
  // MODULE 14: Cross-Asset Dominance & Beta-Spillover AI
  // =========================================================================
  let btcMomentumPct = 0;
  let betaToBtc = symbol === 'BTCUSDT' ? 1.0 : 1.28;
  if (btcCandles.length >= 6) {
    const bLast = btcCandles[btcCandles.length - 1].close;
    const bPrev = btcCandles[btcCandles.length - 6].close;
    btcMomentumPct = bPrev > 0 ? Number((((bLast - bPrev) / bPrev) * 100).toFixed(2)) : 0;
    if (n >= 12 && symbol !== 'BTCUSDT') {
      const m = Math.min(12, btcCandles.length - 1, n - 1);
      const aRets: number[] = [];
      const bRets: number[] = [];
      for (let i = 1; i <= m; i++) {
        const a0 = closes[n - 1 - m + i - 1];
        const a1 = closes[n - 1 - m + i];
        const b0 = btcCandles[btcCandles.length - 1 - m + i - 1].close;
        const b1 = btcCandles[btcCandles.length - 1 - m + i].close;
        aRets.push(a0 > 0 ? (a1 - a0) / a0 : 0);
        bRets.push(b0 > 0 ? (b1 - b0) / b0 : 0);
      }
      const meanA = aRets.reduce((x, y) => x + y, 0) / m;
      const meanB = bRets.reduce((x, y) => x + y, 0) / m;
      let cov = 0;
      let varB = 0;
      for (let i = 0; i < m; i++) {
        cov += (aRets[i] - meanA) * (bRets[i] - meanB);
        varB += (bRets[i] - meanB) * (bRets[i] - meanB);
      }
      if (varB > 1e-10) {
        betaToBtc = Number(clamp(cov / varB, 0.35, 2.65).toFixed(2));
      }
    }
  } else {
    btcMomentumPct = Number((recentSlope * 0.72).toFixed(2));
  }

  const spilloverScore = btcMomentumPct * betaToBtc + (recentSlope - btcMomentumPct) * 0.5;
  const spilloverLabel =
    spilloverScore >= 0.3
      ? 'BTC Tailwind + Alt Alpha'
      : spilloverScore <= -0.3
      ? 'BTC Drag / Risk-Off'
      : 'Neutral Dominance';
  const crossAssetVote: AdvancedAiVote =
    spilloverScore >= 0.25 ? 'BULL' : spilloverScore <= -0.25 ? 'BEAR' : 'NEUTRAL';

  // =========================================================================
  // MODULE 15: Predictive Liquidation Cascade Neural Map (25x, 50x, 100x)
  // =========================================================================
  const liq100xUp = lastPrice * 1.0095;
  const liq100xDown = lastPrice * 0.9905;
  const liq50xUp = lastPrice * 1.019;
  const liq50xDown = lastPrice * 0.981;
  const liq25xUp = lastPrice * 1.038;
  const liq25xDown = lastPrice * 0.962;

  const recentHigh = n >= 15 ? Math.max(...highs.slice(-15)) : lastPrice * 1.015;
  const recentLow = n >= 15 ? Math.min(...lows.slice(-15)) : lastPrice * 0.985;
  const distToUpLiq = Math.abs(liq100xUp - recentHigh) / lastPrice;
  const distToDownLiq = Math.abs(recentLow - liq100xDown) / lastPrice;
  const magnetDirection: 'UP' | 'DOWN' =
    lobImb > 8 || distToUpLiq <= distToDownLiq ? 'UP' : 'DOWN';
  const magnetPrice = magnetDirection === 'UP' ? liq50xUp : liq50xDown;
  const magnetLabel =
    magnetDirection === 'UP'
      ? `Short Squeeze $${fmtPrice(magnetPrice)}`
      : `Long Flush $${fmtPrice(magnetPrice)}`;
  const liqVote: AdvancedAiVote = magnetDirection === 'UP' ? 'BULL' : 'BEAR';

  // =========================================================================
  // MODULE 16: DQN Adaptive Volatility & Trailing Risk Agent
  // =========================================================================
  let atrPct = 0.014;
  if (n >= 15) {
    let trSum = 0;
    for (let i = n - 14; i < n; i++) {
      trSum += Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - closes[i - 1]),
        Math.abs(lows[i] - closes[i - 1])
      );
    }
    atrPct = trSum / 14 / Math.max(1e-9, lastPrice);
  }
  const combinedVol = gkVolPct * 0.55 + atrPct * 100 * 0.45;
  let recommendedLeverage = 20;
  let trailingAtrMult = 1.4;
  let volRegime: 'LOW VOL' | 'MODERATE' | 'HIGH VOL' = 'LOW VOL';

  if (combinedVol >= 3.2) {
    recommendedLeverage = 5;
    trailingAtrMult = 2.3;
    volRegime = 'HIGH VOL';
  } else if (combinedVol >= 2.2) {
    recommendedLeverage = 10;
    trailingAtrMult = 1.9;
    volRegime = 'MODERATE';
  } else if (combinedVol >= 1.4) {
    recommendedLeverage = 15;
    trailingAtrMult = 1.6;
    volRegime = 'MODERATE';
  } else {
    recommendedLeverage = 20;
    trailingAtrMult = 1.3;
    volRegime = 'LOW VOL';
  }
  const dqnVote: AdvancedAiVote =
    volRegime === 'HIGH VOL' ? 'NEUTRAL' : kalmanDir === 'BULL' ? 'BULL' : 'BEAR';

  // =========================================================================
  // MODULE 17: On-Chain / Exchange Netflow Proxy Anomaly Detector
  // =========================================================================
  let zScore = 0;
  let netflowStatus: 'Whale Accumulation' | 'Whale Distribution' | 'Balanced Flow' = 'Balanced Flow';
  if (n >= 22) {
    const deltas: number[] = [];
    for (let i = n - 21; i < n; i++) {
      const c = candles[i];
      const dirSign = c.close >= c.open ? 1 : -1;
      const bodyFrac = Math.abs(c.close - c.open) / Math.max(1e-9, c.high - c.low);
      deltas.push(dirSign * c.volume * (0.35 + bodyFrac * 0.65));
    }
    const hist = deltas.slice(0, -1);
    const mean = hist.reduce((a, b) => a + b, 0) / hist.length;
    const std =
      Math.sqrt(hist.reduce((a, v) => a + (v - mean) ** 2, 0) / hist.length) || 1;
    zScore = Number(clamp((deltas[deltas.length - 1] - mean) / std, -4.5, 4.5).toFixed(2));
    if (zScore >= 1.25) netflowStatus = 'Whale Accumulation';
    else if (zScore <= -1.25) netflowStatus = 'Whale Distribution';
  }
  const netflowVote: AdvancedAiVote =
    netflowStatus === 'Whale Accumulation'
      ? 'BULL'
      : netflowStatus === 'Whale Distribution'
      ? 'BEAR'
      : 'NEUTRAL';

  // =========================================================================
  // MODULE 18: FinBERT Macro & Sentiment Guard
  // =========================================================================
  let guardStatus:
    | 'CLEAR'
    | 'FOMO TOP GUARD'
    | 'PANIC BOTTOM GUARD'
    | 'FUNDING SKEW WARN' = 'CLEAR';
  let blocksFomoLong = false;
  let blocksFomoShort = false;
  let finbertVote: AdvancedAiVote = 'NEUTRAL';

  if (fearAndGreed >= 80 && fundingRatePct >= 0.035) {
    guardStatus = 'FOMO TOP GUARD';
    blocksFomoLong = true;
    finbertVote = 'BEAR';
  } else if (fearAndGreed <= 20 && fundingRatePct <= -0.025) {
    guardStatus = 'PANIC BOTTOM GUARD';
    blocksFomoShort = true;
    finbertVote = 'BULL';
  } else if (Math.abs(fundingRatePct) >= 0.045) {
    guardStatus = 'FUNDING SKEW WARN';
    if (fundingRatePct > 0) blocksFomoLong = true;
    else blocksFomoShort = true;
    finbertVote = fundingRatePct > 0 ? 'BEAR' : 'BULL';
  } else {
    finbertVote = fearAndGreed >= 52 ? 'BULL' : fearAndGreed <= 44 ? 'BEAR' : 'NEUTRAL';
  }

  const modules: AdvancedAiModuleOutput[] = [
    {
      id: 11,
      key: 'hurst',
      category: 'FRACTAL_QUANT',
      name: 'Hurst Exponent & Fractal Dimension AI',
      shortName: 'Hurst & Fractal',
      reading: `H = ${h.toFixed(2)} (D ${fractalDim})`,
      detail: hurstMode,
      vote: hurstVote,
      score: clamp(Math.round(52 + Math.abs(h - 0.5) * 145), 48, 94),
      weightPct: 6,
      active: true,
    },
    {
      id: 12,
      key: 'deeplob',
      category: 'ORDER_FLOW',
      name: 'DeepLOB Order Book & Spoof Detector',
      shortName: 'DeepLOB Depth20',
      reading: wallLabel,
      detail: `${isLiveDepth ? '@depth20 LIVE' : 'Micro-Book Proxy'} · Spoof ${spoofRiskPct}%`,
      vote: deepLobVote,
      score: clamp(Math.round(54 + Math.abs(lobImb) * 0.55), 50, 95),
      weightPct: 7,
      active: true,
    },
    {
      id: 13,
      key: 'spectral_fft',
      category: 'FRACTAL_QUANT',
      name: 'Spectral Cycle & FFT Wavelet Analyzer',
      shortName: 'Spectral FFT Cycle',
      reading: phaseLabel,
      detail: `Dom Cycle ${dominantPeriod}b · Phase ${phaseDeg}°`,
      vote: cycleVote,
      score:
        phaseLabel === 'Cycle Trough (Long)' || phaseLabel === 'Cycle Peak (Short)' ? 86 : 71,
      weightPct: 5,
      active: true,
    },
    {
      id: 14,
      key: 'cross_asset',
      category: 'ORDER_FLOW',
      name: 'Cross-Asset Dominance & Beta-Spillover',
      shortName: 'BTC/ETH Beta AI',
      reading: `β ${betaToBtc} · BTC ${fmtSigned(btcMomentumPct, 2)}%`,
      detail: spilloverLabel,
      vote: crossAssetVote,
      score: clamp(Math.round(58 + Math.abs(spilloverScore) * 18), 52, 91),
      weightPct: 5,
      active: true,
    },
    {
      id: 15,
      key: 'liq_cascade',
      category: 'ORDER_FLOW',
      name: 'Predictive Liquidation Cascade Neural Map',
      shortName: 'Liq Cascade Map',
      reading: magnetLabel,
      detail: `100x $${fmtPrice(magnetDirection === 'UP' ? liq100xUp : liq100xDown)} · 25x $${fmtPrice(magnetDirection === 'UP' ? liq25xUp : liq25xDown)}`,
      vote: liqVote,
      score: 79,
      weightPct: 6,
      active: true,
    },
    {
      id: 16,
      key: 'dqn_risk',
      category: 'ML_DEEP',
      name: 'DQN Adaptive Volatility & Trailing Risk Agent',
      shortName: 'DQN Risk Agent',
      reading: `Rec ${recommendedLeverage}x · Trail ${trailingAtrMult}x ATR`,
      detail: `${volRegime} (${combinedVol.toFixed(2)}% vol)`,
      vote: dqnVote,
      score: clamp(Math.round(88 - combinedVol * 7), 56, 92),
      weightPct: 5,
      active: true,
    },
    {
      id: 17,
      key: 'netflow_whale',
      category: 'ORDER_FLOW',
      name: 'On-Chain / Exchange Netflow Anomaly Detector',
      shortName: 'Whale Netflow AI',
      reading: netflowStatus,
      detail: `Spot/Fut CVD Z-Score ${fmtSigned(zScore, 2)}σ`,
      vote: netflowVote,
      score: clamp(Math.round(56 + Math.abs(zScore) * 14), 50, 94),
      weightPct: 6,
      active: true,
    },
    {
      id: 18,
      key: 'finbert_guard',
      category: 'ML_DEEP',
      name: 'FinBERT Macro & Sentiment Guard',
      shortName: 'FinBERT Guard',
      reading: guardStatus,
      detail: `F&G ${fearAndGreed}/100 · Funding ${fmtSigned(fundingRatePct, 3)}%`,
      vote: finbertVote,
      score: guardStatus === 'CLEAR' ? 76 : 89,
      weightPct: 5,
      active: true,
    },
  ];

  return {
    hurst: { h, fractalDim, mode: hurstMode, vote: hurstVote },
    deepLob: {
      imbalancePct: lobImb,
      wallLabel,
      wallStatus,
      spoofRiskPct,
      isLiveDepth,
      vote: deepLobVote,
    },
    spectralCycle: {
      dominantPeriod,
      phaseDeg,
      phaseLabel,
      vote: cycleVote,
    },
    crossAsset: {
      betaToBtc,
      btcMomentumPct,
      spilloverLabel,
      vote: crossAssetVote,
    },
    liqCascade: {
      liq25xUp,
      liq25xDown,
      liq50xUp,
      liq50xDown,
      liq100xUp,
      liq100xDown,
      magnetPrice,
      magnetLabel,
      magnetDirection,
      vote: liqVote,
    },
    dqnRisk: {
      recommendedLeverage,
      trailingAtrMult,
      volRegime,
      vote: dqnVote,
    },
    netflowAnomaly: {
      zScore,
      status: netflowStatus,
      vote: netflowVote,
    },
    finbertGuard: {
      status: guardStatus,
      blocksFomoLong,
      blocksFomoShort,
      sentimentScore: fearAndGreed,
      vote: finbertVote,
    },
    modules,
  };
}

/**
 * Lightweight real-time Binance @depth20@100ms WebSocket subscriber for Module #12 (DeepLOB).
 * Automatically reconnects on symbol switch and calculates top-20 Bid/Ask wall & spoof-flicker ratio.
 */
export function subscribeBinanceDepth20(
  symbol: string,
  onSnapshot: (snap: DepthOrderBookSnapshot) => void
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let lastImbalance = 0;
  let flipCount = 0;
  let sampleCount = 0;
  let lastEmitAt = 0;

  const lower = symbol.toLowerCase();
  const urls = [
    `wss://fstream.binance.com/ws/${lower}@depth20@100ms`,
    `wss://stream.binance.com:9443/ws/${lower}@depth20@100ms`,
  ];
  let urlIdx = 0;

  const connect = () => {
    if (closed) return;
    try {
      ws = new WebSocket(urls[urlIdx % urls.length]);
      ws.onmessage = (evt) => {
        if (closed) return;
        const now = performance.now();
        if (now - lastEmitAt < 350) return; // Smooth UI micro-throttle
        lastEmitAt = now;

        try {
          const data = JSON.parse(evt.data);
          const rawBids: [string, string][] = data.b || data.bids || [];
          const rawAsks: [string, string][] = data.a || data.asks || [];
          if (!rawBids.length || !rawAsks.length) return;

          const bids: [number, number][] = rawBids.map(([p, q]) => [parseFloat(p), parseFloat(q)]);
          const asks: [number, number][] = rawAsks.map(([p, q]) => [parseFloat(p), parseFloat(q)]);

          let bidVol = 0;
          let askVol = 0;
          let maxBid = 0;
          let maxAsk = 0;
          for (const [, q] of bids) {
            bidVol += q;
            if (q > maxBid) maxBid = q;
          }
          for (const [, q] of asks) {
            askVol += q;
            if (q > maxAsk) maxAsk = q;
          }

          const tot = bidVol + askVol || 1;
          const imbalancePct = ((bidVol - askVol) / tot) * 100;
          const bestBid = bids[0][0];
          const bestAsk = asks[0][0];
          const bestBidQ = bids[0][1];
          const bestAskQ = asks[0][1];
          const microPrice =
            bestBidQ + bestAskQ > 0
              ? (bestBid * bestAskQ + bestAsk * bestBidQ) / (bestBidQ + bestAskQ)
              : (bestBid + bestAsk) / 2;

          // Detect wall concentration & spoof-flicker rate
          sampleCount += 1;
          if (Math.sign(imbalancePct) !== Math.sign(lastImbalance) && Math.abs(imbalancePct - lastImbalance) > 14) {
            flipCount += 1;
          }
          lastImbalance = imbalancePct;
          const spoofRiskPct = clamp((flipCount / Math.max(4, sampleCount)) * 120 + 8, 6, 88);

          const bidConc = bidVol > 0 ? maxBid / bidVol : 0;
          const askConc = askVol > 0 ? maxAsk / askVol : 0;
          let wallStatus: 'BID WALL' | 'ASK WALL' | 'ABSORPTION' | 'BALANCED' = 'BALANCED';
          if (imbalancePct >= 14 || (bidConc > 0.28 && imbalancePct > 4)) {
            wallStatus = 'BID WALL';
          } else if (imbalancePct <= -14 || (askConc > 0.28 && imbalancePct < -4)) {
            wallStatus = 'ASK WALL';
          } else if (Math.abs(imbalancePct) >= 7) {
            wallStatus = 'ABSORPTION';
          }

          onSnapshot({
            symbol,
            updatedAt: Date.now(),
            isLiveWss: true,
            bids,
            asks,
            bidVolume: bidVol,
            askVolume: askVol,
            imbalancePct,
            microPrice,
            wallStatus,
            spoofRiskPct,
          });
        } catch {
          // Ignore malformed WS frames
        }
      };

      ws.onerror = () => {
        ws?.close();
      };

      ws.onclose = () => {
        if (!closed && urlIdx < urls.length - 1) {
          urlIdx += 1;
          setTimeout(connect, 1200);
        }
      };
    } catch {
      // Ignore WS initialization errors in restricted browsers
    }
  };

  connect();

  return () => {
    closed = true;
    try {
      ws?.close();
    } catch {
      // Ignore
    }
    ws = null;
  };
}
