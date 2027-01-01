import type { Metadata } from "next";
import { Boxes, PackageCheck, ScanLine, ShieldAlert } from "lucide-react";
import {
  ActivityFeed,
  DemoLabel,
  MetricCard,
  NetworkBadge,
  PageHeading,
  Panel,
  StatusBadge,
} from "@/components/ui";
import { ChainStatus } from "@/components/chain-status";
import { WalletBalanceLookup } from "@/components/wallet-balance-lookup";
import { ContractLookupPanel } from "@/components/contract-lookup";

export const metadata: Metadata = { title: "Overview" };

const activity = [
  ["12:42", "PB-BATCH-0284", "Batch preview generated", "Brand", "Active"],
  ["12:31", "WH-BIN-041", "Bin quarantined · demo", "Warehouse", "Review"],
  ["12:18", "PB-UNIT-8842", "Sample scan verified · demo", "Buyer", "Verified"],
  ["11:56", "DSP-2911", "Duplicate simulated", "Simulator", "Alert"],
  ["11:44", "ARB-1108", "Sample evidence added", "Arbiter", "Pending"],
];

export default function OverviewPage() {
  return (
    <>
      <PageHeading
        eyebrow="Operations console"
        title="Inventory security overview"
        description="A demo operations console for brand issuance, warehouse custody, buyer seal verification, and dispute review."
        action={
          <NetworkBadge />
        }
      />
      <div className="mb-6 flex items-center justify-between rounded-lg border border-cyan-400/10 bg-cyan-400/[0.035] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="grid size-8 place-items-center rounded-md border border-cyan-400/15 bg-cyan-400/[0.08] text-cyan-300">
            <Boxes className="size-4" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-200">ProofBin</p>
            <p className="mt-0.5 text-[11px] text-slate-500">Blockchain-assisted inventory verification prototype</p>
          </div>
        </div>
        <DemoLabel>DEMO DATA</DemoLabel>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard icon={Boxes} label="Registered batches" value="128" detail="DEMO DATA · illustrative count" tone="cyan" />
        <MetricCard icon={PackageCheck} label="Tracked units" value="248,600" detail="DEMO DATA · across sample batches" tone="emerald" />
        <MetricCard icon={ScanLine} label="Verified scans" value="8,842" detail="DEMO DATA · sample scan history" />
        <MetricCard icon={ShieldAlert} label="Quarantined bins" value="7" detail="DEMO DATA · 3 marked for review" tone="red" />
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,.35fr)]">
        <Panel title="Recent activity ledger" subtitle="Every identifier and event below is illustrative" action={<DemoLabel>DEMO DATA</DemoLabel>}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[690px] text-left">
              <thead>
                <tr className="border-b border-white/[0.07] text-[10px] uppercase tracking-[0.12em] text-slate-500">
                  <th className="px-5 py-3 font-medium">Time</th>
                  <th className="px-5 py-3 font-medium">Reference</th>
                  <th className="px-5 py-3 font-medium">Event</th>
                  <th className="px-5 py-3 font-medium">Stage</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {activity.map(([time, ref, event, stage, status]) => (
                  <tr key={ref} className="border-b border-white/[0.05] text-xs last:border-0">
                    <td className="px-5 py-4 font-mono text-slate-500">{time}</td>
                    <td className="px-5 py-4 font-mono text-slate-300">{ref}</td>
                    <td className="px-5 py-4 text-slate-300">
                      <span className="flex items-center gap-2">
                        {event}
                        <DemoLabel>DEMO</DemoLabel>
                      </span>
                    </td>
                    <td className="px-5 py-4 text-slate-500">{stage}</td>
                    <td className="px-5 py-4">
                      <StatusBadge status={status} tone={status === "Verified" ? "green" : status === "Alert" ? "red" : status === "Review" ? "amber" : "cyan"} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <div className="space-y-5">
          <Panel title="System posture" subtitle="Base Sepolia deployment · public reads">
            <div className="space-y-4 p-5">
              {[["Network target", "Base Sepolia"], ["Chain ID", "84532"], ["Contracts", "Deployment configured"], ["Enumeration", "Indexer not configured"]].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 border-b border-white/[0.05] pb-3 last:border-0 last:pb-0">
                  <span className="text-xs text-slate-500">{label}</span>
                  <span className="text-right text-xs font-medium text-slate-300">{value}</span>
                </div>
              ))}
              <ChainStatus />
              <p className="text-[10px] leading-5 text-slate-500">
                Metrics above remain demo data. The deployed contracts do not expose enumerable batch or order totals.
              </p>
            </div>
          </Panel>
          <Panel title="Latest signal" subtitle="DEMO DATA · illustrative event">
            <ActivityFeed
              items={[
                { time: "12:42 UTC", reference: "PB-BATCH-0284", title: "Batch preview generated", description: "Brand workspace · local Merkle preview only.", tone: "cyan" },
                { time: "12:31 UTC", reference: "WH-BIN-041", title: "Bin quarantined", description: "Simulator state · no custody transaction.", tone: "red" },
              ]}
            />
          </Panel>
        </div>
      </div>
      <div className="mt-5">
        <WalletBalanceLookup />
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <ContractLookupPanel
          kind="batch"
          subtitle="Read a deployed batch record using its bytes32 batch ID."
        />
        <ContractLookupPanel
          kind="custody"
          subtitle="Read a deployed custody record using its bytes32 unit ID."
        />
        <ContractLookupPanel
          kind="order"
          subtitle="Read a deployed order using its bytes32 order ID."
        />
        <ContractLookupPanel
          kind="dispute"
          subtitle="Read a dispute record using its bytes32 order ID."
        />
      </div>
    </>
  );
}
