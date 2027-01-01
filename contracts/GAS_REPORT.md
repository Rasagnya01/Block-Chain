# ProofBin Foundry Test & Gas Report

Generated with `forge test -vvv --gas-report` (Solidity `0.8.24`, optimizer enabled `200` runs, `via_ir = true`, Cancun EVM).

## Test Suite Summary

`15 passed; 0 failed; 0 skipped` (`11` unit tests + `4` fuzz suites × `256` runs each = `1,035` total test executions)

### Unit Tests (`test/ProofBin.t.sol:ProofBinTest`)

| Test Case | Gas Used |
| --- | ---: |
| `test_ClonedSecretTriggersCloneSlashAndBinQuarantine()` | 1,673,030 |
| `test_CounterfeitInvalidProofTriggersSlashAndBuyerRefund()` | 901,253 |
| `test_DamageDispute2Of3ArbiterVote()` | 1,347,553 |
| `test_DuplicateUnitIdAtIntakeReverts()` | 359,845 |
| `test_DynamicSellerTierUpgradeTo90_10()` | 3,257,865 |
| `test_GaslessRelayerCanSubmitBuyerClaim()` | 932,285 |
| `test_HappyPath_MerkleBatch_Intake_80_20Escrow_AndReserveRelease()` | 1,154,294 |
| `test_MockUSDCFaucetLimitAndSellerWinningDispute()` | 1,173,963 |
| `test_ReentrancyAttackReverts()` | 7,883,639 |
| `test_UnauthorizedSlashAndRoleEscalationReverts()` | 162,002 |
| `test_WarehouseBondSlashedOnRepeatedBinFraudAndBondWithdrawal()` | 1,873,257 |

### Fuzz & Invariant Tests (`test/ProofBinFuzz.t.sol:ProofBinFuzzTest`)

| Fuzz Test | Runs | Mean Gas | Median Gas |
| --- | ---: | ---: | ---: |
| `testFuzz_DoubleClaimAlwaysTriggersCloneDetected(bytes32,bytes32)` | 256 | 1,819,184 | 1,819,530 |
| `testFuzz_EscrowSplitAccountingInvariant(uint256)` | 256 | 1,635,287 | 1,639,352 |
| `testFuzz_InvalidMerkleProofAlwaysCounterfeit(bytes32)` | 256 | 1,490,991 | 1,491,079 |
| `testFuzz_UnauthorizedCallerCannotSlashOrQuarantine(address)` | 256 | 88,423 | 88,544 |

## Deployment Costs

| Contract | Deployment Cost (gas) | Deployment Size (bytes) |
| --- | ---: | ---: |
| `BatchRegistry` | 939,403 | 4,305 |
| `CustodyAttestor` | 2,390,548 | 11,349 |
| `EscrowSlashVault` | 2,128,581 | 9,980 |
| `MockUSDC` | 535,520 | 2,770 |

## Function Gas Summary

### `BatchRegistry.sol`

| Function | Min | Avg | Median | Max | # Calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| `BRAND_ROLE` | 263 | 263 | 263 | 263 | 17 |
| `VAULT_ROLE` | 417 | 417 | 417 | 417 | 16 |
| `claimedNullifier` | 2,355 | 2,355 | 2,355 | 2,355 | 514 |
| `computeLeaf` | 729 | 729 | 729 | 729 | 305 |
| `grantRole` | 51,097 | 51,103 | 51,103 | 51,109 | 32 |
| `registerBatch` | 26,222 | 209,306 | 209,983 | 209,983 | 273 |
| `verifyAndClaim` | 25,531 | 39,593 | 36,695 | 58,232 | 770 |

### `CustodyAttestor.sol`

