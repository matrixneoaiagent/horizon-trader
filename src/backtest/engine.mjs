import { ManualClock, utcDayKey } from "../util/time.mjs";
import { RiskEngine, DEFAULT_POLICY, sizeOrder } from "../risk/engine.mjs";
import { PaperBroker } from "../execution/paper.mjs";
import { generateSignals, DEFAULT_SIGNAL_CONFIG } from "../signals/engine.mjs";
import { round } from "../util/math.mjs";
import { computeMetrics } from "./metrics.mjs";

export const BACKTEST_POLICY = Object.freeze({
  ...DEFAULT_POLICY,
  perTradePct: 2,
  maxPositionPct: 20,
  maxGrossExposurePct: 50,
  maxDailyLossPct: 5,
  maxTradesPerDay: 8,
  cooldownSec: 0,
  stopLossPct: 1.5,
  takeProfitPct: 3,
  minConfidence: 0.65,
  maxSlippageBps: 50,
  staleFeedSec: 3600
});

function candleSnapshot(candle, close) {
  return {
    ts: candle.ts,
    prices: {
      HSK: { symbol: "HSK", price: close, source: "backtest", ts: candle.ts }
    },
    dex: null,
    stale: false
  };
}

/**
 * Long-only spot backtest. Signals are evaluated on a candle close and filled
 * at the next candle open (no look-ahead). Stops use the candle's intrabar
 * low/high; if both stop and target are inside one candle, the stop wins.
 */
