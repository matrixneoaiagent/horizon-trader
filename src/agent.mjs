import { parseChat, CHAT_HELP } from "./chat/parser.mjs";
import { generateSignals, spreadInputs, DEFAULT_SIGNAL_CONFIG } from "./signals/engine.mjs";
import { sizeOrder, RiskEngine, DEFAULT_POLICY as RISK_DEFAULT_POLICY } from "./risk/engine.mjs";
import { PaperBroker } from "./execution/paper.mjs";
import { priceOf } from "./market/feeds.mjs";
import { feedAgeSec } from "./market/monitor.mjs";
import { formatPct, formatUsd, round, uid } from "./util/math.mjs";
import { SystemClock } from "./util/time.mjs";

function isFreshAge(ageSec, limitSec) {
  return Number.isFinite(ageSec) && ageSec <= limitSec;
}

/**
 * The orchestrator. It is deliberately deterministic: signals are explainable
 * quant rules, risk checks are explicit, and every action produces a receipt.
 */
export class TradingAgent {
  constructor({
    feed,
    monitor,
    risk = null,
    broker = null,
    clock = new SystemClock(),
    assets = ["HSK", "BTC", "ETH", "SOL"],
    startingCash = 10_000,
    policy = RISK_DEFAULT_POLICY,
    feeBps = 30,
    baseSlippageBps = 5,
    mode = "paper",
    chain = null,
    executionMode = "paper",
    signalConfig = DEFAULT_SIGNAL_CONFIG,
    maxReceipts = 80
  } = {}) {
    if (!feed) throw new Error("TradingAgent needs a feed");
    if (!monitor) throw new Error("TradingAgent needs a monitor");
    this.feed = feed;
    this.monitor = monitor;
    this.clock = clock;
    this.assets = assets;
    this.risk =
      risk ||
      new RiskEngine({
        policy,
        startingCash,
        clock
      });
    this.broker = broker || new PaperBroker({ feeBps, baseSlippageBps, clock });
    this.mode = mode;
    this.chain = chain;
    this.executionMode = executionMode;
    this.signalConfig = signalConfig;
    this.maxReceipts = maxReceipts;
    this.receipts = [];
    this.signals = [];
    this.lastSnapshot = null;
    this.equityHistory = [];
    this.chatLog = [];
    this.tickCount = 0;
  }

  seedHistory(rows) {
    this.monitor.seedHistory(rows);
  }

  /** Pull a fresh snapshot without generating signals or placing orders. */
  async refreshMarket() {
    const snapshot = await this.monitor.refresh();
    this.lastSnapshot = snapshot;
    const prices = Object.fromEntries(Object.entries(snapshot.prices || {}).map(([s, q]) => [s, q.price]));
    this.risk.mark(prices);
    this.recordEquity();
    return snapshot;
  }

  pushReceipt(receipt) {
    const withId = {
      id: receipt.id || uid("rcpt"),
      ts: receipt.ts || this.clock.now(),
      ...receipt
    };
    this.receipts.push(withId);
    if (this.receipts.length > this.maxReceipts) this.receipts.splice(0, this.receipts.length - this.maxReceipts);
    return withId;
  }

  recordEquity() {
    const view = this.risk.view();
    const last = this.equityHistory[this.equityHistory.length - 1];
    if (!last || last.ts !== this.clock.now() || last.equity !== view.equity) {
      this.equityHistory.push({ ts: this.clock.now(), equity: view.equity, dayPnl: view.dayPnl });
      if (this.equityHistory.length > 240) this.equityHistory.shift();
    }
  }

