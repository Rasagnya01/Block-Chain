# ProofBin frontend

ProofBin is a Base Sepolia hackathon prototype for inventory authenticity,
warehouse custody, clone detection, and illustrative 80/20 seller escrow.
This frontend is intentionally demo-only: the repository does not yet contain
Solidity contracts, deployed addresses, or ABIs.

## Run locally

Install dependencies from the existing lockfile, then start Next.js:

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Workspaces

- `/` — overview and sample activity
- `/brand` — local batch IDs, secrets, Merkle root, and printable seal preview
- `/warehouse` — local outer-ID lookup, intake, and quarantine controls
- `/buyer` — opt-in camera/manual seal scan and sample duplicate detection
- `/simulator` — stepwise commingling and clone-response simulation
- `/arbiter` — illustrative dispute evidence and local vote selection

All generated data and outcomes are local demo state. No wallet transaction,
contract call, gasless relay, evidence upload, bond slash, escrow settlement,
or refund is performed. Base Sepolia is the intended target network
(chain ID `84532`); wallet connection and contracts are not configured.

## Verification

```bash
npm run lint
npx tsc --noEmit
npm run build
node --experimental-strip-types --test tests/merkle.test.mjs
```
