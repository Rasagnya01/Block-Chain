import {
  createPublicClient,
  getAddress,
  isAddress,
  keccak256,
  toBytes,
  http,
  type Address,
  type Hex,
} from "viem";
import { baseSepolia } from "viem/chains";
import {
  assertBaseSepoliaChainId,
  normalizeAddressInput,
  normalizeBytes32Input,
} from "./chain-config.ts";
import {
  BASE_SEPOLIA_RPC_URL,
  CONTRACTS,
} from "./contracts.ts";

export type ContractName = keyof typeof CONTRACTS;
export type RoleContractName = "BatchRegistry" | "CustodyAttestor" | "EscrowSlashVault";

type ContractCall =
  | { contract: "BatchRegistry"; functionName: "computeLeaf"; args: [Hex, Hex, Hex] }
  | { contract: "BatchRegistry"; functionName: "getBatch"; args: [Hex] }
  | { contract: "BatchRegistry"; functionName: "hasRole"; args: [Hex, Address] }
  | { contract: "CustodyAttestor"; functionName: "getUnitCustody"; args: [Hex] }
  | { contract: "CustodyAttestor"; functionName: "getUnitBin"; args: [Hex] }
  | { contract: "CustodyAttestor"; functionName: "binStatus"; args: [Hex] }
  | { contract: "CustodyAttestor"; functionName: "binFraudCount"; args: [Hex] }
  | { contract: "CustodyAttestor"; functionName: "binWarehouseId"; args: [Hex] }
  | { contract: "CustodyAttestor"; functionName: "pendingWithdrawals"; args: [Address] }
  | { contract: "CustodyAttestor"; functionName: "hasRole"; args: [Hex, Address] }
  | { contract: "EscrowSlashVault"; functionName: "getOrder"; args: [Hex] }
  | { contract: "EscrowSlashVault"; functionName: "getDispute"; args: [Hex] }
  | { contract: "EscrowSlashVault"; functionName: "pendingWithdrawals"; args: [Address] }
  | { contract: "EscrowSlashVault"; functionName: "hasRole"; args: [Hex, Address] }
  | { contract: "MockUSDC"; functionName: "balanceOf"; args: [Address] }
  | { contract: "MockUSDC"; functionName: "decimals"; args: [] };

export interface ContractReadRequest {
  contract: ContractName;
  functionName: string;
  args: readonly unknown[];
}

export interface ContractReadDependencies {
  getChainId: () => Promise<number>;
  readContract: (request: ContractReadRequest) => Promise<unknown>;
}

export interface BatchInfo {
  merkleRoot: Hex;
  encryptedManifestCid: string;
  unitCount: bigint;
  brand: Address;
  registeredAt: bigint;
  exists: boolean;
}

export interface UnitCustody {
  batchId: Hex;
  seller: Address;
  warehouseId: Hex;
  binId: Hex;
  warehouseSigner: Address;
  timestamp: bigint;
  status: number;
}

export interface OrderInfo {
  unitId: Hex;
  buyer: Address;
  seller: Address;
  amount: bigint;
  instantPaid: bigint;
  reserveAmount: bigint;
  lockedBond: bigint;
  createdAt: bigint;
  returnDeadline: bigint;
  status: number;
}

export interface DisputeInfo {
  ipfsEvidenceCid: string;
  antiGriefingBond: bigint;
  votesForBuyer: number;
  votesForSeller: number;
  resolved: boolean;
  favorBuyer: boolean;
}

const ZERO_ROLE = `0x${"0".repeat(64)}` as Hex;

export const CONTRACT_ROLES = {
  DEFAULT_ADMIN_ROLE: ZERO_ROLE,
  BRAND_ROLE: keccak256(toBytes("BRAND_ROLE")),
  WAREHOUSE_ROLE: keccak256(toBytes("WAREHOUSE_ROLE")),
  VAULT_ROLE: keccak256(toBytes("VAULT_ROLE")),
  RELAYER_ROLE: keccak256(toBytes("RELAYER_ROLE")),
  ARBITER_ROLE: keccak256(toBytes("ARBITER_ROLE")),
} as const;

const publicClient = createPublicClient({
  chain: baseSepolia,
  transport: http(BASE_SEPOLIA_RPC_URL, { timeout: 15_000, retryCount: 0 }),
});

async function readConfiguredContract(request: ContractReadRequest): Promise<unknown> {
  const contract = CONTRACTS[request.contract];
  return publicClient.readContract({
    address: contract.address,
    abi: contract.abi,
    functionName: request.functionName,
    args: request.args,
  });
}

function tupleValues(value: unknown, names: readonly string[]): unknown[] {
  if (Array.isArray(value)) {
    return names.map((_, index) => value[index]);
  }

  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return names.map((name) => record[name]);
  }

  throw new Error("The contract returned an unexpected tuple.");
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`The contract returned an invalid ${field}.`);
  }
  return value;
}

