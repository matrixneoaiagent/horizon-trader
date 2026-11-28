# Horizon Trader

**An autonomous, risk-first AI trading agent for HSKSwap on HSK Chain.**

Built for the **HSK Chain Horizon Hackathon · Seoul — Track 1: AI Agent Trading**.

> Most trading agents are optimized for *doing*. Horizon Trader is optimized for
> *not doing something stupid*: every order passes an explicit risk envelope,
> every rejection has a reason, and the default mode cannot touch a wallet.

- Node.js **zero-dependency** agent (Node 20+), plain HTML/CSS/JS dashboard.
- Explainable signals: momentum, mean reversion and DEX-vs-reference spread.
- 13 checks on every signal buy (17 codes total): per-trade, position, gross,
  cash, daily loss, trades/day, cooldown, confidence, slippage, pool depth,
  feed age, duplicate signals and a one-way kill switch.
- Stop-loss **1.5%** / take-profit **3%** per position; a **3%** daily loss
  auto-pauses the desk.
- Paper trading by default; HSK testnet execution path; mainnet is read-only.
- `RiskVault.sol` enforces a subset of the caps on-chain (owner custody, agent
  can trade but cannot withdraw, pause/kill).
- Reproducible backtest on a committed HSK dataset.
- 48 Node tests + 19 Foundry tests, all passing.
- No private key, seed phrase, API secret or mainnet transaction in the repo.

## What you see in 30 seconds

![Horizon Trader dashboard: equity, positions, PnL, risk envelope, signals and the chat panel](docs/dashboard.png)

1. **Autonomous loop** — market monitor → explainable signal → risk gate → paper/testnet execution → JSON receipt.
2. **Hard risk boundary** — 2% per trade, 20% per position, 50% gross, 3% daily-loss auto-pause, 1.5% stop, 6 trades/day, 60 s cooldown, one-way kill switch.
3. **Chat you can audit** — `set risk 1%`, then `buy 5000 HSK` is rejected with the exact cap; `positions` and `pnl` answer live; `pause` blocks the next signal.
4. **On-chain backstop** — `RiskVault` on HSK testnet holds custody, caps the agent and lets the owner pause/kill. The agent cannot withdraw.
5. **Proof, not promises** — 48 Node + 19 Foundry tests, `DEMO PASS`, a reproducible 30-day backtest and a live read-only HSKSwap feed.

