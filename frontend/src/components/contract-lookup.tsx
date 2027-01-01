"use client";

import { useQuery } from "@tanstack/react-query";
import { RotateCw, Search } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, DemoLabel, Panel } from "@/components/ui";
import { normalizeBytes32Input } from "@/lib/chain-config";
import {
  contractReads,
  type BatchInfo,
  type DisputeInfo,
  type OrderInfo,
  type UnitCustody,
} from "@/lib/contract-reads";

export type ContractLookupKind = "batch" | "custody" | "order" | "dispute";

interface LookupField {
  label: string;
  value: string;
}

interface LookupResult {
  summary: string;
  found: boolean;
  fields: LookupField[];
}

const ZERO_BYTES32 = `0x${"0".repeat(64)}`;
const UNIT_CUSTODY_STATUSES = ["None", "In bin", "Settled", "Quarantined"];
const BIN_STATUSES = ["Active", "Quarantined"];

function formatTimestamp(timestamp: bigint): string {
  if (timestamp === BigInt(0)) return "Not recorded";
  if (timestamp > BigInt(Number.MAX_SAFE_INTEGER)) return `${timestamp} (Unix seconds)`;

  return new Date(Number(timestamp) * 1000).toISOString();
}

function formatStatus(status: number, names: readonly string[]): string {
  return names[status] ?? `Unknown enum value ${status}`;
}

function batchFields(batch: BatchInfo): LookupField[] {
  return [
    { label: "Merkle root", value: batch.merkleRoot },
    { label: "Manifest CID", value: batch.encryptedManifestCid || "Not provided" },
    { label: "Unit count", value: batch.unitCount.toString() },
    { label: "Brand address", value: batch.brand },
    { label: "Registered at", value: formatTimestamp(batch.registeredAt) },
  ];
}

function custodyFields(custody: UnitCustody): LookupField[] {
  return [
    { label: "Batch ID", value: custody.batchId },
    { label: "Seller", value: custody.seller },
    { label: "Warehouse ID", value: custody.warehouseId },
    { label: "Bin ID", value: custody.binId },
    { label: "Warehouse signer", value: custody.warehouseSigner },
    { label: "Custody time", value: formatTimestamp(custody.timestamp) },
    { label: "Custody status", value: formatStatus(custody.status, UNIT_CUSTODY_STATUSES) },
  ];
}

function orderFields(order: OrderInfo, decimals: number): LookupField[] {
  return [
    { label: "Unit ID", value: order.unitId },
    { label: "Buyer", value: order.buyer },
    { label: "Seller", value: order.seller },
    { label: "Order amount (USDC)", value: formatUnitsSafe(order.amount, decimals) },
    { label: "Released amount (USDC)", value: formatUnitsSafe(order.instantPaid, decimals) },
    { label: "Protected reserve (USDC)", value: formatUnitsSafe(order.reserveAmount, decimals) },
    { label: "Locked seller bond (USDC)", value: formatUnitsSafe(order.lockedBond, decimals) },
    { label: "Created at", value: formatTimestamp(order.createdAt) },
    { label: "Return deadline", value: formatTimestamp(order.returnDeadline) },
    { label: "Order status enum", value: String(order.status) },
  ];
}

function disputeFields(dispute: DisputeInfo, decimals: number): LookupField[] {
  return [
    { label: "Evidence CID", value: dispute.ipfsEvidenceCid || "No evidence CID" },
    { label: "Anti-griefing bond (USDC)", value: formatUnitsSafe(dispute.antiGriefingBond, decimals) },
    { label: "Votes for buyer", value: String(dispute.votesForBuyer) },
    { label: "Votes for seller", value: String(dispute.votesForSeller) },
    { label: "Resolved", value: dispute.resolved ? "Yes" : "No" },
    { label: "Outcome", value: dispute.resolved ? (dispute.favorBuyer ? "Buyer" : "Seller") : "Unresolved" },
  ];
}

