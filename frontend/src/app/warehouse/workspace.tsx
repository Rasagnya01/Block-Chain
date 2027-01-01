"use client";

import { useState, type FormEvent } from "react";
import {
  Box,
  Check,
  ClipboardCheck,
  MapPin,
  Search,
  ShieldAlert,
  ShieldCheck,
  Store,
} from "lucide-react";
import { Button, DemoLabel, DemoWarning, EmptyState, PageHeading, Panel, StatusBadge } from "@/components/ui";
import { ContractLookupPanel } from "@/components/contract-lookup";

type DemoUnit = {
  unitId: string;
  seller: string;
  sellerId: string;
  bin: string;
  location: string;
  custody: string;
  rogue: boolean;
};

const SAMPLE_UNITS: Record<string, DemoUnit> = {
  "PB-0001-0084": {
    unitId: "PB-0001-0084",
    seller: "Aster Electronics",
    sellerId: "SELLER-DEMO-01",
    bin: "WH-BIN-041",
    location: "Zone B · Row 4",
    custody: "Seller inventory",
    rogue: false,
  },
  "DEMO-ROGUE-0008": {
    unitId: "DEMO-ROGUE-0008",
    seller: "Northstar Outlet",
    sellerId: "SELLER-DEMO-02",
    bin: "WH-BIN-041",
    location: "Zone B · Row 4",
    custody: "Unverified intake",
    rogue: true,
  },
};

