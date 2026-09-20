/**
 * PHR Phase-3 — shared Postgres/DB error classification.
 *
 * Unique violations must surface as honest 409s (never 500s) on every write
 * path that races a DB UNIQUE constraint: pharmacy license_number,
 * pharmacist license_number, and the partial unique index that keeps staff
 * invites single-pending per (organization, email).
 */
export function isUniqueViolation(error: unknown): boolean {
  const candidate = error as {
    code?: string;
    driverError?: { code?: string };
    errno?: number;
  };
  return (
    candidate?.code === '23505' ||
    candidate?.driverError?.code === '23505' ||
    candidate?.errno === 1062
  );
}