**Run it:** `node src/demo.mjs` (no install, no keys) · **Watch:** [1:41 demo](https://matrixneoaiagent.github.io/horizon-trader/video.html) · **Verify:** [§9](#9-judge-verification-copy-paste)

**Pitch deck:** [matrixneoaiagent.github.io/horizon-trader/pitch.html](https://matrixneoaiagent.github.io/horizon-trader/pitch.html) — six slides, keyboard navigation, print to PDF.

## What existed before this hackathon

| Item | Origin |
|---|---|
| Agent, risk engine, signals, paper broker, backtest, chat, UI, `RiskVault`, tests, docs | **New work**, written 2026-11-27 during the hackathon (first commit `7f2865c`; five commits total) |
| Node.js 24, Foundry 1.7.1, solc 0.8.24, `node:test` | Pre-existing open-source toolchain |
| `contracts/lib/forge-std` | Pre-existing MIT test library, vendored |
| HSK Chain, HSKSwap contracts and pools | Deployed by third parties; called read-only, or through an allowlisted router on testnet |
| CoinGecko / Binance / Coinbase price endpoints | Public APIs, no key or paid plan |
| `data/hsk-30d-4h.json`, `data/btc-30d-4h.json` | Public OHLC pulled on 2026-11-27 for the backtest |
| AI coding assistance | Disclosed in [AI_USAGE.md](AI_USAGE.md); there is no LLM in the trade path |

No copied project, private dataset or pre-built trading product was used.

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
dollars. See [§10](#10-hsk-integration-and-migration-path).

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

Defaults are deliberately conservative. Every check below is implemented in
`src/risk/engine.mjs`; the rejection column is the exact string returned in
`receipt.reasons[]` (values shown are from a real run at the stated policy).

A standard signal buy evaluates **13** of these checks; the live path adds
`SLIPPAGE` and `STALE_FEED` when the order carries an estimate or the snapshot
age, for **15**. Sell orders replace the buy-only caps with `NO_POSITION` and
`SELL_SIZE`. All 17 codes are listed.

| # | Check | Applies to | Default | Exact rejection text |
|---:|---|---|---|---|
| 1 | `VALID_ORDER` | all | side buy/sell, qty > 0, price > 0 | `VALID_ORDER: Order must have side buy/sell, positive qty and positive price` |
| 2 | `KILL_SWITCH` | all | armed off; one-way | `KILL_SWITCH: Kill switch is active: manual_kill` |
| 3 | `DAILY_LOSS` | all | **3%** of day-start equity | `DAILY_LOSS: Day PnL $-600 breached the $300 daily loss budget; trading paused` |
| 4 | `PAUSED` | all | running | `PAUSED: Trading is paused (manual); resume or investigate before opening risk` |
| 5 | `CONFIDENCE` | signal orders | **0.55** | `CONFIDENCE: Signal confidence 0.3 is below the 0.55 minimum` |
| 6 | `STALE_FEED` | when age supplied | **30 s** | `STALE_FEED: Market snapshot is 45s old; limit is 30s` |
| 7 | `PER_TRADE_CAP` | buys | **2%** of equity | `PER_TRADE_CAP: Order notional $408 exceeds the 2% per-trade cap ($200)` |
| 8 | `MAX_POSITION` | buys | **20%** of equity | `MAX_POSITION: Position in HSK would be $2099.89; cap is 20% of equity ($2000)` |
| 9 | `MAX_GROSS_EXPOSURE` | buys | **50%** of equity | `MAX_GROSS_EXPOSURE: Gross exposure would be $5095.84; cap is 50% ($5000)` |
| 10 | `CASH` | buys | available cash | `CASH: Order notional $195.84 exceeds cash $100` |
| 11 | `POOL_LIQUIDITY` | buys with depth | **1%** of pool depth | `POOL_LIQUIDITY: Order $195.84 vs pool depth $1000; max 1% = $10` |
| 12 | `SLIPPAGE` | buys with estimate | **50 bps** | `SLIPPAGE: Expected slippage 120 bps exceeds the 50 bps limit` |
| 13 | `NO_POSITION` | sells | long-only spot | `NO_POSITION: No HSK position to sell` |
| 14 | `SELL_SIZE` | sells | ≤ position | `SELL_SIZE: Sell qty 500 exceeds position 400` |
| 15 | `MAX_TRADES_PER_DAY` | non-emergency | **6** | `MAX_TRADES_PER_DAY: 6 of 6 trades used today` |
| 16 | `COOLDOWN` | non-emergency | **60 s** | `COOLDOWN: Cooldown active: 42s remaining` |
| 17 | `DUPLICATE_SIGNAL` | signal with id | one action per id | `DUPLICATE_SIGNAL: Signal sig:HSK:buy:1 was already acted on` |

Exit rules run on every mark, not only on new orders:

| Exit rule | Default | Receipt field |
|---|---:|---|
| Stop-loss | **1.5%** below average entry | `reason: "stop_loss"` |
| Take-profit | **3%** above average entry | `reason: "take_profit"` |
| Daily-loss auto-pause | **3%** of day-start equity | `pauseReason: "daily_loss_limit"` |

The on-chain `RiskVault` enforces the objective subset — per-token trade cap,
exposure cap, trades/day and cooldown — plus router/token allowlists, pause and
a one-way kill.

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
cd horizon-trader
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

## 9. Judge verification (copy-paste)

Five checks, no `npm install`, no wallet, no key. Node 20.11+; Foundry is only
needed for step 2.

### 9.1 Tests and demo

```bash
git clone https://github.com/matrixneoaiagent/horizon-trader
cd horizon-trader

node --test test/*.test.mjs     # expect: # tests 48 / # pass 48 / # fail 0
node src/demo.mjs | grep "DEMO PASS"   # expect: DEMO PASS
```

The demo is the product in miniature. Expected lines:

```text
RECEIPT {"type":"risk_rejection",...,"reasons":["PER_TRADE_CAP: Order notional $408 exceeds the 2% per-trade cap ($199.98)"]}
- PER_TRADE_CAP: Order notional $408 exceeds the 2% per-trade cap ($199.98)
RECEIPT {"type":"trade",...,"reason":"stop_loss","realizedPnl":-7.1437,...}
DEMO PASS
```

### 9.2 Contracts

```bash
cd contracts && forge test -vv
# expect: Suite result: ok. 19 passed; 0 failed; 0 skipped
```

### 9.3 Dashboard and chat

```bash
node src/server.mjs     # http://127.0.0.1:8787, mock feed, paper mode
curl -s -X POST localhost:8787/api/chat -H 'content-type: application/json' \
  -d '{"message":"set risk 1%"}'
curl -s -X POST localhost:8787/api/chat -H 'content-type: application/json' \
  -d '{"message":"buy 5000 HSK"}'
# expect: "Blocked by risk engine:\n- PER_TRADE_CAP: Order notional $408.09
#          exceeds the 1% per-trade cap ($100)"
```

### 9.4 Live HSK facts (read-only)

```bash
node scripts/verify-chain.mjs
# expect: mainnet chainId=177 ... testnet chainId=133 ... verdict: PASS
```

### 9.5 On-chain RiskVault (read-only, no key)

```bash
R=https://testnet.hsk.xyz
V=0x631007badace5d498e0f419fda6e9ea9e3e9ddc3
ROUTER=0xa6914e66690c6794244b5f66a09eaebf66254237
WHSK=0xca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf6
USDT=0x98b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f

cast chain-id --rpc-url $R                                   # 133
cast call $V "owner()(address)" --rpc-url $R                 # 0x23Bf...0749
cast call $V "agent()(address)" --rpc-url $R                 # 0xdbf0...e446
cast call $V "paused()(bool)" --rpc-url $R                   # false
cast call $V "killed()(bool)" --rpc-url $R                   # false
cast call $V "routerAllowed(address)(bool)" $ROUTER --rpc-url $R  # true
cast call $V "tokenAllowed(address)(bool)" $WHSK --rpc-url $R     # true
cast call $V "tokenAllowed(address)(bool)" $USDT --rpc-url $R     # true
cast call $V "maxTradesPerDay()(uint256)" --rpc-url $R       # 6
cast call $V "cooldown()(uint256)" --rpc-url $R              # 60
cast call $V "maxTradeAmount(address)(uint256)" $WHSK --rpc-url $R  # 100000000000000000 (0.1 WHSK)
cast call $V "maxExposure(address)(uint256)" $WHSK --rpc-url $R     # 1000000000000000000 (1 WHSK)
```

The full addresses, deploy tx and explorer link are in
[Live HSK testnet deployment](#live-hsk-testnet-deployment-2026-11-27) above.
These calls are read-only; nothing is signed and no gas is spent.

### 9.6 Brief-to-evidence map

| Brief requirement | Where to verify |
|---|---|
| Autonomous trading on a DEX | `src/agent.mjs` loop; HSKSwap V3 adapter in `src/market/hskSwap.mjs`; demo step 1 |
| Signals and arbitrage/spread | `src/signals/engine.mjs`; spread signal nets 30 bps fee + 5 bps slippage; `test/signals.test.mjs` |
| Strict risk controls and stop-loss | risk table in [§4.3](#43-risk-engine); demo steps 2–3; `test/risk.test.mjs` |
| Conversational UI with positions and PnL | dashboard `http://127.0.0.1:8787`; `status`, `positions`, `pnl` |
| Adjustable size, frequency, risk, assets | `set risk 2%`, `set max trades 6`, `set cooldown 60s`, `set assets HSK,BTC,ETH` |
| Testnet allowed | `RiskVault` live on chain 133; all writes refuse any other chain |
| Mainnet only if demo-selected | [§10.3](#103-migration-to-mainnet-winners-only) and `assertTestnetWritable` |

---

## 10. HSK integration and migration path

### 10.1 What runs where

| Layer | Mainnet (177) | Testnet (133) |
|---|---|---|
| Price/DEX reads | ✅ HSKSwap mainnet pool | ✅ HSKSwap testnet pool |
| Paper trading | ✅ | ✅ |
| On-chain writes | ❌ refused in code | ✅ optional |
| RiskVault deployment | post-hackathon only | ✅ deploy script |

The default UI is mainnet **read-only** for realistic pricing. The testnet
profile is for execution. Testnet tokens are sandbox units; the UI does not
pretend they are dollars.

### 10.2 Deploy RiskVault on HSK testnet

Full commands: [`docs/DEPLOY.md`](docs/DEPLOY.md).

```bash
cd contracts
export HSK_TESTNET_RPC=https://testnet.hsk.xyz
export AGENT_ADDRESS=0x...                  # testnet-only hot agent
export OWNER_ADDRESS=0x...                  # cold owner
export MAX_TRADES_PER_DAY=6
export COOLDOWN_SEC=60
export HSK_ROUTER=0xa6914e66690c6794244b5f66a09eaebf66254237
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

### 10.3 Migration to mainnet (winners only)

The hackathon requires a mainnet deployment only for teams selected for the demo
and for winners. Nothing here runs before that selection, and nothing in the
current build can write to mainnet.

**Measured cost.** The testnet deployment used **1,322,713 gas** (tx
`0xa9ea8b25…d747f`, status `true`). HSK mainnet charged a **500 gwei** base fee on
every block checked on 2026-11-28, so the same deployment costs:

| Item | Gas | Cost at 500 gwei |
|---|---:|---:|
| `RiskVault` deploy + 7 configuration calls | 1,322,713 (measured) | **0.6614 HSK** ≈ $0.05 |
| ERC-20 `approve` + `deposit` (estimate) | ~80,000 | ~0.04 HSK |
| First smoke-test swap (estimate) | ~150,000 | ~0.08 HSK |
| **Smoke-test total** | ~1.55M | **~0.78 HSK** ≈ $0.06 |
| Recommended deployer balance | — | **2–5 HSK** ≈ $0.16–0.40 |

At the 2026-11-28 HSK price of ~$0.08. The base fee is burned; set
`--priority-fee 1gwei` or a `maxFeePerGas` of 600 gwei for headroom.

**Exact steps.**

1. Create a **fresh mainnet** deployer (hardware wallet or Foundry keystore).
   Never reuse the testnet agent key.
2. Fund it with 2–5 HSK. The repository does not automate token purchases.
3. Export the mainnet addresses from `docs/HSK_FACTS.md`:

   ```bash
   export HSK_RPC=https://mainnet.hsk.xyz
   export AGENT_ADDRESS=0x...        # capped hot agent
   export OWNER_ADDRESS=0x...        # cold owner
   export HSK_ROUTER=0x2c16f75b95cf1390c328ab70e2cee7f4b80bd8f3   # HSKSwap
   export TOKEN_A=0xb210d2120d57b758ee163cffb43e73728c471cf1      # WHSK (18 dec)
   export TOKEN_B=0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029      # USDT (6 dec)
   export MAX_TRADE_A=100000000000000000        # 0.1 WHSK
   export MAX_TRADE_B=1000000                    # 1 USDT
   export MAX_EXPOSURE_A=1000000000000000000     # 1 WHSK
   export MAX_EXPOSURE_B=2000000                 # 2 USDT
   export MAX_TRADES_PER_DAY=6
   export COOLDOWN_SEC=60
   ```

4. Deploy with tiny caps:

   ```bash
   cd contracts
   forge script script/DeployRiskVault.s.sol:DeployRiskVault \
     --rpc-url "$HSK_RPC" --account horizon-mainnet --broadcast --slow -vv
   ```

5. Re-read the deployment with the same read-only calls as
   [§9.5](#95-on-chain-riskvault-read-only-no-key), pointed at
   `https://mainnet.hsk.xyz`. Confirm `owner`, `agent`, `routerAllowed`,
   `tokenAllowed` and every cap before funding it.
6. Owner approves the vault and deposits a **tiny** amount; make one swap and
   verify the `Trade` event on https://hsk.blockscout.com.
7. Raise caps only after that smoke test, then `node scripts/verify-chain.mjs`
   and save the JSON next to `docs/verification-2026-11-27.json`.
8. Keep the dashboard process keyless. Mainnet execution stays external
   (`SIGNER_MODE=external`).

`assertTestnetWritable` throws for chain 177 even if `ALLOW_MAINNET_WRITES=true`.
Enabling live mainnet execution is a reviewed code change with new tests, not a
configuration toggle. That is deliberate: the demo-selected deployment can use
the same audited vault while the agent's write path stays off.

---

## 11. Repository layout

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

## 12. Security and limitations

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

## 13. License

MIT — see [`LICENSE`](LICENSE).

Submission materials: [`SUBMISSION.md`](SUBMISSION.md) (track fit, form fields,
video shot list) and [`AI_USAGE.md`](AI_USAGE.md) (tools and verification).
