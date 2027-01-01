# ProofBin — Phase 3 API & Integration Contract

> **Baseline:** `main` (`6c5b22c`) · **Network:** Base Sepolia (`chainId: 84532`)  
> **Scope:** Exact HTTP API contracts, helper library signatures, environment variables, and wallet vs. relayer vs. read-only integration matrix for teammate coordination (`frontend/`).

## Deployed Contracts (Base Sepolia `84532`)

| Contract | Address |
| --- | --- |
| `MockUSDC` | `0xF70c121d6309F57Aa37d96FaB7b4fCEACd244c51` |
| `BatchRegistry` | `0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae` |
| `CustodyAttestor` | `0x268DF8E8F0B2EF4036f27C7E411997b973BAC691` |
| `EscrowSlashVault` | `0x5540C6881d44cD19136074EB5071777f4D8D8Bc1` |

---

## 1. HTTP API Routes (`frontend/src/app/api/`)

All `POST` routes return JSON with `{ ok: true, ... }` on HTTP `200`, or `{ ok: false, error: string }` on HTTP `400` / `500`. `sanitizeErrorMessage` redacts `RELAYER_PRIVATE_KEY` (with or without `0x`) before returning errors.

### A. `/api/relay-claim` — Gasless Buyer Scan Relayer
Source: `frontend/src/app/api/relay-claim/route.ts`

#### `GET /api/relay-claim`
Returns server relayer availability without exposing keys:
```json
{
  "ok": true,
  "configured": true,
  "chainId": 84532,
  "vaultAddress": "0x5540C6881d44cD19136074EB5071777f4D8D8Bc1"
}
```

#### `POST /api/relay-claim`
Calls `EscrowSlashVault.confirmDeliveryWithScan(orderId, batchId, secretHash, proof)` using `RELAYER_PRIVATE_KEY` (`RELAYER_ROLE`), waits for receipt, and decodes emitted logs across all 4 ProofBin contracts.

**Request JSON:**
```ts
{
  orderId: `0x${string}`;     // required, bytes32 (0x + 64 hex chars)
  batchId: `0x${string}`;     // required, bytes32
  unitId?: `0x${string}`;     // optional, bytes32 (if provided, validated; echoed as null if omitted)
  secret?: string;            // required if secretHash omitted; raw bytes32 hex OR UTF-8 string
  secretHash?: `0x${string}`; // optional pre-computed bytes32 (takes precedence over secret)
  proof: `0x${string}`[];     // required array of bytes32 hex strings ([] allowed for 1-leaf tree)
}
```

