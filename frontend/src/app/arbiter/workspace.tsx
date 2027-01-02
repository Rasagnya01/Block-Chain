"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ExternalLink,
  FileText,
  Gavel,
  Loader2,
  RefreshCw,
  Scale,
  Search,
  UploadCloud,
  Wallet,
} from "lucide-react";
import { formatUnits, type Hex } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { Button, PageHeading, Panel, StatusBadge } from "@/components/ui";
import { ContractLookupPanel } from "@/components/contract-lookup";
import { BASE_SEPOLIA_CHAIN_ID, normalizeBytes32Input } from "@/lib/chain-config";
import { classifyContractError } from "@/lib/contract-errors";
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

const DISPUTE_BOND_BPS = BigInt(500); // 5% anti-griefing bond matching EscrowSlashVault.sol
const BPS_DENOMINATOR = BigInt(10_000);

function ipfsGatewayLink(cid: string): string {
  const clean = cid.replace(/^ipfs:\/\//, "");
  return `https://ipfs.io/ipfs/${clean}`;
}

function formatUsdcClean(amount: bigint): string {
  const formatted = formatUnits(amount, 6);
  return formatted.includes(".") ? formatted.replace(/\.?0+$/, "") : formatted;
}

interface TxReceiptBanner {
  label: string;
  txHash: string;
  url: string;
  gasUsed: string;
}

export default function ArbiterWorkspace() {
  const { address, chainId, isConnected } = useAccount();
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();

  // Relayer status
  const [relayerConfigured, setRelayerConfigured] = useState<boolean | null>(null);

  // Active dispute voting state
  const [orderInput, setOrderInput] = useState("");
  const [loadedOrderId, setLoadedOrderId] = useState<Hex | null>(null);
  const [order, setOrder] = useState<OrderInfo | null>(null);
  const [dispute, setDispute] = useState<DisputeInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [voting, setVoting] = useState<"buyer" | "seller" | null>(null);
  const [useRelayer, setUseRelayer] = useState(false);
  const [error, setError] = useState("");
  const [errorHint, setErrorHint] = useState("");
  const [txResult, setTxResult] = useState<TxReceiptBanner | null>(null);

  // Open damage dispute state (connected buyer wallet)
  const [disputeOrderInput, setDisputeOrderInput] = useState("");
  const [disputeOrder, setDisputeOrder] = useState<{
    orderId: Hex;
    info: OrderInfo;
    requiredBond: bigint;
    allowance: bigint;
    balance: bigint;
  } | null>(null);
  const [evidenceNotes, setEvidenceNotes] = useState("");
  const [evidenceCidInput, setEvidenceCidInput] = useState("");
  const [checkingDisputeOrder, setCheckingDisputeOrder] = useState(false);
  const [approvingBond, setApprovingBond] = useState(false);
  const [openingDispute, setOpeningDispute] = useState(false);
  const [disputeError, setDisputeError] = useState("");
  const [disputeHint, setDisputeHint] = useState("");
  const [disputeTxResult, setDisputeTxResult] = useState<TxReceiptBanner | null>(null);
  const [pinnedPreview, setPinnedPreview] = useState<{ cid: string; uri: string; mode: string } | null>(null);

  // Pull-withdrawal state (both EscrowSlashVault & CustodyAttestor)
  const [pendingVault, setPendingVault] = useState<bigint>(BigInt(0));
  const [pendingCustody, setPendingCustody] = useState<bigint>(BigInt(0));
  const [usdcBalance, setUsdcBalance] = useState<bigint>(BigInt(0));
  const [loadingBalances, setLoadingBalances] = useState(false);
  const [withdrawingTarget, setWithdrawingTarget] = useState<"vault" | "custody" | null>(null);
  const [withdrawError, setWithdrawError] = useState("");
  const [withdrawTxResult, setWithdrawTxResult] = useState<TxReceiptBanner | null>(null);

  const isOnBaseSepolia = isConnected && chainId === BASE_SEPOLIA_CHAIN_ID;

  useEffect(() => {
    let mounted = true;
    fetch("/api/relay-claim")
      .then((res) => res.json())
      .then((data: { configured?: boolean }) => {
        if (!mounted) return;
        const configured = Boolean(data.configured);
        setRelayerConfigured(configured);
        if (!configured) setUseRelayer(false);
      })
      .catch(() => {
        if (mounted) {
          setRelayerConfigured(false);
          setUseRelayer(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const refreshWithdrawals = useCallback(async () => {
    if (!address || !publicClient) {
      setPendingVault(BigInt(0));
      setPendingCustody(BigInt(0));
      setUsdcBalance(BigInt(0));
      return;
    }
    setLoadingBalances(true);
    setWithdrawError("");
    try {
      const [vaultPending, custodyPending, walletUsdc] = await Promise.all([
        contractReads.getPendingWithdrawals("EscrowSlashVault", address),
        contractReads.getPendingWithdrawals("CustodyAttestor", address),
        publicClient.readContract({
          address: CONTRACTS.MockUSDC.address,
          abi: CONTRACTS.MockUSDC.abi,
          functionName: "balanceOf",
          args: [address],
        }) as Promise<bigint>,
      ]);
      setPendingVault(vaultPending);
      setPendingCustody(custodyPending);
      setUsdcBalance(walletUsdc);
    } catch (cause) {
      setWithdrawError(cause instanceof Error ? cause.message : "Failed to load withdrawal balances.");
    } finally {
      setLoadingBalances(false);
    }
  }, [address, publicClient]);

  useEffect(() => {
    if (!isConnected || !address || !publicClient) return;
    let active = true;
    Promise.all([
      contractReads.getPendingWithdrawals("EscrowSlashVault", address),
      contractReads.getPendingWithdrawals("CustodyAttestor", address),
      publicClient.readContract({
        address: CONTRACTS.MockUSDC.address,
        abi: CONTRACTS.MockUSDC.abi,
        functionName: "balanceOf",
        args: [address],
      }) as Promise<bigint>,
    ])
      .then(([vaultPending, custodyPending, walletUsdc]) => {
        if (!active) return;
        setPendingVault(vaultPending);
        setPendingCustody(custodyPending);
        setUsdcBalance(walletUsdc);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setWithdrawError(
          cause instanceof Error ? cause.message : "Failed to load withdrawal balances.",
        );
      });
    return () => {
      active = false;
    };
  }, [isConnected, address, publicClient]);

  const loadDispute = async (targetId: string) => {
    setLoading(true);
    setError("");
    setErrorHint("");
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
    setTxResult(null);
    void loadDispute(orderInput);
  };

  const castVote = async (favorBuyer: boolean) => {
    if (!loadedOrderId) return;
    setVoting(favorBuyer ? "buyer" : "seller");
    setError("");
    setErrorHint("");
    setTxResult(null);

    try {
      const usingRelayer = useRelayer || !isConnected || !address;
      if (usingRelayer) {
        if (relayerConfigured === false) {
          setError("Server relayer is not configured (RELAYER_PRIVATE_KEY is unset).");
          setErrorHint(
            "Connect a wallet holding ARBITER_ROLE on Base Sepolia (84532) to vote directly, or configure RELAYER_PRIVATE_KEY in frontend/.env.local / Vercel env vars.",
          );
          return;
        }
        const res = await fetch("/api/arbiter-vote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: loadedOrderId, favorBuyer }),
        });
        const data = (await res.json()) as {
          ok: boolean;
          error?: string;
          hint?: string;
          txHash?: string;
          basescanUrl?: string;
          gasUsed?: string;
        };
        if (!res.ok || !data.ok || !data.txHash) {
          const msg = data.error || "Relayer arbiter vote failed.";
          if (/RELAYER_PRIVATE_KEY/i.test(msg)) {
            setError("Server relayer key is missing on this deployment.");
            setErrorHint(
              "Set RELAYER_PRIVATE_KEY in frontend/.env.local (or Vercel Env Vars), or disable Relayer Demo Mode and vote with an ARBITER_ROLE wallet.",
            );
          } else if (/AccessControlUnauthorizedAccount|ARBITER_ROLE/i.test(msg)) {
            setError("Configured relayer account does not hold ARBITER_ROLE.");
            setErrorHint("Grant ARBITER_ROLE on EscrowSlashVault or vote using an authorized arbiter wallet.");
          } else if (/AlreadyVoted/i.test(msg)) {
            setError("This arbiter address has already voted on this dispute.");
            setErrorHint("Submit the second vote from a distinct ARBITER_ROLE wallet to reach 2-of-3 quorum.");
          } else {
            setError(msg);
            if (data.hint) setErrorHint(data.hint);
          }
          return;
        }
        setTxResult({
          label: "Vote confirmed",
          txHash: data.txHash,
          url: data.basescanUrl ?? `https://sepolia.basescan.org/tx/${data.txHash}`,
          gasUsed: data.gasUsed ?? "0",
        });
      } else {
        if (!isOnBaseSepolia) {
          setError("Switch your wallet to Base Sepolia (chain ID 84532) before voting.");
          setErrorHint("Wallet voting requires Base Sepolia testnet.");
          return;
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
          label: "Vote confirmed",
          txHash,
          url: `https://sepolia.basescan.org/tx/${txHash}`,
          gasUsed: receipt ? receipt.gasUsed.toString() : "confirmed",
        });
      }
      await loadDispute(loadedOrderId);
      await refreshWithdrawals();
    } catch (cause) {
      const classified = classifyContractError(cause);
      setError(classified.error);
      setErrorHint(classified.hint);
    } finally {
      setVoting(null);
    }
  };

  const handleLoadDisputeOrder = async (
    targetId: string,
    options?: { preserveTxResult?: boolean },
  ) => {
    setCheckingDisputeOrder(true);
    setDisputeError("");
    setDisputeHint("");
    if (!options?.preserveTxResult) {
      setDisputeTxResult(null);
    }
    try {
      const normalized = normalizeBytes32Input(targetId.trim(), "Order ID");
      const info = await contractReads.getOrder(normalized);
      if (info.createdAt === BigInt(0)) {
        throw new Error("No order found on Base Sepolia for that orderId.");
      }
      const requiredBond = (info.amount * DISPUTE_BOND_BPS) / BPS_DENOMINATOR;
      let allowance = BigInt(0);
      let balance = BigInt(0);
      if (address && publicClient) {
        [allowance, balance] = await Promise.all([
          publicClient.readContract({
            address: CONTRACTS.MockUSDC.address,
            abi: CONTRACTS.MockUSDC.abi,
            functionName: "allowance",
            args: [address, CONTRACTS.EscrowSlashVault.address],
          }) as Promise<bigint>,
          publicClient.readContract({
            address: CONTRACTS.MockUSDC.address,
            abi: CONTRACTS.MockUSDC.abi,
            functionName: "balanceOf",
            args: [address],
          }) as Promise<bigint>,
        ]);
      }
      setDisputeOrder({ orderId: normalized, info, requiredBond, allowance, balance });
    } catch (cause) {
      setDisputeOrder(null);
      setDisputeError(cause instanceof Error ? cause.message : "Could not load order.");
    } finally {
      setCheckingDisputeOrder(false);
    }
  };

  const handleApproveDisputeBond = async () => {
    if (!disputeOrder) return;
    if (!isConnected || !address) {
      setDisputeError("Connect the buyer wallet first to approve the 5% MockUSDC bond.");
      return;
    }
    if (!isOnBaseSepolia) {
      setDisputeError("Switch your wallet to Base Sepolia (chain ID 84532) before approving.");
      return;
    }
    setApprovingBond(true);
    setDisputeError("");
    setDisputeHint("");
    try {
      const txHash = await writeContractAsync({
        address: CONTRACTS.MockUSDC.address,
        abi: CONTRACTS.MockUSDC.abi,
        functionName: "approve",
        args: [CONTRACTS.EscrowSlashVault.address, disputeOrder.requiredBond],
      });
      const receipt = publicClient
        ? await publicClient.waitForTransactionReceipt({ hash: txHash })
        : null;
      setDisputeTxResult({
        label: `Approved ${formatUsdcClean(disputeOrder.requiredBond)} USDC bond`,
        txHash,
        url: `https://sepolia.basescan.org/tx/${txHash}`,
        gasUsed: receipt ? receipt.gasUsed.toString() : "confirmed",
      });
      await handleLoadDisputeOrder(disputeOrder.orderId, { preserveTxResult: true });
    } catch (cause) {
      const classified = classifyContractError(cause);
      setDisputeError(classified.error);
      setDisputeHint(classified.hint);
    } finally {
      setApprovingBond(false);
    }
  };

  const handleOpenDamageDispute = async () => {
    if (!disputeOrder) return;
    if (!isConnected || !address) {
      setDisputeError("Connect the buyer wallet to open a damage dispute.");
      return;
    }
    if (!isOnBaseSepolia) {
      setDisputeError("Switch your wallet to Base Sepolia (chain ID 84532) first.");
      return;
    }
    setOpeningDispute(true);
    setDisputeError("");
    setDisputeHint("");
    try {
      let cid = evidenceCidInput.trim();
      if (!cid) {
        const pinned = await pinEvidenceToIpfs({
          name: `damage-dispute-${disputeOrder.orderId.slice(0, 10)}.txt`,
          content:
            evidenceNotes.trim() ||
            `ProofBin damage dispute evidence for order ${disputeOrder.orderId}`,
        });
        cid = pinned.uri;
        setEvidenceCidInput(cid);
        setPinnedPreview({ cid: pinned.cid, uri: pinned.uri, mode: pinned.mode });
      }

      const txHash = await writeContractAsync({
        address: CONTRACTS.EscrowSlashVault.address,
        abi: CONTRACTS.EscrowSlashVault.abi,
        functionName: "openDamageDispute",
        args: [disputeOrder.orderId, cid],
      });
      const receipt = publicClient
        ? await publicClient.waitForTransactionReceipt({ hash: txHash })
        : null;
      setDisputeTxResult({
        label: "Damage dispute opened",
        txHash,
        url: `https://sepolia.basescan.org/tx/${txHash}`,
        gasUsed: receipt ? receipt.gasUsed.toString() : "confirmed",
      });
      setOrderInput(disputeOrder.orderId);
      await loadDispute(disputeOrder.orderId);
      await handleLoadDisputeOrder(disputeOrder.orderId, { preserveTxResult: true });
      await refreshWithdrawals();
    } catch (cause) {
      const classified = classifyContractError(cause);
      setDisputeError(classified.error);
      setDisputeHint(classified.hint);
    } finally {
      setOpeningDispute(false);
    }
  };

  const handleWithdraw = async (target: "vault" | "custody") => {
    if (!isConnected || !address) {
      setWithdrawError("Connect your wallet to withdraw pending MockUSDC.");
      return;
    }
    if (!isOnBaseSepolia) {
      setWithdrawError("Switch your wallet to Base Sepolia (chain ID 84532) to withdraw.");
      return;
    }
    setWithdrawingTarget(target);
    setWithdrawError("");
    setWithdrawTxResult(null);
    try {
      const contract = target === "vault" ? CONTRACTS.EscrowSlashVault : CONTRACTS.CustodyAttestor;
      const txHash = await writeContractAsync({
        address: contract.address,
        abi: contract.abi,
        functionName: "withdraw",
      });
      const receipt = publicClient
        ? await publicClient.waitForTransactionReceipt({ hash: txHash })
        : null;
      setWithdrawTxResult({
        label: `Withdrawn from ${target === "vault" ? "EscrowSlashVault" : "CustodyAttestor"}`,
        txHash,
        url: `https://sepolia.basescan.org/tx/${txHash}`,
        gasUsed: receipt ? receipt.gasUsed.toString() : "confirmed",
      });
      await refreshWithdrawals();
    } catch (cause) {
      const classified = classifyContractError(cause);
      setWithdrawError(`${classified.error}${classified.hint ? ` ${classified.hint}` : ""}`);
    } finally {
      setWithdrawingTarget(null);
    }
  };

  const handlePinPreview = async () => {
    setDisputeError("");
    try {
      const res = await pinEvidenceToIpfs({
        name: "unboxing-damage-evidence.txt",
        content: evidenceNotes.trim() || "ProofBin sample unboxing damage report",
      });
      setPinnedPreview({ cid: res.cid, uri: res.uri, mode: res.mode });
      setEvidenceCidInput(res.uri);
    } catch (cause) {
      setDisputeError(cause instanceof Error ? cause.message : "Could not generate evidence CID.");
    }
  };

  const isBuyerMatch =
    Boolean(address && disputeOrder) &&
    address!.toLowerCase() === disputeOrder!.info.buyer.toLowerCase();
  const needsBondApproval = Boolean(disputeOrder && disputeOrder.allowance < disputeOrder.requiredBond);
  const canOpenDispute = Boolean(
    disputeOrder &&
      isOnBaseSepolia &&
      isBuyerMatch &&
      disputeOrder.info.status === 2 &&
      !needsBondApproval &&
      disputeOrder.balance >= disputeOrder.requiredBond,
  );

  return (
    <>
      <PageHeading
        eyebrow="2-of-3 Physical-Damage Arbitration"
        title="Arbiter console"
        description="Open damage disputes with 5% anti-griefing bonds, cast 2-of-3 arbiter votes, and pull owed MockUSDC from EscrowSlashVault and CustodyAttestor."
        action={
          <StatusBadge
            status={
              isOnBaseSepolia && !useRelayer
                ? "Wallet Mode (84532)"
                : relayerConfigured
                  ? "Relayer Ready"
                  : "Relayer Key Unset"
            }
            tone={relayerConfigured === false && !isOnBaseSepolia ? "amber" : "cyan"}
          />
        }
      />

      {relayerConfigured === false && (
        <div
          role="note"
          className="mb-5 flex items-start gap-3 rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-4 py-3 text-xs text-amber-100/90"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-300" />
          <p>
            <span className="font-semibold text-amber-200">Relayer Demo Mode unavailable: </span>
            <code className="font-mono text-amber-200">RELAYER_PRIVATE_KEY</code> is not configured on this server. Connect an{" "}
            <code className="font-mono text-amber-200">ARBITER_ROLE</code> wallet on Base Sepolia to vote directly, or set{" "}
            <code className="font-mono text-amber-200">RELAYER_PRIVATE_KEY</code> in{" "}
            <code className="font-mono text-amber-200">frontend/.env.local</code> / Vercel Env Vars.
          </p>
        </div>
      )}

      <div className="mb-5">
        <ContractLookupPanel
          kind="dispute"
          subtitle="Read-only lookup for any order's dispute state directly from EscrowSlashVault."
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(340px,0.8fr)]">
        {/* LEFT: Active Dispute Voting */}
        <Panel
          title="Active Dispute Voting (EscrowSlashVault)"
          subtitle="Resolves automatically at 2-of-3 quorum votes"
          action={
            <label className="flex items-center gap-2 text-[11px] text-slate-400">
              <input
                type="checkbox"
                checked={useRelayer}
                disabled={relayerConfigured === false}
                onChange={(e) => setUseRelayer(e.target.checked)}
                className="accent-cyan-400"
              />
              {relayerConfigured === false ? "Relayer Unset" : "Use Relayer Demo Mode"}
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
              <div
                role="alert"
                className="space-y-1 rounded-lg border border-red-400/25 bg-red-400/[0.06] px-3 py-2.5 text-xs text-red-200"
              >
                <p className="font-medium">{error}</p>
                {errorHint && <p className="text-[11px] text-red-100/80">{errorHint}</p>}
              </div>
            )}

            {txResult && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2.5 text-xs text-emerald-200">
                <span>
                  {txResult.label} ({txResult.gasUsed} gas)
                </span>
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
                  <span className="break-all font-mono text-[11px] text-slate-300">{loadedOrderId}</span>
                  <StatusBadge
                    status={ORDER_STATUS_LABELS[order.status] ?? `STATUS ${order.status}`}
                    tone={order.status === 5 ? "amber" : order.status === 6 ? "green" : "cyan"}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">Order Escrow / Bond</p>
                    <p className="mt-1 font-mono text-sm text-white">
                      {formatUsdcClean(order.amount)} USDC order
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                      Reserve: {formatUsdcClean(order.reserveAmount)} USDC · 5% Bond:{" "}
                      {formatUsdcClean(dispute.antiGriefingBond)} USDC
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
                    Resolved in favor of:{" "}
                    {dispute.favorBuyer
                      ? "Buyer (refunded reserve + anti-griefing bond; seller bond slashed)"
                      : "Seller (receives reserve + forfeited 5% bond)"}
                    . Use the Pull-Withdrawal box to claim credited MockUSDC.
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

        {/* RIGHT: Pull-Withdrawals Box */}
        <Panel
          title="Pull-Withdrawal Center"
          subtitle="Claim owed MockUSDC from both contracts"
          action={
            <Button
              type="button"
              variant="secondary"
              disabled={!isConnected || loadingBalances}
              onClick={() => void refreshWithdrawals()}
            >
              <RefreshCw
                aria-hidden="true"
                className={`size-3.5 ${loadingBalances ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          }
        >
          <div className="space-y-3 p-5">
            {!isConnected || !address ? (
              <div className="flex items-start gap-2.5 rounded-lg border border-dashed border-white/[0.1] bg-white/[0.02] p-4 text-xs text-slate-400">
                <Wallet aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cyan-300" />
                <p>Connect your buyer, seller, or warehouse wallet to inspect and withdraw pending MockUSDC balances.</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#071016] px-3 py-2 text-[11px]">
                  <span className="text-slate-400">Wallet MockUSDC Balance</span>
                  <span className="font-mono font-semibold text-white">
                    {formatUsdcClean(usdcBalance)} USDC
                  </span>
                </div>

                <div className="rounded-lg border border-cyan-400/20 bg-cyan-400/[0.04] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-cyan-100">EscrowSlashVault</p>
                      <p className="text-[10px] text-slate-400">
                        Payouts, released reserves, order refunds &amp; dispute bonds
                      </p>
                    </div>
                    <span className="font-mono text-base font-semibold text-white">
                      {formatUsdcClean(pendingVault)} USDC
                    </span>
                  </div>
                  <Button
                    type="button"
                    className="mt-3 w-full"
                    disabled={pendingVault === BigInt(0) || !isOnBaseSepolia || withdrawingTarget !== null}
                    onClick={() => void handleWithdraw("vault")}
                  >
                    {withdrawingTarget === "vault" && (
                      <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                    )}
                    Withdraw from EscrowSlashVault
                  </Button>
                </div>

                <div className="rounded-lg border border-emerald-400/20 bg-emerald-400/[0.04] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-emerald-100">CustodyAttestor</p>
                      <p className="text-[10px] text-slate-400">
                        Slashed seller/warehouse bond compensation
                      </p>
                    </div>
                    <span className="font-mono text-base font-semibold text-white">
                      {formatUsdcClean(pendingCustody)} USDC
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    className="mt-3 w-full"
                    disabled={pendingCustody === BigInt(0) || !isOnBaseSepolia || withdrawingTarget !== null}
                    onClick={() => void handleWithdraw("custody")}
                  >
                    {withdrawingTarget === "custody" && (
                      <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                    )}
                    Withdraw from CustodyAttestor
                  </Button>
                </div>
              </>
            )}

            {withdrawError && (
              <div role="alert" className="rounded-lg border border-red-400/25 bg-red-400/[0.06] px-3 py-2 text-xs text-red-200">
                {withdrawError}
              </div>
            )}

            {withdrawTxResult && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2 text-xs text-emerald-200">
                <span>
                  {withdrawTxResult.label} ({withdrawTxResult.gasUsed} gas)
                </span>
                <a
                  href={withdrawTxResult.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] underline"
                >
                  BaseScan
                  <ExternalLink aria-hidden="true" className="size-3" />
                </a>
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* BOTTOM: Open Damage Dispute (Buyer Wallet) */}
      <div className="mt-5">
        <Panel
          title="Open Damage Dispute (Connected Buyer Wallet)"
          subtitle="Requires VERIFIED_IN_WINDOW order before returnDeadline + 5% MockUSDC anti-griefing bond"
          action={
            loadedOrderId ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setDisputeOrderInput(loadedOrderId);
                  void handleLoadDisputeOrder(loadedOrderId);
                }}
              >
                Use Loaded Order
              </Button>
            ) : undefined
          }
        >
          <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(280px,0.9fr)]">
            <div className="space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={disputeOrderInput}
                  onChange={(e) => setDisputeOrderInput(e.target.value)}
                  placeholder="Order ID in VERIFIED_IN_WINDOW (0x... 32 bytes)"
                  spellCheck={false}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-[11px] text-slate-200 outline-none focus:border-cyan-400/40"
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={checkingDisputeOrder}
                  onClick={() => void handleLoadDisputeOrder(disputeOrderInput)}
                >
                  {checkingDisputeOrder ? (
                    <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                  ) : (
                    <Search aria-hidden="true" className="size-3.5" />
                  )}
                  Check Order &amp; Bond
                </Button>
              </div>

              <textarea
                rows={3}
                value={evidenceNotes}
                onChange={(e) => setEvidenceNotes(e.target.value)}
                placeholder="Unboxing damage notes or photo hash metadata (auto-hashed to IPFS CID if CID field is blank)..."
                className="w-full rounded-lg border border-white/[0.08] bg-[#071016] p-3 text-xs text-slate-200 outline-none focus:border-cyan-400/40"
              />

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={evidenceCidInput}
                  onChange={(e) => setEvidenceCidInput(e.target.value)}
                  placeholder="Optional ipfs://bafy... CID"
                  spellCheck={false}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-[11px] text-slate-200 outline-none focus:border-cyan-400/40"
                />
                <Button type="button" variant="secondary" onClick={() => void handlePinPreview()}>
                  <UploadCloud aria-hidden="true" className="size-3.5" />
                  Generate CID
                </Button>
              </div>

              {pinnedPreview && (
                <div className="rounded-lg border border-amber-400/15 bg-amber-400/[0.04] px-3 py-2 text-[11px]">
                  <span className="font-semibold uppercase tracking-[0.1em] text-amber-200">
                    {pinnedPreview.mode}:{" "}
                  </span>
                  <code className="break-all font-mono text-amber-100">{pinnedPreview.uri}</code>
                </div>
              )}

              {disputeError && (
                <div
                  role="alert"
                  className="space-y-1 rounded-lg border border-red-400/25 bg-red-400/[0.06] px-3 py-2.5 text-xs text-red-200"
                >
                  <p className="font-medium">{disputeError}</p>
                  {disputeHint && <p className="text-[11px] text-red-100/80">{disputeHint}</p>}
                </div>
              )}

              {disputeTxResult && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2.5 text-xs text-emerald-200">
                  <span>
                    {disputeTxResult.label} ({disputeTxResult.gasUsed} gas)
                  </span>
                  <a
                    href={disputeTxResult.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] underline"
                  >
                    View on BaseScan
                    <ExternalLink aria-hidden="true" className="size-3" />
                  </a>
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between space-y-4 rounded-xl border border-white/[0.08] bg-[#071016] p-4">
              {disputeOrder ? (
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Order Status</span>
                    <StatusBadge
                      status={ORDER_STATUS_LABELS[disputeOrder.info.status] ?? `STATUS ${disputeOrder.info.status}`}
                      tone={disputeOrder.info.status === 2 ? "green" : "amber"}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-slate-400">Order Amount</span>
                    <span className="text-white">{formatUsdcClean(disputeOrder.info.amount)} USDC</span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-slate-400">5% Anti-Griefing Bond</span>
                    <span className="text-cyan-200">{formatUsdcClean(disputeOrder.requiredBond)} USDC</span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-slate-400">Vault Allowance</span>
                    <span className={needsBondApproval ? "text-amber-300" : "text-emerald-300"}>
                      {formatUsdcClean(disputeOrder.allowance)} USDC
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-slate-400">Buyer Match</span>
                    <span className={isBuyerMatch ? "text-emerald-300" : "text-red-300"}>
                      {isConnected ? (isBuyerMatch ? "Connected Buyer" : "Wrong Wallet") : "Not Connected"}
                    </span>
                  </div>
                  {disputeOrder.info.status !== 2 && (
                    <p className="pt-1 text-[11px] text-amber-200/90">
                      Only orders in VERIFIED_IN_WINDOW (2) status can open a damage dispute.
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Check an order ID to compute the exact 5% MockUSDC anti-griefing bond and verify your connected wallet&apos;s allowance.
                </p>
              )}

              <div className="space-y-2">
                {disputeOrder && needsBondApproval && (
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full"
                    disabled={!isOnBaseSepolia || !isBuyerMatch || approvingBond}
                    onClick={() => void handleApproveDisputeBond()}
                  >
                    {approvingBond && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                    Approve {formatUsdcClean(disputeOrder.requiredBond)} USDC Bond
                  </Button>
                )}
                <Button
                  type="button"
                  className="w-full"
                  disabled={!canOpenDispute || openingDispute}
                  onClick={() => void handleOpenDamageDispute()}
                >
                  {openingDispute ? (
                    <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                  ) : (
                    <Gavel aria-hidden="true" className="size-3.5" />
                  )}
                  Open Damage Dispute
                </Button>
              </div>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
