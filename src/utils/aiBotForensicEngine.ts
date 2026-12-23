/**
 * AMTOLA CRYPTO SIGNALS BOT (ACSB) — Offline Forensic Audit & Performance Analytics Engine
 *
 * Strictly zero live API calls, zero Telegram calls, zero mock data.
 * Operates exclusively on saved Supabase records (`trades_portfolio`, `signals_history`, `postmortem_logs`).
 */

export type DateFilterKey = 'ALL_TIME' | 'TODAY' | 'YESTERDAY' | 'LAST_7_DAYS';

export type ForensicIntent =
  | 'ALL_SL_AUDIT'
  | 'PAIR_POSTMORTEM'
  | 'INDICATOR_BLAME'
  | 'SESSION_REPORT'
  | 'PAIR_RANKING';

export interface ParsedForensicQuery {
  raw: string;
  intent: ForensicIntent;
  pair: string | null; // Normalized "TRX/USDT"
  pairSymbol: string | null; // Compact "TRXUSDT"
  dateFilter: DateFilterKey;
  indicatorKey: string | null;
  confidenceLabel: string;
}

export interface SnapshotIndicatorEntry {
  key: string;
  name: string;
  decision: 'LONG' | 'SHORT' | 'NEUTRAL';
  value: string;
  reason: string;
  numericValue?: number;
}

export interface ForensicSignalHistoryRecord {
  id: string;
  signal_id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  timeframe: string;
  entry_price: number;
  stop_loss: number;
  tp1: number;
  recommended_leverage: number;
  confluence_score: number;
  smc_reason: string | null;
  adx14: number | null;
  rsi14: number | null;
  volume_ratio: number | null;
  ema20_stretch_pct: number | null;
  htf_bias: string | null;
  regime: string | null;
  indicators_snapshot: Record<string, unknown>;
  date_key: string;
  entry_hour_bst: number;
  created_at_ms: number;
}

export interface ForensicTradeRecord {
  id: string;
  signal_id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entry_price: number;
  exit_price: number | null;
  stop_loss: number | null;
  recommended_leverage: number;
  confluence_score: number;
  hit_10_pct_roi: boolean;
  sl_hit_before_10: boolean;
  summary_bucket: 'WIN' | 'LOSS' | 'PENDING';
  roi_pct: number;
  peak_roi_pct: number;
  final_roi_pct: number | null;
  close_reason: string | null;
  root_cause: string | null;
  date_key: string;
  created_at_ms: number;
  closed_at_ms: number | null;
}

export interface PostmortemLogRecord {
  id: string;
  symbol: string;
  outcome: string;
  root_cause: string;
  full_report: string;
  intent: string | null;
  date_filter: string | null;
  created_at: string;
}

export interface MatchedForensicTrade {
  trade: ForensicTradeRecord;
  signal: ForensicSignalHistoryRecord | null;
  pairDisplay: string; // e.g. "TRX/USDT"
  outcome: 'WIN' | 'LOSS' | 'PENDING';
  effectiveScore: number;
  entryHourBst: number;
  snapshotIndicators: SnapshotIndicatorEntry[];
  rootCauseSummary: string;
}

export interface CulpritLeaderboardRow {
  key: string;
  name: string;
  wrongCount: number;
  totalSlTradesWithIndicator: number;
  blameSharePct: number;
  examplePairs: string[];
}

export interface SlAuditRow {
  tradeId: string;
  dateKey: string;
  indicatorKey: string;
  indicatorName: string;
  pairUsdt: string;
  decision: 'LONG' | 'SHORT';
  actualOutcome: 'SHORT / SL HIT' | 'LONG / SL HIT';
  entryReason: string;
  actualRootCause: string;
  confluenceScore: number;
  roiPct: number;
}

export interface SlVsTpIndicatorRow {
  key: string;
  name: string;
  winCount: number;
  lossCount: number;
  totalResolved: number;
  winRatePct: number;
  winMetricSummary: string;
  lossMetricSummary: string;
}

export interface WhatIfOptions {
  excludedIndicatorKeys: string[];
  requireAdxAbove25: boolean;
  excludeOverboughtRsi: boolean;
  minConfluenceScore: number;
}

export interface WhatIfSimulationResult {
  originalSlCount: number;
  originalWinCount: number;
  originalWinRatePct: number;
  originalNetRoiPct: number;
  slAvoided: number;
  winsLost: number;
  remainingSlCount: number;
  remainingWinCount: number;
  simulatedWinRatePct: number;
  simulatedNetRoiPct: number;
  skippedTradesCount: number;
}

export interface ConfluenceBucketRow {
  label: string;
  minScore: number;
  maxScore: number;
  totalTrades: number;
  winCount: number;
  lossCount: number;
  pendingCount: number;
  winRatePct: number;
}

export interface PairRankingRow {
  symbol: string;
  pairDisplay: string;
  totalTrades: number;
  winCount: number;
  lossCount: number;
  pendingCount: number;
  winRatePct: number;
  netRoiPct: number;
  blacklisted: boolean;
}

export interface BstSessionRow {
  key: 'MORNING' | 'AFTERNOON' | 'EVENING' | 'LATE_NIGHT';
  labelBn: string;
  rangeLabel: string;
  totalTrades: number;
  winCount: number;
  lossCount: number;
  pendingCount: number;
  winRatePct: number;
}

