"use client";

import { useState, type FormEvent } from "react";
import {
  ExternalLink,
  FileText,
  Loader2,
  Scale,
  Search,
  UploadCloud,
} from "lucide-react";
import { formatUnits, type Hex } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { Button, PageHeading, Panel, StatusBadge } from "@/components/ui";
import { ContractLookupPanel } from "@/components/contract-lookup";
import { BASE_SEPOLIA_CHAIN_ID, normalizeBytes32Input } from "@/lib/chain-config";
import { contractReads, type DisputeInfo, type OrderInfo } from "@/lib/contract-reads";
import { CONTRACTS } from "@/lib/contracts";
import { pinEvidenceToIpfs } from "@/lib/ipfs";

const ORDER_STATUS_LABELS = [
  "NONE",
  "LOCKED",
  "VERIFIED_IN_WINDOW",
  "COMPLETED",
  "REFUNDED_SLASHED",
  "DISPUTED",
  "RESOLVED",
];

function ipfsGatewayLink(cid: string): string {
  const clean = cid.replace(/^ipfs:\/\//, "");
  return `https://ipfs.io/ipfs/${clean}`;
}

export default function ArbiterWorkspace() {
  const { address, chainId, isConnected } = useAccount();
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();

  const [orderInput, setOrderInput] = useState("");
  const [loadedOrderId, setLoadedOrderId] = useState<Hex | null>(null);
  const [order, setOrder] = useState<OrderInfo | null>(null);
  const [dispute, setDispute] = useState<DisputeInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [voting, setVoting] = useState<"buyer" | "seller" | null>(null);
  const [useRelayer, setUseRelayer] = useState(false);
  const [error, setError] = useState("");
  const [txResult, setTxResult] = useState<{ txHash: string; url: string; gasUsed: string } | null>(null);

  const [evidenceText, setEvidenceText] = useState("");
  const [pinnedPreview, setPinnedPreview] = useState<{ cid: string; uri: string; mode: string } | null>(null);

  const loadDispute = async (targetId: string) => {
    setLoading(true);
    setError("");
    setTxResult(null);
    try {
      const normalized = normalizeBytes32Input(targetId.trim(), "Order ID");
      const [orderData, disputeData] = await Promise.all([
        contractReads.getOrder(normalized),
        contractReads.getDispute(normalized),
      ]);
      if (orderData.createdAt === BigInt(0)) {
        throw new Error("No order found on Base Sepolia for that orderId.");
      }
      setLoadedOrderId(normalized);
      setOrder(orderData);
      setDispute(disputeData);
    } catch (cause) {
      setOrder(null);
      setDispute(null);
      setLoadedOrderId(null);
      setError(cause instanceof Error ? cause.message : "Failed to read order dispute.");
    } finally {
      setLoading(false);
    }
  };

  const handleLoadSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void loadDispute(orderInput);
  };

  const castVote = async (favorBuyer: boolean) => {
    if (!loadedOrderId) return;
    setVoting(favorBuyer ? "buyer" : "seller");
    setError("");
    setTxResult(null);
    try {
      if (useRelayer || !isConnected || !address) {
        const res = await fetch("/api/arbiter-vote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: loadedOrderId, favorBuyer }),
        });
        const data = (await res.json()) as {
          ok: boolean;
          error?: string;
          txHash?: string;
          basescanUrl?: string;
          gasUsed?: string;
        };
        if (!res.ok || !data.ok || !data.txHash) {
          throw new Error(data.error || "Relayer arbiter vote failed.");
        }
        setTxResult({
          txHash: data.txHash,
          url: data.basescanUrl ?? `https://sepolia.basescan.org/tx/${data.txHash}`,
          gasUsed: data.gasUsed ?? "0",
        });
      } else {
        if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
          throw new Error("Switch your wallet to Base Sepolia (chain ID 84532) before voting.");
        }
        const txHash = await writeContractAsync({
          address: CONTRACTS.EscrowSlashVault.address,
          abi: CONTRACTS.EscrowSlashVault.abi,
          functionName: "voteOnDispute",
          args: [loadedOrderId, favorBuyer],
        });
        const receipt = publicClient
          ? await publicClient.waitForTransactionReceipt({ hash: txHash })
          : null;
        setTxResult({
          txHash,
          url: `https://sepolia.basescan.org/tx/${txHash}`,
          gasUsed: receipt ? receipt.gasUsed.toString() : "confirmed",
        });
      }
      await loadDispute(loadedOrderId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Vote transaction failed.");
    } finally {
      setVoting(null);
    }
  };

  const handlePinPreview = async () => {
    setError("");
    try {
      const res = await pinEvidenceToIpfs({
        name: "unboxing-damage-evidence.txt",
        content: evidenceText.trim() || "ProofBin sample unboxing damage report",
      });
      setPinnedPreview({ cid: res.cid, uri: res.uri, mode: res.mode });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate evidence CID.");
    }
  };

  return (
    <>
      <PageHeading
        eyebrow="2-of-3 Physical-Damage Arbitration"
        title="Arbiter console"
        description="Inspect live disputed orders, review IPFS unboxing evidence CIDs, and cast on-chain voteOnDispute(orderId, favorBuyer) votes on Base Sepolia."
        action={
          <StatusBadge
            status={isConnected && chainId === BASE_SEPOLIA_CHAIN_ID && !useRelayer ? "Wallet Arbiter" : "Relayer Demo Mode"}
            tone="cyan"
          />
        }
      />

      <div className="mb-5">
        <ContractLookupPanel
          kind="dispute"
          subtitle="Read-only lookup for any order's dispute state directly from EscrowSlashVault."
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
        <Panel
          title="Active Dispute Voting (EscrowSlashVault)"
          subtitle="Resolves automatically at 2-of-3 quorum votes"
          action={
            <label className="flex items-center gap-2 text-[11px] text-slate-400">
              <input
                type="checkbox"
                checked={useRelayer}
                onChange={(e) => setUseRelayer(e.target.checked)}
                className="accent-cyan-400"
              />
              Use Relayer Demo Mode
            </label>
          }
        >
          <div className="space-y-4 p-5">
            <form onSubmit={handleLoadSubmit} className="flex flex-col gap-2 sm:flex-row">
              <input
                value={orderInput}
                onChange={(e) => setOrderInput(e.target.value)}
                placeholder="Disputed Order ID (0x... 32 bytes)"
                spellCheck={false}
                className="h-10 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-[11px] text-slate-200 outline-none focus:border-cyan-400/40"
              />
              <Button type="submit" disabled={loading}>
                {loading ? (
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <Search aria-hidden="true" className="size-3.5" />
                )}
                Load Dispute
              </Button>
            </form>

            {error && (
              <div role="alert" className="rounded-lg border border-red-400/20 bg-red-400/[0.06] px-3 py-2.5 text-xs text-red-200">
                {error}
              </div>
            )}

            {txResult && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2.5 text-xs text-emerald-200">
                <span>Vote confirmed ({txResult.gasUsed} gas)</span>
                <a
                  href={txResult.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] underline"
                >
                  View on BaseScan
                  <ExternalLink aria-hidden="true" className="size-3" />
                </a>
              </div>
            )}

            {order && dispute ? (
              <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#071016] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-slate-300">{loadedOrderId}</span>
                  <StatusBadge
                    status={ORDER_STATUS_LABELS[order.status] ?? `STATUS ${order.status}`}
                    tone={order.status === 5 ? "amber" : order.status === 6 ? "green" : "cyan"}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">Order Escrow / Bond</p>
                    <p className="mt-1 font-mono text-sm text-white">
                      {formatUnits(order.amount, 6)} USDC order
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                      Reserve: {formatUnits(order.reserveAmount, 6)} USDC · 5% Bond: {formatUnits(dispute.antiGriefingBond, 6)} USDC
                    </p>
                  </div>

                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-slate-500">
                      <FileText aria-hidden="true" className="size-3 text-cyan-300" />
                      IPFS Evidence CID
                    </p>
                    {dispute.ipfsEvidenceCid ? (
                      <a
                        href={ipfsGatewayLink(dispute.ipfsEvidenceCid)}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-flex items-center gap-1 break-all font-mono text-[11px] text-cyan-200 underline"
                      >
                        {dispute.ipfsEvidenceCid}
                        <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
                      </a>
                    ) : (
                      <p className="mt-1 text-xs text-slate-500">No active dispute evidence submitted.</p>
                    )}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-cyan-400/15 bg-cyan-400/[0.04] p-3">
                    <p className="text-[10px] text-cyan-200">Votes Favor Buyer</p>
                    <p className="mt-1 font-mono text-2xl font-semibold text-white">
                      {dispute.votesForBuyer} <span className="text-xs text-slate-400">/ 2 quorum</span>
                    </p>
                  </div>
                  <div className="rounded-lg border border-amber-400/15 bg-amber-400/[0.04] p-3">
                    <p className="text-[10px] text-amber-200">Votes Favor Seller</p>
                    <p className="mt-1 font-mono text-2xl font-semibold text-white">
                      {dispute.votesForSeller} <span className="text-xs text-slate-400">/ 2 quorum</span>
                    </p>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Button
                    type="button"
                    disabled={order.status !== 5 || dispute.resolved || voting !== null}
                    onClick={() => void castVote(true)}
                  >
                    {voting === "buyer" ? (
                      <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                    ) : (
                      <Scale aria-hidden="true" className="size-3.5" />
                    )}
                    Vote Favor Buyer
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={order.status !== 5 || dispute.resolved || voting !== null}
                    onClick={() => void castVote(false)}
                  >
                    {voting === "seller" ? (
                      <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                    ) : (
                      <Scale aria-hidden="true" className="size-3.5" />
                    )}
                    Vote Favor Seller
                  </Button>
                </div>

                {dispute.resolved && (
                  <p className="text-xs font-medium text-emerald-200">
                    Resolved in favor of: {dispute.favorBuyer ? "Buyer (refunded reserve + anti-griefing bond)" : "Seller (receives reserve + forfeited 5% bond)"}.
                  </p>
                )}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-white/[0.08] px-4 py-8 text-center text-xs text-slate-500">
                Enter an on-chain Order ID above to load its escrow amounts, IPFS evidence CID, and 2-of-3 arbiter vote tally.
              </p>
            )}
          </div>
        </Panel>

        <Panel
          title="IPFS Evidence Hasher"
          subtitle="Pinata JWT or deterministic SHA-256 CIDv1 fallback"
        >
          <div className="space-y-3 p-5">
            <textarea
              rows={4}
              value={evidenceText}
              onChange={(e) => setEvidenceText(e.target.value)}
              placeholder="Paste unboxing damage notes or photo hash metadata..."
              className="w-full rounded-lg border border-white/[0.08] bg-[#071016] p-3 text-xs text-slate-200 outline-none focus:border-cyan-400/40"
            />
            <Button type="button" variant="secondary" onClick={() => void handlePinPreview()} className="w-full">
              <UploadCloud aria-hidden="true" className="size-3.5" />
              Generate Deterministic IPFS CID
            </Button>
            {pinnedPreview && (
              <div className="rounded-lg border border-amber-400/15 bg-amber-400/[0.04] p-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-amber-200">
                  Mode: {pinnedPreview.mode}
                </p>
                <code className="mt-1 block break-all font-mono text-[10px] text-amber-100">
                  {pinnedPreview.uri}
                </code>
              </div>
            )}
          </div>
        </Panel>
      </div>
    </>
  );
}
