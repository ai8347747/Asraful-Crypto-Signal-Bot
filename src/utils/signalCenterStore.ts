import {
  InstitutionalQuantTelemetry,
  KellyPositionSizing,
  MultiTierTakeProfit,
  calculateVipSignalPackage,
  formatCalcPrice,
  roundCalcPrice,
} from './signalCalculator';
import {
  isBlockedNonCryptoSymbol,
  isVerifiedCryptoPair,
} from '../services/multiExchangeFeed';

export type TakeProfitTarget = MultiTierTakeProfit;

export interface EntryIndicatorSnapshotItem {
  id: string;
  name: string;
  category: string;
  signal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  badge: string;
  reading: string;
}

export interface CentralSignalRecord {
  id: string;
  symbol: string;
  exchange: 'Binance Futures' | 'Bybit V5' | 'Universal Multi-Exchange' | string;
  direction: 'LONG' | 'SHORT';
  confidence: number;
  entryPrice: number;
  entry?: number;
  entryStart?: number;
  entryEnd?: number;
  entryZone: string;
  recommendedLeverage: number;
  marginMode: 'ISOLATED' | 'CROSS';
  stopLoss: number;
  slPercent?: string;
  slPercentAbs?: string;
  slRoiPercent?: string;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  tpTargets: TakeProfitTarget[];
  riskRewardRatio: string;
  rrRatio?: string;
  estimatedFeesUsdt: number;
  createdAt: number;
  formattedDhakaTime?: string;
  telegramStatus: 'SENDING' | 'SENT' | 'FAILED' | 'PENDING' | 'REJECTED';
  telegramError?: string;
  messageId?: number;
  telegramMessageId?: number;
  newAlertSent?: boolean;
  tp1AlertSent?: boolean;
  tp2AlertSent?: boolean;
  beAlertSent?: boolean;
  slAlertSent?: boolean;
  signalStatus:
    | 'GENERATED'
    | 'QUALIFIED'
    | 'REJECTED'
    | 'ACTIVE'
    | 'COMPLETED'
    | 'TP HIT'
    | 'SL HIT'
    | 'SL_HIT'
    | 'CLOSED_BE'
    | 'CLOSED_BE_TP1'
    | 'TP1_SECURED'
    | 'EXPIRED';
  rejectionReason?: string;
  smcReason?: string;
  timeframe?: string;
  source?: 'CLASSIC_SCANNER' | 'LIVE_SCANNER' | 'AUTO_SCANNER' | 'CLOUD_SCANNER' | 'TEST_SIGNAL' | 'HISTORICAL';
  sizing?: KellyPositionSizing;
  telemetry?: InstitutionalQuantTelemetry;
  exchangeAvailability?: {
    binance: boolean;
    bybit: boolean;
    bitget: boolean;
    okx: boolean;
    kucoin: boolean;
  };
  priceSource?: string;
  livePriceAtSignal?: number;
  setupStatus?: 'CONFIRMED BREAKDOWN' | 'CONFIRMED BREAKOUT' | 'CONFIRMED RETEST' | 'WAIT FOR RETEST / CLOSE';
  slBasisLabel?: string;
  signalTier?: 'SNIPER' | 'HIGH_PROBABILITY';
  signalTierLabel?: string;
  slTrailedToBreakeven?: boolean;
  originalStopLoss?: number;
  tp1HitAt?: number;
  slHitAt?: number;
  slHitPrice?: number;
  slHitReasonSummary?: string;
  roiPct?: number;
  peakRoiPct?: number;
  finalRoiPct?: number;
  maxFavorableExcursionPct?: number;
  highSinceSignal?: number;
  lowSinceSignal?: number;
  tp1Hit?: boolean;
  roi10Hit?: boolean;
  roi10HitAt?: number;
  closedAt?: number;
  closedPrice?: number;
  closeReason?: string;
  timeStopTriggered?: boolean;
  timeStopAlertAt?: number;
  earlyExitReason?: string;
  enabledIndicatorIdsAtEntry?: string[];
  entryIndicatorSnapshot?: EntryIndicatorSnapshotItem[];
  indicators?: Record<string, unknown> | unknown[];
  indicatorVotes?: Record<string, unknown>;
  confirmedIndicators?: string[];
  audit?: Record<string, unknown>;
  diagnosticStatus?: string;
  adxThresholdUsed?: number;
  entryAdx?: number;
  entryPlusDI?: number;
  entryMinusDI?: number;
  entryRsi?: number;
  hit_10_pct_roi?: boolean;
  sl_hit_before_10?: boolean;
  portfolioBucket?: 'WIN_10' | 'LOSS' | 'BE_SL_HIT' | 'PENDING';
  portfolioSource?: 'trades_portfolio';
  dateKey?: string;
}

