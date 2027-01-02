
"use client";

import { useState, type ChangeEvent } from "react";
import {
  getAddress,
  isAddress,
  keccak256,
  toBytes,
  type Address,
  type Hex,
} from "viem";
import {
  useAccount,
  usePublicClient,
  useWalletClient,
  useWriteContract,
} from "wagmi";
import { Button } from "@/components/ui";
import { CONTRACT_ROLES, contractReads } from "@/lib/contract-reads";
import { BASE_SEPOLIA_CHAIN_ID } from "@/lib/chain-config";
import { CONTRACTS } from "@/lib/contracts";
import {
  recoverIntakeSigner,
  signIntakeWithWallet,
  type IntakeAttestationInput,
} from "@/lib/eip712";
import {
  verifyMerkleUnit,
  type MerkleUnit,
} from "@/lib/merkle";

const ITERATIONS = 310000;
const ZERO_BYTES32 = `0x${"0".repeat(64)}` as Hex;

type ImportedManifest = {
  batchId: Hex;
  merkleRoot: Hex;
  unitCount: number;
  units: MerkleUnit[];
};

type ReceiptResult = {
  hash: Hex;
  blockNumber: string;
  gasUsed: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isBytes32(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
}

function decodeBase64(value: unknown, field: string): Uint8Array {
  if (typeof value !== "string" || !value) {
    throw new Error(`Invalid encrypted manifest ${field}.`);
  }

  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    throw new Error(`Could not decode encrypted manifest ${field}.`);
  }
}

async function decryptManifest(
  fileText: string,
  passphrase: string,
): Promise<ImportedManifest> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Browser encryption is unavailable. Use HTTPS or localhost.");
  }

  let envelope: unknown;

  try {
    envelope = JSON.parse(fileText);
  } catch {
    throw new Error("The selected file is not valid JSON.");
  }

  if (
    !isRecord(envelope) ||
    envelope.format !== "ProofBin encrypted manifest envelope" ||
    envelope.version !== 1 ||
    !isRecord(envelope.kdf) ||
    !isRecord(envelope.cipher)
  ) {
    throw new Error("Unsupported ProofBin encrypted manifest format.");
  }

  const { kdf, cipher } = envelope;

  if (
    kdf.name !== "PBKDF2" ||
    kdf.hash !== "SHA-256" ||
    kdf.iterations !== ITERATIONS ||
    cipher.name !== "AES-256-GCM"
  ) {
    throw new Error("Encryption parameters do not match the Brand manifest format.");
  }

  const saltBytes = decodeBase64(kdf.salt, "salt");
  const ivBytes = decodeBase64(cipher.iv, "IV");
  const ciphertextBytes = decodeBase64(cipher.ciphertext, "ciphertext");

  if (saltBytes.length !== 16 || ivBytes.length !== 12) {
    throw new Error("Invalid encryption salt or IV length.");
  }

  const salt = new Uint8Array(saltBytes).buffer;
  const iv = new Uint8Array(ivBytes).buffer;
  const ciphertext = new Uint8Array(ciphertextBytes).buffer;

  const passwordKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  const encryptionKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: ITERATIONS,
      hash: "SHA-256",
    },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );

  let plaintext: ArrayBuffer;

  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      encryptionKey,
      ciphertext,
    );
  } catch {
    throw new Error("Decryption failed. Check the passphrase and selected file.");
  }

  let manifest: unknown;

  try {
    manifest = JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new Error("Decrypted manifest is not valid JSON.");
  }

  if (
    !isRecord(manifest) ||
    manifest.format !== "ProofBin encrypted batch manifest" ||
    manifest.version !== 1 ||
    !isBytes32(manifest.batchId) ||
    !isBytes32(manifest.merkleRoot) ||
    !Number.isSafeInteger(manifest.unitCount) ||
    (manifest.unitCount as number) < 1 ||
    !Array.isArray(manifest.units)
  ) {
    throw new Error("Decrypted manifest has an invalid structure.");
  }

  if (manifest.units.length !== manifest.unitCount) {
    throw new Error("Manifest unit count does not match its unit records.");
  }

  const batchId = manifest.batchId.toLowerCase() as Hex;
  const seen = new Set<string>();

  const units: MerkleUnit[] = manifest.units.map((raw, index) => {
    if (
      !isRecord(raw) ||
      !isBytes32(raw.unitId) ||
      !isBytes32(raw.secret) ||
      !isBytes32(raw.secretHash) ||
      !Array.isArray(raw.proof) ||
      !raw.proof.every(isBytes32)
    ) {
      throw new Error(`Manifest unit ${index + 1} has invalid fields.`);
    }

    const unitId = raw.unitId.toLowerCase();

    if (seen.has(unitId)) {
      throw new Error(`Duplicate unit ID at manifest entry ${index + 1}.`);
    }

    seen.add(unitId);

    return {
      batchId,
      unitId: unitId as Hex,
      secret: raw.secret.toLowerCase() as Hex,
      secretHash: raw.secretHash.toLowerCase() as Hex,
      proof: raw.proof.map((item) => item.toLowerCase() as Hex),
    };
  });

  return {
    batchId,
    merkleRoot: manifest.merkleRoot.toLowerCase() as Hex,
    unitCount: manifest.unitCount as number,
    units,
  };
}