| Function | Min | Avg | Median | Max | # Calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| `DEFAULT_ADMIN_ROLE` | 1,060 | 1,060 | 1,060 | 1,060 | 1 |
| `INTAKE_TYPEHASH` | 1,413 | 1,413 | 1,413 | 1,413 | 785 |
| `VAULT_ROLE` | 1,017 | 1,017 | 1,017 | 1,017 | 273 |
| `WAREHOUSE_ROLE` | 907 | 907 | 907 | 907 | 16 |
| `binStatus` | 2,556 | 2,556 | 2,556 | 2,556 | 258 |
| `depositSellerBond` | 70,729 | 90,616 | 90,968 | 90,992 | 792 |
| `depositWarehouseBond` | 71,125 | 71,125 | 71,125 | 71,125 | 11 |
| `fraudIncidents` | 2,940 | 2,940 | 2,940 | 2,940 | 259 |
| `freezeBinAndSlash` | 30,946 | 31,139 | 31,162 | 31,162 | 257 |
| `getSellerBondBps` | 2,682 | 3,762 | 3,762 | 4,843 | 2 |
| `getSellerInstantSplitBps` | 5,943 | 5,956 | 5,957 | 5,957 | 266 |
| `getSellerTier` | 2,986 | 4,075 | 4,075 | 5,164 | 2 |
| `getUnitBin` | 3,433 | 3,433 | 3,433 | 3,433 | 516 |
| `getUnitCustody` | 15,731 | 15,731 | 15,731 | 15,731 | 3 |
| `grantRole` | 26,895 | 50,543 | 51,277 | 51,289 | 33 |
| `isUnitAvailableForSeller` | 5,677 | 5,677 | 5,677 | 5,677 | 781 |
| `pendingWithdrawals` | 3,688 | 3,688 | 3,688 | 3,688 | 515 |
| `recordIntake` | 31,445 | 284,821 | 285,630 | 285,630 | 785 |
| `sellerBonds` | 2,676 | 2,676 | 2,676 | 2,676 | 2 |
| `sellerLockedBonds` | 2,918 | 2,918 | 2,918 | 2,918 | 260 |
| `unlockedWarehouseBond` | 5,057 | 5,057 | 5,057 | 5,057 | 1 |
| `verifiedUnits` | 2,852 | 2,852 | 2,852 | 2,852 | 2 |
| `warehouseBonds` | 3,402 | 3,402 | 3,402 | 3,402 | 4 |
| `withdraw` | 48,640 | 48,640 | 48,640 | 48,640 | 1 |
| `withdrawWarehouseBond` | 53,622 | 53,622 | 53,622 | 53,622 | 1 |

### `EscrowSlashVault.sol`

| Function | Min | Avg | Median | Max | # Calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| `ARBITER_ROLE` | 444 | 444 | 444 | 444 | 33 |
| `RELAYER_ROLE` | 623 | 623 | 623 | 623 | 11 |
| `confirmDeliveryWithScan` | 38,491 | 227,570 | 233,180 | 248,435 | 782 |
| `createOrder` | 265,169 | 303,817 | 305,005 | 305,029 | 781 |
| `getDispute` | 7,858 | 7,858 | 7,858 | 7,858 | 4 |
| `getOrder` | 22,518 | 22,518 | 22,518 | 22,518 | 774 |
| `grantRole` | 51,196 | 51,196 | 51,196 | 51,196 | 44 |
| `openDamageDispute` | 109,846 | 109,870 | 109,870 | 109,894 | 2 |
| `pendingWithdrawals` | 3,061 | 3,061 | 3,061 | 3,061 | 1,031 |
| `releaseReturnReserve` | 34,095 | 67,651 | 67,489 | 84,589 | 261 |
| `voteOnDispute` | 64,355 | 97,526 | 81,585 | 157,295 | 5 |
| `withdraw` | 48,484 | 65,338 | 65,584 | 65,584 | 260 |

### `MockUSDC.sol`

| Function | Min | Avg | Median | Max | # Calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| `approve` | 45,911 | 45,950 | 45,935 | 46,283 | 1,592 |
| `balanceOf` | 2,574 | 2,574 | 2,574 | 2,574 | 8,199 |
| `faucet` | 21,621 | 54,742 | 51,975 | 69,075 | 57 |
