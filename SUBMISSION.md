# Submission — HSK Chain Horizon Hackathon · Seoul

**Track 1: AI Agent Trading**
**Project: Horizon Trader**
**Deadline: 2026-12-03 04:00 UTC** (13:00 KST / 12:00 SGT)

This file is the submission packet for the orchestrator. It contains the track
fit, copy-paste form fields, a 2–3 minute video shot list, the exact recording
commands, and pre-submit checks. Placeholders are marked `<...>`; do not submit
a placeholder.

---

## 1. Track fit (official brief → implementation)

| Brief requirement | Horizon Trader |
|---|---|
| Build an AI agent for automated trading on a DEX such as HSKSwap | Autonomous agent loop in `src/agent.mjs`; HSKSwap V3 adapter; paper + optional testnet execution |
| Monitor markets | Public feeds (HSK, BTC, ETH, SOL) + HSKSwap pool `slot0`, reserves, QuoterV2 quote |
| Analyze on-chain data | Pool mid, depth, quote impact, unit-aware normalization |
| Identify signals and execute autonomously | Momentum, mean reversion and DEX/reference spread; sized orders; one action per tick |
| Spot arbitrage and spread opportunities in real time | Spread detector nets 30 bps fee + 5 bps slippage; circuit-breaker above 8%; explains net edge |
| Aim for sustained profitability | Backtest harness and risk-first policy; no profitability claim (sample window is a drawdown) |
| Strict risk controls and stop-loss | 13 pre-trade checks, 2% per-trade cap, 20% position cap, 3% daily loss auto-pause, 1.5% stop, 3% target, 6 trades/day, 60s cooldown, kill switch |
| Conversational interface with live positions/PnL and adjustable size/frequency/risk/assets | Chat commands + dashboard: `status`, `positions`, `pnl`, `set risk 2%`, `set max trades`, `set assets`, `pause`, `resume`, `stop` |
| Build on HSK Chain | HSK mainnet 177 read-only quotes; HSK testnet 133 execution path; `RiskVault` deploy script; mainnet migration path |
| Demo video + Git link | `https://matrixneoaiagent.github.io/horizon-trader/video.html` and `https://github.com/matrixneoaiagent/horizon-trader` |

Bonus-aligned details:

- HSKSwap is the named DEX in the brief; we use its live mainnet pool and its
  testnet deployment, not a generic fork.
- On-chain `RiskVault` adds a second enforcement layer: the agent can trade but
  cannot withdraw, and every order is capped by token, exposure, trades/day and
  cooldown.
- The UI is a real, working dashboard (no build step), not a mockup.
- Every rejection is auditable JSON with a reason code and the exact limit.

---

## 2. Form fields

DoraHacks forms change; check the live form after login. The following is the
intended value for each standard field.

### Project name

```text
Horizon Trader
```

### Tagline / one-liner

```text
A risk-first autonomous trading agent for HSKSwap: explainable signals, hard caps, stop-loss and a kill switch.
```

### Track

```text
AI Agent Trading
```

### Short description (≤ 300 characters)

```text
Horizon Trader is an autonomous HSKSwap trading agent with explainable momentum, mean-reversion and spread signals, a 13-check risk envelope, stop-loss/take-profit, daily-loss auto-pause, a kill switch, and a chat dashboard for live PnL and risk controls.
```

### Long description

```markdown
Horizon Trader is a risk-first autonomous trading agent for HSKSwap on HSK Chain.

The problem: autonomous agents can send an oversized order or ignore a stop in
milliseconds. The hackathon brief asks for strict risk controls, stop-loss rules
and a conversational interface. We made risk the core of the product.

How it works:
1. Market monitor: public feeds for HSK, BTC, ETH and SOL; HSKSwap V3 pool mid,
   reserves, depth and QuoterV2 quotes over JSON-RPC.
2. Signal engine: momentum (5/20 SMA), mean reversion (20-period z-score) and a
   DEX-vs-reference spread detector that nets fees and slippage. Every signal
   returns why, inputs, confidence and TTL.
3. Risk engine: per-trade cap (2% of equity), max position (20%), max gross
   exposure (50%), max daily loss (3%, auto-pause), stop-loss (1.5%), take-profit
   (3%), max trades/day (6), cooldown (60s), min confidence, max slippage, pool
   impact, stale-feed and duplicate-signal checks. Rejections include the exact
   failed check and limit.
4. Execution: paper trading by default (30 bps fee + slippage/impact); an
   on-chain adapter emits unsigned HSKSwap SwapRouter02 or RiskVault calldata.
   The agent never holds a key in the web process. Mainnet writes are refused in
   code; testnet (chain 133) is the only write target.
5. RiskVault.sol: owner custody; agent can only swap through an allowlisted
   router within per-token caps, exposure caps, daily trade count and cooldown;
   pause is reversible, kill is one-way; the agent cannot withdraw.
6. UI: a zero-build dashboard with equity/PnL, positions, stops/targets, risk
   meters, explainable signals, JSON receipts and a chat panel (`status`,
   `positions`, `pnl`, `set risk 2%`, `buy 500 HSK`, `pause`, `stop`).

Verification: 48 Node tests and 19 Foundry tests pass; a one-command offline
demo prints a valid trade, an over-risk rejection, a stop-loss and a paused
signal; a committed 30-day HSK dataset reproduces the backtest. In that
drawdown sample the agent lost 0.08% while buy-and-hold lost 9.31%, illustrating
capital preservation rather than a profitability claim.

HSK integration: live mainnet chain id 177 and testnet 133 verified by RPC;
HSKSwap mainnet and testnet routers/pools verified by bytecode and quotes.
Winners must deploy to mainnet after the hackathon; the migration path is
documented. Testnet tokens are labelled as sandbox units, never as dollars.
```

