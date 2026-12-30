// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/// @title BatchRegistry
/// @notice Commits per-batch Merkle roots for blind split-secret unit custody and nullifies claimed secrets.
contract BatchRegistry is AccessControl, Pausable {
    bytes32 public constant BRAND_ROLE = keccak256("BRAND_ROLE");
    bytes32 public constant VAULT_ROLE = keccak256("VAULT_ROLE");

    enum ClaimStatus {
        VERIFIED_GENUINE,
        CLONE_DETECTED,
        COUNTERFEIT_DETECTED
    }

    struct BatchInfo {
        bytes32 merkleRoot;
        string encryptedManifestCid;
        uint256 unitCount;
        address brand;
        uint256 registeredAt;
        bool exists;
    }

    mapping(bytes32 => BatchInfo) public batches;
    mapping(bytes32 => bool) public claimedNullifier;

    error BatchAlreadyExists(bytes32 batchId);
    error InvalidBatchParams();

    event BatchRegistered(
        bytes32 indexed batchId,
        bytes32 indexed merkleRoot,
        address indexed brand,
        uint256 unitCount,
        string encryptedManifestCid
    );
    event UnitVerified(bytes32 indexed batchId, bytes32 indexed unitId, bytes32 indexed secretHash);
    event CloneDetected(bytes32 indexed batchId, bytes32 indexed unitId, bytes32 indexed secretHash);
    event CounterfeitDetected(bytes32 indexed batchId, bytes32 indexed unitId, bytes32 indexed secretHash);

    constructor(address admin) {
        if (admin == address(0)) revert InvalidBatchParams();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    /// @notice Pauses batch registration and claim verification.
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    /// @notice Unpauses batch registration and claim verification.
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Registers a production batch with a single Merkle root covering 10,000+ units and zero PII on-chain.
    /// @param batchId Unique identifier for the production batch.
    /// @param merkleRoot Merkle root of unit leaves `keccak256(abi.encodePacked(batchId, unitId, secretHash))`.
    /// @param encryptedManifestCid IPFS/Filecoin CID pointing to the encrypted off-chain manifest.
    /// @param unitCount Total number of units committed under `merkleRoot`.
    function registerBatch(
        bytes32 batchId,
        bytes32 merkleRoot,
        string calldata encryptedManifestCid,
        uint256 unitCount
    ) external onlyRole(BRAND_ROLE) whenNotPaused {
        if (
            batchId == bytes32(0) ||
            merkleRoot == bytes32(0) ||
            unitCount == 0 ||
            bytes(encryptedManifestCid).length == 0
        ) {
            revert InvalidBatchParams();
        }
        if (batches[batchId].exists) revert BatchAlreadyExists(batchId);

        batches[batchId] = BatchInfo({
            merkleRoot: merkleRoot,
            encryptedManifestCid: encryptedManifestCid,
            unitCount: unitCount,
            brand: msg.sender,
            registeredAt: block.timestamp,
            exists: true
        });

        emit BatchRegistered(batchId, merkleRoot, msg.sender, unitCount, encryptedManifestCid);
    }

    /// @notice Verifies a split-secret Merkle proof and consumes its nullifier on first genuine claim.
    /// @dev Restricted to `VAULT_ROLE` (`EscrowSlashVault`).
    function verifyAndClaim(
        bytes32 batchId,
        bytes32 unitId,
        bytes32 secretHash,
        bytes32[] calldata proof
    ) external onlyRole(VAULT_ROLE) whenNotPaused returns (ClaimStatus) {
        BatchInfo storage batch = batches[batchId];
        if (!batch.exists || secretHash == bytes32(0)) {
            emit CounterfeitDetected(batchId, unitId, secretHash);
            return ClaimStatus.COUNTERFEIT_DETECTED;
        }

        bytes32 leaf = computeLeaf(batchId, unitId, secretHash);
        bool valid = MerkleProof.verify(proof, batch.merkleRoot, leaf);
        if (!valid) {
            emit CounterfeitDetected(batchId, unitId, secretHash);
            return ClaimStatus.COUNTERFEIT_DETECTED;
        }

        if (claimedNullifier[secretHash]) {
            emit CloneDetected(batchId, unitId, secretHash);
            return ClaimStatus.CLONE_DETECTED;
        }

        claimedNullifier[secretHash] = true;
        emit UnitVerified(batchId, unitId, secretHash);
        return ClaimStatus.VERIFIED_GENUINE;
    }

    /// @notice Computes the canonical leaf hash for `(batchId, unitId, secretHash)`.
    function computeLeaf(
        bytes32 batchId,
        bytes32 unitId,
        bytes32 secretHash
    ) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(batchId, unitId, secretHash));
    }

    /// @notice Returns full metadata for a registered batch.
    function getBatch(bytes32 batchId) external view returns (BatchInfo memory) {
        return batches[batchId];
    }
}
