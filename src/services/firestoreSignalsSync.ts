import { CentralSignalRecord, normalizeSignalRecord } from '../utils/signalCenterStore';
import {
  fetchSignalsFromSupabase,
  subscribeSignalsRealtime,
} from './supabaseSync';

const PENDING_SYNC_STORAGE_KEY = 'asraful_pending_firestore_sync_v1';

export interface FirestoreSignalsSnapshot {
  signals: CentralSignalRecord[];
  fromCache: boolean;
}

export interface FirestoreSyncFailure {
  code: string;
  message: string;
  path: string;
}

export function sanitizeSignalDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (cleaned.length >= 2) return cleaned;
  return `sig_${cleaned || Date.now()}`;
}

export function getPendingSignalIds(): Set<string> {
  return new Set<string>();
}

export function getPendingDeletedIds(): Set<string> {
  return new Set<string>();
}

export function getPendingSignalSyncCount(): number {
  return 0;
}

export function clearPendingSyncStore(): void {
  try {
    localStorage.removeItem(PENDING_SYNC_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function parseFirestoreEpochMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Convert 10-digit Unix epoch seconds to milliseconds
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    return null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof value === 'object') {
    const obj = value as {
      toMillis?: () => number;
      seconds?: unknown;
      _seconds?: unknown;
      nanoseconds?: unknown;
      _nanoseconds?: unknown;
    };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    }
    const secsRaw = obj.seconds ?? obj._seconds;
    if (typeof secsRaw === 'number' && Number.isFinite(secsRaw) && secsRaw > 0) {
      const nanosRaw = Number(obj.nanoseconds ?? obj._nanoseconds ?? 0) || 0;
      return Math.round(secsRaw * 1000 + nanosRaw / 1e6);
    }
  }
  return null;
}

export function normalizeFirestoreSignalStatus(
  rawStatus: unknown,
  slTrailedToBreakeven: boolean = false,
  closeReason?: unknown
): CentralSignalRecord['signalStatus'] {
  const closeToken = String(closeReason ?? '')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();
  if (closeToken === 'BE SL HIT AFTER TP1' || closeToken === 'CLOSED BE TP1') {
    return 'CLOSED_BE_TP1';
  }
  if (closeToken === 'BE SL HIT' || closeToken === 'CLOSED BE') {
    return 'CLOSED_BE';
  }

  const upper = String(rawStatus ?? 'ACTIVE')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();

  if (upper === 'CLOSED BE TP1') {
    return 'CLOSED_BE_TP1';
  }
  if (upper === 'CLOSED BE' || upper === 'BE SL HIT' || upper === 'BREAK EVEN' || upper === 'BREAKEVEN') {
    return 'CLOSED_BE';
  }
  if (upper === 'TP1 SECURED') {
    return 'TP1_SECURED';
  }
  if (
    upper === 'TP HIT' ||
    upper === 'TPHIT' ||
    upper === 'TP1' ||
    upper === 'TP2' ||
    upper === 'TP3' ||
    upper === 'WIN' ||
    upper === 'WON'
  ) {
    return 'TP HIT';
  }
  if (
    upper === 'SL HIT' ||
    upper === 'SLHIT' ||
    upper === 'LOSS' ||
    upper === 'LOST' ||
    upper === 'STOPPED' ||
    upper === 'STOP LOSS'
  ) {
    return 'SL HIT';
  }
  if (
    upper === 'ACTIVE' ||
    upper === 'PENDING' ||
    upper === 'OPEN' ||
    upper === 'RUNNING' ||
    upper === 'IN PROGRESS' ||
    upper === 'LIVE' ||
    upper === ''
  ) {
    return 'ACTIVE';
  }
  if (upper === 'COMPLETED') {
    return slTrailedToBreakeven ? 'ACTIVE' : 'COMPLETED';
  }
  if (upper === 'QUALIFIED') return 'QUALIFIED';
  if (upper === 'GENERATED') return 'GENERATED';
  if (upper === 'REJECTED') return 'REJECTED';
  if (upper === 'EXPIRED' || upper === 'CLOSED') return 'EXPIRED';
  return 'ACTIVE';
}

