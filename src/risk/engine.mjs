import { clamp, round } from "../util/math.mjs";
import { SystemClock, utcDayKey } from "../util/time.mjs";

export const RISK_LIMITS = Object.freeze({
  perTradePct: [0.1, 25],
  maxPositionPct: [1, 100],
  maxGrossExposurePct: [1, 100],
  maxDailyLossPct: [0.1, 50],
  maxTradesPerDay: [1, 200],
  cooldownSec: [0, 86_400],
  stopLossPct: [0.1, 50],
  takeProfitPct: [0.1, 200],
  minConfidence: [0, 1],
  maxSlippageBps: [1, 500],
  maxPoolImpactPct: [0.01, 100],
  staleFeedSec: [1, 3600]
});

export const DEFAULT_POLICY = Object.freeze({
  perTradePct: 2,
  maxPositionPct: 20,
  maxGrossExposurePct: 50,
  maxDailyLossPct: 3,
  maxTradesPerDay: 6,
  cooldownSec: 60,
  stopLossPct: 1.5,
  takeProfitPct: 3,
  minConfidence: 0.55,
  maxSlippageBps: 50,
  maxPoolImpactPct: 1,
  staleFeedSec: 30
});

export class PolicyError extends Error {
  constructor(message, field) {
    super(message);
    this.name = "PolicyError";
    this.field = field;
  }
}

export function validatePolicy(input, base = DEFAULT_POLICY) {
  if (!input || typeof input !== "object") throw new PolicyError("Policy must be an object");
  const out = { ...base };
  for (const [key, value] of Object.entries(input)) {
    if (!(key in RISK_LIMITS)) throw new PolicyError(`Unknown risk parameter "${key}"`, key);
    const n = Number(value);
    if (!Number.isFinite(n)) throw new PolicyError(`${key} must be a finite number`, key);
    const [min, max] = RISK_LIMITS[key];
    if (key === "maxTradesPerDay" && !Number.isInteger(n)) {
      throw new PolicyError("maxTradesPerDay must be an integer", key);
    }
    if (n < min || n > max) {
      throw new PolicyError(`${key} must be between ${min} and ${max} (got ${n})`, key);
    }
    out[key] = n;
  }
  if (out.maxGrossExposurePct < out.maxPositionPct) {
    throw new PolicyError(
      `maxGrossExposurePct (${out.maxGrossExposurePct}) must be >= maxPositionPct (${out.maxPositionPct})`,
      "maxGrossExposurePct"
    );
  }
  if (out.maxPositionPct < out.perTradePct) {
    // Allowed: the position cap simply binds before the per-trade cap. Surface
    // it in the UI instead of silently "fixing" a user's explicit choice.
    out._warnings = [`maxPositionPct (${out.maxPositionPct}%) is below perTradePct (${out.perTradePct}%)`];
  } else {
    delete out._warnings;
  }
  return out;
}

export function sizeOrder({
  equity,
  price,
  policy = DEFAULT_POLICY,
  confidence = 1,
  currentPositionNotional = 0,
  grossExposure = 0
}) {
  if (!Number.isFinite(equity) || equity <= 0 || !Number.isFinite(price) || price <= 0) {
    return { notional: 0, qty: 0, binding: "invalid_input" };
  }
  const confidenceScale = clamp(0.5 + confidence * 0.5, 0.5, 1);
  const perTrade = (equity * policy.perTradePct) / 100 * confidenceScale;
  const positionRoom = Math.max(0, (equity * policy.maxPositionPct) / 100 - currentPositionNotional);
  const grossRoom = Math.max(0, (equity * policy.maxGrossExposurePct) / 100 - grossExposure);
  const notional = Math.min(perTrade, positionRoom, grossRoom);
  const binding =
    notional === perTrade ? "per_trade" : notional === positionRoom ? "max_position" : "max_gross_exposure";
  return {
    notional: round(notional, 2),
    qty: round(notional / price, 8),
    confidenceScale: round(confidenceScale, 3),
    perTrade: round(perTrade, 2),
    positionRoom: round(positionRoom, 2),
    grossRoom: round(grossRoom, 2),
    binding
  };
}

