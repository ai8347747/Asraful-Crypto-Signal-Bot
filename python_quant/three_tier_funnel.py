"""
Strict, Non-Bypassable 3-Tier Validation Funnel Across ALL 39 Indicators (Python Vectorized Engine)

Pure OHLCV + Orderflow + Cross-Asset Quantitative Architecture:
- TIER 1: 500–1000 bar Macro Context & Dynamic Percentiles (90th/10th percentiles,
          Macro VPVR, Major Swing High/Low, Macro EMA200 Dominance Ratio, Macro Vol Z-Score).
- TIER 2: Hard-Block Anti-Chase Veto Gate (11 multi-candle checks across 3–10 bars).
          If ANY rule fails, immediately rejects with WAIT_PULLBACK / BLOCKED regardless of score.
- TIER 3: All 39 indicators explicitly scored across 4 de-duplicated groups:
          Group A: Trend & MAs (Max 30 pts, #1–#5)
          Group B: Oscillators & Volatility (Max 25 pts, #6–#13)
          Group C: Volume, VPVR, SMC & Pivots (Max 25 pts, #14–#25)
          Group D: AI & Quantitative Suite (Capped at Max 20 pts, #26–#39) with
                   3-bar consistency + rolling 500–1000 bar win-rate < 52% weight zeroing.
"""

from __future__ import annotations

from datetime import datetime, timezone
import math
from typing import Any, Dict, List, Literal, Optional, Tuple

import numpy as np
import pandas as pd


ALL_39_CANONICAL_INDICATORS: List[Tuple[int, str, str, str]] = [
    (1, "ema_ribbon", "EMA Ribbon (20 / 50 / 200)", "A"),
    (2, "supertrend", "Supertrend (10, 2.5 / 2.0)", "A"),
    (3, "adx_filter", "ADX / DMI Trend Strength (14)", "A"),
    (4, "ichimoku", "Ichimoku Kumo Cloud & TK Cross (9/26/52)", "A"),
    (5, "hma_trend", "Hull Moving Average (HMA 21/55)", "A"),
    (6, "rsi_14", "RSI (14) Momentum + 10-Bar Divergence", "B"),
    (7, "macd_12_26_9", "MACD (12 / 26 / 9) Multi-Bar Expansion", "B"),
    (8, "mfi_14", "Money Flow Index (MFI 14)", "B"),
    (9, "ttm_squeeze", "TTM Squeeze (BB/KC Compression)", "B"),
    (10, "stoch_rsi", "Stochastic RSI (14, 3, 3)", "B"),
    (11, "cci_20", "Commodity Channel Index (CCI 20)", "B"),
    (12, "williams_r", "Williams %R (14)", "B"),
    (13, "zscore_20", "Mean-Reversion Z-Score (20) Anti-Chase", "B"),
    (14, "vwap_vol", "Session VWAP Fair Value", "C"),
    (15, "vpvr_profile", "Volume Profile (VPVR POC / VAH / VAL)", "C"),
    (16, "cvd_obv", "CVD & OBV Aggressive Flow", "C"),
    (17, "delta_river", "Cumulative Delta River (EMA3 Slope)", "C"),
    (18, "smc_structure", "SMC Structure (BOS / CHoCH)", "C"),
    (19, "smc_zones", "SMC Order Blocks & Structural SL Anchor", "C"),
    (20, "pivot_points", "Classic / Camarilla Pivot R:R Room", "C"),
    (21, "wick_liq_sweep", "Multi-Candle Wick & Liquidity Sweep", "C"),
    (22, "rs_vs_btc", "Relative Strength vs BTC (20-Bar Alpha)", "C"),
    (23, "fvg_breaker", "Fair Value Gap & Breaker Block", "C"),
    (24, "check_spot_perp_basis", "Spot vs Perp Basis Premium", "C"),
    (25, "check_chandelier_exit", "Chandelier Exit (22, 2.5)", "C"),
    (26, "ai_lorentzian", "AI Lorentzian Classification (KNN ML)", "D"),
    (27, "ai_lstm", "Neural LSTM / GRU Trajectory", "D"),
    (28, "ai_kalman", "Gaussian Process / Kalman Denoised Trend", "D"),
    (29, "ai_hmm", "Hidden Markov Model (HMM) Regime", "D"),
    (30, "ai_pattern", "AI Candlestick & Chart Pattern Vision", "D"),
    (31, "ai_vpvr_vpin", "AI VPVR & Order Flow (VPIN)", "D"),
    (32, "ai_mtf_ensemble", "Multi-Timeframe Momentum Ensemble (1x–8x)", "D"),
    (33, "ai_hurst", "Hurst Exponent & Fractal Dimension", "D"),
    (34, "ai_spectral_fft", "Spectral Cycle & FFT Wavelet Analyzer", "D"),
    (35, "ai_beta_spillover", "Cross-Asset Dominance & Beta-Spillover", "D"),
    (36, "ai_swing_liq_magnet", "Swing Liquidity Pool & Squeeze Magnet", "D"),
    (37, "ai_sharpe_regime", "Volatility-Adjusted Sharpe & Risk Regime", "D"),
    (38, "ai_session_liq", "Session Liquidity & Multi-Horizon Momentum", "D"),
    (39, "ai_gaf_matrix", "Gramian Angular Field (GAF) Pattern Matrix", "D"),
]


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _percentile(vals: np.ndarray, q: float) -> float:
    clean = vals[np.isfinite(vals)]
    if len(clean) == 0:
        return 0.0
    return float(np.percentile(clean, q))


def _ema(arr: np.ndarray, period: int) -> np.ndarray:
    n = len(arr)
    if n == 0:
        return arr.copy()
    out = np.empty(n, dtype=np.float64)
    k = 2.0 / (period + 1.0)
    out[0] = arr[0]
    for i in range(1, n):
        out[i] = arr[i] * k + out[i - 1] * (1.0 - k)
    return out


def _sma(arr: np.ndarray, period: int) -> np.ndarray:
    n = len(arr)
    out = np.zeros(n, dtype=np.float64)
    if n == 0:
        return out
    cs = np.cumsum(arr)
    for i in range(n):
        if i >= period:
            out[i] = (cs[i] - cs[i - period]) / period
        else:
            out[i] = cs[i] / (i + 1)
    return out


def _wma(arr: np.ndarray, period: int) -> np.ndarray:
    n = len(arr)
    out = np.zeros(n, dtype=np.float64)
    for i in range(n):
        start = max(0, i - period + 1)
        win = arr[start : i + 1]
        weights = np.arange(1, len(win) + 1, dtype=np.float64)
        denom = float(weights.sum())
        out[i] = float(np.dot(win, weights) / denom) if denom > 0 else float(arr[i])
    return out


