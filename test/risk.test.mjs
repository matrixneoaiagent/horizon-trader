import test from "node:test";
import assert from "node:assert/strict";
import { RiskEngine, DEFAULT_POLICY, validatePolicy, sizeOrder, PolicyError } from "../src/risk/engine.mjs";
import { ManualClock, DAY } from "../src/util/time.mjs";

function engine(overrides = {}, startingCash = 10_000) {
  const clock = new ManualClock(Date.parse("2026-11-27T00:00:00Z"));
  const risk = new RiskEngine({
    policy: { ...DEFAULT_POLICY, cooldownSec: 0, ...overrides },
    startingCash,
    clock
  });
  return { risk, clock };
}

function buy(risk, { symbol = "HSK", qty = 100, price = 1, confidence = 1, notional = null, signalId = null, manual = false } = {}) {
  return risk.evaluate(
    { symbol, side: "buy", qty, price, notional: notional ?? qty * price, confidence, signalId, manual },
    { prices: { [symbol]: price } }
  );
}

test("risk: a compliant order is approved and every check is visible", () => {
  const { risk } = engine();
  const result = buy(risk, { qty: 100, price: 1 });
  assert.equal(result.approved, true);
  assert.equal(result.reasons.length, 0);
  assert.ok(result.checks.some((c) => c.code === "PER_TRADE_CAP" && c.ok));
  assert.ok(result.checks.some((c) => c.code === "MAX_POSITION" && c.ok));
});

test("risk: per-trade cap rejects an oversized order with an explicit reason", () => {
  const { risk } = engine();
  const result = buy(risk, { qty: 500, price: 1 });
  assert.equal(result.approved, false);
  const cap = result.checks.find((c) => c.code === "PER_TRADE_CAP");
  assert.equal(cap.ok, false);
  assert.match(result.reasons[0], /PER_TRADE_CAP/);
  assert.match(result.reasons[0], /per-trade cap/);
});

test("risk: max position cap includes the existing position", () => {
  const { risk } = engine({ perTradePct: 20, maxPositionPct: 10, maxGrossExposurePct: 50 });
  risk.onFill({ symbol: "HSK", side: "buy", qty: 700, price: 1, fee: 0 });
  const result = buy(risk, { qty: 400, price: 1 });
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some((r) => r.startsWith("MAX_POSITION")));
});

test("risk: gross exposure cap is independent of the single-asset cap", () => {
  const { risk } = engine({ perTradePct: 20, maxPositionPct: 20, maxGrossExposurePct: 20 });
  risk.onFill({ symbol: "BTC", side: "buy", qty: 1500, price: 1, fee: 0 });
  const result = buy(risk, { symbol: "ETH", qty: 1000, price: 1 });
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some((r) => r.startsWith("MAX_GROSS_EXPOSURE")));
});

test("risk: daily loss breach auto-pauses and blocks new risk", () => {
  const { risk } = engine({ perTradePct: 25, maxPositionPct: 25, maxGrossExposurePct: 25, maxDailyLossPct: 3 });
  risk.onFill({ symbol: "HSK", side: "buy", qty: 2000, price: 1, fee: 0 });
  risk.mark({ HSK: 0.8 }); // -$400 = -4% of the $10k day-start equity
  assert.equal(risk.paused, true);
  assert.equal(risk.pauseReason, "daily_loss_limit");
  const result = buy(risk, { qty: 10, price: 0.8 });
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some((r) => r.startsWith("DAILY_LOSS")));
});

test("risk: a stop-loss exit is allowed through a daily-loss pause", () => {
  const { risk } = engine({ perTradePct: 25, maxPositionPct: 25, maxGrossExposurePct: 25, maxDailyLossPct: 3 });
  risk.onFill({ symbol: "HSK", side: "buy", qty: 2000, price: 1, fee: 0 });
  risk.mark({ HSK: 0.8 });
  const exit = risk.exitFor("HSK", 0.79);
  assert.equal(exit.reason, "stop_loss");
  const result = risk.evaluate(
    { symbol: "HSK", side: "sell", qty: 2000, price: 0.79, confidence: 1, emergency: true },
    { prices: { HSK: 0.79 } }
  );
  assert.equal(result.approved, true);
  assert.ok(result.checks.some((c) => c.code === "DAILY_LOSS" && c.ok));
});

test("risk: max trades per UTC day is enforced", () => {
  const { risk } = engine({ maxTradesPerDay: 1, cooldownSec: 0, perTradePct: 25, maxPositionPct: 25 });
  risk.onFill({ symbol: "HSK", side: "buy", qty: 100, price: 1, fee: 0 });
  risk.onFill({ symbol: "HSK", side: "sell", qty: 100, price: 1, fee: 0 });
  const result = buy(risk, { qty: 10, price: 1 });
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some((r) => r.startsWith("MAX_TRADES_PER_DAY")));
});

