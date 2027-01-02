"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Html5Qrcode as Html5QrcodeInstance } from "html5-qrcode";
import {
  Camera,
  CheckCircle2,
  CircleHelp,
  ExternalLink,
  Keyboard,
  Loader2,
  LockKeyhole,
  ScanLine,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  StopCircle,
  Wallet,
} from "lucide-react";
import { formatUnits, parseUnits, type Hex } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { Button, DemoLabel, PageHeading, Panel, StatusBadge } from "@/components/ui";
import { ContractLookupPanel } from "@/components/contract-lookup";
import { WalletBalanceLookup } from "@/components/wallet-balance-lookup";
import { BASE_SEPOLIA_CHAIN_ID, normalizeBytes32Input } from "@/lib/chain-config";
import { classifyContractError } from "@/lib/contract-errors";
import { contractReads, type OrderInfo } from "@/lib/contract-reads";
import { CONTRACTS } from "@/lib/contracts";
import { verifyMerkleUnit, type MerkleUnit } from "@/lib/merkle";
import {
  buildApproveUsdcCall,
  buildCreateOrderCall,
  buildDepositSellerBondCall,
  buildFaucetCall,
  checkOrderPrerequisites,
  generateOrderId,
  getOrderWalletRoleGuard,
  type OrderPrerequisitesResult,
} from "@/lib/order-creation";
import type { DecodedProofBinEvent } from "@/lib/relayer";

type LiveScanResult = {
  outcome: "valid" | "invalid" | "unknown";
  unitId: string;
  batchId: string;
  seller: string;
  warehouseId: string;
  binId: string;
  custodyStatus: number;
  binStatus: number;
  reason: string;
};

interface ClaimResponse {
  ok: boolean;
  status?: "VERIFIED_GENUINE" | "CLONE_DETECTED" | "COUNTERFEIT_DETECTED" | "CONFIRMED";
  txHash?: string;
  basescanUrl?: string;
  gasUsed?: string;
  blockNumber?: string;
  events?: DecodedProofBinEvent[];
  error?: string;
  errorName?: string | null;
  hint?: string;
}

const ORDER_STATUS_LABELS = [
  "NONE",
  "LOCKED",
  "VERIFIED_IN_WINDOW",
  "COMPLETED",
  "REFUNDED_SLASHED",
  "DISPUTED",
  "RESOLVED",
];

function formatUsdcClean(amount: bigint): string {
  const formatted = formatUnits(amount, 6);
  return formatted.includes(".") ? formatted.replace(/\.?0+$/, "") : formatted;
}

function parseMerkleUnit(value: string): MerkleUnit | null {
  try {
    const payload: unknown = JSON.parse(value);
    if (typeof payload !== "object" || payload === null) return null;
    const record = payload as Record<string, unknown>;
    if (
      typeof record.batchId !== "string" ||
      typeof record.unitId !== "string" ||
      typeof record.secret !== "string" ||
      typeof record.secretHash !== "string" ||
      !Array.isArray(record.proof) ||
      !record.proof.every((item) => typeof item === "string")
    ) {
      return null;
    }
    return {
      batchId: record.batchId as `0x${string}`,
      unitId: record.unitId as `0x${string}`,
      secret: record.secret as `0x${string}`,
      secretHash: record.secretHash as `0x${string}`,
      proof: record.proof as MerkleUnit["proof"],
    };
  } catch {
    return null;
  }
}

function parseUsdcInput(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) return null;
  try {
    const parsed = parseUnits(trimmed, 6);
    return parsed > BigInt(0) ? parsed : null;
  } catch {
    return null;
  }
}

