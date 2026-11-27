#!/usr/bin/env node
/**
 * Zero-dependency dashboard + chat server.
 *
 *   node src/server.mjs
 *   FEED_MODE=live CHAIN_PROFILE=mainnet node src/server.mjs
 *
 * In live mode the HSKSwap mainnet pool is read-only. No transaction is ever
 * signed or sent by this process.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { loadConfig, publicConfig } from "./config.mjs";
import { buildRuntime } from "./runtime.mjs";

const UI_DIR = resolve(process.cwd(), "ui");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png"
};

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload)
  });
  res.end(payload);
}

async function readBody(req, limit = 16_384) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error("Request body too large");
  }
  return body;
}

async function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  let path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (path.includes("..")) return json(res, 400, { error: "bad path" });
  if (!["/index.html", "/app.js", "/styles.css", "/favicon.svg"].includes(path)) {
    return json(res, 404, { error: "not found" });
  }
  try {
    const data = await readFile(join(UI_DIR, path), "utf8");
    res.writeHead(200, {
      "content-type": MIME[extname(path)] || "text/plain; charset=utf-8",
      "cache-control": "no-cache"
    });
    res.end(data);
  } catch {
    json(res, 404, { error: "not found" });
  }
}

async function main() {
  const config = loadConfig(process.env);
  let runtime = await buildRuntime(config, { onFallback: (error) => console.error(`Live feed failed (${error.message}); falling back to the simulator.`) });
  const startedAt = Date.now();

  // Populate the first snapshot/signal before serving so the dashboard is not
  // blank for the first polling interval.
  try {
    await runtime.agent.tick();
  } catch (error) {
    runtime.error = error.message;
    console.error("initial tick failed:", error.message);
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");

      if (req.method === "GET" && url.pathname === "/api/health") {
        return json(res, 200, {
          ok: true,
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
          mode: runtime.mode,
          chainId: config.chain.chainId
        });
      }

      if (req.method === "GET" && url.pathname === "/api/state") {
        return json(res, 200, {
          ...runtime.agent.state(),
          feedMode: runtime.mode,
          config: publicConfig(config),
          error: runtime.error
        });
      }

      if (req.method === "POST" && url.pathname === "/api/chat") {
        const raw = await readBody(req);
        let message = "";
        try {
          message = JSON.parse(raw || "{}").message || "";
        } catch {
          return json(res, 400, { error: "Body must be JSON: {\"message\":\"status\"}" });
        }
        if (typeof message !== "string" || !message.trim()) {
          return json(res, 400, { error: "message is required" });
        }
        const result = await runtime.agent.handleChat(message.slice(0, 500));
        return json(res, 200, { ...result, state: { ...result.state, feedMode: runtime.mode } });
      }

      if (req.method === "POST" && url.pathname === "/api/reset") {
        runtime = await buildRuntime(config, {
          onFallback: (error) => console.error(`Live feed failed on reset (${error.message}); using simulator.`)
        });
        await runtime.agent.refreshMarket();
        return json(res, 200, { ok: true, state: { ...runtime.agent.state(), feedMode: runtime.mode } });
      }

      if (req.method === "GET") return serveStatic(req, res);
      return json(res, 405, { error: "method not allowed" });
    } catch (error) {
      console.error("request failed:", error);
      return json(res, 500, { error: error.message });
    }
  });

  const intervalMs = runtime.mode === "live" ? 15_000 : 4_000;
  let ticking = false;
  const timer = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      await runtime.agent.tick();
    } catch (error) {
      runtime.error = error.message;
      console.error("tick failed:", error.message);
    } finally {
      ticking = false;
    }
  }, intervalMs);

  server.listen(config.port, config.host, () => {
    console.log(`Horizon Trader UI: http://${config.host}:${config.port}`);
    console.log(`mode=${runtime.mode} chain=${config.chain.name} (${config.chain.chainId}) execution=paper`);
    if (runtime.error) console.log(`warning: ${runtime.error}`);
  });

  const shutdown = () => {
    clearInterval(timer);
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("Server failed:", error);
  process.exitCode = 1;
});
