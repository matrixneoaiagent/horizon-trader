# HSK Chain facts — verified 2026-11-27

Everything below was checked against the official HSK docs and/or a live RPC.
The raw machine-readable snapshot is in
[`verification-2026-11-27.json`](verification-2026-11-27.json), produced by:

```bash
node scripts/verify-chain.mjs --json
```

No transaction was signed or sent during verification. Public addresses only.

## 1. Official sources

| Fact | Source |
|---|---|
| Hackathon tracks, prizes, deadline | https://dorahacks.io/hackathon/hskchainseoul/detail and `/tracks` |
| Testnet faucet rules | https://dorahacks.io/hackathon/hskchainseoul/testnet-faucet-&-tokens |
| Network info | https://docs.hashkeychain.net/docs/Build-on-HashKey-Chain/network-info |
| Token contracts | https://docs.hashkeychain.net/docs/Build-on-HashKey-Chain/Token-Contracts |
| Faucet docs | https://docs.hashkeychain.net/docs/Build-on-HashKey-Chain/Tools/Faucet |
| RPC / node docs | https://docs.hashkeychain.net/docs/Build-on-HashKey-Chain/RPC-Node-Provider |

Hackathon timing from the official page:

- Submission deadline: **2026-12-03 04:00 UTC** (13:00 KST / 12:00 SGT).
- Demo Day: **2026-12-05**, Seoul; online pitches allowed for selected teams.
- Winners: **2026-12-06**; prizes within 14 working days.
- Winners must deploy to **HSK Chain mainnet** to claim a prize.
- Track 1 (AI Agent Trading) prize pool: **6,000 USDT** (3,000 / 2,000 / 1,000).
- Submission needs a demo video and a Git link. Entries must be original and
  built/rebuilt during the hackathon.

## 2. Networks (live `eth_chainId`)

| Network | Chain ID | Hex | RPC | Explorer |
|---|---:|---|---|---|
| HSK Chain Mainnet | **177** | `0xb1` | `https://mainnet.hsk.xyz` | https://hsk.blockscout.com |
| HSK Chain Testnet | **133** | `0x85` | `https://testnet.hsk.xyz` | https://testnet-explorer.hskchain.net |

Raw check:

```bash
curl -s -X POST https://mainnet.hsk.xyz -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
# {"jsonrpc":"2.0","id":1,"result":"0xb1"}

curl -s -X POST https://testnet.hsk.xyz -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}'
# {"jsonrpc":"2.0","id":1,"result":"0x85"}
```

At verification time: mainnet block **30,733,139**, testnet block
**36,313,378**. Both RPCs answered `eth_getCode` and `eth_call`.

## 3. Faucet

- Official testnet faucet: **https://faucet.hsk.xyz/faucet**
- Hackathon page points to the same faucet: https://faucet.hsk.xyz/
- The faucet supplies testnet HSK for gas. It may have rate limits / a
  verification step. No paid faucet is used.
- Sepolia is allowed by the hackathon for testing; Circle's test USDC on
  Ethereum Sepolia is `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`
  (from the hackathon testnet page). HSK testnet is a separate network.
- This project never asks for a private key. The main agent funds/deploys from
  its own testnet wallet.

## 4. HSKSwap — mainnet (read-only in this repo)

HSKSwap is a Uniswap V3-style DEX. The mainnet addresses below were found via
the HSK Blockscout search (`/api/v2/search?q=SwapRouter02` / `QuoterV2`) and
then verified on-chain with `factory()`, `WETH9()`, `eth_getCode` and a live
QuoterV2 call. They are **not** listed on the HSK docs page, so treat the
explorer/on-chain check as the source of truth.

| Contract | Address |
|---|---|
| SwapRouter02 | `0x2c16f75b95cf1390c328ab70e2cee7f4b80bd8f3` |
| QuoterV2 | `0x1095a23a4812185344d9abd5143191d8a3a7e36f` |
| Factory | `0x972ca9d1662f5e029cd18327d29026532e84c742` |
| WHSK | `0xb210d2120d57b758ee163cffb43e73728c471cf1` |
| USDT (6 decimals) | `0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029` |
| WHSK/USDT 0.30% pool | `0x4ff515761864e7838b0adb8b5b2b8b7a068905dc` |

On-chain evidence:

