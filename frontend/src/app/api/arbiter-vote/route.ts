import { NextResponse } from "next/server";
import type { Hex } from "viem";
import { BYTES32_PATTERN } from "@/lib/chain-config";
import { CONTRACTS } from "@/lib/contracts";
import {
  basescanTxUrl,
  decodeProofBinLogs,
  getBaseSepoliaPublicClient,
  getRelayerPrivateKey,
  getWalletClientForKey,
  sanitizeErrorMessage,
} from "@/lib/relayer";

export async function POST(request: Request) {
  let body: { orderId?: unknown; favorBuyer?: unknown };
  try {
    body = (await request.json()) as { orderId?: unknown; favorBuyer?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  if (typeof body.orderId !== "string" || !BYTES32_PATTERN.test(body.orderId.trim())) {
    return NextResponse.json(
      { ok: false, error: "orderId must be a 32-byte hex value." },
      { status: 400 },
    );
  }
  if (typeof body.favorBuyer !== "boolean") {
    return NextResponse.json(
      { ok: false, error: "favorBuyer must be a boolean." },
      { status: 400 },
    );
  }

  let relayerPk: Hex;
  try {
    relayerPk = getRelayerPrivateKey();
  } catch (cause) {
    return NextResponse.json(
      { ok: false, error: sanitizeErrorMessage(cause) },
      { status: 500 },
    );
  }

  const orderId = body.orderId.trim().toLowerCase() as Hex;

  try {
    const publicClient = getBaseSepoliaPublicClient();
    const { walletClient, account } = getWalletClientForKey(relayerPk);

    const txHash = await walletClient.writeContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "voteOnDispute",
      args: [orderId, body.favorBuyer],
      account,
    });

    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    const events = decodeProofBinLogs(receipt.logs);

    return NextResponse.json({
      ok: true,
      txHash,
      basescanUrl: basescanTxUrl(txHash),
      gasUsed: receipt.gasUsed.toString(),
      blockNumber: receipt.blockNumber.toString(),
      events,
    });
  } catch (cause) {
    return NextResponse.json(
      { ok: false, error: sanitizeErrorMessage(cause) },
      { status: 500 },
    );
  }
}
