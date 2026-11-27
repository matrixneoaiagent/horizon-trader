// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
}

interface IV3SwapRouter {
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

/**
 * @title RiskVault
 * @notice Custody + on-chain policy for an autonomous HSKSwap trading agent.
 *
 * The owner deposits allowlisted ERC-20 tokens. The agent may only call
 * `executeSwap`, only through an allowlisted router, and only inside:
 *   - a per-token per-trade cap
 *   - a per-token exposure cap
 *   - a daily trade count
 *   - a cooldown
 *   - a pause / one-way kill switch
 *
 * The vault is intentionally not a general-purpose executor: there is no
 * arbitrary `call`, no arbitrary calldata and no way for the agent to withdraw.
 * Stop-loss / take-profit logic is enforced off-chain by the risk engine; the
 * vault enforces the objective on-chain caps and minimizes the damage a
 * compromised agent can do.
 */
contract RiskVault {
    error NotOwner();
    error NotAgent();
    error NotPendingOwner();
    error VaultPaused();
    error VaultKilled();
    error RouterNotAllowed(address router);
    error TokenNotAllowed(address token);
    error SameToken();
    error ZeroAmount();
    error ZeroAddress();
    error InsufficientBalance(uint256 available, uint256 required);
    error TradeCapExceeded(uint256 amountIn, uint256 cap);
    error DailyTradeLimit(uint256 maxTrades);
    error CooldownActive(uint256 readyAt);
    error SlippageExceeded(uint256 received, uint256 minimum);
    error ExposureExceeded(address token, uint256 balance, uint256 cap);
    error Reentrancy();
    error InvalidLimit();
    error TransferFailed();

    event Deposit(address indexed token, address indexed from, uint256 amount);
    event Withdraw(address indexed token, address indexed to, uint256 amount);
    event Trade(
        address indexed agent,
        address indexed tokenIn,
        address indexed tokenOut,
        address router,
        uint256 amountIn,
        uint256 amountOut,
        uint24 fee
    );
    event AgentUpdated(address indexed previousAgent, address indexed newAgent);
    event RouterAllowed(address indexed router, bool allowed);
    event TokenAllowed(address indexed token, bool allowed);
    event LimitsUpdated(uint256 maxTradesPerDay, uint256 cooldown);
    event TradeCapUpdated(address indexed token, uint256 cap);
    event ExposureCapUpdated(address indexed token, uint256 cap);
    event Paused(address indexed by);
    event Unpaused(address indexed by);
    event Killed(address indexed by);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    address public owner;
    address public pendingOwner;
    address public agent;
    bool public paused;
    bool public killed;

    uint256 public maxTradesPerDay;
    uint256 public tradesToday;
    uint256 public currentDay;
    uint256 public cooldown;
    uint256 public lastTradeAt;

    mapping(address => bool) public tokenAllowed;
    mapping(address => bool) public routerAllowed;
    mapping(address => uint256) public maxTradeAmount;
    mapping(address => uint256) public maxExposure;
    mapping(address => uint256) public totalDeposited;

    uint256 private _locked = 1;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address owner_, address agent_, uint256 maxTradesPerDay_, uint256 cooldown_) {
        if (owner_ == address(0)) revert ZeroAddress();
        if (maxTradesPerDay_ == 0 || maxTradesPerDay_ > 1_000) revert InvalidLimit();
        if (cooldown_ > 1 days) revert InvalidLimit();
        owner = owner_;
        agent = agent_;
        maxTradesPerDay = maxTradesPerDay_;
        cooldown = cooldown_;
        currentDay = block.timestamp / 1 days;
        emit OwnershipTransferred(address(0), owner_);
        emit AgentUpdated(address(0), agent_);
        emit LimitsUpdated(maxTradesPerDay_, cooldown_);
    }

    receive() external payable {}

