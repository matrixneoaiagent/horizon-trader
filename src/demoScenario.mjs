/**
 * Deterministic scenario for the one-command demo.
 *
 * The prices are synthetic and labelled "mock:scenario". No exchange or
 * on-chain transaction is claimed. The 20 pre-market points seed the
 * momentum/mean-reversion windows; four action steps then exercise:
 *   1. a valid momentum entry,
 *   2. a manual order that breaches the per-trade cap,
 *   3. a stop-loss,
 *   4. a chat pause that blocks the next signal.
 */
export const DEMO_START = Date.parse("2026-11-27T12:00:00Z");
export const DEMO_STEP_MS = 5 * 60_000;

const OTHER = {
  BTC: 59_780,
  ETH: 1_665,
  SOL: 132.4
};

export function buildDemoScenario() {
  const history = [];
  let price = 0.078;
  for (let i = 0; i < 20; i += 1) {
    price += 0.00014 + (i % 4) * 0.000012;
    history.push({
      ts: DEMO_START + i * DEMO_STEP_MS,
      prices: {
        HSK: Number(price.toFixed(6)),
        BTC: OTHER.BTC + i * 3,
        ETH: OTHER.ETH + i * 0.4,
        SOL: OTHER.SOL + i * 0.05
      }
    });
  }

  const mk = (offset, hsk, dexPrice, label) => ({
    ts: DEMO_START + (20 + offset) * DEMO_STEP_MS,
    label,
    prices: {
      HSK: hsk,
      BTC: OTHER.BTC + 20 * 3,
      ETH: OTHER.ETH + 20 * 0.4,
      SOL: OTHER.SOL + 20 * 0.05
    },
    dex: {
      price: dexPrice,
      priceUsd: dexPrice,
      unit: "USD",
      unitIsUsd: true,
      depthUsd: 250_000,
      source: "mock:constant-product",
      label
    }
  });

  const steps = [
    mk(0, 0.0816, 0.08155, "momentum entry"),
    mk(1, 0.0816, 0.0816, "manual over-risk order"),
    mk(2, 0.0792, 0.07915, "stop-loss"),
    mk(3, 0.0822, 0.08225, "paused signal")
  ];

  return { history, steps, start: DEMO_START };
}

export const DEMO_SCRIPT = [
  { at: "t+0", action: "tick", expect: "valid momentum buy inside the 2% per-trade cap" },
  { at: "t+1", action: "chat: buy 5000 HSK", expect: "PER_TRADE_CAP rejection" },
  { at: "t+2", action: "tick", expect: "stop-loss close at 0.0792" },
  { at: "t+3", action: "chat: pause", expect: "manual pause" },
  { at: "t+4", action: "tick", expect: "PAUSED rejection; demo ends flat and paused" }
];