export type SignalItem = CentralSignalRecord;

export function isClosedBeTp1Status(status: unknown): boolean {
  const token = String(status ?? '').toUpperCase().replace(/[_-]+/g, ' ').trim();
  return token === 'CLOSED BE TP1' || token === 'TP1 SECURED';
}

export function isSlHitStatus(status: unknown): boolean {
  const token = String(status ?? '').toUpperCase().replace(/[_-]+/g, ' ').trim();
  return token === 'SL HIT' || token === 'SLHIT' || token === 'LOSS' || token === 'LOST' || token === 'STOPPED';
}

export function isClosedFinalSignalStatus(status: unknown, slTrailedToBreakeven: boolean = false): boolean {
  const token = String(status ?? '').toUpperCase().replace(/[_-]+/g, ' ').trim();
  if (isClosedBeTp1Status(token) || isSlHitStatus(token)) return true;
  if (token === 'CLOSED BE' || token === 'BE SL HIT') return true;
  if (token === 'EXPIRED' || token === 'REJECTED') return true;
  if (token === 'COMPLETED' && !slTrailedToBreakeven) return true;
  return false;
}

/**
 * Single Source of Truth price formatter used identically in both
 * Signal Center cards and Telegram messages so digits match 100%.
 */
export function formatSignalPrice(price: number): string {
  return formatCalcPrice(price);
}

export function roundSignalPrice(price: number): number {
  return roundCalcPrice(price);
}

export function formatDhakaTimestamp(timestamp: number): {
  dateStr: string;
  timeStr: string;
  msTimeStr: string;
  shortTimeStr: string;
  formatted: string;
} {
  const ms = String(Math.abs(Math.floor(timestamp)) % 1000).padStart(3, '0');
  try {
    const date = new Date(timestamp);
    const dateStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date);

    const timeStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(date);

    const msTimeStr = timeStr.replace(/(\s?[AP]M)$/i, `.${ms}$1`);

    const shortTimeStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(date);

    return { dateStr, timeStr, msTimeStr, shortTimeStr, formatted: `${dateStr} • ${msTimeStr}` };
  } catch {
    const d = new Date(timestamp);
    const timeStr = d.toLocaleTimeString();
    const msTimeStr = timeStr.replace(/(\s?[AP]M)?$/i, `.${ms}$1`);
    return {
      dateStr: d.toLocaleDateString(),
      timeStr,
      msTimeStr,
      shortTimeStr: timeStr,
      formatted: `${d.toLocaleDateString()} • ${msTimeStr}`,
    };
  }
}

export function getSignalFormattedDhakaTime(signal: CentralSignalRecord): string {
  return signal.formattedDhakaTime || formatDhakaTimestamp(signal.createdAt).formatted;
}