export const SUPER_TEN_INDICATORS: ReadonlyArray<{ key: string; name: string; aliases: string[] }> = [
  { key: 'supertrend', name: 'Supertrend (10, 3)', aliases: ['supertrend', 'super trend', 'সুপারট্রেন্ড', 'st'] },
  { key: 'ema_ribbon', name: 'EMA Ribbon (20 / 50 / 200)', aliases: ['ema', 'ema ribbon', 'moving average', 'ইএমএ'] },
  { key: 'adx_filter', name: 'ADX (14) Trend Strength', aliases: ['adx', 'dmi', '+di', '-di', 'এডিএক্স'] },
  { key: 'rsi_14', name: 'RSI (14)', aliases: ['rsi', 'আরএসআই'] },
  { key: 'macd_12_26_9', name: 'MACD (12, 26, 9)', aliases: ['macd', 'ম্যাকডি'] },
  { key: 'smc_structure', name: 'SMC Structure (BOS / CHoCH)', aliases: ['smc', 'bos', 'choch', 'order block', 'fvg', 'এসএমসি'] },
  { key: 'vwap_vol', name: 'Volume / VWAP Ratio', aliases: ['vwap', 'volume', 'vol', 'ভলিউম'] },
  { key: 'stoch_rsi', name: 'Stochastic RSI (14, 3, 3)', aliases: ['stoch', 'stochastic', 'stoch rsi'] },
  { key: 'ttm_squeeze', name: 'TTM Squeeze / Bollinger', aliases: ['squeeze', 'ttm', 'bollinger', 'bb'] },
  { key: 'zscore_20', name: 'Z-Score (20) Anti-Chase', aliases: ['zscore', 'z-score', 'z score', 'mfi'] },
];

const BANGLA_PAIR_ALIASES: Record<string, string> = {
  'টিআরএক্স': 'TRX',
  'বিটিসি': 'BTC',
  'বিটকয়েন': 'BTC',
  'বিটকয়েন': 'BTC',
  'ইথেরিয়াম': 'ETH',
  'ইথেরিয়াম': 'ETH',
  'ইটিএইচ': 'ETH',
  'সোল': 'SOL',
  'সোলানা': 'SOL',
  'বিএনবি': 'BNB',
  'এক্সআরপি': 'XRP',
  'ডোজ': 'DOGE',
  'ডোজকয়েন': 'DOGE',
  'ডোজকয়েন': 'DOGE',
  'এডিএ': 'ADA',
  'লিংক': 'LINK',
  'সুই': 'SUI',
  'পেপে': 'PEPE',
  'টন': 'TON',
  'নিয়ার': 'NEAR',
  'নিয়ার': 'NEAR',
  'ডট': 'DOT',
  'এলটিসি': 'LTC',
  'এভাক্স': 'AVAX',
};

const KNOWN_TICKERS = new Set([
  'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'TRX', 'AVAX', 'LINK',
  'SUI', 'PEPE', 'TON', 'NEAR', 'POL', 'MATIC', 'ARB', 'OP', 'DOT', 'LTC',
  'APT', 'ATOM', 'UNI', 'FIL', 'SEI', 'WIF', 'SHIB', 'BONK', 'FET', 'RENDER',
  'INJ', 'TIA', 'ORDI', 'RUNE', 'AAVE', 'MKR', 'ETC', 'BCH', 'XLM', 'HBAR',
  'ALGO', 'VET', 'ICP', 'STX', 'IMX', 'LDO', 'GRT', 'KAS', 'FLOKI', 'ENA',
]);

const STOPWORDS = new Set([
  'SL', 'TP', 'ROI', 'HIT', 'ALL', 'SOB', 'KENO', 'AJKE', 'TODAY', 'KAL', 'GOTO',
  'LAST', 'DAYS', 'DAY', 'TIME', 'WHO', 'WHY', 'HOW', 'WHAT', 'THE', 'AND', 'FOR',
  'DAO', 'REPORT', 'AUDIT', 'BEST', 'WORST', 'PAIR', 'COIN', 'COINS', 'KORLO',
  'KORCHE', 'HOY', 'HOICHE', 'DICHHE', 'DICHE', 'BESHI', 'VUL', 'BHUL', 'KON',
  'SOMOY', 'SESSION', 'ANALYSIS', 'ER', 'JOTO', 'GULO', 'HISTORY', 'SAVED',
  'BLACKLIST', 'LONG', 'SHORT', 'WIN', 'LOSS', 'USD', 'USDT', 'NOT', 'NOW',
]);

const BST_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getBstDateKey(tsMs: number = Date.now()): string {
  const safe = Number.isFinite(tsMs) && tsMs > 0 ? tsMs : Date.now();
  const bst = new Date(safe + BST_OFFSET_MS);
  return `${bst.getUTCFullYear()}-${String(bst.getUTCMonth() + 1).padStart(2, '0')}-${String(
    bst.getUTCDate()
  ).padStart(2, '0')}`;
}

export function getBstDateKeysForFilter(filter: DateFilterKey, nowMs: number = Date.now()): Set<string> | null {
  if (filter === 'ALL_TIME') return null;
  if (filter === 'TODAY') return new Set([getBstDateKey(nowMs)]);
  if (filter === 'YESTERDAY') return new Set([getBstDateKey(nowMs - DAY_MS)]);
  const keys = new Set<string>();
  for (let i = 0; i < 7; i += 1) {
    keys.add(getBstDateKey(nowMs - i * DAY_MS));
  }
  return keys;
}

export function formatPairDisplay(rawSymbol: string): string {
  const clean = String(rawSymbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return 'UNKNOWN/USDT';
  if (clean.endsWith('USDT') && clean.length > 4) {
    return `${clean.slice(0, -4)}/USDT`;
  }
  if (clean.endsWith('USD') && clean.length > 3) {
    return `${clean.slice(0, -3)}/USDT`;
  }
  return `${clean}/USDT`;
}

export function normalizeBaseTicker(raw: string): string {
  const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.endsWith('USDT') && clean.length > 4) return clean.slice(0, -4);
  if (clean.endsWith('USD') && clean.length > 3) return clean.slice(0, -3);
  return clean;
}

