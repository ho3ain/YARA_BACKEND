import { Logger } from '@nestjs/common';

/**
 * CORSCFG-001 (RV-B017, P2) — fail-closed resolution of the CORS origin allowlist.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * `src/main.ts` documented the intended rule explicitly:
 *
 *     // The default list is empty (no origins) so a
 *     // misconfigured production deploy will refuse all browser
 *     // requests — fail-closed, not fail-open.
 *
 * and its startup banner printed `CORS_ORIGINS=(empty - reject all)` when the
 * variable was absent. But the origin callback that was actually installed read:
 *
 *     if (allowedOrigins.length === 0 || allowedOrigins.includes('*')) {
 *       // Empty allowlist or explicit * (dev only): allow all
 *       callback(null, true);
 *       return;
 *     }
 *
 * An EMPTY allowlist therefore took the same branch as an explicit wildcard and
 * ALLOWED EVERY ORIGIN. Combined with `credentials: true`, a deployment that
 * simply lacked `CORS_ORIGINS` — a forgotten variable, a trimmed secret, a
 * container started from an incomplete `.env.example` — served credentialed
 * cross-origin responses to any website on the internet, while the boot log
 * claimed it was rejecting all of them. That is fail-OPEN in the exact scenario
 * the comment said was fail-closed, and the log line made it undetectable.
 *
 * This is the same class of defect as DBCFG-002 (`db-synchronize.policy.ts`):
 * the in-code comment stated the intended rule, nothing enforced it. This module
 * turns the comment into the actual behaviour and makes it unit-testable.
 *
 * THE RULE
 * --------
 * 1. An empty/unset allowlist DENIES every browser request (fail-closed). Only
 *    requests without an `Origin` header (curl, server-to-server, health checks,
 *    mobile clients) continue to be allowed — they are not subject to CORS.
 * 2. `*` is an explicit opt-in that is honoured ONLY outside production. In a
 *    production environment it is refused at boot, exactly as before.
 * 3. Otherwise the match is exact: no regex, no prefix match, no subdomain
 *    wildcarding. `http://localhost:3001` does not allow
 *    `http://localhost:3001.evil.example`.
 * 4. Environment names are resolved with the same convention as the sibling
 *    policy: only `development`/`dev`/`test` are non-production, so an unknown
 *    or empty environment is treated as production (the fail-closed direction).
 */

/**
 * Same convention as `db-synchronize.policy.ts`: only these environments are
 * treated as non-production. An unknown or empty `NODE_ENV` therefore resolves
 * to production — the fail-closed direction — so a stray `staging`/`qa` box
 * cannot silently inherit the development wildcard.
 */
const DEVELOPMENT_ENVS = new Set(['development', 'dev', 'test']);

export interface CorsOriginInput {
  /** Raw `NODE_ENV`. May be undefined, empty or arbitrarily cased. */
  nodeEnv?: string;
  /** Raw `CORS_ORIGINS`: comma-separated list, `*`, empty or undefined. */
  corsOrigins?: string;
}

export interface CorsOriginDecision {
  /** Parsed, trimmed, de-duplicated allowlist (empty when unset). */
  allowedOrigins: string[];
  /** True when the environment resolves to production (including unknown). */
  isProduction: boolean;
  /** True when `*` appeared in the raw value. */
  wildcardRequested: boolean;
  /** True when the wildcard is honoured (requested outside production). */
  wildcardAllowed: boolean;
  /** True when `*` was requested in production — boot must refuse. */
  refusedInProduction: boolean;
  /** True when no usable origin is configured — deny all browser origins. */
  failClosedEmpty: boolean;
}

/**
 * Resolve `CORS_ORIGINS` + `NODE_ENV` into an explicit decision. Pure function:
 * no logging, no throwing — callers decide how to react.
 */