function check(code, ok, message, { limit = null, actual = null } = {}) {
  return { code, ok, message, limit, actual };
}

/**
 * Off-chain risk engine. It is the authority for paper trading and the
 * pre-flight gate for on-chain orders; RiskVault enforces a subset on-chain.
 */
export class RiskEngine {
  constructor({ policy = DEFAULT_POLICY, startingCash = 10_000, clock = new SystemClock() } = {}) {
    if (!Number.isFinite(startingCash) || startingCash <= 0) throw new Error("startingCash must be > 0");
    this.clock = clock;
    this.policy = validatePolicy(policy);
    this.startingCash = startingCash;
    this.cash = startingCash;
    this.positions = new Map();
    this.realizedPnl = 0;
    this.feesPaid = 0;
    this.tradesToday = 0;
    this.lastTradeAt = 0;
    this.paused = false;
    this.killed = false;
    this.pauseReason = null;
    this.dayKey = utcDayKey(clock.now());
    this.dayStartEquity = startingCash;
    this.peakEquity = startingCash;
    this.lastPrices = {};
    this.recentSignalIds = new Map();
    this.tradeLog = [];
  }

  now() {
    return this.clock.now();
  }

  equity(prices = this.lastPrices) {
    let positionsValue = 0;
    for (const position of this.positions.values()) {
      const mark = Number(prices[position.symbol] ?? position.avgPrice);
      positionsValue += position.qty * mark;
    }
    return this.cash + positionsValue;
  }

  exposure(prices = this.lastPrices) {
    let total = 0;
    for (const position of this.positions.values()) {
      const mark = Number(prices[position.symbol] ?? position.avgPrice);
      total += position.qty * mark;
    }
    return total;
  }

  dayPnl(prices = this.lastPrices) {
    return this.equity(prices) - this.dayStartEquity;
  }

  mark(prices = {}) {
    this.lastPrices = { ...this.lastPrices, ...prices };
    this.rollDay();
    const equity = this.equity();
    if (equity > this.peakEquity) this.peakEquity = equity;

    const lossLimit = (this.dayStartEquity * this.policy.maxDailyLossPct) / 100;
    const dayPnl = equity - this.dayStartEquity;
    if (!this.killed && !this.paused && dayPnl <= -lossLimit) {
      this.pause("daily_loss_limit");
    }
    return this.view();
  }

  rollDay() {
    const key = utcDayKey(this.now());
    if (key === this.dayKey) return false;
    this.dayKey = key;
    this.dayStartEquity = this.equity();
    this.tradesToday = 0;
    return true;
  }

  view(prices = this.lastPrices) {
    const equity = this.equity(prices);
    const exposure = this.exposure(prices);
    const dayPnl = equity - this.dayStartEquity;
    return {
      ts: this.now(),
      equity: round(equity, 2),
      cash: round(this.cash, 2),
      exposure: round(exposure, 2),
      exposurePct: equity > 0 ? round((exposure / equity) * 100, 2) : 0,
      realizedPnl: round(this.realizedPnl, 2),
      unrealizedPnl: round(
        [...this.positions.values()].reduce((sum, p) => {
          const mark = Number(prices[p.symbol] ?? p.avgPrice);
          return sum + (mark - p.avgPrice) * p.qty;
        }, 0),
        2
      ),
      dayPnl: round(dayPnl, 2),
      dayPnlPct: this.dayStartEquity > 0 ? round((dayPnl / this.dayStartEquity) * 100, 3) : 0,
      peakEquity: round(this.peakEquity, 2),
      drawdownPct:
        this.peakEquity > 0 ? round(((this.peakEquity - equity) / this.peakEquity) * 100, 3) : 0,
      tradesToday: this.tradesToday,
      lastTradeAt: this.lastTradeAt,
      paused: this.paused,
      killed: this.killed,
      pauseReason: this.pauseReason,
      feesPaid: round(this.feesPaid, 2),
      positions: this.positionsView(prices),
      policy: publicPolicy(this.policy)
    };
  }

