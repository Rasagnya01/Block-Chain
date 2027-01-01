import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createPublicClient,
  decodeEventLog,
  http,
} from "viem";
import { baseSepolia } from "viem/chains";
import {
  BASE_SEPOLIA_RPC_URL,
  CONTRACTS,
  PROOF_BIN_DEPLOYMENT,
} from "../src/lib/contracts.ts";
import {
  CONTRACT_ROLES,
  contractReads,
} from "../src/lib/contract-reads.ts";

const demoTransactions = JSON.parse(
  readFileSync(new URL("../../contracts/deployments/demo-txs.json", import.meta.url), "utf8"),
);
const client = createPublicClient({
  chain: baseSepolia,
  transport: http(BASE_SEPOLIA_RPC_URL, { timeout: 30_000, retryCount: 0 }),
});

async function readSeededEvent(step, contractName, eventName) {
  const transaction = demoTransactions.lifecycle.find((item) => item.step === step);
  assert.ok(transaction, `SeedDemo transaction not found: ${step}`);

  const receipt = await client.getTransactionReceipt({ hash: transaction.txHash });
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== CONTRACTS[contractName].address.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: CONTRACTS[contractName].abi,
        eventName,
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName === eventName) return decoded.args;
    } catch {
      continue;
    }
  }

  assert.fail(`${eventName} was not found in the recorded SeedDemo transaction.`);
}

test(
  "LIVE Base Sepolia read-only contract reads work without a connected wallet",
  { timeout: 90_000 },
  async () => {
    assert.equal(PROOF_BIN_DEPLOYMENT.chainId, 84532);
    assert.equal(await contractReads.getRpcChainId(), baseSepolia.id);

    const batchEvent = await readSeededEvent(
      "registerBatch (10,000 units)",
      "BatchRegistry",
      "BatchRegistered",
    );
    const batch = await contractReads.getBatch(batchEvent.batchId);
    assert.equal(batch.exists, true);
    assert.equal(batch.unitCount, 10_000n);

    const intakeEvent = await readSeededEvent(
      "recordIntake (Genuine Unit -> Bin #402)",
      "CustodyAttestor",
      "IntakeRecorded",
    );
    const custody = await contractReads.getUnitCustody(intakeEvent.unitId);
    assert.equal(custody.batchId, batchEvent.batchId);
    assert.equal(custody.binId, intakeEvent.binId);
    assert.notEqual(custody.status, 0);
    assert.equal(await contractReads.getUnitBin(intakeEvent.unitId), intakeEvent.binId);
    assert.equal(await contractReads.getBinStatus(intakeEvent.binId), 1);
    assert.equal(typeof await contractReads.getBinFraudCount(intakeEvent.binId), "bigint");
    assert.match(await contractReads.getBinWarehouseId(intakeEvent.binId), /^0x[0-9a-f]{64}$/);

    const orderEvent = await readSeededEvent(
      "createOrder (Genuine Unit)",
      "EscrowSlashVault",
      "OrderCreated",
    );
    const order = await contractReads.getOrder(orderEvent.orderId);
    assert.ok(order.createdAt > 0n);
    assert.ok(order.amount > 0n);
    const dispute = await contractReads.getDispute(orderEvent.orderId);
    assert.equal(typeof dispute.resolved, "boolean");

    const buyer = demoTransactions.actors.buyer;
    assert.equal(typeof await contractReads.getPendingWithdrawals("EscrowSlashVault", buyer), "bigint");
    assert.equal(typeof await contractReads.getPendingWithdrawals("CustodyAttestor", buyer), "bigint");
    assert.equal(typeof await contractReads.getUsdcBalance(buyer), "bigint");
    assert.equal(await contractReads.getUsdcDecimals(), 6);
    assert.equal(
      typeof await contractReads.hasRole(
        "BatchRegistry",
        CONTRACT_ROLES.BRAND_ROLE,
        demoTransactions.actors.brandWarehouseRelayer,
      ),
      "boolean",
    );
  },
);
