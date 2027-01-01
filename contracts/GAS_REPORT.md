# ProofBin Foundry Test & Gas Report

Generated with `forge test -vvv --gas-report` (Solidity `0.8.24`, optimizer enabled `200` runs, `via_ir = true`, Cancun EVM).

## Test Suite Summary

`11 passed; 0 failed; 0 skipped` (`test/ProofBin.t.sol:ProofBinTest`)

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
| `BRAND_ROLE` | 263 | 263 | 263 | 263 | 13 |
| `VAULT_ROLE` | 417 | 417 | 417 | 417 | 12 |
| `claimedNullifier` | 2,355 | 2,355 | 2,355 | 2,355 | 2 |
| `computeLeaf` | 729 | 729 | 729 | 729 | 45 |
| `grantRole` | 51,097 | 51,103 | 51,103 | 51,109 | 24 |
| `registerBatch` | 26,222 | 195,846 | 209,983 | 209,983 | 13 |
| `verifyAndClaim` | 26,567 | 42,399 | 42,399 | 58,232 | 2 |

### `CustodyAttestor.sol`

| Function | Min | Avg | Median | Max | # Calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| `DEFAULT_ADMIN_ROLE` | 1,060 | 1,060 | 1,060 | 1,060 | 1 |
| `INTAKE_TYPEHASH` | 1,413 | 1,413 | 1,413 | 1,413 | 17 |
| `VAULT_ROLE` | 1,017 | 1,017 | 1,017 | 1,017 | 13 |
| `WAREHOUSE_ROLE` | 907 | 907 | 907 | 907 | 12 |
| `binStatus` | 2,556 | 2,556 | 2,556 | 2,556 | 2 |
| `depositSellerBond` | 70,729 | 79,279 | 79,279 | 87,851 | 24 |
| `depositWarehouseBond` | 71,125 | 71,125 | 71,125 | 71,125 | 11 |
| `fraudIncidents` | 2,940 | 2,940 | 2,940 | 2,940 | 3 |
| `freezeBinAndSlash` | 31,162 | 31,162 | 31,162 | 31,162 | 1 |
| `getSellerBondBps` | 2,682 | 3,762 | 3,762 | 4,843 | 2 |
| `getSellerInstantSplitBps` | 5,943 | 5,954 | 5,957 | 5,957 | 10 |
| `getSellerTier` | 2,986 | 4,075 | 4,075 | 5,164 | 2 |
| `getUnitBin` | 3,433 | 3,433 | 3,433 | 3,433 | 4 |
| `getUnitCustody` | 15,731 | 15,731 | 15,731 | 15,731 | 3 |
| `grantRole` | 26,895 | 50,307 | 51,277 | 51,289 | 25 |
| `isUnitAvailableForSeller` | 5,677 | 5,677 | 5,677 | 5,677 | 13 |
| `pendingWithdrawals` | 3,688 | 3,688 | 3,688 | 3,688 | 3 |
| `recordIntake` | 31,445 | 249,748 | 285,630 | 285,630 | 17 |
| `sellerBonds` | 2,676 | 2,676 | 2,676 | 2,676 | 2 |
| `sellerLockedBonds` | 2,918 | 2,918 | 2,918 | 2,918 | 4 |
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
| `confirmDeliveryWithScan` | 38,491 | 202,340 | 218,707 | 248,435 | 14 |
| `createOrder` | 284,752 | 296,602 | 301,854 | 301,888 | 13 |
| `getDispute` | 7,858 | 7,858 | 7,858 | 7,858 | 4 |
| `getOrder` | 22,518 | 22,518 | 22,518 | 22,518 | 6 |
| `grantRole` | 51,196 | 51,196 | 51,196 | 51,196 | 44 |
| `openDamageDispute` | 109,846 | 109,870 | 109,870 | 109,894 | 2 |
| `pendingWithdrawals` | 3,061 | 3,061 | 3,061 | 3,061 | 7 |
| `releaseReturnReserve` | 34,095 | 64,227 | 67,489 | 84,589 | 5 |
| `voteOnDispute` | 64,355 | 97,526 | 81,585 | 157,295 | 5 |
| `withdraw` | 48,484 | 49,602 | 48,484 | 52,958 | 4 |

### `MockUSDC.sol`

| Function | Min | Avg | Median | Max | # Calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| `approve` | 46,283 | 46,283 | 46,283 | 46,283 | 56 |
| `balanceOf` | 2,574 | 2,574 | 2,574 | 2,574 | 7 |
| `faucet` | 21,621 | 54,742 | 51,975 | 69,075 | 57 |