  positionsView(prices = this.lastPrices) {
    return [...this.positions.values()].map((p) => {
      const mark = Number(prices[p.symbol] ?? p.avgPrice);
      const notional = p.qty * mark;
      const unrealized = (mark - p.avgPrice) * p.qty;
      return {
        symbol: p.symbol,
        qty: round(p.qty, 8),
        avgPrice: round(p.avgPrice, 8),
        mark: round(mark, 8),
        notional: round(notional, 2),
        unrealizedPnl: round(unrealized, 2),
        unrealizedPct: p.avgPrice > 0 ? round(((mark - p.avgPrice) / p.avgPrice) * 100, 3) : 0,
        stopPrice: round(p.stopPrice, 8),
        takeProfitPrice: round(p.takeProfitPrice, 8),
        openedAt: p.openedAt,
        highWater: round(p.highWater, 8),
        lowWater: round(p.lowWater, 8)
      };
    });
  }

  evaluate(order, context = {}) {
    const checks = [];
    const side = order.side;
    const symbol = order.symbol;
    const price = Number(order.price);
    const qty = Number(order.qty);
    const notional = Number(order.notional ?? qty * price);
    const manual = Boolean(order.manual);
    const emergency = Boolean(order.emergency);
    const confidence = Number(order.confidence ?? (manual || emergency ? 1 : 0));
    const equity = Number(context.equity ?? this.equity(context.prices || this.lastPrices));
    const position = this.positions.get(symbol);
    const currentPositionNotional = position
      ? position.qty * Number((context.prices || this.lastPrices)[symbol] ?? price)
      : 0;
    const grossExposure = this.exposure(context.prices || this.lastPrices);

    checks.push(
      check("VALID_ORDER", ["buy", "sell"].includes(side) && Number.isFinite(qty) && qty > 0 && Number.isFinite(price) && price > 0,
        "Order must have side buy/sell, positive qty and positive price")
    );
    checks.push(check("KILL_SWITCH", !this.killed, this.killed ? `Kill switch is active: ${this.pauseReason || "manual"}` : "Kill switch is clear"));

    const lossLimit = (this.dayStartEquity * this.policy.maxDailyLossPct) / 100;
    const dayPnl = equity - this.dayStartEquity;
    const dailyLossOk = dayPnl > -lossLimit;
    if (!dailyLossOk && !this.killed && !this.paused) this.pause("daily_loss_limit");
    // Risk-reducing exits (stop-loss / take-profit) are allowed through a
    // daily-loss pause, but never through a user pause or the kill switch.
    const emergencyAllowed = emergency && this.pauseReason === "daily_loss_limit";
    checks.push(
      check(
        "DAILY_LOSS",
        dailyLossOk || emergencyAllowed,
        dailyLossOk
          ? `Day PnL $${round(dayPnl, 2)} is inside the $${round(lossLimit, 2)} daily loss budget`
          : emergencyAllowed
            ? `Day PnL $${round(dayPnl, 2)} breached the daily loss budget; allowing a risk-reducing exit`
            : `Day PnL $${round(dayPnl, 2)} breached the $${round(lossLimit, 2)} daily loss budget; trading paused`,
        { limit: -lossLimit, actual: dayPnl }
      )
    );

    checks.push(
      check(
        "PAUSED",
        !this.paused || emergencyAllowed,
        this.paused && !emergencyAllowed
          ? `Trading is paused (${this.pauseReason || "manual"}); resume or investigate before opening risk`
          : "Trading is not paused"
      )
    );

    if (!manual && !emergency) {
      checks.push(
        check(
          "CONFIDENCE",
          confidence >= this.policy.minConfidence,
          `Signal confidence ${round(confidence, 3)} ${confidence >= this.policy.minConfidence ? "meets" : "is below"} the ${this.policy.minConfidence} minimum`,
          { limit: this.policy.minConfidence, actual: confidence }
        )
      );
    }

    if (context.stale) {
      checks.push(
        check(
          "STALE_FEED",
          false,
          `Market snapshot is ${round(context.ageSec ?? 0, 1)}s old; limit is ${this.policy.staleFeedSec}s`,
          { limit: this.policy.staleFeedSec, actual: context.ageSec ?? null }
        )
      );
    }

    if (side === "buy") {
      const cap = (equity * this.policy.perTradePct) / 100;
      checks.push(
        check(
          "PER_TRADE_CAP",
          notional <= cap + 1e-9,
          `Order notional $${round(notional, 2)} ${notional <= cap ? "is inside" : "exceeds"} the ${this.policy.perTradePct}% per-trade cap ($${round(cap, 2)})`,
          { limit: round(cap, 2), actual: round(notional, 2) }
        )
      );

      const positionCap = (equity * this.policy.maxPositionPct) / 100;
      checks.push(
        check(
          "MAX_POSITION",
          currentPositionNotional + notional <= positionCap + 1e-9,
          `Position in ${symbol} would be $${round(currentPositionNotional + notional, 2)}; cap is ${this.policy.maxPositionPct}% of equity ($${round(positionCap, 2)})`,
          { limit: round(positionCap, 2), actual: round(currentPositionNotional + notional, 2) }
        )
      );

      const grossCap = (equity * this.policy.maxGrossExposurePct) / 100;
      checks.push(
        check(
          "MAX_GROSS_EXPOSURE",
          grossExposure + notional <= grossCap + 1e-9,
          `Gross exposure would be $${round(grossExposure + notional, 2)}; cap is ${this.policy.maxGrossExposurePct}% ($${round(grossCap, 2)})`,
          { limit: round(grossCap, 2), actual: round(grossExposure + notional, 2) }
        )
      );

      checks.push(
        check(
          "CASH",
          notional <= this.cash + 1e-9,
          `Order notional $${round(notional, 2)} ${notional <= this.cash ? "is covered by" : "exceeds"} cash $${round(this.cash, 2)}`,
          { limit: round(this.cash, 2), actual: round(notional, 2) }
        )
      );

      if (Number.isFinite(order.poolDepthUsd)) {
        const impactCap = (order.poolDepthUsd * this.policy.maxPoolImpactPct) / 100;
        checks.push(
          check(
            "POOL_LIQUIDITY",
            notional <= impactCap,
            `Order $${round(notional, 2)} vs pool depth $${round(order.poolDepthUsd, 2)}; max ${this.policy.maxPoolImpactPct}% = $${round(impactCap, 2)}`,
            { limit: round(impactCap, 2), actual: round(notional, 2) }
          )
        );
      }

      if (Number.isFinite(order.expectedSlippageBps)) {
        checks.push(
          check(
            "SLIPPAGE",
            order.expectedSlippageBps <= this.policy.maxSlippageBps,
            `Expected slippage ${round(order.expectedSlippageBps, 2)} bps ${order.expectedSlippageBps <= this.policy.maxSlippageBps ? "is inside" : "exceeds"} the ${this.policy.maxSlippageBps} bps limit`,
            { limit: this.policy.maxSlippageBps, actual: round(order.expectedSlippageBps, 2) }
          )
        );
      }
    }

    if (side === "sell") {
      checks.push(
        check(
          "NO_POSITION",
          Boolean(position),
          position ? `Closing ${position.qty} ${symbol}` : `No ${symbol} position to sell`
        )
      );
      checks.push(
        check(
          "SELL_SIZE",
          Boolean(position) && qty <= position.qty + 1e-9,
          position ? `Sell qty ${qty} ${qty <= position.qty ? "is within" : "exceeds"} position ${round(position.qty, 8)}` : "No position",
          { limit: position ? round(position.qty, 8) : 0, actual: round(qty, 8) }
        )
      );
    }

    if (!emergency) {
      checks.push(
        check(
          "MAX_TRADES_PER_DAY",
          this.tradesToday < this.policy.maxTradesPerDay,
          `${this.tradesToday} of ${this.policy.maxTradesPerDay} trades used today`,
          { limit: this.policy.maxTradesPerDay, actual: this.tradesToday }
        )
      );

      const readyAt = this.lastTradeAt + this.policy.cooldownSec * 1000;
      const cooldownOk = this.lastTradeAt === 0 || this.now() >= readyAt;
      checks.push(
        check(
          "COOLDOWN",
          cooldownOk,
          cooldownOk
            ? "Cooldown elapsed"
            : `Cooldown active: ${Math.ceil((readyAt - this.now()) / 1000)}s remaining`,
          { limit: this.policy.cooldownSec, actual: Math.max(0, Math.ceil((this.now() - this.lastTradeAt) / 1000)) }
        )
      );
    }

    if (order.signalId && !manual && !emergency) {
      const seen = this.recentSignalIds.get(order.signalId);
      checks.push(
        check(
          "DUPLICATE_SIGNAL",
          !seen,
          seen ? `Signal ${order.signalId} was already acted on` : "Signal is new"
        )
      );
    }

    const failures = checks.filter((c) => !c.ok);
    return {
      approved: failures.length === 0,
      checks,
      reasons: failures.map((f) => `${f.code}: ${f.message}`),
      order: {
        symbol,
        side,
        qty: round(qty, 8),
        price: round(price, 8),
        notional: round(notional, 2),
        confidence: round(confidence, 3),
        signalId: order.signalId || null,
        manual,
        emergency,
        reason: order.reason || null
      },
      equity: round(equity, 2),
      evaluatedAt: this.now()
    };
  }