export function runBacktest({
  candles,
  startingCash = 10_000,
  policy = BACKTEST_POLICY,
  signalConfig = DEFAULT_SIGNAL_CONFIG,
  feeBps = 30,
  baseSlippageBps = 5
}) {
  if (!Array.isArray(candles) || candles.length < 30) throw new Error("Need at least 30 candles");
  const normalized = candles
    .map((c) => ({
      ts: Date.parse(c.t),
      o: Number(c.o),
      h: Number(c.h),
      l: Number(c.l),
      c: Number(c.c)
    }))
    .filter((c) => [c.ts, c.o, c.h, c.l, c.c].every(Number.isFinite))
    .sort((a, b) => a.ts - b.ts);
  if (normalized.length < 30) throw new Error("Need at least 30 valid candles");

  const clock = new ManualClock(normalized[0].ts);
  const risk = new RiskEngine({ policy, startingCash, clock });
  const broker = new PaperBroker({ feeBps, baseSlippageBps, clock });
  const equityCurve = [];
  const diagnostics = [];
  const closes = [];
  let pending = null;
  let lastDayKey = utcDayKey(normalized[0].ts);

  const fill = (order, candle, reason) => {
    try {
      const brokerFill = broker.execute({
        order: { ...order, price: order.price, reason: reason || order.reason },
        snapshot: candleSnapshot(candle, order.price),
        dex: null
      });
      const trade = risk.onFill(brokerFill);
      return { fill: brokerFill, trade };
    } catch (error) {
      diagnostics.push({ ts: candle.ts, type: "fill_error", error: error.message, order });
      return null;
    }
  };

  for (let i = 0; i < normalized.length; i += 1) {
    const candle = normalized[i];
    clock.set(candle.ts);
    const dayKey = utcDayKey(candle.ts);
    if (dayKey !== lastDayKey) {
      lastDayKey = dayKey;
      // A daily-loss pause lasts for the UTC day; a fresh day may resume.
      if (risk.paused && risk.pauseReason === "daily_loss_limit") risk.resume();
    }

    // Mark at the open so equity/day accounting is current.
    risk.mark({ HSK: candle.o });

    // 1) Pending signal from the previous close -> fill at this open.
    if (pending) {
      const price = candle.o;
      if (pending.side === "buy") {
        const equity = risk.equity({ HSK: price });
        const sized = sizeOrder({
          equity,
          price,
          policy: risk.policy,
          confidence: pending.confidence,
          currentPositionNotional: 0,
          grossExposure: risk.exposure({ HSK: price })
        });
        if (sized.notional >= 1) {
          const order = {
            symbol: "HSK",
            side: "buy",
            qty: sized.qty,
            notional: sized.notional,
            price,
            confidence: pending.confidence,
            signalId: pending.signalId,
            reason: pending.reason
          };
          const evaluation = risk.evaluate(order, { prices: { HSK: price }, equity });
          if (evaluation.approved) fill(order, candle);
          else diagnostics.push({ ts: candle.ts, type: "rejected", reasons: evaluation.reasons, order: evaluation.order });
        }
      } else if (pending.side === "sell" && risk.positions.has("HSK")) {
        const position = risk.positions.get("HSK");
        const order = {
          symbol: "HSK",
          side: "sell",
          qty: position.qty,
          price,
          confidence: 1,
          emergency: true,
          reason: pending.reason || "signal_exit"
        };
        const evaluation = risk.evaluate(order, { prices: { HSK: price }, equity: risk.equity({ HSK: price }) });
        if (evaluation.approved) fill(order, candle);
      }
      pending = null;
    }

    // 2) Intrabar stop / take-profit.
    const position = risk.positions.get("HSK");
    if (position) {
      let exit = null;
      if (candle.o <= position.stopPrice) {
        exit = { price: candle.o, reason: "stop_loss" };
      } else if (candle.l <= position.stopPrice) {
        exit = { price: position.stopPrice, reason: "stop_loss" };
      } else if (candle.o >= position.takeProfitPrice) {
        exit = { price: candle.o, reason: "take_profit" };
      } else if (candle.h >= position.takeProfitPrice) {
        exit = { price: position.takeProfitPrice, reason: "take_profit" };
      }
      if (exit) {
        const order = {
          symbol: "HSK",
          side: "sell",
          qty: position.qty,
          price: exit.price,
          confidence: 1,
          emergency: true,
          reason: exit.reason
        };
        const evaluation = risk.evaluate(order, { prices: { HSK: exit.price }, equity: risk.equity({ HSK: exit.price }) });
        if (evaluation.approved) fill(order, candle, exit.reason);
        else diagnostics.push({ ts: candle.ts, type: "exit_rejected", reasons: evaluation.reasons });
      }
    }

    // 3) Mark at the close, record equity, generate the next signal.
    closes.push(candle.c);
    risk.mark({ HSK: candle.c });
    equityCurve.push({ ts: candle.ts, t: new Date(candle.ts).toISOString(), equity: risk.equity({ HSK: candle.c }) });

    if (closes.length >= 21) {
      const snapshot = candleSnapshot(candle, candle.c);
      const signals = generateSignals(snapshot, {
        series: { HSK: closes.slice() },
        config: signalConfig
      });
      const best = signals.find((s) => s.side !== "hold");
      if (best) {
        if (best.side === "buy" && !risk.positions.has("HSK") && !risk.paused && !risk.killed) {
          pending = {
            side: "buy",
            confidence: best.confidence,
            signalId: best.id,
            reason: best.kind
          };
        } else if (best.side === "sell" && risk.positions.has("HSK")) {
          pending = { side: "sell", confidence: 1, signalId: best.id, reason: `${best.kind}_exit` };
        }
      }
    }
  }

  // Close any remaining position at the last close for a clean final equity.
  const last = normalized[normalized.length - 1];
  const remaining = risk.positions.get("HSK");
  if (remaining) {
    clock.set(last.ts);
    const order = {
      symbol: "HSK",
      side: "sell",
      qty: remaining.qty,
      price: last.c,
      confidence: 1,
      emergency: true,
      reason: "end_of_backtest"
    };
    const evaluation = risk.evaluate(order, { prices: { HSK: last.c }, equity: risk.equity({ HSK: last.c }) });
    if (evaluation.approved) fill(order, last, "end_of_backtest");
    equityCurve[equityCurve.length - 1] = {
      ts: last.ts,
      t: new Date(last.ts).toISOString(),
      equity: risk.equity({ HSK: last.c })
    };
  }

  const buyAndHoldPct = ((normalized[normalized.length - 1].c - normalized[0].c) / normalized[0].c) * 100;
  const metrics = computeMetrics({
    equityCurve,
    trades: risk.tradeLog,
    startingCash,
    periodsPerYear: 365 * 6,
    buyAndHoldPct
  });

  return {
    metrics,
    equityCurve,
    trades: risk.tradeLog,
    diagnostics,
    policy: risk.policy,
    config: {
      startingCash,
      feeBps,
      baseSlippageBps,
      candles: normalized.length,
      first: new Date(normalized[0].ts).toISOString(),
      last: new Date(normalized[normalized.length - 1].ts).toISOString()
    },
    final: risk.view({ HSK: last.c })
  };
}