export function mapFirestoreDocToSignal(
  docId: string,
  data: Record<string, unknown>
): CentralSignalRecord {
  const entryPrice = Number(data.entryPrice ?? data.entry) || 0;
  const rawStopLoss = Number(data.stopLoss ?? data.sl ?? data.originalStopLoss) || 0;
  const originalStopLoss = Number(data.originalStopLoss) || rawStopLoss;
  const tp1 = Number(data.tp1) || entryPrice;
  const tp2 = Number(data.tp2) || tp1;
  const tp3 = Number(data.tp3) || tp2;
  const leverage = Number(data.recommendedLeverage ?? data.leverage) || 10;

  const createdAtMs =
    parseFirestoreEpochMs(data.createdAtMs) ??
    parseFirestoreEpochMs(data.createdAt) ??
    parseFirestoreEpochMs(data.timestamp) ??
    parseFirestoreEpochMs(data.entryAt) ??
    0;

  const slTrailedToBreakeven = Boolean(data.slTrailedToBreakeven);
  const normalizedStatus = normalizeFirestoreSignalStatus(
    data.signalStatus ?? data.status,
    slTrailedToBreakeven,
    data.closeReason ?? data.close_reason
  );

  const rawDir = String(data.direction ?? data.side ?? 'LONG').toUpperCase().trim();
  const direction: 'LONG' | 'SHORT' = rawDir === 'SHORT' || rawDir === 'SELL' ? 'SHORT' : 'LONG';

  const rawTpTargets = Array.isArray(data.tpTargets) ? data.tpTargets : [];
  const rawHitLevels: number[] = Array.isArray(data.tpLevelsHit)
    ? data.tpLevelsHit.map((lvl) => Number(lvl)).filter((n) => Number.isFinite(n) && n >= 1)
    : [];

  const rawRecord: CentralSignalRecord = {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    symbol: String(data.symbol || 'BTCUSDT').toUpperCase().replace(/[^A-Z0-9]/g, ''),
    exchange: String(data.exchange || 'Binance Futures'),
    direction,
    confidence: Number(data.confidence) || 70,
    entryPrice,
    entry: entryPrice,
    entryZone: String(entryPrice || ''),
    recommendedLeverage: leverage,
    marginMode: String(data.marginMode || 'CROSS').toUpperCase() === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
    stopLoss: rawStopLoss,
    originalStopLoss: originalStopLoss > 0 ? originalStopLoss : undefined,
    tp1,
    tp2,
    tp3,
    tpTargets: rawTpTargets as CentralSignalRecord['tpTargets'],
    riskRewardRatio: String(data.riskRewardRatio || '1:1.67'),
    rrRatio: String(data.riskRewardRatio || '1:1.67'),
    estimatedFeesUsdt: 0,
    createdAt: createdAtMs,
    formattedDhakaTime:
      typeof data.formattedDhakaTime === 'string' && data.formattedDhakaTime
        ? data.formattedDhakaTime
        : undefined,
    telegramStatus:
      (String(data.telegramStatus || (data.newAlertSent ? 'SENT' : 'PENDING')).toUpperCase() as CentralSignalRecord['telegramStatus']) ||
      'PENDING',
    signalStatus: normalizedStatus,
    smcReason:
      typeof data.smcReason === 'string'
        ? data.smcReason
        : '24/7 Cloud Scanner +10% ROI Setup',
    timeframe: typeof data.timeframe === 'string' && data.timeframe ? data.timeframe : '15m',
    source:
      (data.source as CentralSignalRecord['source']) || 'CLASSIC_SCANNER',
    signalTier:
      String(data.signalTier || '').toUpperCase() === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
    slTrailedToBreakeven,
    tp1HitAt: parseFirestoreEpochMs(data.tp1HitAt) ?? undefined,
    slHitAt: parseFirestoreEpochMs(data.slHitAt) ?? undefined,
    slHitPrice:
      typeof data.slHitPrice === 'number' && Number.isFinite(data.slHitPrice)
        ? data.slHitPrice
        : undefined,
    slHitReasonSummary:
      typeof data.slHitReasonSummary === 'string' && data.slHitReasonSummary
        ? data.slHitReasonSummary
        : undefined,
    slBasisLabel: typeof data.slBasisLabel === 'string' ? data.slBasisLabel : undefined,
    livePriceAtSignal:
      typeof data.livePriceAtSignal === 'number' && Number.isFinite(data.livePriceAtSignal)
        ? data.livePriceAtSignal
        : undefined,
    roiPct:
      typeof data.roiPct === 'number' && Number.isFinite(data.roiPct)
        ? data.roiPct
        : undefined,
    peakRoiPct:
      typeof data.peakRoiPct === 'number' && Number.isFinite(data.peakRoiPct)
        ? data.peakRoiPct
        : undefined,
    finalRoiPct:
      typeof data.finalRoiPct === 'number' && Number.isFinite(data.finalRoiPct)
        ? data.finalRoiPct
        : undefined,
    maxFavorableExcursionPct:
      typeof data.maxFavorableExcursionPct === 'number' && Number.isFinite(data.maxFavorableExcursionPct)
        ? data.maxFavorableExcursionPct
        : undefined,
    highSinceSignal:
      typeof data.highSinceSignal === 'number' && Number.isFinite(data.highSinceSignal) && data.highSinceSignal > 0
        ? data.highSinceSignal
        : undefined,
    lowSinceSignal:
      typeof data.lowSinceSignal === 'number' && Number.isFinite(data.lowSinceSignal) && data.lowSinceSignal > 0
        ? data.lowSinceSignal
        : undefined,
    tp1Hit:
      Boolean(data.tp1Hit) ||
      Boolean(data.tp1HitAt) ||
      normalizedStatus === 'TP HIT' ||
      normalizedStatus === 'CLOSED_BE_TP1' ||
      normalizedStatus === 'TP1_SECURED' ||
      rawHitLevels.includes(1),
    roi10Hit:
      Boolean(data.roi10Hit) ||
      Boolean(data.roi_10_hit) ||
      Boolean(data.tp1Hit) ||
      Boolean(data.tp1HitAt) ||
      normalizedStatus === 'TP HIT' ||
      normalizedStatus === 'CLOSED_BE_TP1' ||
      normalizedStatus === 'TP1_SECURED',
    roi10HitAt:
      parseFirestoreEpochMs(data.roi10HitAt ?? data.roi_10_hit_at ?? data.tp1HitAt) ?? undefined,
    closedAt: parseFirestoreEpochMs(data.closedAt) ?? undefined,
    closedPrice:
      typeof data.closedPrice === 'number' && Number.isFinite(data.closedPrice) && data.closedPrice > 0
        ? data.closedPrice
        : undefined,
    closeReason:
      typeof data.closeReason === 'string' && data.closeReason.trim()
        ? data.closeReason.trim()
        : undefined,
    timeStopTriggered: Boolean(data.timeStopTriggered),
    timeStopAlertAt: parseFirestoreEpochMs(data.timeStopAlertAt) ?? undefined,
    earlyExitReason: typeof data.earlyExitReason === 'string' ? data.earlyExitReason : undefined,
    telegramMessageId:
      typeof data.telegramMessageId === 'number' && Number.isInteger(data.telegramMessageId) && data.telegramMessageId > 0
        ? data.telegramMessageId
        : undefined,
    messageId:
      typeof data.telegramMessageId === 'number' && Number.isInteger(data.telegramMessageId) && data.telegramMessageId > 0
        ? data.telegramMessageId
        : undefined,
    newAlertSent: Boolean(data.newAlertSent),
    tp1AlertSent: Boolean(data.tp1AlertSent),
    tp2AlertSent: Boolean(data.tp2AlertSent),
    beAlertSent: Boolean(data.beAlertSent),
    slAlertSent: Boolean(data.slAlertSent),
    enabledIndicatorIdsAtEntry: Array.isArray(data.enabledIndicatorIdsAtEntry)
      ? data.enabledIndicatorIdsAtEntry.filter((v): v is string => typeof v === 'string')
      : undefined,
    entryIndicatorSnapshot: Array.isArray(data.entryIndicatorSnapshot)
      ? (data.entryIndicatorSnapshot as CentralSignalRecord['entryIndicatorSnapshot'])
      : undefined,
    indicators:
      data.indicators && typeof data.indicators === 'object'
        ? (data.indicators as CentralSignalRecord['indicators'])
        : undefined,
    indicatorVotes:
      data.indicatorVotes && typeof data.indicatorVotes === 'object' && !Array.isArray(data.indicatorVotes)
        ? (data.indicatorVotes as Record<string, unknown>)
        : undefined,
    confirmedIndicators: Array.isArray(data.confirmedIndicators)
      ? data.confirmedIndicators.filter((v): v is string => typeof v === 'string')
      : undefined,
    audit:
      data.audit && typeof data.audit === 'object' && !Array.isArray(data.audit)
        ? (data.audit as Record<string, unknown>)
        : undefined,
    diagnosticStatus:
      typeof data.diagnosticStatus === 'string' && data.diagnosticStatus
        ? data.diagnosticStatus
        : undefined,
    adxThresholdUsed:
      typeof data.adxThresholdUsed === 'number' && Number.isFinite(data.adxThresholdUsed)
        ? data.adxThresholdUsed
        : undefined,
    entryAdx:
      typeof data.entryAdx === 'number' && Number.isFinite(data.entryAdx)
        ? data.entryAdx
        : undefined,
    entryPlusDI:
      typeof data.entryPlusDI === 'number' && Number.isFinite(data.entryPlusDI)
        ? data.entryPlusDI
        : undefined,
    entryMinusDI:
      typeof data.entryMinusDI === 'number' && Number.isFinite(data.entryMinusDI)
        ? data.entryMinusDI
        : undefined,
    entryRsi:
      typeof data.entryRsi === 'number' && Number.isFinite(data.entryRsi)
        ? data.entryRsi
        : undefined,
  };

  const hydrated = normalizeSignalRecord(rawRecord);
  const tp1HitTimestamp = parseFirestoreEpochMs(data.tp1HitAt) ?? createdAtMs;
  const tp1HitFlag =
    Boolean(data.tp1Hit) ||
    Boolean(data.tp1HitAt) ||
    normalizedStatus === 'TP HIT' ||
    normalizedStatus === 'CLOSED_BE_TP1' ||
    normalizedStatus === 'TP1_SECURED' ||
    rawHitLevels.includes(1);
  const hydratedTpTargets =
    (rawHitLevels.length > 0 || tp1HitFlag) && hydrated.tpTargets?.length
      ? hydrated.tpTargets.map((t, idx) => {
          const isHit =
            Boolean(t.hit) ||
            rawHitLevels.includes(t.level) ||
            (idx === 0 && tp1HitFlag);
          return isHit
            ? {
                ...t,
                hit: true,
                hitTimestamp: t.hitTimestamp ?? tp1HitTimestamp,
              }
            : t;
        })
      : hydrated.tpTargets;

  return {
    ...hydrated,
    entryPrice: entryPrice > 0 ? entryPrice : hydrated.entryPrice,
    entry: entryPrice > 0 ? entryPrice : hydrated.entry,
    stopLoss: rawStopLoss > 0 ? rawStopLoss : hydrated.stopLoss,
    tpTargets: hydratedTpTargets,
  };
}

