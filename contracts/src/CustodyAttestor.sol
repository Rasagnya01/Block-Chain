// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title CustodyAttestor
/// @notice Manages EIP-712 warehouse intake attestations, seller/warehouse collateral bonds,
///         dynamic seller reputation tiers, anti-commingling duplicate checks, and blast-radius bin quarantine.
contract CustodyAttestor is EIP712, AccessControl, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    bytes32 public constant WAREHOUSE_ROLE = keccak256("WAREHOUSE_ROLE");
    bytes32 public constant VAULT_ROLE = keccak256("VAULT_ROLE");

    bytes32 public constant INTAKE_TYPEHASH = keccak256(
        "IntakeAttestation(bytes32 unitId,bytes32 batchId,address seller,bytes32 warehouseId,bytes32 binId,uint256 timestamp)"
    );

    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant TRUSTED_THRESHOLD = 3;

    uint256 public constant TRUSTED_BOND_BPS = 1_000; // 10%
    uint256 public constant STANDARD_BOND_BPS = 2_000; // 20%
    uint256 public constant FLAGGED_BOND_BPS = 5_000; // 50%

    uint256 public constant TRUSTED_INSTANT_BPS = 9_000; // 90/10
    uint256 public constant STANDARD_INSTANT_BPS = 8_000; // 80/20
    uint256 public constant FLAGGED_INSTANT_BPS = 5_000; // 50/50

    enum SellerTier {
        STANDARD,
        TRUSTED,
        FLAGGED
    }

    enum BinStatus {
        ACTIVE,
        QUARANTINED
    }

    enum UnitCustodyStatus {
        NONE,
        IN_BIN,
        SETTLED,
        QUARANTINED
    }

    struct IntakeAttestation {
        bytes32 unitId;
        bytes32 batchId;
        address seller;
        bytes32 warehouseId;
        bytes32 binId;
        uint256 timestamp;
    }

    struct UnitCustody {
        bytes32 batchId;
        address seller;
        bytes32 warehouseId;
        bytes32 binId;
        address warehouseSigner;
        uint256 timestamp;
        UnitCustodyStatus status;
    }

    IERC20 public immutable usdc;

    uint256 public warehouseSlashThreshold = 2;
    uint256 public sellerFreezeThreshold = 3;

    mapping(address => uint256) public sellerBonds;
    mapping(address => uint256) public sellerLockedBonds;
    mapping(address => uint256) public warehouseBonds;
    mapping(address => uint256) public warehouseLockedBonds;
    mapping(address => uint256) public pendingWithdrawals;

    mapping(address => uint256) public verifiedUnits;
    mapping(address => uint256) public fraudIncidents;
    mapping(address => bool) public sellerFrozen;

    mapping(bytes32 => UnitCustody) public unitCustody;
    mapping(bytes32 => bytes32[]) internal _binUnits;
    mapping(bytes32 => BinStatus) public binStatus;
    mapping(bytes32 => bytes32) public binWarehouseId;
    mapping(bytes32 => address) public binWarehouseSigner;
    mapping(bytes32 => uint256) public binFraudCount;

    error ZeroAddress();
    error ZeroAmount();
    error InvalidAttestation();
    error InvalidWarehouseSignature(address recovered);
    error DuplicateUnitIdCollision(bytes32 unitId);
    error BinIsQuarantined(bytes32 binId);
    error InsufficientUnlockedBond(uint256 requested, uint256 available);
    error InsufficientSellerBond(address seller, uint256 required, uint256 available);
    error SellerIsFrozen(address seller);
    error NothingToWithdraw();
    error InvalidThreshold();

    event SellerBondDeposited(address indexed seller, uint256 amount);
    event SellerBondWithdrawn(address indexed seller, uint256 amount);
    event WarehouseBondDeposited(address indexed warehouse, uint256 amount);
    event WarehouseBondWithdrawn(address indexed warehouse, uint256 amount);
    event CompensationWithdrawn(address indexed recipient, uint256 amount);

    event IntakeRecorded(
        bytes32 indexed unitId,
        bytes32 indexed batchId,
        address indexed seller,
        bytes32 warehouseId,
        bytes32 binId,
        address warehouseSigner,
        uint256 timestamp
    );
    event BinQuarantined(
        bytes32 indexed warehouseId,
        bytes32 indexed binId,
        address indexed rogueSeller,
        uint256 affectedUnitCount
    );
    event SellerSlashed(
        address indexed rogueSeller,
        bytes32 indexed unitId,
        bytes32 indexed binId,
        uint256 sellerSlashAmount,
        address victimBuyer,
        uint256 totalCompensation
    );
    event WarehouseSlashed(address indexed warehouse, bytes32 indexed binId, uint256 amount);
    event SellerReputationUpdated(
        address indexed seller,
        uint256 verifiedUnits,
        uint256 fraudIncidents,
        SellerTier tier
    );
    event SellerFreezeUpdated(address indexed seller, bool frozen);

    constructor(address admin, address usdcAddress) EIP712("ProofBinCustodyAttestor", "1") {
        if (admin == address(0) || usdcAddress == address(0)) revert ZeroAddress();
        usdc = IERC20(usdcAddress);
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Updates the number of fraud events in a bin that triggers warehouse bond slashing.
    function setWarehouseSlashThreshold(uint256 threshold) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (threshold == 0) revert InvalidThreshold();
        warehouseSlashThreshold = threshold;
    }

    /// @notice Updates the cumulative fraud incidents that automatically freeze a seller.
    function setSellerFreezeThreshold(uint256 threshold) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (threshold == 0) revert InvalidThreshold();
        sellerFreezeThreshold = threshold;
    }

    /// @notice Allows admin to explicitly freeze or unfreeze a seller account.
    function setSellerFrozen(address seller, bool frozen) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (seller == address(0)) revert ZeroAddress();
        sellerFrozen[seller] = frozen;
        emit SellerFreezeUpdated(seller, frozen);
    }

    /// @notice Deposits MockUSDC collateral bond for `msg.sender` as a seller.
    function depositSellerBond(uint256 amount) external nonReentrant whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        sellerBonds[msg.sender] += amount;
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        emit SellerBondDeposited(msg.sender, amount);
    }

    /// @notice Deposits MockUSDC collateral bond for `msg.sender` as a warehouse operator.
    function depositWarehouseBond(uint256 amount) external nonReentrant whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        warehouseBonds[msg.sender] += amount;
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        emit WarehouseBondDeposited(msg.sender, amount);
    }

    /// @notice Pull-withdrawal of unlocked seller collateral bond.
    function withdrawSellerBond(uint256 amount) external nonReentrant whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        uint256 available = unlockedSellerBond(msg.sender);
        if (amount > available) revert InsufficientUnlockedBond(amount, available);
        sellerBonds[msg.sender] -= amount;
        usdc.safeTransfer(msg.sender, amount);
        emit SellerBondWithdrawn(msg.sender, amount);
    }

    /// @notice Pull-withdrawal of unlocked warehouse collateral bond.
    function withdrawWarehouseBond(uint256 amount) external nonReentrant whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        uint256 available = unlockedWarehouseBond(msg.sender);
        if (amount > available) revert InsufficientUnlockedBond(amount, available);
        warehouseBonds[msg.sender] -= amount;
        usdc.safeTransfer(msg.sender, amount);
        emit WarehouseBondWithdrawn(msg.sender, amount);
    }

    /// @notice Pull-over-push withdrawal for slashed bond compensation owed to buyers.
    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        pendingWithdrawals[msg.sender] = 0;
        usdc.safeTransfer(msg.sender, amount);
        emit CompensationWithdrawn(msg.sender, amount);
    }

    /// @notice Records warehouse intake after verifying an EIP-712 signature from a `WAREHOUSE_ROLE` signer.
    /// @dev Reverts with `DuplicateUnitIdCollision` if `att.unitId` was already attested (anti-commingling).
    function recordIntake(
        IntakeAttestation calldata att,
        bytes calldata warehouseSig
    ) external whenNotPaused {
        if (
            att.unitId == bytes32(0) ||
            att.batchId == bytes32(0) ||
            att.seller == address(0) ||
            att.warehouseId == bytes32(0) ||
            att.binId == bytes32(0) ||
            att.timestamp == 0
        ) {
            revert InvalidAttestation();
        }
        if (unitCustody[att.unitId].status != UnitCustodyStatus.NONE) {
            revert DuplicateUnitIdCollision(att.unitId);
        }
        if (binStatus[att.binId] == BinStatus.QUARANTINED) {
            revert BinIsQuarantined(att.binId);
        }

        bytes32 digest = _hashTypedDataV4(
            keccak256(
                abi.encode(
                    INTAKE_TYPEHASH,
                    att.unitId,
                    att.batchId,
                    att.seller,
                    att.warehouseId,
                    att.binId,
                    att.timestamp
                )
            )
        );
        address signer = ECDSA.recover(digest, warehouseSig);
        if (!hasRole(WAREHOUSE_ROLE, signer)) {
            revert InvalidWarehouseSignature(signer);
        }

        unitCustody[att.unitId] = UnitCustody({
            batchId: att.batchId,
            seller: att.seller,
            warehouseId: att.warehouseId,
            binId: att.binId,
            warehouseSigner: signer,
            timestamp: att.timestamp,
            status: UnitCustodyStatus.IN_BIN
        });

        _binUnits[att.binId].push(att.unitId);
        if (binWarehouseId[att.binId] == bytes32(0)) {
            binWarehouseId[att.binId] = att.warehouseId;
            binWarehouseSigner[att.binId] = signer;
        }

        emit IntakeRecorded(
            att.unitId,
            att.batchId,
            att.seller,
            att.warehouseId,
            att.binId,
            signer,
            att.timestamp
        );
    }

    /// @notice Locks required seller bond for an escrow order according to the seller's dynamic reputation tier.
    function lockBondForOrder(
        address seller,
        uint256 orderAmount
    ) external onlyRole(VAULT_ROLE) whenNotPaused returns (uint256 requiredBond) {
        if (sellerFrozen[seller] || fraudIncidents[seller] >= sellerFreezeThreshold) {
            revert SellerIsFrozen(seller);
        }
        uint256 bondBps = getSellerBondBps(seller);
        requiredBond = (orderAmount * bondBps) / BPS_DENOMINATOR;
        uint256 available = unlockedSellerBond(seller);
        if (available < requiredBond) {
            revert InsufficientSellerBond(seller, requiredBond, available);
        }
        sellerLockedBonds[seller] += requiredBond;
    }

    /// @notice Releases locked seller bond after a clean order completion or seller-favored dispute.
    function unlockBond(address seller, uint256 lockedAmount) external onlyRole(VAULT_ROLE) {
        uint256 currentLocked = sellerLockedBonds[seller];
        sellerLockedBonds[seller] = lockedAmount >= currentLocked ? 0 : currentLocked - lockedAmount;
    }

    /// @notice Records a genuine verified unit for reputation upgrades (STANDARD -> TRUSTED at 3 verified, 0 fraud).
    function recordVerifiedUnit(address seller, bytes32 unitId) external onlyRole(VAULT_ROLE) {
        verifiedUnits[seller] += 1;
        if (unitCustody[unitId].status == UnitCustodyStatus.IN_BIN) {
            unitCustody[unitId].status = UnitCustodyStatus.SETTLED;
        }
        emit SellerReputationUpdated(seller, verifiedUnits[seller], fraudIncidents[seller], getSellerTier(seller));
    }

    /// @notice Slashes seller bond (without bin quarantine) when a buyer wins a physical damage dispute.
    function slashSellerBondForDispute(
        address seller,
        uint256 slashAmount,
        address victimBuyer
    ) external nonReentrant onlyRole(VAULT_ROLE) {
        uint256 currentLocked = sellerLockedBonds[seller];
        sellerLockedBonds[seller] = slashAmount >= currentLocked ? 0 : currentLocked - slashAmount;

        uint256 sellerSlash = slashAmount > sellerBonds[seller] ? sellerBonds[seller] : slashAmount;
        sellerBonds[seller] -= sellerSlash;
        if (sellerLockedBonds[seller] > sellerBonds[seller]) {
            sellerLockedBonds[seller] = sellerBonds[seller];
        }

        if (sellerSlash > 0 && victimBuyer != address(0)) {
            pendingWithdrawals[victimBuyer] += sellerSlash;
        }
        emit SellerSlashed(seller, bytes32(0), bytes32(0), sellerSlash, victimBuyer, sellerSlash);
    }

    /// @notice Executes blast-radius bin quarantine and slashes rogue seller (and warehouse if threshold reached).
    /// @dev Flags only `rogueSeller`'s active units in `binId`, leaving genuine sellers' units unharmed.
    function freezeBinAndSlash(
        bytes32 binId,
        bytes32 unitId,
        address rogueSeller,
        uint256 slashAmount,
        address victimBuyer
    ) external nonReentrant onlyRole(VAULT_ROLE) {
        fraudIncidents[rogueSeller] += 1;
        if (fraudIncidents[rogueSeller] >= sellerFreezeThreshold) {
            sellerFrozen[rogueSeller] = true;
            emit SellerFreezeUpdated(rogueSeller, true);
        }
        emit SellerReputationUpdated(
            rogueSeller,
            verifiedUnits[rogueSeller],
            fraudIncidents[rogueSeller],
            getSellerTier(rogueSeller)
        );

        uint256 affectedUnitCount = 0;
        if (binId != bytes32(0)) {
            binStatus[binId] = BinStatus.QUARANTINED;
            binFraudCount[binId] += 1;

            bytes32[] storage units = _binUnits[binId];
            uint256 len = units.length;
            for (uint256 i = 0; i < len; ++i) {
                bytes32 candidateId = units[i];
                UnitCustody storage custody = unitCustody[candidateId];
                if (custody.seller == rogueSeller && custody.status == UnitCustodyStatus.IN_BIN) {
                    custody.status = UnitCustodyStatus.QUARANTINED;
                    affectedUnitCount += 1;
                }
            }

            emit BinQuarantined(binWarehouseId[binId], binId, rogueSeller, affectedUnitCount);
        }

        uint256 sellerSlash = slashAmount > sellerBonds[rogueSeller] ? sellerBonds[rogueSeller] : slashAmount;
        sellerBonds[rogueSeller] -= sellerSlash;
        if (sellerLockedBonds[rogueSeller] > sellerBonds[rogueSeller]) {
            sellerLockedBonds[rogueSeller] = sellerBonds[rogueSeller];
        }

        uint256 whSlash = 0;
        if (binId != bytes32(0) && binFraudCount[binId] >= warehouseSlashThreshold) {
            address wh = binWarehouseSigner[binId];
            uint256 whAvailable = warehouseBonds[wh];
            if (wh != address(0) && whAvailable > 0) {
                uint256 shortfall = slashAmount > sellerSlash ? slashAmount - sellerSlash : 0;
                uint256 targetWhSlash = shortfall > 0 ? shortfall : slashAmount / 4;
                whSlash = targetWhSlash > whAvailable ? whAvailable : targetWhSlash;
                if (whSlash > 0) {
                    warehouseBonds[wh] -= whSlash;
                    if (warehouseLockedBonds[wh] > warehouseBonds[wh]) {
                        warehouseLockedBonds[wh] = warehouseBonds[wh];
                    }
                    emit WarehouseSlashed(wh, binId, whSlash);
                }
            }
        }

        uint256 totalCompensation = sellerSlash + whSlash;
        if (totalCompensation > 0 && victimBuyer != address(0)) {
            pendingWithdrawals[victimBuyer] += totalCompensation;
        }

        emit SellerSlashed(rogueSeller, unitId, binId, sellerSlash, victimBuyer, totalCompensation);
    }

    /// @notice Returns the current dynamic reputation tier for `seller`.
    function getSellerTier(address seller) public view returns (SellerTier) {
        if (fraudIncidents[seller] >= 1) {
            return SellerTier.FLAGGED;
        }
        if (verifiedUnits[seller] >= TRUSTED_THRESHOLD) {
            return SellerTier.TRUSTED;
        }
        return SellerTier.STANDARD;
    }

    /// @notice Returns the collateral bond percentage (in bps) required for `seller`.
    function getSellerBondBps(address seller) public view returns (uint256) {
        SellerTier tier = getSellerTier(seller);
        if (tier == SellerTier.TRUSTED) return TRUSTED_BOND_BPS;
        if (tier == SellerTier.FLAGGED) return FLAGGED_BOND_BPS;
        return STANDARD_BOND_BPS;
    }

    /// @notice Returns the instant payout percentage (in bps) for `seller` upon delivery scan.
    function getSellerInstantSplitBps(address seller) public view returns (uint256) {
        SellerTier tier = getSellerTier(seller);
        if (tier == SellerTier.TRUSTED) return TRUSTED_INSTANT_BPS;
        if (tier == SellerTier.FLAGGED) return FLAGGED_INSTANT_BPS;
        return STANDARD_INSTANT_BPS;
    }

    function unlockedSellerBond(address seller) public view returns (uint256) {
        uint256 total = sellerBonds[seller];
        uint256 locked = sellerLockedBonds[seller];
        return total > locked ? total - locked : 0;
    }

    function unlockedWarehouseBond(address warehouse) public view returns (uint256) {
        uint256 total = warehouseBonds[warehouse];
        uint256 locked = warehouseLockedBonds[warehouse];
        return total > locked ? total - locked : 0;
    }

    function getUnitBin(bytes32 unitId) external view returns (bytes32) {
        return unitCustody[unitId].binId;
    }

    function isUnitAvailableForSeller(bytes32 unitId, address seller) external view returns (bool) {
        UnitCustody storage custody = unitCustody[unitId];
        return custody.status == UnitCustodyStatus.IN_BIN && custody.seller == seller;
    }

    function binUnits(bytes32 binId) external view returns (bytes32[] memory) {
        return _binUnits[binId];
    }

    function getUnitCustody(bytes32 unitId) external view returns (UnitCustody memory) {
        return unitCustody[unitId];
    }
}