function requireAddress(value: unknown, field: string): Address {
  const address = requireString(value, field);
  if (!isAddress(address)) {
    throw new Error(`The contract returned an invalid ${field} address.`);
  }
  return getAddress(address);
}

function requireBigInt(value: unknown, field: string): bigint {
  if (typeof value !== "bigint") {
    throw new Error(`The contract returned an invalid ${field}.`);
  }
  return value;
}

function requireInteger(value: unknown, field: string): number {
  if (typeof value === "bigint" && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(value);
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return value;
  }
  throw new Error(`The contract returned an invalid ${field}.`);
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`The contract returned an invalid ${field}.`);
  }
  return value;
}

function parseBatchInfo(value: unknown): BatchInfo {
  const [merkleRoot, encryptedManifestCid, unitCount, brand, registeredAt, exists] =
    tupleValues(value, [
      "merkleRoot",
      "encryptedManifestCid",
      "unitCount",
      "brand",
      "registeredAt",
      "exists",
    ]);

  return {
    merkleRoot: normalizeBytes32Input(requireString(merkleRoot, "Merkle root"), "Merkle root"),
    encryptedManifestCid: requireString(encryptedManifestCid, "manifest CID"),
    unitCount: requireBigInt(unitCount, "unit count"),
    brand: requireAddress(brand, "brand"),
    registeredAt: requireBigInt(registeredAt, "registration timestamp"),
    exists: requireBoolean(exists, "batch existence flag"),
  };
}

function parseUnitCustody(value: unknown): UnitCustody {
  const [batchId, seller, warehouseId, binId, warehouseSigner, timestamp, status] =
    tupleValues(value, [
      "batchId",
      "seller",
      "warehouseId",
      "binId",
      "warehouseSigner",
      "timestamp",
      "status",
    ]);

  return {
    batchId: normalizeBytes32Input(requireString(batchId, "batch ID"), "batchId"),
    seller: requireAddress(seller, "seller"),
    warehouseId: normalizeBytes32Input(requireString(warehouseId, "warehouse ID"), "warehouseId"),
    binId: normalizeBytes32Input(requireString(binId, "bin ID"), "binId"),
    warehouseSigner: requireAddress(warehouseSigner, "warehouse signer"),
    timestamp: requireBigInt(timestamp, "custody timestamp"),
    status: requireInteger(status, "custody status"),
  };
}

function parseOrderInfo(value: unknown): OrderInfo {
  const [
    unitId,
    buyer,
    seller,
    amount,
    instantPaid,
    reserveAmount,
    lockedBond,
    createdAt,
    returnDeadline,
    status,
  ] = tupleValues(value, [
    "unitId",
    "buyer",
    "seller",
    "amount",
    "instantPaid",
    "reserveAmount",
    "lockedBond",
    "createdAt",
    "returnDeadline",
    "status",
  ]);

  return {
    unitId: normalizeBytes32Input(requireString(unitId, "unit ID"), "unitId"),
    buyer: requireAddress(buyer, "buyer"),
    seller: requireAddress(seller, "seller"),
    amount: requireBigInt(amount, "order amount"),
    instantPaid: requireBigInt(instantPaid, "instant payment"),
    reserveAmount: requireBigInt(reserveAmount, "reserve amount"),
    lockedBond: requireBigInt(lockedBond, "locked bond"),
    createdAt: requireBigInt(createdAt, "order creation timestamp"),
    returnDeadline: requireBigInt(returnDeadline, "return deadline"),
    status: requireInteger(status, "order status"),
  };
}

function parseDisputeInfo(value: unknown): DisputeInfo {
  const [
    ipfsEvidenceCid,
    antiGriefingBond,
    votesForBuyer,
    votesForSeller,
    resolved,
    favorBuyer,
  ] = tupleValues(value, [
    "ipfsEvidenceCid",
    "antiGriefingBond",
    "votesForBuyer",
    "votesForSeller",
    "resolved",
    "favorBuyer",
  ]);

  return {
    ipfsEvidenceCid: requireString(ipfsEvidenceCid, "evidence CID"),
    antiGriefingBond: requireBigInt(antiGriefingBond, "anti-griefing bond"),
    votesForBuyer: requireInteger(votesForBuyer, "buyer vote count"),
    votesForSeller: requireInteger(votesForSeller, "seller vote count"),
    resolved: requireBoolean(resolved, "dispute resolution flag"),
    favorBuyer: requireBoolean(favorBuyer, "dispute outcome"),
  };
}

