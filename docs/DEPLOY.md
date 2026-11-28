# Deploy and run

Everything here is testnet-only unless explicitly marked "post-hackathon". The
repository never stores a private key, seed phrase or API secret.

The current testnet instance was deployed on 2026-11-27 at
`0x631007badace5d498e0f419fda6e9ea9e3e9ddc3` (tx
`0xa9ea8b2578a3117a656ad9fe1ab24eb307d9f063904c91876b454648d95d747f`); this
guide reproduces it. Mainnet uses the same script with `HSK_ROUTER` and the
addresses in README §10.3, only after demo selection.

## 0. Prerequisites

- Node.js **>= 20.11** (tested on 24.22.1). No npm install is required.
- Foundry (`forge`, `cast`, `anvil`) 1.7.x. This repo was tested with
  Foundry 1.7.1-dev (`forge --version`).
- A dedicated **HSK testnet** wallet funded from https://faucet.hsk.xyz/faucet.
  Do not reuse a mainnet wallet.
- Public RPC: `https://testnet.hsk.xyz` (chain id 133).

## 1. Local demo (no network, no keys)

```bash
cd horizon-trader
node src/demo.mjs
```

Expected: `DEMO PASS`, with JSON receipts for the approved trade, the
`PER_TRADE_CAP` rejection, the stop-loss and the paused signal.

Run the test suites:

```bash
node --test test/*.test.mjs          # 48 tests
cd contracts && forge test -vv       # 19 tests (uses a mock router)
```

## 2. Dashboard (local)

```bash
cd horizon-trader
FEED_MODE=mock PORT=8787 node src/server.mjs
# open http://127.0.0.1:8787
```

The dashboard binds to `127.0.0.1` by default. For a public demo, put it behind
Caddy/nginx or set `HOST=0.0.0.0` and a firewall rule; the server has no auth and
is intended for a public demo, not for custody.

Live read-only mode (public feeds + HSKSwap mainnet quote, no writes):

```bash
FEED_MODE=live CHAIN_PROFILE=mainnet PORT=8787 node src/server.mjs
```

Live data is fetched from CoinGecko/Binance and the HSK mainnet pool. If the
network is unavailable, the server falls back to the simulator and shows a
banner.

## 3. Deploy RiskVault on HSK testnet

### 3.1 Create a Foundry keystore (recommended)

```bash
cast wallet import horizon-deployer --interactive
# paste the testnet-only private key when prompted; it is encrypted locally
```

Alternatively pass `--private-key "$TESTNET_PRIVATE_KEY"` on the command line.
Do not write the key into `.env` or the repository.

### 3.2 Set public deployment variables

```bash
cd horizon-trader/contracts

export HSK_TESTNET_RPC=https://testnet.hsk.xyz
export AGENT_ADDRESS=0x...            # hot agent address (testnet only)
export OWNER_ADDRESS=0x...            # cold owner address
export MAX_TRADES_PER_DAY=6
export COOLDOWN_SEC=60

# Verified HSKSwap testnet router (see docs/HSK_FACTS.md)
export HSK_ROUTER=0xa6914e66690c6794244b5f66a09eaebf66254237

# Token A = WHSK, Token B = 18-decimal test USDT (the deepest pool)
export TOKEN_A=0xca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf6
export TOKEN_B=0x98b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f

# Raw units! WHSK has 18 decimals; test USDT has 18 decimals on this pool.
# 0.1 WHSK  = 100000000000000000
# 100 USDT  = 100000000000000000000
export MAX_TRADE_A=100000000000000000
export MAX_TRADE_B=100000000000000000000
export MAX_EXPOSURE_A=1000000000000000000     # 1 WHSK
export MAX_EXPOSURE_B=0                       # 0 = unlimited for the quote token, so exits are not blocked
```

The caps are deliberately tiny for the first testnet run. `MAX_EXPOSURE_B=0`
means unlimited exposure for the quote token; a finite base-token cap can block
sells once the vault already holds the base. The per-trade cap still limits each
order. Raise caps only after the smoke test.

### 3.3 Simulate, then broadcast

```bash
forge script script/DeployRiskVault.s.sol:DeployRiskVault \
  --rpc-url "$HSK_TESTNET_RPC" \
  --account horizon-deployer \
  -vv

# If the simulation is clean:
forge script script/DeployRiskVault.s.sol:DeployRiskVault \
  --rpc-url "$HSK_TESTNET_RPC" \
  --account horizon-deployer \
  --broadcast \
  --slow \
  -vv
```

Record the printed `RiskVault deployed:` address. Export it:

```bash
export RISK_VAULT_ADDRESS=0x...
```

### 3.4 Verify the source (Blockscout)

Foundry's Blockscout verifier is supported by current Blockscout releases:

```bash
forge verify-contract "$RISK_VAULT_ADDRESS" src/RiskVault.sol:RiskVault \
  --chain-id 133 \
  --verifier blockscout \
  --verifier-url https://testnet-explorer.hskchain.net/api/ \
  --constructor-args $(cast abi-encode "constructor(address,address,uint256,uint256)" \
      "$OWNER_ADDRESS" "$AGENT_ADDRESS" "$MAX_TRADES_PER_DAY" "$COOLDOWN_SEC")
```

If the explorer rejects the API verification, use the explorer's "Verify &
Publish" form and paste the standard-JSON input from
`contracts/out/RiskVault.sol/RiskVault.json`. Do not claim verification until
the explorer shows the source.

### 3.5 Fund the vault with test tokens

The owner must approve the vault, then call `deposit`. Example with `cast` and
the Foundry keystore:

