"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createPublicClient, http } from "viem";
import { baseSepolia } from "viem/chains";
import {
  Activity,
  Boxes,
  CheckCircle2,
  CircleAlert,
  ExternalLink,
  PackageCheck,
  ScanLine,
  ShieldAlert,
} from "lucide-react";
import { CONTRACTS, PROOF_BIN_DEPLOYMENT, BASE_SEPOLIA_RPC_URL } from "@/lib/contracts";
import { BASE_SEPOLIA_CHAIN_ID } from "@/lib/chain-config";
import demoTransactions from "../../../contracts/deployments/demo-txs.json" with {
  type: "json",
};

const publicClient = createPublicClient({
  chain: baseSepolia,
  transport: http(BASE_SEPOLIA_RPC_URL, { timeout: 15000, retryCount: 0 }),
});

const contractNames = [
  "MockUSDC",
  "BatchRegistry",
  "CustodyAttestor",
  "EscrowSlashVault",
] as const;

type CheckState = "checking" | "verified" | "missing" | "error";

type DeploymentCheck = {
  chainId: number | null;
  contracts: Record<(typeof contractNames)[number], CheckState>;
  error: string | null;
};

const initialChecks: DeploymentCheck = {
  chainId: null,
  contracts: {
    MockUSDC: "checking",
    BatchRegistry: "checking",
    CustodyAttestor: "checking",
    EscrowSlashVault: "checking",
  },
  error: null,
};

const contractLabels: Record<(typeof contractNames)[number], string> = {
  MockUSDC: "Mock USDC",
  BatchRegistry: "Batch Registry",
  CustodyAttestor: "Custody Attestor",
  EscrowSlashVault: "Escrow / Slash Vault",
};

const transactionLabels: Record<string, string> = {
  depositSellerBond: "Seller bond deposited",
  depositWarehouseBond: "Warehouse bond deposited",
  "registerBatch (10,000 units)": "10,000-unit batch registered",
  "recordIntake (Genuine Unit -> Bin #402)": "Genuine unit received · Bin #402",
  "recordIntake (Rogue Unit -> Bin #402)": "Rogue unit received · Bin #402",
  "createOrder (Genuine Unit)": "Genuine-unit order created",
  "createOrder (Cloned Unit)": "Cloned-unit order created",
  "confirmDeliveryWithScan (VERIFIED_GENUINE + 80/20 Split)":
    "Genuine scan verified · 80/20 split",
  "confirmDeliveryWithScan (CloneDetected + SellerSlashed + BinQuarantined)":
    "Clone detected · seller slashed · bin quarantined",
};

function shortHash(hash: string) {
  return `${hash.slice(0, 10)}...${hash.slice(-8)}`;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-IN").format(value);
}

