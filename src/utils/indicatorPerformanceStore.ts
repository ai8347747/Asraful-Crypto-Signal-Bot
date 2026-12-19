import { CentralSignalRecord } from './signalCenterStore';
import {
  CORE_INDICATOR_DEFINITIONS,
  isIndicatorEnabled,
} from './indicatorRegistry';
import {
  EvaluatedIndicatorItem,
  buildEvaluatedIndicatorItems,
  sharedMarketScanCache,
} from './indicatorEvaluator';
import { TechnicalCandle } from './technicalEngine';

export const INDICATOR_ACCURACY_STORAGE_KEY = 'asraful_indicator_accuracy_v1';

export interface IndicatorAccuracyCounters {
  allTimeTp: number;
  allTimeSl: number;
  todayTp: number;
  todaySl: number;
  triggeredCount?: number;
}

export interface ProcessedSignalOutcomeRecord {
  outcome: 'TP' | 'SL';
  resolvedAt: number;
  resolvedDateKey: string;
  indicatorIds: string[];
}

export interface PersistedIndicatorAccuracyState {
  schemaVersion?: number;
  dateKey: string;
  statsByIndicator: Record<string, IndicatorAccuracyCounters>;
  processedSignals: Record<string, ProcessedSignalOutcomeRecord>;
  countedTriggers: Record<string, string[]>;
}

const INDICATOR_KEY_ALIASES: Record<string, string> = {
  ai_garch_liq: 'ai_garch_liq',
  garch_liq: 'ai_garch_liq',
  garch: 'ai_garch_liq',
  garchvolatility: 'ai_garch_liq',
  garch_volatility: 'ai_garch_liq',
  ai_volatility_liquidation_cluster_garch: 'ai_garch_liq',
  ai_volatility_and_liquidation_cluster_garch: 'ai_garch_liq',
  ai_volatility_liquidation_cluster: 'ai_garch_liq',
  check_pdh_pdl: 'check_pdh_pdl',
  pdh_pdl: 'check_pdh_pdl',
  pdhpdl: 'check_pdh_pdl',
  pdhpdlsweepguard: 'check_pdh_pdl',
  pdh_pdl_sweep_guard: 'check_pdh_pdl',
  pdh_pdl_guard: 'check_pdh_pdl',
  pdh_pdl_liquidity_sweep_guard: 'check_pdh_pdl',
  footprint_absorption: 'footprint_absorption',
  absorption: 'footprint_absorption',
  orderflowabsorption: 'footprint_absorption',
  orderflow_absorption: 'footprint_absorption',
  orderflow_absorption_trapped: 'footprint_absorption',
  orderflow_absorption_and_trapped: 'footprint_absorption',
  orderflow_absorption_trapped_traders: 'footprint_absorption',
  orderflow_absorption_and_trapped_traders: 'footprint_absorption',
};

const GUARD_TRACKED_INDICATOR_IDS = new Set([
  'ai_garch_liq',
  'check_pdh_pdl',
  'footprint_absorption',
]);

