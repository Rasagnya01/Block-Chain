import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  formatEther,
  formatUnits,
  http,
  keccak256,
  parseEther,
  toBytes,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { CONTRACTS } from "../src/lib/contracts.ts";
import { signIntakeWithPrivateKey } from "../src/lib/eip712.ts";
import { pinEvidenceToIpfs } from "../src/lib/ipfs.ts";
import { buildMerkleTree, computeLeaf, computeSecretHash } from "../src/lib/merkle.ts";
import { basescanTxUrl, decodeProofBinLogs } from "../src/lib/relayer.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const API_BASE = process.env.E2E_API_BASE?.trim() || "http://127.0.0.1:3000";
const RPC_URL = process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL?.trim() || "https://sepolia.base.org";

function loadEnvFile(filePath) {
  const result = {};
  if (!existsSync(filePath)) return result;
  for (const line of readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    result[key] = val;
  }
  return result;
}

function getRelayerKey() {
  if (process.env.RELAYER_PRIVATE_KEY) return process.env.RELAYER_PRIVATE_KEY.trim();
  const feEnv = loadEnvFile(path.join(REPO_ROOT, "frontend/.env.local"));
  if (feEnv.RELAYER_PRIVATE_KEY) return feEnv.RELAYER_PRIVATE_KEY;
  const ctEnv = loadEnvFile(path.join(REPO_ROOT, "contracts/.env"));
  if (ctEnv.PRIVATE_KEY) return ctEnv.PRIVATE_KEY;
  throw new Error("Missing RELAYER_PRIVATE_KEY (env, frontend/.env.local, or contracts/.env).");
}

function freshBytes32(label) {
  const rand = randomBytes(8).toString("hex");
  return keccak256(toBytes(`${label}-${Date.now()}-${rand}`));
}

const ORDER_AMOUNT = 100n * 10n ** 6n; // 100 USDC
const ROGUE_BOND = 50n * 10n ** 6n; // 50 USDC (>= 20% STANDARD bond for 100 USDC)
const BUYER_FAUCET = 600n * 10n ** 6n; // 600 USDC (4 orders + 5% dispute bond)
const BUYER_ALLOWANCE = 600n * 10n ** 6n;

const results = [];

function recordStep(step, status, details) {
  const entry = { step, status, ...details };
  results.push(entry);
  const hashPart = details.txHash ? ` tx=${details.txHash} (blk ${details.blockNumber}, gas ${details.gasUsed})` : "";
  console.log(`[${status}] ${step}${hashPart}${details.note ? ` — ${details.note}` : ""}`);
}

async function waitTx(publicClient, hash) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success", `Transaction reverted: ${hash}`);
  return receipt;
}

async function postJson(endpoint, payload) {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  return { httpStatus: res.status, data };
}

function extractRevertName(err, abi) {
  const candidates = [];
  const seenHex = new Set();
  const visited = new Set();
  const queue = [err];

  const pushHex = (value) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!/^0x[0-9a-fA-F]{8,}$/.test(trimmed)) return;
    const lower = trimmed.toLowerCase();
    if (seenHex.has(lower)) return;
    seenHex.add(lower);
    candidates.push(trimmed);
  };

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || visited.has(current)) continue;
    visited.add(current);
    pushHex(current.data);
    pushHex(current.raw);
    if (current.data && typeof current.data === "object") queue.push(current.data);
    if (current.cause) queue.push(current.cause);
    if (current.error) queue.push(current.error);
  }

  for (const raw of candidates) {
    try {
      const decoded = decodeErrorResult({ abi, data: raw });
      if (decoded.errorName) {
        return { errorName: decoded.errorName, rawData: raw };
      }
    } catch {
      // Keep trying remaining candidate hex strings until one decodes cleanly.
    }
  }
  const msg = err?.shortMessage || err?.message || String(err);
  return { errorName: msg, rawData: candidates[0] ?? null };
}

