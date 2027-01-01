# ProofBin — Decentralized Inventory Commingling Prevention Protocol

> **IIT Hyderabad Elan & nVision 2027 Blockchain Hackathon — Track 2: Inventory Commingling**  
> Blind Split-Secret Custody, Blast-Radius Bin Quarantine, and 80/20 Return-Window Escrow on **Base Sepolia**.

---

## Quick-Links & Deployment Status (Judge-First)

| Resource | Details / Link |
| --- | --- |
| **Live Web App (Vercel)** | `TBD` *(Vercel deploy after `feat/frontend` merge)* |
| **5-Min Video Pitch** | `TBD` |
| **Network** | Base Sepolia (`chainId: 84532`) |
| **`MockUSDC.sol`** | [`0xF70c121d6309F57Aa37d96FaB7b4fCEACd244c51`](https://sepolia.basescan.org/address/0xF70c121d6309F57Aa37d96FaB7b4fCEACd244c51#code) *(Verified)* |
| **`BatchRegistry.sol`** | [`0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae`](https://sepolia.basescan.org/address/0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae#code) *(Verified)* |
| **`CustodyAttestor.sol`** | [`0x268DF8E8F0B2EF4036f27C7E411997b973BAC691`](https://sepolia.basescan.org/address/0x268DF8E8F0B2EF4036f27C7E411997b973BAC691#code) *(Verified)* |
| **`EscrowSlashVault.sol`** | [`0x5540C6881d44cD19136074EB5071777f4D8D8Bc1`](https://sepolia.basescan.org/address/0x5540C6881d44cD19136074EB5071777f4D8D8Bc1#code) *(Verified)* |
| **Live Demo: Batch Register (10k units)** | [`0x57b409...29fe5`](https://sepolia.basescan.org/tx/0x57b4098e24fcf5871ca1c214442b0b5a83caa733c48dfe6800a3bbb125529fe5) (`209,983` gas) |
| **Live Demo: Genuine 80/20 Scan** | [`0xca6bfc...b8123`](https://sepolia.basescan.org/tx/0xca6bfcfac440ed0b1979eef5384cdeabca6d5b156168a3f2017cac99dcab8123) (`217,416` gas) |
| **Live Demo: `CloneDetected` & `BinQuarantined`** | [`0xec576a...581d1`](https://sepolia.basescan.org/tx/0xec576ab0f51ec61c23ad417ae3b48f10131e77f528757d403f6504d59d3581d1) (`229,626` gas) |
| **Deployment & Demo Logs** | [base-sepolia.json](contracts/deployments/base-sepolia.json) · [demo-txs.json](contracts/deployments/demo-txs.json) |
| **Foundry Test & Gas Report** | `15/15` passing (`11` unit + `4` fuzz × `256` runs) — [GAS_REPORT.md](contracts/GAS_REPORT.md) |
| **Threat Model & Benchmarks** | [docs/threat-model.md](docs/threat-model.md) |

---

## Problem Statement & Why Web2 Fails

In modern multi-seller fulfillment centers (e.g., marketplace "commingled" bins), identical SKUs from different third-party sellers are stored in the same physical bin. A single rogue seller slipping counterfeit or cloned goods into a shared bin compromises buyer trust, triggers sweeping manual recalls that punish honest sellers, and creates finger-pointing across **four mutually distrusting parties**:

| Party | Trust Failure in Web2 Fulfillment | How ProofBin Solves It On-Chain |
| --- | --- | --- |
| **Brand / Manufacturer** | Cannot prevent unauthorized clones or prove batch authenticity without exposing proprietary serial manifests to 3PLs. | Commits a single `bytes32` Merkle root for `10,000+` units in `BatchRegistry` (`zero` PII on-chain) and seals each unit with an inner split-secret QR. |
| **Marketplace Seller** | Honest sellers suffer frozen payouts or wrongful bin recalls when a neighboring rogue seller commingles fakes. | **Blast-Radius Bin Quarantine** flags *only* the rogue seller's active units in `binId` while leaving genuine sellers' units `IN_BIN`, and rewards `TRUSTED` sellers (`>= 3` verified units, `0` fraud) with `10%` bond / `90-10` instant payout. |
| **Warehouse / 3PL Operator** | Can inspect or copy barcodes at intake, or deny responsibility when commingling occurs in a bin. | **Blind EIP-712 Intake** never sees the inner split-secret QR, rejects duplicate outer barcodes (`DuplicateUnitIdCollision`), and binds the warehouse's staked `MockUSDC` bond to `binFraudCount` accountability. |
| **End Buyer** | Pays up front with slow, opaque dispute resolution if a counterfeit or damaged item arrives. | Funds sit in `EscrowSlashVault`; a gasless `RELAYER_ROLE` scan triggers atomic Merkle + nullifier verification (`100%` refund + rogue bond compensation on clone/counterfeit, or `5%`-bonded 2-of-3 arbiter review for transit damage). |

---

## How ProofBin Works

```mermaid
flowchart TD
    B["Brand: Register Batch (1 Merkle Root = 10,000+ Units)"] -->|"Commits merkleRoot + encryptedManifestCid"| BR["BatchRegistry.sol"]
    B -->|"Prints Dual Labels (Outer unitId + Inner Split-Secret QR)"| W

    W["Warehouse: Blind EIP-712 Intake (No Inner Secret Access)"] -->|"Reverts on DuplicateUnitIdCollision"| CA["CustodyAttestor.sol"]
    S1["Genuine Seller: Stakes MockUSDC Bond (10%-20%)"] -->|"depositSellerBond()"| CA
    S2["Rogue Seller: Stakes MockUSDC Bond in Shared Bin #402"] -->|"depositSellerBond()"| CA

    Buyer["Buyer: Locks Payment in Return-Window Escrow"] -->|"createOrder()"| EV["EscrowSlashVault.sol"]
    Buyer -->|"Scans Inner QR Upon Delivery"| Relayer["Gasless Relayer (RELAYER_ROLE)"]
    Relayer -->|"confirmDeliveryWithScan()"| EV
    EV -->|"verifyAndClaim() + Nullifier Check"| BR

    BR -->|"VERIFIED_GENUINE (First Claim)"| EV
    EV -->|"80%/90% Instant Payout + 20%/10% Return Reserve"| SellerPay["Pending Seller Withdrawals"]
    EV -->|"After returnWindow (No Dispute)"| Release["releaseReturnReserve() + Reputation Upgrade"]
    EV -->|"openDamageDispute() + 5% Bond"| Arbiters["2-of-3 Arbiter Quorum (voteOnDispute)"]

    BR -->|"CLONE_DETECTED / COUNTERFEIT_DETECTED"| EV
    EV -->|"100% Refund + freezeBinAndSlash()"| CA
    CA -->|"Blast-Radius Quarantine: Flags Rogue Units Only"| Quarantine["Bin #402 Quarantined (Genuine Units Safe)"]
    CA -->|"Slashes Rogue Bond (+ Warehouse Bond at Threshold)"| VictimComp["Buyer Pull Compensation (withdraw)"]
```

*(Source diagram: [docs/architecture.mmd](docs/architecture.mmd))*

### Honest Design Trade-Offs
- **80/20 Return-Window Escrow (vs. 100% Instant Release):** Releasing 100% on QR scan would expose buyers to *genuine packaging + brick/damaged contents*. ProofBin releases `80%` (`STANDARD`) or `90%` (`TRUSTED`) immediately upon valid scan and holds the remaining `20%` (`10%`) for `returnWindow` (`60s` on testnet demo, configurable by admin in production).
- **2-of-3 Damage Arbitration + 5% Anti-Griefing Bond (vs. Pure Code-Only Settlement):** Physical transit damage cannot be proven cryptographically on-chain alone. Requiring a `5%` buyer bond + IPFS evidence CID deters frivolous claims, while a 2-of-3 `ARBITER_ROLE` quorum resolves genuine damage claims fairly.
- **Dynamic Seller Collateral Tiers:** `STANDARD` sellers stake `20%` bond (`80/20` split), upgrade to `TRUSTED` (`10%` bond, `90/10` split) after `3` clean verified units (`0` fraud), and drop to `FLAGGED` (`50%` bond) on any fraud incident (auto-frozen at `3` incidents).

---

## Physical-to-Digital Link & Threat Model

1. **Outer Barcode (`unitId`):** Scanned at warehouse intake (`CustodyAttestor.recordIntake`) with an EIP-712 warehouse signature. Re-using any `unitId` reverts immediately with `DuplicateUnitIdCollision`.
2. **Inner Split-Secret QR (`secretHash = keccak256(secret)`):** Sealed inside tamper-evident packaging, invisible to the warehouse. Verified once against the batch Merkle root (`keccak256(abi.encodePacked(batchId, unitId, secretHash))`) and burned via `claimedNullifier[secretHash]`.

| Attack Vector | Defense Summary |
| --- | --- |
| Rogue fake in shared bin | Invalid Merkle proof → `COUNTERFEIT_DETECTED`, `100%` refund, seller bond slash, blast-radius bin quarantine |
| Cloned outer + inner QR | `DuplicateUnitIdCollision` at intake + `claimedNullifier[secretHash]` → `CLONE_DETECTED` |
| Colluding warehouse scanner | EIP-712 `ECDSA.recover` attribution + `warehouseBonds` slash at `binFraudCount >= 2` |
| Dishonest buyer damage claim | `5%` anti-griefing bond forfeited to seller if 2-of-3 arbiters rule against buyer |
| Mempool front-running | Scan gated to `buyer` / `RELAYER_ROLE`; `unitId` bound to `orderId`; pull-over-push `withdraw()` |

See full Compromise Matrix & Privacy Spec in [docs/threat-model.md](docs/threat-model.md).

---

## Security, Privacy & Gas at Scale

- **OpenZeppelin v5 Primitives:** `AccessControl`, `Pausable`, `ReentrancyGuard`, `EIP712`, `ECDSA`, `MerkleProof`, `SafeERC20`, and pull-over-push `pendingWithdrawals` + `withdraw()`.
- **Automated Verification (`15/15` Passing, `0` Warnings):** `11` unit/attack tests in [ProofBin.t.sol](contracts/test/ProofBin.t.sol) + `4` fuzz suites (`256` runs each = `1,024` fuzz executions) in [ProofBinFuzz.t.sol](contracts/test/ProofBinFuzz.t.sol).
- **Scale Gas Efficiency:** Committing `10,000+` units costs **`209,983` max gas** (`209,306` avg) in a single `BatchRegistry.registerBatch` transaction vs. ~`1.0B–1.5B` gas for `10,000` individual ERC-721 mints (**>99.98% savings**). Full metrics in [contracts/GAS_REPORT.md](contracts/GAS_REPORT.md).

---

## Local Setup Instructions

### Prerequisites
- [Foundry](https://book.getfoundry.sh/getting-started/installation) (`forge`, `cast`, `anvil`)
- Node.js `>= 18` & `npm` (for `frontend/`)
- Git (`--recursive` for submodules)

### 1. Contracts (`contracts/`)

```bash
git clone --recursive https://github.com/Rasagnya01/Block-Chain.git
cd Block-Chain/contracts

# Build & run unit + fuzz test suite with gas report
forge build
forge test -vvv --gas-report

# Configure Base Sepolia deployment credentials (never commit .env)
cp .env.example .env
# Fill in BASE_SEPOLIA_RPC_URL, PRIVATE_KEY, BASESCAN_API_KEY, RELAYER_ADDRESS

# Deploy & verify all 4 contracts on Base Sepolia
forge script script/Deploy.s.sol:Deploy --rpc-url $BASE_SEPOLIA_RPC_URL --broadcast --verify --etherscan-api-key $BASESCAN_API_KEY -vvvv

# Seed live end-to-end demo transactions (genuine 80/20 + Bin #402 clone slash)
forge script script/SeedDemo.s.sol:SeedDemo --rpc-url $BASE_SEPOLIA_RPC_URL --broadcast -vvvv
```

### 2. Frontend (`frontend/`)

```bash
cd ../frontend
npm install

# Create .env.local with deployed Base Sepolia contract addresses & relayer config
cat << 'EOF' > .env.local
NEXT_PUBLIC_CHAIN_ID=84532
NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
NEXT_PUBLIC_MOCK_USDC_ADDRESS=0xF70c121d6309F57Aa37d96FaB7b4fCEACd244c51
NEXT_PUBLIC_BATCH_REGISTRY_ADDRESS=0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae
NEXT_PUBLIC_CUSTODY_ATTESTOR_ADDRESS=0x268DF8E8F0B2EF4036f27C7E411997b973BAC691
NEXT_PUBLIC_ESCROW_VAULT_ADDRESS=0x5540C6881d44cD19136074EB5071777f4D8D8Bc1
RELAYER_PRIVATE_KEY=<Relayer_Private_Key>
EOF

npm run dev
```
