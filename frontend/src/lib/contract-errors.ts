import { ContractFunctionRevertedError, decodeErrorResult, type Abi } from "viem";
import { CONTRACTS } from "./contracts.ts";

export interface ClassifiedContractError {
  httpStatus: 400 | 409 | 500;
  errorName: string | null;
  error: string;
  hint: string;
}

const ORDER_STATUS_LABELS: Record<number, string> = {
  0: "NONE",
  1: "LOCKED",
  2: "VERIFIED_IN_WINDOW",
  3: "COMPLETED",
  4: "REFUNDED_SLASHED",
  5: "DISPUTED",
  6: "RESOLVED",
};

const ERROR_ABIS: ReadonlyArray<{ name: string; abi: Abi }> = [
  { name: "EscrowSlashVault", abi: CONTRACTS.EscrowSlashVault.abi as unknown as Abi },
  { name: "CustodyAttestor", abi: CONTRACTS.CustodyAttestor.abi as unknown as Abi },
  { name: "BatchRegistry", abi: CONTRACTS.BatchRegistry.abi as unknown as Abi },
  { name: "MockUSDC", abi: CONTRACTS.MockUSDC.abi as unknown as Abi },
];

function extractOrderStatusLabel(raw: unknown): string {
  const num = Number(raw);
  if (Number.isInteger(num) && num in ORDER_STATUS_LABELS) {
    return `${ORDER_STATUS_LABELS[num]} (${num})`;
  }
  return String(raw ?? "unknown");
}

