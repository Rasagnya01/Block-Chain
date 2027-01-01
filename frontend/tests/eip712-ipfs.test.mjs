import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildIntakeTypedData,
  CUSTODY_EIP712_DOMAIN,
  INTAKE_ATTESTATION_TYPES,
  INTAKE_TYPEHASH,
  recoverIntakeSigner,
  signIntakeWithPrivateKey,
  signIntakeWithWallet,
} from "../src/lib/eip712.ts";
import { pinEvidenceToIpfs } from "../src/lib/ipfs.ts";
import { computeSecretHash } from "../src/lib/merkle.ts";
import { deriveSecretHash, sanitizeErrorMessage } from "../src/lib/relayer.ts";

const TEST_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const bytes32 = (n) => `0x${BigInt(n).toString(16).padStart(64, "0")}`;

test("EIP-712 domain and IntakeAttestation types match CustodyAttestor.sol verbatim", () => {
  const sol = readFileSync(
    new URL("../../contracts/src/CustodyAttestor.sol", import.meta.url),
    "utf8",
  );

  assert.equal(CUSTODY_EIP712_DOMAIN.name, "ProofBinCustodyAttestor");
  assert.equal(CUSTODY_EIP712_DOMAIN.version, "1");
  assert.equal(CUSTODY_EIP712_DOMAIN.chainId, 84532);
  assert.equal(
    CUSTODY_EIP712_DOMAIN.verifyingContract,
    "0x268DF8E8F0B2EF4036f27C7E411997b973BAC691",
  );

  assert.match(sol, /EIP712\("ProofBinCustodyAttestor", "1"\)/);
  assert.match(
    sol,
    /IntakeAttestation\(bytes32 unitId,bytes32 batchId,address seller,bytes32 warehouseId,bytes32 binId,uint256 timestamp\)/,
  );

  assert.deepEqual(INTAKE_ATTESTATION_TYPES.IntakeAttestation, [
    { name: "unitId", type: "bytes32" },
    { name: "batchId", type: "bytes32" },
    { name: "seller", type: "address" },
    { name: "warehouseId", type: "bytes32" },
    { name: "binId", type: "bytes32" },
    { name: "timestamp", type: "uint256" },
  ]);
  assert.match(INTAKE_TYPEHASH, /^0x[0-9a-f]{64}$/);
});

test("signIntakeWithPrivateKey and recoverIntakeSigner round-trip cleanly", async () => {
  const input = {
    unitId: bytes32(1),
    batchId: bytes32(2),
    seller: "0x974217d49327d834310c840adeaab189eab57bf7",
    warehouseId: bytes32(3),
    binId: bytes32(402),
    timestamp: 1798780708n,
  };

  const { signature, signer } = await signIntakeWithPrivateKey(TEST_PK, input);
  const expectedSigner = privateKeyToAccount(TEST_PK).address;
  assert.equal(signer, expectedSigner);

  const recovered = await recoverIntakeSigner(input, signature);
  assert.equal(recovered.toLowerCase(), expectedSigner.toLowerCase());

  // Tampering any field recovers a different address
  const wrongRecovered = await recoverIntakeSigner(
    { ...input, binId: bytes32(999) },
    signature,
  );
  assert.notEqual(wrongRecovered.toLowerCase(), expectedSigner.toLowerCase());
});

test("signIntakeWithWallet forwards typed data and rejects invalid inputs", async () => {
  const input = {
    unitId: bytes32(10),
    batchId: bytes32(20),
    seller: "0x974217D49327D834310C840aDeAAb189EAB57BF7",
    warehouseId: bytes32(30),
    binId: bytes32(40),
    timestamp: "1798780708",
  };
  const expectedTypedData = buildIntakeTypedData(input);
  let captured;
  const mockWallet = {
    account: expectedTypedData.message.seller,
    signTypedData: async (params) => {
      captured = params;
      return `0x${"1".repeat(130)}`;
    },
  };

  await signIntakeWithWallet(mockWallet, input);
  assert.equal(captured.primaryType, "IntakeAttestation");
  assert.deepEqual(captured.domain, expectedTypedData.domain);
  assert.deepEqual(captured.message, expectedTypedData.message);

  assert.throws(() => buildIntakeTypedData({ ...input, timestamp: 0 }), /greater than zero/);
  assert.throws(() => buildIntakeTypedData({ ...input, unitId: "0x1234" }), /32-byte hex/);
  assert.throws(() => buildIntakeTypedData({ ...input, seller: "bad" }), /20-byte Ethereum address/);
});

