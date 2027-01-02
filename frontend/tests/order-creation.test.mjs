import assert from "node:assert/strict";
import test from "node:test";
import { CONTRACTS } from "../src/lib/contracts.ts";
import {
  buildApproveUsdcCall,
  buildCreateOrderCall,
  buildDepositSellerBondCall,
  buildFaucetCall,
  calculateRequiredSellerBond,
  checkOrderPrerequisites,
  generateOrderId,
  MAX_FAUCET_AMOUNT_USDC6,
  SELLER_BOND_BPS,
} from "../src/lib/order-creation.ts";

const bytes32 = (n) => `0x${BigInt(n).toString(16).padStart(64, "0")}`;
const BUYER = "0xd491558Fbdc5A014BA06809Ba0461ab7b139BdF1";
const SELLER = "0x974217D49327D834310C840aDeAAb189EAB57BF7";

function createMockClient(overrides = {}) {
  const state = {
    buyerUsdcBalance: 500n * 10n ** 6n,
    buyerAllowance: 500n * 10n ** 6n,
    unlockedSellerBond: 200n * 10n ** 6n,
    sellerBondBps: SELLER_BOND_BPS.STANDARD,
    sellerTier: 0,
    sellerFrozen: false,
    fraudIncidents: 0n,
    sellerFreezeThreshold: 3n,
    unitCustody: {
      batchId: bytes32(1),
      seller: SELLER,
      warehouseId: bytes32(2),
      binId: bytes32(402),
      warehouseSigner: SELLER,
      timestamp: 1798780708n,
      status: 1, // IN_BIN
    },
    unitOrdered: false,
    binStatus: 0, // ACTIVE
    ...overrides,
  };

  return {
    readContract: async ({ functionName }) => {
      switch (functionName) {
        case "balanceOf":
          return state.buyerUsdcBalance;
        case "allowance":
          return state.buyerAllowance;
        case "unlockedSellerBond":
          return state.unlockedSellerBond;
        case "getSellerBondBps":
          return state.sellerBondBps;
        case "getSellerTier":
          return state.sellerTier;
        case "sellerFrozen":
          return state.sellerFrozen;
        case "fraudIncidents":
          return state.fraudIncidents;
        case "sellerFreezeThreshold":
          return state.sellerFreezeThreshold;
        case "getUnitCustody":
          return state.unitCustody;
        case "unitOrdered":
          return state.unitOrdered;
        case "binStatus":
          return state.binStatus;
        default:
          throw new Error(`Unexpected readContract call: ${functionName}`);
      }
    },
  };
}

test("generateOrderId is deterministic with nonce and unique without nonce", () => {
  const unitId = bytes32(101);
  const a = generateOrderId(unitId, BUYER, "1");
  const b = generateOrderId(unitId, BUYER, 1n);
  const c = generateOrderId(unitId, BUYER, "2");
  assert.match(a, /^0x[0-9a-f]{64}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);

  const s1 = generateOrderId(unitId, BUYER);
  const s2 = generateOrderId(unitId, BUYER);
  assert.notEqual(s1, s2);
});

test("calculateRequiredSellerBond matches CustodyAttestor bps math for all 3 tiers", () => {
  const order100 = 100n * 10n ** 6n;
  assert.equal(calculateRequiredSellerBond(order100, SELLER_BOND_BPS.TRUSTED), 10n * 10n ** 6n);
  assert.equal(calculateRequiredSellerBond(order100, SELLER_BOND_BPS.STANDARD), 20n * 10n ** 6n);
  assert.equal(calculateRequiredSellerBond(order100, SELLER_BOND_BPS.FLAGGED), 50n * 10n ** 6n);

  // Integer floor rounding matches Solidity division
  assert.equal(calculateRequiredSellerBond(1n, 2000), 0n);
  assert.throws(() => calculateRequiredSellerBond(-1n, 2000), /non-negative/);
  assert.throws(() => calculateRequiredSellerBond(order100, 10001), /between 0 and 10000/);
});

test("checkOrderPrerequisites passes when all prerequisites are satisfied", async () => {
  const client = createMockClient();
  const res = await checkOrderPrerequisites(client, {
    buyer: BUYER,
    seller: SELLER,
    unitId: bytes32(42),
    orderAmount: 100n * 10n ** 6n,
  });

  assert.equal(res.ready, true);
  assert.equal(res.blockers.length, 0);
  assert.equal(res.needsApprove, false);
  assert.equal(res.hasSufficientSellerBond, true);
  assert.equal(res.unitInActiveBin, true);
  assert.equal(res.sellerBondBps, 2000n);
  assert.equal(res.requiredSellerBond, 20n * 10n ** 6n);
  assert.equal(res.sellerTier, "STANDARD");
});

