#!/usr/bin/env node
/**
 * One-shot CLI.
 *
 *   node src/cli.mjs status
 *   node src/cli.mjs risk
 *   node src/cli.mjs chat "buy 5000 HSK"
 *   node src/cli.mjs tick
 *   node src/cli.mjs status --json
 */
import { loadConfig } from "./config.mjs";
import { buildRuntime } from "./runtime.mjs";

const action = (process.argv[2] || "status").toLowerCase();
const jsonOnly = process.argv.includes("--json");
const words = process.argv.slice(3).filter((a) => !a.startsWith("--"));
const message = words.join(" ");

const config = loadConfig(process.env);
const runtime = await buildRuntime(config, {
  onFallback: (error) => console.error(`Live feed failed (${error.message}); using simulator.`)
});
const agent = runtime.agent;

await agent.refreshMarket();

if (action === "tick") {
  const result = await agent.tick();
  if (jsonOnly) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const receipt of result.receipts) console.log(JSON.stringify(receipt));
    console.log(agent.statusReply());
  }
} else if (action === "chat") {
  const result = await agent.handleChat(message || "status");
  if (jsonOnly) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.reply);
    if (result.receipt) console.log(`\nRECEIPT ${JSON.stringify(result.receipt)}`);
  }
} else if (action === "risk") {
  console.log(agent.riskReply());
} else if (action === "signals") {
  const result = await agent.tick();
  console.log(agent.signalsReply());
  if (jsonOnly) console.log(JSON.stringify(result.signals, null, 2));
} else if (action === "status") {
  if (jsonOnly) console.log(JSON.stringify(agent.state(), null, 2));
  else console.log(agent.statusReply());
} else {
  console.error(`Unknown action "${action}". Use status | risk | signals | tick | chat "<message>"`);
  process.exitCode = 2;
}