export function getRelativeTime(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins} mins ago`;
  if (diffHours < 24) return `${diffHours} hours ago`;
  return `${diffDays} days ago`;
}

export function normalizeSignalRecord(sig: CentralSignalRecord): CentralSignalRecord {
  const entry = Number.isFinite(sig.entryPrice) && sig.entryPrice > 0 ? sig.entryPrice : (sig.entry ?? 100);
  const formattedDhakaTime = sig.formattedDhakaTime || formatDhakaTimestamp(sig.createdAt).formatted;
  const timeframe = sig.timeframe || '15m';
  const smcReason =
    sig.smcReason ||
    (sig.direction === 'LONG'
      ? 'Bullish SMC Structure + Order Block Confluence'
      : 'Bearish SMC Structure + FVG Mitigation');

  const needsVipUpgrade =
    !sig.sizing ||
    !sig.telemetry ||
    !sig.slPercent ||
    !sig.slRoiPercent ||
    sig.entryStart === undefined ||
    sig.entryEnd === undefined ||
    !sig.tpTargets ||
    sig.tpTargets.length < 8 ||
    !sig.tpTargets[0]?.tier;

  if (needsVipUpgrade) {
    const vip = calculateVipSignalPackage({
      symbol: sig.symbol,
      direction: sig.direction,
      currentPrice: entry,
      confidence: sig.confidence,
      leverage: sig.recommendedLeverage || 10,
      accountBalance: sig.sizing?.accountBalance ?? 10000,
      riskPercent: sig.sizing?.riskPercent ?? 2,
    });

    const hasCustomSl = Number.isFinite(sig.stopLoss) && sig.stopLoss > 0;
    const effectiveStopLoss = sig.slTrailedToBreakeven
      ? sig.stopLoss
      : hasCustomSl
      ? sig.stopLoss
      : vip.stopLoss;
    const effectiveLeverage = sig.recommendedLeverage || vip.leverage;
    const slDistAbs = Math.abs(entry - effectiveStopLoss) / Math.max(entry, 1e-9) * 100;
    const computedSlPercent = sig.slTrailedToBreakeven ? '0.00' : `-${slDistAbs.toFixed(2)}`;
    const computedSlPercentAbs = sig.slTrailedToBreakeven ? '0.00' : slDistAbs.toFixed(2);
    const computedSlRoi = sig.slTrailedToBreakeven ? '0.0' : `-${(slDistAbs * effectiveLeverage).toFixed(1)}`;

    const hitMap = new Map((sig.tpTargets || []).map((t) => [t.level, t.hit]));
    const upgradedTargets = vip.tpTargets.map((t, index) => {
      let preservedPrice = t.price;
      if (index === 0 && Number.isFinite(sig.tp1) && (sig.tp1 ?? 0) > 0) preservedPrice = sig.tp1!;
      if (index === 1 && Number.isFinite(sig.tp2) && (sig.tp2 ?? 0) > 0) preservedPrice = sig.tp2!;
      if (index === 2 && Number.isFinite(sig.tp3) && (sig.tp3 ?? 0) > 0) preservedPrice = sig.tp3!;
      const pctMove = (Math.abs(preservedPrice - entry) / Math.max(entry, 1e-9)) * 100;
      const roiPct = (pctMove - 0.10) * effectiveLeverage;
      return {
        ...t,
        price: preservedPrice,
        percent: `${pctMove.toFixed(2)}%`,
        roiPercent: `${roiPct.toFixed(1)}%`,
        hit: hitMap.get(t.level) ?? (index === 0 && sig.signalStatus === 'TP HIT'),
      };
    });

    return {
      ...sig,
      roi10Hit:
        Boolean(sig.roi10Hit) ||
        Boolean((sig as { roi_10_hit?: unknown }).roi_10_hit) ||
        Boolean(sig.tp1Hit) ||
        Boolean(sig.tp1HitAt) ||
        sig.signalStatus === 'TP HIT' ||
        isClosedBeTp1Status(sig.signalStatus),
      roi10HitAt:
        typeof sig.roi10HitAt === 'number' && Number.isFinite(sig.roi10HitAt) && sig.roi10HitAt > 0
          ? sig.roi10HitAt
          : sig.tp1HitAt,
      livePriceAtSignal: sig.livePriceAtSignal ?? entry,
      setupStatus: sig.setupStatus ?? vip.setupStatus,
      slBasisLabel: sig.slBasisLabel ?? vip.slBasisLabel,
      entryPrice: vip.entryPrice,
      entry: vip.entryPrice,
      entryStart: vip.entryStart,
      entryEnd: vip.entryEnd,
      entryZone: vip.entryZone,
      recommendedLeverage: effectiveLeverage,
      marginMode: sig.marginMode || vip.marginMode,
      stopLoss: effectiveStopLoss,
      slPercent: sig.slPercent ?? computedSlPercent,
      slPercentAbs: sig.slPercentAbs ?? computedSlPercentAbs,
      slRoiPercent: sig.slRoiPercent ?? computedSlRoi,
      tp1: upgradedTargets[0].price,
      tp2: upgradedTargets[1].price,
      tp3: upgradedTargets[2].price,
      tpTargets: upgradedTargets,
      riskRewardRatio: sig.riskRewardRatio || vip.sizing.rrRatio,
      rrRatio: sig.rrRatio || sig.riskRewardRatio || vip.sizing.rrRatio,
      formattedDhakaTime,
      timeframe,
      smcReason,
      sizing: vip.sizing,
      telemetry: vip.telemetry,
    };
  }

  const cleanAmp = (s?: string) => (typeof s === 'string' ? s.replace(/&amp;/g, '&') : s);

  const normalizedTelemetry = sig.telemetry
    ? {
        ...sig.telemetry,
        trendStructureLine: cleanAmp(sig.telemetry.trendStructureLine),
        momentumLine: cleanAmp(sig.telemetry.momentumLine),
        volumeVwapLine: cleanAmp(sig.telemetry.volumeVwapLine),
        advancedTechLine: cleanAmp(sig.telemetry.advancedTechLine),
        orderflowLine: cleanAmp(sig.telemetry.orderflowLine),
        smcSessionLine: cleanAmp(sig.telemetry.smcSessionLine),
        newsMacroLine: cleanAmp(sig.telemetry.newsMacroLine),
        kalmanDir: (
          sig.telemetry.kalmanDir === 'BULL' || (sig.telemetry.kalmanDir as string) === 'UP'
            ? 'BULL'
            : sig.telemetry.kalmanDir === 'BEAR' || (sig.telemetry.kalmanDir as string) === 'DOWN'
            ? 'BEAR'
            : sig.direction === 'LONG'
            ? 'BULL'
            : 'BEAR'
        ) as 'BULL' | 'BEAR',
      }
    : undefined;

  const defaultExchanges = sig.exchangeAvailability || {
    binance: true,
    bybit: true,
    bitget: true,
    okx: true,
    kucoin: true,
  };

  return {
    ...sig,
    roi10Hit:
      Boolean(sig.roi10Hit) ||
      Boolean((sig as { roi_10_hit?: unknown }).roi_10_hit) ||
      Boolean(sig.tp1Hit) ||
      Boolean(sig.tp1HitAt) ||
      sig.signalStatus === 'TP HIT' ||
      isClosedBeTp1Status(sig.signalStatus),
    roi10HitAt:
      typeof sig.roi10HitAt === 'number' && Number.isFinite(sig.roi10HitAt) && sig.roi10HitAt > 0
        ? sig.roi10HitAt
        : sig.tp1HitAt,
    entryPrice: entry,
    entry,
    tp1: sig.tpTargets[0]?.price ?? sig.tp1 ?? entry,
    tp2: sig.tpTargets[1]?.price ?? sig.tp2 ?? entry,
    tp3: sig.tpTargets[2]?.price ?? sig.tp3 ?? entry,
    riskRewardRatio: sig.riskRewardRatio || sig.sizing?.rrRatio || '1:2.50',
    rrRatio: sig.rrRatio || sig.riskRewardRatio || sig.sizing?.rrRatio || '1:2.50',
    formattedDhakaTime,
    timeframe,
    smcReason: cleanAmp(smcReason),
    telemetry: normalizedTelemetry,
    exchangeAvailability: defaultExchanges,
    priceSource: sig.priceSource || 'Live Verified',
  };
}

export const CANONICAL_SIGNALS_STORAGE_KEY = 'asraful_crypto_signals_v1';
const LEGACY_VIP_STORAGE_KEY = 'asraful_vip_signals_v1';
const LEGACY_ALL_STORAGE_KEY = 'asraful_all_signals_v1';
export const MAX_PERSISTED_SIGNALS = 2000;

const STALE_HARDCODED_FALLBACK_PRICES = [46700, 46701, 46640, 46687, 46458];

function isStaleHardcodedFallbackPrice(price: number): boolean {
  return STALE_HARDCODED_FALLBACK_PRICES.some((stale) => Math.abs(price - stale) < 0.75);
}

/**
 * Purges ONLY blocked/non-crypto tickers (e.g. CLUSDT), synthetic HISTORICAL seeds,
 * invalid/zero prices, and stale hardcoded ~46,700 fallback prices—preserving all genuine user signals.
 */
export function purgeUnverifiedSignals(records: CentralSignalRecord[]): CentralSignalRecord[] {
  const seenIds = new Set<string>();
  const valid: CentralSignalRecord[] = [];
  for (const item of records) {
    if (!item || !item.symbol) continue;
    if (item.source === 'HISTORICAL') continue;
    if (isBlockedNonCryptoSymbol(item.symbol)) continue;
    if (!Number.isFinite(item.entryPrice) || item.entryPrice <= 0) continue;
    if (isStaleHardcodedFallbackPrice(item.entryPrice)) continue;
    const dedupId = item.id || `${item.symbol}_${item.createdAt}`;
    if (seenIds.has(dedupId)) continue;
    seenIds.add(dedupId);
    valid.push(item);
  }
  return valid;
}

export function loadPersistedSignals(): CentralSignalRecord[] {
  try {
    const rawPrimary = localStorage.getItem(CANONICAL_SIGNALS_STORAGE_KEY);
    const rawLegacyVip = localStorage.getItem(LEGACY_VIP_STORAGE_KEY);
    const rawLegacyAll = localStorage.getItem(LEGACY_ALL_STORAGE_KEY);

    const parsedCollections: CentralSignalRecord[] = [];
    for (const raw of [rawPrimary, rawLegacyVip, rawLegacyAll]) {
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsedCollections.push(...parsed);
        }
      } catch {
        // Ignore malformed legacy slice
      }
    }

    if (parsedCollections.length > 0) {
      const cleaned = purgeUnverifiedSignals(parsedCollections);
      const normalized = cleaned
        .map((item: CentralSignalRecord) => normalizeSignalRecord(item))
        .sort((a, b) => b.createdAt - a.createdAt);
      savePersistedSignals(normalized);
      return normalized;
    }
  } catch (e) {
    console.error('Failed to load persisted signals:', e);
  }

  // Zero hardcoded fake fallback signals — start cleanly at 0 until real live signals trigger
  return [];
}

export function savePersistedSignals(records: CentralSignalRecord[]): void {
  try {
    const sorted = purgeUnverifiedSignals([...records])
      .map(normalizeSignalRecord)
      .sort((a, b) => b.createdAt - a.createdAt);
    const boundedForCache = sorted.slice(0, MAX_PERSISTED_SIGNALS);
    try {
      localStorage.setItem(CANONICAL_SIGNALS_STORAGE_KEY, JSON.stringify(boundedForCache));
    } catch {
      // Fallback if browser localStorage quota is nearly full: shrink local cache only (Firestore retains all records)
      const fallbackSlice = boundedForCache.slice(0, 300);
      localStorage.setItem(CANONICAL_SIGNALS_STORAGE_KEY, JSON.stringify(fallbackSlice));
    }
  } catch (e) {
    console.error('Failed to persist signals:', e);
  }
}

export function clearPersistedSignals(): void {
  try {
    localStorage.removeItem(CANONICAL_SIGNALS_STORAGE_KEY);
    localStorage.removeItem(LEGACY_VIP_STORAGE_KEY);
    localStorage.removeItem(LEGACY_ALL_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function exportSignalsHistoryJson(records: CentralSignalRecord[]): string {
  const cleaned = purgeUnverifiedSignals(records)
    .map(normalizeSignalRecord)
    .sort((a, b) => b.createdAt - a.createdAt);
  return JSON.stringify(
    {
      app: 'Asraful Crypto Signal',
      version: 1,
      exportedAt: new Date().toISOString(),
      count: cleaned.length,
      signals: cleaned,
    },
    null,
    2
  );
}

export function parseAndRestoreSignalsJson(
  rawText: string,
  existingRecords: CentralSignalRecord[] = []
): { importedCount: number; merged: CentralSignalRecord[]; error?: string } {
  try {
    const parsed = JSON.parse(rawText);
    const list: unknown = Array.isArray(parsed) ? parsed : parsed?.signals;
    if (!Array.isArray(list)) {
      return {
        importedCount: 0,
        merged: existingRecords,
        error: 'Invalid backup file: expected an array of signals.',
      };
    }

    const incoming = purgeUnverifiedSignals(list as CentralSignalRecord[]).map(normalizeSignalRecord);
    const mergedMap = new Map<string, CentralSignalRecord>();
    for (const r of existingRecords) {
      mergedMap.set(r.id, r);
    }
    for (const r of incoming) {
      mergedMap.set(r.id, r);
    }

    const merged = Array.from(mergedMap.values()).sort((a, b) => b.createdAt - a.createdAt);
    savePersistedSignals(merged);
    return { importedCount: incoming.length, merged };
  } catch (err: any) {
    return {
      importedCount: 0,
      merged: existingRecords,
      error: err?.message || 'Unable to parse JSON backup file.',
    };
  }
}

/**
 * Synchronously prepends or updates a signal at index [0] in localStorage (asraful_crypto_signals_v1)
 * without waiting for React state reconciliation, while rejecting non-crypto/unverified tickers.
 */
export function upsertSignalInStorageSync(record: CentralSignalRecord): CentralSignalRecord {
  const normalized = normalizeSignalRecord(record);
  if (isBlockedNonCryptoSymbol(normalized.symbol) || !isVerifiedCryptoPair(normalized.symbol)) {
    return normalized;
  }
  try {
    const raw =
      localStorage.getItem(CANONICAL_SIGNALS_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_VIP_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_ALL_STORAGE_KEY);
    const existing: CentralSignalRecord[] = purgeUnverifiedSignals(raw ? JSON.parse(raw) : []);
    const idx = existing.findIndex((s) => s.id === normalized.id);
    if (idx >= 0) {
      existing[idx] = normalized;
    } else {
      const effectiveStatus = normalized.setupStatus || normalized.telemetry?.setupStatus;
      if (effectiveStatus === 'WAIT FOR RETEST / CLOSE') {
        return normalized;
      }
      existing.unshift(normalized);
    }
    savePersistedSignals(existing);
  } catch {
    // Ignore storage error
  }
  return normalized;
}

/**
 * Non-destructively merges incoming signal records into the existing top-level store keyed by `id`.
 * - Never overwrites populated state with an empty transient array or partial batch response.
 * - Never drops existing signals missing from an incoming payload.
 * - Monotonically latches `roi10Hit`, `tp1Hit`, `slTrailedToBreakeven`, `peakRoiPct`,
 *   `maxFavorableExcursionPct`, and resolved statuses so +10% ROI wins never revert on later SL/BE.
 */
export function mergeSignalsById(
  prev: CentralSignalRecord[],
  incoming: CentralSignalRecord[]
): CentralSignalRecord[] {
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return prev;
  }

  const map = new Map<string, CentralSignalRecord>();
  for (const existing of prev) {
    if (existing && existing.id) {
      map.set(existing.id, existing);
    }
  }

  const isTerminalStatus = (status: CentralSignalRecord['signalStatus'], beActive: boolean): boolean =>
    status === 'TP HIT' ||
    isSlHitStatus(status) ||
    isClosedBeTp1Status(status) ||
    status === 'EXPIRED' ||
    status === 'REJECTED' ||
    (status === 'COMPLETED' && !beActive);

  for (const rawInc of incoming) {
    if (!rawInc || !rawInc.id) continue;
    const inc = normalizeSignalRecord(rawInc);
    const existing = map.get(inc.id);

    if (!existing) {
      map.set(inc.id, inc);
      continue;
    }

    const incIsPortfolioAuth = inc.portfolioSource === 'trades_portfolio';
    const existingIsPortfolioAuth = existing.portfolioSource === 'trades_portfolio';

    const beActive = incIsPortfolioAuth
      ? inc.portfolioBucket === 'BE_SL_HIT'
      : Boolean(existing.slTrailedToBreakeven || inc.slTrailedToBreakeven);
    const rawExistingStatus =
      existing.signalStatus === 'COMPLETED' && beActive ? 'ACTIVE' : existing.signalStatus;
    const rawIncomingStatus =
      inc.signalStatus === 'COMPLETED' && beActive ? 'ACTIVE' : inc.signalStatus;

    const existingTerminal = isTerminalStatus(rawExistingStatus, beActive);
    const incomingTerminal = isTerminalStatus(rawIncomingStatus, beActive);

    const resolvedStatus: CentralSignalRecord['signalStatus'] = incIsPortfolioAuth
      ? rawIncomingStatus
      : existingIsPortfolioAuth && !incomingTerminal
      ? rawExistingStatus
      : incomingTerminal
      ? isClosedBeTp1Status(rawExistingStatus) && isSlHitStatus(rawIncomingStatus)
        ? rawExistingStatus
        : rawIncomingStatus
      : existingTerminal
      ? rawExistingStatus
      : rawIncomingStatus;

    const mergedPeakRoi = Math.max(
      Number(existing.peakRoiPct) || 0,
      Number(inc.peakRoiPct) || 0
    );
    const mergedMfe = Math.max(
      Number(existing.maxFavorableExcursionPct) || 0,
      Number(inc.maxFavorableExcursionPct) || 0
    );
    const mergedTp1Hit = incIsPortfolioAuth
      ? inc.portfolioBucket === 'WIN_10' || inc.hit_10_pct_roi === true
      : Boolean(
          existing.tp1Hit ||
            inc.tp1Hit ||
            resolvedStatus === 'TP HIT' ||
            isClosedBeTp1Status(resolvedStatus)
        );
    const mergedRoi10Hit = incIsPortfolioAuth
      ? inc.portfolioBucket === 'WIN_10' || inc.hit_10_pct_roi === true
      : Boolean(
          existing.roi10Hit ||
            inc.roi10Hit ||
            mergedTp1Hit
        );

    const earliestPositive = (a?: number, b?: number): number | undefined => {
      const va = typeof a === 'number' && Number.isFinite(a) && a > 0 ? a : undefined;
      const vb = typeof b === 'number' && Number.isFinite(b) && b > 0 ? b : undefined;
      if (va !== undefined && vb !== undefined) return Math.min(va, vb);
      return va ?? vb;
    };

    const mergedTpTargets =
      existing.tpTargets && existing.tpTargets.length >= 8
        ? existing.tpTargets.map((t, idx) => {
            const incMatch = inc.tpTargets?.find((it) => it.level === t.level);
            const hit =
              Boolean(t.hit) ||
              Boolean(incMatch?.hit) ||
              (idx === 0 && (mergedTp1Hit || resolvedStatus === 'TP HIT' || isClosedBeTp1Status(resolvedStatus)));
            return hit && !t.hit
              ? { ...t, hit: true, hitTimestamp: incMatch?.hitTimestamp ?? inc.tp1HitAt ?? Date.now() }
              : t;
          })
        : inc.tpTargets;

    const highCandidates = [
      Number(existing.highSinceSignal) || 0,
      Number(inc.highSinceSignal) || 0,
    ].filter((n) => Number.isFinite(n) && n > 0);
    const lowCandidates = [
      Number(existing.lowSinceSignal) || 0,
      Number(inc.lowSinceSignal) || 0,
    ].filter((n) => Number.isFinite(n) && n > 0);

    const merged = normalizeSignalRecord({
      ...existing,
      ...inc,
      signalStatus: resolvedStatus,
      tpTargets: mergedTpTargets,
      tp1Hit: mergedTp1Hit,
      tp1HitAt: earliestPositive(existing.tp1HitAt, inc.tp1HitAt),
      roi10Hit: mergedRoi10Hit,
      roi10HitAt: earliestPositive(existing.roi10HitAt, inc.roi10HitAt ?? existing.tp1HitAt ?? inc.tp1HitAt),
      slTrailedToBreakeven: beActive,
      stopLoss: beActive ? (inc.slTrailedToBreakeven ? inc.stopLoss : existing.stopLoss) : (inc.stopLoss || existing.stopLoss),
      originalStopLoss: existing.originalStopLoss ?? inc.originalStopLoss,
      slHitAt: inc.slHitAt ?? existing.slHitAt,
      slHitPrice: inc.slHitPrice ?? existing.slHitPrice,
      slHitReasonSummary: inc.slHitReasonSummary ?? existing.slHitReasonSummary,
      closedAt: inc.closedAt ?? existing.closedAt,
      closedPrice: inc.closedPrice ?? existing.closedPrice,
      closeReason: inc.closeReason ?? existing.closeReason,
      finalRoiPct: inc.finalRoiPct ?? existing.finalRoiPct,
      roiPct: inc.roiPct ?? existing.roiPct,
      peakRoiPct: mergedPeakRoi > 0 ? mergedPeakRoi : undefined,
      maxFavorableExcursionPct: mergedMfe > 0 ? mergedMfe : undefined,
      highSinceSignal: highCandidates.length > 0 ? Math.max(...highCandidates) : undefined,
      lowSinceSignal: lowCandidates.length > 0 ? Math.min(...lowCandidates) : undefined,
      telegramStatus:
        existing.telegramStatus === 'SENT' ||
        inc.telegramStatus === 'SENT' ||
        existing.newAlertSent ||
        inc.newAlertSent ||
        Boolean(inc.telegramMessageId ?? existing.telegramMessageId ?? inc.messageId ?? existing.messageId)
          ? 'SENT'
          : inc.telegramStatus || existing.telegramStatus || 'PENDING',
      telegramMessageId: inc.telegramMessageId ?? existing.telegramMessageId,
      messageId: inc.messageId ?? inc.telegramMessageId ?? existing.messageId,
      newAlertSent: Boolean(existing.newAlertSent || inc.newAlertSent),
      tp1AlertSent: Boolean(existing.tp1AlertSent || inc.tp1AlertSent),
      tp2AlertSent: Boolean(existing.tp2AlertSent || inc.tp2AlertSent),
      beAlertSent: Boolean(existing.beAlertSent || inc.beAlertSent),
      slAlertSent: Boolean(existing.slAlertSent || inc.slAlertSent),
      sizing: existing.sizing ?? inc.sizing,
      telemetry: existing.telemetry ?? inc.telemetry,
    });

    map.set(inc.id, merged);
  }

  return Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Returns an empty array (zero fake/pre-seeded historical signals on fresh startup).
 */
export function getInitialSignalCenterDataset(): CentralSignalRecord[] {
  return [];
}
