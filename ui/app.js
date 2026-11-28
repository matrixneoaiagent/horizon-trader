const $ = (id) => document.getElementById(id);
const state = {
  data: null,
  chart: "equity",
  busy: false,
  lastStateAt: 0
};

const num = (value, digits = 2) => {
  if (!Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
};
const usd = (value, digits = 2) => (Number.isFinite(Number(value)) ? `$${num(value, digits)}` : "—");
const pct = (value, digits = 2) => {
  if (!Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)}%`;
};
const price = (value) => {
  if (!Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  if (n >= 1000) return num(n, 2);
  if (n >= 1) return num(n, 4);
  return num(n, 6);
};
const esc = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const tone = (value) => (Number(value) > 0 ? "green" : Number(value) < 0 ? "red" : "");
const ago = (ts) => {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
};

async function getState() {
  try {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.data = data;
    state.lastStateAt = Date.now();
    render(data);
  } catch (error) {
    showBanner(`Dashboard disconnected: ${error.message}. Is \`node src/server.mjs\` running?`);
  }
}

function showBanner(message) {
  const el = $("banner");
  el.textContent = message;
  el.classList.remove("hidden");
}

function render(data) {
  renderHeader(data);
  renderStats(data);
  renderPositions(data);
  renderRisk(data);
  renderSignals(data);
  renderReceipts(data);
  renderChat(data);
  renderMarket(data);
  drawChart();
}

function renderHeader(data) {
  const mode = $("mode-pill");
  mode.className = `pill ${data.mode === "live" ? "" : "amber"}`;
  mode.innerHTML = `<span class="dot"></span><span>${data.mode === "live" ? "LIVE · read-only" : "SIMULATED"}</span>`;
  $("chain-pill").textContent = `${data.chain?.name || "HSK"} · #${data.chain?.chainId || "?"}`;
  $("exec-pill").textContent = String(data.executionMode || "paper").toUpperCase();
  if (data.error) showBanner(String(data.error));
  else if (data.chain?.chainId === 133) {
    showBanner("Testnet profile: prices and PnL are in test-USDT sandbox units, not USD.");
  }
}

function renderStats(data) {
  $("equity").textContent = usd(data.equity);
  $("cash").textContent = `cash ${usd(data.cash)} · start ${usd(data.startingCash)}`;
  $("pnl").textContent = usd(data.pnl);
  $("pnl").className = tone(data.pnl);
  $("pnl-pct").textContent = pct(data.pnlPct);
  $("pnl-pct").className = `sub ${tone(data.pnl)}`;
  $("day-pnl").textContent = usd(data.dayPnl);
  $("day-pnl").className = tone(data.dayPnl);
  $("day-pnl-pct").textContent = pct(data.dayPnlPct);
  $("day-pnl-pct").className = `sub ${tone(data.dayPnl)}`;
  $("exposure").textContent = usd(data.exposure);
  $("exposure-pct").textContent = `${pct(data.exposurePct)} of equity`;
  $("drawdown").textContent = pct(-Math.abs(Number(data.drawdownPct || 0)));
  $("drawdown").className = Number(data.drawdownPct) > 0 ? "amber" : "";

  const riskState = $("risk-state");
  if (data.killed) {
    riskState.textContent = "KILLED";
    riskState.className = "red";
  } else if (data.paused) {
    riskState.textContent = "PAUSED";
    riskState.className = "amber";
  } else {
    riskState.textContent = "ACTIVE";
    riskState.className = "green";
  }
  $("risk-sub").textContent = `${data.tradesToday}/${data.policy?.maxTradesPerDay} trades · ${data.positions?.length || 0} positions`;
  $("chat-state").textContent = data.paused ? "paused" : data.killed ? "killed" : "online";
  $("chat-state").className = `tag ${data.paused || data.killed ? "amber" : "green"}`;
  $("risk-tag").textContent = data.killed ? "KILLED" : data.paused ? "PAUSED" : "ACTIVE";
  $("risk-tag").className = `tag ${data.killed ? "red" : data.paused ? "amber" : "green"}`;
}

function renderMarket(data) {
  const hsk = data.prices?.HSK?.price;
  $("hsk-price").textContent = hsk ? `$${price(hsk)}` : "—";
  const dexPrice = data.dex?.priceUsd ?? data.dex?.price;
  $("dex-price").textContent = Number.isFinite(dexPrice) ? `${price(dexPrice)} ${data.dex?.unit || ""}` : "—";
  let spread = null;
  if (Number.isFinite(hsk) && Number.isFinite(dexPrice) && hsk > 0) spread = ((dexPrice - hsk) / hsk) * 100;
  $("spread").textContent = spread === null ? "—" : pct(spread, 3);
  $("spread").className = spread === null ? "" : tone(-spread);
  $("price-source").textContent = data.prices?.HSK?.source || data.dex?.source || "—";
  $("chart-sub").textContent = state.chart === "equity" ? "paper equity, USD" : "HSK reference price, USD";
}

