import test from "node:test";
import assert from "node:assert/strict";
import { parseChat, parseSetValue } from "../src/chat/parser.mjs";

test("chat: simple intents parse", () => {
  for (const word of ["status", "positions", "pnl", "risk", "signals", "help", "pause", "resume", "stop", "reset"]) {
    const parsed = parseChat(word);
    assert.equal(parsed.ok, true, word);
    assert.equal(parsed.intent, word);
  }
  assert.equal(parseChat("pos").intent, "positions");
});

test("chat: set risk accepts percentages", () => {
  const parsed = parseChat("set risk 2%");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.intent, "set");
  assert.equal(parsed.key, "perTradePct");
  assert.equal(parsed.value, 2);
});

test("chat: multi-word risk keys and decimals", () => {
  assert.deepEqual(
    (({ key, value }) => ({ key, value }))(parseChat("set max position 12.5%")),
    { key: "maxPositionPct", value: 12.5 }
  );
  assert.equal(parseChat("set daily loss 2.5%").key, "maxDailyLossPct");
  assert.equal(parseChat("set stop loss 1.2%").key, "stopLossPct");
  assert.equal(parseChat("set take profit 4%").key, "takeProfitPct");
  assert.equal(parseChat("set max trades 8").key, "maxTradesPerDay");
  assert.equal(parseChat("set max trades 8").value, 8);
});

test("chat: durations and confidence conversions", () => {
  assert.equal(parseChat("set cooldown 2m").value, 120);
  assert.equal(parseChat("set cooldown 1h").value, 3600);
  assert.equal(parseChat("set confidence 55%").value, 0.55);
  assert.equal(parseChat("set confidence 0.65").value, 0.65);
  assert.equal(parseChat("set slippage 25").value, 25);
  assert.equal(parseChat("set slippage 0.5%").value, 50);
});

test("chat: assets list is normalized and deduplicated", () => {
  const parsed = parseChat("set assets hsk, btc,eth,HSK");
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value, ["HSK", "BTC", "ETH"]);
});

test("chat: buy and sell orders", () => {
  assert.deepEqual(
    (({ side, symbol, qty }) => ({ side, symbol, qty }))(parseChat("buy 500 HSK")),
    { side: "buy", symbol: "HSK", qty: 500 }
  );
  const notional = parseChat("buy $500 HSK");
  assert.equal(notional.side, "buy");
  assert.equal(notional.notional, 500);
  assert.equal(notional.qty, null);
  const half = parseChat("sell 50% HSK");
  assert.equal(half.percent, 50);
  assert.equal(parseChat("sell all HSK").all, true);
});

test("chat: invalid commands fail with guidance, not an exception", () => {
  const bad = parseChat("fly me to the moon");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Unknown command/);
  assert.equal(parseChat("set risk").ok, false);
  assert.equal(parseChat("set bogus 2%").ok, false);
  assert.equal(parseChat("buy nope HSK").ok, false);
  assert.equal(parseChat("buy 500").ok, false);
});

test("chat: parseSetValue rejects out-of-range/negative values", () => {
  assert.equal(parseSetValue("perTradePct", "-1").ok, false);
  assert.equal(parseSetValue("cooldownSec", "soon").ok, false);
  assert.equal(parseSetValue("maxTradesPerDay", "1.5").ok, false);
  assert.equal(parseSetValue("assets", "").ok, false);
});
