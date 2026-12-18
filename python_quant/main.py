"""
FastAPI Quantitative Analysis & Post-Mortem Microservice (Loopback 127.0.0.1:8001)
Invoked by Node.js real-time scanner & Express API routes via /analyze and /post-mortem.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from python_quant.quant_models import (
    candles_to_df,
    evaluate_dataframe,
    run_post_mortem_analysis,
)
from python_quant.three_tier_funnel import evaluate_three_tier_funnel


app = FastAPI(title="Asraful Python Quant Microservice", version="2.0.0")


class CandleInput(BaseModel):
    time: int
    open: float
    high: float
    low: float
    close: float
    volume: float = 0.0


class AnalyzeRequest(BaseModel):
    symbol: str = "BTCUSDT"
    timeframe: str = "15m"
    direction: Optional[str] = None
    candles: List[CandleInput] = Field(..., min_length=35)
    btc_candles: Optional[List[CandleInput]] = None
    orderflow: Optional[Dict[str, Any]] = None
    indicator_weights: Optional[Dict[str, Dict[str, Any]]] = None


class PostMortemRequest(BaseModel):
    symbol: str = "BTCUSDT"
    mode: str = "TP"
    direction: str = "LONG"
    timeframe: str = "15m"
    entry_price: float
    stop_loss: float
    original_stop_loss: Optional[float] = None
    tp_targets: Optional[List[Dict[str, Any]]] = None
    tp1: Optional[float] = None
    entry_timestamp: int
    hit_timestamp: Optional[int] = None
    hit_price: Optional[float] = None
    leverage: float = 5.0
    candles: List[CandleInput] = Field(..., min_length=40)
    btc_candles: Optional[List[CandleInput]] = None
    entry_indicator_snapshot: Optional[List[Dict[str, Any]]] = None
    orderflow_snapshot: Optional[Dict[str, Any]] = None
    indicator_weights: Optional[Dict[str, Dict[str, Any]]] = None


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "HEALTHY",
        "engine": "python-quant-fastapi",
        "indicatorCount": 39,
        "funnelVersion": "3-tier-39-v1",
        "packages": [
            "fastapi",
            "pandas",
            "pandas-ta-classic",
            "numpy",
        ],
    }


@app.post("/analyze")
def analyze_endpoint(req: AnalyzeRequest) -> Dict[str, Any]:
    try:
        df = candles_to_df([c.model_dump() for c in req.candles])
        btc_df = (
            candles_to_df([c.model_dump() for c in req.btc_candles])
            if req.btc_candles
            else None
        )
        return evaluate_dataframe(
            df=df,
            symbol=req.symbol,
            timeframe=req.timeframe,
            direction_hint=req.direction,
            btc_df=btc_df,
            orderflow=req.orderflow,
            indicator_weights=req.indicator_weights,
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Quant analysis failed: {exc}")


@app.post("/funnel/validate")
def funnel_validate_endpoint(req: AnalyzeRequest) -> Dict[str, Any]:
    try:
        df = candles_to_df([c.model_dump() for c in req.candles])
        btc_df = (
            candles_to_df([c.model_dump() for c in req.btc_candles])
            if req.btc_candles
            else None
        )
        return evaluate_three_tier_funnel(
            df=df,
            symbol=req.symbol,
            timeframe=req.timeframe,
            btc_df=btc_df,
            orderflow=req.orderflow,
            direction_hint=req.direction,
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"3-Tier Funnel failed: {exc}")


@app.post("/post-mortem")
def post_mortem_endpoint(req: PostMortemRequest) -> Dict[str, Any]:
    try:
        return run_post_mortem_analysis(req.model_dump())
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Post-mortem computation failed: {exc}")
