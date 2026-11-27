import { fetchJson } from "../util/http.mjs";
import { PRICE_SOURCES } from "../constants.mjs";
import { round } from "../util/math.mjs";

const BINANCE_SYMBOL = { BTC: "BTCUSDT", ETH: "ETHUSDT", SOL: "SOLUSDT" };
const COINBASE_SYMBOL = { BTC: "BTC-USD", ETH: "ETH-USD", SOL: "SOL-USD" };
const COINGECKO_IDS = { HSK: "hashkey-ecopoints" };

/**
 * Live public price feed.
 * - HSK: CoinGecko simple price (the token is not listed on Binance).
 * - BTC/ETH/SOL: Binance 24h ticker, Coinbase spot fallback.
 * The feed is intentionally read-only and needs no API key.
 */
export class LivePriceFeed {
  constructor({ assets = ["HSK", "BTC", "ETH", "SOL"], fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
    this.assets = assets;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.last = null;
    this.lastError = null;
  }

  async next() {
    const ts = Date.now();
    const prices = {};
    const errors = [];

    if (this.assets.includes("HSK")) {
      try {
        const data = await fetchJson(PRICE_SOURCES.coingeckoHsk, {
          fetchImpl: this.fetchImpl,
          timeoutMs: this.timeoutMs
        });
        const row = data?.[COINGECKO_IDS.HSK];
        if (!row || !Number.isFinite(Number(row.usd))) throw new Error("CoinGecko returned no HSK USD price");
        prices.HSK = {
          symbol: "HSK",
          price: Number(row.usd),
          change24h: Number.isFinite(Number(row.usd_24h_change)) ? Number(row.usd_24h_change) : null,
          source: "coingecko:hashkey-ecopoints",
          ts
        };
      } catch (error) {
        errors.push(`HSK: ${error.message}`);
      }
    }

    const binanceAssets = this.assets.filter((s) => BINANCE_SYMBOL[s]);
    if (binanceAssets.length) {
      try {
        const symbols = binanceAssets.map((s) => BINANCE_SYMBOL[s]);
        const url = `${PRICE_SOURCES.binanceTicker.replace("/ticker/price", "/ticker/24hr")}?symbols=${encodeURIComponent(
          JSON.stringify(symbols)
        )}`;
        const rows = await fetchJson(url, { fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs });
        for (const row of Array.isArray(rows) ? rows : [rows]) {
          const symbol = Object.keys(BINANCE_SYMBOL).find((s) => BINANCE_SYMBOL[s] === row.symbol);
          if (symbol) {
            prices[symbol] = {
              symbol,
              price: Number(row.lastPrice),
              change24h: Number(row.priceChangePercent),
              source: "binance:spot",
              ts
            };
          }
        }
      } catch (error) {
        errors.push(`Binance: ${error.message}`);
        // Fallback: Coinbase spot for the same assets.
        await Promise.allSettled(
          binanceAssets.map(async (symbol) => {
            const pair = COINBASE_SYMBOL[symbol];
            try {
              const data = await fetchJson(`${PRICE_SOURCES.coinbaseSpot}/${pair}/spot`, {
                fetchImpl: this.fetchImpl,
                timeoutMs: this.timeoutMs
              });
              const price = Number(data?.data?.amount);
              if (!Number.isFinite(price)) throw new Error("invalid amount");
              prices[symbol] = { symbol, price, change24h: null, source: "coinbase:spot", ts };
            } catch (fallbackError) {
              errors.push(`${symbol}: ${fallbackError.message}`);
            }
          })
        );
      }
    }

    if (!Object.keys(prices).length) {
      throw new Error(`All public price sources failed: ${errors.join("; ")}`);
    }

    // Preserve the previous value for an asset that temporarily failed, but mark it stale.
    const merged = {};
    for (const symbol of this.assets) {
      if (prices[symbol]) {
        merged[symbol] = prices[symbol];
      } else if (this.last?.prices?.[symbol]) {
        merged[symbol] = { ...this.last.prices[symbol], stale: true };
      }
    }

    this.last = {
      ts,
      prices: merged,
      stale: Object.values(merged).some((p) => p.stale),
      errors
    };
    if (errors.length) this.lastError = errors.join("; ");
    return this.last;
  }

  current() {
    return this.last;
  }
}

/**
 * Deterministic feed for the local demo and tests.
 * `steps` is an array of { prices: { HSK: 0.0816, ... }, dex?: {...} }.
 * Optional `history` is used only to seed indicator windows.
 */
export class MockPriceFeed {
  constructor({ steps, history = [], startTs = Date.parse("2026-11-27T00:00:00Z"), stepMs = 5 * 60_000 } = {}) {
    if (!Array.isArray(steps) || steps.length === 0) throw new Error("MockPriceFeed needs at least one step");
    this.steps = steps;
    this.history = history;
    this.startTs = startTs;
    this.stepMs = stepMs;
    this.index = 0;
  }

