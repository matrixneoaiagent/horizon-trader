import { fetchJson } from "../util/http.mjs";
import { round } from "../util/math.mjs";

const SELECTORS = {
  token0: "0x0dfe1681",
  token1: "0xd21220a7",
  fee: "0xddca3f43",
  slot0: "0x3850c7bd",
  liquidity: "0x1a686502",
  decimals: "0x313ce567",
  symbol: "0x95d89b41",
  balanceOf: "0x70a08231",
  quoteExactInputSingle: "0xc6a5026a",
  exactInputSingle: "0x04e45aaf"
};

const Q96 = 2n ** 96n;
const UINT256_MAX = 2n ** 256n;

export function strip0x(value) {
  return String(value).replace(/^0x/i, "");
}

export function isAddress(value) {
  return /^0x[0-9a-fA-F]{40}$/.test(String(value || ""));
}

export function encodeAddress(address) {
  if (!isAddress(address)) throw new Error(`Invalid address: ${address}`);
  return strip0x(address).toLowerCase().padStart(64, "0");
}

export function encodeUint(value) {
  const n = BigInt(value);
  if (n < 0n || n >= UINT256_MAX) throw new Error(`uint256 out of range: ${value}`);
  return n.toString(16).padStart(64, "0");
}

export function encodeCall(selector, words = []) {
  return `${selector}${words.join("")}`;
}

export function decodeWord(hex, index = 0) {
  const clean = strip0x(hex);
  const start = index * 64;
  if (clean.length < start + 64) throw new Error(`Cannot decode word ${index} from ${hex}`);
  return clean.slice(start, start + 64);
}

export function decodeUint(hex, index = 0) {
  return BigInt(`0x${decodeWord(hex, index)}`);
}

export function decodeAddress(hex, index = 0) {
  const word = decodeWord(hex, index);
  return `0x${word.slice(24).toLowerCase()}`;
}

export function decodeInt(hex, index = 0) {
  const word = BigInt(`0x${decodeWord(hex, index)}`);
  return word >= 2n ** 255n ? word - 2n ** 256n : word;
}

/** Decode a Solidity `string` return value. */
export function decodeString(hex) {
  const clean = strip0x(hex);
  if (!clean || clean === "0x") return "";
  if (clean.length === 64) {
    // Some old tokens return bytes32 instead of a dynamic string.
    return Buffer.from(clean, "hex").toString("utf8").replace(/\0+$/g, "");
  }
  const offset = Number(BigInt(`0x${clean.slice(0, 64)}`)) * 2;
  const length = Number(BigInt(`0x${clean.slice(offset, offset + 64)}`));
  const data = clean.slice(offset + 64, offset + 64 + length * 2);
  return Buffer.from(data, "hex").toString("utf8");
}

