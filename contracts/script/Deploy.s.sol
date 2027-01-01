// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {BatchRegistry} from "../src/BatchRegistry.sol";
import {CustodyAttestor} from "../src/CustodyAttestor.sol";
import {EscrowSlashVault} from "../src/EscrowSlashVault.sol";

/// @title Deploy
/// @notice Deploys all 4 ProofBin contracts, wires protocol roles, funds demo collateral bonds,
///         and writes deployed addresses to `contracts/deployments/base-sepolia.json`.
contract Deploy is Script {
    uint256 public constant DEMO_SELLER_BOND = 2_000 * 10 ** 6; // 2,000 USDC
    uint256 public constant DEMO_WAREHOUSE_BOND = 5_000 * 10 ** 6; // 5,000 USDC

    function run() external {
        uint256 deployerPrivateKey = vm.envOr("PRIVATE_KEY", uint256(1));
        address deployer = vm.addr(deployerPrivateKey);

        address relayer = vm.envOr("RELAYER_ADDRESS", deployer);
        address brand = vm.envOr("BRAND_ADDRESS", deployer);
        address warehouse = vm.envOr("WAREHOUSE_ADDRESS", deployer);
        address arbiter1 = vm.envOr("ARBITER_1", deployer);
        address arbiter2 = vm.envOr("ARBITER_2", address(0xA2B17E2));
        address arbiter3 = vm.envOr("ARBITER_3", address(0xA2B17E3));

        vm.startBroadcast(deployerPrivateKey);

        // 1. Deploy core contracts
        MockUSDC usdc = new MockUSDC();
        BatchRegistry batchRegistry = new BatchRegistry(deployer);
        CustodyAttestor custodyAttestor = new CustodyAttestor(deployer, address(usdc));
        EscrowSlashVault escrowVault = new EscrowSlashVault(
            deployer,
            address(usdc),
            address(batchRegistry),
            address(custodyAttestor)
        );

        // 2. Wire protocol roles
        batchRegistry.grantRole(batchRegistry.VAULT_ROLE(), address(escrowVault));
        batchRegistry.grantRole(batchRegistry.BRAND_ROLE(), brand);

        custodyAttestor.grantRole(custodyAttestor.VAULT_ROLE(), address(escrowVault));
        custodyAttestor.grantRole(custodyAttestor.WAREHOUSE_ROLE(), warehouse);

        escrowVault.grantRole(escrowVault.RELAYER_ROLE(), relayer);
        escrowVault.grantRole(escrowVault.ARBITER_ROLE(), arbiter1);
        escrowVault.grantRole(escrowVault.ARBITER_ROLE(), arbiter2);
        escrowVault.grantRole(escrowVault.ARBITER_ROLE(), arbiter3);

        // 3. Mint initial MockUSDC and seed demo bonds for seller & warehouse
        usdc.faucet(10_000 * 10 ** 6);
        usdc.approve(address(custodyAttestor), DEMO_SELLER_BOND + DEMO_WAREHOUSE_BOND);
        custodyAttestor.depositSellerBond(DEMO_SELLER_BOND);
        custodyAttestor.depositWarehouseBond(DEMO_WAREHOUSE_BOND);

        vm.stopBroadcast();

        // 4. Write deployments/base-sepolia.json
        string memory key = "deployment";
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeString(key, "network", "base-sepolia");
        vm.serializeUint(key, "blockNumber", block.number);
        vm.serializeUint(key, "timestamp", block.timestamp);
        vm.serializeAddress(key, "deployer", deployer);
        vm.serializeAddress(key, "relayer", relayer);
        vm.serializeAddress(key, "MockUSDC", address(usdc));
        vm.serializeAddress(key, "BatchRegistry", address(batchRegistry));
        vm.serializeAddress(key, "CustodyAttestor", address(custodyAttestor));
        string memory json = vm.serializeAddress(key, "EscrowSlashVault", address(escrowVault));

        vm.writeJson(json, "./deployments/base-sepolia.json");

        console2.log("MockUSDC:        ", address(usdc));
        console2.log("BatchRegistry:   ", address(batchRegistry));
        console2.log("CustodyAttestor: ", address(custodyAttestor));
        console2.log("EscrowSlashVault:", address(escrowVault));
    }
}
