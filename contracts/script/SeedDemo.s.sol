// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {stdJson} from "forge-std/StdJson.sol";

import {MockUSDC} from "../src/MockUSDC.sol";
import {BatchRegistry} from "../src/BatchRegistry.sol";
import {CustodyAttestor} from "../src/CustodyAttestor.sol";
import {EscrowSlashVault} from "../src/EscrowSlashVault.sol";

/// @title SeedDemo
/// @notice Executes a live end-to-end ProofBin lifecycle on Base Sepolia:
///         faucet minting, seller/warehouse bond staking, 10,000-unit Merkle batch registration,
///         EIP-712 intake into Bin #402, 1 genuine 80/20 payout claim, and 1 cloned-QR slash + bin quarantine.
contract SeedDemo is Script {
    using stdJson for string;

    uint256 public constant ORDER_AMOUNT = 100 * 10 ** 6; // 100 USDC
    uint256 public constant SELLER_BOND = 500 * 10 ** 6; // 500 USDC
    uint256 public constant WAREHOUSE_BOND = 1_000 * 10 ** 6; // 1,000 USDC
    uint256 public constant GAS_STIPEND = 0.000012 ether;

    function run() external {
        uint256 deployerPk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerPk);

        // Deterministic demo sub-actors derived from deployer key unless overridden
        uint256 roguePk = vm.envOr("ROGUE_PRIVATE_KEY", uint256(keccak256(abi.encodePacked(deployerPk, "ROGUE"))));
        uint256 buyerPk = vm.envOr("BUYER_PRIVATE_KEY", uint256(keccak256(abi.encodePacked(deployerPk, "BUYER"))));
        address rogueSeller = vm.addr(roguePk);
        address buyer = vm.addr(buyerPk);

        string memory deployJson = vm.readFile("./deployments/base-sepolia.json");
        MockUSDC usdc = MockUSDC(deployJson.readAddress(".MockUSDC"));
        BatchRegistry registry = BatchRegistry(deployJson.readAddress(".BatchRegistry"));
        CustodyAttestor custody = CustodyAttestor(deployJson.readAddress(".CustodyAttestor"));
        EscrowSlashVault vault = EscrowSlashVault(deployJson.readAddress(".EscrowSlashVault"));

        uint256 ts = vm.getBlockTimestamp();
        bytes32 batchId = keccak256(abi.encodePacked("PROOFBIN-DEMO-BATCH-", ts));
        bytes32 warehouseId = keccak256("WH-HYD-NORTH-01");
        bytes32 binId = keccak256("BIN-402");
        string memory manifestCid = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";

        bytes32 unitGenuine = keccak256(abi.encodePacked("UNIT-GENUINE-", ts));
        bytes32 unitClone = keccak256(abi.encodePacked("UNIT-CLONE-", ts));
        bytes32 sharedSecretHash = keccak256(abi.encodePacked("proofbin-demo-secret-", ts));

        bytes32 leaf0 = registry.computeLeaf(batchId, unitGenuine, sharedSecretHash);
        bytes32 leaf1 = registry.computeLeaf(batchId, unitClone, sharedSecretHash);
        bytes32 merkleRoot = _hashPair(leaf0, leaf1);

        bytes32[] memory proofForGenuine = new bytes32[](1);
        proofForGenuine[0] = leaf1;

        bytes32[] memory proofForClone = new bytes32[](1);
        proofForClone[0] = leaf0;

        // 1. Fund sub-actors with Base Sepolia gas stipend if needed, mint USDC & stake bonds
        vm.startBroadcast(deployerPk);
        if (rogueSeller.balance < GAS_STIPEND) {
            (bool ok1, ) = payable(rogueSeller).call{value: GAS_STIPEND}("");
            require(ok1, "gas transfer rogue failed");
        }
        if (buyer.balance < GAS_STIPEND) {
            (bool ok2, ) = payable(buyer).call{value: GAS_STIPEND}("");
            require(ok2, "gas transfer buyer failed");
        }

        usdc.faucet(2_000 * 10 ** 6);
        usdc.approve(address(custody), SELLER_BOND + WAREHOUSE_BOND);
        custody.depositSellerBond(SELLER_BOND);
        custody.depositWarehouseBond(WAREHOUSE_BOND);

        // Register 10,000-unit Merkle batch
        registry.registerBatch(batchId, merkleRoot, manifestCid, 10_000);
        vm.stopBroadcast();

        // Rogue seller mints USDC and stakes bond
        vm.startBroadcast(roguePk);
        usdc.faucet(1_000 * 10 ** 6);
        usdc.approve(address(custody), SELLER_BOND);
        custody.depositSellerBond(SELLER_BOND);
        vm.stopBroadcast();

        // Buyer mints USDC and approves EscrowSlashVault
        vm.startBroadcast(buyerPk);
        usdc.faucet(1_000 * 10 ** 6);
        usdc.approve(address(vault), 2 * ORDER_AMOUNT);
        vm.stopBroadcast();

        // 2. EIP-712 warehouse intake attestations for Genuine & Rogue units into Bin #402
        CustodyAttestor.IntakeAttestation memory attGenuine = CustodyAttestor.IntakeAttestation({
            unitId: unitGenuine,
            batchId: batchId,
            seller: deployer,
            warehouseId: warehouseId,
            binId: binId,
            timestamp: ts
        });
        bytes memory sigGenuine = _signIntake(deployerPk, custody, attGenuine);

        CustodyAttestor.IntakeAttestation memory attClone = CustodyAttestor.IntakeAttestation({
            unitId: unitClone,
            batchId: batchId,
            seller: rogueSeller,
            warehouseId: warehouseId,
            binId: binId,
            timestamp: ts
        });
        bytes memory sigClone = _signIntake(deployerPk, custody, attClone);

        vm.startBroadcast(deployerPk);
        custody.recordIntake(attGenuine, sigGenuine);
        custody.recordIntake(attClone, sigClone);
        vm.stopBroadcast();

        // 3. Buyer creates genuine Order 1 and cloned Order 2
        bytes32 orderGenuine = keccak256(abi.encodePacked("ORDER-GENUINE-", ts));
        bytes32 orderClone = keccak256(abi.encodePacked("ORDER-CLONE-", ts));

        vm.startBroadcast(buyerPk);
        vault.createOrder(orderGenuine, unitGenuine, deployer, ORDER_AMOUNT);
        vault.createOrder(orderClone, unitClone, rogueSeller, ORDER_AMOUNT);
        vm.stopBroadcast();

        // 4. Relayer executes gasless delivery scans:
        //    - Order 1: VERIFIED_GENUINE -> 80/20 payout split
        //    - Order 2: CLONE_DETECTED -> 100% buyer refund, rogue bond slash, Bin #402 quarantine
        vm.startBroadcast(deployerPk);
        vault.confirmDeliveryWithScan(orderGenuine, batchId, sharedSecretHash, proofForGenuine);
        vault.confirmDeliveryWithScan(orderClone, batchId, sharedSecretHash, proofForClone);
        vm.stopBroadcast();

        console2.log("SeedDemo completed!");
        console2.log("Batch ID:");
        console2.logBytes32(batchId);
        console2.log("Bin #402 Status (1=QUARANTINED):", uint256(custody.binStatus(binId)));
        console2.log("Rogue Seller Fraud Incidents:", custody.fraudIncidents(rogueSeller));
        console2.log("Buyer Vault Refund Pending:", vault.pendingWithdrawals(buyer));
        console2.log("Buyer Custody Slash Compensation:", custody.pendingWithdrawals(buyer));
    }

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _signIntake(
        uint256 signerPk,
        CustodyAttestor custody,
        CustodyAttestor.IntakeAttestation memory att
    ) internal view returns (bytes memory) {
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
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerPk, digest);
        return abi.encodePacked(r, s, v);
    }
}
