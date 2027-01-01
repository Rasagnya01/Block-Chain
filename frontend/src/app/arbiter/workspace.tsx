"use client";

import { useState } from "react";
import { FileText, Scale, ShieldAlert } from "lucide-react";
import { DemoLabel, DemoWarning, PageHeading, Panel, StatusBadge } from "@/components/ui";
import { ContractLookupPanel } from "@/components/contract-lookup";

const disputes = [
  ["ARB-1108", "Duplicate scan", "WH-BIN-041", "Buyer claim", "Evidence added"],
  ["ARB-1096", "Custody mismatch", "HYD-WH-02", "Seller appeal", "Under review"],
  ["ARB-1081", "Counterfeit dispute", "WH-BIN-027", "Buyer claim", "Voting open"],
];

const evidenceGroups = [
  { title: "Buyer evidence", items: ["Repeat scan event", "Package condition photos"] },
  { title: "Seller evidence", items: ["Warehouse intake attestation", "Dispatch record"] },
];

export default function ArbiterWorkspace() {
  const [selected, setSelected] = useState(0);
  const [vote, setVote] = useState<"buyer" | "seller" | null>(null);

  return (
    <>
      <PageHeading
        eyebrow="Dispute resolution"
        title="Arbiter console"
        description="Review illustrative evidence and preview buyer-versus-seller voting."
        action={<DemoLabel>Votes are not submitted</DemoLabel>}
      />

        <DemoWarning className="mb-5">
          Cases, evidence references, and vote controls are illustrative. Votes are held in component state and no contract transaction is submitted.
        </DemoWarning>

        <div className="mb-5">
          <ContractLookupPanel
            kind="dispute"
            subtitle="Inspect an actual on-chain dispute by entering its existing order ID."
          />
        </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(300px,.72fr)_minmax(0,1.28fr)]">
        <Panel title="Dispute list" subtitle="Illustrative cases">
          <div className="p-3">
            {disputes.map(([id, type, location, claimant, state], index) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setSelected(index);
                  setVote(null);
                }}
                className={`mb-2 w-full rounded-lg border p-3 text-left transition last:mb-0 ${
                  selected === index ? "border-cyan-400/20 bg-cyan-400/[0.06]" : "border-white/[0.06] bg-white/[0.015] hover:bg-white/[0.03]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] text-slate-300">{id}</span>
                  <StatusBadge status={state} tone={state === "Voting open" ? "cyan" : state === "Under review" ? "amber" : "green"} />
                </div>
                <p className="mt-2 text-xs font-medium text-slate-300">{type}</p>
                <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
                  <span>{location}</span>
                  <span>{claimant}</span>
                </div>
              </button>
            ))}
          </div>
        </Panel>

        <Panel title={`Case ${disputes[selected][0]}`} subtitle="Evidence and resolution preview">
          <div className="p-5">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                  <FileText className="size-3.5 text-cyan-300" />
                  Buyer and seller evidence
                </div>
                <div className="mt-3 space-y-3">
                  {evidenceGroups.map((group) => (
                    <div key={group.title}>
                      <p className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-slate-600">{group.title}</p>
                      <ul className="space-y-1.5">
                        {group.items.map((item) => (
                          <li key={item} className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] px-3 py-2">
                            <span className="text-[10px] text-slate-400">{item}</span>
                            <DemoLabel>Sample</DemoLabel>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                  <ShieldAlert className="size-3.5 text-amber-300" />
                  IPFS hash preview
                </div>
                <div className="mt-3 flex items-start justify-between gap-2 rounded-md border border-amber-400/10 bg-amber-400/[0.035] px-3 py-3">
                  <code className="break-all font-mono text-[10px] leading-5 text-amber-200">
                    ipfs://bafy-sample-{selected + 1108}-not-a-real-cid
                  </code>
                  <DemoLabel>Sample</DemoLabel>
                </div>
                <p className="mt-2 text-[10px] leading-5 text-slate-600">Placeholder only · no evidence upload occurred.</p>
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-white/[0.06] p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                <Scale className="size-3.5 text-cyan-300" />
                Cast a local preview vote
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  aria-pressed={vote === "buyer"}
                  onClick={() => setVote("buyer")}
                  className={`h-11 rounded-lg border text-xs font-semibold transition ${
                    vote === "buyer" ? "border-cyan-400/30 bg-cyan-400/[0.09] text-cyan-200" : "border-white/[0.08] text-slate-400"
                  }`}
                >
                  Vote Buyer
                </button>
                <button
                  type="button"
                  aria-pressed={vote === "seller"}
                  onClick={() => setVote("seller")}
                  className={`h-11 rounded-lg border text-xs font-semibold transition ${
                    vote === "seller" ? "border-amber-400/30 bg-amber-400/[0.09] text-amber-200" : "border-white/[0.08] text-slate-400"
                  }`}
                >
                  Vote Seller
                </button>
              </div>
              <div role="status" aria-live="polite" className="mt-3 flex items-center justify-between rounded-md bg-[#071016] px-3 py-2.5">
                <span className="text-[10px] text-slate-500">Local selection</span>
                <span className="text-[11px] font-medium text-slate-300">
                  {vote ? `${vote === "buyer" ? "Buyer" : "Seller"} vote preview` : "No vote selected"}
                </span>
              </div>
              <p className="mt-3 text-[10px] leading-5 text-slate-500">
                This is only an interface state. No contract vote, wallet signature, or arbiter transaction is submitted.
              </p>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