  onFill(fill) {
    const { symbol, side, qty, price, fee = 0 } = fill;
    const nQty = Number(qty);
    const nPrice = Number(price);
    const nFee = Number(fee);
    if (!Number.isFinite(nQty) || nQty <= 0) throw new Error("Fill qty must be > 0");
    if (!Number.isFinite(nPrice) || nPrice <= 0) throw new Error("Fill price must be > 0");

    if (side === "buy") {
      const cost = nQty * nPrice + nFee;
      if (cost > this.cash + 1e-6) throw new Error(`Insufficient cash for fill: need ${cost}, have ${this.cash}`);
      this.cash -= cost;
      const existing = this.positions.get(symbol);
      const newQty = (existing?.qty || 0) + nQty;
      const newAvg = ((existing?.qty || 0) * (existing?.avgPrice || 0) + nQty * nPrice) / newQty;
      const stopPrice = newAvg * (1 - this.policy.stopLossPct / 100);
      const takeProfitPrice = newAvg * (1 + this.policy.takeProfitPct / 100);
      this.positions.set(symbol, {
        symbol,
        qty: newQty,
        avgPrice: newAvg,
        stopPrice,
        takeProfitPrice,
        openedAt: existing?.openedAt || this.now(),
        highWater: Math.max(existing?.highWater || nPrice, nPrice),
        lowWater: Math.min(existing?.lowWater || nPrice, nPrice)
      });
    } else {
      const position = this.positions.get(symbol);
      if (!position) throw new Error(`Cannot sell ${symbol}: no position`);
      if (nQty > position.qty + 1e-9) throw new Error(`Cannot sell ${nQty} ${symbol}: position is ${position.qty}`);
      const proceeds = nQty * nPrice - nFee;
      const realized = (nPrice - position.avgPrice) * nQty - nFee;
      this.cash += proceeds;
      this.realizedPnl += realized;
      position.qty -= nQty;
      if (position.qty <= 1e-9) {
        this.positions.delete(symbol);
      } else {
        this.positions.set(symbol, position);
      }
      fill.realizedPnl = round(realized, 4);
    }

    this.feesPaid += nFee;
    this.tradesToday += 1;
    this.lastTradeAt = this.now();
    if (fill.signalId) this.recentSignalIds.set(fill.signalId, this.now());
    this.tradeLog.push({
      ts: this.now(),
      symbol,
      side,
      qty: round(nQty, 8),
      price: round(nPrice, 8),
      fee: round(nFee, 4),
      notional: round(nQty * nPrice, 2),
      realizedPnl: fill.realizedPnl ?? null,
      reason: fill.reason || null
    });
    this.mark(this.lastPrices);
    return this.tradeLog[this.tradeLog.length - 1];
  }