export function resolveCanonicalIndicatorId(rawKey: string): string {
  const cleaned = String(rawKey || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return '';
  if (INDICATOR_KEY_ALIASES[cleaned]) return INDICATOR_KEY_ALIASES[cleaned];
  if (cleaned.includes('garch') || cleaned.includes('liquidation_cluster')) return 'ai_garch_liq';
  if (cleaned.includes('pdh') && cleaned.includes('pdl')) return 'check_pdh_pdl';
  if (cleaned.includes('absorption') || cleaned.includes('trapped_trader') || cleaned.includes('trapped')) {
    return 'footprint_absorption';
  }
  return cleaned;
}

function isExplicitMetadataVoteCounted(
  indicatorId: string,
  rawVote: unknown,
  targetVote: 'BULLISH' | 'BEARISH'
): boolean {
  if (rawVote === true) return true;
  if (rawVote === false || rawVote == null) return false;
  if (typeof rawVote === 'string') {
    const v = rawVote.toUpperCase().trim();
    if (
      v === 'BLOCKED' ||
      v === 'GUARD_BLOCK' ||
      v === 'HIGH_VOL_CLUSTER' ||
      v === 'REJECTED' ||
      v === 'FAIL'
    ) {
      return false;
    }
    if (targetVote === 'BULLISH' && /BULL|LONG|BUY/.test(v)) return true;
    if (targetVote === 'BEARISH' && /BEAR|SHORT|SELL/.test(v)) return true;
    if (
      GUARD_TRACKED_INDICATOR_IDS.has(indicatorId) &&
      /GUARD_PASS|PASS|CLEAR|NEUTRAL|NORMAL|COMPRESSION|NONE/.test(v)
    ) {
      return true;
    }
    return false;
  }
  if (typeof rawVote === 'object') {
    const obj = rawVote as Record<string, unknown>;
    if (obj.blocked === true || obj.isAllowed === false || obj.passed === false) return false;
    const voteVal = obj.vote ?? obj.signal ?? obj.direction ?? obj.status ?? obj.state;
    if (voteVal !== undefined) return isExplicitMetadataVoteCounted(indicatorId, voteVal, targetVote);
  }
  return false;
}

function extractExplicitMetadataIndicatorIds(
  signal: CentralSignalRecord,
  enabledMap: Record<string, boolean>
): { hasExplicitMetadata: boolean; matchedIds: string[] } {
  const targetVote: 'BULLISH' | 'BEARISH' = signal.direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const matched = new Set<string>();
  let hasExplicit = false;

  const isAllowed = (id: string) =>
    signal.enabledIndicatorIdsAtEntry?.length
      ? signal.enabledIndicatorIdsAtEntry.includes(id)
      : isIndicatorEnabled(enabledMap, id);

  const inspectObject = (obj: unknown) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      if (obj.length === 0) return;
      hasExplicit = true;
      for (const item of obj) {
        if (typeof item === 'string') {
          const cid = resolveCanonicalIndicatorId(item);
          if (cid && isAllowed(cid)) matched.add(cid);
        } else if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const cid = resolveCanonicalIndicatorId(
            String(rec.id ?? rec.key ?? rec.name ?? '')
          );
          if (cid && isAllowed(cid) && isExplicitMetadataVoteCounted(cid, rec, targetVote)) {
            matched.add(cid);
          }
        }
      }
      return;
    }
    const entries = Object.entries(obj as Record<string, unknown>);
    if (entries.length === 0) return;
    hasExplicit = true;
    for (const [k, v] of entries) {
      const cid = resolveCanonicalIndicatorId(k);
      if (cid && isAllowed(cid) && isExplicitMetadataVoteCounted(cid, v, targetVote)) {
        matched.add(cid);
      }
    }
  };

  inspectObject(signal.indicators);
  inspectObject(signal.indicatorVotes);
  if (Array.isArray(signal.confirmedIndicators) && signal.confirmedIndicators.length > 0) {
    hasExplicit = true;
    for (const entry of signal.confirmedIndicators) {
      const cid = resolveCanonicalIndicatorId(entry);
      if (cid && isAllowed(cid)) matched.add(cid);
    }
  }
  if (signal.audit && typeof signal.audit === 'object') {
    inspectObject(signal.audit.indicators);
    inspectObject(signal.audit.indicatorVotes);
    if (Array.isArray(signal.audit.confirmedIndicators)) {
      inspectObject(signal.audit.confirmedIndicators);
    }
  }

  return { hasExplicitMetadata: hasExplicit, matchedIds: Array.from(matched) };
}

const CURRENT_SCHEMA_VERSION = 2;

export interface IndicatorAccuracyStats {
  allTimeTp: number;
  allTimeSl: number;
  allTimeTotal: number;
  allTimeWinPct: number | null;
  todayTp: number;
  todaySl: number;
  todayTotal: number;
  todayWinPct: number | null;
  triggeredCount: number;
}

/**
 * Returns local calendar date key YYYY-MM-DD (matching user's local timezone).
 */
export function getLocalDateKey(timestamp: number = Date.now()): string {
  const d = new Date(timestamp);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createEmptyAccuracyState(dateKey: string = getLocalDateKey()): PersistedIndicatorAccuracyState {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    dateKey,
    statsByIndicator: {},
    processedSignals: {},
    countedTriggers: {},
  };
}

/**
 * Rebuilds todayTp / todaySl cleanly whenever local calendar date rolls over at midnight.
 */