function renderPositions(data) {
  const body = $("positions-body");
  const positions = data.positions || [];
  $("position-count").textContent = `${positions.length} open`;
  if (!positions.length) {
    body.innerHTML = `<tr><td colspan="8" class="empty">No open positions. The agent is waiting for an approved signal.</td></tr>`;
    return;
  }
  body.innerHTML = positions
    .map(
      (p) => `<tr>
        <td><strong>${esc(p.symbol)}</strong></td>
        <td class="num">${num(p.qty, 4)}</td>
        <td class="num">${price(p.avgPrice)}</td>
        <td class="num">${price(p.mark)}</td>
        <td class="num">${usd(p.notional)}</td>
        <td class="num ${tone(p.unrealizedPnl)}">${usd(p.unrealizedPnl)} <span class="muted">(${pct(p.unrealizedPct)})</span></td>
        <td class="num amber">${price(p.stopPrice)}</td>
        <td class="num green">${price(p.takeProfitPrice)}</td>
      </tr>`
    )
    .join("");
}

function renderRisk(data) {
  const p = data.policy || {};
  const u = data.riskUsage || {};
  const cells = [
    ["Per trade", usd(u.perTradeCapUsd)],
    ["Max position", usd(u.maxPositionCapUsd)],
    ["Gross exposure", usd(u.grossCapUsd)],
    ["Daily loss", usd(u.dailyLossBudgetUsd)],
    ["Stop / target", `${p.stopLossPct}% / ${p.takeProfitPct}%`],
    ["Cooldown", `${p.cooldownSec}s`],
    ["Max trades", `${data.tradesToday}/${p.maxTradesPerDay}`],
    ["Min confidence", `${Math.round((p.minConfidence || 0) * 100)}%`]
  ];
  $("risk-grid").innerHTML = cells
    .map(([label, value]) => `<div class="risk-cell"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`)
    .join("");

  const lossUsed = Math.min(100, Number(u.dailyLossUsedPct || 0));
  $("loss-meter").style.width = `${lossUsed}%`;
  $("loss-meter").parentElement.classList.toggle("danger", lossUsed > 70);
  $("loss-meter-label").textContent = `${usd(u.dailyLossUsedUsd)} / ${usd(u.dailyLossBudgetUsd)} used`;

  const expUsed = Math.min(100, Number(u.exposureUsedPct || 0));
  $("exposure-meter").style.width = `${expUsed}%`;
  $("exposure-meter-label").textContent = `${usd(data.exposure)} / ${usd(u.grossCapUsd)} (${num(expUsed, 1)}%)`;
}

function renderSignals(data) {
  const signals = data.signals || [];
  $("signal-count").textContent = `${signals.length} signal${signals.length === 1 ? "" : "s"}`;
  const el = $("signals");
  if (!signals.length) {
    el.innerHTML = `<div class="empty-note">No actionable signal. The engine needs at least 21 price points and a move above its thresholds.</div>`;
    return;
  }
  el.innerHTML = signals
    .slice(0, 6)
    .map(
      (s) => `<div class="signal">
        <div class="signal-top">
          <div class="signal-name">
            <span class="badge ${esc(s.side)}">${esc(s.side)}</span>
            <strong>${esc(s.symbol)}</strong>
            <span class="muted">${esc(s.kind)}</span>
          </div>
          <span class="conf">conf ${Number(s.confidence).toFixed(2)}</span>
        </div>
        <p>${esc(s.why)}</p>
        <div class="conf-bar"><span style="width:${Math.round(Number(s.confidence) * 100)}%"></span></div>
      </div>`
    )
    .join("");
}

function receiptTitle(r) {
  if (r.type === "trade") return `${r.side?.toUpperCase()} ${r.fill?.qty ?? ""} ${r.symbol} @ ${r.fill?.price ?? ""}`;
  if (r.type === "risk_rejection") return r.reasons?.[0] || "Order rejected";
  if (r.type === "execution_error") return r.error || "Execution error";
  if (r.type === "control") return r.message || r.action;
  if (r.type === "policy_change") return r.message || `${r.parameter} updated`;
  return r.type;
}

function renderReceipts(data) {
  const receipts = (data.receipts || []).slice(0, 8);
  const el = $("receipts");
  if (!receipts.length) {
    el.innerHTML = `<div class="empty-note">No receipts yet. The first approved or rejected order will appear here.</div>`;
    return;
  }
  el.innerHTML = receipts
    .map(
      (r) => `<details class="receipt">
        <summary>
          <span class="rt ${esc(r.type)}">${esc(r.type.replaceAll("_", " "))}</span>
          <span class="rmsg">${esc(receiptTitle(r))}</span>
          <span class="muted" style="margin-left:auto">${esc(ago(r.ts))}</span>
        </summary>
        <pre>${esc(JSON.stringify(r, null, 2))}</pre>
      </details>`
    )
    .join("");
}

function renderChat(data) {
  const log = $("chat-log");
  const messages = data.chat || [];
  if (!messages.length) return;
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  log.innerHTML = messages
    .map(
      (m) => `<div class="msg ${m.role === "user" ? "user" : "agent"}"><p>${esc(m.message)}</p></div>`
    )
    .join("");
  if (atBottom) log.scrollTop = log.scrollHeight;
}