function formatUnitsSafe(value: bigint, decimals: number): string {
  const divisor = BigInt(10) ** BigInt(decimals);
  const whole = value / divisor;
  const fraction = (value % divisor).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

async function fetchLookup(kind: ContractLookupKind, identifier: string): Promise<LookupResult> {
  if (kind === "batch") {
    const batch = await contractReads.getBatch(identifier);
    return batch.exists
      ? { summary: "Registered batch found on Base Sepolia.", found: true, fields: batchFields(batch) }
      : { summary: "No registered batch was returned for this ID.", found: false, fields: [] };
  }

  if (kind === "custody") {
    const custody = await contractReads.getUnitCustody(identifier);
    if (custody.status === 0) {
      return { summary: "No custody record was returned for this unit ID.", found: false, fields: [] };
    }

    const fields = custodyFields(custody);
    if (custody.binId !== ZERO_BYTES32) {
      const [binStatus, fraudCount, warehouseId] = await Promise.all([
        contractReads.getBinStatus(custody.binId),
        contractReads.getBinFraudCount(custody.binId),
        contractReads.getBinWarehouseId(custody.binId),
      ]);
      fields.push(
        { label: "Bin status", value: formatStatus(binStatus, BIN_STATUSES) },
        { label: "Bin fraud count", value: fraudCount.toString() },
        { label: "Bin warehouse ID", value: warehouseId },
      );
    }

    return { summary: "Custody record read from Base Sepolia.", found: true, fields };
  }

  const [order, dispute] = await Promise.all([
    contractReads.getOrder(identifier),
    contractReads.getDispute(identifier),
  ]);
  if (order.createdAt === BigInt(0)) {
    return { summary: "No order was returned for this ID.", found: false, fields: [] };
  }

  const decimals = await contractReads.getUsdcDecimals();
  if (kind === "order") {
    return {
      summary: "Order and dispute state read from Base Sepolia.",
      found: true,
      fields: [
        ...orderFields(order, decimals),
        {
          label: "Dispute state",
          value: dispute.antiGriefingBond === BigInt(0) && !dispute.ipfsEvidenceCid
            ? "No dispute record"
            : dispute.resolved
              ? "Resolved"
              : "Open",
        },
      ],
    };
  }

  if (dispute.antiGriefingBond === BigInt(0) && !dispute.ipfsEvidenceCid) {
    return {
      summary: "The order exists, but no dispute record was returned.",
      found: false,
      fields: [{ label: "Order created at", value: formatTimestamp(order.createdAt) }],
    };
  }

  return { summary: "Dispute state read from Base Sepolia.", found: true, fields: disputeFields(dispute, decimals) };
}

const LOOKUP_COPY: Record<ContractLookupKind, { title: string; label: string; button: string }> = {
  batch: { title: "Live batch lookup", label: "Batch ID (bytes32)", button: "Read batch" },
  custody: { title: "Live custody lookup", label: "Unit ID (bytes32)", button: "Read custody" },
  order: { title: "Live order lookup", label: "Order ID (bytes32)", button: "Read order" },
  dispute: { title: "Live dispute lookup", label: "Order ID (bytes32)", button: "Read dispute" },
};

export function ContractLookupPanel({
  kind,
  subtitle,
}: {
  kind: ContractLookupKind;
  subtitle: string;
}) {
  const [identifier, setIdentifier] = useState("");
  const [submittedId, setSubmittedId] = useState("");
  const [validationError, setValidationError] = useState("");
  const copy = LOOKUP_COPY[kind];
  const query = useQuery({
    queryKey: ["proofbin", "contract-read", kind, submittedId],
    queryFn: () => fetchLookup(kind, submittedId),
    enabled: Boolean(submittedId),
    staleTime: 15_000,
  });

  const submitLookup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmittedId("");
    setValidationError("");
    try {
      setSubmittedId(normalizeBytes32Input(identifier.trim(), copy.label));
    } catch (cause) {
      setValidationError(cause instanceof Error ? cause.message : "Enter a valid bytes32 identifier.");
    }
  };

  return (
    <Panel title={copy.title} subtitle={subtitle} action={<DemoLabel>LIVE READ · NO WALLET REQUIRED</DemoLabel>}>
      <div className="p-5">
        <form onSubmit={submitLookup} className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            <label htmlFor={`contract-lookup-${kind}`} className="sr-only">{copy.label}</label>
            <input
              id={`contract-lookup-${kind}`}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder={copy.label}
              autoComplete="off"
              spellCheck={false}
              className="h-10 w-full rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-[11px] text-slate-200 outline-none focus:border-cyan-400/40"
            />
          </div>
          <Button type="submit" disabled={query.isFetching} className="shrink-0">
            <Search aria-hidden="true" className="size-3.5" />
            {copy.button}
          </Button>
        </form>
        <p className="mt-2 text-[10px] leading-5 text-slate-500">
          Enter an actual deployed identifier. Local demo IDs and newly generated previews are not queried as on-chain records.
        </p>
        {validationError && <p role="alert" className="mt-3 text-xs text-amber-200">{validationError}</p>}
        {query.isFetching && (
          <p role="status" className="mt-4 text-xs text-slate-400">Reading Base Sepolia contract…</p>
        )}
        {query.isError && (
          <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-400/15 bg-red-400/[0.04] px-3 py-2.5">
            <p className="text-xs text-red-200">Contract read failed. Check the identifier and public RPC, then retry.</p>
            <Button type="button" variant="secondary" onClick={() => void query.refetch()}>
              <RotateCw aria-hidden="true" className="size-3.5" />
              Retry
            </Button>
          </div>
        )}
        {query.data && (
          <div className="mt-4 rounded-lg border border-cyan-400/10 bg-cyan-400/[0.025] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className={`text-xs font-medium ${query.data.found ? "text-emerald-200" : "text-amber-200"}`} role="status" aria-live="polite">
                {query.data.summary}
              </p>
              <DemoLabel>ON-CHAIN READ</DemoLabel>
            </div>
            {query.data.fields.length > 0 && (
              <dl className="mt-3 space-y-2">
                {query.data.fields.map((field) => (
                  <div key={field.label} className="grid gap-1 border-t border-white/[0.05] pt-2 sm:grid-cols-[minmax(140px,.45fr)_minmax(0,1fr)] sm:gap-4">
                    <dt className="text-[10px] text-slate-500">{field.label}</dt>
                    <dd className="break-all font-mono text-[10px] leading-5 text-slate-300">{field.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
