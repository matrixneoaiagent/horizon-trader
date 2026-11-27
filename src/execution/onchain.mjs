import { assertTestnetWritable, encodeAddress, encodeCall, encodeUint, isAddress } from "../market/hskSwap.mjs";
import { round } from "../util/math.mjs";

const VAULT_SELECTORS = {
  executeSwap: "0xb07ab5c4",
  deposit: "0x47e7ef24",
  withdraw: "0xf3fef3a3",
  pause: "0x8456cb59",
  kill: "0x41c0e1b5",
  setAgent: "0xbcf685ed"
};

/**
 * Builds unsigned transactions for HSKSwap and (optionally) RiskVault.
 * It never signs, never stores a key, and refuses any write above chain 133.
 */
export class OnchainExecutor {
  constructor({ adapter, vaultAddress = null, allowMainnetWrites = false } = {}) {
    if (!adapter) throw new Error("OnchainExecutor needs a HskSwapV3Adapter");
    this.adapter = adapter;
    this.vaultAddress = vaultAddress;
    this.allowMainnetWrites = allowMainnetWrites;
  }

  async quote({ tokenIn, tokenOut, amountIn, fee }) {
    return this.adapter.quoteExactIn({ tokenIn, tokenOut, amountIn, fee });
  }

  /**
   * Build a direct SwapRouter02 call. Use only for a testnet wallet that has
   * approved the router; the repo has no signer.
   */
  buildRouterSwap({ tokenIn, tokenOut, fee, recipient, amountInRaw, minAmountOutRaw, sqrtPriceLimitX96 = 0 }) {
    assertTestnetWritable({ chainId: this.adapter.chainId, allowMainnetWrites: this.allowMainnetWrites });
    return this.adapter.buildSwapTx({
      tokenIn,
      tokenOut,
      fee,
      recipient,
      amountIn: amountInRaw,
      minAmountOut: minAmountOutRaw,
      sqrtPriceLimitX96
    });
  }

  /**
   * Build a RiskVault.executeSwap call. The vault holds the funds and enforces
   * the on-chain caps; the agent only has the agent role.
   */
  buildVaultSwap({ tokenIn, tokenOut, fee, amountInRaw, minAmountOutRaw, sqrtPriceLimitX96 = 0 }) {
    assertTestnetWritable({ chainId: this.adapter.chainId, allowMainnetWrites: this.allowMainnetWrites });
    if (!isAddress(this.vaultAddress)) throw new Error("RISK_VAULT_ADDRESS is not configured");
    const data = encodeCall(VAULT_SELECTORS.executeSwap, [
      encodeAddress(this.adapter.router02),
      encodeAddress(tokenIn),
      encodeAddress(tokenOut),
      encodeUint(fee),
      encodeUint(amountInRaw),
      encodeUint(minAmountOutRaw),
      encodeUint(sqrtPriceLimitX96)
    ]);
    return {
      chainId: this.adapter.chainId,
      to: this.vaultAddress,
      value: "0x0",
      data,
      description: `RiskVault.executeSwap ${tokenIn} -> ${tokenOut} fee=${fee}`
    };
  }

  buildDeposit({ token, amountRaw }) {
    assertTestnetWritable({ chainId: this.adapter.chainId, allowMainnetWrites: this.allowMainnetWrites });
    if (!isAddress(this.vaultAddress)) throw new Error("RISK_VAULT_ADDRESS is not configured");
    return {
      chainId: this.adapter.chainId,
      to: this.vaultAddress,
      value: "0x0",
      data: encodeCall(VAULT_SELECTORS.deposit, [encodeAddress(token), encodeUint(amountRaw)]),
      description: `RiskVault.deposit ${token} ${amountRaw}`
    };
  }

  async submitSigned(rawTx) {
    assertTestnetWritable({ chainId: this.adapter.chainId, allowMainnetWrites: this.allowMainnetWrites });
    return this.adapter.sendSigned(rawTx, { allowMainnetWrites: this.allowMainnetWrites });
  }

  /**
   * Submit through an externally supplied signer callback (hardware wallet,
   * KMS, Foundry account, etc.). The callback receives the unsigned tx and
   * must return a raw signed transaction. This process never sees a key.
   */
  async submitWithSigner({ tx, signer }) {
    if (typeof signer !== "function") throw new Error("submitWithSigner needs a signer(tx) -> rawTx callback");
    const rawTx = await signer(tx);
    if (typeof rawTx !== "string" || !/^0x[0-9a-fA-F]+$/.test(rawTx)) {
      throw new Error("signer must return a 0x-prefixed raw transaction");
    }
    return this.submitSigned(rawTx);
  }

  /**
   * Preflight an order: quote, enforce a minimum received, return both the
   * quote and an unsigned transaction. Does not execute anything.
   */
  async preflight({ tokenIn, tokenOut, amountIn, fee, slippageBps = 50, useVault = false, recipient = null }) {
    const quote = await this.quote({ tokenIn, tokenOut, amountIn, fee });
    const minOut = BigInt(quote.amountOutRaw) * BigInt(10_000 - slippageBps) / 10_000n;
    if (!useVault && !isAddress(recipient)) throw new Error("preflight needs a recipient for a direct router swap");
    const tx = useVault
      ? this.buildVaultSwap({ tokenIn, tokenOut, fee, amountInRaw: quote.amountInRaw, minAmountOutRaw: minOut })
      : this.buildRouterSwap({
          tokenIn,
          tokenOut,
          fee,
          recipient,
          amountInRaw: quote.amountInRaw,
          minAmountOutRaw: minOut
        });
    return {
      quote,
      minAmountOutRaw: minOut.toString(),
      minAmountOut: round(quote.amountOut * (1 - slippageBps / 10_000), 8),
      slippageBps,
      tx,
      note: "Unsigned transaction. Sign with a testnet-only wallet / cast; this process holds no key."
    };
  }
}

export { VAULT_SELECTORS };
