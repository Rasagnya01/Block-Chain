"use client";

import { useState } from "react";
import {
  Boxes,
  Check,
  CircleDashed,
  Fingerprint,
  RotateCcw,
  ShieldAlert,
  Store,
} from "lucide-react";
import { Button, DemoLabel, DemoWarning, PageHeading, Panel, StatusBadge } from "@/components/ui";

const events = [
  {
    title: "Mixed seller stock arrives",
    detail: "Aster Electronics and a rogue seller are assigned to the same warehouse bin.",
  },
  {
    title: "Genuine inner seal scanned",
    detail: "The buyer's first sample presentation is accepted by the local scenario.",
  },
  {
    title: "Same inner seal presented again",
    detail: "The duplicate unit identifier is observed for a second time.",
  },
  {
    title: "Duplicate / nullifier alert",
    detail: "Local demo state flags a repeated identifier. No nullifier contract is queried.",
  },
  {
    title: "Warehouse bin quarantined",
    detail: "Local bin state changes to isolated pending review.",
  },
  {
    title: "Rogue seller bond slashed",
    detail: "Illustrative 500 demo-point penalty; no bond or asset moves.",
  },
  {
    title: "Buyer protection released",
    detail: "Illustrative 20% refund outcome; no refund or escrow settlement occurs.",
  },
];

