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
export enum ConnectionRequestStatus {
  PENDING = 'pending',
  ACCEPTED = 'accepted',
  REJECTED = 'rejected',
  EXPIRED = 'expired',
  REVOKED = 'revoked',
}