  async tick() {
    const snapshot = await this.monitor.refresh();
    this.lastSnapshot = snapshot;
    this.tickCount += 1;
    const prices = Object.fromEntries(Object.entries(snapshot.prices || {}).map(([s, q]) => [s, q.price]));
    const ageSec = feedAgeSec(snapshot, this.clock.now());
    const stale = !isFreshAge(ageSec, this.risk.policy.staleFeedSec);
    this.risk.mark(prices);

    const receipts = [];

    // 1) Risk-reducing exits run before new entries. Stops are emergency orders,
    //    so they can close through a daily-loss pause, but never through a user
    //    pause or the kill switch.
    for (const exit of this.risk.checkExits(prices)) {
      const exitFillPrice = this.monitor.executionPrice(snapshot, exit.symbol);
      const receipt = await this.executeOrder({
        order: {
          symbol: exit.symbol,
          side: "sell",
          qty: exit.qty,
          price: Number.isFinite(exitFillPrice) ? exitFillPrice : prices[exit.symbol],
          reason: exit.reason,
          emergency: true,
          confidence: 1
        },
        snapshot,
        prices,
        ageSec,
        stale,
        context: exit
      });
      receipts.push(receipt);
    }

    // 2) Generate fresh, explainable signals.
    const spreads = {};
    const hskSpread = spreadInputs(snapshot, "HSK");
    if (hskSpread) spreads.HSK = hskSpread;
    const series = Object.fromEntries(this.assets.map((s) => [s, this.monitor.series(s)]));
    this.signals = generateSignals(snapshot, { series, spreads, config: this.signalConfig });

    // 3) Try at most one new entry/exit per tick. If a stop/take-profit fired,
    //    or an exit failed, do not immediately recycle the freed cash into a
    //    fresh signal.
    let acted = receipts.length > 0;
    for (const signal of this.signals) {
      if (acted || signal.side === "hold") continue;
      if (signal.side === "sell" && !this.risk.positions.has(signal.symbol)) continue;

      const referencePrice = priceOf(snapshot, signal.symbol);
      const executionPrice = this.monitor.executionPrice(snapshot, signal.symbol);
      if (!Number.isFinite(executionPrice) || !Number.isFinite(referencePrice)) continue;

      const position = this.risk.positions.get(signal.symbol);
      const currentPositionNotional = position ? position.qty * referencePrice : 0;
      const view = this.risk.view(prices);
      let order;
      if (signal.side === "buy") {
        const sized = sizeOrder({
          equity: view.equity,
          price: executionPrice,
          policy: this.risk.policy,
          confidence: signal.confidence,
          currentPositionNotional,
          grossExposure: view.exposure
        });
        if (sized.notional < 1) continue;
        order = {
          symbol: signal.symbol,
          side: "buy",
          qty: sized.qty,
          notional: sized.notional,
          price: executionPrice,
          confidence: signal.confidence,
          signalId: signal.id,
          reason: signal.kind,
          poolDepthUsd: Number.isFinite(snapshot?.dex?.liquidityDepth) ? snapshot.dex.liquidityDepth : undefined,
          sized
        };
      } else {
        order = {
          symbol: signal.symbol,
          side: "sell",
          qty: position.qty,
          price: executionPrice,
          confidence: signal.confidence,
          signalId: signal.id,
          reason: signal.kind
        };
      }

      const receipt = await this.executeOrder({ order, snapshot, prices, ageSec, stale });
      receipts.push(receipt);
      if (receipt.type === "trade" || receipt.type === "execution_error") acted = true;
    }

    this.recordEquity();
    return { snapshot, signals: this.signals, receipts, state: this.state() };
  }

  async executeOrder({ order, snapshot, prices, ageSec, stale, context = {} }) {
    const evaluation = this.risk.evaluate(order, {
      prices,
      stale,
      ageSec,
      equity: this.risk.equity(prices)
    });

    if (!evaluation.approved) {
      return this.pushReceipt({
        type: "risk_rejection",
        symbol: order.symbol,
        side: order.side,
        order: evaluation.order,
        reasons: evaluation.reasons,
        checks: evaluation.checks.filter((c) => !c.ok),
        context: context.reason ? { exitReason: context.reason, trigger: context.trigger } : null
      });
    }

    try {
      const fill = this.broker.execute({
        order,
        snapshot,
        dex: snapshot?.dex || null
      });
      const trade = this.risk.onFill(fill);
      const view = this.risk.view(prices);
      const receipt = this.pushReceipt({
        type: "trade",
        venue: this.executionMode === "onchain" ? "onchain-unsigned" : "paper",
        symbol: fill.symbol,
        side: fill.side,
        order: evaluation.order,
        fill: {
          qty: fill.qty,
          price: fill.price,
          midPrice: fill.midPrice,
          notional: fill.notional,
          fee: fill.fee,
          feeBps: fill.feeBps,
          slippageBps: fill.slippageBps,
          impactBps: fill.impactBps
        },
        reason: order.reason || null,
        realizedPnl: trade.realizedPnl ?? null,
        equityAfter: view.equity,
        cashAfter: view.cash,
        position: view.positions.find((p) => p.symbol === fill.symbol) || null,
        riskChecks: evaluation.checks.map((c) => ({ code: c.code, ok: c.ok })),
        message: `${fill.side.toUpperCase()} ${fill.qty} ${fill.symbol} @ ${fill.price}`
      });
      return receipt;
    } catch (error) {
      return this.pushReceipt({
        type: "execution_error",
        symbol: order.symbol,
        side: order.side,
        error: error.message,
        order: evaluation.order
      });
    }
  }

