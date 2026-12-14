import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './firebaseClient';
import { CentralSignalRecord } from '../utils/signalCenterStore';

const ADMIN_EMAIL = 'ai8347747@gmail.com';
const SIGNALS_COLLECTION = 'signals';

function sanitizeDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `sig_${Date.now()}`;
}

function mapFirestoreDocToSignal(docId: string, data: Record<string, unknown>): CentralSignalRecord {
  const entryPrice = Number(data.entryPrice) || 0;
  const stopLoss = Number(data.stopLoss) || 0;
  const tp1 = Number(data.tp1) || entryPrice;
  const tp2 = Number(data.tp2) || tp1;
  const tp3 = Number(data.tp3) || tp2;
  const leverage = Number(data.recommendedLeverage) || 10;
  const createdAtMs =
    typeof data.createdAtMs === 'number' && Number.isFinite(data.createdAtMs)
      ? data.createdAtMs
      : Date.now();

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    symbol: String(data.symbol || 'BTCUSDT'),
    exchange: String(data.exchange || 'Binance Futures'),
    direction: data.direction === 'SHORT' ? 'SHORT' : 'LONG',
    confidence: Number(data.confidence) || 70,
    entryPrice,
    entry: entryPrice,
    entryZone: String(data.entryPrice || ''),
    recommendedLeverage: leverage,
    marginMode: data.marginMode === 'ISOLATED' ? 'ISOLATED' : 'CROSS',
    stopLoss,
    tp1,
    tp2,
    tp3,
    tpTargets: [],
    riskRewardRatio: String(data.riskRewardRatio || '1:1.67'),
    rrRatio: String(data.riskRewardRatio || '1:1.67'),
    estimatedFeesUsdt: 0,
    createdAt: createdAtMs,
    formattedDhakaTime:
      typeof data.formattedDhakaTime === 'string' ? data.formattedDhakaTime : undefined,
    telegramStatus:
      (data.telegramStatus as CentralSignalRecord['telegramStatus']) || 'SENT',
    signalStatus:
      (data.signalStatus as CentralSignalRecord['signalStatus']) || 'ACTIVE',
    smcReason:
      typeof data.smcReason === 'string'
        ? data.smcReason
        : '24/7 Cloud Scanner +10% ROI Setup',
    timeframe: typeof data.timeframe === 'string' ? data.timeframe : '15M',
    source:
      (data.source as CentralSignalRecord['source']) || 'CLOUD_SCANNER',
    signalTier:
      data.signalTier === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
    slTrailedToBreakeven: Boolean(data.slTrailedToBreakeven),
  };
}

export function subscribeFirestoreSignals(
  isAdminUser: boolean,
  userEmail: string | null | undefined,
  onSignalsReceived: (cloudSignals: CentralSignalRecord[]) => void
): () => void {
  const isAdmin = isAdminUser || userEmail === ADMIN_EMAIL;

  // Single-field queries avoid composite Firestore index errors while satisfying rules
  const signalsQuery = isAdmin
    ? query(
        collection(db, SIGNALS_COLLECTION),
        orderBy('createdAtMs', 'desc'),
        limit(100)
      )
    : query(
        collection(db, SIGNALS_COLLECTION),
        where('sharedFeed', '==', true),
        limit(100)
      );

  const unsubscribe = onSnapshot(
    signalsQuery,
    (snapshot) => {
      const records: CentralSignalRecord[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        records.push(mapFirestoreDocToSignal(docSnap.id, data));
      });
      records.sort((a, b) => b.createdAt - a.createdAt);
      onSignalsReceived(records);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, SIGNALS_COLLECTION);
    }
  );

  return unsubscribe;
}

export async function syncSignalToFirestore(signal: CentralSignalRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  if (signal.source === 'TEST_SIGNAL' || signal.source === 'HISTORICAL') return;
  if (!Number.isFinite(signal.entryPrice) || signal.entryPrice <= 0) return;
  if (!Number.isFinite(signal.stopLoss) || signal.stopLoss <= 0) return;

  const docId = sanitizeDocId(signal.id);
  const path = `${SIGNALS_COLLECTION}/${docId}`;
  const sigRef = doc(db, SIGNALS_COLLECTION, docId);

  const tp1Price = signal.tpTargets?.[0]?.price ?? signal.tp1 ?? signal.entryPrice;
  const tp2Price = signal.tpTargets?.[1]?.price ?? signal.tp2 ?? tp1Price;
  const tp3Price = signal.tpTargets?.[2]?.price ?? signal.tp3 ?? tp2Price;
  const slDistPct = Number(
    (
      (Math.abs(signal.entryPrice - signal.stopLoss) / Math.max(signal.entryPrice, 1e-9)) *
      100
    ).toFixed(2)
  );
  const tp1RoiPct = Number(
    (
      (Math.abs(tp1Price - signal.entryPrice) / Math.max(signal.entryPrice, 1e-9)) *
      100 *
      (signal.recommendedLeverage || 10)
    ).toFixed(1)
  );

  const allowedSource =
    signal.source === 'LIVE_SCANNER' ||
    signal.source === 'AUTO_SCANNER' ||
    signal.source === 'CLOUD_SCANNER'
      ? signal.source
      : 'LIVE_SCANNER';

  try {
    const existingSnap = await getDoc(sigRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (
        existingData.signalStatus === 'COMPLETED' ||
        existingData.signalStatus === 'EXPIRED'
      ) {
        return;
      }
      await updateDoc(sigRef, {
        signalStatus: signal.signalStatus,
        telegramStatus: signal.telegramStatus,
        stopLoss: signal.stopLoss,
        slTrailedToBreakeven: Boolean(signal.slTrailedToBreakeven),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    await setDoc(sigRef, {
      id: docId,
      symbol: signal.symbol,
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
      signalStatus: signal.signalStatus,
      telegramStatus: signal.telegramStatus,
      source: allowedSource,
      smcReason: (signal.smcReason || 'Multi-Indicator Confluence Setup').slice(0, 250),
      formattedDhakaTime: (signal.formattedDhakaTime || '').slice(0, 90),
      ownerId: user.uid,
      sharedFeed: true,
      slTrailedToBreakeven: Boolean(signal.slTrailedToBreakeven),
      createdAtMs: signal.createdAt || Date.now(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
