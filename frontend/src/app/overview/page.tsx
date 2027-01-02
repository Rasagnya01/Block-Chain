import type { Metadata } from "next";
import { Boxes } from "lucide-react";
import {
  NetworkBadge,
  PageHeading,
  Panel,
} from "@/components/ui";
import { ChainStatus } from "@/components/chain-status";
import { WalletBalanceLookup } from "@/components/wallet-balance-lookup";
import { ContractLookupPanel } from "@/components/contract-lookup";
import { OverviewLivePanel } from "@/components/overview-live-panel";

export const metadata: Metadata = { title: "Overview" };

export default function OverviewPage() {
  return (
    <>
      <PageHeading
        eyebrow="Operations console"
        title="Inventory security overview"
        description="Monitor deployed contracts, verify product authenticity, and inspect ProofBin's on-chain inventory lifecycle."
        action={<NetworkBadge />}
      />

      <div className="mb-6 flex items-center justify-between rounded-lg border border-cyan-400/10 bg-cyan-400/[0.035] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="grid size-8 place-items-center rounded-md border border-cyan-400/15 bg-cyan-400/[0.08] text-cyan-300">
            <Boxes className="size-4" />
          </div>
          <div>
            <p className="text-sm font-medium text-slate-200">ProofBin</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Blockchain-assisted inventory verification · Base Sepolia
            </p>
          </div>
        </div>
        <span className="rounded-full border border-cyan-400/20 bg-cyan-400/[0.06] px-3 py-1 text-[10px] font-semibold text-cyan-300">
          TESTNET
        </span>
      </div>

      <OverviewLivePanel />

      <div className="mt-5">
        <Panel title="Network status" subtitle="Base Sepolia public RPC">
          <div className="p-5">
            <ChainStatus />
          </div>
        </Panel>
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
