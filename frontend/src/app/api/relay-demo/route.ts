import { NextResponse } from "next/server";
import { encodePacked, formatUnits, keccak256, parseEther, toBytes, type Address, type Hex } from "viem";
import { CONTRACTS } from "@/lib/contracts";
import { signIntakeWithPrivateKey } from "@/lib/eip712";
import { computeLeaf, hashPair } from "@/lib/merkle";
import {
  constantTimeEqual,
  createGlobalCooldownLimiter,
  createSlidingWindowLimiter,
  extractClientIp,
} from "@/lib/rate-limit";
import {
  basescanTxUrl,
  decodeProofBinLogs,
  deriveDemoSubAccounts,
  getBaseSepoliaPublicClient,
  getRelayerPrivateKey,
  getWalletClientForKey,
  isRelayerConfigured,
  sanitizeErrorMessage,
  type DecodedProofBinEvent,
} from "@/lib/relayer";

export const maxDuration = 60;

const demoIpLimiter = createSlidingWindowLimiter({
  maxRequests: 2,
  windowMs: 5 * 60 * 1000, // 2 requests per IP per 5 minutes
});

const fullSimulationCooldown = createGlobalCooldownLimiter({
  cooldownMs: 15 * 1000, // 15s global cooldown between full-simulation runs
});

type DemoStepName =
  | "setup-batch"
  | "intake-genuine"
  | "intake-rogue"
  | "buyer1-genuine"
  | "buyer2-clone-attack"
  | "full-simulation";

interface DemoState {
  runLabel: string;
  batchId: Hex;
  warehouseId: Hex;
  binId: Hex;
  genuineUnitId: Hex;
  rogueUnitId: Hex;
  genuineOrderId: Hex;
  rogueOrderId: Hex;
  sharedSecretHash: Hex;
  merkleRoot: Hex;
  proofForGenuine: Hex[];
  proofForRogue: Hex[];
  genuineSeller: Address;
  rogueSeller: Address;
  buyer: Address;
  timestamp: string;
  rogueBondBeforeUsdc: string;
  rogueBondAfterUsdc: string | null;
  binStatus: "ACTIVE" | "QUARANTINED";
  genuineBrandTrustScore: string;
}

interface StepTxResult {
  step: string;
  label: string;
  contract: "MockUSDC" | "BatchRegistry" | "CustodyAttestor" | "EscrowSlashVault";
  txHash: Hex;
  basescanUrl: string;
  gasUsed: string;
  blockNumber: string;
  events: DecodedProofBinEvent[];
}

const ORDER_AMOUNT = BigInt(100) * BigInt(10 ** 6); // 100 USDC
const SELLER_BOND_TARGET = BigInt(500) * BigInt(10 ** 6); // 500 USDC
const WAREHOUSE_BOND_TARGET = BigInt(1000) * BigInt(10 ** 6); // 1,000 USDC
const MIN_SUB_ETH = parseEther("0.000008");
const TOPUP_ETH = parseEther("0.000015");
const MANIFEST_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
const WAREHOUSE_ID = keccak256(toBytes("WH-HYD-NORTH-01"));

