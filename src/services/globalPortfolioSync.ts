import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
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

export interface TodayPortfolioClassification {
  bucket: TodayPortfolioBucket;
  roiPct: number;
  peakRoiPct: number;
  tp10Hit: boolean;
  slHit: boolean;
  isClosedLoss: boolean;
  livePrice: number;
}

export interface TodayPortfolioPartition {
  todaySignals: CentralSignalRecord[];
  gainers10: CentralSignalRecord[];
  lossCoins: CentralSignalRecord[];
  pendingCoins: CentralSignalRecord[];
  classifications: Record<string, TodayPortfolioClassification>;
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
 * Returns the canonical Bangladesh Standard Time (Asia/Dhaka, UTC+6, no DST)
 * trading day key (`YYYY-MM-DD`) and exact UTC epoch start timestamp.
 * Guarantees Web Preview and Android APK always share the exact same "Today" window
 * regardless of device timezone.
 */
export function getCanonicalBstDayBounds(nowMs: number = Date.now()): {
  dateKey: string;
  dayStartMs: number;
} {
  const bstDate = new Date(nowMs + BST_OFFSET_MS);
  const year = bstDate.getUTCFullYear();
  const month = bstDate.getUTCMonth();
  const day = bstDate.getUTCDate();
  const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const dayStartMs = Date.UTC(year, month, day) - BST_OFFSET_MS;
  return { dateKey, dayStartMs };
}

/**
 * Classifies a signal into one of 3 strictly mutually exclusive buckets:
 * 1. WIN_10  (10%+ ROI): Reached >= +10% ROI via TP level >= 10% ROI or peak/closed/live ROI >= 10%.
 * 2. LOSS    (Loss Coins): Strictly hit SL or closed/stopped out without reaching +10% ROI.
 *    Active/open/running signals with floating drawdown that have NOT hit SL stay in PENDING.
 * 3. PENDING (Active / Running): Neither reached +10% ROI nor hit SL / closed out.
 */
export function classifyTodayPortfolioSignal(
  sig: CentralSignalRecord,
  opts: PortfolioPriceLookupOptions = {}
): TodayPortfolioClassification {
  const sym = (sig.symbol || '').toUpperCase();
  const entry = Number(sig.entryPrice || sig.entry || 0);
  const stopLoss = Number(sig.stopLoss || 0);
  const originalStopLoss = Number(sig.originalStopLoss || 0);
  const isLong = sig.direction === 'LONG';
  const leverage = Math.max(1, Number(sig.recommendedLeverage || 10));

  const livePrice = Number(
    opts.livePrices?.[sym] ||
      opts.discoveredPriceMap?.[sym] ||
      sig.livePriceAtSignal ||
      entry
  );

  const status = String(sig.signalStatus || 'ACTIVE').toUpperCase().trim();
  const isBreakevenActive =
    Boolean(sig.slTrailedToBreakeven) ||
    /breakeven|BE\s*✓/i.test(String(sig.slBasisLabel || ''));

  const isExplicitSlStatus =
    status === 'SL HIT' || status === 'SL_HIT' || status === 'LOSS';
  const isExplicitTpHit = status === 'TP HIT' || status === 'TP_HIT';
  const isExplicitClosedStatus =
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
    validExplicitSlHit && typeof sig.slHitPrice === 'number' && sig.slHitPrice > 0
      ? sig.slHitPrice
      : validExplicitSlHit && realStopLoss > 0
      ? realStopLoss
      : isExplicitClosedStatus && typeof sig.slHitPrice === 'number' && sig.slHitPrice > 0
      ? sig.slHitPrice
      : livePrice;

  const spotDeltaRatio =
    entry > 0 ? (isLong ? (evalPrice - entry) / entry : (entry - evalPrice) / entry) : 0;
  const roiPct = spotDeltaRatio * leverage * 100;

  const liveSpotDeltaRatio =
    entry > 0 ? (isLong ? (livePrice - entry) / entry : (entry - livePrice) / entry) : 0;
  const liveRoiPct = liveSpotDeltaRatio * leverage * 100;

  const mfeRoiPct =
    typeof sig.maxFavorableExcursionPct === 'number' && Number.isFinite(sig.maxFavorableExcursionPct)
      ? sig.maxFavorableExcursionPct * leverage
      : 0;

  const tp10Hit =
    isExplicitTpHit ||
    (sig.tpTargets || []).some((t, idx) => {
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
    : Math.max(roiPct, liveRoiPct, mfeRoiPct);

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
    return {
      bucket: 'WIN_10',
      roiPct: liveRoiPct,
      peakRoiPct,
      tp10Hit,
      slHit: false,
      isClosedLoss: false,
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
    return {
      bucket: 'LOSS',
      roiPct,
      peakRoiPct,
      tp10Hit: false,
      slHit,
      isClosedLoss: true,
      livePrice,
    };
  }

  return {
    bucket: 'PENDING',
    roiPct: liveRoiPct,
    peakRoiPct,
    tp10Hit: false,
    slHit: false,
    isClosedLoss: false,
    livePrice,
  };
}

/**
 * Partitions Today's signals (BST UTC+6) into the 3 mutually exclusive buckets so
 * Home Summary cards and Portfolio filter tabs always produce identical counts:
 * gainers10.length + lossCoins.length + pendingCoins.length === todaySignals.length.
 */
export function partitionTodayPortfolioSignals(
  signals: CentralSignalRecord[],
  opts: PortfolioPriceLookupOptions = {},
  nowMs: number = Date.now()
): TodayPortfolioPartition {
  const { dayStartMs } = getCanonicalBstDayBounds(nowMs);
  const todaySignals: CentralSignalRecord[] = [];
  const gainers10: CentralSignalRecord[] = [];
  const lossCoins: CentralSignalRecord[] = [];
  const pendingCoins: CentralSignalRecord[] = [];
  const classifications: Record<string, TodayPortfolioClassification> = {};

  for (const sig of signals || []) {
    const info = classifyTodayPortfolioSignal(sig, opts);
    classifications[sig.id] = info;

    if ((sig.createdAt || 0) < dayStartMs) continue;
    todaySignals.push(sig);

    if (info.bucket === 'WIN_10') {
      gainers10.push(sig);
    } else if (info.bucket === 'LOSS') {
      lossCoins.push(sig);
    } else {
      pendingCoins.push(sig);
    }
  }

  return {
    todaySignals,
    gainers10,
    lossCoins,
    pendingCoins,
    classifications,
  };
}

/**
 * Computes canonical Portfolio Summary metrics (Total Coins, 10%+ ROI, Loss Coins, Pending,
 * Win Rate, Active/TP/SL totals) from the shared global Firestore signals snapshot.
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
    (s) => s.signalStatus === 'TP HIT' || Boolean(s.tpTargets?.[0]?.hit)
  ).length;
  const slHitCount = allSignals.filter((s) => Boolean(partition.classifications[s.id]?.slHit)).length;
  const activeSignalsCount = allSignals.filter(
    (s) => s.signalStatus === 'ACTIVE' || (s.signalStatus === 'COMPLETED' && Boolean(s.slTrailedToBreakeven))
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

/**
 * Subscribes directly to the shared global Firestore document `/global_portfolio/summary`
 * via real-time `onSnapshot`. Never relies on localStorage or device-specific anonymous IDs.
 */
export function subscribeGlobalPortfolioSummary(
  onSummaryReceived: (summary: GlobalPortfolioSummaryDoc | null) => void
): () => void {
  const path = `${GLOBAL_PORTFOLIO_COLLECTION}/${GLOBAL_PORTFOLIO_DOC_ID}`;
  const summaryRef = doc(db, GLOBAL_PORTFOLIO_COLLECTION, GLOBAL_PORTFOLIO_DOC_ID);

  return onSnapshot(
    summaryRef,
    (snap) => {
      if (!snap.exists()) {
        onSummaryReceived(null);
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      const rawUpdatedAt = data.updatedAt as { toMillis?: () => number } | undefined;
      const totalCoins = Math.max(0, Number(data.totalCoins) || 0);
      const gainers10Count = Math.min(totalCoins, Math.max(0, Number(data.gainers10Count) || 0));
      const lossCount = Math.min(
        Math.max(0, totalCoins - gainers10Count),
        Math.max(0, Number(data.lossCount) || 0)
      );
      const pendingCount = Math.max(0, totalCoins - gainers10Count - lossCount);

      onSummaryReceived({
        id: typeof data.id === 'string' ? data.id : GLOBAL_PORTFOLIO_DOC_ID,
        dateKey: typeof data.dateKey === 'string' ? data.dateKey : getCanonicalBstDayBounds().dateKey,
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
        fromCache: snap.metadata.fromCache,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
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

  const path = `${GLOBAL_PORTFOLIO_COLLECTION}/${GLOBAL_PORTFOLIO_DOC_ID}`;
  const summaryRef = doc(db, GLOBAL_PORTFOLIO_COLLECTION, GLOBAL_PORTFOLIO_DOC_ID);
  const isAdmin = user.email === ADMIN_EMAIL;

  const safePayload = {
    dateKey: metrics.dateKey,
    totalCoins: Math.min(10000, Math.max(0, Math.round(metrics.totalCoins))),
    gainers10Count: Math.min(10000, Math.max(0, Math.round(metrics.gainers10Count))),
    lossCount: Math.min(10000, Math.max(0, Math.round(metrics.lossCount))),
    totalSignalsAllTime: Math.min(100000, Math.max(0, Math.round(metrics.totalSignalsAllTime))),
    activeSignalsCount: Math.min(10000, Math.max(0, Math.round(metrics.activeSignalsCount))),
    tpHitCount: Math.min(100000, Math.max(0, Math.round(metrics.tpHitCount))),
    slHitCount: Math.min(100000, Math.max(0, Math.round(metrics.slHitCount))),
    winRatePct: Math.min(100, Math.max(0, Number(metrics.winRatePct.toFixed(1)))),
  };

  try {
    const existingSnap = await getDoc(summaryRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (!isAdmin && existingData.ownerId !== user.uid) {
        return false;
      }

      const unchanged =
        existingData.dateKey === safePayload.dateKey &&
        Number(existingData.totalCoins) === safePayload.totalCoins &&
        Number(existingData.gainers10Count) === safePayload.gainers10Count &&
        Number(existingData.lossCount) === safePayload.lossCount &&
        Number(existingData.totalSignalsAllTime) === safePayload.totalSignalsAllTime &&
        Number(existingData.activeSignalsCount) === safePayload.activeSignalsCount &&
        Number(existingData.tpHitCount) === safePayload.tpHitCount &&
        Number(existingData.slHitCount) === safePayload.slHitCount &&
        Number(existingData.winRatePct) === safePayload.winRatePct;

      if (unchanged) {
        return false;
      }

      await updateDoc(summaryRef, {
        ...safePayload,
        updatedAt: serverTimestamp(),
      });
      return true;
    }

    await setDoc(summaryRef, {
      id: GLOBAL_PORTFOLIO_DOC_ID,
      ...safePayload,
      sharedFeed: true,
      ownerId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
