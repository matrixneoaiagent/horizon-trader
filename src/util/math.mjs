/** Small, dependency-free utilities shared across the agent. */

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function toNumber(value, fallback = NaN) {
  const n = typeof value === "string" ? Number(value.replace(/,/g, "")) : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function round(value, decimals = 6) {
  if (!Number.isFinite(value)) return value;
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
}

export function pctChange(from, to) {
  if (!Number.isFinite(from) || from === 0) return 0;
  return ((to - from) / from) * 100;
}

export function bpsToPct(bps) {
  return bps / 100;
}

export function pctToBps(pct) {
  return pct * 100;
}

export function safeDiv(numerator, denominator, fallback = 0) {
  return denominator === 0 || !Number.isFinite(denominator) ? fallback : numerator / denominator;
}

export function mean(values) {
  if (!values.length) return NaN;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function variance(values, sample = false) {
  if (values.length < 2) return 0;
  const m = mean(values);
  const denom = sample ? values.length - 1 : values.length;
  return values.reduce((a, b) => a + (b - m) ** 2, 0) / denom;
}

export function stddev(values, sample = false) {
  return Math.sqrt(variance(values, sample));
}

export function sma(values, window) {
  if (values.length < window || window <= 0) return NaN;
  return mean(values.slice(-window));
}

export function ema(values, window) {
  if (!values.length || window <= 0) return NaN;
  const k = 2 / (window + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i += 1) out = values[i] * k + out * (1 - k);
  return out;
}

export function zScore(values, window) {
  if (values.length < window || window < 3) return NaN;
  const slice = values.slice(-window);
  const sd = stddev(slice, true);
  if (sd === 0) return 0;
  return (slice[slice.length - 1] - mean(slice)) / sd;
}

export function linearSlope(values) {
  const n = values.length;
  if (n < 2) return 0;
  const xMean = (n - 1) / 2;
  const yMean = mean(values);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (i - xMean) * (values[i] - yMean);
    den += (i - xMean) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

export function emaSeries(values, window) {
  if (!values.length) return [];
  const k = 2 / (window + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function formatUsd(value, digits = 2) {
  if (!Number.isFinite(value)) return "n/a";
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  })}`;
}

export function formatPct(value, digits = 2) {
  if (!Number.isFinite(value)) return "n/a";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(digits)}%`;
}

export function uid(prefix = "id") {
  const rand = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function deepFreeze(obj) {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const value of Object.values(obj)) deepFreeze(value);
  }
  return obj;
}
