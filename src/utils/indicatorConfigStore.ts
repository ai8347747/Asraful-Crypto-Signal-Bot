/**
 * Indicator Detail Metadata, Mathematical Trigger Specs, Default Parameters & Vote Weights (1x–5x)
 * Persists user-tuned parameter overrides and signal vote weights in localStorage without
 * breaking default calculations when untouched.
 */

export type IndicatorVisualMode = 'overlay' | 'subchart';

export interface IndicatorParamSchema {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
}

export interface IndicatorSpec {
  id: string;
  visualMode: IndicatorVisualMode;
  visualLabel: string;
  summary: string;
  longRule: string;
  shortRule: string;
  params: IndicatorParamSchema[];
}

export interface SavedIndicatorConfig {
  params: Record<string, number>;
  voteWeight: number; // 1 to 5
  updatedAt: number;
}

export const INDICATOR_CONFIG_STORAGE_KEY = 'asraful_indicator_params_v1';

const SPECIFIC_SPECS: Record<string, Omit<IndicatorSpec, 'id'>> = {
  // 1. Trend & Moving Averages
  ema_ribbon: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (EMA Fast / Mid / Slow)',
    summary:
      'Plots three exponential moving averages (Fast, Mid, Slow) to identify directional trend alignment and dynamic pullback support/resistance.',
    longRule: 'Close > Fast EMA > Mid EMA > Slow EMA (full bullish ribbon fan & positive slope).',
    shortRule: 'Close < Fast EMA < Mid EMA < Slow EMA (full bearish ribbon fan & downward slope).',
    params: [
      { key: 'fast', label: 'Fast EMA Period', min: 5, max: 50, step: 1, defaultValue: 20 },
      { key: 'mid', label: 'Mid EMA Period', min: 20, max: 120, step: 1, defaultValue: 50 },
      { key: 'slow', label: 'Slow EMA Period', min: 50, max: 250, step: 5, defaultValue: 200 },
    ],
  },
  hma_trend: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (HMA Fast & Slow)',
    summary:
      'Hull Moving Average eliminates lag using weighted moving averages of half-period and square-root smoothing to catch clean trend turns early.',
    longRule: 'Close > Fast HMA, Fast HMA slope is rising, and Fast HMA >= Slow HMA.',
    shortRule: 'Close < Fast HMA, Fast HMA slope is falling, and Fast HMA <= Slow HMA.',
    params: [
      { key: 'fast', label: 'Fast HMA Period', min: 9, max: 50, step: 1, defaultValue: 21 },
      { key: 'slow', label: 'Slow HMA Period', min: 25, max: 120, step: 1, defaultValue: 55 },
    ],
  },
  supertrend: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (ATR Trailing Stop Band)',
    summary:
      'Volatility-adaptive trailing trend band calculated from HL/2 +/- Multiplier * ATR. Flips cleanly when price closes decisively across the active band.',
    longRule: 'Close breaks and holds above the trailing SuperTrend line (Bullish flip).',
    shortRule: 'Close breaks and holds below the trailing SuperTrend line (Bearish flip).',
    params: [
      { key: 'period', label: 'ATR Period', min: 5, max: 30, step: 1, defaultValue: 10 },
      { key: 'multiplier', label: 'ATR Multiplier', min: 1.5, max: 6.0, step: 0.1, defaultValue: 3.0, unit: 'x' },
    ],
  },
  adx_filter: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (ADX, +DI, -DI)',
    summary:
      'Average Directional Index measures trend strength regardless of direction while +DI and -DI quantify bullish versus bearish directional dominance.',
    longRule: 'ADX >= Threshold (confirming active trend) and +DI > -DI.',
    shortRule: 'ADX >= Threshold (confirming active trend) and -DI > +DI.',
    params: [
      { key: 'period', label: 'ADX Period', min: 7, max: 30, step: 1, defaultValue: 14 },
      { key: 'threshold', label: 'Trend Threshold', min: 14, max: 35, step: 1, defaultValue: 20 },
    ],
  },
  ichimoku: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Kumo Cloud + Tenkan / Kijun)',
    summary:
      'Equilibrium trend system plotting Tenkan-sen, Kijun-sen, and the shaded Senkou Span A/B Kumo Cloud to gauge trend structure and momentum balance.',
    longRule: 'Price closes above the Kumo Cloud top (max of Span A & B) with Tenkan >= Kijun.',
    shortRule: 'Price closes below the Kumo Cloud bottom (min of Span A & B) with Tenkan <= Kijun.',
    params: [
      { key: 'tenkan', label: 'Tenkan Period', min: 5, max: 20, step: 1, defaultValue: 9 },
      { key: 'kijun', label: 'Kijun Period', min: 15, max: 52, step: 1, defaultValue: 26 },
      { key: 'spanB', label: 'Senkou Span B', min: 30, max: 90, step: 2, defaultValue: 52 },
    ],
  },
  ker_14: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (KER 0.00–1.00 Efficiency Curve)',
    summary:
      'Kaufman Efficiency Ratio compares net directional displacement against total candle-to-candle noise to filter choppy whipsaws.',
    longRule: 'KER >= Clean Trend Threshold while N-bar directional displacement is positive.',
    shortRule: 'KER >= Clean Trend Threshold while N-bar directional displacement is negative.',
    params: [
      { key: 'period', label: 'Lookback Period', min: 7, max: 30, step: 1, defaultValue: 14 },
      { key: 'threshold', label: 'Min Efficiency', min: 0.15, max: 0.65, step: 0.02, defaultValue: 0.34 },
    ],
  },

  // 2. Oscillators & Volatility
  rsi_14: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (RSI 0–100 Oscillator)',
    summary:
      'Wilder Relative Strength Index measures speed and magnitude of recent price changes to identify healthy trend momentum and exhaustion turns.',
    longRule: 'RSI crosses upward into bullish momentum (51–Overbought) or rebounds from Oversold.',
    shortRule: 'RSI crosses downward into bearish momentum (Oversold–49) or rejects from Overbought.',
    params: [
      { key: 'period', label: 'RSI Period', min: 6, max: 30, step: 1, defaultValue: 14 },
      { key: 'overbought', label: 'Overbought Level', min: 60, max: 85, step: 1, defaultValue: 70 },
      { key: 'oversold', label: 'Oversold Level', min: 15, max: 40, step: 1, defaultValue: 30 },
    ],
  },
  stoch_rsi: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (StochRSI %K & %D)',
    summary:
      'Applies the Stochastic oscillator formula to RSI values to detect sensitive pullback turns inside active trends while flagging >92 / <8 exhaustion.',
    longRule: '%K crosses above %D within healthy continuation zone (20–82) without extreme exhaustion.',
    shortRule: '%K crosses below %D within healthy continuation zone (18–80) without extreme exhaustion.',
    params: [
      { key: 'period', label: 'RSI & Stoch Period', min: 7, max: 28, step: 1, defaultValue: 14 },
      { key: 'smoothK', label: 'Smooth %K', min: 2, max: 7, step: 1, defaultValue: 3 },
      { key: 'smoothD', label: 'Smooth %D', min: 2, max: 7, step: 1, defaultValue: 3 },
    ],
  },
  macd_12_26_9: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (MACD, Signal & Histogram)',
    summary:
      'Moving Average Convergence Divergence tracks the spread between fast and slow EMAs along with its signal line and momentum histogram.',
    longRule: 'Histogram turns positive (> 0) and expands upward (MACD > Signal).',
    shortRule: 'Histogram turns negative (< 0) and expands downward (MACD < Signal).',
    params: [
      { key: 'fast', label: 'Fast EMA', min: 5, max: 20, step: 1, defaultValue: 12 },
      { key: 'slow', label: 'Slow EMA', min: 16, max: 40, step: 1, defaultValue: 26 },
      { key: 'signal', label: 'Signal EMA', min: 4, max: 18, step: 1, defaultValue: 9 },
    ],
  },
  cci_20: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (CCI Momentum Curve)',
    summary:
      'Commodity Channel Index measures typical-price deviation from its statistical mean to spot institutional impulse breakouts while blocking climax traps.',
    longRule: 'CCI rises above +Threshold and stays below climax exhaustion cap (+220).',
    shortRule: 'CCI drops below -Threshold and stays above climax exhaustion floor (-220).',
    params: [
      { key: 'period', label: 'CCI Period', min: 10, max: 40, step: 1, defaultValue: 20 },
      { key: 'threshold', label: 'Impulse Threshold', min: 20, max: 140, step: 5, defaultValue: 35 },
    ],
  },
  williams_r: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Williams %R -100 to 0)',
    summary:
      'Measures where the latest close sits inside the N-bar high-low range to confirm directional continuation strength.',
    longRule: 'Williams %R sits above Upper Threshold (e.g. > -48) and below overbought cap (-12).',
    shortRule: 'Williams %R sits below Lower Threshold (e.g. < -52) and above oversold floor (-88).',
    params: [
      { key: 'period', label: 'Lookback Period', min: 7, max: 30, step: 1, defaultValue: 14 },
      { key: 'threshold', label: 'Midline Buffer', min: 2, max: 25, step: 1, defaultValue: 5 },
    ],
  },
  mfi_14: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Volume-Weighted MFI 0–100)',
    summary:
      'Money Flow Index combines price direction with candle volume to track net capital inflow versus distribution outflow.',
    longRule: 'MFI >= Bull Threshold (default 55) indicating sustained positive volume-weighted inflow.',
    shortRule: 'MFI <= Bear Threshold (default 45) indicating sustained negative capital outflow.',
    params: [
      { key: 'period', label: 'MFI Period', min: 7, max: 30, step: 1, defaultValue: 14 },
      { key: 'threshold', label: 'Bias Offset from 50', min: 2, max: 20, step: 1, defaultValue: 5 },
    ],
  },
  rsi_macd_div: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (RSI Momentum & Pivot Divergence)',
    summary:
      'Scans swing highs and lows across recent bars to catch regular and hidden divergences where price makes a new extreme that momentum fails to confirm.',
    longRule: 'Price makes a lower low while RSI forms a higher low (Bullish Divergence).',
    shortRule: 'Price makes a higher high while RSI forms a lower high (Bearish Divergence).',
    params: [
      { key: 'period', label: 'RSI Period', min: 7, max: 24, step: 1, defaultValue: 14 },
      { key: 'lookback', label: 'Pivot Lookback', min: 10, max: 40, step: 2, defaultValue: 20 },
    ],
  },
  ttm_squeeze: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Bollinger Bands vs Keltner Channels)',
    summary:
      'Detects volatility compression when Bollinger Bands tuck inside Keltner Channels, then signals breakout direction upon squeeze release.',
    longRule: 'Squeeze releases (or fires) with positive momentum above the 20-SMA midline.',
    shortRule: 'Squeeze releases (or fires) with negative momentum below the 20-SMA midline.',
    params: [
      { key: 'period', label: 'Channel Period', min: 10, max: 40, step: 1, defaultValue: 20 },
      { key: 'bbMult', label: 'BB StdDev Mult', min: 1.2, max: 3.0, step: 0.1, defaultValue: 2.0, unit: 'σ' },
      { key: 'kcMult', label: 'KC ATR Mult', min: 1.0, max: 2.5, step: 0.1, defaultValue: 1.5, unit: 'x' },
    ],
  },
  choppiness_14: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Choppiness Index 0–100)',
    summary:
      'Fractal regime filter that measures whether price is moving directionally (< 50) or trapped in sideways chop (> 58.5) where stop-losses get swept.',
    longRule: 'CHOP <= Trend Threshold while price closes above EMA20 (clean bullish trend).',
    shortRule: 'CHOP <= Trend Threshold while price closes below EMA20 (clean bearish trend).',
    params: [
      { key: 'period', label: 'CHOP Period', min: 7, max: 28, step: 1, defaultValue: 14 },
      { key: 'chopLimit', label: 'Chop Veto Level', min: 50, max: 68, step: 0.5, defaultValue: 58.5 },
    ],
  },
  zscore_20: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Mean-Reversion Z-Score σ)',
    summary:
      'Quantifies how many standard deviations price sits from its rolling mean, approving early directional continuation while blocking parabolic >±2.15σ chases.',
    longRule: 'Z-Score lies between +0.35σ and +Max Band (controlled bullish expansion without chasing).',
    shortRule: 'Z-Score lies between -0.35σ and -Max Band (controlled bearish expansion without chasing).',
    params: [
      { key: 'period', label: 'Mean Window', min: 10, max: 50, step: 1, defaultValue: 20 },
      { key: 'maxSigma', label: 'Anti-Chase Cap', min: 1.5, max: 3.2, step: 0.05, defaultValue: 2.15, unit: 'σ' },
    ],
  },
  atr_sizing: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (ATR % Volatility Curve)',
    summary:
      'Average True Range expresses per-candle volatility as a percentage of price to verify healthy tradable expansion and calibrate stop-loss buffers.',
    longRule: 'ATR % falls inside tradable band (Min–Max %) with bullish candle directional close.',
    shortRule: 'ATR % falls inside tradable band (Min–Max %) with bearish candle directional close.',
    params: [
      { key: 'period', label: 'ATR Period', min: 7, max: 30, step: 1, defaultValue: 14 },
      { key: 'minPct', label: 'Min Volatility %', min: 0.1, max: 1.0, step: 0.05, defaultValue: 0.25, unit: '%' },
    ],
  },

  // 3. Volume, VPVR & Orderflow
  vwap_vol: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Session VWAP & ±1σ Bands)',
    summary:
      'Plots institutional Volume-Weighted Average Price and compares live candle volume against its 20-bar moving average to validate genuine participation.',
    longRule: 'Close > Session VWAP with relative volume >= Volume Gate (default 0.85x).',
    shortRule: 'Close < Session VWAP with relative volume >= Volume Gate (default 0.85x).',
    params: [
      { key: 'volPeriod', label: 'Volume SMA Period', min: 10, max: 40, step: 1, defaultValue: 20 },
      { key: 'minVolRatio', label: 'Min Volume Gate', min: 0.5, max: 2.0, step: 0.05, defaultValue: 0.85, unit: 'x' },
    ],
  },
  vpvr_profile: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (VPVR POC / VAH / VAL Levels)',
    summary:
      'Builds a horizontal price-by-volume histogram over the visible window to pinpoint the Point of Control (POC) and Value Area High/Low equilibrium boundaries.',
    longRule: 'Price trades and holds above the Volume Point of Control (POC).',
    shortRule: 'Price trades and holds below the Volume Point of Control (POC).',
    params: [
      { key: 'lookback', label: 'Profile Lookback', min: 30, max: 120, step: 5, defaultValue: 60 },
      { key: 'bins', label: 'Price Bins', min: 12, max: 36, step: 2, defaultValue: 20 },
    ],
  },
  cvd_obv: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Cumulative Volume Delta Curve)',
    summary:
      'Approximates aggressive market buy versus sell volume per bar using close-location pressure and accumulates it into a directional flow curve.',
    longRule: 'CVD rises above its signal moving average with positive slope.',
    shortRule: 'CVD drops below its signal moving average with negative slope.',
    params: [
      { key: 'signalPeriod', label: 'CVD Signal EMA', min: 5, max: 30, step: 1, defaultValue: 12 },
    ],
  },
  delta_river: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Net Delta Bars & Cumulative Slope)',
    summary:
      'Visualizes per-candle net aggressive orderflow delta alongside a rolling cumulative Delta River trend line to spot institutional accumulation or distribution.',
    longRule: 'Latest net delta is positive and Delta River rolling slope is ascending.',
    shortRule: 'Latest net delta is negative and Delta River rolling slope is descending.',
    params: [
      { key: 'slopePeriod', label: 'River Slope Window', min: 4, max: 25, step: 1, defaultValue: 8 },
    ],
  },
  footprint_imbalance: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Buy/Sell Imbalance Ratio)',
    summary:
      'Measures aggressive bid/ask candle footprint imbalance ratio to identify 300%+ stacked institutional orderflow surges.',
    longRule: 'Buy-to-sell footprint ratio >= Imbalance Threshold on a bullish expansion bar.',
    shortRule: 'Sell-to-buy footprint ratio >= Imbalance Threshold on a bearish expansion bar.',
    params: [
      { key: 'ratio', label: 'Imbalance Threshold', min: 1.5, max: 5.0, step: 0.1, defaultValue: 3.0, unit: 'x' },
    ],
  },
  footprint_absorption: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Absorption & Trapped-Trader Pressure)',
    summary:
      'Detects high-volume rejection wicks where passive limit orders absorb aggressive market flow and trap late breakout traders.',
    longRule: 'High-volume lower-wick absorption closes green (trapped shorts fuel upside).',
    shortRule: 'High-volume upper-wick absorption closes red (trapped longs fuel downside).',
    params: [
      { key: 'volMult', label: 'Min Volume Spike', min: 1.0, max: 3.0, step: 0.1, defaultValue: 1.35, unit: 'x' },
      { key: 'wickPct', label: 'Min Wick Ratio', min: 0.25, max: 0.65, step: 0.05, defaultValue: 0.4 },
    ],
  },

  // 4. SMC & Pivots
  smc_structure: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Swing High/Low & BOS/CHoCH)',
    summary:
      'Tracks institutional swing pivots to detect Break of Structure (BOS) continuations and Change of Character (CHoCH) structural reversals.',
    longRule: 'Candle closes decisively above the latest confirmed swing high (Bullish BOS / CHoCH).',
    shortRule: 'Candle closes decisively below the latest confirmed swing low (Bearish BOS / CHoCH).',
    params: [
      { key: 'pivotLen', label: 'Swing Pivot Window', min: 3, max: 12, step: 1, defaultValue: 5 },
    ],
  },
  smc_zones: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Order Blocks & FVG Zones)',
    summary:
      'Maps unmitigated bullish/bearish Order Blocks and 3-candle Fair Value Gaps (FVG) directly onto price action to mark institutional supply/demand zones.',
    longRule: 'Active unmitigated Bullish OB/FVG count exceeds Bearish zones or price mitigates demand.',
    shortRule: 'Active unmitigated Bearish OB/FVG count exceeds Bullish zones or price mitigates supply.',
    params: [
      { key: 'lookback', label: 'Zone Scan Bars', min: 25, max: 100, step: 5, defaultValue: 60 },
    ],
  },
  price_action_sweep: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Swing Liquidity High/Low & Sweeps)',
    summary:
      'Detects stop-hunt sweeps beyond prior swing extremes followed by strong impulse candle body closes, while blocking extreme wick exhaustion traps.',
    longRule: 'Lower-wick sweep below local low with strong green body close (body >= Body Min).',
    shortRule: 'Upper-wick sweep above local high with strong red body close (body >= Body Min).',
    params: [
      { key: 'lookback', label: 'Sweep Lookback', min: 5, max: 30, step: 1, defaultValue: 12 },
      { key: 'bodyMin', label: 'Min Body Ratio', min: 0.25, max: 0.7, step: 0.05, defaultValue: 0.42 },
    ],
  },
  daily_weekly_pivots: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (P, R1, R2, S1, S2 Pivot Levels)',
    summary:
      'Computes classic institutional Pivot Point (P) and key support/resistance bands (S1/S2, R1/R2) from the prior session range.',
    longRule: 'Price trades above Pivot P with upward momentum toward R1/R2.',
    shortRule: 'Price trades below Pivot P with downward momentum toward S1/S2.',
    params: [
      { key: 'sessionBars', label: 'Session Range Bars', min: 12, max: 96, step: 4, defaultValue: 24 },
    ],
  },

  // 5. Confluence Checks
  rs_vs_btc: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Rolling Directional Alpha %)',
    summary:
      'Measures rolling N-bar return outperformance relative to benchmark momentum to prioritize market leaders on Longs and laggards on Shorts.',
    longRule: 'Rolling relative alpha exceeds +Threshold %.',
    shortRule: 'Rolling relative alpha drops below -Threshold %.',
    params: [
      { key: 'period', label: 'Alpha Window', min: 10, max: 40, step: 1, defaultValue: 20 },
      { key: 'threshold', label: 'Alpha Threshold', min: 0.2, max: 2.0, step: 0.05, defaultValue: 0.45, unit: '%' },
    ],
  },
  check_fib_golden_pocket: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Fib 0.382 / 0.5 / 0.618–0.65 Golden Pocket)',
    summary:
      'Projects Fibonacci retracement levels across the recent swing range and highlights the 0.618–0.65 institutional Golden Pocket pullback zone.',
    longRule: 'Price holds above or bounces cleanly from the bullish 0.618–0.65 Golden Pocket.',
    shortRule: 'Price rejects cleanly from the bearish 0.618–0.65 Golden Pocket.',
    params: [
      { key: 'lookback', label: 'Swing Range Bars', min: 20, max: 100, step: 5, defaultValue: 50 },
    ],
  },
  check_pdh_pdl: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (PDH / Mid / PDL Levels)',
    summary:
      'Marks Previous Day High (PDH), Previous Day Low (PDL), and Equilibrium midpoint to detect breakouts and liquidity sweeps at session boundaries.',
    longRule: 'Price reclaims PDL sweep or breaks out cleanly above PDH.',
    shortRule: 'Price rejects PDH sweep or breaks down cleanly below PDL.',
    params: [
      { key: 'sessionBars', label: 'Prior Session Bars', min: 16, max: 96, step: 4, defaultValue: 32 },
    ],
  },
  check_chandelier_exit: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Chandelier ATR Trailing Stops)',
    summary:
      'Plots ATR-based Chandelier Exit trailing lines anchored to highest highs and lowest lows to keep trades aligned with volatility-adjusted structure.',
    longRule: 'Close stays above the Chandelier Long Stop (Highest High - Mult * ATR).',
    shortRule: 'Close stays below the Chandelier Short Stop (Lowest Low + Mult * ATR).',
    params: [
      { key: 'period', label: 'ATR & High/Low Period', min: 10, max: 35, step: 1, defaultValue: 22 },
      { key: 'multiplier', label: 'ATR Multiplier', min: 1.5, max: 5.0, step: 0.1, defaultValue: 3.0, unit: 'x' },
    ],
  },
  check_htf_alignment: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (HTF Synthetic Fast & Slow EMA)',
    summary:
      'Resamples price structure to higher-timeframe trend averages so lower-timeframe entries align with macro directional flow.',
    longRule: 'Price and HTF Fast EMA hold above HTF Slow EMA.',
    shortRule: 'Price and HTF Fast EMA hold below HTF Slow EMA.',
    params: [
      { key: 'fast', label: 'HTF Fast Period', min: 20, max: 80, step: 5, defaultValue: 40 },
      { key: 'slow', label: 'HTF Slow Period', min: 60, max: 200, step: 10, defaultValue: 100 },
    ],
  },
  check_fvg_breaker: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (FVG & Breaker Block Zones)',
    summary:
      'Identifies institutional Fair Value Gaps and mitigated Breaker Blocks that flip prior support into resistance (or resistance into support).',
    longRule: 'Price holds above a bullish FVG / Breaker support zone.',
    shortRule: 'Price rejects beneath a bearish FVG / Breaker resistance zone.',
    params: [
      { key: 'lookback', label: 'Scan Window', min: 20, max: 90, step: 5, defaultValue: 50 },
    ],
  },
  check_wyckoff: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Wyckoff Range Box & Spring/UTAD)',
    summary:
      'Maps institutional accumulation/distribution ranges to detect Spring shakes below support and Upthrust After Distribution (UTAD) traps above resistance.',
    longRule: 'Bullish Spring reclaim or Sign of Strength (SOS) breakout above range high.',
    shortRule: 'Bearish UTAD rejection or Sign of Weakness (SOW) breakdown below range low.',
    params: [
      { key: 'lookback', label: 'Range Lookback', min: 20, max: 80, step: 5, defaultValue: 40 },
    ],
  },

  // 6. AI & Quantitative Suite
  ai_kalman: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Kalman Denoised Trajectory & Envelope)',
    summary:
      'Applies a recursive 1D Kalman state-space filter to separate true institutional price trajectory from micro-candle market noise.',
    longRule: 'Kalman denoised slope is positive and price holds above the filtered trajectory.',
    shortRule: 'Kalman denoised slope is negative and price holds below the filtered trajectory.',
    params: [
      { key: 'gain', label: 'Kalman Reactivity', min: 0.05, max: 0.45, step: 0.02, defaultValue: 0.16 },
    ],
  },
  ai_lstm: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Projected Momentum Trajectory)',
    summary:
      'Combines multi-horizon exponential velocity and acceleration to project short-term trajectory slope and directional drift.',
    longRule: 'Projected N-bar delta exceeds +Threshold % with accelerating upward slope.',
    shortRule: 'Projected N-bar delta falls below -Threshold % with accelerating downward slope.',
    params: [
      { key: 'horizon', label: 'Horizon Bars', min: 3, max: 15, step: 1, defaultValue: 6 },
      { key: 'threshold', label: 'Delta Threshold', min: 0.1, max: 1.5, step: 0.05, defaultValue: 0.3, unit: '%' },
    ],
  },
  ai_garch_liq: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (GARCH Volatility Bands)',
    summary:
      'Estimates conditional GARCH(1,1) volatility envelopes around fair value to spot volatility expansion breakouts and nearby liquidation targets.',
    longRule: 'Conditional volatility expands while price breaks upward toward upper band.',
    shortRule: 'Conditional volatility expands while price breaks downward toward lower band.',
    params: [
      { key: 'period', label: 'Volatility Window', min: 10, max: 40, step: 1, defaultValue: 20 },
      { key: 'mult', label: 'Envelope Multiplier', min: 1.0, max: 3.0, step: 0.1, defaultValue: 1.8, unit: 'σ' },
    ],
  },
  ai_gex_max_pain: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (Value-Area Magnet POC / VAH / VAL)',
    summary:
      'Uses Volume Profile Value Area bounds (POC, VAH, VAL) and volatility compression to detect Value-Area magnet reversions and expansion breakouts.',
    longRule: 'Price breaks cleanly above VAH or bounces upward off VAL toward POC.',
    shortRule: 'Price breaks cleanly below VAL or rejects downward off VAH toward POC.',
    params: [
      { key: 'lookback', label: 'Value-Area Window', min: 30, max: 100, step: 5, defaultValue: 60 },
    ],
  },
  ai_liq_cascade: {
    visualMode: 'overlay',
    visualLabel: 'Main Chart Overlay (40-Bar Swing Liquidity Pools)',
    summary:
      'Tracks volume-weighted swing high/low liquidity clusters to detect stop-run squeeze magnets and sweep reversals.',
    longRule: 'Price sweeps lower liquidity pool and reclaims, or accelerates toward upper short squeeze pool.',
    shortRule: 'Price sweeps upper liquidity pool and rejects, or accelerates toward lower long cascade pool.',
    params: [
      { key: 'lookback', label: 'Pool Lookback Bars', min: 15, max: 70, step: 5, defaultValue: 40 },
    ],
  },
  ai_lorentzian: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Lorentzian KNN Probability %)',
    summary:
      'Runs k-nearest-neighbor classification in Lorentzian distance space across normalized RSI, CCI, ADX, and momentum features to estimate directional win probability.',
    longRule: 'Lorentzian Bullish neighbor probability >= Confidence Threshold.',
    shortRule: 'Lorentzian Bearish neighbor probability >= Confidence Threshold.',
    params: [
      { key: 'k', label: 'Neighbors (K)', min: 4, max: 16, step: 1, defaultValue: 8 },
      { key: 'threshold', label: 'Min Probability %', min: 52, max: 75, step: 1, defaultValue: 58, unit: '%' },
    ],
  },
  ai_hurst: {
    visualMode: 'subchart',
    visualLabel: 'Sub-Chart Panel (Hurst Exponent 0.0–1.0)',
    summary:
      'Rescaled-range Hurst Exponent distinguishes persistent trending markets (H > 0.55) from mean-reverting chop regimes (H < 0.45).',
    longRule: 'Hurst > Persistence Threshold with positive directional drift.',
    shortRule: 'Hurst > Persistence Threshold with negative directional drift.',
    params: [
      { key: 'period', label: 'Hurst Window', min: 16, max: 60, step: 2, defaultValue: 32 },
      { key: 'threshold', label: 'Trend Persistence', min: 0.5, max: 0.7, step: 0.02, defaultValue: 0.54 },
    ],
  },
};

