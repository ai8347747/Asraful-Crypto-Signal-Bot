/**
 * Dynamic Indicator Weighting for High-Beta & Meme Perpetual Pairs.
 *
 * Automatically detects high-volatility / meme pairs (e.g., FARTCOIN, 1000PEPE,
 * BANANAS31, or ANY pair whose live 15M ATR exceeds 1.2%) and:
 *  - DOUBLES (2.0x) the voting weight of leading orderflow indicators:
 *      • CVD / OBV Aggressive Flow (cvd_obv)
 *      • Delta River Net Delta & Slope (delta_river)
 *      • Footprint 300% Stacked Imbalance (footprint_imbalance)
 *  - HALVES (0.5x) the voting weight of lagging trend/model indicators:
 *      • AI Lorentzian Classification (ai_lorentzian)
 *      • Higher-Timeframe 1H & 4H Align (check_htf_alignment)
 *      • EMA Ribbon 20 / 50 / 200 (ema_ribbon)
 */

export const HIGH_BETA_ATR_THRESHOLD_PCT = 1.2;

export const HIGH_BETA_MEME_BASES = new Set<string>([
  'FARTCOIN',
  '1000PEPE',
  'PEPE',
  'BANANAS31',
  '1000SHIB',
  'SHIB',
  '1000BONK',
  'BONK',
  '1000FLOKI',
  'FLOKI',
  'WIF',
  'DOGE',
  'POPCAT',
  'BRETT',
  'MEW',
  'BOME',
  'NEIRO',
  'PNUT',
  'ACT',
  'MOODENG',
  'GOAT',
  'TURBO',
  'MEME',
  'TRUMP',
  'MELANIA',
  'PENGU',
  'SPX',
  'GIGACHAD',
  'AI16Z',
  'VIRTUAL',
  'VINE',
  'CHILLGUY',
  'TOSHI',
  'DOGS',
  'HMSTR',
  'NOT',
  'PEOPLE',
  'ORDI',
  'SATS',
  '1000SATS',
  '1000RATS',
  '1000LUNC',
  '1000XEC',
  '1000CAT',
  '1000CHEEMS',
  '1000WHY',
  'BABYDOGE',
  '1MBABYDOGE',
  'MOG',
  '1000000MOG',
  'PONKE',
  'SLERF',
  'MYRO',
  'DEGEN',
  'HIPPO',
  'SWARMS',
  'GRIFFAIN',
  'ALCH',
  'ARC',
  'ZEREBRO',
  'PIPPIN',
  'TST',
  'BROCCOLI714',
  'MUBARAK',
  'TUT',
  'SIREN',
  'JELLYJELLY',
  'KOMA',
  'CHILLGUY',
  'PENGU',
  'ANIME',
  'VANA',
  'USUAL',
  'MORPHO',
]);

export const LEADING_ORDERFLOW_INDICATOR_IDS = new Set<string>([
  'cvd_obv',
  'delta_river',
  'footprint_imbalance',
]);

export const LAGGING_INDICATOR_IDS = new Set<string>([
  'ai_lorentzian',
  'check_htf_alignment',
  'htf_alignment',
  'ema_ribbon',
]);

export interface HighBetaWeightingProfile {
  isHighBeta: boolean;
  isMemeSymbol: boolean;
  isHighAtr: boolean;
  atr15mPct: number | null;
  triggerReason: string;
  leadingMultiplier: number; // 2.0 when active, 1.0 otherwise
  laggingMultiplier: number; // 0.5 when active, 1.0 otherwise
}

export function isHighBetaMemeSymbol(symbol?: string | null): boolean {
  if (!symbol) return false;
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const base = clean.replace(/(USDT|USDC|BUSD|PERP|USD)$/i, '');
  if (!base) return false;
  if (HIGH_BETA_MEME_BASES.has(base)) return true;
  // Perpetual multiplier contracts (1000*, 10000*, 1M*) are overwhelmingly high-beta meme pairs
  if (/^(1000|10000|1000000|1M)[A-Z0-9]{2,}$/.test(base)) return true;
  // Explicit meme token substrings
  if (/(PEPE|DOGE|SHIB|BONK|FLOKI|FART|BANANA|MEME|INU|CAT|FROG|WIF|POPCAT|PNUT|MOODENG)/.test(base)) {
    return true;
  }
  return false;
}

export function detectHighBetaProfile(params: {
  symbol?: string | null;
  atr15mPct?: number | null;
}): HighBetaWeightingProfile {
  const { symbol, atr15mPct } = params;
  const isMemeSymbol = isHighBetaMemeSymbol(symbol);
  const validAtr =
    typeof atr15mPct === 'number' && Number.isFinite(atr15mPct) && atr15mPct > 0
      ? Number(atr15mPct.toFixed(2))
      : null;
  const isHighAtr = validAtr !== null && validAtr > HIGH_BETA_ATR_THRESHOLD_PCT;
  const isHighBeta = isMemeSymbol || isHighAtr;

  let triggerReason = 'Standard weighting (1.0x)';
  if (isMemeSymbol && isHighAtr && validAtr !== null) {
    triggerReason = `Meme/High-Beta + 15M ATR ${validAtr.toFixed(2)}% (>1.2%)`;
  } else if (isMemeSymbol) {
    triggerReason = `High-Beta / Meme Pair (${(symbol || '').toUpperCase().replace(/USDT$/i, '')})`;
  } else if (isHighAtr && validAtr !== null) {
    triggerReason = `High Volatility 15M ATR ${validAtr.toFixed(2)}% (>1.2%)`;
  }

  return {
    isHighBeta,
    isMemeSymbol,
    isHighAtr,
    atr15mPct: validAtr,
    triggerReason,
    leadingMultiplier: isHighBeta ? 2.0 : 1.0,
    laggingMultiplier: isHighBeta ? 0.5 : 1.0,
  };
}

export function getDynamicIndicatorWeightMultiplier(
  indicatorId: string,
  profile: HighBetaWeightingProfile
): number {
  if (!profile.isHighBeta) return 1.0;
  if (LEADING_ORDERFLOW_INDICATOR_IDS.has(indicatorId)) {
    return profile.leadingMultiplier; // 2.0x
  }
  if (LAGGING_INDICATOR_IDS.has(indicatorId)) {
    return profile.laggingMultiplier; // 0.5x
  }
  return 1.0;
}