/**
 * Built-in zero-cost multilingual NLP parser (Bangla / Banglish / English).
 */
export function parseForensicQuery(rawInput: string, defaultDateFilter: DateFilterKey = 'ALL_TIME'): ParsedForensicQuery {
  const raw = String(rawInput || '').trim();
  const lower = raw.toLowerCase();

  // 1. Date filter extraction (Asia/Dhaka BST)
  let dateFilter: DateFilterKey = defaultDateFilter;
  if (/\b(ajke|ajker|today|aaj)\b|আজকে|আজকের|আজ/.test(lower)) {
    dateFilter = 'TODAY';
  } else if (/\b(goto\s*kal|gotokal|yesterday|gata\s*kal)\b|গতকাল|কালকে/.test(lower)) {
    dateFilter = 'YESTERDAY';
  } else if (/\b(last\s*7\s*days?|7\s*din|7\s*days?|week|sopta|soptaho)\b|৭\s*দিন|7\s*দিন|সপ্তাহ/.test(lower)) {
    dateFilter = 'LAST_7_DAYS';
  } else if (/\b(sob\s*somoy|all\s*time|alltime|full\s*history|shob)\b|সব\s*সময়|সবসময়|অল\s*টাইম/.test(lower)) {
    dateFilter = 'ALL_TIME';
  }

  // 2. Pair normalization (Bangla / Banglish / English)
  let detectedBase: string | null = null;
  for (const [bn, ticker] of Object.entries(BANGLA_PAIR_ALIASES)) {
    if (raw.includes(bn)) {
      detectedBase = ticker;
      break;
    }
  }
  if (!detectedBase) {
    // Explicit pair patterns like "trx/usd", "trx/usdt", "trxusdt", "trx-usdt"
    const slashMatch = lower.match(/\b([a-z0-9]{2,12})\s*[\/\-]\s*(?:usdt|usd|perp)\b/);
    if (slashMatch) {
      detectedBase = slashMatch[1].toUpperCase();
    }
  }
  if (!detectedBase) {
    const suffixMatch = lower.match(/\b([a-z0-9]{2,12})(?:usdt|usd)\b/);
    if (suffixMatch && !STOPWORDS.has(suffixMatch[1].toUpperCase())) {
      detectedBase = suffixMatch[1].toUpperCase();
    }
  }
  if (!detectedBase) {
    const tokens = raw
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && t.length <= 10 && !STOPWORDS.has(t));
    for (const tok of tokens) {
      if (KNOWN_TICKERS.has(tok)) {
        detectedBase = tok;
        break;
      }
    }
  }

  const pair = detectedBase ? `${detectedBase}/USDT` : null;
  const pairSymbol = detectedBase ? `${detectedBase}USDT` : null;

  // 3. Indicator detection
  let indicatorKey: string | null = null;
  for (const ind of SUPER_TEN_INDICATORS) {
    if (ind.aliases.some((alias) => lower.includes(alias.toLowerCase()))) {
      indicatorKey = ind.key;
      break;
    }
  }

  // 4. Intent classification
  let intent: ForensicIntent = 'ALL_SL_AUDIT';
  let confidenceLabel = 'Keyword Rule';

  if (/\b(worst|best|blacklist|avoid|top\s*pair|top\s*coin|bhalo\s*pair|kharap\s*pair|rank|ranking)\b|ব্ল্যাকলিস্ট|সেরা\s*পেয়ার|খারাপ\s*পেয়ার/.test(lower)) {
    intent = 'PAIR_RANKING';
    confidenceLabel = 'Pair Ranking Intent';
  } else if (/\b(session|somoy|shomoy|hour|time|morning|afternoon|evening|night|rat|sokal|bikal|sondha|heatmap)\b|সময়|সেশন|সকাল|বিকাল|সন্ধ্যা|রাত/.test(lower)) {
    intent = 'SESSION_REPORT';
    confidenceLabel = 'BST Session Intent';
  } else if (
    indicatorKey !== null ||
    /\b(kon\s*indicator|which\s*indicator|culprit|blame|beshi\s*vul|beshi\s*bhul|wrong\s*signal|koto\s*bar\s*vul)\b|কোন\s*ইন্ডিকেটর|বেশি\s*ভুল/.test(lower)
  ) {
    intent = 'INDICATOR_BLAME';
    confidenceLabel = 'Indicator Blame Intent';
  } else if (pair && /\b(keno|why|analysis|postmortem|post-mortem|report|audit|details|er\s*)\b|কেন|বিশ্লেষণ|রিপোর্ট/.test(lower)) {
    intent = 'PAIR_POSTMORTEM';
    confidenceLabel = 'Pair Post-Mortem Intent';
  } else if (pair) {
    intent = 'PAIR_POSTMORTEM';
    confidenceLabel = 'Pair Detected';
  } else {
    intent = 'ALL_SL_AUDIT';
    confidenceLabel = 'All SL Audit Intent';
  }

  return {
    raw,
    intent,
    pair,
    pairSymbol,
    dateFilter,
    indicatorKey,
    confidenceLabel,
  };
}

/**
 * Locked 10%+ ROI Policy:
 * - WIN (10%+ ROI): hit_10_pct_roi === true OR summary_bucket === 'WIN' (permanently locked!)
 * - LOSS (SL Hit):  ONLY when NOT WIN AND (sl_hit_before_10 === true OR summary_bucket === 'LOSS')
 */