async function run() {
  const relayerPk = getRelayerKey();
  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http(RPC_URL, { timeout: 30_000, retryCount: 2 }),
  });

  const relayerAcct = privateKeyToAccount(relayerPk);
  const relayerWc = createWalletClient({
    account: relayerAcct,
    chain: baseSepolia,
    transport: http(RPC_URL, { timeout: 30_000, retryCount: 2 }),
  });

  // Ephemeral distinct wallets (never printed or persisted)
  const roguePk = generatePrivateKey();
  const rogueCfPk = generatePrivateKey();
  const buyerPk = generatePrivateKey();
  const arbiter2Pk = generatePrivateKey();
  const rogueAcct = privateKeyToAccount(roguePk);
  const rogueCfAcct = privateKeyToAccount(rogueCfPk);
  const buyerAcct = privateKeyToAccount(buyerPk);
  const arbiter2Acct = privateKeyToAccount(arbiter2Pk);

  const rogueWc = createWalletClient({ account: rogueAcct, chain: baseSepolia, transport: http(RPC_URL) });
  const rogueCfWc = createWalletClient({ account: rogueCfAcct, chain: baseSepolia, transport: http(RPC_URL) });
  const buyerWc = createWalletClient({ account: buyerAcct, chain: baseSepolia, transport: http(RPC_URL) });
  const arbiter2Wc = createWalletClient({ account: arbiter2Acct, chain: baseSepolia, transport: http(RPC_URL) });

  const relayerEthStart = await publicClient.getBalance({ address: relayerAcct.address });
  const gasPrice = await publicClient.getGasPrice();
  const returnWindow = await publicClient.readContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "returnWindow",
  });

  console.log("=== ProofBin Live Base Sepolia E2E Verification ===");
  console.log(`Chain ID: ${(await publicClient.getChainId())} | Gas price: ${gasPrice} wei | returnWindow: ${returnWindow}s`);
  console.log(`Relayer/Brand/Warehouse/GenuineSeller/Arbiter1: ${relayerAcct.address} (${formatEther(relayerEthStart)} ETH)`);
  console.log(`Ephemeral RogueSeller: ${rogueAcct.address}`);
  console.log(`Ephemeral Buyer:       ${buyerAcct.address}`);
  console.log(`Ephemeral Arbiter2:    ${arbiter2Acct.address}`);
  console.log(`API Base: ${API_BASE}`);

  // Confirm API routes are reachable
  const claimHealth = await fetch(`${API_BASE}/api/relay-claim`).then((r) => r.json());
  assert.equal(claimHealth.configured, true, "Local Next.js server must have RELAYER_PRIVATE_KEY configured.");

  // Fund ephemeral wallets minimally based on live Base Sepolia gas price
  const buyerStipend = parseEther("0.000010");
  const rogueStipend = parseEther("0.0000022");
  const rogueCfStipend = parseEther("0.0000022");
  const arbiter2Stipend = parseEther("0.0000018");

  for (const [label, to, value] of [
    ["buyer", buyerAcct.address, buyerStipend],
    ["rogue", rogueAcct.address, rogueStipend],
    ["rogueCf", rogueCfAcct.address, rogueCfStipend],
    ["arbiter2", arbiter2Acct.address, arbiter2Stipend],
  ]) {
    const h = await relayerWc.sendTransaction({ to, value, account: relayerAcct });
    await waitTx(publicClient, h);
    console.log(`  funded ${label} with ${formatEther(value)} ETH (tx ${h})`);
  }

  // Grant ARBITER_ROLE to ephemeral arbiter2 for 2-of-3 quorum (always revoked in finally)
  const arbiterRole = keccak256(toBytes("ARBITER_ROLE"));
  let arbiter2Granted = false;
  let arbiter2RevokeTx = null;

  try {
    const grantArbHash = await relayerWc.writeContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "grantRole",
      args: [arbiterRole, arbiter2Acct.address],
    });
    await waitTx(publicClient, grantArbHash);
    arbiter2Granted = true;
    console.log(`  granted ARBITER_ROLE to arbiter2 (tx ${grantArbHash})`);

  // Fresh unique IDs per run
  const batchId = freshBytes32("E2E-BATCH");
  const warehouseId = freshBytes32("E2E-WH");
  const binIdFresh = freshBytes32("E2E-BIN-FRESH");
  const binIdDispute = freshBytes32("E2E-BIN-DISPUTE");
  const unitGenuine = freshBytes32("E2E-UNIT-GENUINE");
  const unitClone = freshBytes32("E2E-UNIT-CLONE");
  const unitDispute = freshBytes32("E2E-UNIT-DISPUTE");
  const unitExtra = freshBytes32("E2E-UNIT-EXTRA");
  const orderGenuine = freshBytes32("E2E-ORDER-GENUINE");
  const orderClone = freshBytes32("E2E-ORDER-CLONE");
  const orderDispute = freshBytes32("E2E-ORDER-DISPUTE");

  const secretGenuine = freshBytes32("E2E-SECRET-GENUINE");
  const secretHashGenuine = computeSecretHash(secretGenuine);
  const secretDispute = freshBytes32("E2E-SECRET-DISPUTE");
  const secretHashDispute = computeSecretHash(secretDispute);
  const secretExtra = freshBytes32("E2E-SECRET-EXTRA");
  const secretHashExtra = computeSecretHash(secretExtra);

  const nowTs = BigInt(Math.floor(Date.now() / 1000));

  // Build 4-leaf Merkle tree matching BatchRegistry.computeLeaf
  const leaves = [
    computeLeaf(batchId, unitGenuine, secretHashGenuine),
    computeLeaf(batchId, unitClone, secretHashGenuine), // Cloned inner secretHash on distinct outer unitId
    computeLeaf(batchId, unitDispute, secretHashDispute),
    computeLeaf(batchId, unitExtra, secretHashExtra),
  ];
  const tree = buildMerkleTree(leaves);

  const evidence = await pinEvidenceToIpfs({
    name: `e2e-dispute-${Date.now()}.txt`,
    content: `ProofBin E2E unboxing damage report for order ${orderDispute}`,
  });

  // ---------------------------------------------------------------------------
  // STEP 1 — Brand Registration (BatchRegistry.registerBatch)
  // ---------------------------------------------------------------------------
  const regHash = await relayerWc.writeContract({
    address: CONTRACTS.BatchRegistry.address,
    abi: CONTRACTS.BatchRegistry.abi,
    functionName: "registerBatch",
    args: [batchId, tree.root, evidence.uri, 4n],
  });
  const regRc = await waitTx(publicClient, regHash);
  const regEvents = decodeProofBinLogs(regRc.logs);
  assert.ok(regEvents.some((e) => e.eventName === "BatchRegistered"));
  recordStep("1. BatchRegistry.registerBatch", "PASS", {
    txHash: regHash,
    url: basescanTxUrl(regHash),
    blockNumber: regRc.blockNumber.toString(),
    gasUsed: regRc.gasUsed.toString(),
    note: `batchId=${batchId}, unitCount=4, event=BatchRegistered`,
  });

  // ---------------------------------------------------------------------------
  // STEP 2 — Genuine Warehouse Intake (CustodyAttestor.recordIntake)
  // ---------------------------------------------------------------------------
  const attGenuine = {
    unitId: unitGenuine,
    batchId,
    seller: relayerAcct.address,
    warehouseId,
    binId: binIdFresh,
    timestamp: nowTs,
  };
  const sigGenuine = (await signIntakeWithPrivateKey(relayerPk, attGenuine)).signature;
  const intakeGenHash = await relayerWc.writeContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "recordIntake",
    args: [attGenuine, sigGenuine],
  });
  const intakeGenRc = await waitTx(publicClient, intakeGenHash);
  const genCustody = await publicClient.readContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "getUnitCustody",
    args: [unitGenuine],
  });
  assert.equal(Number(genCustody.status), 1, "unitGenuine should be IN_BIN (1)");
  recordStep("2. CustodyAttestor.recordIntake (Genuine)", "PASS", {
    txHash: intakeGenHash,
    url: basescanTxUrl(intakeGenHash),
    blockNumber: intakeGenRc.blockNumber.toString(),
    gasUsed: intakeGenRc.gasUsed.toString(),
    note: `binIdFresh=${binIdFresh}, unitCustody.status=1 (IN_BIN)`,
  });

  // ---------------------------------------------------------------------------
  // STEP 3 — Duplicate-Unit Rejection (Negative Test)
  // ---------------------------------------------------------------------------
  let dupProof = null;
  try {
    await publicClient.simulateContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "recordIntake",
      args: [attGenuine, sigGenuine],
      account: relayerAcct.address,
    });
    assert.fail("Expected DuplicateUnitIdCollision revert");
  } catch (err) {
    dupProof = extractRevertName(err, CONTRACTS.CustodyAttestor.abi);
    assert.match(String(dupProof.errorName), /DuplicateUnitIdCollision/, `Unexpected revert: ${JSON.stringify(dupProof)}`);
  }
  recordStep("3. Duplicate-Unit Rejection (Negative)", "PASS", {
    note: `Reverted: ${dupProof.errorName}${dupProof.rawData ? ` (${dupProof.rawData.slice(0, 18)}…)` : ""}`,
  });

  // ---------------------------------------------------------------------------
  // STEP 4 — Seller Bond + Buyer Order (depositSellerBond + createOrder)
  // ---------------------------------------------------------------------------
  const rogueFaucet = await rogueWc.writeContract({
    address: CONTRACTS.MockUSDC.address,
    abi: CONTRACTS.MockUSDC.abi,
    functionName: "faucet",
    args: [100n * 10n ** 6n],
  });
  await waitTx(publicClient, rogueFaucet);

  const rogueApprove = await rogueWc.writeContract({
    address: CONTRACTS.MockUSDC.address,
    abi: CONTRACTS.MockUSDC.abi,
    functionName: "approve",
    args: [CONTRACTS.CustodyAttestor.address, ROGUE_BOND],
  });
  await waitTx(publicClient, rogueApprove);

  const rogueBondHash = await rogueWc.writeContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "depositSellerBond",
    args: [ROGUE_BOND],
  });
  const rogueBondRc = await waitTx(publicClient, rogueBondHash);
  recordStep("4a. Rogue depositSellerBond (50 USDC, STANDARD 20% req)", "PASS", {
    txHash: rogueBondHash,
    url: basescanTxUrl(rogueBondHash),
    blockNumber: rogueBondRc.blockNumber.toString(),
    gasUsed: rogueBondRc.gasUsed.toString(),
    note: "Event: SellerBondDeposited",
  });

  const buyerFaucet = await buyerWc.writeContract({
    address: CONTRACTS.MockUSDC.address,
    abi: CONTRACTS.MockUSDC.abi,
    functionName: "faucet",
    args: [BUYER_FAUCET],
  });
  await waitTx(publicClient, buyerFaucet);

  const buyerApprove = await buyerWc.writeContract({
    address: CONTRACTS.MockUSDC.address,
    abi: CONTRACTS.MockUSDC.abi,
    functionName: "approve",
    args: [CONTRACTS.EscrowSlashVault.address, BUYER_ALLOWANCE],
  });
  await waitTx(publicClient, buyerApprove);

  const orderGenHash = await buyerWc.writeContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "createOrder",
    args: [orderGenuine, unitGenuine, relayerAcct.address, ORDER_AMOUNT],
  });
  const orderGenRc = await waitTx(publicClient, orderGenHash);
  recordStep("4b. EscrowSlashVault.createOrder (Genuine, 100 USDC)", "PASS", {
    txHash: orderGenHash,
    url: basescanTxUrl(orderGenHash),
    blockNumber: orderGenRc.blockNumber.toString(),
    gasUsed: orderGenRc.gasUsed.toString(),
    note: `orderId=${orderGenuine}, event=OrderCreated`,
  });

  // ---------------------------------------------------------------------------
  // STEP 5a — Genuine Buyer Verification (POST /api/relay-claim)
  // ---------------------------------------------------------------------------
  const claimGenRes = await postJson("/api/relay-claim", {
    orderId: orderGenuine,
    batchId,
    unitId: unitGenuine,
    secret: secretGenuine,
    proof: tree.proofs[0],
  });
  assert.equal(claimGenRes.httpStatus, 200, JSON.stringify(claimGenRes.data));
  assert.equal(claimGenRes.data.ok, true);
  assert.equal(claimGenRes.data.status, "VERIFIED_GENUINE");
  const genDeadlineOrder = await publicClient.readContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "getOrder",
    args: [orderGenuine],
  });
  recordStep("5a. POST /api/relay-claim (Genuine 80/20)", "PASS", {
    txHash: claimGenRes.data.txHash,
    url: claimGenRes.data.basescanUrl,
    blockNumber: claimGenRes.data.blockNumber,
    gasUsed: claimGenRes.data.gasUsed,
    note: `status=${claimGenRes.data.status}, events=${claimGenRes.data.events.map((e) => e.eventName).join(",")}`,
  });

  // ---------------------------------------------------------------------------
  // STEP 6 — Rogue Clone Intake & Clone Attack (POST /api/relay-claim with secretHash)
  // ---------------------------------------------------------------------------
  const attClone = {
    unitId: unitClone,
    batchId,
    seller: rogueAcct.address,
    warehouseId,
    binId: binIdFresh,
    timestamp: nowTs,
  };
  const sigClone = (await signIntakeWithPrivateKey(relayerPk, attClone)).signature;
  const intakeCloneHash = await relayerWc.writeContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "recordIntake",
    args: [attClone, sigClone],
  });
  await waitTx(publicClient, intakeCloneHash);

  const orderCloneHash = await buyerWc.writeContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "createOrder",
    args: [orderClone, unitClone, rogueAcct.address, ORDER_AMOUNT],
  });
  await waitTx(publicClient, orderCloneHash);

  const claimCloneRes = await postJson("/api/relay-claim", {
    orderId: orderClone,
    batchId,
    unitId: unitClone,
    secretHash: secretHashGenuine, // pre-hashed value confirms zero double-hashing
    proof: tree.proofs[1],
  });
  assert.equal(claimCloneRes.httpStatus, 200, JSON.stringify(claimCloneRes.data));
  assert.equal(claimCloneRes.data.status, "CLONE_DETECTED");
  const cloneEventNames = claimCloneRes.data.events.map((e) => e.eventName);
  assert.ok(cloneEventNames.includes("CloneDetected"));
  assert.ok(cloneEventNames.includes("SellerSlashed"));
  assert.ok(cloneEventNames.includes("BinQuarantined"));
  recordStep("6. Clone Attack via POST /api/relay-claim", "PASS", {
    txHash: claimCloneRes.data.txHash,
    url: claimCloneRes.data.basescanUrl,
    blockNumber: claimCloneRes.data.blockNumber,
    gasUsed: claimCloneRes.data.gasUsed,
    note: `status=${claimCloneRes.data.status}, events=${cloneEventNames.join(",")}`,
  });

  // ---------------------------------------------------------------------------
  // STEP 6b — Counterfeit Claim Path on POST /api/relay-claim
  // (a) Malformed proof/secret -> HTTP 400 INVALID_ARGUMENT (no state change)
  // (b) Invalid Merkle proof on settled orderGenuine -> HTTP 409 InvalidOrderStatus (no state change)
  // (c) Wrong secret on non-existent order -> HTTP 400 InvalidOrderStatus (no state change)
  // (d) Wrong secret simulated on fresh LOCKED orderCounterfeit -> confirms non-revert return path
  // (e) Live COUNTERFEIT_DETECTED via invalid Merkle proof on fresh LOCKED orderCounterfeit
  // ---------------------------------------------------------------------------
  const orderGenBeforeBad = await publicClient.readContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "getOrder",
    args: [orderGenuine],
  });
  const badMalformedRes = await postJson("/api/relay-claim", {
    orderId: orderGenuine,
    batchId,
    unitId: unitGenuine,
    secret: "not-a-bytes32-secret",
    proof: ["0xbad"],
  });
  assert.equal(badMalformedRes.httpStatus, 400, JSON.stringify(badMalformedRes.data));
  assert.equal(badMalformedRes.data.errorName, "INVALID_ARGUMENT", JSON.stringify(badMalformedRes.data));

  const badInvalidProofSettledRes = await postJson("/api/relay-claim", {
    orderId: orderGenuine,
    batchId,
    unitId: unitGenuine,
    secret: secretGenuine,
    proof: [freshBytes32("E2E-FAKE-PROOF")],
  });
  assert.equal(badInvalidProofSettledRes.httpStatus, 409, JSON.stringify(badInvalidProofSettledRes.data));
  assert.equal(badInvalidProofSettledRes.data.errorName, "InvalidOrderStatus", JSON.stringify(badInvalidProofSettledRes.data));

  const fakeOrderId = freshBytes32("E2E-MISSING-ORDER");
  const badWrongSecretMissingRes = await postJson("/api/relay-claim", {
    orderId: fakeOrderId,
    batchId,
    unitId: unitGenuine,
    secret: freshBytes32("E2E-WRONG-SECRET"),
    proof: tree.proofs[0],
  });
  assert.equal(badWrongSecretMissingRes.httpStatus, 400, JSON.stringify(badWrongSecretMissingRes.data));
  assert.equal(badWrongSecretMissingRes.data.errorName, "InvalidOrderStatus", JSON.stringify(badWrongSecretMissingRes.data));

  const orderGenAfterBad = await publicClient.readContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "getOrder",
    args: [orderGenuine],
  });
  assert.equal(Number(orderGenBeforeBad.status), Number(orderGenAfterBad.status));

  // Fresh LOCKED counterfeit order using separate ephemeral rogueCfAcct (keeps relayer TRUSTED)
  const unitCounterfeit = freshBytes32("E2E-UNIT-COUNTERFEIT");
  const binIdCounterfeit = freshBytes32("E2E-BIN-COUNTERFEIT");
  const orderCounterfeit = freshBytes32("E2E-ORDER-COUNTERFEIT");

  await waitTx(
    publicClient,
    await rogueCfWc.writeContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "faucet",
      args: [50n * 10n ** 6n],
    }),
  );
  await waitTx(
    publicClient,
    await rogueCfWc.writeContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "approve",
      args: [CONTRACTS.CustodyAttestor.address, 25n * 10n ** 6n],
    }),
  );
  await waitTx(
    publicClient,
    await rogueCfWc.writeContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "depositSellerBond",
      args: [25n * 10n ** 6n],
    }),
  );

  const attCounterfeit = {
    unitId: unitCounterfeit,
    batchId,
    seller: rogueCfAcct.address,
    warehouseId,
    binId: binIdCounterfeit,
    timestamp: nowTs,
  };
  const sigCounterfeit = (await signIntakeWithPrivateKey(relayerPk, attCounterfeit)).signature;
  await waitTx(
    publicClient,
    await relayerWc.writeContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "recordIntake",
      args: [attCounterfeit, sigCounterfeit],
    }),
  );
  await waitTx(
    publicClient,
    await buyerWc.writeContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "createOrder",
      args: [orderCounterfeit, unitCounterfeit, rogueCfAcct.address, ORDER_AMOUNT],
    }),
  );

  // Confirm wrong secret on a real LOCKED order does NOT revert (returns COUNTERFEIT_DETECTED)
  await publicClient.simulateContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "confirmDeliveryWithScan",
    args: [orderCounterfeit, batchId, freshBytes32("E2E-WRONG-SECRETHASH"), tree.proofs[0]],
    account: relayerAcct.address,
  });

  // Broadcast live invalid Merkle proof against LOCKED orderCounterfeit via POST /api/relay-claim
  const claimCounterfeitRes = await postJson("/api/relay-claim", {
    orderId: orderCounterfeit,
    batchId,
    unitId: unitCounterfeit,
    secret: freshBytes32("E2E-FAKE-SECRET"),
    proof: [freshBytes32("E2E-INVALID-PROOF")],
  });
  assert.equal(claimCounterfeitRes.httpStatus, 200, JSON.stringify(claimCounterfeitRes.data));
  assert.equal(claimCounterfeitRes.data.status, "COUNTERFEIT_DETECTED", JSON.stringify(claimCounterfeitRes.data));
  const cfEventNames = claimCounterfeitRes.data.events.map((e) => e.eventName);
  assert.ok(cfEventNames.includes("CounterfeitDetected"));
  assert.ok(cfEventNames.includes("BinQuarantined"));
  assert.ok(cfEventNames.includes("SellerSlashed"));
  const cfOrderAfter = await publicClient.readContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "getOrder",
    args: [orderCounterfeit],
  });
  const cfBinAfter = await publicClient.readContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "binStatus",
    args: [binIdCounterfeit],
  });
  assert.equal(Number(cfOrderAfter.status), 4, "orderCounterfeit must be REFUNDED_SLASHED (4)");
  assert.equal(Number(cfBinAfter), 1, "binIdCounterfeit must be QUARANTINED (1)");

  recordStep("6b. Counterfeit Claim Paths via POST /api/relay-claim", "PASS", {
    txHash: claimCounterfeitRes.data.txHash,
    url: claimCounterfeitRes.data.basescanUrl,
    blockNumber: claimCounterfeitRes.data.blockNumber,
    gasUsed: claimCounterfeitRes.data.gasUsed,
    note: `malformed=${badMalformedRes.httpStatus}/${badMalformedRes.data.errorName}, settled=${badInvalidProofSettledRes.httpStatus}/${badInvalidProofSettledRes.data.errorName}, missing=${badWrongSecretMissingRes.httpStatus}/${badWrongSecretMissingRes.data.errorName}, wrongSecretLockedSim=non-revert, liveCounterfeit=${claimCounterfeitRes.data.status}`,
  });

  // ---------------------------------------------------------------------------
  // STEP 7 — Quarantine Enforcement (Negative Test)
  // ---------------------------------------------------------------------------
  const freshBinStatus = await publicClient.readContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "binStatus",
    args: [binIdFresh],
  });
  assert.equal(Number(freshBinStatus), 1, "binIdFresh must be QUARANTINED (1)");

  const attExtra = {
    unitId: unitExtra,
    batchId,
    seller: relayerAcct.address,
    warehouseId,
    binId: binIdFresh,
    timestamp: nowTs,
  };
  const sigExtra = (await signIntakeWithPrivateKey(relayerPk, attExtra)).signature;
  let quarProof = null;
  try {
    await publicClient.simulateContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "recordIntake",
      args: [attExtra, sigExtra],
      account: relayerAcct.address,
    });
    assert.fail("Expected BinIsQuarantined revert");
  } catch (err) {
    quarProof = extractRevertName(err, CONTRACTS.CustodyAttestor.abi);
    assert.match(String(quarProof.errorName), /BinIsQuarantined/, `Unexpected revert: ${JSON.stringify(quarProof)}`);
  }
  recordStep("7. Quarantine Enforcement (Negative)", "PASS", {
    note: `binStatus(binIdFresh)=1 (QUARANTINED), reverted: ${quarProof.errorName}`,
  });

  // ---------------------------------------------------------------------------
  // STEP 8 — Dispute Opening, /api/arbiter-vote & 2-of-3 Quorum Resolution
  // ---------------------------------------------------------------------------
  const attDispute = {
    unitId: unitDispute,
    batchId,
    seller: relayerAcct.address,
    warehouseId,
    binId: binIdDispute,
    timestamp: nowTs,
  };
  const sigDispute = (await signIntakeWithPrivateKey(relayerPk, attDispute)).signature;
  const intakeDispHash = await relayerWc.writeContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "recordIntake",
    args: [attDispute, sigDispute],
  });
  await waitTx(publicClient, intakeDispHash);

  const orderDispHash = await buyerWc.writeContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "createOrder",
    args: [orderDispute, unitDispute, relayerAcct.address, ORDER_AMOUNT],
  });
  await waitTx(publicClient, orderDispHash);

  const claimDispRes = await postJson("/api/relay-claim", {
    orderId: orderDispute,
    batchId,
    unitId: unitDispute,
    secret: secretDispute,
    proof: tree.proofs[2],
  });
  assert.equal(claimDispRes.data.status, "VERIFIED_GENUINE");

  const openDispHash = await buyerWc.writeContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "openDamageDispute",
    args: [orderDispute, evidence.uri],
  });
  const openDispRc = await waitTx(publicClient, openDispHash);
  recordStep("8a. EscrowSlashVault.openDamageDispute (5% bond)", "PASS", {
    txHash: openDispHash,
    url: basescanTxUrl(openDispHash),
    blockNumber: openDispRc.blockNumber.toString(),
    gasUsed: openDispRc.gasUsed.toString(),
    note: `cid=${evidence.uri}`,
  });

  // Explicit before-Vote-1 read
  const disputeBeforeV1 = await publicClient.readContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "getDispute",
    args: [orderDispute],
  });
  const orderBeforeV1 = await publicClient.readContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "getOrder",
    args: [orderDispute],
  });
  assert.equal(Number(disputeBeforeV1.votesForBuyer), 0);
  assert.equal(disputeBeforeV1.resolved, false);
  assert.equal(Number(orderBeforeV1.status), 5); // DISPUTED

  // Vote #1 via POST /api/arbiter-vote (relayer ARBITER_ROLE)
  const vote1Res = await postJson("/api/arbiter-vote", {
    orderId: orderDispute,
    favorBuyer: true,
  });
  assert.equal(vote1Res.httpStatus, 200, JSON.stringify(vote1Res.data));
  assert.equal(vote1Res.data.ok, true);

  // Explicit after-Vote-1 read (MUST NOT yet be resolved)
  const [disputeAfterV1, orderAfterV1, votedA1AfterV1, votedA2AfterV1] = await Promise.all([
    publicClient.readContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "getDispute",
      args: [orderDispute],
    }),
    publicClient.readContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "getOrder",
      args: [orderDispute],
    }),
    publicClient.readContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "hasVoted",
      args: [orderDispute, relayerAcct.address],
    }),
    publicClient.readContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "hasVoted",
      args: [orderDispute, arbiter2Acct.address],
    }),
  ]);
  assert.equal(Number(disputeAfterV1.votesForBuyer), 1);
  assert.equal(disputeAfterV1.resolved, false, "Dispute must NOT be resolved after only 1 vote");
  assert.equal(Number(orderAfterV1.status), 5, "Order must remain DISPUTED (5) after 1 vote");
  assert.equal(votedA1AfterV1, true);
  assert.equal(votedA2AfterV1, false);
  recordStep("8b. POST /api/arbiter-vote (Arbiter #1 -> Buyer)", "PASS", {
    txHash: vote1Res.data.txHash,
    url: vote1Res.data.basescanUrl,
    blockNumber: vote1Res.data.blockNumber,
    gasUsed: vote1Res.data.gasUsed,
    note: `votesForBuyer=${disputeAfterV1.votesForBuyer}, resolved=${disputeAfterV1.resolved}, status=${orderAfterV1.status} (DISPUTED), events=${vote1Res.data.events.map((e) => e.eventName).join(",")}`,
  });

  // Vote #2 via ephemeral arbiter2 -> triggers 2-of-3 quorum resolution
  const vote2Hash = await arbiter2Wc.writeContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "voteOnDispute",
    args: [orderDispute, true],
  });
  const vote2Rc = await waitTx(publicClient, vote2Hash);
  const vote2Events = decodeProofBinLogs(vote2Rc.logs);
  assert.ok(vote2Events.some((e) => e.eventName === "DisputeResolved"));

  // Explicit after-Vote-2 read (MUST be resolved)
  const [disputeAfterV2, orderAfterV2, votedA2AfterV2] = await Promise.all([
    publicClient.readContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "getDispute",
      args: [orderDispute],
    }),
    publicClient.readContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "getOrder",
      args: [orderDispute],
    }),
    publicClient.readContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "hasVoted",
      args: [orderDispute, arbiter2Acct.address],
    }),
  ]);
  assert.equal(Number(disputeAfterV2.votesForBuyer), 2);
  assert.equal(disputeAfterV2.resolved, true);
  assert.equal(disputeAfterV2.favorBuyer, true);
  assert.equal(Number(orderAfterV2.status), 6); // RESOLVED
  assert.equal(votedA2AfterV2, true);
  recordStep("8c. EscrowSlashVault.voteOnDispute (Arbiter #2 Quorum)", "PASS", {
    txHash: vote2Hash,
    url: basescanTxUrl(vote2Hash),
    blockNumber: vote2Rc.blockNumber.toString(),
    gasUsed: vote2Rc.gasUsed.toString(),
    note: `votesForBuyer=${disputeAfterV2.votesForBuyer}, resolved=${disputeAfterV2.resolved}, favorBuyer=${disputeAfterV2.favorBuyer}, status=${orderAfterV2.status} (RESOLVED), events=${vote2Events.map((e) => e.eventName).join(",")}`,
  });

  // ---------------------------------------------------------------------------
  // STEP 5b — Wait for returnWindow (60s) & call releaseReturnReserve
  // ---------------------------------------------------------------------------
  const deadlineSec = Number(genDeadlineOrder.returnDeadline);
  while (true) {
    const blk = await publicClient.getBlock();
    const current = Number(blk.timestamp);
    if (current > deadlineSec) break;
    const waitMs = Math.min(10_000, Math.max(2_000, (deadlineSec - current + 2) * 1000));
    console.log(`  waiting ${Math.ceil(waitMs / 1000)}s for returnWindow deadline (${current}/${deadlineSec})...`);
    await new Promise((r) => setTimeout(r, waitMs));
  }

  const releaseHash = await relayerWc.writeContract({
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "releaseReturnReserve",
    args: [orderGenuine],
  });
  const releaseRc = await waitTx(publicClient, releaseHash);
  recordStep("5b. EscrowSlashVault.releaseReturnReserve (Genuine 20%)", "PASS", {
    txHash: releaseHash,
    url: basescanTxUrl(releaseHash),
    blockNumber: releaseRc.blockNumber.toString(),
    gasUsed: releaseRc.gasUsed.toString(),
    note: "Event: ReserveReleased",
  });

  // ---------------------------------------------------------------------------
  // STEP 9 — Pull-Withdrawals & Exact Balance Audit
  // ---------------------------------------------------------------------------
  const withdrawalAudit = [];
  const pullParties = [
    { label: "Relayer / GenuineSeller", addr: relayerAcct.address, wc: relayerWc, contract: "EscrowSlashVault" },
    { label: "Ephemeral Buyer", addr: buyerAcct.address, wc: buyerWc, contract: "EscrowSlashVault" },
    { label: "Ephemeral Buyer", addr: buyerAcct.address, wc: buyerWc, contract: "CustodyAttestor" },
  ];

  for (const p of pullParties) {
    const target = CONTRACTS[p.contract];
    const [pendingBefore, usdcBefore] = await Promise.all([
      publicClient.readContract({
        address: target.address,
        abi: target.abi,
        functionName: "pendingWithdrawals",
        args: [p.addr],
      }),
      publicClient.readContract({
        address: CONTRACTS.MockUSDC.address,
        abi: CONTRACTS.MockUSDC.abi,
        functionName: "balanceOf",
        args: [p.addr],
      }),
    ]);

    let wHash = null;
    if (pendingBefore > 0n) {
      wHash = await p.wc.writeContract({
        address: target.address,
        abi: target.abi,
        functionName: "withdraw",
      });
      await waitTx(publicClient, wHash);
    }

    const [pendingAfter, usdcAfter] = await Promise.all([
      publicClient.readContract({
        address: target.address,
        abi: target.abi,
        functionName: "pendingWithdrawals",
        args: [p.addr],
      }),
      publicClient.readContract({
        address: CONTRACTS.MockUSDC.address,
        abi: CONTRACTS.MockUSDC.abi,
        functionName: "balanceOf",
        args: [p.addr],
      }),
    ]);

    assert.equal(pendingAfter, 0n, `pendingWithdrawals should be 0 after withdraw for ${p.label} on ${p.contract}`);
    const row = {
      party: p.label,
      address: p.addr,
      contract: p.contract,
      pendingBefore: formatUnits(pendingBefore, 6),
      pendingAfter: formatUnits(pendingAfter, 6),
      usdcDelta: formatUnits(usdcAfter - usdcBefore, 6),
      txHash: wHash,
      url: wHash ? basescanTxUrl(wHash) : null,
    };
    withdrawalAudit.push(row);
    console.log(
      `[PASS] 9. Withdraw ${p.contract} (${p.label}): ${row.pendingBefore} -> ${row.pendingAfter} USDC (delta +${row.usdcDelta}) tx=${wHash}`,
    );
  }

  console.log("\n=== FINAL_E2E_JSON ===");
  console.log(
    JSON.stringify(
      {
        chainId: 84532,
        ids: {
          batchId,
          warehouseId,
          binIdFresh,
          binIdCounterfeit,
          binIdDispute,
          unitGenuine,
          unitClone,
          unitCounterfeit,
          unitDispute,
          unitExtra,
          orderGenuine,
          orderClone,
          orderCounterfeit,
          orderDispute,
        },
        results,
        withdrawalAudit,
        arbiter2RevokeTx,
        relayerEthRemaining: formatEther(await publicClient.getBalance({ address: relayerAcct.address })),
      },
      null,
      2,
    ),
  );
  } finally {
    if (arbiter2Granted) {
      arbiter2RevokeTx = await relayerWc.writeContract({
        address: CONTRACTS.EscrowSlashVault.address,
        abi: CONTRACTS.EscrowSlashVault.abi,
        functionName: "revokeRole",
        args: [arbiterRole, arbiter2Acct.address],
      });
      await waitTx(publicClient, arbiter2RevokeTx);
      const stillHasRole = await publicClient.readContract({
        address: CONTRACTS.EscrowSlashVault.address,
        abi: CONTRACTS.EscrowSlashVault.abi,
        functionName: "hasRole",
        args: [arbiterRole, arbiter2Acct.address],
      });
      assert.equal(stillHasRole, false, "ARBITER_ROLE must be revoked from ephemeral arbiter2");
      console.log(`  revoked ARBITER_ROLE from arbiter2 (tx ${arbiter2RevokeTx}, hasRole=false)`);
    }
  }
}

run().catch((err) => {
  console.error("E2E FAILED:", err?.shortMessage || err?.message || err);
  process.exit(1);
});