export default function BuyerWorkspace() {
  const { address, chainId, isConnected } = useAccount();
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();

  const isOnBaseSepolia = isConnected && chainId === BASE_SEPOLIA_CHAIN_ID;

  // Scanner & Merkle verification state
  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualValue, setManualValue] = useState("");
  const [verifiedUnit, setVerifiedUnit] = useState<MerkleUnit | null>(null);
  const [liveScanResult, setLiveScanResult] = useState<LiveScanResult | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState("Camera is off until you choose Start camera.");
  const [cameraError, setCameraError] = useState("");
  const scannerRef = useRef<Html5QrcodeInstance | null>(null);

  // Order lookup & live creation state
  const [orderIdInput, setOrderIdInput] = useState("");
  const [boundOrderId, setBoundOrderId] = useState<Hex | null>(null);
  const [boundOrder, setBoundOrder] = useState<OrderInfo | null>(null);
  const [orderAmountInput, setOrderAmountInput] = useState("100");
  const [prereqs, setPrereqs] = useState<OrderPrerequisitesResult | null>(null);
  const [orderBusy, setOrderBusy] = useState<string>("");
  const [orderError, setOrderError] = useState("");
  const [orderHint, setOrderHint] = useState("");
  const [orderTxBanner, setOrderTxBanner] = useState<{ label: string; txHash: string; url: string } | null>(null);

  // Explicit gasless claim state
  const [claimConfirmed, setClaimConfirmed] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [claimResult, setClaimResult] = useState<ClaimResponse | null>(null);
  const [claimError, setClaimError] = useState<{ error: string; errorName?: string | null; hint?: string } | null>(null);

  const stopCamera = async () => {
    const scanner = scannerRef.current;
    scannerRef.current = null;
    if (scanner && scanner.isScanning) {
      try {
        await scanner.stop();
      } catch {
        setCameraError("The camera could not be stopped cleanly. Close the tab to release camera access.");
      }
    }
    setCameraActive(false);
    setCameraStatus("Camera is off.");
  };

  useEffect(() => {
    return () => {
      const scanner = scannerRef.current;
      scannerRef.current = null;
      if (scanner?.isScanning) {
        void scanner.stop().catch(() => undefined);
      }
    };
  }, []);

  const verifyLiveValue = async (value: string) => {
    setCameraError("");
    setIsVerifying(true);
    setLiveScanResult(null);
    setVerifiedUnit(null);
    setPrereqs(null);
    setClaimResult(null);
    setClaimError(null);
    setClaimConfirmed(false);

    try {
      const unit = parseMerkleUnit(value);
      if (!unit) {
        throw new Error("Invalid QR. Expected a complete ProofBin JSON payload (batchId, unitId, secret, secretHash, proof).");
      }

      setVerifiedUnit(unit);
      const batch = await contractReads.getBatch(unit.batchId);

      if (!batch.exists) {
        setLiveScanResult({
          outcome: "unknown",
          unitId: unit.unitId,
          batchId: unit.batchId,
          seller: "",
          warehouseId: "",
          binId: "",
          custodyStatus: 0,
          binStatus: 0,
          reason: "This batch is not registered on Base Sepolia.",
        });
        return;
      }

      const proofValid = await verifyMerkleUnit(unit, batch.merkleRoot);
      if (!proofValid) {
        setLiveScanResult({
          outcome: "invalid",
          unitId: unit.unitId,
          batchId: unit.batchId,
          seller: "",
          warehouseId: "",
          binId: "",
          custodyStatus: 0,
          binStatus: 0,
          reason: "The QR secret or Merkle proof is invalid.",
        });
        return;
      }

      const custody = await contractReads.getUnitCustody(unit.unitId);
      if (custody.batchId.toLowerCase() !== unit.batchId.toLowerCase()) {
        setLiveScanResult({
          outcome: "invalid",
          unitId: unit.unitId,
          batchId: unit.batchId,
          seller: custody.seller,
          warehouseId: custody.warehouseId,
          binId: custody.binId,
          custodyStatus: custody.status,
          binStatus: -1,
          reason: "On-chain custody does not match this batch.",
        });
        return;
      }

      if (custody.status !== 1) {
        setLiveScanResult({
          outcome: "invalid",
          unitId: unit.unitId,
          batchId: unit.batchId,
          seller: custody.seller,
          warehouseId: custody.warehouseId,
          binId: custody.binId,
          custodyStatus: custody.status,
          binStatus: -1,
          reason: "Product is not currently recorded inside an active warehouse bin.",
        });
        return;
      }

      const binStatus = await contractReads.getBinStatus(custody.binId);
      const valid = binStatus === 0;
      setLiveScanResult({
        outcome: valid ? "valid" : "invalid",
        unitId: unit.unitId,
        batchId: unit.batchId,
        seller: custody.seller,
        warehouseId: custody.warehouseId,
        binId: custody.binId,
        custodyStatus: custody.status,
        binStatus,
        reason: valid
          ? "QR proof, batch registration, and active warehouse custody verified on Base Sepolia."
          : "The warehouse bin holding this unit is quarantined.",
      });
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : "Live verification failed.");
    } finally {
      setIsVerifying(false);
    }
  };

  const startCamera = async () => {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is unavailable here. Use manual input instead.");
      setCameraStatus("Camera API unavailable.");
      return;
    }
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      const scanner = new Html5Qrcode("proofbin-qr-reader", false);
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          void verifyLiveValue(decodedText);
          void stopCamera();
        },
        () => undefined,
      );
      setCameraActive(true);
      setCameraStatus("Camera active. Align an inner QR seal with the frame.");
    } catch {
      setCameraError("Camera permission was denied or no camera is available. Use manual input.");
      setCameraStatus("Camera could not be started.");
      setCameraActive(false);
      scannerRef.current = null;
    }
  };

  const submitManual = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void verifyLiveValue(manualValue);
  };

  const lookupExistingOrder = async (targetId: string, preserveTx = false) => {
    setOrderBusy("lookup");
    setOrderError("");
    setOrderHint("");
    if (!preserveTx) setOrderTxBanner(null);
    setClaimConfirmed(false);
    try {
      const normalized = normalizeBytes32Input(targetId.trim(), "Order ID");
      const info = await contractReads.getOrder(normalized);
      if (info.createdAt === BigInt(0)) {
        throw new Error("No order found on Base Sepolia for that orderId.");
      }
      setBoundOrderId(normalized);
      setBoundOrder(info);
    } catch (cause) {
      setBoundOrderId(null);
      setBoundOrder(null);
      setOrderError(cause instanceof Error ? cause.message : "Failed to load order.");
    } finally {
      setOrderBusy("");
    }
  };

  const refreshPrereqs = async (preserveTx = false) => {
    setOrderError("");
    setOrderHint("");
    if (!preserveTx) setOrderTxBanner(null);
    if (!publicClient || !isConnected || !address) {
      setOrderError("Connect a wallet on Base Sepolia (84532) to check order prerequisites.");
      return;
    }
    if (!liveScanResult?.unitId || !liveScanResult.seller) {
      setOrderError("Verify a product QR payload first so unitId and seller are loaded from CustodyAttestor.");
      return;
    }
    const orderAmount = parseUsdcInput(orderAmountInput);
    if (!orderAmount) {
      setOrderError("Enter a valid positive USDC amount (up to 6 decimals).");
      return;
    }
    setOrderBusy("prereqs");
    try {
      const result = await checkOrderPrerequisites(publicClient, {
        buyer: address,
        seller: liveScanResult.seller,
        unitId: liveScanResult.unitId,
        orderAmount,
      });
      setPrereqs(result);
    } catch (cause) {
      const classified = classifyContractError(cause);
      setOrderError(classified.error);
      setOrderHint(classified.hint);
    } finally {
      setOrderBusy("");
    }
  };

  const executeOrderWrite = async (
    busyKey: string,
    label: string,
    fn: () => Promise<Hex>,
    onDone?: (txHash: Hex) => Promise<void>,
  ) => {
    if (!isOnBaseSepolia) {
      setOrderError("Switch your wallet to Base Sepolia (chain ID 84532) before sending transactions.");
      return;
    }
    setOrderBusy(busyKey);
    setOrderError("");
    setOrderHint("");
    try {
      const txHash = await fn();
      if (publicClient) {
        await publicClient.waitForTransactionReceipt({ hash: txHash });
      }
      setOrderTxBanner({
        label,
        txHash,
        url: `https://sepolia.basescan.org/tx/${txHash}`,
      });
      if (onDone) await onDone(txHash);
    } catch (cause) {
      const classified = classifyContractError(cause);
      setOrderError(classified.error);
      setOrderHint(classified.hint);
    } finally {
      setOrderBusy("");
    }
  };

  const handleMintFaucet = () => {
    const orderAmount = parseUsdcInput(orderAmountInput) ?? BigInt(100) * BigInt(10 ** 6);
    const mintAmount = orderAmount > BigInt(1000) * BigInt(10 ** 6) ? orderAmount : BigInt(1000) * BigInt(10 ** 6);
    void executeOrderWrite(
      "faucet",
      `Minted ${formatUsdcClean(mintAmount)} MockUSDC`,
      async () => writeContractAsync(buildFaucetCall(mintAmount)),
      async () => refreshPrereqs(true),
    );
  };

  const handleApproveSellerBond = () => {
    if (!prereqs) return;
    const needed = prereqs.requiredSellerBond - prereqs.sellerBondBalance;
    const amount = needed > BigInt(0) ? needed : prereqs.requiredSellerBond;
    void executeOrderWrite(
      "approveBond",
      `Approved ${formatUsdcClean(amount)} USDC for CustodyAttestor`,
      async () => writeContractAsync(buildApproveUsdcCall(amount, CONTRACTS.CustodyAttestor.address)),
      async () => refreshPrereqs(true),
    );
  };

  const handleDepositSellerBond = () => {
    if (!prereqs) return;
    const needed = prereqs.requiredSellerBond - prereqs.sellerBondBalance;
    const amount = needed > BigInt(0) ? needed : prereqs.requiredSellerBond;
    void executeOrderWrite(
      "depositBond",
      `Deposited ${formatUsdcClean(amount)} USDC seller bond`,
      async () => writeContractAsync(buildDepositSellerBondCall(amount)),
      async () => refreshPrereqs(true),
    );
  };

  const handleApproveVault = () => {
    const orderAmount = parseUsdcInput(orderAmountInput);
    if (!orderAmount) return;
    void executeOrderWrite(
      "approveVault",
      `Approved ${formatUsdcClean(orderAmount)} USDC for EscrowSlashVault`,
      async () => writeContractAsync(buildApproveUsdcCall(orderAmount)),
      async () => refreshPrereqs(true),
    );
  };

  const handleCreateOrder = () => {
    if (!address || !liveScanResult?.unitId || !liveScanResult.seller) return;
    const orderAmount = parseUsdcInput(orderAmountInput);
    if (!orderAmount) return;
    const newOrderId = generateOrderId(liveScanResult.unitId, address);
    void executeOrderWrite(
      "createOrder",
      `Order created (${formatUsdcClean(orderAmount)} USDC locked)`,
      async () =>
        writeContractAsync(
          buildCreateOrderCall({
            orderId: newOrderId,
            unitId: liveScanResult.unitId,
            seller: liveScanResult.seller,
            amountUsdc6: orderAmount,
          }),
        ),
      async () => {
        setOrderIdInput(newOrderId);
        await lookupExistingOrder(newOrderId, true);
        await refreshPrereqs(true);
      },
    );
  };

  const handleSubmitGaslessClaim = async () => {
    if (!verifiedUnit || !boundOrderId || !claimConfirmed) return;
    setClaiming(true);
    setClaimResult(null);
    setClaimError(null);
    try {
      const res = await fetch("/api/relay-claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: boundOrderId,
          batchId: verifiedUnit.batchId,
          unitId: verifiedUnit.unitId,
          secret: verifiedUnit.secret,
          proof: verifiedUnit.proof,
        }),
      });
      const data = (await res.json()) as ClaimResponse;
      if (!res.ok || !data.ok) {
        setClaimError({
          error: data.error || `Gasless claim rejected (HTTP ${res.status}).`,
          errorName: data.errorName,
          hint: data.hint,
        });
        return;
      }
      setClaimResult(data);
      await lookupExistingOrder(boundOrderId, true);
    } catch (cause) {
      setClaimError({
        error: cause instanceof Error ? cause.message : "Network error submitting gasless claim.",
        hint: "Ensure the Next.js server is running with RELAYER_PRIVATE_KEY configured.",
      });
    } finally {
      setClaiming(false);
    }
  };

  const walletGuard = getOrderWalletRoleGuard(
    address,
    liveScanResult?.seller,
    prereqs?.hasSufficientSellerBond ?? true,
  );

  return (
    <>
      <PageHeading
        eyebrow="Buyer verification / inner seal"
        title="Verify, lock escrow, and claim gaslessly"
        description="Scan an inner QR payload, bind or create a live Base Sepolia order, and execute a gasless split-secret claim via POST /api/relay-claim."
        action={<DemoLabel>Live Base Sepolia</DemoLabel>}
      />

      <div className="mb-5 grid gap-5 xl:grid-cols-2">
        <ContractLookupPanel
          kind="order"
          subtitle="Read an actual order and its dispute state by bytes32 order ID."
        />
        <WalletBalanceLookup />
      </div>

      {/* STEP 1: QR Scan + Verification Result */}
      <div className="grid gap-5 xl:grid-cols-[minmax(300px,.78fr)_minmax(0,1.22fr)]">
        <Panel title="1. Inner QR scanner" subtitle="Camera is opt-in · manual JSON input always available">
          <div className="p-5">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={mode === "camera"}
                onClick={() => setMode("camera")}
                className={`flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border px-3 text-xs ${
                  mode === "camera"
                    ? "border-cyan-400/30 bg-cyan-400/[0.09] text-cyan-100"
                    : "border-white/[0.08] text-slate-400"
                }`}
              >
                <Camera aria-hidden="true" className="size-3.5" />
                Camera
              </button>
              <button
                type="button"
                aria-pressed={mode === "manual"}
                onClick={() => {
                  void stopCamera();
                  setMode("manual");
                }}
                className={`flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border px-3 text-xs ${
                  mode === "manual"
                    ? "border-cyan-400/30 bg-cyan-400/[0.09] text-cyan-100"
                    : "border-white/[0.08] text-slate-400"
                }`}
              >
                <Keyboard aria-hidden="true" className="size-3.5" />
                Manual entry
              </button>
            </div>

            {mode === "camera" ? (
              <div className="mt-4">
                <div className="relative grid aspect-[4/3] min-h-[220px] place-items-center overflow-hidden rounded-xl border border-cyan-400/15 bg-[#050b0f]">
                  <div id="proofbin-qr-reader" className="h-full w-full" />
                  {!cameraActive && (
                    <div className="pointer-events-none absolute inset-0 grid place-items-center">
                      <div className="text-center">
                        <span className="mx-auto grid size-12 place-items-center rounded-full border border-cyan-400/20 bg-cyan-400/[0.06] text-cyan-300">
                          <ScanLine aria-hidden="true" className="size-5" />
                        </span>
                        <p className="mt-3 text-xs text-slate-300">Inner seal camera preview</p>
                        <p className="mt-1 text-[10px] text-slate-600">Camera permission requested only after opt-in</p>
                      </div>
                    </div>
                  )}
                </div>
                <p aria-live="polite" className="mt-3 text-[10px] leading-5 text-slate-500">
                  {cameraStatus}
                </p>
                <button
                  type="button"
                  onClick={cameraActive ? () => void stopCamera() : () => void startCamera()}
                  className={`mt-3 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold ${
                    cameraActive
                      ? "border-red-400/20 bg-red-400/[0.06] text-red-200"
                      : "border-white/[0.1] bg-white/[0.03] text-slate-200 hover:bg-white/[0.07]"
                  }`}
                >
                  {cameraActive ? <StopCircle aria-hidden="true" className="size-4" /> : <Camera aria-hidden="true" className="size-4" />}
                  {cameraActive ? "Stop camera" : "Start camera"}
                </button>
              </div>
            ) : (
              <form className="mt-4" onSubmit={submitManual}>
                <label htmlFor="manual-seal" className="mb-2 block text-xs font-medium text-slate-400">
                  Complete inner QR payload (JSON)
                </label>
                <textarea
                  id="manual-seal"
                  rows={5}
                  value={manualValue}
                  onChange={(event) => setManualValue(event.target.value)}
                  placeholder='{"batchId":"0x...","unitId":"0x...","secret":"0x...","secretHash":"0x...","proof":["0x..."]}'
                  className="w-full resize-y rounded-lg border border-white/[0.08] bg-[#071016] px-3 py-3 font-mono text-[11px] leading-5 text-slate-200 outline-none focus:border-cyan-400/40"
                  autoComplete="off"
                />
                <p className="mt-2 text-[10px] leading-4 text-slate-600">
                  Paste the complete QR JSON payload containing batchId, unitId, secret, secretHash, and Merkle proof.
                </p>
                <button
                  type="submit"
                  className="mt-4 min-h-10 w-full rounded-lg bg-cyan-300 px-4 text-xs font-semibold text-[#071016] hover:bg-cyan-200"
                >
                  Verify against Base Sepolia
                </button>
              </form>
            )}

            {cameraError && (
              <p role="alert" className="mt-3 rounded-md border border-amber-400/15 bg-amber-400/[0.04] px-3 py-2 text-xs leading-5 text-amber-200">
                {cameraError}
              </p>
            )}
          </div>
        </Panel>

        <Panel
          title="Verification result"
          subtitle="Live batch, Merkle proof, and warehouse custody checks"
          action={<DemoLabel>{isVerifying ? "VERIFYING..." : "BASE SEPOLIA"}</DemoLabel>}
        >
          <div className="p-5">
            {isVerifying ? (
              <div className="grid min-h-56 place-items-center rounded-xl border border-dashed border-white/[0.08] p-6 text-center">
                <div>
                  <span className="mx-auto grid size-11 place-items-center rounded-full border border-cyan-400/20 bg-cyan-400/[0.06] text-cyan-300">
                    <ShieldCheck className="size-5 animate-pulse" />
                  </span>
                  <p className="mt-3 text-sm font-medium text-slate-200">Checking Base Sepolia...</p>
                  <p className="mt-1 text-xs text-slate-500">Validating batch registration, Merkle proof, and custody.</p>
                </div>
              </div>
            ) : liveScanResult ? (
              <div
                className={`rounded-xl border p-5 ${
                  liveScanResult.outcome === "valid"
                    ? "border-emerald-400/15 bg-emerald-400/[0.045]"
                    : liveScanResult.outcome === "invalid"
                      ? "border-red-400/15 bg-red-400/[0.045]"
                      : "border-amber-400/15 bg-amber-400/[0.045]"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/[0.04] text-slate-200">
                      {liveScanResult.outcome === "valid" ? (
                        <CheckCircle2 className="size-5 text-emerald-300" />
                      ) : liveScanResult.outcome === "invalid" ? (
                        <ShieldAlert className="size-5 text-red-300" />
                      ) : (
                        <CircleHelp className="size-5 text-amber-300" />
                      )}
                    </span>
                    <div>
                      <StatusBadge
                        status={
                          liveScanResult.outcome === "valid"
                            ? "Verified on-chain"
                            : liveScanResult.outcome === "invalid"
                              ? "Verification failed"
                              : "Unknown batch"
                        }
                        tone={
                          liveScanResult.outcome === "valid"
                            ? "green"
                            : liveScanResult.outcome === "invalid"
                              ? "red"
                              : "amber"
                        }
                      />
                      <h2 className="mt-2 text-lg font-semibold text-slate-100">
                        {liveScanResult.outcome === "valid"
                          ? "Product checks passed"
                          : liveScanResult.outcome === "invalid"
                            ? "Product verification failed"
                            : "Batch not registered"}
                      </h2>
                      <p className="mt-1 text-xs leading-5 text-slate-400">{liveScanResult.reason}</p>
                    </div>
                  </div>
                  <DemoLabel>LIVE READ</DemoLabel>
                </div>

                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  {[
                    ["Unit ID", liveScanResult.unitId],
                    ["Batch ID", liveScanResult.batchId],
                    ["Seller", liveScanResult.seller || "Unavailable"],
                    ["Warehouse", liveScanResult.warehouseId || "Unavailable"],
                    ["Bin", liveScanResult.binId || "Unavailable"],
                    [
                      "Custody status",
                      ["NONE", "IN BIN", "SETTLED", "QUARANTINED"][liveScanResult.custodyStatus] ?? "UNKNOWN",
                    ],
                    [
                      "Bin status",
                      liveScanResult.binStatus === 0
                        ? "ACTIVE"
                        : liveScanResult.binStatus === 1
                          ? "QUARANTINED"
                          : "UNAVAILABLE",
                    ],
                  ].map(([label, value]) => (
                    <div key={label} className="min-w-0 rounded-lg border border-white/[0.06] bg-black/10 p-3">
                      <p className="text-[10px] text-slate-500">{label}</p>
                      <p className="mt-2 break-all text-xs font-medium text-slate-300">{value}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid min-h-56 place-items-center rounded-xl border border-dashed border-white/[0.08] bg-white/[0.01] p-6 text-center">
                <div>
                  <span className="mx-auto grid size-11 place-items-center rounded-lg border border-white/[0.07] bg-white/[0.025] text-slate-500">
                    <ShieldCheck className="size-5" />
                  </span>
                  <p className="mt-3 text-sm font-medium text-slate-200">Awaiting product scan</p>
                  <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
                    Scan a ProofBin inner QR or paste its complete JSON payload to verify batch registration, Merkle proof, and warehouse custody.
                  </p>
                </div>
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* STEP 2 & 3: Live Order Creation / Lookup + Gasless Claim */}
      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.08fr)_minmax(340px,0.92fr)]">
        <Panel
          title="2. Order escrow (lookup or create live)"
          subtitle="Check prerequisites via EscrowSlashVault & CustodyAttestor before locking MockUSDC"
          action={
            <StatusBadge
              status={boundOrder ? ORDER_STATUS_LABELS[boundOrder.status] ?? `STATUS ${boundOrder.status}` : "NO ORDER BOUND"}
              tone={boundOrder?.status === 1 ? "cyan" : boundOrder?.status === 2 || boundOrder?.status === 3 ? "green" : boundOrder?.status === 4 ? "red" : "amber"}
            />
          }
        >
          <div className="space-y-4 p-5">
            {/* Existing Order Lookup */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void lookupExistingOrder(orderIdInput);
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <input
                value={orderIdInput}
                onChange={(e) => setOrderIdInput(e.target.value)}
                placeholder="Existing Order ID (0x... 32 bytes)"
                spellCheck={false}
                className="h-10 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-[11px] text-slate-200 outline-none focus:border-cyan-400/40"
              />
              <Button type="submit" variant="secondary" disabled={orderBusy === "lookup"}>
                {orderBusy === "lookup" ? (
                  <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
                ) : (
                  <Search aria-hidden="true" className="size-3.5" />
                )}
                Load Order
              </Button>
            </form>

            {/* Create Live Order */}
            <div className="rounded-xl border border-white/[0.07] bg-[#071016] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-200">Create new order for scanned unit</p>
                {!isConnected && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-amber-200">
                    <Wallet aria-hidden="true" className="size-3" />
                    Connect buyer wallet
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={orderAmountInput}
                  onChange={(e) => setOrderAmountInput(e.target.value)}
                  placeholder="Amount in USDC (e.g. 100)"
                  className="h-10 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#0b1821] px-3 font-mono text-xs text-slate-200 outline-none focus:border-cyan-400/40"
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={orderBusy !== "" || !liveScanResult?.unitId}
                  onClick={() => void refreshPrereqs()}
                >
                  {orderBusy === "prereqs" && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                  Check Prerequisites
                </Button>
              </div>

              {prereqs && (
                <div className="space-y-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3 text-xs">
                  <div className="grid gap-2 sm:grid-cols-2 font-mono text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Buyer USDC:</span>
                      <span className="text-white">{formatUsdcClean(prereqs.buyerUsdcBalance)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Vault Allowance:</span>
                      <span className={prereqs.needsApprove ? "text-amber-300" : "text-emerald-300"}>
                        {formatUsdcClean(prereqs.buyerAllowance)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Seller Tier:</span>
                      <span className="text-cyan-200">
                        {prereqs.sellerTier} ({Number(prereqs.sellerBondBps) / 100}%)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Seller Bond:</span>
                      <span className={prereqs.hasSufficientSellerBond ? "text-emerald-300" : "text-red-300"}>
                        {formatUsdcClean(prereqs.sellerBondBalance)} / {formatUsdcClean(prereqs.requiredSellerBond)}
                      </span>
                    </div>
                  </div>

                  {prereqs.blockers.length > 0 && (
                    <ul className="space-y-1 rounded border border-amber-400/20 bg-amber-400/[0.04] px-3 py-2 text-[11px] text-amber-100">
                      {prereqs.blockers.map((b) => (
                        <li key={b}>• {b}</li>
                      ))}
                    </ul>
                  )}

                  {walletGuard.bondInstruction && (
                    <p
                      role="note"
                      className="rounded border border-cyan-400/20 bg-cyan-400/[0.05] px-3 py-2 text-[11px] leading-5 text-cyan-100"
                    >
                      {walletGuard.bondInstruction}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={!isOnBaseSepolia || orderBusy !== ""}
                      onClick={handleMintFaucet}
                    >
                      {orderBusy === "faucet" && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                      Mint MockUSDC
                    </Button>
                    {!prereqs.hasSufficientSellerBond && (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={!isOnBaseSepolia || !walletGuard.canDepositSellerBond || orderBusy !== ""}
                          onClick={handleApproveSellerBond}
                        >
                          {orderBusy === "approveBond" && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                          Approve CustodyAttestor
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={!isOnBaseSepolia || !walletGuard.canDepositSellerBond || orderBusy !== ""}
                          onClick={handleDepositSellerBond}
                        >
                          {orderBusy === "depositBond" && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                          Deposit Seller Bond
                        </Button>
                      </>
                    )}
                    {prereqs.needsApprove && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={!isOnBaseSepolia || !walletGuard.canCreateOrder || orderBusy !== ""}
                        onClick={handleApproveVault}
                      >
                        {orderBusy === "approveVault" && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                        Approve EscrowSlashVault
                      </Button>
                    )}
                    <Button
                      type="button"
                      disabled={!isOnBaseSepolia || !walletGuard.canCreateOrder || !prereqs.ready || orderBusy !== ""}
                      onClick={handleCreateOrder}
                    >
                      {orderBusy === "createOrder" && <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />}
                      Create Live Order
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {boundOrder && boundOrderId && (
              <div className="rounded-lg border border-cyan-400/20 bg-cyan-400/[0.04] p-3 text-[11px] font-mono space-y-1">
                <p className="break-all text-cyan-100">Bound Order: {boundOrderId}</p>
                <p className="break-all text-slate-400">Unit: {boundOrder.unitId}</p>
                <p className="text-slate-300">
                  Amount: {formatUsdcClean(boundOrder.amount)} USDC · Instant Paid: {formatUsdcClean(boundOrder.instantPaid)} · Reserve: {formatUsdcClean(boundOrder.reserveAmount)}
                </p>
              </div>
            )}

            {orderError && (
              <div role="alert" className="space-y-1 rounded-lg border border-red-400/25 bg-red-400/[0.06] px-3 py-2.5 text-xs text-red-200">
                <p className="font-medium">{orderError}</p>
                {orderHint && <p className="text-[11px] text-red-100/80">{orderHint}</p>}
              </div>
            )}

            {orderTxBanner && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] px-3 py-2.5 text-xs text-emerald-200">
                <span>{orderTxBanner.label}</span>
                <a
                  href={orderTxBanner.url}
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
        </Panel>

        {/* STEP 3: Explicit Confirmation -> Live Gasless Claim */}
        <Panel
          title="3. Gasless claim (POST /api/relay-claim)"
          subtitle="Zero buyer gas · relayer submits confirmDeliveryWithScan on Base Sepolia"
          action={<StatusBadge status="RELAYER_ROLE" tone="cyan" />}
        >
          <div className="space-y-4 p-5">
            {verifiedUnit && boundOrderId && boundOrder ? (
              <>
                <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#071016] p-4 font-mono text-[10px] text-slate-300">
                  <p className="break-all">orderId: {boundOrderId}</p>
                  <p className="break-all">batchId: {verifiedUnit.batchId}</p>
                  <p className="break-all">unitId: {verifiedUnit.unitId}</p>
                  <p className="text-slate-400">proof length: {verifiedUnit.proof.length} hashes</p>
                </div>

                <label className="flex items-start gap-2.5 rounded-lg border border-white/[0.07] bg-white/[0.02] p-3 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={claimConfirmed}
                    onChange={(e) => setClaimConfirmed(e.target.checked)}
                    className="mt-0.5 accent-cyan-400"
                  />
                  <span>
                    I confirm submitting this split-secret Merkle proof to Base Sepolia via{" "}
                    <code className="font-mono text-cyan-200">/api/relay-claim</code>. Genuine units trigger an 80/20 (or 90/10 TRUSTED) split; clones/counterfeits trigger refund, slash, and bin quarantine.
                  </span>
                </label>

                <Button
                  type="button"
                  className="w-full"
                  disabled={!claimConfirmed || claiming || boundOrder.status !== 1}
                  onClick={() => void handleSubmitGaslessClaim()}
                >
                  {claiming ? (
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  ) : (
                    <Send aria-hidden="true" className="size-4" />
                  )}
                  {boundOrder.status !== 1
                    ? `Order is ${ORDER_STATUS_LABELS[boundOrder.status] ?? boundOrder.status} (needs LOCKED)`
                    : claiming
                      ? "Submitting via gasless relayer…"
                      : "Confirm & Submit Gasless Claim"}
                </Button>
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-white/[0.08] px-4 py-8 text-center text-xs text-slate-500">
                Complete Step 1 (verify inner QR payload) and Step 2 (bind or create a LOCKED order) to unlock gasless claiming.
              </div>
            )}

            {claimError && (
              <div role="alert" className="space-y-1 rounded-lg border border-red-400/25 bg-red-400/[0.06] px-3 py-2.5 text-xs text-red-200">
                <p className="font-semibold">
                  {claimError.errorName ? `${claimError.errorName}: ` : ""}
                  {claimError.error}
                </p>
                {claimError.hint && <p className="text-[11px] text-red-100/80">{claimError.hint}</p>}
              </div>
            )}

            {claimResult && (() => {
              const status = claimResult.status ?? "CONFIRMED";
              const isGenuine = status === "VERIFIED_GENUINE";
              const isConfirmedOnly = status === "CONFIRMED";
              const isClone = status === "CLONE_DETECTED";
              const cardClasses = isGenuine
                ? "border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-100"
                : isConfirmedOnly
                  ? "border-cyan-400/25 bg-cyan-400/[0.06] text-cyan-100"
                  : isClone
                    ? "border-amber-400/30 bg-amber-400/[0.06] text-amber-100"
                    : "border-red-400/30 bg-red-400/[0.06] text-red-100";
              const badgeStatus = isGenuine
                ? "VERIFIED_GENUINE"
                : isConfirmedOnly
                  ? "Transaction Confirmed On-Chain"
                  : isClone
                    ? "CLONE_DETECTED"
                    : "COUNTERFEIT_DETECTED";
              const badgeTone = isGenuine
                ? "green"
                : isConfirmedOnly
                  ? "cyan"
                  : isClone
                    ? "amber"
                    : "red";
              const description = isGenuine
                ? "Verified genuine on-chain. Instant payout (80% STANDARD / 90% TRUSTED) credited to seller; reserve unlocks after the 60s return window."
                : isConfirmedOnly
                  ? "Transaction confirmed on Base Sepolia. Inspect the BaseScan receipt and decoded events below for the exact contract outcome."
                  : isClone
                    ? "Cloned secret detected. Buyer refunded 100%, rogue seller bond slashed, and warehouse bin quarantined."
                    : "Counterfeit proof detected (invalid Merkle proof). Buyer refunded 100%, seller bond slashed, and warehouse bin quarantined.";

              return (
                <div className={`space-y-3 rounded-xl border p-4 text-xs ${cardClasses}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <StatusBadge status={badgeStatus} tone={badgeTone} />
                    {claimResult.basescanUrl && (
                      <a
                        href={claimResult.basescanUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] underline"
                      >
                        BaseScan Receipt
                        <ExternalLink aria-hidden="true" className="size-3" />
                      </a>
                    )}
                  </div>
                  <p>{description}</p>
                  {claimResult.gasUsed && (
                    <p className="font-mono text-[10px] opacity-80">
                      Block {claimResult.blockNumber} · {Number(claimResult.gasUsed).toLocaleString()} gas
                    </p>
                  )}
                  {claimResult.events && claimResult.events.length > 0 && (
                    <p className="font-mono text-[10px] opacity-80">
                      Events: {claimResult.events.map((e) => e.eventName).join(", ")}
                    </p>
                  )}
                </div>
              );
            })()}
          </div>
        </Panel>
      </div>

      {/* Live Protocol Economics & Privacy Boundaries */}
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Panel title="Live escrow split economics" subtitle="Enforced on-chain by EscrowSlashVault.sol (Base Sepolia)">
          <div className="p-5">
            <div className="flex h-3 overflow-hidden rounded-full bg-white/[0.05]" role="img" aria-label="Standard escrow split: 80 percent seller instant release and 20 percent return-window reserve">
              <div className="w-[80%] bg-cyan-300" />
              <div className="w-[20%] bg-amber-300" />
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-cyan-400/10 bg-cyan-400/[0.04] p-3">
                <p className="text-[10px] uppercase tracking-[0.1em] text-slate-500">Seller instant release</p>
                <p className="mt-1 text-xl font-semibold text-cyan-200">80% <span className="text-xs font-normal text-slate-400">(90% TRUSTED)</span></p>
              </div>
              <div className="rounded-lg border border-amber-400/10 bg-amber-400/[0.04] p-3">
                <p className="text-[10px] uppercase tracking-[0.1em] text-slate-500">Return-window reserve</p>
                <p className="mt-1 text-xl font-semibold text-amber-200">20% <span className="text-xs font-normal text-slate-400">(60s demo)</span></p>
              </div>
            </div>
            <p className="mt-3 text-[10px] leading-5 text-slate-400">
              All payouts, refunds, and slash compensations settle via pull-over-push <code className="font-mono text-cyan-200">withdraw()</code> on EscrowSlashVault and CustodyAttestor.
            </p>
          </div>
        </Panel>

        <Panel title="On-chain vs off-chain privacy model" subtitle="Zero PII committed to Base Sepolia">
          <div className="grid grid-cols-2 divide-x divide-white/[0.07] p-5">
            <div className="pr-4">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-200">
                <ShieldCheck aria-hidden="true" className="size-3.5" />
                On-chain (Base Sepolia)
              </div>
              <ul className="mt-3 space-y-2 text-[11px] leading-5 text-slate-400">
                <li>Batch Merkle root</li>
                <li>One-time secretHash nullifier</li>
                <li>Warehouse bin &amp; custody status</li>
                <li>Encrypted IPFS evidence CID</li>
              </ul>
            </div>
            <div className="pl-4">
              <div className="flex items-center gap-2 text-xs font-medium text-amber-200">
                <LockKeyhole aria-hidden="true" className="size-3.5" />
                Kept off-chain
              </div>
              <ul className="mt-3 space-y-2 text-[11px] leading-5 text-slate-400">
                <li>Buyer identity and contact</li>
                <li>Raw inner seal secret</li>
                <li>Unencrypted manifest contents</li>
                <li>Unencrypted dispute photos</li>
              </ul>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
