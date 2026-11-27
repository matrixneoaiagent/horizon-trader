import { clamp, mean, round, sma, stddev, zScore } from "../util/math.mjs";

export const DEFAULT_SIGNAL_CONFIG = Object.freeze({
  momentum: { fast: 5, slow: 20, minStrengthPct: 0.15, minSamples: 21 },
  meanReversion: { window: 20, entryZ: 1.5, minSamples: 20 },
  spread: { minEdgeBps: 15, feeBps: 30, slippageBps: 5, maxSpreadPct: 8 },
  combine: { minConfidence: 0.55, conflictMargin: 0.1 }
});

function seriesStats(series) {
  const recent = series.slice(-20);
  return {
    samples: series.length,
    last: series[series.length - 1],
    mean20: round(mean(recent), 8),
    sd20: round(stddev(recent, true), 8),
    min20: round(Math.min(...recent), 8),
    max20: round(Math.max(...recent), 8)
  };
}

export function momentumSignal(symbol, series, config = DEFAULT_SIGNAL_CONFIG.momentum) {
  const { fast, slow, minStrengthPct, minSamples } = config;
  if (!Array.isArray(series) || series.length < Math.max(minSamples, slow + 1)) return null;
  const fastSma = sma(series, fast);
  const slowSma = sma(series, slow);
  if (!Number.isFinite(fastSma) || !Number.isFinite(slowSma) || slowSma === 0) return null;

  const strengthPct = ((fastSma - slowSma) / slowSma) * 100;
  const diffs = series.slice(-fast).map((v, i, arr) => (i === 0 ? 0 : v - arr[i - 1])).slice(1);
  const positive = diffs.filter((d) => d > 0).length;
  const consistency = diffs.length ? Math.max(positive, diffs.length - positive) / diffs.length : 0;

  let side = "hold";
  if (strengthPct >= minStrengthPct) side = "buy";
  else if (strengthPct <= -minStrengthPct) side = "sell";
  if (side === "hold") return null;

  const magnitude = Math.abs(strengthPct);
  const confidence = clamp((magnitude / (minStrengthPct * 4)) * (0.6 + 0.4 * consistency), 0.3, 0.98);
  return {
    kind: "momentum",
    symbol,
    side,
    confidence: round(confidence, 3),
    strengthPct: round(strengthPct, 4),
    why:
      `${fast}-period SMA ${round(fastSma, 6)} is ${round(Math.abs(strengthPct), 3)}% ` +
      `${strengthPct >= 0 ? "above" : "below"} the ${slow}-period SMA ${round(slowSma, 6)}; ` +
      `${Math.round(consistency * 100)}% of the last ${diffs.length} changes point the same way.`,
    inputs: {
      fast,
      slow,
      fastSma: round(fastSma, 8),
      slowSma: round(slowSma, 8),
      strengthPct: round(strengthPct, 4),
      consistency: round(consistency, 3),
      ...seriesStats(series)
    },
    ttlSec: 180
  };
}

export function meanReversionSignal(symbol, series, config = DEFAULT_SIGNAL_CONFIG.meanReversion) {
  const { window, entryZ, minSamples } = config;
  if (!Array.isArray(series) || series.length < minSamples) return null;
  const z = zScore(series, window);
  if (!Number.isFinite(z) || Math.abs(z) < entryZ) return null;

  const side = z <= -entryZ ? "buy" : "sell";
  const confidence = clamp(0.55 + (Math.abs(z) - entryZ) * 0.15, 0.55, 0.95);
  const windowMean = mean(series.slice(-window));
  return {
    kind: "mean_reversion",
    symbol,
    side,
    confidence: round(confidence, 3),
    zScore: round(z, 3),
    why:
      `Price ${round(series[series.length - 1], 6)} is ${round(Math.abs(z), 2)} standard deviations ` +
      `${z < 0 ? "below" : "above"} its ${window}-period mean ${round(windowMean, 6)}; ` +
      `fade the stretch with a ${side} bias.`,
    inputs: {
      window,
      entryZ,
      zScore: round(z, 3),
      windowMean: round(windowMean, 8),
      ...seriesStats(series)
    },
    ttlSec: 120
  };
}

