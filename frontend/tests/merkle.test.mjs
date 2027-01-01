import assert from "node:assert/strict";
import test from "node:test";
import { createMerkleBatchPreview, verifyMerkleUnit } from "../src/lib/merkle.ts";

test("batch preview creates unique private unit secrets and a verifiable Merkle proof", async () => {
  const batch = await createMerkleBatchPreview("Spring run", 100);
  const identifiers = batch.units.map((unit) => unit.unitId);
  const secrets = batch.units.map((unit) => unit.secret);

  assert.equal(batch.size, 100);
  assert.equal(new Set(identifiers).size, 100);
  assert.equal(new Set(secrets).size, 100);
  assert.match(batch.root, /^[0-9a-f]{64}$/);
  assert.ok(batch.units[0].proof.length > 0);
  assert.equal(await verifyMerkleUnit(batch.units[0], batch.root), true);
  assert.equal(
    await verifyMerkleUnit(
      { ...batch.units[0], secret: `${batch.units[0].secret}changed` },
      batch.root,
    ),
    false,
  );
});

test("batch preview rejects unsupported batch sizes", async () => {
  await assert.rejects(
    createMerkleBatchPreview("Spring run", 101),
    /Batch size must be 100, 1000, or 10000/,
  );
});