function classifyByName(
  errorName: string,
  args: readonly unknown[] | undefined,
): ClassifiedContractError | null {
  switch (errorName) {
    case "InvalidOrderStatus": {
      const expected = extractOrderStatusLabel(args?.[0]);
      const actual = Number(args?.[1]);
      const actualLabel = extractOrderStatusLabel(args?.[1]);
      if (actual === 0) {
        return {
          httpStatus: 400,
          errorName,
          error: `Order not found on Base Sepolia (expected ${expected}, got ${actualLabel}).`,
          hint: "Verify the orderId and ensure EscrowSlashVault.createOrder has been mined before calling /api/relay-claim.",
        };
      }
      return {
        httpStatus: 409,
        errorName,
        error: `Order is not claimable (expected ${expected}, got ${actualLabel}).`,
        hint: "Only orders in LOCKED (1) status can be verified. This order was already claimed, refunded, disputed, or resolved.",
      };
    }

    case "OrderNotFound":
      return {
        httpStatus: 400,
        errorName,
        error: "Order not found on Base Sepolia.",
        hint: "Verify the orderId and confirm createOrder has been mined on chain ID 84532.",
      };

    case "UnauthorizedCaller":
    case "NotBuyerOrRelayer":
      return {
        httpStatus: 400,
        errorName,
        error: "Caller is not authorized to submit this delivery claim.",
        hint: "Ensure the relayer wallet holds RELAYER_ROLE on EscrowSlashVault, or submit from the order's buyer wallet.",
      };

    case "AccessControlUnauthorizedAccount":
      return {
        httpStatus: 400,
        errorName,
        error: "Server relayer account is missing the required on-chain role.",
        hint: "Grant the required AccessControl role (RELAYER_ROLE / ARBITER_ROLE) to the configured relayer address on Base Sepolia.",
      };

    case "InvalidOrderParams":
    case "InvalidBatchParams":
    case "InvalidAttestation":
    case "EmptyEvidenceCid":
    case "ZeroAddress":
    case "ZeroAmount":
    case "InvalidThreshold":
      return {
        httpStatus: 400,
        errorName,
        error: `Invalid contract arguments (${errorName}).`,
        hint: "Check that all bytes32 IDs, addresses, amounts, and CID strings are non-empty and properly formatted.",
      };

    case "InvalidWarehouseSignature":
    case "ECDSAInvalidSignature":
    case "ECDSAInvalidSignatureLength":
    case "ECDSAInvalidSignatureS":
      return {
        httpStatus: 400,
        errorName,
        error: `Warehouse EIP-712 signature rejected (${errorName}).`,
        hint: "Re-sign IntakeAttestation using a wallet holding WAREHOUSE_ROLE on CustodyAttestor (chain ID 84532).",
      };

    case "FaucetLimitExceeded":
    case "ERC20InsufficientAllowance":
    case "ERC20InsufficientBalance":
      return {
        httpStatus: 400,
        errorName,
        error: `MockUSDC prerequisite failed (${errorName}).`,
        hint: "Mint test MockUSDC via faucet (max 10,000 USDC/call) and approve the target contract before submitting.",
      };

    case "DuplicateUnitIdCollision":
      return {
        httpStatus: 409,
        errorName,
        error: "Duplicate unitId collision detected at warehouse intake.",
        hint: "This outer unitId has already been attested in CustodyAttestor. Use a fresh unique unitId.",
      };

    case "BinIsQuarantined":
      return {
        httpStatus: 409,
        errorName,
        error: "Target warehouse bin is quarantined.",
        hint: "Select a fresh non-quarantined binId; quarantined bins reject new intake attestations.",
      };

    case "OrderAlreadyExists":
      return {
        httpStatus: 409,
        errorName,
        error: "An order with this orderId already exists.",
        hint: "Generate a fresh unique orderId before calling createOrder.",
      };

    case "UnitAlreadyOrdered":
      return {
        httpStatus: 409,
        errorName,
        error: "This unitId is already bound to an existing order.",
        hint: "Use a different attested unitId that has not yet been ordered.",
      };

    case "BatchAlreadyExists":
      return {
        httpStatus: 409,
        errorName,
        error: "A batch with this batchId is already registered.",
        hint: "Generate a fresh batchId before calling BatchRegistry.registerBatch.",
      };

    case "UnitNotAttestedForSeller":
      return {
        httpStatus: 409,
        errorName,
        error: "Unit is not attested as available for this seller.",
        hint: "Record EIP-712 warehouse intake for this seller and unitId before creating an order.",
      };

    case "SellerIsFrozen":
      return {
        httpStatus: 409,
        errorName,
        error: "Seller account is frozen after repeated fraud incidents.",
        hint: "Use a non-frozen seller account or have the admin review the seller freeze state.",
      };

    case "InsufficientSellerBond":
    case "InsufficientUnlockedBond":
      return {
        httpStatus: 409,
        errorName,
        error: `Insufficient unlocked collateral bond (${errorName}).`,
        hint: "Deposit additional MockUSDC seller bond in CustodyAttestor matching the seller tier requirement (10% TRUSTED, 20% STANDARD, 50% FLAGGED).",
      };

    case "AlreadyVoted":
      return {
        httpStatus: 409,
        errorName,
        error: "This arbiter address has already voted on this dispute.",
        hint: "A second distinct ARBITER_ROLE address is required to reach 2-of-3 quorum.",
      };

    case "ReturnWindowNotElapsed":
      return {
        httpStatus: 409,
        errorName,
        error: "Return window has not elapsed yet.",
        hint: "Wait until the 60-second return window deadline passes before releasing the reserve.",
      };

    case "ReturnWindowExpired":
      return {
        httpStatus: 409,
        errorName,
        error: "Return window has already expired.",
        hint: "Damage disputes can only be opened before the order's returnDeadline.",
      };

    case "NothingToWithdraw":
      return {
        httpStatus: 409,
        errorName,
        error: "No pending withdrawal balance is available for this address.",
        hint: "Confirm payouts, refunds, or slash compensation have been credited before calling withdraw().",
      };

    case "EnforcedPause":
    case "ExpectedPause":
    case "ReentrancyGuardReentrantCall":
      return {
        httpStatus: 409,
        errorName,
        error: `Contract state conflict (${errorName}).`,
        hint: "Wait a moment and retry, or check if the protocol is currently paused by an admin.",
      };

    default:
      return null;
  }
}

