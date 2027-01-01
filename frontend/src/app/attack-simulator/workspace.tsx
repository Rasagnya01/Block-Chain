"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Store,
  Zap,
} from "lucide-react";
import { formatUnits } from "viem";
import demoTxsJson from "../../../../contracts/deployments/demo-txs.json";
import { Button, PageHeading, Panel, StatusBadge } from "@/components/ui";
import type { DecodedProofBinEvent } from "@/lib/relayer";

type DemoStepName =
  | "setup-batch"
  | "intake-genuine"
  | "intake-rogue"
  | "buyer1-genuine"
  | "buyer2-clone-attack";

interface SimTx {
  step: string;
  label: string;
  contract: string;
  txHash: string;
  basescanUrl: string;
  gasUsed: string;
  blockNumber: string;
  events?: DecodedProofBinEvent[];
}

interface DemoState {
  runLabel: string;
  batchId: string;
  warehouseId: string;
  binId: string;
  genuineUnitId: string;
  rogueUnitId: string;
  genuineOrderId: string;
  rogueOrderId: string;
  sharedSecretHash: string;
  merkleRoot: string;
  proofForGenuine: string[];
  proofForRogue: string[];
  genuineSeller: string;
  rogueSeller: string;
  buyer: string;
  timestamp: string;
  rogueBondBeforeUsdc: string;
  rogueBondAfterUsdc: string | null;
  binStatus: "ACTIVE" | "QUARANTINED";
  genuineBrandTrustScore: string;
}

const STEP_SEQUENCE: Array<{ id: DemoStepName; title: string; summary: string }> = [
  { id: "setup-batch", title: "1. Register 10k-unit batch", summary: "Commit 1 Merkle root in BatchRegistry & verify seller bonds." },
  { id: "intake-genuine", title: "2. Blind intake (genuine)", summary: "Warehouse signs EIP-712 intake for Genuine Brand unit into Bin #402." },
  { id: "intake-rogue", title: "3. Blind intake (rogue clone)", summary: "Rogue seller injects cloned QR unit into shared Bin #402." },
  { id: "buyer1-genuine", title: "4. Buyer #1 gasless scan", summary: "VERIFIED_GENUINE -> 80/20 instant vs return-window split." },
  { id: "buyer2-clone-attack", title: "5. Buyer #2 clone attack", summary: "CloneDetected -> 100% refund, rogue bond slash, Bin #402 quarantined." },
];

const PRESEEDED_TXS: SimTx[] = demoTxsJson.lifecycle.map((item) => ({
  step: item.step,
  label: item.step,
  contract: item.contract,
  txHash: item.txHash,
  basescanUrl: item.explorerUrl,
  gasUsed: String(item.gasUsed),
  blockNumber: String(item.blockNumber),
}));

function shortHash(hash: string): string {
  return hash.length > 14 ? `${hash.slice(0, 8)}…${hash.slice(-6)}` : hash;
}

function formatUsdcRaw(raw: string | number | boolean | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === false || raw === true) return null;
  try {
    const formatted = formatUnits(BigInt(String(raw)), 6);
    return formatted.includes(".") ? formatted.replace(/\.?0+$/, "") : formatted;
  } catch {
    return null;
  }
}

function findLatestEvent(
  txs: readonly SimTx[],
  eventName: string,
): DecodedProofBinEvent | null {
  for (let i = txs.length - 1; i >= 0; i -= 1) {
    const events = txs[i].events;
    if (!events) continue;
    for (let j = events.length - 1; j >= 0; j -= 1) {
      if (events[j].eventName === eventName) return events[j];
    }
  }
  return null;
}

