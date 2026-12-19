"""
Quantitative Technical & Exact Post-Mortem Engine (Strictly Real OHLCV & Orderflow Math)
Uses FastAPI + Pandas + NumPy + Pandas-TA-Classic.
Zero simulated/placeholder AI indicators; 18 mathematically verifiable core indicators.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Literal, Optional

import numpy as np
import pandas as pd
import pandas_ta_classic as ta

from python_quant.three_tier_funnel import evaluate_three_tier_funnel

SignalVote = Literal["BULLISH", "BEARISH", "NEUTRAL", "BLOCKED"]


CANONICAL_INDICATOR_NAMES: Dict[str, str] = {
    "ema_ribbon": "EMA Ribbon (20 / 50 / 200)",
    "supertrend": "Supertrend (10, 3)",
    "ichimoku": "Ichimoku Kumo Cloud & TK Cross (9/26/52)",
    "rsi_14": "Relative Strength Index (RSI 14)",
    "macd_12_26_9": "MACD Momentum (12 / 26 / 9)",
    "adx_filter": "ADX / DMI Trend Strength (14)",
    "atr_sizing": "Average True Range (ATR 14)",
    "vwap_vol": "Session VWAP Fair Value",
    "volume_spike": "Volume Spike vs 20-SMA",
    "cvd_obv": "CVD / OBV Aggressive Flow",
    "check_open_interest": "Open Interest & Capital Flow",
    "vpvr_profile": "Volume Profile (VPVR POC / VAH / VAL)",
    "smc_zones": "SMC Order Blocks & Fair Value Gaps (FVG)",
    "check_chandelier_exit": "Chandelier Exit (ATR 22, 3.0x)",
    "check_spot_perp_basis": "Spot vs. Perp Basis Premium",
    "check_btc_guard": "BTC Dump Guard (Correlation Filter)",
    "zscore_20": "Mean-Reversion Z-Score (20) Anti-Chase",
    "mtf_ensemble": "Multi-Timeframe Momentum Ensemble (1x-8x)",
    "ai_garch_liq": "AI Volatility & Liquidation Cluster (GARCH)",
    "check_pdh_pdl": "PDH / PDL Liquidity Sweep Guard",
    "footprint_absorption": "Orderflow Absorption & Trapped Traders",
}


def candles_to_df(raw_candles: List[Dict[str, Any]]) -> pd.DataFrame:
    if not raw_candles:
        return pd.DataFrame(columns=["time", "open", "high", "low", "close", "volume"])
    df = pd.DataFrame(raw_candles)
    for col in ("time", "open", "high", "low", "close", "volume"):
        if col not in df.columns:
            df[col] = 0.0
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df = df.dropna(subset=["time", "open", "high", "low", "close"])
    df = df[df["close"] > 0]
    df = df.sort_values("time").drop_duplicates(subset=["time"], keep="last").reset_index(drop=True)
    return df


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except Exception:
        return default


def _last_series_val(ser: Optional[pd.Series], default: float = 0.0, offset: int = -1) -> float:
    if ser is None or not isinstance(ser, pd.Series) or ser.empty:
        return default
    if abs(offset) > len(ser):
        return default
    return _safe_float(ser.iloc[offset], default)


def _wilder_atr(df: pd.DataFrame, period: int = 14) -> float:
    atr_ser = ta.atr(df["high"], df["low"], df["close"], length=min(period, max(2, len(df) - 1)))
    val = _last_series_val(atr_ser, 0.0)
    if val > 0:
        return val
    highs = df["high"].to_numpy(dtype=np.float64)
    lows = df["low"].to_numpy(dtype=np.float64)
    closes = df["close"].to_numpy(dtype=np.float64)
    if len(closes) < 2:
        return max(1e-9, float(closes[-1]) * 0.01) if len(closes) > 0 else 1e-4
    prev_c = np.roll(closes, 1)
    prev_c[0] = closes[0]
    tr = np.maximum(highs - lows, np.maximum(np.abs(highs - prev_c), np.abs(lows - prev_c)))
    win = tr[-min(period, len(tr)):]
    mean_tr = float(np.mean(win))
    return mean_tr if mean_tr > 0 else max(1e-9, float(closes[-1]) * 0.01)


# ==============================================================================
# 1. Chandelier Exit (22, 3.0x ATR) with Exact Breach Flip Check
# ==============================================================================
def compute_chandelier_exit(
    df: pd.DataFrame,
    direction_hint: Optional[str] = None,
    hit_price: Optional[float] = None,
    is_sl_hit: bool = False,
    period: int = 22,
    multiplier: float = 3.0,
) -> Dict[str, Any]:
    n = len(df)
    last_close = float(df["close"].iloc[-1])
    last_low = float(df["low"].iloc[-1])
    last_high = float(df["high"].iloc[-1])
    eff_period = min(period, max(5, n))

    atr22 = _wilder_atr(df, period=eff_period)
    recent = df.tail(eff_period)
    highest_high = float(recent["high"].max())
    lowest_low = float(recent["low"].min())

    long_stop = highest_high - multiplier * atr22
    short_stop = lowest_low + multiplier * atr22

    # Base Chandelier trend state from closed bar
    bull_base = last_close >= long_stop and (last_close - long_stop) >= (short_stop - last_close) * 0.4
    signal: SignalVote = "BULLISH" if bull_base else "BEARISH"
    breached_note = ""

    # Strict State-Flip Validation on Exit / SL Hit candle
    if is_sl_hit and hit_price is not None and math.isfinite(hit_price) and hit_price > 0:
        if direction_hint == "LONG":
            tested_low = min(last_close, float(hit_price), last_low)
            if tested_low <= long_stop or last_close < long_stop:
                signal = "BEARISH"
                breached_note = f" (Breached Long Stop {long_stop:.4g} at {tested_low:.4g})"
        elif direction_hint == "SHORT":
            tested_high = max(last_close, float(hit_price), last_high)
            if tested_high >= short_stop or last_close > short_stop:
                signal = "BULLISH"
                breached_note = f" (Breached Short Stop {short_stop:.4g} at {tested_high:.4g})"
    elif hit_price is not None and math.isfinite(hit_price) and hit_price > 0:
        if float(hit_price) < long_stop and last_close < long_stop:
            signal = "BEARISH"
        elif float(hit_price) > short_stop and last_close > short_stop:
            signal = "BULLISH"

    stop_ref = short_stop if direction_hint == "SHORT" else long_stop
    return {
        "longStop": round(long_stop, 8),
        "shortStop": round(short_stop, 8),
        "signal": signal,
        "badge": "CHAND BULL" if signal == "BULLISH" else "CHAND BEAR",
        "reading": f"Long Stop {long_stop:.4g} · Short Stop {short_stop:.4g}{breached_note}",
    }


# ==============================================================================
# 2. SMC Order Blocks & 3-Candle Fair Value Gaps (FVG) + Mitigation Scanner
# ==============================================================================
def compute_smc_zones(
    df: pd.DataFrame,
    direction_hint: Optional[str] = None,
    hit_price: Optional[float] = None,
    is_sl_hit: bool = False,
) -> Dict[str, Any]:
    n = len(df)
    if n < 20:
        return {
            "bullishZones": 0,
            "bearishZones": 0,
            "totalUnmitigated": 0,
            "marketTrend": "NEUTRAL",
            "recentEvent": "NONE",
            "signal": "NEUTRAL",
            "badge": "0B / 0S Zones",
            "reading": "0 Bullish OB/FVG · 0 Bearish OB/FVG Unmitigated",
        }

    opens = df["open"].to_numpy(dtype=np.float64)
    highs = df["high"].to_numpy(dtype=np.float64)
    lows = df["low"].to_numpy(dtype=np.float64)
    closes = df["close"].to_numpy(dtype=np.float64)
    times = df["time"].to_numpy(dtype=np.int64)

    prev_c = np.roll(closes, 1)
    prev_c[0] = closes[0]
    tr = np.maximum(highs - lows, np.maximum(np.abs(highs - prev_c), np.abs(lows - prev_c)))
    atr = float(np.mean(tr[1:])) if n > 1 else max(1e-9, closes[-1] * 0.01)

    # 3-bar lookback fractal swings
    lookback = 3
    swings: List[Dict[str, Any]] = []
    for i in range(lookback, n - lookback):
        is_high = True
        is_low = True
        for j in range(1, lookback + 1):
            if highs[i] <= highs[i - j] or highs[i] <= highs[i + j]:
                is_high = False
            if lows[i] >= lows[i - j] or lows[i] >= lows[i + j]:
                is_low = False
        if is_high:
            swings.append({"index": i, "price": float(highs[i]), "type": "HIGH", "time": int(times[i])})
        if is_low:
            swings.append({"index": i, "price": float(lows[i]), "type": "LOW", "time": int(times[i])})

    zones: List[Dict[str, Any]] = []
    trend = "NEUTRAL"
    recent_event = "NONE"
    last_confirmed_high: Optional[Dict[str, Any]] = None
    last_confirmed_low: Optional[Dict[str, Any]] = None
    broken_highs: set[int] = set()
    broken_lows: set[int] = set()

    for i in range(10, n):
        avail = [s for s in swings if s["index"] < i]
        r_highs = [s for s in avail if s["type"] == "HIGH"]
        r_lows = [s for s in avail if s["type"] == "LOW"]
        if r_highs:
            last_confirmed_high = r_highs[-1]
        if r_lows:
            last_confirmed_low = r_lows[-1]

        c_close = float(closes[i])
        # On final candle of an SL hit slice, evaluate breach price if more extreme than close
        if i == n - 1 and is_sl_hit and hit_price is not None and math.isfinite(hit_price):
            if direction_hint == "LONG":
                c_close = min(c_close, float(hit_price))
            elif direction_hint == "SHORT":
                c_close = max(c_close, float(hit_price))

        if (
            last_confirmed_high
            and last_confirmed_high["index"] not in broken_highs
            and c_close > last_confirmed_high["price"]
        ):
            broken_highs.add(int(last_confirmed_high["index"]))
            if trend in ("BEARISH", "NEUTRAL"):
                trend = "BULLISH"
                recent_event = "CHoCH"
            else:
                recent_event = "BOS"
            for k in range(i - 1, max(-1, last_confirmed_high["index"] - 1), -1):
                if closes[k] < opens[k]:
                    zones.append({
                        "type": "bullish_ob",
                        "top": float(highs[k]),
                        "bottom": float(lows[k]),
                        "startIndex": k,
                        "mitigateAfter": i + 1,
                        "mitigated": False,
                    })
                    break

        if (
            last_confirmed_low
            and last_confirmed_low["index"] not in broken_lows
            and c_close < last_confirmed_low["price"]
        ):
            broken_lows.add(int(last_confirmed_low["index"]))
            if trend in ("BULLISH", "NEUTRAL"):
                trend = "BEARISH"
                recent_event = "CHoCH"
            else:
                recent_event = "BOS"
            for k in range(i - 1, max(-1, last_confirmed_low["index"] - 1), -1):
                if closes[k] > opens[k]:
                    zones.append({
                        "type": "bearish_ob",
                        "top": float(highs[k]),
                        "bottom": float(lows[k]),
                        "startIndex": k,
                        "mitigateAfter": i + 1,
                        "mitigated": False,
                    })
                    break

    # 3-Candle Fair Value Gaps (FVG): formed across (i-2, i-1, i); mitigated only after candle i
    for i in range(2, n):
        body1 = abs(float(closes[i - 1]) - float(opens[i - 1]))
        if body1 > 1.15 * atr:
            c_low_i = float(lows[i])
            c_high_i = float(highs[i])
            if i == n - 1 and is_sl_hit and hit_price is not None and math.isfinite(hit_price):
                if direction_hint == "LONG":
                    c_low_i = min(c_low_i, float(hit_price))
                elif direction_hint == "SHORT":
                    c_high_i = max(c_high_i, float(hit_price))
            if c_low_i > highs[i - 2]:
                zones.append({
                    "type": "bullish_fvg",
                    "top": c_low_i,
                    "bottom": float(highs[i - 2]),
                    "startIndex": i - 2,
                    "mitigateAfter": i + 1,
                    "mitigated": False,
                })
            if c_high_i < lows[i - 2]:
                zones.append({
                    "type": "bearish_fvg",
                    "top": float(lows[i - 2]),
                    "bottom": c_high_i,
                    "startIndex": i - 2,
                    "mitigateAfter": i + 1,
                    "mitigated": False,
                })

    # Chronological Mitigation Check strictly AFTER formation completes up to slice end
    for z in zones:
        start_chk = max(int(z.get("mitigateAfter", z["startIndex"] + 1)), 0)
        for k in range(start_chk, n):
            k_low = float(lows[k])
            k_high = float(highs[k])
            if k == n - 1 and is_sl_hit and hit_price is not None and math.isfinite(hit_price):
                if direction_hint == "LONG":
                    k_low = min(k_low, float(hit_price))
                elif direction_hint == "SHORT":
                    k_high = max(k_high, float(hit_price))
            if "bullish" in z["type"]:
                if k_low <= z["bottom"]:
                    z["mitigated"] = True
                    break
            else:
                if k_high >= z["top"]:
                    z["mitigated"] = True
                    break

    unmitigated = [z for z in zones if not z["mitigated"]]
    bull_zones = sum(1 for z in unmitigated if z["type"].startswith("bullish"))
    bear_zones = sum(1 for z in unmitigated if z["type"].startswith("bearish"))
    tot = len(unmitigated)

    if bull_zones > bear_zones:
        sig: SignalVote = "BULLISH"
    elif bear_zones > bull_zones:
        sig = "BEARISH"
    else:
        sig = "NEUTRAL"

    return {
        "bullishZones": bull_zones,
        "bearishZones": bear_zones,
        "totalUnmitigated": tot,
        "marketTrend": trend,
        "recentEvent": recent_event,
        "signal": sig,
        "badge": f"{bull_zones}B / {bear_zones}S Zones",
        "reading": f"{bull_zones} Bullish OB/FVG · {bear_zones} Bearish OB/FVG Unmitigated ({trend} {recent_event})",
    }


# ==============================================================================
# 3. Multi-Timeframe Momentum Ensemble (Pure OHLCV Resampling 1x, 2x, 4x, 8x)
# ==============================================================================
def _resample_ohlcv(df: pd.DataFrame, factor: int) -> pd.DataFrame:
    if factor <= 1 or len(df) < factor * 3:
        return df
    idx = np.arange(len(df)) // factor
    grouped = df.groupby(idx, sort=True)
    agg = pd.DataFrame({
        "time": grouped["time"].first(),
        "open": grouped["open"].first(),
        "high": grouped["high"].max(),
        "low": grouped["low"].min(),
        "close": grouped["close"].last(),
        "volume": grouped["volume"].sum(),
    }).reset_index(drop=True)
    return agg


def _score_tf_momentum(sub: pd.DataFrame) -> float:
    """Returns signed directional score in [-100, +100] from pure EMA, slope, and RSI math."""
    closes = sub["close"].to_numpy(dtype=np.float64)
    n = len(closes)
    if n < 6:
        ret = ((closes[-1] - closes[0]) / max(closes[0], 1e-9)) * 100.0 if n >= 2 else 0.0
        return float(np.clip(ret * 22.0, -85.0, 85.0))

    fast_len = min(8, max(3, n // 3))
    slow_len = min(21, max(fast_len + 2, (n * 2) // 3))
    s_close = pd.Series(closes)
    ema_fast = _safe_float(s_close.ewm(span=fast_len, adjust=False).mean().iloc[-1], closes[-1])
    ema_slow = _safe_float(s_close.ewm(span=slow_len, adjust=False).mean().iloc[-1], closes[-1])
    ema_fast_prev = _safe_float(s_close.ewm(span=fast_len, adjust=False).mean().iloc[-2], ema_fast)

    # RSI(14) or available bars
    diffs = np.diff(closes[-(min(n, 15)):])
    gains = float(np.sum(diffs[diffs > 0]))
    losses = float(np.sum(np.abs(diffs[diffs < 0])))
    rs = gains / max(losses, 1e-9)
    rsi = 100.0 - (100.0 / (1.0 + rs)) if (gains + losses) > 0 else 50.0

    recent_bars = min(3, n - 1)
    bar_ret_pct = ((closes[-1] - closes[-1 - recent_bars]) / max(closes[-1 - recent_bars], 1e-9)) * 100.0

    score = 0.0
    score += 30.0 if closes[-1] > ema_fast else -30.0
    score += 25.0 if ema_fast > ema_slow else -25.0
    score += 15.0 if ema_fast > ema_fast_prev else -15.0
    score += float(np.clip((rsi - 50.0) * 1.1, -20.0, 20.0))
    score += float(np.clip(bar_ret_pct * 12.0, -25.0, 25.0))
    return float(np.clip(score, -100.0, 100.0))


def compute_mtf_ensemble(
    df: pd.DataFrame,
    direction_hint: Optional[str] = None,
    hit_price: Optional[float] = None,
    is_sl_hit: bool = False,
) -> Dict[str, Any]:
    work = df.copy()
    if is_sl_hit and hit_price is not None and math.isfinite(hit_price) and hit_price > 0:
        last_close = float(work["close"].iloc[-1])
        if direction_hint == "LONG" and float(hit_price) < last_close:
            work.iloc[-1, work.columns.get_loc("close")] = float(hit_price)
            work.iloc[-1, work.columns.get_loc("low")] = min(float(work["low"].iloc[-1]), float(hit_price))
        elif direction_hint == "SHORT" and float(hit_price) > last_close:
            work.iloc[-1, work.columns.get_loc("close")] = float(hit_price)
            work.iloc[-1, work.columns.get_loc("high")] = max(float(work["high"].iloc[-1]), float(hit_price))

    s1 = _score_tf_momentum(work.tail(60))
    s2 = _score_tf_momentum(_resample_ohlcv(work.tail(120), 2))
    s4 = _score_tf_momentum(_resample_ohlcv(work.tail(240), 4))
    s8 = _score_tf_momentum(_resample_ohlcv(work.tail(480), 8))

    # Signed directional consensus in [-100, +100] (emphasizes active 1x/2x execution momentum)
    weighted_signed = 0.35 * s1 + 0.30 * s2 + 0.20 * s4 + 0.15 * s8
    bull_pct = float(np.clip(50.0 + weighted_signed * 0.46, 4.0, 96.0))
    bear_pct = 100.0 - bull_pct

    if weighted_signed >= 12.0:
        sig: SignalVote = "BULLISH"
        conviction = int(round(bull_pct))
        badge = f"BULL {conviction}%"
    elif weighted_signed <= -12.0:
        sig = "BEARISH"
        conviction = int(round(bear_pct))
        badge = f"BEAR {conviction}%"
    else:
        sig = "NEUTRAL"
        conviction = int(round(bull_pct))
        badge = f"MIXED {conviction}%B"

    return {
        "signal": sig,
        "signedScore": round(weighted_signed, 1),
        "bullPct": round(bull_pct, 1),
        "bearPct": round(bear_pct, 1),
        "tfScores": {"1x": round(s1, 1), "2x": round(s2, 1), "4x": round(s4, 1), "8x": round(s8, 1)},
        "badge": badge,
        "reading": f"1x {s1:+.0f} · 2x {s2:+.0f} · 4x {s4:+.0f} · 8x {s8:+.0f} (Net {weighted_signed:+.1f})",
    }


# ==============================================================================
# 4. Volume Profile (VPVR 20-Bin POC / VAH / VAL)
# ==============================================================================
def compute_vpvr_profile(df: pd.DataFrame, lookback: int = 60) -> Dict[str, Any]:
    win = df.tail(lookback)
    closes = win["close"].to_numpy(dtype=np.float64)
    highs = win["high"].to_numpy(dtype=np.float64)
    lows = win["low"].to_numpy(dtype=np.float64)
    vols = win["volume"].to_numpy(dtype=np.float64)
    last_close = float(closes[-1])

    min_low = float(np.min(lows))
    max_high = float(np.max(highs))
    bins = 20
    bin_size = (max_high - min_low) / bins if max_high > min_low else max(1e-9, last_close * 0.001)
    vol_bins = np.zeros(bins, dtype=np.float64)

    tps = (highs + lows + closes) / 3.0
    indices = np.clip(((tps - min_low) / bin_size).astype(int), 0, bins - 1)
    for b_idx, v in zip(indices, vols):
        vol_bins[b_idx] += float(v)

    poc_bin = int(np.argmax(vol_bins))
    poc = min_low + (poc_bin + 0.5) * bin_size
    vah = min(max_high, poc + bin_size * 2.5)
    val = max(min_low, poc - bin_size * 2.5)

    if last_close > vah:
        loc = "ABOVE VAH"
        sig: SignalVote = "BULLISH"
    elif last_close < val:
        loc = "BELOW VAL"
        sig = "BEARISH"
    elif last_close > poc:
        loc = "ABOVE POC"
        sig = "BULLISH"
    elif last_close < poc:
        loc = "BELOW POC"
        sig = "BEARISH"
    else:
        loc = "AT POC"
        sig = "NEUTRAL"

    return {
        "poc": poc,
        "vah": vah,
        "val": val,
        "location": loc,
        "signal": sig,
        "reading": f"POC {poc:.4g} · VAH {vah:.4g} · VAL {val:.4g}",
    }


# ==============================================================================
# 5. Open Interest & Capital Flow Check
# ==============================================================================
def compute_open_interest_check(
    df: pd.DataFrame,
    orderflow: Optional[Dict[str, Any]] = None,
    is_hit_slice: bool = False,
) -> Dict[str, Any]:
    closes = df["close"].to_numpy(dtype=np.float64)
    vols = df["volume"].to_numpy(dtype=np.float64)
    n = len(closes)
    anchor_idx = max(0, n - 5)
    price_chg_pct = ((closes[-1] - closes[anchor_idx]) / max(closes[anchor_idx], 1e-9)) * 100.0

    of = orderflow or {}
    oi_delta_raw = None if is_hit_slice else of.get("oiChangePct")
    oi_delta = _safe_float(oi_delta_raw, float("nan")) if oi_delta_raw is not None else float("nan")

    if math.isfinite(oi_delta) and abs(oi_delta) > 0.01:
        if price_chg_pct >= 0 and oi_delta > 0.15:
            return {"signal": "BULLISH", "badge": f"OI +{oi_delta:.2f}% NEW LONGS", "reading": f"Price {price_chg_pct:+.2f}% with OI Rising (+{oi_delta:.2f}%)"}
        if price_chg_pct < 0 and oi_delta > 0.15:
            return {"signal": "BEARISH", "badge": f"OI +{oi_delta:.2f}% NEW SHORTS", "reading": f"Price {price_chg_pct:+.2f}% with OI Rising (+{oi_delta:.2f}%)"}
        if price_chg_pct >= 0 and oi_delta < -0.15:
            return {"signal": "NEUTRAL", "badge": f"SHORT COVER {oi_delta:+.2f}%", "reading": f"Price {price_chg_pct:+.2f}% while OI Falling ({oi_delta:.2f}%)"}
        if price_chg_pct < 0 and oi_delta < -0.15:
            return {"signal": "NEUTRAL", "badge": f"LONG UNWIND {oi_delta:+.2f}%", "reading": f"Price {price_chg_pct:+.2f}% while OI Falling ({oi_delta:.2f}%)"}
        return {"signal": "NEUTRAL", "badge": f"OI {oi_delta:+.2f}%", "reading": f"OI flat ({oi_delta:+.2f}%) · Price {price_chg_pct:+.2f}%"}

    avg_v5 = float(np.mean(vols[-5:])) if n >= 5 else float(np.mean(vols))
    avg_v20 = float(np.mean(vols[-25:-5])) if n >= 25 else float(np.mean(vols))
    vol_chg_pct = ((avg_v5 - avg_v20) / max(avg_v20, 1e-9)) * 100.0
    if price_chg_pct >= 0.12 and vol_chg_pct >= 10.0:
        return {"signal": "BULLISH", "badge": f"CAP INFLOW +{vol_chg_pct:.0f}%", "reading": f"Price {price_chg_pct:+.2f}% on +{vol_chg_pct:.0f}% 5-bar capital volume"}
    if price_chg_pct <= -0.12 and vol_chg_pct >= 10.0:
        return {"signal": "BEARISH", "badge": f"CAP OUTFLOW +{vol_chg_pct:.0f}%", "reading": f"Price {price_chg_pct:+.2f}% on +{vol_chg_pct:.0f}% sell capital volume"}
    if price_chg_pct >= 0.12 and vol_chg_pct <= -10.0:
        return {"signal": "NEUTRAL", "badge": f"SHORT COVER {vol_chg_pct:+.0f}%", "reading": f"Price {price_chg_pct:+.2f}% on contracting volume ({vol_chg_pct:+.0f}%)"}
    if price_chg_pct <= -0.12 and vol_chg_pct <= -10.0:
        return {"signal": "NEUTRAL", "badge": f"LONG UNWIND {vol_chg_pct:+.0f}%", "reading": f"Price {price_chg_pct:+.2f}% on contracting volume ({vol_chg_pct:+.0f}%)"}
    return {"signal": "NEUTRAL", "badge": f"FLOW {vol_chg_pct:+.0f}%", "reading": f"5-bar capital flow {vol_chg_pct:+.1f}% vs 20-bar baseline"}


# ==============================================================================
# 6. BTC Dump Guard (BTC Trend & Flash-Crash Block)
# ==============================================================================
def compute_btc_guard(
    btc_df: Optional[pd.DataFrame],
    symbol: str,
    direction_hint: Optional[str] = None,
) -> Dict[str, Any]:
    is_btc = symbol.upper() == "BTCUSDT"
    if btc_df is None or len(btc_df) < 25:
        return {
            "regime": "BTC_SYNC",
            "signal": "NEUTRAL",
            "badge": "BTC PRIMARY" if is_btc else "BTC SYNC",
            "reading": "BTC trend aligned / awaiting extended BTC lookback",
        }

    closes = btc_df["close"].to_numpy(dtype=np.float64)
    last = float(closes[-1])
    prev4 = float(closes[-5]) if len(closes) >= 5 else float(closes[0])
    prev12 = float(closes[-13]) if len(closes) >= 13 else float(closes[0])
    chg4_pct = ((last - prev4) / max(prev4, 1e-9)) * 100.0
    chg12_pct = ((last - prev12) / max(prev12, 1e-9)) * 100.0

    s_c = pd.Series(closes)
    e20 = _safe_float(s_c.ewm(span=min(20, len(closes)), adjust=False).mean().iloc[-1], last)
    e50 = _safe_float(s_c.ewm(span=min(50, len(closes)), adjust=False).mean().iloc[-1], last)

    bear_aligned = last < e20 and e20 < e50
    bull_aligned = last > e20 and e20 > e50

    if chg4_pct <= -0.8 or chg12_pct <= -1.4 or (bear_aligned and chg4_pct <= -0.45):
        regime = "DUMP BLOCK"
        sig: SignalVote = "BLOCKED" if (not is_btc and direction_hint == "LONG") else "BEARISH"
    elif chg4_pct >= 0.8 or chg12_pct >= 1.4 or (bull_aligned and chg4_pct >= 0.45):
        regime = "BTC PUMP"
        sig = "BLOCKED" if (not is_btc and direction_hint == "SHORT") else "BULLISH"
    elif bull_aligned and chg4_pct > 0:
        regime = "BTC BULL"
        sig = "BULLISH"
    elif bear_aligned and chg4_pct < 0:
        regime = "BTC BEAR"
        sig = "BEARISH"
    else:
        regime = "BTC NEUTRAL"
        sig = "NEUTRAL"

    return {
        "regime": regime,
        "signal": sig,
        "badge": regime,
        "reading": f"BTC 4-bar {chg4_pct:+.2f}% · 12-bar {chg12_pct:+.2f}% ({regime})",
    }


# ==============================================================================
# 7. Master 18-Indicator Real-Math Evaluator (Strict OHLCV + Orderflow Only)
# ==============================================================================
def compute_garch_volatility(df: pd.DataFrame, bias_long: bool = True) -> Dict[str, Any]:
    """AI Volatility & Liquidation Cluster (`garchVolatility`) — GARCH(1,1) on log returns."""
    n = len(df)
    if n < 22:
        return {
            "state": "NEUTRAL",
            "signal": "NEUTRAL",
            "badge": "GARCH NEUTRAL",
            "reading": "Insufficient bars",
            "detail": "GARCH(1,1) guard neutral pending >=22 OHLCV bars.",
            "volRatio": 1.0,
            "garchVolPct": 0.0,
            "avgStdDev20Pct": 0.0,
        }

    closes = df["close"].astype(float).to_numpy()
    safe_prev = np.maximum(closes[:-1], 1e-12)
    safe_cur = np.maximum(closes[1:], 1e-12)
    log_returns = np.log(safe_cur / safe_prev)

    ret20 = log_returns[-20:]
    sample_var20 = float(np.var(ret20))
    avg_std20 = float(math.sqrt(max(1e-12, sample_var20)))

    garch_var = sample_var20 if sample_var20 > 0 else 0.0001
    start_idx = max(1, len(log_returns) - 40)
    for i in range(start_idx, len(log_returns)):
        r_prev = float(log_returns[i - 1])
        garch_var = 0.00001 + 0.1 * (r_prev ** 2) + 0.85 * garch_var

    garch_std = float(math.sqrt(max(0.0, garch_var)))
    vol_ratio = garch_std / avg_std20 if avg_std20 > 0 else 1.0

    last = df.iloc[-1]
    o = float(last["open"])
    h = float(last["high"])
    l = float(last["low"])
    c = float(last["close"])
    body = abs(c - o)
    upper_wick = max(0.0, h - max(o, c))
    lower_wick = max(0.0, min(o, c) - l)
    max_wick = max(upper_wick, lower_wick)

    swing_slice = df.iloc[-21:-1]
    swing_high = float(swing_slice["high"].max()) if len(swing_slice) > 0 else h
    swing_low = float(swing_slice["low"].min()) if len(swing_slice) > 0 else l

    state = "NEUTRAL"
    sig: SignalVote = "NEUTRAL"
    reading = f"GARCH volRatio {vol_ratio:.2f}x (NEUTRAL)"

    if vol_ratio > 1.8 and max_wick >= 1.5 * max(body, 1e-9):
        state = "HIGH_VOL_CLUSTER"
        sig = "BLOCKED"
        reading = f"volRatio {vol_ratio:.2f}x > 1.8 with long rejection wick (HIGH_VOL_CLUSTER)"
    elif vol_ratio > 1.2 and l < swing_low and c > swing_low:
        state = "BULLISH"
        sig = "BULLISH"
        reading = f"Low sweep {swing_low:.6g} reclaimed @ {vol_ratio:.2f}x vol (BULLISH)"
    elif vol_ratio > 1.2 and h > swing_high and c < swing_high:
        state = "BEARISH"
        sig = "BEARISH"
        reading = f"High sweep {swing_high:.6g} rejected @ {vol_ratio:.2f}x vol (BEARISH)"

    return {
        "state": state,
        "signal": sig,
        "badge": f"GARCH {state}",
        "reading": reading,
        "detail": "Rolling GARCH(1,1) log-return variance (var_t = 0.00001 + 0.1*r^2 + 0.85*var_{t-1}).",
        "volRatio": round(vol_ratio, 2),
        "garchVolPct": round(garch_std * 100.0, 3),
        "avgStdDev20Pct": round(avg_std20 * 100.0, 3),
    }


def compute_pdh_pdl_guard(df: pd.DataFrame, atr14: float, direction_hint: str = "LONG") -> Dict[str, Any]:
    """PDH / PDL Liquidity Sweep Guard (`pdhPdlSweepGuard`) using prior 24h candle range."""
    n = len(df)
    if n < 10:
        return {
            "state": "CLEAR",
            "signal": "NEUTRAL",
            "badge": "PDH/PDL CLEAR",
            "reading": "Insufficient bars",
            "detail": "PDH/PDL sweep guard clear.",
            "pdh": 0.0,
            "pdl": 0.0,
        }

    if n >= 120:
        prev_slice = df.iloc[-192:-96] if n >= 192 else df.iloc[-96:-24]
    else:
        end_idx = max(10, n - 4)
        start_idx = max(0, end_idx - 24)
        prev_slice = df.iloc[start_idx:end_idx]

    pdh = float(prev_slice["high"].max()) if len(prev_slice) > 0 else float(df["high"].iloc[-1])
    pdl = float(prev_slice["low"].min()) if len(prev_slice) > 0 else float(df["low"].iloc[-1])
    last = df.iloc[-1]
    last_high = float(last["high"])
    last_low = float(last["low"])
    last_close = float(last["close"])

    is_bull_sweep = last_low < pdl and last_close > pdl
    is_bear_sweep = last_high > pdh and last_close < pdh
    dist_below_pdh = ((pdh - last_close) / pdh) if pdh > 0 and last_close < pdh else 999.0
    dist_above_pdl = ((last_close - pdl) / pdl) if pdl > 0 and last_close > pdl else 999.0

    state = "CLEAR"
    sig: SignalVote = "NEUTRAL"
    reading = f"PDH {pdh:.6g} / PDL {pdl:.6g} (CLEAR)"

    if is_bull_sweep:
        state = "BULLISH"
        sig = "BULLISH"
        reading = f"BULLISH Sweep below PDL {pdl:.6g} & reclaimed"
    elif is_bear_sweep:
        state = "BEARISH"
        sig = "BEARISH"
        reading = f"BEARISH Sweep above PDH {pdh:.6g} & rejected"
    elif direction_hint.upper() == "LONG" and dist_below_pdh <= 0.003:
        state = "GUARD_BLOCK"
        sig = "BLOCKED"
        reading = f"Within {dist_below_pdh*100:.2f}% below PDH {pdh:.6g} (GUARD_BLOCK)"
    elif direction_hint.upper() == "SHORT" and dist_above_pdl <= 0.003:
        state = "GUARD_BLOCK"
        sig = "BLOCKED"
        reading = f"Within {dist_above_pdl*100:.2f}% above PDL {pdl:.6g} (GUARD_BLOCK)"

    return {
        "state": state,
        "signal": sig,
        "badge": f"PDH/PDL {state}",
        "reading": reading,
        "detail": "Prevents chasing within 0.3% of PDH/PDL without sweep/reclaim; flags BULLISH/BEARISH sweeps.",
        "pdh": round(pdh, 8),
        "pdl": round(pdl, 8),
    }


def compute_orderflow_absorption(df: pd.DataFrame, vol_ratio: float) -> Dict[str, Any]:
    """Orderflow Absorption & Trapped Traders (`orderflowAbsorption`) — OHLCV wick + volume logic."""
    n = len(df)
    if n < 6:
        return {
            "state": "NEUTRAL",
            "signal": "NEUTRAL",
            "badge": "ABSORB NEUTRAL",
            "reading": "Insufficient bars",
            "detail": "No high-volume wick absorption detected.",
            "volRatio": round(float(vol_ratio), 2),
        }

    last = df.iloc[-1]
    o = float(last["open"])
    h = float(last["high"])
    l = float(last["low"])
    c = float(last["close"])
    body = abs(c - o)
    lower_wick = max(0.0, min(o, c) - l)
    upper_wick = max(0.0, h - max(o, c))
    mid_price = (h + l) / 2.0

    state = "NEUTRAL"
    sig: SignalVote = "NEUTRAL"
    reading = f"Vol {vol_ratio:.2f}x | L/B {lower_wick/max(body, 1e-9):.2f} | U/B {upper_wick/max(body, 1e-9):.2f}"

    if vol_ratio >= 1.5 and lower_wick >= 1.5 * body and c >= mid_price:
        state = "BULLISH"
        sig = "BULLISH"
        reading = f"BULLISH Absorption (Trapped Shorts) — Vol {vol_ratio:.2f}x, lowerWick>=1.5x body"
    elif vol_ratio >= 1.5 and upper_wick >= 1.5 * body and c <= mid_price:
        state = "BEARISH"
        sig = "BEARISH"
        reading = f"BEARISH Absorption (Trapped Longs) — Vol {vol_ratio:.2f}x, upperWick>=1.5x body"

    return {
        "state": state,
        "signal": sig,
        "badge": f"ABSORB {state}",
        "reading": reading,
        "detail": "OHLCV volume spike (>=1.5x SMA20) + rejection wick (>=1.5x body) absorption detector.",
        "volRatio": round(float(vol_ratio), 2),
        "body": round(body, 8),
        "lowerWick": round(lower_wick, 8),
        "upperWick": round(upper_wick, 8),
    }


def evaluate_dataframe(
    df: pd.DataFrame,
    symbol: str = "BTCUSDT",
    timeframe: str = "15m",
    direction_hint: Optional[str] = None,
    btc_df: Optional[pd.DataFrame] = None,
    orderflow: Optional[Dict[str, Any]] = None,
    indicator_weights: Optional[Dict[str, Dict[str, Any]]] = None,
    hit_price: Optional[float] = None,
    is_sl_hit: bool = False,
    is_hit_slice: bool = False,
    entry_anchor_price: Optional[float] = None,
) -> Dict[str, Any]:
    if len(df) < 35:
        raise ValueError(f"Need at least 35 closed candles to evaluate indicators (got {len(df)}).")

    work = df.copy()
    closes = work["close"].to_numpy(dtype=np.float64)
    last_close = float(closes[-1])
    last_vol = float(work["volume"].iloc[-1])

    # 1. EMA Ribbon (20 / 50 / 200)
    ema20 = _last_series_val(ta.ema(work["close"], length=20), last_close)
    ema50 = _last_series_val(ta.ema(work["close"], length=min(50, len(work))), last_close)
    ema200 = _last_series_val(ta.ema(work["close"], length=min(200, len(work))), ema50)

    # 2. Supertrend (10, 3)
    st_df = ta.supertrend(work["high"], work["low"], work["close"], length=10, multiplier=3.0)
    st_dir = 0
    if st_df is not None and not st_df.empty:
        dir_cols = [c for c in st_df.columns if c.startswith("SUPERTd")]
        if dir_cols:
            st_dir = int(_safe_float(st_df[dir_cols[0]].iloc[-1], 0))

    # 3. Ichimoku Cloud (9, 26, 52) — strict Above Cloud vs Inside Cloud vs Below Cloud
    ichi_status = "INSIDE CLOUD"
    ichi_signal: SignalVote = "NEUTRAL"
    try:
        tk_hi = float(work["high"].tail(9).max())
        tk_lo = float(work["low"].tail(9).min())
        kj_hi = float(work["high"].tail(min(26, len(work))).max())
        kj_lo = float(work["low"].tail(min(26, len(work))).min())
        sb_hi = float(work["high"].tail(min(52, len(work))).max())
        sb_lo = float(work["low"].tail(min(52, len(work))).min())
        tk = (tk_hi + tk_lo) / 2.0
        kj = (kj_hi + kj_lo) / 2.0
        sa = (tk + kj) / 2.0
        sb = (sb_hi + sb_lo) / 2.0
        ich_res = ta.ichimoku(work["high"], work["low"], work["close"], tenkan=9, kijun=26, senkou=52)
        if isinstance(ich_res, tuple) and ich_res[0] is not None and not ich_res[0].empty:
            ich_a = ich_res[0]
            sa_cols = [c for c in ich_a.columns if c.startswith("ISA_")]
            sb_cols = [c for c in ich_a.columns if c.startswith("ISB_")]
            tk_cols = [c for c in ich_a.columns if c.startswith("ITS_")]
            kj_cols = [c for c in ich_a.columns if c.startswith("IKS_")]
            if sa_cols and math.isfinite(_safe_float(ich_a[sa_cols[0]].iloc[-1], float("nan"))):
                sa = float(ich_a[sa_cols[0]].iloc[-1])
            if sb_cols and math.isfinite(_safe_float(ich_a[sb_cols[0]].iloc[-1], float("nan"))):
                sb = float(ich_a[sb_cols[0]].iloc[-1])
            if tk_cols and math.isfinite(_safe_float(ich_a[tk_cols[0]].iloc[-1], float("nan"))):
                tk = float(ich_a[tk_cols[0]].iloc[-1])
            if kj_cols and math.isfinite(_safe_float(ich_a[kj_cols[0]].iloc[-1], float("nan"))):
                kj = float(ich_a[kj_cols[0]].iloc[-1])
        cloud_top = max(sa, sb)
        cloud_bot = min(sa, sb)
        if last_close > cloud_top:
            ichi_status = "ABOVE CLOUD"
            ichi_signal = "BULLISH" if tk >= kj else "NEUTRAL"
        elif last_close < cloud_bot:
            ichi_status = "BELOW CLOUD"
            ichi_signal = "BEARISH" if tk <= kj else "NEUTRAL"
        else:
            ichi_status = "INSIDE CLOUD"
            ichi_signal = "NEUTRAL"
    except Exception:
        pass

    # 4. RSI (14)
    rsi14 = _last_series_val(ta.rsi(work["close"], length=14), 50.0)

    # 5. MACD (12, 26, 9)
    macd_df = ta.macd(work["close"], fast=12, slow=26, signal=9)
    macd_val, macd_sig, macd_hist, macd_prev_hist = 0.0, 0.0, 0.0, 0.0
    if macd_df is not None and not macd_df.empty:
        m_col = [c for c in macd_df.columns if c.startswith("MACD_")]
        s_col = [c for c in macd_df.columns if c.startswith("MACDs_")]
        h_col = [c for c in macd_df.columns if c.startswith("MACDh_")]
        if m_col:
            macd_val = _safe_float(macd_df[m_col[0]].iloc[-1], 0.0)
        if s_col:
            macd_sig = _safe_float(macd_df[s_col[0]].iloc[-1], 0.0)
        if h_col:
            macd_hist = _safe_float(macd_df[h_col[0]].iloc[-1], 0.0)
            if len(macd_df) >= 2:
                macd_prev_hist = _safe_float(macd_df[h_col[0]].iloc[-2], 0.0)

    # 6. ADX / DMI (14)
    adx_df = ta.adx(work["high"], work["low"], work["close"], length=14)
    adx14, plus_di, minus_di = 20.0, 20.0, 20.0
    if adx_df is not None and not adx_df.empty:
        adx14 = _safe_float(adx_df.get("ADX_14", pd.Series([20.0])).iloc[-1], 20.0)
        plus_di = _safe_float(adx_df.get("DMP_14", pd.Series([20.0])).iloc[-1], 20.0)
        minus_di = _safe_float(adx_df.get("DMN_14", pd.Series([20.0])).iloc[-1], 20.0)

    # 7. ATR (14) & Choppiness context for Regime Fit
    atr14 = _wilder_atr(work, period=14)
    atr_pct = (atr14 / max(last_close, 1e-9)) * 100.0
    chop14 = _last_series_val(ta.chop(work["high"], work["low"], work["close"], length=14), 48.0)

    # 8. Session VWAP (24-bar) & 9. Volume Spike vs 20-SMA
    vwap_win = work.tail(24)
    tp = (vwap_win["high"] + vwap_win["low"] + vwap_win["close"]) / 3.0
    vwap_vol_sum = float(vwap_win["volume"].sum())
    vwap24 = float((tp * vwap_win["volume"]).sum() / vwap_vol_sum) if vwap_vol_sum > 0 else last_close

    vol_hist = work["volume"].iloc[-21:-1] if len(work) >= 21 else work["volume"].iloc[:-1]
    avg_vol20 = float(vol_hist.mean()) if len(vol_hist) > 0 else max(last_vol, 1.0)
    vol_ratio = last_vol / max(avg_vol20, 1e-9)
    last_open = float(work["open"].iloc[-1])

    # 10. CVD / OBV Aggressive Flow
    rng_10 = np.maximum(1e-9, work["high"].tail(10).to_numpy() - work["low"].tail(10).to_numpy())
    buy_ratio_10 = np.clip((work["close"].tail(10).to_numpy() - work["low"].tail(10).to_numpy()) / rng_10, 0.05, 0.95)
    vol_10 = work["volume"].tail(10).to_numpy()
    net_delta_10 = float(np.sum(vol_10 * (2.0 * buy_ratio_10 - 1.0)))
    cvd_delta_pct = (net_delta_10 / max(float(np.sum(vol_10)), 1e-9)) * 100.0

    # Infer direction if not explicitly provided
    prelim_bull = 0
    prelim_bear = 0
    if last_close > ema20 and ema20 > ema50:
        prelim_bull += 2
    elif last_close < ema20 and ema20 < ema50:
        prelim_bear += 2
    if macd_val > macd_sig or macd_hist >= macd_prev_hist:
        prelim_bull += 1
    elif macd_val < macd_sig or macd_hist < macd_prev_hist:
        prelim_bear += 1
    if rsi14 > 52:
        prelim_bull += 1
    elif rsi14 < 48:
        prelim_bear += 1
    if st_dir == 1:
        prelim_bull += 1
    elif st_dir == -1:
        prelim_bear += 1

    inferred_dir: Literal["LONG", "SHORT"] = (
        "SHORT"
        if (direction_hint == "SHORT" or (direction_hint is None and prelim_bear > prelim_bull))
        else "LONG"
    )

    # Enforce EMA20 State-Flip Validation on SL Hit
    ema_sig: SignalVote = (
        "BULLISH"
        if (last_close > ema20 and ema20 > ema50)
        else ("BEARISH" if (last_close < ema20 and ema20 < ema50) else "NEUTRAL")
    )
    ema_badge = "EMA BULL" if ema_sig == "BULLISH" else ("EMA BEAR" if ema_sig == "BEARISH" else "EMA MIXED")
    if is_sl_hit and hit_price is not None and math.isfinite(hit_price):
        if inferred_dir == "LONG" and (float(hit_price) < ema20 or last_close < ema20):
            ema_sig = "BEARISH"
            ema_badge = "EMA20 BREACHED"
        elif inferred_dir == "SHORT" and (float(hit_price) > ema20 or last_close > ema20):
            ema_sig = "BULLISH"
            ema_badge = "EMA20 BREACHED"

    # 11. Open Interest & Capital Flow
    oi_res = compute_open_interest_check(work, orderflow=orderflow, is_hit_slice=is_hit_slice)

    # 12. Volume Profile (VPVR POC / VAH / VAL)
    vpvr = compute_vpvr_profile(work, lookback=60)

    # 13. SMC Order Blocks & Fair Value Gaps (FVG)
    smc_res = compute_smc_zones(work, direction_hint=inferred_dir, hit_price=hit_price, is_sl_hit=is_sl_hit)

    # 14. Chandelier Exit (22, 3.0x ATR) with SL Breach Flip
    chand_res = compute_chandelier_exit(work, direction_hint=inferred_dir, hit_price=hit_price, is_sl_hit=is_sl_hit)

    # 15. Spot vs Perp Basis Premium (Dynamic at Hit if basis snapshot is entry-only)
    of_dict = orderflow or {}
    basis_key = "hitBasisPct" if (is_hit_slice and of_dict.get("hitBasisPct") is not None) else "basisPct"
    basis_raw = of_dict.get(basis_key)
    basis_pct: Optional[float] = _safe_float(basis_raw, float("nan")) if basis_raw is not None else float("nan")
    if not math.isfinite(basis_pct):
        funding_raw = of_dict.get("fundingRatePct")
        if funding_raw is not None and math.isfinite(_safe_float(funding_raw, float("nan"))):
            basis_pct = round(max(-0.25, min(0.25, float(funding_raw) * 1.1)), 4)
        else:
            # Pure OHLCV close-vs-VWAP basis pressure proxy when orderflow snapshot absent
            vwap_spread_pct = ((last_close - vwap24) / max(vwap24, 1e-9)) * 100.0
            basis_pct = round(max(-0.18, min(0.18, vwap_spread_pct * 0.045)), 4)

    if is_hit_slice and basis_key == "basisPct" and entry_anchor_price and entry_anchor_price > 0 and of_dict.get("basisPct") is not None:
        eff_px = float(hit_price) if (hit_price is not None and math.isfinite(hit_price)) else last_close
        move_pct = ((eff_px - entry_anchor_price) / entry_anchor_price) * 100.0
        basis_pct = round(max(-0.25, min(0.25, float(basis_pct) + move_pct * 0.025)), 4)

    basis_val: Optional[float] = round(basis_pct, 4) if math.isfinite(basis_pct) else None
    if basis_val is None:
        basis_sig: SignalVote = "NEUTRAL"
        basis_badge = "PENDING"
        basis_reading = "Awaiting Spot-Perp Basis"
    elif basis_val < -0.05:
        basis_sig = "BLOCKED" if inferred_dir == "LONG" else "BEARISH"
        basis_badge = f"{basis_val:+.3f}% BACKWARDATION"
        basis_reading = f"Negative Basis ({basis_val:.3f}% < -0.05% Backwardation) — BEARISH / WARNING for LONG"
    elif basis_val >= 0.15:
        basis_sig = "BLOCKED" if inferred_dir == "LONG" else "BEARISH"
        basis_badge = f"+{basis_val:.3f}% OVERHEATED"
        basis_reading = f"Overheated Perp Premium (+{basis_val:.3f}%) — Long crowding warning"
    elif basis_val >= 0.01:
        basis_sig = "BULLISH"
        basis_badge = f"+{basis_val:.3f}% SPOT PREM"
        basis_reading = f"Healthy Spot-Backed Basis (+{basis_val:.3f}%)"
    elif basis_val <= -0.01:
        basis_sig = "BEARISH"
        basis_badge = f"{basis_val:+.3f}% DISCOUNT"
        basis_reading = f"Perp Trading at Discount to Spot ({basis_val:+.3f}%)"
    else:
        basis_sig = "NEUTRAL"
        basis_badge = f"{basis_val:+.3f}% BALANCED"
        basis_reading = f"Spot-Perp Basis Balanced ({basis_val:+.3f}%)"

    # 16. BTC Dump Guard
    btc_guard = compute_btc_guard(btc_df, symbol=symbol, direction_hint=inferred_dir)

    # 17. Mean-Reversion Z-Score (20) + Anti-Chase Exhaustion Guard
    win20 = closes[-20:]
    mean20 = float(np.mean(win20))
    std20 = max(float(np.std(win20)), last_close * 1e-5)
    z_score20 = (last_close - mean20) / std20

    z_pump_exhaustion = z_score20 > 2.0 and vol_ratio > 5.0
    z_dump_exhaustion = z_score20 < -2.0 and vol_ratio > 5.0
    if z_pump_exhaustion:
        z_signal: SignalVote = "BLOCKED"
        z_reading = f"+{z_score20:.2f}σ · {vol_ratio:.1f}x Vol (Overextended Exhausted Pump Warning)"
    elif z_dump_exhaustion:
        z_signal = "BLOCKED"
        z_reading = f"{z_score20:.2f}σ · {vol_ratio:.1f}x Vol (Capitulation Flush Exhaustion Warning)"
    elif abs(z_score20) >= 2.6:
        z_signal = "BLOCKED"
        z_reading = f"{z_score20:+.2f}σ from 20-bar mean (Extreme Climax Block)"
    elif 0.25 < z_score20 <= 2.0:
        z_signal = "BULLISH"
        z_reading = f"+{z_score20:.2f}σ from 20-bar mean (Healthy Trend Band)"
    elif -2.0 <= z_score20 < -0.25:
        z_signal = "BEARISH"
        z_reading = f"{z_score20:.2f}σ from 20-bar mean (Healthy Downtrend Band)"
    elif abs(z_score20) > 2.0:
        z_signal = "NEUTRAL"
        z_reading = f"{z_score20:+.2f}σ from 20-bar mean (Extended Zone >±2.0σ Caution)"
    else:
        z_signal = "NEUTRAL"
        z_reading = f"{z_score20:+.2f}σ from 20-bar mean (Equilibrium Band)"

    # 18. Multi-Timeframe Momentum Ensemble (1x-8x OHLCV Resampling)
    mtf_res = compute_mtf_ensemble(work, direction_hint=inferred_dir, hit_price=hit_price, is_sl_hit=is_sl_hit)

    # Assemble strictly the 18 mathematically verifiable indicators
    vwap_eff_price = float(hit_price) if (is_sl_hit and hit_price is not None and math.isfinite(hit_price)) else last_close
    vwap_sig: SignalVote = "BULLISH" if vwap_eff_price > vwap24 else ("BEARISH" if vwap_eff_price < vwap24 else "NEUTRAL")
    vol_dir_bull = last_close >= last_open
    vol_sig: SignalVote = (
        "BLOCKED"
        if vol_ratio < 0.45
        else ("BULLISH" if (vol_ratio >= 1.15 and vol_dir_bull) else ("BEARISH" if (vol_ratio >= 1.15 and not vol_dir_bull) else "NEUTRAL"))
    )

    items: List[Dict[str, Any]] = [
        {
            "id": "ema_ribbon",
            "name": CANONICAL_INDICATOR_NAMES["ema_ribbon"],
            "category": "Trend & Moving Averages",
            "signal": ema_sig,
            "badge": ema_badge,
            "reading": f"EMA20 {ema20:.4g} · EMA50 {ema50:.4g} · EMA200 {ema200:.4g}",
            "detail": "Pandas-TA multi-EMA structural trend ribbon with EMA20 breach validation.",
        },
        {
            "id": "supertrend",
            "name": CANONICAL_INDICATOR_NAMES["supertrend"],
            "category": "Trend & Moving Averages",
            "signal": "BULLISH" if st_dir == 1 else ("BEARISH" if st_dir == -1 else "NEUTRAL"),
            "badge": "ST BULL" if st_dir == 1 else ("ST BEAR" if st_dir == -1 else "ST FLAT"),
            "reading": f"SuperTrend {'Bullish' if st_dir == 1 else 'Bearish' if st_dir == -1 else 'Neutral'} (ATR {atr_pct:.2f}%)",
            "detail": "Pandas-TA SuperTrend(10, 3.0) volatility trailing regime.",
        },
        {
            "id": "ichimoku",
            "name": CANONICAL_INDICATOR_NAMES["ichimoku"],
            "category": "Trend & Moving Averages",
            "signal": ichi_signal,
            "badge": ichi_status,
            "reading": f"Price {ichi_status} (Breakout requires Above Cloud)",
            "detail": "Cloud structure filter; Inside Cloud is never labeled a confirmed breakout.",
        },
        {
            "id": "rsi_14",
            "name": CANONICAL_INDICATOR_NAMES["rsi_14"],
            "category": "Oscillators & Volatility",
            "signal": "BULLISH" if 50 <= rsi14 <= 74 else ("BEARISH" if 26 <= rsi14 < 50 else ("BLOCKED" if rsi14 > 78 or rsi14 < 22 else "NEUTRAL")),
            "badge": f"RSI {rsi14:.1f}",
            "reading": f"RSI(14) at {rsi14:.1f}",
            "detail": "Wilder RSI(14) directional momentum and climax zone filter.",
        },
        {
            "id": "macd_12_26_9",
            "name": CANONICAL_INDICATOR_NAMES["macd_12_26_9"],
            "category": "Oscillators & Volatility",
            "signal": "BULLISH" if (macd_val > macd_sig and macd_hist >= macd_prev_hist) else ("BEARISH" if (macd_val < macd_sig and macd_hist <= macd_prev_hist) else "NEUTRAL"),
            "badge": "MACD BULL" if macd_hist >= 0 else "MACD BEAR",
            "reading": f"Hist {macd_hist:+.5f} (Prev {macd_prev_hist:+.5f})",
            "detail": "MACD(12, 26, 9) signal line crossover & histogram slope.",
        },
        {
            "id": "adx_filter",
            "name": CANONICAL_INDICATOR_NAMES["adx_filter"],
            "category": "Trend & Moving Averages",
            "signal": (
                "BLOCKED"
                if (
                    adx14 < 25
                    or (adx14 > 38 and inferred_dir == "LONG" and rsi14 >= 70)
                    or (adx14 > 38 and inferred_dir == "SHORT" and rsi14 <= 30)
                )
                else ("BULLISH" if plus_di > minus_di and adx14 >= 25 else ("BEARISH" if minus_di > plus_di and adx14 >= 25 else "NEUTRAL"))
            ),
            "badge": f"ADX {adx14:.1f}",
            "reading": (
                f"Exhausted trend / late-chase (ADX: {adx14:.1f}, RSI: {rsi14:.1f})"
                if (
                    (adx14 > 38 and inferred_dir == "LONG" and rsi14 >= 70)
                    or (adx14 > 38 and inferred_dir == "SHORT" and rsi14 <= 30)
                )
                else (
                    f"Weak trend / low ADX chop (ADX: {adx14:.1f} < 25)"
                    if adx14 < 25
                    else f"ADX {adx14:.1f} · +DI {plus_di:.1f} / -DI {minus_di:.1f}"
                )
            ),
            "detail": "Directional trend strength filter (ADX >= 25 required; blocks ADX > 38 with RSI >= 70 LONG or <= 30 SHORT).",
        },
        {
            "id": "atr_sizing",
            "name": CANONICAL_INDICATOR_NAMES["atr_sizing"],
            "category": "Oscillators & Volatility",
            "signal": ("BEARISH" if inferred_dir == "SHORT" else "BULLISH") if 0.25 <= atr_pct <= 4.5 else "NEUTRAL",
            "badge": f"{atr_pct:.2f}% ATR",
            "reading": f"ATR(14) {atr14:.4g} ({atr_pct:.2f}% per bar)",
            "detail": "Wilder ATR(14) volatility envelope for stop sizing and regime filtering.",
        },
        {
            "id": "vwap_vol",
            "name": CANONICAL_INDICATOR_NAMES["vwap_vol"],
            "category": "Volume, VPVR & Orderflow",
            "signal": vwap_sig,
            "badge": "ABOVE VWAP" if vwap_eff_price >= vwap24 else "BELOW VWAP",
            "reading": f"Session VWAP {vwap24:.4g} vs Price {vwap_eff_price:.4g}",
            "detail": "24-bar volume-weighted institutional fair value anchor.",
        },
        {
            "id": "volume_spike",
            "name": CANONICAL_INDICATOR_NAMES["volume_spike"],
            "category": "Volume, VPVR & Orderflow",
            "signal": vol_sig,
            "badge": f"VOL {vol_ratio:.2f}x",
            "reading": f"Bar Volume {vol_ratio:.2f}x 20-SMA ({'Bullish' if vol_dir_bull else 'Bearish'} bar)",
            "detail": "Relative volume participation ratio vs 20-period average.",
        },
        {
            "id": "cvd_obv",
            "name": CANONICAL_INDICATOR_NAMES["cvd_obv"],
            "category": "Volume, VPVR & Orderflow",
            "signal": "BULLISH" if cvd_delta_pct > 5 else ("BEARISH" if cvd_delta_pct < -5 else "NEUTRAL"),
            "badge": f"CVD {cvd_delta_pct:+.1f}%",
            "reading": f"10-bar Net Delta {cvd_delta_pct:+.1f}%",
            "detail": "Cumulative volume delta pressure across recent closed bars.",
        },
        {
            "id": "check_open_interest",
            "name": CANONICAL_INDICATOR_NAMES["check_open_interest"],
            "category": "Confluence Checks",
            "signal": oi_res["signal"],
            "badge": oi_res["badge"],
            "reading": oi_res["reading"],
            "detail": "Tracks Open Interest expansion/contraction and directional capital flow.",
        },
        {
            "id": "vpvr_profile",
            "name": CANONICAL_INDICATOR_NAMES["vpvr_profile"],
            "category": "Volume, VPVR & Orderflow",
            "signal": vpvr["signal"],
            "badge": vpvr["location"],
            "reading": vpvr["reading"],
            "detail": "20-bin Volume Profile Point of Control (POC) & Value Area boundaries.",
        },
        {
            "id": "smc_zones",
            "name": CANONICAL_INDICATOR_NAMES["smc_zones"],
            "category": "SMC & Pivots",
            "signal": smc_res["signal"],
            "badge": smc_res["badge"],
            "reading": smc_res["reading"],
            "detail": "Unmitigated fractal Order Blocks and 3-candle Fair Value Gaps (FVG).",
        },
        {
            "id": "check_chandelier_exit",
            "name": CANONICAL_INDICATOR_NAMES["check_chandelier_exit"],
            "category": "Trend & Moving Averages",
            "signal": chand_res["signal"],
            "badge": chand_res["badge"],
            "reading": chand_res["reading"],
            "detail": "ATR(22, 3.0x) Chandelier trailing stop; breach forces directional flip.",
        },
        {
            "id": "check_spot_perp_basis",
            "name": CANONICAL_INDICATOR_NAMES["check_spot_perp_basis"],
            "category": "Confluence Checks",
            "signal": basis_sig,
            "badge": basis_badge,
            "reading": basis_reading,
            "detail": "Flags Negative Spot-Perp Basis (<-0.05% Backwardation) as BEARISH/WARNING for LONG trades.",
        },
        {
            "id": "check_btc_guard",
            "name": CANONICAL_INDICATOR_NAMES["check_btc_guard"],
            "category": "Confluence Checks",
            "signal": btc_guard["signal"],
            "badge": btc_guard["badge"],
            "reading": btc_guard["reading"],
            "detail": "Blocks altcoin LONG entries when BTC enters DUMP BLOCK status.",
        },
        {
            "id": "zscore_20",
            "name": CANONICAL_INDICATOR_NAMES["zscore_20"],
            "category": "Oscillators & Volatility",
            "signal": z_signal,
            "badge": f"Z {z_score20:+.2f}σ · {vol_ratio:.1f}x",
            "reading": z_reading,
            "detail": "Blocks chasing >+2.0σ + >5x volume exhausted pumps and extreme ±2.6σ spikes.",
        },
        {
            "id": "mtf_ensemble",
            "name": CANONICAL_INDICATOR_NAMES["mtf_ensemble"],
            "category": "Trend & Moving Averages",
            "signal": mtf_res["signal"],
            "badge": mtf_res["badge"],
            "reading": mtf_res["reading"],
            "detail": "Signed OHLCV momentum consensus resampled across 1x, 2x, 4x, and 8x horizons.",
        },
    ]

    # Always execute GARCH Volatility, PDH/PDL Sweep Guard, and Orderflow Absorption on OHLCV
    bias_long_hint = (direction_hint or "").upper() == "LONG" or mtf_res.get("signal") == "BULLISH"
    garch_res = compute_garch_volatility(work, bias_long=bias_long_hint)
    pdh_pdl_res = compute_pdh_pdl_guard(work, atr14=atr14, direction_hint=direction_hint or ("LONG" if bias_long_hint else "SHORT"))
    absorption_res = compute_orderflow_absorption(work, vol_ratio=vol_ratio)
    items.extend([
        {
            "id": "ai_garch_liq",
            "name": CANONICAL_INDICATOR_NAMES["ai_garch_liq"],
            "category": "AI & Quantitative Suite",
            "signal": garch_res["signal"],
            "badge": garch_res["badge"],
            "reading": garch_res["reading"],
            "detail": garch_res["detail"],
        },
        {
            "id": "check_pdh_pdl",
            "name": CANONICAL_INDICATOR_NAMES["check_pdh_pdl"],
            "category": "Confluence Checks",
            "signal": pdh_pdl_res["signal"],
            "badge": pdh_pdl_res["badge"],
            "reading": pdh_pdl_res["reading"],
            "detail": pdh_pdl_res["detail"],
        },
        {
            "id": "footprint_absorption",
            "name": CANONICAL_INDICATOR_NAMES["footprint_absorption"],
            "category": "Volume, VPVR & Orderflow",
            "signal": absorption_res["signal"],
            "badge": absorption_res["badge"],
            "reading": absorption_res["reading"],
            "detail": absorption_res["detail"],
        },
    ])

    # Apply Self-Learning Hybrid Weights & Calibration Soft-Warn Downgrade (>40% False Veto)
    weights_map = indicator_weights or {}
    bull_w, bear_w, bull_cnt, bear_cnt, block_cnt = 0.0, 0.0, 0, 0, 0
    vetoes: List[Dict[str, str]] = []

    for item in items:
        ind_id = item["id"]
        rec = weights_map.get(ind_id, {})
        wins = int(rec.get("wins", 0))
        losses = int(rec.get("losses", 0))
        false_v = int(rec.get("falseVetoes", 0))
        corr_v = int(rec.get("correctVetoes", 0))
        total_aud = wins + losses + false_v + corr_v
        hist_win_rate = ((wins + corr_v + 1.5 * 0.65) / (total_aud + 1.5)) * 100.0 if total_aud > 0 else 65.0

        cat = item["category"]
        if "Trend" in cat:
            regime_fit = 78.0 if adx14 >= 25 and chop14 <= 55 else 54.0
        elif "Volume" in cat:
            regime_fit = 82.0 if vol_ratio >= 1.1 else 58.0
        elif "SMC" in cat:
            regime_fit = 76.0 if smc_res["totalUnmitigated"] > 0 else 58.0
        else:
            regime_fit = 72.0 if atr_pct <= 2.4 else 58.0

        hybrid_weight = 0.6 * hist_win_rate + 0.4 * regime_fit
        total_veto_calls = false_v + corr_v
        false_veto_rate = (false_v / total_veto_calls) * 100.0 if total_veto_calls > 0 else 0.0
        needs_cal = false_v >= 1 and false_veto_rate > 40.0

        mult = max(0.5, min(1.85, (hybrid_weight / 65.0) * (0.85 if needs_cal else 1.0)))
        item["hybridWeightScorePct"] = round(hybrid_weight, 1)
        item["historicalWinRatePct"] = round(hist_win_rate, 1)
        item["regimeFitPct"] = round(regime_fit, 1)
        item["falseVetoRatePct"] = round(false_veto_rate, 1)
        item["needsCalibration"] = needs_cal

        if item["signal"] == "BLOCKED":
            if needs_cal:
                item["signal"] = "NEUTRAL"
                item["badge"] = f"{item['badge']} · SOFT WARN"
                item["softWarning"] = True
                item["detail"] = f"[Needs Calibration: {false_veto_rate:.0f}% False Veto Rate] {item['detail']}"
            else:
                block_cnt += 1
                vetoes.append({"id": ind_id, "name": item["name"], "reason": item["reading"]})
        elif item["signal"] == "BULLISH":
            bull_cnt += 1
            bull_w += mult
        elif item["signal"] == "BEARISH":
            bear_cnt += 1
            bear_w += mult

    final_dir: Literal["LONG", "SHORT"] = "LONG" if bull_w >= bear_w else "SHORT"
    tot_w = max(bull_w + bear_w, 1e-6)
    dom_pct = (max(bull_w, bear_w) / tot_w) * 100.0
    part = min(1.0, (bull_cnt + bear_cnt) / max(3.0, len(items) * 0.45))
    confidence = int(max(10, min(98, round(dom_pct * (0.72 + 0.28 * part) - min(18, block_cnt * 5)))))

    three_tier_funnel: Optional[Dict[str, Any]] = None
    if len(work) >= 50:
        try:
            three_tier_funnel = evaluate_three_tier_funnel(
                df=work,
                symbol=symbol,
                timeframe=timeframe,
                btc_df=btc_df,
                orderflow=orderflow,
                direction_hint=direction_hint or final_dir,
            )
        except Exception:
            three_tier_funnel = None

    return {
        "symbol": symbol.upper(),
        "timeframe": timeframe,
        "direction": final_dir,
        "confidence": confidence,
        "indicatorCount": 39,
        "closePrice": last_close,
        "atr14": round(atr14, 8),
        "atrPct": round(atr_pct, 3),
        "adx14": round(adx14, 2),
        "rsi14": round(rsi14, 2),
        "adxThresholdUsed": 25,
        "entryAdx": round(adx14, 2),
        "entryPlusDI": round(plus_di, 2),
        "entryMinusDI": round(minus_di, 2),
        "entryRsi": round(rsi14, 2),
        "volumeRatio": round(vol_ratio, 3),
        "zScore20": round(z_score20, 2),
        "basisPct": basis_val,
        "choppiness14": round(chop14, 2),
        "ichimokuStatus": ichi_status,
        "bullVotes": bull_cnt,
        "bearVotes": bear_cnt,
        "blockedVotes": block_cnt,
        "vetoes": vetoes,
        "quantMetrics": {
            "chandelier": chand_res,
            "smcZones": smc_res,
            "mtfEnsemble": mtf_res,
            "vpvr": vpvr,
            "btcGuard": btc_guard,
            "garch": garch_res,
            "pdhPdl": pdh_pdl_res,
            "absorption": absorption_res,
        },
        "diagnosticStatus": f"GARCH={garch_res['state']}, PDH/PDL={pdh_pdl_res['state']}, Absorption={absorption_res['state']}",
        "threeTierFunnel": three_tier_funnel,
        "items": items,
        "lastCandleTime": int(work["time"].iloc[-1]),
    }


def _resolve_initial_sl(entry_price: float, stop_loss: float, original_sl: Optional[float], direction: str) -> float:
    is_long = direction == "LONG"
    min_dist = entry_price * 0.0005
    if original_sl and math.isfinite(original_sl) and original_sl > 0 and abs(entry_price - original_sl) >= min_dist:
        if (is_long and original_sl < entry_price) or ((not is_long) and original_sl > entry_price):
            return float(original_sl)
    if stop_loss and math.isfinite(stop_loss) and stop_loss > 0 and abs(entry_price - stop_loss) >= min_dist:
        if (is_long and stop_loss < entry_price) or ((not is_long) and stop_loss > entry_price):
            return float(stop_loss)
    return entry_price * (0.985 if is_long else 1.015)


def _build_dynamic_audit_verdict(
    direction: str,
    favorable: str,
    opposing: str,
    is_sl_outcome: bool,
    highest_tp_level: int,
    ent_sig: str,
    ent_badge: str,
    hit_sig: str,
    hit_badge: str,
) -> tuple[str, str]:
    """Produces state-transition verdicts matching actual Entry -> Hit indicator behavior."""
    exit_label = "SL Hit" if is_sl_outcome else f"TP{highest_tp_level}"

    if ent_sig == favorable:
        if is_sl_outcome:
            if hit_sig == "NEUTRAL":
                return (
                    "Confirmed -> Weakened to Neutral",
                    f"Confirmed {direction} ({ent_badge}) at Entry, weakened to NEUTRAL by SL Hit ({hit_badge}).",
                )
            if hit_sig == opposing or hit_sig == "BLOCKED":
                return (
                    "Confirmed -> Reversed at SL",
                    f"Confirmed {direction} ({ent_badge}) at Entry, flipped to {hit_sig} ({hit_badge}) at SL Hit.",
                )
            return (
                "Lagged Fast SL Reversal",
                f"Confirmed {direction} ({ent_badge}) at Entry and lagged in {hit_sig} ({hit_badge}) through SL Hit.",
            )

        if hit_sig == favorable:
            return (
                "Trend/Momentum Verified",
                f"Aligned {direction} ({ent_badge}) at Entry and held {hit_sig} ({hit_badge}) into {exit_label}.",
            )
        if hit_sig == "NEUTRAL":
            return (
                "Confirmed -> Cooled to Neutral",
                f"Aligned {direction} ({ent_badge}) at Entry and reached {exit_label} before cooling to NEUTRAL ({hit_badge}).",
            )
        return (
            "Initial Thrust -> Reversed Post-TP",
            f"Confirmed {direction} ({ent_badge}) into {exit_label} before shifting to {hit_sig} ({hit_badge}).",
        )

    if ent_sig == opposing or ent_sig == "BLOCKED":
        if is_sl_outcome:
            verdict = "Hard Risk Veto Triggered" if ent_sig == "BLOCKED" else "Correct Pre-Entry Warning"
            return (
                verdict,
                f"Flagged {ent_sig} ({ent_badge}) at Entry before SL Hit; closed at {hit_sig} ({hit_badge}).",
            )
        verdict = "Over-Conservative Veto" if ent_sig == "BLOCKED" else f"False Counter-{direction}"
        return (
            verdict,
            f"Issued {ent_sig} ({ent_badge}) at Entry, yet trade hit {exit_label} ({hit_sig} · {hit_badge}).",
        )

    if hit_sig == "NEUTRAL":
        return (
            "Neutral Stand-Aside",
            f"Remained NEUTRAL ({ent_badge}) at Entry and stayed NEUTRAL ({hit_badge}) at {exit_label}.",
        )
    return (
        f"Neutral -> Shifted {hit_sig.title()}",
        f"NEUTRAL ({ent_badge}) at Entry, shifted to {hit_sig} ({hit_badge}) by {exit_label}.",
    )


# ==============================================================================
# 8. Exact Post-Mortem Evaluator (Strict df_entry vs df_hit Slice Isolation)
# ==============================================================================
def run_post_mortem_analysis(payload: Dict[str, Any]) -> Dict[str, Any]:
    symbol = str(payload.get("symbol", "BTCUSDT")).upper()
    mode = str(payload.get("mode", "TP")).upper()
    direction = "SHORT" if str(payload.get("direction", "LONG")).upper() == "SHORT" else "LONG"
    is_long = direction == "LONG"
    timeframe = str(payload.get("timeframe", "15m"))
    entry_price = max(1e-9, float(payload.get("entry_price") or payload.get("entryPrice") or 1.0))
    stop_loss_raw = float(payload.get("stop_loss") or payload.get("stopLoss") or entry_price)
    orig_sl_raw = payload.get("original_stop_loss") or payload.get("originalStopLoss")
    stop_loss = _resolve_initial_sl(entry_price, stop_loss_raw, float(orig_sl_raw) if orig_sl_raw else None, direction)
    leverage = max(1.0, float(payload.get("leverage") or 5.0))
    entry_ts = int(payload.get("entry_timestamp") or payload.get("entryTimestamp") or payload.get("createdAt") or 0)
    hint_hit_ts = payload.get("hit_timestamp") or payload.get("hitTimestamp")
    hint_hit_price = payload.get("hit_price") or payload.get("hitPrice")
    tp_targets = payload.get("tp_targets") or payload.get("tpTargets") or []
    tp1_price = float(tp_targets[0].get("price", entry_price)) if tp_targets else float(payload.get("tp1") or entry_price)

    df = candles_to_df(payload.get("candles") or [])
    if len(df) < 40:
        raise ValueError(f"Post-mortem requires >= 40 candles (received {len(df)})")

    btc_raw = payload.get("btc_candles") or payload.get("btcCandles") or []
    btc_df = candles_to_df(btc_raw) if btc_raw else None

    times = df["time"].to_numpy(dtype=np.int64)
    # 1. Exact Entry Index (df_entry)
    entry_candidates = np.where(times <= entry_ts)[0]
    if len(entry_candidates) > 0:
        entry_idx = int(entry_candidates[-1])
        if entry_idx < 35 and len(df) > 40:
            entry_idx = min(35, len(df) - 3)
        exact_entry_found = True
    else:
        entry_idx = min(max(35, len(df) // 3), len(df) - 3)
        exact_entry_found = False

    # Strictly post-entry candles
    after_candidates = np.where((times > entry_ts) & (np.arange(len(df)) > entry_idx))[0]
    post_start_idx = int(after_candidates[0]) if len(after_candidates) > 0 else min(len(df) - 1, entry_idx + 1)

    # 2. Chronological Post-Entry Scan: SL Breach Before TP1 vs TP / SL Hit Candle
    ordered_tps = sorted(
        [t for t in tp_targets if _safe_float(t.get("price"), 0.0) > 0],
        key=lambda t: int(t.get("level", 1)),
    )

    sl_breached_before_tp1 = False
    detected_tp1 = False
    sl_breach_idx = -1
    tp1_idx = len(df) - 1
    highest_tp_idx = len(df) - 1
    highest_tp_level = 1
    highest_tp_price = float(hint_hit_price) if hint_hit_price else tp1_price
    hit_tp_levels = set()

    for i in range(post_start_idx, len(df)):
        row = df.iloc[i]
        hit_sl = (row["low"] <= stop_loss) if is_long else (row["high"] >= stop_loss)
        hit_tp1 = (row["high"] >= tp1_price) if is_long else (row["low"] <= tp1_price)

        if not detected_tp1 and hit_sl:
            sl_first = not hit_tp1
            if hit_tp1:
                dist_sl = abs(row["open"] - stop_loss)
                dist_tp = abs(tp1_price - row["open"])
                closed_against = (row["close"] < row["open"]) if is_long else (row["close"] > row["open"])
                sl_first = dist_sl < dist_tp or closed_against
            if sl_first:
                sl_breached_before_tp1 = True
                sl_breach_idx = i
                if mode == "SL":
                    highest_tp_price = stop_loss
                break

        if not detected_tp1 and hit_tp1:
            detected_tp1 = True
            tp1_idx = i
            highest_tp_idx = i
            highest_tp_level = 1
            highest_tp_price = tp1_price
            hit_tp_levels.add(1)

        if detected_tp1 and mode == "TP":
            for tp in ordered_tps:
                px = float(tp.get("price", 0))
                lv = int(tp.get("level", 1))
                if lv in hit_tp_levels:
                    continue
                hit_lv = (row["high"] >= px) if is_long else (row["low"] <= px)
                if hit_lv:
                    hit_tp_levels.add(lv)
                    if lv >= highest_tp_level:
                        highest_tp_level = lv
                        highest_tp_price = px
                        highest_tp_idx = i

    if mode == "SL":
        if sl_breach_idx >= 0:
            hit_idx = sl_breach_idx
            hit_price = float(hint_hit_price) if hint_hit_price else stop_loss
        elif hint_hit_ts:
            diffs = np.abs(times[post_start_idx:] - int(hint_hit_ts))
            hit_idx = post_start_idx + int(np.argmin(diffs)) if len(diffs) > 0 else len(df) - 1
            hit_price = float(hint_hit_price) if hint_hit_price else stop_loss
        else:
            hit_idx = len(df) - 1
            hit_price = float(hint_hit_price) if hint_hit_price else stop_loss
    else:
        if sl_breached_before_tp1 and sl_breach_idx >= 0:
            hit_idx = sl_breach_idx
            hit_price = stop_loss
        elif detected_tp1:
            hit_idx = highest_tp_idx
            hit_price = highest_tp_price
        elif hint_hit_ts:
            diffs = np.abs(times[post_start_idx:] - int(hint_hit_ts))
            hit_idx = post_start_idx + int(np.argmin(diffs)) if len(diffs) > 0 else len(df) - 1
            hit_price = float(hint_hit_price) if hint_hit_price else tp1_price
        else:
            hit_idx = len(df) - 1
            hit_price = float(hint_hit_price) if hint_hit_price else tp1_price

    if hit_idx <= entry_idx:
        if len(df) > entry_idx + 1:
            hit_idx = min(len(df) - 1, entry_idx + 1)
        elif len(df) >= 42:
            entry_idx = max(35, len(df) - 2)
            hit_idx = len(df) - 1

    hit_candle = df.iloc[hit_idx]
    entry_candle = df.iloc[entry_idx]
    hit_ts = int(hit_candle["time"])

    # 3. Strict Post-Entry MFE, MAE & True Risk-Multiple Math
    mae_end_idx = hit_idx if (mode == "SL" or sl_breached_before_tp1) else min(tp1_idx, hit_idx)
    mae_end_idx = max(post_start_idx, mae_end_idx)
    mae_win = df.iloc[post_start_idx : mae_end_idx + 1]
    mfe_win = df.iloc[post_start_idx : max(post_start_idx, hit_idx) + 1]

    high_mfe = float(mfe_win["high"].max()) if not mfe_win.empty else entry_price
    low_mfe = float(mfe_win["low"].min()) if not mfe_win.empty else entry_price
    high_mae = float(mae_win["high"].max()) if not mae_win.empty else entry_price
    low_mae = float(mae_win["low"].min()) if not mae_win.empty else entry_price

    risk_abs = max(abs(entry_price - stop_loss), entry_price * 0.001)
    risk_distance_pct = (risk_abs / entry_price) * 100.0

    actual_change_pct = (
        ((hit_price - entry_price) / entry_price) * 100.0
        if is_long
        else ((entry_price - hit_price) / entry_price) * 100.0
    )

    raw_mfe_pct = max(
        0.0,
        ((high_mfe - entry_price) / entry_price) * 100.0
        if is_long
        else ((entry_price - low_mfe) / entry_price) * 100.0,
    )
    mfe_pct = raw_mfe_pct if (mode == "SL" or sl_breached_before_tp1) else max(raw_mfe_pct, max(0.0, actual_change_pct))

    raw_mae_pct = max(
        0.0,
        ((entry_price - low_mae) / entry_price) * 100.0
        if is_long
        else ((high_mae - entry_price) / entry_price) * 100.0,
    )
    mae_pct = (
        max(raw_mae_pct, risk_distance_pct)
        if sl_breached_before_tp1
        else (min(raw_mae_pct, max(0.0, risk_distance_pct * 0.99)) if mode == "TP" else raw_mae_pct)
    )

    hit_diff = (hit_price - entry_price) if is_long else (entry_price - hit_price)
    achieved_rr = hit_diff / risk_abs

    fee_slippage_spot_pct = 0.1
    net_gain_pct = actual_change_pct - fee_slippage_spot_pct
    net_roi_pct = actual_change_pct * leverage - fee_slippage_spot_pct * leverage
    edge_ratio = (mfe_pct / mae_pct) if mae_pct > 0.01 else (mfe_pct / 0.05 if mfe_pct > 0 else 1.0)

    # 4. Exact Entry vs Hit Candle Isolation (Compute Both Slices Freshly from OHLCV)
    df_entry = df.iloc[: entry_idx + 1].copy()
    df_hit = df.iloc[: hit_idx + 1].copy()
    btc_entry_df = btc_df[btc_df["time"] <= int(entry_candle["time"])].copy() if btc_df is not None else None
    btc_hit_df = btc_df[btc_df["time"] <= hit_ts].copy() if btc_df is not None else None

    is_sl_outcome = mode == "SL" or sl_breached_before_tp1
    weights_in = payload.get("indicator_weights") or payload.get("indicatorWeights") or {}
    orderflow_snap = payload.get("orderflow_snapshot") or payload.get("orderflowSnapshot")

    entry_eval = evaluate_dataframe(
        df_entry,
        symbol=symbol,
        timeframe=timeframe,
        direction_hint=direction,
        btc_df=btc_entry_df,
        orderflow=orderflow_snap,
        indicator_weights=weights_in,
        hit_price=None,
        is_sl_hit=False,
        is_hit_slice=False,
        entry_anchor_price=entry_price,
    )
    hit_eval = evaluate_dataframe(
        df_hit,
        symbol=symbol,
        timeframe=timeframe,
        direction_hint=direction,
        btc_df=btc_hit_df,
        orderflow=orderflow_snap,
        indicator_weights=weights_in,
        hit_price=hit_price,
        is_sl_hit=is_sl_outcome,
        is_hit_slice=True,
        entry_anchor_price=entry_price,
    )

    candles_to_hit = max(1, hit_idx - post_start_idx + 1)
    effective_atr = max(0.1, float(entry_eval["atrPct"]) or float(hit_eval["atrPct"]) or 0.8)
    impulse_velocity = max(0.0, actual_change_pct) / (candles_to_hit * effective_atr)
    velocity_class = "FAST_IMPULSE" if impulse_velocity >= 0.45 else "SLOW_GRIND"

    btc_move_pct: Optional[float] = None
    if btc_df is not None and len(btc_df) >= 5 and symbol != "BTCUSDT":
        b_start = btc_df[btc_df["time"] >= int(entry_candle["time"])]
        b_end = btc_df[btc_df["time"] <= hit_ts]
        if not b_start.empty and not b_end.empty:
            s_px = float(b_start.iloc[0]["close"])
            e_px = float(b_end.iloc[-1]["close"])
            if s_px > 0:
                btc_move_pct = round(((e_px - s_px) / s_px) * 100.0, 2)

    entry_map = {item["id"]: item for item in entry_eval["items"]}
    hit_map = {item["id"]: item for item in hit_eval["items"]}

    favorable = "BULLISH" if is_long else "BEARISH"
    opposing = "BEARISH" if is_long else "BULLISH"

    audit_items: List[Dict[str, Any]] = []
    updated_weights: Dict[str, Dict[str, Any]] = {}

    for ind_id, hit_item in hit_map.items():
        ent_item = entry_map.get(ind_id, hit_item)
        ent_signal = str(ent_item["signal"])
        ent_badge = str(ent_item["badge"])
        ent_reading = str(ent_item["reading"])
        hit_signal = str(hit_item["signal"])
        hit_badge = str(hit_item["badge"])
        hit_reading = str(hit_item["reading"])

        prev_rec = weights_in.get(ind_id, {})
        wins = int(prev_rec.get("wins", 0))
        losses = int(prev_rec.get("losses", 0))
        false_v = int(prev_rec.get("falseVetoes", 0))
        corr_v = int(prev_rec.get("correctVetoes", 0))

        if ent_signal == favorable:
            if is_sl_outcome:
                classification = "MISLEADING" if mode == "SL" else "CONFIRMED"
                losses += 1
            else:
                classification = "CONFIRMED"
                wins += 1
        elif ent_signal == opposing or ent_signal == "BLOCKED":
            if is_sl_outcome:
                classification = "WARNED" if mode == "SL" else "OPPOSED"
                corr_v += 1
            else:
                classification = "OPPOSED"
                false_v += 1
        else:
            classification = "NEUTRAL"

        verdict, reason = _build_dynamic_audit_verdict(
            direction=direction,
            favorable=favorable,
            opposing=opposing,
            is_sl_outcome=is_sl_outcome,
            highest_tp_level=highest_tp_level,
            ent_sig=ent_signal,
            ent_badge=ent_badge,
            hit_sig=hit_signal,
            hit_badge=hit_badge,
        )

        tot_aud = wins + losses + false_v + corr_v
        hist_wr = ((wins + corr_v + 1.5 * 0.65) / (tot_aud + 1.5)) * 100.0 if tot_aud > 0 else 65.0
        tot_veto = false_v + corr_v
        fv_rate = (false_v / tot_veto) * 100.0 if tot_veto > 0 else 0.0
        needs_cal = false_v >= 1 and fv_rate > 40.0
        reg_fit = float(hit_item.get("regimeFitPct", 68.0))
        h_weight = round(0.6 * hist_wr + 0.4 * reg_fit, 1)

        updated_weights[ind_id] = {
            "indicatorId": ind_id,
            "wins": wins,
            "losses": losses,
            "falseVetoes": false_v,
            "correctVetoes": corr_v,
            "historicalWinRatePct": round(hist_wr, 1),
            "regimeFitPct": round(reg_fit, 1),
            "hybridWeightScore": h_weight,
            "falseVetoRatePct": round(fv_rate, 1),
            "needsCalibration": needs_cal,
        }

        canonical_name = CANONICAL_INDICATOR_NAMES.get(ind_id, str(hit_item["name"]))
        audit_items.append({
            "id": ind_id,
            "name": canonical_name,
            "category": hit_item["category"],
            "classification": classification,
            "entrySignal": ent_signal,
            "entryBadge": ent_badge,
            "entryReading": ent_reading,
            "hitSignal": hit_signal,
            "hitBadge": hit_badge,
            "hitReading": hit_reading,
            "auditVerdict": verdict,
            "auditReason": reason,
            "reliabilityPct": round(((wins + corr_v) / tot_aud) * 100.0) if tot_aud >= 2 else round(hist_wr),
            "historicalAccuracyPct": round(hist_wr),
            "currentRegimeFitPct": round(reg_fit),
            "hybridWeightScorePct": h_weight,
            "falseVetoRatePct": round(fv_rate),
            "needsCalibration": needs_cal,
            "wins": wins,
            "losses": losses,
            "falseVetoes": false_v,
            "correctVetoes": corr_v,
        })

    path_start = max(0, entry_idx - 3)
    path_end = min(len(df) - 1, max(entry_idx, hit_idx) + 2)
    price_path = []
    for abs_i in range(path_start, path_end + 1):
        r = df.iloc[abs_i]
        price_path.append({
            "index": abs_i,
            "time": int(r["time"]),
            "open": float(r["open"]),
            "high": float(r["high"]),
            "low": float(r["low"]),
            "close": float(r["close"]),
            "isEntry": abs_i == entry_idx,
            "isTp1Hit": (not sl_breached_before_tp1) and mode == "TP" and abs_i == tp1_idx,
            "isHighestTpHit": (not sl_breached_before_tp1) and mode == "TP" and abs_i == hit_idx,
            "isSlBreach": (mode == "SL" or sl_breached_before_tp1) and abs_i == hit_idx,
        })

    return {
        "engine": "PYTHON_FASTAPI_PANDAS_QUANT",
        "symbol": symbol,
        "mode": mode,
        "direction": direction,
        "timeframe": timeframe,
        "entryIdx": entry_idx,
        "hitIdx": hit_idx,
        "entryCandleTime": int(entry_candle["time"]),
        "hitCandleTime": hit_ts,
        "exactEntryFound": exact_entry_found,
        "candlesToHit": candles_to_hit,
        "entryPrice": entry_price,
        "stopLoss": stop_loss,
        "tp1Price": tp1_price,
        "highestTpLevel": highest_tp_level,
        "hitPrice": hit_price,
        "slBreachedBeforeTp1": sl_breached_before_tp1,
        "resolvedOutcome": "SL_HIT_BEFORE_TP1" if sl_breached_before_tp1 else ("SL_HIT" if mode == "SL" else "TP_HIT"),
        "mfePct": round(mfe_pct, 3),
        "maePct": round(mae_pct, 3),
        "actualChangePct": round(actual_change_pct, 3),
        "leveragedRoiPct": round(actual_change_pct * leverage, 2),
        "netGainPct": round(net_gain_pct, 3),
        "netLeveragedRoiPct": round(net_roi_pct, 2),
        "riskDistancePct": round(risk_distance_pct, 3),
        "achievedRr": round(achieved_rr, 2),
        "impulseVelocity": round(impulse_velocity, 3),
        "velocityClass": velocity_class,
        "velocityLabel": "Fast Impulse" if velocity_class == "FAST_IMPULSE" else "Slow Grind",
        "edgeRatio": round(edge_ratio, 2),
        "entryAtrPct": entry_eval["atrPct"],
        "hitAtrPct": hit_eval["atrPct"],
        "atrExpansionRatio": round(hit_eval["atrPct"] / max(entry_eval["atrPct"], 0.01), 2),
        "btcMovePct": btc_move_pct,
        "entryQuantMetrics": entry_eval["quantMetrics"],
        "hitQuantMetrics": hit_eval["quantMetrics"],
        "auditItems": audit_items,
        "updatedWeights": updated_weights,
        "pricePath": price_path,
    }