export default function AttackWorkspace() {
  const [step, setStep] = useState(0);
  const active = step >= 5;

  return (
    <>
      <PageHeading
        eyebrow="Threat simulation / commingling"
        title="Clone detection simulator"
        description="Advance a local scenario from mixed inventory to a quarantine and simulated buyer-protection outcome."
        action={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              type="button"
              onClick={() => setStep(0)}
              disabled={step === 0}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              Reset
            </Button>
            <Button
              type="button"
              onClick={() => setStep((current) => Math.min(events.length, current + 1))}
              disabled={step === events.length}
            >
              {step === events.length ? <Check aria-hidden="true" className="size-3.5" /> : <CircleDashed aria-hidden="true" className="size-3.5" />}
              {step === events.length ? "Scenario complete" : step === 0 ? "Start simulation" : "Run next event"}
            </Button>
          </div>
        }
      />
      <DemoWarning className="mb-5">
        Every stage below is an in-browser simulation. Clone detection, nullifier checks, quarantine, bond slashing, and buyer refunds are not connected to a deployed contract.
      </DemoWarning>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(340px,.9fr)]">
        <Panel
          title="Warehouse bin · WH-BIN-041"
          subtitle="Zone B · Row 4 · mixed-seller inventory"
          action={<StatusBadge status={active ? "Quarantined" : step > 0 ? "Mixed stock" : "Ready"} tone={active ? "red" : step > 0 ? "amber" : "cyan"} />}
        >
          <div className="p-5">
            <div className={`rounded-xl border p-4 transition-colors sm:p-5 ${
              active ? "border-red-400/25 bg-red-400/[0.025]" : "border-white/[0.08] bg-[#071016]"
            }`}>
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <Boxes aria-hidden="true" className="size-4 text-cyan-300" />
                  Shared receiving bay
                </div>
                <DemoLabel>LOCAL BIN VIEW</DemoLabel>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-emerald-400/15 bg-emerald-400/[0.04] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-emerald-200">Aster · trusted</span>
                    <span className="font-mono text-[10px] text-slate-500">{step > 0 ? "72 DEMO" : "AWAITING"}</span>
                  </div>
                  <div className="mt-4 grid grid-cols-6 gap-1.5" role="img" aria-label={step > 0 ? "Illustration of 24 genuine sample unit markers" : "No sample stock has entered the bin"}>
                    {Array.from({ length: 24 }, (_, index) => (
                      <span key={index} className={`aspect-square rounded-[3px] border transition-colors ${step > 0 ? "border-emerald-400/25 bg-emerald-400/20" : "border-white/[0.04] bg-white/[0.015]"}`} />
                    ))}
                  </div>
                </div>
                <div className={`rounded-lg border p-4 transition-colors ${
                  step > 0 ? "border-red-400/20 bg-red-400/[0.035]" : "border-white/[0.07] bg-white/[0.02]"
                }`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[10px] font-semibold uppercase tracking-[0.12em] ${step > 0 ? "text-red-200" : "text-slate-500"}`}>Northstar · rogue</span>
                    <span className="font-mono text-[10px] text-slate-500">{step > 0 ? "8 DEMO" : "AWAITING"}</span>
                  </div>
                  <div className="mt-4 grid grid-cols-6 gap-1.5" role="img" aria-label="Illustration of 8 rogue sample unit markers">
                    {Array.from({ length: 24 }, (_, index) => (
                      <span key={index} className={`aspect-square rounded-[3px] border transition-colors ${
                        step > 0 && index < 8
                          ? active ? "border-red-400/50 bg-red-400/40" : "border-amber-400/40 bg-amber-400/25"
                          : "border-white/[0.06] bg-white/[0.025]"
                      }`} />
                    ))}
                  </div>
                </div>
              </div>
              {step >= 4 && (
                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-red-400/15 bg-red-400/[0.06] px-3 py-2.5 text-xs text-red-200" role="status" aria-live="polite">
                  <ShieldAlert aria-hidden="true" className="size-4" />
                  DEMO: mixed bin quarantined after duplicate alert
                </div>
              )}
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {[
                { label: "Aster Electronics", id: "SELLER-DEMO-01", bond: "1,000 demo pts", rogue: false },
                { label: "Northstar Outlet", id: "SELLER-DEMO-02", bond: step >= 6 ? "500 demo pts · simulated slash" : "1,000 demo pts", rogue: true },
              ].map((seller) => (
                <div key={seller.id} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-medium text-slate-200">
                      <Store aria-hidden="true" className={`size-3.5 ${seller.rogue ? "text-red-300" : "text-cyan-300"}`} />
                      {seller.label}
                    </span>
                    <DemoLabel>DEMO</DemoLabel>
                  </div>
                  <p className="mt-2 font-mono text-[9px] text-slate-600">{seller.id}</p>
                  <p className={`mt-3 text-xs font-semibold ${seller.rogue && step >= 6 ? "text-red-200" : "text-slate-300"}`}>
                    Bond: {seller.bond}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </Panel>

        <Panel
          title="Event timeline"
          subtitle={`${step} of ${events.length} local demo events`}
          action={<DemoLabel>DEMO EVENTS</DemoLabel>}
        >
          <ol className="space-y-2 p-4 sm:p-5">
            {events.map((event, index) => {
              const complete = step > index;
              const current = step === index;
              return (
                <li
                  key={event.title}
                  className={`flex gap-3 rounded-lg border px-3 py-3 transition-colors ${
                    complete
                      ? "border-cyan-400/10 bg-cyan-400/[0.025]"
                      : current
                        ? "border-white/[0.1] bg-white/[0.025]"
                        : "border-white/[0.04] opacity-55"
                  }`}
                >
                  <span className={`grid size-7 shrink-0 place-items-center rounded-md border font-mono text-[10px] ${
                    complete ? "border-cyan-400/20 bg-cyan-400/[0.08] text-cyan-200" : "border-white/[0.07] text-slate-500"
                  }`}>
                    {complete ? <Check aria-hidden="true" className="size-3.5" /> : String(index + 1).padStart(2, "0")}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-medium text-slate-200">{event.title}</p>
                      <DemoLabel>DEMO</DemoLabel>
                    </div>
                    <p className="mt-1 text-[10px] leading-5 text-slate-500">{event.detail}</p>
                  </div>
                  {current && <Fingerprint aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-cyan-300" />}
                </li>
              );
            })}
          </ol>
          <div className="border-t border-white/[0.05] px-5 py-3">
            <p aria-live="polite" className="text-[10px] leading-5 text-slate-500">
              {step === 0 ? "Start to load the mixed seller inventory into the sample bin." : step === events.length ? "All simulated events are complete. Reset to replay." : `${events[step - 1].title} · local state only`}
            </p>
          </div>
        </Panel>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-3">
        {[
          ["Bin state", active ? "Quarantined" : step > 0 ? "Mixed inventory" : "Awaiting intake", active ? "red" : "cyan"],
          ["Rogue bond", step >= 6 ? "−500 demo pts" : "1,000 demo pts", step >= 6 ? "red" : "amber"],
          ["Buyer protection", step >= 7 ? "20% simulated refund" : "20% illustrative hold", step >= 7 ? "emerald" : "cyan"],
        ].map(([label, value, tone]) => (
          <div key={label} className="rounded-xl border border-white/[0.07] bg-[#0b1821] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-slate-500">{label}</p>
              <DemoLabel>DEMO</DemoLabel>
            </div>
            <p className={`mt-3 text-sm font-semibold ${
              tone === "red" ? "text-red-200" : tone === "emerald" ? "text-emerald-200" : tone === "amber" ? "text-amber-200" : "text-cyan-200"
            }`}>{value}</p>
            <p className="mt-1 text-[10px] text-slate-600">No contract state changed</p>
          </div>
        ))}
      </div>
    </>
  );
}
