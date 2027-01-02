"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Boxes,
  CircleHelp,
  Gavel,
  LayoutDashboard,
  PackageCheck,
  ShieldAlert,
  ShoppingBag,
  Warehouse,
} from "lucide-react";
import type { ReactNode } from "react";
import { ChainStatus } from "@/components/chain-status";
import { WalletConnection } from "@/components/wallet-connection";
import { NetworkBadge } from "@/components/ui";

const navItems = [
  { href: "/", label: "Overview", icon: LayoutDashboard, match: ["/", "/overview"] },
  { href: "/brand", label: "Brand", icon: PackageCheck, match: ["/brand"] },
  { href: "/warehouse", label: "Warehouse", icon: Warehouse, match: ["/warehouse"] },
  { href: "/buyer", label: "Buyer Scan", icon: ShoppingBag, match: ["/buyer", "/buyer-scan"] },
  { href: "/simulator", label: "Attack Simulator", icon: ShieldAlert, match: ["/simulator", "/attack-simulator"] },
  { href: "/arbiter", label: "Arbiter", icon: Gavel, match: ["/arbiter"] },
];

export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const activeLabel =
    navItems.find((item) => item.match.includes(pathname))?.label ?? "Overview";

  return (
    <div className="min-h-screen bg-[var(--background)] text-slate-100">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[248px] border-r border-white/[0.07] bg-[#09141c] lg:flex lg:flex-col">
        <Link
          href="/"
          className="flex h-[76px] items-center gap-3 border-b border-white/[0.07] px-6"
        >
          <div className="grid size-10 place-items-center rounded-lg border border-cyan-400/20 bg-cyan-400/10 text-cyan-300">
            <Boxes className="size-[19px]" />
          </div>
          <div>
            <div className="text-[15px] font-semibold tracking-tight">ProofBin</div>
            <div className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.2em] text-slate-500">
              custody / proof / trust
            </div>
          </div>
        </Link>

        <nav aria-label="Primary navigation" className="flex-1 space-y-1 px-3 py-5">
          <p className="mb-3 px-3 text-[9px] font-semibold uppercase tracking-[0.18em] text-slate-600">
            Workspace
          </p>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.match.includes(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors ${
                  active
                    ? "border border-cyan-400/10 bg-cyan-400/[0.09] text-cyan-100 shadow-[inset_2px_0_0_#22d3ee]"
                    : "border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200"
                }`}
              >
                <Icon aria-hidden="true" className="size-[17px]" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.07] p-4">
          <NetworkBadge />
          <div className="mt-3 flex items-center gap-2 px-1 text-[10px] text-slate-600">
            <CircleHelp aria-hidden="true" className="size-3.5" />
            Public reads · wallet optional
          </div>
        </div>
      </aside>

      <div className="lg:pl-[248px]">
        <header className="sticky top-0 z-30 flex h-[72px] items-center justify-between border-b border-white/[0.07] bg-[#09141c]/95 px-4 backdrop-blur lg:px-8">
          <div className="flex items-center gap-3 lg:hidden">
            <Link
              href="/"
              aria-label="ProofBin home"
              className="grid size-9 place-items-center rounded-lg border border-cyan-400/20 bg-cyan-400/10 text-cyan-300"
            >
              <Boxes className="size-[19px]" />
            </Link>
            <span className="font-semibold tracking-tight">ProofBin</span>
          </div>
          <div className="hidden items-center gap-2 text-xs text-slate-500 lg:flex">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em]">ProofBin</span>
            <span className="text-slate-700">/</span>
            <span className="text-slate-300">{activeLabel}</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 rounded-full border border-amber-400/15 bg-amber-400/[0.05] px-2.5 py-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.12em] text-amber-300 sm:flex">
              <span className="size-1.5 rounded-full bg-amber-400" />
              Demo environment
            </div>
            <div className="hidden sm:block">
              <ChainStatus compact />
            </div>
            <WalletConnection />
          </div>
        </header>

        <nav
          aria-label="Mobile primary navigation"
          className="scrollbar-none sticky top-[72px] z-20 flex gap-1 overflow-x-auto border-b border-white/[0.07] bg-[#09141c] px-3 py-2 lg:hidden"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.match.includes(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex h-9 shrink-0 items-center gap-2 rounded-md px-3 text-xs ${
                  active ? "bg-cyan-400/10 text-cyan-100" : "text-slate-400"
                }`}
              >
                <Icon aria-hidden="true" className="size-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="px-3 py-2 sm:hidden">
          <ChainStatus compact />
        </div>

        <main className="mx-auto max-w-[1500px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
