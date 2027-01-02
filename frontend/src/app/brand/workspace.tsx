"use client";

import { useState, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  CircleDashed,
  KeyRound,
  Layers3,
  Printer,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Button, DemoLabel, DemoWarning, PageHeading, Panel } from "@/components/ui";
import { ContractLookupPanel } from "@/components/contract-lookup";
import BrandRegistrationPanel from "@/components/brand-registration-panel";
import {
  createMerkleBatchPreview,
  type MerkleBatchPreview,
} from "@/lib/merkle";

const CODE39: Record<string, string> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  "*": "nwnnwnwnn",
};

function Code39Barcode({ value }: { value: string }) {
  const text = `*${value.toUpperCase()}*`;
  const unit = 2;
  const barRects: Array<{ x: number; width: number }> = [];
  let x = 0;
  for (const character of text) {
    const pattern = CODE39[character];
    if (!pattern) continue;
    for (let index = 0; index < pattern.length; index += 1) {
      const width = pattern[index] === "w" ? unit * 3 : unit;
      if (index % 2 === 0) barRects.push({ x, width });
      x += width;
    }
    x += unit;
  }

  return (
    <svg
      role="img"
      aria-label={`Code 39 outer barcode for ${value}`}
      viewBox={`0 0 ${x} 52`}
      className="h-12 w-full max-w-[280px]"
    >
      {barRects.map((bar, index) => (
        <rect key={index} x={bar.x} y="0" width={bar.width} height="52" fill="#071016" />
      ))}
    </svg>
  );
}