test("risk: cooldown blocks a second entry and reports remaining time", () => {
  const { risk } = engine({ cooldownSec: 60 });
  risk.onFill({ symbol: "HSK", side: "buy", qty: 100, price: 1, fee: 0 });
  const blocked = buy(risk, { qty: 10, price: 1, signalId: "s2" });
  assert.equal(blocked.approved, false);
  assert.ok(blocked.reasons.some((r) => r.startsWith("COOLDOWN")));
  risk.clock.advance(61_000);
  const ok = buy(risk, { qty: 10, price: 1, signalId: "s3" });
  assert.equal(ok.approved, true);
});

test("risk: duplicate signal ids are rejected inside the cooldown window", () => {
  const { risk } = engine({ cooldownSec: 0 });
  risk.recentSignalIds.set("sig-1", risk.now());
  const result = buy(risk, { qty: 10, price: 1, signalId: "sig-1", confidence: 1 });
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some((r) => r.startsWith("DUPLICATE_SIGNAL")));
});

test("risk: kill switch blocks everything and cannot be resumed", () => {
  const { risk } = engine();
  risk.kill("test");
  const result = buy(risk, { qty: 10, price: 1 });
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some((r) => r.startsWith("KILL_SWITCH")));
  assert.throws(() => risk.resume(), /kill switch/i);
});

test("risk: stop-loss and take-profit levels are set on fill and trigger correctly", () => {
  const { risk } = engine({ stopLossPct: 2, takeProfitPct: 5 });
  risk.onFill({ symbol: "HSK", side: "buy", qty: 10, price: 100, fee: 0 });
  const position = risk.positions.get("HSK");
  assert.equal(position.stopPrice, 98);
  assert.equal(position.takeProfitPrice, 105);
  assert.equal(risk.exitFor("HSK", 97).reason, "stop_loss");
  assert.equal(risk.exitFor("HSK", 106).reason, "take_profit");
  assert.equal(risk.exitFor("HSK", 101), null);
});

test("risk: selling without a position is rejected", () => {
  const { risk } = engine();
  const result = risk.evaluate(
    { symbol: "HSK", side: "sell", qty: 1, price: 1, confidence: 1, emergency: true },
    { prices: { HSK: 1 } }
  );
  assert.equal(result.approved, false);
  assert.ok(result.reasons.some((r) => r.startsWith("NO_POSITION")));
});

test("risk: realized PnL accounts for fees and average cost", () => {
  const { risk } = engine();
  risk.onFill({ symbol: "HSK", side: "buy", qty: 100, price: 1, fee: 0.3 });
  risk.onFill({ symbol: "HSK", side: "buy", qty: 100, price: 1.2, fee: 0.36 });
  assert.equal(risk.positions.get("HSK").avgPrice, 1.1);
  risk.onFill({ symbol: "HSK", side: "sell", qty: 200, price: 1.3, fee: 0.78 });
  assert.ok(risk.realizedPnl > 39.15 && risk.realizedPnl < 39.3);
  assert.equal(risk.positions.has("HSK"), false);
  assert.ok(risk.cash > 10_000);
});

test("risk: day rollover resets the trade counter and daily loss budget", () => {
  const { risk, clock } = engine({ maxTradesPerDay: 1 });
  risk.onFill({ symbol: "HSK", side: "buy", qty: 10, price: 1, fee: 0 });
  assert.equal(risk.tradesToday, 1);
  clock.advance(DAY);
  risk.mark({ HSK: 1 });
  assert.equal(risk.tradesToday, 0);
  assert.equal(risk.dayKey, Math.floor(clock.now() / DAY));
});

test("risk: policy validation rejects unknown keys and out-of-range values", () => {
  assert.throws(() => validatePolicy({ nope: 1 }), PolicyError);
  assert.throws(() => validatePolicy({ perTradePct: 99 }), /between/);
  assert.throws(() => validatePolicy({ maxPositionPct: 50, maxGrossExposurePct: 20 }), /maxGrossExposurePct/);
  const p = validatePolicy({ perTradePct: 1.5, maxPositionPct: 10, maxGrossExposurePct: 20 });
  assert.equal(p.perTradePct, 1.5);
});

test("risk: sizeOrder respects confidence and position room", () => {
  const sized = sizeOrder({
    equity: 10_000,
    price: 0.08,
    policy: { ...DEFAULT_POLICY, perTradePct: 2, maxPositionPct: 20, maxGrossExposurePct: 50 },
    confidence: 1,
    currentPositionNotional: 1900,
    grossExposure: 1900
  });
  assert.equal(sized.notional, 100); // position room is the binding constraint
  assert.equal(sized.binding, "max_position");
  assert.ok(sized.qty > 0);
});
