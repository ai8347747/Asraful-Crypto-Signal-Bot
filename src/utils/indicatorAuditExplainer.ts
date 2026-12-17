export interface IndicatorAuditBreakdown {
  whatHappened: string;
  whyHappened: string;
  actionFix: string;
}

export interface IndicatorAuditContext {
  id: string;
  name: string;
  category?: string;
  direction: 'LONG' | 'SHORT';
  outcome: 'SL' | 'TP';
  classification: 'MISLEADING' | 'WARNED' | 'CONFIRMED' | 'OPPOSED' | 'NEUTRAL';
  entrySignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  entryBadge: string;
  entryReading: string;
  exitSignal: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'BLOCKED';
  exitBadge: string;
  exitReading: string;
  entryAtrPct?: number | null;
  exitAtrPct?: number | null;
  atrExpansionRatio?: number | null;
  btcMovePct?: number | null;
  mfePct?: number | null;
  maePct?: number | null;
  candlesToExit?: number | null;
  highestTpLevel?: number;
  entryRsiVal?: number | null;
  entryAdxVal?: number | null;
  entryVolRatio?: number | null;
  isInactive?: boolean;
}

function extractFirstNumber(text: string, regex: RegExp): number | null {
  if (!text) return null;
  const m = text.match(regex);
  if (!m) return null;
  const val = parseFloat(m[1]);
  return Number.isFinite(val) ? val : null;
}

function extractRsi(badge: string, reading: string, fallback?: number | null): number | null {
  return (
    extractFirstNumber(`${badge} ${reading}`, /RSI(?:\(14\))?\s*[:=]?\s*([\d.]+)/i) ??
    extractFirstNumber(`${badge} ${reading}`, /([\d.]+)\s*(?:oversold|overbought)/i) ??
    (typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : null)
  );
}

function extractAdx(badge: string, reading: string, fallback?: number | null): number | null {
  return (
    extractFirstNumber(`${badge} ${reading}`, /ADX(?:\(14\))?\s*[:=]?\s*([\d.]+)/i) ??
    (typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : null)
  );
}

function extractVolRatio(badge: string, reading: string, fallback?: number | null): number | null {
  return (
    extractFirstNumber(`${badge} ${reading}`, /([\d.]+)\s*x/i) ??
    (typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : null)
  );
}

function extractZScore(badge: string, reading: string): number | null {
  return extractFirstNumber(`${badge} ${reading}`, /Z(?:[-\s]?Score)?\s*[:=]?\s*([+-]?[\d.]+)\s*σ?/i)
    ?? extractFirstNumber(`${badge} ${reading}`, /([+-]?[\d.]+)\s*σ/i);
}

function extractBasisPct(badge: string, reading: string): number | null {
  return extractFirstNumber(`${badge} ${reading}`, /([+-]?[\d.]+)\s*%/i);
}

/**
 * Generates dynamic, indicator-specific 3-part analysis (What Happened / Why / Action & Fix)
 * in a natural Bangla + English mixed style for EVERY active indicator across ALL Post-Mortem tabs.
 */