export function createContractReads(dependencies: ContractReadDependencies) {
  const invoke = async (request: ContractCall): Promise<unknown> => {
    const chainId = await dependencies.getChainId();
    assertBaseSepoliaChainId(chainId);
    return dependencies.readContract(request);
  };

  return {
    getRpcChainId: dependencies.getChainId,

    async computeLeaf(batchId: string, unitId: string, secretHash: string): Promise<Hex> {
      const result = await invoke({
        contract: "BatchRegistry",
        functionName: "computeLeaf",
        args: [
          normalizeBytes32Input(batchId, "batchId"),
          normalizeBytes32Input(unitId, "unitId"),
          normalizeBytes32Input(secretHash, "secretHash"),
        ],
      });
      return normalizeBytes32Input(requireString(result, "computed leaf"), "computed leaf");
    },

    async getBatch(batchId: string): Promise<BatchInfo> {
      const result = await invoke({
        contract: "BatchRegistry",
        functionName: "getBatch",
        args: [normalizeBytes32Input(batchId, "batchId")],
      });
      return parseBatchInfo(result);
    },

    async getUnitCustody(unitId: string): Promise<UnitCustody> {
      const result = await invoke({
        contract: "CustodyAttestor",
        functionName: "getUnitCustody",
        args: [normalizeBytes32Input(unitId, "unitId")],
      });
      return parseUnitCustody(result);
    },

    async getUnitBin(unitId: string): Promise<Hex> {
      const result = await invoke({
        contract: "CustodyAttestor",
        functionName: "getUnitBin",
        args: [normalizeBytes32Input(unitId, "unitId")],
      });
      return normalizeBytes32Input(requireString(result, "bin ID"), "binId");
    },

    async getBinStatus(binId: string): Promise<number> {
      const result = await invoke({
        contract: "CustodyAttestor",
        functionName: "binStatus",
        args: [normalizeBytes32Input(binId, "binId")],
      });
      return requireInteger(result, "bin status");
    },

    async getBinFraudCount(binId: string): Promise<bigint> {
      const result = await invoke({
        contract: "CustodyAttestor",
        functionName: "binFraudCount",
        args: [normalizeBytes32Input(binId, "binId")],
      });
      return requireBigInt(result, "bin fraud count");
    },

    async getBinWarehouseId(binId: string): Promise<Hex> {
      const result = await invoke({
        contract: "CustodyAttestor",
        functionName: "binWarehouseId",
        args: [normalizeBytes32Input(binId, "binId")],
      });
      return normalizeBytes32Input(requireString(result, "warehouse ID"), "warehouseId");
    },

    async getOrder(orderId: string): Promise<OrderInfo> {
      const result = await invoke({
        contract: "EscrowSlashVault",
        functionName: "getOrder",
        args: [normalizeBytes32Input(orderId, "orderId")],
      });
      return parseOrderInfo(result);
    },

    async getDispute(orderId: string): Promise<DisputeInfo> {
      const result = await invoke({
        contract: "EscrowSlashVault",
        functionName: "getDispute",
        args: [normalizeBytes32Input(orderId, "orderId")],
      });
      return parseDisputeInfo(result);
    },

    async getPendingWithdrawals(contract: "CustodyAttestor" | "EscrowSlashVault", account: string) {
      const normalizedAccount = normalizeAddressInput(account, "account");
      const result = await invoke({
        contract,
        functionName: "pendingWithdrawals",
        args: [normalizedAccount],
      });
      return requireBigInt(result, "pending withdrawal balance");
    },

    async getUsdcBalance(account: string): Promise<bigint> {
      const normalizedAccount = normalizeAddressInput(account, "account");
      const result = await invoke({
        contract: "MockUSDC",
        functionName: "balanceOf",
        args: [normalizedAccount],
      });
      return requireBigInt(result, "USDC balance");
    },

    async getUsdcDecimals(): Promise<number> {
      const result = await invoke({
        contract: "MockUSDC",
        functionName: "decimals",
        args: [],
      });
      return requireInteger(result, "USDC decimals");
    },

    async hasRole(
      contract: RoleContractName,
      role: string,
      account: string,
    ): Promise<boolean> {
      const normalizedRole = normalizeBytes32Input(role, "role");
      const normalizedAccount = normalizeAddressInput(account, "account");
      const result = await invoke({
        contract,
        functionName: "hasRole",
        args: [normalizedRole, normalizedAccount],
      });
      return requireBoolean(result, "role membership");
    },
  };
}

const configuredReader = createContractReads({
  getChainId: () => publicClient.getChainId(),
  readContract: readConfiguredContract,
});

export const contractReads = configuredReader;

export function normalizeEthereumAddress(value: string, label = "address"): Address {
  const normalized = normalizeAddressInput(value, label);
  return getAddress(normalized);
}

export function roleId(roleName: keyof typeof CONTRACT_ROLES): Hex {
  return CONTRACT_ROLES[roleName];
}