**`secretHash` Derivation (`deriveSecretHash`):**
- If `secretHash` is provided and non-empty: validates `bytes32` and uses it lowercased.
- Else if `secret` matches `^0x[0-9a-fA-F]{64}$`: computes `keccak256(secret.toLowerCase())` (raw 32 bytes, matching `merkle.ts`'s `computeSecretHash`).
- Else: computes `keccak256(toBytes(secret))` (UTF-8 string bytes).

**Status Classification (from decoded receipt logs):**
| Decoded Event Present | Returned `status` | On-Chain Effect |
| --- | --- | --- |
| `CloneDetected` | `"CLONE_DETECTED"` | Order `REFUNDED_SLASHED`; 100% refund queued on `EscrowSlashVault.pendingWithdrawals[buyer]`; rogue bond slashed & queued on `CustodyAttestor.pendingWithdrawals[buyer]`; `BinQuarantined` emitted |
| `CounterfeitDetected` | `"COUNTERFEIT_DETECTED"` | Same refund, slash, and bin quarantine flow as `CLONE_DETECTED` |
| `UnitVerified` or `DeliveryVerified` | `"VERIFIED_GENUINE"` | Order `VERIFIED_IN_WINDOW`; 80% (`STANDARD`) or 90% (`TRUSTED`) credited to `EscrowSlashVault.pendingWithdrawals[seller]`; remainder held until `returnDeadline` (`60s` default) |
| *(none of the above)* | `"CONFIRMED"` | Transaction confirmed on-chain; inspect `events` |

**Example Success Response (`200 OK`):**
```json
{
  "ok": true,
  "status": "VERIFIED_GENUINE",
  "txHash": "0xca6bfcfac440ed0b1979eef5384cdeabca6d5b156168a3f2017cac99dcab8123",
  "basescanUrl": "https://sepolia.basescan.org/tx/0xca6bfcfac440ed0b1979eef5384cdeabca6d5b156168a3f2017cac99dcab8123",
  "gasUsed": "217416",
  "blockNumber": "79295127",
  "orderId": "0x257780401aaa51e16cdaeafe56b2995f9dbe4edc66d56853288afe6db9b86a12",
  "batchId": "0x01ea4930dca61b18bb487ee9232a32dfff749426519c9c56167d820bfa8478ed",
  "unitId": "0x3e900295c743712aa882b07db4f76917c992a6d534f8632196f1a0acbf6fc7fe",
  "secretHash": "0x071db9b40f8a014d2409c2833402fe1094055bdaf70cd58348ec6a5edab80b5b",
  "events": [
    {
      "contract": "BatchRegistry",
      "eventName": "UnitVerified",
      "address": "0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae",
      "args": { "batchId": "0x...", "unitId": "0x...", "secretHash": "0x..." }
    }
  ]
}
```

**Validation & Server Errors:**
- `400`: `"Request body must be valid JSON."`
- `400`: `"<field> must be a 32-byte hex string (0x followed by 64 hex characters)."` (`orderId`, `batchId`, `unitId`, `proof[i]`)
- `400`: `"secretHash must be a 32-byte hex string (0x + 64 hex chars)."`
- `400`: `"Either secret or secretHash is required."`
- `400`: `"proof must be an array of bytes32 hex strings."`
- `500`: `"RELAYER_PRIVATE_KEY is not configured on the server."` / `"Server relayer key format is invalid."` / sanitized viem revert message.

---

### B. `/api/relay-demo` — 1-Click Funded Judge Demo & Attack Simulator Relayer
Source: `frontend/src/app/api/relay-demo/route.ts`

#### `GET /api/relay-demo`
```json
{
  "ok": true,
  "configured": true,
  "chainId": 84532,
  "contracts": {
    "MockUSDC": "0xF70c121d6309F57Aa37d96FaB7b4fCEACd244c51",
    "BatchRegistry": "0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae",
    "CustodyAttestor": "0x268DF8E8F0B2EF4036f27C7E411997b973BAC691",
    "EscrowSlashVault": "0x5540C6881d44cD19136074EB5071777f4D8D8Bc1"
  }
}
```

#### `POST /api/relay-demo`
Executes real Base Sepolia transactions using `RELAYER_PRIVATE_KEY` (`BRAND_ROLE`, `WAREHOUSE_ROLE`, `RELAYER_ROLE`) and deterministic `ROGUE` / `BUYER` sub-accounts (or optional `ROGUE_PRIVATE_KEY` / `BUYER_PRIVATE_KEY` env overrides). Each `setup-batch` / `full-simulation` creates a fresh `binId` (`BIN-402-<randomTag>`) so repeated live runs never hit `BinIsQuarantined` or `DuplicateUnitIdCollision`.

**Request JSON:**
```ts
{
  step:
    | "setup-batch"
    | "intake-genuine"
    | "intake-rogue"
    | "buyer1-genuine"
    | "buyer2-clone-attack"
    | "full-simulation";
  state?: DemoState; // required for incremental steps after setup-batch; omitted for setup-batch / full-simulation
}
```

**`DemoState` & `StepTxResult` Shapes:**
```ts
interface DemoState {
  runLabel: string;
  batchId: `0x${string}`;
  warehouseId: `0x${string}`;
  binId: `0x${string}`;
  genuineUnitId: `0x${string}`;
  rogueUnitId: `0x${string}`;
  genuineOrderId: `0x${string}`;
  rogueOrderId: `0x${string}`;
  sharedSecretHash: `0x${string}`;
  merkleRoot: `0x${string}`;
  proofForGenuine: `0x${string}`[];
  proofForRogue: `0x${string}`[];
  genuineSeller: `0x${string}`;
  rogueSeller: `0x${string}`;
  buyer: `0x${string}`;
  timestamp: string;
  rogueBondBeforeUsdc: string;
  rogueBondAfterUsdc: string | null;
  binStatus: "ACTIVE" | "QUARANTINED";
  genuineBrandTrustScore: string; // "100%"
}

interface StepTxResult {
  step: string;
  label: string;
  contract: "MockUSDC" | "BatchRegistry" | "CustodyAttestor" | "EscrowSlashVault";
  txHash: `0x${string}`;
  basescanUrl: string;
  gasUsed: string;
  blockNumber: string;
  events: DecodedProofBinEvent[];
}
```

**Success Response (`200 OK`):**
```json
{
  "ok": true,
  "step": "full-simulation",
  "state": { "...": "DemoState" },
  "transactions": [ { "...": "StepTxResult" } ],
  "binStatus": "QUARANTINED",
  "rogueBondBeforeUsdc": "500",
  "rogueBondAfterUsdc": "480",
  "genuineBrandTrustScore": "100%"
}
```

**Validation & Server Errors:**
- `400`: `"Request body must be valid JSON."`
- `400`: `"Invalid step. Expected one of: setup-batch, intake-genuine, intake-rogue, buyer1-genuine, buyer2-clone-attack, full-simulation"`
- `500`: Relayer key missing/invalid or sanitized on-chain error.

**Live vs. Replay Demo Modes (`/simulator` & `/attack-simulator`):**
- On mount, `AttackWorkspace` calls `GET /api/relay-demo`.
- **Live Relayer mode** (default when `configured === true`): Calls `POST /api/relay-demo` for either 1-click `"full-simulation"` or incremental 5-step execution.
- **Verified SeedDemo Replay mode** (default when `configured === false` or manually toggled): Steps through the 9 pre-seeded Base Sepolia receipts bundled from `contracts/deployments/demo-txs.json` with clickable BaseScan links—zero server key required.

---

### C. `/api/arbiter-vote` — Relayer Demo Arbiter Voting
Source: `frontend/src/app/api/arbiter-vote/route.ts`

Calls `EscrowSlashVault.voteOnDispute(orderId, favorBuyer)` using `RELAYER_PRIVATE_KEY` (`ARBITER_ROLE`).

**Request JSON:**
```ts
{
  orderId: `0x${string}`; // required, bytes32 (0x + 64 hex chars)
  favorBuyer: boolean;    // required
}
```

**Success Response (`200 OK`):**
```json
{
  "ok": true,
  "txHash": "0x...",
  "basescanUrl": "https://sepolia.basescan.org/tx/0x...",
  "gasUsed": "97526",
  "blockNumber": "79295200",
  "events": [ { "contract": "EscrowSlashVault", "eventName": "DisputeVoted", "address": "0x...", "args": {} } ]
}
```

**Validation & Server Errors:**
- `400`: `"Request body must be valid JSON."`
- `400`: `"orderId must be a 32-byte hex value."`
- `400`: `"favorBuyer must be a boolean."`
- `500`: Relayer key missing/invalid or sanitized on-chain revert (e.g., `AlreadyVoted`, `InvalidOrderStatus`).

---

## 2. Exported Helper Libraries & Environment Variables

### `frontend/src/lib/eip712.ts`
- **Constants:**
  - `CUSTODY_EIP712_DOMAIN`: `{ name: "ProofBinCustodyAttestor", version: "1", chainId: 84532, verifyingContract: "0x268DF8E8F0B2EF4036f27C7E411997b973BAC691" }`
  - `INTAKE_ATTESTATION_TYPES`: `{ IntakeAttestation: [{ name: "unitId", type: "bytes32" }, { name: "batchId", type: "bytes32" }, { name: "seller", type: "address" }, { name: "warehouseId", type: "bytes32" }, { name: "binId", type: "bytes32" }, { name: "timestamp", type: "uint256" }] }`
  - `INTAKE_TYPEHASH`: `keccak256(toBytes("IntakeAttestation(bytes32 unitId,bytes32 batchId,address seller,bytes32 warehouseId,bytes32 binId,uint256 timestamp)"))`
- **Types:** `IntakeAttestationInput`, `IntakeAttestationMessage`, `IntakeDomainOptions`
- **Functions:**
  - `normalizeIntakeAttestation(input: IntakeAttestationInput): IntakeAttestationMessage`
  - `buildIntakeTypedData(input: IntakeAttestationInput, options?: IntakeDomainOptions)`
  - `signIntakeWithWallet(walletClient: WalletClient, input: IntakeAttestationInput, options?: IntakeDomainOptions & { account?: Address }): Promise<Hex>`
  - `signIntakeWithPrivateKey(privateKey: Hex, input: IntakeAttestationInput, options?: IntakeDomainOptions): Promise<{ signature: Hex; signer: Address; message: IntakeAttestationMessage }>`
  - `recoverIntakeSigner(input: IntakeAttestationInput, signature: Hex, options?: IntakeDomainOptions): Promise<Address>`

### `frontend/src/lib/ipfs.ts`
- **Types:** `IpfsPinPayload`, `IpfsPinOptions`, `IpfsPinResult`
- **Function:**
  - `pinEvidenceToIpfs(payload: { name: string; content: string | File | Blob }, options?: { jwt?: string; fetchImpl?: typeof fetch; fallbackOnError?: boolean }): Promise<IpfsPinResult>`
    - Pins to Pinata (`https://api.pinata.cloud/pinning/pinFileToIPFS`) when `PINATA_JWT` (or `options.jwt`) is set (`mode: "pinata"`).
    - Otherwise (or on HTTP/network error when `fallbackOnError !== false`), computes a deterministic SHA-256 CIDv1 DAG-PB string (`bafy...`) via Web Crypto (`mode: "deterministic-fallback"`, `uri: "ipfs://bafy..."`).

### `frontend/src/lib/relayer.ts`
- **Exports:** `DecodedProofBinEvent`, `basescanTxUrl(txHash)`, `basescanAddressUrl(address)`, `isRelayerConfigured()`, `getRelayerPrivateKey()`, `deriveDemoSubAccounts(relayerPrivateKey)`, `getBaseSepoliaPublicClient()`, `getWalletClientForKey(privateKey)`, `deriveSecretHash({ secret?, secretHash? })`, `decodeProofBinLogs(logs)`, `sanitizeErrorMessage(error)`

### Required `frontend/.env.local` Variables (`frontend/.env.example`)

| Variable | Exposure | Required? | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL` | Client + Server | Recommended (fallback: `https://sepolia.base.org`) | Base Sepolia RPC endpoint |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Client | Required for WalletConnect wallets | RainbowKit / WalletConnect project ID |
| `RELAYER_PRIVATE_KEY` | **Server-only** (never `NEXT_PUBLIC_`) | Required for `/api/relay-claim`, `/api/relay-demo` live mode, `/api/arbiter-vote` | Holds `RELAYER_ROLE`, `BRAND_ROLE`, `WAREHOUSE_ROLE`, `ARBITER_ROLE` |
| `PINATA_JWT` | **Server-only** | Optional | Enables Pinata IPFS pinning (deterministic SHA-256 `bafy...` fallback if unset) |
| `ROGUE_PRIVATE_KEY` / `BUYER_PRIVATE_KEY` | **Server-only** | Optional | Overrides deterministic sub-accounts derived from `RELAYER_PRIVATE_KEY` in `/api/relay-demo` |

---

## 3. Wallet vs. Server Relayer vs. Read-Only Integration Matrix

| Action / Function | Contract | Execution Path | Role / Requirement |
| --- | --- | --- | --- |
| `getBatch`, `claimedNullifier`, `computeLeaf` | `BatchRegistry` | Read-only (no wallet) | Public |
| `getUnitCustody`, `getUnitBin`, `binStatus`, `binFraudCount`, `binWarehouseId`, `sellerBonds`, `pendingWithdrawals` | `CustodyAttestor` | Read-only (no wallet) | Public |
| `getOrder`, `getDispute`, `pendingWithdrawals`, `returnWindow` | `EscrowSlashVault` | Read-only (no wallet) | Public |
| `balanceOf`, `decimals`, `allowance` | `MockUSDC` | Read-only (no wallet) | Public |
| `faucet(amount)` | `MockUSDC` | User wallet | Public (max `10,000 USDC` per call) |
| `registerBatch(...)` | `BatchRegistry` | User wallet *(or `/api/relay-demo`)* | `BRAND_ROLE` |
| `depositSellerBond` / `depositWarehouseBond` / `withdrawSellerBond` / `withdrawWarehouseBond` | `CustodyAttestor` | User wallet *(or `/api/relay-demo`)* | Bond owner (`msg.sender`) |
| `recordIntake(att, warehouseSig)` | `CustodyAttestor` | Wallet signature via `signIntakeWithWallet` *(or `/api/relay-demo`)* | Valid EIP-712 sig from `WAREHOUSE_ROLE` |
| `createOrder(orderId, unitId, seller, amount)` | `EscrowSlashVault` | Buyer wallet *(or `/api/relay-demo`)* | `buyer != seller`, unit `IN_BIN` |
| `confirmDeliveryWithScan(orderId, batchId, secretHash, proof)` | `EscrowSlashVault` | **Server relayer (`POST /api/relay-claim`)** or buyer wallet | `order.buyer` or `RELAYER_ROLE` |
| `releaseReturnReserve(orderId)` | `EscrowSlashVault` | Any wallet | After `block.timestamp >= returnDeadline` |
| `openDamageDispute(orderId, ipfsEvidenceCid)` | `EscrowSlashVault` | Buyer wallet | `order.buyer`, before `returnDeadline`, 5% bond |
| `voteOnDispute(orderId, favorBuyer)` | `EscrowSlashVault` | Arbiter wallet **or `POST /api/arbiter-vote`** | `ARBITER_ROLE` (resolves at 2 votes) |
| `withdraw()` (payouts / refunds / slash comp) | `EscrowSlashVault` / `CustodyAttestor` | **Recipient user wallet (pull-over-push)** | `pendingWithdrawals[msg.sender] > 0` |

> **Important — Pull-Based `pendingWithdrawals` (`withdraw()`):** ProofBin **never pushes** USDC during `confirmDeliveryWithScan`, `releaseReturnReserve`, `freezeBinAndSlash`, or `voteOnDispute`. Recipients must pull owed balances separately:
> - **Escrow payouts, instant 80%/90% splits, return reserves, 100% fraud refunds, & dispute reserve settlements:** Read `EscrowSlashVault.pendingWithdrawals(address)` → call **`EscrowSlashVault.withdraw()`**.
> - **Slashed rogue-seller / warehouse bond compensation owed to buyers:** Read `CustodyAttestor.pendingWithdrawals(address)` → call **`CustodyAttestor.withdraw()`**.
