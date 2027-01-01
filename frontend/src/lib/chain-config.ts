export const BASE_SEPOLIA_CHAIN_ID = 84532;
export const BASE_SEPOLIA_RPC_FALLBACK = "https://sepolia.base.org";
export const BYTES32_PATTERN = /^0x[0-9a-fA-F]{64}$/;
export const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

export function resolveBaseSepoliaRpcUrl(configuredUrl?: string): string {
  const rpcUrl = configuredUrl?.trim() || BASE_SEPOLIA_RPC_FALLBACK;
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(rpcUrl);
  } catch {
    throw new Error("Base Sepolia RPC URL must be a valid HTTP or HTTPS URL.");
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("Base Sepolia RPC URL must use HTTP or HTTPS.");
  }

  return rpcUrl;
}

export function normalizeBytes32Input(value: string, label: string): `0x${string}` {
  if (!BYTES32_PATTERN.test(value)) {
    throw new Error(`${label} must be a 32-byte hex value (0x followed by 64 hex characters).`);
  }

  return value.toLowerCase() as `0x${string}`;
}

export function normalizeAddressInput(value: string, label: string): `0x${string}` {
  if (!ADDRESS_PATTERN.test(value)) {
    throw new Error(`${label} must be a 20-byte Ethereum address.`);
  }

  return value.toLowerCase() as `0x${string}`;
}

export function assertBaseSepoliaChainId(chainId: number): void {
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(
      `RPC chain ID ${chainId} does not match Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}).`,
    );
  }
}
