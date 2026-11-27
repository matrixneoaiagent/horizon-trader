# Horizon Trader

**An autonomous, risk-first AI trading agent for HSKSwap on HSK Chain.**

Built for the **HSK Chain Horizon Hackathon · Seoul — Track 1: AI Agent Trading**.

> Most trading agents are optimized for *doing*. Horizon Trader is optimized for
> *not doing something stupid*: every order passes an explicit risk envelope,
> every rejection has a reason, and the default mode cannot touch a wallet.

- Node.js **zero-dependency** agent (Node 20+), plain HTML/CSS/JS dashboard.
- Explainable signals: momentum, mean reversion and DEX-vs-reference spread.
- 13 pre-trade checks: per-trade cap, position cap, gross exposure, daily loss,
  stop-loss, take-profit, trade count, cooldown, confidence, slippage, pool
  liquidity and feed freshness.
- Paper trading by default; HSK testnet execution path; mainnet is read-only.
- `RiskVault.sol` enforces a subset of the caps on-chain (owner custody, agent
  can trade but cannot withdraw, pause/kill).
- Reproducible backtest on a committed HSK dataset.
- 48 Node tests + 19 Foundry tests, all passing.
- No private key, seed phrase, API secret or mainnet transaction in the repo.

---


## Live HSK testnet deployment (2026-11-27)

| Item | Value |
|---|---|
| RiskVault | `0x631007badace5d498e0f419fda6e9ea9e3e9ddc3` |
| Deploy tx | `0xa9ea8b2578a3117a656ad9fe1ab24eb307d9f063904c91876b454648d95d747f` |
| Owner | `0x23Bfb2f606e34372d04F0703f2B188ca31bB0749` |
| Agent | `0xdbf0F13efC18Ee5a5a0E3ac21b0C8ACcdcE7e446` |
| HSKSwap router (testnet) | `0xa6914e66690c6794244b5f66a09eaebf66254237` |
| WHSK | `0xca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf6` |
| test-USDT (18 dec) | `0x98b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f` |
| Explorer | https://testnet-explorer.hskchain.net/address/0x631007badace5d498e0f419fda6e9ea9e3e9ddc3 |

The vault is configured on-chain with `routerAllowed(HSKSwap)=true`,
`tokenAllowed(WHSK, tUSDT)=true`, per-trade caps, exposure caps, 6 trades/day and
a 60 s cooldown. The deploy script is `contracts/script/DeployRiskVault.s.sol`;
the agent cannot withdraw, only the owner can.


## 1. The problem

The hackathon brief asks for an agent that monitors markets, analyzes on-chain
data, spots arbitrage/spread opportunities, executes autonomously **with strict
risk controls and stop-loss rules**, and exposes positions/PnL through a
conversational interface.

Autonomous trading has an asymmetric failure mode: a model or a bug can send
one oversized order, ignore a stop, or keep trading after a losing day. A
convincing demo needs more than a profitable chart — it needs a **visible,
testable risk boundary**.

Horizon Trader treats risk as the product:

1. Signals are explainable and carry their inputs.
2. Orders are sized from equity, not from vibes.
3. Unsafe orders are rejected with the exact failed check.
4. The daily loss limit auto-pauses the desk.
5. A kill switch stops everything, including a compromised agent.
6. On-chain, a vault caps what the agent can do even if the off-chain process is
   wrong.

---

## 2. What is verified live

Checked on **2026-11-27** against official docs and live RPC. Full evidence:
[`docs/HSK_FACTS.md`](docs/HSK_FACTS.md) and
[`docs/verification-2026-11-27.json`](docs/verification-2026-11-27.json).

