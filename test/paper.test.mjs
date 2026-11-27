import test from "node:test";
import assert from "node:assert/strict";
import { MockDex, PaperBroker } from "../src/execution/paper.mjs";
import { ManualClock } from "../src/util/time.mjs";

test("mock DEX: buy quote moves price against the buyer and charges the fee", () => {
  const dex = new MockDex({ baseReserve: 1_000_000, quoteReserve: 80_000, feeBps: 30 });
  assert.ok(Math.abs(dex.price - 0.08) < 1e-12);
  const quote = dex.quoteBuyQuote(100);
  assert.ok(quote.baseOut > 0);
  assert.ok(quote.avgPrice > dex.price);
  assert.ok(quote.impactBps > 0);
  assert.ok(quote.feeQuote > 0);
  const before = dex.snapshot();
  dex.swapBuyQuote(100);
  assert.ok(dex.quoteReserve > before.quoteReserve);
  assert.ok(dex.baseReserve < before.baseReserve);
  assert.equal(dex.swaps, 1);
});

test("mock DEX: sell quote and reserves update", () => {
  const dex = new MockDex({ baseReserve: 1_000_000, quoteReserve: 80_000 });
  const quote = dex.quoteSellBase(1000);
  assert.ok(quote.quoteOut > 0);
  assert.ok(quote.avgPrice < dex.price);
  const before = dex.snapshot();
  dex.swapSellBase(1000);
  assert.ok(dex.baseReserve > before.baseReserve);
  assert.ok(dex.quoteReserve < before.quoteReserve);
});

test("paper broker: buy pays slippage and fee; sell receives less", () => {
  const clock = new ManualClock();
  const broker = new PaperBroker({ feeBps: 30, baseSlippageBps: 5, clock });
  const dex = { depthUsd: 250_000 };
  const buyOrder = { symbol: "HSK", side: "buy", qty: 1000, price: 0.08, notional: 80 };
  const buy = broker.execute({ order: buyOrder, snapshot: { dex }, dex });
  assert.ok(buy.price > 0.08);
  assert.ok(buy.fee > 0);
  assert.equal(buy.venue, "paper");

  const sellOrder = { symbol: "HSK", side: "sell", qty: 1000, price: 0.08, notional: 80 };
  const sell = broker.execute({ order: sellOrder, snapshot: { dex }, dex });
  assert.ok(sell.price < 0.08);
  assert.ok(sell.fee > 0);
});

test("paper broker: deeper pool means less impact", () => {
  const broker = new PaperBroker({ feeBps: 0, baseSlippageBps: 0 });
  const order = { symbol: "HSK", side: "buy", qty: 1000, price: 0.08, notional: 80 };
  const shallow = broker.quote({ order, dex: { depthUsd: 10_000 } });
  const deep = broker.quote({ order, dex: { depthUsd: 1_000_000 } });
  assert.ok(shallow.impactBps > deep.impactBps);
  assert.ok(shallow.slippageBps > deep.slippageBps);
});
