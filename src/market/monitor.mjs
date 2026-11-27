import { clamp, round } from "../util/math.mjs";
import { priceOf } from "./feeds.mjs";

/**
 * Fuses public prices and the HSKSwap pool into one snapshot, and keeps a
 * bounded price history for the signal engine.
 *
 * Unit policy:
 *  - HSK mainnet pool quotes are USDT (6 decimals). USDT is treated as the
 *    quote unit; the dashboard labels it "USDT", not "USD".
 *  - HSK testnet pools quote in test USDT/tUSDT. Those are sandbox units, so
 *    priceUsd is null and the spread detector is disabled rather than
 *    pretending a test token is pegged to the dollar.
 */
export class MarketMonitor {
  constructor({ feed, dexAdapter = null, assets = ["HSK"], maxHistory = 240 } = {}) {
    this.feed = feed;
    this.dexAdapter = dexAdapter;
    this.assets = assets;
    this.maxHistory = maxHistory;
    this.history = new Map(assets.map((symbol) => [symbol, []]));
    this.last = null;
  }

  seedHistory(rows = []) {
    for (const row of rows) {
      for (const [symbol, price] of Object.entries(row.prices || {})) {
        if (!this.history.has(symbol)) this.history.set(symbol, []);
        this.history.get(symbol).push({ ts: row.ts, price: Number(price) });
      }
    }
    for (const series of this.history.values()) {
      if (series.length > this.maxHistory) series.splice(0, series.length - this.maxHistory);
    }
  }

  async refresh() {
    const base = await this.feed.next();
    let dex = base.dex || null;

    if (!dex && this.dexAdapter) {
      try {
        const snap = await this.dexAdapter.snapshot();
        dex = normalizeDexSnapshot(snap);
      } catch (error) {
        dex = { error: error.message, ts: base.ts };
      }
    } else if (dex) {
      dex = normalizeDexSnapshot(dex);
    }

    for (const [symbol, quote] of Object.entries(base.prices || {})) {
      if (!this.history.has(symbol)) this.history.set(symbol, []);
      const series = this.history.get(symbol);
      series.push({ ts: base.ts, price: Number(quote.price) });
      if (series.length > this.maxHistory) series.shift();
    }

    const snapshot = { ...base, dex };
    this.last = snapshot;
    return snapshot;
  }

  series(symbol) {
    return (this.history.get(symbol) || []).map((row) => row.price);
  }

  rows(symbol) {
    return this.history.get(symbol) || [];
  }

  current() {
    return this.last;
  }

  /**
   * Price used to fill a paper order. For HSK on mainnet, the DEX quote is the
   * execution venue; marks stay on the public reference price.
   */
  executionPrice(snapshot, symbol) {
    if (symbol === "HSK" && Number.isFinite(snapshot?.dex?.priceUsd)) {
      return snapshot.dex.priceUsd;
    }
    return priceOf(snapshot, symbol);
  }
}

export function normalizeDexSnapshot(raw) {
  if (!raw) return null;
  const ts = raw.ts || raw.fetchedAt || Date.now();
  const chainId = raw.chainId;
  const quoteSymbol = raw.quoteSymbol || raw.token1?.symbol || raw.quote?.symbol || raw.unit || "USDT";
  const price = Number.isFinite(raw.price) ? Number(raw.price) : Number(raw.price1Per0);
  const providedUsd = Number.isFinite(raw.priceUsd) ? Number(raw.priceUsd) : null;
  const isMainnetStable = chainId === 177 && /^USDT$/i.test(quoteSymbol);
  const priceUsd = providedUsd ?? (isMainnetStable ? price : null);
  const depthQuote = Number.isFinite(raw.depthQuote)
    ? raw.depthQuote
    : Number.isFinite(raw.depth?.depthQuote)
      ? raw.depth.depthQuote
      : Number.isFinite(raw.depth?.depthUsd)
        ? raw.depth.depthUsd
        : isMainnetStable
          ? (Number(raw.reserve0Human) || 0) + (Number(raw.reserve1Human) || 0) * price
          : null;
  const depthUsd = priceUsd != null
    ? Number.isFinite(raw.depthUsd)
      ? raw.depthUsd
      : Number.isFinite(raw.depth?.depthUsd)
        ? raw.depth.depthUsd
        : depthQuote
    : null;
  return {
    ...raw,
    ts,
    price,
    midPrice: price,
    priceUsd,
    unit: raw.unit || (isMainnetStable ? "USDT" : quoteSymbol),
    unitIsUsd: raw.unitIsUsd ?? priceUsd != null,
    depthUsd,
    depthQuote,
    liquidityDepth: depthUsd ?? depthQuote,
    spreadPct: Number.isFinite(raw.quote?.amountOut) && Number.isFinite(raw.midPrice)
      ? round(((raw.quote.amountOut / Number(raw.quote.amountIn) - raw.midPrice) / raw.midPrice) * 100, 4)
      : null
  };
}

/** Classify whether the live feed is fresh enough to trade. */
export function feedAgeSec(snapshot, now = Date.now()) {
  if (!snapshot?.ts) return Infinity;
  return Math.max(0, (now - snapshot.ts) / 1000);
}

export function isFresh(snapshot, maxAgeSec, now = Date.now()) {
  return feedAgeSec(snapshot, now) <= maxAgeSec;
}

export function dexImpactBps(notional, depth) {
  if (!Number.isFinite(notional) || !Number.isFinite(depth) || depth <= 0) return Infinity;
  // Square-root market-impact heuristic: 1% of depth ≈ 50 bps.
  return clamp((notional / depth) ** 0.5 * 500, 0, 10_000);
}
