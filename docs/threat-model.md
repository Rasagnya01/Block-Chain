# ProofBin Threat Model, Gas Benchmarks & Privacy Specification

## 1. Compromise Matrix (5 Core Attack Vectors)

| # | Attack Scenario | Attacker Goal | ProofBin Mitigation | On-Chain Enforcement |
| --- | --- | --- | --- | --- |
| 1 | **Rogue Seller Places Fake Item in Shared Bin** | Slip counterfeit inventory into a shared fulfillment bin (commingling) and receive instant payout. | Split-secret verification at buyer delivery (`verifyAndClaim`) rejects any forged secret/proof as `COUNTERFEIT_DETECTED`, refunds buyer `100%`, slashes seller's `MockUSDC` bond (`20%` STANDARD / `50%` FLAGGED), and triggers **Blast-Radius Bin Quarantine** affecting only the rogue seller's units in that bin. | `BatchRegistry.verifyAndClaim` → `EscrowSlashVault.confirmDeliveryWithScan` → `CustodyAttestor.freezeBinAndSlash` |
| 2 | **Cloned Outer Barcode + Inner QR** | Copy a genuine unit's outer `unitId` barcode and/or inner split-secret QR across multiple boxes. | **Two-layer defense:** (1) `recordIntake` reverts with `DuplicateUnitIdCollision(unitId)` if an outer `unitId` was already attested; (2) `claimedNullifier[secretHash]` ensures a valid inner secret can only ever verify once — any duplicate scan returns `CLONE_DETECTED`, refunds buyer `100%`, slashes seller bond, and quarantines the bin. | `CustodyAttestor.recordIntake` (`DuplicateUnitIdCollision`) + `BatchRegistry.claimedNullifier[secretHash]` |
| 3 | **Colluding Warehouse Scanner** | Warehouse operator signs bogus intake attestations or looks the other way while commingling occurs. | Every intake requires an EIP-712 `IntakeAttestation` signature verified via `ECDSA.recover` against `WAREHOUSE_ROLE`. Once `binFraudCount[binId] >= warehouseSlashThreshold` (default `2`), `freezeBinAndSlash` slashes the warehouse's staked `MockUSDC` bond alongside the rogue seller's bond. | `CustodyAttestor.recordIntake` (`EIP712` + `ECDSA.recover`) + `warehouseBonds` slashing |
| 4 | **Dishonest Buyer Fake Damage Claim** | Receive genuine goods, scan the QR, then falsely claim physical damage to extort a refund. | `openDamageDispute` must be called before `returnDeadline` with an `ipfsEvidenceCid` and a **5% anti-griefing bond** (`DISPUTE_BOND_BPS = 500`). A 2-of-3 `ARBITER_ROLE` quorum resolves the dispute (`voteOnDispute`); if arbiters rule for the seller, the seller receives both the `20%` reserve and the buyer's forfeited `5%` bond. | `EscrowSlashVault.openDamageDispute` + `voteOnDispute` (`QUORUM_VOTES = 2`) |
| 5 | **Mempool Front-Running** | Observe a buyer's pending delivery scan transaction in the mempool and steal the verification/payout or hijack the claim. | `confirmDeliveryWithScan` is strictly gated to `msg.sender == order.buyer || hasRole(RELAYER_ROLE, msg.sender)`, and `unitId` is bound to `orderId` at `createOrder` time before delivery. Moreover, only `secretHash = keccak256(secret)` and the Merkle proof are submitted, and all payouts go to predetermined `pendingWithdrawals[seller/buyer]` via pull-over-push `withdraw()`. | `EscrowSlashVault.confirmDeliveryWithScan` (`UnauthorizedCaller`) + `pendingWithdrawals` |

---

## 2. Gas-at-Scale Benchmark Table

Measured from `contracts/GAS_REPORT.md` (`forge test -vvv --gas-report`, Solc `0.8.24`, `optimizer = true`, `optimizer_runs = 200`, `via_ir = true`).

| Operation | ProofBin Merkle Architecture (Measured Gas) | Naive Per-Item ERC-721 Minting (Estimated Gas) | Scale Savings (10,000 Units) |
| --- | --- | --- | --- |
| **Register 10,000-Unit Batch** | `209,983` gas max (`209,306` avg) in **1 transaction** (`BatchRegistry.registerBatch`) | ~`100,000`–`150,000` gas × `10,000` tx = **1.0B–1.5B gas** | **> 99.98% gas reduction** |
| **Warehouse Blind Intake Attestation** | `285,630` gas median (`249,748` avg) (`CustodyAttestor.recordIntake`) | ~`120,000`+ per custody transfer | Zero PII, 1 EIP-712 sig per unit |
| **Create 80/20 Escrow Order** | `305,005` gas median (`303,817` avg) (`EscrowSlashVault.createOrder`) | N/A (Web2 escrow or custom transfer) | Locks buyer USDC + tiered seller bond |
| **Gasless Delivery Scan & Split/Slash** | `233,180` gas median (`227,570` avg) (`EscrowSlashVault.confirmDeliveryWithScan`) | On-chain transfer + manual dispute | Atomic Merkle verify (`39,593` avg) + split or slash |
| **Blast-Radius Bin Quarantine & Slash** | `31,162` gas median (`31,139` avg) (`CustodyAttestor.freezeBinAndSlash`) | Manual off-chain audit & recall | Isolates rogue units only; genuine sellers unaffected |
| **Release 20% Return Reserve** | `67,489` gas median (`67,651` avg) (`EscrowSlashVault.releaseReturnReserve`) | Manual settlement | Automatic after `returnWindow` |

> Note: Live Base Sepolia `SeedDemo.s.sol` transaction hashes (`contracts/deployments/demo-txs.json`) will be recorded upon live broadcast once `contracts/.env` is populated.

---

## 3. Privacy Architecture (On-Chain vs. Off-Chain / Encrypted IPFS)

ProofBin stores **zero PII, zero plaintext serial numbers, and zero plaintext unit secrets** on-chain.

| Data Field | Storage Location | Representation | Purpose |
| --- | --- | --- | --- |
| `merkleRoot` | On-chain (`BatchRegistry`) | `bytes32` root | Commits 10,000+ units in a single 32-byte hash |
| `encryptedManifestCid` | On-chain pointer → Encrypted IPFS | IPFS CID string | Points to brand-encrypted serial/SKU metadata |
| `unitId` | On-chain (`CustodyAttestor` / `EscrowSlashVault`) | `bytes32` opaque hash | Outer barcode identifier for intake collision detection |
| `secretHash` | On-chain (`claimedNullifier`) | `keccak256(abi.encodePacked(secret))` | One-time nullifier preventing cloned QR replay |
| Plaintext `secret` (inner QR) | Physical tamper-evident seal + buyer scan only | Off-chain secret | Never revealed to warehouse operators during intake |
| Customer PII / shipping address / invoices | Off-chain (Brand / Marketplace / Encrypted IPFS) | Encrypted off-chain | Zero exposure on public Base Sepolia ledger |
| Damage dispute photos | IPFS (`ipfsEvidenceCid`) | Content-addressed CID | Tamper-evident evidence for 2-of-3 arbiter review |
