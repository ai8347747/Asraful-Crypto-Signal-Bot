import {
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  formatFirestoreError,
  handleFirestoreError,
  OperationType,
} from './firebaseClient';
import { CentralSignalRecord } from '../utils/signalCenterStore';

export const GLOBAL_PORTFOLIO_COLLECTION = 'global_portfolio';
export const GLOBAL_PORTFOLIO_DOC_ID = 'summary';
const ADMIN_EMAIL = 'ai8347747@gmail.com';
const BST_OFFSET_MS = 6 * 60 * 60 * 1000;

export type TodayPortfolioBucket = 'WIN_10' | 'LOSS' | 'PENDING';

export interface PortfolioPriceLookupOptions {
  livePrices?: Record<string, number>;
  discoveredPriceMap?: Record<string, number>;
}

export interface BstDateInfo {
  dateKey: string;
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
  formattedTime: string;
}

export interface TodayPortfolioClassification {
  bucket: TodayPortfolioBucket;
  roiPct: number;
  displayRoiPct: number;
  peakRoiPct: number;
  tp10Hit: boolean;
  slHit: boolean;
  isClosedLoss: boolean;
  isBreakeven: boolean;
  highestTpLevel: number;
  outcomeLabel: string;
  sparklinePath: string;
  livePrice: number;
}

export interface TodayPortfolioPartition {
  dateKey: string;
  todaySignals: CentralSignalRecord[];
  gainers10: CentralSignalRecord[];
  lossCoins: CentralSignalRecord[];
  pendingCoins: CentralSignalRecord[];
  classifications: Record<string, TodayPortfolioClassification>;
}

export interface DirectionWinBreakdown {
  wins: number;
  losses: number;
  pending: number;
  resolved: number;
  total: number;
}

export interface DayCoinExtremum {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  roiPct: number;
  outcomeLabel: string;
}

export interface DailySignalPartitionAndStats {
  dateKey: string;
  signals: CentralSignalRecord[];
  gainers10: CentralSignalRecord[];
  lossCoins: CentralSignalRecord[];
  pendingCoins: CentralSignalRecord[];
  total: number;
  wins: number;
  losses: number;
  pending: number;
  resolvedCount: number;
  winRatePct: number;
  netRoiPct: number;
  avgRoiPct: number;
  breakevenEarlyExitCount: number;
  beTrailedCount: number;
  staleTradeCount: number;
  longBreakdown: DirectionWinBreakdown;
  shortBreakdown: DirectionWinBreakdown;
  bestCoin: DayCoinExtremum | null;
  worstCoin: DayCoinExtremum | null;
}

export interface GroupedBstSignalsResult {
  byDate: Record<string, DailySignalPartitionAndStats>;
  classifications: Record<string, TodayPortfolioClassification>;
  evaluated: Array<{
    sig: CentralSignalRecord;
    info: TodayPortfolioClassification;
    bst: BstDateInfo;
  }>;
}

export interface CanonicalPortfolioMetrics {
  dateKey: string;
  totalCoins: number;
  gainers10Count: number;
  lossCount: number;
  pendingCount: number;
  totalSignalsAllTime: number;
  activeSignalsCount: number;
  tpHitCount: number;
  slHitCount: number;
  winRatePct: number;
}

export interface GlobalPortfolioSummaryDoc extends CanonicalPortfolioMetrics {
  id: string;
  sharedFeed: boolean;
  ownerId: string;
  updatedAtMs: number;
  fromCache: boolean;
}

/**
 * Formats a `YYYY-MM-DD` BST date key from year, 0-indexed month, and 1-indexed day.
 */
