import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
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

const ADMIN_EMAIL = 'ai8347747@gmail.com';
const WEIGHTS_COLLECTION = 'indicator_weights';

export interface FirestoreIndicatorWeightPayload {
  indicatorId: string;
  wins: number;
  losses: number;
  falseVetoes: number;
  correctVetoes: number;
  historicalWinRatePct: number;
  regimeFitPct: number;
  hybridWeightScore: number;
  falseVetoRatePct: number;
  needsCalibration: boolean;
  voteWeight: number;
}

function sanitizeIndicatorDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned.length >= 2 ? cleaned : `ind_${cleaned || 'unknown'}`;
}

export async function fetchSharedIndicatorWeightsFromFirestore(): Promise<
  Record<string, FirestoreIndicatorWeightPayload>
> {
  const weightsQuery = query(
    collection(db, WEIGHTS_COLLECTION),
    where('sharedFeed', '==', true),
    limit(100)
  );
  try {
    const snap = await getDocs(weightsQuery);
    const out: Record<string, FirestoreIndicatorWeightPayload> = {};
    snap.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      const id = String(data.indicatorId || d.id);
      out[id] = {
        indicatorId: id,
        wins: Math.max(0, Number(data.wins) || 0),
        losses: Math.max(0, Number(data.losses) || 0),
        falseVetoes: Math.max(0, Number(data.falseVetoes) || 0),
        correctVetoes: Math.max(0, Number(data.correctVetoes) || 0),
        historicalWinRatePct: Math.min(100, Math.max(0, Number(data.historicalWinRatePct) || 65)),
        regimeFitPct: Math.min(100, Math.max(0, Number(data.regimeFitPct) || 68)),
        hybridWeightScore: Math.min(100, Math.max(0, Number(data.hybridWeightScore) || 66)),
        falseVetoRatePct: Math.min(100, Math.max(0, Number(data.falseVetoRatePct) || 0)),
        needsCalibration: Boolean(data.needsCalibration),
        voteWeight: Math.min(5, Math.max(0.5, Number(data.voteWeight) || 1.0)),
      };
    });
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, WEIGHTS_COLLECTION);
  }
}

export async function syncIndicatorWeightsToFirestore(
  items: FirestoreIndicatorWeightPayload[]
): Promise<{ synced: number }> {
  if (!items.length) return { synced: 0 };

  // Also mirror weights to Node/Python local API so 24/7 scanner uses live weights
  try {
    const serverMap: Record<string, FirestoreIndicatorWeightPayload> = {};
    for (const item of items) {
      serverMap[item.indicatorId] = item;
    }
    void fetch('/api/quant/weights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weights: serverMap }),
    }).catch(() => {});
  } catch {
    // ignore background node sync failures
  }

  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return { synced: 0 };
  }

  const isAdmin = user.email === ADMIN_EMAIL;
  let synced = 0;

  for (const item of items.slice(0, 80)) {
    const docId = sanitizeIndicatorDocId(item.indicatorId);
    const docRef = doc(db, WEIGHTS_COLLECTION, docId);
    const path = `${WEIGHTS_COLLECTION}/${docId}`;

    const safePayload = {
      wins: Math.min(1_000_000, Math.max(0, Math.round(item.wins))),
      losses: Math.min(1_000_000, Math.max(0, Math.round(item.losses))),
      falseVetoes: Math.min(1_000_000, Math.max(0, Math.round(item.falseVetoes))),
      correctVetoes: Math.min(1_000_000, Math.max(0, Math.round(item.correctVetoes))),
      historicalWinRatePct: Math.min(100, Math.max(0, Number(item.historicalWinRatePct.toFixed(1)))),
      regimeFitPct: Math.min(100, Math.max(0, Number(item.regimeFitPct.toFixed(1)))),
      hybridWeightScore: Math.min(100, Math.max(0, Number(item.hybridWeightScore.toFixed(1)))),
      falseVetoRatePct: Math.min(100, Math.max(0, Number(item.falseVetoRatePct.toFixed(1)))),
      needsCalibration: Boolean(item.needsCalibration),
      voteWeight: Math.min(5.0, Math.max(0.5, Number(item.voteWeight.toFixed(2)))),
    };

    try {
      const existingSnap = await getDoc(docRef);
      if (existingSnap.exists()) {
        const existingData = existingSnap.data();
        if (!isAdmin && existingData.ownerId !== user.uid) {
          continue;
        }
        // Only write if counters or weights actually changed (Firestore quota optimization)
        if (
          existingData.wins === safePayload.wins &&
          existingData.losses === safePayload.losses &&
          existingData.falseVetoes === safePayload.falseVetoes &&
          existingData.correctVetoes === safePayload.correctVetoes &&
          existingData.voteWeight === safePayload.voteWeight
        ) {
          continue;
        }
        await updateDoc(docRef, {
          ...safePayload,
          updatedAt: serverTimestamp(),
        });
        synced += 1;
      } else {
        await setDoc(docRef, {
          indicatorId: docId,
          ...safePayload,
          sharedFeed: true,
          ownerId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        synced += 1;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return { synced };
}
