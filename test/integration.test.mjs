import test from "node:test";
import assert from "node:assert/strict";
import { buildDemoScenario } from "../src/demoScenario.mjs";
import { MockPriceFeed } from "../src/market/feeds.mjs";
import { MarketMonitor, normalizeDexSnapshot } from "../src/market/monitor.mjs";
import { TradingAgent } from "../src/agent.mjs";
import { RiskEngine, DEFAULT_POLICY } from "../src/risk/engine.mjs";
import { PaperBroker } from "../src/execution/paper.mjs";
import { ManualClock, MINUTE } from "../src/util/time.mjs";
import { HSK_MAINNET, HSK_TESTNET } from "../src/constants.mjs";
import { HskSwapV3Adapter, assertTestnetWritable, decodeAddress, decodeString, formatUnits, parseUnits } from "../src/market/hskSwap.mjs";
import { OnchainExecutor, VAULT_SELECTORS } from "../src/execution/onchain.mjs";

function harness() {
  const scenario = buildDemoScenario();
  const clock = new ManualClock(scenario.start + 20 * 5 * MINUTE);
  const feed = new MockPriceFeed({ steps: scenario.steps, startTs: clock.now(), stepMs: 5 * MINUTE });
  const monitor = new MarketMonitor({ feed, assets: ["HSK", "BTC", "ETH", "SOL"] });
  const risk = new RiskEngine({
    policy: { ...DEFAULT_POLICY, maxTradesPerDay: 6, cooldownSec: 60, staleFeedSec: 300 },
    startingCash: 10_000,
    clock
  });
  const broker = new PaperBroker({ feeBps: 30, baseSlippageBps: 5, clock });
  const agent = new TradingAgent({
    feed,
    monitor,
    risk,
    broker,
    clock,
    assets: ["HSK", "BTC", "ETH", "SOL"],
    startingCash: 10_000,
    mode: "test",
    executionMode: "paper",
    chain: HSK_TESTNET
  });
  agent.seedHistory(scenario.history);
  risk.mark(scenario.history[scenario.history.length - 1].prices);
  return { scenario, clock, feed, monitor, risk, agent };
}

test("integration: valid signal -> fill -> over-risk rejection -> stop -> pause -> blocked", async () => {
  const { scenario, clock, agent, risk } = harness();

  const tick1 = await agent.tick();
  const valid = tick1.receipts.find((r) => r.type === "trade" && r.side === "buy");
  assert.ok(valid, "expected an approved momentum entry");
  assert.equal(valid.symbol, "HSK");
  assert.ok(valid.fill.qty > 0);
  assert.equal(risk.positions.size, 1);

  clock.set(scenario.steps[1].ts);
  await agent.refreshMarket();
  const overRisk = await agent.handleChat("buy 5000 HSK");
  assert.equal(overRisk.ok, true);
  assert.equal(overRisk.receipt.type, "risk_rejection");
  assert.ok(overRisk.receipt.reasons.some((r) => r.startsWith("PER_TRADE_CAP")));

  clock.set(scenario.steps[2].ts);
  const tick3 = await agent.tick();
  const stop = tick3.receipts.find((r) => r.type === "trade" && r.reason === "stop_loss");
  assert.ok(stop, "expected the stop-loss to close the position");
  assert.equal(stop.side, "sell");
  assert.ok(stop.realizedPnl < 0);
  assert.equal(risk.positions.size, 0);

  clock.set(scenario.steps[3].ts);
  const pause = await agent.handleChat("pause");
  assert.equal(pause.receipt.action, "pause");
  const tick4 = await agent.tick();
  const blocked = tick4.receipts.find(
    (r) => r.type === "risk_rejection" && r.reasons.some((x) => x.startsWith("PAUSED"))
  );
  assert.ok(blocked, "expected a paused signal rejection");
  assert.equal(agent.state().paused, true);
  assert.equal(agent.state().killed, false);
  assert.equal(agent.state().positions.length, 0);
});

test("integration: a policy change from chat is applied to the next order", async () => {
  const { scenario, clock, agent, risk } = harness();
  await agent.tick(); // opens a position and starts the cooldown
  clock.set(scenario.steps[1].ts);
  await agent.refreshMarket();
  const set = await agent.handleChat("set risk 1%");
  assert.equal(set.ok, true);
  assert.equal(risk.policy.perTradePct, 1);
  assert.equal(set.receipt.type, "policy_change");
  const result = await agent.handleChat("buy 5000 HSK");
  assert.equal(result.receipt.type, "risk_rejection");
  assert.ok(result.receipt.reasons.some((r) => r.startsWith("PER_TRADE_CAP")));
});