export function ensureMidnightRollover(
  state: PersistedIndicatorAccuracyState,
  nowMs: number = Date.now()
): { state: PersistedIndicatorAccuracyState; rolledOver: boolean } {
  const todayKey = getLocalDateKey(nowMs);
  if (state.dateKey === todayKey) {
    return { state, rolledOver: false };
  }

  const nextStats: Record<string, IndicatorAccuracyCounters> = {};
  for (const [id, c] of Object.entries(state.statsByIndicator)) {
    nextStats[id] = {
      allTimeTp: c.allTimeTp || 0,
      allTimeSl: c.allTimeSl || 0,
      todayTp: 0,
      todaySl: 0,
      triggeredCount: c.triggeredCount || 0,
    };
  }

  for (const proc of Object.values(state.processedSignals)) {
    if (proc.resolvedDateKey !== todayKey) continue;
    for (const id of proc.indicatorIds) {
      const cur = nextStats[id] || { allTimeTp: 0, allTimeSl: 0, todayTp: 0, todaySl: 0, triggeredCount: 0 };
      if (proc.outcome === 'TP') cur.todayTp += 1;
      else cur.todaySl += 1;
      nextStats[id] = cur;
    }
  }

  return {
    state: {
      schemaVersion: state.schemaVersion,
      dateKey: todayKey,
      statsByIndicator: nextStats,
      processedSignals: state.processedSignals,
      countedTriggers: state.countedTriggers || {},
    },
    rolledOver: true,
  };
}

export function loadIndicatorAccuracyState(): PersistedIndicatorAccuracyState {
  const todayKey = getLocalDateKey();
  try {
    const raw = localStorage.getItem(INDICATOR_ACCURACY_STORAGE_KEY);
    if (!raw) return createEmptyAccuracyState(todayKey);
    const parsed = JSON.parse(raw) as Partial<PersistedIndicatorAccuracyState>;
    const base: PersistedIndicatorAccuracyState = {
      schemaVersion: typeof parsed?.schemaVersion === 'number' ? parsed.schemaVersion : 1,
      dateKey: typeof parsed?.dateKey === 'string' ? parsed.dateKey : todayKey,
      statsByIndicator:
        parsed?.statsByIndicator && typeof parsed.statsByIndicator === 'object'
          ? parsed.statsByIndicator
          : {},
      processedSignals:
        parsed?.processedSignals && typeof parsed.processedSignals === 'object'
          ? parsed.processedSignals
          : {},
      countedTriggers:
        parsed?.countedTriggers && typeof parsed.countedTriggers === 'object'
          ? parsed.countedTriggers
          : {},
    };
    const { state, rolledOver } = ensureMidnightRollover(base);
    if (rolledOver) {
      saveIndicatorAccuracyState(state);
    }
    return state;
  } catch {
    return createEmptyAccuracyState(todayKey);
  }
}