export function parseUnits(value, decimals) {
  const s = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid decimal amount: ${value}`);
  const negative = s.startsWith("-");
  const [whole, fraction = ""] = (negative ? s.slice(1) : s).split(".");
  const padded = fraction.padEnd(decimals, "0").slice(0, decimals);
  const raw = BigInt(`${whole || "0"}${padded || ""}`);
  return negative ? -raw : raw;
}

export function formatUnits(raw, decimals, digits = 6) {
  const value = BigInt(raw);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fraction = (abs % base).toString().padStart(decimals, "0").slice(0, digits).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** Minimal JSON-RPC client. Read methods are used by the monitor; send is testnet-only. */
export class JsonRpcClient {
  constructor({ url, fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
    if (!url) throw new Error("JsonRpcClient requires a URL");
    this.url = url;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.id = 0;
  }

  async call(method, params = []) {
    const id = ++this.id;
    const payload = { jsonrpc: "2.0", id, method, params };
    const data = await fetchJson(this.url, {
      method: "POST",
      body: JSON.stringify(payload),
      headers: { "content-type": "application/json" },
      fetchImpl: this.fetchImpl,
      timeoutMs: this.timeoutMs
    });
    if (data?.error) {
      throw new Error(`RPC ${method} failed (${data.error.code}): ${data.error.message}`);
    }
    return data?.result;
  }

  ethCall(to, data) {
    return this.call("eth_call", [{ to, data }, "latest"]);
  }

  chainId() {
    return this.call("eth_chainId").then((hex) => Number(BigInt(hex)));
  }

  blockNumber() {
    return this.call("eth_blockNumber").then((hex) => Number(BigInt(hex)));
  }

  ethGetCode(address) {
    return this.call("eth_getCode", [address, "latest"]);
  }

  sendRawTransaction(rawTx) {
    return this.call("eth_sendRawTransaction", [rawTx]);
  }
}

export function assertTestnetWritable({ chainId, allowMainnetWrites = false }) {
  if (chainId === 133) return true;
  if (chainId === 177 && allowMainnetWrites) {
    throw new Error(
      "Mainnet writes are not implemented by Horizon Trader. The hackathon build is testnet-only; promote through the documented migration checklist."
    );
  }
  throw new Error(`Refusing to write to chain ${chainId}. Horizon Trader writes only to HSK testnet (133).`);
}

/**
 * Uniswap V3 / HSKSwap pool reader + SwapRouter02 encoder.
 * No signer, no private key, no automatic transaction submission.
 */
export class HskSwapV3Adapter {
  constructor({
    rpcUrl,
    chainId,
    router02,
    quoterV2,
    pool,
    token0,
    token1,
    fee = 3000,
    rpc = null,
    fetchImpl = globalThis.fetch
  } = {}) {
    this.rpcUrl = rpcUrl;
    this.chainId = chainId;
    this.router02 = router02;
    this.quoterV2 = quoterV2;
    this.pool = pool;
    this.token0 = token0?.toLowerCase();
    this.token1 = token1?.toLowerCase();
    this.fee = fee;
    this.rpc = rpc || new JsonRpcClient({ url: rpcUrl, fetchImpl });
    this.cache = null;
  }

  async readToken(address) {
    const [decimalsHex, symbolHex, code] = await Promise.all([
      this.rpc.ethCall(address, SELECTORS.decimals),
      this.rpc.ethCall(address, SELECTORS.symbol),
      this.rpc.ethGetCode(address)
    ]);
    if (!code || code === "0x") throw new Error(`No contract code at token ${address}`);
    return {
      address: address.toLowerCase(),
      decimals: Number(decodeUint(decimalsHex)),
      symbol: decodeString(symbolHex)
    };
  }

  async loadPool({ force = false } = {}) {
    if (this.cache && !force) return this.cache;
    const [token0Hex, token1Hex, feeHex, slot0Hex, liquidityHex, code] = await Promise.all([
      this.rpc.ethCall(this.pool, SELECTORS.token0),
      this.rpc.ethCall(this.pool, SELECTORS.token1),
      this.rpc.ethCall(this.pool, SELECTORS.fee),
      this.rpc.ethCall(this.pool, SELECTORS.slot0),
      this.rpc.ethCall(this.pool, SELECTORS.liquidity),
      this.rpc.ethGetCode(this.pool)
    ]);
    if (!code || code === "0x") throw new Error(`No HSKSwap pool code at ${this.pool}`);

    const token0 = decodeAddress(token0Hex);
    const token1 = decodeAddress(token1Hex);
    const fee = Number(decodeUint(feeHex));
    const sqrtPriceX96 = decodeUint(slot0Hex, 0);
    const tick = Number(decodeInt(slot0Hex, 1));
    const liquidity = decodeUint(liquidityHex, 0);
    const [meta0, meta1] = await Promise.all([this.readToken(token0), this.readToken(token1)]);

    const sqrt = Number(sqrtPriceX96) / Number(Q96);
    const rawPrice1Per0 = sqrt * sqrt; // raw token1 per raw token0
    const price1Per0 = rawPrice1Per0 * 10 ** (meta0.decimals - meta1.decimals);
    const price0Per1 = price1Per0 === 0 ? 0 : 1 / price1Per0;

    // Choose the human-facing base/quote orientation. Stablecoins are treated
    // as quote assets so "USDT per WHSK" stays positive and readable even when
    // the pool's token0 is the stablecoin (as on HSK testnet).
    const isStable = (meta) => /^(USDT|USDC|DAI|TUSD|USD)$/i.test(meta.symbol);
    let baseMeta = meta0;
    let quoteMeta = meta1;
    let price = price1Per0;
    if (isStable(meta0) && !isStable(meta1)) {
      baseMeta = meta1;
      quoteMeta = meta0;
      price = price0Per1;
    }

    const [bal0Hex, bal1Hex] = await Promise.all([
      this.rpc.ethCall(token0, `${SELECTORS.balanceOf}${encodeAddress(this.pool)}`),
      this.rpc.ethCall(token1, `${SELECTORS.balanceOf}${encodeAddress(this.pool)}`)
    ]);
    const reserve0 = decodeUint(bal0Hex, 0);
    const reserve1 = decodeUint(bal1Hex, 0);

    const pool = {
      chainId: this.chainId,
      pool: this.pool.toLowerCase(),
      router02: this.router02,
      quoterV2: this.quoterV2,
      fee,
      tick,
      sqrtPriceX96: sqrtPriceX96.toString(),
      liquidity: liquidity.toString(),
      token0: meta0,
      token1: meta1,
      base: baseMeta,
      quote: quoteMeta,
      baseSymbol: baseMeta.symbol,
      quoteSymbol: quoteMeta.symbol,
      reserve0: reserve0.toString(),
      reserve1: reserve1.toString(),
      reserve0Human: Number(formatUnits(reserve0, meta0.decimals, 6)),
      reserve1Human: Number(formatUnits(reserve1, meta1.decimals, 6)),
      price1Per0,
      price0Per1,
      price,
      priceLabel: `${quoteMeta.symbol} per ${baseMeta.symbol}`,
      fetchedAt: Date.now()
    };
    pool.reserveBaseHuman = baseMeta.address === meta0.address ? pool.reserve0Human : pool.reserve1Human;
    pool.reserveQuoteHuman = quoteMeta.address === meta0.address ? pool.reserve0Human : pool.reserve1Human;
    this.cache = pool;
    return pool;
  }

  /**
   * Quote an exact-input single swap. `amountIn` is a human decimal string/number.
   */
  async quoteExactIn({ tokenIn, tokenOut, amountIn, fee = this.fee, sqrtPriceLimitX96 = 0 }) {
    const inMeta = await this.readToken(tokenIn);
    const outMeta = await this.readToken(tokenOut);
    const rawAmountIn = parseUnits(amountIn, inMeta.decimals);
    const data = encodeCall(SELECTORS.quoteExactInputSingle, [
      encodeAddress(tokenIn),
      encodeAddress(tokenOut),
      encodeUint(rawAmountIn),
      encodeUint(fee),
      encodeUint(sqrtPriceLimitX96)
    ]);
    const result = await this.rpc.ethCall(this.quoterV2, data);
    const amountOutRaw = decodeUint(result, 0);
    const sqrtAfter = decodeUint(result, 1);
    const ticksCrossed = Number(decodeUint(result, 2));
    const gasEstimate = decodeUint(result, 3);
    return {
      tokenIn: tokenIn.toLowerCase(),
      tokenOut: tokenOut.toLowerCase(),
      amountIn: Number(amountIn),
      amountInRaw: rawAmountIn.toString(),
      amountOut: Number(formatUnits(amountOutRaw, outMeta.decimals, 8)),
      amountOutRaw: amountOutRaw.toString(),
      sqrtPriceX96After: sqrtAfter.toString(),
      ticksCrossed,
      gasEstimate: gasEstimate.toString(),
      quoter: this.quoterV2,
      fetchedAt: Date.now()
    };
  }

  /**
   * Build an unsigned SwapRouter02.exactInputSingle transaction.
   * The caller is responsible for token approval and signing.
   */
  buildSwapTx({
    tokenIn,
    tokenOut,
    fee = this.fee,
    recipient,
    amountIn,
    minAmountOut,
    sqrtPriceLimitX96 = 0
  }) {
    if (!isAddress(recipient)) throw new Error(`Invalid recipient: ${recipient}`);
    const data = encodeCall(SELECTORS.exactInputSingle, [
      encodeAddress(tokenIn),
      encodeAddress(tokenOut),
      encodeUint(fee),
      encodeAddress(recipient),
      encodeUint(amountIn),
      encodeUint(minAmountOut),
      encodeUint(sqrtPriceLimitX96)
    ]);
    return {
      chainId: this.chainId,
      from: null,
      to: this.router02,
      value: "0x0",
      data,
      description: `HSKSwap exactInputSingle ${tokenIn} -> ${tokenOut} fee=${fee}`
    };
  }

  /** Submit an already-signed raw transaction. Never signs locally. */
  async sendSigned(rawTx, { allowMainnetWrites = false } = {}) {
    const chainId = await this.rpc.chainId();
    assertTestnetWritable({ chainId, allowMainnetWrites });
    return this.rpc.sendRawTransaction(rawTx);
  }

  /** One-call snapshot for the dashboard / signal engine. */
  async snapshot({ quoteAmount = "1" } = {}) {
    const pool = await this.loadPool();
    let quote = null;
    try {
      quote = await this.quoteExactIn({
        tokenIn: pool.base.address,
        tokenOut: pool.quote.address,
        amountIn: quoteAmount
      });
    } catch (error) {
      quote = { error: error.message };
    }
    const depthQuote = pool.reserveQuoteHuman + pool.reserveBaseHuman * pool.price;
    const depthUsd =
      this.chainId === 177 && /^USDT$/i.test(pool.quoteSymbol) ? depthQuote : null;
    return {
      ...pool,
      midPrice: pool.price,
      quote,
      depth: {
        reserveBase: pool.reserveBaseHuman,
        reserveQuote: pool.reserveQuoteHuman,
        unit: pool.quoteSymbol,
        depthQuote,
        // USD depth is only meaningful on mainnet with a USD stablecoin quote.
        depthUsd
      }
    };
  }
}

/** Convert a raw price to a display value with bounded precision. */
export function displayPrice(value) {
  if (!Number.isFinite(value)) return "n/a";
  if (value >= 1000) return round(value, 2).toLocaleString("en-US");
  if (value >= 1) return round(value, 4).toFixed(4);
  return round(value, 6).toFixed(6);
}

export { SELECTORS as HSKSWAP_SELECTORS };
