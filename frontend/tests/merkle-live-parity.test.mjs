import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPublicClient, http } from "viem";
import { baseSepolia } from "viem/chains";
import { computeLeaf } from "../src/lib/merkle.ts";

const deployment = JSON.parse(
  readFileSync(new URL("../../contracts/deployments/base-sepolia.json", import.meta.url), "utf8"),
);
const batchRegistryAbi = JSON.parse(
  readFileSync(new URL("../../contracts/abi/BatchRegistry.json", import.meta.url), "utf8"),
);

// Fixed public vector keeps the parity check reproducible and requires no wallet.
const BATCH_ID = `0x${"0".repeat(63)}1`;
const UNIT_ID = `0x${"0".repeat(63)}2`;
const SECRET_HASH = `0x${"0".repeat(63)}3`;
const RPC_URL =
  process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";

test(
  "LIVE Base Sepolia parity: frontend leaf equals deployed BatchRegistry.computeLeaf",
  { timeout: 60_000 },
  async () => {
    assert.equal(deployment.chainId, baseSepolia.id);
    assert.match(deployment.BatchRegistry, /^0x[0-9a-fA-F]{40}$/);

    const localLeaf = computeLeaf(BATCH_ID, UNIT_ID, SECRET_HASH);
    const client = createPublicClient({
      chain: baseSepolia,
      transport: http(RPC_URL, { timeout: 30_000, retryCount: 0 }),
    });

    const rpcChainId = await client.getChainId();
    assert.equal(rpcChainId, baseSepolia.id, "configured RPC must be Base Sepolia (84532)");

    const onChainLeaf = await client.readContract({
      address: deployment.BatchRegistry,
      abi: batchRegistryAbi,
      functionName: "computeLeaf",
      args: [BATCH_ID, UNIT_ID, SECRET_HASH],
    });

    console.log(
      JSON.stringify(
        {
          verification: "LIVE Base Sepolia read-only parity",
          chainId: rpcChainId,
          batchId: BATCH_ID,
          unitId: UNIT_ID,
          secretHash: SECRET_HASH,
          localLeaf,
          onChainLeaf,
        },
        null,
        2,
      ),
    );
    assert.equal(onChainLeaf, localLeaf);
  },
);