export function classifyLockedOutcome(trade: ForensicTradeRecord): 'WIN' | 'LOSS' | 'PENDING' {
  const bucket = String(trade.summary_bucket || '').toUpperCase().trim();
  if (trade.hit_10_pct_roi === true || bucket === 'WIN') {
    return 'WIN';
  }
  if (trade.sl_hit_before_10 === true || bucket === 'LOSS') {
    return 'LOSS';
  }
  return 'PENDING';
}

function normalizeSnapshotIndicator(
  key: string,
  val: unknown,
  fallbackDirection: 'LONG' | 'SHORT'
): SnapshotIndicatorEntry | null {
  const canonicalDef = SUPER_TEN_INDICATORS.find(
    (ind) => ind.key === key || key.toLowerCase().includes(ind.key.split('_')[0])
  );
  const name = canonicalDef ? canonicalDef.name : key.replace(/_/g, ' ').toUpperCase();

  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    const rawDir = String(obj.decision ?? obj.direction ?? obj.signal ?? obj.bias ?? fallbackDirection).toUpperCase();
    const decision: 'LONG' | 'SHORT' | 'NEUTRAL' =
      rawDir.includes('SHORT') || rawDir.includes('BEAR') || rawDir.includes('SELL')
        ? 'SHORT'
        : rawDir.includes('LONG') || rawDir.includes('BULL') || rawDir.includes('BUY')
        ? 'LONG'
        : 'NEUTRAL';
    const rawVal = obj.value ?? obj.metric ?? obj.score ?? obj.reading ?? '';
    const numVal = typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : Number(obj.numericValue);
    const reason = String(
      obj.reason ?? obj.note ?? obj.summary ?? (rawVal ? `${name}: ${String(rawVal)}` : `${decision} confirmation`)
    ).trim();
    return {
      key: canonicalDef ? canonicalDef.key : key,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : name,
      decision,
      value: rawVal !== '' ? String(rawVal) : decision,
      reason: reason || `${decision} signal recorded`,
      numericValue: Number.isFinite(numVal) ? numVal : undefined,
    };
  }

  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    const strVal = String(val);
    const upper = strVal.toUpperCase();
    const decision: 'LONG' | 'SHORT' | 'NEUTRAL' =
      upper === 'SHORT' || upper === 'BEARISH' || upper === 'SELL'
        ? 'SHORT'
        : upper === 'LONG' || upper === 'BULLISH' || upper === 'BUY'
        ? 'LONG'
        : fallbackDirection;
    const numericValue = typeof val === 'number' && Number.isFinite(val) ? val : undefined;
    return {
      key: canonicalDef ? canonicalDef.key : key,
      name,
      decision,
      value: strVal,
      reason: `Saved metric: ${strVal}`,
      numericValue,
    };
  }
  return null;
}

function buildForensicRootCause(
  trade: ForensicTradeRecord,
  signal: ForensicSignalHistoryRecord | null,
  ind: SnapshotIndicatorEntry
): string {
  if (trade.root_cause && trade.root_cause.trim()) {
    return trade.root_cause.trim();
  }
  const reasons: string[] = [];
  const dir = trade.direction;
  const rsi = signal?.rsi14;
  const adx = signal?.adx14;
  const vol = signal?.volume_ratio;
  const stretch = signal?.ema20_stretch_pct;

  if (typeof adx === 'number' && Number.isFinite(adx) && adx < 22) {
    reasons.push(`কম Trend Strength (ADX ${adx.toFixed(1)} < 22) — choppy/sideways মার্কেটে ফেক সিগন্যাল`);
  }
  if (typeof rsi === 'number' && Number.isFinite(rsi)) {
    if (dir === 'LONG' && rsi >= 65) {
      reasons.push(`Overbought জোনে LONG এন্ট্রি (RSI ${rsi.toFixed(1)}) — টপ থেকে রিভার্সাল`);
    } else if (dir === 'SHORT' && rsi <= 35) {
      reasons.push(`Oversold জোনে SHORT এন্ট্রি (RSI ${rsi.toFixed(1)}) — বটম থেকে বাউন্স`);
    }
  }
  if (typeof vol === 'number' && Number.isFinite(vol) && vol < 0.9) {
    reasons.push(`দুর্বল ভলিউম কনফার্মেশন (${vol.toFixed(2)}x) — ব্রেকআউট ফেইল করেছে`);
  }
  if (typeof stretch === 'number' && Number.isFinite(stretch) && Math.abs(stretch) > 1.2) {
    reasons.push(`EMA20 থেকে অতিরিক্ত দূরত্ব (${stretch.toFixed(2)}%) — chase entry pullback-এ SL`);
  }

  if (reasons.length > 0) {
    return `${ind.name} ${ind.decision} দিলেও ${reasons.join('; ')}`;
  }

  const opposite = dir === 'LONG' ? 'SHORT' : 'LONG';
  return `${ind.name} ${dir} সিগন্যাল দিয়েছিল, কিন্তু এন্ট্রির পর +10% ROI পৌঁছানোর আগেই প্রাইস ${opposite} দিকে ঘুরে SL হিট করেছে${
    trade.close_reason ? ` (${trade.close_reason})` : ''
  }।`;
}

