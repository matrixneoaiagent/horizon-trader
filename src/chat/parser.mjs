/**
 * Pure chat parser. No side effects, no I/O, so it is easy to test.
 * Supported: status, positions, pnl, risk, signals, help, pause, resume, stop,
 * reset, set <risk parameter> <value>, buy/sell <qty|$notional|%|all> <symbol>.
 */

const SIMPLE = new Set([
  "status",
  "positions",
  "pos",
  "pnl",
  "risk",
  "signals",
  "help",
  "pause",
  "resume",
  "stop",
  "reset"
]);

const KEY_ALIASES = [
  ["max daily loss", "maxDailyLossPct"],
  ["max daily loss pct", "maxDailyLossPct"],
  ["daily loss", "maxDailyLossPct"],
  ["max gross exposure", "maxGrossExposurePct"],
  ["gross exposure", "maxGrossExposurePct"],
  ["max position", "maxPositionPct"],
  ["max pos", "maxPositionPct"],
  ["position size", "maxPositionPct"],
  ["per trade risk", "perTradePct"],
  ["per-trade risk", "perTradePct"],
  ["per trade", "perTradePct"],
  ["trade size", "perTradePct"],
  ["risk per trade", "perTradePct"],
  ["risk", "perTradePct"],
  ["max trades", "maxTradesPerDay"],
  ["trades per day", "maxTradesPerDay"],
  ["max trades per day", "maxTradesPerDay"],
  ["trades", "maxTradesPerDay"],
  ["cooldown", "cooldownSec"],
  ["stop loss", "stopLossPct"],
  ["stoploss", "stopLossPct"],
  ["stop-loss", "stopLossPct"],
  ["take profit", "takeProfitPct"],
  ["takeprofit", "takeProfitPct"],
  ["take-profit", "takeProfitPct"],
  ["min confidence", "minConfidence"],
  ["confidence", "minConfidence"],
  ["slippage", "maxSlippageBps"],
  ["max slippage", "maxSlippageBps"],
  ["assets", "assets"],
  ["target assets", "assets"]
];

const PCT_KEYS = new Set([
  "perTradePct",
  "maxPositionPct",
  "maxGrossExposurePct",
  "maxDailyLossPct",
  "stopLossPct",
  "takeProfitPct"
]);

function normalizeKey(text) {
  const cleaned = text.toLowerCase().replace(/\s+/g, " ").trim();
  const exact = KEY_ALIASES.find(([alias]) => alias === cleaned);
  if (exact) return exact[1];
  // Longest alias wins, so "max daily loss" beats "daily loss" / "loss".
  const sorted = [...KEY_ALIASES].sort((a, b) => b[0].length - a[0].length);
  const prefix = sorted.find(([alias]) => cleaned.startsWith(`${alias} `));
  return prefix ? prefix[1] : null;
}

function parseDurationSeconds(value) {
  const m = String(value).trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hour|hours)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] || "s";
  if (unit.startsWith("h")) return n * 3600;
  if (unit.startsWith("m") && !unit.startsWith("ms")) return n * 60;
  return n;
}

