import test from "node:test";
import assert from "node:assert/strict";
import {
  generateSignals,
  meanReversionSignal,
  momentumSignal,
  spreadSignal,
  DEFAULT_SIGNAL_CONFIG
} from "../src/signals/engine.mjs";

function ramp(start, step, n) {
  return Array.from({ length: n }, (_, i) => Number((start + step * i).toFixed(8)));
}

test("signals: momentum detects a clean uptrend and explains its inputs", () => {
  const series = ramp(0.075, 0.0003, 25);
  const signal = momentumSignal("HSK", series);
  assert.ok(signal);
  assert.equal(signal.side, "buy");
  assert.ok(signal.confidence > 0.5);
  assert.match(signal.why, /SMA/);
  assert.equal(signal.inputs.fast, 5);
  assert.equal(signal.inputs.slow, 20);
  assert.ok(signal.inputs.strengthPct > 0);
});

test("signals: momentum detects a downtrend", () => {
  const series = ramp(0.09, -0.0004, 25);
  const signal = momentumSignal("HSK", series);
  assert.ok(signal);
  assert.equal(signal.side, "sell");
  assert.ok(signal.inputs.strengthPct < 0);
});

test("signals: momentum stays quiet on a flat market", () => {
  const series = Array.from({ length: 25 }, () => 0.08);
  assert.equal(momentumSignal("HSK", series), null);
});

test("signals: mean reversion buys a statistically stretched dip", () => {
  const series = [...Array.from({ length: 20 }, (_, i) => 0.08 + (i % 2) * 0.0001), 0.075];
  const signal = meanReversionSignal("HSK", series);
  assert.ok(signal);
  assert.equal(signal.side, "buy");
  assert.ok(signal.zScore < -1.5);
  assert.match(signal.why, /standard deviations/);
});

test("signals: mean reversion fades a stretched rally", () => {
  const series = [...Array.from({ length: 20 }, (_, i) => 0.08 + (i % 2) * 0.0001), 0.086];
  const signal = meanReversionSignal("HSK", series);
  assert.ok(signal);
  assert.equal(signal.side, "sell");
  assert.ok(signal.zScore > 1.5);
});

test("signals: spread signal nets out fees and slippage", () => {
  const signal = spreadSignal("HSK", {
    dexPrice: 0.079,
    referencePrice: 0.08,
    feeBps: 30,
    slippageBps: 5,
    minEdgeBps: 15
  });
  assert.ok(signal);
  assert.equal(signal.side, "buy");
  assert.ok(signal.netBps > 15);
  assert.match(signal.why, /net edge/);
});

test("signals: spread below the threshold is ignored", () => {
  const signal = spreadSignal("HSK", {
    dexPrice: 0.07999,
    referencePrice: 0.08,
    feeBps: 30,
    slippageBps: 5,
    minEdgeBps: 15
  });
  assert.equal(signal, null);
});

test("signals: an absurd spread becomes a hold/circuit-breaker", () => {
  const signal = spreadSignal("HSK", {
    dexPrice: 0.2,
    referencePrice: 0.08,
    feeBps: 30,
    slippageBps: 5,
    minEdgeBps: 15,
    maxSpreadPct: 8
  });
  assert.ok(signal);
  assert.equal(signal.side, "hold");
  assert.match(signal.why, /circuit-breaker/);
});

test("signals: generateSignals merges components and preserves the strongest", () => {
  const series = ramp(0.075, 0.0003, 25);
  const signals = generateSignals(
    { ts: Date.now(), prices: { HSK: { price: series[series.length - 1] } } },
    {
      series: { HSK: series },
      spreads: { HSK: { dexPrice: 0.0745, referencePrice: 0.08 } },
      config: DEFAULT_SIGNAL_CONFIG
    }
  );
  assert.equal(signals.length, 1);
  const s = signals[0];
  assert.equal(s.symbol, "HSK");
  assert.equal(s.side, "buy");
  assert.ok(s.components.length >= 2);
  assert.ok(s.components.some((c) => c.kind === "momentum"));
  assert.ok(s.id.startsWith("sig:HSK:"));
});

test("signals: conflicting high-confidence signals produce a hold", () => {
  // Uptrend momentum says buy, but the last point is stretched far enough that
  // mean reversion says sell. Tune the config so neither dominates by 0.1.
  const series = ramp(0.075, 0.0003, 24);
  series.push(0.084);
  const signals = generateSignals(
    { ts: Date.now(), prices: { HSK: { price: series[series.length - 1] } } },
    {
      series: { HSK: series },
      config: {
        ...DEFAULT_SIGNAL_CONFIG,
        momentum: { ...DEFAULT_SIGNAL_CONFIG.momentum, minStrengthPct: 0.05 },
        combine: { conflictMargin: 1 }
      }
    }
  );
  assert.equal(signals.length, 1);
  assert.equal(signals[0].side, "hold");
  assert.equal(signals[0].kind, "conflict");
});