export async function fetchFirestoreSignalsOnce(_opts?: {
  isAdminUser?: boolean;
  userEmail?: string | null;
  uid?: string | null;
}): Promise<FirestoreSignalsSnapshot> {
  return fetchSignalsFromSupabase(1000);
}

export function subscribeFirestoreSignals(
  _isAdminUser: boolean,
  _userEmail: string | null | undefined,
  onSignalsReceived: (snapshot: FirestoreSignalsSnapshot) => void,
  onError?: (err: FirestoreSyncFailure) => void
): () => void {
  return subscribeSignalsRealtime(
    (signals) => {
      onSignalsReceived({ signals, fromCache: false });
    },
    onError
  );
}

function computeSanitizedOutcomeFields(
  signal: CentralSignalRecord,
  existingData?: Record<string, unknown>
): Record<string, unknown> {
  const leverage = Math.min(50, Math.max(1, Math.round(signal.recommendedLeverage || 10)));
  const entry = Number(signal.entryPrice) || 0;
  const isLong = signal.direction !== 'SHORT';

  const existingOriginalSl = Number(existingData?.originalStopLoss || 0);
  const resolvedOriginalSl =
    existingOriginalSl > 0
      ? existingOriginalSl
      : typeof signal.originalStopLoss === 'number' &&
        Number.isFinite(signal.originalStopLoss) &&
        signal.originalStopLoss > 0
      ? signal.originalStopLoss
      : Number(existingData?.stopLoss || signal.stopLoss) > 0
      ? Number(existingData?.stopLoss || signal.stopLoss)
      : undefined;

  const existingHitLevels = Array.isArray(existingData?.tpLevelsHit)
    ? existingData.tpLevelsHit.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n >= 1)
    : [];
  const signalHitLevels = (signal.tpTargets || [])
    .filter((t) => Boolean(t && t.hit))
    .map((t) => Number(t.level))
    .filter((n) => Number.isFinite(n) && n >= 1);
  const mergedHitLevels = Array.from(new Set([...existingHitLevels, ...signalHitLevels]))
    .sort((a, b) => a - b)
    .slice(0, 10);
  const isBeTp1Closed =
    signal.signalStatus === 'CLOSED_BE_TP1' || signal.signalStatus === 'TP1_SECURED';
  const tp1HitResolved =
    Boolean(signal.tp1Hit) ||
    Boolean(existingData?.tp1Hit) ||
    signal.signalStatus === 'TP HIT' ||
    isBeTp1Closed ||
    mergedHitLevels.includes(1);
  if (tp1HitResolved && !mergedHitLevels.includes(1)) {
    mergedHitLevels.unshift(1);
  }

  const tp1HitTimestamp =
    parseFirestoreEpochMs(signal.tp1HitAt) ??
    parseFirestoreEpochMs(signal.tpTargets?.find((t) => t.level === 1 && t.hit)?.hitTimestamp) ??
    parseFirestoreEpochMs(existingData?.tp1HitAt);

  const slHitTimestamp = parseFirestoreEpochMs(signal.slHitAt) ?? parseFirestoreEpochMs(existingData?.slHitAt);
  const slHitPriceVal =
    typeof signal.slHitPrice === 'number' && Number.isFinite(signal.slHitPrice) && signal.slHitPrice > 0
      ? signal.slHitPrice
      : typeof existingData?.slHitPrice === 'number' && existingData.slHitPrice > 0
      ? existingData.slHitPrice
      : undefined;

  const mfeSpotPct = Math.min(
    500,
    Math.max(
      0,
      Number(
        Math.max(
          Number(existingData?.maxFavorableExcursionPct) || 0,
          Number(signal.maxFavorableExcursionPct) || 0
        ).toFixed(2)
      )
    )
  );

  let derivedRoiPct =
    typeof signal.roiPct === 'number' && Number.isFinite(signal.roiPct)
      ? signal.roiPct
      : typeof signal.livePriceAtSignal === 'number' &&
        signal.livePriceAtSignal > 0 &&
        entry > 0
      ? ((isLong ? signal.livePriceAtSignal - entry : entry - signal.livePriceAtSignal) / entry) *
        leverage *
        100
      : undefined;

  const isSlStatus = signal.signalStatus === 'SL HIT' || signal.signalStatus === 'SL_HIT';
  if (isSlStatus && slHitPriceVal && entry > 0) {
    derivedRoiPct = ((isLong ? slHitPriceVal - entry : entry - slHitPriceVal) / entry) * leverage * 100;
  } else if (
    (signal.signalStatus === 'TP HIT' || isBeTp1Closed) &&
    (derivedRoiPct === undefined || derivedRoiPct < 10)
  ) {
    const highestHitTarget = (signal.tpTargets || [])
      .filter((t) => t.hit && Number.isFinite(t.price) && t.price > 0)
      .slice(-1)[0];
    if (highestHitTarget && entry > 0) {
      derivedRoiPct =
        (Math.abs(highestHitTarget.price - entry) / entry) * leverage * 100;
    } else {
      derivedRoiPct = Math.max(10, mfeSpotPct * leverage);
    }
  }

  const finalRoiSource =
    typeof signal.finalRoiPct === 'number' && Number.isFinite(signal.finalRoiPct)
      ? signal.finalRoiPct
      : typeof existingData?.finalRoiPct === 'number' && Number.isFinite(existingData.finalRoiPct)
      ? existingData.finalRoiPct
      : isSlStatus || isBeTp1Closed
      ? derivedRoiPct
      : undefined;
  const clampedFinalRoiPct =
    typeof finalRoiSource === 'number' && Number.isFinite(finalRoiSource)
      ? Math.min(5000, Math.max(-1000, Number(finalRoiSource.toFixed(1))))
      : undefined;

  if ((isSlStatus || isBeTp1Closed) && clampedFinalRoiPct !== undefined) {
    derivedRoiPct = clampedFinalRoiPct;
  }

  const clampedRoiPct =
    typeof derivedRoiPct === 'number' && Number.isFinite(derivedRoiPct)
      ? Math.min(5000, Math.max(-1000, Number(derivedRoiPct.toFixed(1))))
      : undefined;

  const rawPeakRoi = Math.max(
    Number(existingData?.peakRoiPct) || 0,
    Number(signal.peakRoiPct) || 0,
    mfeSpotPct * leverage,
    clampedRoiPct && clampedRoiPct > 0 ? clampedRoiPct : 0
  );
  const clampedPeakRoiPct = Math.min(5000, Math.max(-1000, Number(rawPeakRoi.toFixed(1))));

  const highCandidates = [
    Number(existingData?.highSinceSignal) || 0,
    Number(signal.highSinceSignal) || 0,
    entry,
  ].filter((n) => Number.isFinite(n) && n > 0);
  const resolvedHighSince = highCandidates.length > 0 ? Math.max(...highCandidates) : undefined;

  const lowCandidates = [
    Number(existingData?.lowSinceSignal) || 0,
    Number(signal.lowSinceSignal) || 0,
    entry,
  ].filter((n) => Number.isFinite(n) && n > 0);
  const resolvedLowSince = lowCandidates.length > 0 ? Math.min(...lowCandidates) : undefined;

  const closedAtTimestamp =
    parseFirestoreEpochMs(signal.closedAt) ?? parseFirestoreEpochMs(existingData?.closedAt);
  const closedPriceVal =
    typeof signal.closedPrice === 'number' && Number.isFinite(signal.closedPrice) && signal.closedPrice > 0
      ? signal.closedPrice
      : typeof existingData?.closedPrice === 'number' && existingData.closedPrice > 0
      ? existingData.closedPrice
      : isSlStatus && slHitPriceVal
      ? slHitPriceVal
      : undefined;
  const closeReasonVal =
    (typeof signal.closeReason === 'string' && signal.closeReason.trim()) ||
    (typeof existingData?.closeReason === 'string' && existingData.closeReason.trim()) ||
    '';

  const out: Record<string, unknown> = {
    maxFavorableExcursionPct: mfeSpotPct,
    peakRoiPct: clampedPeakRoiPct,
  };

  if (tp1HitResolved) out.tp1Hit = true;
  if (resolvedHighSince !== undefined) out.highSinceSignal = resolvedHighSince;
  if (resolvedLowSince !== undefined) out.lowSinceSignal = resolvedLowSince;
  if (clampedFinalRoiPct !== undefined) out.finalRoiPct = clampedFinalRoiPct;
  if (closedAtTimestamp) out.closedAt = closedAtTimestamp;
  if (closedPriceVal !== undefined) out.closedPrice = closedPriceVal;
  if (closeReasonVal) out.closeReason = closeReasonVal.slice(0, 160);
  if (resolvedOriginalSl !== undefined) out.originalStopLoss = resolvedOriginalSl;
  if (typeof signal.slBasisLabel === 'string' && signal.slBasisLabel.trim()) {
    out.slBasisLabel = signal.slBasisLabel.trim().slice(0, 96);
  }
  if (typeof signal.livePriceAtSignal === 'number' && Number.isFinite(signal.livePriceAtSignal) && signal.livePriceAtSignal > 0) {
    out.livePriceAtSignal = signal.livePriceAtSignal;
  }
  if (mergedHitLevels.length > 0) {
    out.tpLevelsHit = mergedHitLevels.slice(0, 10);
  }
  if (tp1HitTimestamp) {
    out.tp1HitAt = tp1HitTimestamp;
  }
  if (slHitTimestamp) {
    out.slHitAt = slHitTimestamp;
  }
  if (slHitPriceVal !== undefined) {
    out.slHitPrice = slHitPriceVal;
  }
  if (typeof signal.slHitReasonSummary === 'string' && signal.slHitReasonSummary.trim()) {
    out.slHitReasonSummary = signal.slHitReasonSummary.trim().slice(0, 256);
  }
  if (clampedRoiPct !== undefined) {
    out.roiPct = clampedRoiPct;
  }
  if (Boolean(signal.timeStopTriggered) || Boolean(existingData?.timeStopTriggered)) {
    out.timeStopTriggered = true;
    const tsAlert =
      parseFirestoreEpochMs(signal.timeStopAlertAt) ??
      parseFirestoreEpochMs(existingData?.timeStopAlertAt);
    if (tsAlert) out.timeStopAlertAt = tsAlert;
    const reason = (signal.earlyExitReason || (existingData?.earlyExitReason as string | undefined) || '').trim();
    if (reason) out.earlyExitReason = reason.slice(0, 160);
  }
  const resolvedTgMsgId =
    (typeof signal.telegramMessageId === 'number' && Number.isInteger(signal.telegramMessageId) && signal.telegramMessageId > 0
      ? signal.telegramMessageId
      : undefined) ??
    (typeof signal.messageId === 'number' && Number.isInteger(signal.messageId) && signal.messageId > 0
      ? signal.messageId
      : undefined) ??
    (typeof existingData?.telegramMessageId === 'number' && Number.isInteger(existingData.telegramMessageId) && existingData.telegramMessageId > 0
      ? existingData.telegramMessageId
      : undefined);
  if (resolvedTgMsgId !== undefined) {
    out.telegramMessageId = resolvedTgMsgId;
  }
  if (signal.newAlertSent || existingData?.newAlertSent) out.newAlertSent = true;
  if (signal.tp1AlertSent || existingData?.tp1AlertSent) out.tp1AlertSent = true;
  if (signal.tp2AlertSent || existingData?.tp2AlertSent) out.tp2AlertSent = true;
  if (signal.beAlertSent || existingData?.beAlertSent) out.beAlertSent = true;
  if (signal.slAlertSent || existingData?.slAlertSent) out.slAlertSent = true;

  return out;
}