export default function WarehouseWorkspace() {
  const [unitId, setUnitId] = useState("PB-0001-0084");
  const [unit, setUnit] = useState<DemoUnit | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [quarantined, setQuarantined] = useState(false);
  const [attested, setAttested] = useState(false);

  const lookupUnit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = unitId.trim().toUpperCase();
    const match = SAMPLE_UNITS[normalized];
    setUnit(match ?? null);
    setAttested(false);
    setLookupError(
      match
        ? ""
        : normalized
          ? "No sample record matched that identifier. Try PB-0001-0084 or DEMO-ROGUE-0008."
          : "Enter an outer unit ID to search the demo records.",
    );
  };

  return (
    <>
      <PageHeading
        eyebrow="Warehouse operations / custody"
        title="Receive and attest inventory"
        description="Associate a public outer unit ID with seller custody and a warehouse bin. All records and controls on this page are local demo state."
        action={<DemoLabel>Local demo action</DemoLabel>}
      />
      <DemoWarning className="mb-5">
        A demo intake attestation is not an EIP-712 signature. A real deployment still needs a configured chain contract, domain separator, signer, and transaction path.
      </DemoWarning>

      <div className="mb-5">
        <ContractLookupPanel
          kind="custody"
          subtitle="Read unit custody and associated bin status using a real bytes32 unit ID."
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(300px,.72fr)_minmax(0,1.28fr)]">
        <Panel title="Outer barcode lookup" subtitle="Enter the public unit identifier">
          <form className="p-5" onSubmit={lookupUnit}>
            <label htmlFor="warehouse-unit-id" className="mb-2 block text-xs font-medium text-slate-400">
              Outer barcode / unit ID
            </label>
            <div className="flex gap-2">
              <input
                id="warehouse-unit-id"
                value={unitId}
                onChange={(event) => setUnitId(event.target.value)}
                className="h-11 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-xs text-slate-200 outline-none focus:border-cyan-400/40"
                autoComplete="off"
              />
              <Button type="submit" aria-label="Look up unit" className="size-11 min-h-11 px-0">
                <Search aria-hidden="true" className="size-4" />
              </Button>
            </div>
            <p className="mt-2 text-[10px] leading-4 text-slate-600">
              Scanner integration may be connected later. This lookup uses two illustrative sample units.
            </p>
            {lookupError && (
              <p role="alert" className="mt-4 rounded-md border border-amber-400/15 bg-amber-400/[0.04] px-3 py-2 text-xs leading-5 text-amber-200">
                {lookupError}
              </p>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              {Object.values(SAMPLE_UNITS).map((sample) => (
                <Button
                  key={sample.unitId}
                  variant="secondary"
                  type="button"
                  className="min-h-9 px-3 font-mono text-[9px]"
                  onClick={() => {
                    setUnitId(sample.unitId);
                    setUnit(sample);
                    setLookupError("");
                    setAttested(false);
                  }}
                >
                  {sample.unitId}
                </Button>
              ))}
            </div>
          </form>
        </Panel>

        <Panel
          title="Seller custody record"
          subtitle={unit ? `Sample unit · ${unit.unitId}` : "Awaiting a sample lookup"}
          action={unit && <DemoLabel>DEMO DATA</DemoLabel>}
        >
          {unit ? (
            <div className="grid gap-4 p-5 md:grid-cols-2">
              <div className="space-y-3">
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Store aria-hidden="true" className="size-3.5" />
                    Seller identity
                  </div>
                  <p className="mt-2 text-sm font-medium text-slate-200">{unit.seller}</p>
                  <p className="mt-1 font-mono text-[10px] text-slate-500">{unit.sellerId}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <MapPin aria-hidden="true" className="size-3.5" />
                    Assigned warehouse bin
                  </div>
                  <p className="mt-2 text-sm font-medium text-slate-200">{unit.bin}</p>
                  <p className="mt-1 text-[10px] text-slate-500">{unit.location}</p>
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
                  <div>
                    <p className="text-xs text-slate-500">Custody status</p>
                    <p className="mt-2 text-sm font-medium text-slate-200">
                      {attested ? "Warehouse intake recorded (demo)" : unit.custody}
                    </p>
                  </div>
                  <StatusBadge status={attested ? "Received" : "Intake"} tone={attested ? "green" : "cyan"} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
                  <div>
                    <p className="text-xs text-slate-500">Bin status</p>
                    <p className="mt-2 text-sm font-medium text-slate-200">{quarantined ? "Quarantined" : "Active"}</p>
                  </div>
                  <StatusBadge status={quarantined ? "Quarantined" : "Active"} tone={quarantined ? "red" : "green"} />
                </div>
                {unit.rogue && (
                  <div className="flex items-start gap-2 rounded-md border border-red-400/15 bg-red-400/[0.05] px-3 py-2.5 text-[11px] leading-5 text-red-200">
                    <ShieldAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    Rogue seller sample shares a bin with trusted inventory.
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="p-5">
              <EmptyState
                icon={Box}
                title="No custody record selected"
                detail="Look up one of the illustrative unit IDs to inspect its seller and bin association."
              />
            </div>
          )}
        </Panel>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Panel
          title="Intake attestation preview"
          subtitle={attested ? "Local record created in this tab" : "Unsigned illustrative record"}
          action={attested ? <StatusBadge status="DEMO RECORDED" tone="green" /> : <DemoLabel>Unsigned</DemoLabel>}
        >
          {unit ? (
            <div className="space-y-4 p-5">
              <dl className="space-y-3">
                {[
                  ["Unit ID", unit.unitId],
                  ["Seller", unit.sellerId],
                  ["Warehouse", "HYD-WH-02"],
                  ["Bin", unit.bin],
                  ["Custody", attested ? "RECEIVED · LOCAL DEMO" : "PENDING INTAKE"],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-start justify-between gap-3 border-b border-white/[0.05] pb-3 last:border-0 last:pb-0">
                    <dt className="text-xs text-slate-500">{label}</dt>
                    <dd className="break-all text-right font-mono text-[10px] text-slate-300">{value}</dd>
                  </div>
                ))}
              </dl>
              <Button
                type="button"
                className="w-full"
                variant={attested ? "secondary" : "primary"}
                onClick={() => setAttested((current) => !current)}
              >
                {attested ? <Check aria-hidden="true" className="size-4" /> : <ClipboardCheck aria-hidden="true" className="size-4" />}
                {attested ? "Clear local demo attestation" : "Record demo intake"}
              </Button>
              <p aria-live="polite" className="text-center text-[10px] leading-5 text-slate-500">
                {attested
                  ? "Demo state changed locally. No wallet signature or contract transaction was submitted."
                  : "No EIP-712 signature or chain write will occur."}
              </p>
            </div>
          ) : (
            <div className="p-5">
              <EmptyState icon={ClipboardCheck} title="Attestation preview unavailable" detail="Select a sample unit first." />
            </div>
          )}
        </Panel>

        <Panel title="Bin controls" subtitle="Local warehouse demo state">
          <div className="space-y-4 p-5">
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
              <div>
                <p className="text-xs text-slate-500">WH-BIN-041 · Zone B / Row 4</p>
                <p className="mt-2 text-sm font-medium text-slate-200">{quarantined ? "Isolated for review" : "Accepting inventory"}</p>
              </div>
              <StatusBadge status={quarantined ? "Quarantined" : "Active"} tone={quarantined ? "red" : "green"} />
            </div>
            <Button
              type="button"
              variant={quarantined ? "secondary" : "danger"}
              className="w-full"
              onClick={() => setQuarantined((current) => !current)}
            >
              {quarantined ? "Restore demo bin to active" : "Quarantine demo bin"}
            </Button>
            <div className="flex items-start gap-2 rounded-md border border-white/[0.05] bg-white/[0.015] px-3 py-2.5 text-[10px] leading-5 text-slate-500">
              <ShieldCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-emerald-300" />
              This control updates only local component state; production custody needs a signed transaction and deployed contract.
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
