import { CentralSignalRecord } from './signalCenterStore';
import { isIndicatorEnabled } from './indicatorRegistry';
import type { EvaluatedIndicatorItem } from './indicatorEvaluator';
import {
  INDICATOR_CONFIG_STORAGE_KEY,
  loadAllIndicatorConfigs,
} from './indicatorConfigStore';
import {
  FirestoreIndicatorWeightPayload,
  syncIndicatorWeightsToFirestore,
} from '../services/firestoreWeightsSync';

export const HYBRID_INDICATOR_RELIABILITY_KEY = 'asraful_hybrid_indicator_reliability_v1';

export type IndicatorAuditVoteOutcome = 'WIN' | 'LOSS' | 'FALSE_VETO' | 'CORRECT_VETO' | 'NEUTRAL';

export interface IndicatorReliabilityCounters {
  wins: number;
  losses: number;
  falseVetoes: number;
  correctVetoes: number;
  lastUpdatedAt: number;
}

export interface AuditedSignalReliabilityRecord {
  signalId: string;
  outcome: 'TP' | 'SL';
  updatedAt: number;
  votesByIndicator: Record<string, IndicatorAuditVoteOutcome>;
}

export interface PersistedHybridReliabilityState {
  byIndicator: Record<string, IndicatorReliabilityCounters>;
  auditedSignals: Record<string, AuditedSignalReliabilityRecord>;
}

export interface IndicatorHybridMetrics {
  indicatorId: string;
  wins: number;
  losses: number;
  falseVetoes: number;
  correctVetoes: number;
  totalAudited: number;
  historicalAccuracyPct: number; // 0..100
  currentRegimeFitPct: number; // 0..100
  hybridWeightScorePct: number; // 0.6 * Historical_Accuracy + 0.4 * Current_Regime_Fit
  hybridWeightMultiplier: number; // normalized multiplier for evaluator (0.5x..1.8x)
  reliabilityPct: number; // displayed Reliability % (0..100)
  falseVetoRatePct: number; // 0..100
  needsCalibration: boolean; // >40% False Veto rate
}

export interface RegimeFitContext {
  adx14?: number | null;
  atrPct?: number | null;
  choppiness14?: number | null;
  ker14?: number | null;
  volumeRatio?: number | null;
}

const emptyState = (): PersistedHybridReliabilityState => ({
  byIndicator: {},
  auditedSignals: {},
});