test("checkOrderPrerequisites reports every blocker accurately", async () => {
  const client = createMockClient({
    buyerUsdcBalance: 10n * 10n ** 6n,
    buyerAllowance: 0n,
    unlockedSellerBond: 15n * 10n ** 6n,
    sellerBondBps: SELLER_BOND_BPS.FLAGGED,
    sellerTier: 2,
    sellerFrozen: true,
    unitOrdered: true,
    binStatus: 1, // QUARANTINED
    unitCustody: {
      batchId: bytes32(1),
      seller: BUYER, // mismatch with SELLER
      warehouseId: bytes32(2),
      binId: bytes32(402),
      warehouseSigner: SELLER,
      timestamp: 1798780708n,
      status: 3, // QUARANTINED
    },
  });

  const res = await checkOrderPrerequisites(client, {
    buyer: BUYER,
    seller: SELLER,
    unitId: bytes32(42),
    orderAmount: 100n * 10n ** 6n,
  });

  assert.equal(res.ready, false);
  assert.equal(res.needsApprove, true);
  assert.equal(res.hasSufficientSellerBond, false);
  assert.equal(res.unitInActiveBin, false);
  assert.equal(res.requiredSellerBond, 50n * 10n ** 6n);
  assert.equal(res.sellerTier, "FLAGGED");
  assert.ok(res.blockers.some((b) => /UnitAlreadyOrdered/.test(b)));
  assert.ok(res.blockers.some((b) => /UnitNotAttestedForSeller/.test(b)));
  assert.ok(res.blockers.some((b) => /BinIsQuarantined/.test(b)));
  assert.ok(res.blockers.some((b) => /SellerIsFrozen/.test(b)));
  assert.ok(res.blockers.some((b) => /depositSellerBond/.test(b)));
  assert.ok(res.blockers.some((b) => /faucet/.test(b)));
  assert.ok(res.blockers.some((b) => /approve EscrowSlashVault/.test(b)));

  // Buyer == seller check
  const selfRes = await checkOrderPrerequisites(createMockClient(), {
    buyer: SELLER,
    seller: SELLER,
    unitId: bytes32(42),
    orderAmount: 100n * 10n ** 6n,
  });
  assert.equal(selfRes.ready, false);
  assert.equal(selfRes.buyerEqualsSeller, true);
  assert.ok(selfRes.blockers.some((b) => /InvalidOrderParams/.test(b)));
});

test("typed call builders target the exact deployed contracts and parameter order", () => {
  const faucet = buildFaucetCall(500n * 10n ** 6n);
  assert.equal(faucet.address, CONTRACTS.MockUSDC.address);
  assert.equal(faucet.functionName, "faucet");
  assert.throws(() => buildFaucetCall(MAX_FAUCET_AMOUNT_USDC6 + 1n), /capped at 10,000/);

  const approveVault = buildApproveUsdcCall(100n * 10n ** 6n);
  assert.equal(approveVault.address, CONTRACTS.MockUSDC.address);
  assert.equal(approveVault.functionName, "approve");
  assert.equal(approveVault.args[0], CONTRACTS.EscrowSlashVault.address);

  const approveCustody = buildApproveUsdcCall(20n * 10n ** 6n, CONTRACTS.CustodyAttestor.address);
  assert.equal(approveCustody.args[0], CONTRACTS.CustodyAttestor.address);

  // depositSellerBond MUST target CustodyAttestor, NOT EscrowSlashVault
  const bond = buildDepositSellerBondCall(20n * 10n ** 6n);
  assert.equal(bond.address, CONTRACTS.CustodyAttestor.address);
  assert.equal(bond.functionName, "depositSellerBond");

  const orderId = bytes32(99);
  const unitId = bytes32(100);
  const create = buildCreateOrderCall({
    orderId,
    unitId,
    seller: SELLER,
    amountUsdc6: 100n * 10n ** 6n,
  });
  assert.equal(create.address, CONTRACTS.EscrowSlashVault.address);
  assert.equal(create.functionName, "createOrder");
  assert.deepEqual(create.args, [orderId, unitId, SELLER, 100n * 10n ** 6n]);
});