export default function BrandWorkspace() {
  const [batchSize, setBatchSize] = useState(1000);
  const [batchName, setBatchName] = useState("Spring 2027 launch");
  const [batch, setBatch] = useState<MerkleBatchPreview | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState("");

  const generateBatch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setIsGenerating(true);
    try {
      const preview = await createMerkleBatchPreview(batchName, batchSize);
      setBatch(preview);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate this local preview.");
    } finally {
      setIsGenerating(false);
    }
  };

  const sampleUnit = batch?.units[0];
  const qrPayload = sampleUnit
    ? JSON.stringify({
        v: 1,
        batchId: sampleUnit.batchId,
        unitId: sampleUnit.unitId,
        secret: sampleUnit.secret,
        secretHash: sampleUnit.secretHash,
        proof: sampleUnit.proof,
      })
    : "";

  return (
    <>
      <PageHeading
        eyebrow="Brand operations / issuance"
        title="Register a product batch"
        description="Create a local inventory identity preview and print a sample seal label. No contract is configured and nothing is registered on-chain."
        action={<DemoLabel>Local generation only</DemoLabel>}
      />

      <DemoWarning className="mb-5">
        Unit secrets are generated in this browser session and appear only inside the inner QR preview. This is a demo artifact, not a brand registration.
      </DemoWarning>

      <div className="mb-5">
        <ContractLookupPanel
          kind="batch"
          subtitle="Inspect an actual registered batch by its bytes32 ID. Local previews are not queried."
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(300px,.8fr)_minmax(0,1.2fr)]">
        <Panel title="Batch configuration" subtitle="Select an issuance run and local quantity">
          <form className="space-y-5 p-5" onSubmit={generateBatch}>
            <div>
              <label htmlFor="batch-name" className="mb-2 block text-xs font-medium text-slate-400">
                Batch name
              </label>
              <input
                id="batch-name"
                value={batchName}
                maxLength={48}
                required
                onChange={(event) => setBatchName(event.target.value)}
                className="h-11 w-full rounded-lg border border-white/[0.08] bg-[#071016] px-3 text-sm text-slate-200 outline-none transition focus:border-cyan-400/40"
              />
            </div>
            <fieldset>
              <legend className="mb-2 text-xs font-medium text-slate-400">Batch size</legend>
              <div className="grid grid-cols-3 gap-2">
                {[100, 1000, 10000].map((size) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={batchSize === size}
                    onClick={() => setBatchSize(size)}
                    className={`min-h-11 rounded-lg border text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${
                      batchSize === size
                        ? "border-cyan-400/30 bg-cyan-400/[0.09] text-cyan-100"
                        : "border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/[0.14]"
                    }`}
                  >
                    {size.toLocaleString()}
                  </button>
                ))}
              </div>
            </fieldset>
            <Button type="submit" disabled={isGenerating} className="w-full">
              {isGenerating ? (
                <CircleDashed aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <RefreshCw aria-hidden="true" className="size-4" />
              )}
              {isGenerating ? "Generating local proofs…" : "Generate batch & proofs"}
            </Button>
            <p aria-live="polite" className="text-[11px] leading-5 text-slate-500">
              {isGenerating
                ? `Creating ${batchSize.toLocaleString()} bytes32 unit identifiers, secrets, and Keccak-256 leaves.`
                : "Secrets are held in component memory only. They are not uploaded or persisted."}
            </p>
            {error && (
              <p role="alert" className="rounded-md border border-red-400/15 bg-red-400/[0.05] px-3 py-2 text-xs text-red-200">
                {error}
              </p>
            )}
          </form>
        </Panel>

        <Panel
          title="Issuance preview"
          subtitle={batch ? `${batch.batchName} · ${batch.batchId}` : "Waiting for local generation"}
          action={batch ? <DemoLabel>Not committed</DemoLabel> : undefined}
        >
          {batch && sampleUnit ? (
            <div className="grid gap-5 p-5 md:grid-cols-[minmax(0,1fr)_minmax(240px,.8fr)]">
              <div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">Local units</p>
                    <p className="mt-2 text-xl font-semibold text-white">{batch.size.toLocaleString()}</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-slate-500">Hash function</p>
                    <p className="mt-2 font-mono text-sm text-cyan-200">Keccak-256</p>
                  </div>
                </div>
                <div className="mt-4">
                  <p className="mb-2 text-xs font-medium text-slate-400">Sample unit identifiers</p>
                  <div className="space-y-2">
                    {batch.units.slice(0, 3).map((unit) => (
                      <div key={unit.unitId} className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] px-3 py-2.5">
                        <span className="break-all font-mono text-[10px] text-slate-300">{unit.unitId}</span>
                        <DemoLabel>LOCAL</DemoLabel>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="mt-4 flex items-start gap-2 rounded-md border border-cyan-400/10 bg-cyan-400/[0.035] px-3 py-2.5 text-[11px] leading-5 text-slate-400">
                  <KeyRound aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-cyan-300" />
                  {sampleUnit.proof.length} sibling hashes prove the sample unit against this local Merkle root.
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.07] bg-[#071016] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">Sample seal label</span>
                  <DemoLabel>Preview</DemoLabel>
                </div>
                <div className="rounded-lg bg-white p-3">
                  <div className="text-[9px] font-bold uppercase tracking-[0.15em] text-slate-500">
                    Outer barcode · public unit ID
                  </div>
                  <Code39Barcode value={sampleUnit.unitId} />
                  <p className="break-all text-center font-mono text-[9px] text-slate-700">{sampleUnit.unitId}</p>
                  <div className="my-3 border-t border-dashed border-slate-300" />
                  <div className="flex items-center gap-3">
                    <QRCodeSVG
                      value={qrPayload}
                      size={88}
                      level="M"
                      fgColor="#071016"
                      aria-label="Inner QR with bytes32 batch ID, unit ID, secret, secret hash and Merkle inclusion proof"
                    />
                    <div className="min-w-0">
                      <p className="text-[9px] font-bold uppercase tracking-[0.12em] text-slate-700">
                        Inner seal · private payload
                      </p>
                      <p className="mt-1 break-all font-mono text-[8px] leading-4 text-slate-500">
                        ID + secret + proof
                      </p>
                      <p className="mt-2 text-[8px] leading-3 text-slate-500">
                        Keep sealed until buyer verification
                      </p>
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-4 w-full"
                  onClick={() => window.print()}
                >
                  <Printer aria-hidden="true" className="size-3.5" />
                  Print sample label
                </Button>
              </div>
            </div>
          ) : (
            <div className="p-5">
              <div className="grid min-h-56 place-items-center rounded-lg border border-dashed border-white/[0.08] bg-white/[0.01] p-6 text-center">
                <div>
                  <span className="mx-auto grid size-11 place-items-center rounded-lg border border-white/[0.07] bg-white/[0.025] text-slate-500">
                    <Layers3 aria-hidden="true" className="size-5" />
                  </span>
                  <p className="mt-3 text-sm font-medium text-slate-200">No batch preview yet</p>
                  <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">
                    Configure a name and size, then generate local unit identifiers and a Merkle proof.
                  </p>
                </div>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Local Merkle commitment"
        subtitle="Computed in this browser · no chain interaction"
        action={batch ? <DemoLabel>DEMO DATA</DemoLabel> : undefined}
        className="mt-5"
      >
        {batch ? (
          <div className="grid gap-4 p-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div>
              <div className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Solidity-compatible Keccak-256 root</div>
              <div className="mt-2 break-all rounded-md border border-white/[0.06] bg-[#071016] px-3 py-3 font-mono text-[11px] leading-5 text-cyan-200">
                {batch.root}
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs text-emerald-300">
              <ShieldCheck aria-hidden="true" className="size-4" />
              <Check aria-hidden="true" className="size-3.5" />
              Local proof generated
            </div>
          </div>
        ) : (
          <div className="p-5">
            <p className="font-mono text-xs text-slate-600">Root preview appears after local generation.</p>
          </div>
        )}
      </Panel>

      {batch && <BrandRegistrationPanel batch={batch} />}

      {sampleUnit && (
        <div className="print-only-label" aria-hidden="true">
          <div className="mx-auto max-w-[360px] border-2 border-dashed border-slate-400 p-5 text-slate-900">
            <div className="flex items-center justify-between">
              <strong className="text-sm tracking-wide">PROOFBIN · SAMPLE SEAL</strong>
              <span className="text-[9px] uppercase tracking-widest">DEMO ONLY</span>
            </div>
            <div className="mt-4 border-y border-slate-300 py-3">
              <Code39Barcode value={sampleUnit.unitId} />
              <p className="mt-1 break-all text-center font-mono text-[10px]">{sampleUnit.unitId}</p>
            </div>
            <div className="mt-4 flex items-center gap-4">
              <QRCodeSVG value={qrPayload} size={112} level="M" fgColor="#071016" />
              <p className="text-xs leading-5">
                Inner seal QR contains the local secret and proof. Not an on-chain registration.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