export function buildFirestoreSignalUpdatePatch(
  signal: CentralSignalRecord,
  normalizedSignalStatus: string,
  normalizedTelegramStatus: string,
  existingData: Record<string, unknown>,
  updatedAtValue: unknown
): Record<string, unknown> {
  const outcomeFields = computeSanitizedOutcomeFields(signal, existingData);
  return {
    signalStatus: normalizedSignalStatus,
    telegramStatus: normalizedTelegramStatus,
    stopLoss: signal.stopLoss,
    slTrailedToBreakeven: Boolean(signal.slTrailedToBreakeven || existingData.slTrailedToBreakeven),
    ...outcomeFields,
    updatedAt: updatedAtValue,
  };
}

export function buildFirestoreSignalCreatePayload(
  signal: CentralSignalRecord,
  docId: string,
  ownerId: string,
  normalizedSignalStatus: string,
  normalizedTelegramStatus: string,
  timestampValue: unknown
): Record<string, unknown> {
  const tp1Price = signal.tpTargets?.[0]?.price ?? signal.tp1 ?? signal.entryPrice;
  const tp2Price = signal.tpTargets?.[1]?.price ?? signal.tp2 ?? tp1Price;
  const tp3Price = signal.tpTargets?.[2]?.price ?? signal.tp3 ?? tp2Price;
  const rawSlDistPct =
    (Math.abs(signal.entryPrice - signal.stopLoss) / Math.max(signal.entryPrice, 1e-9)) * 100;
  const slDistPct = Math.min(100, Math.max(0, Number(rawSlDistPct.toFixed(2))));
  const rawTp1RoiPct =
    (Math.abs(tp1Price - signal.entryPrice) / Math.max(signal.entryPrice, 1e-9)) *
    100 *
    (signal.recommendedLeverage || 10);
  const tp1RoiPct = Math.min(500, Math.max(0, Number(rawTp1RoiPct.toFixed(1))));
  const normalizedSymbol = signal.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const allowedSource =
    signal.source === 'CLASSIC_SCANNER' ||
    signal.source === 'LIVE_SCANNER' ||
    signal.source === 'AUTO_SCANNER'
      ? signal.source
      : 'CLASSIC_SCANNER';
  const outcomeFields = computeSanitizedOutcomeFields(signal);

  return {
    id: docId,
    symbol: normalizedSymbol,
    direction: signal.direction,
    timeframe: (signal.timeframe || '15m').slice(0, 12),
    exchange: (signal.exchange || 'Binance Futures').slice(0, 64),
    confidence: Math.min(100, Math.max(0, Math.round(signal.confidence))),
    entryPrice: signal.entryPrice,
    recommendedLeverage: Math.min(50, Math.max(1, Math.round(signal.recommendedLeverage || 10))),
    marginMode: signal.marginMode === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
    stopLoss: signal.stopLoss,
    tp1: tp1Price,
    tp2: tp2Price,
    tp3: tp3Price,
    slDistancePct: slDistPct,
    tp1RoiPct,
    riskRewardRatio: (signal.riskRewardRatio || '1:1.67').slice(0, 32),
    signalTier: signal.signalTier === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
    signalStatus: normalizedSignalStatus,
    telegramStatus: normalizedTelegramStatus,
    source: allowedSource,
    smcReason: (signal.smcReason || 'Multi-Indicator Confluence Setup').slice(0, 250),
    formattedDhakaTime: (signal.formattedDhakaTime || '').slice(0, 90),
    ownerId,
    sharedFeed: true,
    slTrailedToBreakeven: Boolean(signal.slTrailedToBreakeven),
    ...outcomeFields,
    createdAtMs: signal.createdAt || Date.now(),
    createdAt: timestampValue,
    updatedAt: timestampValue,
  };
}

