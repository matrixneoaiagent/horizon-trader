/** Deterministic and real clocks, so risk timers are testable. */

export class SystemClock {
  now() {
    return Date.now();
  }
  iso() {
    return new Date(this.now()).toISOString();
  }
}

export class ManualClock {
  constructor(startMs = Date.parse("2026-11-27T00:00:00Z")) {
    this.ms = startMs;
  }
  now() {
    return this.ms;
  }
  iso() {
    return new Date(this.ms).toISOString();
  }
  advance(ms) {
    this.ms += ms;
    return this.ms;
  }
  set(ms) {
    this.ms = ms;
    return this.ms;
  }
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function utcDayKey(ms) {
  return Math.floor(ms / DAY);
}

export function parseTime(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(`Invalid timestamp: ${value}`);
  return ms;
}
