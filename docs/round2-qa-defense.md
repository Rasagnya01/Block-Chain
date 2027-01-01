# ProofBin — Round 2 Pitch Deck Outline & Technical Q&A Defense Sheet

**Event:** IIT Hyderabad Elan & nVision 2027 Blockchain Hackathon — Track 2: Inventory Commingling  
**Chain:** Base Sepolia (`chainId: 84532`) · **Baseline Commit:** `main` (`c6deef4`)

---

## Part 1: 6-Slide Pitch Deck Outline (5–7 Slide Rubric Format)

1. **Slide 1 — The Commingling Crisis (Problem & Track 2 Fit)**
   - Shared fulfillment bins (`Bin #402`) mix identical SKUs across multiple 3rd-party sellers.
   - One counterfeit unit poisons buyer trust and triggers blanket recalls that punish honest sellers.
2. **Slide 2 — Why Web2 Databases Fail (4 Mutually Distrusting Parties)**
   - Brand, Seller, Warehouse 3PL, and Buyer each control isolated checkpoints with misaligned incentives.
   - Centralized logs can be silently altered, lack cryptographic custody bonds, and cannot isolate blast radius fairly.
3. **Slide 3 — ProofBin: Dual-Seal Link & Blind Split-Secret Custody**
   - **Outer Barcode (`unitId`):** Signed via EIP-712 at warehouse intake (`CustodyAttestor.recordIntake`); duplicates revert with `DuplicateUnitIdCollision`.
   - **Inner Split-Secret QR (`secretHash`):** Tamper-evident inner seal invisible to warehouse; verified once against `BatchRegistry` Merkle root and burned via `claimedNullifier[secretHash]`.
4. **Slide 4 — Live Architecture & Honest Trade-Offs (Base Sepolia)**
   - Embed [docs/architecture.mmd](architecture.mmd) + verified BaseScan contract links (`MockUSDC`, `BatchRegistry`, `CustodyAttestor`, `EscrowSlashVault`).
   - **Honest Trade-Offs:** 80/20 return-window escrow (`60s` testnet demo), `5%`-bonded 2-of-3 `ARBITER_ROLE` physical damage disputes, and dynamic seller tiers (`STANDARD` 20% bond / 80-20 → `TRUSTED` 10% bond / 90-10 → `FLAGGED` 50% bond).
5. **Slide 5 — Security, Privacy & Gas at Scale (Verified Proof)**
   - `15/15` Foundry tests passing (`11` unit + `4` fuzz suites × `256` runs = `1,024` fuzz runs, `0` compiler warnings).
   - Live Base Sepolia `registerBatch` for `10,000` units: **`209,983` gas** (`>99.98%` savings vs. per-unit ERC-721 minting).
   - Zero PII, zero plaintext serials, zero plaintext secrets on-chain (encrypted IPFS manifest CID only).
6. **Slide 6 — Real-World Scalability & Rollout**
   - Gasless buyer UX (`RELAYER_ROLE`) removes wallet friction for retail shoppers.
   - Multi-warehouse onboarding via EIP-712 signers + ERC-4337/Paymaster expansion + live Base mainnet readiness.

---

## Part 2: 12 Hard Judge Q&A Questions & Crisp Technical Answers

### Smart Contract Security

**Q1. How do you prevent reentrancy attacks during payouts, refunds, and bond slashing?**  
> Both `EscrowSlashVault` and `CustodyAttestor` inherit OpenZeppelin `ReentrancyGuard`, follow strict Checks-Effects-Interactions (updating `orders[orderId]`, `unitOrdered[unitId]`, and zeroing `pendingWithdrawals[msg.sender]` before `SafeERC20.safeTransfer`), and enforce **pull-over-push** `withdraw()` payouts so a malicious token or reverting contract recipient cannot DoS settlements. Tested directly in `test_ReentrancyAttackReverts` (`ReentrancyGuardReentrantCall`).

**Q2. Can a malicious user or rogue warehouse call `freezeBinAndSlash` or `verifyAndClaim` directly?**  
> No. Every privileged state transition is gated by OpenZeppelin `AccessControl`: `BatchRegistry.verifyAndClaim`, `CustodyAttestor.lockBondForOrder`, `CustodyAttestor.unlockBond`, and `CustodyAttestor.freezeBinAndSlash` all require `VAULT_ROLE` (granted solely to `EscrowSlashVault`). `registerBatch` requires `BRAND_ROLE`, `recordIntake` requires an EIP-712 signature from `WAREHOUSE_ROLE`, `voteOnDispute` requires `ARBITER_ROLE`, and `Pausable` allows emergency halts by `DEFAULT_ADMIN_ROLE`. Verified in `test_UnauthorizedSlashAndRoleEscalationReverts` and `testFuzz_UnauthorizedCallerCannotSlashOrQuarantine` (256 runs).

**Q3. What if a relayer or buyer submits a stale or unauthorized scan?**  
> `EscrowSlashVault.confirmDeliveryWithScan` checks `order.status == OrderStatus.LOCKED` and `msg.sender == order.buyer || hasRole(RELAYER_ROLE, msg.sender)`. Once scanned, `order.status` transitions to `VERIFIED_IN_WINDOW` or `REFUNDED_SLASHED`, preventing replay on the same order.

---

### Physical-to-Digital Compromise & Anti-Commingling

