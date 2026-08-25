"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConnectionRequestStatus = void 0;
/**
 * ConnectionRequest Status Enum.
 *
 * PENDING — created, not yet accepted/rejected/expired/revoked.
 * ACCEPTED — accept endpoint called; Connection created.
 * REJECTED — reject endpoint called.
 * EXPIRED — TTL passed without accept.
 * REVOKED — requester cancelled the request.
 * CONSUMED — alias for ACCEPTED (single-use: once accepted, the request is
 *   "consumed" and cannot be re-accepted; we use ACCEPTED as the primary
 *   terminal state for accepted requests).
 */
var ConnectionRequestStatus;
(function (ConnectionRequestStatus) {
    ConnectionRequestStatus["PENDING"] = "pending";
    ConnectionRequestStatus["ACCEPTED"] = "accepted";
    ConnectionRequestStatus["REJECTED"] = "rejected";
    ConnectionRequestStatus["EXPIRED"] = "expired";
    ConnectionRequestStatus["REVOKED"] = "revoked";
})(ConnectionRequestStatus || (exports.ConnectionRequestStatus = ConnectionRequestStatus = {}));
