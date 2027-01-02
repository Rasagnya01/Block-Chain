import { encodePacked, formatUnits, getAddress, keccak256, type Address, type Hex } from "viem";
import { normalizeAddressInput, normalizeBytes32Input } from "./chain-config.ts";
import { CONTRACTS } from "./contracts.ts";

export const BPS_DENOMINATOR = BigInt(10_000);
export const MAX_FAUCET_AMOUNT_USDC6 = BigInt(10_000) * BigInt(10 ** 6); // 10,000 USDC

export const SELLER_BOND_BPS = {
  TRUSTED: BigInt(1_000), // 10%
  STANDARD: BigInt(2_000), // 20%
  FLAGGED: BigInt(5_000), // 50%
} as const;

export const SELLER_TIER_LABELS = {
  0: "STANDARD",
  1: "TRUSTED",
  2: "FLAGGED",
} as const;

export type SellerTierLabel = (typeof SELLER_TIER_LABELS)[keyof typeof SELLER_TIER_LABELS];

export interface ReadContractClient {
  readContract: (params: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
  }) => Promise<unknown>;
}

export interface OrderPrerequisiteInput {
  buyer: string;
  seller: string;
  unitId: string;
  orderAmount: bigint;
}

export interface OrderPrerequisitesResult {
  buyerUsdcBalance: bigint;
  buyerAllowance: bigint;
  needsApprove: boolean;
  sellerBondBalance: bigint;
  sellerBondBps: bigint;
  sellerTier: SellerTierLabel;
  sellerFrozen: boolean;
  requiredSellerBond: bigint;
  hasSufficientSellerBond: boolean;
  unitInActiveBin: boolean;
  unitAlreadyOrdered: boolean;
  buyerEqualsSeller: boolean;
  binId: Hex;
  binStatus: number;
  ready: boolean;
  blockers: string[];
}

function formatUsdc6(amount: bigint): string {
  const formatted = formatUnits(amount, 6);
  return formatted.includes(".") ? formatted.replace(/\.?0+$/, "") : formatted;
}

function randomHexSalt(): Hex {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `0x${hex}`;
}

/**
 * Generates a `bytes32` orderId bound to `(unitId, buyer, nonce)`.
 * - Supply `nonce` (string | number | bigint) for a deterministic orderId.
 * - Omit `nonce` to generate a salted unique orderId using timestamp + CSPRNG.
 */
export function generateOrderId(
  unitId: string,
  buyer: string,
  nonce?: string | number | bigint,
): Hex {
  const normalizedUnitId = normalizeBytes32Input(unitId.trim(), "unitId");
  const normalizedBuyer = getAddress(normalizeAddressInput(buyer.trim(), "buyer"));
  const salt =
    nonce !== undefined ? String(nonce) : `${Date.now()}-${randomHexSalt()}`;

  return keccak256(
    encodePacked(
      ["string", "bytes32", "address", "string"],
      ["PROOFBIN_ORDER", normalizedUnitId, normalizedBuyer, salt],
    ),
  );
}

/**
 * Computes exact 6-decimal MockUSDC seller collateral bond matching
 * `CustodyAttestor.lockBondForOrder`: `(orderAmount * bondBps) / 10_000`.
 */
export function calculateRequiredSellerBond(
  orderAmountUsdc6: bigint,
  sellerBondBps: bigint | number,
): bigint {
  if (orderAmountUsdc6 < BigInt(0)) {
    throw new Error("orderAmountUsdc6 must be non-negative.");
  }
  const bps = BigInt(sellerBondBps);
  if (bps < BigInt(0) || bps > BPS_DENOMINATOR) {
    throw new Error("sellerBondBps must be between 0 and 10000.");
  }
  return (orderAmountUsdc6 * bps) / BPS_DENOMINATOR;
}

/**
 * Read-only Base Sepolia pre-check for `EscrowSlashVault.createOrder`.
 * Mirrors all on-chain guards in `EscrowSlashVault.createOrder` and
 * `CustodyAttestor.lockBondForOrder` so the UI can guide users step-by-step.
 */
