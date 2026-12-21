import top20IndicatorConfig from '../../shared/top20IndicatorConfig.json';

export interface IndicatorDefinition {
  id: string;
  name: string;
  category:
    | 'Trend & Moving Averages'
    | 'Oscillators & Volatility'
    | 'Volume, VPVR & Orderflow'
    | 'SMC & Pivots'
    | 'Confluence Checks'
    | 'AI & Quantitative Suite';
}

export const ENABLED_INDICATORS_STORAGE_KEY = 'asraful_enabled_indicators_v1';

/**
 * Authoritative Phase 10 Top 20 indicators derived directly from shared/top20IndicatorConfig.json
 * (single source of truth shared with scanner.js, serverScannerWorker.ts, and UI consumers).
 */
export const TOP_20_INDICATOR_DEFINITIONS: IndicatorDefinition[] = [
  ...top20IndicatorConfig.indicators,
]
  .sort((a, b) => a.rank - b.rank)
  .map((item) => ({
    id: item.id,
    name: item.name,
    category: item.category as IndicatorDefinition['category'],
  }));

export const TOP_20_PRIORITY_INDICATOR_IDS: readonly string[] = Object.freeze(
  TOP_20_INDICATOR_DEFINITIONS.map((item) => item.id)
);

const TOP_20_RANK_MAP = new Map<string, number>(
  TOP_20_PRIORITY_INDICATOR_IDS.map((id, idx) => [id, idx])
);

export function getIndicatorPriorityRank(id: string): number {
  return TOP_20_RANK_MAP.get(id) ?? Number.MAX_SAFE_INTEGER;
}

export function sortIndicatorsByPriority<T extends { id: string }>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index, rank: getIndicatorPriorityRank(item.id) }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.index - b.index))
    .map((entry) => entry.item);
}

export const CORE_INDICATOR_DEFINITIONS: IndicatorDefinition[] = [
  // Trend & Moving Averages
  { id: 'ema_ribbon', name: 'EMA Ribbon (20 / 50 / 200)', category: 'Trend & Moving Averages' },
  { id: 'hma_trend', name: 'Hull Moving Average (HMA 21 / 55)', category: 'Trend & Moving Averages' },
  { id: 'supertrend', name: 'Supertrend (10, 3)', category: 'Trend & Moving Averages' },
  { id: 'adx_filter', name: 'ADX (14) Trend Strength (+DI / -DI)', category: 'Trend & Moving Averages' },
  { id: 'ichimoku', name: 'Ichimoku Kumo Cloud & TK Cross', category: 'Trend & Moving Averages' },
  { id: 'ker_14', name: 'Kaufman Efficiency Ratio (KER 14)', category: 'Trend & Moving Averages' },

  // Oscillators & Volatility
  { id: 'rsi_14', name: 'Relative Strength Index (RSI 14)', category: 'Oscillators & Volatility' },
  { id: 'stoch_rsi', name: 'Stochastic RSI (14, 3, 3)', category: 'Oscillators & Volatility' },
  { id: 'macd_12_26_9', name: 'MACD (12, 26, 9)', category: 'Oscillators & Volatility' },
  { id: 'cci_20', name: 'Commodity Channel Index (CCI 20)', category: 'Oscillators & Volatility' },
  { id: 'williams_r', name: 'Williams %R (14)', category: 'Oscillators & Volatility' },
  { id: 'mfi_14', name: 'Money Flow Index (MFI 14)', category: 'Oscillators & Volatility' },
  { id: 'rsi_macd_div', name: 'RSI / MACD Divergence Detector', category: 'Oscillators & Volatility' },
  { id: 'ttm_squeeze', name: 'TTM Squeeze (BB 20,2 vs KC)', category: 'Oscillators & Volatility' },
  { id: 'choppiness_14', name: 'Choppiness Index (CHOP 14) Chop Guard', category: 'Oscillators & Volatility' },
  { id: 'zscore_20', name: 'Mean-Reversion Z-Score (20) Anti-Chase', category: 'Oscillators & Volatility' },
  { id: 'atr_sizing', name: 'Average True Range (ATR 14)', category: 'Oscillators & Volatility' },

  // Volume, VPVR & Orderflow
  { id: 'vwap_vol', name: 'Volume vs 20-SMA & Session VWAP', category: 'Volume, VPVR & Orderflow' },
  { id: 'vpvr_profile', name: 'Volume Profile (VPVR POC / VAH / VAL)', category: 'Volume, VPVR & Orderflow' },
  { id: 'cvd_obv', name: 'CVD / OBV Aggressive Flow', category: 'Volume, VPVR & Orderflow' },
  { id: 'delta_river', name: 'Delta River Net Delta & Slope', category: 'Volume, VPVR & Orderflow' },
  { id: 'footprint_imbalance', name: 'Footprint 300% Stacked Imbalance', category: 'Volume, VPVR & Orderflow' },
  { id: 'footprint_absorption', name: 'Orderflow Absorption & Trapped Traders', category: 'Volume, VPVR & Orderflow' },

  // SMC & Pivots
  { id: 'smc_structure', name: 'SMC Market Structure (BOS / CHoCH)', category: 'SMC & Pivots' },
  { id: 'smc_zones', name: 'SMC Order Blocks & Fair Value Gaps (FVG)', category: 'SMC & Pivots' },
  { id: 'price_action_sweep', name: 'Candle Liquidity Sweep & Wick Guard', category: 'SMC & Pivots' },
  { id: 'daily_weekly_pivots', name: 'Daily & Weekly Institutional Pivots', category: 'SMC & Pivots' },

  // Confluence Checks
  { id: 'rs_vs_btc', name: 'Relative Strength vs BTC (20-Bar Alpha)', category: 'Confluence Checks' },
];

export function loadEnabledIndicators(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(ENABLED_INDICATORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, boolean>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

export function saveEnabledIndicators(map: Record<string, boolean>): void {
  try {
    localStorage.setItem(ENABLED_INDICATORS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function isIndicatorEnabled(map: Record<string, boolean>, id: string): boolean {
  return map[id] !== false;
}
