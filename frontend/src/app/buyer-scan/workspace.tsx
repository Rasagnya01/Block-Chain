"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Html5Qrcode as Html5QrcodeInstance } from "html5-qrcode";
import {
  Camera,
  CheckCircle2,
  CircleHelp,
  Keyboard,
  LockKeyhole,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  StopCircle,
} from "lucide-react";
import { DemoLabel, DemoWarning, PageHeading, Panel, StatusBadge } from "@/components/ui";
import { ContractLookupPanel } from "@/components/contract-lookup";
import { WalletBalanceLookup } from "@/components/wallet-balance-lookup";

type ScanResult = {
  outcome: "genuine" | "clone" | "unknown";
  unitId: string;
  scanCount: number;
};

function extractUnitId(value: string): string {
  try {
    const payload: unknown = JSON.parse(value);
    if (
      typeof payload === "object" &&
      payload !== null &&
      "unitId" in payload &&
      typeof payload.unitId === "string"
    ) {
      return payload.unitId.trim();
    }
  } catch {
    return value.trim();
  }
  return "";
}

export default function BuyerWorkspace() {
  const [mode, setMode] = useState<"camera" | "manual">("camera");
  const [manualValue, setManualValue] = useState("PB-0001-0084");
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [seenUnits, setSeenUnits] = useState<Set<string>>(() => new Set());
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState("Camera is off until you choose Start camera.");
  const [cameraError, setCameraError] = useState("");
  const scannerRef = useRef<Html5QrcodeInstance | null>(null);

  const verifyValue = (value: string) => {
    const unitId = extractUnitId(value);
    if (!unitId) {
      setCameraError("Enter a unit ID or QR payload to preview verification.");
      return;
    }
    setCameraError("");
    const knownSample = unitId === "PB-0001-0084";
    const previousScans = seenUnits.has(unitId);
    const outcome = !knownSample ? "unknown" : previousScans ? "clone" : "genuine";
    const nextSeen = new Set(seenUnits);
    nextSeen.add(unitId);
    setSeenUnits(nextSeen);
    setScanResult({
      outcome,
      unitId,
      scanCount: previousScans ? 2 : 1,
    });
  };

  const startCamera = async () => {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is unavailable here. Use manual input instead.");
      setCameraStatus("Camera API unavailable.");
      return;
    }
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      const scanner = new Html5Qrcode("proofbin-qr-reader", false);
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          verifyValue(decodedText);
          void scanner.stop().then(() => {
            setCameraActive(false);
            setCameraStatus("Scan complete. Start camera again or continue with manual input.");
          }).catch(() => {
            setCameraActive(false);
          });
        },
        () => undefined,
      );
      setCameraActive(true);
      setCameraStatus("Camera active. Align an inner QR seal with the frame.");
    } catch {
      setCameraError("Camera permission was denied or no camera is available. Use manual input.");
      setCameraStatus("Camera could not be started.");
      setCameraActive(false);
      scannerRef.current = null;
    }
  };

  const stopCamera = async () => {
    const scanner = scannerRef.current;
    if (scanner && cameraActive) {
      try {
        await scanner.stop();
      } catch {
        setCameraError("The camera could not be stopped cleanly. Close the tab to release camera access.");
      }
    }
    scannerRef.current = null;
    setCameraActive(false);
    setCameraStatus("Camera is off.");
  };

  useEffect(() => {
    return () => {
      const scanner = scannerRef.current;
      if (scanner?.isScanning) {
        void scanner.stop().catch(() => undefined);
      }
    };
  }, []);

  const submitManual = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    verifyValue(manualValue);
  };

  const resultOutcome = scanResult?.outcome;
  const genuine = resultOutcome === "genuine";
  const cloned = resultOutcome === "clone";

  return (
    <>
      <PageHeading
        eyebrow="Buyer verification / inner seal"
        title="Verify a product seal"
        description="Scan an inner QR or enter a local sample identifier. Verification outcomes are simulated; no chain read, nullifier contract, relay, refund, or wallet is connected."
        action={<DemoLabel>Simulated verification</DemoLabel>}
      />
      <DemoWarning className="mb-5">
        A genuine sample can pass once; repeating its unit identifier triggers the local duplicate-scan demonstration. This does not prove authenticity on Base Sepolia.
      </DemoWarning>

      <div className="mb-5 grid gap-5 xl:grid-cols-2">
        <ContractLookupPanel
          kind="order"
          subtitle="Read an actual order and its dispute state by bytes32 order ID."
        />
        <WalletBalanceLookup />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(300px,.78fr)_minmax(0,1.22fr)]">
        <Panel title="Inner QR scanner" subtitle="Camera is opt-in · manual input is always available">
          <div className="p-5">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={mode === "camera"}
                onClick={() => setMode("camera")}
                className={`flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border px-3 text-xs ${
                  mode === "camera" ? "border-cyan-400/30 bg-cyan-400/[0.09] text-cyan-100" : "border-white/[0.08] text-slate-400"
                }`}
              >
                <Camera aria-hidden="true" className="size-3.5" />
                Camera
              </button>
              <button
                type="button"
                aria-pressed={mode === "manual"}
                onClick={() => setMode("manual")}
                className={`flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg border px-3 text-xs ${
                  mode === "manual" ? "border-cyan-400/30 bg-cyan-400/[0.09] text-cyan-100" : "border-white/[0.08] text-slate-400"
                }`}
              >
                <Keyboard aria-hidden="true" className="size-3.5" />
                Manual entry
              </button>
            </div>

            {mode === "camera" ? (
              <div className="mt-4">
                <div className="relative grid aspect-[4/3] min-h-[220px] place-items-center overflow-hidden rounded-xl border border-cyan-400/15 bg-[#050b0f]">
                  <div id="proofbin-qr-reader" className="h-full w-full" />
                  {!cameraActive && (
                    <div className="pointer-events-none absolute inset-0 grid place-items-center">
                      <div className="text-center">
                        <span className="mx-auto grid size-12 place-items-center rounded-full border border-cyan-400/20 bg-cyan-400/[0.06] text-cyan-300">
                          <ScanLine aria-hidden="true" className="size-5" />
                        </span>
                        <p className="mt-3 text-xs text-slate-300">Inner seal camera preview</p>
                        <p className="mt-1 text-[10px] text-slate-600">Camera permission requested only after opt-in</p>
                      </div>
                    </div>
                  )}
                </div>
                <p aria-live="polite" className="mt-3 text-[10px] leading-5 text-slate-500">{cameraStatus}</p>
                <button
                  type="button"
                  onClick={cameraActive ? stopCamera : startCamera}
                  className={`mt-3 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border px-3 text-xs font-semibold ${
                    cameraActive
                      ? "border-red-400/20 bg-red-400/[0.06] text-red-200"
                      : "border-white/[0.1] bg-white/[0.03] text-slate-200 hover:bg-white/[0.07]"
                  }`}
                >
                  {cameraActive ? <StopCircle aria-hidden="true" className="size-4" /> : <Camera aria-hidden="true" className="size-4" />}
                  {cameraActive ? "Stop camera" : "Start camera"}
                </button>
              </div>
            ) : (
              <form className="mt-4" onSubmit={submitManual}>
                <label htmlFor="manual-seal" className="mb-2 block text-xs font-medium text-slate-400">
                  Unit ID or inner QR payload
                </label>
                <textarea
                  id="manual-seal"
                  rows={4}
                  value={manualValue}
                  onChange={(event) => setManualValue(event.target.value)}
                  className="w-full resize-y rounded-lg border border-white/[0.08] bg-[#071016] px-3 py-3 font-mono text-[11px] leading-5 text-slate-200 outline-none focus:border-cyan-400/40"
                  autoComplete="off"
                />
                <p className="mt-2 text-[10px] leading-4 text-slate-600">
                  Raw inner payload remains in this tab and is never sent to a service.
                </p>
                <button type="submit" className="mt-4 min-h-10 w-full rounded-lg bg-cyan-300 px-4 text-xs font-semibold text-[#071016] hover:bg-cyan-200">
                  Preview local verification
                </button>
              </form>
            )}

            {cameraError && (
              <p role="alert" className="mt-3 rounded-md border border-amber-400/15 bg-amber-400/[0.04] px-3 py-2 text-xs leading-5 text-amber-200">
                {cameraError}
              </p>
            )}

            <div className="mt-5 border-t border-white/[0.06] pt-4">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Sample scenarios</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode("manual");
                    setManualValue("PB-0001-0084");
                    setCameraError("");
                  }}
                  className="min-h-10 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.04] px-2 text-[10px] font-medium text-emerald-200"
                >
                  Load genuine sample
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("manual");
                    setManualValue("PB-0001-0084");
                    setSeenUnits((current) => new Set([...current, "PB-0001-0084"]));
                    setCameraError("");
                  }}
                  className="min-h-10 rounded-lg border border-red-400/20 bg-red-400/[0.04] px-2 text-[10px] font-medium text-red-200"
                >
                  Load repeated seal
                </button>
              </div>
            </div>
          </div>
        </Panel>

        <Panel
          title="Verification result"
          subtitle="Outcome generated by local sample rules"
          action={<DemoLabel>DEMO RESULT</DemoLabel>}
        >
          <div className="p-5">
            {scanResult ? (
              <div
                className={`rounded-xl border p-5 ${
                  genuine
                    ? "border-emerald-400/15 bg-emerald-400/[0.045]"
                    : cloned
                      ? "border-red-400/15 bg-red-400/[0.045]"
                      : "border-amber-400/15 bg-amber-400/[0.045]"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className={`grid size-10 shrink-0 place-items-center rounded-full ${
                      genuine ? "bg-emerald-400/10 text-emerald-300" : cloned ? "bg-red-400/10 text-red-300" : "bg-amber-400/10 text-amber-300"
                    }`}>
                      {genuine ? <CheckCircle2 aria-hidden="true" className="size-5" /> : cloned ? <ShieldAlert aria-hidden="true" className="size-5" /> : <CircleHelp aria-hidden="true" className="size-5" />}
                    </span>
                    <div>
                      <StatusBadge
                        status={genuine ? "Sample unique" : cloned ? "Duplicate suspected" : "No sample match"}
                        tone={genuine ? "green" : cloned ? "red" : "amber"}
                      />
                      <h2 className="mt-2 text-lg font-semibold text-slate-100">
                        {genuine ? "First sample scan" : cloned ? "Repeated unit identifier" : "Verification unavailable"}
                      </h2>
                      <p className="mt-1 text-xs leading-5 text-slate-400">
                        {genuine
                          ? "The demo rules have not seen this sample unit in the current tab."
                          : cloned
                            ? "This sample unit ID has already been presented in this tab; clone detection is simulated."
                            : "This identifier is not part of the available local sample set. No authenticity claim can be made."}
                      </p>
                    </div>
                  </div>
                  <DemoLabel>SIMULATED</DemoLabel>
                </div>
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  {[
                    ["Unit ID", scanResult.unitId],
                    ["Seller", "Aster Electronics · demo"],
                    ["Bin", cloned ? "WH-BIN-041 · flagged" : "WH-BIN-041"],
                  ].map(([label, value]) => (
                    <div key={label} className="min-w-0 rounded-lg border border-white/[0.06] bg-black/10 p-3">
                      <p className="text-[10px] text-slate-500">{label}</p>
                      <p className="mt-2 break-all text-xs font-medium text-slate-300">{value}</p>
                    </div>
                  ))}
                </div>
                <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.1em] text-slate-600">
                  Local scans observed · {scanResult.scanCount}
                </p>
              </div>
            ) : (
              <div className="grid min-h-56 place-items-center rounded-xl border border-dashed border-white/[0.08] bg-white/[0.01] p-6 text-center">
                <div>
                  <span className="mx-auto grid size-11 place-items-center rounded-lg border border-white/[0.07] bg-white/[0.025] text-slate-500">
                    <ShieldCheck aria-hidden="true" className="size-5" />
                  </span>
                  <p className="mt-3 text-sm font-medium text-slate-200">Awaiting sample scan</p>
                  <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">
                    Scan with camera or load a local sample scenario. Results remain illustrative until contracts are deployed.
                  </p>
                </div>
              </div>
            )}
          </div>
        </Panel>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Panel title="Seller escrow split" subtitle="Illustrative Track 2 economics · no funds held">
          <div className="p-5">
            <div className="flex h-3 overflow-hidden rounded-full bg-white/[0.05]" role="img" aria-label="Illustrative escrow split: 80 percent seller share and 20 percent buyer protection">
              <div className="w-[80%] bg-cyan-300" />
              <div className="w-[20%] bg-amber-300" />
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-cyan-400/10 bg-cyan-400/[0.04] p-3">
                <p className="text-[10px] uppercase tracking-[0.1em] text-slate-500">Seller release</p>
                <p className="mt-1 text-xl font-semibold text-cyan-200">80%</p>
              </div>
              <div className="rounded-lg border border-amber-400/10 bg-amber-400/[0.04] p-3">
                <p className="text-[10px] uppercase tracking-[0.1em] text-slate-500">Buyer protection</p>
                <p className="mt-1 text-xl font-semibold text-amber-200">20%</p>
              </div>
            </div>
            <p className="mt-3 text-[10px] leading-5 text-slate-500">
              No escrow deposit, gasless relay, payout, or refund has occurred.
            </p>
          </div>
        </Panel>

        <Panel title="Privacy X-ray" subtitle="What a future proof may expose">
          <div className="grid grid-cols-2 divide-x divide-white/[0.07] p-5">
            <div className="pr-4">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-200">
                <ShieldCheck aria-hidden="true" className="size-3.5" />
                Public commitment
              </div>
              <ul className="mt-3 space-y-2 text-[11px] leading-5 text-slate-400">
                <li>Merkle root</li>
                <li>Salted unit hashes</li>
                <li>Warehouse bin metadata</li>
                <li>Encrypted evidence reference</li>
              </ul>
            </div>
            <div className="pl-4">
              <div className="flex items-center gap-2 text-xs font-medium text-amber-200">
                <LockKeyhole aria-hidden="true" className="size-3.5" />
                Private data
              </div>
              <ul className="mt-3 space-y-2 text-[11px] leading-5 text-slate-400">
                <li>Buyer identity and contact</li>
                <li>Inner seal secret</li>
                <li>Unencrypted evidence contents</li>
                <li>Private seller records</li>
              </ul>
            </div>
          </div>
          <p className="border-t border-white/[0.05] px-5 py-3 text-[10px] leading-5 text-slate-500">
            Privacy boundaries shown are a design preview, not a deployed privacy mechanism.
          </p>
        </Panel>
      </div>
    </>
  );
}