### GitHub / Git link

```text
https://github.com/matrixneoaiagent/horizon-trader
```

Use a public repository. The code is MIT. Do not include `.env`, keys,
`contracts/out/`, `contracts/cache/` or `contracts/broadcast/`.

### Demo video

```text
https://matrixneoaiagent.github.io/horizon-trader/video.html
```

2–3 minutes, 1080p, own voice or clear captions. See §3.

### Live demo (optional)

```text
https://matrixneoaiagent.github.io/horizon-trader/video.html
```

Only if the dashboard is hosted. The server has no auth; use a temporary public
instance behind a reverse proxy and do not expose a signer. A recorded video is
sufficient if hosting is not ready.

### Deployed contract (testnet)

```text
0x631007badace5d498e0f419fda6e9ea9e3e9ddc3
```

Only fill this after the orchestrator deploys and verifies the contract on
https://testnet-explorer.hskchain.net. Do not invent an address. If deployment
is not ready at submission time, omit the field and link the deploy script +
Foundry test evidence instead. The hackathon requires mainnet deployment only
for winning teams, after judging.

### Team

```text
<NAME / HANDLE>
```

### Logo

Use `ui/favicon.svg` or export a 512×512 PNG from it. Keep the dark background
and the cyan/green mark.

### Additional information

```text
Zero-dependency Node.js agent (no npm install), Foundry contracts, plain HTML/JS UI.
No private keys or mainnet transactions are included. Mainnet is read-only by design; testnet writes are guarded by chain id 133.
The backtest is a capital-preservation stress test, not a profitability claim.
```

---

## 3. Video shot list (2:35 target)

Record at 1920×1080, browser zoom 110–125%, terminal font ≥ 16px. Close
notifications. Never show a private key, seed phrase, `.env`, wallet QR or
personal email. If a wallet address appears, it is a public testnet address.

| Time | Screen | Action / narration |
|---|---|---|
| 0:00–0:12 | Title card / dashboard hero | "Autonomous trading is easy to demo and hard to trust. Horizon Trader is a risk-first agent for HSKSwap." |
| 0:12–0:30 | `README.md` architecture diagram | Explain the four layers: market monitor, explainable signals, risk engine, execution. "The LLM is not in the trade path; the agent is deterministic and auditable." |
| 0:30–0:55 | Dashboard | Point at equity, PnL, exposure, drawdown, risk state. "Every number is live from the paper engine." |
| 0:55–1:15 | Signal panel | Show a momentum signal and its `why` line. "The agent tells you the inputs, not just the direction." |
| 1:15–1:40 | Chat: `status`, `set risk 1%`, `buy 5000 HSK` | Show the over-risk rejection with the exact `PER_TRADE_CAP` dollar limit. "The chat cannot bypass risk." |
| 1:40–2:00 | Terminal: `node src/demo.mjs` | Show the valid trade receipt and the stop-loss receipt. "A stop is a first-class action, not an afterthought." |
| 2:00–2:15 | Chat: `pause`; next signal rejected | "Pause is immediate. The kill switch is one-way." |
| 2:15–2:30 | Explorer / Foundry test output | Show the testnet `RiskVault` address and the `Trade` event if deployed; otherwise show `forge test -vv` with 19 passing and the deploy script. "The vault caps the agent on-chain; the agent cannot withdraw." |
| 2:30–2:45 | Backtest + architecture footer | "In a 9.3% HSK drawdown the risk envelope lost 0.08%. That is capital preservation, not a profit promise. Mainnet is read-only in this build; the migration path is documented." |