export function spreadSignal(
  symbol,
  { dexPrice, referencePrice, feeBps = 30, slippageBps = 5, minEdgeBps = 15, maxSpreadPct = 8 } = {}
) {
  if (!Number.isFinite(dexPrice) || !Number.isFinite(referencePrice) || referencePrice <= 0) return null;
  const grossBps = ((dexPrice - referencePrice) / referencePrice) * 10_000;
  const grossPct = grossBps / 100;
  if (Math.abs(grossPct) > maxSpreadPct) {
    return {
      kind: "spread",
      symbol,
      side: "hold",
      confidence: 0.2,
      grossBps: round(grossBps, 2),
      netBps: null,
      why:
        `DEX/reference dislocation is ${round(Math.abs(grossPct), 2)}%, above the ${maxSpreadPct}% ` +
        `circuit-breaker band. Treating it as bad data, not alpha.`,
      inputs: { dexPrice, referencePrice, grossBps: round(grossBps, 2), maxSpreadPct },
      ttlSec: 60
    };
  }

  const netBps = Math.abs(grossBps) - feeBps - slippageBps;
  if (netBps < minEdgeBps) return null;

  const side = grossBps < 0 ? "buy" : "sell";
  const confidence = clamp(0.5 + netBps / 200, 0.5, 0.95);
  return {
    kind: "spread",
    symbol,
    side,
    confidence: round(confidence, 3),
    grossBps: round(grossBps, 2),
    netBps: round(netBps, 2),
    why:
      `DEX ${round(dexPrice, 6)} is ${round(Math.abs(grossPct), 3)}% ` +
      `${grossBps < 0 ? "below" : "above"} the public reference ${round(referencePrice, 6)}. ` +
      `After ${feeBps} bps fee + ${slippageBps} bps slippage, net edge is ${round(netBps, 1)} bps ` +
      `(threshold ${minEdgeBps} bps), so ${side === "buy" ? "buy the cheaper DEX" : "sell the rich DEX"}.`,
    inputs: {
      dexPrice: round(dexPrice, 8),
      referencePrice: round(referencePrice, 8),
      grossBps: round(grossBps, 2),
      feeBps,
      slippageBps,
      netBps: round(netBps, 2),
      minEdgeBps
    },
    ttlSec: 45
  };
}

function mergeSignals(symbol, signals, config = DEFAULT_SIGNAL_CONFIG.combine, ts = 0) {
  const actionable = signals.filter((s) => s && s.side !== "hold");
  const holds = signals.filter((s) => s && s.side === "hold");
  if (!actionable.length) {
    if (holds.length) {
      return {
        ...holds[0],
        id: `sig:${symbol}:hold:${ts}`,
        confidence: Math.max(...holds.map((s) => s.confidence)),
        components: signals.filter(Boolean)
      };
    }
    return null;
  }

  actionable.sort((a, b) => b.confidence - a.confidence);
  const best = actionable[0];
  const opposite = actionable.find((s) => s.side !== best.side);
  if (opposite && best.confidence - opposite.confidence < config.conflictMargin) {
    return {
      id: `sig:${symbol}:hold:${ts}`,
      kind: "conflict",
      symbol,
      side: "hold",
      confidence: 0.3,
      why:
        `Conflicting ${best.kind} (${best.side}, ${best.confidence}) and ` +
        `${opposite.kind} (${opposite.side}, ${opposite.confidence}) signals; no trade.`,
      inputs: { conflictMargin: config.conflictMargin },
      components: signals.filter(Boolean),
      ttlSec: 60
    };
  }

  const confluence = actionable.filter((s) => s.side === best.side).length;
  return {
    ...best,
    id: `sig:${symbol}:${best.side}:${ts}`,
    confidence: round(clamp(best.confidence + (confluence - 1) * 0.05, 0, 0.98), 3),
    confluence,
    components: signals.filter(Boolean)
  };
}

/**
 * Generate explainable signals for every asset.
 * @param {object} snapshot fused market snapshot
 * @param {object} options { series: {HSK:number[]}, config, spreads: {HSK:{dexPrice,referencePrice}} }
 */
export function generateSignals(snapshot, { series = {}, config = DEFAULT_SIGNAL_CONFIG, spreads = {} } = {}) {
  const signals = [];
  const ts = Number.isFinite(snapshot?.ts) ? snapshot.ts : 0;
  const symbols = new Set([...Object.keys(series), ...Object.keys(snapshot?.prices || {})]);
  for (const symbol of symbols) {
    const prices = series[symbol] || [];
    const parts = [
      momentumSignal(symbol, prices, config.momentum),
      meanReversionSignal(symbol, prices, config.meanReversion)
    ];
    const spread = spreads[symbol];
    if (spread) parts.push(spreadSignal(symbol, { ...config.spread, ...spread }));
    const merged = mergeSignals(symbol, parts, config.combine, ts);
    if (merged) signals.push(merged);
  }
  return signals.sort((a, b) => b.confidence - a.confidence);
}

/** Build the spread inputs when the DEX quote and the public price share a unit. */
export function spreadInputs(snapshot, symbol = "HSK") {
  const reference = snapshot?.prices?.[symbol]?.price;
  const dex = snapshot?.dex;
  if (!Number.isFinite(reference) || !Number.isFinite(dex?.priceUsd)) return null;
  return { dexPrice: dex.priceUsd, referencePrice: reference };
}