test("on-chain: SwapRouter02 calldata is encoded without a signer", () => {
  const adapter = new HskSwapV3Adapter({
    rpcUrl: "https://testnet.hsk.xyz",
    chainId: 133,
    router02: HSK_TESTNET.hskswap.router02,
    quoterV2: HSK_TESTNET.hskswap.quoterV2,
    pool: HSK_TESTNET.hskswap.poolWshkUsdt3000,
    fee: 3000
  });
  const tx = adapter.buildSwapTx({
    tokenIn: HSK_TESTNET.wshk,
    tokenOut: HSK_TESTNET.hskswap.testUsdt18,
    fee: 3000,
    recipient: "0x000000000000000000000000000000000000dEaD",
    amountIn: 10n ** 18n,
    minAmountOut: 1n
  });
  assert.equal(tx.chainId, 133);
  assert.equal(tx.to, HSK_TESTNET.hskswap.router02);
  assert.equal(tx.value, "0x0");
  assert.equal(tx.data.slice(0, 10), "0x04e45aaf");
  assert.ok(tx.data.length > 200);
});

test("on-chain: writes are testnet-only; mainnet is refused", () => {
  assert.equal(assertTestnetWritable({ chainId: 133 }), true);
  assert.throws(() => assertTestnetWritable({ chainId: 177 }), /Refusing to write/);
  assert.throws(() => assertTestnetWritable({ chainId: 1 }), /Refusing to write/);

  const adapter = new HskSwapV3Adapter({
    rpcUrl: "https://mainnet.hsk.xyz",
    chainId: 177,
    router02: HSK_MAINNET.hskswap.router02,
    quoterV2: HSK_MAINNET.hskswap.quoterV2,
    pool: HSK_MAINNET.hskswap.poolWshkUsdt3000,
    fee: 3000
  });
  const executor = new OnchainExecutor({ adapter, vaultAddress: "0x000000000000000000000000000000000000dEaD" });
  assert.throws(
    () =>
      executor.buildRouterSwap({
        tokenIn: HSK_MAINNET.wshk,
        tokenOut: HSK_MAINNET.usdt,
        fee: 3000,
        recipient: "0x000000000000000000000000000000000000dEaD",
        amountInRaw: 1n,
        minAmountOutRaw: 1n
      }),
    /Refusing to write/
  );
});

test("on-chain: RiskVault calldata uses the vault selector and configured address", async () => {
  const adapter = new HskSwapV3Adapter({
    rpcUrl: "https://testnet.hsk.xyz",
    chainId: 133,
    router02: HSK_TESTNET.hskswap.router02,
    quoterV2: HSK_TESTNET.hskswap.quoterV2,
    pool: HSK_TESTNET.hskswap.poolWshkUsdt3000,
    fee: 3000
  });
  const vault = "0x1111111111111111111111111111111111111111";
  const executor = new OnchainExecutor({ adapter, vaultAddress: vault });
  const tx = executor.buildVaultSwap({
    tokenIn: HSK_TESTNET.wshk,
    tokenOut: HSK_TESTNET.hskswap.testUsdt18,
    fee: 3000,
    amountInRaw: 1n,
    minAmountOutRaw: 1n
  });
  assert.equal(tx.to, vault);
  assert.equal(tx.data.slice(0, 10), VAULT_SELECTORS.executeSwap);
  await assert.rejects(() => executor.submitWithSigner({ tx, signer: null }), /signer/);
});

test("dex normalization: mainnet USDT is USD-like, testnet units are not", () => {
  const main = normalizeDexSnapshot({
    chainId: 177,
    token1: { symbol: "USDT" },
    price1Per0: 0.079,
    reserve0Human: 5_000_000,
    reserve1Human: 400_000
  });
  assert.equal(main.priceUsd, 0.079);
  assert.equal(main.unitIsUsd, true);

  const testnet = normalizeDexSnapshot({
    chainId: 133,
    token1: { symbol: "USDT" },
    price1Per0: 54.2,
    reserve0Human: 470,
    reserve1Human: 23_800
  });
  assert.equal(testnet.priceUsd, null);
  assert.equal(testnet.unitIsUsd, false);
});

test("abi helpers: units and string decoding", () => {
  assert.equal(parseUnits("1.5", 6), 1_500_000n);
  assert.equal(formatUnits(1_500_000n, 6), "1.5");
  const word = (hex) => hex.padStart(64, "0");
  const encoded = `0x${word("20")}${word("3")}${"48534b".padEnd(64, "0")}`;
  assert.equal(decodeString(encoded), "HSK");
  assert.equal(decodeAddress(`0x${"0".repeat(24)}${"ab".repeat(20)}`), `0x${"ab".repeat(20)}`);
});