export function parseSetValue(key, rawValue) {
  const value = String(rawValue).trim();
  if (key === "assets") {
    const assets = value
      .split(/[,\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (!assets.length) return { ok: false, error: "assets needs at least one symbol, e.g. set assets HSK,BTC,ETH" };
    if (assets.length > 10) return { ok: false, error: "At most 10 assets are supported" };
    if (assets.some((s) => !/^[A-Z0-9]{2,12}$/.test(s))) return { ok: false, error: "Asset symbols must be 2-12 letters/digits" };
    return { ok: true, value: [...new Set(assets)] };
  }

  if (key === "cooldownSec") {
    const seconds = parseDurationSeconds(value);
    if (seconds === null) return { ok: false, error: "cooldown must be seconds or a duration such as 60s, 2m, 1h" };
    return { ok: true, value: seconds };
  }

  if (key === "maxTradesPerDay") {
    const n = Number(value.replace(/,/g, ""));
    if (!Number.isInteger(n)) return { ok: false, error: "max trades must be a whole number" };
    return { ok: true, value: n };
  }

  const cleaned = value.replace(/,/g, "").replace(/%$/, "");
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return { ok: false, error: `"${rawValue}" is not a number` };

  if (key === "minConfidence") {
    // Accept 0.55, 55%, or 55 for convenience; store a 0..1 fraction.
    if (/%$/.test(value) || n > 1) return { ok: true, value: n / 100 };
    return { ok: true, value: n };
  }

  if (key === "maxSlippageBps") {
    if (/%$/.test(value)) return { ok: true, value: n * 100 };
    return { ok: true, value: n };
  }

  if (PCT_KEYS.has(key)) {
    if (n < 0) return { ok: false, error: "percentage cannot be negative" };
    return { ok: true, value: n };
  }

  return { ok: true, value: n };
}

function parseSet(rest) {
  const text = rest.trim();
  // "assets" is the only key whose value may contain spaces ("hsk, btc, eth").
  const lower = text.toLowerCase();
  const assetAlias = ["target assets", "assets"].find((alias) => lower.startsWith(`${alias} `));
  if (assetAlias) {
    const parsed = parseSetValue("assets", text.slice(assetAlias.length).trim());
    return parsed.ok
      ? { ok: true, intent: "set", key: "assets", value: parsed.value, display: `set assets ${parsed.value.join(",")}` }
      : parsed;
  }
  const match = text.match(/^(.+?)\s+(\S+)$/);
  if (!match) return { ok: false, error: "Usage: set <risk parameter> <value>, e.g. set risk 2%" };
  const key = normalizeKey(match[1]);
  if (!key) {
    return {
      ok: false,
      error: `Unknown risk parameter "${match[1]}". Try: risk, max position, daily loss, stop loss, take profit, max trades, cooldown, confidence, slippage, assets`
    };
  }
  const parsed = parseSetValue(key, match[2]);
  if (!parsed.ok) return parsed;
  return { ok: true, intent: "set", key, value: parsed.value, display: `set ${key} ${match[2]}` };
}

function parseOrder(side, rest) {
  const text = rest.trim();
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length < 2) {
    return { ok: false, error: `Usage: ${side} <qty|$notional|%|all> <symbol>, e.g. ${side} 500 HSK` };
  }
  const symbol = parts[parts.length - 1].toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(symbol)) return { ok: false, error: `Invalid symbol "${parts[parts.length - 1]}"` };
  const sizeToken = parts.slice(0, -1).join(" ");
  const cleaned = sizeToken.replace(/,/g, "");

  if (side === "sell" && /^all$/i.test(cleaned)) {
    return { ok: true, intent: "order", side, symbol, all: true, qty: null, notional: null };
  }
  if (side === "sell" && /%$/.test(cleaned)) {
    const pct = Number(cleaned.replace(/%$/, ""));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return { ok: false, error: "Sell percentage must be between 0 and 100" };
    return { ok: true, intent: "order", side, symbol, percent: pct, qty: null, notional: null };
  }
  if (cleaned.startsWith("$")) {
    const notional = Number(cleaned.slice(1));
    if (!Number.isFinite(notional) || notional <= 0) return { ok: false, error: "Notional must be a positive number" };
    return { ok: true, intent: "order", side, symbol, qty: null, notional };
  }
  const qty = Number(cleaned);
  if (!Number.isFinite(qty) || qty <= 0) {
    return { ok: false, error: `Could not parse size "${sizeToken}". Use a number, $notional, % or all.` };
  }
  return { ok: true, intent: "order", side, symbol, qty, notional: null };
}

export function parseChat(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return { ok: false, error: "Type help to see the commands." };
  const lower = raw.toLowerCase().replace(/\s+/g, " ");

  if (SIMPLE.has(lower)) {
    if (lower === "pos") return { ok: true, intent: "positions", raw };
    return { ok: true, intent: lower, raw };
  }

  if (lower === "resume trading") return { ok: true, intent: "resume", raw };
  if (lower === "kill switch") return { ok: true, intent: "stop", raw };

  if (lower.startsWith("set ")) {
    const parsed = parseSet(raw.slice(4));
    return parsed.ok ? { ...parsed, raw } : parsed;
  }

  if (lower.startsWith("buy ")) {
    const parsed = parseOrder("buy", raw.slice(4));
    return parsed.ok ? { ...parsed, raw } : parsed;
  }

  if (lower.startsWith("sell ")) {
    const parsed = parseOrder("sell", raw.slice(5));
    return parsed.ok ? { ...parsed, raw } : parsed;
  }

  if (lower === "bt" || lower === "backtest") return { ok: true, intent: "backtest", raw };

  return {
    ok: false,
    error:
      `Unknown command "${raw}". Try: status, positions, pnl, risk, signals, set risk 2%, ` +
      `buy 500 HSK, sell 50% HSK, pause, resume, stop, help`
  };
}

export const CHAT_HELP = [
  "status | positions | pnl | risk | signals",
  "set risk 2%            per-trade cap",
  "set max position 20%   max position per asset",
  "set daily loss 3%      auto-pause threshold",
  "set stop loss 1.5%     stop-loss per position",
  "set take profit 3%     take-profit per position",
  "set max trades 6       trades per UTC day",
  "set cooldown 60s       pause between entries",
  "set confidence 55%     minimum signal confidence",
  "set assets HSK,BTC,ETH target assets",
  "buy 500 HSK | buy $500 HSK | sell 50% HSK | sell all HSK",
  "pause | resume | stop (kill switch) | reset"
].join("\n");