export function matchTradesWithHistory(
  trades: ForensicTradeRecord[],
  signalsHistory: ForensicSignalHistoryRecord[]
): MatchedForensicTrade[] {
  const bySignalId = new Map<string, ForensicSignalHistoryRecord>();
  for (const s of signalsHistory) {
    if (s.signal_id) bySignalId.set(s.signal_id, s);
    if (s.id) bySignalId.set(s.id, s);
  }

  return trades.map((trade) => {
    const signal = bySignalId.get(trade.signal_id) || bySignalId.get(trade.id) || null;
    const outcome = classifyLockedOutcome(trade);
    const createdMs = Number(trade.created_at_ms || signal?.created_at_ms || 0);
    const entryHourBst =
      signal && Number.isFinite(signal.entry_hour_bst)
        ? signal.entry_hour_bst
        : new Date((createdMs || Date.now()) + BST_OFFSET_MS).getUTCHours();
    const rawSnapshot = signal?.indicators_snapshot && typeof signal.indicators_snapshot === 'object'
      ? signal.indicators_snapshot
      : {};

    const parsedIndicators: SnapshotIndicatorEntry[] = [];
    const seenKeys = new Set<string>();
    for (const [k, v] of Object.entries(rawSnapshot)) {
      const entry = normalizeSnapshotIndicator(k, v, trade.direction);
      if (entry && !seenKeys.has(entry.key)) {
        seenKeys.add(entry.key);
        parsedIndicators.push(entry);
      }
    }

    // If snapshot only has scalar columns on signals_history, surface them cleanly (no invented metrics)
    if (parsedIndicators.length === 0 && signal) {
      if (signal.rsi14 !== null && Number.isFinite(signal.rsi14)) {
        parsedIndicators.push({
          key: 'rsi_14',
          name: 'RSI (14)',
          decision: trade.direction,
          value: `RSI ${signal.rsi14.toFixed(1)}`,
          reason: `Saved entry RSI(14) = ${signal.rsi14.toFixed(1)}`,
          numericValue: signal.rsi14,
        });
      }
      if (signal.adx14 !== null && Number.isFinite(signal.adx14)) {
        parsedIndicators.push({
          key: 'adx_filter',
          name: 'ADX (14) Trend Strength',
          decision: trade.direction,
          value: `ADX ${signal.adx14.toFixed(1)}`,
          reason: `Saved entry ADX(14) = ${signal.adx14.toFixed(1)}`,
          numericValue: signal.adx14,
        });
      }
      if (signal.volume_ratio !== null && Number.isFinite(signal.volume_ratio)) {
        parsedIndicators.push({
          key: 'vwap_vol',
          name: 'Volume / VWAP Ratio',
          decision: trade.direction,
          value: `${signal.volume_ratio.toFixed(2)}x`,
          reason: `Saved entry Volume Ratio = ${signal.volume_ratio.toFixed(2)}x`,
          numericValue: signal.volume_ratio,
        });
      }
    }

    const effectiveScore = Number(trade.confluence_score || signal?.confluence_score || 0);
    const rootCauseSummary =
      trade.root_cause && trade.root_cause.trim()
        ? trade.root_cause.trim()
        : parsedIndicators.length > 0
        ? buildForensicRootCause(trade, signal, parsedIndicators[0])
        : outcome === 'LOSS'
        ? `SL হিট হয়েছে (+10% ROI এর আগে প্রাইস বিপরীত দিকে গেছে)`
        : '';

    return {
      trade,
      signal,
      pairDisplay: formatPairDisplay(trade.symbol),
      outcome,
      effectiveScore,
      entryHourBst,
      snapshotIndicators: parsedIndicators,
      rootCauseSummary,
    };
  });
}

export function filterMatchedTrades(
  items: MatchedForensicTrade[],
  dateFilter: DateFilterKey,
  pairSymbol: string | null = null,
  nowMs: number = Date.now()
): MatchedForensicTrade[] {
  const allowedDates = getBstDateKeysForFilter(dateFilter, nowMs);
  const targetBase = pairSymbol ? normalizeBaseTicker(pairSymbol) : null;

  return items.filter((item) => {
    if (allowedDates && !allowedDates.has(item.trade.date_key || getBstDateKey(item.trade.created_at_ms))) {
      return false;
    }
    if (targetBase && normalizeBaseTicker(item.trade.symbol) !== targetBase) {
      return false;
    }
    return true;
  });
}

export function buildSlAuditAndLeaderboard(
  matched: MatchedForensicTrade[],
  indicatorFilterKey: string | null = null
): {
  slTrades: MatchedForensicTrade[];
  leaderboard: CulpritLeaderboardRow[];
  rows: SlAuditRow[];
} {
  const slTrades = matched.filter((m) => m.outcome === 'LOSS');
  const wrongCounts = new Map<string, { name: string; count: number; pairs: Set<string> }>();
  const rows: SlAuditRow[] = [];

  for (const m of slTrades) {
    const actualOutcome: 'SHORT / SL HIT' | 'LONG / SL HIT' =
      m.trade.direction === 'LONG' ? 'SHORT / SL HIT' : 'LONG / SL HIT';

    const indicators = m.snapshotIndicators.length > 0
      ? m.snapshotIndicators
      : [
          {
            key: 'smc_structure',
            name: 'Saved Signal (No Snapshot)',
            decision: m.trade.direction,
            value: `Score ${m.effectiveScore}`,
            reason: m.signal?.smc_reason || 'indicators_snapshot খালি ছিল',
          } as SnapshotIndicatorEntry,
        ];

    for (const ind of indicators) {
      const agreedWithFailingTrade = ind.decision === m.trade.direction;
      if (agreedWithFailingTrade) {
        const cur = wrongCounts.get(ind.key) || { name: ind.name, count: 0, pairs: new Set<string>() };
        cur.count += 1;
        cur.pairs.add(m.pairDisplay);
        wrongCounts.set(ind.key, cur);
      }

      if (indicatorFilterKey && ind.key !== indicatorFilterKey) continue;

      rows.push({
        tradeId: m.trade.id,
        dateKey: m.trade.date_key,
        indicatorKey: ind.key,
        indicatorName: ind.name,
        pairUsdt: m.pairDisplay,
        decision: ind.decision === 'NEUTRAL' ? m.trade.direction : ind.decision,
        actualOutcome,
        entryReason: ind.reason || ind.value,
        actualRootCause: buildForensicRootCause(m.trade, m.signal, ind),
        confluenceScore: m.effectiveScore,
        roiPct: Number((m.trade.final_roi_pct ?? m.trade.roi_pct ?? 0).toFixed(1)),
      });
    }
  }

  const totalSl = Math.max(1, slTrades.length);
  const leaderboard: CulpritLeaderboardRow[] = Array.from(wrongCounts.entries())
    .map(([key, v]) => ({
      key,
      name: v.name,
      wrongCount: v.count,
      totalSlTradesWithIndicator: v.count,
      blameSharePct: Number(((v.count / totalSl) * 100).toFixed(1)),
      examplePairs: Array.from(v.pairs).slice(0, 4),
    }))
    .sort((a, b) => b.wrongCount - a.wrongCount);

  return { slTrades, leaderboard, rows };
}