export function generateIndicatorAuditBreakdown(ctx: IndicatorAuditContext): IndicatorAuditBreakdown {
  const {
    id,
    name,
    direction,
    outcome,
    classification,
    entrySignal,
    entryBadge,
    entryReading,
    exitSignal,
    exitBadge,
    exitReading,
    entryAtrPct,
    exitAtrPct,
    atrExpansionRatio,
    btcMovePct,
    mfePct,
    candlesToExit,
    highestTpLevel = 1,
  } = ctx;

  const isSl = outcome === 'SL';
  const exitLabel = isSl ? 'SL Hit' : `TP${highestTpLevel} Hit`;
  const isFaulty = isSl
    ? classification === 'MISLEADING'
    : classification === 'OPPOSED';
  const isCorrectWarning = isSl && classification === 'WARNED';
  const isConfirmedWin = !isSl && classification === 'CONFIRMED';

  const entRsi = extractRsi(entryBadge, entryReading, ctx.entryRsiVal);
  const exRsi = extractRsi(exitBadge, exitReading, null);
  const entAdx = extractAdx(entryBadge, entryReading, ctx.entryAdxVal);
  const entVol = extractVolRatio(entryBadge, entryReading, ctx.entryVolRatio);
  const entZ = extractZScore(entryBadge, entryReading);
  const entBasis = extractBasisPct(entryBadge, entryReading);
  const flipped = entrySignal !== exitSignal;

  // ============================================================================
  // 1. CORRECT WARNINGS BEFORE SL HIT (Warned Against Trade)
  // ============================================================================
  if (isCorrectWarning) {
    let whyReason = '';
    switch (id) {
      case 'supertrend':
        whyReason = `ATR-ভিত্তিক Supertrend(10,3) স্ট্রাকচার Entry-র আগেই counter-${direction} (${entryBadge}) ছিল, অর্থাৎ হায়ার Volatility Band ভাঙা যায়নি।`;
        break;
      case 'check_btc_guard':
      case 'btc_guard': {
        const btcNote =
          typeof btcMovePct === 'number' && Number.isFinite(btcMovePct)
            ? ` ট্রেড চলাকালীন BTC ${btcMovePct >= 0 ? '+' : ''}${btcMovePct.toFixed(2)}% মুভ করেছে।`
            : '';
        whyReason = `Entry-র আগেই BTC-র মোমেন্টাম ও ডোমিন্যান্স (${entryBadge}) ${direction} সেটআপের বিপক্ষে ছিল, তাই BTC correlation drag প্রাইসকে SL-এ টেনে নিয়েছে।${btcNote}`;
        break;
      }
      case 'rsi_14': {
        const rsiText = entRsi !== null ? `${entRsi.toFixed(1)}` : entryBadge;
        const zoneTag =
          entRsi !== null ? (entRsi < 32 ? 'Oversold' : entRsi > 68 ? 'Overbought' : 'Counter-Zone') : entrySignal;
        whyReason = `RSI(14) ছিল ${rsiText} (${zoneTag}) — extreme exhaustion জোনে থাকায় ${direction} ফলো-থ্রু না হয়ে mean-reversion রিভার্সাল হয়েছে (${exitLabel} সময়ে ${exRsi !== null ? exRsi.toFixed(1) : exitBadge})।`;
        break;
      }
      case 'stoch_rsi':
      case 'cci_20':
      case 'williams_r':
      case 'mfi_14':
        whyReason = `Entry সময়ে ${name} এর রিডিং ছিল ${entryBadge} (${entryReading}) — তীব্র ${direction === 'SHORT' ? 'Oversold' : 'Overbought'} Exhaustion ধরে আগেই বাউন্স/রিভার্সালের সতর্কতা দিয়েছিল।`;
        break;
      case 'rsi_macd_div':
        whyReason = `Entry-তেই ${entryBadge} (${entryReading}) ডাইভার্জেন্স শনাক্ত করেছিল, যা প্রাইসের ${direction} মোমেন্টাম দুর্বল হওয়ার স্পষ্ট সংকেত দিয়েছিল।`;
        break;
      case 'adx_filter':
      case 'choppiness_14':
      case 'ker_14':
        whyReason = `${entAdx !== null && entAdx < 22 ? `কম ADX (${entAdx.toFixed(1)} < 22)` : entryBadge} (${entryReading}) নির্দেশ করছিল মার্কেট chop/low-efficiency জোনে আছে এবং পরিষ্কার ট্রেন্ড ব্রেকআউট নেই।`;
        break;
      case 'zscore_20':
        whyReason = `প্রাইস 20-bar mean থেকে অনেক বেশি দূরে (${entZ !== null ? `${entZ.toFixed(2)}σ` : entryBadge}) ছড়িয়ে পড়েছিল, তাই mean-এ ফিরে আসার চাপ প্রবল ছিল।`;
        break;
      case 'check_spot_perp_basis':
        whyReason = `Perp এবং Spot দামের মধ্যে ${entBasis !== null && entBasis < 0 ? 'Negative Backwardation' : 'Crowded Contango'} (${entryBadge}) ডিসলোকেশন Entry-র আগেই স্পট ডিমান্ডের অভাব দেখিয়েছিল।`;
        break;
      case 'smc_zones':
      case 'smc_structure':
      case 'check_fvg_breaker':
        whyReason = `প্রাইস ঠিক বিপরীত SMC Unmitigated OB/FVG বা Market Structure (${entryBadge}) জোনের মুখে থাকায় ওখান থেকেই তীব্র রিভার্সাল এসেছে।`;
        break;
      case 'rs_vs_btc':
        whyReason = `Relative Strength vs BTC (${entryBadge}) দেখাচ্ছিল কয়েনটি BTC-র তুলনায় ${direction}-এর বিপরীতে দুর্বল/শক্তিশালী ছিল, ফলে ${direction} ফলো-থ্রু ব্যর্থ হয়েছে।`;
        break;
      default:
        whyReason = `Entry রিডিং ছিল ${entrySignal} · ${entryBadge} (${entryReading}) — এটি ট্রেডের আগেই counter-${direction} মোমেন্টাম, ডাইভার্জেন্স বা স্ট্রাকচার কনফ্লিক্ট শনাক্ত করেছিল।`;
        break;
    }

    return {
      whatHappened: `Entry সময়েই এই ইন্ডিকেটরটি (${name} · ${entrySignal} · ${entryBadge}) ট্রেডের বিপক্ষে ওয়ার্নিং দিয়েছিল, যা পরে SL Hit (${exitBadge}) হওয়ার মাধ্যমে সঠিক প্রমাণিত হয়েছে।`,
      whyHappened: whyReason,
      actionFix: `এই ইন্ডিকেটরের Veto Weight বাড়িয়ে দিন যাতে ভবিষ্যতে এটি ওয়ার্নিং দিলে ট্রেড সরাসরি ব্লক হয়।`,
    };
  }

  // ============================================================================
  // 2. FAULTY / MISLEADING ON SL (or OPPOSED / FALSE VETO ON TP)
  // ============================================================================
  if (isFaulty) {
    if (!isSl) {
      // OPPOSED on winning TP trade (False Veto / Over-Conservative)
      if (id === 'rsi_14' || id === 'zscore_20') {
        return {
          whatHappened: `Entry সময়ে ${name} ${entrySignal} (${entryBadge}) দেখিয়ে winning ${direction} ট্রেডের বিরুদ্ধে ওয়ার্নিং দিয়েছিল, কিন্তু প্রাইস শক্তভাবে ${exitLabel} (${exitBadge}) করেছে।`,
          whyHappened: `শক্তিশালী ট্রেন্ড এক্সপ্যানশনে প্রাইস ওভারএক্সটেন্ডেড থাকলেও momentum continuation চলমান থাকে — এই ইন্ডিকেটর early exhaustion ধরে False Veto দিয়েছে।`,
          actionFix: `${id === 'rsi_14' ? 'RSI কেবল Extreme (< 28 বা > 72 + Climax Volume) ছাড়া solo hard-block না করে soft warning রাখুন।' : 'Z-Score ব্লক কেবল high-volume exhaustion-এর সাথে কম্বাইন করুন যাতে strong trend miss না হয়।'}`,
        };
      }
      return {
        whatHappened: `Entry সময়ে ${name} ${entrySignal} (${entryBadge}) রিডিং দিয়ে ${direction}-এর বিপক্ষে ছিল, তবে প্রাইস ${exitLabel} (${exitBadge}) টার্গেট অর্জন করেছে।`,
        whyHappened: `সাময়িক pullback বা ধীর smoothing-এর কারণে early opposing read তৈরি হয়েছিল, যেখানে হায়ার কনফ্লুয়েন্স ${direction} ট্রেন্ডকে টেনে নিয়ে গেছে।`,
        actionFix: `যদি এই ইন্ডিকেটরের False Veto রেট >40% হয়, তবে এটিকে hard-veto থেকে soft warning-এ কনভার্ট রাখুন।`,
      };
    }

    // MISLEADING on SL trade: Detailed indicator-wise root cause + concrete fix!
    switch (id) {
      case 'rsi_14': {
        const rsiText = entRsi !== null ? `${entRsi.toFixed(1)}` : entryBadge;
        const hitRsiText = exRsi !== null ? `${exRsi.toFixed(1)}` : exitBadge;
        const isOversoldShort = direction === 'SHORT' && entRsi !== null && entRsi < 32;
        const isOverboughtLong = direction === 'LONG' && entRsi !== null && entRsi > 68;
        if (isOversoldShort || isOverboughtLong) {
          return {
            whatHappened: `Entry সময়ে ${entrySignal} সিগন্যাল দিয়েছিল, যদিও RSI(14) তখন ${rsiText} (${isOversoldShort ? 'Oversold' : 'Overbought'}) জোনে ছিল। পরে প্রাইস রিভার্স করে ${exitLabel} সময়ে ${hitRsiText}-এ গেছে।`,
            whyHappened: `${isOversoldShort ? 'RSI < 32 Oversold' : 'RSI > 68 Overbought'} জোনে থাকা সত্ত্বেও সেটিকে bearish/bullish continuation হিসেবে গণ্য করায় selling/buying exhaustion trap-এ পড়েছে।`,
            actionFix: `${isOversoldShort ? 'RSI < 32 হলে BEARISH না ধরে OVERSOLD_VETO হিসেবে সেট করুন' : 'RSI > 68 হলে BULLISH না ধরে OVERBOUGHT_VETO হিসেবে সেট করুন'} এবং WAIT_PULLBACK চালু করুন।`,
          };
        }
        return {
          whatHappened: `Entry সময়ে RSI(14) ${entrySignal} (${rsiText}) হয়ে ${direction} কনফার্ম করেছিল, কিন্তু ${exitLabel} সময়ে ${exitSignal} (${hitRsiText})-এ ${flipped ? 'ফ্লিপ' : 'ল্যাগ'} করেছে।`,
          whyHappened: `মোমেন্টাম দুর্বল হয়ে divergence তৈরি হলেও প্রাইস ফ্লিপ করার আগে 14-bar RSI দ্রুত রিভার্সাল আটকাতে পারেনি।`,
          actionFix: `RSI কনফার্মেশনের পাশাপাশি RSI divergence ও StochRSI %K exhaustion ফিল্টার (15 / 85) একসাথে যুক্ত করুন।`,
        };
      }

      case 'ema_ribbon':
        return {
          whatHappened: `Entry সময়ে EMA Ribbon (${entryBadge}) ${direction} ট্রেন্ড কনফার্ম করেছিল; ${exitLabel} সময়ে এটি ${exitSignal} (${exitBadge}) অবস্থায় ${flipped ? 'উল্টে গেছে' : 'আটকে ছিল'}।`,
          whyHappened: `Trend lag — EMA20/50/200 lagging moving average হওয়ায় প্রাইস হঠাৎ mean-reversion করলে EMA cross দেরিতে প্রতিক্রিয়া দেখিয়েছে।`,
          actionFix: `EMA Ribbon-এর সাথে Price vs EMA20 stretch limit এবং Z-Score (±1.5σ) Anti-Chase ফিল্টার যুক্ত করুন।`,
        };

      case 'supertrend':
        return {
          whatHappened: `Entry সময়ে Supertrend(10,3) ${entrySignal} (${entryBadge}) থেকে ${direction} সাপোর্ট দিয়েছিল, কিন্তু রিভার্সালে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `ATR(10) × 3.0 ব্যান্ড প্রশস্ত হওয়ায় দ্রুত counter-move শুরু হওয়ার পরও Supertrend দেরিতে flip করেছে${typeof atrExpansionRatio === 'number' && atrExpansionRatio >= 1.25 ? ` (ATR ${atrExpansionRatio.toFixed(2)}x বেড়েছে)` : ''}।`,
          actionFix: `হাই-ভোলাটিলিটি কয়েনে Supertrend ATR multiplier কমানোর পরীক্ষা করুন অথবা Chandelier Exit-এর সাথে ডাবল কনফার্মেশন নিন।`,
        };

      case 'ichimoku':
        return {
          whatHappened: `Entry সময়ে Ichimoku (${entryBadge}) ${direction} দিকে ${entrySignal} ছিল, কিন্তু ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `Tenkan/Kijun (9/26) এবং Kumo Cloud (52) দীর্ঘ smoothing পিরিয়ডের কারণে হঠাৎ রিভার্সাল ধরতে trend lag দেখিয়েছে।`,
          actionFix: `Kumo Cloud breakout ছাড়া এবং Price Cloud-এর খুব কাছে থাকলে WAIT_PULLBACK মোডে অপেক্ষা করুন।`,
        };

      case 'macd_12_26_9':
        return {
          whatHappened: `Entry সময়ে MACD(12,26,9) ${entrySignal} (${entryBadge}) দেখিয়েছিল; পরে মোমেন্টাম হারিয়ে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) পড়েছে।`,
          whyHappened: `MACD histogram EMA(12,26) ডেরিভেটিভ হওয়ায় late crossover সিগন্যাল দিয়েছে যখন প্রাইসের মূল মুভ ইতিমধ্যে শেষের পথে ছিল।`,
          actionFix: `শুধু MACD cross না দেখে expanding histogram (2+ bars) ও zero-line alignment বাধ্যতামূলক করুন।`,
        };

      case 'adx_filter':
        return {
          whatHappened: `Entry সময়ে ADX (${entryBadge}) ${direction} ডিরেকশন কনফার্ম করেছিল, কিন্তু প্রাইস ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `${entAdx !== null && entAdx < 25 ? `দুর্বল ADX (${entAdx.toFixed(1)} < 25) মানে মার্কেটে যথেষ্ট ট্রেন্ড পাওয়ার ছিল না (low ADX chop)` : entAdx !== null && entAdx >= 38 ? `অতিরিক্ত হাই ADX (${entAdx.toFixed(1)} >= 38) late trend exhaustion নির্দেশ করছিল` : `+DI/-DI দ্রুত ক্রসওভার হয়ে ট্রেন্ড ব্যর্থ হয়েছে`}।`,
          actionFix: `ADX থ্রেশহোল্ড 22 থেকে বাড়িয়ে 25 করুন এবং ADX > 38 + extreme RSI হলে late-chase ব্লক করুন।`,
        };

      case 'atr_sizing':
        return {
          whatHappened: `Entry সময়ে ATR(14) ছিল ${entryBadge} (${entrySignal}) এবং ${exitLabel} সময়ে ${exitBadge} (${typeof atrExpansionRatio === 'number' ? `${atrExpansionRatio.toFixed(2)}x shift` : 'volatility spike'}) হয়েছে।`,
          whyHappened: `${typeof entryAtrPct === 'number' && typeof exitAtrPct === 'number' && atrExpansionRatio && atrExpansionRatio >= 1.2 ? `SL উইন্ডোতে ATR ${entryAtrPct.toFixed(2)}% থেকে ${exitAtrPct.toFixed(2)}% (${atrExpansionRatio.toFixed(2)}x) পর্যন্ত বেড়ে স্টপ-লস সুইপ করেছে।` : `ATR volatility spike-এর তুলনায় Structural SL বাফার যথেষ্ট প্রশস্ত ছিল না।`}`,
          actionFix: `ATR expansion >= 1.25x হলে position leverage কমান এবং SL দূরত্ব ন্যূনতম 1.5x ATR + Swing Structure অনুযায়ী সেট করুন।`,
        };

      case 'vwap_vol':
        return {
          whatHappened: `Entry সময়ে Session VWAP ${entrySignal} (${entryBadge}) দেখিয়েছিল, কিন্তু প্রাইস VWAP-এর দিকে ঘুরে এসে ${exitLabel} (${exitBadge}) করেছে।`,
          whyHappened: `প্রাইস Session VWAP fair value থেকে দূরে extended অবস্থায় entry হওয়ায় mean-reversion magnet প্রাইসকে আবার VWAP-এ টেনে এনেছে।`,
          actionFix: `VWAP থেকে প্রাইস > 1.2%–1.5% দূরে থাকলে সরাসরি entry না দিয়ে VWAP retest-এর জন্য WAIT_PULLBACK ব্যবহার করুন।`,
        };

      case 'volume_spike':
        return {
          whatHappened: `Entry সময়ে Volume Spike (${entryBadge}) ${direction} দিকে ${entrySignal} কনফার্ম করেছিল, কিন্তু ফলো-থ্রু না পেয়ে ${exitLabel} (${exitBadge}) হয়েছে।`,
          whyHappened: `${entVol !== null && entVol >= 2.0 ? `Climax Volume (${entVol.toFixed(2)}x >= 2.0x SMA20) ব্রেকআউট না হয়ে exhaustion/absorption ছিল` : `ভলিউম স্পাইক দীর্ঘস্থায়ী না হয়ে পরের ক্যান্ডেলগুলোতে বিক্রয়/ক্রয় চাপ কমে গেছে`}।`,
          actionFix: `Oversold/Overbought জোনে Volume >= 2.0x দেখা দিলে CLIMAX_EXHAUSTION_BLOCKED অ্যাক্টিভ রাখুন।`,
        };

      case 'cvd_obv':
        return {
          whatHappened: `Entry সময়ে CVD/OBV (${entryBadge}) ${direction} ফ্লো দেখিয়েছিল, কিন্তু ${exitLabel} সময়ে ডেল্টা ঘুরে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `অর্ডারবুক লিমিট অর্ডার দিয়ে aggressive ${direction} ভলিউম absorb করা হয়েছিল, যা পরের ক্যান্ডেলে delta divergence হয়ে SL-এ আঘাত করেছে।`,
          actionFix: `CVD-র সাথে OBV slope ও price candle close-এর মধ্যে hidden absorption/divergence চেক টাইট করুন।`,
        };

      case 'check_open_interest':
        return {
          whatHappened: `Entry সময়ে Open Interest (${entryBadge}) ${direction} পজিশনিং সাপোর্ট করেছিল, কিন্তু ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) দেখা গেছে।`,
          whyHappened: `OI-তে আসা পজিশনগুলো নতুন ট্রেন্ড না হয়ে trapped leverage / liquidation squeeze ছিল, যা বিপরীত মুভে cascade হয়ে SL হিট করেছে।`,
          actionFix: `Funding + Basis ডাইভার্জেন্স থাকলে উচ্চ OI-কে সতর্কতা হিসেবে দেখুন এবং leveraged crowding-এ entry এড়ান।`,
        };

      case 'vpvr_profile':
        return {
          whatHappened: `Entry সময়ে VPVR (${entryBadge}) ${direction} দিকে ${entrySignal} ছিল, পরে প্রাইস Value Area-তে ফিরে ${exitLabel} (${exitBadge}) হয়েছে।`,
          whyHappened: `${/BELOW VAL|ABOVE VAH/i.test(`${entryBadge} ${entryReading}`) ? `Value Area-র বাইরে (${/BELOW VAL/i.test(`${entryBadge} ${entryReading}`) ? 'Below VAL' : 'Above VAH'}) stretched অবস্থায় entry হওয়ায় প্রাইস দ্রুত POC-এর দিকে mean-revert করেছে।` : `প্রাইস High-Volume Node / POC সাপোর্ট-রেজিস্ট্যান্স ব্রেক করে ধরে রাখতে পারেনি।`}`,
          actionFix: `BELOW VAL-এ SHORT এবং ABOVE VAH-এ LONG নেওয়া ব্লক করুন; Value Area বা POC retest-এ entry সেট করুন।`,
        };

      case 'smc_zones':
        return {
          whatHappened: `Entry সময়ে SMC Order Blocks & FVG (${entryBadge}) ${direction} সেটআপ দেখিয়েছিল, কিন্তু ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) পড়েছে।`,
          whyHappened: `Liquidity Sweep — স্মার্ট মানি unmitigated OB/FVG জোনের ঠিক বাইরের stop-loss সুইপ করেছে অথবা নতুন বিপরীত FVG তৈরি হয়েছে।`,
          actionFix: `OB/FVG জোনের ঠিক গায়ে tight SL না রেখে wick-এর বাইরে বাফার সহ Structural SL দিন এবং CHoCH কনফার্মেশন নিন।`,
        };

      case 'check_chandelier_exit':
        return {
          whatHappened: `Entry সময়ে Chandelier Exit(22,3.0) ${entrySignal} (${entryBadge}) ছিল, আর ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়ে গেছে।`,
          whyHappened: `ATR(22) × 3.0 স্টপ ব্যান্ড দীর্ঘ হওয়ায় স্বল্পমেয়াদী দ্রুত রিভার্সাল আটকাতে ট্রেন্ড ল্যাগ করেছে।`,
          actionFix: `15M টাইমফ্রেমে Chandelier Exit multiplier 3.0x থেকে 2.5x টেস্ট করুন এবং Chandelier flip-কে early exit ট্রিগার রাখুন।`,
        };

      case 'check_spot_perp_basis':
        return {
          whatHappened: `Entry সময়ে Spot-Perp Basis (${entryBadge}) ${entrySignal} কনফার্ম করেছিল, কিন্তু ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) অবস্থায় নেমেছে।`,
          whyHappened: `Futures ও Spot-এর প্রিমিয়াম দ্রুত সংকুচিত বা নেগেটিভ হয়ে যাওয়ায় ডেরিভেটিভ লিভারেজ unwind হয়ে SL ট্রিগার করেছে।`,
          actionFix: `Basis < -0.05% (Backwardation) হলে LONG ব্লক রাখুন এবং sudden basis collapse-এ ট্রেড সাইজ কমান।`,
        };

      case 'check_btc_guard':
      case 'btc_guard':
        return {
          whatHappened: `Entry সময়ে BTC Dump Guard (${entryBadge}) ট্রেড অ্যালাউ করেছিল, কিন্তু ট্রেড চলাকালীন ${typeof btcMovePct === 'number' ? `BTC ${btcMovePct >= 0 ? '+' : ''}${btcMovePct.toFixed(2)}% মুভ করায় ` : ''}${exitLabel} (${exitBadge}) হয়েছে।`,
          whyHappened: `Entry-র মুহূর্তে BTC শান্ত থাকলেও ঠিক পরের ক্যান্ডেলগুলোতে হঠাৎ BTC impulse এসে altcoin correlation ভেঙ্গে দিয়েছে।`,
          actionFix: `BTC 15M/1H গার্ড সেন্সিটিভিটি ±0.45% এবং ADX >= 24-এ টাইট রাখুন যাতে BTC impulse-এর সময় counter-trade না হয়।`,
        };

      case 'zscore_20':
        return {
          whatHappened: `Entry সময়ে Mean-Reversion Z-Score (${entryBadge}) ${entrySignal} হয়েছিল; পরে mean-এ ফিরে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `Late chase into overextended Z-Score (${entZ !== null ? `${entZ.toFixed(2)}σ` : entryBadge}) — 20-bar গড় থেকে প্রাইস বেশি দূরে সরে গিয়েছিল, ফলে তীব্র mean-reversion হয়েছে।`,
          actionFix: `Z-Score Anti-Chase ব্লক ±1.5σ তে টাইট করুন এবং |Z| > 1.5σ হলে WAIT_PULLBACK চালু রাখুন।`,
        };

      case 'mtf_ensemble':
        return {
          whatHappened: `Entry সময়ে MTF Ensemble (${entryBadge}) উচ্চ স্কোর দিয়ে ${direction} কনফার্ম করেছিল, কিন্তু ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `Echo-chamber overconfidence — একাধিক correlated timeframe একসাথে একই মোমেন্টাম দেখে high score দিলেও Oversold/Overbought বা Climax exhaustion ফিল্টার করেনি।`,
          actionFix: `MTF Ensemble-এ Oversold/Overbought Veto এবং 3+ Warning Veto সবসময় অ-বাইপাসযোগ্য (hard-block) রাখুন।`,
        };

      case 'hma_trend':
        return {
          whatHappened: `Entry সময়ে Hull MA (${entryBadge}) ${direction} ট্রেন্ড দেখিয়েছিল, কিন্তু দ্রুত রিভার্সালে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়ে গেছে।`,
          whyHappened: `HMA দ্রুত প্রতিক্রিয়া দেখালেও চপি মার্কেটে false turn বা whipsaw তৈরি হয়ে বিপরীত দিকে SL স্পর্শ করেছে।`,
          actionFix: `HMA (21/55) এর সাথে ADX >= 25 এবং higher-timeframe trend filter যোগ করে whipsaw এড়ান।`,
        };

      case 'ker_14':
        return {
          whatHappened: `Entry সময়ে Kaufman Efficiency Ratio (${entryBadge}) ${entrySignal} দিয়েছিল, কিন্তু ${exitLabel} সময়ে ${exitSignal} (${exitBadge})-এ নেমেছে।`,
          whyHappened: `প্রাইস সাময়িক displacement দেখালেও noise ratio দ্রুত বেড়ে trend efficiency ভেঙ্গে দিয়েছে।`,
          actionFix: `KER থ্রেশহোল্ড 0.34 থেকে 0.40-এ বাড়িয়ে কেবল পরিষ্কার directional move-এ এন্ট্রি নিন।`,
        };

      case 'stoch_rsi':
        return {
          whatHappened: `Entry সময়ে StochRSI (${entryBadge}) ${entrySignal} পড়লেও পরে প্রাইস ঘুরে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `${direction === 'SHORT' ? 'StochRSI %K < 15 oversold exhaustion জোনে থাকা সত্ত্বেও SHORT নেওয়ায় বাউন্স হয়েছে।' : 'StochRSI %K > 85 overbought exhaustion জোনে LONG নেওয়ায় দ্রুত pullback হয়েছে।'}`,
          actionFix: `StochRSI %K < 15 (SHORT) এবং %K > 85 (LONG) অবস্থায় CLIMAX_EXHAUSTION_BLOCKED সক্রিয় রাখুন।`,
        };

      case 'cci_20':
        return {
          whatHappened: `Entry সময়ে CCI(20) ছিল ${entryBadge} (${entrySignal}); পরে mean-reversion হয়ে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) পড়েছে।`,
          whyHappened: `CCI ±120 চরম সীমার বাইরে stretched থাকায় মোমেন্টাম কন্টিনিউ না করে দ্রুত গড়ে ফিরে এসেছে।`,
          actionFix: `CCI < -120 এ SHORT এবং CCI > +120 এ LONG এন্ট্রি ব্লক করে pullback-এর জন্য অপেক্ষা করুন।`,
        };

      case 'williams_r':
        return {
          whatHappened: `Entry সময়ে Williams %R(14) (${entryBadge}) ${entrySignal} দিয়েছিল, কিন্তু রিভার্স হয়ে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `Williams %R -80 / -20 exhaustion ব্যান্ডে থাকা অবস্থায় counter-bounce তৈরি হয়ে SL হিট করেছে।`,
          actionFix: `Williams %R < -80 (SHORT) বা > -20 (LONG) হলে exhaustion veto ফ্ল্যাগ হিসেবে গণ্য করুন।`,
        };

      case 'mfi_14':
        return {
          whatHappened: `Entry সময়ে Money Flow Index (${entryBadge}) ${entrySignal} দেখিয়েছিল; পরে ভলিউম ফ্লো ঘুরে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `Volume-weighted MFI চরম লেভেলে (< 32 বা > 68) পৌঁছে যাওয়ায় exhaustion-এর পর smart-money বিপরীত ফ্লো এসেছে।`,
          actionFix: `MFI < 32 (SHORT) এবং MFI > 68 (LONG) হলে Exhaustion Veto থ্রেশহোল্ড টাইট রাখুন।`,
        };

      case 'rsi_macd_div':
        return {
          whatHappened: `Entry সময়ে RSI/MACD Divergence (${entryBadge}) ${entrySignal} দেখিয়েছিল, কিন্তু ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়ে SL করেছে।`,
          whyHappened: `একটি ছোট টাইমফ্রেমের divergence বড় ট্রেন্ড বা BTC impulse-এর বিপরীতে টিকে থাকতে পারেনি।`,
          actionFix: `Divergence সিগন্যাল কেবল key OB/FVG বা HTF সাপোর্ট-রেজিস্ট্যান্সের সাথে মিললে ব্যবহার করুন।`,
        };

      case 'ttm_squeeze':
        return {
          whatHappened: `Entry সময়ে TTM Squeeze (${entryBadge}) ${entrySignal} দেখিয়েছিল, কিন্তু ব্রেকআউট স্থায়ী না হয়ে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `Fake squeeze fire — ভলিউম কনফার্মেশন ছাড়া প্রথম impulse-এই liquidity sweep হয়ে প্রাইস উল্টে গেছে।`,
          actionFix: `Squeeze release-এ Volume >= 1.5x এবং HTF স্ট্রাকচার কনফার্মেশন ছাড়া এন্ট্রি নেবেন না।`,
        };

      case 'choppiness_14':
        return {
          whatHappened: `Entry সময়ে Choppiness Index (${entryBadge}) ${entrySignal} পড়েছিল; ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) অবস্থায় গেছে।`,
          whyHappened: `মার্কেট রেঞ্জ-বাউন্ড ও চপি থাকায় ট্রেন্ড ফলোয়িং এন্ট্রি স্টপ-লস হান্টের শিকার হয়েছে।`,
          actionFix: `CHOP(14) < 50 না হওয়া পর্যন্ত ব্রেকআউট/ট্রেন্ড এন্ট্রি ব্লক রাখুন।`,
        };

      case 'delta_river':
      case 'footprint_imbalance':
      case 'footprint_absorption':
        return {
          whatHappened: `Entry সময়ে ${name} (${entryBadge}) ${direction} অর্ডারফ্লো দেখিয়েছিল; কিন্তু ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `শুরুর aggressive market orders বিপরীত দিকের limit wall-এ absorb হয়ে trapped traders সৃষ্টি করেছে।`,
          actionFix: `Orderflow সিগন্যালের সাথে candle close ও Delta River slope কনফার্মেশন যাচাই করে এন্ট্রি নিন।`,
        };

      case 'smc_structure':
      case 'daily_weekly_pivots':
      case 'price_action_sweep':
      case 'rs_vs_btc':
      case 'check_fib_golden_pocket':
      case 'check_pdh_pdl':
      case 'check_ict_killzone':
      case 'check_fvg_breaker':
      case 'check_chop_weis':
      case 'check_wyckoff':
      case 'check_htf_alignment':
      case 'check_alt_breadth':
        return {
          whatHappened: `Entry সময়ে ${name} (${entryBadge}) ${entrySignal} অবস্থানে থেকে ${direction} সাপোর্ট করেছিল; ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `Entry স্ট্রাকচার (${entryReading}) সাময়িকভাবে aligned থাকলেও পরের ক্যান্ডেলে volatility spike বা liquidity sweep-এর কারণে invalidate হয়েছে।`,
          actionFix: `এই স্ট্রাকচারাল ফিল্টারটিকে solo trigger না করে exhaustion ও ADX কনফ্লুয়েন্সের সাথে টাইট করুন।`,
        };

      case 'ai_lorentzian':
      case 'ai_lstm':
      case 'ai_kalman':
      case 'ai_hmm':
      case 'ai_pattern':
      case 'ai_entropy_ker':
      case 'ai_vpvr_vpin':
      case 'ai_garch_liq':
      case 'ai_gemini':
        return {
          whatHappened: `Entry সময়ে ${name} ${entrySignal} (${entryBadge}) কনফার্ম করেছিল, কিন্তু প্রাইস ঘুরে গিয়ে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `মডেলটি সাম্প্রতিক price momentum-কে extrapolate করলেও আকস্মিক reversal এবং volatility expansion অনুমান করতে পারেনি।`,
          actionFix: `এই কোয়ান্ট/AI মডেলের weight সীমিত রাখুন এবং core Price Action + Risk Veto-কে অগ্রাধিকার দিন।`,
        };

      default:
        return {
          whatHappened: `Entry সময়ে ${name} ${entrySignal} (${entryBadge}) কনফার্ম করেছিল, কিন্তু প্রাইস বিপরীতে ঘুরে ${exitLabel} সময়ে ${exitSignal} (${exitBadge}) হয়েছে।`,
          whyHappened: `মার্কেটে দ্রুত momentum shift এবং volatility expansion-এর কারণে Entry-র কনফার্মেশনটি (${entryReading || entryBadge}) ট্রেড চলাকালীন invalidate হয়েছে।`,
          actionFix: `এই ইন্ডিকেটরের সাথে exhaustion ও trend-strength ফিল্টার কম্বাইন করুন এবং threshold আরও টাইট করুন।`,
        };
    }
  }

  // ============================================================================
  // 3. CONFIRMED ON WINNING TP TRADE
  // ============================================================================
  if (isConfirmedWin) {
    const mfeNote =
      typeof mfePct === 'number' && Number.isFinite(mfePct)
        ? ` (+${mfePct.toFixed(2)}% MFE${typeof candlesToExit === 'number' ? `, ${candlesToExit} bars` : ''})`
        : '';
    return {
      whatHappened: `Entry সময়ে ${name} সঠিকভাবে ${entrySignal} (${entryBadge}) সিগন্যাল দিয়েছিল এবং প্রাইস ${exitLabel} (${exitBadge}) পর্যন্ত লক্ষ্য পূরণ করেছে${mfeNote}।`,
      whyHappened: `${entrySignal} মোমেন্টাম ও স্ট্রাকচার (${entryReading}) Entry-র সময় থেকেই হায়ার কনফ্লুয়েন্সের সাথে aligned ছিল, তাই ফলো-থ্রু শক্তিশালী হয়েছে।`,
      actionFix: `বর্তমান সেটিংস ঠিক আছে — সঠিকভাবে ট্রেন্ড কনফার্ম করেছে, বর্তমান থ্রেশহোল্ড ও Hybrid Weight বজায় রাখুন।`,
    };
  }

  // ============================================================================
  // 4. NEUTRAL / NO SIGNAL / INACTIVE (Both SL & TP tabs)
  // ============================================================================
  if (ctx.isInactive || /DISABLED|INACTIVE/i.test(entryBadge)) {
    return {
      whatHappened: `ট্রেড চলাকালীন ${name} Inactive / Not Triggered অবস্থায় ছিল (${entryBadge}), তাই Entry বা ${exitLabel}-এ কোনো অ্যাক্টিভ ডিরেকশন দেয়নি।`,
      whyHappened: `ইন্ডিকেটরটি Indicators সেটিংসে অফ ছিল অথবা এন্ট্রি থ্রেশহোল্ড ট্রিগার করেনি (${entryReading || 'Inactive at entry'})।`,
      actionFix: `একে কনফার্মেশন হিসেবে ব্যবহার না করে প্রয়োজনে Indicators ট্যাব থেকে সক্রিয় করুন অথবা শুধুমাত্র ট্রেন্ড ফিল্টার হিসেবে রাখুন।`,
    };
  }

  let neutralWhy = `মার্কেটে পর্যাপ্ত ডিরেকশনাল মোমেন্টাম না থাকায় এবং প্রাইস থ্রেশহোল্ড ব্যান্ডের ভেতরে থাকায় (${entryReading || entryBadge}) কোনো পক্ষ নেয়নি।`;
  if (id === 'ichimoku') {
    neutralWhy = `প্রাইস Kumo Cloud-এর ভেতরে বা Tenkan/Kijun ফ্ল্যাট রেঞ্জে আটকে থাকায় (${entryReading}) পরিষ্কার ব্রেকআউট তৈরি হয়নি।`;
  } else if (id === 'ema_ribbon' || id === 'hma_trend' || id === 'supertrend' || id === 'check_chandelier_exit') {
    neutralWhy = `ধীর smoothing পিরিয়ড ও mixed trend alignment-এর কারণে প্রাইস থ্রেশহোল্ড ক্রস সম্পূর্ণ না হওয়ায় নিউট্রাল ছিল (${entryReading})।`;
  } else if (id === 'adx_filter' || id === 'choppiness_14' || id === 'ker_14' || id === 'ttm_squeeze') {
    neutralWhy = `${entAdx !== null && entAdx < 22 ? `কম ADX (${entAdx.toFixed(1)} < 22)` : 'সাইডওয়েজ/চপি মার্কেট ও লো-মোমেন্টাম'} (${entryReading}) থাকার কারণে ডিরেকশনাল ব্রেকআউট কনফার্ম হয়নি।`;
  } else if (id === 'rsi_14' || id === 'stoch_rsi' || id === 'cci_20' || id === 'williams_r' || id === 'mfi_14') {
    neutralWhy = `অসিলেটরটি মিড-ব্যান্ড/নিউট্রাল জোনের ভেতরে থাকায় (${entryReading}) স্পষ্ট ওভারবট বা ওভারসোল্ড ট্রিগার দেয়নি।`;
  } else if (id === 'volume_spike' || id === 'vwap_vol' || id === 'cvd_obv' || id === 'check_open_interest') {
    neutralWhy = `${entVol !== null && entVol < 1.2 ? `স্বাভাবিকের চেয়ে কম ভলিউম (${entVol.toFixed(2)}x)` : 'ভলিউম ও অর্ডারফ্লো ভারসাম্যপূর্ণ'} (${entryReading}) থাকায় একমুখী চাপ তৈরি হয়নি।`;
  } else if (id === 'check_spot_perp_basis' || id === 'check_btc_guard' || id === 'btc_guard') {
    neutralWhy = `Entry-র সময় ${id.includes('btc') ? 'BTC মোমেন্টাম ফ্ল্যাট/নিউট্রাল' : 'Spot-Perp Basis স্বাভাবিক ব্যান্ডে'} (${entryReading}) থাকায় কোনো অতিরিক্ত সিগন্যাল দেয়নি।`;
  }

  return {
    whatHappened: `Entry থেকে Exit (${exitLabel}) পর্যন্ত ${name} NEUTRAL বা সাইডওয়েজ অবস্থায় ছিল (${entryBadge} → ${exitBadge}), কোনো শক্তিশালী ডিরেকশন দেয়নি।`,
    whyHappened: neutralWhy,
    actionFix: `একে কনফার্মেশন হিসেবে ব্যবহার না করে শুধুমাত্র ট্রেন্ড ফিল্টার হিসেবে রাখুন।`,
  };
}
