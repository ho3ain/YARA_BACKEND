/**
 * Lifecycle of a read-only "view online" share code.
 *
 *   ACTIVE → CONSUMED (single-use, redeemed by a different account)
 *          → REVOKED  (owner cancelled it)
 *          → EXPIRED  (TTL passed; set lazily by the sweep or on read)
 */
export enum ProgressShareCodeStatus {
  ACTIVE = 'active',
  CONSUMED = 'consumed',
  REVOKED = 'revoked',
  EXPIRED = 'expired',
}
