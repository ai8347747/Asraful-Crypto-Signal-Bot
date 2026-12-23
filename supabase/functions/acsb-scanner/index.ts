/**
 * ASRAFUL CRYPTO SIGNAL BOT — Single-File Supabase Edge Function (Deno / TypeScript)
 *
 * File: supabase/functions/acsb-scanner/index.ts
 * Runtime: Deno (Edge Function, runs once per HTTP request — NO setInterval, Express, or PM2)
 *
 * Required Environment Secrets (read via Deno.env.get):
 *   - SUPABASE_URL
 *   - SUPABASE_SERVICE_ROLE_KEY
 *   - TELEGRAM_BOT_TOKEN          (optional; skips alerts gracefully when unset)
 *   - TELEGRAM_CHAT_ID            (optional; skips alerts gracefully when unset)
 *
 * Optional Environment Config:
 *   - CRON_SECRET                 (if set, requires `Authorization: Bearer <CRON_SECRET>`)
 *   - APP_BASE_URL                (deep-link base URL for Telegram buttons)
 *   - TOP_PAIRS_LIMIT             (default: 200, clamped 10..500 — max liquid pair pool)
 *   - BATCH_SIZE                  (default: 40, clamped 5..60 — pairs scanned per cron call)
 *   - MAX_ALERTS_PER_RUN          (default: 3, clamped 1..10)
 *   - MIN_PAIR_VOLUME_24H_USD     (default: 5000000)
 *   - SCAN_BATCH_SIZE             (default: 6, clamped 2..12 — parallel candle fetch concurrency)
 *
 * Supported Query Parameters:
 *   - ?batch=0&batchSize=40       (0-indexed slice; e.g. batches 0..4 cover 200 pairs)
 *   - ?offset=40&batchSize=40     (explicit 0-based start offset; overrides batch)
 *   - ?mode=roi_only              (skip scanning; monitor ACTIVE signals only)
 *   - ?mode=summary_only          (return Today's Portfolio Summary only; zero exchange calls)
 *   - ?dryRun=true                (evaluate without DB writes or Telegram alerts)
 *
 * Note: All ACTIVE signals in acsb_signals are monitored on EVERY call regardless of batch/offset.
 *
 * Required Database Table (`acsb_signals`) — run in Supabase SQL Editor:
 *
 *   create table if not exists public.acsb_signals (
 *     id text primary key,
 *     symbol text not null,
 *     direction text not null check (direction in ('LONG', 'SHORT')),
 *     timeframe text not null,
 *     exchange text not null,
 *     regime text not null default 'TRENDING',
 *     confidence integer not null check (confidence between 0 and 100),
 *     score numeric(6,2) not null default 0,
 *     data_quality_count integer not null default 0,
 *     entry_price double precision not null check (entry_price > 0),
 *     recommended_leverage integer not null check (recommended_leverage between 1 and 50),
 *     margin_mode text not null default 'CROSS',
 *     stop_loss double precision not null check (stop_loss > 0),
 *     original_stop_loss double precision not null check (original_stop_loss > 0),
 *     tp1 double precision not null check (tp1 > 0),
 *     tp2 double precision not null check (tp2 > 0),
 *     tp3 double precision not null check (tp3 > 0),
 *     sl_distance_pct double precision not null,
 *     sl_roi_pct double precision not null,
 *     tp1_roi_pct double precision not null,
 *     risk_reward_ratio text not null,
 *     signal_tier text not null default 'HIGH_PROBABILITY',
 *     signal_status text not null default 'ACTIVE',
 *     telegram_status text not null default 'PENDING',
 *     telegram_message_id bigint,
 *     new_alert_sent boolean not null default false,
 *     roi_10_hit boolean not null default false,
 *     roi_10_hit_at bigint,
 *     tp1_hit boolean not null default false,
 *     tp1_hit_at bigint,
 *     tp2_hit boolean not null default false,
 *     tp3_hit boolean not null default false,
 *     tp1_alert_sent boolean not null default false,
 *     tp2_alert_sent boolean not null default false,
 *     be_alert_sent boolean not null default false,
 *     sl_alert_sent boolean not null default false,
 *     sl_trailed_to_breakeven boolean not null default false,
 *     roi_pct double precision not null default 0,
 *     peak_roi_pct double precision not null default 0,
 *     final_roi_pct double precision,
 *     max_favorable_excursion_pct double precision not null default 0,
 *     high_since_signal double precision not null default 0,
 *     low_since_signal double precision not null default 0,
 *     live_price double precision not null default 0,
 *     rsi14 double precision,
 *     adx14 double precision,
 *     ema20_stretch_pct double precision,
 *     volume_ratio double precision,
 *     htf_bias text,
 *     smc_reason text,
 *     formatted_bst_time text,
 *     close_reason text,
 *     closed_price double precision,
 *     closed_at bigint,
 *     created_at_ms bigint not null,
 *     created_at timestamptz not null default now(),
 *     updated_at timestamptz not null default now()
 *   );
 *   create index if not exists idx_acsb_signals_status on public.acsb_signals (signal_status);
 *   create index if not exists idx_acsb_signals_created_ms on public.acsb_signals (created_at_ms desc);
 *   alter table public.acsb_signals enable row level security;
 *
 * Existing table migration (run once if table was created earlier):
 *   alter table public.acsb_signals
 *     add column if not exists roi_10_hit boolean not null default false,
 *     add column if not exists roi_10_hit_at bigint;
 */

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

// ============================================================================
// 1. TYPES & AUTHORITATIVE PHASE 10 TOP 20 CONFIGURATION
// ============================================================================

type Direction = "LONG" | "SHORT";
type Vote = Direction | "NEUTRAL";
type Regime = "TRENDING" | "RANGING" | "HIGH_VOL_SHOCK";
type Timeframe = "15m" | "1h";
type ClusterId =
  | "trend_structure"
  | "momentum_osc"
  | "volatility_exhaustion"
  | "liquidity_smc"
  | "macro_basis_regime"
  | "ai_pattern_advisory";

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface PairTicker {
  symbol: string;
  lastPrice: number;
  quoteVolume: number;
  priceChangePct: number;
  source: string;
}

interface IndicatorDef {
  rank: number;
  id: string;
  name: string;
  cluster: ClusterId;
  role: "ADVISORY" | "SCORED" | "GATE" | "REGIME";
  isHardSafetyGate: boolean;
  baseWeight: number;
  minBars: number;
  regimeMultipliers: Record<Regime, number>;
}

interface IndicatorResult {
  id: string;
  rank: number;
  cluster: ClusterId;
  role: IndicatorDef["role"];
  isHardSafetyGate: boolean;
  vote: Vote;
  strength: number;
  effectiveWeight: number;
  dataQualityOk: boolean;
  hardGateBlocked: boolean;
  blockDirection: Direction | null;
  reason: string;
}

interface RegimeInfo {
  regime: Regime;
  adx: number;
  atrPct: number;
  ker: number;
  atr14: number;
  priorAtr14: number;
}

interface ConfluenceEval {
  symbol: string;
  timeframe: Timeframe;
  regime: Regime;
  regimeInfo: RegimeInfo;
  htfBias: Vote;
  rsi14: number;
  ema20StretchPct: number;
  volumeRatio: number;
  entryPrice: number;
  atr14: number;
  swings: { hiMax: number; loMin: number };
  longScore: number;
  shortScore: number;
  direction: Direction;
  score: number;
  dataQualityCount: number;
  dataQualityOk: boolean;
  indicators: IndicatorResult[];
  qualified: boolean;
  rejectionReasons: string[];
}

interface RiskPlanValid {
  valid: true;
  direction: Direction;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  leverage: number;
  slDistancePct: number;
  slRoiPct: number;
  tp1RoiPct: number;
  tp2RoiPct: number;
  tp3RoiPct: number;
  tp1Rr: number;
  plannedRr: number;
  roomToSwingRatio?: number;
  riskRewardRatio: string;
}

type RiskPlan = RiskPlanValid | { valid: false; reason: string };

interface AcsbSignalRow {
  id: string;
  symbol: string;
  direction: Direction;
  timeframe: string;
  exchange: string;
  regime: string;
  confidence: number;
  score: number;
  data_quality_count: number;
  entry_price: number;
  recommended_leverage: number;
  margin_mode: string;
  stop_loss: number;
  original_stop_loss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  sl_distance_pct: number;
  sl_roi_pct: number;
  tp1_roi_pct: number;
  risk_reward_ratio: string;
  signal_tier: string;
  signal_status: string;
  telegram_status: string;
  telegram_message_id: number | null;
  new_alert_sent: boolean;
  roi_10_hit: boolean;
  roi_10_hit_at: number | null;
  tp1_hit: boolean;
  tp1_hit_at: number | null;
  tp2_hit: boolean;
  tp3_hit: boolean;
  tp1_alert_sent: boolean;
  tp2_alert_sent: boolean;
  be_alert_sent: boolean;
  sl_alert_sent: boolean;
  sl_trailed_to_breakeven: boolean;
  roi_pct: number;
  peak_roi_pct: number;
  final_roi_pct: number | null;
  max_favorable_excursion_pct: number;
  high_since_signal: number;
  low_since_signal: number;
  live_price: number;
  rsi14: number | null;
  adx14: number | null;
  ema20_stretch_pct: number | null;
  volume_ratio: number | null;
  htf_bias: string | null;
  smc_reason: string | null;
  formatted_bst_time: string | null;
  close_reason: string | null;
  closed_price: number | null;
  closed_at: number | null;
  source?: string;
  owner_id?: string;
  shared_feed?: boolean;
  created_at_ms: number;
  updated_at?: string;
}

type PortfolioBucket = "ROI_10" | "LOSS" | "PENDING";

interface TodayPortfolioSummary {
  timezone: "Asia/Dhaka";
  dateKey: string;
  dayStartMs: number;
  dayEndMs: number;
  totalCoins: number;
  roi10Count: number;
  lossCount: number;
  pendingCount: number;
  winRatePct: number;
  invariantOk: boolean;
  error?: string;
}

const ROUND_TRIP_FEE_PCT = 0.10; // 0.05% entry + 0.05% exit taker fee

const CONFIG = {
  scoring: {
    minConfluenceByRegime: {
      TRENDING: 58,
      RANGING: 68,
      HIGH_VOL_SHOCK: 68,
    } as Record<Regime, number>,
    minActiveEvidenceScore: 52,
    minDataQualityIndicators: 10,
    requireDirectionalLeadPct: 10,
  },
  regimes: {
    adxTrendingThreshold: 20,
    adxStrongTrendingThreshold: 25,
    atrHighVolPctThreshold: 2.4,
    kerTrendingThreshold: 0.22,
  },
  entryTiming: {
    requireCandleCloseConfirm: true,
    requireEmaTrendAlign: true,
    requireHtfAlign: true,
    requireSupertrendAlign: true,
    blockMfiOpposing: true,
    blockRangingChop: true,
    minActiveDirectionalCount: 4,
    maxEma20StretchPct: 1.8,
    maxEma20StretchAtrMult: 1.8,
    maxEma20StretchCapPct: 3.0,
    maxLongRsi: 68,
    minShortRsi: 32,
    minAdxForTrendEntry: 24,
  },
  clusterCaps: {
    trend_structure: 26,
    momentum_osc: 20,
    volatility_exhaustion: 18,
    liquidity_smc: 22,
    macro_basis_regime: 20,
    ai_pattern_advisory: 14,
  } as Record<ClusterId, number>,
  riskPolicy: {
    minSlDistancePct: 1.05,
    maxSlDistancePct: 3.2,
    atrSlMultiplier: 1.95,
    swingBufferAtrMultiplier: 0.45,
    minLeverage: 3,
    maxLeverage: 15,
    targetRiskRoiPct: 10.0,
    tp1RoiPct: 10.0,
    tp2MultipleOfTp1: 2.0,
    tp3MultipleOfTp1: 3.0,
    minTp1Rr: 0.9,
    minPlannedRr: 1.85,
    feePctPerSide: 0.05,
  },
  hardGates: {
    zscoreExtremeAbs: 2.35,
    basisDivergenceMaxPct: 0.45,
    manipulationWickBodyRatio: 4.2,
    manipulationRangeAtrMultiple: 3.4,
    btcShockReturnPct: 2.2,
    btcCorrelationGuardEnabled: true,
  },
} as const;

