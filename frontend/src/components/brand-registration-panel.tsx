"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { CONTRACT_ROLES, contractReads } from "@/lib/contract-reads";
import { BASE_SEPOLIA_CHAIN_ID } from "@/lib/chain-config";
import { CONTRACTS } from "@/lib/contracts";
import type { MerkleBatchPreview } from "@/lib/merkle";

const PBKDF2_ITERATIONS = 310000;

type RoleStatus = "disconnected" | "wrong-network" | "checking" | "authorized" | "unauthorized" | "error";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function normalizeCid(value: string): string {
  const cid = value.trim().replace(/^ipfs:\/\//i, "");
  if (!/^(b[a-z2-7]{20,}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid)) {
    throw new Error("Enter a valid IPFS CID (CIDv1 or CIDv0).");
  }
  return cid;
}

async function encryptManifest(
  batch: MerkleBatchPreview,
  passphrase: string,
): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Secure browser encryption is unavailable. Use HTTPS or localhost.");
  }

  const encoder = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const passwordKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  const encryptionKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );

  const manifest = {
    format: "ProofBin encrypted batch manifest",
    version: 1,
    batchId: batch.batchId,
    batchName: batch.batchName,
    merkleRoot: batch.root,
    unitCount: batch.size,
    units: batch.units.map((unit) => ({
      unitId: unit.unitId,
      secret: unit.secret,
      secretHash: unit.secretHash,
      proof: unit.proof,
    })),
  };

  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    encryptionKey,
    encoder.encode(JSON.stringify(manifest)),
  );

  return JSON.stringify(
    {
      format: "ProofBin encrypted manifest envelope",
      version: 1,
      kdf: {
        name: "PBKDF2",
        hash: "SHA-256",
        iterations: PBKDF2_ITERATIONS,
        salt: toBase64(salt),
      },
      cipher: {
        name: "AES-256-GCM",
        iv: toBase64(iv),
        ciphertext: toBase64(new Uint8Array(ciphertext)),
      },
    },
    null,
    2,
  );
}

