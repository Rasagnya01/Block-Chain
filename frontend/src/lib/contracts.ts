import { getAddress, isAddress, type Abi, type Address } from "viem";
import { baseSepolia } from "viem/chains";
import batchRegistryDeploymentAbi from "../../../contracts/abi/BatchRegistry.json" with {
  type: "json",
};
import custodyAttestorDeploymentAbi from "../../../contracts/abi/CustodyAttestor.json" with {
  type: "json",
};
import escrowSlashVaultDeploymentAbi from "../../../contracts/abi/EscrowSlashVault.json" with {
  type: "json",
};
import mockUsdcDeploymentAbi from "../../../contracts/abi/MockUSDC.json" with {
  type: "json",
};
import deployment from "../../../contracts/deployments/base-sepolia.json" with {
  type: "json",
};
import {
  BASE_SEPOLIA_CHAIN_ID,
  resolveBaseSepoliaRpcUrl,
} from "./chain-config.ts";

if (deployment.chainId !== BASE_SEPOLIA_CHAIN_ID || baseSepolia.id !== BASE_SEPOLIA_CHAIN_ID) {
  throw new Error("ProofBin deployment configuration must target Base Sepolia (chain ID 84532).");
}

function deployedAddress(value: string, contractName: string): Address {
  if (!isAddress(value)) {
    throw new Error(`${contractName} deployment address is invalid.`);
  }

  return getAddress(value);
}

export const PROOF_BIN_DEPLOYMENT = deployment;

export const CONTRACTS = {
  MockUSDC: {
    address: deployedAddress(deployment.MockUSDC, "MockUSDC"),
    abi: mockUsdcDeploymentAbi as Abi,
  },
  BatchRegistry: {
    address: deployedAddress(deployment.BatchRegistry, "BatchRegistry"),
    abi: batchRegistryDeploymentAbi as Abi,
  },
  CustodyAttestor: {
    address: deployedAddress(deployment.CustodyAttestor, "CustodyAttestor"),
    abi: custodyAttestorDeploymentAbi as Abi,
  },
  EscrowSlashVault: {
    address: deployedAddress(deployment.EscrowSlashVault, "EscrowSlashVault"),
    abi: escrowSlashVaultDeploymentAbi as Abi,
  },
} as const;

export const BASE_SEPOLIA_RPC_URL = resolveBaseSepoliaRpcUrl(
  process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL,
);
