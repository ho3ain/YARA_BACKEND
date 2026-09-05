/**
 * Export policy, read from env so ops can change it without a client release.
 *
 * The limit lives here and nowhere else: the client is never told "you have N
 * left" from a value it holds, and the number of used exports is COUNTed from
 * `auth.data_export_jobs`, so re-installing the app, clearing a cache or a
 * hand-edited local counter cannot buy a fourth export.
 *
 * `EXPORT_GUEST_LIMIT` (default 3) applies to an unregistered installation
 * identified by its device principal. A reinstall therefore does get a fresh
 * principal — the mitigation is not to pretend otherwise but to (a) throttle by
 * IP and (b) send the exhausted guest to registration, where the allowance
 * follows the account instead of the device. See the principal's header comment.
 */
export const EXPORT_DEFAULTS = {
  guestLimit: 3,
  accountLimit: 30,
  /** Requests per IP within `ipWindowSec`, counted in the job table itself. */
  ipWindowSec: 3600,
  ipLimitPerWindow: 6,
  /** Minimum seconds between two exports by the same caller. */
  cooldownSec: 60,
} as const;

export function readExportPolicy(
  env: NodeJS.ProcessEnv = process.env,
): {
  guestLimit: number;
  accountLimit: number;
  ipWindowSec: number;
  ipLimitPerWindow: number;
  cooldownSec: number;
} {
  const num = (raw: string | undefined, fallback: number): number => {
    const parsed = Number.parseInt(raw ?? '', 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };

  return {
    guestLimit: num(env.EXPORT_GUEST_LIMIT, EXPORT_DEFAULTS.guestLimit),
    accountLimit: num(env.EXPORT_ACCOUNT_LIMIT, EXPORT_DEFAULTS.accountLimit),
    ipWindowSec: num(env.EXPORT_IP_WINDOW_SEC, EXPORT_DEFAULTS.ipWindowSec),
    ipLimitPerWindow: num(
      env.EXPORT_IP_LIMIT,
      EXPORT_DEFAULTS.ipLimitPerWindow,
    ),
    cooldownSec: num(env.EXPORT_COOLDOWN_SEC, EXPORT_DEFAULTS.cooldownSec),
  };
}