const TOP_20_INDICATORS: readonly IndicatorDef[] = [
  { rank: 1, id: "ai_gemini", name: "Gemini Deep AI & Crowd Cross-Check", cluster: "ai_pattern_advisory", role: "ADVISORY", isHardSafetyGate: false, baseWeight: 1.0, minBars: 30, regimeMultipliers: { TRENDING: 1.0, RANGING: 1.0, HIGH_VOL_SHOCK: 1.1 } },
  { rank: 2, id: "ai_genetic_opt", name: "Genetic Algorithm (GA) Self-Optimizing Engine", cluster: "ai_pattern_advisory", role: "SCORED", isHardSafetyGate: false, baseWeight: 0.9, minBars: 60, regimeMultipliers: { TRENDING: 1.1, RANGING: 0.9, HIGH_VOL_SHOCK: 0.85 } },
  { rank: 3, id: "ai_spectral_fft", name: "Spectral Cycle & FFT Wavelet Analyzer", cluster: "momentum_osc", role: "SCORED", isHardSafetyGate: false, baseWeight: 0.85, minBars: 64, regimeMultipliers: { TRENDING: 0.8, RANGING: 1.25, HIGH_VOL_SHOCK: 0.7 } },
  { rank: 4, id: "ai_liq_cascade", name: "Swing Liquidity Pool & Squeeze Magnet", cluster: "liquidity_smc", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.1, minBars: 40, regimeMultipliers: { TRENDING: 1.0, RANGING: 1.1, HIGH_VOL_SHOCK: 1.2 } },
  { rank: 5, id: "ai_manipulation_guard", name: "Isolation Outlier & Wick Manipulation Guard", cluster: "volatility_exhaustion", role: "GATE", isHardSafetyGate: true, baseWeight: 1.1, minBars: 25, regimeMultipliers: { TRENDING: 1.0, RANGING: 1.0, HIGH_VOL_SHOCK: 1.3 } },
  { rank: 6, id: "ai_gex_max_pain", name: "Value-Area Magnet & OI Volatility Squeeze", cluster: "liquidity_smc", role: "SCORED", isHardSafetyGate: false, baseWeight: 0.95, minBars: 50, regimeMultipliers: { TRENDING: 0.95, RANGING: 1.2, HIGH_VOL_SHOCK: 0.9 } },
  { rank: 7, id: "ai_finbert_guard", name: "Macro News, Fear & Funding Guard", cluster: "macro_basis_regime", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.05, minBars: 20, regimeMultipliers: { TRENDING: 1.0, RANGING: 1.0, HIGH_VOL_SHOCK: 1.25 } },
  { rank: 8, id: "ai_hmm", name: "Hidden Markov Model (HMM) Regime", cluster: "macro_basis_regime", role: "REGIME", isHardSafetyGate: false, baseWeight: 1.15, minBars: 40, regimeMultipliers: { TRENDING: 1.2, RANGING: 1.0, HIGH_VOL_SHOCK: 1.2 } },
  { rank: 9, id: "check_spot_perp_basis", name: "Spot vs. Perp Basis Premium", cluster: "macro_basis_regime", role: "GATE", isHardSafetyGate: true, baseWeight: 1.05, minBars: 10, regimeMultipliers: { TRENDING: 1.0, RANGING: 1.0, HIGH_VOL_SHOCK: 1.2 } },
  { rank: 10, id: "check_btc_guard", name: "BTC Correlation & Dominance Guard", cluster: "macro_basis_regime", role: "GATE", isHardSafetyGate: true, baseWeight: 1.2, minBars: 20, regimeMultipliers: { TRENDING: 1.1, RANGING: 1.0, HIGH_VOL_SHOCK: 1.3 } },
  { rank: 11, id: "check_fvg_breaker", name: "Fair Value Gap & Breaker Block", cluster: "liquidity_smc", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.25, minBars: 30, regimeMultipliers: { TRENDING: 1.15, RANGING: 1.0, HIGH_VOL_SHOCK: 0.9 } },
  { rank: 12, id: "check_fib_golden_pocket", name: "Fibonacci Golden Pocket (0.618–0.65)", cluster: "liquidity_smc", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.0, minBars: 40, regimeMultipliers: { TRENDING: 1.1, RANGING: 1.15, HIGH_VOL_SHOCK: 0.85 } },
  { rank: 13, id: "check_wyckoff", name: "Wyckoff Spring & UTAD", cluster: "liquidity_smc", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.15, minBars: 40, regimeMultipliers: { TRENDING: 0.95, RANGING: 1.3, HIGH_VOL_SHOCK: 1.0 } },
  { rank: 14, id: "zscore_20", name: "Mean-Reversion Z-Score (20) Anti-Chase", cluster: "volatility_exhaustion", role: "GATE", isHardSafetyGate: true, baseWeight: 1.1, minBars: 25, regimeMultipliers: { TRENDING: 0.9, RANGING: 1.3, HIGH_VOL_SHOCK: 1.15 } },
  { rank: 15, id: "ttm_squeeze", name: "TTM Squeeze (BB 20,2 vs KC)", cluster: "volatility_exhaustion", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.2, minBars: 30, regimeMultipliers: { TRENDING: 1.2, RANGING: 1.0, HIGH_VOL_SHOCK: 0.85 } },
  { rank: 16, id: "mfi_14", name: "Money Flow Index (MFI 14)", cluster: "momentum_osc", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.05, minBars: 20, regimeMultipliers: { TRENDING: 1.0, RANGING: 1.2, HIGH_VOL_SHOCK: 0.9 } },
  { rank: 17, id: "supertrend", name: "Supertrend (10, 3)", cluster: "trend_structure", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.35, minBars: 30, regimeMultipliers: { TRENDING: 1.3, RANGING: 0.7, HIGH_VOL_SHOCK: 0.9 } },
  { rank: 18, id: "adx_filter", name: "ADX (14) Trend Strength (+DI / -DI)", cluster: "trend_structure", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.25, minBars: 30, regimeMultipliers: { TRENDING: 1.25, RANGING: 0.75, HIGH_VOL_SHOCK: 1.0 } },
  { rank: 19, id: "smc_structure", name: "SMC Market Structure (BOS / CHoCH)", cluster: "trend_structure", role: "SCORED", isHardSafetyGate: false, baseWeight: 1.35, minBars: 35, regimeMultipliers: { TRENDING: 1.25, RANGING: 1.05, HIGH_VOL_SHOCK: 0.95 } },
  { rank: 20, id: "ai_gaf_matrix", name: "Gramian Angular Field (GAF) Pattern Matrix", cluster: "ai_pattern_advisory", role: "SCORED", isHardSafetyGate: false, baseWeight: 0.9, minBars: 40, regimeMultipliers: { TRENDING: 1.0, RANGING: 1.05, HIGH_VOL_SHOCK: 0.85 } },
];

const MAX_SINGLE_BAR_SPIKE_RATIO = 1.35; // Reject single-bar anomalous wicks >35% (e.g. ANTHROPIC 140->1321)
const MAX_LIVE_TICK_DEVIATION_RATIO = 0.35; // Reject bars/ticks >35% from reference close

const EXCLUDED_STABLE_BASES = new Set([
  "USDT", "USDC", "BUSD", "FDUSD", "TUSD", "USDP", "USDD", "USDE", "USD1", "PYUSD", "AEUR", "DAI", "FRAX", "EUR", "GBP",
  "XAU", "XAG", "PAXG", "XAUT", "GOLD", "SILVER", "CL", "WTI", "BRENT", "BZ", "USOIL", "UKOIL", "OIL",
  "SPX", "NDX", "DXY", "BTCDOM", "KORU", "SKHYNIX", "SKHY",
  "TSLA", "NVDA", "AAPL", "AMZN", "MSFT", "GOOG", "GOOGL", "META", "COIN", "MSTR",
  "ANTHROPIC", "OPENAI", "SPACEX", "SPCX", "SAMSUNG", "MRNA",
  "SOXS", "QQQ", "SPY", "TQQQ", "SQQQ", "SNDK", "AVGO", "MRVL", "ORCL",
  "CRWV", "ASTS", "SNXX", "MU", "AMD", "EWY", "NBIS", "AXTI", "ZHIPU", "ZHONGJI", "MINIMAX", "UNITREE",
]);
const SYMBOL_RE = /^[A-Z0-9]{2,20}USDT$/;
const IDEMPOTENCY_BUCKET_MS = 60 * 60 * 1000;

// ============================================================================
// 2. HELPERS: ENV, AUTH, MATH, HTML ESCAPE, FORMATTING
// ============================================================================

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function clampEnvInt(key: string, fallback: number, min: number, max: number): number {
  const raw = Deno.env.get(key);
  const n = raw ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function parseQueryInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === "") return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidFuturesUsdtPair(symbol: string): boolean {
  const s = String(symbol || "").toUpperCase();
  if (!SYMBOL_RE.test(s)) return false;
  const base = s.slice(0, -4);
  if (EXCLUDED_STABLE_BASES.has(base)) return false;
  if (/(UP|DOWN|BULL|BEAR)$/.test(base) && base.length > 4) return false;
  return true;
}

function roundPrice(price: number, tickSize?: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (tickSize && Number.isFinite(tickSize) && tickSize > 0 && tickSize < price) {
    const snapped = Math.round(price / tickSize) * tickSize;
    const dec = tickSize >= 1 ? 0 : Math.min(10, Math.max(0, Math.ceil(-Math.log10(tickSize) - 1e-9)));
    return Number(snapped.toFixed(dec));
  }
  if (price >= 1000) return Number(price.toFixed(2));
  if (price >= 10) return Number(price.toFixed(3));
  if (price >= 1) return Number(price.toFixed(4));
  if (price >= 0.05) return Number(price.toFixed(5));
  return Number(price.toFixed(6));
}

function formatPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return "0";
  if (price >= 1000) return price.toFixed(2);
  if (price >= 10) return price.toFixed(3);
  if (price >= 1) return price.toFixed(4);
  if (price >= 0.05) return price.toFixed(5);
  return price.toFixed(6);
}

const BST_OFFSET_MS = 6 * 3600_000;
const DAY_MS = 24 * 3600_000;

function getBstDayBounds(nowMs: number = Date.now()): {
  timezone: "Asia/Dhaka";
  dateKey: string;
  dayStartMs: number;
  dayEndMs: number;
} {
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const bst = new Date(safeMs + BST_OFFSET_MS);
  const year = bst.getUTCFullYear();
  const month = bst.getUTCMonth();
  const day = bst.getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateKey = `${year}-${pad(month + 1)}-${pad(day)}`;
  const dayStartMs = Date.UTC(year, month, day) - BST_OFFSET_MS;
  const dayEndMs = dayStartMs + DAY_MS;
  return { timezone: "Asia/Dhaka", dateKey, dayStartMs, dayEndMs };
}

function formatBangladeshTime(ms: number): string {
  const bst = new Date(ms + BST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hrs = bst.getUTCHours();
  const h12 = hrs % 12 || 12;
  const ampm = hrs >= 12 ? "PM" : "AM";
  return `${bst.getUTCFullYear()}-${pad(bst.getUTCMonth() + 1)}-${pad(bst.getUTCDate())} ${h12}:${pad(bst.getUTCMinutes())} ${ampm} BST`;
}

function buildCanonicalSignalId(symbol: string, direction: Direction, nowMs: number): string {
  const cleanSym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const bucket = Math.floor(nowMs / IDEMPOTENCY_BUCKET_MS);
  return `sig_${cleanSym}_${direction}_${bucket}`;
}

function formatDisplaySignalId(rawId: string): string {
  const digits = rawId.match(/(\d{3,8})$/);
  if (digits) return `#SIG-${digits[1]}`;
  let hash = 0;
  for (let i = 0; i < rawId.length; i++) hash = (hash * 31 + rawId.charCodeAt(i)) % 900000;
  return `#SIG-${100000 + Math.abs(hash)}`;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 7000): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "ACSB-Supabase-Edge/10.0" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// 3. MULTI-EXCHANGE MARKET DATA & TICK-SIZE FETCHER (ZERO DUPLICATE CLIENTS)
// ============================================================================

async function fetchTickSizes(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const [binRes, bybRes] = await Promise.allSettled([
    fetchJsonWithTimeout("https://fapi.binance.com/fapi/v1/exchangeInfo", 6500),
    fetchJsonWithTimeout("https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000", 6500),
  ]);

  if (binRes.status === "fulfilled") {
    const symbols = (binRes.value as { symbols?: Array<Record<string, unknown>> })?.symbols;
    if (Array.isArray(symbols)) {
      for (const s of symbols) {
        if (s?.status !== "TRADING" || s?.quoteAsset !== "USDT" || s?.contractType !== "PERPETUAL") continue;
        const sym = String(s.symbol || "").toUpperCase();
        const filters = Array.isArray(s.filters) ? (s.filters as Array<Record<string, unknown>>) : [];
        const pf = filters.find((f) => f?.filterType === "PRICE_FILTER");
        const tick = Number(pf?.tickSize);
        if (sym && Number.isFinite(tick) && tick > 0) map.set(sym, tick);
      }
    }
  }

  if (bybRes.status === "fulfilled") {
    const list = (bybRes.value as { result?: { list?: Array<Record<string, unknown>> } })?.result?.list;
    if (Array.isArray(list)) {
      for (const inst of list) {
        const sym = String(inst?.symbol || "").toUpperCase();
        const pf = inst?.priceFilter as Record<string, unknown> | undefined;
        const tick = Number(pf?.tickSize);
        if (sym.endsWith("USDT") && !map.has(sym) && Number.isFinite(tick) && tick > 0) {
          map.set(sym, tick);
        }
      }
    }
  }
  return map;
}

async function fetchTopLiquidUsdtPairs(limit: number, minVolUsd: number): Promise<PairTicker[]> {
  // 1. Primary (Cloud/Edge geo-safe): OKX V5 USDT-SWAP
  try {
    const okx = (await fetchJsonWithTimeout("https://www.okx.com/api/v5/market/tickers?instType=SWAP", 6500)) as {
      data?: Array<Record<string, unknown>>;
    };
    if (Array.isArray(okx?.data) && okx.data.length > 0) {
      const pairs = okx.data
        .map((t): PairTicker | null => {
          const instId = String(t?.instId || "").toUpperCase();
          if (!instId.endsWith("-USDT-SWAP")) return null;
          const symbol = `${instId.replace(/-USDT-SWAP$/, "").replace(/[^A-Z0-9]/g, "")}USDT`;
          if (!isValidFuturesUsdtPair(symbol)) return null;
          const lastPrice = Number(t.last);
          const open24h = Number(t.open24h || t.sodUtc0);
          const quoteVolume = Number(t.volCcy24h) * (Number.isFinite(lastPrice) ? lastPrice : 0);
          if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(quoteVolume)) return null;
          const priceChangePct = open24h > 0 ? ((lastPrice - open24h) / open24h) * 100 : 0;
          return { symbol, lastPrice, quoteVolume, priceChangePct: Number(priceChangePct.toFixed(2)), source: "OKX SWAP" };
        })
        .filter((p): p is PairTicker => p !== null && p.quoteVolume >= minVolUsd)
        .sort((a, b) => b.quoteVolume - a.quoteVolume || a.symbol.localeCompare(b.symbol))
        .slice(0, limit);
      if (pairs.length >= 10) return pairs;
    }
  } catch { /* fallback */ }

  // 2. Secondary: Gate.io USDT Perpetual Futures
  try {
    const gate = (await fetchJsonWithTimeout("https://api.gateio.ws/api/v4/futures/usdt/tickers", 6500)) as Array<Record<string, unknown>>;
    if (Array.isArray(gate) && gate.length > 0) {
      const pairs = gate
        .map((t): PairTicker | null => {
          const contract = String(t?.contract || "").toUpperCase();
          if (!contract.endsWith("_USDT")) return null;
          const symbol = contract.replace("_USDT", "USDT").replace(/[^A-Z0-9]/g, "");
          if (!isValidFuturesUsdtPair(symbol)) return null;
          const lastPrice = Number(t.last || t.mark_price);
          const quoteVolume = Number(t.volume_24h_settle || t.volume_24h_quote);
          if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(quoteVolume)) return null;
          return { symbol, lastPrice, quoteVolume, priceChangePct: Number(t.change_percentage) || 0, source: "Gate.io Futures" };
        })
        .filter((p): p is PairTicker => p !== null && p.quoteVolume >= minVolUsd)
        .sort((a, b) => b.quoteVolume - a.quoteVolume || a.symbol.localeCompare(b.symbol))
        .slice(0, limit);
      if (pairs.length >= 10) return pairs;
    }
  } catch { /* fallback */ }

  // 3. Tertiary: Bybit V5 Linear
  try {
    const bybit = (await fetchJsonWithTimeout("https://api.bybit.com/v5/market/tickers?category=linear", 6500)) as {
      result?: { list?: Array<Record<string, unknown>> };
    };
    const list = bybit?.result?.list;
    if (Array.isArray(list) && list.length > 0) {
      const pairs = list
        .filter((t) => isValidFuturesUsdtPair(String(t.symbol || "")) && Number(t.turnover24h) >= minVolUsd)
        .map((t): PairTicker => ({
          symbol: String(t.symbol).toUpperCase(),
          lastPrice: Number(t.lastPrice),
          quoteVolume: Number(t.turnover24h),
          priceChangePct: (Number(t.price24hPcnt) || 0) * 100,
          source: "Bybit V5",
        }))
        .sort((a, b) => b.quoteVolume - a.quoteVolume || a.symbol.localeCompare(b.symbol))
        .slice(0, limit);
      if (pairs.length >= 10) return pairs;
    }
  } catch { /* fallback */ }

  // 4. Final Fallback: Binance Futures
  const bin = (await fetchJsonWithTimeout("https://fapi.binance.com/fapi/v1/ticker/24hr", 6500)) as Array<Record<string, unknown>>;
  if (!Array.isArray(bin)) return [];
  return bin
    .filter((t) => isValidFuturesUsdtPair(String(t.symbol || "")) && Number(t.quoteVolume) >= minVolUsd)
    .map((t): PairTicker => ({
      symbol: String(t.symbol).toUpperCase(),
      lastPrice: Number(t.lastPrice),
      quoteVolume: Number(t.quoteVolume),
      priceChangePct: Number(t.priceChangePercent) || 0,
      source: "Binance Futures",
    }))
    .sort((a, b) => b.quoteVolume - a.quoteVolume || a.symbol.localeCompare(b.symbol))
    .slice(0, limit);
}