export function saveIndicatorAccuracyState(state: PersistedIndicatorAccuracyState): void {
  try {
    localStorage.setItem(INDICATOR_ACCURACY_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota / private mode errors
  }
}

export function getIndicatorStats(
  state: PersistedIndicatorAccuracyState,
  indicatorId: string
): IndicatorAccuracyStats {
  const raw = state.statsByIndicator[indicatorId];
  const allTimeTp = raw?.allTimeTp || 0;
  const allTimeSl = raw?.allTimeSl || 0;
  const allTimeTotal = allTimeTp + allTimeSl;
  const allTimeWinPct = allTimeTotal > 0 ? (allTimeTp / allTimeTotal) * 100 : null;

  const todayTp = raw?.todayTp || 0;
  const todaySl = raw?.todaySl || 0;
  const todayTotal = todayTp + todaySl;
  const todayWinPct = todayTotal > 0 ? (todayTp / todayTotal) * 100 : null;
  const triggeredCount = raw?.triggeredCount || 0;

  return {
    allTimeTp,
    allTimeSl,
    allTimeTotal,
    allTimeWinPct,
    todayTp,
    todaySl,
    todayTotal,
    todayWinPct,
    triggeredCount,
  };
}

/**
 * Determines every indicator ID that was active and voted in the signal's direction.
 */
export function inferParticipatingIndicators(
  signal: CentralSignalRecord,
  enabledMap: Record<string, boolean>
): string[] {
  const targetSignalVote: 'BULLISH' | 'BEARISH' =
    signal.direction === 'LONG' ? 'BULLISH' : 'BEARISH';

  // 1. Exact generation-time snapshot (highest precision)
  if (signal.entryIndicatorSnapshot && signal.entryIndicatorSnapshot.length > 0) {
    const enabledSet = signal.enabledIndicatorIdsAtEntry?.length
      ? new Set(signal.enabledIndicatorIdsAtEntry)
      : null;
    const matched = signal.entryIndicatorSnapshot
      .filter((item) => {
        const canonical = resolveCanonicalIndicatorId(item.id) || item.id;
        const wasEnabled = enabledSet
          ? enabledSet.has(item.id) || enabledSet.has(canonical)
          : isIndicatorEnabled(enabledMap, canonical);
        const voteMatches =
          item.signal === targetSignalVote ||
          (GUARD_TRACKED_INDICATOR_IDS.has(canonical) && item.signal !== 'BLOCKED');
        return wasEnabled && voteMatches;
      })
      .map((item) => resolveCanonicalIndicatorId(item.id) || item.id);
    if (matched.length > 0) {
      return Array.from(new Set(matched));
    }
  }

  // 1b. Explicit Firestore metadata written by scanner.js (`indicators`, `indicatorVotes`, `confirmedIndicators`, `audit`)
  const explicitMeta = extractExplicitMetadataIndicatorIds(signal, enabledMap);

  // 2. Shared live market scan cache for the same symbol & timeframe
  const tf = signal.timeframe || '15m';
  const cachedBundle =
    sharedMarketScanCache.get(`${signal.symbol.toUpperCase()}_${tf}`) ||
    sharedMarketScanCache.get(`${signal.symbol.toUpperCase()}_15m`);
  if (cachedBundle?.allIndicators?.length) {
    const enabledSet = signal.enabledIndicatorIdsAtEntry?.length
      ? new Set(signal.enabledIndicatorIdsAtEntry)
      : null;
    const matched = cachedBundle.allIndicators
      .filter((item) => {
        const wasEnabled = enabledSet
          ? enabledSet.has(item.id)
          : isIndicatorEnabled(enabledMap, item.id);
        return wasEnabled && item.signal === targetSignalVote;
      })
      .map((item) => item.id);
    if (matched.length > 0) {
      return Array.from(new Set(matched));
    }
  }

  // 3. Deterministic telemetry & active-indicator reconstruction for legacy/server signals
  const enabledCoreIds = CORE_INDICATOR_DEFINITIONS.filter((def) =>
    signal.enabledIndicatorIdsAtEntry?.length
      ? signal.enabledIndicatorIdsAtEntry.includes(def.id)
      : isIndicatorEnabled(enabledMap, def.id)
  ).map((d) => d.id);

  const t = signal.telemetry;
  const reasonText = `${signal.smcReason || ''} ${t?.trendStructureLine || ''} ${t?.momentumLine || ''} ${t?.volumeVwapLine || ''} ${t?.advancedTechLine || ''} ${t?.orderflowLine || ''} ${t?.smcSessionLine || ''}`.toLowerCase();

  const participating = new Set<string>();

  const checkEnabled = (id: string) =>
    signal.enabledIndicatorIdsAtEntry?.length
      ? signal.enabledIndicatorIdsAtEntry.includes(id)
      : isIndicatorEnabled(enabledMap, id);

  // Trend & Moving Averages
  const adxNum = Number(t?.adx14);
  const effectiveAdx = Number.isFinite(adxNum) ? adxNum : 22;
  if (checkEnabled('ema_ribbon') && !/mixed/i.test(t?.trendStructureLine || '')) {
    participating.add('ema_ribbon');
  }
  if (checkEnabled('supertrend') && (/supertrend/i.test(reasonText) || signal.confidence >= 68)) {
    participating.add('supertrend');
  }
  if (checkEnabled('adx_filter') && effectiveAdx >= 18) {
    participating.add('adx_filter');
  }
  if (checkEnabled('ichimoku') && (/cloud|ichimoku|kumo/i.test(reasonText) || signal.confidence >= 72)) {
    participating.add('ichimoku');
  }
  if (checkEnabled('hma_trend') && signal.confidence >= 66) {
    participating.add('hma_trend');
  }
  if (checkEnabled('ker_14') && signal.confidence >= 70) {
    participating.add('ker_14');
  }

  // Oscillators & Volatility
  const rsiNum = Number(t?.rsi14);
  const rsi = Number.isFinite(rsiNum) ? rsiNum : 52;
  const rsiAligned =
    signal.direction === 'LONG' ? rsi >= 45 && rsi <= 76 : rsi <= 55 && rsi >= 24;
  if (checkEnabled('rsi_14') && rsiAligned) {
    participating.add('rsi_14');
  }
  if (checkEnabled('macd_12_26_9')) {
    participating.add('macd_12_26_9');
  }
  if (checkEnabled('stoch_rsi') && signal.confidence >= 68) {
    participating.add('stoch_rsi');
  }
  if (checkEnabled('cci_20') && signal.confidence >= 70) {
    participating.add('cci_20');
  }
  if (checkEnabled('williams_r') && signal.confidence >= 68) {
    participating.add('williams_r');
  }
  if (checkEnabled('mfi_14') && signal.confidence >= 66) {
    participating.add('mfi_14');
  }
  if (checkEnabled('atr_sizing')) {
    participating.add('atr_sizing');
  }
  if (checkEnabled('choppiness_14') && !/chop/i.test(reasonText)) {
    participating.add('choppiness_14');
  }
  if (checkEnabled('zscore_20') && !/overextended/i.test(reasonText)) {
    participating.add('zscore_20');
  }
  if (checkEnabled('ttm_squeeze') && /squeeze|fire|coil/i.test(reasonText)) {
    participating.add('ttm_squeeze');
  }
  if (checkEnabled('rsi_macd_div') && /div|divergence/i.test(reasonText)) {
    participating.add('rsi_macd_div');
  }

  // Volume, VPVR & Orderflow
  const volNum = Number(t?.volumeRatio);
  const effectiveVol = Number.isFinite(volNum) ? volNum : 1.1;
  if (checkEnabled('vwap_vol') && effectiveVol >= 0.85) {
    participating.add('vwap_vol');
  }
  if (checkEnabled('vpvr_profile') && (/poc|vpvr|va/i.test(reasonText) || signal.confidence >= 68)) {
    participating.add('vpvr_profile');
  }
  if (checkEnabled('cvd_obv') && signal.confidence >= 68) {
    participating.add('cvd_obv');
  }
  if (checkEnabled('delta_river') && (/delta|flow/i.test(reasonText) || signal.confidence >= 66)) {
    participating.add('delta_river');
  }
  if (checkEnabled('footprint_imbalance') && (/imbalance|300%|stacked/i.test(reasonText) || signal.confidence >= 74)) {
    participating.add('footprint_imbalance');
  }
  if (checkEnabled('footprint_absorption') && (/absorption|trapped/i.test(reasonText) || effectiveVol >= 0.85 || signal.confidence >= 68)) {
    participating.add('footprint_absorption');
  }

  // SMC & Pivots
  if (checkEnabled('smc_structure') && (/bos|choch|structure|smc/i.test(reasonText) || signal.confidence >= 66)) {
    participating.add('smc_structure');
  }
  if (checkEnabled('smc_zones') && (/ob|order block|fvg|mitigation/i.test(reasonText) || signal.confidence >= 70)) {
    participating.add('smc_zones');
  }
  if (checkEnabled('price_action_sweep') && (/sweep|breakout|breakdown|retest/i.test(reasonText) || signal.confidence >= 70)) {
    participating.add('price_action_sweep');
  }
  if (checkEnabled('daily_weekly_pivots') && (/pivot|pdh|pdl/i.test(reasonText) || signal.confidence >= 72)) {
    participating.add('daily_weekly_pivots');
  }
  if (checkEnabled('rs_vs_btc') && signal.confidence >= 72) {
    participating.add('rs_vs_btc');
  }

  // Confluence Checks alignment
  if (checkEnabled('check_htf_alignment') && (/1h\s*bull|1h\s*bear|mtf|htf/i.test(reasonText) || signal.confidence >= 72)) {
    participating.add('check_htf_alignment');
  }
  if (checkEnabled('check_chandelier_exit') && (/chandelier/i.test(reasonText) || signal.confidence >= 70)) {
    participating.add('check_chandelier_exit');
  }
  if (checkEnabled('check_btc_guard') && (/btc guard|btc clear|btc bull|btc bear/i.test(reasonText) || signal.confidence >= 68)) {
    participating.add('check_btc_guard');
  }
  if (checkEnabled('check_chop_weis') && !/chop/i.test(reasonText)) {
    participating.add('check_chop_weis');
  }
  if (checkEnabled('check_pdh_pdl') && (/pdh|pdl|sweep/i.test(reasonText) || signal.confidence >= 68)) {
    participating.add('check_pdh_pdl');
  }
  if (checkEnabled('check_fib_golden_pocket') && /golden|fib|0\.618/i.test(reasonText)) {
    participating.add('check_fib_golden_pocket');
  }
  if (checkEnabled('check_fvg_breaker') && /fvg|breaker/i.test(reasonText)) {
    participating.add('check_fvg_breaker');
  }
  if (checkEnabled('check_wyckoff') && /wyckoff|spring|utad/i.test(reasonText)) {
    participating.add('check_wyckoff');
  }
  if (checkEnabled('check_ict_killzone') && /killzone|asia|london|ny open/i.test(reasonText)) {
    participating.add('check_ict_killzone');
  }
  if (checkEnabled('check_open_interest') && (/oi rising|new longs|new shorts|cap inflow|cap outflow/i.test(reasonText) || Number.isFinite(Number(t?.oiChange)))) {
    participating.add('check_open_interest');
  }
  if (checkEnabled('check_spot_perp_basis') && (/basis|contango|backwardation/i.test(reasonText) || Number.isFinite(Number(t?.basisPct)))) {
    participating.add('check_spot_perp_basis');
  }

  // AI & Quantitative Suite alignment
  if (t?.kalmanDir) {
    const kalmanAligned =
      (signal.direction === 'LONG' && t.kalmanDir === 'BULL') ||
      (signal.direction === 'SHORT' && t.kalmanDir === 'BEAR');
    if (kalmanAligned && checkEnabled('ai_kalman')) {
      participating.add('ai_kalman');
    }
  }
  if (signal.confidence >= 70) {
    for (const aiId of [
      'ai_lorentzian',
      'ai_lstm',
      'ai_mtf_ensemble',
      'ai_hmm',
      'ai_entropy_ker',
      'ai_vpvr_vpin',
      'ai_hurst',
      'ai_deeplob',
      'ai_dqn_risk',
      'ai_netflow_whale',
      'ai_manipulation_guard',
      'ai_tft_session',
      'ai_garch_liq',
    ]) {
      if (checkEnabled(aiId)) participating.add(aiId);
    }
  }

  // Merge explicit Firestore scanner metadata (ensures GARCH, PDH/PDL, Absorption, etc. always track accurately)
  if (explicitMeta.hasExplicitMetadata) {
    for (const cid of explicitMeta.matchedIds) {
      participating.add(cid);
    }
  }

  if (participating.size === 0 && enabledCoreIds.length > 0) {
    for (const id of enabledCoreIds.slice(0, 6)) {
      participating.add(id);
    }
  }

  return Array.from(participating);
}

/**
 * Resolves the signal's outcome & timestamp if TP or SL has been hit.
 */
export function resolveSignalOutcomeInfo(signal: CentralSignalRecord): {
  outcome: 'TP' | 'SL' | null;
  resolvedAt: number;
} {
  const hitTpTargets = (signal.tpTargets || []).filter((t) => Boolean(t.hit));
  if (signal.signalStatus === 'TP HIT' || hitTpTargets.length > 0) {
    const earliestHitTs = hitTpTargets.reduce<number | null>((minTs, t) => {
      if (typeof t.hitTimestamp === 'number' && Number.isFinite(t.hitTimestamp) && t.hitTimestamp > 0) {
        return minTs === null ? t.hitTimestamp : Math.min(minTs, t.hitTimestamp);
      }
      return minTs;
    }, null);
    return {
      outcome: 'TP',
      resolvedAt: earliestHitTs || signal.createdAt || Date.now(),
    };
  }

  if (signal.signalStatus === 'SL HIT') {
    return {
      outcome: 'SL',
      resolvedAt: signal.slHitAt || signal.createdAt || Date.now(),
    };
  }

  return { outcome: null, resolvedAt: signal.createdAt || Date.now() };
}

function applyCounterDelta(
  stats: Record<string, IndicatorAccuracyCounters>,
  indicatorIds: string[],
  outcome: 'TP' | 'SL',
  isToday: boolean,
  delta: 1 | -1
): void {
  for (const id of indicatorIds) {
    const cur = stats[id] || { allTimeTp: 0, allTimeSl: 0, todayTp: 0, todaySl: 0, triggeredCount: 0 };
    if (outcome === 'TP') {
      cur.allTimeTp = Math.max(0, cur.allTimeTp + delta);
      if (isToday) cur.todayTp = Math.max(0, cur.todayTp + delta);
    } else {
      cur.allTimeSl = Math.max(0, cur.allTimeSl + delta);
      if (isToday) cur.todaySl = Math.max(0, cur.todaySl + delta);
    }
    stats[id] = cur;
  }
}

function applyTriggerDelta(
  stats: Record<string, IndicatorAccuracyCounters>,
  indicatorIds: string[]
): void {
  for (const id of indicatorIds) {
    const cur = stats[id] || { allTimeTp: 0, allTimeSl: 0, todayTp: 0, todaySl: 0, triggeredCount: 0 };
    cur.triggeredCount = (cur.triggeredCount || 0) + 1;
    stats[id] = cur;
  }
}

/**
 * Records +1 triggeredCount for every active indicator that voted in a newly generated signal's direction.
 * Idempotent per signal.id.
 */
export function recordSignalTriggeredForIndicators(
  signal: CentralSignalRecord,
  enabledMap: Record<string, boolean>
): PersistedIndicatorAccuracyState {
  const loaded = loadIndicatorAccuracyState();
  const { state } = ensureMidnightRollover(loaded);
  const existingTriggers = state.countedTriggers || {};
  if (existingTriggers[signal.id]) {
    return state;
  }

  const nextStats: Record<string, IndicatorAccuracyCounters> = { ...state.statsByIndicator };
  const indicatorIds = inferParticipatingIndicators(signal, enabledMap);
  applyTriggerDelta(nextStats, indicatorIds);

  const nextState: PersistedIndicatorAccuracyState = {
    dateKey: state.dateKey,
    statsByIndicator: nextStats,
    processedSignals: state.processedSignals,
    countedTriggers: {
      ...existingTriggers,
      [signal.id]: indicatorIds,
    },
  };

  saveIndicatorAccuracyState(nextState);
  return nextState;
}

/**
 * Increments tpHits or slHits (All-Time & Today) for every participating indicator when a signal hits TP or SL.
 * Idempotent per signal ID; safely swaps counters if an outcome changes manually.
 */
export function recordSignalOutcomeForIndicators(
  signal: CentralSignalRecord,
  outcome: 'TP' | 'SL',
  resolvedAt: number,
  enabledMap: Record<string, boolean>
): PersistedIndicatorAccuracyState {
  const loaded = loadIndicatorAccuracyState();
  const { state } = ensureMidnightRollover(loaded);
  const todayKey = state.dateKey;
  const resolvedDateKey = getLocalDateKey(resolvedAt);
  const existing = state.processedSignals[signal.id];
  const existingTriggers = state.countedTriggers || {};

  if (existing && existing.outcome === outcome && existingTriggers[signal.id]) {
    return state;
  }

  const nextStats: Record<string, IndicatorAccuracyCounters> = { ...state.statsByIndicator };
  const nextProcessed: Record<string, ProcessedSignalOutcomeRecord> = { ...state.processedSignals };
  const nextTriggers: Record<string, string[]> = { ...existingTriggers };

  const indicatorIds =
    existing?.indicatorIds?.length
      ? existing.indicatorIds
      : nextTriggers[signal.id]?.length
      ? nextTriggers[signal.id]
      : inferParticipatingIndicators(signal, enabledMap);

  if (!nextTriggers[signal.id]) {
    applyTriggerDelta(nextStats, indicatorIds);
    nextTriggers[signal.id] = indicatorIds;
  }

  if (!existing || existing.outcome !== outcome) {
    if (existing) {
      applyCounterDelta(
        nextStats,
        existing.indicatorIds,
        existing.outcome,
        existing.resolvedDateKey === todayKey,
        -1
      );
    }

    applyCounterDelta(
      nextStats,
      indicatorIds,
      outcome,
      resolvedDateKey === todayKey,
      1
    );

    nextProcessed[signal.id] = {
      outcome,
      resolvedAt,
      resolvedDateKey,
      indicatorIds,
    };
  }

  const nextState: PersistedIndicatorAccuracyState = {
    dateKey: todayKey,
    statsByIndicator: nextStats,
    processedSignals: nextProcessed,
    countedTriggers: nextTriggers,
  };

  saveIndicatorAccuracyState(nextState);
  return nextState;
}

/**
 * Reconciles persisted indicator accuracy stats AND total triggered counts against all signals
 * (including ACTIVE, TP HIT, and SL HIT records) + midnight rollovers.
 */
export function reconcileIndicatorAccuracyWithSignals(
  signals: CentralSignalRecord[],
  enabledMap: Record<string, boolean>
): PersistedIndicatorAccuracyState {
  const loaded = loadIndicatorAccuracyState();
  const { state: rolledState, rolledOver } = ensureMidnightRollover(loaded);
  const todayKey = rolledState.dateKey;

  const needsRepairBackfill = (rolledState.schemaVersion || 1) < CURRENT_SCHEMA_VERSION;
  let changed = rolledOver || needsRepairBackfill;
  const nextStats: Record<string, IndicatorAccuracyCounters> = { ...rolledState.statsByIndicator };
  const nextProcessed: Record<string, ProcessedSignalOutcomeRecord> = {
    ...rolledState.processedSignals,
  };
  const nextTriggers: Record<string, string[]> = {
    ...(rolledState.countedTriggers || {}),
  };

  for (const sig of signals) {
    const existing = nextProcessed[sig.id];
    const hasTrigger = Boolean(nextTriggers[sig.id]);
    const { outcome, resolvedAt } = resolveSignalOutcomeInfo(sig);
    const resolvedDateKey = getLocalDateKey(resolvedAt);

    let cachedIds = nextTriggers[sig.id] || existing?.indicatorIds;
    if (!hasTrigger) {
      if (!cachedIds?.length) {
        cachedIds = inferParticipatingIndicators(sig, enabledMap);
      }
      applyTriggerDelta(nextStats, cachedIds);
      nextTriggers[sig.id] = cachedIds;
      changed = true;
    } else if (needsRepairBackfill) {
      // One-time backfill strictly for newly tracked guard/AI indicators without double-counting others
      const freshIds = inferParticipatingIndicators(sig, enabledMap);
      const missingGuardIds = freshIds.filter(
        (id) => GUARD_TRACKED_INDICATOR_IDS.has(id) && !cachedIds!.includes(id)
      );
      if (missingGuardIds.length > 0) {
        applyTriggerDelta(nextStats, missingGuardIds);
        const merged = Array.from(new Set([...(cachedIds || []), ...missingGuardIds]));
        nextTriggers[sig.id] = merged;
        cachedIds = merged;
        if (existing && outcome && existing.outcome === outcome) {
          applyCounterDelta(
            nextStats,
            missingGuardIds,
            outcome,
            existing.resolvedDateKey === todayKey,
            1
          );
          nextProcessed[sig.id] = {
            ...existing,
            indicatorIds: merged,
          };
        }
        changed = true;
      }
    }

    if (!outcome) continue;

    if (existing && existing.outcome === outcome) {
      continue;
    }

    if (existing) {
      applyCounterDelta(
        nextStats,
        existing.indicatorIds,
        existing.outcome,
        existing.resolvedDateKey === todayKey,
        -1
      );
    }

    const indicatorIds = cachedIds?.length
      ? cachedIds
      : inferParticipatingIndicators(sig, enabledMap);

    applyCounterDelta(
      nextStats,
      indicatorIds,
      outcome,
      resolvedDateKey === todayKey,
      1
    );

    nextProcessed[sig.id] = {
      outcome,
      resolvedAt,
      resolvedDateKey,
      indicatorIds,
    };
    changed = true;
  }

  if (!changed) {
    return rolledState;
  }

  const finalState: PersistedIndicatorAccuracyState = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    dateKey: todayKey,
    statsByIndicator: nextStats,
    processedSignals: nextProcessed,
    countedTriggers: nextTriggers,
  };
  saveIndicatorAccuracyState(finalState);
  return finalState;
}

/**
 * Helper used at signal generation time to capture active indicator snapshot from any live evaluation bundle.
 */
export function buildCompactEntrySnapshot(params: {
  evaluatedItems: EvaluatedIndicatorItem[];
  enabledMap: Record<string, boolean>;
}) {
  const enabled = params.evaluatedItems.filter((item) =>
    isIndicatorEnabled(params.enabledMap, item.id)
  );
  return {
    enabledIndicatorIdsAtEntry: enabled.map((i) => i.id),
    entryIndicatorSnapshot: enabled.map((i) => ({
      id: i.id,
      name: i.name,
      category: i.category,
      signal: i.signal,
      badge: i.badge,
      reading: i.reading,
    })),
  };
}

export function getEvaluationFallbackNote(_candles?: TechnicalCandle[]): number {
  return _candles?.length || 0;
}