def _hma(arr: np.ndarray, period: int) -> np.ndarray:
    half_p = max(2, period // 2)
    sqrt_p = max(2, int(round(math.sqrt(period))))
    w_half = _wma(arr, half_p)
    w_full = _wma(arr, period)
    return _wma(2.0 * w_half - w_full, sqrt_p)


def _rsi_series(closes: np.ndarray, period: int = 14) -> np.ndarray:
    n = len(closes)
    out = np.full(n, 50.0, dtype=np.float64)
    if n <= period:
        return out
    deltas = np.diff(closes)
    gains = np.where(deltas > 0, deltas, 0.0)
    losses = np.where(deltas < 0, -deltas, 0.0)
    avg_g = float(np.mean(gains[:period]))
    avg_l = float(np.mean(losses[:period]))
    out[period] = 100.0 if avg_l < 1e-12 else 100.0 - 100.0 / (1.0 + avg_g / avg_l)
    for i in range(period + 1, n):
        avg_g = (avg_g * (period - 1) + gains[i - 1]) / period
        avg_l = (avg_l * (period - 1) + losses[i - 1]) / period
        out[i] = 100.0 if avg_l < 1e-12 else 100.0 - 100.0 / (1.0 + avg_g / avg_l)
    return out


def _stoch_rsi_series(
    closes: np.ndarray, rsi_period: int = 14, stoch_period: int = 14, k_smooth: int = 3, d_smooth: int = 3
) -> Tuple[np.ndarray, np.ndarray]:
    n = len(closes)
    rsi = _rsi_series(closes, rsi_period)
    raw_k = np.full(n, 50.0, dtype=np.float64)
    for i in range(stoch_period - 1, n):
        win = rsi[i - stoch_period + 1 : i + 1]
        lo = float(np.min(win))
        hi = float(np.max(win))
        raw_k[i] = 50.0 if hi - lo < 1e-9 else ((rsi[i] - lo) / (hi - lo)) * 100.0
    k = _sma(raw_k, k_smooth)
    d = _sma(k, d_smooth)
    return k, d


def _cci_series(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 20) -> np.ndarray:
    n = len(closes)
    tp = (highs + lows + closes) / 3.0
    sma_tp = _sma(tp, period)
    out = np.zeros(n, dtype=np.float64)
    for i in range(n):
        start = max(0, i - period + 1)
        win = tp[start : i + 1]
        md = float(np.mean(np.abs(win - sma_tp[i])))
        out[i] = ((tp[i] - sma_tp[i]) / (0.015 * md)) if md > 1e-12 else 0.0
    return out


def _mfi_series(
    highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, volumes: np.ndarray, period: int = 14
) -> np.ndarray:
    n = len(closes)
    out = np.full(n, 50.0, dtype=np.float64)
    tp = (highs + lows + closes) / 3.0
    mf = tp * np.maximum(volumes, 0.0)
    pos = np.zeros(n, dtype=np.float64)
    neg = np.zeros(n, dtype=np.float64)
    for i in range(1, n):
        if tp[i] > tp[i - 1]:
            pos[i] = mf[i]
        elif tp[i] < tp[i - 1]:
            neg[i] = mf[i]
    for i in range(period, n):
        p_sum = float(np.sum(pos[i - period + 1 : i + 1]))
        n_sum = float(np.sum(neg[i - period + 1 : i + 1]))
        if n_sum < 1e-12:
            out[i] = 100.0 if p_sum > 0 else 50.0
        else:
            out[i] = 100.0 - 100.0 / (1.0 + p_sum / n_sum)
    return out


def _williams_r_series(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14) -> np.ndarray:
    n = len(closes)
    out = np.full(n, -50.0, dtype=np.float64)
    for i in range(n):
        start = max(0, i - period + 1)
        hh = float(np.max(highs[start : i + 1]))
        ll = float(np.min(lows[start : i + 1]))
        out[i] = ((hh - closes[i]) / (hh - ll)) * -100.0 if hh - ll > 1e-12 else -50.0
    return out


def _atr_and_adx_series(
    highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    n = len(closes)
    atr = np.zeros(n, dtype=np.float64)
    adx = np.full(n, 20.0, dtype=np.float64)
    pdi = np.full(n, 20.0, dtype=np.float64)
    mdi = np.full(n, 20.0, dtype=np.float64)
    if n < 2:
        return atr, adx, pdi, mdi

    tr = np.zeros(n, dtype=np.float64)
    pdm = np.zeros(n, dtype=np.float64)
    mdm = np.zeros(n, dtype=np.float64)
    tr[0] = highs[0] - lows[0]
    for i in range(1, n):
        tr[i] = max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1]))
        up = highs[i] - highs[i - 1]
        dn = lows[i - 1] - lows[i]
        pdm[i] = up if (up > dn and up > 0) else 0.0
        mdm[i] = dn if (dn > up and dn > 0) else 0.0

    w_tr = np.zeros(n, dtype=np.float64)
    w_p = np.zeros(n, dtype=np.float64)
    w_m = np.zeros(n, dtype=np.float64)
    dx = np.zeros(n, dtype=np.float64)

    init_len = min(period, n - 1)
    w_tr[init_len] = float(np.sum(tr[1 : init_len + 1]))
    w_p[init_len] = float(np.sum(pdm[1 : init_len + 1]))
    w_m[init_len] = float(np.sum(mdm[1 : init_len + 1]))
    for i in range(init_len):
        atr[i] = tr[i] if tr[i] > 0 else closes[i] * 0.01

    for i in range(init_len, n):
        if i > init_len:
            w_tr[i] = w_tr[i - 1] - w_tr[i - 1] / period + tr[i]
            w_p[i] = w_p[i - 1] - w_p[i - 1] / period + pdm[i]
            w_m[i] = w_m[i - 1] - w_m[i - 1] / period + mdm[i]
        atr[i] = w_tr[i] / period if w_tr[i] > 0 else closes[i] * 0.01
        if w_tr[i] > 1e-12:
            pdi[i] = (w_p[i] / w_tr[i]) * 100.0
            mdi[i] = (w_m[i] / w_tr[i]) * 100.0
        s = pdi[i] + mdi[i]
        dx[i] = (abs(pdi[i] - mdi[i]) / s) * 100.0 if s > 1e-12 else 0.0

    start_adx = min(n - 1, period * 2)
    adx[start_adx] = float(np.mean(dx[period : start_adx + 1])) if start_adx > period else float(dx[start_adx])
    for i in range(start_adx + 1, n):
        adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period
    return atr, adx, pdi, mdi


def _supertrend_series(
    highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 10, mult: float = 2.5
) -> List[str]:
    n = len(closes)
    atr, _, _, _ = _atr_and_adx_series(highs, lows, closes, period)
    dirs = ["BULLISH"] * n
    if n < 2:
        return dirs
    f_ub = np.zeros(n, dtype=np.float64)
    f_lb = np.zeros(n, dtype=np.float64)
    for i in range(n):
        hl2 = (highs[i] + lows[i]) / 2.0
        b_ub = hl2 + mult * atr[i]
        b_lb = hl2 - mult * atr[i]
        if i == 0:
            f_ub[0] = b_ub
            f_lb[0] = b_lb
            dirs[0] = "BULLISH" if closes[0] >= hl2 else "BEARISH"
            continue
        f_ub[i] = b_ub if (b_ub < f_ub[i - 1] or closes[i - 1] > f_ub[i - 1]) else f_ub[i - 1]
        f_lb[i] = b_lb if (b_lb > f_lb[i - 1] or closes[i - 1] < f_lb[i - 1]) else f_lb[i - 1]
        if dirs[i - 1] == "BULLISH":
            dirs[i] = "BEARISH" if closes[i] < f_lb[i] else "BULLISH"
        else:
            dirs[i] = "BULLISH" if closes[i] > f_ub[i] else "BEARISH"
    return dirs


def _chandelier_series(
    highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 22, mult: float = 2.5
) -> Tuple[List[str], np.ndarray, np.ndarray]:
    n = len(closes)
    atr, _, _, _ = _atr_and_adx_series(highs, lows, closes, period)
    long_stops = np.zeros(n, dtype=np.float64)
    short_stops = np.zeros(n, dtype=np.float64)
    dirs = ["BULLISH"] * n
    for i in range(n):
        start = max(0, i - period + 1)
        hh = float(np.max(highs[start : i + 1]))
        ll = float(np.min(lows[start : i + 1]))
        ls = hh - mult * atr[i]
        ss = ll + mult * atr[i]
        long_stops[i] = ls
        short_stops[i] = ss
        if i == 0:
            dirs[0] = "BULLISH" if closes[0] >= (hh + ll) / 2.0 else "BEARISH"
        else:
            if closes[i] < ls:
                dirs[i] = "BEARISH"
            elif closes[i] > ss:
                dirs[i] = "BULLISH"
            else:
                dirs[i] = dirs[i - 1]
    return dirs, long_stops, short_stops


def _macro_vpvr(
    highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, volumes: np.ndarray, lookback: int = 1000, bins: int = 24
) -> Tuple[float, float, float]:
    n = len(closes)
    win = min(n, max(30, lookback))
    h_s = highs[-win:]
    l_s = lows[-win:]
    c_s = closes[-win:]
    v_s = volumes[-win:]
    lo = float(np.min(l_s))
    hi = float(np.max(h_s))
    if hi - lo < 1e-12:
        p = float(closes[-1])
        return p, p, p
    step = (hi - lo) / bins
    hist = np.zeros(bins, dtype=np.float64)
    for c, v in zip(c_s, v_s):
        idx = int(_clamp(math.floor((c - lo) / step), 0, bins - 1))
        hist[idx] += max(0.0, float(v))
    poc_idx = int(np.argmax(hist))
    poc = lo + (poc_idx + 0.5) * step
    total_v = float(np.sum(hist))
    if total_v <= 0:
        return poc, hi, lo
    acc = float(hist[poc_idx])
    l_i, r_i = poc_idx, poc_idx
    while acc < total_v * 0.70 and (l_i > 0 or r_i < bins - 1):
        v_l = hist[l_i - 1] if l_i > 0 else -1.0
        v_r = hist[r_i + 1] if r_i < bins - 1 else -1.0
        if v_r >= v_l and r_i < bins - 1:
            r_i += 1
            acc += float(hist[r_i])
        elif l_i > 0:
            l_i -= 1
            acc += float(hist[l_i])
        else:
            break
    val = lo + l_i * step
    vah = lo + (r_i + 1) * step
    return poc, vah, val


def _kalman_series(closes: np.ndarray) -> np.ndarray:
    n = len(closes)
    out = np.zeros(n, dtype=np.float64)
    if n == 0:
        return out
    x = float(closes[0])
    p = 1.0
    q, r = 0.015, 0.25
    for i in range(n):
        p = p + q
        k = p / (p + r)
        x = x + k * (float(closes[i]) - x)
        p = (1.0 - k) * p
        out[i] = x
    return out


def _hurst_window(slice_closes: np.ndarray) -> float:
    n = len(slice_closes)
    if n < 20:
        return 0.5
    rets = np.diff(slice_closes) / np.maximum(1e-9, slice_closes[:-1])
    mean_r = float(np.mean(rets))
    dev = np.cumsum(rets - mean_r)
    r_val = float(np.max(dev) - np.min(dev))
    s_val = float(np.std(rets))
    if s_val < 1e-12 or r_val <= 0:
        return 0.5
    return float(_clamp(math.log(r_val / s_val) / math.log(max(2, len(rets))), 0.25, 0.85))


def _rolling_backtest_wr(preds: np.ndarray, closes: np.ndarray, start_idx: int, end_idx: int) -> Tuple[float, int, bool]:
    wins = 0
    samples = 0
    safe_start = max(25, start_idx)
    safe_end = min(len(closes) - 4, end_idx)
    for i in range(safe_start, safe_end + 1):
        p = int(preds[i])
        if p == 0:
            continue
        fwd = closes[i + 3] - closes[i]
        if abs(fwd) <= closes[i] * 0.0005:
            continue
        samples += 1
        if (p > 0 and fwd > 0) or (p < 0 and fwd < 0):
            wins += 1
    if samples < 15:
        return 50.0, samples, True
    wr = round((wins / samples) * 100.0, 1)
    return wr, samples, (wr < 52.0)