export function getIndicatorSpec(id: string, name?: string, category?: string): IndicatorSpec {
  if (SPECIFIC_SPECS[id]) {
    return { id, ...SPECIFIC_SPECS[id] };
  }

  // Intelligent category-aware fallback spec for any additional confluence check or AI module
  if (category === 'Trend & Moving Averages' || category === 'SMC & Pivots') {
    return {
      id,
      visualMode: 'overlay',
      visualLabel: 'Main Chart Overlay (Dynamic Structural Levels)',
      summary: `Evaluates ${name || id} directly against price structure and trailing volatility bands to filter directional trend setups.`,
      longRule: 'Price structure and trailing directional slope hold bullish above equilibrium.',
      shortRule: 'Price structure and trailing directional slope hold bearish below equilibrium.',
      params: [
        { key: 'period', label: 'Lookback Period', min: 8, max: 50, step: 1, defaultValue: 20 },
        { key: 'threshold', label: 'Sensitivity', min: 0.5, max: 3.0, step: 0.1, defaultValue: 1.2 },
      ],
    };
  }

  return {
    id,
    visualMode: 'subchart',
    visualLabel: `Sub-Chart Panel (${name ? name.split(' (')[0] : 'Quantitative Score'} Series)`,
    summary: `Computes real-time ${name || id} quantitative directional conviction from live OHLCV, volume pressure, and volatility structure.`,
    longRule: 'Quantitative composite oscillator crosses above +Threshold with bullish flow confirmation.',
    shortRule: 'Quantitative composite oscillator crosses below -Threshold with bearish flow confirmation.',
    params: [
      { key: 'period', label: 'Analysis Period', min: 8, max: 40, step: 1, defaultValue: 14 },
      { key: 'threshold', label: 'Trigger Threshold', min: 5, max: 45, step: 1, defaultValue: 15 },
    ],
  };
}

