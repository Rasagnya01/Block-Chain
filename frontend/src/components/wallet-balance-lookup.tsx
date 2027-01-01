"use client";

import { useQuery } from "@tanstack/react-query";
import { RotateCw, Search } from "lucide-react";
import { useState, type FormEvent } from "react";
import { formatUnits } from "viem";
import { useAccount } from "wagmi";
import { Button, DemoLabel, Panel } from "@/components/ui";
import { normalizeAddressInput } from "@/lib/chain-config";
import { contractReads } from "@/lib/contract-reads";

export function WalletBalanceLookup() {
  const { address } = useAccount();
  const [accountInput, setAccountInput] = useState<string | null>(null);
  const [submittedAccount, setSubmittedAccount] = useState("");
  const [validationError, setValidationError] = useState("");
  const visibleAccountInput = accountInput ?? address ?? "";

  const query = useQuery({
    queryKey: ["proofbin", "wallet-public-read", submittedAccount],
    enabled: Boolean(submittedAccount),
    staleTime: 15_000,
    queryFn: async () => {
      const [usdcBalance, vaultWithdrawals, custodyWithdrawals, decimals] = await Promise.all([
        contractReads.getUsdcBalance(submittedAccount),
        contractReads.getPendingWithdrawals("EscrowSlashVault", submittedAccount),
        contractReads.getPendingWithdrawals("CustodyAttestor", submittedAccount),
        contractReads.getUsdcDecimals(),
      ]);
      return { usdcBalance, vaultWithdrawals, custodyWithdrawals, decimals };
    },
  });

  const submitLookup = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmittedAccount("");
    setValidationError("");
    try {
      setSubmittedAccount(normalizeAddressInput(visibleAccountInput.trim(), "Account"));
    } catch (cause) {
      setValidationError(cause instanceof Error ? cause.message : "Enter a valid Ethereum address.");
    }
  };

  return (
    <Panel
      title="Public wallet balances"
      subtitle="USDC and pending withdrawal credits · a wallet connection is optional"
      action={<DemoLabel>READ ONLY</DemoLabel>}
    >
      <div className="p-5">
        <form onSubmit={submitLookup} className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            <label htmlFor="public-balance-address" className="sr-only">Ethereum address</label>
            <input
              id="public-balance-address"
              value={visibleAccountInput}
              onChange={(event) => setAccountInput(event.target.value)}
              placeholder="0x… account address"
              autoComplete="off"
              spellCheck={false}
              className="h-10 w-full rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-[11px] text-slate-200 outline-none focus:border-cyan-400/40"
            />
          </div>
          <Button type="submit" disabled={query.isFetching}>
            <Search aria-hidden="true" className="size-3.5" />
            Read balances
          </Button>
        </form>
        {validationError && <p role="alert" className="mt-3 text-xs text-amber-200">{validationError}</p>}
        {query.isFetching && <p role="status" className="mt-4 text-xs text-slate-400">Reading public balances…</p>}
        {query.isError && (
          <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-400/15 bg-red-400/[0.04] px-3 py-2.5">
            <p className="text-xs text-red-200">Balance read failed. Verify the address and public RPC, then retry.</p>
            <Button type="button" variant="secondary" onClick={() => void query.refetch()}>
              <RotateCw aria-hidden="true" className="size-3.5" />
              Retry
            </Button>
          </div>
        )}
        {query.data && (
          <dl className="mt-4 space-y-2 rounded-lg border border-cyan-400/10 bg-cyan-400/[0.025] p-4">
            {[
              ["Account", submittedAccount],
              ["MockUSDC balance", `${formatUnits(query.data.usdcBalance, query.data.decimals)} USDC`],
              ["Escrow vault pending withdrawals", `${formatUnits(query.data.vaultWithdrawals, query.data.decimals)} USDC`],
              ["Custody pending withdrawals", `${formatUnits(query.data.custodyWithdrawals, query.data.decimals)} USDC`],
            ].map(([label, value]) => (
              <div key={label} className="grid gap-1 border-t border-white/[0.05] pt-2 first:border-0 first:pt-0 sm:grid-cols-[minmax(140px,.45fr)_minmax(0,1fr)] sm:gap-4">
                <dt className="text-[10px] text-slate-500">{label}</dt>
                <dd className="break-all font-mono text-[10px] leading-5 text-slate-300">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </Panel>
  );
}