  /** Returns the exit instruction for a position at the given price, if any. */
  exitFor(symbol, price) {
    const position = this.positions.get(symbol);
    if (!position || !Number.isFinite(price)) return null;
    if (price <= position.stopPrice) {
      return {
        symbol,
        side: "sell",
        qty: position.qty,
        price,
        reason: "stop_loss",
        trigger: position.stopPrice,
        detail: `Mark ${round(price, 8)} <= stop ${round(position.stopPrice, 8)}`
      };
    }
    if (price >= position.takeProfitPrice) {
      return {
        symbol,
        side: "sell",
        qty: position.qty,
        price,
        reason: "take_profit",
        trigger: position.takeProfitPrice,
        detail: `Mark ${round(price, 8)} >= take-profit ${round(position.takeProfitPrice, 8)}`
      };
    }
    for (const [sym, pos] of this.positions) {
      if (sym === symbol) {
        pos.highWater = Math.max(pos.highWater, price);
        pos.lowWater = Math.min(pos.lowWater, price);
      }
    }
    return null;
  }

  checkExits(prices = this.lastPrices) {
    const exits = [];
    for (const [symbol, position] of this.positions) {
      const price = Number(prices[symbol]);
      if (!Number.isFinite(price)) continue;
      position.highWater = Math.max(position.highWater, price);
      position.lowWater = Math.min(position.lowWater, price);
      if (price <= position.stopPrice) {
        exits.push({
          symbol,
          side: "sell",
          qty: position.qty,
          price,
          reason: "stop_loss",
          trigger: position.stopPrice
        });
      } else if (price >= position.takeProfitPrice) {
        exits.push({
          symbol,
          side: "sell",
          qty: position.qty,
          price,
          reason: "take_profit",
          trigger: position.takeProfitPrice
        });
      }
    }
    return exits;
  }

