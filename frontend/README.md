# ProofBin frontend

ProofBin is a Base Sepolia hackathon prototype for inventory authenticity,
warehouse custody, clone detection, and illustrative 80/20 seller escrow.
Local batch generation, warehouse actions, buyer scan outcomes, simulator
events, and arbiter votes remain clearly labeled demonstrations. The dashboard
also has read-only Base Sepolia connectivity for deployed contract data.

## Run locally

Install dependencies from the existing lockfile, then start Next.js:

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Workspaces

- `/` — overview and sample activity
- `/brand` — local bytes32 batch/unit IDs and secrets, Merkle root, and printable seal preview
- `/warehouse` — local outer-ID lookup, intake, and quarantine controls
- `/buyer` — opt-in camera/manual seal scan and sample duplicate detection
- `/simulator` — stepwise commingling and clone-response simulation
- `/arbiter` — illustrative dispute evidence and local vote selection

The Brand preview uses random 32-byte hex values directly for `batchId`,
`unitId`, and `secret`; the human-readable batch name is display-only.
`secretHash` is Ethereum Keccak-256 of the 32 secret bytes. Leaves use
`keccak256(abi.encodePacked(batchId, unitId, secretHash))`; each tree level
hashes lexicographically sorted pairs with Keccak-256. An unpaired final node
is paired with itself, and every unit receives its own bottom-up proof.

All generated data and outcomes are local demo state. No wallet transaction,
contract write, token approval, gasless relay, evidence upload, bond slash,
escrow settlement, or refund is performed. Public contract reads work without
a wallet connection. The wallet control uses RainbowKit with the browser's
injected wallet provider and supports disconnect and Base Sepolia switching;
WalletConnect is not configured.

Contract addresses and ABIs are loaded from `contracts/deployments/base-sepolia.json`
and `contracts/abi/`. The expected network is Base Sepolia (chain ID `84532`).
Public reads use `https://sepolia.base.org` by default; set
`NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL` to override the public RPC endpoint. Do not
put private keys or signer credentials in frontend environment variables.
Metrics and activity totals remain demo data because the contracts do not
provide enumerable batch/order collections; accurate totals require an indexer.

Brand, warehouse, buyer, and arbiter pages accept real bytes32 identifiers for
read-only batch, custody, order, dispute, balance, and withdrawal lookups.
Generated Brand previews and the simulator remain local and are not presented
as deployed records.

## Verification

```bash
npm run lint
npx tsc --noEmit
npm run build
node --experimental-strip-types --test tests/merkle.test.mjs
node --experimental-strip-types --test tests/contract-reads.test.mjs
```

Separate read-only Base Sepolia integration tests use
`NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL` when set, otherwise
`https://sepolia.base.org`:

```bash
node --experimental-strip-types --test tests/merkle-live-parity.test.mjs
node --experimental-strip-types --test tests/contract-reads-live.test.mjs
```

Live tests perform only `eth_call` and read historical transaction receipts to
recover identifiers created by the repository's `SeedDemo.s.sol`; they do not
submit transactions or require a wallet.