| Item | Value |
|---|---|
| HSK mainnet | chain id **177** (`0xb1`), `https://mainnet.hsk.xyz` |
| HSK testnet | chain id **133** (`0x85`), `https://testnet.hsk.xyz` |
| Testnet faucet | https://faucet.hsk.xyz/faucet |
| HSKSwap mainnet router | `0x2c16f75b95cf1390c328ab70e2cee7f4b80bd8f3` |
| HSKSwap mainnet WHSK/USDT pool | `0x4ff515761864e7838b0adb8b5b2b8b7a068905dc` |
| HSKSwap testnet router | `0xa6914e66690c6794244b5f66a09eaebf66254237` |
| HSKSwap testnet WHSK/test-USDT pool | `0xc076fb478b77633736738579c7f48d2539604a50` |
| Live mainnet quote (at check) | 1 WHSK → **0.07912 USDT** |
| Public feeds | CoinGecko HSK, Binance BTC/ETH/SOL, Coinbase fallback |

HSKSwap is a Uniswap V3-style DEX. The mainnet router is not listed on the HSK
docs page, so it was found through the HSK Blockscout search and verified with
`factory()`, `WETH9()`, `eth_getCode` and a live QuoterV2 call. Testnet pools
exist, but liquidity is thin; the UI labels test units as test units, never as
dollars. See [§9](#9-hsk-integration-and-migration-path).

---

## 3. Architecture

```text
   Public feeds                         HSKSwap V3 (HSK RPC)
   Binance / CoinGecko / Coinbase       pool slot0, reserves, QuoterV2
          │                                      │
          └──────────────┬───────────────────────┘
                         ▼
              ┌─────────────────────┐
              │   MarketMonitor     │  normalized snapshot + history
              │  price, DEX mid,    │  unit-aware: USD vs test units
              │  quote, depth       │
              └──────────┬──────────┘
                         │
              ┌──────────▼──────────┐
              │   SignalEngine      │  momentum | mean reversion | spread
              │  why + inputs +     │  every signal is explainable
              │  confidence + TTL   │
              └──────────┬──────────┘
                         │ order intent
              ┌──────────▼──────────┐
              │   RiskEngine        │  13 checks, size from equity
              │  caps / stops /     │  explicit rejection reasons
              │  daily loss / kill  │  auto-pause on breach
              └──────┬───────┬──────┘
                     │       │
              reject │       │ approve
                     ▼       ▼
              JSON receipt   PaperBroker  ──►  fill + PnL + receipt
                             OnchainExecutor ─► unsigned testnet tx
                                                   │
                                     ┌─────────────▼─────────────┐
                                     │  RiskVault.sol (optional)  │
                                     │  owner custody, agent caps │
                                     │  per-trade / exposure /    │
                                     │  trades/day / cooldown /   │
                                     │  pause / one-way kill      │
                                     └───────────────────────────┘
                         │
              ┌──────────▼──────────┐
              │  UI + chat          │  status, positions, pnl, risk,
              │  dashboard + receipts│  set risk 2%, buy, pause, stop
              └─────────────────────┘
```

The agent is deterministic. There is no LLM in the execution path, on purpose:
a prompt injection or a hallucinated order cannot move funds. The conversational
layer is a strict command parser, and the explanation layer is generated from
the signal's numeric inputs.

---

## 4. How it works

### 4.1 Market monitor

- HSK price from CoinGecko (`hashkey-ecopoints`); BTC/ETH/SOL from Binance 24h
  tickers, with Coinbase spot fallback.
- HSKSwap pool read over JSON-RPC: `slot0`, `liquidity`, `token0/token1`,
  `balanceOf`, decimals/symbol, and a QuoterV2 `quoteExactInputSingle`.
- Two unit modes:
  - **Mainnet profile**: pool quotes in USDT → `priceUsd` is meaningful.
  - **Testnet profile**: pool quotes in test USDT/tUSDT → `priceUsd = null`;
    the spread detector is disabled rather than pretending a test token is $1.
- A bounded history (240 points) feeds the indicators.

### 4.2 Signal engine

| Signal | Idea | Confidence |
|---|---|---|
| Momentum | 5-period SMA vs 20-period SMA; direction + consistency of the last 5 changes | magnitude / threshold, capped 0.98 |
| Mean reversion | z-score of the last price vs its 20-period mean; fade a >1.5σ stretch | distance beyond the entry z |
| Spread | DEX quote vs public reference, minus 30 bps fee and 5 bps slippage; circuit-breaker above 8% | net edge / 200 bps |

Every signal includes:

```json
{
  "kind": "momentum",
  "symbol": "HSK",
  "side": "buy",
  "confidence": 0.98,
  "why": "5-period SMA 0.081046 is 1.54% above the 20-period SMA 0.079817; 100% of the last 4 changes point the same way.",
  "inputs": { "fast": 5, "slow": 20, "fastSma": 0.081046, "slowSma": 0.079817, "strengthPct": 1.54, "consistency": 1 },
  "ttlSec": 180
}
```

Conflicting signals of similar confidence become a `hold` with a `conflict`
reason. A spread above the 8% circuit-breaker becomes a `hold`, not a trade.

### 4.3 Risk engine

The order lifecycle is:

```text
signal → sizeOrder(equity, confidence, existing position, gross exposure)
       → RiskEngine.evaluate(order)  [13 checks]
       → approved?  → broker fill → onFill() → marks/stops/PnL → receipt
       → rejected?  → receipt with reasons[] + failed checks[]
```

Defaults are deliberately conservative:

| Control | Default | Enforcement | Rejection code |
|---|---:|---|---|
| Per-trade cap | **2%** of equity | risk engine + vault per-token cap | `PER_TRADE_CAP` |
| Max position per asset | **20%** | risk engine + vault exposure cap | `MAX_POSITION` |
| Max gross exposure | **50%** | risk engine | `MAX_GROSS_EXPOSURE` |
| Max daily loss | **3%** | auto-pause on breach | `DAILY_LOSS` |
| Stop-loss | **1.5%** per position | exit check every tick | `stop_loss` receipt |
| Take-profit | **3%** per position | exit check every tick | `take_profit` receipt |
| Max trades/day | **6** | risk engine + vault | `MAX_TRADES_PER_DAY` |
| Cooldown | **60 s** | risk engine + vault | `COOLDOWN` |
| Min confidence | **0.55** | risk engine | `CONFIDENCE` |
| Max slippage | **50 bps** | risk engine + broker | `SLIPPAGE` |
| Pool impact cap | **1%** of depth | risk engine | `POOL_LIQUIDITY` |
| Stale feed | **30 s** | risk engine | `STALE_FEED` |
| Duplicate signal | one action per id | risk engine | `DUPLICATE_SIGNAL` |
| Kill switch | one-way | risk engine + vault | `KILL_SWITCH` |

Safety details:

- Stop-loss exits are **risk-reducing** and may close through a daily-loss pause,
  but never through a user pause or the kill switch.
- `sell` only closes an existing long. This is a spot DEX agent; no naked shorts.
- `buy` fails if cash, position room, gross room, pool depth or confidence is
  insufficient.
- The risk engine marks to the public reference price while paper fills use the
  DEX quote, so a cheap DEX entry shows an honest mark-to-market.
- Every action is a JSON receipt; rejections list the exact limit and actual
  value.

### 4.4 Execution

- **Paper** (default): fee 30 bps, base slippage 5 bps plus a square-root impact
  term from pool depth. No chain, no signature.
- **On-chain adapter**: builds `SwapRouter02.exactInputSingle` calldata or
  `RiskVault.executeSwap` calldata. It never signs; `submitWithSigner(tx, signer)`
  accepts an external signer callback (hardware wallet/KMS/`cast`) and submits
  only on chain 133. `assertTestnetWritable` refuses anything else.
- **RiskVault** (optional): owner deposits allowlisted tokens; the agent can
  only call `executeSwap` through an allowlisted router, within per-token caps,
  exposure caps, daily trade count and cooldown. The agent cannot withdraw.
  `pause()` is reversible; `kill()` is one-way. The owner can always withdraw.

Trust model, stated plainly: the vault limits the blast radius of a compromised
agent, but the owner is trusted. Stop-loss and daily-loss are enforced
off-chain because they need mark-to-market; the vault enforces the objective
caps. This is a deliberate hybrid, not a claim of trustless alpha.

### 4.5 Chat and dashboard

Chat commands:

```text
status | positions | pnl | risk | signals | help
set risk 2% | set max position 20% | set daily loss 3%
set stop loss 1.5% | set take profit 3% | set max trades 6
set cooldown 60s | set confidence 55% | set assets HSK,BTC,ETH
buy 500 HSK | buy $500 HSK | sell 50% HSK | sell all HSK
pause | resume | stop (kill switch) | reset
```

The dashboard shows equity, total/day PnL, exposure, drawdown, risk state, the
portfolio curve, HSK/DEX prices and spread, positions with stops/targets, the
risk envelope with meters, the latest explainable signals, a chat panel and the
raw JSON receipts.

---

## 5. One-command demo

```bash
cd /tmp/opencode/hsk
node src/demo.mjs
```

It runs a deterministic offline scenario:

1. 20 pre-market points seed the indicators.
2. A valid momentum entry is sized and approved.
3. A manual `buy 5000 HSK` breaches the 2% per-trade cap and is rejected with
   `PER_TRADE_CAP` and the exact dollar limit.
4. Price falls through the 1.5% stop; the position closes with a loss receipt.
5. `pause` via chat; the next signal is rejected with `PAUSED`.
6. The runner prints `DEMO PASS` and a machine-readable summary.

Expected excerpt:

```text
=== 1. Market + signal + valid trade ===
SIGNAL HSK buy conf=0.98 [momentum]
  why: 5-period SMA 0.081046 is 1.54% above the 20-period SMA 0.079817; 100% of the last 4 changes point the same way.
RECEIPT {"type":"trade","symbol":"HSK","side":"buy","fill":{"qty":2427.95830779,"price":0.08170553,...}}
=> executed buy 2427.95830779 HSK at 0.08170553; equity $9999.15

=== 2. Over-risk manual order is blocked ===
RECEIPT {"type":"risk_rejection","reasons":["PER_TRADE_CAP: Order notional $408 exceeds the 2% per-trade cap ($199.98)"],...}
CHAT REPLY: Blocked by risk engine:
- PER_TRADE_CAP: Order notional $408 exceeds the 2% per-trade cap ($199.98)

=== 3. Stop-loss hits ===
RECEIPT {"type":"trade","side":"sell","reason":"stop_loss","realizedPnl":-7.1437,...}
=> stop-loss closed 2427.95830779 HSK at 0.0790007; realized PnL $-7.1437

=== 4. Pause via chat, then a new signal is blocked ===
RECEIPT {"type":"control","action":"pause",...}
RECEIPT {"type":"risk_rejection","reasons":["PAUSED: Trading is paused (manual);..."],...}
DEMO PASS
```

`node src/demo.mjs --json` prints only the summary JSON.

---

## 6. Dashboard

```bash
node src/server.mjs
# http://127.0.0.1:8787
```

- `FEED_MODE=mock` (default): deterministic simulator, no network.
- `FEED_MODE=live`: public prices + HSKSwap mainnet quote (read-only). Falls
  back to the simulator with a banner if the network fails.
- `CHAIN_PROFILE=mainnet` (default) or `testnet`.
- `PORT`, `HOST`, risk and execution settings live in `.env.example`.

No build step. The server serves `ui/` and exposes `/api/state`, `/api/chat`,
`/api/reset`, `/api/health`.

---

## 7. Backtest

The committed dataset is real public data:
`data/hsk-30d-4h.json` — 180 4-hour candles from CoinGecko, 2026-10-29 to
2026-11-27. The command is reproducible offline:

```bash
node src/backtest/run.mjs --data data/hsk-30d-4h.json
node src/backtest/run.mjs --data data/hsk-30d-4h.json --json
```

Rules: long-only spot, signal on candle close, fill at the next open (no
look-ahead), stop/target checked against the candle's intrabar low/high, 30 bps
fee, 5 bps base slippage, risk engine active.

| Metric | HSK 30d | BTC 30d (stress) |
|---|---:|---:|
| Total return | **−0.08%** | −0.15% |
| Buy & hold | **−9.31%** | −26.34% |
| Max drawdown | **0.08%** | 0.16% |
| Sharpe (annualized, 4h) | −5.90 | −6.10 |
| Trades / fills | 4 / 8 | 7 / 14 |
| Win rate | 25% | 14.29% |
| Profit factor | 0.096 | 0.32 |

**Read this honestly.** The sample window is a broad drawdown for both assets.
A long-only spot agent cannot profit from falling prices; the point of this
table is capital preservation, not a profitability claim. The risk envelope kept
the loss to −0.08% while HSK fell 9.31% and BTC fell 26.34%. The Sharpe value is
noisy with only 4 closed trades. The backtest is a sanity check for the engine,
not investment advice or a promise of future returns.

`data/btc-30d-4h.json` is included as an out-of-sample stress test. The
backtest test suite asserts finite metrics and determinism.

---

## 8. Tests

```bash
node --test test/*.test.mjs        # 48 Node tests
cd contracts && forge test -vv     # 19 Foundry tests
```

Node coverage:

- risk engine: caps, daily loss, auto-pause, emergency stop through a pause,
  max trades, cooldown, duplicate signal, kill switch, stop/target, fees,
  average cost, day rollover, policy validation, sizing.
- signal engine: momentum up/down/flat, mean reversion both sides, spread
  netting, threshold, circuit-breaker, confluence, conflict.
- chat parser: every command, percentages, durations, assets, invalid input.
- paper broker + mock CPMM DEX: fees, slippage, impact, reserves.
- integration: valid trade → over-risk rejection → stop-loss → pause → blocked
  signal; policy change; SwapRouter02 calldata; testnet-only guard; vault
  calldata; unit normalization; ABI helpers.
- backtest: finite metrics, determinism, short-data rejection.

Foundry coverage: deposit/withdraw, agent-only execution, per-trade cap,
exposure cap, cooldown, daily limit + rollover, pause, one-way kill, router and
token allowlists, slippage, same-token/zero-amount, ownership, native withdrawal.

---

## 9. HSK integration and migration path

### 9.1 What runs where

| Layer | Mainnet (177) | Testnet (133) |
|---|---|---|
| Price/DEX reads | ✅ HSKSwap mainnet pool | ✅ HSKSwap testnet pool |
| Paper trading | ✅ | ✅ |
| On-chain writes | ❌ refused in code | ✅ optional |
| RiskVault deployment | post-hackathon only | ✅ deploy script |

The default UI is mainnet **read-only** for realistic pricing. The testnet
profile is for execution. Testnet tokens are sandbox units; the UI does not
pretend they are dollars.

### 9.2 Deploy RiskVault on HSK testnet

Full commands: [`docs/DEPLOY.md`](docs/DEPLOY.md).

```bash
cd contracts
export HSK_TESTNET_RPC=https://testnet.hsk.xyz
export AGENT_ADDRESS=0x...                  # testnet-only hot agent
export OWNER_ADDRESS=0x...                  # cold owner
export MAX_TRADES_PER_DAY=6
export COOLDOWN_SEC=60
export HSK_TESTNET_ROUTER=0xa6914e66690c6794244b5f66a09eaebf66254237
export TOKEN_A=0xca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf6   # WHSK
export TOKEN_B=0x98b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f   # test USDT (18 dec)
export MAX_TRADE_A=100000000000000000
export MAX_TRADE_B=100000000000000000000
export MAX_EXPOSURE_A=1000000000000000000
export MAX_EXPOSURE_B=0                       # 0 = unlimited quote token, so exits are not blocked

forge script script/DeployRiskVault.s.sol:DeployRiskVault \
  --rpc-url "$HSK_TESTNET_RPC" --account horizon-deployer --broadcast --slow -vv
```

The script reads **no private key**. Pass a Foundry keystore (`--account`) or a
CLI `--private-key` from your shell; never commit it. Fund the vault by
approving and calling `deposit` from the owner (see DEPLOY.md).

### 9.3 Migration to mainnet (winners only)

1. Switch RPC/chain to 177 and the addresses in `docs/HSK_FACTS.md`.
2. Deploy `RiskVault` with tiny caps; run one swap; verify the `Trade` event.
3. Raise caps only after the smoke test.
4. Re-run `node scripts/verify-chain.mjs` and save the JSON.
5. Keep the UI process keyless; sign with the owner/agent wallet externally.

`assertTestnetWritable` throws for chain 177 even if `ALLOW_MAINNET_WRITES=true`.
A mainnet release should be a reviewed code change, not a toggle.

---

## 10. Repository layout

```text
hsk/
├── src/
│   ├── constants.mjs            verified chain/DEX addresses
│   ├── config.mjs               env + policy loading
│   ├── agent.mjs                orchestrator, chat commands, receipts
│   ├── demo.mjs                 one-command offline demo
│   ├── demoScenario.mjs         deterministic 4-step scenario
│   ├── server.mjs               zero-dep HTTP + static UI server
│   ├── market/
│   │   ├── feeds.mjs            live + mock + simulated feeds
│   │   ├── hskSwap.mjs          V3 pool reader, QuoterV2, ABI codec
│   │   └── monitor.mjs          unit-aware fused snapshot + history
│   ├── signals/engine.mjs       momentum, mean reversion, spread
│   ├── risk/engine.mjs          the risk envelope (core)
│   ├── execution/
│   │   ├── paper.mjs            paper broker + mock CPMM DEX
│   │   └── onchain.mjs          unsigned router/vault transactions
│   ├── chat/parser.mjs          strict command parser
│   ├── backtest/                engine, metrics, CLI
│   └── util/                    math, time, HTTP helpers
├── ui/                          index.html, app.js, styles.css
├── contracts/
│   ├── src/RiskVault.sol
│   ├── src/mocks/               MockERC20, MockRouter
│   ├── test/RiskVault.t.sol     19 tests
│   ├── script/DeployRiskVault.s.sol
│   └── foundry.toml
├── test/                        48 Node tests
├── data/                        HSK + BTC 30d 4h datasets
├── docs/                        HSK_FACTS, DEPLOY, verification JSON
├── scripts/verify-chain.mjs     live read-only fact check
├── README.md
├── SUBMISSION.md
├── AI_USAGE.md
├── LICENSE
└── .env.example
```

---

## 11. Security and limitations

**Security properties**

- Paper is the default. The UI/server process holds no key.
- On-chain writes are refused above HSK testnet (133), in code.
- No arbitrary calls or calldata in `RiskVault`; only `exactInputSingle` through
  an allowlisted router, with an exact approval that is reset to zero.
- Agent cannot withdraw; owner can pause/kill and withdraw.
- Per-trade, exposure, daily-count and cooldown caps are enforced twice
  (off-chain and on-chain where configured).
- Stop-loss exits bypass a daily-loss pause but not a user pause/kill.
- Every decision is a JSON receipt; no fabricated tx hashes or balances.

**Known limitations**

- Long-only spot. No shorting, leverage, flash loans or multi-hop routing.
- One pool per profile; no MEV protection or private orderflow.
- Testnet liquidity is thin; test tokens are not dollars.
- Backtest uses 4h candles and simplified fills; it is not a tick-level simulator.
- The mainnet HSKSwap addresses come from the explorer + on-chain checks, not an
  official HSK docs page. Confirm with HSKSwap before mainnet deployment.
- `RiskVault` stop-loss/take-profit is off-chain by design; the vault enforces
  objective caps, not mark-to-market exits.
- The agent is deterministic, not an LLM. This is a feature for auditability;
  the "AI" is the autonomous decision loop, not a chat model guessing trades.

**Not financial advice.** Use testnet only. Never risk funds you cannot lose.

---

## 12. License

MIT — see [`LICENSE`](LICENSE).

Submission materials: [`SUBMISSION.md`](SUBMISSION.md) (track fit, form fields,
video shot list) and [`AI_USAGE.md`](AI_USAGE.md) (tools and verification).