export function OverviewLivePanel() {
  const [checks, setChecks] = useState<DeploymentCheck>(initialChecks);

  useEffect(() => {
    let cancelled = false;

    async function verifyDeployments() {
      try {
        const chainId = await publicClient.getChainId();

        if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
          throw new Error(`Unexpected RPC chain ID: ${chainId}`);
        }

        const results = await Promise.all(
          contractNames.map(async (name) => {
            const bytecode = await publicClient.getBytecode({
              address: CONTRACTS[name].address,
            });
            return [name, bytecode && bytecode !== "0x" ? "verified" : "missing"] as const;
          }),
        );

        if (!cancelled) {
          setChecks({
            chainId,
            contracts: Object.fromEntries(results) as DeploymentCheck["contracts"],
            error: null,
          });
        }
      } catch (error) {
        if (!cancelled) {
          setChecks({
            chainId: null,
            contracts: {
              MockUSDC: "error",
              BatchRegistry: "error",
              CustodyAttestor: "error",
              EscrowSlashVault: "error",
            },
            error: error instanceof Error ? error.message : "RPC verification failed",
          });
        }
      }
    }

    void verifyDeployments();

    return () => {
      cancelled = true;
    };
  }, []);

  const verifiedCount = contractNames.filter(
    (name) => checks.contracts[name] === "verified",
  ).length;

  const activity = [...demoTransactions.lifecycle].reverse();

  return (
    <>
      <section className="mb-6 grid gap-3 sm:grid-cols-2">
        <Link
          href="/buyer"
          className="group flex items-center justify-between rounded-xl border border-cyan-400/20 bg-cyan-400/[0.07] p-5 transition-colors hover:bg-cyan-400/[0.12]"
        >
          <span className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-lg bg-cyan-400/10 text-cyan-300">
              <ScanLine className="size-5" />
            </span>
            <span>
              <span className="block text-sm font-semibold text-white">Verify a Package</span>
              <span className="mt-1 block text-xs text-slate-400">Gasless buyer verification</span>
            </span>
          </span>
          <ExternalLink className="size-4 text-cyan-300 transition-transform group-hover:translate-x-1" />
        </Link>

        <Link
          href="/simulator"
          className="group flex items-center justify-between rounded-xl border border-red-400/15 bg-red-400/[0.045] p-5 transition-colors hover:bg-red-400/[0.09]"
        >
          <span className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-lg bg-red-400/10 text-red-300">
              <ShieldAlert className="size-5" />
            </span>
            <span>
              <span className="block text-sm font-semibold text-white">Run Attack Simulator</span>
              <span className="mt-1 block text-xs text-slate-400">Test clone detection and quarantine</span>
            </span>
          </span>
          <ExternalLink className="size-4 text-red-300 transition-transform group-hover:translate-x-1" />
        </Link>
      </section>

      <section className="mb-5 rounded-xl border border-white/[0.07] bg-[#0b1821] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Deployment verification</h2>
            <p className="mt-1 text-xs text-slate-500">
              Live bytecode checks against the Base Sepolia RPC
            </p>
          </div>
          <span
            className={`rounded-full border px-3 py-1 text-[10px] font-semibold ${
              verifiedCount === 4
                ? "border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-300"
                : "border-amber-400/20 bg-amber-400/[0.08] text-amber-300"
            }`}
          >
            {checks.error
              ? "RPC CHECK FAILED"
              : `${verifiedCount}/4 CONTRACTS VERIFIED`}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {contractNames.map((name) => {
            const status = checks.contracts[name];
            const address = CONTRACTS[name].address;
            const explorerUrl = PROOF_BIN_DEPLOYMENT.explorerUrls[name];

            return (
              <div key={name} className="rounded-lg border border-white/[0.07] bg-white/[0.015] p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-200">{contractLabels[name]}</p>
                  {status === "verified" ? (
                    <CheckCircle2 className="size-4 text-emerald-300" />
                  ) : status === "missing" || status === "error" ? (
                    <CircleAlert className="size-4 text-red-300" />
                  ) : (
                    <Activity className="size-4 animate-pulse text-amber-300" />
                  )}
                </div>
                <p className="mt-3 break-all font-mono text-[10px] text-slate-500">
                  {shortHash(address)}
                </p>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-slate-400">
                    {status === "verified"
                      ? "BYTECODE FOUND"
                      : status === "missing"
                        ? "NO BYTECODE"
                        : status === "error"
                          ? "CHECK FAILED"
                          : "CHECKING..."}
                  </span>
                  <a
                    href={explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] text-cyan-300 hover:text-cyan-200"
                  >
                    BaseScan <ExternalLink className="size-3" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[10px] text-slate-500">
          <span>Network: Base Sepolia</span>
          <span>Expected chain ID: {BASE_SEPOLIA_CHAIN_ID}</span>
          <span>
            RPC chain: {checks.chainId === null ? "Not confirmed" : checks.chainId}
          </span>
        </div>
        {checks.error && (
          <p role="alert" className="mt-3 text-xs text-red-300">
            {checks.error}
          </p>
        )}
      </section>

      <section className="mb-5 rounded-xl border border-white/[0.07] bg-[#0b1821]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">On-chain activity ledger</h2>
            <p className="mt-1 text-xs text-slate-500">
              Seeded deployment lifecycle · Base Sepolia
            </p>
          </div>
          <span className="rounded border border-amber-400/20 bg-amber-400/[0.08] px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-amber-300">
            Seeded demo transactions
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 border-b border-white/[0.06] p-5 sm:grid-cols-4">
          {[
            { label: "Recorded transactions", value: activity.length, icon: Activity },
            { label: "Batch units registered", value: 10000, icon: Boxes },
            { label: "Genuine intake", value: 1, icon: PackageCheck },
            { label: "Clone detection", value: 1, icon: ShieldAlert },
          ].map(({ label, value, icon: Icon }) => (
            <div key={label} className="rounded-lg bg-white/[0.025] p-3">
              <Icon className="size-4 text-cyan-300" />
              <p className="mt-2 text-xl font-semibold text-white">{formatNumber(value)}</p>
              <p className="mt-1 text-[10px] text-slate-500">{label}</p>
            </div>
          ))}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-left">
            <thead>
              <tr className="border-b border-white/[0.07] text-[10px] uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3 font-medium">Block</th>
                <th className="px-5 py-3 font-medium">Transaction</th>
                <th className="px-5 py-3 font-medium">Contract</th>
                <th className="px-5 py-3 font-medium">Gas used</th>
                <th className="px-5 py-3 font-medium">Explorer</th>
              </tr>
            </thead>
            <tbody>
              {activity.map((item) => (
                <tr key={item.txHash} className="border-b border-white/[0.05] text-xs last:border-0">
                  <td className="px-5 py-4 font-mono text-slate-500">
                    {formatNumber(item.blockNumber)}
                  </td>
                  <td className="px-5 py-4">
                    <p className="max-w-[300px] text-slate-200">
                      {transactionLabels[item.step] ?? item.step}
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-slate-600">
                      {shortHash(item.txHash)}
                    </p>
                  </td>
                  <td className="px-5 py-4 text-slate-400">{item.contract}</td>
                  <td className="px-5 py-4 font-mono text-slate-400">
                    {formatNumber(item.gasUsed)}
                  </td>
                  <td className="px-5 py-4">
                    <a
                      href={item.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`View ${item.step} transaction on BaseScan`}
                      className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200"
                    >
                      View <ExternalLink className="size-3" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

