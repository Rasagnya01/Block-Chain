import { NextResponse } from "next/server";
import type { Hex } from "viem";
import { classifyContractError } from "@/lib/contract-errors";
import { CONTRACTS } from "@/lib/contracts";
import {
  assertBodyWithinLimit,
  MAX_RELAY_CLAIM_BODY_BYTES,
  parseBytes32Field,
  parseProofField,
  verifyOptionalUnitIdMatchesOrder,
} from "@/lib/relay-claim-validation";
import { createSlidingWindowLimiter, extractClientIp } from "@/lib/rate-limit";
import {
  basescanTxUrl,
  decodeProofBinLogs,
  deriveSecretHash,
  getBaseSepoliaPublicClient,
  getRelayerPrivateKey,
  getWalletClientForKey,
  isRelayerConfigured,
  sanitizeErrorMessage,
} from "@/lib/relayer";

const claimIpLimiter = createSlidingWindowLimiter({
  maxRequests: 10,
  windowMs: 60 * 1000, // 10 requests per IP per 60s
});

const claimOrderCooldown = createSlidingWindowLimiter({
  maxRequests: 1,
  windowMs: 10 * 1000, // 10s cooldown per orderId
});

interface RelayClaimBody {
  orderId?: unknown;
  batchId?: unknown;
  unitId?: unknown;
  secret?: unknown;
  secretHash?: unknown;
  proof?: unknown;
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    configured: isRelayerConfigured(),
    chainId: 84532,
    vaultAddress: CONTRACTS.EscrowSlashVault.address,
  });
}

