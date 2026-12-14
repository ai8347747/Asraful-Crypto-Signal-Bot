import {
  collection,
  deleteDoc,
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
const PENDING_SYNC_STORAGE_KEY = 'asraful_pending_firestore_sync_v1';

interface PendingSyncStore {
  upserts: Record<string, CentralSignalRecord>;
  deletes: string[];
}

export interface FirestoreSignalsSnapshot {
  signals: CentralSignalRecord[];
  fromCache: boolean;
}

export function sanitizeSignalDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `sig_${Date.now()}`;
}

function readPendingSyncStore(): PendingSyncStore {
  try {
    const raw = localStorage.getItem(PENDING_SYNC_STORAGE_KEY);
    if (!raw) return { upserts: {}, deletes: [] };
    const parsed = JSON.parse(raw);
    return {
      upserts: parsed?.upserts && typeof parsed.upserts === 'object' ? parsed.upserts : {},
      deletes: Array.isArray(parsed?.deletes) ? parsed.deletes : [],
    };
  } catch {
    return { upserts: {}, deletes: [] };
  }
}

function writePendingSyncStore(store: PendingSyncStore): void {
  try {
    const keys = Object.keys(store.upserts);
    if (keys.length === 0 && store.deletes.length === 0) {
      localStorage.removeItem(PENDING_SYNC_STORAGE_KEY);
      return;
    }
    // Cap queued items to avoid exceeding storage bounds
    if (keys.length > 200) {
      const trimmed: Record<string, CentralSignalRecord> = {};
      for (const k of keys.slice(-200)) {
        trimmed[k] = store.upserts[k];
      }
      store.upserts = trimmed;
    }
    localStorage.setItem(PENDING_SYNC_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage errors
  }
}

function queuePendingUpsert(signal: CentralSignalRecord): void {
  const docId = sanitizeSignalDocId(signal.id);
  const store = readPendingSyncStore();
  store.upserts[docId] = signal;
  store.deletes = store.deletes.filter((id) => id !== docId);
  writePendingSyncStore(store);
}

function removePendingUpsert(docId: string): void {
  const store = readPendingSyncStore();
  if (store.upserts[docId]) {
    delete store.upserts[docId];
    writePendingSyncStore(store);
  }
}

function queuePendingDelete(docId: string): void {
  const store = readPendingSyncStore();
  delete store.upserts[docId];
  if (!store.deletes.includes(docId)) {
    store.deletes.push(docId);
  }
  writePendingSyncStore(store);
}

function removePendingDelete(docId: string): void {
  const store = readPendingSyncStore();
  const next = store.deletes.filter((id) => id !== docId);
  if (next.length !== store.deletes.length) {
    store.deletes = next;
    writePendingSyncStore(store);
  }
}

export function getPendingSignalIds(): Set<string> {
  const store = readPendingSyncStore();
  return new Set(Object.keys(store.upserts));
}

export function getPendingDeletedIds(): Set<string> {
  const store = readPendingSyncStore();
  return new Set(store.deletes);
}

export function getPendingSignalSyncCount(): number {
  const store = readPendingSyncStore();
  return Object.keys(store.upserts).length + store.deletes.length;
}

export function clearPendingSyncStore(): void {
  try {
    localStorage.removeItem(PENDING_SYNC_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function mapFirestoreDocToSignal(docId: string, data: Record<string, unknown>): CentralSignalRecord {
  const entryPrice = Number(data.entryPrice) || 0;
  const stopLoss = Number(data.stopLoss) || 0;
  const tp1 = Number(data.tp1) || entryPrice;
  const tp2 = Number(data.tp2) || tp1;
  const tp3 = Number(data.tp3) || tp2;
  const leverage = Number(data.recommendedLeverage) || 10;

  const rawTs = data.createdAt as { toMillis?: () => number } | undefined;
  const createdAtMs =
    typeof data.createdAtMs === 'number' && Number.isFinite(data.createdAtMs)
      ? data.createdAtMs
      : typeof rawTs?.toMillis === 'function'
      ? rawTs.toMillis()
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
      typeof data.formattedDhakaTime === 'string' && data.formattedDhakaTime
        ? data.formattedDhakaTime
        : undefined,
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
  onSignalsReceived: (snapshot: FirestoreSignalsSnapshot) => void
): () => void {
  const isAdmin = isAdminUser || userEmail === ADMIN_EMAIL;

  // Single-field queries avoid composite Firestore index errors while satisfying rules.
  // Signed-out browsers (preview, published web app, installed APK) query sharedFeed == true immediately on load.
  const signalsQuery = isAdmin
    ? query(
        collection(db, SIGNALS_COLLECTION),
        orderBy('createdAtMs', 'desc'),
        limit(200)
      )
    : query(
        collection(db, SIGNALS_COLLECTION),
        where('sharedFeed', '==', true),
        limit(200)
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
      onSignalsReceived({
        signals: records,
        fromCache: snapshot.metadata.fromCache,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, SIGNALS_COLLECTION);
    }
  );

  return unsubscribe;
}

export async function syncSignalToFirestore(
  signal: CentralSignalRecord
): Promise<{ synced: boolean; queued: boolean }> {
  if (signal.source === 'TEST_SIGNAL' || signal.source === 'HISTORICAL') {
    return { synced: false, queued: false };
  }
  if (!Number.isFinite(signal.entryPrice) || signal.entryPrice <= 0) {
    return { synced: false, queued: false };
  }
  if (!Number.isFinite(signal.stopLoss) || signal.stopLoss <= 0) {
    return { synced: false, queued: false };
  }

  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    queuePendingUpsert(signal);
    return { synced: false, queued: true };
  }

  const docId = sanitizeSignalDocId(signal.id);
  const path = `${SIGNALS_COLLECTION}/${docId}`;
  const sigRef = doc(db, SIGNALS_COLLECTION, docId);
  const isAdmin = user.email === ADMIN_EMAIL;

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

  const normalizedTelegramStatus =
    signal.telegramStatus === 'SENDING' ||
    signal.telegramStatus === 'SENT' ||
    signal.telegramStatus === 'FAILED' ||
    signal.telegramStatus === 'PENDING' ||
    signal.telegramStatus === 'REJECTED'
      ? signal.telegramStatus
      : 'PENDING';

  const normalizedSignalStatus =
    signal.signalStatus === 'GENERATED' ||
    signal.signalStatus === 'QUALIFIED' ||
    signal.signalStatus === 'REJECTED' ||
    signal.signalStatus === 'ACTIVE' ||
    signal.signalStatus === 'COMPLETED' ||
    signal.signalStatus === 'TP HIT' ||
    signal.signalStatus === 'SL HIT' ||
    signal.signalStatus === 'EXPIRED'
      ? signal.signalStatus
      : 'ACTIVE';

  try {
    const existingSnap = await getDoc(sigRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (
        existingData.signalStatus === 'COMPLETED' ||
        existingData.signalStatus === 'EXPIRED'
      ) {
        removePendingUpsert(docId);
        return { synced: true, queued: false };
      }

      // Only the signal owner or admin can mutate an existing document under Firestore rules
      if (!isAdmin && existingData.ownerId !== user.uid) {
        removePendingUpsert(docId);
        return { synced: false, queued: false };
      }

      await updateDoc(sigRef, {
        signalStatus: normalizedSignalStatus,
        telegramStatus: normalizedTelegramStatus,
        stopLoss: signal.stopLoss,
        slTrailedToBreakeven: Boolean(signal.slTrailedToBreakeven),
        updatedAt: serverTimestamp(),
      });
      removePendingUpsert(docId);
      return { synced: true, queued: false };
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
      signalStatus: normalizedSignalStatus,
      telegramStatus: normalizedTelegramStatus,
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
    removePendingUpsert(docId);
    return { synced: true, queued: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteSignalFromFirestore(signalId: string): Promise<void> {
  const docId = sanitizeSignalDocId(signalId);
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    queuePendingDelete(docId);
    return;
  }

  const path = `${SIGNALS_COLLECTION}/${docId}`;
  const sigRef = doc(db, SIGNALS_COLLECTION, docId);
  const isAdmin = user.email === ADMIN_EMAIL;

  try {
    const existingSnap = await getDoc(sigRef);
    if (!existingSnap.exists()) {
      removePendingDelete(docId);
      removePendingUpsert(docId);
      return;
    }
    const existingData = existingSnap.data();
    if (!isAdmin && existingData.ownerId !== user.uid) {
      removePendingDelete(docId);
      return;
    }
    await deleteDoc(sigRef);
    removePendingDelete(docId);
    removePendingUpsert(docId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearSignalsInFirestore(signalIds: string[]): Promise<void> {
  if (!signalIds.length) {
    clearPendingSyncStore();
    return;
  }
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    for (const id of signalIds) {
      queuePendingDelete(sanitizeSignalDocId(id));
    }
    return;
  }

  for (const id of signalIds) {
    try {
      await deleteSignalFromFirestore(id);
    } catch {
      // Continue clearing remaining documents
    }
  }
  clearPendingSyncStore();
}

export async function flushPendingSignalSyncs(): Promise<{ synced: number; failed: number }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return { synced: 0, failed: 0 };
  }

  const store = readPendingSyncStore();
  let synced = 0;
  let failed = 0;

  for (const delId of store.deletes) {
    try {
      await deleteSignalFromFirestore(delId);
      synced += 1;
    } catch {
      failed += 1;
    }
  }

  for (const sig of Object.values(store.upserts)) {
    try {
      const res = await syncSignalToFirestore(sig);
      if (res.synced) synced += 1;
    } catch {
      failed += 1;
    }
  }

  return { synced, failed };
}