export default function WarehouseLiveIntakePanel() {
  const { address, chainId, isConnected } = useAccount();
  const { data: walletClient } = useWalletClient();
  const publicClient = usePublicClient();
  const { writeContractAsync } = useWriteContract();

  const [fileName, setFileName] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [manifest, setManifest] = useState<ImportedManifest | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [batchBrand, setBatchBrand] = useState<Address | null>(null);
  const [warehouseLabel, setWarehouseLabel] = useState("HYD-WH-02");
  const [binLabel, setBinLabel] = useState("HYD-WH-02-BIN-001");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [receipt, setReceipt] = useState<ReceiptResult | null>(null);

  const selectedUnit = manifest?.units.find(
    (unit) => unit.unitId === selectedUnitId,
  );

  async function importManifest(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setError("");
    setSuccess("");
    setReceipt(null);
    setManifest(null);
    setBatchBrand(null);
    setFileName(file.name);

    if (!passphrase) {
      setError("Enter the manifest passphrase first.");
      return;
    }

    setLoading(true);

    try {
      const imported = await decryptManifest(await file.text(), passphrase);
      const registeredBatch = await contractReads.getBatch(imported.batchId);

      if (!registeredBatch.exists) {
        throw new Error("This batch is not registered on BatchRegistry.");
      }

      if (
        registeredBatch.merkleRoot.toLowerCase() !== imported.merkleRoot ||
        registeredBatch.unitCount !== BigInt(imported.unitCount)
      ) {
        throw new Error("Manifest root or unit count does not match the registered batch.");
      }

      setManifest(imported);
      setBatchBrand(registeredBatch.brand);
      setSelectedUnitId(imported.units[0]?.unitId ?? "");
      setPassphrase("");
      setSuccess(
        `Manifest decrypted and matched to the registered batch. ${imported.unitCount} units loaded.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Manifest import failed.");
    } finally {
      setLoading(false);
      event.target.value = "";
    }
  }

  async function recordLiveIntake() {
    setError("");
    setSuccess("");
    setReceipt(null);

    if (!isConnected || !address) {
      setError("Connect your warehouse wallet first.");
      return;
    }

    if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
      setError("Switch MetaMask to Base Sepolia (chain ID 84532).");
      return;
    }

    if (!walletClient || !publicClient) {
      setError("Wallet or Base Sepolia public client is unavailable.");
      return;
    }

    if (!manifest || !selectedUnit || !batchBrand) {
      setError("Import a registered batch manifest and select a unit.");
      return;
    }

    const warehouseName = warehouseLabel.trim();
    const binName = binLabel.trim();

    if (!warehouseName || !binName) {
      setError("Enter both a warehouse label and a bin label.");
      return;
    }

    if (!isAddress(batchBrand)) {
      setError("Registered seller address is invalid.");
      return;
    }

    setSubmitting(true);

    try {
      const authorized = await contractReads.hasRole(
        "CustodyAttestor",
        CONTRACT_ROLES.WAREHOUSE_ROLE,
        address,
      );

      if (!authorized) {
        throw new Error("Connected wallet does not have WAREHOUSE_ROLE.");
      }

      const paused = await publicClient.readContract({
        address: CONTRACTS.CustodyAttestor.address,
        abi: CONTRACTS.CustodyAttestor.abi,
        functionName: "paused",
      });

      if (paused) {
        throw new Error("CustodyAttestor is paused. Intake is disabled.");
      }

      const existingCustody = await contractReads.getUnitCustody(selectedUnit.unitId);

      if (existingCustody.status !== 0) {
        throw new Error("This unit already has a custody record. Duplicate intake is blocked.");
      }

      const validProof = await verifyMerkleUnit(
        selectedUnit,
        manifest.merkleRoot,
      );

      if (!validProof) {
        throw new Error("Selected unit's secret hash or Merkle proof is invalid.");
      }

      const warehouseId = keccak256(toBytes(warehouseName));
      const binId = keccak256(toBytes(binName));

      if (warehouseId === ZERO_BYTES32 || binId === ZERO_BYTES32) {
        throw new Error("Invalid zero warehouse or bin identifier.");
      }

      const binStatus = await contractReads.getBinStatus(binId);

      if (binStatus !== 0) {
        throw new Error("This bin is not active. Choose a different bin.");
      }

      const assignedWarehouse = await contractReads.getBinWarehouseId(binId);

      if (
        assignedWarehouse !== ZERO_BYTES32 &&
        assignedWarehouse.toLowerCase() !== warehouseId.toLowerCase()
      ) {
        throw new Error("This bin is already assigned to another warehouse.");
      }

      const input: IntakeAttestationInput = {
        unitId: selectedUnit.unitId,
        batchId: manifest.batchId,
        seller: getAddress(batchBrand),
        warehouseId,
        binId,
        timestamp: BigInt(Math.floor(Date.now() / 1000)),
      };

      const signature = await signIntakeWithWallet(
        walletClient,
        input,
        { account: address },
      );

      const recoveredSigner = await recoverIntakeSigner(input, signature);

      if (recoveredSigner.toLowerCase() !== address.toLowerCase()) {
        throw new Error("EIP-712 signature does not match the connected wallet.");
      }

      const hash = await writeContractAsync({
        address: CONTRACTS.CustodyAttestor.address,
        abi: CONTRACTS.CustodyAttestor.abi,
        functionName: "recordIntake",
        args: [
          {
            unitId: selectedUnit.unitId,
            batchId: manifest.batchId,
            seller: getAddress(batchBrand),
            warehouseId,
            binId,
            timestamp: BigInt(input.timestamp),
          },
          signature,
        ],
      });

      const transactionReceipt = await publicClient.waitForTransactionReceipt({ hash });

      if (transactionReceipt.status !== "success") {
        throw new Error("The intake transaction reverted.");
      }

      setReceipt({
        hash,
        blockNumber: transactionReceipt.blockNumber.toString(),
        gasUsed: transactionReceipt.gasUsed.toString(),
      });

      const confirmedCustody = await contractReads.getUnitCustody(selectedUnit.unitId);

      if (confirmedCustody.status !== 1) {
        throw new Error("Transaction succeeded, but the custody status read did not confirm IN_BIN.");
      }

      setSuccess("Live warehouse intake confirmed on Base Sepolia. Custody status: IN_BIN.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Live intake failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="mt-5 rounded-xl border border-cyan-400/20 bg-[#0b151c] p-5">
      <div className="flex items-center gap-2">
        <span className="size-2 rounded-full bg-cyan-400" />
        <h2 className="text-sm font-semibold text-white">Live warehouse intake</h2>
      </div>

      <p className="mt-2 text-xs leading-5 text-slate-400">
        Import the Brand&apos;s encrypted manifest, verify a genuine unit and record its signed custody on Base Sepolia.
      </p>

      <div className="mt-4 rounded-lg border border-white/[0.07] bg-white/[0.02] p-3">
        <p className="text-[10px] uppercase tracking-wider text-slate-500">Connected warehouse wallet</p>
        <p className="mt-2 break-all font-mono text-[11px] text-slate-300">
          {address ?? "Wallet not connected"}
        </p>
        <p className="mt-2 text-[10px] text-slate-500">
          {chainId === BASE_SEPOLIA_CHAIN_ID
            ? "Base Sepolia"
            : `Expected chain ID ${BASE_SEPOLIA_CHAIN_ID}`}
        </p>
      </div>

      <div className="mt-5">
        <h3 className="text-xs font-semibold text-slate-200">1. Import encrypted Brand manifest</h3>
        <input
          type="password"
          autoComplete="off"
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
          placeholder="Manifest passphrase"
          className="mt-3 h-10 w-full rounded-lg border border-white/[0.08] bg-[#071016] px-3 text-xs text-slate-200 outline-none"
        />
        <input
          type="file"
          accept=".json,application/json"
          onChange={(event) => void importManifest(event)}
          disabled={loading}
          className="mt-3 block w-full text-xs text-slate-400 file:mr-3 file:rounded-lg file:border-0 file:bg-cyan-400/10 file:px-3 file:py-2 file:text-cyan-100"
        />
        {loading && <p className="mt-2 text-xs text-amber-200">Decrypting and checking registered batch...</p>}
        {fileName && <p className="mt-2 text-[10px] text-slate-500">Selected: {fileName}</p>}
      </div>

      {manifest && batchBrand && (
        <>
          <div className="mt-5 rounded-lg border border-emerald-400/15 bg-emerald-400/[0.03] p-3">
            <p className="text-xs font-semibold text-emerald-300">Registered batch verified</p>
            <p className="mt-2 break-all font-mono text-[10px] text-slate-400">{manifest.batchId}</p>
            <p className="mt-2 text-[10px] text-slate-400">
              {manifest.unitCount} units · Seller {batchBrand}
            </p>
          </div>

          <div className="mt-5">
            <h3 className="text-xs font-semibold text-slate-200">2. Select unit for intake</h3>
            <select
              value={selectedUnitId}
              onChange={(event) => {
                setSelectedUnitId(event.target.value);
                setReceipt(null);
                setError("");
                setSuccess("");
              }}
              className="mt-3 h-10 w-full rounded-lg border border-white/[0.08] bg-[#071016] px-3 font-mono text-xs text-slate-200"
            >
              {manifest.units.map((unit) => (
                <option key={unit.unitId} value={unit.unitId}>
                  {unit.unitId}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-slate-400">
              Warehouse label
              <input
                value={warehouseLabel}
                onChange={(event) => setWarehouseLabel(event.target.value)}
                className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#071016] px-3 text-xs text-slate-200"
              />
            </label>
            <label className="text-xs text-slate-400">
              Bin label
              <input
                value={binLabel}
                onChange={(event) => setBinLabel(event.target.value)}
                className="mt-2 h-10 w-full rounded-lg border border-white/[0.08] bg-[#071016] px-3 text-xs text-slate-200"
              />
            </label>
          </div>

          <div className="mt-5 rounded-lg border border-amber-400/15 bg-amber-400/[0.03] p-3">
            <p className="text-xs font-semibold text-amber-200">Before signing</p>
            <p className="mt-2 text-[11px] leading-5 text-slate-400">
              The selected unit will be checked against the on-chain Merkle root. MetaMask will request an EIP-712 signature, followed by a separate transaction confirmation for recordIntake().
            </p>
            <p className="mt-2 text-[11px] text-slate-400">
              No seller or warehouse bond deposit is required for this intake function.
            </p>
          </div>

          <Button
            type="button"
            className="mt-4 w-full"
            disabled={submitting || loading || !selectedUnit}
            onClick={() => void recordLiveIntake()}
          >
            {submitting ? "Waiting for wallet / transaction..." : "Verify, sign and record live intake"}
          </Button>
        </>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-lg border border-red-400/20 bg-red-400/[0.05] p-3 text-xs leading-5 text-red-200">
          {error}
        </p>
      )}

      {success && (
        <p role="status" className="mt-4 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.04] p-3 text-xs leading-5 text-emerald-200">
          {success}
        </p>
      )}

      {receipt && (
        <div className="mt-4 rounded-lg border border-emerald-400/20 p-4">
          <p className="text-xs font-semibold text-emerald-300">Transaction confirmed</p>
          <a
            href={`https://sepolia.basescan.org/tx/${receipt.hash}`}
            target="_blank"
            rel="noreferrer"
            className="mt-2 block break-all font-mono text-[10px] text-cyan-200"
          >
            {receipt.hash}
          </a>
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div>
              <p className="text-slate-500">Block</p>
              <p className="mt-1 font-mono text-slate-200">{receipt.blockNumber}</p>
            </div>
            <div>
              <p className="text-slate-500">Gas used</p>
              <p className="mt-1 font-mono text-slate-200">{receipt.gasUsed}</p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