async function fetchCandles(symbol: string, interval: Timeframe, limit = 150): Promise<Candle[]> {
  const safeSym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const safeLimit = clamp(limit, 30, 300);

  // 1. Primary: OKX V5 Candles
  try {
    const base = safeSym.slice(0, -4);
    const okxBar = interval === "1h" ? "1H" : "15m";
    const okx = (await fetchJsonWithTimeout(
      `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(`${base}-USDT-SWAP`)}&bar=${okxBar}&limit=${safeLimit}`,
      6000
    )) as { data?: string[][] };
    if (Array.isArray(okx?.data) && okx.data.length >= 30) {
      return okx.data
        .map((r) => ({ time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }))
        .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
        .sort((a, b) => a.time - b.time);
    }
  } catch { /* fallback */ }

  // 2. Secondary: Bybit V5 Klines
  try {
    const bybitTf = interval === "1h" ? "60" : "15";
    const byb = (await fetchJsonWithTimeout(
      `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(safeSym)}&interval=${bybitTf}&limit=${safeLimit}`,
      6000
    )) as { result?: { list?: string[][] } };
    const list = byb?.result?.list;
    if (Array.isArray(list) && list.length >= 30) {
      return list
        .map((r) => ({ time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }))
        .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
        .sort((a, b) => a.time - b.time);
    }
  } catch { /* fallback */ }

  // 3. Tertiary: Binance Futures Klines
  const raw = (await fetchJsonWithTimeout(
    `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(safeSym)}&interval=${interval}&limit=${safeLimit}`,
    6000
  )) as Array<Array<string | number>>;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => ({ time: +r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }))
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time - b.time);
}

// ============================================================================
// 4. TECHNICAL INDICATORS & UNIFIED 20-INDICATOR CONFLUENCE ENGINE
// ============================================================================

function mean(arr: number[]): number {
  if (!arr.length) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum / arr.length;
}