export function computeSlVsTpComparison(matched: MatchedForensicTrade[]): SlVsTpIndicatorRow[] {
  const map = new Map<
    string,
    {
      name: string;
      wins: number;
      losses: number;
      winVals: number[];
      lossVals: number[];
      winSample: string[];
      lossSample: string[];
    }
  >();

  for (const m of matched) {
    if (m.outcome !== 'WIN' && m.outcome !== 'LOSS') continue;
    for (const ind of m.snapshotIndicators) {
      if (ind.decision !== m.trade.direction && ind.decision !== 'NEUTRAL') continue;
      const cur = map.get(ind.key) || {
        name: ind.name,
        wins: 0,
        losses: 0,
        winVals: [],
        lossVals: [],
        winSample: [],
        lossSample: [],
      };
      if (m.outcome === 'WIN') {
        cur.wins += 1;
        if (typeof ind.numericValue === 'number' && Number.isFinite(ind.numericValue)) cur.winVals.push(ind.numericValue);
        if (cur.winSample.length < 2 && ind.value) cur.winSample.push(ind.value);
      } else {
        cur.losses += 1;
        if (typeof ind.numericValue === 'number' && Number.isFinite(ind.numericValue)) cur.lossVals.push(ind.numericValue);
        if (cur.lossSample.length < 2 && ind.value) cur.lossSample.push(ind.value);
      }
      map.set(ind.key, cur);
    }
  }

  return Array.from(map.entries())
    .map(([key, v]) => {
      const total = v.wins + v.losses;
      const avg = (arr: number[]) =>
        arr.length > 0 ? (arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1) : null;
      const wAvg = avg(v.winVals);
      const lAvg = avg(v.lossVals);
      return {
        key,
        name: v.name,
        winCount: v.wins,
        lossCount: v.losses,
        totalResolved: total,
        winRatePct: total > 0 ? Number(((v.wins / total) * 100).toFixed(1)) : 0,
        winMetricSummary: wAvg ? `Avg: ${wAvg}` : v.winSample.join(', ') || '—',
        lossMetricSummary: lAvg ? `Avg: ${lAvg}` : v.lossSample.join(', ') || '—',
      };
    })
    .sort((a, b) => b.totalResolved - a.totalResolved || b.lossCount - a.lossCount);
}

export function runWhatIfSimulator(
  matched: MatchedForensicTrade[],
  opts: WhatIfOptions
): WhatIfSimulationResult {
  const excluded = new Set(opts.excludedIndicatorKeys);
  const resolved = matched.filter((m) => m.outcome === 'WIN' || m.outcome === 'LOSS');
  const origWins = resolved.filter((m) => m.outcome === 'WIN');
  const origLoss = resolved.filter((m) => m.outcome === 'LOSS');
  const origNetRoi = resolved.reduce((acc, m) => acc + Number(m.trade.final_roi_pct ?? m.trade.roi_pct ?? 0), 0);

  let remainingWins = 0;
  let remainingLosses = 0;
  let simNetRoi = 0;
  let skipped = 0;

  for (const m of resolved) {
    let blocked = false;
    if (opts.minConfluenceScore > 0 && m.effectiveScore < opts.minConfluenceScore) {
      blocked = true;
    }
    if (!blocked && opts.requireAdxAbove25 && m.signal?.adx14 !== null && m.signal?.adx14 !== undefined && m.signal.adx14 < 25) {
      blocked = true;
    }
    if (!blocked && opts.excludeOverboughtRsi && m.signal?.rsi14 !== null && m.signal?.rsi14 !== undefined) {
      if ((m.trade.direction === 'LONG' && m.signal.rsi14 >= 65) || (m.trade.direction === 'SHORT' && m.signal.rsi14 <= 35)) {
        blocked = true;
      }
    }
    // If an indicator is excluded, simulate dropping trades where that indicator was the sole/primary agreeing entry signal
    if (!blocked && excluded.size > 0 && m.snapshotIndicators.length > 0) {
      const agreeing = m.snapshotIndicators.filter((ind) => ind.decision === m.trade.direction);
      const remainingAgreeing = agreeing.filter((ind) => !excluded.has(ind.key));
      if (agreeing.length > 0 && remainingAgreeing.length === 0) {
        blocked = true;
      } else if (agreeing.length > 1 && agreeing.some((ind) => excluded.has(ind.key))) {
        // Strict exclusion: block if an excluded indicator pushed confluence below threshold
        const adjustedScore = m.effectiveScore - (agreeing.length - remainingAgreeing.length) * 6;
        if (adjustedScore < Math.max(52, opts.minConfluenceScore)) {
          blocked = true;
        }
      }
    }

    if (blocked) {
      skipped += 1;
      continue;
    }
    if (m.outcome === 'WIN') remainingWins += 1;
    else remainingLosses += 1;
    simNetRoi += Number(m.trade.final_roi_pct ?? m.trade.roi_pct ?? 0);
  }

  const origTotal = origWins.length + origLoss.length;
  const simTotal = remainingWins + remainingLosses;
  return {
    originalSlCount: origLoss.length,
    originalWinCount: origWins.length,
    originalWinRatePct: origTotal > 0 ? Number(((origWins.length / origTotal) * 100).toFixed(1)) : 0,
    originalNetRoiPct: Number(origNetRoi.toFixed(1)),
    slAvoided: origLoss.length - remainingLosses,
    winsLost: origWins.length - remainingWins,
    remainingSlCount: remainingLosses,
    remainingWinCount: remainingWins,
    simulatedWinRatePct: simTotal > 0 ? Number(((remainingWins / simTotal) * 100).toFixed(1)) : 0,
    simulatedNetRoiPct: Number(simNetRoi.toFixed(1)),
    skippedTradesCount: skipped,
  };
}