export function formatBstDateKey(year: number, monthZeroIdx: number, day: number): string {
  return `${year}-${String(monthZeroIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Converts a UTC epoch timestamp (ms) into canonical Asia/Dhaka (BST, UTC+6, no DST) calendar components.
 * Ensures Home, Portfolio, and History Calendar always evaluate dates identically on every device timezone.
 */
export function getBstDateInfo(tsMs: number): BstDateInfo {
  const safeMs = Number.isFinite(tsMs) ? tsMs : Date.now();
  const bstDate = new Date(safeMs + BST_OFFSET_MS);
  const year = bstDate.getUTCFullYear();
  const month = bstDate.getUTCMonth();
  const day = bstDate.getUTCDate();
  const weekday = bstDate.getUTCDay();
  const hour = bstDate.getUTCHours();
  const minute = bstDate.getUTCMinutes();
  const dateKey = formatBstDateKey(year, month, day);
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  const amPm = hour >= 12 ? 'PM' : 'AM';
  const formattedTime = `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${amPm}`;

  return {
    dateKey,
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    formattedTime,
  };
}

/**
 * Returns timezone-independent calendar layout info for a given BST year & 0-indexed month.
 */
export function getBstMonthInfo(
  year: number,
  monthZeroIdx: number
): { daysInMonth: number; firstDayOfWeek: number } {
  const normalizedDate = new Date(Date.UTC(year, monthZeroIdx, 1));
  const normYear = normalizedDate.getUTCFullYear();
  const normMonth = normalizedDate.getUTCMonth();
  const firstDayOfWeek = normalizedDate.getUTCDay();
  const daysInMonth = new Date(Date.UTC(normYear, normMonth + 1, 0)).getUTCDate();
  return { daysInMonth, firstDayOfWeek };
}

/**
 * Returns the canonical Bangladesh Standard Time (Asia/Dhaka, UTC+6, no DST)
 * trading day key (`YYYY-MM-DD`) and exact UTC epoch start/end timestamps.
 * Guarantees Web Preview, Published Web App, History Calendar, and Android APK always share
 * the exact same "Today" window regardless of device timezone.
 */
export function getCanonicalBstDayBounds(nowMs: number = Date.now()): {
  dateKey: string;
  dayStartMs: number;
  dayEndMs: number;
} {
  const bstDate = new Date(nowMs + BST_OFFSET_MS);
  const year = bstDate.getUTCFullYear();
  const month = bstDate.getUTCMonth();
  const day = bstDate.getUTCDate();
  const dateKey = formatBstDateKey(year, month, day);
  const dayStartMs = Date.UTC(year, month, day) - BST_OFFSET_MS;
  const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;
  return { dateKey, dayStartMs, dayEndMs };
}

/**
 * Filters a signals list strictly to signals whose `createdAt` timestamp falls within
 * the current day's 24-hour window in Asia/Dhaka (BST / UTC+6).
 */
export function filterTodayBstSignals(
  signals: CentralSignalRecord[],
  nowMs: number = Date.now()
): CentralSignalRecord[] {
  const { dayStartMs, dayEndMs } = getCanonicalBstDayBounds(nowMs);
  return (signals || []).filter((sig) => {
    const createdAtMs = Number(sig?.createdAt) || 0;
    return createdAtMs >= dayStartMs && createdAtMs < dayEndMs;
  });
}

function normalizeStatusToken(rawStatus: unknown): string {
  return String(rawStatus ?? 'ACTIVE')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();
}

export function isOpenActiveSignalStatus(
  rawStatus: unknown,
  slTrailedToBreakeven: boolean = false
): boolean {
  const s = normalizeStatusToken(rawStatus);
  return (
    s === 'ACTIVE' ||
    s === 'PENDING' ||
    s === 'OPEN' ||
    s === 'RUNNING' ||
    s === 'IN PROGRESS' ||
    s === 'LIVE' ||
    s === 'QUALIFIED' ||
    s === 'GENERATED' ||
    (s === 'COMPLETED' && slTrailedToBreakeven)
  );
}

/**
 * Classifies a signal into one of 3 strictly mutually exclusive buckets:
 * 1. WIN_10  (10%+ ROI / Win): Reached >= +10% ROI via TP level >= 10% ROI or peak/closed/live ROI >= 10%.
 * 2. LOSS    (Loss Coins): Strictly hit SL or closed/stopped out with a real negative loss without reaching +10% ROI.
 *    Active/open/running signals (including BE active) that have NOT hit SL stay in PENDING.
 * 3. PENDING (Active / Running): Neither reached +10% ROI nor hit SL / closed loss.
 */
export function classifyTodayPortfolioSignal(
  sig: CentralSignalRecord,
  opts: PortfolioPriceLookupOptions = {}
): TodayPortfolioClassification {
  const sym = (sig.symbol || '').toUpperCase();
  const entry = Number(sig.entryPrice || sig.entry || 0);
  const stopLoss = Number(sig.stopLoss || 0);
  const originalStopLoss = Number(sig.originalStopLoss || 0);
  const isLong = String(sig.direction || 'LONG').toUpperCase() !== 'SHORT';
  const leverage = Math.max(1, Number(sig.recommendedLeverage || 10));

  const livePrice = Number(
    opts.livePrices?.[sym] ||
      opts.discoveredPriceMap?.[sym] ||
      sig.livePriceAtSignal ||
      entry
  );

  const rawStatusField = (sig as unknown as { status?: unknown }).status;
  const status = normalizeStatusToken(sig.signalStatus || rawStatusField || 'ACTIVE');
  const isBreakevenActive =
    Boolean(sig.slTrailedToBreakeven) ||
    /breakeven|BE\s*✓/i.test(String(sig.slBasisLabel || ''));

  const isClosedBeTp1 = status === 'CLOSED BE TP1' || status === 'TP1 SECURED';
  const isExplicitSlStatus =
    status === 'SL HIT' || status === 'LOSS' || status === 'LOST' || status === 'STOPPED';
  const isExplicitTpHit =
    isClosedBeTp1 ||
    status === 'TP HIT' ||
    status === 'TP1' ||
    status === 'WIN' ||
    status === 'WON' ||
    Boolean(sig.tp1Hit);
  const isExplicitClosedStatus =
    isClosedBeTp1 ||
    status === 'CLOSED' ||
    status === 'COMPLETED' ||
    status === 'EXPIRED' ||
    status === 'REJECTED';

  // Real Stop-Loss price (ignores BE-trailed entry/fee level)
  const realStopLoss = !isBreakevenActive
    ? stopLoss
    : originalStopLoss > 0 && (isLong ? originalStopLoss < entry : originalStopLoss > entry)
    ? originalStopLoss
    : 0;

  // Verify any explicit SL_HIT actually crossed the real Stop-Loss price when slHitPrice is present
  const slHitCrossedRealSl = !(
    typeof sig.slHitPrice === 'number' &&
    sig.slHitPrice > 0 &&
    realStopLoss > 0 &&
    (isLong ? sig.slHitPrice > realStopLoss * 1.0001 : sig.slHitPrice < realStopLoss * 0.9999)
  );
  const validExplicitSlHit = isExplicitSlStatus && !isBreakevenActive && slHitCrossedRealSl;

  const evalPrice =
    isClosedBeTp1 && typeof sig.closedPrice === 'number' && sig.closedPrice > 0
      ? sig.closedPrice
      : validExplicitSlHit && typeof sig.closedPrice === 'number' && sig.closedPrice > 0
      ? sig.closedPrice
      : validExplicitSlHit && typeof sig.slHitPrice === 'number' && sig.slHitPrice > 0
      ? sig.slHitPrice
      : validExplicitSlHit && realStopLoss > 0
      ? realStopLoss
      : isExplicitClosedStatus && typeof sig.slHitPrice === 'number' && sig.slHitPrice > 0
      ? sig.slHitPrice
      : livePrice;

  const lockedFinalRoi =
    typeof sig.finalRoiPct === 'number' && Number.isFinite(sig.finalRoiPct)
      ? sig.finalRoiPct
      : null;

  const spotDeltaRatio =
    entry > 0 ? (isLong ? (evalPrice - entry) / entry : (entry - evalPrice) / entry) : 0;
  const roiPct = lockedFinalRoi !== null && (isClosedBeTp1 || validExplicitSlHit)
    ? lockedFinalRoi
    : spotDeltaRatio * leverage * 100;

  const liveSpotDeltaRatio =
    entry > 0 ? (isLong ? (livePrice - entry) / entry : (entry - livePrice) / entry) : 0;
  const liveRoiPct = liveSpotDeltaRatio * leverage * 100;

  const mfeRoiPct =
    typeof sig.maxFavorableExcursionPct === 'number' && Number.isFinite(sig.maxFavorableExcursionPct)
      ? sig.maxFavorableExcursionPct * leverage
      : 0;
  const storedPeakRoiPct =
    typeof sig.peakRoiPct === 'number' && Number.isFinite(sig.peakRoiPct) ? sig.peakRoiPct : 0;

  const tpTargets = Array.isArray(sig.tpTargets) ? sig.tpTargets : [];
  const hitTps = tpTargets.filter((t) => Boolean(t && t.hit));
  const highestTpLevel = hitTps.reduce((max, t, idx) => {
    const lvl = Number(t.level) || idx + 1;
    return lvl > max ? lvl : max;
  }, 0);

  let highestHitTpRoiPct = 0;
  for (let idx = 0; idx < tpTargets.length; idx++) {
    const t = tpTargets[idx];
    if (!t || !t.hit) continue;
    const tPrice = Number(t.price || 0);
    const tRoi =
      typeof t.leveragedRoiPct === 'number' && Number.isFinite(t.leveragedRoiPct)
        ? t.leveragedRoiPct
        : entry > 0 && tPrice > 0
        ? (Math.abs(tPrice - entry) / entry) * leverage * 100
        : idx === 0
        ? 10
        : 0;
    if (tRoi > highestHitTpRoiPct) highestHitTpRoiPct = tRoi;
  }

  const tp10Hit =
    isExplicitTpHit ||
    (!validExplicitSlHit && Boolean(sig.tp1HitAt)) ||
    tpTargets.some((t, idx) => {
      if (!t || !t.hit) return false;
      const tPrice = Number(t.price || 0);
      const tRoi =
        typeof t.leveragedRoiPct === 'number' && Number.isFinite(t.leveragedRoiPct)
          ? t.leveragedRoiPct
          : entry > 0 && tPrice > 0
          ? (Math.abs(tPrice - entry) / entry) * leverage * 100
          : idx === 0
          ? 10
          : 0;
      return tRoi >= 10 || idx === 0;
    });

  const peakRoiPct = validExplicitSlHit
    ? Math.max(roiPct, mfeRoiPct)
    : Math.max(roiPct, liveRoiPct, mfeRoiPct, storedPeakRoiPct);

  // Only mark live SL breach if BE is NOT active and price actually crossed realStopLoss
  const liveSlBreached =
    !isBreakevenActive &&
    !isExplicitClosedStatus &&
    realStopLoss > 0 &&
    livePrice > 0 &&
    (isLong ? livePrice <= realStopLoss : livePrice >= realStopLoss);

  const slHit = validExplicitSlHit || (!tp10Hit && liveSlBreached);
  const reached10Pct = tp10Hit || peakRoiPct >= 10;

  if (reached10Pct) {
    const winDisplayRoiPct = isClosedBeTp1
      ? lockedFinalRoi !== null
        ? lockedFinalRoi
        : Math.max(highestHitTpRoiPct, storedPeakRoiPct, 10)
      : tp10Hit
      ? Math.max(liveRoiPct, highestHitTpRoiPct, 10)
      : Math.max(liveRoiPct, peakRoiPct);
    const outcomeLabel = isClosedBeTp1
      ? status === 'TP1 SECURED'
        ? 'TP1 SECURED (BE)'
        : 'CLOSED BE (TP1)'
      : highestTpLevel > 0
      ? `TP${highestTpLevel} HIT (Win)`
      : tp10Hit
      ? 'TP HIT (Win)'
      : '10%+ ROI (Win)';

    return {
      bucket: 'WIN_10',
      roiPct: isClosedBeTp1 ? winDisplayRoiPct : liveRoiPct,
      displayRoiPct: Number(winDisplayRoiPct.toFixed(1)),
      peakRoiPct,
      tp10Hit,
      slHit: false,
      isClosedLoss: false,
      isBreakeven: isBreakevenActive || isClosedBeTp1,
      highestTpLevel: Math.max(highestTpLevel, tp10Hit ? 1 : 0),
      outcomeLabel,
      sparklinePath: 'M 0 26 L 20 20 L 40 15 L 60 9 L 80 4',
      livePrice,
    };
  }

  // Strictly include in LOSS ONLY if:
  // 1) Real SL_HIT occurred (`slHit === true`), OR
  // 2) Explicitly `CLOSED` (not `COMPLETED` / BE-active / active) with a confirmed negative exit loss (< -0.25% ROI) and non-positive live ROI.
  const closedWithRealNegativeLoss =
    !isBreakevenActive &&
    status === 'CLOSED' &&
    typeof sig.slHitPrice === 'number' &&
    sig.slHitPrice > 0 &&
    roiPct < -0.25 &&
    liveRoiPct <= 0;

  if (slHit || closedWithRealNegativeLoss) {
    const lockedLossRoi = lockedFinalRoi !== null ? lockedFinalRoi : roiPct;
    return {
      bucket: 'LOSS',
      roiPct: lockedLossRoi,
      displayRoiPct: Number(lockedLossRoi.toFixed(1)),
      peakRoiPct,
      tp10Hit: false,
      slHit,
      isClosedLoss: true,
      isBreakeven: false,
      highestTpLevel: 0,
      outcomeLabel: slHit ? 'SL HIT (Loss)' : 'CLOSED (Loss)',
      sparklinePath: 'M 0 10 L 18 14 L 36 11 L 56 22 L 80 27',
      livePrice,
    };
  }

  const pendingOutcomeLabel = isBreakevenActive
    ? 'ACTIVE (SL BE ✓)'
    : status === 'EXPIRED'
    ? 'EXPIRED (Pending)'
    : status === 'REJECTED'
    ? 'FILTERED (Pending)'
    : 'PENDING';

  return {
    bucket: 'PENDING',
    roiPct: liveRoiPct,
    displayRoiPct: Number(liveRoiPct.toFixed(1)),
    peakRoiPct,
    tp10Hit: false,
    slHit: false,
    isClosedLoss: false,
    isBreakeven: isBreakevenActive,
    highestTpLevel: 0,
    outcomeLabel: pendingOutcomeLabel,
    sparklinePath: isBreakevenActive
      ? 'M 0 18 L 20 12 L 42 15 L 62 16 L 80 16'
      : liveRoiPct >= 0
      ? 'M 0 26 L 20 20 L 40 15 L 60 9 L 80 4'
      : 'M 0 12 L 22 15 L 44 18 L 62 20 L 80 22',
    livePrice,
  };
}

function finalizeDailyStats(
  dateKey: string,
  items: Array<{ sig: CentralSignalRecord; info: TodayPortfolioClassification }>
): DailySignalPartitionAndStats {
  const signals: CentralSignalRecord[] = [];
  const gainers10: CentralSignalRecord[] = [];
  const lossCoins: CentralSignalRecord[] = [];
  const pendingCoins: CentralSignalRecord[] = [];
  const longBreakdown: DirectionWinBreakdown = { wins: 0, losses: 0, pending: 0, resolved: 0, total: 0 };
  const shortBreakdown: DirectionWinBreakdown = { wins: 0, losses: 0, pending: 0, resolved: 0, total: 0 };

  let roiSum = 0;
  let breakevenEarlyExitCount = 0;
  let beTrailedCount = 0;
  let staleTradeCount = 0;

  for (const { sig, info } of items) {
    signals.push(sig);
    roiSum += info.displayRoiPct;

    const isLong = String(sig.direction || 'LONG').toUpperCase() !== 'SHORT';
    const dirStats = isLong ? longBreakdown : shortBreakdown;
    dirStats.total += 1;

    if (info.bucket === 'WIN_10') {
      gainers10.push(sig);
      dirStats.wins += 1;
    } else if (info.bucket === 'LOSS') {
      lossCoins.push(sig);
      dirStats.losses += 1;
    } else {
      pendingCoins.push(sig);
      dirStats.pending += 1;
    }

    const isStaleExit =
      Boolean(sig.timeStopTriggered) ||
      /STALE_TRADE|EARLY_EXIT/i.test(String(sig.earlyExitReason || ''));
    const isBe = Boolean(info.isBreakeven);
    if (isBe) beTrailedCount += 1;
    if (isStaleExit) staleTradeCount += 1;
    if (isBe || isStaleExit) breakevenEarlyExitCount += 1;
  }

  longBreakdown.resolved = longBreakdown.wins + longBreakdown.losses;
  shortBreakdown.resolved = shortBreakdown.wins + shortBreakdown.losses;

  const total = signals.length;
  const wins = gainers10.length;
  const losses = lossCoins.length;
  const pending = pendingCoins.length;
  const resolvedCount = wins + losses;
  const winRatePct = resolvedCount > 0 ? Number(((wins / resolvedCount) * 100).toFixed(1)) : 0;
  const netRoiPct = Number(roiSum.toFixed(1));
  const avgRoiPct = total > 0 ? Number((roiSum / total).toFixed(1)) : 0;

  const bucketRank = (b: TodayPortfolioBucket) => (b === 'WIN_10' ? 2 : b === 'PENDING' ? 1 : 0);
  const toExtremum = (item: { sig: CentralSignalRecord; info: TodayPortfolioClassification }): DayCoinExtremum => ({
    id: item.sig.id,
    symbol: item.sig.symbol,
    direction: String(item.sig.direction || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG',
    roiPct: item.info.displayRoiPct,
    outcomeLabel: item.info.outcomeLabel,
  });

  let bestCoin: DayCoinExtremum | null = null;
  let worstCoin: DayCoinExtremum | null = null;

  if (items.length === 1) {
    const only = items[0];
    if (only.info.displayRoiPct >= 0) {
      bestCoin = toExtremum(only);
    } else {
      worstCoin = toExtremum(only);
    }
  } else if (items.length >= 2) {
    const sortedBest = [...items].sort((a, b) => {
      const diff = b.info.displayRoiPct - a.info.displayRoiPct;
      if (diff !== 0) return diff;
      const rankDiff = bucketRank(b.info.bucket) - bucketRank(a.info.bucket);
      if (rankDiff !== 0) return rankDiff;
      return b.info.peakRoiPct - a.info.peakRoiPct;
    });
    const bestItem = sortedBest[0];
    const remaining = sortedBest.slice(1);
    const sortedWorst = [...remaining].sort((a, b) => {
      const diff = a.info.displayRoiPct - b.info.displayRoiPct;
      if (diff !== 0) return diff;
      const rankDiff = bucketRank(a.info.bucket) - bucketRank(b.info.bucket);
      if (rankDiff !== 0) return rankDiff;
      return a.info.peakRoiPct - b.info.peakRoiPct;
    });
    bestCoin = toExtremum(bestItem);
    worstCoin = toExtremum(sortedWorst[0]);
  }

  return {
    dateKey,
    signals,
    gainers10,
    lossCoins,
    pendingCoins,
    total,
    wins,
    losses,
    pending,
    resolvedCount,
    winRatePct,
    netRoiPct,
    avgRoiPct,
    breakevenEarlyExitCount,
    beTrailedCount,
    staleTradeCount,
    longBreakdown,
    shortBreakdown,
    bestCoin,
    worstCoin,
  };
}

/**
 * Single Source of Truth grouping ALL signals strictly by their creation date (`sig.createdAt`)
 * in Asia/Dhaka (BST, UTC+6) using identical `classifyTodayPortfolioSignal` buckets:
 * Guarantee: `total === wins + losses + pending` for every single calendar day and for Home "Today".
 */
export function groupSignalsByBstDate(
  signals: CentralSignalRecord[],
  opts: PortfolioPriceLookupOptions = {}
): GroupedBstSignalsResult {
  const classifications: Record<string, TodayPortfolioClassification> = {};
  const evaluated: GroupedBstSignalsResult['evaluated'] = [];
  const groupedItems: Record<
    string,
    Array<{ sig: CentralSignalRecord; info: TodayPortfolioClassification }>
  > = {};

  for (const sig of signals || []) {
    const info = classifyTodayPortfolioSignal(sig, opts);
    classifications[sig.id] = info;

    const createdAtMs = Number(sig.createdAt) || 0;
    if (createdAtMs <= 0) {
      continue;
    }

    const bst = getBstDateInfo(createdAtMs);
    evaluated.push({ sig, info, bst });
    if (!groupedItems[bst.dateKey]) {
      groupedItems[bst.dateKey] = [];
    }
    groupedItems[bst.dateKey].push({ sig, info });
  }

  const byDate: Record<string, DailySignalPartitionAndStats> = {};
  for (const [dateKey, items] of Object.entries(groupedItems)) {
    byDate[dateKey] = finalizeDailyStats(dateKey, items);
  }

  return {
    byDate,
    classifications,
    evaluated,
  };
}

/**
 * Computes daily stats (`total`, `wins` / 10%+ ROI, `losses`, `pending`, `winRatePct`, `avgRoiPct`)
 * for a specific BST date key (defaults to Today in Asia/Dhaka UTC+6).
 */
export function computeBstDatePartitionAndStats(
  signals: CentralSignalRecord[],
  opts: PortfolioPriceLookupOptions = {},
  targetDateKey?: string,
  nowMs: number = Date.now()
): {
  stats: DailySignalPartitionAndStats;
  classifications: Record<string, TodayPortfolioClassification>;
} {
  const dateKey = targetDateKey || getCanonicalBstDayBounds(nowMs).dateKey;
  const grouped = groupSignalsByBstDate(signals, opts);
  const stats = grouped.byDate[dateKey] || finalizeDailyStats(dateKey, []);
  return {
    stats,
    classifications: grouped.classifications,
  };
}

/**
 * Partitions Today's signals strictly by `sig.createdAt` in Asia/Dhaka (BST UTC+6) into the
 * 3 mutually exclusive buckets so Home Summary cards, Portfolio filter tabs, and History Calendar Today
 * always produce 100% identical numbers without mixing previous days' open trades:
 * gainers10.length + lossCoins.length + pendingCoins.length === todaySignals.length.
 */
export function partitionTodayPortfolioSignals(
  signals: CentralSignalRecord[],
  opts: PortfolioPriceLookupOptions = {},
  nowMs: number = Date.now()
): TodayPortfolioPartition {
  const { dateKey } = getCanonicalBstDayBounds(nowMs);
  const { stats, classifications } = computeBstDatePartitionAndStats(
    signals,
    opts,
    dateKey,
    nowMs
  );

  return {
    dateKey: stats.dateKey,
    todaySignals: stats.signals,
    gainers10: stats.gainers10,
    lossCoins: stats.lossCoins,
    pendingCoins: stats.pendingCoins,
    classifications,
  };
}

/**
 * Computes canonical Portfolio Summary metrics (Total Coins, 10%+ ROI, Loss Coins, Pending,
 * Win Rate, Active/TP/SL totals) from the exact same shared daily selector as History Calendar.
 */
export function computeCanonicalPortfolioSummary(
  signals: CentralSignalRecord[],
  livePrices: Record<string, number> = {},
  discoveredPriceMap: Record<string, number> = {},
  nowMs: number = Date.now()
): CanonicalPortfolioMetrics {
  const { dateKey } = getCanonicalBstDayBounds(nowMs);
  const allSignals = signals || [];
  const partition = partitionTodayPortfolioSignals(
    allSignals,
    { livePrices, discoveredPriceMap },
    nowMs
  );

  const tpHitCount = allSignals.filter(
    (s) => partition.classifications[s.id]?.bucket === 'WIN_10'
  ).length;
  const slHitCount = allSignals.filter(
    (s) => partition.classifications[s.id]?.bucket === 'LOSS'
  ).length;
  const activeSignalsCount = allSignals.filter(
    (s) => partition.classifications[s.id]?.bucket === 'PENDING'
  ).length;
  const resolvedCount = tpHitCount + slHitCount;
  const winRatePct =
    resolvedCount > 0 ? Number(((tpHitCount / resolvedCount) * 100).toFixed(1)) : 0;

  return {
    dateKey,
    totalCoins: partition.todaySignals.length,
    gainers10Count: partition.gainers10.length,
    lossCount: partition.lossCoins.length,
    pendingCount: partition.pendingCoins.length,
    totalSignalsAllTime: allSignals.length,
    activeSignalsCount,
    tpHitCount,
    slHitCount,
    winRatePct,
  };
}

export function mapGlobalPortfolioDoc(
  data: Record<string, unknown>,
  fromCache: boolean
): GlobalPortfolioSummaryDoc {
  const rawUpdatedAt = data.updatedAt as { toMillis?: () => number } | undefined;
  const rawDateKey =
    typeof data.dateKey === 'string' && data.dateKey.trim()
      ? data.dateKey.trim()
      : typeof data.date === 'string' && data.date.trim()
      ? data.date.trim()
      : '';
  const totalCoins = Math.max(0, Number(data.totalCoins) || 0);
  const gainers10Count = Math.min(totalCoins, Math.max(0, Number(data.gainers10Count) || 0));
  const lossCount = Math.min(
    Math.max(0, totalCoins - gainers10Count),
    Math.max(0, Number(data.lossCount) || 0)
  );
  const pendingCount = Math.max(0, totalCoins - gainers10Count - lossCount);

  return {
    id: typeof data.id === 'string' ? data.id : GLOBAL_PORTFOLIO_DOC_ID,
    dateKey: rawDateKey,
    totalCoins,
    gainers10Count,
    lossCount,
    pendingCount,
    totalSignalsAllTime: Math.max(0, Number(data.totalSignalsAllTime) || 0),
    activeSignalsCount: Math.max(0, Number(data.activeSignalsCount) || 0),
    tpHitCount: Math.max(0, Number(data.tpHitCount) || 0),
    slHitCount: Math.max(0, Number(data.slHitCount) || 0),
    winRatePct: Math.min(100, Math.max(0, Number(data.winRatePct) || 0)),
    sharedFeed: data.sharedFeed !== false,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : 'cloud-scanner',
    updatedAtMs:
      typeof rawUpdatedAt?.toMillis === 'function' ? rawUpdatedAt.toMillis() : Date.now(),
    fromCache,
  };
}

/**
 * Subscribes directly to the shared global Firestore document `/global_portfolio/summary`
 * via immediate initial fetch + real-time `onSnapshot`. Never relies on localStorage.
 */
export function subscribeGlobalPortfolioSummary(
  onSummaryReceived: (summary: GlobalPortfolioSummaryDoc | null) => void,
  onError?: (err: { code: string; message: string; path: string }) => void
): () => void {
  const path = `${GLOBAL_PORTFOLIO_COLLECTION}/${GLOBAL_PORTFOLIO_DOC_ID}`;
  const summaryRef = doc(db, GLOBAL_PORTFOLIO_COLLECTION, GLOBAL_PORTFOLIO_DOC_ID);
  let disposed = false;

  void (async () => {
    try {
      let snap;
      try {
        snap = await getDocFromServer(summaryRef);
      } catch {
        snap = await getDoc(summaryRef);
      }
      if (disposed) return;
      if (!snap.exists()) {
        onSummaryReceived(null);
      } else {
        onSummaryReceived(
          mapGlobalPortfolioDoc(snap.data() as Record<string, unknown>, snap.metadata.fromCache)
        );
      }
    } catch (error) {
      const formatted = formatFirestoreError(error, OperationType.GET, `${path}:init`);
      if (onError && !disposed) {
        onError({ code: formatted.code, message: formatted.message, path });
      }
    }
  })();

  const unsubscribe = onSnapshot(
    summaryRef,
    (snap) => {
      if (disposed) return;
      if (!snap.exists()) {
        onSummaryReceived(null);
        return;
      }
      onSummaryReceived(
        mapGlobalPortfolioDoc(snap.data() as Record<string, unknown>, snap.metadata.fromCache)
      );
    },
    (error) => {
      const formatted = formatFirestoreError(error, OperationType.GET, path);
      if (onError && !disposed) {
        onError({ code: formatted.code, message: formatted.message, path });
      }
    }
  );

  return () => {
    disposed = true;
    try {
      unsubscribe();
    } catch {
      // Ignore unsubscribe error
    }
  };
}

/**
 * Builds the canonical Firestore payload for either `/global_portfolio/summary`
 * or a permanent per-day document `/global_portfolio/{YYYY-MM-DD}`.
 */
export function buildDailySummaryFirestorePayload(
  dayStats: DailySignalPartitionAndStats,
  allTimeMetrics: CanonicalPortfolioMetrics
): Record<string, unknown> {
  const clampCount = (n: number, max = 10000) =>
    Math.min(max, Math.max(0, Math.round(Number(n) || 0)));
  const clampFloat = (n: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Number((Number(n) || 0).toFixed(1))));

  const payload: Record<string, unknown> = {
    dateKey: dayStats.dateKey,
    totalCoins: clampCount(dayStats.total),
    gainers10Count: clampCount(dayStats.wins),
    lossCount: clampCount(dayStats.losses),
    pendingCount: clampCount(dayStats.pending),
    resolvedCount: clampCount(dayStats.resolvedCount),
    totalSignalsAllTime: clampCount(allTimeMetrics.totalSignalsAllTime, 100000),
    activeSignalsCount: clampCount(allTimeMetrics.activeSignalsCount),
    tpHitCount: clampCount(allTimeMetrics.tpHitCount, 100000),
    slHitCount: clampCount(allTimeMetrics.slHitCount, 100000),
    winRatePct: clampFloat(dayStats.winRatePct, 0, 100),
    netRoiPct: clampFloat(dayStats.netRoiPct, -100000, 100000),
    avgRoiPct: clampFloat(dayStats.avgRoiPct, -10000, 10000),
    breakevenEarlyExitCount: clampCount(dayStats.breakevenEarlyExitCount),
    longWins: clampCount(dayStats.longBreakdown.wins),
    longTotal: clampCount(dayStats.longBreakdown.total),
    shortWins: clampCount(dayStats.shortBreakdown.wins),
    shortTotal: clampCount(dayStats.shortBreakdown.total),
  };

  if (dayStats.bestCoin?.symbol) {
    payload.bestCoinSymbol = dayStats.bestCoin.symbol.slice(0, 24);
    payload.bestCoinRoiPct = clampFloat(dayStats.bestCoin.roiPct, -10000, 10000);
  }
  if (dayStats.worstCoin?.symbol) {
    payload.worstCoinSymbol = dayStats.worstCoin.symbol.slice(0, 24);
    payload.worstCoinRoiPct = clampFloat(dayStats.worstCoin.roiPct, -10000, 10000);
  }

  return payload;
}

const syncedDailyDocSignatures = new Map<string, string>();

async function upsertGlobalPortfolioDoc(
  docId: string,
  safePayload: Record<string, unknown>,
  uid: string,
  isAdmin: boolean
): Promise<boolean> {
  const path = `${GLOBAL_PORTFOLIO_COLLECTION}/${docId}`;
  const docRef = doc(db, GLOBAL_PORTFOLIO_COLLECTION, docId);
  const sig = JSON.stringify(safePayload);
  if (syncedDailyDocSignatures.get(docId) === sig) {
    return false;
  }

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (!isAdmin && existingData.ownerId !== uid) {
        return false;
      }

      const unchanged = Object.entries(safePayload).every(
        ([k, v]) => existingData[k] === v
      );
      if (unchanged) {
        syncedDailyDocSignatures.set(docId, sig);
        return false;
      }

      await updateDoc(docRef, {
        ...safePayload,
        updatedAt: serverTimestamp(),
      });
      syncedDailyDocSignatures.set(docId, sig);
      return true;
    }

    await setDoc(docRef, {
      id: docId,
      ...safePayload,
      sharedFeed: true,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedDailyDocSignatures.set(docId, sig);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Publishes updated canonical Portfolio Summary counts into `/global_portfolio/summary`
 * whenever an email-verified user/admin observes changed live metrics.
 * Skips no-op writes to minimize Firestore quota usage.
 */
export async function syncGlobalPortfolioSummaryToFirestore(
  metrics: CanonicalPortfolioMetrics
): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return false;
  }

  const isAdmin = user.email === ADMIN_EMAIL;
  const safePayload: Record<string, unknown> = {
    dateKey: metrics.dateKey,
    totalCoins: Math.min(10000, Math.max(0, Math.round(metrics.totalCoins))),
    gainers10Count: Math.min(10000, Math.max(0, Math.round(metrics.gainers10Count))),
    lossCount: Math.min(10000, Math.max(0, Math.round(metrics.lossCount))),
    pendingCount: Math.min(10000, Math.max(0, Math.round(metrics.pendingCount))),
    resolvedCount: Math.min(
      10000,
      Math.max(0, Math.round(metrics.gainers10Count + metrics.lossCount))
    ),
    totalSignalsAllTime: Math.min(100000, Math.max(0, Math.round(metrics.totalSignalsAllTime))),
    activeSignalsCount: Math.min(10000, Math.max(0, Math.round(metrics.activeSignalsCount))),
    tpHitCount: Math.min(100000, Math.max(0, Math.round(metrics.tpHitCount))),
    slHitCount: Math.min(100000, Math.max(0, Math.round(metrics.slHitCount))),
    winRatePct: Math.min(100, Math.max(0, Number(metrics.winRatePct.toFixed(1)))),
  };

  return upsertGlobalPortfolioDoc(GLOBAL_PORTFOLIO_DOC_ID, safePayload, user.uid, isAdmin);
}

/**
 * Permanently saves BOTH `/global_portfolio/summary` (Today's live snapshot) AND
 * `/global_portfolio/{YYYY-MM-DD}` per-day summary records for every BST date in `signals`
 * so historical daily summaries never get overwritten at midnight BST.
 */
export async function syncAllDailySummariesToFirestore(
  signals: CentralSignalRecord[],
  opts: PortfolioPriceLookupOptions = {},
  nowMs: number = Date.now()
): Promise<number> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return 0;
  }

  const isAdmin = user.email === ADMIN_EMAIL;
  const grouped = groupSignalsByBstDate(signals, opts);
  const { dateKey: todayKey } = getCanonicalBstDayBounds(nowMs);
  const allTimeMetrics = computeCanonicalPortfolioSummary(
    signals,
    opts.livePrices,
    opts.discoveredPriceMap,
    nowMs
  );

  let writes = 0;

  // 1. Live Today summary doc (`/global_portfolio/summary`)
  const todayStats = grouped.byDate[todayKey] || {
    dateKey: todayKey,
    signals: [],
    gainers10: [],
    lossCoins: [],
    pendingCoins: [],
    total: 0,
    wins: 0,
    losses: 0,
    pending: 0,
    resolvedCount: 0,
    winRatePct: 0,
    netRoiPct: 0,
    avgRoiPct: 0,
    breakevenEarlyExitCount: 0,
    beTrailedCount: 0,
    staleTradeCount: 0,
    longBreakdown: { wins: 0, losses: 0, pending: 0, resolved: 0, total: 0 },
    shortBreakdown: { wins: 0, losses: 0, pending: 0, resolved: 0, total: 0 },
    bestCoin: null,
    worstCoin: null,
  };

  const todayPayload = buildDailySummaryFirestorePayload(todayStats, {
    ...allTimeMetrics,
    winRatePct: todayStats.winRatePct,
  });
  if (await upsertGlobalPortfolioDoc(GLOBAL_PORTFOLIO_DOC_ID, todayPayload, user.uid, isAdmin)) {
    writes += 1;
  }

  // 2. Permanent per-day historical summaries (`/global_portfolio/YYYY-MM-DD`)
  for (const [dateKey, dayStats] of Object.entries(grouped.byDate)) {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dateKey)) continue;
    const dayPayload = buildDailySummaryFirestorePayload(dayStats, allTimeMetrics);
    if (await upsertGlobalPortfolioDoc(dateKey, dayPayload, user.uid, isAdmin)) {
      writes += 1;
    }
  }

  return writes;
}
