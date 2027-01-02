"use client";

import { DemoLabel, PageHeading } from "@/components/ui";
import { ContractLookupPanel } from "@/components/contract-lookup";
import WarehouseLiveIntakePanel from "@/components/warehouse-live-intake-panel";

export default function WarehouseWorkspace() {
  return (
    <>
      <PageHeading
        eyebrow="Warehouse operations / custody"
        title="Receive and attest inventory"
        description="Inspect live unit custody and bin quarantine state, and submit real EIP-712 signed warehouse intake attestations to CustodyAttestor on Base Sepolia."
        action={<DemoLabel>Live Base Sepolia</DemoLabel>}
      />

      <div className="mb-5">
        <ContractLookupPanel
          kind="custody"
          subtitle="Read unit custody and associated bin status using a real bytes32 unit ID."
        />
      </div>

      <WarehouseLiveIntakePanel />
    </>
  );
}
