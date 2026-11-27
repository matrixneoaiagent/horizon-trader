#!/usr/bin/env node
/**
 * Reproducible backtest:
 *   node src/backtest/run.mjs --data data/hsk-30d-4h.json
 *   node src/backtest/run.mjs --data data/hsk-30d-4h.json --json
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runBacktest } from "./engine.mjs";
import { formatPct, formatUsd } from "../util/math.mjs";

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const file = arg("--data", "data/hsk-30d-4h.json");
const jsonOnly = process.argv.includes("--json");
const startingCash = Number(arg("--cash", "10000"));

async function main() {
  const path = resolve(process.cwd(), file);
  const raw = JSON.parse(await readFile(path, "utf8"));
  const candles = raw.candles || raw;
  if (!Array.isArray(candles)) throw new Error(`Expected a candles array in ${path}`);
  const result = runBacktest({ candles, startingCash });

  if (jsonOnly) {
    console.log(JSON.stringify({ source: file, ...result }, null, 2));
    return;
  }

  const m = result.metrics;
  console.log(`Horizon Trader — backtest`);
  console.log(`Data: ${file} | ${result.config.candles} candles | ${result.config.first} -> ${result.config.last}`);
  console.log(`Policy: ${result.policy.perTradePct}% per trade | ${result.policy.maxPositionPct}% max position | ${result.policy.stopLossPct}% stop | ${result.policy.takeProfitPct}% target`);
  console.log("");
  console.log(`Start equity      ${formatUsd(m.startingCash)}`);
  console.log(`Final equity      ${formatUsd(m.finalEquity)}`);
  console.log(`Total return      ${formatPct(m.totalReturnPct)}`);
  console.log(`Buy & hold        ${formatPct(m.buyAndHoldPct)}`);
  console.log(`Max drawdown      ${formatPct(-m.maxDrawdownPct)}`);
  console.log(`Sharpe (annual.)  ${m.sharpe}`);
  console.log(`Trades / fills    ${m.trades} / ${m.fills}`);
  console.log(`Win rate          ${m.winRatePct}%`);
  console.log(`Profit factor     ${m.profitFactor}`);
  console.log(`Avg trade         ${formatPct(m.avgTradePct)}`);
  console.log(`Gross win / loss  ${formatUsd(m.grossWin)} / ${formatUsd(-m.grossLoss)}`);
  if (result.diagnostics.length) {
    console.log(`Diagnostics       ${result.diagnostics.length} rejected/failed fills (see JSON output)`);
  }
  console.log("");
  console.log("Reproduce: node src/backtest/run.mjs --data data/hsk-30d-4h.json");
  console.log("Note: 30 days of 4h CoinGecko OHLC, long-only spot, 30 bps fee, 5 bps base slippage.");
}

main().catch((error) => {
  console.error("BACKTEST FAILED:", error);
  process.exitCode = 1;
});