  async next() {
    const step = this.steps[Math.min(this.index, this.steps.length - 1)];
    const ts = step.ts ?? this.startTs + this.index * this.stepMs;
    this.index += 1;
    const prices = {};
    for (const [symbol, price] of Object.entries(step.prices || {})) {
      prices[symbol] = {
        symbol,
        price,
        change24h: step.change24h?.[symbol] ?? null,
        source: "mock:scenario",
        ts
      };
    }
    const snapshot = {
      ts,
      prices,
      dex: step.dex ? { ...step.dex, ts } : null,
      stale: false,
      source: "mock"
    };
    // Keep a simple last-value map so chat-driven ticks can price assets.
    this.last = snapshot;
    return snapshot;
  }

  current() {
    return this.last;
  }

  historyFor(symbol) {
    return this.history
      .filter((row) => Number.isFinite(row.prices?.[symbol]))
      .map((row) => ({ ts: row.ts, price: row.prices[symbol] }));
  }
}

/**
 * Builds a readable snapshot from arbitrary prices, used by tests.
 */
export function makeSnapshot({ ts = Date.now(), prices = {}, dex = null, source = "test" } = {}) {
  const out = {};
  for (const [symbol, value] of Object.entries(prices)) {
    out[symbol] =
      typeof value === "number"
        ? { symbol, price: value, change24h: null, source, ts }
        : { symbol, ts, source, ...value };
  }
  return { ts, prices: out, dex, stale: false, source };
}

export function priceOf(snapshot, symbol) {
  return snapshot?.prices?.[symbol]?.price ?? NaN;
}

export function roundPrices(prices) {
  return Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, round(v, 6)]));
}

/** Small deterministic PRNG so the simulator is reproducible. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A deterministic market simulator for the dashboard when no network is
 * available. Prices are synthetic and labelled as such in every snapshot.
 */
export class SimulatedFeed {
  constructor({ startPrice = 0.0816, seed = 42, historyPoints = 60, stepMs = 4000 } = {}) {
    this.rand = mulberry32(seed);
    this.stepMs = stepMs;
    this.startPrice = startPrice;
    this.price = startPrice;
    this.step = 0;
    this.history = [];
    const now = Date.now();
    for (let i = historyPoints; i > 0; i -= 1) {
      this.step += 1;
      this.price = this.nextPrice(this.price);
      this.history.push({
        ts: now - i * stepMs,
        prices: {
          HSK: this.price,
          BTC: 59_800 + Math.sin(this.step / 9) * 220,
          ETH: 1_665 + Math.sin(this.step / 11) * 8,
          SOL: 132.4 + Math.sin(this.step / 13) * 1.1
        }
      });
    }
    this.last = null;
  }

  nextPrice(prev) {
    const wave = Math.sin(this.step / 9) * 0.0009;
    const noise = (this.rand() - 0.5) * 0.0006;
    return Math.max(0.06, Math.min(0.12, prev * (1 + wave + noise)));
  }

  async next() {
    this.step += 1;
    this.price = this.nextPrice(this.price);
    const ts = Date.now();
    const basis = Math.sin(this.step / 7) * 0.0008;
    const dexPrice = this.price * (1 + basis);
    this.last = {
      ts,
      prices: {
        HSK: { symbol: "HSK", price: this.price, change24h: null, source: "simulated", ts },
        BTC: { symbol: "BTC", price: 59_800 + Math.sin(this.step / 9) * 220, change24h: null, source: "simulated", ts },
        ETH: { symbol: "ETH", price: 1_665 + Math.sin(this.step / 11) * 8, change24h: null, source: "simulated", ts },
        SOL: { symbol: "SOL", price: 132.4 + Math.sin(this.step / 13) * 1.1, change24h: null, source: "simulated", ts }
      },
      dex: {
        price: dexPrice,
        priceUsd: dexPrice,
        unit: "USD",
        unitIsUsd: true,
        depthUsd: 250_000,
        source: "simulated:constant-product",
        ts
      },
      stale: false,
      source: "simulated"
    };
    return this.last;
  }

  current() {
    return this.last;
  }

  historyFor(symbol) {
    return this.history
      .filter((row) => Number.isFinite(row.prices?.[symbol]))
      .map((row) => ({ ts: row.ts, price: row.prices[symbol] }));
  }
}