    // ---------------------------------------------------------------------
    // Owner controls
    // ---------------------------------------------------------------------

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address previous = owner;
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnershipTransferred(previous, owner);
    }

    function setAgent(address newAgent) external onlyOwner {
        if (newAgent == address(0)) revert ZeroAddress();
        emit AgentUpdated(agent, newAgent);
        agent = newAgent;
    }

    function allowRouter(address router, bool allowed) external onlyOwner {
        if (router == address(0)) revert ZeroAddress();
        routerAllowed[router] = allowed;
        emit RouterAllowed(router, allowed);
    }

    function allowToken(address token, bool allowed) external onlyOwner {
        if (token == address(0)) revert ZeroAddress();
        tokenAllowed[token] = allowed;
        emit TokenAllowed(token, allowed);
    }

    function setLimits(uint256 maxTradesPerDay_, uint256 cooldown_) external onlyOwner {
        if (maxTradesPerDay_ == 0 || maxTradesPerDay_ > 1_000) revert InvalidLimit();
        if (cooldown_ > 1 days) revert InvalidLimit();
        maxTradesPerDay = maxTradesPerDay_;
        cooldown = cooldown_;
        emit LimitsUpdated(maxTradesPerDay_, cooldown_);
    }

    function setMaxTradeAmount(address token, uint256 cap) external onlyOwner {
        maxTradeAmount[token] = cap;
        emit TradeCapUpdated(token, cap);
    }

    function setMaxExposure(address token, uint256 cap) external onlyOwner {
        maxExposure[token] = cap;
        emit ExposureCapUpdated(token, cap);
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        if (killed) revert VaultKilled();
        paused = false;
        emit Unpaused(msg.sender);
    }

    /// @notice One-way emergency stop. The owner can still withdraw; the agent cannot trade.
    function kill() external onlyOwner {
        killed = true;
        paused = true;
        emit Killed(msg.sender);
    }

    // ---------------------------------------------------------------------
    // Custody
    // ---------------------------------------------------------------------

    function deposit(address token, uint256 amount) external {
        if (!tokenAllowed[token]) revert TokenNotAllowed(token);
        if (amount == 0) revert ZeroAmount();
        _safeTransferFrom(token, msg.sender, address(this), amount);
        totalDeposited[token] += amount;
        emit Deposit(token, msg.sender, amount);
    }

    function withdraw(address token, uint256 amount) external onlyOwner nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 balance = IERC20(token).balanceOf(address(this));
        if (balance < amount) revert InsufficientBalance(balance, amount);
        totalDeposited[token] = amount >= totalDeposited[token] ? 0 : totalDeposited[token] - amount;
        _safeTransfer(token, owner, amount);
        emit Withdraw(token, owner, amount);
    }

    function withdrawNative(uint256 amount) external onlyOwner nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (address(this).balance < amount) revert InsufficientBalance(address(this).balance, amount);
        (bool ok,) = owner.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ---------------------------------------------------------------------
    // Agent execution
    // ---------------------------------------------------------------------

    function executeSwap(
        address router,
        address tokenIn,
        address tokenOut,
        uint24 fee,
        uint256 amountIn,
        uint256 minAmountOut,
        uint160 sqrtPriceLimitX96
    ) external onlyAgent nonReentrant returns (uint256 received) {
        if (killed) revert VaultKilled();
        if (paused) revert VaultPaused();
        if (!routerAllowed[router]) revert RouterNotAllowed(router);
        if (!tokenAllowed[tokenIn]) revert TokenNotAllowed(tokenIn);
        if (!tokenAllowed[tokenOut]) revert TokenNotAllowed(tokenOut);
        if (tokenIn == tokenOut) revert SameToken();
        if (amountIn == 0) revert ZeroAmount();

        uint256 tradeCap = maxTradeAmount[tokenIn];
        if (amountIn > tradeCap) revert TradeCapExceeded(amountIn, tradeCap);

        uint256 balanceIn = IERC20(tokenIn).balanceOf(address(this));
        if (balanceIn < amountIn) revert InsufficientBalance(balanceIn, amountIn);

        _rollDay();
        if (tradesToday >= maxTradesPerDay) revert DailyTradeLimit(maxTradesPerDay);
        if (lastTradeAt != 0 && block.timestamp < lastTradeAt + cooldown) {
            revert CooldownActive(lastTradeAt + cooldown);
        }

        uint256 beforeOut = IERC20(tokenOut).balanceOf(address(this));

        _approve(tokenIn, router, amountIn);
        IV3SwapRouter(router)
            .exactInputSingle(
                IV3SwapRouter.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: minAmountOut,
                sqrtPriceLimitX96: sqrtPriceLimitX96
            })
            );
        _approve(tokenIn, router, 0);

        uint256 afterOut = IERC20(tokenOut).balanceOf(address(this));
        received = afterOut > beforeOut ? afterOut - beforeOut : 0;
        if (received < minAmountOut) revert SlippageExceeded(received, minAmountOut);

        uint256 exposureCap = maxExposure[tokenOut];
        if (exposureCap != 0 && afterOut > exposureCap) {
            revert ExposureExceeded(tokenOut, afterOut, exposureCap);
        }

        tradesToday += 1;
        lastTradeAt = block.timestamp;
        emit Trade(msg.sender, tokenIn, tokenOut, router, amountIn, received, fee);
    }

    function _rollDay() internal {
        uint256 day = block.timestamp / 1 days;
        if (day != currentDay) {
            currentDay = day;
            tradesToday = 0;
        }
    }

    function _approve(address token, address spender, uint256 amount) internal {
        _callOptionalReturn(token, abi.encodeWithSelector(IERC20.approve.selector, spender, amount));
    }

    function _safeTransfer(address token, address to, uint256 amount) internal {
        _callOptionalReturn(token, abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        _callOptionalReturn(token, abi.encodeWithSelector(IERC20.transferFrom.selector, from, to, amount));
    }

    function _callOptionalReturn(address token, bytes memory data) internal {
        (bool success, bytes memory returndata) = token.call(data);
        if (!success) revert TransferFailed();
        if (returndata.length > 0 && !abi.decode(returndata, (bool))) revert TransferFailed();
    }
}
