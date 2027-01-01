import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Activity, Radio } from "lucide-react";

export function NetworkBadge({ compact = false }: { compact?: boolean }) {
  return (
    <div
      aria-label="Base Sepolia, chain ID 84532, wallet not connected"
      className={`flex items-center gap-2 rounded-lg border border-white/[0.07] bg-white/[0.025] ${
        compact ? "px-2.5 py-2" : "px-3 py-3"
      }`}
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-md border border-cyan-400/10 bg-cyan-400/[0.06] text-cyan-300">
        <Radio aria-hidden="true" className="size-3.5" />
      </span>
      <span className="min-w-0">
        <span className="block text-[11px] font-semibold text-slate-200">Base Sepolia</span>
        {!compact && (
          <span className="mt-1 block font-mono text-[9px] text-slate-500">
            CHAIN ID 84532 · WALLET OFFLINE
          </span>
        )}
      </span>
      {compact && <span className="sr-only">Wallet is not connected</span>}
    </div>
  );
}

export function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && (
          <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-cyan-400">
            {eyebrow}
          </div>
        )}
        <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-[28px]">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  action,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-white/[0.07] bg-[#0b1821] ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <div>
            {title && <h2 className="text-sm font-semibold text-slate-100">{title}</h2>}
            {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
  tone = "cyan",
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
  tone?: "cyan" | "emerald" | "amber" | "red";
}) {
  const tones = {
    cyan: "bg-cyan-400/[0.08] text-cyan-300 border-cyan-400/10",
    emerald: "bg-emerald-400/[0.08] text-emerald-300 border-emerald-400/10",
    amber: "bg-amber-400/[0.08] text-amber-300 border-amber-400/10",
    red: "bg-red-400/[0.08] text-red-300 border-red-400/10",
  };
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#0b1821] p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">{label}</p>
          <p className="mt-3 text-[26px] font-semibold tracking-tight text-white">{value}</p>
        </div>
        <div className={`grid size-9 place-items-center rounded-lg border ${tones[tone]}`}>
          <Icon className="size-4" />
        </div>
      </div>
      <p className="mt-3 text-[11px] text-slate-500">{detail}</p>
    </div>
  );
}

export function DemoLabel({ children = "DEMO" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded border border-amber-400/20 bg-amber-400/[0.08] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.16em] text-amber-300">
      {children}
    </span>
  );
}

export function DemoWarning({
  title = "Demo environment",
  children,
  className = "",
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex items-start gap-3 rounded-lg border border-amber-400/15 bg-amber-400/[0.045] px-4 py-3 ${className}`}
      role="note"
    >
      <Activity aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-300" />
      <p className="text-xs leading-5 text-amber-100/80">
        <span className="font-semibold text-amber-200">{title}: </span>
        {children}
      </p>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  detail,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  detail: string;
  action?: ReactNode;
}) {
  return (
    <div className="grid min-h-40 place-items-center rounded-lg border border-dashed border-white/[0.09] bg-white/[0.012] p-6 text-center">
      <div>
        {Icon && (
          <span className="mx-auto grid size-10 place-items-center rounded-lg border border-white/[0.07] bg-white/[0.025] text-slate-500">
            <Icon aria-hidden="true" className="size-4" />
          </span>
        )}
        <h3 className="mt-3 text-sm font-medium text-slate-200">{title}</h3>
        <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-slate-500">{detail}</p>
        {action && <div className="mt-4">{action}</div>}
      </div>
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger";
}) {
  const variants = {
    primary: "border-cyan-300 bg-cyan-300 text-[#071016] hover:bg-cyan-200",
    secondary: "border-white/[0.1] bg-white/[0.03] text-slate-200 hover:bg-white/[0.07]",
    danger: "border-red-400/20 bg-red-400/[0.07] text-red-200 hover:bg-red-400/[0.12]",
  };
  return (
    <button
      {...props}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#071016] disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export interface ActivityItem {
  time: string;
  reference: string;
  title: string;
  description: string;
  tone?: "cyan" | "emerald" | "amber" | "red";
}

export function ActivityFeed({ items }: { items: ActivityItem[] }) {
  return (
    <ol className="divide-y divide-white/[0.05]">
      {items.map((item) => {
        const tones = {
          cyan: "bg-cyan-300",
          emerald: "bg-emerald-300",
          amber: "bg-amber-300",
          red: "bg-red-300",
        };
        return (
          <li key={item.reference} className="flex gap-3 px-5 py-4">
            <span className="relative mt-1.5 flex size-2 shrink-0">
              <span className={`size-2 rounded-full ${tones[item.tone ?? "cyan"]}`} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-medium text-slate-200">{item.title}</p>
                <DemoLabel>DEMO DATA</DemoLabel>
              </div>
              <p className="mt-1 text-[11px] leading-5 text-slate-500">{item.description}</p>
              <p className="mt-2 flex flex-wrap gap-x-3 font-mono text-[9px] uppercase tracking-[0.08em] text-slate-600">
                <span>{item.reference}</span>
                <span>{item.time}</span>
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function StatusBadge({
  status,
  tone,
}: {
  status: string;
  tone: "green" | "red" | "amber" | "cyan";
}) {
  const tones = {
    green: "border-emerald-400/15 bg-emerald-400/[0.08] text-emerald-300",
    red: "border-red-400/15 bg-red-400/[0.08] text-red-300",
    amber: "border-amber-400/15 bg-amber-400/[0.08] text-amber-300",
    cyan: "border-cyan-400/15 bg-cyan-400/[0.08] text-cyan-300",
  };
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-semibold ${tones[tone]}`}>
      {status}
    </span>
  );
}
