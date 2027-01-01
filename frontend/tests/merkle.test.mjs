import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  buildMerkleTree,
  computeLeaf,
  computeSecretHash,
  createMerkleBatchPreview,
  hashPair,
  normalizeBytes32,
  verifyMerkleProof,
  verifyMerkleUnit,
} from "../src/lib/merkle.ts";

const BYTES32_PATTERN = /^0x[0-9a-f]{64}$/i;
const bytes32 = (value) => `0x${BigInt(value).toString(16).padStart(64, "0")}`;

test("normalizes exact bytes32 values and computes the Solidity packed leaf", () => {
  const batchId = bytes32(1);
  const unitId = bytes32(2);
  const secretHash = bytes32(3);

  assert.equal(
    computeLeaf(batchId, unitId, secretHash),
    "0x6e0c627900b24bd432fe7b1f713f1b0744091a646a9fe4a65a18dfed21f2949c",
  );
  assert.equal(normalizeBytes32(`0x${"A".repeat(64)}`), `0x${"a".repeat(64)}`);
  assert.notEqual(computeLeaf(batchId, unitId, secretHash), computeLeaf(batchId, bytes32(4), secretHash));
  assert.throws(() => computeLeaf("0x1234", unitId, secretHash), /batchId must be a 32-byte hex value/);
  assert.throws(() => computeLeaf(batchId, "0x1234", secretHash), /unitId must be a 32-byte hex value/);
  assert.throws(() => computeLeaf(batchId, unitId, `${secretHash.slice(0, -1)}g`), /secretHash must be a 32-byte hex value/);
});

test("hashes exactly 64 concatenated bytes in sorted-pair order", () => {
  const lower = bytes32(1);
  const higher = bytes32(2);
  const expected = "0xe90b7bceb6e7df5418fb78d8ee546e97c83a08bbccc01a0644d599ccd2a7c2e0";

  assert.equal(hashPair(lower, higher), expected);
  assert.equal(hashPair(higher, lower), expected);
  assert.throws(() => hashPair(lower, "0x12"), /right must be a 32-byte hex value/);
});

test("builds deterministic two-leaf, odd, multi-level, and single-leaf trees", () => {
  const twoLeaves = [bytes32(1), bytes32(2)];
  const twoTree = buildMerkleTree(twoLeaves);
  assert.equal(twoTree.root, "0xe90b7bceb6e7df5418fb78d8ee546e97c83a08bbccc01a0644d599ccd2a7c2e0");
  assert.deepEqual(twoTree.proofs, [[bytes32(2)], [bytes32(1)]]);

  const oddLeaves = [1, 2, 3, 4, 5].map(bytes32);
  const oddTree = buildMerkleTree(oddLeaves);
  const repeatedOddTree = buildMerkleTree(oddLeaves);
  assert.equal(oddTree.root, repeatedOddTree.root);
  assert.deepEqual(oddTree.proofs, repeatedOddTree.proofs);
  assert.equal(oddTree.proofs[4][0], oddLeaves[4]);
  for (let index = 0; index < oddLeaves.length; index += 1) {
    assert.equal(verifyMerkleProof(oddLeaves[index], oddTree.proofs[index], oddTree.root), true);
  }

  const oneTree = buildMerkleTree([bytes32(9)]);
  assert.equal(oneTree.root, bytes32(9));
  assert.deepEqual(oneTree.proofs, [[]]);
  assert.equal(verifyMerkleProof(bytes32(9), [], oneTree.root), true);
  assert.throws(() => buildMerkleTree([]), /at least one leaf/);
});

test("rejects tampered leaves, proofs, roots, and invalid unit secrets", async () => {
  const leaves = [1, 2, 3].map(bytes32);
  const tree = buildMerkleTree(leaves);
  assert.equal(verifyMerkleProof(bytes32(4), tree.proofs[0], tree.root), false);
  assert.equal(verifyMerkleProof(leaves[0], [bytes32(8)], tree.root), false);
  assert.equal(verifyMerkleProof(leaves[0], tree.proofs[0], bytes32(9)), false);
  assert.equal(verifyMerkleProof("invalid", tree.proofs[0], tree.root), false);
  assert.equal(computeSecretHash(`0x${"a".repeat(64)}`), "0x20ee8f1366f06926e9e8771d8fb9007a8537c8dfdb6a3f8c2cfd64db19d2ec90");
  assert.throws(() => computeSecretHash("not bytes32"), /secret must be a 32-byte hex value/);

  const batch = await createMerkleBatchPreview("Tamper check", 100);
  const unit = batch.units[0];
  assert.equal(await verifyMerkleUnit(unit, batch.root), true);
  assert.equal(await verifyMerkleUnit({ ...unit, secret: bytes32(999) }, batch.root), false);
  assert.equal(await verifyMerkleUnit({ ...unit, proof: [bytes32(998)] }, batch.root), false);
  assert.equal(await verifyMerkleUnit(unit, bytes32(997)), false);
});

test("batch preview uses bytes32 ids, hashed secrets, and a proof for every unit", async () => {
  const batch = await createMerkleBatchPreview("Spring run", 100);
  const identifiers = batch.units.map((unit) => unit.unitId);
  const secrets = batch.units.map((unit) => unit.secret);

  assert.equal(batch.size, 100);
  assert.match(batch.batchId, BYTES32_PATTERN);
  assert.match(batch.root, BYTES32_PATTERN);
  assert.equal(new Set(identifiers).size, 100);
  assert.equal(new Set(secrets).size, 100);
  for (const unit of batch.units) {
    assert.equal(unit.batchId, batch.batchId);
    assert.match(unit.unitId, BYTES32_PATTERN);
    assert.match(unit.secret, BYTES32_PATTERN);
    assert.match(unit.secretHash, BYTES32_PATTERN);
    assert.ok(unit.proof.every((item) => BYTES32_PATTERN.test(item)));
    assert.equal(unit.secretHash, computeSecretHash(unit.secret));
    assert.equal(await verifyMerkleUnit(unit, batch.root), true, unit.unitId);
  }
});

test("maximum supported batch gives every unit a contract-verifiable proof", async () => {
  const batch = await createMerkleBatchPreview("Maximum size", 10000);

  assert.equal(batch.units.length, 10000);
  for (const unit of batch.units) {
    assert.equal(await verifyMerkleUnit(unit, batch.root), true, unit.unitId);
  }
});

test("matches the actual BatchRegistry Solidity source and ABI", () => {
  const source = readFileSync(new URL("../../contracts/src/BatchRegistry.sol", import.meta.url), "utf8");
  const abi = JSON.parse(readFileSync(new URL("../../contracts/abi/BatchRegistry.json", import.meta.url), "utf8"));
  const computeLeafAbi = abi.find((item) => item.type === "function" && item.name === "computeLeaf");

  assert.match(source, /return keccak256\(abi\.encodePacked\(batchId, unitId, secretHash\)\);/);
  assert.match(source, /MerkleProof\.verify\(proof, batch\.merkleRoot, leaf\)/);
  assert.deepEqual(computeLeafAbi.inputs.map((input) => input.type), ["bytes32", "bytes32", "bytes32"]);
  assert.equal(computeLeafAbi.outputs[0].type, "bytes32");
  assert.equal(computeLeafAbi.stateMutability, "pure");
});

test("batch preview rejects invalid sizes and blank names", async () => {
  await assert.rejects(
    createMerkleBatchPreview("Spring run", 101),
    /Batch size must be 100, 1000, or 10000/,
  );
  await assert.rejects(createMerkleBatchPreview("   ", 100), /Enter a batch name/);
});