function randomTag(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function createFreshState(
  genuineSeller: Address,
  rogueSeller: Address,
  buyer: Address,
): DemoState {
  const tag = randomTag();
  const ts = Math.floor(Date.now() / 1000);
  const runLabel = `BIN-402-${tag.toUpperCase()}`;
  const batchId = keccak256(toBytes(`PROOFBIN-LIVE-BATCH-${tag}-${ts}`));
  const binId = keccak256(toBytes(runLabel));
  const genuineUnitId = keccak256(toBytes(`UNIT-GENUINE-${tag}-${ts}`));
  const rogueUnitId = keccak256(toBytes(`UNIT-CLONE-${tag}-${ts}`));
  const genuineOrderId = keccak256(toBytes(`ORDER-GENUINE-${tag}-${ts}`));
  const rogueOrderId = keccak256(toBytes(`ORDER-CLONE-${tag}-${ts}`));
  const sharedSecretHash = keccak256(encodePacked(["string", "string", "uint256"], ["proofbin-secret-", tag, BigInt(ts)]));

  const leaf0 = computeLeaf(batchId, genuineUnitId, sharedSecretHash);
  const leaf1 = computeLeaf(batchId, rogueUnitId, sharedSecretHash);
  const merkleRoot = hashPair(leaf0, leaf1);

  return {
    runLabel,
    batchId,
    warehouseId: WAREHOUSE_ID,
    binId,
    genuineUnitId,
    rogueUnitId,
    genuineOrderId,
    rogueOrderId,
    sharedSecretHash,
    merkleRoot,
    proofForGenuine: [leaf1],
    proofForRogue: [leaf0],
    genuineSeller,
    rogueSeller,
    buyer,
    timestamp: String(ts),
    rogueBondBeforeUsdc: "0",
    rogueBondAfterUsdc: null,
    binStatus: "ACTIVE",
    genuineBrandTrustScore: "100%",
  };
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    configured: isRelayerConfigured(),
    chainId: 84532,
    contracts: {
      MockUSDC: CONTRACTS.MockUSDC.address,
      BatchRegistry: CONTRACTS.BatchRegistry.address,
      CustodyAttestor: CONTRACTS.CustodyAttestor.address,
      EscrowSlashVault: CONTRACTS.EscrowSlashVault.address,
    },
  });
}

async function waitAndDecode(
  publicClient: ReturnType<typeof getBaseSepoliaPublicClient>,
  txHash: Hex,
  step: string,
  label: string,
  contract: StepTxResult["contract"],
): Promise<StepTxResult> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  return {
    step,
    label,
    contract,
    txHash,
    basescanUrl: basescanTxUrl(txHash),
    gasUsed: receipt.gasUsed.toString(),
    blockNumber: receipt.blockNumber.toString(),
    events: decodeProofBinLogs(receipt.logs),
  };
}

