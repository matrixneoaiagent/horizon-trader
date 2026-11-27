# RiskVault

`RiskVault.sol` is the on-chain custody and policy layer for the agent.

- Owner deposits allowlisted ERC-20 tokens.
- Agent can only call `executeSwap` through an allowlisted router.
- Per-token per-trade cap, per-token exposure cap, max trades/day, cooldown.
- `pause()` is reversible; `kill()` is one-way. Owner can always withdraw.
- No arbitrary calls, no arbitrary calldata, exact approval reset to zero.

```bash
cd contracts
forge build
forge test -vv
```

Deploy on HSK testnet: see [`../docs/DEPLOY.md`](../docs/DEPLOY.md).

The stop-loss/take-profit and daily-loss checks live in the off-chain risk
engine because they need mark-to-market. The vault enforces the objective caps.
