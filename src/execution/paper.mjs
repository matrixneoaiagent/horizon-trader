import { round } from "../util/math.mjs";

/**
 * A tiny Uniswap-V2-style constant-product market maker used for local
 * integration tests and the offline demo. It is explicitly a mock: no chain,
 * no signatures, no fake transaction hashes.
 */
export class MockDex {
  constructor({ baseReserve = 250_000, quoteReserve = 250_000, feeBps = 30, baseSymbol = "HSK", quoteSymbol = "USD" } = {}) {
    if (baseReserve <= 0 || quoteReserve <= 0) throw new Error("Reserves must be positive");
    this.baseReserve = baseReserve;
    this.quoteReserve = quoteReserve;
    this.feeBps = feeBps;
    this.baseSymbol = baseSymbol;
    this.quoteSymbol = quoteSymbol;
    this.swaps = 0;
  }

  get price() {
    return this.quoteReserve / this.baseReserve;
  }

  get k() {
    return this.baseReserve * this.quoteReserve;
  }

  setPrice(price) {
    if (!Number.isFinite(price) || price <= 0) throw new Error("Price must be positive");
    const k = this.k;
    this.baseReserve = Math.sqrt(k / price);
    this.quoteReserve = Math.sqrt(k * price);
    return this.snapshot();
  }

  snapshot() {
    return {
      baseSymbol: this.baseSymbol,
      quoteSymbol: this.quoteSymbol,
      price: this.price,
      baseReserve: this.baseReserve,
      quoteReserve: this.quoteReserve,
      depthUsd: this.quoteReserve * 2,
      feeBps: this.feeBps,
      swaps: this.swaps,
      mock: true
    };
  }

  quoteBuyQuote(quoteIn) {
    if (!Number.isFinite(quoteIn) || quoteIn <= 0) throw new Error("quoteIn must be > 0");
    const inAfterFee = quoteIn * (1 - this.feeBps / 10_000);
    const baseOut = (this.baseReserve * inAfterFee) / (this.quoteReserve + inAfterFee);
    const avgPrice = quoteIn / baseOut;
    return {
      side: "buy",
      quoteIn,
      baseOut,
      avgPrice,
      midPrice: this.price,
      impactBps: ((avgPrice - this.price) / this.price) * 10_000,
      feeQuote: quoteIn - inAfterFee
    };
  }

  quoteSellBase(baseIn) {
    if (!Number.isFinite(baseIn) || baseIn <= 0) throw new Error("baseIn must be > 0");
    const inAfterFee = baseIn * (1 - this.feeBps / 10_000);
    const quoteOut = (this.quoteReserve * inAfterFee) / (this.baseReserve + inAfterFee);
    const avgPrice = quoteOut / baseIn;
    return {
      side: "sell",
      baseIn,
      quoteOut,
      avgPrice,
      midPrice: this.price,
      impactBps: ((this.price - avgPrice) / this.price) * 10_000,
      feeQuote: quoteOut * (this.feeBps / 10_000)
    };
  }

  swapBuyQuote(quoteIn) {
    const quote = this.quoteBuyQuote(quoteIn);
    this.quoteReserve += quote.quoteIn;
    this.baseReserve -= quote.baseOut;
    this.swaps += 1;
    return { ...quote, reservesAfter: { base: this.baseReserve, quote: this.quoteReserve } };
  }

  swapSellBase(baseIn) {
    const quote = this.quoteSellBase(baseIn);
    this.baseReserve += quote.baseIn;
    this.quoteReserve -= quote.quoteOut;
    this.swaps += 1;
    return { ...quote, reservesAfter: { base: this.baseReserve, quote: this.quoteReserve } };
  }
}

/**
 * Paper execution. It never touches a chain. Slippage is the base assumption
 * plus a square-root impact term when a pool depth is supplied.
 */
export class PaperBroker {
  constructor({ feeBps = 30, baseSlippageBps = 5, clock } = {}) {
    this.feeBps = feeBps;
    this.baseSlippageBps = baseSlippageBps;
    this.clock = clock;
  }

  quote({ order, snapshot, dex = null }) {
    const mid = Number(order.price);
    if (!Number.isFinite(mid) || mid <= 0) throw new Error("Order price must be > 0");
    const notional = Number(order.notional ?? Number(order.qty) * mid);
    const depth = Number(dex?.liquidityDepth ?? dex?.depthUsd ?? dex?.depthQuote ?? order.poolDepthUsd ?? NaN);
    const impactBps =
      Number.isFinite(depth) && depth > 0 && Number.isFinite(notional)
        ? Math.sqrt(notional / depth) * 500
        : 0;
    const slippageBps = this.baseSlippageBps + impactBps;
    const direction = order.side === "buy" ? 1 : -1;
    const fillPrice = mid * (1 + (direction * slippageBps) / 10_000);
    const fee = (notional * this.feeBps) / 10_000;
    return {
      fillPrice: round(fillPrice, 8),
      slippageBps: round(slippageBps, 2),
      impactBps: round(impactBps, 2),
      fee: round(fee, 4),
      feeBps: this.feeBps,
      midPrice: mid,
      notional: round(notional, 2)
    };
  }

  execute({ order, snapshot, dex = null }) {
    const quote = this.quote({ order, snapshot, dex });
    const fill = {
      ts: this.clock ? this.clock.now() : Date.now(),
      symbol: order.symbol,
      side: order.side,
      qty: round(Number(order.qty), 8),
      price: quote.fillPrice,
      midPrice: quote.midPrice,
      notional: round(Number(order.qty) * quote.fillPrice, 2),
      fee: quote.fee,
      feeBps: quote.feeBps,
      slippageBps: quote.slippageBps,
      impactBps: quote.impactBps,
      venue: "paper",
      signalId: order.signalId || null,
      reason: order.reason || null
    };
    return fill;
  }
}