### Narration beats (short)

1. **Hook**: agents are fast; risk controls are usually an afterthought.
2. **Product**: explainable signals + hard caps + chat.
3. **Proof**: over-risk rejection, stop-loss, pause.
4. **HSK**: live HSKSwap pool, testnet vault, mainnet migration.
5. **Honesty**: paper by default, no keys, backtest is a stress test.

---

## 4. Recording commands

Use a clean terminal in `/tmp/opencode/hsk`.

```bash
# 1) Tests (show all green)
node --test test/*.test.mjs
cd contracts && forge test -vv && cd ..

# 2) One-command demo (the core 20 seconds)
node src/demo.mjs

# 3) Dashboard (second terminal or before recording)
FEED_MODE=mock PORT=8787 node src/server.mjs
# open http://127.0.0.1:8787

# 4) Backtest
node src/backtest/run.mjs --data data/hsk-30d-4h.json

# 5) Live fact check (optional B-roll)
node scripts/verify-chain.mjs
```

Suggested chat sequence on camera:

```text
status
set risk 1%
buy 5000 HSK
positions
pause
resume
```

The over-risk amount ($408 at ~$0.0816) exceeds the 1% cap ($100) after
`set risk 1%`, so the rejection is unambiguous. The demo's own scenario uses 2%
and a $408 order; both are valid demonstrations.

---

## 5. Judge checklist

- [ ] Original work built during the hackathon (this repo, no copied project).
- [ ] Built on HSK Chain: mainnet 177 read-only quotes; testnet 133 execution.
- [ ] Uses HSKSwap, the DEX named in the brief.
- [ ] Autonomous loop: monitor → signal → risk → execute → receipt.
- [ ] Explainable signals with inputs and confidence.
- [ ] Strict risk controls: per-trade, position, gross, daily loss, stops,
      trade count, cooldown, kill switch.
- [ ] Conversational UI adjusts size/frequency/risk/assets and shows live PnL.
- [ ] On-chain enforcement layer (`RiskVault`) with pause/kill.
- [ ] Reproducible backtest with metrics.
- [ ] Tests pass (48 Node + 19 Foundry).
- [ ] Demo video and Git link submitted before 2026-12-03 04:00 UTC.
- [ ] No private keys, no mainnet transactions, no fake tx hashes.
- [ ] Mainnet migration path documented for the winners' requirement.

---

## 6. Pre-submit checks

```bash
cd /tmp/opencode/hsk

# No secrets tracked
git grep -nE "PRIVATE_KEY=|MNEMONIC|SEED_PHRASE|API_KEY=|BEGIN (RSA|OPENSSH|EC) PRIVATE" || true

# Tests
node --test test/*.test.mjs
(cd contracts && forge test -vv)

# Demo must print DEMO PASS
node src/demo.mjs --json | grep -q '"demo": "PASS"'

# No build artifacts or env files tracked
git status --short
```

Repository hygiene:

- Public GitHub repo, MIT license, README at the root.
- No `.env`, `contracts/out/`, `contracts/cache/`, `contracts/broadcast/`.
- If a testnet contract is deployed, add its address + explorer link to the
  README and the submission form.
- If the UI is hosted, use a fresh instance and a read-only/paper configuration;
  never put a signer on the public host.

---

## 7. What not to claim

- Do not claim mainnet deployment. It has not happened.
- Do not claim a testnet transaction unless the explorer shows it.
- Do not claim the backtest is profitable. It is a drawdown stress test
  (−0.08% vs −9.31% buy-and-hold).
- Do not call test USDT "USD". The UI labels test units.
- Do not claim an LLM makes the trading decisions. The execution loop is
  deterministic; AI assistance built the code, and the conversational layer is a
  parser.

---

## 8. Blockers / handoff

The main agent (orchestrator) still needs to:

1. Push the repo to a public Git host and put the URL in `https://github.com/matrixneoaiagent/horizon-trader`.
2. Optionally deploy `RiskVault` on HSK testnet with `docs/DEPLOY.md`; record the
   address and explorer link.
3. Record and upload the 2–3 minute video; put the URL in `https://matrixneoaiagent.github.io/horizon-trader/video.html`.
4. Fill the DoraHacks form and submit before **2026-12-03 04:00 UTC**.
5. For a winning entry, execute the mainnet migration checklist after the
   hackathon.

No private key, seed phrase or mainnet transaction is required for any of the
repository work above.
