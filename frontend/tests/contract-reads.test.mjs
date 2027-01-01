import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BASE_SEPOLIA_CHAIN_ID,
  resolveBaseSepoliaRpcUrl,
} from "../src/lib/chain-config.ts";
import { CONTRACTS } from "../src/lib/contracts.ts";
import { createContractReads } from "../src/lib/contract-reads.ts";

const BYTES32 = `0x${"0".repeat(63)}1`;
const ROOT = `0x${"0".repeat(63)}2`;
const ADDRESS = "0x974217D49327D834310C840aDeAAb189EAB57BF7";

test("uses validated Base Sepolia deployment addresses and the repository ABIs", () => {
  assert.equal(BASE_SEPOLIA_CHAIN_ID, 84532);
  assert.equal(CONTRACTS.MockUSDC.address, "0xF70c121d6309F57Aa37d96FaB7b4fCEACd244c51");
  assert.equal(CONTRACTS.BatchRegistry.address, "0xbCbfe7e7D766C98958B90AE905bf4c5D2bF379ae");
  assert.equal(CONTRACTS.CustodyAttestor.address, "0x268DF8E8F0B2EF4036f27C7E411997b973BAC691");
  assert.equal(CONTRACTS.EscrowSlashVault.address, "0x5540C6881d44cD19136074EB5071777f4D8D8Bc1");
  assert.ok(CONTRACTS.BatchRegistry.abi.some((item) => item.name === "getBatch"));
  assert.ok(CONTRACTS.CustodyAttestor.abi.some((item) => item.name === "getUnitCustody"));
  assert.ok(CONTRACTS.EscrowSlashVault.abi.some((item) => item.name === "getOrder"));
  assert.ok(CONTRACTS.MockUSDC.abi.some((item) => item.name === "decimals"));
});

test("uses the public Base Sepolia RPC fallback and validates configured URLs", () => {
  assert.equal(resolveBaseSepoliaRpcUrl(undefined), "https://sepolia.base.org");
  assert.equal(resolveBaseSepoliaRpcUrl(" https://rpc.example.test "), "https://rpc.example.test");
  assert.throws(() => resolveBaseSepoliaRpcUrl("file:///tmp/rpc"), /HTTP or HTTPS/);
});

test("public batch reads validate the ID and require no wallet account", async () => {
  const calls = [];
  const reads = createContractReads({
    getChainId: async () => BASE_SEPOLIA_CHAIN_ID,
    readContract: async (request) => {
      calls.push(request);
      return [ROOT, "manifest", 100n, ADDRESS, 123n, true];
    },
  });

  const batch = await reads.getBatch(BYTES32);
  assert.equal(batch.merkleRoot, ROOT);
  assert.equal(batch.unitCount, 100n);
  assert.equal(batch.exists, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].contract, "BatchRegistry");
  assert.equal(calls[0].functionName, "getBatch");
  assert.deepEqual(calls[0].args, [BYTES32]);
  assert.equal("account" in calls[0], false);
});

test("rejects malformed identifiers before making an RPC call", async () => {
  let readCalls = 0;
  const reads = createContractReads({
    getChainId: async () => BASE_SEPOLIA_CHAIN_ID,
    readContract: async () => {
      readCalls += 1;
      return null;
    },
  });

  await assert.rejects(reads.getBatch("0x1234"), /32-byte hex/);
  await assert.rejects(reads.getOrder("not-an-order"), /32-byte hex/);
  assert.equal(readCalls, 0);
});

test("rejects an RPC on the wrong chain and propagates read failures", async () => {
  let readCalls = 0;
  const wrongChainReads = createContractReads({
    getChainId: async () => 1,
    readContract: async () => {
      readCalls += 1;
      return null;
    },
  });
  await assert.rejects(wrongChainReads.getBatch(BYTES32), /RPC chain ID 1 does not match Base Sepolia/);
  assert.equal(readCalls, 0);

  const failingReads = createContractReads({
    getChainId: async () => BASE_SEPOLIA_CHAIN_ID,
    readContract: async () => {
      throw new Error("RPC unavailable");
    },
  });
  await assert.rejects(failingReads.getBatch(BYTES32), /RPC unavailable/);
});

test("read foundation contains no wallet-dependent public read or write calls", () => {
  const source = readFileSync(new URL("../src/lib/contract-reads.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /writeContract|useWriteContract|sendTransaction|signMessage/);
});
