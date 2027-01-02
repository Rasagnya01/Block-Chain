import assert from "node:assert/strict";
import test from "node:test";
import { getOrderWalletRoleGuard } from "../src/lib/order-creation.ts";
import {
  constantTimeEqual,
  createGlobalCooldownLimiter,
  createSlidingWindowLimiter,
  extractClientIp,
} from "../src/lib/rate-limit.ts";

test("extractClientIp handles x-forwarded-for, x-real-ip, and unknown fallback", () => {
  const headers = new Headers({ "x-forwarded-for": "203.0.113.10, 10.0.0.1" });
  assert.equal(extractClientIp(headers), "203.0.113.10");

  assert.equal(extractClientIp({ "x-real-ip": "198.51.100.7" }), "198.51.100.7");
  assert.equal(extractClientIp({}), "unknown");
  assert.equal(extractClientIp(new Headers()), "unknown");
});

test("constantTimeEqual compares equal, unequal, and mismatched-length strings safely", () => {
  assert.equal(constantTimeEqual("demo-secret-123", "demo-secret-123"), true);
  assert.equal(constantTimeEqual("demo-secret-123", "demo-secret-124"), false);
  assert.equal(constantTimeEqual("short", "much-longer-secret"), false);
});

test("sliding-window limiter enforces maxRequests, Retry-After, key isolation, and expiry", () => {
  let clock = 1_000_000;
  const limiter = createSlidingWindowLimiter({
    maxRequests: 2,
    windowMs: 60_000,
    now: () => clock,
  });

  const r1 = limiter.check("1.2.3.4");
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r1.retryAfterSeconds, 0);

  clock += 10_000;
  const r2 = limiter.check("1.2.3.4");
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);

  // 3rd request within window is blocked with accurate Retry-After (~50s remaining from oldest)
  clock += 5_000;
  const r3 = limiter.check("1.2.3.4");
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);
  assert.equal(r3.retryAfterSeconds, 45);

  // Separate IP is unaffected
  const otherIp = limiter.check("5.6.7.8");
  assert.equal(otherIp.allowed, true);
  assert.equal(otherIp.remaining, 1);

  // After oldest expires, next request succeeds
  clock += 45_001;
  const r4 = limiter.check("1.2.3.4");
  assert.equal(r4.allowed, true);
  assert.equal(r4.remaining, 0);
});

test("per-orderId cooldown and global cooldown reject bursts until elapsed", () => {
  let clock = 500_000;
  const orderCooldown = createSlidingWindowLimiter({
    maxRequests: 1,
    windowMs: 10_000,
    now: () => clock,
  });

  assert.equal(orderCooldown.check("0xorder1").allowed, true);
  const dup = orderCooldown.check("0xorder1");
  assert.equal(dup.allowed, false);
  assert.equal(dup.retryAfterSeconds, 10);
  assert.equal(orderCooldown.check("0xorder2").allowed, true);

  clock += 10_001;
  assert.equal(orderCooldown.check("0xorder1").allowed, true);

  const globalCd = createGlobalCooldownLimiter({
    cooldownMs: 15_000,
    now: () => clock,
  });
  assert.equal(globalCd.check().allowed, true);
  clock += 4_000;
  const blocked = globalCd.check();
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 11);
  clock += 11_000;
  assert.equal(globalCd.check().allowed, true);
});

test("peek does not consume quota so invalid attempts never block a subsequent valid claim", () => {
  let clock = 2_000_000;
  const orderCooldown = createSlidingWindowLimiter({
    maxRequests: 1,
    windowMs: 10_000,
    now: () => clock,
  });

  // Simulate repeated invalid/malformed attempts that only peek (never consume)
  assert.equal(orderCooldown.peek("0xorder-abc").allowed, true);
  assert.equal(orderCooldown.peek("0xorder-abc").allowed, true);
  assert.equal(orderCooldown.peek("0xorder-abc").allowed, true);

  // Subsequent valid claim submission succeeds and consumes the cooldown slot
  assert.equal(orderCooldown.consume("0xorder-abc").allowed, true);

  // Duplicate retry within 10s is now blocked on both peek() and consume()
  const blockedPeek = orderCooldown.peek("0xorder-abc");
  assert.equal(blockedPeek.allowed, false);
  assert.equal(blockedPeek.retryAfterSeconds, 10);

  clock += 10_001;
  assert.equal(orderCooldown.peek("0xorder-abc").allowed, true);
});

test("getOrderWalletRoleGuard strictly separates Buyer vs Seller bond deposit actions", () => {
  const seller = "0x974217D49327D834310C840aDeAAb189EAB57BF7";
  const buyer = "0xd491558Fbdc5A014BA06809Ba0461ab7b139BdF1";

  // Buyer connected while seller lacks bond -> bond disabled with switch instruction; order still buyer-eligible
  const buyerMissingBond = getOrderWalletRoleGuard(buyer, seller, false);
  assert.equal(buyerMissingBond.isConnectedAsSeller, false);
  assert.equal(buyerMissingBond.canDepositSellerBond, false);
  assert.equal(buyerMissingBond.canCreateOrder, true);
  assert.match(buyerMissingBond.bondInstruction ?? "", /Connected wallet is the Buyer/);
  assert.match(buyerMissingBond.bondInstruction ?? "", /0x974217D49327D834310C840aDeAAb189EAB57BF7/);

  // Seller connected while bond is low -> bond deposit enabled, createOrder disabled
  const sellerMissingBond = getOrderWalletRoleGuard(seller.toLowerCase(), seller, false);
  assert.equal(sellerMissingBond.isConnectedAsSeller, true);
  assert.equal(sellerMissingBond.canDepositSellerBond, true);
  assert.equal(sellerMissingBond.canCreateOrder, false);
  assert.match(sellerMissingBond.bondInstruction ?? "", /Switch to a distinct Buyer wallet/);

  // Buyer connected with sufficient seller bond -> no warning, createOrder enabled
  const buyerReady = getOrderWalletRoleGuard(buyer, seller, true);
  assert.equal(buyerReady.canDepositSellerBond, false);
  assert.equal(buyerReady.canCreateOrder, true);
  assert.equal(buyerReady.bondInstruction, null);
});