const KNOWN_ERROR_NAMES = [
  "InvalidOrderStatus",
  "OrderNotFound",
  "UnauthorizedCaller",
  "NotBuyerOrRelayer",
  "AccessControlUnauthorizedAccount",
  "InvalidOrderParams",
  "InvalidBatchParams",
  "InvalidAttestation",
  "EmptyEvidenceCid",
  "ZeroAddress",
  "ZeroAmount",
  "InvalidThreshold",
  "InvalidWarehouseSignature",
  "ECDSAInvalidSignature",
  "ECDSAInvalidSignatureLength",
  "ECDSAInvalidSignatureS",
  "FaucetLimitExceeded",
  "ERC20InsufficientAllowance",
  "ERC20InsufficientBalance",
  "DuplicateUnitIdCollision",
  "BinIsQuarantined",
  "OrderAlreadyExists",
  "UnitAlreadyOrdered",
  "BatchAlreadyExists",
  "UnitNotAttestedForSeller",
  "SellerIsFrozen",
  "InsufficientSellerBond",
  "InsufficientUnlockedBond",
  "AlreadyVoted",
  "ReturnWindowNotElapsed",
  "ReturnWindowExpired",
  "NothingToWithdraw",
  "EnforcedPause",
  "ExpectedPause",
  "ReentrancyGuardReentrantCall",
] as const;

function extractAllRawRevertData(error: unknown): `0x${string}`[] {
  if (!error || typeof error !== "object") return [];

  const candidates: `0x${string}`[] = [];
  const seenHex = new Set<string>();
  const visited = new Set<unknown>();
  const queue: unknown[] = [error];

  const pushHex = (value: unknown) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (!/^0x[0-9a-fA-F]{8,}$/.test(trimmed)) return;
    const lower = trimmed.toLowerCase();
    if (seenHex.has(lower)) return;
    seenHex.add(lower);
    candidates.push(trimmed as `0x${string}`);
  };

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || visited.has(current)) continue;
    visited.add(current);

    const record = current as {
      data?: unknown;
      raw?: unknown;
      cause?: unknown;
      error?: unknown;
    };
    pushHex(record.data);
    pushHex(record.raw);
    if (record.data && typeof record.data === "object") {
      queue.push(record.data);
    }
    if (record.cause) queue.push(record.cause);
    if (record.error) queue.push(record.error);
  }

  return candidates;
}

function tryDecodeHexData(data: `0x${string}`): { errorName: string; args?: readonly unknown[] } | null {
  for (const entry of ERROR_ABIS) {
    try {
      const decoded = decodeErrorResult({ abi: entry.abi, data });
      if (decoded.errorName) {
        return { errorName: decoded.errorName, args: decoded.args };
      }
    } catch {
      // Try next contract ABI.
    }
  }
  return null;
}

export function classifyContractError(
  error: unknown,
  sanitize: (err: unknown) => string = (err) =>
    err instanceof Error ? (err as { shortMessage?: string }).shortMessage || err.message : "Unexpected relayer error.",
): ClassifiedContractError {
  // 1. Viem typed ContractFunctionRevertedError (from simulateContract / writeContract)
  if (error && typeof error === "object") {
    const walkFn = (error as { walk?: (fn: (e: unknown) => boolean) => unknown }).walk;
    if (typeof walkFn === "function") {
      const reverted = walkFn.call(error, (e) => e instanceof ContractFunctionRevertedError);
      if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName) {
        const classified = classifyByName(reverted.data.errorName, reverted.data.args);
        if (classified) return classified;
      }
    }
  }

  // 2. Collect ALL candidate ABI-encoded hex strings and try decoding until one matches
  for (const rawData of extractAllRawRevertData(error)) {
    const decoded = tryDecodeHexData(rawData);
    if (decoded) {
      const classified = classifyByName(decoded.errorName, decoded.args);
      if (classified) return classified;
    }
  }

  // 3. Fallback: match known custom error names in error text when providers strip revert bytes
  const message = sanitize(error);
  for (const name of KNOWN_ERROR_NAMES) {
    if (new RegExp(`\\b${name}\\b`).test(message)) {
      const classified = classifyByName(name, undefined);
      if (classified) return classified;
    }
  }

  // 4. Genuine unexpected RPC / server failure
  return {
    httpStatus: 500,
    errorName: null,
    error: message,
    hint: "Unexpected RPC or server error. Check Base Sepolia connectivity, relayer ETH balance, and server logs.",
  };
}