export function resolveCorsOrigins(input: CorsOriginInput): CorsOriginDecision {
  const nodeEnv = (input.nodeEnv ?? '').trim().toLowerCase();
  // Anything not explicitly a development environment is production.
  const isProduction = !DEVELOPMENT_ENVS.has(nodeEnv);

  const parsed = (input.corsOrigins ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const allowedOrigins = Array.from(new Set(parsed));
  const wildcardRequested = allowedOrigins.includes('*');

  // `*` is a development convenience only. In production it is refused at boot
  // (preserving the pre-existing guard) rather than silently honoured.
  const wildcardAllowed = wildcardRequested && !isProduction;

  // Everything that is not an honoured wildcard is an exact-match allowlist.
  // When that list is empty (or contained only the refused `*`) there is
  // nothing to match, so browser origins are denied — fail-closed.
  const effective = wildcardAllowed
    ? []
    : allowedOrigins.filter((origin) => origin !== '*');

  return {
    allowedOrigins: effective,
    isProduction,
    wildcardRequested,
    wildcardAllowed,
    refusedInProduction: wildcardRequested && isProduction,
    failClosedEmpty: !wildcardAllowed && effective.length === 0,
  };
}

/**
 * Boot-time guard: refuse to start a production process that asked for `*`.
 * Mirrors the error `main.ts` used to throw inline, so operators see the same
 * message they already know.
 */
export function assertCorsOriginsAllowed(decision: CorsOriginDecision): void {
  if (decision.refusedInProduction) {
    throw new Error(
      'CORS_ORIGINS=* is not allowed in production. Set an explicit allowlist.',
    );
  }
}

/** Express/CORS origin callback signature used by `app.enableCors({ origin })`. */
export type CorsOriginCallback = (
  error: Error | null,
  allow?: boolean,
) => void;

export type CorsOriginResolver = (
  origin: string | undefined,
  callback: CorsOriginCallback,
) => void;

/**
 * Build the `origin` callback for `app.enableCors()`.
 *
 * Denials are reported through the callback's error argument, matching the
 * pre-existing behaviour for a non-matching origin, so the failure surfaces as
 * a request error instead of a silently permissive response.
 */
export function createCorsOriginCallback(
  decision: CorsOriginDecision,
): CorsOriginResolver {
  return (origin, callback) => {
    // Non-browser callers (curl, server-to-server, mobile clients) send no
    // Origin header and are not subject to CORS at all.
    if (!origin) {
      callback(null, true);
      return;
    }

    // Explicit development opt-in.
    if (decision.wildcardAllowed) {
      callback(null, true);
      return;
    }

    // FIX (CORSCFG-001): an unconfigured allowlist used to fall through to
    // "allow all". It must deny — this is the fail-closed default the bootstrap
    // comment and the startup banner always claimed.
    if (decision.failClosedEmpty) {
      callback(
        new Error(
          'CORS_ORIGINS is not configured; browser origins are rejected (fail-closed).',
        ),
      );
      return;
    }

    // Exact match only — no regex, no prefix match.
    if (decision.allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }

    callback(new Error(`Origin ${origin} not allowed by CORS policy`));
  };
}

/**
 * Truthful one-line description for the startup banner. The previous banner
 * printed `(empty - reject all)` while the installed callback allowed all; this
 * reports what the policy will actually do.
 */
export function describeCorsDecision(decision: CorsOriginDecision): string {
  if (decision.wildcardAllowed) {
    return '* (allow ALL origins — development only)';
  }
  if (decision.failClosedEmpty) {
    return '(empty - reject all browser origins)';
  }
  return decision.allowedOrigins.join(',');
}

/** Resolve + log, for use in `bootstrap()`. */
export function resolveCorsOriginsWithLogging(
  input: CorsOriginInput,
  logger: Logger = new Logger('Bootstrap'),
): CorsOriginDecision {
  const decision = resolveCorsOrigins(input);
  assertCorsOriginsAllowed(decision);

  if (decision.wildcardAllowed) {
    logger.warn(
      'CORS_ORIGINS=* allows EVERY origin with credentials. Development only — ' +
        'refused at boot in production.',
    );
  } else if (decision.failClosedEmpty) {
    logger.warn(
      'CORS_ORIGINS is not set: every browser origin will be REJECTED ' +
        '(fail-closed). Set an explicit allowlist for browser clients.',
    );
  }

  return decision;
}
