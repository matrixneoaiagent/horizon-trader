#!/usr/bin/env node
/**
 * One-command offline demo. No network, no keys, no chain writes.
 *
 *   node src/demo.mjs
 *   node src/demo.mjs --json
 */
import { buildDemoScenario } from "./demoScenario.mjs";
import { MockPriceFeed } from "./market/feeds.mjs";
import { MarketMonitor } from "./market/monitor.mjs";
import { TradingAgent } from "./agent.mjs";
import { RiskEngine, DEFAULT_POLICY } from "./risk/engine.mjs";
import { PaperBroker } from "./execution/paper.mjs";
import { ManualClock, MINUTE } from "./util/time.mjs";
import { HSK_TESTNET } from "./constants.mjs";

const jsonOnly = process.argv.includes("--json");
const log = (...args) => {
  if (!jsonOnly) console.log(...args);
};

function section(title) {
  log(`\n=== ${title} ===`);
}

function printReceipt(receipt) {
  log(`RECEIPT ${JSON.stringify(receipt)}`);
}

export async function runDemo() {
  const scenario = buildDemoScenario();
  const clock = new ManualClock(scenario.start + 20 * 5 * MINUTE);
  const feed = new MockPriceFeed({ steps: scenario.steps, startTs: clock.now(), stepMs: 5 * MINUTE });
  const monitor = new MarketMonitor({ feed, assets: ["HSK", "BTC", "ETH", "SOL"] });
  const policy = {
    ...DEFAULT_POLICY,
    perTradePct: 2,
    maxPositionPct: 20,
    maxGrossExposurePct: 50,
    maxDailyLossPct: 3,
    maxTradesPerDay: 6,
    cooldownSec: 60,
    stopLossPct: 1.5,
    takeProfitPct: 3,
    minConfidence: 0.55,
    staleFeedSec: 300
  };
  const risk = new RiskEngine({ policy, startingCash: 10_000, clock });
  const broker = new PaperBroker({ feeBps: 30, baseSlippageBps: 5, clock });
  const agent = new TradingAgent({
    feed,
    monitor,
    risk,
    broker,
    clock,
    assets: ["HSK", "BTC", "ETH", "SOL"],
    startingCash: 10_000,
    mode: "demo",
    executionMode: "paper",
    chain: HSK_TESTNET
  });

  agent.seedHistory(scenario.history);
  const lastHistory = scenario.history[scenario.history.length - 1];
  risk.mark(lastHistory.prices);

  section("1. Market + signal + valid trade");
  log(`Seeded ${scenario.history.length} pre-market points; last HSK ${lastHistory.prices.HSK}`);
  const tick1 = await agent.tick();
  log(`Snapshot ${new Date(tick1.snapshot.ts).toISOString()} HSK ${tick1.snapshot.prices.HSK.price}`);
  for (const signal of tick1.signals.slice(0, 3)) {
    log(`SIGNAL ${signal.symbol} ${signal.side} conf=${signal.confidence} [${signal.kind}]`);
    log(`  why: ${signal.why}`);
  }
  const trade1 = tick1.receipts.find((r) => r.type === "trade");
  if (trade1) printReceipt(trade1);
  log(
    trade1
      ? `=> executed ${trade1.side} ${trade1.fill.qty} HSK at ${trade1.fill.price}; equity $${trade1.equityAfter}`
      : "=> no trade (scenario invariant failed)"
  );

  section("2. Over-risk manual order is blocked");
  clock.set(scenario.steps[1].ts);
  await agent.refreshMarket();
  const overRisk = await agent.handleChat("buy 5000 HSK");
  if (overRisk.receipt) printReceipt(overRisk.receipt);
  log(`CHAT REPLY: ${overRisk.reply}`);

  section("3. Stop-loss hits");
  clock.set(scenario.steps[2].ts);
  const tick3 = await agent.tick();
  const stop = tick3.receipts.find((r) => r.type === "trade" && r.reason === "stop_loss");
  if (stop) printReceipt(stop);
  log(
    stop
      ? `=> stop-loss closed ${stop.fill.qty} HSK at ${stop.fill.price}; realized PnL $${stop.realizedPnl}`
      : "=> no stop-loss (scenario invariant failed)"
  );

  section("4. Pause via chat, then a new signal is blocked");
  clock.set(scenario.steps[3].ts);
  const pause = await agent.handleChat("pause");
  if (pause.receipt) printReceipt(pause.receipt);
  const tick4 = await agent.tick();
  const pausedReject = tick4.receipts.find(
    (r) => r.type === "risk_rejection" && r.reasons.some((x) => x.startsWith("PAUSED"))
  );
  if (pausedReject) printReceipt(pausedReject);
  log(`CHAT REPLY: ${pause.reply}`);

  const final = agent.state();
  const checks = {
    validTradeExecuted: Boolean(trade1),
    perTradeCapBlocked: Boolean(overRisk.receipt?.reasons?.some((r) => r.startsWith("PER_TRADE_CAP"))),
    stopLossExecuted: Boolean(stop),
    pauseRecorded: pause.receipt?.action === "pause",
    pausedSignalBlocked: Boolean(pausedReject),
    flatAfterStop: stop ? final.positions.length === 0 : false,
    noKillSwitch: final.killed === false
  };
  const passed = Object.values(checks).every(Boolean);

  const summary = {
    demo: passed ? "PASS" : "FAIL",
    checks,
    receipts: {
      validTrade: trade1 || null,
      overRiskRejection: overRisk.receipt || null,
      stopLoss: stop || null,
      pause: pause.receipt || null,
      pausedSignalRejection: pausedReject || null
    },
    final: {
      equity: final.equity,
      cash: final.cash,
      pnl: final.pnl,
      pnlPct: final.pnlPct,
      dayPnl: final.dayPnl,
      positions: final.positions,
      paused: final.paused,
      pauseReason: final.pauseReason,
      killed: final.killed,
      tradesToday: final.tradesToday
    }
  };

  if (jsonOnly) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    section("Summary");
    log(`Equity $${final.equity} | PnL $${final.pnl} (${final.pnlPct}%) | positions ${final.positions.length}`);
    log(`Paused=${final.paused} (${final.pauseReason}) | killed=${final.killed} | trades=${final.tradesToday}`);
    log(`Checks: ${JSON.stringify(checks)}`);
    log(`DEMO ${passed ? "PASS" : "FAIL"}`);
    log(`\nMachine-readable summary:\n${JSON.stringify(summary, null, 2)}`);
  }

  if (!passed) process.exitCode = 1;
  return { summary, agent };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  runDemo().catch((error) => {
    console.error("DEMO FAILED:", error);
    process.exitCode = 1;
  });
}