  async handleChat(message) {
    const parsed = parseChat(message);
    const ts = this.clock.now();
    this.chatLog.push({ ts, role: "user", message: String(message) });
    if (this.chatLog.length > 40) this.chatLog.shift();

    let reply;
    let receipt = null;

    if (!parsed.ok) {
      reply = parsed.error;
    } else {
      switch (parsed.intent) {
        case "help":
          reply = CHAT_HELP;
          break;
        case "status":
          reply = this.statusReply();
          break;
        case "positions":
          reply = this.positionsReply();
          break;
        case "pnl":
          reply = this.pnlReply();
          break;
        case "risk":
          reply = this.riskReply();
          break;
        case "signals":
          reply = this.signalsReply();
          break;
        case "pause": {
          this.risk.pause("manual");
          receipt = this.pushReceipt({ type: "control", action: "pause", reason: "manual", message: "Trading paused by chat" });
          reply = "Trading paused. Existing positions stay open; stop-loss exits are still checked, but new risk is blocked.";
          break;
        }
        case "resume": {
          try {
            this.risk.resume();
            receipt = this.pushReceipt({ type: "control", action: "resume", message: "Trading resumed by chat" });
            reply = "Trading resumed. The same caps and daily-loss budget are still active.";
          } catch (error) {
            reply = error.message;
          }
          break;
        }
        case "stop": {
          this.risk.kill("manual_kill");
          receipt = this.pushReceipt({ type: "control", action: "kill", message: "Kill switch activated by chat" });
          reply = "Kill switch active. All new orders are rejected. Restart with a fresh state/vault to trade again.";
          break;
        }
        case "reset": {
          this.risk.reset();
          this.receipts = [];
          this.signals = [];
          this.equityHistory = [];
          this.chatLog = [];
          reply = "Paper state reset to the starting balance.";
          break;
        }
        case "set": {
          try {
            const before = this.risk.policy[parsed.key];
            const policy = this.risk.setPolicy({ [parsed.key]: parsed.value });
            receipt = this.pushReceipt({
              type: "policy_change",
              parameter: parsed.key,
              before,
              after: policy[parsed.key],
              message: `Set ${parsed.key} to ${policy[parsed.key]}`
            });
            reply = `Risk policy updated: ${parsed.key} = ${policy[parsed.key]}. ${describePolicyKey(parsed.key)}`;
          } catch (error) {
            reply = `Rejected policy change: ${error.message}`;
          }
          break;
        }
        case "order": {
          const result = await this.manualOrder(parsed);
          reply = result.reply;
          receipt = result.receipt;
          break;
        }
        case "backtest":
          reply = "Run the reproducible backtest with: node src/backtest/run.mjs --data data/hsk-30d-4h.json";
          break;
        default:
          reply = CHAT_HELP;
      }
    }

    this.chatLog.push({ ts, role: "agent", message: reply, receiptId: receipt?.id || null });
    return { ok: parsed.ok, reply, receipt, state: this.state() };
  }

