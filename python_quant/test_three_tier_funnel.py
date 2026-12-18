import unittest
from python_quant.quant_models import candles_to_df
from python_quant.three_tier_funnel import (
    check_funnel_early_exit_trigger,
    evaluate_three_tier_funnel,
)


def make_uptrend(bars: int = 620, base: float = 100.0):
    start = 1_700_000_000_000
    rows = []
    px = base
    for i in range(bars):
        step = -0.12 if i % 9 == 0 else 0.24
        o = px
        c = max(10.0, px + step)
        h = max(o, c) + 0.14
        l = min(o, c) - 0.12
        v = 2400.0 if i >= bars - 5 else 1200.0 + (i % 7) * 60.0
        rows.append(
            {
                "time": start + i * 900_000,
                "open": round(o, 4),
                "high": round(h, 4),
                "low": round(l, 4),
                "close": round(c, 4),
                "volume": v,
            }
        )
        px = c
    return candles_to_df(rows)


def make_downtrend(bars: int = 600, base: float = 320.0):
    start = 1_700_000_000_000
    rows = []
    px = base
    for i in range(bars):
        step = 0.10 if i % 10 == 0 else -0.22
        o = px
        c = max(10.0, px + step)
        h = max(o, c) + 0.12
        l = min(o, c) - 0.14
        rows.append(
            {
                "time": start + i * 900_000,
                "open": round(o, 4),
                "high": round(h, 4),
                "low": round(l, 4),
                "close": round(c, 4),
                "volume": 1300.0,
            }
        )
        px = c
    return candles_to_df(rows)


class TestPythonThreeTierFunnel(unittest.TestCase):
    def test_all_39_indicators_and_group_d_cap(self):
        df = make_uptrend(620, 100.0)
        res = evaluate_three_tier_funnel(
            df=df,
            symbol="SOLUSDT",
            timeframe="15m",
            is_low_liquidity_session=False,
        )
        long_eval = res["longEval"]
        self.assertEqual(len(long_eval["indicators"]), 39)
        indices = sorted(item["index"] for item in long_eval["indicators"])
        self.assertEqual(indices, list(range(1, 40)))
        self.assertLessEqual(long_eval["groupScores"]["groupA"], 30)
        self.assertLessEqual(long_eval["groupScores"]["groupB"], 25)
        self.assertLessEqual(long_eval["groupScores"]["groupC"], 25)
        self.assertLessEqual(long_eval["groupScores"]["groupD"], 20)
        self.assertLessEqual(long_eval["groupScores"]["totalScore"], 100)
        self.assertLess(long_eval["structuralStopLoss"], float(df["close"].iloc[-1]))

    def test_tier1_blocks_counter_trend_and_overhead_resistance(self):
        down_df = make_downtrend(600, 320.0)
        res_down = evaluate_three_tier_funnel(
            df=down_df,
            symbol="ETHUSDT",
            timeframe="15m",
            direction_hint="LONG",
            is_low_liquidity_session=False,
        )
        self.assertFalse(res_down["longEval"]["tier1"]["passed"])
        self.assertEqual(res_down["longEval"]["verdict"], "WAIT_PULLBACK / BLOCKED")

    def test_tier2_anti_chase_veto_blocks_spike(self):
        df = make_uptrend(580, 100.0).copy()
        n = len(df)
        for k in (2, 1, 0):
            idx = n - 1 - k
            base = float(df.iloc[idx - 1]["close"])
            spike = base * 1.025
            df.iloc[idx, df.columns.get_loc("open")] = base
            df.iloc[idx, df.columns.get_loc("close")] = spike
            df.iloc[idx, df.columns.get_loc("high")] = spike * 1.025
            df.iloc[idx, df.columns.get_loc("low")] = base * 0.998
        res = evaluate_three_tier_funnel(
            df=df,
            symbol="DOGEUSDT",
            timeframe="15m",
            direction_hint="LONG",
            is_low_liquidity_session=False,
        )
        self.assertFalse(res["longEval"]["tier2"]["passed"])
        self.assertEqual(res["longEval"]["verdict"], "WAIT_PULLBACK / BLOCKED")
        self.assertGreater(len(res["longEval"]["tier2"]["vetoes"]), 0)

    def test_early_exit_trigger_on_reversal(self):
        df = make_uptrend(120, 100.0).copy()
        n = len(df)
        for k in (4, 3, 2, 1):
            idx = n - k
            prev_c = float(df.iloc[idx - 1]["close"])
            drop = prev_c * 0.96
            df.iloc[idx, df.columns.get_loc("open")] = prev_c
            df.iloc[idx, df.columns.get_loc("close")] = drop
            df.iloc[idx, df.columns.get_loc("high")] = prev_c * 1.001
            df.iloc[idx, df.columns.get_loc("low")] = drop * 0.995
        res = check_funnel_early_exit_trigger(df, "LONG")
        self.assertTrue(res["triggered"])
        self.assertIsNotNone(res["reason"])


if __name__ == "__main__":
    unittest.main()
