import { mean, round, stddev } from "../util/math.mjs";

export function maxDrawdown(equityCurve) {
  let peak = -Infinity;
  let maxDd = 0;
  let peakAt = null;
  let troughAt = null;
  for (const point of equityCurve) {
    if (point.equity > peak) {
      peak = point.equity;
      peakAt = point;
    }
    const dd = peak > 0 ? (peak - point.equity) / peak : 0;
    if (dd > maxDd) {
      maxDd = dd;
      troughAt = point;
    }
  }
  return {
    maxDrawdownPct: round(maxDd * 100, 3),
    peakAt: peakAt?.t || null,
    troughAt: troughAt?.t || null
  };
}

export function computeMetrics({
  equityCurve,
  trades,
  startingCash,
  periodsPerYear = 365 * 6,
  buyAndHoldPct = null
}) {
  if (!equityCurve.length) throw new Error("equityCurve is empty");
  const first = equityCurve[0];
  const last = equityCurve[equityCurve.length - 1];
  const totalReturnPct = ((last.equity - startingCash) / startingCash) * 100;
  const returns = [];
  for (let i = 1; i < equityCurve.length; i += 1) {
    const prev = equityCurve[i - 1].equity;
    if (prev > 0) returns.push(equityCurve[i].equity / prev - 1);
  }
  const sd = stddev(returns, true);
  const sharpe = sd > 0 ? (mean(returns) / sd) * Math.sqrt(periodsPerYear) : 0;

  const closed = trades.filter((t) => t.side === "sell" && Number.isFinite(t.realizedPnl));
  const wins = closed.filter((t) => t.realizedPnl > 0);
  const losses = closed.filter((t) => t.realizedPnl <= 0);
  const grossWin = wins.reduce((s, t) => s + t.realizedPnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.realizedPnl, 0));
  const winRatePct = closed.length ? (wins.length / closed.length) * 100 : 0;
  const avgTradePct = closed.length
    ? mean(closed.map((t) => (t.realizedPnl / (t.price * t.qty || 1)) * 100))
    : 0;

  const dd = maxDrawdown(equityCurve);
  return {
    startingCash: round(startingCash, 2),
    finalEquity: round(last.equity, 2),
    totalReturnPct: round(totalReturnPct, 3),
    buyAndHoldPct: buyAndHoldPct === null ? null : round(buyAndHoldPct, 3),
    maxDrawdownPct: dd.maxDrawdownPct,
    maxDrawdownPeakAt: dd.peakAt,
    maxDrawdownTroughAt: dd.troughAt,
    sharpe: round(sharpe, 3),
    trades: closed.length,
    fills: trades.length,
    winRatePct: round(winRatePct, 2),
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss, 3) : grossWin > 0 ? Infinity : 0,
    avgTradePct: round(avgTradePct, 4),
    grossWin: round(grossWin, 2),
    grossLoss: round(grossLoss, 2),
    periods: equityCurve.length,
    periodStart: first.t,
    periodEnd: last.t,
    periodsPerYear
  };
}
