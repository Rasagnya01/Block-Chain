// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockUSDC
/// @notice 6-decimal test ERC-20 token with a rate-capped public faucet for ProofBin demos and testing.
contract MockUSDC is ERC20 {
    uint8 private constant _DECIMALS = 6;
    uint256 public constant MAX_FAUCET_AMOUNT = 10_000 * 10 ** _DECIMALS;

    error ZeroAmount();
    error FaucetLimitExceeded(uint256 requested, uint256 maxAllowed);

    event FaucetMinted(address indexed recipient, uint256 amount);

    constructor() ERC20("Mock USDC", "USDC") {}

    /// @notice Returns 6 decimals to mirror canonical USDC.
    function decimals() public pure override returns (uint8) {
        return _DECIMALS;
    }

    /// @notice Mints up to 10,000 MockUSDC per call to `msg.sender`.
    /// @param amount Token amount in 6-decimal base units.
    function faucet(uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        if (amount > MAX_FAUCET_AMOUNT) {
            revert FaucetLimitExceeded(amount, MAX_FAUCET_AMOUNT);
        }
        _mint(msg.sender, amount);
        emit FaucetMinted(msg.sender, amount);
    }
}
