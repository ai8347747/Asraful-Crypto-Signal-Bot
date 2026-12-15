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

export interface CanonicalPortfolioMetrics {
  dateKey: string;
  totalCoins: number;
  gainers10Count: number;
  lossCount: number;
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
 * Computes canonical Portfolio Summary metrics (Total Coins, 10%+ ROI, Loss Coins,
 * Win Rate, Active/TP/SL totals) from the shared global Firestore signals snapshot.
 */
export function computeCanonicalPortfolioSummary(
  signals: CentralSignalRecord[],
  livePrices: Record<string, number> = {},
  discoveredPriceMap: Record<string, number> = {},
  nowMs: number = Date.now()
): CanonicalPortfolioMetrics {
  const { dateKey, dayStartMs } = getCanonicalBstDayBounds(nowMs);
  const allSignals = signals || [];
  const todaySignals = allSignals.filter((s) => (s.createdAt || 0) >= dayStartMs);

  let gainers10Count = 0;
  let lossCount = 0;

  for (const sig of todaySignals) {
    const sym = sig.symbol.toUpperCase();
    const entry = sig.entryPrice || sig.entry || 1;
    const livePrice = livePrices[sym] || discoveredPriceMap[sym] || sig.livePriceAtSignal || entry;
    const isLong = sig.direction === 'LONG';
    const leverage = sig.recommendedLeverage || 10;

    const spotDeltaRatio =
      entry > 0 ? (isLong ? (livePrice - entry) / entry : (entry - livePrice) / entry) : 0;
    const roiPct = spotDeltaRatio * leverage * 100;
    const anyTpHit =
      sig.signalStatus === 'TP HIT' || (sig.tpTargets || []).some((t) => Boolean(t.hit));
    const slHit =
      sig.signalStatus === 'SL HIT' ||
      (!anyTpHit &&
        !sig.slTrailedToBreakeven &&
        (isLong ? livePrice <= sig.stopLoss : livePrice >= sig.stopLoss));

    if (roiPct >= 10 || anyTpHit) {
      gainers10Count += 1;
    } else if (!anyTpHit && !sig.slTrailedToBreakeven && (roiPct < 0 || slHit)) {
      lossCount += 1;
    }
  }

  const tpHitCount = allSignals.filter(
    (s) => s.signalStatus === 'TP HIT' || Boolean(s.tpTargets?.[0]?.hit)
  ).length;
  const slHitCount = allSignals.filter(
    (s) => s.signalStatus === 'SL HIT' && !s.slTrailedToBreakeven && !s.tpTargets?.[0]?.hit
  ).length;
  const activeSignalsCount = allSignals.filter((s) => s.signalStatus === 'ACTIVE').length;
  const resolvedCount = tpHitCount + slHitCount;
  const winRatePct =
    resolvedCount > 0 ? Number(((tpHitCount / resolvedCount) * 100).toFixed(1)) : 0;

  return {
    dateKey,
    totalCoins: todaySignals.length,
    gainers10Count,
    lossCount,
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
      onSummaryReceived({
        id: typeof data.id === 'string' ? data.id : GLOBAL_PORTFOLIO_DOC_ID,
        dateKey: typeof data.dateKey === 'string' ? data.dateKey : getCanonicalBstDayBounds().dateKey,
        totalCoins: Math.max(0, Number(data.totalCoins) || 0),
        gainers10Count: Math.max(0, Number(data.gainers10Count) || 0),
        lossCount: Math.max(0, Number(data.lossCount) || 0),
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
