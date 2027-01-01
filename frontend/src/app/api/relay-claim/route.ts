import { NextResponse } from "next/server";
import type { Hex } from "viem";
import { BYTES32_PATTERN } from "@/lib/chain-config";
import { classifyContractError } from "@/lib/contract-errors";
import { CONTRACTS } from "@/lib/contracts";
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

interface RelayClaimBody {
  orderId?: unknown;
  batchId?: unknown;
  unitId?: unknown;
  secret?: unknown;
  secretHash?: unknown;
  proof?: unknown;
}

function parseBytes32(value: unknown, field: string): Hex {
  if (typeof value !== "string" || !BYTES32_PATTERN.test(value.trim())) {
    throw new Error(`${field} must be a 32-byte hex string (0x followed by 64 hex characters).`);
  }
  return value.trim().toLowerCase() as Hex;
}

function parseProof(value: unknown): Hex[] {
  if (!Array.isArray(value)) {
    throw new Error("proof must be an array of bytes32 hex strings.");
  }
  return value.map((item, idx) => parseBytes32(item, `proof[${idx}]`));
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
  let body: RelayClaimBody;
  try {
    body = (await request.json()) as RelayClaimBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  let orderId: Hex;
  let batchId: Hex;
  let unitId: Hex | null = null;
  let secretHash: Hex;
  let proof: Hex[];

  try {
    orderId = parseBytes32(body.orderId, "orderId");
    batchId = parseBytes32(body.batchId, "batchId");
    if (body.unitId !== undefined && body.unitId !== null && body.unitId !== "") {
      unitId = parseBytes32(body.unitId, "unitId");
    }
    secretHash = deriveSecretHash({
      secret: typeof body.secret === "string" ? body.secret : undefined,
      secretHash: typeof body.secretHash === "string" ? body.secretHash : undefined,
    });
    proof = parseProof(body.proof);
  } catch (cause) {
    return NextResponse.json(
      { ok: false, error: sanitizeErrorMessage(cause) },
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

    await publicClient.simulateContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "confirmDeliveryWithScan",
      args: [orderId, batchId, secretHash, proof],
      account,
    });

    const txHash = await walletClient.writeContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "confirmDeliveryWithScan",
      args: [orderId, batchId, secretHash, proof],
      account,
    });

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
