# Demo

Run the full offline scenario:

```bash
./demo/run.sh
# or
node src/demo.mjs
# machine-readable
node src/demo.mjs --json
```

The scenario uses a deterministic mock feed. It is not a live exchange and it
does not produce a transaction hash. It proves four behaviours:

1. A valid momentum entry is sized under the 2% per-trade cap.
2. A manual `buy 5000 HSK` is rejected with `PER_TRADE_CAP` and the exact limit.
3. A price drop through the 1.5% stop closes the position with a negative PnL
   receipt.
4. `pause` stops the next signal; the demo ends flat and paused.

Expected final line: `DEMO PASS`.

For the dashboard version, run `node src/server.mjs` and open
http://127.0.0.1:8787.