test("pinEvidenceToIpfs produces deterministic SHA-256 bafy CIDv1 fallback without PINATA_JWT", async () => {
  const prevJwt = process.env.PINATA_JWT;
  delete process.env.PINATA_JWT;
  try {
    const a = await pinEvidenceToIpfs({ name: "damage.txt", content: "broken seal photo hash" });
    const b = await pinEvidenceToIpfs({ name: "damage.txt", content: "broken seal photo hash" });
    const c = await pinEvidenceToIpfs({ name: "damage.txt", content: "different photo hash" });

    assert.equal(a.mode, "deterministic-fallback");
    assert.equal(a.cid, b.cid);
    assert.equal(a.uri, `ipfs://${a.cid}`);
    assert.match(a.cid, /^bafy[a-z2-7]+$/);
    assert.notEqual(a.cid, c.cid);
  } finally {
    if (prevJwt !== undefined) process.env.PINATA_JWT = prevJwt;
  }
});

test("pinEvidenceToIpfs uses Pinata when JWT is set and falls back on HTTP failure", async () => {
  let calledAuth = "";
  const okFetch = async (_url, init) => {
    calledAuth = init.headers.Authorization;
    return {
      ok: true,
      status: 200,
      json: async () => ({ IpfsHash: "bafybeipinatatestcid123456" }),
    };
  };

  const pinned = await pinEvidenceToIpfs(
    { name: "box.txt", content: "unboxing video hash" },
    { jwt: "test-jwt", fetchImpl: okFetch },
  );
  assert.equal(calledAuth, "Bearer test-jwt");
  assert.equal(pinned.mode, "pinata");
  assert.equal(pinned.cid, "bafybeipinatatestcid123456");

  const failFetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const fallback = await pinEvidenceToIpfs(
    { name: "box.txt", content: "unboxing video hash" },
    { jwt: "test-jwt", fetchImpl: failFetch },
  );
  assert.equal(fallback.mode, "deterministic-fallback");
  assert.match(fallback.cid, /^bafy[a-z2-7]+$/);

  await assert.rejects(pinEvidenceToIpfs({ name: "   ", content: "abc" }), /filename/);
  await assert.rejects(pinEvidenceToIpfs({ name: "a.txt", content: "" }), /empty/);
});

test("deriveSecretHash matches Merkle secret hashing and sanitizeErrorMessage redacts key", () => {
  const rawSecret = `0x${"a".repeat(64)}`;
  assert.equal(deriveSecretHash({ secret: rawSecret }), computeSecretHash(rawSecret));
  assert.equal(deriveSecretHash({ secretHash: bytes32(7) }), bytes32(7));
  assert.match(deriveSecretHash({ secret: "human-readable-secret" }), /^0x[0-9a-f]{64}$/);
  assert.throws(() => deriveSecretHash({}), /required/);

  const prev = process.env.RELAYER_PRIVATE_KEY;
  process.env.RELAYER_PRIVATE_KEY = TEST_PK;
  try {
    const scrubbed = sanitizeErrorMessage(new Error(`failed with key ${TEST_PK}`));
    assert.equal(scrubbed.includes(TEST_PK), false);
    assert.match(scrubbed, /\[REDACTED_KEY\]/);
  } finally {
    if (prev === undefined) delete process.env.RELAYER_PRIVATE_KEY;
    else process.env.RELAYER_PRIVATE_KEY = prev;
  }
});
