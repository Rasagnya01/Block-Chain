import {
  getAddress,
  keccak256,
  recoverTypedDataAddress,
  toBytes,
  type Address,
  type Hex,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  BASE_SEPOLIA_CHAIN_ID,
  normalizeAddressInput,
  normalizeBytes32Input,
} from "./chain-config.ts";
import { CONTRACTS } from "./contracts.ts";

export const CUSTODY_EIP712_DOMAIN = {
  name: "ProofBinCustodyAttestor",
  version: "1",
  chainId: BASE_SEPOLIA_CHAIN_ID,
  verifyingContract: CONTRACTS.CustodyAttestor.address,
} as const;

export const INTAKE_ATTESTATION_TYPES = {
  IntakeAttestation: [
    { name: "unitId", type: "bytes32" },
    { name: "batchId", type: "bytes32" },
    { name: "seller", type: "address" },
    { name: "warehouseId", type: "bytes32" },
    { name: "binId", type: "bytes32" },
    { name: "timestamp", type: "uint256" },
  ],
} as const;

export const INTAKE_TYPEHASH = keccak256(
  toBytes(
    "IntakeAttestation(bytes32 unitId,bytes32 batchId,address seller,bytes32 warehouseId,bytes32 binId,uint256 timestamp)",
  ),
);

export interface IntakeAttestationInput {
  unitId: string;
  batchId: string;
  seller: string;
  warehouseId: string;
  binId: string;
  timestamp: bigint | number | string;
}

export interface IntakeAttestationMessage {
  unitId: Hex;
  batchId: Hex;
  seller: Address;
  warehouseId: Hex;
  binId: Hex;
  timestamp: bigint;
}

export interface IntakeDomainOptions {
  chainId?: number;
  verifyingContract?: Address;
}

export function normalizeIntakeAttestation(
  input: IntakeAttestationInput,
): IntakeAttestationMessage {
  const unitId = normalizeBytes32Input(input.unitId, "unitId");
  const batchId = normalizeBytes32Input(input.batchId, "batchId");
  const seller = getAddress(normalizeAddressInput(input.seller, "seller"));
  const warehouseId = normalizeBytes32Input(input.warehouseId, "warehouseId");
  const binId = normalizeBytes32Input(input.binId, "binId");

  let timestamp: bigint;
  try {
    timestamp = BigInt(input.timestamp);
  } catch {
    throw new Error("timestamp must be a positive integer.");
  }
  if (timestamp <= BigInt(0)) {
    throw new Error("timestamp must be greater than zero.");
  }

  return { unitId, batchId, seller, warehouseId, binId, timestamp };
}

export function buildIntakeTypedData(
  input: IntakeAttestationInput,
  options?: IntakeDomainOptions,
) {
  const message = normalizeIntakeAttestation(input);
  const domain = {
    name: CUSTODY_EIP712_DOMAIN.name,
    version: CUSTODY_EIP712_DOMAIN.version,
    chainId: options?.chainId ?? CUSTODY_EIP712_DOMAIN.chainId,
    verifyingContract: options?.verifyingContract
      ? getAddress(options.verifyingContract)
      : CUSTODY_EIP712_DOMAIN.verifyingContract,
  };

  return {
    domain,
    types: INTAKE_ATTESTATION_TYPES,
    primaryType: "IntakeAttestation" as const,
    message,
  };
}

export async function signIntakeWithWallet(
  walletClient: WalletClient,
  input: IntakeAttestationInput,
  options?: IntakeDomainOptions & { account?: Address },
): Promise<Hex> {
  const account = options?.account ?? walletClient.account;
  if (!account) {
    throw new Error("A connected wallet account is required to sign IntakeAttestation.");
  }
  const typedData = buildIntakeTypedData(input, options);
  return walletClient.signTypedData({
    account,
    domain: typedData.domain,
    types: typedData.types,
    primaryType: typedData.primaryType,
    message: typedData.message,
  });
}

export async function signIntakeWithPrivateKey(
  privateKey: Hex,
  input: IntakeAttestationInput,
  options?: IntakeDomainOptions,
): Promise<{ signature: Hex; signer: Address; message: IntakeAttestationMessage }> {
  const account = privateKeyToAccount(privateKey);
  const typedData = buildIntakeTypedData(input, options);
  const signature = await account.signTypedData({
    domain: typedData.domain,
    types: typedData.types,
    primaryType: typedData.primaryType,
    message: typedData.message,
  });
  return { signature, signer: account.address, message: typedData.message };
}

export async function recoverIntakeSigner(
  input: IntakeAttestationInput,
  signature: Hex,
  options?: IntakeDomainOptions,
): Promise<Address> {
  const typedData = buildIntakeTypedData(input, options);
  return recoverTypedDataAddress({
    domain: typedData.domain,
    types: typedData.types,
    primaryType: typedData.primaryType,
    message: typedData.message,
    signature,
  });
}
