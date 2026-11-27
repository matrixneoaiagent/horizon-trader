import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runBacktest } from "../src/backtest/engine.mjs";

test("backtest: the committed HSK sample produces finite, reproducible metrics", async () => {
  const raw = JSON.parse(await readFile(new URL("../data/hsk-30d-4h.json", import.meta.url), "utf8"));
  const result = runBacktest({ candles: raw.candles, startingCash: 10_000 });
  const m = result.metrics;
  assert.equal(result.config.candles, 180);
  assert.equal(result.equityCurve.length, 180);
  assert.ok(Number.isFinite(m.totalReturnPct));
  assert.ok(Number.isFinite(m.maxDrawdownPct));
  assert.ok(Number.isFinite(m.sharpe));
  assert.ok(Number.isFinite(m.winRatePct));
  assert.ok(m.maxDrawdownPct >= 0 && m.maxDrawdownPct <= 100);
  assert.ok(m.trades >= 0);
  assert.ok(m.startingCash === 10_000);
  assert.ok(result.policy.perTradePct > 0);
});

test("backtest: is deterministic across runs", async () => {
  const raw = JSON.parse(await readFile(new URL("../data/hsk-30d-4h.json", import.meta.url), "utf8"));
  const a = runBacktest({ candles: raw.candles });
  const b = runBacktest({ candles: raw.candles });
  assert.deepEqual(a.metrics, b.metrics);
  assert.deepEqual(a.equityCurve, b.equityCurve);
});

test("backtest: rejects a too-short dataset", () => {
  assert.throws(() => runBacktest({ candles: [{ t: "2026-01-01T00:00:00Z", o: 1, h: 1, l: 1, c: 1 }] }), /30 candles/);
});
