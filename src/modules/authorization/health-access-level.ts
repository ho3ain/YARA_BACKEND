/**
 * The health-data sensitivity tiers (spec §15, locked in Phase 0.5).
 *
 * The policy service records the level with every decision and enforces the
 * locked floor: L2 and above are SENSITIVE reads — they require an explicit
 * `access_reason` and are always view-audited. L0/L1 (metadata, aggregates)
 * still require a relationship but not a reason.
 */
export enum HealthAccessLevel {
  L0 = 0,
  L1 = 1,
  L2 = 2,
  L3 = 3,
  L4 = 4,
}

/** L2 and above: reason mandatory, view-audit mandatory. */
export const SENSITIVE_LEVEL_FLOOR: HealthAccessLevel = HealthAccessLevel.L2;
