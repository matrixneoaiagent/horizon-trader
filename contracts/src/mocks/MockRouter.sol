// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "../RiskVault.sol";
import {MockERC20} from "./MockERC20.sol";

interface IV3SwapRouterLike {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

/// @notice Local test router. Mints tokenOut at a fixed rate; never used on a live chain.
contract MockRouter is IV3SwapRouterLike {
    uint256 public rate = 1e18; // tokenOut per tokenIn, 1e18 = 1:1
    uint256 public calls;

    event Swap(address indexed caller, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut);

    function setRate(uint256 newRate) external {
        rate = newRate;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut) {
        require(params.recipient != address(0), "recipient");
        require(IERC20(params.tokenIn).transferFrom(msg.sender, address(this), params.amountIn), "transferFrom");
        amountOut = (params.amountIn * rate) / 1e18;
        // The vault checks the actual balance delta against minAmountOut; the
        // mock intentionally does not enforce it so that path is testable.
        MockERC20(params.tokenOut).mint(params.recipient, amountOut);
        calls += 1;
        emit Swap(msg.sender, params.tokenIn, params.tokenOut, params.amountIn, amountOut);
    }
}
