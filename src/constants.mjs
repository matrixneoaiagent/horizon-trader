/**
 * Chain and DEX constants verified against live RPC / official docs on
 * 2026-11-27. See docs/HSK_FACTS.md for the exact commands and responses.
 *
 * Nothing in this file is a secret. Addresses are public contracts.
 */

export const HSK_MAINNET = Object.freeze({
  key: "mainnet",
  chainId: 177,
  chainIdHex: "0xb1",
  name: "HSK Chain Mainnet",
  nativeSymbol: "HSK",
  rpc: "https://mainnet.hsk.xyz",
  explorer: "https://hsk.blockscout.com",
  wshk: "0xb210d2120d57b758ee163cffb43e73728c471cf1",
  usdt: "0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029",
  usdtDecimals: 6,
  hskswap: Object.freeze({
    name: "HSKSwap",
    router02: "0x2c16f75b95cf1390c328ab70e2cee7f4b80bd8f3",
    quoterV2: "0x1095a23a4812185344d9abd5143191d8a3a7e36f",
    factory: "0x972ca9d1662f5e029cd18327d29026532e84c742",
    // WHSK / USDT 0.30% pool, verified with factory.getPool and a live quote.
    poolWshkUsdt3000: "0x4ff515761864e7838b0adb8b5b2b8b7a068905dc"
  })
});

export const HSK_TESTNET = Object.freeze({
  key: "testnet",
  chainId: 133,
  chainIdHex: "0x85",
  name: "HSK Chain Testnet",
  nativeSymbol: "HSK",
  rpc: "https://testnet.hsk.xyz",
  explorer: "https://testnet-explorer.hskchain.net",
  faucet: "https://faucet.hsk.xyz/faucet",
  wshk: "0xca8aaceec5db1e91b9ed3a344ba026c4a2b3ebf6",
  hskswap: Object.freeze({
    name: "HSKSwap (testnet deployment)",
    router02: "0xa6914e66690c6794244b5f66a09eaebf66254237",
    quoterV2: "0x5a850f9b26e01c0a10d0b3104e15f2bcd4889070",
    factory: "0x2dc2c21d1049f786c535bf9d45f999db5474f3a0",
    // The deepest WHSK pool on testnet uses an 18-decimal test USDT.
    poolWshkUsdt3000: "0xc076fb478b77633736738579c7f48d2539604a50",
    testUsdt18: "0x98b6173a8b7dfc52ce8bc88f1184a918a1ccaa4f",
    // Two 6-decimal tUSDT deployments exist; their pools are shallow.
    tusdt6: "0xedacd2ec060c1d4245ea9e640d3995c6281b62a4",
    poolWshkTusdt6_3000: "0x56cd30c83e4397f373e76ce4692dea536b127904"
  })
});

export const HSK_DOCS = Object.freeze({
  networkInfo: "https://docs.hashkeychain.net/docs/Build-on-HashKey-Chain/network-info",
  tokenContracts: "https://docs.hashkeychain.net/docs/Build-on-HashKey-Chain/Token-Contracts",
  faucet: "https://docs.hashkeychain.net/docs/Build-on-HashKey-Chain/Tools/Faucet",
  rpcProviders: "https://docs.hashkeychain.net/docs/Build-on-HashKey-Chain/RPC-Node-Provider",
  hackathonTrack: "https://dorahacks.io/hackathon/hskchainseoul/tracks",
  hackathonFaucet: "https://dorahacks.io/hackathon/hskchainseoul/testnet-faucet-&-tokens"
});

/** Public price sources used by the live monitor. */
export const PRICE_SOURCES = Object.freeze({
  coingeckoHsk:
    "https://api.coingecko.com/api/v3/simple/price?ids=hashkey-ecopoints&vs_currencies=usd&include_24hr_change=true",
  binanceTicker: "https://api.binance.com/api/v3/ticker/price",
  coinbaseSpot: "https://api.coinbase.com/v2/prices"
});

/** Chain profile lookup with a hard default to read-only mainnet quotes. */
export function chainProfile(name = "mainnet") {
  const key = String(name || "mainnet").toLowerCase();
  if (key === "mainnet" || key === "177") return HSK_MAINNET;
  if (key === "testnet" || key === "133") return HSK_TESTNET;
  throw new Error(`Unknown CHAIN_PROFILE "${name}" (expected mainnet or testnet)`);
}

/** Router/Quoter addresses are configurable but default to verified values. */
export function dexConfig(profile, env = process.env) {
  const chain = chainProfile(profile);
  const isMainnet = chain.chainId === HSK_MAINNET.chainId;
  return {
    chain,
    router02: env[isMainnet ? "HSK_MAINNET_ROUTER" : "HSK_TESTNET_ROUTER"] || chain.hskswap.router02,
    quoterV2: env[isMainnet ? "HSK_MAINNET_QUOTER" : "HSK_TESTNET_QUOTER"] || chain.hskswap.quoterV2,
    factory: chain.hskswap.factory,
    wshk: env[isMainnet ? "HSK_MAINNET_WHSK" : "HSK_TESTNET_WHSK"] || chain.wshk,
    usdt: isMainnet
      ? env.HSK_MAINNET_USDT || chain.usdt
      : chain.hskswap.testUsdt18,
    usdtDecimals: isMainnet ? 6 : 18,
    pool: chain.hskswap.poolWshkUsdt3000,
    rpc: env[isMainnet ? "HSK_MAINNET_RPC" : "HSK_TESTNET_RPC"] || chain.rpc
  };
}

export function chainSummary() {
  return {
    mainnet: {
      chainId: HSK_MAINNET.chainId,
      rpc: HSK_MAINNET.rpc,
      explorer: HSK_MAINNET.explorer,
      hskswap: HSK_MAINNET.hskswap
    },
    testnet: {
      chainId: HSK_TESTNET.chainId,
      rpc: HSK_TESTNET.rpc,
      explorer: HSK_TESTNET.explorer,
      faucet: HSK_TESTNET.faucet,
      hskswap: HSK_TESTNET.hskswap
    }
  };
}
