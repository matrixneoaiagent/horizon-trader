// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {RiskVault} from "../src/RiskVault.sol";

/**
 * Deploy RiskVault on HSK Chain (testnet 133 for the hackathon; mainnet 177
 * only after demo selection).
 *
 * The script reads only public addresses and raw token amounts from env.
 * It does NOT read a private key: pass the signer with Foundry's
 * `--account <keystore>` or `--private-key` on the command line.
 *
 * Required env:
 *   AGENT_ADDRESS, MAX_TRADES_PER_DAY, COOLDOWN_SEC,
 *   HSK_ROUTER (or the legacy HSK_TESTNET_ROUTER), TOKEN_A, TOKEN_B,
 *   MAX_TRADE_A, MAX_TRADE_B, MAX_EXPOSURE_A, MAX_EXPOSURE_B
 * Optional:
 *   OWNER_ADDRESS (defaults to the broadcaster)
 */
contract DeployRiskVault is Script {
    function run() external returns (RiskVault vault) {
        address agent = vm.envAddress("AGENT_ADDRESS");
        uint256 maxTradesPerDay = vm.envUint("MAX_TRADES_PER_DAY");
        uint256 cooldown = vm.envUint("COOLDOWN_SEC");
        address router = vm.envOr("HSK_ROUTER", address(0));
        if (router == address(0)) router = vm.envAddress("HSK_TESTNET_ROUTER");
        address tokenA = vm.envAddress("TOKEN_A");
        address tokenB = vm.envAddress("TOKEN_B");
        uint256 maxTradeA = vm.envUint("MAX_TRADE_A");
        uint256 maxTradeB = vm.envUint("MAX_TRADE_B");
        uint256 maxExposureA = vm.envUint("MAX_EXPOSURE_A");
        uint256 maxExposureB = vm.envUint("MAX_EXPOSURE_B");
        address owner = vm.envOr("OWNER_ADDRESS", msg.sender);

        vm.startBroadcast();
        vault = new RiskVault(owner, agent, maxTradesPerDay, cooldown);
        vault.allowRouter(router, true);
        vault.allowToken(tokenA, true);
        vault.allowToken(tokenB, true);
        vault.setMaxTradeAmount(tokenA, maxTradeA);
        vault.setMaxTradeAmount(tokenB, maxTradeB);
        vault.setMaxExposure(tokenA, maxExposureA);
        vault.setMaxExposure(tokenB, maxExposureB);
        vm.stopBroadcast();

        console2.log("RiskVault deployed:", address(vault));
        console2.log("owner:", owner);
        console2.log("agent:", agent);
        console2.log("router:", router);
        console2.log("tokenA:", tokenA);
        console2.log("tokenB:", tokenB);
    }
}