async function ensureSubActorFundingAndBonds(
  publicClient: ReturnType<typeof getBaseSepoliaPublicClient>,
  relayerPk: Hex,
  roguePk: Hex,
  buyerPk: Hex,
  txs: StepTxResult[],
) {
  const relayer = getWalletClientForKey(relayerPk);
  const rogue = getWalletClientForKey(roguePk);
  const buyer = getWalletClientForKey(buyerPk);

  // 1. ETH stipends for rogue & buyer if low
  for (const [label, targetAddr] of [
    ["Rogue Seller", rogue.account.address],
    ["Buyer", buyer.account.address],
  ] as const) {
    const bal = await publicClient.getBalance({ address: targetAddr });
    if (bal < MIN_SUB_ETH) {
      const hash = await relayer.walletClient.sendTransaction({
        to: targetAddr,
        value: TOPUP_ETH,
        account: relayer.account,
      });
      await publicClient.waitForTransactionReceipt({ hash });
    }
    void label;
  }

  // 2. Ensure genuine seller (relayer) bond & warehouse bond
  const relayerUnlocked = (await publicClient.readContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "unlockedSellerBond",
    args: [relayer.account.address],
  })) as bigint;
  const relayerWhBond = (await publicClient.readContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "warehouseBonds",
    args: [relayer.account.address],
  })) as bigint;

  if (relayerUnlocked < SELLER_BOND_TARGET || relayerWhBond < WAREHOUSE_BOND_TARGET) {
    const needUsdc = SELLER_BOND_TARGET + WAREHOUSE_BOND_TARGET;
    const bal = (await publicClient.readContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "balanceOf",
      args: [relayer.account.address],
    })) as bigint;
    if (bal < needUsdc) {
      const fh = await relayer.walletClient.writeContract({
        address: CONTRACTS.MockUSDC.address,
        abi: CONTRACTS.MockUSDC.abi,
        functionName: "faucet",
        args: [BigInt(2000) * BigInt(10 ** 6)],
        account: relayer.account,
      });
      await publicClient.waitForTransactionReceipt({ hash: fh });
    }
    const ah = await relayer.walletClient.writeContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "approve",
      args: [CONTRACTS.CustodyAttestor.address, needUsdc],
      account: relayer.account,
    });
    await publicClient.waitForTransactionReceipt({ hash: ah });
    if (relayerUnlocked < SELLER_BOND_TARGET) {
      const sh = await relayer.walletClient.writeContract({
        address: CONTRACTS.CustodyAttestor.address,
        abi: CONTRACTS.CustodyAttestor.abi,
        functionName: "depositSellerBond",
        args: [SELLER_BOND_TARGET],
        account: relayer.account,
      });
      txs.push(await waitAndDecode(publicClient, sh, "setup-batch", "Genuine seller bond staked", "CustodyAttestor"));
    }
    if (relayerWhBond < WAREHOUSE_BOND_TARGET) {
      const wh = await relayer.walletClient.writeContract({
        address: CONTRACTS.CustodyAttestor.address,
        abi: CONTRACTS.CustodyAttestor.abi,
        functionName: "depositWarehouseBond",
        args: [WAREHOUSE_BOND_TARGET],
        account: relayer.account,
      });
      txs.push(await waitAndDecode(publicClient, wh, "setup-batch", "Warehouse operator bond staked", "CustodyAttestor"));
    }
  }

  // 3. Ensure rogue seller has unlocked bond >= 100 USDC (top up to 500 if low)
  const rogueUnlocked = (await publicClient.readContract({
    address: CONTRACTS.CustodyAttestor.address,
    abi: CONTRACTS.CustodyAttestor.abi,
    functionName: "unlockedSellerBond",
    args: [rogue.account.address],
  })) as bigint;
  if (rogueUnlocked < BigInt(100) * BigInt(10 ** 6)) {
    const bal = (await publicClient.readContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "balanceOf",
      args: [rogue.account.address],
    })) as bigint;
    if (bal < SELLER_BOND_TARGET) {
      const fh = await rogue.walletClient.writeContract({
        address: CONTRACTS.MockUSDC.address,
        abi: CONTRACTS.MockUSDC.abi,
        functionName: "faucet",
        args: [BigInt(1000) * BigInt(10 ** 6)],
        account: rogue.account,
      });
      await publicClient.waitForTransactionReceipt({ hash: fh });
    }
    const ah = await rogue.walletClient.writeContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "approve",
      args: [CONTRACTS.CustodyAttestor.address, SELLER_BOND_TARGET],
      account: rogue.account,
    });
    await publicClient.waitForTransactionReceipt({ hash: ah });
    const dh = await rogue.walletClient.writeContract({
      address: CONTRACTS.CustodyAttestor.address,
      abi: CONTRACTS.CustodyAttestor.abi,
      functionName: "depositSellerBond",
      args: [SELLER_BOND_TARGET],
      account: rogue.account,
    });
    txs.push(await waitAndDecode(publicClient, dh, "setup-batch", "Rogue seller bond staked", "CustodyAttestor"));
  }

  // 4. Ensure buyer has >= 200 USDC balance and allowance for EscrowSlashVault
  const buyerBal = (await publicClient.readContract({
    address: CONTRACTS.MockUSDC.address,
    abi: CONTRACTS.MockUSDC.abi,
    functionName: "balanceOf",
    args: [buyer.account.address],
  })) as bigint;
  if (buyerBal < BigInt(2) * ORDER_AMOUNT) {
    const fh = await buyer.walletClient.writeContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "faucet",
      args: [BigInt(1000) * BigInt(10 ** 6)],
      account: buyer.account,
    });
    await publicClient.waitForTransactionReceipt({ hash: fh });
  }
  const buyerAllowance = (await publicClient.readContract({
    address: CONTRACTS.MockUSDC.address,
    abi: CONTRACTS.MockUSDC.abi,
    functionName: "allowance",
    args: [buyer.account.address, CONTRACTS.EscrowSlashVault.address],
  })) as bigint;
  if (buyerAllowance < BigInt(2) * ORDER_AMOUNT) {
    const ah = await buyer.walletClient.writeContract({
      address: CONTRACTS.MockUSDC.address,
      abi: CONTRACTS.MockUSDC.abi,
      functionName: "approve",
      args: [CONTRACTS.EscrowSlashVault.address, BigInt(2000) * BigInt(10 ** 6)],
      account: buyer.account,
    });
    await publicClient.waitForTransactionReceipt({ hash: ah });
  }
}