  pause(reason = "manual") {
    if (this.killed) return false;
    this.paused = true;
    this.pauseReason = reason;
    return true;
  }

  resume() {
    if (this.killed) throw new Error("Cannot resume: kill switch is active. Restart with a new vault/policy.");
    this.paused = false;
    this.pauseReason = null;
    return true;
  }

  kill(reason = "manual_kill") {
    this.killed = true;
    this.paused = true;
    this.pauseReason = reason;
    return true;
  }

  setPolicy(patch) {
    this.policy = validatePolicy(patch, this.policy);
    // Keep existing stops coherent with a changed stop/take-profit policy.
    for (const position of this.positions.values()) {
      position.stopPrice = position.avgPrice * (1 - this.policy.stopLossPct / 100);
      position.takeProfitPrice = position.avgPrice * (1 + this.policy.takeProfitPct / 100);
    }
    return publicPolicy(this.policy);
  }

  reset({ startingCash = this.startingCash } = {}) {
    this.cash = startingCash;
    this.startingCash = startingCash;
    this.positions.clear();
    this.realizedPnl = 0;
    this.feesPaid = 0;
    this.tradesToday = 0;
    this.lastTradeAt = 0;
    this.paused = false;
    this.killed = false;
    this.pauseReason = null;
    this.dayKey = utcDayKey(this.now());
    this.dayStartEquity = startingCash;
    this.peakEquity = startingCash;
    this.lastPrices = {};
    this.recentSignalIds.clear();
    this.tradeLog = [];
    return this.view();
  }
}

export function publicPolicy(policy) {
  const out = {};
  for (const key of Object.keys(RISK_LIMITS)) out[key] = policy[key];
  if (policy._warnings) out._warnings = policy._warnings;
  return out;
}