  async manualOrder(parsed) {
    const snapshot = this.lastSnapshot || (await this.monitor.refresh());
    this.lastSnapshot = snapshot;
    const prices = Object.fromEntries(Object.entries(snapshot.prices || {}).map(([s, q]) => [s, q.price]));
    const price = this.monitor.executionPrice(snapshot, parsed.symbol);
    if (!Number.isFinite(price)) {
      return { reply: `No live price for ${parsed.symbol}. Try status or wait for the next tick.`, receipt: null };
    }

    const position = this.risk.positions.get(parsed.symbol);
    let qty = parsed.qty;
    if (parsed.side === "sell") {
      if (!position) {
        const receipt = this.pushReceipt({
          type: "risk_rejection",
          symbol: parsed.symbol,
          side: "sell",
          order: { symbol: parsed.symbol, side: "sell", qty: null, price },
          reasons: [`NO_POSITION: No ${parsed.symbol} position to sell`],
          checks: [{ code: "NO_POSITION", ok: false }]
        });
        return { reply: `Blocked: no ${parsed.symbol} position to sell.`, receipt };
      }
      if (parsed.all) qty = position.qty;
      else if (parsed.percent) qty = (position.qty * parsed.percent) / 100;
      else if (parsed.notional) qty = parsed.notional / price;
    } else if (parsed.notional) {
      qty = parsed.notional / price;
    }
    qty = round(qty, 8);

    const order = {
      symbol: parsed.symbol,
      side: parsed.side,
      qty,
      notional: parsed.notional || round(qty * price, 2),
      price,
      confidence: 1,
      manual: true,
      reason: "chat_manual"
    };

    const ageSec = feedAgeSec(snapshot, this.clock.now());
    const stale = !isFreshAge(ageSec, this.risk.policy.staleFeedSec);
    const receipt = await this.executeOrder({ order, snapshot, prices, ageSec, stale });
    if (receipt.type === "trade") {
      return {
        reply: `Filled: ${receipt.message}. Fee $${receipt.fill.fee}. Equity $${receipt.equityAfter}.`,
        receipt
      };
    }
    const reasons = receipt.reasons || [receipt.error || "execution failed"];
    return { reply: `Blocked by risk engine:\n- ${reasons.join("\n- ")}`, receipt };
  }

  statusReply() {
    const view = this.risk.view();
    const flags = [view.paused ? `PAUSED (${view.pauseReason})` : "ACTIVE", view.killed ? "KILLED" : null]
      .filter(Boolean)
      .join(" / ");
    return [
      `Horizon Trader — ${flags}`,
      `Equity ${formatUsd(view.equity)} | cash ${formatUsd(view.cash)} | exposure ${formatPct(view.exposurePct)}`,
      `Day PnL ${formatUsd(view.dayPnl)} (${formatPct(view.dayPnlPct)}) | realized ${formatUsd(view.realizedPnl)}`,
      `Trades today ${view.tradesToday}/${view.policy.maxTradesPerDay} | positions ${view.positions.length}`,
      `Targets: ${this.assets.join(", ")}`
    ].join("\n");
  }

  positionsReply() {
    const view = this.risk.view();
    if (!view.positions.length) return "No open positions.";
    return view.positions
      .map(
        (p) =>
          `${p.symbol}: ${p.qty} @ ${p.avgPrice} | mark ${p.mark} | PnL ${formatUsd(p.unrealizedPnl)} (${formatPct(
            p.unrealizedPct
          )}) | stop ${p.stopPrice} | TP ${p.takeProfitPrice}`
      )
      .join("\n");
  }

  pnlReply() {
    const view = this.risk.view();
    return [
      `Equity: ${formatUsd(view.equity)} (start ${formatUsd(this.risk.startingCash)})`,
      `Total PnL: ${formatUsd(view.equity - this.risk.startingCash)} | realized ${formatUsd(view.realizedPnl)} | unrealized ${formatUsd(view.unrealizedPnl)}`,
      `Day PnL: ${formatUsd(view.dayPnl)} (${formatPct(view.dayPnlPct)})`,
      `Fees: ${formatUsd(view.feesPaid)} | drawdown ${formatPct(view.drawdownPct)}`
    ].join("\n");
  }

  riskReply() {
    const p = this.risk.policy;
    return [
      `per-trade ${p.perTradePct}% | max position ${p.maxPositionPct}% | gross ${p.maxGrossExposurePct}%`,
      `daily loss ${p.maxDailyLossPct}% | stop ${p.stopLossPct}% | take profit ${p.takeProfitPct}%`,
      `max trades/day ${p.maxTradesPerDay} | cooldown ${p.cooldownSec}s | min confidence ${p.minConfidence}`,
      `max slippage ${p.maxSlippageBps} bps | kill switch ${this.risk.killed ? "ON" : "off"} | ${this.risk.paused ? `paused (${this.risk.pauseReason})` : "active"}`
    ].join("\n");
  }