export function loadHybridReliabilityState(): PersistedHybridReliabilityState {
  try {
    const raw = localStorage.getItem(HYBRID_INDICATOR_RELIABILITY_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<PersistedHybridReliabilityState>;
    return {
      byIndicator:
        parsed?.byIndicator && typeof parsed.byIndicator === 'object' ? parsed.byIndicator : {},
      auditedSignals:
        parsed?.auditedSignals && typeof parsed.auditedSignals === 'object'
          ? parsed.auditedSignals
          : {},
    };
  } catch {
    return emptyState();
  }
}

export function saveHybridReliabilityState(state: PersistedHybridReliabilityState): void {
  try {
    localStorage.setItem(HYBRID_INDICATOR_RELIABILITY_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

function applyVoteDelta(
  counters: Record<string, IndicatorReliabilityCounters>,
  indicatorId: string,
  vote: IndicatorAuditVoteOutcome,
  delta: 1 | -1
): void {
  if (vote === 'NEUTRAL') return;
  const cur = counters[indicatorId] || {
    wins: 0,
    losses: 0,
    falseVetoes: 0,
    correctVetoes: 0,
    lastUpdatedAt: Date.now(),
  };
  if (vote === 'WIN') cur.wins = Math.max(0, cur.wins + delta);
  else if (vote === 'LOSS') cur.losses = Math.max(0, cur.losses + delta);
  else if (vote === 'FALSE_VETO') cur.falseVetoes = Math.max(0, cur.falseVetoes + delta);
  else if (vote === 'CORRECT_VETO') cur.correctVetoes = Math.max(0, cur.correctVetoes + delta);
  cur.lastUpdatedAt = Date.now();
  counters[indicatorId] = cur;
}

/**
 * Records per-indicator historical wins, losses, and false/correct veto outcomes for a closed trade.
 * Idempotent per signalId, and cleanly reverses prior tallies if a trade outcome changes (e.g. TP -> SL fix).
 */
export function recordTradeIndicatorsReliability(params: {
  signalId: string;
  outcome: 'TP' | 'SL';
  votesByIndicator: Record<string, IndicatorAuditVoteOutcome>;
}): PersistedHybridReliabilityState {
  const { signalId, outcome, votesByIndicator } = params;
  const state = loadHybridReliabilityState();
  const prev = state.auditedSignals[signalId];

  // Check if identical outcome and same indicator set already recorded
  if (
    prev &&
    prev.outcome === outcome &&
    Object.keys(prev.votesByIndicator).length === Object.keys(votesByIndicator).length &&
    Object.entries(votesByIndicator).every(([k, v]) => prev.votesByIndicator[k] === v)
  ) {
    return state;
  }

  const nextCounters: Record<string, IndicatorReliabilityCounters> = { ...state.byIndicator };

  if (prev) {
    for (const [id, oldVote] of Object.entries(prev.votesByIndicator)) {
      applyVoteDelta(nextCounters, id, oldVote, -1);
    }
  }

  for (const [id, newVote] of Object.entries(votesByIndicator)) {
    applyVoteDelta(nextCounters, id, newVote, 1);
  }

  const nextState: PersistedHybridReliabilityState = {
    byIndicator: nextCounters,
    auditedSignals: {
      ...state.auditedSignals,
      [signalId]: {
        signalId,
        outcome,
        updatedAt: Date.now(),
        votesByIndicator,
      },
    },
  };
  saveHybridReliabilityState(nextState);
  scheduleHybridWeightsCloudSync();
  return nextState;
}

/**
 * Batch-reconciles closed trades (using stored entryIndicatorSnapshot) so reliability stats
 * cover closed signals across the history without needing manual audit of every single trade.
 */
export function reconcileHybridReliabilityFromSignals(
  signals: CentralSignalRecord[],
  enabledMap: Record<string, boolean>
): PersistedHybridReliabilityState {
  let state = loadHybridReliabilityState();
  let mutated = false;
  const nextCounters: Record<string, IndicatorReliabilityCounters> = { ...state.byIndicator };
  const nextAudited: Record<string, AuditedSignalReliabilityRecord> = { ...state.auditedSignals };

  for (const sig of signals) {
    const isSl = sig.signalStatus === 'SL HIT';
    const isTp = !isSl && (sig.signalStatus === 'TP HIT' || (sig.tpTargets || []).some((t) => Boolean(t.hit)));
    if (!isSl && !isTp) continue;
    if (!sig.entryIndicatorSnapshot?.length) continue;

    const outcome: 'TP' | 'SL' = isSl ? 'SL' : 'TP';
    const existing = nextAudited[sig.id];
    if (existing && existing.outcome === outcome) continue;

    const favorable: 'BULLISH' | 'BEARISH' = sig.direction === 'LONG' ? 'BULLISH' : 'BEARISH';
    const opposing: 'BULLISH' | 'BEARISH' = sig.direction === 'LONG' ? 'BEARISH' : 'BULLISH';
    const votes: Record<string, IndicatorAuditVoteOutcome> = {};

    for (const item of sig.entryIndicatorSnapshot) {
      if (!isIndicatorEnabled(enabledMap, item.id) && !sig.enabledIndicatorIdsAtEntry?.includes(item.id)) {
        continue;
      }
      if (outcome === 'TP') {
        if (item.signal === favorable) votes[item.id] = 'WIN';
        else if (item.signal === 'BLOCKED' || item.signal === opposing) votes[item.id] = 'FALSE_VETO';
        else votes[item.id] = 'NEUTRAL';
      } else {
        if (item.signal === favorable) votes[item.id] = 'LOSS';
        else if (item.signal === 'BLOCKED' || item.signal === opposing) votes[item.id] = 'CORRECT_VETO';
        else votes[item.id] = 'NEUTRAL';
      }
    }

    if (existing) {
      for (const [id, oldVote] of Object.entries(existing.votesByIndicator)) {
        applyVoteDelta(nextCounters, id, oldVote, -1);
      }
    }
    for (const [id, newVote] of Object.entries(votes)) {
      applyVoteDelta(nextCounters, id, newVote, 1);
    }

    nextAudited[sig.id] = {
      signalId: sig.id,
      outcome,
      updatedAt: Date.now(),
      votesByIndicator: votes,
    };
    mutated = true;
  }

  if (mutated) {
    state = { byIndicator: nextCounters, auditedSignals: nextAudited };
    saveHybridReliabilityState(state);
    scheduleHybridWeightsCloudSync();
  }
  return state;
}

/**
 * Computes Current Regime Fit (0-100) for an indicator given ADX, KER, CHOP, ATR%, and Volume Ratio.
 */
export function computeCurrentRegimeFitPct(
  indicatorId: string,
  category: string | undefined,
  ctx?: RegimeFitContext
): number {
  const adx = typeof ctx?.adx14 === 'number' && Number.isFinite(ctx.adx14) ? ctx.adx14 : 22;
  const atrPct = typeof ctx?.atrPct === 'number' && Number.isFinite(ctx.atrPct) ? ctx.atrPct : 0.9;
  const chop = typeof ctx?.choppiness14 === 'number' && Number.isFinite(ctx.choppiness14) ? ctx.choppiness14 : 50;
  const ker = typeof ctx?.ker14 === 'number' && Number.isFinite(ctx.ker14) ? ctx.ker14 : 0.3;
  const volRatio = typeof ctx?.volumeRatio === 'number' && Number.isFinite(ctx.volumeRatio) ? ctx.volumeRatio : 1.05;

  const isTrendCat =
    category === 'Trend & Moving Averages' ||
    ['ema_ribbon', 'hma_trend', 'supertrend', 'adx_filter', 'ichimoku', 'ker_14', 'check_htf_alignment', 'check_chandelier_exit'].includes(indicatorId);
  const isVolFlowCat =
    category === 'Volume, VPVR & Orderflow' ||
    ['vwap_vol', 'vpvr_profile', 'cvd_obv', 'delta_river', 'footprint_imbalance', 'footprint_absorption'].includes(indicatorId);
  const isOscCat =
    category === 'Oscillators & Volatility' ||
    ['rsi_14', 'stoch_rsi', 'cci_20', 'williams_r', 'mfi_14', 'zscore_20', 'choppiness_14', 'ttm_squeeze'].includes(indicatorId);

  let fit = 68;

  if (isTrendCat) {
    // Trend indicators excel when ADX >= 22, KER >= 0.28, CHOP <= 55
    fit = 55;
    if (adx >= 25) fit += 20;
    else if (adx >= 20) fit += 12;
    else fit -= 8;
    if (ker >= 0.34) fit += 12;
    else if (ker < 0.22) fit -= 10;
    if (chop <= 50) fit += 8;
    else if (chop >= 60) fit -= 12;
  } else if (isVolFlowCat) {
    // Orderflow & VPVR excel when relative volume >= 1.05x
    fit = 62;
    if (volRatio >= 1.5) fit += 25;
    else if (volRatio >= 1.05) fit += 15;
    else if (volRatio < 0.7) fit -= 14;
    if (atrPct >= 0.4 && atrPct <= 3.0) fit += 6;
  } else if (isOscCat) {
    // Oscillators work best in structured volatility without extreme blowout
    fit = 66;
    if (atrPct >= 0.35 && atrPct <= 2.4) fit += 12;
    if (chop >= 38 && chop <= 58) fit += 10;
    else if (chop > 63) fit -= 10;
    if (adx >= 18 && adx <= 36) fit += 6;
  } else if (category === 'SMC & Pivots' || indicatorId.startsWith('smc_')) {
    fit = 68 + (volRatio >= 1.0 ? 10 : 0) + (atrPct >= 0.35 ? 8 : -5);
  } else if (category === 'AI & Quantitative Suite' || indicatorId.startsWith('ai_')) {
    fit = 66 + (ker >= 0.26 ? 12 : -4) + (volRatio >= 0.9 ? 8 : -4);
  } else {
    fit = 65 + (adx >= 20 ? 10 : 0) + (volRatio >= 0.95 ? 8 : 0);
  }

  return Math.max(30, Math.min(96, Math.round(fit)));
}

/**
 * Computes Hybrid Weight Score = (0.6 * Historical_Accuracy) + (0.4 * Current_Regime_Fit),
 * Reliability %, and Calibration Flag (>40% False Veto rate -> 'Needs Calibration').
 */
export function getIndicatorHybridMetrics(params: {
  indicatorId: string;
  category?: string;
  regimeContext?: RegimeFitContext;
  stateOverride?: PersistedHybridReliabilityState;
}): IndicatorHybridMetrics {
  const { indicatorId, category, regimeContext, stateOverride } = params;
  const state = stateOverride ?? loadHybridReliabilityState();
  const rec = state.byIndicator[indicatorId] || {
    wins: 0,
    losses: 0,
    falseVetoes: 0,
    correctVetoes: 0,
    lastUpdatedAt: 0,
  };

  const correctTotal = rec.wins + rec.correctVetoes;
  const wrongTotal = rec.losses + rec.falseVetoes;
  const totalAudited = correctTotal + wrongTotal;

  // Empirical accuracy once audited trades exist (Laplace prior of 65% smoothed with 1.5 pseudocounts)
  const historicalAccuracyPct =
    totalAudited > 0
      ? Math.round(((correctTotal + 1.5 * 0.65) / (totalAudited + 1.5)) * 100)
      : 65;

  // Direct Reliability % for UI badge (pure empirical % when >= 2 audited events, else smoothed)
  const reliabilityPct =
    totalAudited >= 2
      ? Math.round((correctTotal / totalAudited) * 100)
      : historicalAccuracyPct;

  const totalVetoCalls = rec.falseVetoes + rec.correctVetoes;
  const falseVetoRatePct =
    totalVetoCalls > 0 ? Math.round((rec.falseVetoes / totalVetoCalls) * 100) : 0;

  const needsCalibration = rec.falseVetoes >= 1 && falseVetoRatePct > 40;
  const currentRegimeFitPct = computeCurrentRegimeFitPct(indicatorId, category, regimeContext);

  const hybridWeightScorePct = Number(
    (0.6 * historicalAccuracyPct + 0.4 * currentRegimeFitPct).toFixed(1)
  );

  // Normalized voting multiplier centered at 65% baseline (downweighted if Needs Calibration)
  const calibrationFactor = needsCalibration ? 0.85 : 1.0;
  const hybridWeightMultiplier = Number(
    Math.max(0.5, Math.min(1.85, (hybridWeightScorePct / 65) * calibrationFactor)).toFixed(2)
  );

  return {
    indicatorId,
    wins: rec.wins,
    losses: rec.losses,
    falseVetoes: rec.falseVetoes,
    correctVetoes: rec.correctVetoes,
    totalAudited,
    historicalAccuracyPct,
    currentRegimeFitPct,
    hybridWeightScorePct,
    hybridWeightMultiplier,
    reliabilityPct,
    falseVetoRatePct,
    needsCalibration,
  };
}

/**
 * Fast lookup used during live scanning / evaluation to downgrade hard 'BLOCKED' vetoes
 * to soft warnings when an indicator's False Veto Rate exceeds 40%.
 */
export function getCalibrationStatusForIndicator(
  indicatorId: string,
  stateOverride?: PersistedHybridReliabilityState
): { needsCalibration: boolean; falseVetoRatePct: number; falseVetoes: number; correctVetoes: number } {
  const state = stateOverride ?? loadHybridReliabilityState();
  const rec = state.byIndicator[indicatorId];
  if (!rec) {
    return { needsCalibration: false, falseVetoRatePct: 0, falseVetoes: 0, correctVetoes: 0 };
  }
  const totalVetoCalls = rec.falseVetoes + rec.correctVetoes;
  const falseVetoRatePct =
    totalVetoCalls > 0 ? Math.round((rec.falseVetoes / totalVetoCalls) * 100) : 0;
  return {
    needsCalibration: rec.falseVetoes >= 1 && falseVetoRatePct > 40,
    falseVetoRatePct,
    falseVetoes: rec.falseVetoes,
    correctVetoes: rec.correctVetoes,
  };
}

export function downgradeCalibratedVetoes(
  items: EvaluatedIndicatorItem[],
  stateOverride?: PersistedHybridReliabilityState
): EvaluatedIndicatorItem[] {
  const state = stateOverride ?? loadHybridReliabilityState();
  return items.map((item) => {
    if (item.signal !== 'BLOCKED') return item;
    const cal = getCalibrationStatusForIndicator(item.id, state);
    if (!cal.needsCalibration) return item;
    return {
      ...item,
      signal: 'NEUTRAL',
      badge: `${item.badge} · SOFT WARN`,
      detail: `[Needs Calibration: ${cal.falseVetoRatePct}% False Veto Rate — converted to soft warning] ${item.detail}`,
    };
  });
}

let hybridSyncTimer: ReturnType<typeof setTimeout> | null = null;

export function exportHybridWeightsForSync(
  stateOverride?: PersistedHybridReliabilityState,
  regimeContext?: RegimeFitContext
): FirestoreIndicatorWeightPayload[] {
  const state = stateOverride ?? loadHybridReliabilityState();
  const configs = loadAllIndicatorConfigs();
  const allIds = new Set<string>([
    ...Object.keys(state.byIndicator || {}),
    ...Object.keys(configs || {}),
  ]);

  const out: FirestoreIndicatorWeightPayload[] = [];
  for (const indicatorId of allIds) {
    if (!indicatorId || indicatorId.length < 2) continue;
    const metrics = getIndicatorHybridMetrics({
      indicatorId,
      regimeContext,
      stateOverride: state,
    });
    const cfgWeight = configs[indicatorId]?.voteWeight;
    const voteWeight =
      typeof cfgWeight === 'number' && Number.isFinite(cfgWeight)
        ? Math.max(0.5, Math.min(5.0, Number(cfgWeight.toFixed(2))))
        : Math.max(0.5, Math.min(5.0, Number(metrics.hybridWeightMultiplier.toFixed(2))));

    out.push({
      indicatorId,
      wins: metrics.wins,
      losses: metrics.losses,
      falseVetoes: metrics.falseVetoes,
      correctVetoes: metrics.correctVetoes,
      historicalWinRatePct: metrics.historicalAccuracyPct,
      regimeFitPct: metrics.currentRegimeFitPct,
      hybridWeightScore: metrics.hybridWeightScorePct,
      falseVetoRatePct: metrics.falseVetoRatePct,
      needsCalibration: metrics.needsCalibration,
      voteWeight,
    });
  }
  return out;
}

export function mergeExternalHybridWeights(
  remote: Record<string, Partial<FirestoreIndicatorWeightPayload>>
): PersistedHybridReliabilityState {
  const state = loadHybridReliabilityState();
  if (!remote || typeof remote !== 'object') return state;

  const nextCounters: Record<string, IndicatorReliabilityCounters> = { ...state.byIndicator };
  const allConfigs = loadAllIndicatorConfigs();
  let stateMutated = false;
  let configMutated = false;

  for (const [rawId, rec] of Object.entries(remote)) {
    if (!rec || typeof rec !== 'object') continue;
    const id = String(rec.indicatorId || rawId);
    if (!id || id.length < 2) continue;

    const rWins = Math.max(0, Math.round(Number(rec.wins) || 0));
    const rLosses = Math.max(0, Math.round(Number(rec.losses) || 0));
    const rFalseV = Math.max(0, Math.round(Number(rec.falseVetoes) || 0));
    const rCorrV = Math.max(0, Math.round(Number(rec.correctVetoes) || 0));
    const remoteTotal = rWins + rLosses + rFalseV + rCorrV;

    const local = nextCounters[id];
    const localTotal = local
      ? local.wins + local.losses + local.falseVetoes + local.correctVetoes
      : 0;

    if (remoteTotal > localTotal) {
      nextCounters[id] = {
        wins: Math.max(local?.wins || 0, rWins),
        losses: Math.max(local?.losses || 0, rLosses),
        falseVetoes: Math.max(local?.falseVetoes || 0, rFalseV),
        correctVetoes: Math.max(local?.correctVetoes || 0, rCorrV),
        lastUpdatedAt: Date.now(),
      };
      stateMutated = true;
    }

    const rVoteWeight = Number(rec.voteWeight);
    if (Number.isFinite(rVoteWeight) && rVoteWeight >= 0.5 && rVoteWeight <= 5.0) {
      const existingCfg = allConfigs[id] || { params: {}, voteWeight: 1.0, updatedAt: 0 };
      if (!existingCfg.updatedAt || remoteTotal > localTotal) {
        const clamped = Number(rVoteWeight.toFixed(2));
        if (existingCfg.voteWeight !== clamped) {
          allConfigs[id] = {
            ...existingCfg,
            voteWeight: clamped,
            updatedAt: Date.now(),
          };
          configMutated = true;
        }
      }
    }
  }

  let nextState = state;
  if (stateMutated) {
    nextState = {
      ...state,
      byIndicator: nextCounters,
    };
    saveHybridReliabilityState(nextState);
  }
  if (configMutated) {
    try {
      localStorage.setItem(INDICATOR_CONFIG_STORAGE_KEY, JSON.stringify(allConfigs));
    } catch {
      // ignore quota errors
    }
  }
  return nextState;
}

export function scheduleHybridWeightsCloudSync(): void {
  if (typeof window === 'undefined') return;
  if (hybridSyncTimer) {
    clearTimeout(hybridSyncTimer);
  }
  hybridSyncTimer = setTimeout(() => {
    hybridSyncTimer = null;
    const payloads = exportHybridWeightsForSync();
    if (payloads.length === 0) return;
    void syncIndicatorWeightsToFirestore(payloads).catch((err) => {
      console.warn('Indicator weights sync skipped:', err instanceof Error ? err.message : err);
    });
  }, 1500);
}
