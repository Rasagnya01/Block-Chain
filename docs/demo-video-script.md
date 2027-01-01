# ProofBin — Round 1 Demo Video Script & Shot List (4:45 Target)

**Event:** IIT Hyderabad Elan & nVision 2027 Blockchain Hackathon — Track 2: Inventory Commingling  
**Target Network:** Base Sepolia (`chainId: 84532`) · **Baseline Commit:** `main` (`c6deef4`)  
**Total Runtime:** `4:45` (`285` seconds, leaving `15s` buffer under the 5-minute limit)

---

## Verified On-Chain References (Keep Open in Browser Tabs Before Recording)

| Tab | Resource | Exact Address / Tx Hash |
| --- | --- | --- |
| Tab 1 | ProofBin Web App (`feat/frontend` / Vercel) | Brand, Warehouse, Buyer Scan, Attack Simulator views |
| Tab 2 | `BatchRegistry.sol` (Verified) | [`0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae`](https://sepolia.basescan.org/address/0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae#code) |
| Tab 3 | `CustodyAttestor.sol` (Verified) | [`0x268DF8E8F0B2EF4036f27C7E411997b973BAC691`](https://sepolia.basescan.org/address/0x268DF8E8F0B2EF4036f27C7E411997b973BAC691#code) |
| Tab 4 | `EscrowSlashVault.sol` (Verified) | [`0x5540C6881d44cD19136074EB5071777f4D8D8Bc1`](https://sepolia.basescan.org/address/0x5540C6881d44cD19136074EB5071777f4D8D8Bc1#code) |
| Tab 5 | `MockUSDC.sol` (Verified) | [`0xF70c121d6309F57Aa37d96FaB7b4fCEACd244c51`](https://sepolia.basescan.org/address/0xF70c121d6309F57Aa37d96FaB7b4fCEACd244c51#code) |
| Tab 6 | Live Tx: `registerBatch` (`10,000` units) | [`0x57b409...29fe5`](https://sepolia.basescan.org/tx/0x57b4098e24fcf5871ca1c214442b0b5a83caa733c48dfe6800a3bbb125529fe5) (`209,983` gas) |
| Tab 7 | Live Tx: `confirmDeliveryWithScan` (80/20 Genuine) | [`0xca6bfc...b8123`](https://sepolia.basescan.org/tx/0xca6bfcfac440ed0b1979eef5384cdeabca6d5b156168a3f2017cac99dcab8123) (`217,416` gas) |
| Tab 8 | Live Tx: `confirmDeliveryWithScan` (`CloneDetected` + `BinQuarantined`) | [`0xec576a...581d1`](https://sepolia.basescan.org/tx/0xec576ab0f51ec61c23ad417ae3b48f10131e77f528757d403f6504d59d3581d1) (`229,626` gas) |
| Tab 9 | `docs/architecture.mmd` + Terminal (`forge test`) | Pre-rendered diagram & `15/15` passing test output |

---

## Segment-by-Segment Script & Shot List

### Segment 1 — 0:00–0:45 (45s) | Hook, Problem & Web3 Necessity (Rubric: 20 pts)

| Time | Visual / Shot List | Spoken Voiceover (~110 words) |
| --- | --- | --- |
| `0:00–0:15` | **Slide / Title Card:** Split visual of a shared fulfillment bin (`Bin #402`) holding identical boxes from multiple sellers, one marked counterfeit. | "Imagine buying an authentic skincare serum or phone charger from a major marketplace. In modern fulfillment centers like Amazon FBA, identical SKUs from different sellers are dumped into the same shared bin—a practice called inventory commingling. If one rogue seller slips a fake into `Bin #402`, an honest seller's reputation burns, and the buyer gets scammed." |
| `0:15–0:30` | **4-Party Table Overlay (`README.md`):** Brand, Marketplace Seller, Warehouse 3PL, Buyer with broken trust arrows. | "Why can't a Web2 database fix this? Because four mutually distrusting parties control different checkpoints: the Brand, the Third-Party Seller, the Warehouse operator, and the Buyer. Any centralized ledger is editable by whoever owns the database, and sweeping bin recalls punish innocent sellers." |
| `0:30–0:45` | **Transition to ProofBin Dashboard:** Show Base Sepolia (`84532`) badge and 4 verified contract pills. | "Meet **ProofBin** on Base Sepolia—a decentralized anti-commingling protocol combining blind split-secret custody, blast-radius bin quarantine, and 80/20 return-window escrow." |

---

### Segment 2 — 0:45–1:40 (55s) | Architecture, Gas at Scale & Privacy X-Ray (Rubric: 20 pts)

| Time | Visual / Shot List | Spoken Voiceover (~135 words) |
| --- | --- | --- |
| `0:45–1:05` | **Tab 9 (`docs/architecture.mmd`):** Pan smoothly from Brand Merkle Batching → Warehouse Blind EIP-712 Intake → Gasless Relayer Scan → Escrow & Quarantine. | "Here is the architecture. First, the Brand commits an entire 10,000-unit production batch in **one** Merkle root on `BatchRegistry.sol`, sealing an inner split-secret QR inside each box while leaving only an outer `unitId` barcode visible to the warehouse." |
| `1:05–1:25` | **Tabs 2–6 (BaseScan `#code` + Live Tx `0x57b409...29fe5`):** Briefly flash the verified green checkmarks on all 4 contracts (`MockUSDC`, `BatchRegistry`, `CustodyAttestor`, `EscrowSlashVault`), then highlight `209,983` gas on `registerBatch`. | "All four contracts are deployed and verified on Base Sepolia. Minting 10,000 individual ERC-721 NFTs would burn over one billion gas. On BaseScan, our live `registerBatch` transaction commits 10,000 units in just **209,983 gas**—over 99.98% cheaper." |
| `1:25–1:40` | **Privacy X-Ray Split (`docs/threat-model.md`):** Left: On-chain hashes (`merkleRoot`, `unitId`, `secretHash`). Right: Off-chain encrypted IPFS manifest & PII. | "And look at our Privacy X-Ray: zero customer PII, zero serial numbers, and zero plaintext secrets ever touch Base Sepolia. Only 32-byte hashes and an encrypted IPFS manifest CID live on-chain." |

---

### Segment 3 — 1:40–2:55 (75s) | Live Happy Path Demo (Rubric: 25 pts Implementation + 10 pts UX)

| Time | Visual / Shot List | Spoken Voiceover (~185 words) |
| --- | --- | --- |
| `1:40–2:00` | **Tab 1 — Brand Portal:** Select batch (`10,000` units), click `Register Batch`, show Merkle root committed & dual-label preview (Outer `unitId` + Inner Secret QR). | "Let's run the live end-to-end flow on Base Sepolia. As the Brand, we register a 10,000-unit batch in `BatchRegistry`. Each unit gets two labels: an outer `unitId` barcode and a tamper-evident inner QR holding a secret whose hash is committed in the Merkle tree." |
| `2:00–2:20` | **Tab 1 — Warehouse Portal (`Bin #402`):** Sign EIP-712 `IntakeAttestation` (`ProofBinCustodyAttestor` v1) and submit `recordIntake` (`0x25feba...542d4`, `285,666` gas). | "Next, at warehouse intake, the 3PL scans only the outer barcode and signs an EIP-712 `IntakeAttestation` placing the item into `Bin #402`. Notice the warehouse is **blind** to the inner secret—they cannot clone what they cannot see—and `CustodyAttestor` automatically rejects any duplicate outer `unitId` collision." |
| `2:20–2:55` | **Tab 1 — Buyer Mobile Scan + Tab 7 (BaseScan Tx `0xca6bfc...b8123`):** Buyer locks `100 USDC` in `EscrowSlashVault`, scans inner QR with **no MetaMask popup** (gasless `RELAYER_ROLE`), UI flips to **Green Verified**, showing `80 USDC` instant payout, `20 USDC` 60-second return reserve countdown, and BaseScan `DeliveryVerified` event (`217,416` gas). | "Now a non-technical buyer opens the box and scans the inner QR. No wallet popup, no gas tokens needed—our `RELAYER_ROLE` submits `confirmDeliveryWithScan` on Base Sepolia. `BatchRegistry` verifies the Merkle proof, burns the one-time `secretHash` nullifier, and `EscrowSlashVault` releases 80% immediately to the seller while locking 20% for the 60-second return window. Verified live on BaseScan in 217,416 gas." |

---

### Segment 4 — 2:55–4:05 (70s) | Live Attack & Blast-Radius Slashing Wow Moment (Rubric: 10 pts Physical Link + 15 pts Practicality)

| Time | Visual / Shot List | Spoken Voiceover (~175 words) |
| --- | --- | --- |
| `2:55–3:20` | **Tab 1 — Attack Simulator:** Rogue Seller (`0x75Cb...1683`) stakes `MockUSDC` bond, intakes a cloned unit into the same `Bin #402` (`0xd12da7...f731b`), and Buyer #2 locks `100 USDC`. | "Now for the real test—what happens when a rogue seller tries to beat the system? Using our Attack Simulator, a rogue seller stakes collateral, slips a cloned QR unit into the exact same `Bin #402`, and Buyer #2 purchases it." |
| `3:20–3:45` | **Tab 1 — Clone Scan + Tab 8 (BaseScan Tx `0xec576a...581d1`):** Buyer #2 scans the cloned QR → Red Alert banner → open BaseScan Logs tab showing `CloneDetected`, `FraudSlashTriggered`, `BinQuarantined`, and `SellerSlashed` (`229,626` gas). | "When Buyer #2 scans that cloned QR, `BatchRegistry` sees `claimedNullifier[secretHash]` is already `true` and immediately emits **`CloneDetected`**. Watch the atomic cascade on BaseScan: `EscrowSlashVault` triggers `freezeBinAndSlash`—Buyer #2 receives a **100% escrow refund plus slashed seller bond compensation** via pull-withdrawal." |
| `3:45–4:05` | **Tab 1 — Bin #402 Status Panel:** Highlight `BinStatus: QUARANTINED`, Rogue Seller's other units quarantined & tier dropped to `FLAGGED`, while Genuine Seller's unit stays `IN_BIN` / untouched (`100%` trust). | "Crucially, look at **Blast-Radius Bin Quarantine**: `Bin #402` flips to `QUARANTINED`, isolating every active box belonging to the rogue seller, while the innocent neighboring seller's inventory remains completely unharmed." |

---

### Segment 5 — 4:05–4:45 (40s) | Honest Trade-Offs, Security Proof & Closing (Rubric: 10 pts Innovation)

| Time | Visual / Shot List | Spoken Voiceover (~95 words) |
| --- | --- | --- |
| `4:05–4:25` | **Tab 1 — Dispute & Tier Cards:** Show 2-of-3 `ARBITER_ROLE` damage dispute (`5%` anti-griefing bond) + `STANDARD` (80/20, `20%` bond) → `TRUSTED` (90/10, `10%` bond at 3 clean units). | "We also built honest real-world trade-offs: a 20% return reserve plus 5%-bonded 2-of-3 arbitration handles physical transit damage, while clean sellers earn lower `10%` collateral and `90/10` instant payouts." |
| `4:25–4:45` | **Tab 9 — Terminal (`forge test`):** Show `15 passed; 0 failed; 0 skipped` (`11` unit + `4` fuzz suites × `256` runs = `1,024` fuzz runs), closing on ProofBin logo + BaseScan links. | "Every invariant—reentrancy protection, access control, escrow conservation, and double-claim detection—is verified by 15 Foundry unit and fuzz suites across 1,024 fuzz runs with zero warnings. That's ProofBin: verifiable physical custody without sacrificing warehouse speed or buyer UX." |