```bash
VAULT=$RISK_VAULT_ADDRESS
AMOUNT=100000000000000000   # 0.1 WHSK

cast send "$TOKEN_A" "approve(address,uint256)" "$VAULT" "$AMOUNT" \
  --rpc-url "$HSK_TESTNET_RPC" --account horizon-deployer

cast send "$VAULT" "deposit(address,uint256)" "$TOKEN_A" "$AMOUNT" \
  --rpc-url "$HSK_TESTNET_RPC" --account horizon-deployer

cast call "$TOKEN_A" "balanceOf(address)(uint256)" "$VAULT" --rpc-url "$HSK_TESTNET_RPC"
```

For test USDT, repeat with `TOKEN_B`. The vault's `deposit` requires the token to
be allowlisted; the deploy script already allowlists both.

### 3.6 Smoke-test one agent swap

The Node adapter builds unsigned calldata; the orchestrator can inspect it and
then send it with `cast` from the **agent** key. First get a quote and calldata:

```bash
cd horizon-trader
CHAIN_PROFILE=testnet EXECUTION_MODE=paper node - <<'NODE'
import { HskSwapV3Adapter } from "./src/market/hskSwap.mjs";
import { OnchainExecutor } from "./src/execution/onchain.mjs";
import { HSK_TESTNET } from "./src/constants.mjs";
const adapter = new HskSwapV3Adapter({
  rpcUrl: HSK_TESTNET.rpc, chainId: 133,
  router02: HSK_TESTNET.hskswap.router02,
  quoterV2: HSK_TESTNET.hskswap.quoterV2,
  pool: HSK_TESTNET.hskswap.poolWshkUsdt3000, fee: 3000
});
const ex = new OnchainExecutor({ adapter, vaultAddress: process.env.RISK_VAULT_ADDRESS });
const out = await ex.preflight({
  tokenIn: HSK_TESTNET.wshk,
  tokenOut: HSK_TESTNET.hskswap.testUsdt18,
  amountIn: "0.01", fee: 3000, slippageBps: 100, useVault: true
});
console.log(JSON.stringify(out, null, 2));
NODE
```

Then send the vault call from the agent address (the agent role must equal
`AGENT_ADDRESS`):

```bash
cast send "$RISK_VAULT_ADDRESS" \
  "executeSwap(address,address,address,uint24,uint256,uint256,uint160)" \
  "$HSK_ROUTER" "$TOKEN_A" "$TOKEN_B" 3000 \
  <AMOUNT_IN_RAW> <MIN_OUT_RAW> 0 \
  --rpc-url "$HSK_TESTNET_RPC" --account horizon-agent
```

A successful swap emits `Trade` and increments `tradesToday`. If the pool is too
shallow for even 0.01 WHSK, do not force it; the Foundry mock-router tests cover
the contract path and the demo covers the strategy path. Never fake a tx hash.

### 3.7 Pause / kill

```bash
cast send "$RISK_VAULT_ADDRESS" "pause()" --rpc-url "$HSK_TESTNET_RPC" --account horizon-owner
cast send "$RISK_VAULT_ADDRESS" "kill()"  --rpc-url "$HSK_TESTNET_RPC" --account horizon-owner
```

`kill()` is one-way. The owner can still `withdraw` after a kill.

## 4. Run the agent against the deployed vault

The UI/agent defaults to paper. For an on-chain test, set:

```bash
export EXECUTION_MODE=onchain
export CHAIN_PROFILE=testnet
export RISK_VAULT_ADDRESS=0x...
export HSK_TESTNET_RPC=https://testnet.hsk.xyz
```

The current `OnchainExecutor` emits unsigned transactions, exposes
`submitWithSigner(tx, signer)` for an external signer, and keeps the UI in paper
mode. Wiring a key into the web process is intentionally out of scope. The
orchestrator signs with `cast`/a wallet after reviewing the preflight JSON. This
is a safety feature, not a missing feature: an internet-facing UI process should
not hold a key.

## 5. Post-hackathon mainnet migration (winning teams only)

The hackathon requires winners to deploy on HSK Chain mainnet. The migration is
small but must be deliberate:

1. Replace the testnet RPC with `https://mainnet.hsk.xyz` and chain id **177**.
2. Replace HSKSwap testnet addresses with the verified mainnet ones in
   `docs/HSK_FACTS.md` (router `0x2c16...`, quoter `0x1095...`, WHSK
   `0xb210...`, USDT `0xf1b5...`, pool `0x4ff5...`).
3. Deploy `RiskVault` with a mainnet owner/agent and **tiny** caps first.
4. Fund it with a small amount of HSK/USDT; run one swap; verify the `Trade`
   event and balances.
5. Only then raise caps. Keep the off-chain risk engine's per-trade, daily-loss
   and kill-switch limits lower than the on-chain caps.
6. Re-run `node scripts/verify-chain.mjs` against mainnet and save the JSON.
7. Update the UI's chain badge and the submission links.

The code refuses mainnet writes unless `ALLOW_MAINNET_WRITES=true`, and even
then `assertTestnetWritable` throws by design. A mainnet release should be a
reviewed code change, not an environment toggle.

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| `EADDRINUSE` on 8787 | `PORT=8799 node src/server.mjs` |
| `All public price sources failed` | Use `FEED_MODE=mock`, or check network; the server falls back automatically. |
| `Refusing to write to chain 177` | Expected. Mainnet is read-only in this build. |
| `TradeCapExceeded` | `maxTradeAmount[tokenIn]` is in raw units; raise it with `setMaxTradeAmount`. |
| `CooldownActive` | Wait `cooldown` seconds or lower it with `setLimits`. |
| `SlippageExceeded` | Increase `minAmountOut` tolerance or reduce size; check pool depth. |
