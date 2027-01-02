import assert from "node:assert/strict";
import test from "node:test";
import { ContractFunctionRevertedError, encodeErrorResult } from "viem";
import { classifyContractError } from "../src/lib/contract-errors.ts";
import { CONTRACTS } from "../src/lib/contracts.ts";
import {
  assertBodyWithinLimit,
  MAX_PROOF_LENGTH,
  MAX_RELAY_CLAIM_BODY_BYTES,
  parseProofField,
  verifyOptionalUnitIdMatchesOrder,
} from "../src/lib/relay-claim-validation.ts";

const bytes32 = (n) => `0x${BigInt(n).toString(16).padStart(64, "0")}`;

test("classifies InvalidOrderStatus(1, 0) as HTTP 400 (order not found)", () => {
  const data = encodeErrorResult({
    abi: CONTRACTS.EscrowSlashVault.abi,
    errorName: "InvalidOrderStatus",
    args: [1, 0],
  });
  const res = classifyContractError({ cause: { data } });
  assert.equal(res.httpStatus, 400);
  assert.equal(res.errorName, "InvalidOrderStatus");
  assert.match(res.error, /Order not found/i);
  assert.match(res.error, /NONE \(0\)/);
  assert.ok(res.hint.length > 10);
});

test("classifies InvalidOrderStatus(1, 3), (1, 4), and (1, 5) as HTTP 409 state conflicts", () => {
  for (const [actual, expectedLabel] of [
    [3, /COMPLETED \(3\)/],
    [4, /REFUNDED_SLASHED \(4\)/],
    [5, /DISPUTED \(5\)/],
  ]) {
    const data = encodeErrorResult({
      abi: CONTRACTS.EscrowSlashVault.abi,
      errorName: "InvalidOrderStatus",
      args: [1, actual],
    });
    const res = classifyContractError({ data });
    assert.equal(res.httpStatus, 409);
    assert.equal(res.errorName, "InvalidOrderStatus");
    assert.match(res.error, expectedLabel);
  }
});

test("decodes raw custom errors across EscrowSlashVault, CustodyAttestor, and BatchRegistry", () => {
  const unauthorized = encodeErrorResult({
    abi: CONTRACTS.EscrowSlashVault.abi,
    errorName: "UnauthorizedCaller",
  });
  assert.equal(classifyContractError({ data: unauthorized }).httpStatus, 400);
  assert.equal(classifyContractError({ data: unauthorized }).errorName, "UnauthorizedCaller");

  const dupUnit = encodeErrorResult({
    abi: CONTRACTS.CustodyAttestor.abi,
    errorName: "DuplicateUnitIdCollision",
    args: [bytes32(1)],
  });
  const dupRes = classifyContractError({ cause: { cause: { data: dupUnit } } });
  assert.equal(dupRes.httpStatus, 409);
  assert.equal(dupRes.errorName, "DuplicateUnitIdCollision");

  const quarBin = encodeErrorResult({
    abi: CONTRACTS.CustodyAttestor.abi,
    errorName: "BinIsQuarantined",
    args: [bytes32(402)],
  });
  const quarRes = classifyContractError({ raw: quarBin });
  assert.equal(quarRes.httpStatus, 409);
  assert.equal(quarRes.errorName, "BinIsQuarantined");

  const batchExists = encodeErrorResult({
    abi: CONTRACTS.BatchRegistry.abi,
    errorName: "BatchAlreadyExists",
    args: [bytes32(9)],
  });
  const batchRes = classifyContractError({ data: batchExists });
  assert.equal(batchRes.httpStatus, 409);
  assert.equal(batchRes.errorName, "BatchAlreadyExists");
});

test("decodes Viem ContractFunctionRevertedError via error.walk()", () => {
  const data = encodeErrorResult({
    abi: CONTRACTS.EscrowSlashVault.abi,
    errorName: "AlreadyVoted",
    args: [bytes32(7), "0x974217D49327D834310C840aDeAAb189EAB57BF7"],
  });
  const reverted = new ContractFunctionRevertedError({
    abi: CONTRACTS.EscrowSlashVault.abi,
    data,
    functionName: "voteOnDispute",
  });
  const wrapped = {
    walk: (predicate) => (predicate(reverted) ? reverted : null),
  };
  const res = classifyContractError(wrapped);
  assert.equal(res.httpStatus, 409);
  assert.equal(res.errorName, "AlreadyVoted");
  assert.match(res.hint, /distinct ARBITER_ROLE/);
});

test("skips malformed/unrelated hex candidates and decodes later valid revert selector", () => {
  const realSelector = encodeErrorResult({
    abi: CONTRACTS.CustodyAttestor.abi,
    errorName: "BinIsQuarantined",
    args: [bytes32(402)],
  });

  const nested = {
    data: "0xdeadbeef00000000", // valid hex shape, unknown selector
    raw: "0x12345678", // unrelated selector
    cause: {
      data: "0xnothex",
      error: {
        data: realSelector,
      },
    },
  };

  const res = classifyContractError(nested);
  assert.equal(res.httpStatus, 409);
  assert.equal(res.errorName, "BinIsQuarantined");
});

test("message-name fallback covers all newly synced KNOWN_ERROR_NAMES and preserves 500 for RPC errors", () => {
  const expected400 = [
    "OrderNotFound",
    "NotBuyerOrRelayer",
    "ZeroAddress",
    "ZeroAmount",
    "InvalidThreshold",
    "ECDSAInvalidSignature",
    "ECDSAInvalidSignatureLength",
    "ECDSAInvalidSignatureS",
  ];
  for (const name of expected400) {
    const res = classifyContractError(new Error(`execution reverted: ${name}`));
    assert.equal(res.httpStatus, 400, `Expected 400 for ${name}`);
    assert.equal(res.errorName, name);
  }

  const rpcErr = classifyContractError(new Error("ETIMEDOUT connecting to RPC"), (e) =>
    e instanceof Error ? e.message : "err",
  );
  assert.equal(rpcErr.httpStatus, 500);
  assert.equal(rpcErr.errorName, null);
  assert.equal(rpcErr.error, "ETIMEDOUT connecting to RPC");
});

test("relay-claim validation enforces max proof length, body size limit, and unitId match", () => {
  const okProof = Array.from({ length: MAX_PROOF_LENGTH }, (_, i) => bytes32(i + 1));
  assert.equal(parseProofField(okProof).length, MAX_PROOF_LENGTH);

  const tooLongProof = Array.from({ length: MAX_PROOF_LENGTH + 1 }, (_, i) => bytes32(i + 1));
  assert.throws(() => parseProofField(tooLongProof), /exceeds maximum length/);

  assert.doesNotThrow(() => assertBodyWithinLimit("{}", "2"));
  assert.throws(
    () => assertBodyWithinLimit("a".repeat(MAX_RELAY_CLAIM_BODY_BYTES + 1)),
    /maximum allowed size/,
  );
  assert.throws(
    () => assertBodyWithinLimit("{}", String(MAX_RELAY_CLAIM_BODY_BYTES + 10)),
    /maximum allowed size/,
  );

  assert.equal(verifyOptionalUnitIdMatchesOrder(null, bytes32(5)).ok, true);
  assert.equal(verifyOptionalUnitIdMatchesOrder(bytes32(5), bytes32(5)).ok, true);
  const mismatch = verifyOptionalUnitIdMatchesOrder(bytes32(6), bytes32(5));
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.errorName, "UNIT_ID_MISMATCH");
});