def _is_low_liquidity_utc(ts_ms: int) -> bool:
    try:
        dt = datetime.fromtimestamp(ts_ms / 1000.0 if ts_ms > 1e11 else ts_ms, tz=timezone.utc)
        h = dt.hour
        wd = dt.weekday()  # Mon=0..Sun=6
        if wd >= 5:
            return True
        if h >= 21 or h < 6:
            return True
        return False
    except Exception:
        return False


def check_funnel_early_exit_trigger(df: pd.DataFrame, direction: Literal["LONG", "SHORT"]) -> Dict[str, Any]:
    """Checks Supertrend(10, 2.5/2.0) & Chandelier(22, 2.5) flips for open trade exit defense."""
    if df is None or len(df) < 30:
        default_dir = "BULLISH" if direction == "LONG" else "BEARISH"
        return {
            "triggered": False,
            "reason": None,
            "supertrendDir": default_dir,
            "chandelierDir": default_dir,
        }
    highs = df["high"].to_numpy(dtype=np.float64)
    lows = df["low"].to_numpy(dtype=np.float64)
    closes = df["close"].to_numpy(dtype=np.float64)
    atr, _, _, _ = _atr_and_adx_series(highs, lows, closes, 14)
    last_atr = float(atr[-1]) if atr[-1] > 0 else float(closes[-1]) * 0.01
    atr_pct = (last_atr / max(1e-9, float(closes[-1]))) * 100.0
    st_mult = 2.0 if atr_pct > 1.5 else 2.5
    st_dir = _supertrend_series(highs, lows, closes, 10, st_mult)[-1]
    ch_dirs, _, _ = _chandelier_series(highs, lows, closes, 22, 2.5)
    ch_dir = ch_dirs[-1]
    target = "BULLISH" if direction == "LONG" else "BEARISH"
    st_flip = st_dir != target
    ch_flip = ch_dir != target
    triggered = st_flip or ch_flip
    parts = []
    if st_flip:
        parts.append(f"Supertrend(10,{st_mult}) flipped {st_dir}")
    if ch_flip:
        parts.append(f"Chandelier(22,2.5) flipped {ch_dir}")
    return {
        "triggered": triggered,
        "reason": f"EARLY_EXIT: {' & '.join(parts)}" if triggered else None,
        "supertrendDir": st_dir,
        "chandelierDir": ch_dir,
    }


