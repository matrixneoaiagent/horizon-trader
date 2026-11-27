import { LivePriceFeed, SimulatedFeed } from "./market/feeds.mjs";
import { MarketMonitor } from "./market/monitor.mjs";
import { HskSwapV3Adapter } from "./market/hskSwap.mjs";
import { RiskEngine } from "./risk/engine.mjs";
import { PaperBroker } from "./execution/paper.mjs";
import { TradingAgent } from "./agent.mjs";
import { SystemClock } from "./util/time.mjs";

export function simulatedRuntime(config, error = null) {
  const feed = new SimulatedFeed({ seed: 42 });
  const monitor = new MarketMonitor({ feed, assets: config.assets });
  monitor.seedHistory(feed.historyFor("HSK").length ? feed.history : []);
  const clock = new SystemClock();
  const risk = new RiskEngine({
    policy: { ...config.policy, staleFeedSec: 60 },
    startingCash: config.startingCash,
    clock
  });
  const broker = new PaperBroker({ feeBps: config.feeBps, baseSlippageBps: config.baseSlippageBps, clock });
  const agent = new TradingAgent({
    feed,
    monitor,
    risk,
    broker,
    clock,
    assets: config.assets,
    startingCash: config.startingCash,
    mode: "mock",
    executionMode: "paper",
    chain: config.chain
  });
  return { agent, feed, monitor, config, mode: "mock", error };
}

export async function liveRuntime(config) {
  const feed = new LivePriceFeed({ assets: config.assets });
  const adapter = new HskSwapV3Adapter({
    rpcUrl: config.dex.rpc,
    chainId: config.chain.chainId,
    router02: config.dex.router02,
    quoterV2: config.dex.quoterV2,
    pool: config.dex.pool,
    fee: 3000
  });
  const monitor = new MarketMonitor({ feed, dexAdapter: adapter, assets: config.assets });
  const clock = new SystemClock();
  const risk = new RiskEngine({
    policy: { ...config.policy, staleFeedSec: 120 },
    startingCash: config.startingCash,
    clock
  });
  const broker = new PaperBroker({ feeBps: config.feeBps, baseSlippageBps: config.baseSlippageBps, clock });
  const agent = new TradingAgent({
    feed,
    monitor,
    risk,
    broker,
    clock,
    assets: config.assets,
    startingCash: config.startingCash,
    mode: "live",
    executionMode: "paper",
    chain: config.chain
  });
  await agent.refreshMarket();
  return { agent, feed, monitor, adapter, config, mode: "live", error: null };
}

export async function buildRuntime(config, { onFallback = null } = {}) {
  if (config.feedMode === "live") {
    try {
      return await liveRuntime(config);
    } catch (error) {
      if (onFallback) onFallback(error);
      return simulatedRuntime(config, `Live feed failed: ${error.message}`);
    }
  }
  return simulatedRuntime(config);
}
