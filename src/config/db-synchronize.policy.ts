import { Logger } from '@nestjs/common';

/**
 * DBCFG-002 (RV-B016, P1) — fail-closed resolution of TypeORM `synchronize`.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * `app.module.ts` used to resolve the flag as:
 *
 *     synchronize: (config.get('DB_SYNCHRONIZE') ?? 'true') === 'true'
 *
 * That default is fail-OPEN. If `DB_SYNCHRONIZE` is absent — a forgotten
 * variable, a trimmed secret, a container started with an incomplete
 * environment, a staging box copied from a partial `.env.example` — the
 * application boots with `synchronize: true`. In production that lets TypeORM
 * diff the entity model against the live schema at every boot and ALTER it
 * automatically: dropping columns, constraints and indexes it considers
 * surplus. That is silent, unrecoverable data loss, and it happens on the
 * ordinary path of "the environment was slightly wrong".
 *
 * The in-code comment already stated the intended rule ("Staging/Production
 * MUST set DB_SYNCHRONIZE=false"), but nothing enforced it. This module turns
 * that comment into the actual behaviour.
 *
 * THE RULE
 * --------
 * 1. A production environment NEVER synchronizes. `DB_SYNCHRONIZE=true` is
 *    ignored there and reported loudly as a misconfiguration, because schema
 *    changes in production must go through reviewed migrations.
 * 2. Outside production, synchronization is opt-IN. It is enabled only when
 *    `NODE_ENV` is explicitly `development` or `test` AND `DB_SYNCHRONIZE` is
 *    not explicitly `false`. An unknown/empty environment therefore behaves
 *    like production (fail-closed) rather than like development.
 * 3. `DB_SYNCHRONIZE=false` always wins, in every environment.
 *
 * Only the literal string `true` (case-insensitive, trimmed) enables the flag;
 * anything else — including typos such as `1`, `yes`, `TRUE ` handled here but
 * `ture` not — resolves to false.
 */

const PRODUCTION_ENVS = new Set(['production', 'prod']);
const DEVELOPMENT_ENVS = new Set(['development', 'dev', 'test']);

export interface DbSynchronizeInput {
  /** Raw `NODE_ENV`. May be undefined, empty or arbitrarily cased. */
  nodeEnv?: string | null;
  /** Raw `DB_SYNCHRONIZE`. May be undefined, empty or arbitrarily cased. */
  dbSynchronize?: string | null;
}

export interface DbSynchronizeDecision {
  /** The value to hand to TypeORM. */
  synchronize: boolean;
  /** Normalized environment name used for the decision. */
  environment: string;
  /** True when the environment is production-like. */
  isProduction: boolean;
  /**
   * True when the caller asked for `synchronize: true` in production and was
   * refused. Surfaced so the boot log can make the misconfiguration visible.
   */
  refusedInProduction: boolean;
}

const normalize = (value?: string | null): string =>
  (value ?? '').trim().toLowerCase();

/**
 * Pure decision function. No I/O, no side effects, so it can be exhaustively
 * unit tested and reused by the CLI DataSource if that ever needs it.
 */
export function resolveDbSynchronize(
  input: DbSynchronizeInput,
): DbSynchronizeDecision {
  const environment = normalize(input.nodeEnv);
  const requested = normalize(input.dbSynchronize);

  const isProduction = PRODUCTION_ENVS.has(environment);
  const wantsSynchronize = requested === 'true';

  // Rule 3: an explicit opt-out always wins.
  if (requested === 'false') {
    return {
      synchronize: false,
      environment,
      isProduction,
      refusedInProduction: false,
    };
  }

  // Rule 1: production never synchronizes, whatever was requested.
  if (isProduction) {
    return {
      synchronize: false,
      environment,
      isProduction,
      refusedInProduction: wantsSynchronize,
    };
  }

  // Rule 2: opt-in only, and only in a known development/test environment.
  // An unset or unrecognised NODE_ENV falls through to false.
  const developmentLike = DEVELOPMENT_ENVS.has(environment);

  return {
    synchronize: developmentLike && wantsSynchronize,
    environment,
    isProduction,
    refusedInProduction: false,
  };
}

/**
 * Applies the policy and logs when it had to override an unsafe request.
 * Kept separate from the pure resolver so the resolver stays testable without
 * a Logger.
 */
export function resolveDbSynchronizeWithLogging(
  input: DbSynchronizeInput,
  logger: Logger = new Logger('DbSynchronizePolicy'),
): boolean {
  const decision = resolveDbSynchronize(input);

  if (decision.refusedInProduction) {
    logger.error(
      'DB_SYNCHRONIZE=true was requested in a production environment and has been REFUSED. ' +
        'TypeORM schema synchronization is disabled; apply reviewed migrations instead. ' +
        'Remove DB_SYNCHRONIZE from the production environment.',
    );
  } else if (!decision.isProduction && decision.synchronize) {
    logger.warn(
      `TypeORM synchronize is ENABLED for NODE_ENV="${
        decision.environment || 'unset'
      }". This mutates the schema automatically and must never be enabled outside development/test.`,
    );
  }

  return decision.synchronize;
}