async function sendChat(message) {
  if (state.busy) return;
  const text = String(message || "").trim();
  if (!text) return;
  state.busy = true;
  const input = $("chat-input");
  input.value = "";
  const log = $("chat-log");
  log.insertAdjacentHTML("beforeend", `<div class="msg user"><p>${esc(text)}</p></div>`);
  log.scrollTop = log.scrollHeight;
  const send = $("chat-form").querySelector("button");
  send.disabled = true;
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: text })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.state) {
      state.data = { ...state.data, ...data.state };
      render(state.data);
    }
  } catch (error) {
    log.insertAdjacentHTML("beforeend", `<div class="msg agent"><p class="red">Chat failed: ${esc(error.message)}</p></div>`);
  } finally {
    state.busy = false;
    send.disabled = false;
    input.focus();
  }
}

function chartPoints() {
  const data = state.data || {};
  if (state.chart === "price") {
    return (data.priceHistory || []).map((p) => ({ ts: p.ts, value: p.price }));
  }
  const points = (data.equityHistory || []).map((p) => ({ ts: p.ts, value: p.equity }));
  if (points.length === 1) points.unshift({ ts: points[0].ts - 60_000, value: data.startingCash || points[0].value });
  return points;
}

function drawChart() {
  const canvas = $("chart");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);

  const pad = { left: 8, right: 76, top: 10, bottom: 22 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const points = chartPoints().filter((p) => Number.isFinite(p.value));
  if (points.length < 2) {
    ctx.fillStyle = "#4f627a";
    ctx.font = "11px monospace";
    ctx.fillText("waiting for the first ticks…", pad.left + 8, pad.top + 24);
    return;
  }

  let min = Math.min(...points.map((p) => p.value));
  let max = Math.max(...points.map((p) => p.value));
  const span = max - min || Math.max(1, max * 0.001);
  min -= span * 0.08;
  max += span * 0.08;
  const x = (i) => pad.left + (i / (points.length - 1)) * plotW;
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * plotH;

  ctx.strokeStyle = "#142133";
  ctx.lineWidth = 1;
  ctx.font = "10px monospace";
  ctx.fillStyle = "#4f627a";
  for (let i = 0; i <= 3; i += 1) {
    const gy = pad.top + (i / 3) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, gy);
    ctx.lineTo(pad.left + plotW, gy);
    ctx.stroke();
    const value = max - (i / 3) * (max - min);
    // Pick axis precision from the visible range. A fixed 0 decimals printed
    // four identical "$10,000" labels during small drawdowns.
    const axisDigits = max - min >= 100 ? 0 : max - min >= 5 ? 1 : 2;
    ctx.fillText(state.chart === "equity" ? `$${num(value, axisDigits)}` : price(value), pad.left + plotW + 8, gy + 3);
  }

  const rising = points[points.length - 1].value >= points[0].value;
  const stroke = rising ? "#35d39a" : "#ff6b6b";
  const fillTop = rising ? "rgba(53,211,154,.22)" : "rgba(255,107,107,.18)";

  const gradient = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
  gradient.addColorStop(0, fillTop);
  gradient.addColorStop(1, "rgba(7,11,18,0)");
  ctx.beginPath();
  ctx.moveTo(x(0), pad.top + plotH);
  points.forEach((p, i) => ctx.lineTo(x(i), y(p.value)));
  ctx.lineTo(x(points.length - 1), pad.top + plotH);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(x(i), y(p.value)) : ctx.lineTo(x(i), y(p.value))));
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.8;
  ctx.shadowColor = stroke;
  ctx.shadowBlur = 8;
  ctx.stroke();
  ctx.shadowBlur = 0;

  const last = points[points.length - 1];
  ctx.fillStyle = stroke;
  ctx.beginPath();
  ctx.arc(x(points.length - 1), y(last.value), 3.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = "10px monospace";
  ctx.fillStyle = "#7f93ad";
  ctx.fillText(new Date(points[0].ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), pad.left, h - 6);
  const endLabel = new Date(last.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  ctx.fillText(endLabel, pad.left + plotW - ctx.measureText(endLabel).width, h - 6);
}

function wire() {
  $("chat-form").addEventListener("submit", (event) => {
    event.preventDefault();
    sendChat($("chat-input").value);
  });
  $("quick").addEventListener("click", (event) => {
    const cmd = event.target.closest("button")?.dataset?.cmd;
    if (cmd) sendChat(cmd);
  });
  $("reset-btn").addEventListener("click", async () => {
    if (!confirm("Reset the paper portfolio to the starting balance?")) return;
    try {
      const res = await fetch("/api/reset", { method: "POST" });
      const data = await res.json();
      if (data.state) {
        state.data = { ...state.data, ...data.state };
        render(state.data);
      }
    } catch (error) {
      showBanner(`Reset failed: ${error.message}`);
    }
  });
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.chart = tab.dataset.chart;
      document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
      renderMarket(state.data || {});
      drawChart();
    });
  });
  window.addEventListener("resize", () => drawChart());
}

wire();
getState();
setInterval(() => {
  if (!document.hidden) getState();
}, 2000);
