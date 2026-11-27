// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {RiskVault} from "../src/RiskVault.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockRouter} from "../src/mocks/MockRouter.sol";

contract RiskVaultTest is Test {
    RiskVault internal vault;
    MockERC20 internal base;
    MockERC20 internal asset;
    MockRouter internal router;

    address internal agent = address(0xA11CE);
    address internal stranger = address(0xB0B);

    function setUp() public {
        base = new MockERC20("Test USD", "tUSD", 18);
        asset = new MockERC20("Test HSK", "tHSK", 18);
        router = new MockRouter();

        vault = new RiskVault(address(this), agent, 3, 60);
        vault.allowToken(address(base), true);
        vault.allowToken(address(asset), true);
        vault.allowRouter(address(router), true);
        vault.setMaxTradeAmount(address(base), 1_000e18);
        vault.setMaxTradeAmount(address(asset), 1_000e18);
        vault.setMaxExposure(address(asset), 5_000e18);
        vault.setMaxExposure(address(base), 10_000e18);

        base.mint(address(this), 10_000e18);
        base.approve(address(vault), type(uint256).max);
        vault.deposit(address(base), 10_000e18);
    }

    function _swap(uint256 amount) internal returns (uint256) {
        vm.prank(agent);
        return vault.executeSwap(address(router), address(base), address(asset), 3000, amount, 0, 0);
    }

    function testDepositAndSwap() public {
        uint256 out = _swap(100e18);
        assertEq(out, 100e18);
        assertEq(asset.balanceOf(address(vault)), 100e18);
        assertEq(base.balanceOf(address(vault)), 9_900e18);
        assertEq(vault.tradesToday(), 1);
        assertEq(vault.lastTradeAt(), block.timestamp);
        assertEq(router.calls(), 1);
    }

    function testOnlyAgentCanTrade() public {
        vm.prank(stranger);
        vm.expectRevert(RiskVault.NotAgent.selector);
        vault.executeSwap(address(router), address(base), address(asset), 3000, 1e18, 0, 0);
    }

    function testPerTradeCap() public {
        vault.setMaxTradeAmount(address(base), 50e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RiskVault.TradeCapExceeded.selector, 100e18, 50e18));
        vault.executeSwap(address(router), address(base), address(asset), 3000, 100e18, 0, 0);
    }

    function testExposureCap() public {
        vault.setMaxExposure(address(asset), 50e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RiskVault.ExposureExceeded.selector, address(asset), 100e18, 50e18));
        vault.executeSwap(address(router), address(base), address(asset), 3000, 100e18, 0, 0);
        assertEq(asset.balanceOf(address(vault)), 0);
    }

    function testZeroExposureMeansUnlimited() public {
        vault.setMaxExposure(address(asset), 0);
        _swap(1_000e18);
        assertEq(asset.balanceOf(address(vault)), 1_000e18);
    }

    function testCooldown() public {
        _swap(10e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RiskVault.CooldownActive.selector, block.timestamp + 60));
        vault.executeSwap(address(router), address(base), address(asset), 3000, 10e18, 0, 0);
        vm.warp(block.timestamp + 60);
        _swap(10e18);
        assertEq(vault.tradesToday(), 2);
    }

    function testDailyTradeLimitAndRollover() public {
        vault.setLimits(1, 0);
        _swap(10e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RiskVault.DailyTradeLimit.selector, 1));
        vault.executeSwap(address(router), address(base), address(asset), 3000, 10e18, 0, 0);
        vm.warp(block.timestamp + 1 days);
        _swap(10e18);
        assertEq(vault.tradesToday(), 1);
    }

    function testPauseBlocksAndUnpauseRestores() public {
        vault.pause();
        vm.prank(agent);
        vm.expectRevert(RiskVault.VaultPaused.selector);
        vault.executeSwap(address(router), address(base), address(asset), 3000, 10e18, 0, 0);
        vault.unpause();
        _swap(10e18);
        assertEq(vault.tradesToday(), 1);
    }

    function testKillIsOneWayAndOwnerCanStillWithdraw() public {
        vault.kill();
        vm.prank(agent);
        vm.expectRevert(RiskVault.VaultKilled.selector);
        vault.executeSwap(address(router), address(base), address(asset), 3000, 10e18, 0, 0);
        vm.expectRevert(RiskVault.VaultKilled.selector);
        vault.unpause();
        uint256 before = base.balanceOf(address(this));
        vault.withdraw(address(base), 1_000e18);
        assertEq(base.balanceOf(address(this)), before + 1_000e18);
    }

    function testRouterNotAllowed() public {
        MockRouter other = new MockRouter();
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RiskVault.RouterNotAllowed.selector, address(other)));
        vault.executeSwap(address(other), address(base), address(asset), 3000, 10e18, 0, 0);
    }

    function testTokenNotAllowed() public {
        MockERC20 rogue = new MockERC20("Rogue", "RGE", 18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RiskVault.TokenNotAllowed.selector, address(rogue)));
        vault.executeSwap(address(router), address(base), address(rogue), 3000, 10e18, 0, 0);
    }

    function testSlippageProtection() public {
        router.setRate(0.5e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(RiskVault.SlippageExceeded.selector, 50e18, 100e18));
        vault.executeSwap(address(router), address(base), address(asset), 3000, 100e18, 100e18, 0);
        assertEq(asset.balanceOf(address(vault)), 0);
    }

    function testSameTokenRejected() public {
        vm.prank(agent);
        vm.expectRevert(RiskVault.SameToken.selector);
        vault.executeSwap(address(router), address(base), address(base), 3000, 10e18, 0, 0);
    }

    function testZeroAmountRejected() public {
        vm.prank(agent);
        vm.expectRevert(RiskVault.ZeroAmount.selector);
        vault.executeSwap(address(router), address(base), address(asset), 3000, 0, 0, 0);
    }

    function testWithdrawOnlyOwner() public {
        vm.prank(agent);
        vm.expectRevert(RiskVault.NotOwner.selector);
        vault.withdraw(address(base), 1e18);
        vault.withdraw(address(base), 100e18);
        assertEq(base.balanceOf(address(this)), 100e18);
    }

    function testOwnershipTwoStep() public {
        vault.transferOwnership(stranger);
        assertEq(vault.pendingOwner(), stranger);
        vm.prank(stranger);
        vault.acceptOwnership();
        assertEq(vault.owner(), stranger);
        vm.expectRevert(RiskVault.NotOwner.selector);
        vault.setAgent(stranger);
    }

    function testInvalidLimits() public {
        vm.expectRevert(RiskVault.InvalidLimit.selector);
        vault.setLimits(0, 0);
        vm.expectRevert(RiskVault.InvalidLimit.selector);
        vault.setLimits(1, 2 days);
    }

    function testDepositRequiresAllowedToken() public {
        MockERC20 rogue = new MockERC20("Rogue", "RGE", 18);
        rogue.mint(address(this), 1e18);
        rogue.approve(address(vault), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(RiskVault.TokenNotAllowed.selector, address(rogue)));
        vault.deposit(address(rogue), 1e18);
    }

    function testNativeWithdrawal() public {
        vm.deal(address(vault), 1 ether);
        uint256 before = address(this).balance;
        vault.withdrawNative(0.4 ether);
        assertEq(address(this).balance, before + 0.4 ether);
    }

    receive() external payable {}
}
