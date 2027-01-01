"use client";

import { useQuery } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { BASE_SEPOLIA_CHAIN_ID } from "@/lib/chain-config";
import { contractReads } from "@/lib/contract-reads";

export function ChainStatus({ compact = false }: { compact?: boolean }) {
  const rpcQuery = useQuery({
    queryKey: ["proofbin", "base-sepolia", "rpc-chain-id"],
    queryFn: contractReads.getRpcChainId,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const decimalsQuery = useQuery({
    queryKey: ["proofbin", "mock-usdc", "decimals"],
    queryFn: contractReads.getUsdcDecimals,
    staleTime: 60_000,
  });

  const rpcAvailable = rpcQuery.data === BASE_SEPOLIA_CHAIN_ID;
  const wrongRpcChain =
    rpcQuery.data !== undefined && rpcQuery.data !== BASE_SEPOLIA_CHAIN_ID;

  return (
    <div
      className={`flex min-w-0 items-center gap-2 rounded-md border ${
        rpcQuery.isError || wrongRpcChain
          ? "border-red-400/15 bg-red-400/[0.04]"
          : rpcAvailable
            ? "border-emerald-400/15 bg-emerald-400/[0.04]"
            : "border-white/[0.07] bg-white/[0.025]"
      } ${compact ? "px-2 py-1.5" : "px-3 py-2.5"}`}
      aria-label={
        rpcQuery.isError
          ? "Base Sepolia RPC unavailable"
          : wrongRpcChain
            ? `RPC on wrong chain ${rpcQuery.data}`
            : rpcAvailable
              ? "Base Sepolia RPC connected"
              : "Checking Base Sepolia RPC"
      }
    >
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${
          rpcQuery.isError || wrongRpcChain
            ? "bg-red-300"
            : rpcAvailable
              ? "bg-emerald-300"
              : "animate-pulse bg-amber-300"
        }`}
      />
      <div className="min-w-0">
        <p className="truncate text-[10px] font-semibold text-slate-200">
          {rpcQuery.isError
            ? "RPC unavailable"
            : wrongRpcChain
              ? `RPC chain ${rpcQuery.data}`
              : rpcAvailable
                ? "Base Sepolia RPC online"
                : "Checking public RPC…"}
        </p>
        {!compact && (
          <p className="mt-0.5 text-[9px] text-slate-500">
            {rpcQuery.isError
              ? "Check the public RPC endpoint"
              : rpcAvailable
                ? `Chain ${BASE_SEPOLIA_CHAIN_ID} · MockUSDC decimals ${
                    decimalsQuery.data ?? (decimalsQuery.isError ? "unavailable" : "…")
                  }`
                : "Public reads do not require a connected wallet"}
          </p>
        )}
      </div>
      {(rpcQuery.isError || decimalsQuery.isError) && (
        <button
          type="button"
          onClick={() => {
            void rpcQuery.refetch();
            void decimalsQuery.refetch();
          }}
          aria-label="Retry Base Sepolia connection check"
          className="ml-auto grid size-7 shrink-0 place-items-center rounded border border-white/[0.08] text-slate-300 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200"
        >
          <RotateCw aria-hidden="true" className="size-3" />
        </button>
      )}
    </div>
  );
}