export async function POST(request: Request) {
  if (process.env.DISABLE_LIVE_DEMO === "true") {
    return NextResponse.json(
      {
        ok: false,
        error: "Live demo simulation is disabled on this deployment. Switch to Demo Replay Data to inspect verified SeedDemo BaseScan transactions.",
      },
      { status: 403 },
    );
  }

  const demoSecret = process.env.RELAY_DEMO_SECRET?.trim();
  if (demoSecret) {
    const provided = request.headers.get("x-demo-key")?.trim() ?? "";
    if (!provided || !constantTimeEqual(provided, demoSecret)) {
      return NextResponse.json(
        {
          ok: false,
          error: "Missing or invalid x-demo-key header required for live demo execution.",
        },
        { status: 401 },
      );
    }
  }

  const clientIp = extractClientIp(request.headers);
  const ipDecision = demoIpLimiter.check(clientIp);
  if (!ipDecision.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: `Live demo rate limit reached (max 2 requests per 5 minutes). Retry in ${ipDecision.retryAfterSeconds}s or use Demo Replay Data.`,
        retryAfterSeconds: ipDecision.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipDecision.retryAfterSeconds) },
      },
    );
  }

  let body: { step?: DemoStepName; state?: DemoState };
  try {
    body = (await request.json()) as { step?: DemoStepName; state?: DemoState };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const step = body.step;
  const validSteps: DemoStepName[] = [
    "setup-batch",
    "intake-genuine",
    "intake-rogue",
    "buyer1-genuine",
    "buyer2-clone-attack",
    "full-simulation",
  ];
  if (!step || !validSteps.includes(step)) {
    return NextResponse.json(
      { ok: false, error: `Invalid step. Expected one of: ${validSteps.join(", ")}` },
      { status: 400 },
    );
  }

  if (step === "full-simulation") {
    const cooldownDecision = fullSimulationCooldown.check();
    if (!cooldownDecision.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: `A full Base Sepolia simulation ran recently. Wait ${cooldownDecision.retryAfterSeconds}s before starting another.`,
          retryAfterSeconds: cooldownDecision.retryAfterSeconds,
        },
        {
          status: 429,
          headers: { "Retry-After": String(cooldownDecision.retryAfterSeconds) },
        },
      );
    }
  }

  let relayerPk: Hex;
  try {
    relayerPk = getRelayerPrivateKey();
  } catch (cause) {
    return NextResponse.json(
      { ok: false, error: sanitizeErrorMessage(cause) },
      { status: 500 },
    );
  }

  try {
    const publicClient = getBaseSepoliaPublicClient();
    const relayer = getWalletClientForKey(relayerPk);
    const { roguePrivateKey, buyerPrivateKey, rogueAddress, buyerAddress } =
      deriveDemoSubAccounts(relayerPk);
    const rogue = getWalletClientForKey(roguePrivateKey);
    const buyer = getWalletClientForKey(buyerPrivateKey);

    const state: DemoState =
      step === "setup-batch" || step === "full-simulation" || !body.state
        ? createFreshState(relayer.account.address, rogueAddress, buyerAddress)
        : { ...body.state };

    const txs: StepTxResult[] = [];

    const runSetupBatch = async () => {
      await ensureSubActorFundingAndBonds(
        publicClient,
        relayerPk,
        roguePrivateKey,
        buyerPrivateKey,
        txs,
      );
      const bondBefore = (await publicClient.readContract({
        address: CONTRACTS.CustodyAttestor.address,
        abi: CONTRACTS.CustodyAttestor.abi,
        functionName: "sellerBonds",
        args: [rogueAddress],
      })) as bigint;
      state.rogueBondBeforeUsdc = formatUnits(bondBefore, 6);

      const regHash = await relayer.walletClient.writeContract({
        address: CONTRACTS.BatchRegistry.address,
        abi: CONTRACTS.BatchRegistry.abi,
        functionName: "registerBatch",
        args: [state.batchId, state.merkleRoot, MANIFEST_CID, BigInt(10000)],
        account: relayer.account,
      });
      txs.push(
        await waitAndDecode(
          publicClient,
          regHash,
          "setup-batch",
          "BatchRegistry.registerBatch (10,000 units)",
          "BatchRegistry",
        ),
      );
    };

    const runIntakeGenuine = async () => {
      const att = {
        unitId: state.genuineUnitId,
        batchId: state.batchId,
        seller: state.genuineSeller,
        warehouseId: state.warehouseId,
        binId: state.binId,
        timestamp: BigInt(state.timestamp),
      };
      const { signature } = await signIntakeWithPrivateKey(relayerPk, att);
      const hash = await relayer.walletClient.writeContract({
        address: CONTRACTS.CustodyAttestor.address,
        abi: CONTRACTS.CustodyAttestor.abi,
        functionName: "recordIntake",
        args: [att, signature],
        account: relayer.account,
      });
      txs.push(
        await waitAndDecode(
          publicClient,
          hash,
          "intake-genuine",
          `Blind EIP-712 intake (Genuine -> ${state.runLabel})`,
          "CustodyAttestor",
        ),
      );
    };

    const runIntakeRogue = async () => {
      const att = {
        unitId: state.rogueUnitId,
        batchId: state.batchId,
        seller: state.rogueSeller,
        warehouseId: state.warehouseId,
        binId: state.binId,
        timestamp: BigInt(state.timestamp),
      };
      const { signature } = await signIntakeWithPrivateKey(relayerPk, att);
      const hash = await relayer.walletClient.writeContract({
        address: CONTRACTS.CustodyAttestor.address,
        abi: CONTRACTS.CustodyAttestor.abi,
        functionName: "recordIntake",
        args: [att, signature],
        account: relayer.account,
      });
      txs.push(
        await waitAndDecode(
          publicClient,
          hash,
          "intake-rogue",
          `Blind EIP-712 intake (Rogue clone -> ${state.runLabel})`,
          "CustodyAttestor",
        ),
      );
    };

    const runBuyer1Genuine = async () => {
      const createHash = await buyer.walletClient.writeContract({
        address: CONTRACTS.EscrowSlashVault.address,
        abi: CONTRACTS.EscrowSlashVault.abi,
        functionName: "createOrder",
        args: [state.genuineOrderId, state.genuineUnitId, state.genuineSeller, ORDER_AMOUNT],
        account: buyer.account,
      });
      txs.push(
        await waitAndDecode(
          publicClient,
          createHash,
          "buyer1-genuine",
          "Buyer #1 locks 100 USDC in escrow",
          "EscrowSlashVault",
        ),
      );

      const scanHash = await relayer.walletClient.writeContract({
        address: CONTRACTS.EscrowSlashVault.address,
        abi: CONTRACTS.EscrowSlashVault.abi,
        functionName: "confirmDeliveryWithScan",
        args: [state.genuineOrderId, state.batchId, state.sharedSecretHash, state.proofForGenuine],
        account: relayer.account,
      });
      txs.push(
        await waitAndDecode(
          publicClient,
          scanHash,
          "buyer1-genuine",
          "Gasless scan: VERIFIED_GENUINE (80/20 split)",
          "EscrowSlashVault",
        ),
      );
    };

    const runBuyer2CloneAttack = async () => {
      const rogueBondBefore = (await publicClient.readContract({
        address: CONTRACTS.CustodyAttestor.address,
        abi: CONTRACTS.CustodyAttestor.abi,
        functionName: "sellerBonds",
        args: [rogue.account.address],
      })) as bigint;
      state.rogueBondBeforeUsdc = formatUnits(rogueBondBefore, 6);

      const createHash = await buyer.walletClient.writeContract({
        address: CONTRACTS.EscrowSlashVault.address,
        abi: CONTRACTS.EscrowSlashVault.abi,
        functionName: "createOrder",
        args: [state.rogueOrderId, state.rogueUnitId, state.rogueSeller, ORDER_AMOUNT],
        account: buyer.account,
      });
      txs.push(
        await waitAndDecode(
          publicClient,
          createHash,
          "buyer2-clone-attack",
          "Buyer #2 orders cloned unit (100 USDC)",
          "EscrowSlashVault",
        ),
      );

      const scanHash = await relayer.walletClient.writeContract({
        address: CONTRACTS.EscrowSlashVault.address,
        abi: CONTRACTS.EscrowSlashVault.abi,
        functionName: "confirmDeliveryWithScan",
        args: [state.rogueOrderId, state.batchId, state.sharedSecretHash, state.proofForRogue],
        account: relayer.account,
      });
      txs.push(
        await waitAndDecode(
          publicClient,
          scanHash,
          "buyer2-clone-attack",
          "Gasless scan: CloneDetected -> Slash & Bin Quarantine",
          "EscrowSlashVault",
        ),
      );

      const [binStatusRaw, rogueBondAfter] = await Promise.all([
        publicClient.readContract({
          address: CONTRACTS.CustodyAttestor.address,
          abi: CONTRACTS.CustodyAttestor.abi,
          functionName: "binStatus",
          args: [state.binId],
        }) as Promise<number>,
        publicClient.readContract({
          address: CONTRACTS.CustodyAttestor.address,
          abi: CONTRACTS.CustodyAttestor.abi,
          functionName: "sellerBonds",
          args: [rogue.account.address],
        }) as Promise<bigint>,
      ]);

      state.binStatus = Number(binStatusRaw) === 1 ? "QUARANTINED" : "ACTIVE";
      state.rogueBondAfterUsdc = formatUnits(rogueBondAfter, 6);
      state.genuineBrandTrustScore = "100%";
    };

    if (step === "setup-batch") {
      await runSetupBatch();
    } else if (step === "intake-genuine") {
      await runIntakeGenuine();
    } else if (step === "intake-rogue") {
      await runIntakeRogue();
    } else if (step === "buyer1-genuine") {
      await runBuyer1Genuine();
    } else if (step === "buyer2-clone-attack") {
      await runBuyer2CloneAttack();
    } else if (step === "full-simulation") {
      await runSetupBatch();
      await runIntakeGenuine();
      await runIntakeRogue();
      await runBuyer1Genuine();
      await runBuyer2CloneAttack();
    }

    return NextResponse.json({
      ok: true,
      step,
      state,
      transactions: txs,
      binStatus: state.binStatus,
      rogueBondBeforeUsdc: state.rogueBondBeforeUsdc,
      rogueBondAfterUsdc: state.rogueBondAfterUsdc,
      genuineBrandTrustScore: state.genuineBrandTrustScore,
    });
  } catch (cause) {
    return NextResponse.json(
      { ok: false, error: sanitizeErrorMessage(cause) },
      { status: 500 },
    );
  }
}