export function computeConfluenceBreakdown(matched: MatchedForensicTrade[]): ConfluenceBucketRow[] {
  const buckets: ConfluenceBucketRow[] = [
    { label: '<60%', minScore: 0, maxScore: 59.99, totalTrades: 0, winCount: 0, lossCount: 0, pendingCount: 0, winRatePct: 0 },
    { label: '60%–69%', minScore: 60, maxScore: 69.99, totalTrades: 0, winCount: 0, lossCount: 0, pendingCount: 0, winRatePct: 0 },
    { label: '70%–79%', minScore: 70, maxScore: 79.99, totalTrades: 0, winCount: 0, lossCount: 0, pendingCount: 0, winRatePct: 0 },
    { label: '80%+', minScore: 80, maxScore: 999, totalTrades: 0, winCount: 0, lossCount: 0, pendingCount: 0, winRatePct: 0 },
  ];

  for (const m of matched) {
    const score = Number.isFinite(m.effectiveScore) ? m.effectiveScore : 0;
    const b = buckets.find((x) => score >= x.minScore && score <= x.maxScore) || buckets[0];
    b.totalTrades += 1;
    if (m.outcome === 'WIN') b.winCount += 1;
    else if (m.outcome === 'LOSS') b.lossCount += 1;
    else b.pendingCount += 1;
  }

  for (const b of buckets) {
    const resolved = b.winCount + b.lossCount;
    b.winRatePct = resolved > 0 ? Number(((b.winCount / resolved) * 100).toFixed(1)) : 0;
  }
  return buckets;
}

export function computePairRankings(matched: MatchedForensicTrade[]): {
  blacklist: PairRankingRow[];
  topPerformers: PairRankingRow[];
  allPairs: PairRankingRow[];
} {
  const map = new Map<string, PairRankingRow>();
  for (const m of matched) {
    const sym = m.trade.symbol.toUpperCase();
    const row = map.get(sym) || {
      symbol: sym,
      pairDisplay: m.pairDisplay,
      totalTrades: 0,
      winCount: 0,
      lossCount: 0,
      pendingCount: 0,
      winRatePct: 0,
      netRoiPct: 0,
      blacklisted: false,
    };
    row.totalTrades += 1;
    if (m.outcome === 'WIN') row.winCount += 1;
    else if (m.outcome === 'LOSS') row.lossCount += 1;
    else row.pendingCount += 1;
    row.netRoiPct += Number(m.trade.final_roi_pct ?? m.trade.roi_pct ?? 0);
    map.set(sym, row);
  }

  const allPairs = Array.from(map.values()).map((r) => {
    const resolved = r.winCount + r.lossCount;
    return {
      ...r,
      winRatePct: resolved > 0 ? Number(((r.winCount / resolved) * 100).toFixed(1)) : 0,
      netRoiPct: Number(r.netRoiPct.toFixed(1)),
      blacklisted: r.lossCount >= 2,
    };
  });

  const blacklist = allPairs
    .filter((r) => r.lossCount >= 2)
    .sort((a, b) => b.lossCount - a.lossCount || a.winRatePct - b.winRatePct);

  const topPerformers = allPairs
    .filter((r) => r.winCount > 0)
    .sort((a, b) => b.winCount - a.winCount || b.winRatePct - a.winRatePct);

  return { blacklist, topPerformers, allPairs };
}

