SHELL := /bin/bash
NODE ?= node
FORGE ?= forge

.PHONY: demo test test-contracts backtest serve verify clean

demo:
	$(NODE) src/demo.mjs

test:
	$(NODE) --test test/*.test.mjs

test-contracts:
	cd contracts && $(FORGE) test -vv

backtest:
	$(NODE) src/backtest/run.mjs --data data/hsk-30d-4h.json

serve:
	$(NODE) src/server.mjs

verify:
	$(NODE) scripts/verify-chain.mjs

clean:
	rm -rf contracts/out contracts/cache
