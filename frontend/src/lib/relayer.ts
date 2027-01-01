import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodePacked,
  http,
  keccak256,
  toBytes,
  type Address,
  type Hex,
  type Log,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { BYTES32_PATTERN } from "./chain-config.ts";
import { BASE_SEPOLIA_RPC_URL, CONTRACTS } from "./contracts.ts";

export interface DecodedProofBinEvent {
  contract: "BatchRegistry" | "CustodyAttestor" | "EscrowSlashVault" | "MockUSDC";
  eventName: string;
  address: Address;
  args: Record<string, string | number | boolean | null>;
}

const KNOWN_CONTRACTS: ReadonlyArray<{
  name: DecodedProofBinEvent["contract"];
  address: string;
  abi: typeof CONTRACTS.BatchRegistry.abi;
}> = [
  { name: "BatchRegistry", address: CONTRACTS.BatchRegistry.address.toLowerCase(), abi: CONTRACTS.BatchRegistry.abi },
  { name: "CustodyAttestor", address: CONTRACTS.CustodyAttestor.address.toLowerCase(), abi: CONTRACTS.CustodyAttestor.abi },
  { name: "EscrowSlashVault", address: CONTRACTS.EscrowSlashVault.address.toLowerCase(), abi: CONTRACTS.EscrowSlashVault.abi },
  { name: "MockUSDC", address: CONTRACTS.MockUSDC.address.toLowerCase(), abi: CONTRACTS.MockUSDC.abi },
];

export function basescanTxUrl(txHash: string): string {
  return `https://sepolia.basescan.org/tx/${txHash}`;
}

export function basescanAddressUrl(address: string): string {
  return `https://sepolia.basescan.org/address/${address}#code`;
}

export function isRelayerConfigured(): boolean {
  const key = process.env.RELAYER_PRIVATE_KEY?.trim();
  return Boolean(key && BYTES32_PATTERN.test(key));
}

export function getRelayerPrivateKey(): Hex {
  const raw = process.env.RELAYER_PRIVATE_KEY?.trim();
  if (!raw) {
    throw new Error("RELAYER_PRIVATE_KEY is not configured on the server.");
  }
  const normalized = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!BYTES32_PATTERN.test(normalized)) {
    throw new Error("Server relayer key format is invalid.");
  }
  return normalized as Hex;
}

export function deriveDemoSubAccounts(relayerPrivateKey: Hex): {
  roguePrivateKey: Hex;
  buyerPrivateKey: Hex;
  rogueAddress: Address;
  buyerAddress: Address;
} {
  const rogueEnv = process.env.ROGUE_PRIVATE_KEY?.trim();
  const buyerEnv = process.env.BUYER_PRIVATE_KEY?.trim();

  const roguePrivateKey =
    rogueEnv && BYTES32_PATTERN.test(rogueEnv)
      ? (rogueEnv as Hex)
      : keccak256(encodePacked(["uint256", "string"], [BigInt(relayerPrivateKey), "ROGUE"]));

  const buyerPrivateKey =
    buyerEnv && BYTES32_PATTERN.test(buyerEnv)
      ? (buyerEnv as Hex)
      : keccak256(encodePacked(["uint256", "string"], [BigInt(relayerPrivateKey), "BUYER"]));

  return {
    roguePrivateKey,
    buyerPrivateKey,
    rogueAddress: privateKeyToAccount(roguePrivateKey).address,
    buyerAddress: privateKeyToAccount(buyerPrivateKey).address,
  };
}

export function getBaseSepoliaPublicClient() {
  return createPublicClient({
    chain: baseSepolia,
    transport: http(BASE_SEPOLIA_RPC_URL, { timeout: 30_000, retryCount: 2 }),
  });
}

export function getWalletClientForKey(privateKey: Hex) {
  const account = privateKeyToAccount(privateKey);
  return {
    account,
    walletClient: createWalletClient({
      account,
      chain: baseSepolia,
      transport: http(BASE_SEPOLIA_RPC_URL, { timeout: 30_000, retryCount: 2 }),
    }),
  };
}

export function deriveSecretHash(input: {
  secret?: string;
  secretHash?: string;
}): Hex {
  if (typeof input.secretHash === "string" && input.secretHash.trim().length > 0) {
    const trimmed = input.secretHash.trim();
    if (!BYTES32_PATTERN.test(trimmed)) {
      throw new Error("secretHash must be a 32-byte hex string (0x + 64 hex chars).");
    }
    return trimmed.toLowerCase() as Hex;
  }

  if (typeof input.secret !== "string" || input.secret.trim().length === 0) {
    throw new Error("Either secret or secretHash is required.");
  }

  const trimmed = input.secret.trim();
  if (BYTES32_PATTERN.test(trimmed)) {
    return keccak256(trimmed.toLowerCase() as Hex);
  }
  return keccak256(toBytes(trimmed));
}

function serializeValue(value: unknown): string | number | boolean | null {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (typeof value === "string") return value;
  return String(value);
}

export function decodeProofBinLogs(logs: readonly Log[]): DecodedProofBinEvent[] {
  const decoded: DecodedProofBinEvent[] = [];

  for (const log of logs) {
    const lowerAddr = log.address.toLowerCase();
    const match = KNOWN_CONTRACTS.find((c) => c.address === lowerAddr);
    if (!match) continue;

    try {
      const event = decodeEventLog({
        abi: match.abi,
        data: log.data,
        topics: log.topics,
      });
      const serializedArgs: Record<string, string | number | boolean | null> = {};
      if (event.args && typeof event.args === "object") {
        const entries = Array.isArray(event.args)
          ? event.args.map((v, i) => [String(i), v] as const)
          : Object.entries(event.args as unknown as Record<string, unknown>);
        for (const [k, v] of entries) {
          serializedArgs[k] = serializeValue(v);
        }
      }
      decoded.push({
        contract: match.name,
        eventName: event.eventName ?? "UnknownEvent",
        address: log.address,
        args: serializedArgs,
      });
    } catch {
      // Ignore unrecognized logs from non-matching event signatures.
    }
  }

  return decoded;
}

export function sanitizeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? (error as { shortMessage?: string }).shortMessage || error.message
      : "Unexpected relayer error.";
  const key = process.env.RELAYER_PRIVATE_KEY?.trim();
  const bareKey = key?.startsWith("0x") ? key.slice(2) : key;
  let cleaned = raw;
  if (bareKey && bareKey.length === 64) {
    cleaned = cleaned.replace(new RegExp(`(0x)?${bareKey}`, "gi"), "[REDACTED_KEY]");
  }
  return cleaned;
}
