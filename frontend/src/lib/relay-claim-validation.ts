import type { Hex } from "viem";
import { BYTES32_PATTERN } from "./chain-config.ts";

/** Maximum Merkle proof depth allowed (supports trees up to 2^32 = 4.29B units). */
export const MAX_PROOF_LENGTH = 32;

/** Maximum raw JSON payload size accepted by POST /api/relay-claim (16 KiB). */
export const MAX_RELAY_CLAIM_BODY_BYTES = 16_384;

export function parseBytes32Field(value: unknown, field: string): Hex {
  if (typeof value !== "string" || !BYTES32_PATTERN.test(value.trim())) {
    throw new Error(`${field} must be a 32-byte hex string (0x followed by 64 hex characters).`);
  }
  return value.trim().toLowerCase() as Hex;
}

export function parseProofField(value: unknown): Hex[] {
  if (!Array.isArray(value)) {
    throw new Error("proof must be an array of bytes32 hex strings.");
  }
  if (value.length > MAX_PROOF_LENGTH) {
    throw new Error(
      `proof exceeds maximum length of ${MAX_PROOF_LENGTH} hashes (received ${value.length}).`,
    );
  }
  return value.map((item, idx) => parseBytes32Field(item, `proof[${idx}]`));
}

export function assertBodyWithinLimit(rawBody: string, contentLengthHeader?: string | null): void {
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_RELAY_CLAIM_BODY_BYTES) {
      throw new Error(
        `Request body exceeds maximum allowed size of ${MAX_RELAY_CLAIM_BODY_BYTES} bytes.`,
      );
    }
  }
  const byteLength = new TextEncoder().encode(rawBody).byteLength;
  if (byteLength > MAX_RELAY_CLAIM_BODY_BYTES) {
    throw new Error(
      `Request body exceeds maximum allowed size of ${MAX_RELAY_CLAIM_BODY_BYTES} bytes.`,
    );
  }
}

/**
 * `EscrowSlashVault.confirmDeliveryWithScan` binds `order.unitId` from on-chain
 * storage and does not accept `unitId` in calldata. When a caller optionally
 * includes `unitId`, verify it matches `order.unitId` before relaying.
 */
export function verifyOptionalUnitIdMatchesOrder(
  suppliedUnitId: Hex | null,
  onChainUnitId: Hex,
): { ok: true } | { ok: false; error: string; errorName: "UNIT_ID_MISMATCH"; hint: string } {
  if (!suppliedUnitId) return { ok: true };
  if (suppliedUnitId.toLowerCase() === onChainUnitId.toLowerCase()) {
    return { ok: true };
  }
  return {
    ok: false,
    errorName: "UNIT_ID_MISMATCH",
    error: `Supplied unitId (${suppliedUnitId}) does not match the on-chain order.unitId (${onChainUnitId}).`,
    hint: "Omit unitId or pass the exact unitId bound to this order when EscrowSlashVault.createOrder was called.",
  };
}