**Q4. What stops a rogue seller from copying the outer barcode of a real box onto a fake box at warehouse intake?**  
> `CustodyAttestor.recordIntake` tracks `unitCustody[att.unitId]` and reverts with **`DuplicateUnitIdCollision(unitId)`** if that outer `unitId` was already attested—blocking duplicate outer barcodes before the box even enters a bin (verified in `test_DuplicateUnitIdAtIntakeReverts`).

**Q5. What if the rogue seller buys a genuine retail box, opens it, copies BOTH the outer `unitId` and inner secret onto a fake box, and sells it across another channel or warehouse?**  
> `BatchRegistry.verifyAndClaim` maintains a global one-time nullifier mapping `claimedNullifier[secretHash]`. The first genuine scan marks `claimedNullifier[secretHash] = true`. Any second scan of that cloned inner QR—even with a valid Merkle proof—emits **`CloneDetected`**, refunds `100%` of the buyer's escrow, slashes the rogue seller's bond (`SellerSlashed`), and quarantines the bin (`BinQuarantined`). Verified in live Base Sepolia tx [`0xec576a...581d1`](https://sepolia.basescan.org/tx/0xec576ab0f51ec61c23ad417ae3b48f10131e77f528757d403f6504d59d3581d1) and `testFuzz_DoubleClaimAlwaysTriggersCloneDetected`.

**Q6. What if the warehouse operator itself colludes with a rogue seller or rubber-stamps bad intake?**  
> First, warehouses never see the inner split-secret QR during intake (`Blind Intake`), so they cannot forge valid inner proofs. Second, every intake binds the `WAREHOUSE_ROLE` signer's address via `ECDSA.recover` on the EIP-712 `IntakeAttestation`. Third, `CustodyAttestor` tracks `binFraudCount[binId]`; once fraud hits `warehouseSlashThreshold` (`2`), `freezeBinAndSlash` **slashes the warehouse's staked `MockUSDC` bond** (`WarehouseSlashed`) alongside the seller's bond (verified in `test_WarehouseBondSlashedOnRepeatedBinFraudAndBondWithdrawal`).

**Q7. How does Blast-Radius Bin Quarantine protect innocent sellers sharing the same bin?**  
> `CustodyAttestor.freezeBinAndSlash` loops through `_binUnits[binId]` and transitions **only** units where `custody.seller == rogueSeller && custody.status == UnitCustodyStatus.IN_BIN` to `UnitCustodyStatus.QUARANTINED`. Other genuine sellers' `IN_BIN` units in that same bin remain active and unaffected (`test_ClonedSecretTriggersCloneSlashAndBinQuarantine`), while future `recordIntake` calls into the quarantined bin revert with `BinIsQuarantined`.

**Q8. What stops a dishonest buyer from scanning a genuine item and then falsely claiming physical damage?**  
> `EscrowSlashVault.openDamageDispute` requires the buyer to stake a **5% anti-griefing bond** (`DISPUTE_BOND_BPS = 500`) and upload an `ipfsEvidenceCid` before `returnDeadline`. A 2-of-3 `ARBITER_ROLE` quorum votes via `voteOnDispute`; if arbiters rule in the seller's favor (`votesForSeller >= 2`), the seller receives both the `20%` return reserve and the buyer's forfeited `5%` bond (`test_MockUSDCFaucetLimitAndSellerWinningDispute`).

**Q9. Can a mempool searcher front-run a buyer's delivery scan to steal the claim or payout?**  
> No. `confirmDeliveryWithScan` only accepts calls from `order.buyer` or a trusted `RELAYER_ROLE`, `unitId` is locked to `orderId` at `createOrder` time, and all payouts/refunds credit predetermined `pendingWithdrawals[order.seller]` or `pendingWithdrawals[order.buyer]` addresses—never `msg.sender`.

---

### Privacy, Gas Scaling & Architecture Choices

**Q10. Why use a Merkle batch root in `BatchRegistry` instead of minting an ERC-721 NFT per physical product?**  
> Minting `10,000` individual ERC-721 tokens requires ~`100,000–150,000` gas per item (`~1.0B–1.5B` gas total). ProofBin's `BatchRegistry.registerBatch` commits `10,000+` units in **one transaction** using **`209,983` gas** on Base Sepolia ([`0x57b409...29fe5`](https://sepolia.basescan.org/tx/0x57b4098e24fcf5871ca1c214442b0b5a83caa733c48dfe6800a3bbb125529fe5))—over **99.98% gas savings**—while keeping serial manifests private off-chain via `encryptedManifestCid`.

**Q11. Why couldn't a pure Web2 database or centralized marketplace API accomplish this?**  
> Because no single actor in multi-party fulfillment (Brand, Seller, 3PL Warehouse, Buyer) trusts another to hold unilateral custody logs and slash collateral. Smart contracts enforce deterministic Merkle verification, non-repudiable EIP-712 warehouse custody signatures, automatic bond slashing, and instant escrowed refunds without anyone able to rewrite history.

**Q12. Why settle bonds and escrow in `MockUSDC` (6 decimals) instead of launching a custom ProofBin token?**  
> Sellers, warehouses, and retail buyers price inventory and collateral in stable fiat terms—volatile governance tokens would break the 10%/20%/50% collateral guarantees and 80/20 escrow accounting. Using 6-decimal `MockUSDC` (capped at `10,000 USDC` per `faucet()` call for safe demos) mirrors production Base USDC with zero custom tokenomics bloat.