export default function BrandRegistrationPanel({
  batch,
}: {
  batch: MerkleBatchPreview;
}) {
  const { address, chainId, isConnected } = useAccount();
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();

  const [roleStatus, setRoleStatus] = useState<RoleStatus>("disconnected");
  const [roleError, setRoleError] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [confirmPassphrase, setConfirmPassphrase] = useState("");
  const [encrypting, setEncrypting] = useState(false);
  const [encryptedReady, setEncryptedReady] = useState(false);
  const [cidInput, setCidInput] = useState("");
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [txResult, setTxResult] = useState<{
    hash: string;
    gasUsed: string;
    blockNumber: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function checkRole() {
      setRoleError("");
      setRoleStatus("checking");

      if (!isConnected || !address) {
        setRoleStatus("disconnected");
        return;
      }

      if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
        setRoleStatus("wrong-network");
        return;
      }

      try {
        const authorized = await contractReads.hasRole(
          "BatchRegistry",
          CONTRACT_ROLES.BRAND_ROLE,
          address,
        );
        if (!cancelled) {
          setRoleStatus(authorized ? "authorized" : "unauthorized");
        }
      } catch (cause) {
        if (!cancelled) {
          setRoleStatus("error");
          setRoleError(cause instanceof Error ? cause.message : "Could not check brand permission.");
        }
      }
    }

    void checkRole();
    return () => {
      cancelled = true;
    };
  }, [address, chainId, isConnected]);

  async function downloadEncryptedManifest() {
    setError("");

    if (passphrase.length < 12) {
      setError("Use a passphrase of at least 12 characters.");
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError("The passphrases do not match.");
      return;
    }

    setEncrypting(true);
    try {
      const encrypted = await encryptManifest(batch, passphrase);
      const blob = new Blob([encrypted], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `proofbin-${batch.batchId.slice(2, 14)}.encrypted.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      setEncryptedReady(true);
      setPassphrase("");
      setConfirmPassphrase("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Manifest encryption failed.");
    } finally {
      setEncrypting(false);
    }
  }

  async function registerBatch() {
    setError("");
    setTxResult(null);

    if (!isConnected || !address) {
      setError("Connect the authorized brand wallet first.");
      return;
    }
    if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
      setError("Switch MetaMask to Base Sepolia (chain ID 84532).");
      return;
    }
    if (!publicClient) {
      setError("Base Sepolia public client is unavailable.");
      return;
    }
    if (!encryptedReady) {
      setError("Encrypt and download the manifest before registration.");
      return;
    }

    let cid: string;
    try {
      cid = normalizeCid(cidInput);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invalid IPFS CID.");
      return;
    }

    setRegistering(true);
    try {
      const authorized = await contractReads.hasRole(
        "BatchRegistry",
        CONTRACT_ROLES.BRAND_ROLE,
        address,
      );

      if (!authorized) {
        setRoleStatus("unauthorized");
        throw new Error("This wallet does not have BRAND_ROLE on the deployed BatchRegistry.");
      }

      const hash = await writeContractAsync({
        address: CONTRACTS.BatchRegistry.address,
        abi: CONTRACTS.BatchRegistry.abi,
        functionName: "registerBatch",
        args: [batch.batchId, batch.root, cid, BigInt(batch.size)],
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });

      if (receipt.status !== "success") {
        throw new Error("The registration transaction reverted.");
      }

      setTxResult({
        hash,
        gasUsed: receipt.gasUsed.toString(),
        blockNumber: receipt.blockNumber.toString(),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Batch registration failed.");
    } finally {
      setRegistering(false);
    }
  }

  const roleMessage: Record<RoleStatus, string> = {
    disconnected: "Connect your brand wallet to check authorization.",
    "wrong-network": "Switch your wallet to Base Sepolia.",
    checking: "Checking BRAND_ROLE on-chain...",
    authorized: "Wallet is authorized to register batches.",
    unauthorized: "This wallet does not have BRAND_ROLE.",
    error: roleError || "Could not verify wallet authorization.",
  };

  return (
    <section className="mt-5 rounded-xl border border-white/[0.08] bg-[#0b151c] p-5">
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-4 text-cyan-300" />
        <h2 className="text-sm font-semibold text-white">On-chain batch registration</h2>
      </div>

      <p className="mt-2 text-xs leading-5 text-slate-400">
        Encrypt the private unit manifest, upload the encrypted file to IPFS, then register its CID and Merkle commitment on Base Sepolia.
      </p>

      <div className="mt-4 rounded-lg border border-white/[0.07] bg-white/[0.02] p-3">
        <p className="text-[10px] uppercase tracking-wider text-slate-500">Wallet authorization</p>
        <p className={`mt-2 text-xs ${
          roleStatus === "authorized" ? "text-emerald-300" :
          roleStatus === "unauthorized" || roleStatus === "error" ? "text-red-300" :
          "text-amber-200"
        }`}>
          {roleMessage[roleStatus]}
        </p>
        {address && (
          <p className="mt-2 break-all font-mono text-[10px] text-slate-500">{address}</p>
        )}
      </div>

      <div className="mt-5">
        <div className="flex items-center gap-2">
          <LockKeyhole className="size-4 text-cyan-300" />
          <h3 className="text-xs font-semibold text-slate-200">1. Encrypt private manifest</h3>
        </div>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">
          AES-256-GCM encryption with a passphrase-derived key. The passphrase is not uploaded or stored. Keep it safe; losing it means losing access to the manifest.
        </p>

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            placeholder="Encryption passphrase (12+ characters)"
            className="h-10 min-w-0 rounded-lg border border-white/[0.08] bg-[#071016] px-3 text-xs text-slate-200 outline-none focus:border-cyan-400/40"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={confirmPassphrase}
            onChange={(event) => setConfirmPassphrase(event.target.value)}
            placeholder="Confirm passphrase"
            className="h-10 min-w-0 rounded-lg border border-white/[0.08] bg-[#071016] px-3 text-xs text-slate-200 outline-none focus:border-cyan-400/40"
          />
        </div>

        <button
          type="button"
          disabled={encrypting}
          onClick={() => void downloadEncryptedManifest()}
          className="mt-3 inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/[0.08] px-4 text-xs font-medium text-cyan-100 disabled:opacity-50"
        >
          {encrypting && <Loader2 className="size-3.5 animate-spin" />}
          {encrypting ? "Encrypting..." : "Encrypt & download manifest"}
        </button>
        {encryptedReady && (
          <p className="mt-2 text-xs text-emerald-300">
            Encrypted manifest downloaded. Upload that file to your IPFS provider.
          </p>
        )}
      </div>

      <div className="mt-5 border-t border-white/[0.07] pt-5">
        <h3 className="text-xs font-semibold text-slate-200">2. Enter the uploaded IPFS CID</h3>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">
          Upload the downloaded encrypted JSON file manually. Do not upload the original manifest or QR payloads.
        </p>
        <input
          value={cidInput}
          onChange={(event) => setCidInput(event.target.value)}
          placeholder="bafy... or ipfs://bafy..."
          className="mt-3 h-10 w-full rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-xs text-slate-200 outline-none focus:border-cyan-400/40"
        />
      </div>

      <div className="mt-5 border-t border-white/[0.07] pt-5">
        <h3 className="text-xs font-semibold text-slate-200">3. Register on Base Sepolia</h3>
        <p className="mt-2 text-[11px] leading-5 text-slate-500">
          Batch ID, Merkle root, encrypted manifest CID and unit count will be sent to BatchRegistry. Unit secrets are never sent on-chain.
        </p>
        <button
          type="button"
          disabled={registering || roleStatus !== "authorized" || !encryptedReady || !cidInput.trim()}
          onClick={() => void registerBatch()}
          className="mt-3 inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-cyan-400 px-4 text-xs font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {registering && <Loader2 className="size-3.5 animate-spin" />}
          {registering ? "Waiting for confirmation..." : "Register batch"}
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-lg border border-red-400/20 bg-red-400/[0.05] p-3 text-xs text-red-200">
          {error}
        </p>
      )}

      {txResult && (
        <div className="mt-4 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.04] p-4">
          <p className="text-xs font-semibold text-emerald-300">Batch registered successfully</p>
          <p className="mt-2 text-[11px] text-slate-400">Transaction</p>
          <a
            href={`https://sepolia.basescan.org/tx/${txResult.hash}`}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-flex items-center gap-1 break-all font-mono text-[11px] text-cyan-200"
          >
            {txResult.hash}
            <ExternalLink className="size-3 shrink-0" />
          </a>
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div>
              <p className="text-slate-500">Gas used</p>
              <p className="mt-1 font-mono text-slate-200">{txResult.gasUsed}</p>
            </div>
            <div>
              <p className="text-slate-500">Block number</p>
              <p className="mt-1 font-mono text-slate-200">{txResult.blockNumber}</p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