```text
router.factory() = 0x972cA9D1662F5e029cD18327D29026532E84c742
router.WETH9()   = 0xB210D2120d57b758EE163cFfb43e73728c471Cf1
pool.token0()    = WHSK (18 decimals)
pool.token1()    = USDT (6 decimals)
pool.fee()       = 3000
pool liquidity   = 1475813786831558685
reserves         = 5,240,521.125054 WHSK / 415,807.79582 USDT
implied price    = 0.079358 USDT per WHSK
quote 1 WHSK     = 0.07912 USDT
```

A second verified `SwapRouter02` exists at
`0xe6e2b59dae40158c2a830d0093949f0f6d582546` with factory
`0x9e142529a6f236b7cd639fb13987cf9e8b3f6940`. It is **not** used here; the
address is recorded to avoid confusing it with HSKSwap.

There is also a second QuoterV2 with the same HSKSwap factory:
`0x603f70466fddbe3f238220b9a74fff419a2bbfdd`. Both returned the same quote.

## 5. HSKSwap — testnet (execution target)

Found through the testnet Blockscout factory `PoolCreated` logs, then verified
with `eth_getCode`, `eth_call` and QuoterV2.

| Contract | Address |
|---|---|
| SwapRouter02 | `0xa6914e66690c6794244b5f66a09eaebf66254237` |
| QuoterV2 | `0x5a850f9b26e01c0a10d0b3104e15f2bcd4889070` |
| Factory | `0x2dc2c21d1049f786c535bf9d45f999db5474f3a0` |
| WHSK | `0xca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf6` |
| Test USDT (18 decimals) | `0x98b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f` |
| WHSK/TestUSDT 0.30% pool | `0xc076fb478b77633736738579c7f48d2539604a50` |

On-chain evidence:

```text
router.factory() = 0x2dC2c21D1049F786C535bF9d45F999dB5474f3A0
router.WETH9()   = 0xCA8aAceEC5Db1e91B9Ed3a344bA026c4a2B3ebF6
pool.token0()    = Test USDT (18 decimals)
pool.token1()    = WHSK (18 decimals)
pool.fee()       = 3000
reserves         = 23,827.653854 TestUSDT / 469.785344 WHSK
implied price    = 54.2169 TestUSDT per WHSK
quote 1 WHSK     = 53.93 TestUSDT
```

**Testnet liquidity warning.** The deepest WHSK pool on testnet holds roughly
470 WHSK and 23,800 test-USDT. Two 6-decimal `tUSDT` pools also exist
(`0x56cd...` with `0xedac...`, and `0xe0f4...` with `0x721e...`), but they are
very shallow. Test tokens are sandbox units, **not** dollars. The UI labels
testnet prices with the pool's quote symbol and does not claim a USD value.

HSKSwap testnet is therefore **available**, so the documented Sepolia fallback is
not needed for this build. Sepolia remains a valid hackathon testing network,
but it would not exercise HSKSwap itself.

The repository therefore:

1. Uses HSKSwap mainnet **read-only** for realistic pricing.
2. Allows on-chain execution only on testnet (chain 133), with a small order.
3. Refuses mainnet writes in code (`assertTestnetWritable`).
4. Documents the mainnet migration as a post-hackathon step.

## 6. Public price feeds

| Asset | Source | Verified response |
|---|---|---|
| HSK | CoinGecko `hashkey-ecopoints` | `$0.079768`, 24h `+0.061%` |
| BTC | Binance `BTCUSDT` 24h ticker | `$59,818.95`, `-1.627%` |
| ETH | Binance `ETHUSDT` 24h ticker | `$1,667.46`, `-2.234%` |
| SOL | Binance `SOLUSDT` 24h ticker | `$72.05`, `+0.91%` |

Fallbacks: Coinbase spot for BTC/ETH/SOL if Binance fails. No API key is
required for these public endpoints.

## 7. What is not verified / open questions

- HSKSwap's mainnet addresses are not published in the HSK docs we read; they
  come from the explorer + on-chain calls. Confirm with the HSKSwap team before
  a mainnet deployment.
- Testnet token faucets for test-USDT/WHSK are not documented on the hackathon
  page. The safe path is to wrap faucet HSK into WHSK and swap only if the pool
  has enough depth; otherwise deploy a local mock router (as the tests do).
- The hackathon submission form fields are only visible after login. The exact
  field list in `SUBMISSION.md` is a best-effort template and should be checked
  on the form before submitting.
- No mainnet deployment, signature or transaction was performed.
