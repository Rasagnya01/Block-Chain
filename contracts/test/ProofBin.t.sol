// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {MockUSDC} from "../src/MockUSDC.sol";
import {BatchRegistry} from "../src/BatchRegistry.sol";
import {CustodyAttestor} from "../src/CustodyAttestor.sol";
import {EscrowSlashVault} from "../src/EscrowSlashVault.sol";

/// @notice Malicious ERC20 that attempts reentrancy on `EscrowSlashVault.withdraw()` during `transfer`.
contract ReentrantToken is ERC20 {
    EscrowSlashVault public targetVault;
    bool public attackEnabled;

    constructor() ERC20("Reentrant USDC", "rUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setTarget(address vault, bool enabled) external {
        targetVault = EscrowSlashVault(vault);
        attackEnabled = enabled;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        bool ok = super.transfer(to, value);
        if (attackEnabled && msg.sender == address(targetVault)) {
            attackEnabled = false;
            targetVault.withdraw();
        }
        return ok;
    }
}

contract ProofBinTest is Test {
    MockUSDC public usdc;
    BatchRegistry public registry;
    CustodyAttestor public custody;
    EscrowSlashVault public vault;

    address public admin = makeAddr("admin");
    address public brand = makeAddr("brand");
    address public relayer = makeAddr("relayer");
    address public seller = makeAddr("seller");
    address public genuineSeller = makeAddr("genuineSeller");
    address public buyer = makeAddr("buyer");
    address public buyer2 = makeAddr("buyer2");
    address public attacker = makeAddr("attacker");

    uint256 public warehousePk = 0xBEEF1234;
    address public warehouse;

    address public arbiter1 = makeAddr("arbiter1");
    address public arbiter2 = makeAddr("arbiter2");
    address public arbiter3 = makeAddr("arbiter3");

    bytes32 public constant BATCH_ID = keccak256("BATCH-HYD-2027-01");
    bytes32 public constant WAREHOUSE_ID = keccak256("WH-HYD-NORTH-01");
    bytes32 public constant BIN_ID = keccak256("BIN-A-42");
    string public constant MANIFEST_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

    bytes32 public constant UNIT_1 = keccak256("UNIT-0001");
    bytes32 public constant UNIT_2 = keccak256("UNIT-0002");
    bytes32 public constant UNIT_3 = keccak256("UNIT-0003");
    bytes32 public constant UNIT_4 = keccak256("UNIT-0004");
    bytes32 public constant UNIT_5 = keccak256("UNIT-0005");

    bytes32 public secretHash1 = keccak256(abi.encodePacked("secret-0001-alpha"));
    bytes32 public secretHash2 = keccak256(abi.encodePacked("secret-0002-beta"));
    bytes32 public secretHash3 = keccak256(abi.encodePacked("secret-0003-gamma"));
    bytes32 public secretHash4 = keccak256(abi.encodePacked("secret-0004-delta"));

    bytes32 public merkleRoot;
    bytes32[4] public leaves;
    bytes32 public node01;
    bytes32 public node23;

    uint256 public constant ORDER_AMOUNT = 1_000 * 10 ** 6; // 1,000 USDC

    function setUp() public {
        warehouse = vm.addr(warehousePk);

        vm.startPrank(admin);
        usdc = new MockUSDC();
        registry = new BatchRegistry(admin);
        custody = new CustodyAttestor(admin, address(usdc));
        vault = new EscrowSlashVault(admin, address(usdc), address(registry), address(custody));

        registry.grantRole(registry.BRAND_ROLE(), brand);
        registry.grantRole(registry.VAULT_ROLE(), address(vault));

        custody.grantRole(custody.WAREHOUSE_ROLE(), warehouse);
        custody.grantRole(custody.VAULT_ROLE(), address(vault));

        vault.grantRole(vault.RELAYER_ROLE(), relayer);
        vault.grantRole(vault.ARBITER_ROLE(), arbiter1);
        vault.grantRole(vault.ARBITER_ROLE(), arbiter2);
        vault.grantRole(vault.ARBITER_ROLE(), arbiter3);
        vm.stopPrank();

        // Build 4-leaf sorted-pair Merkle tree
        leaves[0] = registry.computeLeaf(BATCH_ID, UNIT_1, secretHash1);
        leaves[1] = registry.computeLeaf(BATCH_ID, UNIT_2, secretHash2);
        leaves[2] = registry.computeLeaf(BATCH_ID, UNIT_3, secretHash3);
        leaves[3] = registry.computeLeaf(BATCH_ID, UNIT_4, secretHash4);

        node01 = _hashPair(leaves[0], leaves[1]);
        node23 = _hashPair(leaves[2], leaves[3]);
        merkleRoot = _hashPair(node01, node23);

        vm.prank(brand);
        registry.registerBatch(BATCH_ID, merkleRoot, MANIFEST_CID, 10_000);

        // Fund actors via MockUSDC faucet
        _fundAccount(seller, 5_000 * 10 ** 6);
        _fundAccount(genuineSeller, 5_000 * 10 ** 6);
        _fundAccount(warehouse, 5_000 * 10 ** 6);
        _fundAccount(buyer, 10_000 * 10 ** 6);
        _fundAccount(buyer2, 10_000 * 10 ** 6);

        // Deposit initial collateral bonds
        vm.startPrank(seller);
        usdc.approve(address(custody), type(uint256).max);
        custody.depositSellerBond(1_000 * 10 ** 6);
        vm.stopPrank();

        vm.startPrank(genuineSeller);
        usdc.approve(address(custody), type(uint256).max);
        custody.depositSellerBond(1_000 * 10 ** 6);
        vm.stopPrank();

        vm.startPrank(warehouse);
        usdc.approve(address(custody), type(uint256).max);
        custody.depositWarehouseBond(2_000 * 10 ** 6);
        vm.stopPrank();

        vm.prank(buyer);
        usdc.approve(address(vault), type(uint256).max);
        vm.prank(buyer2);
        usdc.approve(address(vault), type(uint256).max);
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    function _fundAccount(address who, uint256 amount) internal {
        vm.prank(who);
        usdc.faucet(amount);
    }

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _proofFor(uint256 index) internal view returns (bytes32[] memory proof) {
        proof = new bytes32[](2);
        if (index == 0) {
            proof[0] = leaves[1];
            proof[1] = node23;
        } else if (index == 1) {
            proof[0] = leaves[0];
            proof[1] = node23;
        } else if (index == 2) {
            proof[0] = leaves[3];
            proof[1] = node01;
        } else {
            proof[0] = leaves[2];
            proof[1] = node01;
        }
    }

    function _signIntake(CustodyAttestor.IntakeAttestation memory att) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(
                custody.INTAKE_TYPEHASH(),
                att.unitId,
                att.batchId,
                att.seller,
                att.warehouseId,
                att.binId,
                att.timestamp
            )
        );
        bytes32 domainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ProofBinCustodyAttestor"),
                keccak256("1"),
                block.chainid,
                address(custody)
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(warehousePk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _recordIntake(bytes32 unitId, address unitSeller, bytes32 binId) internal {
        CustodyAttestor.IntakeAttestation memory att = CustodyAttestor.IntakeAttestation({
            unitId: unitId,
            batchId: BATCH_ID,
            seller: unitSeller,
            warehouseId: WAREHOUSE_ID,
            binId: binId,
            timestamp: vm.getBlockTimestamp()
        });
        bytes memory sig = _signIntake(att);
        custody.recordIntake(att, sig);
    }

    // -------------------------------------------------------------------------
    // Required Tests
    // -------------------------------------------------------------------------

    function test_HappyPath_MerkleBatch_Intake_80_20Escrow_AndReserveRelease() public {
        _recordIntake(UNIT_1, seller, BIN_ID);

        bytes32 orderId = keccak256("ORDER-1");
        vm.prank(buyer);
        vault.createOrder(orderId, UNIT_1, seller, ORDER_AMOUNT);

        // STANDARD tier => 20% bond locked (200 USDC)
        assertEq(custody.sellerLockedBonds(seller), 200 * 10 ** 6);

        // Buyer scans inner QR secret
        bytes32[] memory proof = _proofFor(0);
        vm.prank(buyer);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, secretHash1, proof);

        assertTrue(registry.claimedNullifier(secretHash1));
        assertEq(custody.verifiedUnits(seller), 1);

        // 80/20 split: 800 USDC instant, 200 USDC in reserve
        assertEq(vault.pendingWithdrawals(seller), 800 * 10 ** 6);
        EscrowSlashVault.Order memory order = vault.getOrder(orderId);
        assertEq(order.reserveAmount, 200 * 10 ** 6);
        assertEq(uint8(order.status), uint8(EscrowSlashVault.OrderStatus.VERIFIED_IN_WINDOW));

        // Seller pulls 800 USDC immediately
        uint256 sellerBalBefore = usdc.balanceOf(seller);
        vm.prank(seller);
        vault.withdraw();
        assertEq(usdc.balanceOf(seller) - sellerBalBefore, 800 * 10 ** 6);

        // Cannot release reserve before returnWindow (60s)
        vm.expectRevert(
            abi.encodeWithSelector(
                EscrowSlashVault.ReturnWindowNotElapsed.selector,
                block.timestamp,
                order.returnDeadline
            )
        );
        vault.releaseReturnReserve(orderId);

        // Warp past return window and release remaining 20%
        vm.warp(block.timestamp + 61);
        vault.releaseReturnReserve(orderId);

        assertEq(vault.pendingWithdrawals(seller), 200 * 10 ** 6);
        assertEq(custody.sellerLockedBonds(seller), 0);

        vm.prank(seller);
        vault.withdraw();
        assertEq(usdc.balanceOf(seller) - sellerBalBefore, ORDER_AMOUNT);
    }

    function test_ClonedSecretTriggersCloneSlashAndBinQuarantine() public {
        // Both rogue seller and genuine seller share BIN_ID; rogue seller also has a second unit in BIN_ID
        _recordIntake(UNIT_1, seller, BIN_ID);
        _recordIntake(UNIT_2, seller, BIN_ID);
        _recordIntake(UNIT_3, genuineSeller, BIN_ID);

        // Simulate secretHash1 already claimed elsewhere (retail or earlier channel) via VAULT_ROLE
        vm.prank(address(vault));
        BatchRegistry.ClaimStatus firstClaim = registry.verifyAndClaim(
            BATCH_ID,
            UNIT_1,
            secretHash1,
            _proofFor(0)
        );
        assertEq(uint8(firstClaim), uint8(BatchRegistry.ClaimStatus.VERIFIED_GENUINE));

        // Buyer purchases cloned UNIT_1 from rogue seller
        bytes32 orderId = keccak256("ORDER-CLONE");
        vm.prank(buyer);
        vault.createOrder(orderId, UNIT_1, seller, ORDER_AMOUNT);

        uint256 sellerBondBefore = custody.sellerBonds(seller);

        // Buyer scans secretHash1 -> valid proof, nullifier already spent -> CLONE_DETECTED
        vm.prank(buyer);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, secretHash1, _proofFor(0));

        EscrowSlashVault.Order memory order = vault.getOrder(orderId);
        assertEq(uint8(order.status), uint8(EscrowSlashVault.OrderStatus.REFUNDED_SLASHED));

        // 100% refund queued for buyer on EscrowSlashVault
        assertEq(vault.pendingWithdrawals(buyer), ORDER_AMOUNT);

        // Blast-radius quarantine: BIN_ID quarantined, rogue seller's UNIT_1 & UNIT_2 quarantined, genuineSeller's UNIT_3 untouched
        assertEq(uint8(custody.binStatus(BIN_ID)), uint8(CustodyAttestor.BinStatus.QUARANTINED));
        assertEq(uint8(custody.getUnitCustody(UNIT_1).status), uint8(CustodyAttestor.UnitCustodyStatus.QUARANTINED));
        assertEq(uint8(custody.getUnitCustody(UNIT_2).status), uint8(CustodyAttestor.UnitCustodyStatus.QUARANTINED));
        assertEq(uint8(custody.getUnitCustody(UNIT_3).status), uint8(CustodyAttestor.UnitCustodyStatus.IN_BIN));

        // Rogue seller slashed 200 USDC (20% bond) -> credited to buyer on CustodyAttestor; fraud count = 1 (FLAGGED)
        assertEq(custody.sellerBonds(seller), sellerBondBefore - 200 * 10 ** 6);
        assertEq(custody.pendingWithdrawals(buyer), 200 * 10 ** 6);
        assertEq(custody.fraudIncidents(seller), 1);
        assertEq(uint8(custody.getSellerTier(seller)), uint8(CustodyAttestor.SellerTier.FLAGGED));
        assertEq(custody.getSellerBondBps(seller), 5_000);

        // Victim pulls both refund and slash compensation
        uint256 buyerBefore = usdc.balanceOf(buyer);
        vm.startPrank(buyer);
        vault.withdraw();
        custody.withdraw();
        vm.stopPrank();
        assertEq(usdc.balanceOf(buyer) - buyerBefore, ORDER_AMOUNT + 200 * 10 ** 6);
    }

    function test_CounterfeitInvalidProofTriggersSlashAndBuyerRefund() public {
        _recordIntake(UNIT_1, seller, BIN_ID);

        bytes32 orderId = keccak256("ORDER-COUNTERFEIT");
        vm.prank(buyer);
        vault.createOrder(orderId, UNIT_1, seller, ORDER_AMOUNT);

        bytes32 fakeSecretHash = keccak256(abi.encodePacked("counterfeit-secret"));
        bytes32[] memory badProof = _proofFor(0);

        vm.prank(buyer);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, fakeSecretHash, badProof);

        EscrowSlashVault.Order memory order = vault.getOrder(orderId);
        assertEq(uint8(order.status), uint8(EscrowSlashVault.OrderStatus.REFUNDED_SLASHED));
        assertEq(vault.pendingWithdrawals(buyer), ORDER_AMOUNT);
        assertEq(custody.pendingWithdrawals(buyer), 200 * 10 ** 6);
        assertEq(custody.fraudIncidents(seller), 1);
        assertEq(uint8(custody.binStatus(BIN_ID)), uint8(CustodyAttestor.BinStatus.QUARANTINED));
    }

    function test_DuplicateUnitIdAtIntakeReverts() public {
        _recordIntake(UNIT_1, seller, BIN_ID);

        // Rogue seller attempts to intake another box with the exact same outer unitId
        CustodyAttestor.IntakeAttestation memory dupAtt = CustodyAttestor.IntakeAttestation({
            unitId: UNIT_1,
            batchId: BATCH_ID,
            seller: attacker,
            warehouseId: WAREHOUSE_ID,
            binId: BIN_ID,
            timestamp: block.timestamp + 1
        });
        bytes memory sig = _signIntake(dupAtt);

        vm.expectRevert(abi.encodeWithSelector(CustodyAttestor.DuplicateUnitIdCollision.selector, UNIT_1));
        custody.recordIntake(dupAtt, sig);
    }

    function test_DynamicSellerTierUpgradeTo90_10() public {
        // Complete 3 genuine verified units for `seller` to upgrade from STANDARD -> TRUSTED
        bytes32[3] memory unitIds = [UNIT_1, UNIT_2, UNIT_3];
        bytes32[3] memory secrets = [secretHash1, secretHash2, secretHash3];

        for (uint256 i = 0; i < 3; ++i) {
            _recordIntake(unitIds[i], seller, BIN_ID);
            bytes32 oid = keccak256(abi.encodePacked("ORDER-UPGRADE-", i));
            vm.prank(buyer);
            vault.createOrder(oid, unitIds[i], seller, ORDER_AMOUNT);
            vm.prank(buyer);
            vault.confirmDeliveryWithScan(oid, BATCH_ID, secrets[i], _proofFor(i));
            vm.warp(vm.getBlockTimestamp() + 61);
            vault.releaseReturnReserve(oid);
        }

        assertEq(custody.verifiedUnits(seller), 3);
        assertEq(custody.fraudIncidents(seller), 0);
        assertEq(uint8(custody.getSellerTier(seller)), uint8(CustodyAttestor.SellerTier.TRUSTED));
        assertEq(custody.getSellerBondBps(seller), 1_000); // 10%
        assertEq(custody.getSellerInstantSplitBps(seller), 9_000); // 90/10

        // 4th order should lock only 10% bond (100 USDC) and pay 90% instant (900 USDC)
        _recordIntake(UNIT_4, seller, BIN_ID);
        bytes32 order4 = keccak256("ORDER-TRUSTED-4");
        vm.prank(buyer);
        vault.createOrder(order4, UNIT_4, seller, ORDER_AMOUNT);

        assertEq(custody.sellerLockedBonds(seller), 100 * 10 ** 6);

        vm.prank(buyer);
        vault.confirmDeliveryWithScan(order4, BATCH_ID, secretHash4, _proofFor(3));

        EscrowSlashVault.Order memory o4 = vault.getOrder(order4);
        assertEq(o4.instantPaid, 900 * 10 ** 6);
        assertEq(o4.reserveAmount, 100 * 10 ** 6);
    }

    function test_DamageDispute2Of3ArbiterVote() public {
        _recordIntake(UNIT_1, seller, BIN_ID);
        bytes32 orderId = keccak256("ORDER-DISPUTE");
        vm.prank(buyer);
        vault.createOrder(orderId, UNIT_1, seller, ORDER_AMOUNT);

        vm.prank(buyer);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, secretHash1, _proofFor(0));

        // Buyer opens damage dispute within returnWindow with 5% anti-griefing bond (50 USDC)
        uint256 buyerBeforeDispute = usdc.balanceOf(buyer);
        vm.prank(buyer);
        vault.openDamageDispute(orderId, "bafybeidamageevidencecid001");
        assertEq(buyerBeforeDispute - usdc.balanceOf(buyer), 50 * 10 ** 6);

        // Arbiter 1 votes for seller (1-0) -> not resolved yet
        vm.prank(arbiter1);
        vault.voteOnDispute(orderId, false);
        assertFalse(vault.getDispute(orderId).resolved);

        // Arbiter 2 votes for buyer (1-1) -> not resolved yet
        vm.prank(arbiter2);
        vault.voteOnDispute(orderId, true);
        assertFalse(vault.getDispute(orderId).resolved);

        // Arbiter 3 votes for buyer (2-1) -> quorum reached, resolved in buyer's favor
        vm.prank(arbiter3);
        vault.voteOnDispute(orderId, true);

        EscrowSlashVault.Dispute memory d = vault.getDispute(orderId);
        assertTrue(d.resolved);
        assertTrue(d.favorBuyer);
        assertEq(uint8(vault.getOrder(orderId).status), uint8(EscrowSlashVault.OrderStatus.RESOLVED));

        // Buyer receives 200 USDC reserve + 50 USDC anti-griefing bond on vault, plus 200 USDC seller bond on custody
        assertEq(vault.pendingWithdrawals(buyer), 250 * 10 ** 6);
        assertEq(custody.pendingWithdrawals(buyer), 200 * 10 ** 6);
    }

    function test_ReentrancyAttackReverts() public {
        // Deploy an isolated EscrowSlashVault backed by a callback-enabled ReentrantToken
        ReentrantToken malToken = new ReentrantToken();
        vm.startPrank(admin);
        BatchRegistry reg2 = new BatchRegistry(admin);
        CustodyAttestor cust2 = new CustodyAttestor(admin, address(malToken));
        EscrowSlashVault vault2 = new EscrowSlashVault(admin, address(malToken), address(reg2), address(cust2));

        reg2.grantRole(reg2.BRAND_ROLE(), brand);
        reg2.grantRole(reg2.VAULT_ROLE(), address(vault2));
        cust2.grantRole(cust2.WAREHOUSE_ROLE(), warehouse);
        cust2.grantRole(cust2.VAULT_ROLE(), address(vault2));
        vm.stopPrank();

        bytes32 leaf = reg2.computeLeaf(BATCH_ID, UNIT_5, secretHash1);
        vm.prank(brand);
        reg2.registerBatch(BATCH_ID, leaf, MANIFEST_CID, 1);

        malToken.mint(seller, 1_000 * 10 ** 6);
        malToken.mint(buyer, 2_000 * 10 ** 6);

        vm.startPrank(seller);
        malToken.approve(address(cust2), type(uint256).max);
        cust2.depositSellerBond(500 * 10 ** 6);
        vm.stopPrank();

        // Sign intake against cust2
        CustodyAttestor.IntakeAttestation memory att = CustodyAttestor.IntakeAttestation({
            unitId: UNIT_5,
            batchId: BATCH_ID,
            seller: seller,
            warehouseId: WAREHOUSE_ID,
            binId: BIN_ID,
            timestamp: block.timestamp
        });
        bytes32 structHash = keccak256(
            abi.encode(
                cust2.INTAKE_TYPEHASH(),
                att.unitId,
                att.batchId,
                att.seller,
                att.warehouseId,
                att.binId,
                att.timestamp
            )
        );
        bytes32 domainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ProofBinCustodyAttestor"),
                keccak256("1"),
                block.chainid,
                address(cust2)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(
            warehousePk,
            keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash))
        );
        cust2.recordIntake(att, abi.encodePacked(r, s, v));

        bytes32 oid = keccak256("ORDER-REENTRANT");
        vm.startPrank(buyer);
        malToken.approve(address(vault2), type(uint256).max);
        vault2.createOrder(oid, UNIT_5, seller, ORDER_AMOUNT);
        bytes32[] memory emptyProof = new bytes32[](0);
        vault2.confirmDeliveryWithScan(oid, BATCH_ID, secretHash1, emptyProof);
        vm.stopPrank();

        // Enable reentrancy callback inside `ReentrantToken.transfer` and verify `withdraw()` reverts
        malToken.setTarget(address(vault2), true);
        vm.prank(seller);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vault2.withdraw();
    }

    function test_UnauthorizedSlashAndRoleEscalationReverts() public {
        bytes32 vaultRole = custody.VAULT_ROLE();
        bytes32 brandRole = registry.BRAND_ROLE();
        bytes32 adminRole = custody.DEFAULT_ADMIN_ROLE();

        // Attacker cannot call freezeBinAndSlash directly
        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, vaultRole)
        );
        custody.freezeBinAndSlash(BIN_ID, UNIT_1, seller, 100 * 10 ** 6, attacker);

        // Attacker cannot call verifyAndClaim directly on BatchRegistry
        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, vaultRole)
        );
        registry.verifyAndClaim(BATCH_ID, UNIT_1, secretHash1, _proofFor(0));

        // Attacker cannot register a batch without BRAND_ROLE
        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, brandRole)
        );
        registry.registerBatch(keccak256("ROGUE-BATCH"), merkleRoot, MANIFEST_CID, 10);

        // Attacker cannot escalate privileges by granting VAULT_ROLE to themselves
        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, adminRole)
        );
        custody.grantRole(vaultRole, attacker);
    }

    function test_GaslessRelayerCanSubmitBuyerClaim() public {
        _recordIntake(UNIT_1, seller, BIN_ID);

        bytes32 orderId = keccak256("ORDER-RELAYER");
        vm.prank(buyer);
        vault.createOrder(orderId, UNIT_1, seller, ORDER_AMOUNT);

        // Random third party (not buyer and not RELAYER_ROLE) cannot submit scan
        vm.prank(attacker);
        vm.expectRevert(EscrowSlashVault.UnauthorizedCaller.selector);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, secretHash1, _proofFor(0));

        // Trusted RELAYER_ROLE submits buyer's scan proof gaslessly
        vm.prank(relayer);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, secretHash1, _proofFor(0));

        assertTrue(registry.claimedNullifier(secretHash1));
        assertEq(vault.pendingWithdrawals(seller), 800 * 10 ** 6);
        assertEq(uint8(vault.getOrder(orderId).status), uint8(EscrowSlashVault.OrderStatus.VERIFIED_IN_WINDOW));
    }

    function test_WarehouseBondSlashedOnRepeatedBinFraudAndBondWithdrawal() public {
        // Two separate counterfeit units attested in BIN_ID hit warehouseSlashThreshold (2)
        bytes32 bin2 = keccak256("BIN-REPEAT-FRAUD");
        address rogue2 = makeAddr("rogue2");
        _fundAccount(rogue2, 5_000 * 10 ** 6);
        vm.startPrank(rogue2);
        usdc.approve(address(custody), type(uint256).max);
        custody.depositSellerBond(1_000 * 10 ** 6);
        vm.stopPrank();

        _recordIntake(UNIT_1, seller, bin2);
        _recordIntake(UNIT_2, rogue2, bin2);

        bytes32 order1 = keccak256("ORDER-WH-1");
        bytes32 order2 = keccak256("ORDER-WH-2");

        vm.prank(buyer);
        vault.createOrder(order1, UNIT_1, seller, ORDER_AMOUNT);
        vm.prank(buyer2);
        vault.createOrder(order2, UNIT_2, rogue2, ORDER_AMOUNT);

        uint256 whBondBefore = custody.warehouseBonds(warehouse);

        // First counterfeit in bin2 -> seller slashed, warehouse bond intact
        vm.prank(buyer);
        vault.confirmDeliveryWithScan(order1, BATCH_ID, keccak256("bad-1"), _proofFor(0));
        assertEq(custody.warehouseBonds(warehouse), whBondBefore);

        // Second fraud in bin2 -> admin un-quarantines? Wait: bin2 is quarantined so UNIT_2 was already in bin2!
        // Second order on UNIT_2 (already intaken) confirms counterfeit -> triggers warehouse slash!
        vm.prank(buyer2);
        vault.confirmDeliveryWithScan(order2, BATCH_ID, keccak256("bad-2"), _proofFor(1));
        assertLt(custody.warehouseBonds(warehouse), whBondBefore);

        // Warehouse can still withdraw remaining unlocked bond
        uint256 unlockedWh = custody.unlockedWarehouseBond(warehouse);
        vm.prank(warehouse);
        custody.withdrawWarehouseBond(unlockedWh);
        assertEq(custody.warehouseBonds(warehouse), 0);
    }

    function test_MockUSDCFaucetLimitAndSellerWinningDispute() public {
        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(MockUSDC.FaucetLimitExceeded.selector, 10_001 * 10 ** 6, 10_000 * 10 ** 6)
        );
        usdc.faucet(10_001 * 10 ** 6);

        _recordIntake(UNIT_1, seller, BIN_ID);
        bytes32 orderId = keccak256("ORDER-SELLER-WINS");
        vm.prank(buyer);
        vault.createOrder(orderId, UNIT_1, seller, ORDER_AMOUNT);

        vm.prank(buyer);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, secretHash1, _proofFor(0));

        vm.prank(buyer);
        vault.openDamageDispute(orderId, "bafybeidamageevidence002");

        vm.prank(arbiter1);
        vault.voteOnDispute(orderId, false);
        vm.prank(arbiter2);
        vault.voteOnDispute(orderId, false);

        EscrowSlashVault.Dispute memory d = vault.getDispute(orderId);
        assertTrue(d.resolved);
        assertFalse(d.favorBuyer);
        // Seller receives 800 instant + 200 reserve + 50 buyer anti-griefing bond = 1050 USDC
        assertEq(vault.pendingWithdrawals(seller), 1_050 * 10 ** 6);
        assertEq(custody.sellerLockedBonds(seller), 0);
    }
}
