import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Query,
  type DocumentData,
} from 'firebase/firestore';
import {
  auth,
  db,
  formatFirestoreError,
  handleFirestoreError,
  OperationType,
} from './firebaseClient';
import { CentralSignalRecord, normalizeSignalRecord } from '../utils/signalCenterStore';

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
  slTrailedToBreakeven: boolean = false
): CentralSignalRecord['signalStatus'] {
  const upper = String(rawStatus ?? 'ACTIVE')
    .toUpperCase()
    .replace(/[_-]+/g, ' ')
    .trim();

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
    parseFirestoreEpochMs(data.updatedAt) ??
    Date.now();

  const slTrailedToBreakeven = Boolean(data.slTrailedToBreakeven);
  const normalizedStatus = normalizeFirestoreSignalStatus(
    data.signalStatus ?? data.status,
    slTrailedToBreakeven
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
      (String(data.telegramStatus || 'SENT').toUpperCase() as CentralSignalRecord['telegramStatus']) ||
      'SENT',
    signalStatus: normalizedStatus,
    smcReason:
      typeof data.smcReason === 'string'
        ? data.smcReason
        : '24/7 Cloud Scanner +10% ROI Setup',
    timeframe: typeof data.timeframe === 'string' && data.timeframe ? data.timeframe : '15m',
    source:
      (data.source as CentralSignalRecord['source']) || 'CLOUD_SCANNER',
    signalTier:
      String(data.signalTier || '').toUpperCase() === 'SNIPER' ? 'SNIPER' : 'HIGH_PROBABILITY',
    slTrailedToBreakeven,
    slHitAt: parseFirestoreEpochMs(data.slHitAt) ?? undefined,
    slHitPrice:
      typeof data.slHitPrice === 'number' && Number.isFinite(data.slHitPrice)
        ? data.slHitPrice
        : undefined,
    slBasisLabel: typeof data.slBasisLabel === 'string' ? data.slBasisLabel : undefined,
    maxFavorableExcursionPct:
      typeof data.maxFavorableExcursionPct === 'number' && Number.isFinite(data.maxFavorableExcursionPct)
        ? data.maxFavorableExcursionPct
        : undefined,
    timeStopTriggered: Boolean(data.timeStopTriggered),
    timeStopAlertAt: parseFirestoreEpochMs(data.timeStopAlertAt) ?? undefined,
    earlyExitReason: typeof data.earlyExitReason === 'string' ? data.earlyExitReason : undefined,
  };

  const hydrated = normalizeSignalRecord(rawRecord);
  const hydratedTpTargets =
    rawHitLevels.length > 0 && hydrated.tpTargets?.length
      ? hydrated.tpTargets.map((t) =>
          !t.hit && rawHitLevels.includes(t.level)
            ? { ...t, hit: true, hitTimestamp: parseFirestoreEpochMs(data.tp1HitAt) ?? createdAtMs }
            : t
        )
      : hydrated.tpTargets;

  return {
    ...hydrated,
    entryPrice: entryPrice > 0 ? entryPrice : hydrated.entryPrice,
    entry: entryPrice > 0 ? entryPrice : hydrated.entry,
    stopLoss: rawStopLoss > 0 ? rawStopLoss : hydrated.stopLoss,
    tpTargets: hydratedTpTargets,
  };
}

function buildCompliantSignalQueries(
  isAdminUser: boolean,
  userEmail: string | null | undefined,
  uid: string | null | undefined
): { key: string; queryRef: Query<DocumentData> }[] {
  const queries: { key: string; queryRef: Query<DocumentData> }[] = [
    {
      key: 'sharedFeed',
      queryRef: query(
        collection(db, SIGNALS_COLLECTION),
        where('sharedFeed', '==', true),
        limit(500)
      ),
    },
  ];

  const isVerifiedAdmin =
    isAdminUser || (Boolean(uid) && userEmail === ADMIN_EMAIL && Boolean(auth.currentUser?.emailVerified));

  if (isVerifiedAdmin) {
    queries.push({
      key: 'adminAll',
      queryRef: query(collection(db, SIGNALS_COLLECTION), limit(500)),
    });
  } else if (uid && auth.currentUser?.emailVerified) {
    queries.push({
      key: 'ownerOwn',
      queryRef: query(
        collection(db, SIGNALS_COLLECTION),
        where('ownerId', '==', uid),
        limit(500)
      ),
    });
  }

  return queries;
}