/**
 * Server-First (Read-Only from Firestore):
 * The 24/7 Termux / cloud scanner backend is the sole writer for `signals`.
 * Browser clients never write or queue signal mutations to Firestore.
 */
export async function syncSignalToFirestore(
  _signal: CentralSignalRecord
): Promise<{ synced: boolean; queued: boolean }> {
  return { synced: false, queued: false };
}

export async function deleteSignalFromFirestore(_signalId: string): Promise<void> {
  // Server-First (Read-Only from Firestore): no client-side Firestore deletes.
}

export async function clearSignalsInFirestore(_signalIds: string[]): Promise<void> {
  clearPendingSyncStore();
}

export interface FlushPendingResult {
  synced: number;
  failed: number;
  clearedStale: number;
  lastError?: { code: string; message: string; path: string };
}

export async function flushPendingSignalSyncs(): Promise<FlushPendingResult> {
  let clearedStale = 0;
  try {
    const raw = localStorage.getItem(PENDING_SYNC_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const upsertCount =
        parsed?.upserts && typeof parsed.upserts === 'object'
          ? Object.keys(parsed.upserts).length
          : 0;
      const deleteCount = Array.isArray(parsed?.deletes) ? parsed.deletes.length : 0;
      clearedStale = upsertCount + deleteCount;
    }
  } catch {
    // Ignore parse errors
  }
  clearPendingSyncStore();
  return { synced: 0, failed: 0, clearedStale };
}
