import { fetchIndicatorWeightsFromSupabase } from './supabaseSync';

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

/**
 * Fetches shared indicator weights directly from Supabase (`public.indicator_weights`)
 * or via `/api/supabase/weights` proxy when browser Supabase env vars are not set.
 */
export async function fetchSharedIndicatorWeightsFromFirestore(): Promise<
  Record<string, FirestoreIndicatorWeightPayload>
> {
  return fetchIndicatorWeightsFromSupabase();
}

/**
 * Persists indicator weights to Supabase via the server-side `/api/quant/weights` endpoint
 * (using the service role key on the backend — never exposing secrets in the browser).
 */
export async function syncIndicatorWeightsToFirestore(
  items: FirestoreIndicatorWeightPayload[]
): Promise<{ synced: number }> {
  if (!items.length) return { synced: 0 };

  const serverMap: Record<string, FirestoreIndicatorWeightPayload> = {};
  for (const item of items.slice(0, 100)) {
    serverMap[item.indicatorId] = item;
  }

  try {
    const res = await fetch('/api/quant/weights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weights: serverMap }),
    });
    if (!res.ok) return { synced: 0 };
    return { synced: Object.keys(serverMap).length };
  } catch {
    return { synced: 0 };
  }
}