function mergeBucketedSnapshots(
  buckets: Map<string, CentralSignalRecord[]>
): CentralSignalRecord[] {
  const byId = new Map<string, CentralSignalRecord>();
  for (const list of buckets.values()) {
    for (const sig of list) {
      if (!byId.has(sig.id)) {
        byId.set(sig.id, sig);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export async function fetchFirestoreSignalsOnce(opts?: {
  isAdminUser?: boolean;
  userEmail?: string | null;
  uid?: string | null;
}): Promise<FirestoreSignalsSnapshot> {
  const queries = buildCompliantSignalQueries(
    Boolean(opts?.isAdminUser),
    opts?.userEmail ?? auth.currentUser?.email,
    opts?.uid ?? auth.currentUser?.uid
  );

  const buckets = new Map<string, CentralSignalRecord[]>();
  let fromCache = false;
  let lastError: unknown = null;
  let succeededCount = 0;

  await Promise.all(
    queries.map(async ({ key, queryRef }) => {
      try {
        let snap;
        try {
          snap = await getDocsFromServer(queryRef);
        } catch {
          snap = await getDocs(queryRef);
        }
        fromCache = fromCache || snap.metadata.fromCache;
        const records: CentralSignalRecord[] = [];
        snap.forEach((docSnap) => {
          records.push(
            mapFirestoreDocToSignal(docSnap.id, docSnap.data() as Record<string, unknown>)
          );
        });
        buckets.set(key, records);
        succeededCount += 1;
      } catch (err) {
        lastError = err;
        formatFirestoreError(err, OperationType.LIST, `${SIGNALS_COLLECTION}(${key})`);
      }
    })
  );

  if (succeededCount === 0 && lastError) {
    throw lastError;
  }

  return {
    signals: mergeBucketedSnapshots(buckets),
    fromCache,
  };
}

export function subscribeFirestoreSignals(
  isAdminUser: boolean,
  userEmail: string | null | undefined,
  onSignalsReceived: (snapshot: FirestoreSignalsSnapshot) => void,
  onError?: (err: FirestoreSyncFailure) => void
): () => void {
  const uid = auth.currentUser?.uid ?? null;
  const queries = buildCompliantSignalQueries(isAdminUser, userEmail, uid);
  const buckets = new Map<string, CentralSignalRecord[]>();
  const cacheFlags = new Map<string, boolean>();
  let disposed = false;

  const emitMerged = () => {
    if (disposed) return;
    const anyFromCache =
      cacheFlags.size > 0 && Array.from(cacheFlags.values()).every(Boolean);
    onSignalsReceived({
      signals: mergeBucketedSnapshots(buckets),
      fromCache: anyFromCache,
    });
  };

  // Immediate server/initial fetch so published dashboard hydrates without waiting on delayed snapshot delivery
  void Promise.all(
    queries.map(async ({ key, queryRef }) => {
      try {
        const snap = await getDocs(queryRef);
        if (disposed) return;
        const records: CentralSignalRecord[] = [];
        snap.forEach((docSnap) => {
          records.push(
            mapFirestoreDocToSignal(docSnap.id, docSnap.data() as Record<string, unknown>)
          );
        });
        buckets.set(key, records);
        cacheFlags.set(key, snap.metadata.fromCache);
        emitMerged();
      } catch (error) {
        const formatted = formatFirestoreError(
          error,
          OperationType.LIST,
          `${SIGNALS_COLLECTION}(${key}:init)`
        );
        if (key === 'sharedFeed' && onError && !disposed) {
          onError({
            code: formatted.code,
            message: formatted.message,
            path: SIGNALS_COLLECTION,
          });
        }
      }
    })
  );

  // Real-time onSnapshot listeners across sharedFeed (+ admin/owner queries if authenticated)
  const unsubscribers = queries.map(({ key, queryRef }) =>
    onSnapshot(
      queryRef,
      (snapshot) => {
        if (disposed) return;
        const records: CentralSignalRecord[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as Record<string, unknown>;
          records.push(mapFirestoreDocToSignal(docSnap.id, data));
        });
        buckets.set(key, records);
        cacheFlags.set(key, snapshot.metadata.fromCache);
        emitMerged();
      },
      (error) => {
        const formatted = formatFirestoreError(
          error,
          OperationType.LIST,
          `${SIGNALS_COLLECTION}(${key})`
        );
        if (key === 'sharedFeed' && onError && !disposed) {
          onError({
            code: formatted.code,
            message: formatted.message,
            path: SIGNALS_COLLECTION,
          });
        }
      }
    )
  );

  return () => {
    disposed = true;
    for (const unsub of unsubscribers) {
      try {
        unsub();
      } catch {
        // Ignore unsubscribe error
      }
    }
  };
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
  const rawSlDistPct =
    (Math.abs(signal.entryPrice - signal.stopLoss) / Math.max(signal.entryPrice, 1e-9)) * 100;
  const slDistPct = Math.min(100, Math.max(0, Number(rawSlDistPct.toFixed(2))));
  const rawTp1RoiPct =
    (Math.abs(tp1Price - signal.entryPrice) / Math.max(signal.entryPrice, 1e-9)) *
    100 *
    (signal.recommendedLeverage || 10);
  const tp1RoiPct = Math.min(500, Math.max(0, Number(rawTp1RoiPct.toFixed(1))));
  const normalizedSymbol = signal.symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{2,20}USDT$/.test(normalizedSymbol)) {
    return { synced: false, queued: false };
  }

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