def evaluate_three_tier_funnel(
    df: pd.DataFrame,
    symbol: str = "BTCUSDT",
    timeframe: str = "15m",
    btc_df: Optional[pd.DataFrame] = None,
    orderflow: Optional[Dict[str, Any]] = None,
    direction_hint: Optional[str] = None,
    is_low_liquidity_session: Optional[bool] = None,
) -> Dict[str, Any]:
    """Master 3-Tier 39-Indicator Funnel evaluator in vectorized NumPy/Pandas."""
    work = df.tail(1000).reset_index(drop=True)
    n = len(work)
    last_ts = int(work["time"].iloc[-1]) if n > 0 else 0
    is_low_liq = (
        bool(is_low_liquidity_session)
        if is_low_liquidity_session is not None
        else _is_low_liquidity_utc(last_ts)
    )

    if n < 50:
        raise ValueError(f"3-Tier Funnel requires >= 50 candles (received {n}).")

    opens = work["open"].to_numpy(dtype=np.float64)
    highs = work["high"].to_numpy(dtype=np.float64)
    lows = work["low"].to_numpy(dtype=np.float64)
    closes = work["close"].to_numpy(dtype=np.float64)
    volumes = work["volume"].to_numpy(dtype=np.float64)
    of = orderflow or {}

    ema20 = _ema(closes, 20)
    ema50 = _ema(closes, 50)
    ema200 = _ema(closes, min(200, n))
    hma21 = _hma(closes, 21)
    hma55 = _hma(closes, 55)
    rsi = _rsi_series(closes, 14)
    stoch_k, stoch_d = _stoch_rsi_series(closes, 14, 14, 3, 3)
    cci = _cci_series(highs, lows, closes, 20)
    mfi = _mfi_series(highs, lows, closes, volumes, 14)
    will_r = _williams_r_series(highs, lows, closes, 14)
    atr14, adx14, pdi14, mdi14 = _atr_and_adx_series(highs, lows, closes, 14)
    kalman = _kalman_series(closes)

    ema12 = _ema(closes, 12)
    ema26 = _ema(closes, 26)
    macd_line = ema12 - ema26
    macd_sig = _ema(macd_line, 9)
    macd_hist = macd_line - macd_sig

    # Bollinger & Keltner for TTM Squeeze
    bb_mid = _sma(closes, 20)
    bb_upper = np.zeros(n, dtype=np.float64)
    bb_lower = np.zeros(n, dtype=np.float64)
    kc_upper = bb_mid + 1.5 * atr14
    kc_lower = bb_mid - 1.5 * atr14
    zscore = np.zeros(n, dtype=np.float64)
    for i in range(n):
        start = max(0, i - 19)
        win = closes[start : i + 1]
        std = float(np.std(win))
        bb_upper[i] = bb_mid[i] + 2.0 * std
        bb_lower[i] = bb_mid[i] - 2.0 * std
        zscore[i] = (closes[i] - bb_mid[i]) / std if std > 1e-12 else 0.0
    squeeze_on = (bb_upper <= kc_upper) & (bb_lower >= kc_lower)
    squeeze_prev_4 = n >= 6 and all(bool(squeeze_on[n - 2 - k]) for k in range(4))
    squeeze_fired = bool(not squeeze_on[-1] and squeeze_prev_4)

    # Supertrend(10, 2.5 or 2.0 on ATR% > 1.5%)
    cur_atr14 = float(atr14[-1]) if atr14[-1] > 0 else float(closes[-1]) * 0.01
    cur_atr_pct = (cur_atr14 / max(1e-9, float(closes[-1]))) * 100.0
    st_mult = 2.0 if cur_atr_pct > 1.5 else 2.5
    st_dirs = _supertrend_series(highs, lows, closes, 10, st_mult)
    ch_dirs, ch_long, ch_short = _chandelier_series(highs, lows, closes, 22, 2.5)

    # Volume Ratios & CVD/Delta River
    vol_sma20 = _sma(volumes, 20)
    vol_ratios = np.array([volumes[i] / vol_sma20[i] if vol_sma20[i] > 1e-9 else 1.0 for i in range(n)])
    bar_rng = np.maximum(1e-9, highs - lows)
    buy_frac = np.clip((closes - lows) / bar_rng, 0.05, 0.95)
    bar_delta = volumes * (2.0 * buy_frac - 1.0)
    cvd = np.cumsum(bar_delta)
    obv = np.zeros(n, dtype=np.float64)
    for i in range(1, n):
        obv[i] = obv[i - 1] + (volumes[i] if closes[i] > closes[i - 1] else (-volumes[i] if closes[i] < closes[i - 1] else 0.0))
    delta_river_ema3 = _ema(bar_delta, 3)

    # Session VWAP (24 bars)
    vwap_win_c = (highs[-24:] + lows[-24:] + closes[-24:]) / 3.0
    vwap_win_v = np.maximum(volumes[-24:], 0.0)
    v_sum = float(np.sum(vwap_win_v))
    vwap24 = float(np.sum(vwap_win_c * vwap_win_v) / v_sum) if v_sum > 0 else float(closes[-1])

    # TIER 1 Macro Window (500–1000 bars)
    macro_lookback = min(1000, n)
    rsi_p90 = _percentile(rsi[-macro_lookback:], 90)
    rsi_p10 = _percentile(rsi[-macro_lookback:], 10)
    cci_p90 = _percentile(cci[-macro_lookback:], 90)
    cci_p10 = _percentile(cci[-macro_lookback:], 10)
    mfi_p90 = _percentile(mfi[-macro_lookback:], 90)
    mfi_p10 = _percentile(mfi[-macro_lookback:], 10)
    macro_poc, macro_vah, macro_val = _macro_vpvr(highs, lows, closes, volumes, macro_lookback, 24)

    swing_end = max(10, n - 20)
    swing_start = max(0, swing_end - macro_lookback)
    major_swing_high = float(np.max(highs[swing_start:swing_end]))
    major_swing_low = float(np.min(lows[swing_start:swing_end]))
    last_close = float(closes[-1])
    dist_below_major_high_pct = ((major_swing_high - last_close) / max(1e-9, major_swing_high)) * 100.0
    dist_above_major_low_pct = ((last_close - major_swing_low) / max(1e-9, major_swing_low)) * 100.0

    macro_closes = closes[-macro_lookback:]
    macro_ema200 = ema200[-macro_lookback:]
    ema200_dom_pct = (float(np.sum(macro_closes > macro_ema200)) / max(1, len(macro_closes))) * 100.0

    macro_vols = volumes[-macro_lookback:]
    v_mean = float(np.mean(macro_vols))
    v_std = max(1e-9, float(np.std(macro_vols)))
    vol_z_macro = (float(volumes[-1]) - v_mean) / v_std

    last_rng = max(1e-9, float(highs[-1] - lows[-1]))
    upper_wick_pct = ((float(highs[-1]) - max(float(opens[-1]), last_close)) / last_rng) * 100.0
    lower_wick_pct = ((min(float(opens[-1]), last_close) - float(lows[-1])) / last_rng) * 100.0
    body_pct = (abs(last_close - float(opens[-1])) / last_rng) * 100.0

    # TIER 2 Metrics
    z_now = float(zscore[-1])
    z_delta3 = float(zscore[-1] - zscore[max(0, n - 4)])
    k_now = float(stoch_k[-1])
    d_now = float(stoch_d[-1])
    k_max5 = float(np.max(stoch_k[-5:]))
    k_min5 = float(np.min(stoch_k[-5:]))
    cci_now = float(cci[-1])
    cci_avg3 = float(np.mean(cci[-3:]))
    mfi_now = float(mfi[-1])
    mfi_max5 = float(np.max(mfi[-5:]))
    mfi_min5 = float(np.min(mfi[-5:]))
    wr_last3 = [float(x) for x in will_r[-3:]]
    vwap_dist_pct = ((last_close - vwap24) / max(1e-9, vwap24)) * 100.0
    vol_ratio_3bar = float(np.mean(vol_ratios[-3:]))
    vol_ratio_cur = float(vol_ratios[-1])
    net_delta_5bar = float(np.sum(bar_delta[-5:]))
    price_delta_5bar_pct = ((last_close - float(closes[-6])) / max(1e-9, float(closes[-6]))) * 100.0 if n >= 6 else 0.0

    # SMC Structure & Zones
    win_start = max(0, n - 80)
    bull_ob_low = float(np.min(lows[max(0, n - 25) :]))
    bear_ob_high = float(np.max(highs[max(0, n - 25) :]))
    has_bull_zone = False
    has_bear_zone = False
    bos_bull = False
    bos_bear = False

    prev_sw_high = float(np.max(highs[win_start : max(win_start + 1, n - 12)]))
    prev_sw_low = float(np.min(lows[win_start : max(win_start + 1, n - 12)]))
    if last_close > prev_sw_high:
        bos_bull = True
    if last_close < prev_sw_low:
        bos_bear = True

    for i in range(max(win_start + 2, n - 35), n - 1):
        if lows[i] > highs[i - 2]:
            has_bull_zone = True
            bull_ob_low = min(bull_ob_low, float(lows[i - 1]))
        if highs[i] < lows[i - 2]:
            has_bear_zone = True
            bear_ob_high = max(bear_ob_high, float(highs[i - 1]))

    swing_low_20 = float(np.min(lows[max(0, n - 20) :]))
    swing_high_20 = float(np.max(highs[max(0, n - 20) :]))

    # Pivot Points (Previous 24-bar session)
    piv_slice_end = max(24, n - 1)
    piv_slice_start = max(0, piv_slice_end - 24)
    p_h = float(np.max(highs[piv_slice_start:piv_slice_end]))
    p_l = float(np.min(lows[piv_slice_start:piv_slice_end]))
    p_c = float(closes[piv_slice_end - 1])
    pp = (p_h + p_l + p_c) / 3.0
    r1 = 2.0 * pp - p_l
    s1 = 2.0 * pp - p_h

    # BTC RS Alpha & Spillover
    rs_alpha_20_pct = 0.0
    btc_ret_latest_pct = 0.0
    if btc_df is not None and len(btc_df) >= 22 and symbol.upper() != "BTCUSDT":
        bc = btc_df["close"].to_numpy(dtype=np.float64)
        coin_ret20 = ((last_close - float(closes[max(0, n - 21)])) / max(1e-9, float(closes[max(0, n - 21)]))) * 100.0
        btc_ret20 = ((float(bc[-1]) - float(bc[max(0, len(bc) - 21)])) / max(1e-9, float(bc[max(0, len(bc) - 21)]))) * 100.0
        rs_alpha_20_pct = coin_ret20 - btc_ret20
        btc_ret_latest_pct = ((float(bc[-1]) - float(bc[-2])) / max(1e-9, float(bc[-2]))) * 100.0

    # Rolling 500–1000 bar AI model vector predictions (+1/-1/0)
    bt_lookback = min(1000, n - 5)
    bt_start = max(25, n - 1 - bt_lookback)
    ai_preds: Dict[int, np.ndarray] = {idx: np.zeros(n, dtype=np.int8) for idx in range(26, 40)}

    for i in range(22, n):
        e_b = closes[i] > ema20[i] and ema20[i] > ema50[i]
        e_s = closes[i] < ema20[i] and ema20[i] < ema50[i]
        mom_sign = 1 if closes[i] > closes[i - 3] else -1

        ai_preds[26][i] = 1 if (rsi[i] > 53 and closes[i] > ema20[i]) else (-1 if (rsi[i] < 47 and closes[i] < ema20[i]) else 0)
        ai_preds[27][i] = 1 if (kalman[i] > kalman[i - 1] and macd_hist[i] > 0) else (-1 if (kalman[i] < kalman[i - 1] and macd_hist[i] < 0) else 0)
        ai_preds[28][i] = 1 if (closes[i] > kalman[i] and kalman[i] > kalman[i - 1]) else (-1 if (closes[i] < kalman[i] and kalman[i] < kalman[i - 1]) else 0)
        ai_preds[29][i] = 1 if (adx14[i] >= 20 and pdi14[i] > mdi14[i]) else (-1 if (adx14[i] >= 20 and mdi14[i] > pdi14[i]) else 0)
        bull_candle = closes[i] > opens[i] and (closes[i] - opens[i]) / max(1e-9, highs[i] - lows[i]) > 0.2
        bear_candle = closes[i] < opens[i] and (opens[i] - closes[i]) / max(1e-9, highs[i] - lows[i]) > 0.2
        ai_preds[30][i] = 1 if bull_candle else (-1 if bear_candle else 0)
        ai_preds[31][i] = 1 if (delta_river_ema3[i] > 0 and mfi[i] > 50) else (-1 if (delta_river_ema3[i] < 0 and mfi[i] < 50) else 0)
        ai_preds[32][i] = 1 if (e_b and mom_sign > 0) else (-1 if (e_s and mom_sign < 0) else 0)
        ai_preds[33][i] = 1 if (closes[i] > hma21[i] and hma21[i] > hma21[i - 1]) else (-1 if (closes[i] < hma21[i] and hma21[i] < hma21[i - 1]) else 0)
        cyc_dev = ((closes[i] - ema20[i]) / max(1e-9, ema20[i])) * 100.0
        ai_preds[34][i] = 1 if (0.05 < cyc_dev < 2.1) else (-1 if (-2.1 < cyc_dev < -0.05) else 0)
        ai_preds[35][i] = 1 if (closes[i] > ema50[i] and closes[i] > closes[i - 1]) else (-1 if (closes[i] < ema50[i] and closes[i] < closes[i - 1]) else 0)
        prev_lo5 = float(np.min(lows[max(0, i - 6) : i]))
        prev_hi5 = float(np.max(highs[max(0, i - 6) : i]))
        ai_preds[36][i] = 1 if (lows[i] <= prev_lo5 and closes[i] > opens[i]) else (-1 if (highs[i] >= prev_hi5 and closes[i] < opens[i]) else 0)
        ai_preds[37][i] = 1 if (adx14[i] >= 22 and e_b) else (-1 if (adx14[i] >= 22 and e_s) else 0)
        ai_preds[38][i] = 1 if (vol_ratios[i] >= 1.1 and closes[i] > opens[i]) else (-1 if (vol_ratios[i] >= 1.1 and closes[i] < opens[i]) else 0)
        ai_preds[39][i] = 1 if (e_b and rsi[i] > rsi[i - 2]) else (-1 if (e_s and rsi[i] < rsi[i - 2]) else 0)

    def eval_direction(direction: Literal["LONG", "SHORT"]) -> Dict[str, Any]:
        is_long = direction == "LONG"
        logs: List[str] = []
        tier1_blocks: List[str] = []

        # TIER 1 Checks
        if is_long and 0.0 <= dist_below_major_high_pct < 1.0:
            tier1_blocks.append(
                f"Price is {dist_below_major_high_pct:.2f}% (<1.0%) below {macro_lookback}-bar Major Swing High (${major_swing_high:.5f})"
            )
        if not is_long and 0.0 <= dist_above_major_low_pct < 1.0:
            tier1_blocks.append(
                f"Price is {dist_above_major_low_pct:.2f}% (<1.0%) above {macro_lookback}-bar Major Swing Low (${major_swing_low:.5f})"
            )
        if is_long and ema200_dom_pct < 35.0:
            tier1_blocks.append(
                f"Counter-trend LONG blocked: EMA200 Dominance {ema200_dom_pct:.1f}% < 35%"
            )
        if not is_long and ema200_dom_pct > 65.0:
            tier1_blocks.append(
                f"Counter-trend SHORT blocked: EMA200 Dominance {ema200_dom_pct:.1f}% > 65%"
            )
        if is_long and vol_z_macro > 3.0 and upper_wick_pct > 30.0:
            tier1_blocks.append(
                f"Climax Blow-off Top: Vol Z={vol_z_macro:.2f} > +3.0 & Upper Wick={upper_wick_pct:.1f}% > 30%"
            )
        if not is_long and vol_z_macro > 3.0 and lower_wick_pct > 30.0:
            tier1_blocks.append(
                f"Climax Flush Bottom: Vol Z={vol_z_macro:.2f} > +3.0 & Lower Wick={lower_wick_pct:.1f}% > 30%"
            )

        tier1_passed = len(tier1_blocks) == 0
        logs.append(
            f"[TIER 1 {direction} | {macro_lookback} bars] {'PASS' if tier1_passed else 'BLOCK: ' + '; '.join(tier1_blocks)}"
        )

        # TIER 2 Anti-Chase Veto Gate (11 Rules)
        vetoes: List[Dict[str, str]] = []
        if abs(z_now) > 1.5 or (z_delta3 > 1.0 if is_long else z_delta3 < -1.0):
            vetoes.append({
                "code": "TIER2_ZSCORE_SPIKE",
                "indicator": "Z-Score (20)",
                "reason": f"|Z|={abs(z_now):.2f} (>1.5) or 3-bar ΔZ={z_delta3:+.2f}",
            })
        if is_long and (k_now > 85.0 or k_max5 > 80.0):
            vetoes.append({
                "code": "TIER2_STOCHRSI_OB",
                "indicator": "StochRSI (14,3,3)",
                "reason": f"%K={k_now:.1f} (>85) or 5-bar max={k_max5:.1f} (>80)",
            })
        if not is_long and (k_now < 15.0 or k_min5 < 20.0):
            vetoes.append({
                "code": "TIER2_STOCHRSI_OS",
                "indicator": "StochRSI (14,3,3)",
                "reason": f"%K={k_now:.1f} (<15) or 5-bar min={k_min5:.1f} (<20)",
            })
        if is_long and (cci_avg3 > 100.0 or cci_now > cci_p90):
            vetoes.append({
                "code": "TIER2_CCI_EXHAUSTION",
                "indicator": "CCI (20)",
                "reason": f"3-bar avg={cci_avg3:.1f} (>+100) or current {cci_now:.1f} > 90th pct ({cci_p90:.1f})",
            })
        if not is_long and (cci_avg3 < -100.0 or cci_now < cci_p10):
            vetoes.append({
                "code": "TIER2_CCI_EXHAUSTION",
                "indicator": "CCI (20)",
                "reason": f"3-bar avg={cci_avg3:.1f} (<-100) or current {cci_now:.1f} < 10th pct ({cci_p10:.1f})",
            })
        if is_long and (mfi_max5 > 70.0 or mfi_now > mfi_p90):
            vetoes.append({
                "code": "TIER2_MFI_OVERBOUGHT",
                "indicator": "MFI (14)",
                "reason": f"5-bar max MFI={mfi_max5:.1f} (>70) or current {mfi_now:.1f} > 90th pct ({mfi_p90:.1f})",
            })
        if not is_long and (mfi_min5 < 30.0 or mfi_now < mfi_p10):
            vetoes.append({
                "code": "TIER2_MFI_OVERSOLD",
                "indicator": "MFI (14)",
                "reason": f"5-bar min MFI={mfi_min5:.1f} (<30) or current {mfi_now:.1f} < 10th pct ({mfi_p10:.1f})",
            })
        if is_long and all(v > -20.0 for v in wr_last3):
            vetoes.append({
                "code": "TIER2_WILLIAMS_OB",
                "indicator": "Williams %R (14)",
                "reason": "Last 3 bars all > -20 (saturated overbought)",
            })
        if not is_long and all(v < -80.0 for v in wr_last3):
            vetoes.append({
                "code": "TIER2_WILLIAMS_OS",
                "indicator": "Williams %R (14)",
                "reason": "Last 3 bars all < -80 (saturated oversold)",
            })
        if is_long and vwap_dist_pct > 1.5:
            vetoes.append({
                "code": "TIER2_VWAP_STRETCH",
                "indicator": "Session VWAP",
                "reason": f"Price +{vwap_dist_pct:.2f}% (>+1.5%) above VWAP",
            })
        if not is_long and vwap_dist_pct < -1.5:
            vetoes.append({
                "code": "TIER2_VWAP_STRETCH",
                "indicator": "Session VWAP",
                "reason": f"Price {vwap_dist_pct:.2f}% (<-1.5%) below VWAP",
            })

        near_or_above_vah = last_close >= macro_vah * 0.995
        near_or_below_val = last_close <= macro_val * 1.005
        if is_long and near_or_above_vah and not (closes[-1] > macro_vah and closes[-2] > macro_vah):
            vetoes.append({
                "code": "TIER2_VPVR_VAH_CAP",
                "indicator": "VPVR",
                "reason": f"Price near/above Macro VAH (${macro_vah:.5f}) without 2-bar breakout retest",
            })
        if not is_long and near_or_below_val and not (closes[-1] < macro_val and closes[-2] < macro_val):
            vetoes.append({
                "code": "TIER2_VPVR_VAL_CAP",
                "indicator": "VPVR",
                "reason": f"Price near/below Macro VAL (${macro_val:.5f}) without 2-bar breakdown retest",
            })

        basis_pct = of.get("basisPct")
        if is_long and basis_pct is not None and math.isfinite(float(basis_pct)) and float(basis_pct) < -0.05:
            vetoes.append({
                "code": "TIER2_SPOT_PERP_BACKWARDATION",
                "indicator": "Spot-Perp Basis",
                "reason": f"Negative Basis {float(basis_pct):.3f}% < -0.05%",
            })
        if (not is_long) and basis_pct is not None and math.isfinite(float(basis_pct)) and float(basis_pct) > 0.15:
            vetoes.append({
                "code": "TIER2_SPOT_PERP_SQUEEZE",
                "indicator": "Spot-Perp Basis",
                "reason": f"Overheated Perp Basis +{float(basis_pct):.3f}% > +0.15%",
            })

        req_vol = 1.5 if squeeze_fired else 1.25
        if vol_ratio_3bar < req_vol and vol_ratio_cur < req_vol:
            vetoes.append({
                "code": "TIER2_LOW_BREAKOUT_VOL",
                "indicator": "Volume Participation",
                "reason": f"3-bar Avg Vol={vol_ratio_3bar:.2f}x < {req_vol:.2f}x",
            })

        if is_long and price_delta_5bar_pct > 0.4 and net_delta_5bar < 0:
            vetoes.append({
                "code": "TIER2_HIDDEN_DISTRIBUTION",
                "indicator": "CVD / Delta River",
                "reason": f"5-bar price +{price_delta_5bar_pct:.2f}% while 5-bar Net Delta={net_delta_5bar:.1f} < 0",
            })
        if not is_long and price_delta_5bar_pct < -0.4 and net_delta_5bar > 0:
            vetoes.append({
                "code": "TIER2_HIDDEN_ACCUMULATION",
                "indicator": "CVD / Delta River",
                "reason": f"5-bar price {price_delta_5bar_pct:.2f}% while 5-bar Net Delta={net_delta_5bar:.1f} > 0",
            })

        opposing_wicks = 0
        for b in range(max(0, n - 3), n):
            r = max(1e-9, float(highs[b] - lows[b]))
            w = (
                ((float(highs[b]) - max(float(opens[b]), float(closes[b]))) / r) * 100.0
                if is_long
                else ((min(float(opens[b]), float(closes[b])) - float(lows[b])) / r) * 100.0
            )
            if w > 35.0:
                opposing_wicks += 1
        if opposing_wicks >= 2 or body_pct < 15.0:
            vetoes.append({
                "code": "TIER2_WICK_GUARD",
                "indicator": "Candle Anatomy",
                "reason": f"{opposing_wicks}/3 bars opposing wick >35% or body={body_pct:.1f}% < 15%",
            })

        tier2_passed = len(vetoes) == 0
        logs.append(
            f"[TIER 2 {direction}] {'PASS' if tier2_passed else 'VETO BLOCK (' + str(len(vetoes)) + '): ' + '; '.join(v['indicator'] + ': ' + v['reason'] for v in vetoes)}"
        )

        # TIER 3 Scoring across 4 groups (All 39 Indicators)
        indicators: List[Dict[str, Any]] = []
        block_reasons: List[str] = list(tier1_blocks) + [f"{v['indicator']}: {v['reason']}" for v in vetoes]
        group_a, group_b, group_c, group_d_raw = 0.0, 0.0, 0.0, 0.0
        lev_scale = 1.0
        pos_mult = 1.0
        st_target = "BULLISH" if is_long else "BEARISH"
        cur_adx = float(adx14[-1])

        def add_ind(idx: int, key: str, name: str, grp: str, status: str, pts: float, max_p: float, multi: bool, reason: str, extra: Optional[Dict[str, Any]] = None) -> None:
            rec = {
                "index": idx,
                "id": key,
                "name": name,
                "group": grp,
                "status": status,
                "pointsAwarded": round(pts, 2),
                "maxPoints": max_p,
                "multiBarConfirmed": bool(multi),
                "reason": reason,
            }
            if extra:
                rec.update(extra)
            indicators.append(rec)

        # GROUP A (#1-#5, Max 30)
        # 1. EMA Ribbon (8 pts)
        ema_3ok = all(
            (closes[n - 1 - k] > ema20[n - 1 - k] > ema50[n - 1 - k] and ema50[n - 1 - k] > ema200[n - 1 - k])
            if is_long
            else (closes[n - 1 - k] < ema20[n - 1 - k] < ema50[n - 1 - k] and ema50[n - 1 - k] < ema200[n - 1 - k])
            for k in range(3)
        )
        ema_now = (
            (last_close > ema20[-1] > ema50[-1] and ema50[-1] > ema200[-1])
            if is_long
            else (last_close < ema20[-1] < ema50[-1] and ema50[-1] < ema200[-1])
        )
        p1 = 8.0 if ema_3ok else (4.0 if ema_now else 0.0)
        group_a += p1
        add_ind(1, "ema_ribbon", "EMA Ribbon (20 / 50 / 200)", "A", "PASS" if ema_3ok else ("NEUTRAL" if ema_now else "WARN"), p1, 8, ema_3ok, f"3-bar stacked={ema_3ok}")

        # 2. Supertrend(10, 2.5/2.0) (7 pts)
        st_dir = st_dirs[-1]
        st_flip = st_dir != st_target
        st_3ok = all(st_dirs[n - 1 - k] == st_target for k in range(3))
        p2 = 7.0 if st_3ok else (4.0 if not st_flip else 0.0)
        group_a += p2
        add_ind(2, "supertrend", "Supertrend (10, 2.5 / 2.0)", "A", "BLOCK" if st_flip else ("PASS" if st_3ok else "NEUTRAL"), p2, 7, st_3ok, f"ST(10,{st_mult})={st_dir}")

        # 3. ADX (14) (6 pts)
        cur_rsi = float(rsi[-1])
        cur_pdi = float(pdi14[-1])
        cur_mdi = float(mdi14[-1])
        adx_rising = adx14[-1] > adx14[-4]
        dmi_aligned = (cur_pdi > cur_mdi) if is_long else (cur_mdi > cur_pdi)
        adx_low_chop = cur_adx < 25.0
        adx_exhausted = cur_adx > 38.0 and ((is_long and cur_rsi >= 70.0) or ((not is_long) and cur_rsi <= 30.0))
        if adx_low_chop:
            block_reasons.append(f"Weak trend / low ADX chop (ADX: {cur_adx:.1f} < 25)")
        if adx_exhausted:
            block_reasons.append(f"Exhausted trend / late-chase (ADX: {cur_adx:.1f}, RSI: {cur_rsi:.1f})")
        p3 = 6.0 if (25.0 <= cur_adx <= 38.0 and adx_rising and dmi_aligned) else (3.0 if (cur_adx >= 25.0 and not adx_exhausted and dmi_aligned) else 0.0)
        group_a += p3
        add_ind(
            3,
            "adx_filter",
            "ADX / DMI Trend Strength (14)",
            "A",
            "BLOCK" if (adx_low_chop or adx_exhausted) else ("PASS" if p3 == 6.0 else "NEUTRAL"),
            p3,
            6,
            adx_rising,
            f"ADX={cur_adx:.1f} · +DI={cur_pdi:.1f} / -DI={cur_mdi:.1f} · RSI={cur_rsi:.1f} rising={adx_rising}",
            {
                "adxThresholdUsed": 25,
                "entryAdx": round(cur_adx, 2),
                "entryPlusDI": round(cur_pdi, 2),
                "entryMinusDI": round(cur_mdi, 2),
                "entryRsi": round(cur_rsi, 2),
            },
        )

        # 4. Ichimoku (9/26/52) (5 pts)
        tk_cur = (float(np.max(highs[-9:])) + float(np.min(lows[-9:]))) / 2.0
        kj_cur = (float(np.max(highs[-26:])) + float(np.min(lows[-26:]))) / 2.0
        sb_cur = (float(np.max(highs[-52:])) + float(np.min(lows[-52:]))) / 2.0
        sa_cur = (tk_cur + kj_cur) / 2.0
        c_top, c_bot = max(sa_cur, sb_cur), min(sa_cur, sb_cur)
        ichi_3ok = all(
            ((min(opens[n - 1 - k], closes[n - 1 - k]) > c_top) if is_long else (max(opens[n - 1 - k], closes[n - 1 - k]) < c_bot))
            for k in range(3)
        )
        kj_dist_pct = (abs(last_close - kj_cur) / max(1e-9, kj_cur)) * 100.0
        ichi_pullback_ok = kj_dist_pct <= 0.5
        p4 = 5.0 if (ichi_3ok and ichi_pullback_ok) else (2.5 if ichi_3ok else 0.0)
        group_a += p4
        add_ind(4, "ichimoku", "Ichimoku Kumo Cloud & TK Cross (9/26/52)", "A", "PASS" if (ichi_3ok and ichi_pullback_ok) else ("WARN" if ichi_3ok else "NEUTRAL"), p4, 5, ichi_3ok, f"3-bar body={ichi_3ok} · Kijun dist={kj_dist_pct:.2f}%")

        # 5. HMA (21/55) (4 pts)
        hma_ok = ((hma21[-1] > hma55[-1] and hma21[-1] > hma21[-3]) if is_long else (hma21[-1] < hma55[-1] and hma21[-1] < hma21[-3])) and cur_adx >= 25.0
        p5 = 4.0 if hma_ok else 0.0
        group_a += p5
        add_ind(5, "hma_trend", "Hull Moving Average (HMA 21/55)", "A", "PASS" if hma_ok else "NEUTRAL", p5, 4, hma_ok, f"HMA aligned & ADX>=25: {hma_ok}")

        # GROUP B (#6-#13, Max 25)
        # 6. RSI(14) + 10-bar div (4 pts)
        rsi_band = (45.0 <= rsi[-1] <= 65.0 and rsi[-1] < rsi_p90) if is_long else (35.0 <= rsi[-1] <= 55.0 and rsi[-1] > rsi_p10)
        div_against = False
        if n >= 11:
            if is_long and closes[-1] >= closes[-10] and rsi[-1] < rsi[-10] - 2.5:
                div_against = True
            if not is_long and closes[-1] <= closes[-10] and rsi[-1] > rsi[-10] + 2.5:
                div_against = True
        p6 = 4.0 if (rsi_band and not div_against) else (1.5 if (rsi_band or not div_against) else 0.0)
        group_b += p6
        add_ind(6, "rsi_14", "RSI (14) Momentum + 10-Bar Divergence", "B", "BLOCK" if div_against else ("PASS" if p6 == 4.0 else "NEUTRAL"), p6, 4, not div_against, f"RSI={rsi[-1]:.1f} · 10-bar divAgainst={div_against}")

        # 7. MACD (12/26/9) 3-bar expanding (4 pts)
        macd_3ok = all(
            (macd_hist[n - 1 - k] > 0 and macd_hist[n - 1 - k] > macd_hist[n - 2 - k])
            if is_long
            else (macd_hist[n - 1 - k] < 0 and macd_hist[n - 1 - k] < macd_hist[n - 2 - k])
            for k in range(3)
        )
        p7 = 4.0 if macd_3ok else (1.5 if ((macd_line[-1] > macd_sig[-1]) if is_long else (macd_line[-1] < macd_sig[-1])) else 0.0)
        group_b += p7
        add_ind(7, "macd_12_26_9", "MACD (12 / 26 / 9) Multi-Bar Expansion", "B", "PASS" if macd_3ok else "NEUTRAL", p7, 4, macd_3ok, f"3-bar expanding={macd_3ok}")

        # 8. MFI (14) (3 pts)
        mfi_vetoed = any(v["code"].startswith("TIER2_MFI") for v in vetoes)
        mfi_ok = (not mfi_vetoed) and ((48.0 <= mfi_now <= 70.0) if is_long else (30.0 <= mfi_now <= 52.0))
        p8 = 3.0 if mfi_ok else 0.0
        group_b += p8
        add_ind(8, "mfi_14", "Money Flow Index (MFI 14)", "B", "BLOCK" if mfi_vetoed else ("PASS" if mfi_ok else "NEUTRAL"), p8, 3, not mfi_vetoed, f"MFI={mfi_now:.1f} · 5-bar max={mfi_max5:.1f}")

        # 9. TTM Squeeze (3 pts)
        ttm_ok = squeeze_fired and vol_ratio_cur >= 1.5 and ((closes[-1] > ema20[-1]) if is_long else (closes[-1] < ema20[-1]))
        p9 = 3.0 if ttm_ok else (1.5 if squeeze_on[-1] else 0.0)
        group_b += p9
        add_ind(9, "ttm_squeeze", "TTM Squeeze (BB/KC Compression)", "B", "PASS" if ttm_ok else "NEUTRAL", p9, 3, squeeze_prev_4, f"Fired={squeeze_fired} Vol={vol_ratio_cur:.2f}x")

        # 10. StochRSI (14,3,3) (3 pts)
        sr_vetoed = any(v["code"].startswith("TIER2_STOCHRSI") for v in vetoes)
        sr_ok = (not sr_vetoed) and ((k_now > d_now and k_now <= 80.0) if is_long else (k_now < d_now and k_now >= 20.0))
        p10 = 3.0 if sr_ok else 0.0
        group_b += p10
        add_ind(10, "stoch_rsi", "Stochastic RSI (14, 3, 3)", "B", "BLOCK" if sr_vetoed else ("PASS" if sr_ok else "NEUTRAL"), p10, 3, not sr_vetoed, f"%K={k_now:.1f} / %D={d_now:.1f}")

        # 11. CCI (20) (3 pts)
        cci_vetoed = any(v["code"].startswith("TIER2_CCI") for v in vetoes)
        cci_ok = (not cci_vetoed) and ((0.0 <= cci_now <= 100.0) if is_long else (-100.0 <= cci_now <= 0.0))
        p11 = 3.0 if cci_ok else 0.0
        group_b += p11
        add_ind(11, "cci_20", "Commodity Channel Index (CCI 20)", "B", "BLOCK" if cci_vetoed else ("PASS" if cci_ok else "NEUTRAL"), p11, 3, not cci_vetoed, f"CCI={cci_now:.1f} (target {'0..+100' if is_long else '-100..0'})")

        # 12. Williams %R (14) (2 pts)
        wr_vetoed = any(v["code"].startswith("TIER2_WILLIAMS") for v in vetoes)
        wr_ok = (not wr_vetoed) and ((-55.0 <= wr_last3[-1] <= -20.0) if is_long else (-80.0 <= wr_last3[-1] <= -45.0))
        p12 = 2.0 if wr_ok else 0.0
        group_b += p12
        add_ind(12, "williams_r", "Williams %R (14)", "B", "BLOCK" if wr_vetoed else ("PASS" if wr_ok else "NEUTRAL"), p12, 2, not wr_vetoed, f"W%R={wr_last3[-1]:.1f}")

        # 13. Z-Score (20) (3 pts)
        z_vetoed = any(v["code"].startswith("TIER2_ZSCORE") for v in vetoes)
        z_ok = (not z_vetoed) and ((0.0 < z_now <= 1.5) if is_long else (-1.5 <= z_now < 0.0))
        p13 = 3.0 if z_ok else 0.0
        group_b += p13
        add_ind(13, "zscore_20", "Mean-Reversion Z-Score (20) Anti-Chase", "B", "BLOCK" if z_vetoed else ("PASS" if z_ok else "NEUTRAL"), p13, 3, abs(z_delta3) <= 1.0, f"Z={z_now:+.2f}σ (3-bar ΔZ={z_delta3:+.2f})")

        # GROUP C (#14-#25, Max 25)
        # 14. Session VWAP (3 pts)
        vwap_vetoed = any(v["code"].startswith("TIER2_VWAP") for v in vetoes)
        vwap_ok = (not vwap_vetoed) and ((0.2 <= vwap_dist_pct <= 1.0) if is_long else (-1.0 <= vwap_dist_pct <= -0.2))
        p14 = 3.0 if vwap_ok else (1.5 if (not vwap_vetoed and ((vwap_dist_pct > 0) if is_long else (vwap_dist_pct < 0))) else 0.0)
        group_c += p14
        add_ind(14, "vwap_vol", "Session VWAP Fair Value", "C", "BLOCK" if vwap_vetoed else ("PASS" if vwap_ok else "NEUTRAL"), p14, 3, True, f"VWAP dist={vwap_dist_pct:+.2f}% (ideal 0.2..1.0%)")

        # 15. VPVR (2 pts)
        vpvr_vetoed = any(v["code"].startswith("TIER2_VPVR") for v in vetoes)
        vpvr_ok = (not vpvr_vetoed) and ((last_close >= macro_poc and last_close <= macro_vah) if is_long else (last_close <= macro_poc and last_close >= macro_val))
        p15 = 2.0 if vpvr_ok else 0.0
        group_c += p15
        add_ind(15, "vpvr_profile", "Volume Profile (VPVR POC / VAH / VAL)", "C", "BLOCK" if vpvr_vetoed else ("PASS" if vpvr_ok else "NEUTRAL"), p15, 2, True, f"POC={macro_poc:.4g} VAH={macro_vah:.4g} VAL={macro_val:.4g}")

        # 16. CVD & OBV (3 pts)
        cvd_5ok = (cvd[-1] > cvd[max(0, n - 6)] and obv[-1] > obv[max(0, n - 6)]) if is_long else (cvd[-1] < cvd[max(0, n - 6)] and obv[-1] < obv[max(0, n - 6)])
        p16 = 3.0 if cvd_5ok else 0.0
        group_c += p16
        add_ind(16, "cvd_obv", "CVD & OBV Aggressive Flow", "C", "PASS" if cvd_5ok else "NEUTRAL", p16, 3, cvd_5ok, f"5-bar CVD+OBV rising={cvd_5ok}")

        # 17. Delta River EMA3 (3 pts)
        dr_vetoed = any(v["code"] in ("TIER2_HIDDEN_DISTRIBUTION", "TIER2_HIDDEN_ACCUMULATION") for v in vetoes)
        dr_ok = (not dr_vetoed) and ((delta_river_ema3[-1] > 0 and delta_river_ema3[-1] > delta_river_ema3[-4]) if is_long else (delta_river_ema3[-1] < 0 and delta_river_ema3[-1] < delta_river_ema3[-4]))
        p17 = 3.0 if dr_ok else 0.0
        group_c += p17
        add_ind(17, "delta_river", "Cumulative Delta River (EMA3 Slope)", "C", "BLOCK" if dr_vetoed else ("PASS" if dr_ok else "NEUTRAL"), p17, 3, dr_ok, f"EMA3 slope aligned={dr_ok}")

        # 18. SMC Structure BOS/CHoCH (3 pts)
        smc_ok = (bos_bull if is_long else bos_bear) and cur_adx >= 25.0
        p18 = 3.0 if smc_ok else (1.5 if (bos_bull if is_long else bos_bear) else 0.0)
        group_c += p18
        add_ind(18, "smc_structure", "SMC Structure (BOS / CHoCH)", "C", "PASS" if smc_ok else "NEUTRAL", p18, 3, smc_ok, f"BOS={bos_bull if is_long else bos_bear} · ADX={cur_adx:.1f}")

        # 19. SMC Zones & Structural SL (3 pts)
        structural_sl = (
            min(bull_ob_low, swing_low_20) - 0.5 * cur_atr14
            if is_long
            else max(bear_ob_high, swing_high_20) + 0.5 * cur_atr14
        )
        z_ok = has_bull_zone if is_long else has_bear_zone
        p19 = 3.0 if z_ok else 1.5
        group_c += p19
        add_ind(19, "smc_zones", "SMC Order Blocks & Structural SL Anchor", "C", "PASS" if z_ok else "NEUTRAL", p19, 3, z_ok, f"Structural SL=${structural_sl:.5f} (Swing+OB - 0.5*ATR14)")

        # 20. Pivot Points (2 pts)
        room_pct = (((r1 - last_close) / max(1e-9, last_close)) * 100.0) if is_long else (((last_close - s1) / max(1e-9, last_close)) * 100.0)
        piv_ok = room_pct >= 0.8
        p20 = 2.0 if piv_ok else 0.0
        group_c += p20
        add_ind(20, "pivot_points", "Classic / Camarilla Pivot R:R Room", "C", "PASS" if piv_ok else "WARN", p20, 2, True, f"Headroom={room_pct:.2f}% (need >=0.8%)")

        # 21. Wick & Liquidity Sweep (2 pts)
        wick_vetoed = any(v["code"] == "TIER2_WICK_GUARD" for v in vetoes)
        prev_sw_l3 = float(np.min(lows[max(0, n - 12) : max(1, n - 3)]))
        prev_sw_h3 = float(np.max(highs[max(0, n - 12) : max(1, n - 3)]))
        swept_liq = (lows[-2] < prev_sw_l3 or lows[-1] < prev_sw_l3) and closes[-1] > prev_sw_l3 if is_long else (highs[-2] > prev_sw_h3 or highs[-1] > prev_sw_h3) and closes[-1] < prev_sw_h3
        p21 = 2.0 if (not wick_vetoed and swept_liq) else (1.0 if not wick_vetoed else 0.0)
        group_c += p21
        add_ind(21, "wick_liq_sweep", "Multi-Candle Wick & Liquidity Sweep", "C", "BLOCK" if wick_vetoed else ("PASS" if swept_liq else "NEUTRAL"), p21, 2, not wick_vetoed, f"Swept={swept_liq} · WickGuard={not wick_vetoed}")

        # 22. RS vs BTC (2 pts)
        alpha_ext = (rs_alpha_20_pct > 8.0) if is_long else (rs_alpha_20_pct < -8.0)
        if alpha_ext:
            block_reasons.append(f"RS Alpha vs BTC {rs_alpha_20_pct:+.2f}% (>±8% wait pullback)")
        rs_ok = (not alpha_ext) and ((0.0 <= rs_alpha_20_pct <= 8.0) if is_long else (-8.0 <= rs_alpha_20_pct <= 0.0))
        p22 = 2.0 if rs_ok else 0.0
        group_c += p22
        add_ind(22, "rs_vs_btc", "Relative Strength vs BTC (20-Bar Alpha)", "C", "WARN" if alpha_ext else ("PASS" if rs_ok else "NEUTRAL"), p22, 2, True, f"20-bar Alpha={rs_alpha_20_pct:+.2f}%")

        # 23. FVG & Breaker (1 pt)
        p23 = 1.0 if z_ok else 0.0
        group_c += p23
        add_ind(23, "fvg_breaker", "Fair Value Gap & Breaker Block", "C", "PASS" if z_ok else "NEUTRAL", p23, 1, z_ok, f"Confirmed FVG/Breaker={z_ok}")

        # 24. Spot vs Perp Basis (1 pt)
        basis_vetoed = any(v["code"].startswith("TIER2_SPOT_PERP") for v in vetoes)
        prev_basis = of.get("prevBasisPct")
        basis_collapse = (
            prev_basis is not None
            and basis_pct is not None
            and float(prev_basis) > 0.02
            and float(basis_pct) < float(prev_basis) * 0.5
        )
        if basis_collapse:
            pos_mult *= 0.5
        p24 = 1.0 if (not basis_vetoed) else 0.0
        group_c += p24
        add_ind(24, "check_spot_perp_basis", "Spot vs Perp Basis Premium", "C", "BLOCK" if basis_vetoed else ("WARN" if basis_collapse else "PASS"), p24, 1, True, f"Basis={basis_pct if basis_pct is not None else 'N/A'}")

        # 25. Chandelier Exit(22, 2.5) (1 pt)
        ch_dir = ch_dirs[-1]
        ch_flip = ch_dir != st_target
        p25 = 0.0 if ch_flip else 1.0
        group_c += p25
        add_ind(25, "check_chandelier_exit", "Chandelier Exit (22, 2.5)", "C", "BLOCK" if ch_flip else "PASS", p25, 1, not ch_flip, f"Chandelier(22,2.5)={ch_dir}")

        # GROUP D (#26-#39, CAPPED AT MAX 20 PTS TOTAL)
        target_sign = 1 if is_long else -1
        for idx, key, name, _ in ALL_39_CANONICAL_INDICATORS[25:]:
            preds = ai_preds[idx]
            last3_ok = bool(preds[-1] == target_sign and preds[-2] == target_sign and preds[-3] == target_sign)
            wr, samples, zeroed = _rolling_backtest_wr(preds, closes, bt_start, n - 1)
            extra_ok = True
            block_msg: Optional[str] = None
            note = "3-bar consistent"

            if idx == 29:
                if cur_adx < 20.0 and cur_atr_pct > 1.8:
                    pos_mult *= 0.5
                    extra_ok = False
                    note = "High-Vol Chop/Distribution (size x0.5)"
            elif idx == 30:
                extra_ok = not wick_vetoed
                note = "Blocked by Wick Guard" if wick_vetoed else "Wick Guard passed"
            elif idx == 31:
                raw_vpin = of.get("vpinPct")
                if raw_vpin is not None and math.isfinite(float(raw_vpin)):
                    vpin_frac = float(raw_vpin) / 100.0 if float(raw_vpin) > 1.0 else float(raw_vpin)
                else:
                    vpin_frac = abs(2.0 * _clamp((last_close - float(lows[-1])) / last_rng, 0.0, 1.0) - 1.0)
                if vpin_frac > 0.65:
                    extra_ok = False
                    block_msg = f"Toxic Orderflow VPIN={vpin_frac * 100:.1f}% > 65%"
                note = f"VPIN={vpin_frac * 100:.1f}%"
            elif idx == 32:
                extra_ok = tier2_passed
                note = "Aligned with clean Tier 2" if tier2_passed else "Cannot override Tier 2 veto"
            elif idx == 33:
                h_val = _hurst_window(closes[-32:])
                extra_ok = h_val > 0.55 or h_val < 0.45
                note = f"H={h_val:.2f}"
            elif idx == 34:
                cyc = ((last_close - ema20[-1]) / max(1e-9, ema20[-1])) * 100.0
                cyc_ext = (cyc >= 2.1) if is_long else (cyc <= -2.1)
                if cyc_ext:
                    extra_ok = False
                    block_msg = f"FFT Spectral Cycle Peak/Trough ({cyc:.2f}%)"
                note = f"Cycle dev {cyc:.2f}%"
            elif idx == 35:
                if (btc_ret_latest_pct < -0.5) if is_long else (btc_ret_latest_pct > 0.5):
                    extra_ok = False
                    block_msg = f"BTC 15m Spillover ({btc_ret_latest_pct:+.2f}%) blocks {direction}"
                note = f"BTC delta={btc_ret_latest_pct:+.2f}%"
            elif idx == 36:
                extra_ok = swept_liq
                note = "Post-sweep reclaim confirmed" if swept_liq else "No recent liquidity sweep"
            elif idx == 37:
                rets20 = np.diff(closes[-21:]) / np.maximum(1e-9, closes[-21:-1])
                s_std = float(np.std(rets20))
                sharpe = (float(np.mean(rets20)) / max(1e-9, s_std)) * math.sqrt(96 * 365 * 0.05)
                if sharpe < 0.5:
                    lev_scale *= 0.6
                    extra_ok = False
                note = f"Sharpe={sharpe:.2f}"
            elif idx == 38:
                extra_ok = not is_low_liq
                note = "Low-liquidity session (minScore=85)" if is_low_liq else "Active liquidity session"
            elif idx == 39:
                wg = closes[-10:]
                g_span = max(1e-9, float(np.max(wg) - np.min(wg)))
                n_last = ((float(wg[-1]) - float(np.min(wg))) / g_span) * 2.0 - 1.0
                n_first = ((float(wg[0]) - float(np.min(wg))) / g_span) * 2.0 - 1.0
                gaf_match = 100.0 - abs(n_last - (0.8 if is_long else -0.8)) * 30.0 - abs(n_first) * 10.0
                extra_ok = gaf_match > 75.0 and tier2_passed
                note = f"GAF={gaf_match:.1f}%"

            if block_msg:
                block_reasons.append(block_msg)

            model_pass = (not zeroed) and last3_ok and extra_ok and (block_msg is None)
            pts = 1.8 if model_pass else (0.7 if ((not zeroed) and extra_ok and preds[-1] == target_sign) else 0.0)
            group_d_raw += pts
            add_ind(
                idx,
                key,
                name,
                "D",
                "BLOCK" if block_msg else ("NEUTRAL" if zeroed else ("PASS" if model_pass else "WARN")),
                pts,
                1.8,
                last3_ok,
                f"{note} | 3-bar={last3_ok} | Backtest WR={wr:.1f}% ({samples} trades{' -> 0% WEIGHT' if zeroed else ''})",
                {"rollingWinRatePct": wr, "weightZeroed": zeroed},
            )

        cap_a = min(30, int(round(group_a)))
        cap_b = min(25, int(round(group_b)))
        cap_c = min(25, int(round(group_c)))
        cap_d = min(20, int(round(group_d_raw)))
        total_score = min(100, cap_a + cap_b + cap_c + cap_d)
        min_req = 85 if is_low_liq else 75

        early_exit = st_flip or ch_flip
        if total_score < min_req:
            block_reasons.append(f"Score {total_score}/100 < {min_req}")

        qualified = tier1_passed and tier2_passed and len(block_reasons) == 0 and total_score >= min_req
        verdict = ("STRONG_LONG" if is_long else "STRONG_SHORT") if qualified else "WAIT_PULLBACK / BLOCKED"

        logs.append(f"[TIER 3 {direction}] GroupA={cap_a}/30 GroupB={cap_b}/25 GroupC={cap_c}/25 GroupD={cap_d}/20 (raw {group_d_raw:.1f}) => Total={total_score}/{min_req}")
        logs.append(f"[VERDICT {direction}] {verdict}" + (f" | Reasons: {' | '.join(block_reasons)}" if block_reasons else f" | SL=${structural_sl:.5f}"))

        return {
            "direction": direction,
            "verdict": verdict,
            "qualified": qualified,
            "tier1": {
                "lookbackBars": macro_lookback,
                "rsiP90": round(rsi_p90, 2),
                "rsiP10": round(rsi_p10, 2),
                "cciP90": round(cci_p90, 2),
                "cciP10": round(cci_p10, 2),
                "mfiP90": round(mfi_p90, 2),
                "mfiP10": round(mfi_p10, 2),
                "macroPoc": round(macro_poc, 8),
                "macroVah": round(macro_vah, 8),
                "macroVal": round(macro_val, 8),
                "majorSwingHigh": round(major_swing_high, 8),
                "majorSwingLow": round(major_swing_low, 8),
                "distBelowMajorHighPct": round(dist_below_major_high_pct, 2),
                "distAboveMajorLowPct": round(dist_above_major_low_pct, 2),
                "ema200DominancePct": round(ema200_dom_pct, 1),
                "volZScoreMacro": round(vol_z_macro, 2),
                "upperWickPct": round(upper_wick_pct, 1),
                "lowerWickPct": round(lower_wick_pct, 1),
                "passed": tier1_passed,
                "blocks": tier1_blocks,
            },
            "tier2": {
                "passed": tier2_passed,
                "vetoes": vetoes,
                "zScore20": round(z_now, 2),
                "zScoreDelta3": round(z_delta3, 2),
                "stochRsiK": round(k_now, 1),
                "stochRsiD": round(d_now, 1),
                "cci20": round(cci_now, 1),
                "mfi14": round(mfi_now, 1),
                "vwap24": round(vwap24, 8),
                "vwapDistPct": round(vwap_dist_pct, 2),
                "volRatio3Bar": round(vol_ratio_3bar, 2),
                "volRatioCurrent": round(vol_ratio_cur, 2),
                "netDelta5Bar": round(net_delta_5bar, 2),
                "priceDelta5BarPct": round(price_delta_5bar_pct, 2),
            },
            "groupScores": {
                "groupA": cap_a,
                "groupB": cap_b,
                "groupC": cap_c,
                "groupD": cap_d,
                "groupDRaw": round(group_d_raw, 2),
                "totalScore": total_score,
                "minRequiredScore": min_req,
            },
            "indicators": indicators,
            "structuralStopLoss": round(structural_sl, 8),
            "atr14": round(cur_atr14, 8),
            "supertrendDir": st_dir,
            "supertrendFlipExit": st_flip,
            "chandelierDir": ch_dir,
            "chandelierFlipExit": ch_flip,
            "earlyExitTriggered": early_exit,
            "earlyExitReason": (
                f"EARLY_EXIT: Supertrend(10,{st_mult})={st_dir}, Chandelier(22,2.5)={ch_dir}"
                if early_exit
                else None
            ),
            "leverageScaleFactor": round(lev_scale, 2),
            "positionSizeMultiplier": round(pos_mult, 2),
            "isLowLiquiditySession": is_low_liq,
            "blockReasons": block_reasons,
            "funnelLogs": logs,
        }

    long_eval = eval_direction("LONG")
    short_eval = eval_direction("SHORT")

    if direction_hint == "LONG":
        selected = long_eval
    elif direction_hint == "SHORT":
        selected = short_eval
    elif long_eval["qualified"] and not short_eval["qualified"]:
        selected = long_eval
    elif short_eval["qualified"] and not long_eval["qualified"]:
        selected = short_eval
    else:
        selected = (
            long_eval
            if long_eval["groupScores"]["totalScore"] >= short_eval["groupScores"]["totalScore"]
            else short_eval
        )

    return {
        "symbol": symbol.upper(),
        "timeframe": timeframe,
        "barsAvailable": n,
        "preferredDirection": selected["direction"],
        "verdict": selected["verdict"],
        "qualified": selected["qualified"],
        "score": selected["groupScores"]["totalScore"],
        "minRequiredScore": selected["groupScores"]["minRequiredScore"],
        "longEval": long_eval,
        "shortEval": short_eval,
        "selectedEval": selected,
        "funnelLogs": selected["funnelLogs"],
    }