function stdDev(arr: number[], avg: number): number {
  if (arr.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += (arr[i] - avg) ** 2;
  return Math.sqrt(sum / arr.length);
}

function emaSeries(values: number[], period: number): number[] {
  const n = values.length;
  if (!n) return [];
  const p = Math.max(1, Math.min(period, n));
  const k = 2 / (p + 1);
  const out = new Array<number>(n);
  let seedSum = 0;
  for (let i = 0; i < p; i++) {
    seedSum += values[i];
    out[i] = seedSum / (i + 1);
  }
  let ema = seedSum / p;
  out[p - 1] = ema;
  for (let i = p; i < n; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function atrSeries(candles: Candle[], period = 14): number[] {
  const n = candles.length;
  if (n < 2) return candles.map((c) => Math.max(0, c.high - c.low));
  const tr = new Array<number>(n);
  tr[0] = Math.max(0, candles[0].high - candles[0].low);
  for (let i = 1; i < n; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  const out = new Array<number>(n);
  const seedLen = Math.min(period, n);
  let sum = 0;
  for (let i = 0; i < seedLen; i++) {
    sum += tr[i];
    out[i] = sum / (i + 1);
  }
  if (n > period) {
    let wSum = 0;
    for (let i = 1; i <= period; i++) wSum += tr[i];
    let atr = wSum / period;
    out[period] = atr;
    for (let i = period + 1; i < n; i++) {
      atr = (atr * (period - 1) + tr[i]) / period;
      out[i] = atr;
    }
  }
  return out;
}

function adxAndDi(candles: Candle[], period = 14): { adx: number; plusDi: number; minusDi: number; ok: boolean } {
  const n = candles.length;
  if (n < period * 2 + 1) return { adx: 0, plusDi: 0, minusDi: 0, ok: false };
  let trSmooth = 0, plusSmooth = 0, minusSmooth = 0;
  const dxList: Array<{ dx: number; plusDi: number; minusDi: number }> = [];
  for (let i = 1; i < n; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const down = candles[i - 1].low - candles[i].low;
    const plusDm = up > down && up > 0 ? up : 0;
    const minusDm = down > up && down > 0 ? down : 0;
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
    if (i <= period) {
      trSmooth += tr; plusSmooth += plusDm; minusSmooth += minusDm;
      if (i < period) continue;
    } else {
      trSmooth = trSmooth - trSmooth / period + tr;
      plusSmooth = plusSmooth - plusSmooth / period + plusDm;
      minusSmooth = minusSmooth - minusSmooth / period + minusDm;
    }
    const plusDi = trSmooth > 0 ? (plusSmooth / trSmooth) * 100 : 0;
    const minusDi = trSmooth > 0 ? (minusSmooth / trSmooth) * 100 : 0;
    const denom = plusDi + minusDi;
    dxList.push({ dx: denom > 0 ? (Math.abs(plusDi - minusDi) / denom) * 100 : 0, plusDi, minusDi });
  }
  if (dxList.length < period) return { adx: 0, plusDi: 0, minusDi: 0, ok: false };
  let adxSum = 0;
  for (let i = 0; i < period; i++) adxSum += dxList[i].dx;
  let adx = adxSum / period;
  for (let i = period; i < dxList.length; i++) adx = (adx * (period - 1) + dxList[i].dx) / period;
  const last = dxList[dxList.length - 1];
  return { adx, plusDi: last.plusDi, minusDi: last.minusDi, ok: true };
}

function calcSupertrend(candles: Candle[], period = 10, mult = 3): { dir: Vote; flip: boolean; ok: boolean } {
  const n = candles.length;
  if (n < period + 5) return { dir: "NEUTRAL", flip: false, ok: false };
  const atrs = atrSeries(candles, period);
  let upper = 0, lower = 0, dir = 1, prevDir = 1;
  for (let i = period; i < n; i++) {
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const bu = hl2 + mult * atrs[i];
    const bl = hl2 - mult * atrs[i];
    if (i === period) {
      upper = bu;
      lower = bl;
      dir = candles[i].close >= hl2 ? 1 : -1;
      prevDir = dir;
      continue;
    }
    const pc = candles[i - 1].close;
    upper = bu < upper || pc > upper ? bu : upper;
    lower = bl > lower || pc < lower ? bl : lower;
    prevDir = dir;
    if (dir === 1 && candles[i].close < lower) dir = -1;
    else if (dir === -1 && candles[i].close > upper) dir = 1;
  }
  return { dir: dir === 1 ? "LONG" : "SHORT", flip: dir !== prevDir, ok: true };
}

function calcMfi(candles: Candle[], period = 14): { mfi: number; prevMfi: number; ok: boolean } {
  const n = candles.length;
  if (n < period + 2) return { mfi: 50, prevMfi: 50, ok: false };
  const computeAt = (endExclusive: number): number => {
    let pos = 0, neg = 0;
    for (let i = endExclusive - period; i < endExclusive; i++) {
      const tp = (candles[i].high + candles[i].low + candles[i].close) / 3;
      const prevTp = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
      const mf = tp * Math.max(0, candles[i].volume);
      if (tp > prevTp) pos += mf;
      else if (tp < prevTp) neg += mf;
    }
    if (neg === 0) return pos > 0 ? 100 : 50;
    return 100 - 100 / (1 + pos / neg);
  };
  return { mfi: computeAt(n), prevMfi: computeAt(n - 1), ok: true };
}

function calcKer(closes: number[], period = 14): number {
  const n = closes.length;
  if (n < period + 1) return 0;
  const change = Math.abs(closes[n - 1] - closes[n - 1 - period]);
  let vol = 0;
  for (let i = n - period; i < n; i++) vol += Math.abs(closes[i] - closes[i - 1]);
  return vol > 0 ? change / vol : 0;
}

function calcRsi14(closes: number[], period = 14): number {
  const n = closes.length;
  if (n <= period + 1) return 50;
  let gainSum = 0, lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gainSum += d;
    else if (d < 0) lossSum -= d;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function calcZScore(closes: number[], period = 20): { z: number; ok: boolean } {
  if (closes.length < period) return { z: 0, ok: false };
  const slice = closes.slice(-period);
  const avg = mean(slice);
  const sd = stdDev(slice, avg);
  return { z: sd > 0 ? (closes[closes.length - 1] - avg) / sd : 0, ok: true };
}

function findRecentSwings(candles: Candle[], lookback = 40) {
  const slice = candles.slice(-Math.min(candles.length, lookback));
  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = 2; i < slice.length - 2; i++) {
    const h = slice[i].high, l = slice[i].low;
    if (h >= slice[i - 1].high && h >= slice[i - 2].high && h >= slice[i + 1].high && h >= slice[i + 2].high) highs.push(h);
    if (l <= slice[i - 1].low && l <= slice[i - 2].low && l <= slice[i + 1].low && l <= slice[i + 2].low) lows.push(l);
  }
  let hiMax = -Infinity, loMin = Infinity, hiIdx = 0, loIdx = 0;
  for (let i = 0; i < slice.length; i++) {
    if (slice[i].high > hiMax) { hiMax = slice[i].high; hiIdx = i; }
    if (slice[i].low < loMin) { loMin = slice[i].low; loIdx = i; }
  }
  return { highs, lows, hiMax, loMin, hiIdx, loIdx };
}

function detectMarketRegime(candles: Candle[]): RegimeInfo {
  if (candles.length < 30) return { regime: "RANGING", adx: 0, atrPct: 0, ker: 0, atr14: 0, priorAtr14: 0 };
  const closes = candles.map((c) => c.close);
  const lastClose = closes[closes.length - 1] || 1;
  const atrs = atrSeries(candles, 14);
  const atr14 = atrs[atrs.length - 1] || 0;
  const priorAtr14 = atrs.length >= 2 ? atrs[atrs.length - 2] : atr14;
  const atrPct = lastClose > 0 ? (atr14 / lastClose) * 100 : 0;
  const { adx } = adxAndDi(candles, 14);
  const ker = calcKer(closes, 14);
  if (atrPct >= CONFIG.regimes.atrHighVolPctThreshold) {
    return { regime: "HIGH_VOL_SHOCK", adx, atrPct, ker, atr14, priorAtr14 };
  }
  if ((adx >= CONFIG.regimes.adxTrendingThreshold && ker >= CONFIG.regimes.kerTrendingThreshold) || adx >= CONFIG.regimes.adxStrongTrendingThreshold) {
    return { regime: "TRENDING", adx, atrPct, ker, atr14, priorAtr14 };
  }
  return { regime: "RANGING", adx, atrPct, ker, atr14, priorAtr14 };
}

function mkRes(
  def: IndicatorDef,
  vote: Vote,
  strength: number,
  dataQualityOk: boolean,
  reason: string,
  effWeight: number,
  hardGateBlocked = false,
  blockDirection: Direction | null = null
): IndicatorResult {
  return {
    id: def.id,
    rank: def.rank,
    cluster: def.cluster,
    role: def.role,
    isHardSafetyGate: def.isHardSafetyGate,
    vote,
    strength: clamp(Number.isFinite(strength) ? strength : 0, 0, 1),
    effectiveWeight: effWeight,
    dataQualityOk,
    hardGateBlocked,
    blockDirection,
    reason,
  };
}

function evaluateUnified20Confluence(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  htfCandles: Candle[],
  btcCandles: Candle[]
): ConfluenceEval {
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume || 0);
  const last = candles[n - 1];
  const prev = candles[n - 2];
  const lastClose = last?.close ?? 0;

  const regimeInfo = detectMarketRegime(candles);
  const { regime, atr14, priorAtr14 } = regimeInfo;
  const ema20 = emaSeries(closes, 20);
  const ema50 = emaSeries(closes, 50);
  const adxInfo = adxAndDi(candles, 14);
  const stInfo = calcSupertrend(candles, 10, 3);
  const mfiInfo = calcMfi(candles, 14);
  const zInfo = calcZScore(closes, 20);
  const swings = findRecentSwings(candles, 40);
  const avgVol20 = n >= 20 ? mean(volumes.slice(-21, -1)) : mean(volumes);
  const volRatio = avgVol20 > 0 && last ? last.volume / avgVol20 : 1;

  const indicators: IndicatorResult[] = [];
  for (const def of TOP_20_INDICATORS) {
    const effWeight = def.baseWeight * def.regimeMultipliers[regime];
    if (n < def.minBars && def.id !== "check_spot_perp_basis" && def.id !== "check_btc_guard") {
      indicators.push(mkRes(def, "NEUTRAL", 0, false, `Insufficient bars (${n}/${def.minBars})`, effWeight));
      continue;
    }

    switch (def.id) {
      case "ai_gemini":
        indicators.push(mkRes(def, "NEUTRAL", 0, false, "External Gemini feed absent (neutral advisory)", effWeight));
        break;
      case "ai_genetic_opt": {
        const r10 = n >= 11 ? (lastClose - closes[n - 11]) / closes[n - 11] : 0;
        const r30 = n >= 31 ? (lastClose - closes[n - 31]) / closes[n - 31] : 0;
        if (r10 * r30 > 0 && Math.abs(r10) > 0.002) {
          indicators.push(mkRes(def, r10 > 0 ? "LONG" : "SHORT", clamp(Math.abs(r30) / 0.04, 0.35, 0.9), true, "Multi-horizon drift aligned", effWeight));
        } else {
          indicators.push(mkRes(def, "NEUTRAL", 0, true, "Drift unaligned", effWeight));
        }
        break;
      }
      case "ai_spectral_fft": {
        const s8 = mean(closes.slice(-8)), s24 = mean(closes.slice(-24)), s48 = mean(closes.slice(-48));
        const fp = s24 > 0 ? (s8 - s24) / s24 : 0;
        const sp = s48 > 0 ? (s24 - s48) / s48 : 0;
        if (fp > 0.002 && sp >= -0.005) indicators.push(mkRes(def, "LONG", clamp(fp / 0.015, 0.3, 0.9), true, "Cycle upswing", effWeight));
        else if (fp < -0.002 && sp <= 0.005) indicators.push(mkRes(def, "SHORT", clamp(Math.abs(fp) / 0.015, 0.3, 0.9), true, "Cycle downswing", effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, "Cycle flat", effWeight));
        break;
      }
      case "ai_liq_cascade": {
        const priorSlice = candles.slice(-Math.min(25, n), -1);
        const pLow = priorSlice.length ? priorSlice.reduce((m, c) => Math.min(m, c.low), Infinity) : swings.loMin;
        const pHigh = priorSlice.length ? priorSlice.reduce((m, c) => Math.max(m, c.high), -Infinity) : swings.hiMax;
        const bullSweep = last.low < pLow && last.close > pLow && last.close > last.open && volRatio >= 1.1 && lastClose >= ema20[n - 1] * 0.996;
        const bearSweep = last.high > pHigh && last.close < pHigh && last.close < last.open && volRatio >= 1.1 && lastClose <= ema20[n - 1] * 1.004;
        const dHigh = swings.hiMax > 0 ? (swings.hiMax - lastClose) / lastClose : 1;
        const dLow = swings.loMin > 0 ? (lastClose - swings.loMin) / lastClose : 1;
        if (bullSweep) indicators.push(mkRes(def, "LONG", clamp(0.6 + (volRatio - 1) * 0.25, 0.6, 0.95), true, "Sell-side sweep & reclaim", effWeight));
        else if (bearSweep) indicators.push(mkRes(def, "SHORT", clamp(0.6 + (volRatio - 1) * 0.25, 0.6, 0.95), true, "Buy-side sweep & reject", effWeight));
        else if (dHigh > Math.max(0.015, dLow * 1.6) && last.close > ema20[n - 1] && ema20[n - 1] > ema50[n - 1]) indicators.push(mkRes(def, "LONG", 0.5, true, "Open upside runway", effWeight));
        else if (dLow > Math.max(0.015, dHigh * 1.6) && last.close < ema20[n - 1] && ema20[n - 1] < ema50[n - 1]) indicators.push(mkRes(def, "SHORT", 0.5, true, "Open downside runway", effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, "Balanced liquidity", effWeight));
        break;
      }
      case "ai_manipulation_guard": {
        const range = Math.max(1e-12, last.high - last.low);
        const body = Math.max(1e-12, Math.abs(last.close - last.open));
        const uw = last.high - Math.max(last.open, last.close);
        const lw = Math.min(last.open, last.close) - last.low;
        const ratio = Math.max(uw, lw) / body;
        const baseAtr = priorAtr14 > 0 ? priorAtr14 : atr14;
        const raRatio = baseAtr > 0 ? range / baseAtr : 0;
        if (ratio >= CONFIG.hardGates.manipulationWickBodyRatio && raRatio >= CONFIG.hardGates.manipulationRangeAtrMultiple) {
          const blk: Direction = uw > lw ? "LONG" : "SHORT";
          indicators.push(mkRes(def, blk === "LONG" ? "SHORT" : "LONG", 0.7, true, `Wick outlier (${ratio.toFixed(1)}x/${raRatio.toFixed(1)}x ATR)`, effWeight, true, blk));
        } else {
          indicators.push(mkRes(def, "NEUTRAL", 0, true, "Clean candle structure", effWeight));
        }
        break;
      }
      case "ai_gex_max_pain": {
        const sl = candles.slice(-Math.min(40, n));
        let pv = 0, vs = 0;
        for (const c of sl) { const v = Math.max(0, c.volume); pv += ((c.high + c.low + c.close) / 3) * v; vs += v; }
        const poc = vs > 0 ? pv / vs : lastClose;
        const dp = poc > 0 ? ((lastClose - poc) / poc) * 100 : 0;
        if (dp >= 0.1 && dp <= 2.2 && last.close > last.open && ema20[n - 1] >= ema50[n - 1]) indicators.push(mkRes(def, "LONG", clamp(0.45 + dp / 4, 0.45, 0.85), true, "Accepted above value POC", effWeight));
        else if (dp <= -0.1 && dp >= -2.2 && last.close < last.open && ema20[n - 1] <= ema50[n - 1]) indicators.push(mkRes(def, "SHORT", clamp(0.45 + Math.abs(dp) / 4, 0.45, 0.85), true, "Accepted below value POC", effWeight));
        else if (dp < -0.5 && last.close > last.open && last.close >= ema20[n - 1]) indicators.push(mkRes(def, "LONG", clamp(Math.abs(dp) / 3, 0.35, 0.8), true, "Discount reclaim to POC", effWeight));
        else if (dp > 0.5 && last.close < last.open && last.close <= ema20[n - 1]) indicators.push(mkRes(def, "SHORT", clamp(Math.abs(dp) / 3, 0.35, 0.8), true, "Premium reject to POC", effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, "At/extended from value area", effWeight));
        break;
      }
      case "ai_finbert_guard":
        indicators.push(mkRes(def, "NEUTRAL", 0, false, "Funding/news feed unavailable (neutral)", effWeight));
        break;
      case "ai_hmm":
        if (regime === "TRENDING") indicators.push(mkRes(def, ema20[n - 1] > ema50[n - 1] ? "LONG" : "SHORT", 0.75, true, "HMM TRENDING", effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, `HMM ${regime}`, effWeight));
        break;
      case "check_spot_perp_basis":
        indicators.push(mkRes(def, "NEUTRAL", 0, false, "Spot-perp basis feed absent (pass-through neutral)", effWeight));
        break;
      case "check_btc_guard": {
        if (symbol === "BTCUSDT") {
          indicators.push(mkRes(def, "NEUTRAL", 0, true, "Base asset is BTCUSDT", effWeight));
          break;
        }
        if (btcCandles.length < 10) {
          indicators.push(mkRes(def, "NEUTRAL", 0, false, "BTC candles unavailable", effWeight));
          break;
        }
        const bl = btcCandles[btcCandles.length - 1].close;
        const br = btcCandles[Math.max(0, btcCandles.length - 5)].close;
        const mv = br > 0 ? ((bl - br) / br) * 100 : 0;
        const blkL = mv <= -CONFIG.hardGates.btcShockReturnPct;
        const blkS = mv >= CONFIG.hardGates.btcShockReturnPct;
        const v: Vote = mv > 0.35 ? "LONG" : mv < -0.35 ? "SHORT" : "NEUTRAL";
        indicators.push(mkRes(def, v, clamp(Math.abs(mv) / 2, 0, 0.9), true, `BTC 4-bar ${mv.toFixed(2)}%`, effWeight, blkL || blkS, blkL ? "LONG" : blkS ? "SHORT" : null));
        break;
      }
      case "check_fvg_breaker": {
        let bullIdx = -1, bearIdx = -1;
        const start = Math.max(2, n - 20);
        for (let i = n - 1; i >= start; i--) {
          if (bullIdx === -1 && candles[i].low > candles[i - 2].high * 1.0005) {
            let filled = false;
            for (let k = i + 1; k < n; k++) {
              if (candles[k].low <= candles[i - 2].high) { filled = true; break; }
            }
            if (!filled) bullIdx = i;
          }
          if (bearIdx === -1 && candles[i].high < candles[i - 2].low * 0.9995) {
            let filled = false;
            for (let k = i + 1; k < n; k++) {
              if (candles[k].high >= candles[i - 2].low) { filled = true; break; }
            }
            if (!filled) bearIdx = i;
          }
          if (bullIdx !== -1 && bearIdx !== -1) break;
        }
        const bull = bullIdx !== -1;
        const bear = bearIdx !== -1;
        const tUp = ema20[n - 1] >= ema50[n - 1];
        const tDn = ema20[n - 1] <= ema50[n - 1];
        if (bull && !bear && tUp && lastClose >= ema20[n - 1]) indicators.push(mkRes(def, "LONG", 0.82, true, "Trend-aligned bull FVG", effWeight));
        else if (bear && !bull && tDn && lastClose <= ema20[n - 1]) indicators.push(mkRes(def, "SHORT", 0.82, true, "Trend-aligned bear FVG", effWeight));
        else if (bull && bear) {
          if (bullIdx > bearIdx && tUp && lastClose >= ema20[n - 1]) indicators.push(mkRes(def, "LONG", 0.62, true, "Newer aligned bull FVG", effWeight));
          else if (bearIdx > bullIdx && tDn && lastClose <= ema20[n - 1]) indicators.push(mkRes(def, "SHORT", 0.62, true, "Newer aligned bear FVG", effWeight));
          else indicators.push(mkRes(def, "NEUTRAL", 0, true, "Conflicting FVGs", effWeight));
        } else indicators.push(mkRes(def, "NEUTRAL", 0, true, "No aligned FVG", effWeight));
        break;
      }
      case "check_fib_golden_pocket": {
        const range = swings.hiMax - swings.loMin;
        if (range <= 0) { indicators.push(mkRes(def, "NEUTRAL", 0, true, "Zero range", effWeight)); break; }
        const impulseUp = swings.loIdx < swings.hiIdx;
        if (impulseUp) {
          const retrace = (swings.hiMax - lastClose) / range;
          if (retrace >= 0.382 && retrace <= 0.68 && last.close >= last.open && lastClose >= ema50[n - 1] * 0.996) indicators.push(mkRes(def, "LONG", retrace >= 0.5 ? 0.82 : 0.62, true, "Bullish Fib pullback", effWeight));
          else indicators.push(mkRes(def, "NEUTRAL", 0, true, "Outside bull Fib zone", effWeight));
        } else {
          const retrace = (lastClose - swings.loMin) / range;
          if (retrace >= 0.382 && retrace <= 0.68 && last.close <= last.open && lastClose <= ema50[n - 1] * 1.004) indicators.push(mkRes(def, "SHORT", retrace >= 0.5 ? 0.82 : 0.62, true, "Bearish Fib pullback", effWeight));
          else indicators.push(mkRes(def, "NEUTRAL", 0, true, "Outside bear Fib zone", effWeight));
        }
        break;
      }
      case "check_wyckoff": {
        if (!prev) { indicators.push(mkRes(def, "NEUTRAL", 0, false, "Insufficient bars", effWeight)); break; }
        const prior = candles.slice(-Math.min(25, n), -2);
        const pLow = prior.reduce((m, c) => Math.min(m, c.low), Infinity);
        const pHigh = prior.reduce((m, c) => Math.max(m, c.high), -Infinity);
        const spring = ((last.low < pLow && last.close > pLow) || (prev.low < pLow && last.close > pLow)) && last.close > last.open;
        const utad = ((last.high > pHigh && last.close < pHigh) || (prev.high > pHigh && last.close < pHigh)) && last.close < last.open;
        const strongBear = regime === "TRENDING" && regimeInfo.adx >= 25 && ema20[n - 1] < ema50[n - 1];
        const strongBull = regime === "TRENDING" && regimeInfo.adx >= 25 && ema20[n - 1] > ema50[n - 1];
        if (spring && !utad && !strongBear) indicators.push(mkRes(def, "LONG", 0.88, true, "Wyckoff Spring", effWeight));
        else if (utad && !spring && !strongBull) indicators.push(mkRes(def, "SHORT", 0.88, true, "Wyckoff UTAD", effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, "No aligned Spring/UTAD", effWeight));
        break;
      }
      case "zscore_20": {
        if (!zInfo.ok) { indicators.push(mkRes(def, "NEUTRAL", 0, false, "Insufficient bars", effWeight)); break; }
        const z = zInfo.z;
        const extL = z >= CONFIG.hardGates.zscoreExtremeAbs;
        const extS = z <= -CONFIG.hardGates.zscoreExtremeAbs;
        let v: Vote = "NEUTRAL";
        if (regime === "RANGING") {
          v = z <= -1.0 && !extS ? "LONG" : z >= 1.0 && !extL ? "SHORT" : "NEUTRAL";
        }
        const str = v === "NEUTRAL" ? 0 : clamp(Math.abs(z) / 2.2, 0.35, 0.85);
        indicators.push(mkRes(def, v, str, true, `Z=${z.toFixed(2)} [${regime}]`, effWeight, extL || extS, extL ? "LONG" : extS ? "SHORT" : null));
        break;
      }
      case "ttm_squeeze": {
        const atr20Arr = atrSeries(candles, 20);
        const isSqz = (endIdx: number) => {
          if (endIdx < 20) return false;
          const sl = closes.slice(endIdx - 19, endIdx + 1);
          const sd = stdDev(sl, mean(sl));
          const a = atr20Arr[endIdx] || atr14;
          return sd * 4.0 < a * 3.0 && a > 0;
        };
        const sqzNow = isSqz(n - 1);
        const sqzFired = !sqzNow && (isSqz(n - 2) || isSqz(n - 3) || isSqz(n - 4));
        const mom = n >= 13 ? lastClose - closes[n - 13] : 0;
        const momPrev = n >= 14 ? closes[n - 2] - closes[n - 14] : mom;
        const momRising = mom > momPrev;
        if (sqzNow) indicators.push(mkRes(def, "NEUTRAL", 0, true, "Squeeze coiled", effWeight));
        else if (sqzFired && mom > 0 && momRising) indicators.push(mkRes(def, "LONG", 0.9, true, "Squeeze fired bull", effWeight));
        else if (sqzFired && mom < 0 && !momRising) indicators.push(mkRes(def, "SHORT", 0.9, true, "Squeeze fired bear", effWeight));
        else if (mom > 0 && momRising && volRatio >= 1.05) indicators.push(mkRes(def, "LONG", 0.55, true, "Bullish expansion", effWeight));
        else if (mom < 0 && !momRising && volRatio >= 1.05) indicators.push(mkRes(def, "SHORT", 0.55, true, "Bearish expansion", effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, "No squeeze expansion", effWeight));
        break;
      }
      case "mfi_14": {
        if (!mfiInfo.ok) { indicators.push(mkRes(def, "NEUTRAL", 0, false, "Insufficient bars", effWeight)); break; }
        const m = mfiInfo.mfi;
        const mRising = m >= mfiInfo.prevMfi;
        if (m >= 53 && m <= 78 && (mRising || m >= 60)) indicators.push(mkRes(def, "LONG", clamp((m - 50) / 25, 0.35, 0.85), true, `MFI ${m.toFixed(1)}`, effWeight));
        else if (m <= 47 && m >= 22 && (!mRising || m <= 40)) indicators.push(mkRes(def, "SHORT", clamp((50 - m) / 25, 0.35, 0.85), true, `MFI ${m.toFixed(1)}`, effWeight));
        else if (m < 22 && mRising && last.close > last.open) indicators.push(mkRes(def, "LONG", 0.65, true, `MFI OS turn ${m.toFixed(1)}`, effWeight));
        else if (m > 78 && !mRising && last.close < last.open) indicators.push(mkRes(def, "SHORT", 0.65, true, `MFI OB turn ${m.toFixed(1)}`, effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, `MFI ${m.toFixed(1)}`, effWeight));
        break;
      }
      case "supertrend":
        indicators.push(stInfo.ok ? mkRes(def, stInfo.dir, stInfo.flip ? 0.95 : 0.78, true, `ST ${stInfo.dir}`, effWeight) : mkRes(def, "NEUTRAL", 0, false, "No ST", effWeight));
        break;
      case "adx_filter":
        if (!adxInfo.ok) indicators.push(mkRes(def, "NEUTRAL", 0, false, "No ADX", effWeight));
        else if (adxInfo.adx >= 18) indicators.push(mkRes(def, adxInfo.plusDi > adxInfo.minusDi ? "LONG" : adxInfo.minusDi > adxInfo.plusDi ? "SHORT" : "NEUTRAL", clamp((adxInfo.adx - 15) / 25, 0.3, 0.95), true, `ADX ${adxInfo.adx.toFixed(1)}`, effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, `Weak ADX ${adxInfo.adx.toFixed(1)}`, effWeight));
        break;
      case "smc_structure": {
        const lh = swings.highs.length ? swings.highs[swings.highs.length - 1] : swings.hiMax;
        const ll = swings.lows.length ? swings.lows[swings.lows.length - 1] : swings.loMin;
        const ph = swings.highs.length >= 2 ? swings.highs[swings.highs.length - 2] : lh;
        const pl = swings.lows.length >= 2 ? swings.lows[swings.lows.length - 2] : ll;
        const bosB = lastClose > lh && last.close > last.open && lastClose > ema20[n - 1];
        const bosS = lastClose < ll && last.close < last.open && lastClose < ema20[n - 1];
        const hhhl = lh > ph && ll >= pl * 0.998 && lastClose >= ema20[n - 1];
        const lllh = ll < pl && lh <= ph * 1.002 && lastClose <= ema20[n - 1];
        if (bosB || hhhl) indicators.push(mkRes(def, "LONG", bosB ? 0.92 : 0.65, true, bosB ? "Bullish BOS" : "HH/HL", effWeight));
        else if (bosS || lllh) indicators.push(mkRes(def, "SHORT", bosS ? 0.92 : 0.65, true, bosS ? "Bearish BOS" : "LL/LH", effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, "Ranging structure", effWeight));
        break;
      }
      case "ai_gaf_matrix": {
        const rets: number[] = [];
        for (let i = Math.max(1, n - 12); i < n; i++) rets.push(closes[i - 1] > 0 ? (closes[i] - closes[i - 1]) / closes[i - 1] : 0);
        const avgR = mean(rets);
        const pos = rets.filter((r) => r > 0).length;
        const neg = rets.filter((r) => r < 0).length;
        const notClimaxUp = pos <= 9 && avgR <= 0.008;
        const notClimaxDn = neg <= 9 && avgR >= -0.008;
        if (avgR > 0.0005 && pos >= 6 && notClimaxUp && lastClose >= ema20[n - 1]) indicators.push(mkRes(def, "LONG", clamp(pos / 11, 0.4, 0.82), true, `GAF ${pos}/12 up`, effWeight));
        else if (avgR < -0.0005 && neg >= 6 && notClimaxDn && lastClose <= ema20[n - 1]) indicators.push(mkRes(def, "SHORT", clamp(neg / 11, 0.4, 0.82), true, `GAF ${neg}/12 down`, effWeight));
        else indicators.push(mkRes(def, "NEUTRAL", 0, true, pos > 9 || neg > 9 ? "Climax streak" : "Mixed matrix", effWeight));
        break;
      }
    }
  }

  let htfBias: Vote = "NEUTRAL";
  if (htfCandles.length >= 30) {
    const hc = htfCandles.map((c) => c.close);
    const he20 = emaSeries(hc, 20);
    const he50 = emaSeries(hc, 50);
    const hLast = hc[hc.length - 1];
    if (hLast > he20[hc.length - 1] && he20[hc.length - 1] >= he50[hc.length - 1] * 0.998) htfBias = "LONG";
    else if (hLast < he20[hc.length - 1] && he20[hc.length - 1] <= he50[hc.length - 1] * 1.002) htfBias = "SHORT";
  }

  const EVENT_INDICATOR_IDS = new Set([
    "check_wyckoff",
    "check_fib_golden_pocket",
    "check_fvg_breaker",
    "ai_liq_cascade",
    "ai_gex_max_pain",
  ]);
  const cLong: Partial<Record<ClusterId, number>> = {};
  const cShort: Partial<Record<ClusterId, number>> = {};
  const cMax: Partial<Record<ClusterId, number>> = {};
  for (const ind of indicators) {
    if (!ind.dataQualityOk || ind.effectiveWeight <= 0) continue;
    if (ind.role === "GATE" && ind.vote === "NEUTRAL") continue;
    if (EVENT_INDICATOR_IDS.has(ind.id) && ind.vote === "NEUTRAL") continue;
    cMax[ind.cluster] = (cMax[ind.cluster] || 0) + ind.effectiveWeight;
    if (ind.vote === "LONG") cLong[ind.cluster] = (cLong[ind.cluster] || 0) + ind.effectiveWeight * ind.strength;
    if (ind.vote === "SHORT") cShort[ind.cluster] = (cShort[ind.cluster] || 0) + ind.effectiveWeight * ind.strength;
  }

  let longSum = 0, shortSum = 0, totalCap = 0;
  for (const [cl, cap] of Object.entries(CONFIG.clusterCaps) as Array<[ClusterId, number]>) {
    const avail = cMax[cl] || 0;
    if (avail <= 0) continue;
    longSum += clamp((cLong[cl] || 0) / avail, 0, 1) * cap;
    shortSum += clamp((cShort[cl] || 0) / avail, 0, 1) * cap;
    totalCap += cap;
  }

  let longScore = totalCap > 0 ? (longSum / totalCap) * 100 : 0;
  let shortScore = totalCap > 0 ? (shortSum / totalCap) * 100 : 0;
  if (htfBias === "LONG") longScore = clamp(longScore + 8, 0, 100);
  if (htfBias === "SHORT") shortScore = clamp(shortScore + 8, 0, 100);
  if (volRatio >= 1.15 && last) {
    if (last.close > last.open) longScore = clamp(longScore + 4, 0, 100);
    else if (last.close < last.open) shortScore = clamp(shortScore + 4, 0, 100);
  }

  const ema20Now = ema20[n - 1] || lastClose;
  const ema50Now = ema50[n - 1] || lastClose;
  const ema20StretchPct = ema20Now > 0 ? (Math.abs(lastClose - ema20Now) / ema20Now) * 100 : 0;
  if (ema20StretchPct >= 0.15 && ema20StretchPct <= 0.85 && volRatio >= 1.0 && last) {
    if (ema20Now > ema50Now && lastClose >= ema20Now && last.close > last.open && (htfBias === "LONG" || htfBias === "NEUTRAL")) {
      longScore = clamp(longScore + 5, 0, 100);
    } else if (ema20Now < ema50Now && lastClose <= ema20Now && last.close < last.open && (htfBias === "SHORT" || htfBias === "NEUTRAL")) {
      shortScore = clamp(shortScore + 5, 0, 100);
    }
  }

  const direction: Direction = longScore >= shortScore ? "LONG" : "SHORT";
  const activeScore = direction === "LONG" ? longScore : shortScore;
  const opposingScore = direction === "LONG" ? shortScore : longScore;
  const activeDirectionalCount = indicators.filter(
    (i) => i.dataQualityOk && i.effectiveWeight > 0 && i.vote === direction
  ).length;
  const dataQualityCount = indicators.filter((i) => i.dataQualityOk).length;
  const dataQualityOk = dataQualityCount >= CONFIG.scoring.minDataQualityIndicators;
  const activeBlocks = indicators
    .filter((i) => i.isHardSafetyGate && i.hardGateBlocked && i.blockDirection === direction)
    .map((i) => `${i.id}: ${i.reason}`);

  const minScore = CONFIG.scoring.minConfluenceByRegime[regime];
  const rsi14Now = calcRsi14(closes);

  const minDir = CONFIG.entryTiming.minActiveDirectionalCount;
  const rejectionReasons: string[] = [];
  if (!dataQualityOk) rejectionReasons.push(`data_quality(${dataQualityCount}/${CONFIG.scoring.minDataQualityIndicators})`);
  if (activeBlocks.length > 0) rejectionReasons.push(...activeBlocks);
  if (activeDirectionalCount < minDir) rejectionReasons.push(`weak_directional_evidence(${activeDirectionalCount}/${minDir})`);
  if (activeScore < minScore) rejectionReasons.push(`score_below_min(${activeScore.toFixed(1)}<${minScore})`);
  if (activeScore - opposingScore < CONFIG.scoring.requireDirectionalLeadPct) {
    rejectionReasons.push(`weak_directional_lead(${(activeScore - opposingScore).toFixed(1)}<${CONFIG.scoring.requireDirectionalLeadPct})`);
  }

  const isLong = direction === "LONG";
  if (CONFIG.entryTiming.blockRangingChop && regime === "RANGING") {
    rejectionReasons.push(`ranging_chop_blocked(ADX=${regimeInfo.adx.toFixed(1)})`);
  }
  if (CONFIG.entryTiming.requireSupertrendAlign) {
    const stInd = indicators.find((i) => i.id === "supertrend");
    if (stInd && stInd.dataQualityOk && stInd.vote !== direction) {
      rejectionReasons.push(`supertrend_mismatch(${stInd.vote})`);
    }
  }
  if (CONFIG.entryTiming.blockMfiOpposing) {
    const mfiInd = indicators.find((i) => i.id === "mfi_14");
    if (mfiInd && mfiInd.dataQualityOk && mfiInd.vote !== "NEUTRAL" && mfiInd.vote !== direction) {
      rejectionReasons.push(`mfi_opposing(${mfiInd.vote})`);
    }
  }
  if (CONFIG.entryTiming.requireHtfAlign && htfBias !== "NEUTRAL" && htfBias !== direction) rejectionReasons.push(`htf_counter_trend(${htfBias})`);
  if (CONFIG.entryTiming.requireEmaTrendAlign) {
    if (isLong && ema20Now < ema50Now) rejectionReasons.push("ema_trend_bearish");
    if (!isLong && ema20Now > ema50Now) rejectionReasons.push("ema_trend_bullish");
  }
  if (CONFIG.entryTiming.requireCandleCloseConfirm && last) {
    if (isLong && last.close <= last.open) rejectionReasons.push("candle_not_bullish_confirm");
    if (!isLong && last.close >= last.open) rejectionReasons.push("candle_not_bearish_confirm");
  }
  const maxStretchDynamic = Math.min(
    CONFIG.entryTiming.maxEma20StretchCapPct,
    Math.max(CONFIG.entryTiming.maxEma20StretchPct, regimeInfo.atrPct * CONFIG.entryTiming.maxEma20StretchAtrMult)
  );
  if (ema20StretchPct > maxStretchDynamic) rejectionReasons.push(`ema20_extended(${ema20StretchPct.toFixed(2)}%>${maxStretchDynamic.toFixed(2)}%)`);
  if (regimeInfo.adx < CONFIG.entryTiming.minAdxForTrendEntry) rejectionReasons.push(`weak_trend_adx(${regimeInfo.adx.toFixed(1)})`);
  if (timeframe === "1h") {
    if (htfBias !== direction) rejectionReasons.push(`1h_requires_4h_htf_align(${htfBias})`);
    if (regimeInfo.adx < 28) rejectionReasons.push(`1h_weak_adx(${regimeInfo.adx.toFixed(1)}<28)`);
  }
  if (isLong && rsi14Now > CONFIG.entryTiming.maxLongRsi) rejectionReasons.push(`rsi_chasing_long(${rsi14Now.toFixed(1)})`);
  if (!isLong && rsi14Now < CONFIG.entryTiming.minShortRsi) rejectionReasons.push(`rsi_chasing_short(${rsi14Now.toFixed(1)})`);

  return {
    symbol, timeframe, regime, regimeInfo, htfBias,
    rsi14: Number(rsi14Now.toFixed(1)),
    ema20StretchPct: Number(ema20StretchPct.toFixed(2)),
    volumeRatio: Number(volRatio.toFixed(2)),
    entryPrice: lastClose, atr14,
    swings: { hiMax: swings.hiMax, loMin: swings.loMin },
    longScore: Number(longScore.toFixed(2)),
    shortScore: Number(shortScore.toFixed(2)),
    direction,
    score: Number(activeScore.toFixed(2)),
    dataQualityCount, dataQualityOk, indicators,
    qualified: rejectionReasons.length === 0,
    rejectionReasons,
  };
}

function computeBalancedRiskPlan(
  direction: Direction,
  entryPrice: number,
  atr14: number,
  swingHigh: number,
  swingLow: number,
  tickSize?: number
): RiskPlan {
  const isLong = direction === "LONG";
  const rp = CONFIG.riskPolicy;
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return { valid: false, reason: "invalid_entry_price" };

  const atrDist = Number.isFinite(atr14) && atr14 > 0 ? atr14 * rp.atrSlMultiplier : entryPrice * 0.012;
  const buf = Number.isFinite(atr14) && atr14 > 0 ? atr14 * rp.swingBufferAtrMultiplier : entryPrice * 0.002;
  let structDist = atrDist;
  if (isLong && swingLow > 0 && swingLow < entryPrice) structDist = entryPrice - (swingLow - buf);
  else if (!isLong && swingHigh > entryPrice) structDist = (swingHigh + buf) - entryPrice;

  const chosenDist = Math.max(atrDist * 0.85, Math.min(structDist, atrDist * 1.45));
  const rawSlPct = (chosenDist / entryPrice) * 100;
  if (rawSlPct > rp.maxSlDistancePct) return { valid: false, reason: `sl_too_wide(${rawSlPct.toFixed(2)}%)` };

  const slDistancePct = Math.max(rp.minSlDistancePct, rawSlPct);
  const slDistPrice = entryPrice * (slDistancePct / 100);
  const entry = roundPrice(entryPrice, tickSize);
  const stopLoss = roundPrice(isLong ? Math.max(0.00001, entryPrice - slDistPrice) : entryPrice + slDistPrice, tickSize);
  const leverage = clamp(Math.round(rp.targetRiskRoiPct / slDistancePct), rp.minLeverage, rp.maxLeverage);
  const slRoiPct = slDistancePct * leverage;

  // Fee-adjusted NET +10% / +20% / +30% ROI target prices (includes 0.10% round-trip fee)
  const tp1NetMovePct = rp.tp1RoiPct / leverage;
  const tp1MovePct = tp1NetMovePct + ROUND_TRIP_FEE_PCT;
  const tp2MovePct = tp1NetMovePct * rp.tp2MultipleOfTp1 + ROUND_TRIP_FEE_PCT;
  const tp3MovePct = tp1NetMovePct * rp.tp3MultipleOfTp1 + ROUND_TRIP_FEE_PCT;
  const tp1 = roundPrice(isLong ? entryPrice * (1 + tp1MovePct / 100) : Math.max(0.00001, entryPrice * (1 - tp1MovePct / 100)), tickSize);
  const tp2 = roundPrice(isLong ? entryPrice * (1 + tp2MovePct / 100) : Math.max(0.00001, entryPrice * (1 - tp2MovePct / 100)), tickSize);
  const tp3 = roundPrice(isLong ? entryPrice * (1 + tp3MovePct / 100) : Math.max(0.00001, entryPrice * (1 - tp3MovePct / 100)), tickSize);

  const validGeometry = isLong
    ? entry > 0 && stopLoss > 0 && stopLoss < entry && tp1 > entry && tp2 > tp1 && tp3 > tp2
    : entry > 0 && stopLoss > entry && tp1 > 0 && tp1 < entry && tp2 > 0 && tp2 < tp1 && tp3 > 0 && tp3 < tp2;
  if (!validGeometry) return { valid: false, reason: "invalid_sl_tp_geometry" };

  const tp1RoiPct = Number(((tp1MovePct - ROUND_TRIP_FEE_PCT) * leverage).toFixed(1));
  const tp2RoiPct = Number(((tp2MovePct - ROUND_TRIP_FEE_PCT) * leverage).toFixed(1));
  const tp3RoiPct = Number(((tp3MovePct - ROUND_TRIP_FEE_PCT) * leverage).toFixed(1));
  const tp1Rr = tp1RoiPct / Math.max(0.01, slRoiPct);
  const plannedRr = tp2RoiPct / Math.max(0.01, slRoiPct);
  if (tp1Rr < rp.minTp1Rr) return { valid: false, reason: `tp1_rr_below_min(${tp1Rr.toFixed(2)})` };
  if (plannedRr < rp.minPlannedRr) return { valid: false, reason: `planned_rr_below_min(${plannedRr.toFixed(2)})` };

  const tp1DistPrice = Math.abs(tp1 - entry);
  let roomToSwingRatio = 1;
  if (isLong && Number.isFinite(swingHigh) && swingHigh > entry && tp1DistPrice > 0) {
    roomToSwingRatio = (swingHigh - entry) / tp1DistPrice;
  } else if (!isLong && Number.isFinite(swingLow) && swingLow > 0 && swingLow < entry && tp1DistPrice > 0) {
    roomToSwingRatio = (entry - swingLow) / tp1DistPrice;
  }

  return {
    valid: true, direction, entryPrice: entry, stopLoss, tp1, tp2, tp3, leverage,
    slDistancePct: Number(slDistancePct.toFixed(2)),
    slRoiPct: Number(slRoiPct.toFixed(1)),
    tp1RoiPct, tp2RoiPct, tp3RoiPct,
    tp1Rr: Number(tp1Rr.toFixed(2)),
    plannedRr: Number(plannedRr.toFixed(2)),
    roomToSwingRatio: Number(clamp(roomToSwingRatio, 0, 5).toFixed(2)),
    riskRewardRatio: `1:${plannedRr.toFixed(2)}`,
  };
}

// ============================================================================
// 5. TELEGRAM HTML ALERTING (ESCAPED, REPLY-THREADED, IDEMPOTENT)
// ============================================================================

async function sendTelegramAlert(
  token: string,
  chatId: string,
  htmlMessage: string,
  options: { signalUrl?: string; replyToMessageId?: number | null } = {}
): Promise<{ sent: boolean; messageId?: number; reason?: string }> {
  if (!token || !chatId) return { sent: false, reason: "MISSING_TELEGRAM_ENV" };
  const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: htmlMessage,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
  if (options.signalUrl && /^https?:\/\//i.test(options.signalUrl)) {
    payload.reply_markup = { inline_keyboard: [[{ text: "📊 Open Signal in App", url: options.signalUrl }]] };
  }
  if (options.replyToMessageId && Number.isInteger(options.replyToMessageId) && options.replyToMessageId > 0) {
    payload.reply_to_message_id = options.replyToMessageId;
    payload.allow_sending_without_reply = true;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const rawText = await res.text();
    let data: { ok?: boolean; description?: string; result?: { message_id?: number } } | null = null;
    try {
      data = JSON.parse(rawText) as { ok?: boolean; description?: string; result?: { message_id?: number } };
    } catch {
      return { sent: false, reason: `HTTP_${res.status}_INVALID_JSON` };
    }
    if (!res.ok || !data?.ok) {
      return { sent: false, reason: data?.description || `HTTP_${res.status}` };
    }
    return { sent: true, messageId: data.result?.message_id };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

function buildNewSignalHtml(sig: AcsbSignalRow, appBaseUrl: string): { html: string; signalUrl: string } {
  const pairLabel = escapeHtml(sig.symbol.replace(/USDT$/, "/USDT"));
  const dirIcon = sig.direction === "LONG" ? "🟢 LONG" : "🔴 SHORT";
  const displayId = escapeHtml(formatDisplaySignalId(sig.id));
  const safeBase = /^https?:\/\//i.test(appBaseUrl) ? appBaseUrl : "";
  const signalUrl = safeBase ? `${safeBase}/?tab=signals&signalId=${encodeURIComponent(sig.id)}` : "";
  const idHtml = signalUrl ? `<a href="${escapeHtml(signalUrl)}"><b>${displayId}</b></a>` : `<b>${displayId}</b>`;
  const tp1MovePct = sig.entry_price > 0 ? (Math.abs(sig.tp1 - sig.entry_price) / sig.entry_price) * 100 : 0;

  const html =
    `🤖 <b>Asraful Crypto Signal</b>\n` +
    `📡 Source: <b>Supabase Edge Bot</b> | Signal: ${idHtml}\n` +
    `━━━━━━━━━━━━━━━━\n` +
    `🚀 <b>NEW SIGNAL — ${pairLabel}</b> (${escapeHtml(sig.timeframe)} • ${sig.direction} ${sig.recommended_leverage}x)\n` +
    `${dirIcon} | ${escapeHtml(sig.regime)} | Score: <b>${Number(sig.score).toFixed(1)}/100</b> (DQ ${sig.data_quality_count}/20)\n\n` +
    `📍 Entry: <code>$${formatPrice(sig.entry_price)}</code>\n` +
    `🎯 TP1 (+${Number(sig.tp1_roi_pct).toFixed(1)}% ROI): <code>$${formatPrice(sig.tp1)}</code> (+${tp1MovePct.toFixed(2)}%)\n` +
    `📈 TP2: <code>$${formatPrice(sig.tp2)}</code> | TP3: <code>$${formatPrice(sig.tp3)}</code>\n` +
    `🛡 Stop Loss: <code>$${formatPrice(sig.stop_loss)}</code> (-${Number(sig.sl_distance_pct).toFixed(2)}% | -${Number(sig.sl_roi_pct).toFixed(1)}% ROI)\n` +
    `⚖️ Planned R:R (TP2): <b>${escapeHtml(sig.risk_reward_ratio)}</b>\n\n` +
    `📊 RSI(14): ${sig.rsi14 ?? "-"} • ADX(14): ${sig.adx14 ?? "-"} • Vol: ${sig.volume_ratio ?? "-"}x\n` +
    `🕒 Time: ${escapeHtml(sig.formatted_bst_time || "")}\n` +
    `🔗 <a href="https://www.binance.com/en/futures/${encodeURIComponent(sig.symbol)}">View ${pairLabel} on Binance Futures</a>`;
  return { html, signalUrl };
}

// ============================================================================
// 6. ACTIVE SIGNAL 10% ROI / TP2 / BE / SL MONITOR (acsb_signals)
// ============================================================================

async function monitorActiveSignals(
  supabase: SupabaseClient,
  tgToken: string,
  tgChatId: string,
  dryRun: boolean
): Promise<{ checked: number; roi10Hits: number; beClosed: number; slHits: number; errors: string[] }> {
  const stats = { checked: 0, roi10Hits: 0, beClosed: 0, slHits: 0, errors: [] as string[] };
  const { data: rows, error } = await supabase
    .from("acsb_signals")
    .select("*")
    .eq("signal_status", "ACTIVE")
    .order("created_at_ms", { ascending: true })
    .limit(100);

  if (error) {
    stats.errors.push(`select_active: ${error.message}`);
    return stats;
  }
  const activeRows = (rows || []) as AcsbSignalRow[];
  if (activeRows.length === 0) return stats;

  const isPriceSaneVsRef = (px: number, ref: number, maxRatio = MAX_LIVE_TICK_DEVIATION_RATIO): boolean => {
    if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(ref) || ref <= 0) return false;
    return Math.abs(px - ref) / ref <= maxRatio;
  };

  // Group candle fetches once per symbol/timeframe
  const candleCache = new Map<string, Candle[]>();
  for (const row of activeRows) {
    if (!isValidFuturesUsdtPair(row.symbol)) continue;
    const tf: Timeframe = String(row.timeframe).toLowerCase() === "1h" ? "1h" : "15m";
    const key = `${row.symbol}_${tf}`;
    if (!candleCache.has(key)) {
      try {
        candleCache.set(key, await fetchCandles(row.symbol, tf, 96));
      } catch (e) {
        stats.errors.push(`candles_${key}: ${e instanceof Error ? e.message : String(e)}`);
        candleCache.set(key, []);
      }
    }
  }

  const nowMs = Date.now();
  for (const row of activeRows) {
    if (!isValidFuturesUsdtPair(row.symbol)) continue;
    stats.checked++;
    const isLong = row.direction === "LONG";
    const tf: Timeframe = String(row.timeframe).toLowerCase() === "1h" ? "1h" : "15m";
    const tfMs = tf === "1h" ? 3_600_000 : 900_000;
    const candles = candleCache.get(`${row.symbol}_${tf}`) || [];
    if (candles.length === 0) continue;

    const entry = Number(row.entry_price);
    const lev = Math.max(1, Number(row.recommended_leverage) || 5);
    if (!Number.isFinite(entry) || entry <= 0) continue;

    // Fee-adjusted NET +10% ROI target price fallback (includes 0.10% round-trip fee)
    const tp1Target = row.tp1 > 0
      ? row.tp1
      : isLong
        ? entry * (1 + (0.10 / lev) + (ROUND_TRIP_FEE_PCT / 100))
        : entry * (1 - (0.10 / lev) - (ROUND_TRIP_FEE_PCT / 100));
    let activeSl = Number(row.stop_loss);
    let roi10Hit = Boolean(row.roi_10_hit || row.tp1_hit);
    let roi10HitAt = row.roi_10_hit_at ?? row.tp1_hit_at ?? null;
    let tp1Hit = Boolean(row.tp1_hit);
    let tp1HitAt = row.tp1_hit_at ?? null;
    let tp2Hit = Boolean(row.tp2_hit);
    let tp3Hit = Boolean(row.tp3_hit);
    let slTrailed = Boolean(row.sl_trailed_to_breakeven);
    const storedHigh = Number(row.high_since_signal);
    const storedLow = Number(row.low_since_signal);
    const safeStoredHigh = Number.isFinite(storedHigh) && storedHigh > 0 && isPriceSaneVsRef(storedHigh, entry, 0.75) ? storedHigh : entry;
    const safeStoredLow = Number.isFinite(storedLow) && storedLow > 0 && isPriceSaneVsRef(storedLow, entry, 0.75) ? storedLow : entry;
    let highSince = Math.max(safeStoredHigh, entry);
    let lowSince = Math.min(safeStoredLow, entry);
    const storedMfe = Number(row.max_favorable_excursion_pct) || 0;
    let maxFavSpotPct = Number.isFinite(storedMfe) && storedMfe >= 0 && storedMfe <= 100 ? storedMfe : 0;
    const newlyHitTp1 = !tp1Hit;
    const newlyHitTp2 = !tp2Hit;

    let outcome: "OPEN" | "CLOSED_BE" | "CLOSED_BE_TP1" | "LOSS_SL" = "OPEN";
    let closedPrice = 0;
    let closedAt = 0;
    let closeReason = "";

    const ordered = [...candles].sort((a, b) => a.time - b.time);
    let prevRefClose = entry;
    let lastValidClosedPrice = entry;
    for (const bar of ordered) {
      if (!bar || !Number.isFinite(bar.time) || !Number.isFinite(bar.close) || bar.close <= 0) continue;
      const barCloseMs = bar.time + tfMs;
      // Strictly evaluate ONLY closed candles opened AT OR AFTER the signal's creation timestamp
      if (bar.time < row.created_at_ms || barCloseMs > nowMs) continue;

      // Single-bar spike / outlier wick filter (>35% intra-bar range or deviation vs prior close)
      if (
        !Number.isFinite(bar.high) ||
        !Number.isFinite(bar.low) ||
        bar.low <= 0 ||
        bar.high < bar.low ||
        bar.high / bar.low > MAX_SINGLE_BAR_SPIKE_RATIO ||
        !isPriceSaneVsRef(bar.high, prevRefClose, MAX_LIVE_TICK_DEVIATION_RATIO) ||
        !isPriceSaneVsRef(bar.low, prevRefClose, MAX_LIVE_TICK_DEVIATION_RATIO)
      ) {
        continue;
      }

      prevRefClose = bar.close;
      lastValidClosedPrice = bar.close;
      const barEventTs = Math.max(row.created_at_ms, barCloseMs);

      if (bar.high > highSince) highSince = bar.high;
      if (bar.low < lowSince) lowSince = bar.low;

      const isBeStop = slTrailed || (isLong ? activeSl >= entry : activeSl <= entry);
      const isValidRealSl = Number.isFinite(activeSl) && activeSl > 0 && (isLong ? activeSl < entry : activeSl > entry);
      const hitSl =
        Number.isFinite(activeSl) &&
        activeSl > 0 &&
        (isBeStop || isValidRealSl) &&
        (isLong ? bar.low <= activeSl : bar.high >= activeSl);

      // Conservative SL-first handling on same-candle conflict (before updating MFE for this bar)
      if (hitSl) {
        if (tp1Hit || roi10Hit) {
          outcome = "CLOSED_BE_TP1";
          closeReason = "BE_SL_HIT_AFTER_TP1";
          closedPrice = activeSl;
          closedAt = barEventTs;
          break;
        } else if (isBeStop) {
          // Break-even exit BEFORE TP1: never classify as LOSS_SL
          outcome = "CLOSED_BE";
          closeReason = "BE_SL_HIT";
          closedPrice = activeSl;
          closedAt = barEventTs;
          break;
        } else if (isValidRealSl) {
          // Strict LONG SL < entry / SHORT SL > entry guard enforced above
          outcome = "LOSS_SL";
          closeReason = "SL_HIT";
          closedPrice = activeSl;
          closedAt = barEventTs;
          break;
        }
      }

      const favSpotPct = Math.max(0, ((isLong ? bar.high - entry : entry - bar.low) / entry) * 100);
      if (favSpotPct <= 100 && favSpotPct > maxFavSpotPct) maxFavSpotPct = favSpotPct;
      const favNetRoiPct = Math.max(0, favSpotPct - ROUND_TRIP_FEE_PCT) * lev;
      const hitTp1 = !tp1Hit && ((isLong ? bar.high >= tp1Target : bar.low <= tp1Target) || favNetRoiPct >= 10);

      // Permanently latch roi_10_hit once NET +10% ROI (after 0.10% round-trip fee) is reached
      if (!roi10Hit && favNetRoiPct >= 10) {
        roi10Hit = true;
        roi10HitAt = roi10HitAt || barEventTs;
      }

      if (hitTp1) {
        tp1Hit = true;
        tp1HitAt = tp1HitAt || barEventTs;
        roi10Hit = true;
        roi10HitAt = roi10HitAt || barEventTs;
        slTrailed = true;
        // Fee-buffered Break-Even stop (+0.1% offsets round-trip taker fees after NET +10% ROI TP1 lock)
        activeSl = roundPrice(isLong ? entry * (1 + ROUND_TRIP_FEE_PCT / 100) : entry * (1 - ROUND_TRIP_FEE_PCT / 100)) || entry;
      }
      if (tp1Hit && row.tp2 > 0 && (isLong ? bar.high >= row.tp2 : bar.low <= row.tp2)) tp2Hit = true;
      if (tp1Hit && row.tp3 > 0 && (isLong ? bar.high >= row.tp3 : bar.low <= row.tp3)) tp3Hit = true;
    }

    const latestValidCandle = [...ordered]
      .reverse()
      .find((c) => c && Number.isFinite(c.close) && c.close > 0 && c.low > 0 && c.high / c.low <= MAX_SINGLE_BAR_SPIKE_RATIO);
    const livePrice =
      latestValidCandle && isPriceSaneVsRef(latestValidCandle.close, lastValidClosedPrice, MAX_LIVE_TICK_DEVIATION_RATIO)
        ? latestValidCandle.close
        : lastValidClosedPrice;
    const liveSpotPct = ((isLong ? livePrice - entry : entry - livePrice) / entry) * 100;
    const liveRoiPct = (liveSpotPct - ROUND_TRIP_FEE_PCT) * lev;
    const maxNetFavRoiPct = Math.max(0, maxFavSpotPct - ROUND_TRIP_FEE_PCT) * lev;
    // Fee-adjusted NET peak ROI; never fold post-SL candles into peak_roi_pct
    const peakRoiPct = Math.max(
      0,
      maxNetFavRoiPct,
      outcome === "OPEN" ? liveRoiPct : 0
    );
    // Permanent monotonic latch: never reset roi_10_hit to false once NET +10% ROI triggered
    if (!roi10Hit && maxNetFavRoiPct >= 10 && outcome !== "LOSS_SL" && outcome !== "CLOSED_BE") {
      roi10Hit = true;
      roi10HitAt = roi10HitAt || nowMs;
    }

    const patch: Record<string, unknown> = {
      live_price: livePrice,
      high_since_signal: highSince,
      low_since_signal: lowSince,
      max_favorable_excursion_pct: Number(maxFavSpotPct.toFixed(3)),
      roi_pct: Number(liveRoiPct.toFixed(2)),
      peak_roi_pct: Number(peakRoiPct.toFixed(2)),
      roi_10_hit: Boolean(row.roi_10_hit || roi10Hit),
      roi_10_hit_at: row.roi_10_hit_at ?? roi10HitAt,
      tp1_hit: tp1Hit,
      tp1_hit_at: tp1HitAt,
      tp2_hit: tp2Hit,
      tp3_hit: tp3Hit,
      sl_trailed_to_breakeven: slTrailed,
      stop_loss: activeSl,
      updated_at: new Date(nowMs).toISOString(),
    };

    if (outcome !== "OPEN") {
      // Fee-adjusted NET final ROI: BE stop (+0.10% gross buffer) nets ~0.00%, SL subtracts 0.10% * lev round-trip fee
      const beGrossSpotPct =
        slTrailed && activeSl !== entry ? (Math.abs(activeSl - entry) / entry) * 100 : 0;
      const beNetRoi = Number(((beGrossSpotPct - ROUND_TRIP_FEE_PCT) * lev).toFixed(2));
      const grossSlLossSpotPct = Math.abs(Number(row.sl_distance_pct) || (Number(row.sl_roi_pct) || 0) / lev);
      const netSlLossRoi = -((grossSlLossSpotPct + ROUND_TRIP_FEE_PCT) * lev);
      const finalRoi = outcome === "CLOSED_BE_TP1" || outcome === "CLOSED_BE" ? beNetRoi : netSlLossRoi;
      patch.signal_status = outcome;
      patch.closed_price = closedPrice;
      patch.closed_at = Math.max(row.created_at_ms, closedAt || nowMs);
      patch.close_reason = closeReason;
      patch.final_roi_pct = Number(finalRoi.toFixed(2));
    }

    if (dryRun) {
      if (newlyHitTp1 && tp1Hit) stats.roi10Hits++;
      if (outcome === "CLOSED_BE_TP1") stats.beClosed++;
      if (outcome === "LOSS_SL") stats.slHits++;
      continue;
    }

    // Send idempotent Telegram updates once per milestone
    const pairLabel = escapeHtml(row.symbol.replace(/USDT$/, "/USDT"));
    if (newlyHitTp1 && tp1Hit && !row.tp1_alert_sent) {
      stats.roi10Hits++;
      const msg =
        `🎯 <b>TP1 HIT (+10% NET ROI) — ${pairLabel}</b> (${row.direction} ${lev}x)\n` +
        `Signal: <b>${escapeHtml(formatDisplaySignalId(row.id))}</b>\n` +
        `Entry: <code>$${formatPrice(entry)}</code> • Hit: <code>$${formatPrice(tp1Target)}</code>\n` +
        `🛡 Stop Loss moved to Break-Even (+0.1% fee buffer): <code>$${formatPrice(activeSl)}</code>`;
      const tg = await sendTelegramAlert(tgToken, tgChatId, msg, { replyToMessageId: row.telegram_message_id });
      if (tg.sent) patch.tp1_alert_sent = true;
    }

    if (newlyHitTp2 && tp2Hit && !row.tp2_alert_sent) {
      const msg =
        `🔥 <b>TP2 HIT — ${pairLabel}</b> (${row.direction} ${lev}x)\n` +
        `Signal: <b>${escapeHtml(formatDisplaySignalId(row.id))}</b> • TP2: <code>$${formatPrice(row.tp2)}</code>`;
      const tg = await sendTelegramAlert(tgToken, tgChatId, msg, { replyToMessageId: row.telegram_message_id });
      if (tg.sent) patch.tp2_alert_sent = true;
    }

    if (outcome === "CLOSED_BE_TP1" && !row.be_alert_sent) {
      stats.beClosed++;
      const msg =
        `✅ <b>CLOSED AT BREAK-EVEN (AFTER TP1) — ${pairLabel}</b>\n` +
        `Signal: <b>${escapeHtml(formatDisplaySignalId(row.id))}</b> • Exit: <code>$${formatPrice(closedPrice)}</code>\n` +
        `Profit secured at TP1 (+10% ROI).`;
      const tg = await sendTelegramAlert(tgToken, tgChatId, msg, { replyToMessageId: row.telegram_message_id });
      if (tg.sent) patch.be_alert_sent = true;
    }

    if (outcome === "LOSS_SL" && !row.sl_alert_sent) {
      stats.slHits++;
      const msg =
        `🛡 <b>STOP LOSS HIT — ${pairLabel}</b> (${row.direction} ${lev}x)\n` +
        `Signal: <b>${escapeHtml(formatDisplaySignalId(row.id))}</b> • Exit: <code>$${formatPrice(closedPrice)}</code>`;
      const tg = await sendTelegramAlert(tgToken, tgChatId, msg, { replyToMessageId: row.telegram_message_id });
      if (tg.sent) patch.sl_alert_sent = true;
    }

    const { error: upErr } = await supabase.from("acsb_signals").update(patch).eq("id", row.id);
    if (upErr) stats.errors.push(`update_${row.id}: ${upErr.message}`);
    else {
      // Non-fatal mirror to AIBot Forensic trades_portfolio so closed/locked outcomes stay live
      try {
        const lockedWin = Boolean(row.roi_10_hit || roi10Hit || tp1Hit);
        const slBefore10 = !lockedWin && outcome === "LOSS_SL";
        const summaryBucket = lockedWin ? "WIN" : slBefore10 ? "LOSS" : "PENDING";
        await supabase.from("trades_portfolio").upsert(
          {
            id: row.id,
            signal_id: row.id,
            symbol: row.symbol,
            direction: row.direction,
            entry_price: entry,
            exit_price: outcome !== "OPEN" ? closedPrice : null,
            stop_loss: activeSl,
            recommended_leverage: lev,
            confluence_score: Number(row.score) || 0,
            hit_10_pct_roi: lockedWin,
            sl_hit_before_10: slBefore10,
            summary_bucket: summaryBucket,
            roi_pct: Number(liveRoiPct.toFixed(2)),
            peak_roi_pct: Number(peakRoiPct.toFixed(2)),
            final_roi_pct: outcome !== "OPEN" ? Number((patch.final_roi_pct as number) || 0) : null,
            close_reason: outcome !== "OPEN" ? closeReason : null,
            closed_at_ms: outcome !== "OPEN" ? (closedAt || nowMs) : null,
            updated_at: new Date(nowMs).toISOString(),
          },
          { onConflict: "id" }
        );
      } catch {
        // Optional forensic mirror must never interrupt live monitoring
      }
    }
  }

  return stats;
}

// ============================================================================
// 6B. TODAY'S PORTFOLIO SUMMARY (Asia/Dhaka Midnight Boundary, Exclusive Buckets)
// ============================================================================

type SummaryRow = Pick<
  AcsbSignalRow,
  "id" | "created_at_ms" | "signal_status" | "close_reason" | "roi_10_hit" | "tp1_hit" | "peak_roi_pct" | "sl_alert_sent"
>;

/**
 * Classifies a single signal into one of 3 mutually exclusive buckets:
 *   1) ROI_10  — EVER reached >= +10% ROI at any leverage (locked permanently even if later BE/SL)
 *   2) LOSS    — Hit Stop Loss BEFORE ever reaching +10% ROI
 *   3) PENDING — Neither reached +10% ROI nor hit Stop Loss yet
 */
function classifySignalPortfolioBucket(row: Partial<SummaryRow>): PortfolioBucket {
  const status = String(row.signal_status || "").toUpperCase().trim();
  const reason = String(row.close_reason || "").toUpperCase().trim();
  const isBeOnlyExit =
    status === "CLOSED_BE" ||
    status === "BE_SL_HIT" ||
    reason === "BE_SL_HIT";

  const reached10Pct =
    !isBeOnlyExit &&
    (row.roi_10_hit === true ||
      row.tp1_hit === true ||
      (Number(row.peak_roi_pct) || 0) >= 10);
  if (reached10Pct) return "ROI_10";

  // Explicitly exclude legacy BE_SL_HIT / CLOSED_BE break-even rows from SL losses
  if (isBeOnlyExit) return "PENDING";

  const isSlHitBefore10 =
    status === "LOSS_SL" ||
    status === "SL_HIT" ||
    reason === "SL_HIT" ||
    row.sl_alert_sent === true;
  if (isSlHitBefore10) return "LOSS";

  return "PENDING";
}

function summarizeTodayRows(rows: Array<Partial<SummaryRow>>, nowMs: number = Date.now()): TodayPortfolioSummary {
  const bounds = getBstDayBounds(nowMs);
  let totalCoins = 0;
  let roi10Count = 0;
  let lossCount = 0;
  let pendingCount = 0;

  for (const row of rows) {
    const createdAtMs = Number(row?.created_at_ms) || 0;
    // Strict Asia/Dhaka [00:00:00.000, 23:59:59.999] day boundary
    if (createdAtMs < bounds.dayStartMs || createdAtMs >= bounds.dayEndMs) continue;
    totalCoins++;
    const bucket = classifySignalPortfolioBucket(row);
    if (bucket === "ROI_10") roi10Count++;
    else if (bucket === "LOSS") lossCount++;
    else pendingCount++;
  }

  const resolved = roi10Count + lossCount;
  const winRatePct = resolved > 0 ? Number(((roi10Count / resolved) * 100).toFixed(1)) : 0;

  return {
    timezone: bounds.timezone,
    dateKey: bounds.dateKey,
    dayStartMs: bounds.dayStartMs,
    dayEndMs: bounds.dayEndMs,
    totalCoins,
    roi10Count,
    lossCount,
    pendingCount,
    winRatePct,
    invariantOk: totalCoins === roi10Count + lossCount + pendingCount,
  };
}

async function computeTodayPortfolioSummary(
  supabase: SupabaseClient,
  nowMs: number = Date.now()
): Promise<TodayPortfolioSummary> {
  const bounds = getBstDayBounds(nowMs);
  const { data, error } = await supabase
    .from("acsb_signals")
    .select("id, created_at_ms, signal_status, close_reason, roi_10_hit, tp1_hit, peak_roi_pct, sl_alert_sent")
    .gte("created_at_ms", bounds.dayStartMs)
    .lt("created_at_ms", bounds.dayEndMs)
    .order("created_at_ms", { ascending: false })
    .limit(1000);

  if (error) {
    return {
      ...summarizeTodayRows([], nowMs),
      error: `summary_select: ${error.message}`,
    };
  }
  return summarizeTodayRows((data || []) as SummaryRow[], nowMs);
}

function formatTodayPortfolioSummaryHtml(summary: TodayPortfolioSummary): string {
  return (
    `📊 <b>Today's Portfolio Summary (${escapeHtml(summary.dateKey)} BST)</b>\n` +
    `━━━━━━━━━━━━━━━━\n` +
    `🪙 Total Coins: <b>${summary.totalCoins}</b>\n` +
    `🎯 10%+ ROI: <b>${summary.roi10Count}</b>\n` +
    `🛡 Loss Coins: <b>${summary.lossCount}</b>\n` +
    `⏳ Pending: <b>${summary.pendingCount}</b>\n` +
    `📈 Win Rate: <b>${summary.winRatePct.toFixed(1)}%</b>`
  );
}

// ============================================================================
// 7. HTTP ENTRY POINT — SINGLE-RUN SUPABASE EDGE FUNCTION (Deno.serve)
// ============================================================================

function aggregate4hFrom1h(candles1h: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i + 3 < candles1h.length; i += 4) {
    const g = candles1h.slice(i, i + 4);
    out.push({
      time: g[0].time,
      open: g[0].open,
      high: Math.max(g[0].high, g[1].high, g[2].high, g[3].high),
      low: Math.min(g[0].low, g[1].low, g[2].low, g[3].low),
      close: g[3].close,
      volume: g[0].volume + g[1].volume + g[2].volume + g[3].volume,
    });
  }
  return out;
}

function getBstDateKey(ms: number): string {
  const d = new Date(ms + 6 * 3600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const startedAt = Date.now();
  const runId = crypto.randomUUID().slice(0, 8);
  const headers = { "Content-Type": "application/json", ...CORS_HEADERS };

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { ...CORS_HEADERS, "Allow": "GET, POST, OPTIONS" } });
  }
  if (req.method !== "GET" && req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), { status: 405, headers });
  }

  // Optional constant-time bearer auth gate when CRON_SECRET is configured
  const cronSecret = (Deno.env.get("CRON_SECRET") || "").trim();
  if (cronSecret) {
    const authHeader = (req.headers.get("Authorization") || "").trim();
    const expected = `Bearer ${cronSecret}`;
    if (!timingSafeEqual(authHeader, expected)) {
      return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), { status: 401, headers });
    }
  }

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const supabaseKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  const tgToken = (Deno.env.get("TELEGRAM_BOT_TOKEN") || "").trim();
  const tgChatId = (Deno.env.get("TELEGRAM_CHAT_ID") || "").trim();
  const appBaseUrl = (Deno.env.get("APP_BASE_URL") || "").trim().replace(/\/+$/, "");

  if (!supabaseUrl || !supabaseKey) {
    return new Response(
      JSON.stringify({ ok: false, error: "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" }),
      { status: 500, headers }
    );
  }

  const url = new URL(req.url);
  const rawMode = url.searchParams.get("mode");
  const mode = rawMode === "roi_only" ? "roi_only" : rawMode === "summary_only" ? "summary_only" : "full";
  const dryRun = url.searchParams.get("dryRun") === "true";

  const topPairsLimit = clampEnvInt("TOP_PAIRS_LIMIT", 200, 10, 500);
  const defaultSliceSize = clampEnvInt("BATCH_SIZE", 40, 5, 60);
  const maxAlertsPerRun = clampEnvInt("MAX_ALERTS_PER_RUN", 3, 1, 10);
  const minVolUsd = clampEnvInt("MIN_PAIR_VOLUME_24H_USD", 5_000_000, 100_000, 1_000_000_000);
  const scanConcurrency = clampEnvInt("SCAN_BATCH_SIZE", 6, 2, 12);

  // Batch / offset rotation params (clamped to keep each call within Free Tier CPU limits)
  const sliceSize = parseQueryInt(url.searchParams.get("batchSize"), defaultSliceSize, 5, 60);
  const rawOffsetParam = url.searchParams.get("offset");
  const hasExplicitOffset = rawOffsetParam !== null && rawOffsetParam.trim() !== "" && /^\d+$/.test(rawOffsetParam.trim());
  const requestedBatch = parseQueryInt(url.searchParams.get("batch"), 0, 0, 1000);
  const requestedOffset = hasExplicitOffset ? parseQueryInt(rawOffsetParam, 0, 0, topPairsLimit) : requestedBatch * sliceSize;

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const errors: string[] = [];

  if (mode === "summary_only") {
    const todaySummary = await computeTodayPortfolioSummary(supabase, Date.now());
    if (todaySummary.error) errors.push(todaySummary.error);
    return new Response(
      JSON.stringify({
        ok: errors.length === 0,
        runId,
        mode,
        durationMs: Date.now() - startedAt,
        todaySummary,
        todaySummaryHtml: formatTodayPortfolioSummaryHtml(todaySummary),
        errors,
      }),
      { status: 200, headers }
    );
  }

  // Step A: Monitor all active signals in acsb_signals for 10% ROI / TP2 / BE / SL
  const monitorStats = await monitorActiveSignals(supabase, tgToken, tgChatId, dryRun);
  errors.push(...monitorStats.errors);

  if (mode === "roi_only") {
    try {
      await supabase.rpc("refresh_global_portfolio_summary", { p_now_ms: Date.now() });
    } catch {
      // Ignore cleanly if the optional summary RPC migration has not been applied yet
    }
    const todaySummary = await computeTodayPortfolioSummary(supabase, Date.now());
    if (todaySummary.error) errors.push(todaySummary.error);
    return new Response(
      JSON.stringify({
        ok: errors.length === 0,
        runId,
        mode,
        dryRun,
        durationMs: Date.now() - startedAt,
        telegramConfigured: Boolean(tgToken && tgChatId),
        monitor: monitorStats,
        todaySummary,
        todaySummaryHtml: formatTodayPortfolioSummaryHtml(todaySummary),
        errors,
      }),
      { status: 200, headers }
    );
  }

  // Step B: Discover liquid pair pool (up to topPairsLimit), slice by batch/offset, load tick sizes & BTC candles
  let allPairs: PairTicker[] = [];
  let pairs: PairTicker[] = [];
  let tickSizes = new Map<string, number>();
  let btc15: Candle[] = [];
  let btc1h: Candle[] = [];

  const [pRes, tickRes, b15Res, b1hRes] = await Promise.allSettled([
    fetchTopLiquidUsdtPairs(topPairsLimit, minVolUsd),
    fetchTickSizes(),
    fetchCandles("BTCUSDT", "15m", 120),
    fetchCandles("BTCUSDT", "1h", 120),
  ]);
  if (pRes.status === "fulfilled") allPairs = pRes.value;
  else errors.push(`discovery_pairs: ${pRes.reason instanceof Error ? pRes.reason.message : String(pRes.reason)}`);

  if (tickRes.status === "fulfilled") tickSizes = tickRes.value;
  else errors.push(`discovery_ticks: ${tickRes.reason instanceof Error ? tickRes.reason.message : String(tickRes.reason)}`);

  if (b15Res.status === "fulfilled") btc15 = b15Res.value.slice(0, -1); // strictly closed candles
  else errors.push(`discovery_btc15: ${b15Res.reason instanceof Error ? b15Res.reason.message : String(b15Res.reason)}`);

  if (b1hRes.status === "fulfilled") btc1h = b1hRes.value.slice(0, -1);
  else errors.push(`discovery_btc1h: ${b1hRes.reason instanceof Error ? b1hRes.reason.message : String(b1hRes.reason)}`);

  const totalBatches = allPairs.length > 0 ? Math.ceil(allPairs.length / sliceSize) : 0;
  let effectiveBatch = 0;
  let startOffset = 0;
  let wrapped = false;

  if (allPairs.length > 0) {
    if (hasExplicitOffset) {
      startOffset = Math.min(requestedOffset, allPairs.length);
      effectiveBatch = Math.floor(startOffset / sliceSize);
    } else {
      wrapped = requestedBatch >= totalBatches;
      effectiveBatch = requestedBatch % totalBatches;
      startOffset = effectiveBatch * sliceSize;
    }
    pairs = allPairs.slice(startOffset, startOffset + sliceSize);
  }
  const endOffset = startOffset + pairs.length;
  const rotation = {
    mode: hasExplicitOffset ? "offset" : "batch",
    requestedBatch: hasExplicitOffset ? null : requestedBatch,
    effectiveBatch,
    batchSize: sliceSize,
    totalBatches,
    totalPairsAvailable: allPairs.length,
    offset: startOffset,
    endOffset,
    pairsInSlice: pairs.length,
    wrapped,
    nextBatch: totalBatches > 0 ? (effectiveBatch + 1) % totalBatches : 0,
  };

  // Step C: Evaluate selected slice in lightweight concurrent waves across 15m + 1h
  const qualified: Array<{ pair: PairTicker; evalRes: ConfluenceEval; plan: RiskPlanValid; rank: number }> = [];

  for (let i = 0; i < pairs.length; i += scanConcurrency) {
    const chunk = pairs.slice(i, i + scanConcurrency);
    await Promise.all(
      chunk.map(async (pair) => {
        try {
          const [raw15, raw1h] = await Promise.all([
            fetchCandles(pair.symbol, "15m", 120),
            fetchCandles(pair.symbol, "1h", 120),
          ]);
          const closed15 = raw15.slice(0, -1);
          const closed1h = raw1h.slice(0, -1);
          const tick = tickSizes.get(pair.symbol);

          const closed4h = aggregate4hFrom1h(closed1h);
          const evals: ConfluenceEval[] = [];
          if (closed15.length >= 40) evals.push(evaluateUnified20Confluence(pair.symbol, "15m", closed15, closed1h, btc15));
          if (closed1h.length >= 40) evals.push(evaluateUnified20Confluence(pair.symbol, "1h", closed1h, closed4h, btc1h));

          let best: { pair: PairTicker; evalRes: ConfluenceEval; plan: RiskPlanValid; rank: number } | null = null;
          for (const ev of evals) {
            if (!ev.qualified) continue;
            const plan = computeBalancedRiskPlan(ev.direction, ev.entryPrice, ev.atr14, ev.swings.hiMax, ev.swings.loMin, tick);
            if (!plan.valid) continue;
            const runwayBonus = clamp((plan.roomToSwingRatio ?? 1) - 1, -1, 1.5) * 18;
            const rank = ev.score * 10 + plan.plannedRr * 50 + runwayBonus + (ev.timeframe === "15m" ? 5 : 0);
            if (!best || rank > best.rank) best = { pair, evalRes: ev, plan, rank };
          }
          if (best) qualified.push(best);
        } catch (e) {
          errors.push(`scan_${pair.symbol}: ${e instanceof Error ? e.message : String(e)}`);
        }
      })
    );
  }

  qualified.sort((a, b) => b.rank - a.rank);
  const topSignals = qualified.slice(0, maxAlertsPerRun);

  // Step D: Atomic insert into acsb_signals (dedup via PK) + idempotent Telegram send
  const nowMs = Date.now();
  const bstTime = formatBangladeshTime(nowMs);
  let dispatched = 0;
  let duplicatesSkipped = 0;
  const preview: Array<{ id: string; symbol: string; direction: Direction; score: number; rr: string; status: string }> = [];

  for (const item of topSignals) {
    const { pair, evalRes, plan } = item;
    const id = buildCanonicalSignalId(pair.symbol, plan.direction, nowMs);
    const row: AcsbSignalRow = {
      id,
      symbol: pair.symbol,
      direction: plan.direction,
      timeframe: evalRes.timeframe.toUpperCase(),
      exchange: pair.source,
      regime: evalRes.regime,
      confidence: Math.round(clamp(evalRes.score, 0, 100)),
      score: evalRes.score,
      data_quality_count: evalRes.dataQualityCount,
      entry_price: plan.entryPrice,
      recommended_leverage: plan.leverage,
      margin_mode: "CROSS",
      stop_loss: plan.stopLoss,
      original_stop_loss: plan.stopLoss,
      tp1: plan.tp1,
      tp2: plan.tp2,
      tp3: plan.tp3,
      sl_distance_pct: plan.slDistancePct,
      sl_roi_pct: plan.slRoiPct,
      tp1_roi_pct: plan.tp1RoiPct,
      risk_reward_ratio: plan.riskRewardRatio,
      signal_tier: evalRes.score >= 70 ? "SNIPER" : "HIGH_PROBABILITY",
      signal_status: "ACTIVE",
      telegram_status: "PENDING",
      telegram_message_id: null,
      new_alert_sent: false,
      roi_10_hit: false,
      roi_10_hit_at: null,
      tp1_hit: false,
      tp1_hit_at: null,
      tp2_hit: false,
      tp3_hit: false,
      tp1_alert_sent: false,
      tp2_alert_sent: false,
      be_alert_sent: false,
      sl_alert_sent: false,
      sl_trailed_to_breakeven: false,
      roi_pct: 0,
      peak_roi_pct: 0,
      final_roi_pct: null,
      max_favorable_excursion_pct: 0,
      high_since_signal: plan.entryPrice,
      low_since_signal: plan.entryPrice,
      live_price: plan.entryPrice,
      rsi14: evalRes.rsi14,
      adx14: Number(evalRes.regimeInfo.adx.toFixed(2)),
      ema20_stretch_pct: evalRes.ema20StretchPct,
      volume_ratio: evalRes.volumeRatio,
      htf_bias: evalRes.htfBias,
      smc_reason: `${evalRes.regime} (${evalRes.score}/100 • HTF ${evalRes.htfBias} • RSI ${evalRes.rsi14} • ADX ${evalRes.regimeInfo.adx.toFixed(1)} • Vol ${evalRes.volumeRatio}x)`.slice(0, 250),
      formatted_bst_time: bstTime,
      close_reason: null,
      closed_price: null,
      closed_at: null,
      source: "SUPABASE_EDGE_BOT",
      owner_id: "server_scanner_bot",
      shared_feed: true,
      created_at_ms: nowMs,
    };

    if (dryRun) {
      preview.push({ id, symbol: row.symbol, direction: row.direction, score: row.score, rr: row.risk_reward_ratio, status: "DRY_RUN" });
      continue;
    }

    // Atomic claim-first via primary key uniqueness (23505 = duplicate blocked before Telegram)
    const { error: insErr } = await supabase.from("acsb_signals").insert(row);
    if (insErr) {
      if (insErr.code === "23505" || /duplicate key/i.test(insErr.message)) {
        duplicatesSkipped++;
        preview.push({ id, symbol: row.symbol, direction: row.direction, score: row.score, rr: row.risk_reward_ratio, status: "DUPLICATE_SKIPPED" });
        continue;
      }
      errors.push(`insert_${id}: ${insErr.message}`);
      preview.push({ id, symbol: row.symbol, direction: row.direction, score: row.score, rr: row.risk_reward_ratio, status: "DB_ERROR" });
      continue;
    }

    // Best-effort snapshot sync into AIBot Forensic tables (non-fatal if optional tables aren't installed yet)
    try {
      const bstDateKey = getBstDateKey(nowMs);
      const bstHour = new Date(nowMs + 6 * 3600_000).getUTCHours();
      const indicatorsSnapshot: Record<string, unknown> = {};
      for (const ind of evalRes.indicators) {
        indicatorsSnapshot[ind.id] = {
          vote: ind.vote,
          strength: Number(ind.strength.toFixed(3)),
          weight: Number(ind.effectiveWeight.toFixed(3)),
          ok: ind.dataQualityOk,
          reason: ind.reason,
        };
      }
      await supabase.from("signals_history").upsert(
        {
          id,
          signal_id: id,
          symbol: row.symbol,
          direction: row.direction,
          timeframe: row.timeframe,
          entry_price: row.entry_price,
          stop_loss: row.stop_loss,
          tp1: row.tp1,
          recommended_leverage: row.recommended_leverage,
          confluence_score: row.score,
          smc_reason: row.smc_reason,
          adx14: row.adx14,
          rsi14: row.rsi14,
          volume_ratio: row.volume_ratio,
          ema20_stretch_pct: row.ema20_stretch_pct,
          htf_bias: row.htf_bias,
          regime: row.regime,
          indicators_snapshot: indicatorsSnapshot,
          date_key: bstDateKey,
          entry_hour_bst: bstHour,
          created_at_ms: nowMs,
        },
        { onConflict: "id" }
      );
      await supabase.from("trades_portfolio").upsert(
        {
          id,
          signal_id: id,
          symbol: row.symbol,
          direction: row.direction,
          entry_price: row.entry_price,
          stop_loss: row.stop_loss,
          recommended_leverage: row.recommended_leverage,
          confluence_score: row.score,
          hit_10_pct_roi: false,
          sl_hit_before_10: false,
          summary_bucket: "PENDING",
          roi_pct: 0,
          peak_roi_pct: 0,
          date_key: bstDateKey,
          created_at_ms: nowMs,
        },
        { onConflict: "id" }
      );
    } catch {
      // Optional forensic sync must never block signal dispatch
    }

    const { html, signalUrl } = buildNewSignalHtml(row, appBaseUrl);
    const tg = await sendTelegramAlert(tgToken, tgChatId, html, { signalUrl });
    const tgStatus = tg.sent ? "SENT" : tg.reason === "MISSING_TELEGRAM_ENV" ? "PENDING" : "FAILED";

    const { error: upErr } = await supabase
      .from("acsb_signals")
      .update({
        telegram_status: tgStatus,
        telegram_message_id: tg.messageId ?? null,
        new_alert_sent: tg.sent,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (upErr) errors.push(`tg_update_${id}: ${upErr.message}`);

    if (tg.sent) dispatched++;
    preview.push({ id, symbol: row.symbol, direction: row.direction, score: row.score, rr: row.risk_reward_ratio, status: tgStatus });
  }

  try {
    await supabase.rpc("refresh_global_portfolio_summary", { p_now_ms: Date.now() });
  } catch {
    // Ignore cleanly if the optional summary RPC migration has not been applied yet
  }
  const todaySummary = await computeTodayPortfolioSummary(supabase, Date.now());
  if (todaySummary.error) errors.push(todaySummary.error);

  return new Response(
    JSON.stringify({
      ok: !todaySummary.error,
      runId,
      mode,
      dryRun,
      durationMs: Date.now() - startedAt,
      telegramConfigured: Boolean(tgToken && tgChatId),
      rotation,
      pairsScanned: pairs.length,
      tickSizesLoaded: tickSizes.size,
      qualifiedFound: qualified.length,
      signalsDispatched: dispatched,
      duplicatesSkipped,
      monitor: monitorStats,
      todaySummary,
      todaySummaryHtml: formatTodayPortfolioSummaryHtml(todaySummary),
      signals: preview,
      errors: errors.slice(0, 15),
    }),
    { status: 200, headers }
  );
});