export async function POST(request: Request) {
  const clientIp = extractClientIp(request.headers);
  const ipDecision = claimIpLimiter.check(clientIp);
  if (!ipDecision.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: `Too many gasless claim requests from this IP. Retry in ${ipDecision.retryAfterSeconds}s.`,
        retryAfterSeconds: ipDecision.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipDecision.retryAfterSeconds) },
      },
    );
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength && Number(declaredLength) > MAX_RELAY_CLAIM_BODY_BYTES) {
    return NextResponse.json(
      {
        ok: false,
        error: `Request body exceeds maximum allowed size of ${MAX_RELAY_CLAIM_BODY_BYTES} bytes.`,
        errorName: "PAYLOAD_TOO_LARGE",
        hint: "Reduce the JSON payload size and keep Merkle proof length <= 32.",
      },
      { status: 400 },
    );
  }

  let rawBody: string;
  let body: RelayClaimBody;
  try {
    rawBody = await request.text();
    assertBodyWithinLimit(rawBody, declaredLength);
    body = JSON.parse(rawBody) as RelayClaimBody;
  } catch (cause) {
    const isTooLarge =
      cause instanceof Error && cause.message.includes("maximum allowed size");
    return NextResponse.json(
      {
        ok: false,
        error: isTooLarge ? cause.message : "Request body must be valid JSON.",
        errorName: isTooLarge ? "PAYLOAD_TOO_LARGE" : "INVALID_JSON",
        hint: isTooLarge
          ? "Reduce the JSON payload size and keep Merkle proof length <= 32."
          : "Send a valid JSON object containing orderId, batchId, secret or secretHash, and proof.",
      },
      { status: 400 },
    );
  }

  let orderId: Hex;
  let batchId: Hex;
  let unitId: Hex | null = null;
  let secretHash: Hex;
  let proof: Hex[];

  try {
    orderId = parseBytes32Field(body.orderId, "orderId");
    batchId = parseBytes32Field(body.batchId, "batchId");
    // NOTE: `unitId` is NOT passed to `EscrowSlashVault.confirmDeliveryWithScan`
    // because the contract binds `order.unitId` directly from on-chain storage.
    // If supplied by a caller, it is cross-checked against `order.unitId` below.
    if (body.unitId !== undefined && body.unitId !== null && body.unitId !== "") {
      unitId = parseBytes32Field(body.unitId, "unitId");
    }
    secretHash = deriveSecretHash({
      secret: typeof body.secret === "string" ? body.secret : undefined,
      secretHash: typeof body.secretHash === "string" ? body.secretHash : undefined,
    });
    proof = parseProofField(body.proof);
  } catch (cause) {
    return NextResponse.json(
      {
        ok: false,
        error: sanitizeErrorMessage(cause),
        errorName: "INVALID_ARGUMENT",
        hint: "Provide bytes32 hex IDs, a secret or secretHash, and a proof array of at most 32 bytes32 hashes.",
      },
      { status: 400 },
    );
  }

  let relayerPrivateKey: Hex;
  try {
    relayerPrivateKey = getRelayerPrivateKey();
  } catch (cause) {
    return NextResponse.json(
      {
        ok: false,
        error: sanitizeErrorMessage(cause),
        errorName: "RELAYER_NOT_CONFIGURED",
        hint: "Set RELAYER_PRIVATE_KEY in frontend/.env.local (or deployment environment variables) with a funded RELAYER_ROLE key.",
      },
      { status: 500 },
    );
  }

  try {
    const publicClient = getBaseSepoliaPublicClient();
    const { walletClient, account } = getWalletClientForKey(relayerPrivateKey);

    // Optional pre-check when caller supplies `unitId`: confirm it matches
    // the on-chain `order.unitId` bound at `createOrder` time.
    if (unitId) {
      const onChainOrder = (await publicClient.readContract({
        address: CONTRACTS.EscrowSlashVault.address,
        abi: CONTRACTS.EscrowSlashVault.abi,
        functionName: "getOrder",
        args: [orderId],
      })) as { unitId: Hex; createdAt: bigint };
      if (onChainOrder.createdAt > BigInt(0)) {
        const match = verifyOptionalUnitIdMatchesOrder(unitId, onChainOrder.unitId);
        if (!match.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: match.error,
              errorName: match.errorName,
              hint: match.hint,
            },
            { status: 400 },
          );
        }
      }
    }

    await publicClient.simulateContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "confirmDeliveryWithScan",
      args: [orderId, batchId, secretHash, proof],
      account,
    });

    // Only enforce & consume the per-orderId cooldown after ALL validation
    // (payload, unitId match, and dry-run simulation) succeeds, so malformed
    // or invalid attempts can never block a legitimate claim for 10s.
    const orderDecision = claimOrderCooldown.peek(orderId);
    if (!orderDecision.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: `Duplicate claim attempt for this orderId. Wait ${orderDecision.retryAfterSeconds}s before retrying.`,
          retryAfterSeconds: orderDecision.retryAfterSeconds,
        },
        {
          status: 429,
          headers: { "Retry-After": String(orderDecision.retryAfterSeconds) },
        },
      );
    }

    const txHash = await walletClient.writeContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "confirmDeliveryWithScan",
      args: [orderId, batchId, secretHash, proof],
      account,
    });
    claimOrderCooldown.consume(orderId);

    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    const events = decodeProofBinLogs(receipt.logs);

    let status: "VERIFIED_GENUINE" | "CLONE_DETECTED" | "COUNTERFEIT_DETECTED" | "CONFIRMED" =
      "CONFIRMED";
    if (events.some((e) => e.eventName === "CloneDetected")) {
      status = "CLONE_DETECTED";
    } else if (events.some((e) => e.eventName === "CounterfeitDetected")) {
      status = "COUNTERFEIT_DETECTED";
    } else if (events.some((e) => e.eventName === "UnitVerified" || e.eventName === "DeliveryVerified")) {
      status = "VERIFIED_GENUINE";
    }

    return NextResponse.json({
      ok: true,
      status,
      txHash,
      basescanUrl: basescanTxUrl(txHash),
      gasUsed: receipt.gasUsed.toString(),
      blockNumber: receipt.blockNumber.toString(),
      orderId,
      batchId,
      unitId,
      secretHash,
      events,
    });
  } catch (cause) {
    const classified = classifyContractError(cause, sanitizeErrorMessage);
    return NextResponse.json(
      {
        ok: false,
        error: classified.error,
        errorName: classified.errorName,
        hint: classified.hint,
      },
      { status: classified.httpStatus },
    );
  }
}
