# Open-source Engine Integration Registry

Status: research/integration foundation only. No third-party runtime code is copied or executed by this change.

## Safety invariants

- Live order execution remains disabled.
- Research engines must run offline, in shadow mode, or against historical/public market data.
- A candidate engine cannot create, persist, or dispatch a production signal until it passes the Asraful acceptance tests.
- No strategy threshold, confidence threshold, cooldown, volume floor, or risk gate may be weakened to increase signal count.
- Third-party code must be pinned to an audited commit/release before adoption.
- License obligations must be reviewed for the exact version and all transitive dependencies.

## Candidate registry

| Project | Upstream | Primary capability | Reported license to verify at pinned revision | Proposed integration | Current status |
|---|---|---|---|---|---|
| Freqtrade | https://github.com/freqtrade/freqtrade | Strategy research, historical backtesting, hyperparameter optimization, FreqAI | GPL-3.0-only | Isolated Python research runner; export metrics/candidates only | Research only |
| Jesse | https://github.com/jesse-ai/jesse | Strategy development and backtesting | Verify upstream LICENSE | Independent strategy benchmark runner | Research only |
| Hummingbot | https://github.com/hummingbot/hummingbot | Exchange connectors, order-book and market microstructure | Apache-2.0 (verify pinned revision) | Market-data/order-book adapter; no order execution | Research only |
| HFTBacktest | https://github.com/nkaz001/hftbacktest | Event-driven L2/L3 order-book replay, latency and queue simulation | MIT (verify pinned revision) | Offline execution-quality benchmark | Research only |
| CCXT | https://github.com/ccxt/ccxt | Unified exchange market-data/API interface | MIT; npm package pinned to 4.6.0 | Read-only public ticker/order-book adapter; opt-in API route, no keys/orders/signals | Implemented behind disabled-by-default research flag |
| Superalgos | https://github.com/Superalgos/Superalgos | Data pipelines and visual strategy research | Verify upstream LICENSE | Research/data workflow reference | Research only |
| BBGO | https://github.com/c9s/bbgo | Multi-exchange trading framework and strategy infrastructure | AGPL-3.0 (verify pinned revision) | Architecture research only unless legal review approves | Research only |
| CryptoSignal | https://github.com/CryptoSignal/Crypto-Signal | Indicator-based signal alerts | MIT (verify pinned revision) | Indicator benchmark only | Research only |
| rinng | https://github.com/RinNguyens/rinng | SMC, volume profile, order-flow and derivatives analytics | MIT (verify pinned revision) | Offline feature/indicator benchmark | Research only |
| coin-test | https://github.com/coin-test/coin-test | Backtesting with fees/slippage and data simulation | MIT (verify pinned revision) | Independent backtest benchmark | Research only |
| OctoBot | https://github.com/Drakkar-Software/OctoBot | Trading strategies and bot orchestration | GPL-3.0-or-later (verify pinned revision) | Architecture/strategy research only | Research only |

## Asraful integration boundaries

1. **Market data:** keep the current Binance/Bybit/OKX ingestion as the production source until a candidate adapter passes symbol normalization, timestamp freshness, rate-limit, failover and parity tests.
2. **Indicators and order flow:** candidate calculations run in shadow mode and compare against the current CVD, spot-perp basis, funding/OI, ATR and BTC macro gates.
3. **Strategy research:** Freqtrade/Jesse/rinng/Superalgos/coin-test are research candidates. Their outputs are not production signals by default.
4. **Backtesting:** HFTBacktest/coin-test/Freqtrade results must include fees, slippage, funding where relevant, latency assumptions, out-of-sample tests and walk-forward results.
5. **Execution:** Hummingbot/CCXT execution features are explicitly out of scope. This registry does not enable trading, create exchange orders or change the execution kill switch.

## Acceptance checklist before runtime integration

- [ ] Pin upstream commit SHA and release.
- [ ] Read the exact LICENSE file and review transitive dependency licenses.
- [ ] Review dependency vulnerabilities, secrets handling, network destinations and install scripts.
- [ ] Inspect source for look-ahead bias, repainting, survivorship bias and data leakage.
- [ ] Verify candle/order-book timestamps, symbol mapping, contract multiplier and volume units.
- [ ] Run reproducible historical tests with fees, slippage and funding.
- [ ] Run walk-forward and out-of-sample tests on unseen periods.
- [ ] Compare shadow outputs against Asraful's existing scanner without dispatching.
- [ ] Add unit, integration and regression tests.
- [ ] Require explicit human approval before any later testnet execution work.

## Current Asraful observations

- The repository has both a Node/TypeScript scanner and a Supabase Edge scanner.
- The Node scanner currently has a $5,000,000 24h quote-volume floor while the Edge scanner has a $1,000,000 floor; this mismatch must be resolved independently before strategy comparisons.
- The frontend execution utility calls `/api/cornix/execute`; this path must not be treated as a working execution integration.
- The exchange adapter has an ephemeral encryption-key fallback when `EXCHANGE_CONFIG_ENCRYPTION_KEY` is missing; this needs a separate fail-closed migration plan before changing behavior because existing encrypted credentials may depend on the current key.
- Existing risk gates and live-execution safeguards must remain unchanged during research integration.

## Important

CCXT 4.6.0 is integrated only as an opt-in public-data research adapter. This does not mean its market data has passed parity validation against the production scanner. All other listed projects remain research candidates, not integrated runtime engines. No third-party project is production-approved until the checklist above is completed.