export async function checkOrderPrerequisites(
  publicClient: ReadContractClient,
  input: OrderPrerequisiteInput,
): Promise<OrderPrerequisitesResult> {
  const buyer = getAddress(normalizeAddressInput(input.buyer.trim(), "buyer"));
  const seller = getAddress(normalizeAddressInput(input.seller.trim(), "seller"));
  const unitId = normalizeBytes32Input(input.unitId.trim(), "unitId");
  const orderAmount = input.orderAmount;

  const [
    buyerUsdcBalance,
    buyerAllowance,
    sellerBondBalance,
    sellerBondBpsRaw,
    sellerTierRaw,
    sellerFrozenFlag,
    fraudIncidentsRaw,
    freezeThresholdRaw,
    unitCustodyRaw,
    unitAlreadyOrderedRaw,
  ] = await Promise.all([
    publicClient.readContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "balanceOf",
      args: [buyer],
    }) as Promise<bigint>,
    publicClient.readContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "allowance",
      args: [buyer, CONTRACTS.EscrowSlashVault.address],
    }) as Promise<bigint>,
    publicClient.readContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "unlockedSellerBond",
      args: [seller],
    }) as Promise<bigint>,
    publicClient.readContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "getSellerBondBps",
      args: [seller],
    }) as Promise<bigint | number>,
    publicClient.readContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "getSellerTier",
      args: [seller],
    }) as Promise<number | bigint>,
    publicClient.readContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "sellerFrozen",
      args: [seller],
    }) as Promise<boolean>,
    publicClient.readContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "fraudIncidents",
      args: [seller],
    }) as Promise<bigint>,
    publicClient.readContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "sellerFreezeThreshold",
    }) as Promise<bigint>,
    publicClient.readContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "getUnitCustody",
      args: [unitId],
    }) as Promise<{
      batchId: Hex;
      seller: Address;
      warehouseId: Hex;
      binId: Hex;
      warehouseSigner: Address;
      timestamp: bigint;
      status: number | bigint;
    }>,
    publicClient.readContract({
      address: CONTRACTS.EscrowSlashVault.address,
      abi: CONTRACTS.EscrowSlashVault.abi,
      functionName: "unitOrdered",
      args: [unitId],
    }) as Promise<boolean>,
  ]);

  const binId = unitCustodyRaw.binId;
  const zeroBytes32 = `0x${"0".repeat(64)}`;
  const binStatus =
    binId && binId !== zeroBytes32
      ? Number(
          (await publicClient.readContract({
            address: CONTRACTS.CustodyAttestor.address,
            abi: CONTRACTS.CustodyAttestor.abi,
            functionName: "binStatus",
            args: [binId],
          })) as number | bigint,
        )
      : 0;

  const sellerBondBps = BigInt(sellerBondBpsRaw);
  const tierNum = Number(sellerTierRaw);
  const sellerTier =
    tierNum === 1 || tierNum === 2 ? SELLER_TIER_LABELS[tierNum] : SELLER_TIER_LABELS[0];
  const requiredSellerBond =
    orderAmount > BigInt(0) ? calculateRequiredSellerBond(orderAmount, sellerBondBps) : BigInt(0);
  const hasSufficientSellerBond = sellerBondBalance >= requiredSellerBond;
  const needsApprove = buyerAllowance < orderAmount;
  const unitCustodyStatus = Number(unitCustodyRaw.status);
  const unitMatchesSeller =
    unitCustodyRaw.seller.toLowerCase() === seller.toLowerCase();
  const unitInActiveBin =
    unitCustodyStatus === 1 && unitMatchesSeller && binStatus === 0;
  const unitAlreadyOrdered = Boolean(unitAlreadyOrderedRaw);
  const buyerEqualsSeller = buyer.toLowerCase() === seller.toLowerCase();
  const sellerFrozen = Boolean(sellerFrozenFlag) || fraudIncidentsRaw >= freezeThresholdRaw;

  const blockers: string[] = [];

  if (orderAmount <= BigInt(0)) {
    blockers.push("Order amount must be greater than 0 USDC.");
  }
  if (buyerEqualsSeller) {
    blockers.push("Buyer and seller must be different wallet addresses (InvalidOrderParams).");
  }
  if (unitAlreadyOrdered) {
    blockers.push("This unitId is already bound to an existing order (UnitAlreadyOrdered).");
  }
  if (unitCustodyStatus !== 1 || !unitMatchesSeller) {
    blockers.push(
      "Unit is not attested as IN_BIN for this seller in CustodyAttestor (UnitNotAttestedForSeller).",
    );
  }
  if (binStatus === 1) {
    blockers.push("The warehouse bin holding this unit is QUARANTINED (BinIsQuarantined).");
  }
  if (sellerFrozen) {
    blockers.push("Seller account is frozen due to fraud incidents (SellerIsFrozen).");
  }
  if (!hasSufficientSellerBond) {
    blockers.push(
      `Seller needs ${formatUsdc6(requiredSellerBond)} USDC unlocked bond (${sellerTier} tier, ${Number(sellerBondBps) / 100}%), but has ${formatUsdc6(sellerBondBalance)} USDC. Call CustodyAttestor.depositSellerBond().`,
    );
  }
  if (buyerUsdcBalance < orderAmount) {
    blockers.push(
      `Buyer needs ${formatUsdc6(orderAmount)} USDC balance, but has ${formatUsdc6(buyerUsdcBalance)} USDC. Call MockUSDC.faucet().`,
    );
  }
  if (needsApprove) {
    blockers.push(
      `Buyer must approve EscrowSlashVault to spend at least ${formatUsdc6(orderAmount)} USDC (current allowance: ${formatUsdc6(buyerAllowance)} USDC).`,
    );
  }

  return {
    buyerUsdcBalance,
    buyerAllowance,
    needsApprove,
    sellerBondBalance,
    sellerBondBps,
    sellerTier,
    sellerFrozen,
    requiredSellerBond,
    hasSufficientSellerBond,
    unitInActiveBin,
    unitAlreadyOrdered,
    buyerEqualsSeller,
    binId,
    binStatus,
    ready: blockers.length === 0,
    blockers,
  };
}

