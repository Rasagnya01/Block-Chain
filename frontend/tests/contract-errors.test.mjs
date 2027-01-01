import assert from "node:assert/strict";
import test from "node:test";
import { ContractFunctionRevertedError, encodeErrorResult } from "viem";
import { classifyContractError } from "../src/lib/contract-errors.ts";
import { CONTRACTS } from "../src/lib/contracts.ts";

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

test("classifies InvalidOrderStatus(1, 3) and (1, 4) as HTTP 409 state conflicts", () => {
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

test("supports message-name fallback and preserves HTTP 500 for unexpected RPC failures", () => {
  assert.equal(classifyContractError(new Error("reverted: OrderNotFound")).httpStatus, 400);
  assert.equal(classifyContractError(new Error("reverted: NotBuyerOrRelayer")).httpStatus, 400);

  const rpcErr = classifyContractError(new Error("ETIMEDOUT connecting to RPC"), (e) =>
    e instanceof Error ? e.message : "err",
  );
  assert.equal(rpcErr.httpStatus, 500);
  assert.equal(rpcErr.errorName, null);
  assert.equal(rpcErr.error, "ETIMEDOUT connecting to RPC");
});
