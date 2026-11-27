#!/usr/bin/env node
/**
 * Read-only fact check for the HSK integration.
 *
 *   node scripts/verify-chain.mjs
 *   node scripts/verify-chain.mjs --json
 *
 * Verifies chain ids, contract bytecode, pool tokens, a live quote and the
 * public price feeds. Never signs or sends a transaction.
 */
import { HSK_MAINNET, HSK_TESTNET } from "../src/constants.mjs";
import { HskSwapV3Adapter, JsonRpcClient } from "../src/market/hskSwap.mjs";
import { LivePriceFeed } from "../src/market/feeds.mjs";

const jsonOnly = process.argv.includes("--json");
const log = (...args) => {
  if (!jsonOnly) console.log(...args);
};

async function checkProfile(chain, { rpcUrl, pool, quoteTokenIn, quoteTokenOut, amountIn }) {
  const rpc = new JsonRpcClient({ url: rpcUrl, timeoutMs: 15_000 });
  const chainId = await rpc.chainId();
  const blockNumber = await rpc.blockNumber();
  const [routerCode, quoterCode, poolCode] = await Promise.all([
    rpc.ethGetCode(chain.hskswap.router02),
    rpc.ethGetCode(chain.hskswap.quoterV2),
    rpc.ethGetCode(pool)
  ]);
  const adapter = new HskSwapV3Adapter({
    rpcUrl,
    chainId,
    router02: chain.hskswap.router02,
    quoterV2: chain.hskswap.quoterV2,
    pool,
    fee: 3000,
    rpc
  });
  const snapshot = await adapter.loadPool();
  const quote = await adapter.quoteExactIn({ tokenIn: quoteTokenIn, tokenOut: quoteTokenOut, amountIn });
  return {
    network: chain.name,
    expectedChainId: chain.chainId,
    chainId,
    chainIdOk: chainId === chain.chainId,
    blockNumber,
    rpc: rpcUrl,
    explorer: chain.explorer,
    hskswap: {
      router02: chain.hskswap.router02,
      quoterV2: chain.hskswap.quoterV2,
      factory: chain.hskswap.factory,
      pool,
      routerHasCode: Boolean(routerCode && routerCode !== "0x"),
      quoterHasCode: Boolean(quoterCode && quoterCode !== "0x"),
      poolHasCode: Boolean(poolCode && poolCode !== "0x")
    },
    pool: {
      token0: snapshot.token0,
      token1: snapshot.token1,
      fee: snapshot.fee,
      tick: snapshot.tick,
      liquidity: snapshot.liquidity,
      baseSymbol: snapshot.baseSymbol,
      quoteSymbol: snapshot.quoteSymbol,
      reserve0: snapshot.reserve0Human,
      reserve1: snapshot.reserve1Human,
      reserveBase: snapshot.reserveBaseHuman,
      reserveQuote: snapshot.reserveQuoteHuman,
      price1Per0: snapshot.price1Per0,
      price: snapshot.price,
      priceLabel: snapshot.priceLabel
    },
    quote: {
      amountIn: quote.amountIn,
      tokenIn: quote.tokenIn,
      tokenOut: quote.tokenOut,
      amountOut: quote.amountOut,
      ticksCrossed: quote.ticksCrossed
    }
  };
}

async function main() {
  const mainnet = await checkProfile(HSK_MAINNET, {
    rpcUrl: process.env.HSK_MAINNET_RPC || HSK_MAINNET.rpc,
    pool: HSK_MAINNET.hskswap.poolWshkUsdt3000,
    quoteTokenIn: HSK_MAINNET.wshk,
    quoteTokenOut: HSK_MAINNET.usdt,
    amountIn: "1"
  });
  const testnet = await checkProfile(HSK_TESTNET, {
    rpcUrl: process.env.HSK_TESTNET_RPC || HSK_TESTNET.rpc,
    pool: HSK_TESTNET.hskswap.poolWshkUsdt3000,
    quoteTokenIn: HSK_TESTNET.wshk,
    quoteTokenOut: HSK_TESTNET.hskswap.testUsdt18,
    amountIn: "1"
  });

  let prices = null;
  let priceError = null;
  try {
    const feed = new LivePriceFeed({ assets: ["HSK", "BTC", "ETH", "SOL"] });
    const snapshot = await feed.next();
    prices = Object.fromEntries(
      Object.entries(snapshot.prices).map(([symbol, quote]) => [
        symbol,
        { price: quote.price, source: quote.source, change24h: quote.change24h ?? null }
      ])
    );
  } catch (error) {
    priceError = error.message;
  }

  const result = {
    checkedAt: new Date().toISOString(),
    chainIds: { mainnet: mainnet.chainId, testnet: testnet.chainId },
    mainnet,
    testnet,
    prices,
    priceError,
    verdict:
      mainnet.chainIdOk && testnet.chainIdOk &&
      mainnet.hskswap.routerHasCode && mainnet.hskswap.poolHasCode &&
      testnet.hskswap.routerHasCode && testnet.hskswap.poolHasCode
        ? "PASS"
        : "FAIL"
  };

  if (jsonOnly) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    log("HSK integration fact check");
    log(`mainnet chainId=${mainnet.chainId} expected=${mainnet.expectedChainId} ok=${mainnet.chainIdOk}`);
    log(`testnet chainId=${testnet.chainId} expected=${testnet.expectedChainId} ok=${testnet.chainIdOk}`);
    log(`mainnet pool ${mainnet.pool.priceLabel} price=${mainnet.pool.price}`);
    log(`mainnet quote 1 WHSK -> ${mainnet.quote.amountOut} USDT`);
    log(`testnet pool ${testnet.pool.priceLabel} price=${testnet.pool.price}`);
    log(`testnet quote 1 WHSK -> ${testnet.quote.amountOut} test-USDT`);
    log(`public prices: ${prices ? JSON.stringify(prices) : `ERROR ${priceError}`}`);
    log(`verdict: ${result.verdict}`);
  }

  if (result.verdict !== "PASS") process.exitCode = 1;
}

main().catch((error) => {
  console.error("verify-chain failed:", error);
  process.exitCode = 1;
});
