import { chainProfile, dexConfig, HSK_MAINNET, HSK_TESTNET } from "./constants.mjs";

export const DEFAULT_POLICY = Object.freeze({
  perTradePct: 2,
  maxPositionPct: 20,
  maxGrossExposurePct: 50,
  maxDailyLossPct: 3,
  maxTradesPerDay: 6,
  cooldownSec: 60,
  stopLossPct: 1.5,
  takeProfitPct: 3,
  minConfidence: 0.55,
  maxSlippageBps: 50,
  maxPoolImpactPct: 1,
  staleFeedSec: 30
});

export const DEFAULT_AGENT = Object.freeze({
  startingCash: 10_000,
  assets: ["HSK", "BTC", "ETH", "SOL"],
  feeBps: 30,
  baseSlippageBps: 5
});

function num(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

export function policyFromEnv(env = process.env) {
  return {
    perTradePct: num(env.RISK_PER_TRADE_PCT, DEFAULT_POLICY.perTradePct),
    maxPositionPct: num(env.RISK_MAX_POSITION_PCT, DEFAULT_POLICY.maxPositionPct),
    maxGrossExposurePct: num(env.RISK_MAX_GROSS_EXPOSURE_PCT, DEFAULT_POLICY.maxGrossExposurePct),
    maxDailyLossPct: num(env.RISK_MAX_DAILY_LOSS_PCT, DEFAULT_POLICY.maxDailyLossPct),
    maxTradesPerDay: num(env.RISK_MAX_TRADES_PER_DAY, DEFAULT_POLICY.maxTradesPerDay),
    cooldownSec: num(env.RISK_COOLDOWN_SEC, DEFAULT_POLICY.cooldownSec),
    stopLossPct: num(env.RISK_STOP_LOSS_PCT, DEFAULT_POLICY.stopLossPct),
    takeProfitPct: num(env.RISK_TAKE_PROFIT_PCT, DEFAULT_POLICY.takeProfitPct),
    minConfidence: num(env.RISK_MIN_CONFIDENCE, DEFAULT_POLICY.minConfidence),
    maxSlippageBps: num(env.RISK_MAX_SLIPPAGE_BPS, DEFAULT_POLICY.maxSlippageBps),
    maxPoolImpactPct: num(env.RISK_MAX_POOL_IMPACT_PCT, DEFAULT_POLICY.maxPoolImpactPct),
    staleFeedSec: num(env.RISK_STALE_FEED_SEC, DEFAULT_POLICY.staleFeedSec)
  };
}

export function loadConfig(env = process.env) {
  const feedMode = String(env.FEED_MODE || "mock").toLowerCase();
  const chainName = String(env.CHAIN_PROFILE || "mainnet").toLowerCase();
  const chain = chainProfile(chainName);
  const executionMode = String(env.EXECUTION_MODE || "paper").toLowerCase();
  const assets = String(env.ASSETS || DEFAULT_AGENT.assets.join(","))
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  if (!["mock", "live"].includes(feedMode)) {
    throw new Error(`FEED_MODE must be mock or live, got "${feedMode}"`);
  }
  if (!["paper", "onchain"].includes(executionMode)) {
    throw new Error(`EXECUTION_MODE must be paper or onchain, got "${executionMode}"`);
  }
  if (executionMode === "onchain" && chain.chainId === HSK_MAINNET.chainId) {
    throw new Error(
      "Refusing on-chain execution against HSK mainnet. Horizon Trader only writes to HSK testnet (chain 133); mainnet support is read-only by design."
    );
  }
  if (!assets.length) throw new Error("ASSETS must contain at least one symbol");

  return {
    feedMode,
    chainName: chain.chainId === HSK_TESTNET.chainId ? "testnet" : "mainnet",
    chain,
    dex: dexConfig(chainName, env),
    executionMode,
    allowMainnetWrites: bool(env.ALLOW_MAINNET_WRITES, false),
    riskVaultAddress: env.RISK_VAULT_ADDRESS || null,
    startingCash: num(env.STARTING_CASH, DEFAULT_AGENT.startingCash),
    assets,
    feeBps: num(env.FEE_BPS, DEFAULT_AGENT.feeBps),
    baseSlippageBps: num(env.BASE_SLIPPAGE_BPS, DEFAULT_AGENT.baseSlippageBps),
    policy: policyFromEnv(env),
    port: num(env.PORT, 8787),
    host: env.HOST || "127.0.0.1",
    signerMode: env.SIGNER_MODE || "external"
  };
}

export function publicConfig(config) {
  return {
    feedMode: config.feedMode,
    chain: {
      name: config.chain.name,
      chainId: config.chain.chainId,
      rpc: config.chain.rpc,
      explorer: config.chain.explorer
    },
    executionMode: config.executionMode,
    assets: config.assets,
    startingCash: config.startingCash,
    riskVaultAddress: config.riskVaultAddress,
    policy: config.policy,
    hskswap: config.dex
  };
}