export default function AttackWorkspace() {
  const [relayerConfigured, setRelayerConfigured] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"live" | "replay">("replay");
  const [busy, setBusy] = useState(false);
  const [activeAction, setActiveAction] = useState<string>("");
  const [error, setError] = useState("");

  const [stepIndex, setStepIndex] = useState(0);
  const [demoState, setDemoState] = useState<DemoState | null>(null);
  const [liveTxs, setLiveTxs] = useState<SimTx[]>([]);
  const [replayIndex, setReplayIndex] = useState(PRESEEDED_TXS.length);

  useEffect(() => {
    let mounted = true;
    fetch("/api/relay-demo")
      .then((res) => res.json())
      .then((data: { configured?: boolean }) => {
        if (!mounted) return;
        const configured = Boolean(data.configured);
        setRelayerConfigured(configured);
        if (configured) setMode("live");
      })
      .catch(() => {
        if (mounted) setRelayerConfigured(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const isQuarantined =
    mode === "live" ? demoState?.binStatus === "QUARANTINED" : replayIndex >= PRESEEDED_TXS.length;

  const hasGenuineScan =
    mode === "live"
      ? stepIndex >= 4
      : replayIndex >= PRESEEDED_TXS.length - 1;

  const hasRogueIntake =
    mode === "live"
      ? stepIndex >= 3
      : replayIndex >= 5;

  const visibleTxs = useMemo(
    () => (mode === "live" ? liveTxs : PRESEEDED_TXS.slice(0, replayIndex)),
    [mode, liveTxs, replayIndex],
  );

  const slashMetrics = useMemo(() => {
    const sellerSlashedEvent = findLatestEvent(visibleTxs, "SellerSlashed");
    const fraudEvent = findLatestEvent(visibleTxs, "FraudSlashTriggered");
    const slashedFromEvent = formatUsdcRaw(sellerSlashedEvent?.args.sellerSlashAmount);
    const compFromEvent =
      formatUsdcRaw(sellerSlashedEvent?.args.totalCompensation) ?? slashedFromEvent;
    const refundFromEvent = formatUsdcRaw(fraudEvent?.args.refundAmount);
    return {
      slashedUsdc: slashedFromEvent,
      compensationUsdc: compFromEvent,
      refundUsdc: refundFromEvent,
    };
  }, [visibleTxs]);

  const rogueBondBefore = mode === "live" ? Number(demoState?.rogueBondBeforeUsdc ?? 500) : 500;
  // CustodyAttestor.freezeBinAndSlash deducts `sellerSlash` (NOT `totalCompensation`,
  // which may also include `whSlash` when binFraudCount >= warehouseSlashThreshold).
  const parsedSellerSlashNum =
    slashMetrics.slashedUsdc !== null ? Number(slashMetrics.slashedUsdc) : null;
  const rogueBondAfter =
    mode === "live"
      ? demoState?.rogueBondAfterUsdc !== null && demoState?.rogueBondAfterUsdc !== undefined
        ? Number(demoState.rogueBondAfterUsdc)
        : isQuarantined && parsedSellerSlashNum !== null
          ? Math.max(0, rogueBondBefore - parsedSellerSlashNum)
          : rogueBondBefore
      : isQuarantined
        ? 480
        : 500;
  const bondPct = rogueBondBefore > 0 ? Math.max(0, Math.min(100, (rogueBondAfter / rogueBondBefore) * 100)) : 100;

  const isReplayData = mode === "replay";
  const displaySlashed =
    mode === "live"
      ? slashMetrics.slashedUsdc ??
        (isQuarantined ? String(Math.max(0, rogueBondBefore - rogueBondAfter)) : null)
      : "20";
  const displayComp = mode === "live" ? slashMetrics.compensationUsdc ?? displaySlashed : "20";
  const displayRefund = mode === "live" ? slashMetrics.refundUsdc ?? "100" : "100";

  const runLiveStep = async (step: DemoStepName | "full-simulation") => {
    setBusy(true);
    setError("");
    setActiveAction(step);
    try {
      const res = await fetch("/api/relay-demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step,
          state: step === "setup-batch" || step === "full-simulation" ? undefined : demoState,
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        error?: string;
        state?: DemoState;
        transactions?: SimTx[];
      };
      if (!res.ok || !data.ok || !data.state) {
        throw new Error(data.error || "Live Base Sepolia simulation request failed.");
      }

      setMode("live");
      setDemoState(data.state);
      if (step === "full-simulation") {
        setLiveTxs(data.transactions ?? []);
        setStepIndex(STEP_SEQUENCE.length);
      } else {
        setLiveTxs((prev) => [...prev, ...(data.transactions ?? [])]);
        const nextIdx = STEP_SEQUENCE.findIndex((s) => s.id === step) + 1;
        setStepIndex(nextIdx);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Simulation request failed.");
    } finally {
      setBusy(false);
      setActiveAction("");
    }
  };

  const resetAll = () => {
    setError("");
    if (mode === "live") {
      setStepIndex(0);
      setDemoState(null);
      setLiveTxs([]);
    } else {
      setReplayIndex(0);
    }
  };

  const runNextReplay = () => {
    setMode("replay");
    setReplayIndex((prev) => Math.min(PRESEEDED_TXS.length, prev + 1));
  };

  const binLabel = mode === "live" && demoState ? demoState.runLabel : "BIN-402 (SeedDemo Live)";

  return (
    <>
      <PageHeading
        eyebrow="Wow Moment #1 · Split-Screen Live Attack Console"
        title="Commingling clone attack simulator"
        description="Execute a real Base Sepolia commingling attack via the funded relayer—zero MetaMask or ETH needed—or replay the verified SeedDemo receipts."
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={resetAll}
              disabled={busy}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              Reset
            </Button>
            <Button
              type="button"
              onClick={() => void runLiveStep("full-simulation")}
              disabled={busy || relayerConfigured === false}
            >
              {busy && activeAction === "full-simulation" ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <Zap aria-hidden="true" className="size-3.5" />
              )}
              {busy && activeAction === "full-simulation"
                ? "Running on Base Sepolia…"
                : "Run Live Base Sepolia Attack Simulation"}
            </Button>
          </div>
        }
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#0b1821] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500">
            Execution mode
          </span>
          <button
            type="button"
            onClick={() => setMode("live")}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
              mode === "live"
                ? "border-cyan-400/30 bg-cyan-400/10 text-cyan-200"
                : "border-white/[0.08] text-slate-400 hover:text-slate-200"
            }`}
          >
            Live Relayer ({relayerConfigured ? "Ready" : "Key Unset"})
          </button>
          <button
            type="button"
            onClick={() => setMode("replay")}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
              mode === "replay"
                ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
                : "border-white/[0.08] text-slate-400 hover:text-slate-200"
            }`}
          >
            Demo Replay Data (9 SeedDemo BaseScan Txs)
          </button>
        </div>

        <div className="flex items-center gap-2">
          {mode === "live" ? (
            <Button
              type="button"
              variant="secondary"
              disabled={busy || stepIndex >= STEP_SEQUENCE.length || relayerConfigured === false}
              onClick={() => void runLiveStep(STEP_SEQUENCE[stepIndex].id)}
            >
              {busy && activeAction !== "full-simulation" ? (
                <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
              ) : (
                <Play aria-hidden="true" className="size-3.5" />
              )}
              {stepIndex >= STEP_SEQUENCE.length
                ? "All 5 live steps complete"
                : `Step ${STEP_SEQUENCE[stepIndex].title}`}
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              disabled={replayIndex >= PRESEEDED_TXS.length}
              onClick={runNextReplay}
            >
              <Play aria-hidden="true" className="size-3.5" />
              {replayIndex >= PRESEEDED_TXS.length
                ? "Replay complete"
                : `Replay Tx ${replayIndex + 1} / ${PRESEEDED_TXS.length}`}
            </Button>
          )}
        </div>
      </div>

      {relayerConfigured === false && (
        <div
          role="note"
          className="mb-5 flex items-start gap-3 rounded-lg border border-amber-400/20 bg-amber-400/[0.05] px-4 py-3 text-xs text-amber-100/90"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-300" />
          <p>
            <span className="font-semibold text-amber-200">Server relayer not configured: </span>
            Set <code className="font-mono text-amber-200">RELAYER_PRIVATE_KEY</code> in{" "}
            <code className="font-mono text-amber-200">frontend/.env.local</code> (or Vercel Env Vars) to trigger new live Base Sepolia writes. Meanwhile, the{" "}
            <strong>Verified SeedDemo Replay</strong> tab displays all 9 real mined BaseScan receipts.
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-red-400/25 bg-red-400/[0.06] px-4 py-3 text-xs text-red-200"
        >
          {error}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)]">
        {/* LEFT PANEL: Warehouse Bin #402 */}
        <Panel
          title={`Warehouse ${binLabel}`}
          subtitle="Blast-radius isolation · Genuine Brand vs Rogue Seller"
          action={
            <StatusBadge
              status={isQuarantined ? "QUARANTINED" : hasRogueIntake ? "ACTIVE · MIXED" : "ACTIVE"}
              tone={isQuarantined ? "red" : hasRogueIntake ? "amber" : "green"}
            />
          }
        >
          <div className="space-y-4 p-5">
            <div
              className={`rounded-xl border p-4 transition-colors ${
                isQuarantined
                  ? "border-red-400/30 bg-red-400/[0.03]"
                  : "border-white/[0.08] bg-[#071016]"
              }`}
            >
              <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-2">
                  <Boxes aria-hidden="true" className="size-4 text-cyan-300" />
                  Shared fulfillment bay
                </span>
                <span className="font-mono text-[10px] text-slate-500">CHAIN 84532</span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-emerald-400/20 bg-emerald-400/[0.045] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-emerald-200">
                      Genuine Brand
                    </span>
                    <StatusBadge status="100% Protected" tone="green" />
                  </div>
                  <p className="mt-2 font-mono text-[10px] text-slate-400">
                    Unit: {mode === "live" && demoState ? shortHash(demoState.genuineUnitId) : "0x3e9002…6fc7fe"}
                  </p>
                  <div className="mt-3 rounded border border-emerald-400/15 bg-emerald-400/[0.06] px-2.5 py-2 text-[10px] text-emerald-200">
                    <CheckCircle2 aria-hidden="true" className="mr-1.5 inline size-3.5" />
                    {hasGenuineScan ? "SETTLED · 80/20 split paid" : "IN_BIN · Shippable"}
                  </div>
                </div>

                <div
                  className={`rounded-lg border p-3.5 transition-colors ${
                    isQuarantined
                      ? "border-red-400/35 bg-red-400/[0.06]"
                      : "border-amber-400/20 bg-amber-400/[0.04]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-red-200">
                      Rogue Seller
                    </span>
                    <StatusBadge
                      status={isQuarantined ? "FLAGGED" : "INJECTED"}
                      tone={isQuarantined ? "red" : "amber"}
                    />
                  </div>
                  <p className="mt-2 font-mono text-[10px] text-slate-400">
                    Unit: {mode === "live" && demoState ? shortHash(demoState.rogueUnitId) : "0xb4a2f5…13dc9e"}
                  </p>
                  <div className="mt-3 rounded border border-red-400/20 bg-red-400/[0.07] px-2.5 py-2 text-[10px] text-red-200">
                    {isQuarantined ? (
                      <>
                        <ShieldAlert aria-hidden="true" className="mr-1.5 inline size-3.5" />
                        QUARANTINED · Bond slashed
                      </>
                    ) : (
                      "Cloned secret QR awaiting scan"
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Blast-Radius Quarantine Hold List */}
            <div className="rounded-lg border border-white/[0.07] bg-[#071016] p-4">
              <div className="mb-3 flex items-center justify-between">
                <span className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Lock aria-hidden="true" className="size-3.5 text-red-300" />
                  Blast-Radius Quarantine Hold List
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  {isQuarantined ? "ROGUE UNITS ISOLATED" : "MONITORING"}
                </span>
              </div>
              <div className="space-y-2 text-[11px]">
                <div className="flex items-center justify-between rounded-md border border-red-400/15 bg-red-400/[0.04] px-3 py-2">
                  <span className="font-mono text-red-100">Rogue Box #1 (Cloned QR)</span>
                  <span className="rounded border border-red-400/25 bg-red-400/10 px-2 py-0.5 font-mono text-[9px] font-bold text-red-200">
                    {isQuarantined ? "HOLD — DO NOT SHIP" : "AT RISK"}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-red-400/15 bg-red-400/[0.04] px-3 py-2">
                  <span className="font-mono text-red-100">Rogue Box #2 (Same Seller in Bin)</span>
                  <span className="rounded border border-red-400/25 bg-red-400/10 px-2 py-0.5 font-mono text-[9px] font-bold text-red-200">
                    {isQuarantined ? "HOLD — DO NOT SHIP" : "AT RISK"}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-emerald-400/15 bg-emerald-400/[0.04] px-3 py-2">
                  <span className="font-mono text-emerald-100">Genuine Brand Batch Units</span>
                  <span className="rounded border border-emerald-400/25 bg-emerald-400/10 px-2 py-0.5 font-mono text-[9px] font-bold text-emerald-200">
                    CLEAR — UNAFFECTED
                  </span>
                </div>
              </div>
            </div>

            {/* Rogue Bond Meter & Brand Trust Score */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-4">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Store aria-hidden="true" className="size-3.5 text-red-300" />
                    Rogue Seller Bond
                  </span>
                  <span className="font-mono text-[10px] text-red-200">
                    {isQuarantined
                      ? displaySlashed
                        ? `−${displaySlashed} USDC slashed`
                        : "Slashed"
                      : "Staked"}
                  </span>
                </div>
                <p className="mt-2 font-mono text-lg font-semibold text-white">
                  {rogueBondAfter} <span className="text-xs font-normal text-slate-400">/ {rogueBondBefore} USDC</span>
                </p>
                {isReplayData && (
                  <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.12em] text-amber-300/80">
                    Demo Replay Data (SeedDemo snapshot)
                  </p>
                )}
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className={`h-full transition-all duration-500 ${
                      isQuarantined ? "bg-red-400" : "bg-amber-300"
                    }`}
                    style={{ width: `${bondPct}%` }}
                  />
                </div>
              </div>

              <div className="rounded-lg border border-emerald-400/20 bg-emerald-400/[0.04] p-4">
                <div className="flex items-center justify-between text-xs text-emerald-200">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck aria-hidden="true" className="size-3.5" />
                    Genuine Brand Trust Score
                  </span>
                </div>
                <p className="mt-2 font-mono text-2xl font-semibold text-emerald-300">
                  {demoState?.genuineBrandTrustScore ?? "100%"}
                </p>
                <p className="mt-1 text-[10px] text-emerald-200/80">
                  Zero reputation damage from neighboring rogue seller
                </p>
              </div>
            </div>
          </div>
        </Panel>

        {/* RIGHT PANEL: Buyer Scans + Live BaseScan Tx Feed */}
        <Panel
          title="Buyer Scans & Live BaseScan Feed"
          subtitle={`${visibleTxs.length} verified Base Sepolia transaction${visibleTxs.length === 1 ? "" : "s"}`}
          action={<StatusBadge status="Base Sepolia" tone="cyan" />}
        >
          <div className="space-y-4 p-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div
                className={`rounded-lg border p-3.5 ${
                  hasGenuineScan
                    ? "border-emerald-400/25 bg-emerald-400/[0.05]"
                    : "border-white/[0.07] bg-white/[0.02]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-300">
                    Buyer #1 Scan
                  </span>
                  <StatusBadge
                    status={hasGenuineScan ? "VERIFIED" : "PENDING"}
                    tone={hasGenuineScan ? "green" : "cyan"}
                  />
                </div>
                <p className="mt-2 text-xs text-slate-200">
                  {hasGenuineScan ? "80 USDC instant · 20 USDC reserve (60s)" : "Awaiting delivery scan"}
                </p>
                <p className="mt-1 font-mono text-[9px] text-slate-500">Gasless RELAYER_ROLE claim</p>
              </div>

              <div
                className={`rounded-lg border p-3.5 ${
                  isQuarantined
                    ? "border-red-400/30 bg-red-400/[0.06]"
                    : "border-white/[0.07] bg-white/[0.02]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-300">
                    Buyer #2 Scan
                  </span>
                  <StatusBadge
                    status={isQuarantined ? "CLONE DETECTED" : "PENDING"}
                    tone={isQuarantined ? "red" : "amber"}
                  />
                </div>
                <p className="mt-2 text-xs text-slate-200">
                  {isQuarantined
                    ? `${displayRefund} USDC refunded${displayComp ? ` + ${displayComp} USDC slash comp` : ""}`
                    : "Cloned secret awaiting nullifier check"}
                </p>
                <p className="mt-1 font-mono text-[9px] text-slate-500">
                  {isReplayData ? "Demo Replay Data · Auto-refund + Bin quarantine" : "Auto-refund + Bin quarantine"}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.07] bg-[#071016]">
              <div className="border-b border-white/[0.07] px-4 py-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                BaseScan Transaction Feed
              </div>
              {visibleTxs.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-slate-500">
                  Click &ldquo;Run Live Base Sepolia Attack Simulation&rdquo; or switch to Verified SeedDemo Replay to inspect transactions.
                </p>
              ) : (
                <ul className="max-h-[380px] divide-y divide-white/[0.05] overflow-y-auto">
                  {visibleTxs.map((tx) => (
                    <li key={`${tx.txHash}-${tx.step}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-slate-200">{tx.label}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500">
                          <span>{tx.contract}</span>
                          <span>·</span>
                          <span>blk {tx.blockNumber}</span>
                          <span className="rounded border border-cyan-400/20 bg-cyan-400/[0.06] px-1.5 py-0.5 text-[9px] text-cyan-200">
                            {Number(tx.gasUsed).toLocaleString()} gas
                          </span>
                        </div>
                      </div>
                      <a
                        href={tx.basescanUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-cyan-400/25 bg-cyan-400/[0.08] px-2.5 py-1 font-mono text-[10px] text-cyan-200 transition hover:bg-cyan-400/15"
                      >
                        {shortHash(tx.txHash)}
                        <ExternalLink aria-hidden="true" className="size-3" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