/** Typed call builder for `MockUSDC.faucet(uint256 amount)` (max 10,000 USDC/call). */
export function buildFaucetCall(amountUsdc6: bigint) {
  if (amountUsdc6 <= BigInt(0)) {
    throw new Error("Faucet amount must be greater than zero.");
  }
  if (amountUsdc6 > MAX_FAUCET_AMOUNT_USDC6) {
    throw new Error("MockUSDC.faucet is capped at 10,000 USDC per call.");
  }
  return {
    address: CONTRACTS.MockUSDC.address,
    abi: CONTRACTS.MockUSDC.abi,
    functionName: "faucet" as const,
    args: [amountUsdc6] as const,
  };
}

/**
 * Typed call builder for `MockUSDC.approve(spender, amount)`.
 * Defaults `spender` to `EscrowSlashVault` (for buyer `createOrder`).
 * Pass `CONTRACTS.CustodyAttestor.address` when approving seller bond deposits.
 */
export function buildApproveUsdcCall(
  amountUsdc6: bigint,
  spender: Address = CONTRACTS.EscrowSlashVault.address,
) {
  if (amountUsdc6 < BigInt(0)) {
    throw new Error("Approval amount must be non-negative.");
  }
  const normalizedSpender = getAddress(normalizeAddressInput(spender, "spender"));
  return {
    address: CONTRACTS.MockUSDC.address,
    abi: CONTRACTS.MockUSDC.abi,
    functionName: "approve" as const,
    args: [normalizedSpender, amountUsdc6] as const,
  };
}

/**
 * Typed call builder for `CustodyAttestor.depositSellerBond(uint256 amount)`.
 * Note: `depositSellerBond` lives on `CustodyAttestor`, NOT `EscrowSlashVault`.
 * Requires prior `MockUSDC.approve(CONTRACTS.CustodyAttestor.address, amount)`.
 */
export function buildDepositSellerBondCall(amountUsdc6: bigint) {
  if (amountUsdc6 <= BigInt(0)) {
    throw new Error("Seller bond deposit amount must be greater than zero.");
  }
  return {
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "depositSellerBond" as const,
    args: [amountUsdc6] as const,
  };
}

/** Typed call builder for `EscrowSlashVault.createOrder(orderId, unitId, seller, amount)`. */
export function buildCreateOrderCall(params: {
  orderId: string;
  unitId: string;
  seller: string;
  amountUsdc6: bigint;
}) {
  if (params.amountUsdc6 <= BigInt(0)) {
    throw new Error("Order amount must be greater than zero.");
  }
  const orderId = normalizeBytes32Input(params.orderId.trim(), "orderId");
  const unitId = normalizeBytes32Input(params.unitId.trim(), "unitId");
  const seller = getAddress(normalizeAddressInput(params.seller.trim(), "seller"));
  return {
    address: CONTRACTS.EscrowSlashVault.address,
    abi: CONTRACTS.EscrowSlashVault.abi,
    functionName: "createOrder" as const,
    args: [orderId, unitId, seller, params.amountUsdc6] as const,
  };
}

export interface OrderWalletRoleGuard {
  isConnectedAsSeller: boolean;
  canDepositSellerBond: boolean;
  canCreateOrder: boolean;
  bondInstruction: string | null;
}

/**
 * Pure guard enforcing distinct Seller vs. Buyer wallet roles:
 * - `CustodyAttestor.depositSellerBond()` credits `msg.sender`, so only the Seller wallet can deposit.
 * - `EscrowSlashVault.createOrder()` rejects `seller == msg.sender`, so only a distinct Buyer wallet can order.
 */
export function getOrderWalletRoleGuard(
  connectedAddress: string | null | undefined,
  sellerAddress: string | null | undefined,
  hasSufficientSellerBond: boolean,
): OrderWalletRoleGuard {
  const conn = connectedAddress?.trim().toLowerCase() ?? "";
  const seller = sellerAddress?.trim().toLowerCase() ?? "";
  const isConnectedAsSeller = Boolean(conn && seller && conn === seller);
  const canDepositSellerBond = Boolean(isConnectedAsSeller && !hasSufficientSellerBond);
  const canCreateOrder = Boolean(conn && seller && !isConnectedAsSeller);

  let bondInstruction: string | null = null;
  if (!hasSufficientSellerBond && !isConnectedAsSeller && sellerAddress) {
    bondInstruction = `Connected wallet is the Buyer. Switch to the Seller wallet (${sellerAddress}) to approve CustodyAttestor and deposit the required seller bond.`;
  } else if (isConnectedAsSeller) {
    bondInstruction =
      "Connected wallet is the Seller. Switch to a distinct Buyer wallet to approve EscrowSlashVault and create the live order.";
  }

  return {
    isConnectedAsSeller,
    canDepositSellerBond,
    canCreateOrder,
    bondInstruction,
  };
}