  signalsReply() {
    if (!this.signals.length) return "No signals yet. Run a tick or wait for the next refresh.";
    return this.signals
      .slice(0, 6)
      .map(
        (s) =>
          `${s.symbol} ${s.side.toUpperCase()} ${s.confidence} [${s.kind}] — ${s.why}`
      )
      .join("\n");
  }

  state() {
    const view = this.risk.view();
    const snapshot = this.lastSnapshot;
    const perTradeCap = (view.equity * view.policy.perTradePct) / 100;
    const maxPositionCap = (view.equity * view.policy.maxPositionPct) / 100;
    const grossCap = (view.equity * view.policy.maxGrossExposurePct) / 100;
    const dailyLossBudget = (this.risk.dayStartEquity * view.policy.maxDailyLossPct) / 100;
    return {
      ts: this.clock.now(),
      mode: this.mode,
      executionMode: this.executionMode,
      chain: this.chain
        ? { name: this.chain.name, chainId: this.chain.chainId, explorer: this.chain.explorer }
        : null,
      tick: this.tickCount,
      assets: this.assets,
      startingCash: this.risk.startingCash,
      equity: view.equity,
      cash: view.cash,
      exposure: view.exposure,
      exposurePct: view.exposurePct,
      pnl: round(view.equity - this.risk.startingCash, 2),
      pnlPct: round(((view.equity - this.risk.startingCash) / this.risk.startingCash) * 100, 3),
      dayPnl: view.dayPnl,
      dayPnlPct: view.dayPnlPct,
      realizedPnl: view.realizedPnl,
      unrealizedPnl: view.unrealizedPnl,
      feesPaid: view.feesPaid,
      drawdownPct: view.drawdownPct,
      positions: view.positions,
      policy: view.policy,
      paused: view.paused,
      killed: view.killed,
      pauseReason: view.pauseReason,
      tradesToday: view.tradesToday,
      riskUsage: {
        perTradeCapUsd: round(perTradeCap, 2),
        maxPositionCapUsd: round(maxPositionCap, 2),
        grossCapUsd: round(grossCap, 2),
        dailyLossBudgetUsd: round(dailyLossBudget, 2),
        dailyLossUsedUsd: round(Math.max(0, -view.dayPnl), 2),
        dailyLossUsedPct: dailyLossBudget > 0 ? round((Math.max(0, -view.dayPnl) / dailyLossBudget) * 100, 2) : 0,
        exposureUsedPct: grossCap > 0 ? round((view.exposure / grossCap) * 100, 2) : 0
      },
      prices: snapshot?.prices || {},
      dex: snapshot?.dex || null,
      priceHistory: this.monitor.rows("HSK").slice(-80),
      signals: this.signals,
      receipts: this.receipts.slice(-30).reverse(),
      equityHistory: this.equityHistory,
      chat: this.chatLog.slice(-12),
      riskChecks: this.receipts
        .filter((r) => r.type === "risk_rejection")
        .slice(-1)
        .flatMap((r) => r.checks || [])
    };
  }
}

function describePolicyKey(key) {
  const map = {
    perTradePct: "This caps the notional of any single new entry.",
    maxPositionPct: "This caps the marked value of one asset.",
    maxGrossExposurePct: "This caps all positions combined.",
    maxDailyLossPct: "Breaching this auto-pauses new risk.",
    maxTradesPerDay: "Entries stop after this many fills per UTC day.",
    cooldownSec: "Minimum wait between entries.",
    stopLossPct: "Each new position gets this stop.",
    takeProfitPct: "Each new position gets this target.",
    minConfidence: "Signals below this are ignored.",
    maxSlippageBps: "Orders above this expected slippage are rejected.",
    maxPoolImpactPct: "Orders above this share of pool depth are rejected.",
    staleFeedSec: "Data older than this blocks new risk."
  };
  return map[key] || "";
}
