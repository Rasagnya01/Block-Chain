"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useState } from "react";
import { useAccount, useDisconnect, useSwitchChain } from "wagmi";
import { BASE_SEPOLIA_CHAIN_ID } from "@/lib/chain-config";

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function WalletConnection() {
  const { address, chainId, isConnected } = useAccount();
  const { disconnect } = useDisconnect();
  const { switchChainAsync, isPending } = useSwitchChain();
  const [switchError, setSwitchError] = useState("");

  const switchToBaseSepolia = async () => {
    setSwitchError("");
    try {
      await switchChainAsync({ chainId: BASE_SEPOLIA_CHAIN_ID });
    } catch {
      setSwitchError("Could not switch networks in the connected wallet. Switch to Base Sepolia and retry.");
    }
  };

  return (
    <ConnectButton.Custom>
      {({ account, chain, mounted, openConnectModal }) => {
        if (!mounted) {
          return (
            <span className="rounded-md border border-white/[0.08] px-3 py-2 text-[11px] text-slate-500">
              Checking wallet…
            </span>
          );
        }

        if (!isConnected || !account || !address) {
          return (
            <button
              type="button"
              onClick={openConnectModal}
              className="min-h-9 rounded-md border border-cyan-300 bg-cyan-300 px-3 text-[11px] font-semibold text-[#071016] hover:bg-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200"
            >
              Connect wallet
            </button>
          );
        }

        const wrongNetwork = chainId !== BASE_SEPOLIA_CHAIN_ID;

        return (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span
              className={`rounded-md border px-2.5 py-2 font-mono text-[10px] ${
                wrongNetwork
                  ? "border-amber-400/20 bg-amber-400/[0.06] text-amber-200"
                  : "border-emerald-400/15 bg-emerald-400/[0.05] text-emerald-200"
              }`}
              role="status"
              aria-live="polite"
            >
              {wrongNetwork
                ? `Wrong network · ${chain?.name ?? `Chain ${chainId ?? "unknown"}`}`
                : `Base Sepolia · ${shortAddress(address)}`}
            </span>
            {wrongNetwork && (
              <button
                type="button"
                onClick={() => void switchToBaseSepolia()}
                disabled={isPending}
                className="min-h-9 rounded-md border border-amber-300/20 bg-amber-300/[0.08] px-3 text-[10px] font-semibold text-amber-100 hover:bg-amber-300/[0.14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 disabled:opacity-50"
              >
                {isPending ? "Switching…" : "Switch to Base Sepolia"}
              </button>
            )}
            <button
              type="button"
              onClick={() => disconnect()}
              className="min-h-9 rounded-md border border-white/[0.1] bg-white/[0.03] px-3 text-[10px] font-semibold text-slate-300 hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200"
              aria-label={`Disconnect wallet ${shortAddress(address)}`}
            >
              Disconnect
            </button>
            {switchError && (
              <span role="alert" className="basis-full text-right text-[10px] text-amber-200">
                {switchError}
              </span>
            )}
          </div>
        );
      }}
    </ConnectButton.Custom>
  );
}
