// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

import {MockUSDC} from "../src/MockUSDC.sol";
import {BatchRegistry} from "../src/BatchRegistry.sol";
import {CustodyAttestor} from "../src/CustodyAttestor.sol";
import {EscrowSlashVault} from "../src/EscrowSlashVault.sol";

contract ProofBinFuzzTest is Test {
    MockUSDC public usdc;
    BatchRegistry public registry;
    CustodyAttestor public custody;
    EscrowSlashVault public vault;

    address public admin = makeAddr("admin");
    address public brand = makeAddr("brand");
    address public seller = makeAddr("seller");
    address public buyer = makeAddr("buyer");

    uint256 public warehousePk = 0xBEEF1234;
    address public warehouse;

    bytes32 public constant BATCH_ID = keccak256("FUZZ-BATCH-2027-01");
    bytes32 public constant WAREHOUSE_ID = keccak256("WH-HYD-FUZZ-01");
    bytes32 public constant BIN_ID = keccak256("BIN-FUZZ-402");
    string public constant MANIFEST_CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

    bytes32 public constant UNIT_1 = keccak256("FUZZ-UNIT-0001");
    bytes32 public secretHash1 = keccak256(abi.encodePacked("fuzz-secret-0001"));
    bytes32 public leaf1;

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
        vm.stopPrank();

        leaf1 = registry.computeLeaf(BATCH_ID, UNIT_1, secretHash1);
        vm.prank(brand);
        registry.registerBatch(BATCH_ID, leaf1, MANIFEST_CID, 10_000);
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

    function _recordIntake(bytes32 batchId, bytes32 unitId, address unitSeller, bytes32 binId) internal {
        CustodyAttestor.IntakeAttestation memory att = CustodyAttestor.IntakeAttestation({
            unitId: unitId,
            batchId: batchId,
            seller: unitSeller,
            warehouseId: WAREHOUSE_ID,
            binId: binId,
            timestamp: vm.getBlockTimestamp()
        });
        custody.recordIntake(att, _signIntake(att));
    }

    /// @notice Proves instant payout + return reserve always equals `amount` with zero rounding loss or overflow.
    function testFuzz_EscrowSplitAccountingInvariant(uint256 amount) public {
        amount = bound(amount, 1, 1_000_000 * 10 ** 6);

        // Seed seller bond >= 20% of amount (plus 1 USDC buffer against tiny amounts)
        uint256 requiredBond = ((amount * custody.STANDARD_BOND_BPS()) / custody.BPS_DENOMINATOR()) + 1_000;
        deal(address(usdc), seller, requiredBond);
        deal(address(usdc), buyer, amount);

        vm.startPrank(seller);
        usdc.approve(address(custody), requiredBond);
        custody.depositSellerBond(requiredBond);
        vm.stopPrank();

        vm.prank(buyer);
        usdc.approve(address(vault), amount);

        _recordIntake(BATCH_ID, UNIT_1, seller, BIN_ID);

        bytes32 orderId = keccak256(abi.encodePacked("ORDER-FUZZ-", amount));
        vm.prank(buyer);
        vault.createOrder(orderId, UNIT_1, seller, amount);

        bytes32[] memory emptyProof = new bytes32[](0);
        vm.prank(buyer);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, secretHash1, emptyProof);

        EscrowSlashVault.Order memory order = vault.getOrder(orderId);
        assertEq(order.instantPaid + order.reserveAmount, amount);
        assertEq(vault.pendingWithdrawals(seller), order.instantPaid);
        assertEq(usdc.balanceOf(address(vault)), amount);

        vm.warp(vm.getBlockTimestamp() + vault.returnWindow() + 1);
        vault.releaseReturnReserve(orderId);

        assertEq(vault.pendingWithdrawals(seller), amount);
        assertEq(custody.sellerLockedBonds(seller), 0);

        vm.prank(seller);
        vault.withdraw();
        assertEq(usdc.balanceOf(seller), amount);
    }

    /// @notice Proves forged or random secrets never pass `verifyAndClaim`.
    function testFuzz_InvalidMerkleProofAlwaysCounterfeit(bytes32 randomSecret) public {
        vm.assume(randomSecret != secretHash1);

        uint256 orderAmount = 1_000 * 10 ** 6;
        uint256 bondAmount = 200 * 10 ** 6;
        deal(address(usdc), seller, bondAmount);
        deal(address(usdc), buyer, orderAmount);

        vm.startPrank(seller);
        usdc.approve(address(custody), bondAmount);
        custody.depositSellerBond(bondAmount);
        vm.stopPrank();

        vm.prank(buyer);
        usdc.approve(address(vault), orderAmount);

        _recordIntake(BATCH_ID, UNIT_1, seller, BIN_ID);

        bytes32 orderId = keccak256(abi.encodePacked("ORDER-FAKE-", randomSecret));
        vm.prank(buyer);
        vault.createOrder(orderId, UNIT_1, seller, orderAmount);

        bytes32[] memory emptyProof = new bytes32[](0);
        vm.prank(buyer);
        vault.confirmDeliveryWithScan(orderId, BATCH_ID, randomSecret, emptyProof);

        EscrowSlashVault.Order memory order = vault.getOrder(orderId);
        assertEq(uint8(order.status), uint8(EscrowSlashVault.OrderStatus.REFUNDED_SLASHED));
        assertEq(vault.pendingWithdrawals(buyer), orderAmount);
        assertEq(custody.pendingWithdrawals(buyer), bondAmount);
        assertEq(custody.fraudIncidents(seller), 1);
        assertFalse(registry.claimedNullifier(randomSecret));
    }

    /// @notice Proves AccessControl blocks any non-VAULT_ROLE caller from slashing or quarantining.
    function testFuzz_UnauthorizedCallerCannotSlashOrQuarantine(address attacker) public {
        vm.assume(attacker != address(vault) && attacker != address(0));

        bytes32 vaultRole = custody.VAULT_ROLE();
        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, vaultRole)
        );
        custody.freezeBinAndSlash(BIN_ID, UNIT_1, seller, 100 * 10 ** 6, attacker);

        vm.prank(attacker);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, attacker, vaultRole)
        );
        registry.verifyAndClaim(BATCH_ID, UNIT_1, secretHash1, new bytes32[](0));
    }

    /// @notice Proves the one-time nullifier catches every cloned QR for arbitrary `(unitId, secret)`.
    function testFuzz_DoubleClaimAlwaysTriggersCloneDetected(bytes32 unitId, bytes32 secret) public {
        vm.assume(unitId != bytes32(0) && secret != bytes32(0));

        bytes32 sHash = keccak256(abi.encodePacked(secret));
        vm.assume(sHash != bytes32(0));

        bytes32 fuzzBatch = keccak256(abi.encodePacked("CLONE-FUZZ-BATCH", unitId, sHash));
        bytes32 leaf = registry.computeLeaf(fuzzBatch, unitId, sHash);

        vm.prank(brand);
        registry.registerBatch(fuzzBatch, leaf, MANIFEST_CID, 10_000);

        bytes32[] memory emptyProof = new bytes32[](0);

        // First legitimate claim consumes the nullifier
        vm.prank(address(vault));
        BatchRegistry.ClaimStatus firstStatus = registry.verifyAndClaim(fuzzBatch, unitId, sHash, emptyProof);
        assertEq(uint8(firstStatus), uint8(BatchRegistry.ClaimStatus.VERIFIED_GENUINE));
        assertTrue(registry.claimedNullifier(sHash));

        // Direct second claim returns CLONE_DETECTED
        vm.prank(address(vault));
        BatchRegistry.ClaimStatus secondStatus = registry.verifyAndClaim(fuzzBatch, unitId, sHash, emptyProof);
        assertEq(uint8(secondStatus), uint8(BatchRegistry.ClaimStatus.CLONE_DETECTED));

        // End-to-end escrow order on a cloned unit triggers refund, slash, and bin quarantine
        uint256 orderAmount = 500 * 10 ** 6;
        uint256 bondAmount = 100 * 10 ** 6;
        deal(address(usdc), seller, bondAmount);
        deal(address(usdc), buyer, orderAmount);

        vm.startPrank(seller);
        usdc.approve(address(custody), bondAmount);
        custody.depositSellerBond(bondAmount);
        vm.stopPrank();

        vm.prank(buyer);
        usdc.approve(address(vault), orderAmount);

        bytes32 fuzzBin = keccak256(abi.encodePacked("BIN-CLONE-", unitId));
        _recordIntake(fuzzBatch, unitId, seller, fuzzBin);

        bytes32 orderId = keccak256(abi.encodePacked("ORDER-CLONE-", unitId, sHash));
        vm.prank(buyer);
        vault.createOrder(orderId, unitId, seller, orderAmount);

        vm.prank(buyer);
        vault.confirmDeliveryWithScan(orderId, fuzzBatch, sHash, emptyProof);

        assertEq(uint8(vault.getOrder(orderId).status), uint8(EscrowSlashVault.OrderStatus.REFUNDED_SLASHED));
        assertEq(uint8(custody.binStatus(fuzzBin)), uint8(CustodyAttestor.BinStatus.QUARANTINED));
        assertEq(vault.pendingWithdrawals(buyer), orderAmount);
        assertEq(custody.pendingWithdrawals(buyer), bondAmount);
    }
}