export function computeBstSessionReport(matched: MatchedForensicTrade[]): BstSessionRow[] {
  const sessions: BstSessionRow[] = [
    { key: 'MORNING', labelBn: 'সকাল (Morning)', rangeLabel: '06:00–12:00 BST', totalTrades: 0, winCount: 0, lossCount: 0, pendingCount: 0, winRatePct: 0 },
    { key: 'AFTERNOON', labelBn: 'দুপুর/বিকাল (Afternoon)', rangeLabel: '12:00–18:00 BST', totalTrades: 0, winCount: 0, lossCount: 0, pendingCount: 0, winRatePct: 0 },
    { key: 'EVENING', labelBn: 'সন্ধ্যা/রাত (Evening)', rangeLabel: '18:00–00:00 BST', totalTrades: 0, winCount: 0, lossCount: 0, pendingCount: 0, winRatePct: 0 },
    { key: 'LATE_NIGHT', labelBn: 'মধ্যরাত (Late Night)', rangeLabel: '00:00–06:00 BST', totalTrades: 0, winCount: 0, lossCount: 0, pendingCount: 0, winRatePct: 0 },
  ];

  for (const m of matched) {
    const h = ((m.entryHourBst % 24) + 24) % 24;
    const s = h >= 6 && h < 12 ? sessions[0] : h >= 12 && h < 18 ? sessions[1] : h >= 18 ? sessions[2] : sessions[3];
    s.totalTrades += 1;
    if (m.outcome === 'WIN') s.winCount += 1;
    else if (m.outcome === 'LOSS') s.lossCount += 1;
    else s.pendingCount += 1;
  }

  for (const s of sessions) {
    const resolved = s.winCount + s.lossCount;
    s.winRatePct = resolved > 0 ? Number(((s.winCount / resolved) * 100).toFixed(1)) : 0;
  }
  return sessions;
}

export function formatForensicMarkdownReport(params: {
  title: string;
  dateFilter: DateFilterKey;
  totalTrades: number;
  winCount: number;
  lossCount: number;
  pendingCount: number;
  leaderboard: CulpritLeaderboardRow[];
  rows: SlAuditRow[];
  sessions?: BstSessionRow[];
  blacklist?: PairRankingRow[];
}): string {
  const { title, dateFilter, totalTrades, winCount, lossCount, pendingCount, leaderboard, rows, sessions, blacklist } = params;
  const resolved = winCount + lossCount;
  const wr = resolved > 0 ? ((winCount / resolved) * 100).toFixed(1) : '0.0';

  const lines: string[] = [
    `# AMTOLA CRYPTO SIGNALS BOT (ACSB) — ${title}`,
    `তারিখ ফিল্টার (Asia/Dhaka BST): ${dateFilter} | জেনারেটেড: ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })} BST`,
    ``,
    `## সারসংক্ষেপ (Locked 10%+ ROI Policy)`,
    `- মোট ট্রেড: **${totalTrades}** | 10%+ ROI (WIN): **${winCount}** | SL Hit (LOSS): **${lossCount}** | Pending: **${pendingCount}** | Win Rate: **${wr}%**`,
    ``,
  ];

  if (leaderboard.length > 0) {
    lines.push(`## Top Culprit Leaderboard (SL-এ বেশি ভুল সিগন্যাল দেওয়া ইন্ডিকেটর)`);
    leaderboard.slice(0, 10).forEach((item, idx) => {
      lines.push(
        `${idx + 1}. **${item.name}** — ${item.wrongCount} বার ভুল (${item.blameSharePct}% of SL) | Pairs: ${item.examplePairs.join(', ')}`
      );
    });
    lines.push(``);
  }

  if (rows.length > 0) {
    lines.push(`## Row-by-Row SL Forensic Audit`);
    lines.push(`| Indicator Name | Pair (USDT) | তার Decision (S/L) | কিন্তু হয়েছে (S/L) | সে এই জন্য দিয়েছিল | কিন্তু আসলে এটা হয়েছে |`);
    lines.push(`| --- | --- | --- | --- | --- | --- |`);
    for (const r of rows.slice(0, 150)) {
      const esc = (s: string) => s.replace(/\|/g, '/').replace(/\n/g, ' ');
      lines.push(
        `| ${esc(r.indicatorName)} | ${esc(r.pairUsdt)} | ${r.decision} | ${r.actualOutcome} | ${esc(r.entryReason)} | ${esc(r.actualRootCause)} |`
      );
    }
    lines.push(``);
  }

  if (blacklist && blacklist.length > 0) {
    lines.push(`## Avoid / Blacklist Pairs (≥ 2 SL Losses)`);
    blacklist.forEach((p) => {
      lines.push(`- **${p.pairDisplay}**: ${p.lossCount} SL / ${p.winCount} WIN (Win Rate ${p.winRatePct}%)`);
    });
    lines.push(``);
  }

  if (sessions && sessions.length > 0) {
    lines.push(`## Bangladesh Time (Asia/Dhaka) Session Report`);
    sessions.forEach((s) => {
      lines.push(`- **${s.labelBn}** (${s.rangeLabel}): ${s.winCount} WIN / ${s.lossCount} SL (${s.winRatePct}%)`);
    });
  }

  return lines.join('\n');
}

export function exportSlAuditToCsv(rows: SlAuditRow[], filename = 'acsb_sl_forensic_audit.csv'): void {
  const header = [
    'Date (BST)',
    'Indicator Name',
    'Pair (USDT)',
    'তার Decision (S/L)',
    'কিন্তু হয়েছে (S/L)',
    'সে এই জন্য দিয়েছিল',
    'কিন্তু আসলে এটা হয়েছে',
    'Confluence Score',
    'ROI %',
  ];
  const csvEsc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    header.map(csvEsc).join(','),
    ...rows.map((r) =>
      [
        r.dateKey,
        r.indicatorName,
        r.pairUsdt,
        r.decision,
        r.actualOutcome,
        r.entryReason,
        r.actualRootCause,
        r.confluenceScore,
        r.roiPct,
      ]
        .map(csvEsc)
        .join(',')
    ),
  ];
  // UTF-8 BOM ensures Microsoft Excel displays Bengali text cleanly
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportForensicJson(payload: unknown, filename = 'acsb_sl_forensic_audit.json'): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
