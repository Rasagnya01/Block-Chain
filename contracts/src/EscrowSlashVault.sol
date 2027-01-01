// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {BatchRegistry} from "./BatchRegistry.sol";
import {CustodyAttestor} from "./CustodyAttestor.sol";

/// @title EscrowSlashVault
/// @notice 80/20 (or 90/10 for TRUSTED sellers) return-window escrow vault with gasless relayer claims,
///         automated anti-commingling slash triggers, 2-of-3 arbiter damage disputes, and pull-over-push payouts.
contract EscrowSlashVault is AccessControl, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");
    bytes32 public constant ARBITER_ROLE = keccak256("ARBITER_ROLE");

    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant DISPUTE_BOND_BPS = 500; // 5% anti-griefing bond
    uint8 public constant QUORUM_VOTES = 2;

    enum OrderStatus {
        NONE,
        LOCKED,
        VERIFIED_IN_WINDOW,
        COMPLETED,
        REFUNDED_SLASHED,
        DISPUTED,
        RESOLVED
    }

    struct Order {
        bytes32 unitId;
        address buyer;
        address seller;
        uint256 amount;
        uint256 instantPaid;
        uint256 reserveAmount;
        uint256 lockedBond;
        uint256 createdAt;
        uint256 returnDeadline;
        OrderStatus status;
    }

    struct Dispute {
        string ipfsEvidenceCid;
        uint256 antiGriefingBond;
        uint8 votesForBuyer;
        uint8 votesForSeller;
        bool resolved;
        bool favorBuyer;
    }

    IERC20 public immutable usdc;
    BatchRegistry public immutable batchRegistry;
    CustodyAttestor public immutable custodyAttestor;

    uint256 public returnWindow = 60;

    mapping(bytes32 => Order) public orders;
    mapping(bytes32 => bool) public unitOrdered;
    mapping(bytes32 => Dispute) public disputes;
    mapping(bytes32 => mapping(address => bool)) public hasVoted;
    mapping(address => uint256) public pendingWithdrawals;

    error ZeroAddress();
    error InvalidOrderParams();
    error OrderAlreadyExists(bytes32 orderId);
    error UnitAlreadyOrdered(bytes32 unitId);
    error InvalidOrderStatus(OrderStatus expected, OrderStatus actual);
    error UnitNotAttestedForSeller(bytes32 unitId, address seller);
    error UnauthorizedCaller();
    error ReturnWindowNotElapsed(uint256 current, uint256 deadline);
    error ReturnWindowExpired(uint256 current, uint256 deadline);
    error EmptyEvidenceCid();
    error AlreadyVoted(bytes32 orderId, address arbiter);
    error NothingToWithdraw();

    event ReturnWindowUpdated(uint256 newReturnWindow);
    event OrderCreated(
        bytes32 indexed orderId,
        bytes32 indexed unitId,
        address indexed buyer,
        address seller,
        uint256 amount,
        uint256 lockedBond
    );
    event DeliveryVerified(
        bytes32 indexed orderId,
        bytes32 indexed unitId,
        address indexed buyer,
        address seller,
        uint256 instantAmount,
        uint256 reserveAmount,
        uint256 returnDeadline
    );
    event FraudSlashTriggered(
        bytes32 indexed orderId,
        bytes32 indexed unitId,
        address indexed buyer,
        address seller,
        BatchRegistry.ClaimStatus reason,
        uint256 refundAmount
    );
    event ReserveReleased(bytes32 indexed orderId, address indexed seller, uint256 amount);
    event DisputeOpened(
        bytes32 indexed orderId,
        address indexed buyer,
        string ipfsEvidenceCid,
        uint256 antiGriefingBond
    );
    event DisputeVoted(
        bytes32 indexed orderId,
        address indexed arbiter,
        bool favorBuyer,
        uint8 votesForBuyer,
        uint8 votesForSeller
    );
    event DisputeResolved(bytes32 indexed orderId, bool favorBuyer);
    event Withdrawn(address indexed account, uint256 amount);

    constructor(
        address admin,
        address usdcAddress,
        address batchRegistryAddress,
        address custodyAttestorAddress
    ) {
        if (
            admin == address(0) ||
            usdcAddress == address(0) ||
            batchRegistryAddress == address(0) ||
            custodyAttestorAddress == address(0)
        ) {
            revert ZeroAddress();
        }
        usdc = IERC20(usdcAddress);
        batchRegistry = BatchRegistry(batchRegistryAddress);
        custodyAttestor = CustodyAttestor(custodyAttestorAddress);
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    /// @notice Configures the return-window duration in seconds (default 60s for testnet demo).
    function setReturnWindow(uint256 newReturnWindow) external onlyRole(DEFAULT_ADMIN_ROLE) {
        returnWindow = newReturnWindow;
        emit ReturnWindowUpdated(newReturnWindow);
    }

    /// @notice Locks buyer MockUSDC and seller collateral bond for a specific attested unit.
    function createOrder(
        bytes32 orderId,
        bytes32 unitId,
        address seller,
        uint256 amount
    ) external nonReentrant whenNotPaused {
        if (
            orderId == bytes32(0) ||
            unitId == bytes32(0) ||
            seller == address(0) ||
            seller == msg.sender ||
            amount == 0
        ) {
            revert InvalidOrderParams();
        }
        if (orders[orderId].status != OrderStatus.NONE) {
            revert OrderAlreadyExists(orderId);
        }
        if (unitOrdered[unitId]) {
            revert UnitAlreadyOrdered(unitId);
        }
        if (!custodyAttestor.isUnitAvailableForSeller(unitId, seller)) {
            revert UnitNotAttestedForSeller(unitId, seller);
        }

        unitOrdered[unitId] = true;
        orders[orderId] = Order({
            unitId: unitId,
            buyer: msg.sender,
            seller: seller,
            amount: amount,
            instantPaid: 0,
            reserveAmount: 0,
            lockedBond: 0,
            createdAt: block.timestamp,
            returnDeadline: 0,
            status: OrderStatus.LOCKED
        });

        // Safe under `nonReentrant`; `orders[orderId]` is already marked `LOCKED`.
        // forge-lint: disable-next-line(reentrancy-no-eth)
        uint256 lockedBond = custodyAttestor.lockBondForOrder(seller, amount);
        orders[orderId].lockedBond = lockedBond;

        // Safe under `nonReentrant` and strict CEI state updates above.
        // forge-lint: disable-next-line(reentrancy-events)
        emit OrderCreated(orderId, unitId, msg.sender, seller, amount, lockedBond);

        usdc.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @notice Verifies split-secret delivery scan (by buyer or gasless `RELAYER_ROLE`).
    /// @dev Credits instant split on `VERIFIED_GENUINE` or triggers 100% refund + bin quarantine/slash on fraud.
    function confirmDeliveryWithScan(
        bytes32 orderId,
        bytes32 batchId,
        bytes32 secretHash,
        bytes32[] calldata proof
    ) external nonReentrant whenNotPaused {
        Order storage order = orders[orderId];
        if (order.status != OrderStatus.LOCKED) {
            revert InvalidOrderStatus(OrderStatus.LOCKED, order.status);
        }
        if (msg.sender != order.buyer && !hasRole(RELAYER_ROLE, msg.sender)) {
            revert UnauthorizedCaller();
        }

        BatchRegistry.ClaimStatus claimStatus = batchRegistry.verifyAndClaim(
            batchId,
            order.unitId,
            secretHash,
            proof
        );

        if (claimStatus == BatchRegistry.ClaimStatus.VERIFIED_GENUINE) {
            uint256 splitBps = custodyAttestor.getSellerInstantSplitBps(order.seller);
            uint256 instantAmount = (order.amount * splitBps) / BPS_DENOMINATOR;
            uint256 reserveAmount = order.amount - instantAmount;
            uint256 deadline = block.timestamp + returnWindow;

            order.instantPaid = instantAmount;
            order.reserveAmount = reserveAmount;
            order.returnDeadline = deadline;
            order.status = OrderStatus.VERIFIED_IN_WINDOW;

            pendingWithdrawals[order.seller] += instantAmount;

            // Safe under `nonReentrant`; `verifyAndClaim` only calls trusted `BatchRegistry`.
            // forge-lint: disable-next-line(reentrancy-events)
            emit DeliveryVerified(orderId, order.unitId, order.buyer, order.seller, instantAmount, reserveAmount, deadline);

            custodyAttestor.recordVerifiedUnit(order.seller, order.unitId);
        } else {
            uint256 slashAmount = order.lockedBond;
            order.lockedBond = 0;
            order.status = OrderStatus.REFUNDED_SLASHED;
            pendingWithdrawals[order.buyer] += order.amount;

            // Safe under `nonReentrant`; `verifyAndClaim` only calls trusted `BatchRegistry`.
            // forge-lint: disable-next-line(reentrancy-events)
            emit FraudSlashTriggered(orderId, order.unitId, order.buyer, order.seller, claimStatus, order.amount);

            bytes32 binId = custodyAttestor.getUnitBin(order.unitId);
            custodyAttestor.freezeBinAndSlash(
                binId,
                order.unitId,
                order.seller,
                slashAmount,
                order.buyer
            );
        }
    }

    /// @notice Releases the return-window reserve to the seller once `returnWindow` expires without dispute.
    function releaseReturnReserve(bytes32 orderId) external nonReentrant whenNotPaused {
        Order storage order = orders[orderId];
        if (order.status != OrderStatus.VERIFIED_IN_WINDOW) {
            revert InvalidOrderStatus(OrderStatus.VERIFIED_IN_WINDOW, order.status);
        }
        // Return window checks rely on coarse seconds-scale block timestamps.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < order.returnDeadline) {
            revert ReturnWindowNotElapsed(block.timestamp, order.returnDeadline);
        }

        uint256 reserve = order.reserveAmount;
        uint256 lockedBond = order.lockedBond;
        order.reserveAmount = 0;
        order.lockedBond = 0;
        order.status = OrderStatus.COMPLETED;

        pendingWithdrawals[order.seller] += reserve;
        emit ReserveReleased(orderId, order.seller, reserve);
        custodyAttestor.unlockBond(order.seller, lockedBond);
    }

    /// @notice Opens a physical damage dispute before `returnWindow` expires, locking a 5% anti-griefing bond.
    function openDamageDispute(
        bytes32 orderId,
        string calldata ipfsEvidenceCid
    ) external nonReentrant whenNotPaused {
        Order storage order = orders[orderId];
        if (msg.sender != order.buyer) revert UnauthorizedCaller();
        if (order.status != OrderStatus.VERIFIED_IN_WINDOW) {
            revert InvalidOrderStatus(OrderStatus.VERIFIED_IN_WINDOW, order.status);
        }
        // Return window checks rely on coarse seconds-scale block timestamps.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= order.returnDeadline) {
            revert ReturnWindowExpired(block.timestamp, order.returnDeadline);
        }
        if (bytes(ipfsEvidenceCid).length == 0) revert EmptyEvidenceCid();

        uint256 antiGriefBond = (order.amount * DISPUTE_BOND_BPS) / BPS_DENOMINATOR;
        order.status = OrderStatus.DISPUTED;

        disputes[orderId] = Dispute({
            ipfsEvidenceCid: ipfsEvidenceCid,
            antiGriefingBond: antiGriefBond,
            votesForBuyer: 0,
            votesForSeller: 0,
            resolved: false,
            favorBuyer: false
        });

        if (antiGriefBond > 0) {
            usdc.safeTransferFrom(msg.sender, address(this), antiGriefBond);
        }
        emit DisputeOpened(orderId, msg.sender, ipfsEvidenceCid, antiGriefBond);
    }

    /// @notice Casts an arbiter vote on an active dispute; resolves automatically once 2 votes agree.
    function voteOnDispute(
        bytes32 orderId,
        bool favorBuyer
    ) external nonReentrant onlyRole(ARBITER_ROLE) whenNotPaused {
        Order storage order = orders[orderId];
        if (order.status != OrderStatus.DISPUTED) {
            revert InvalidOrderStatus(OrderStatus.DISPUTED, order.status);
        }
        Dispute storage dispute = disputes[orderId];
        if (hasVoted[orderId][msg.sender]) {
            revert AlreadyVoted(orderId, msg.sender);
        }

        hasVoted[orderId][msg.sender] = true;
        if (favorBuyer) {
            dispute.votesForBuyer += 1;
        } else {
            dispute.votesForSeller += 1;
        }

        emit DisputeVoted(
            orderId,
            msg.sender,
            favorBuyer,
            dispute.votesForBuyer,
            dispute.votesForSeller
        );

        if (dispute.votesForBuyer >= QUORUM_VOTES || dispute.votesForSeller >= QUORUM_VOTES) {
            bool buyerWon = dispute.votesForBuyer >= QUORUM_VOTES;
            dispute.resolved = true;
            dispute.favorBuyer = buyerWon;
            order.status = OrderStatus.RESOLVED;

            uint256 reserve = order.reserveAmount;
            uint256 bond = dispute.antiGriefingBond;
            uint256 lockedSellerBond = order.lockedBond;

            order.reserveAmount = 0;
            order.lockedBond = 0;
            dispute.antiGriefingBond = 0;

            emit DisputeResolved(orderId, buyerWon);

            if (buyerWon) {
                pendingWithdrawals[order.buyer] += reserve + bond;
                if (lockedSellerBond > 0) {
                    custodyAttestor.slashSellerBondForDispute(
                        order.seller,
                        lockedSellerBond,
                        order.buyer
                    );
                }
            } else {
                pendingWithdrawals[order.seller] += reserve + bond;
                if (lockedSellerBond > 0) {
                    custodyAttestor.unlockBond(order.seller, lockedSellerBond);
                }
            }
        }
    }

    /// @notice Pull-over-push withdrawal for all owed payouts, refunds, and dispute settlements.
    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        pendingWithdrawals[msg.sender] = 0;
        usdc.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    function getOrder(bytes32 orderId) external view returns (Order memory) {
        return orders[orderId];
    }

    function getDispute(bytes32 orderId) external view returns (Dispute memory) {
        return disputes[orderId];
    }
}
