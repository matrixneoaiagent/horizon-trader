# AI usage

Horizon Trader was built during the HSK Chain Horizon Hackathon with AI coding
assistance. This file records what was generated, what was verified, and what
was deliberately kept out of the AI/automation loop.

## 1. Tools used

| Tool | Role |
|---|---|
| OpenCode agent (DeepSeek V4.1 Flash) | primary coding assistant: architecture, implementation, tests, docs, UI |
| Node.js 24.22.1 | runtime and built-in `node:test` runner |
| Foundry 1.7.1 / solc 0.8.24 | Solidity build and tests |
| HSK RPC (`mainnet.hsk.xyz`, `testnet.hsk.xyz`) | live chain-id, bytecode, pool and quote verification |
| HSK Blockscout API | contract discovery and ABI confirmation |
| CoinGecko / Binance / Coinbase public APIs | market data and the committed backtest snapshot |
| `cast` | read-only calls and ABI selector checks |

No paid API, private dataset, proprietary SDK or copied project was used. The
only vendored third-party code is `forge-std` (MIT) under
`contracts/lib/forge-std/`.

**Pre-existing before the hackathon:** Node.js, Foundry/solc, `node:test`,
`forge-std`, the HSK Chain and HSKSwap contracts/pools, and the public
CoinGecko/Binance/Coinbase endpoints. The agent, risk engine, signal engine,
paper broker, backtest, chat parser, server, UI, `RiskVault`, tests and docs were
written during the hackathon (first commit `7f2865c`, 2026-11-27). No code was
copied from another hackathon entry.

## 2. What the AI generated

- The Node ESM agent, market monitor, HSKSwap adapter, signal engine, risk
  engine, paper broker, backtest, chat parser, server and UI.
- The Foundry `RiskVault`, mock tokens/router, tests and deploy script.
- The test suites, README, submission copy, deployment guide and this file.
- The deterministic demo scenario and the synthetic simulator used by the
  dashboard.

## 3. What was verified, not assumed

- **Chain IDs**: live `eth_chainId` returned `0xb1` (177) and `0x85` (133).
- **HSKSwap contracts**: every address used in code was checked with
  `eth_getCode`, `factory()`, `WETH9()` and a QuoterV2 call. The mainnet router
  was found through Blockscout search, not invented. Evidence is in
  `docs/HSK_FACTS.md` and `docs/verification-2026-11-27.json`.
- **Pool units**: mainnet token1 is 6-decimal USDT; testnet token1 is 18-decimal
  test USDT/WHSK depending on the pool. The code does not assume a test token is
  $1.
- **Public feeds**: endpoint responses were checked live before being wired in.
- **Tests**: 48 Node tests and 19 Foundry tests pass locally; the demo prints
  `DEMO PASS`; the backtest is deterministic.
- **No fabricated chain evidence**: there is no fake tx hash, no fake balance
  and no claim that a mainnet deployment happened. Testnet deployment is left to
  the orchestrator with `docs/DEPLOY.md`.

## 4. What the AI did not do

- No private key, seed phrase, password or API secret was requested, stored or
  used.
- No mainnet transaction, deployment or signature was performed.
- No testnet transaction was performed during the build; the deploy path is
  documented and the contract path is covered by a mock-router test.
- No exchange account, KYC, CAPTCHA or platform submission was automated.
- No claim of profitability. The backtest section labels the sample window as a
  drawdown and reports a negative return.

## 5. Deliberate design choices

- **No LLM in the trading loop.** Signals are deterministic quant rules with
  numeric inputs. The conversational layer is a strict parser, not a free-form
  model that can invent an order. This makes the agent auditable and prevents
  prompt-injection-to-trade paths.
- **Paper default.** The web process has no signer. On-chain execution emits
  unsigned calldata for an external wallet/`cast` review.
- **Defence in depth.** Per-trade, exposure, daily-count and cooldown caps exist
  in the off-chain engine and, where configured, in `RiskVault`.
- **Honest units.** Testnet prices are labelled as test units; mainnet is
  read-only in this build.

## 6. Residual risk

AI-generated code can contain bugs. The tests cover the risk engine, signal
engine, parser, broker, integration path and vault, but this is not a formal
audit. A real deployment should get an independent review, a small-cap smoke
test and a key-management setup (hardware wallet or KMS) before any mainnet
funds are involved.

## 7. Reproduce the verification

```bash
cd horizon-trader
node --test test/*.test.mjs
node src/demo.mjs
node scripts/verify-chain.mjs
cd contracts && forge test -vv
```