export function getDefaultParamsForIndicator(id: string, name?: string, category?: string): Record<string, number> {
  const spec = getIndicatorSpec(id, name, category);
  const out: Record<string, number> = {};
  for (const p of spec.params) {
    out[p.key] = p.defaultValue;
  }
  return out;
}

export function loadAllIndicatorConfigs(): Record<string, SavedIndicatorConfig> {
  try {
    const raw = localStorage.getItem(INDICATOR_CONFIG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, SavedIndicatorConfig>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

export function getSavedIndicatorConfig(
  id: string,
  name?: string,
  category?: string
): SavedIndicatorConfig {
  const all = loadAllIndicatorConfigs();
  const defaults = getDefaultParamsForIndicator(id, name, category);
  const existing = all[id];

  const defaultWeights: Record<string, number> = {
    ai_pattern: 0.8,
    ai_mtf_ensemble: 0.8,
    ai_netflow_whale: 0.8,
    cvd_obv: 3.5,
    delta_river: 3.5,
    check_spot_perp_basis: 4.0,
  };
  const defaultWeight = defaultWeights[id] ?? 1.0;

  if (!existing) {
    return {
      params: defaults,
      voteWeight: defaultWeight,
      updatedAt: 0,
    };
  }
  return {
    params: { ...defaults, ...(existing.params || {}) },
    voteWeight: Math.max(0.5, Math.min(5, existing.voteWeight ?? defaultWeight)),
    updatedAt: existing.updatedAt || 0,
  };
}

export function saveIndicatorConfig(
  id: string,
  params: Record<string, number>,
  voteWeight: number
): Record<string, SavedIndicatorConfig> {
  const all = loadAllIndicatorConfigs();
  const clampedWeight = Math.max(1, Math.min(5, Math.round(voteWeight || 1)));
  const next: Record<string, SavedIndicatorConfig> = {
    ...all,
    [id]: {
      params,
      voteWeight: clampedWeight,
      updatedAt: Date.now(),
    },
  };
  try {
    localStorage.setItem(INDICATOR_CONFIG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function resetIndicatorConfig(id: string): Record<string, SavedIndicatorConfig> {
  const all = loadAllIndicatorConfigs();
  const next = { ...all };
  delete next[id];
  try {
    localStorage.setItem(INDICATOR_CONFIG_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function getIndicatorVoteWeight(id: string): number {
  const all = loadAllIndicatorConfigs();
  const w = all[id]?.voteWeight;
  return typeof w === 'number' && Number.isFinite(w) ? Math.max(1, Math.min(5, Math.round(w))) : 1;
}
