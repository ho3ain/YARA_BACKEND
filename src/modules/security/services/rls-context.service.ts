import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { currentRequestActor } from '../rls/request-actor-context';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole, normalizeUserRole } from '../../auth/enums/user-role.enum';

/** Session variable every patient-scoped RLS policy reads. */
export const RLS_ACTOR_SETTING = 'app.user_id';
/** Admin authorization context read by hardened service_case RLS policies. */
export const RLS_ACTOR_ROLE_SETTING = 'app.rls_actor_role';
export const RLS_PERMISSIONS_SETTING = 'app.rls_permissions';

/**
 * Companion variable for *background* reads (RLS-BG-01 / DR-11).
 *
 * A queue worker, a report aggregator or the content targeting engine has no
 * authenticated actor, but still needs to read patient-scoped rows for a job the
 * product asked for. Instead of impersonating a patient (which would be
 * indistinguishable from a user request and could be abused for writes), the
 * system context is a **named, allow-listed service** that policies accept for
 * SELECT only. Writes always require a real actor.
 *
 * The SQL policies and this list must stay in sync; an unknown value simply
 * matches no policy, so a typo fails closed.
 */
export const RLS_SERVICE_SETTING = 'app.rls_service';

export const RLS_SERVICE_CONTEXTS = [
  'content-targeting',
  'support-customer',
  'medication-worker',
  'report-aggregation',
  'catalog-maintenance',
  // DR-11/Q3: the measurement alert worker's dedicated identity (SELECT
  // only on measurement records/components, migration 1799800000000).
  'measurement-alert',
  // Sprint 1 Pharmacist Services: outbox/SLA recovery and audited admin
  // metadata operations. Its new RLS policies (1799900002000) permit only
  // service_case.* rows; no legacy protected table accepts this context, and
  // any access is still guarded by the application authorization layer.
  'pharmacist-ops',
  // Consultation commerce: versioned policy reads, settlement reports and
  // incident tracking. Same SELECT-only, fail-closed discipline.
  'consultation-commerce-ops',
  // Consolidated consultation lifecycle: acceptance/response/chat/appeal/
  // settlement scheduler and structured quality workflows.
  'consultation-lifecycle-ops',
  // Phase 3 Safety & Matching Engines: RLS-gated service contexts.
  'safety-engine',
  'matching-engine',
] as const;

export type RlsServiceContext = (typeof RLS_SERVICE_CONTEXTS)[number];

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Transaction-bound RLS actor context (closes RLS-CTX-01).
 *
 * Contract
 * --------
 *  - `withActor()` opens ONE transaction, sets `app.user_id` with
 *    `set_config(..., true)` (transaction-local) on that transaction's
 *    connection, and runs the callback against that same `EntityManager`.
 *    Because the setting and the statements share a connection and a
 *    transaction, RLS can never see "no actor" for a statement the callback
 *    issues, and the setting cannot leak to the next user of a pooled
 *    connection.
 *  - A missing, empty or malformed actor is a hard failure
 *    (`RLS_CONTEXT_MISSING`). Patient-scoped measurement access never falls
 *    back to "no context" — RLS would silently return 0 rows and mask a
 *    legitimate read as an empty dataset.
 *  - Read-only callers get the same treatment as writers: the actor is what
 *    the policies must evaluate, regardless of statement type.
 *
 * Non-goals / boundaries
 * ----------------------
 *  - This is not a second authorization system. `PatientAccessService` stays
 *    the primary boundary; the RLS actor is derived from the identity that
 *    layer already authenticated.
 *  - It does not retry or reconnect. If the connection is lost, the error
 *    propagates and the request fails closed.
 */
@Injectable()
export class RlsContextService {
  private readonly logger = new Logger(RlsContextService.name);

  constructor(private readonly dataSource: DataSource) {}

  /** Actor bound to the current request/execution, if any. */
  currentActorUserId(): string | undefined {
    return currentRequestActor()?.actorUserId;
  }

  /**
   * Applies the RLS actor to an existing transaction/connection.
   *
   * Use this from code that already owns a transaction (e.g. an authorization
   * lock + write + audit unit of work) so the context is set on the same
   * connection instead of opening a second one.
   */
  async applyActor(manager: EntityManager, actorUserId: string): Promise<void> {
    const actor = this.assertActor(actorUserId);
    // A normal request MUST NOT inherit an admin/service context from a prior
    // statement on a pooled connection.
    await manager.query(
      `SELECT set_config('${RLS_ACTOR_SETTING}', $1, true),
              set_config('${RLS_ACTOR_ROLE_SETTING}', '', true),
              set_config('${RLS_PERMISSIONS_SETTING}', '', true),
              set_config('${RLS_SERVICE_SETTING}', '', true)`,
      [actor],
    );
  }

  /**
   * Admin context: the RLS policy independently re-checks role + live
   * permissions. PermissionGuard remains the application-level boundary.
   */
  async applyAdmin(
    manager: EntityManager,
    actor: Pick<AuthenticatedUser, 'user_id' | 'role' | 'permissions'>,
  ): Promise<void> {
    const userId = this.assertActor(actor.user_id);
    const permissions = actor.permissions ?? [];
    const role = normalizeUserRole(actor.role);
    if (
      (role !== UserRole.ADMIN && role !== UserRole.SUPER_ADMIN) ||
      permissions.length === 0
    ) {
      throw new ServiceUnavailableException('RLS_ADMIN_CONTEXT_DENIED');
    }
    await manager.query(
      `SELECT set_config('${RLS_ACTOR_SETTING}', $1, true),
              set_config('${RLS_ACTOR_ROLE_SETTING}', $2, true),
              set_config('${RLS_PERMISSIONS_SETTING}', $3, true),
              set_config('${RLS_SERVICE_SETTING}', '', true)`,
      [userId, actor.role, permissions.join(',')],
    );
  }

  async withAdmin<T>(
    actor: Pick<AuthenticatedUser, 'user_id' | 'role' | 'permissions'>,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await this.applyAdmin(manager, actor);
      return work(manager);
    });
  }

  /**
   * Runs `work` inside one transaction whose connection carries the
   * transaction-local RLS actor.
   *
   * @param work callback that MUST issue its queries through the provided
   *             `EntityManager` — a repository injected elsewhere is bound to a
   *             different connection and would not see the context.
   * @param actorUserId explicit actor; defaults to the request-scoped actor.
   */
  async withActor<T>(
    work: (manager: EntityManager) => Promise<T>,
    actorUserId?: string,
  ): Promise<T> {
    const actor = this.assertActor(actorUserId ?? this.currentActorUserId());
    return this.dataSource.transaction(async (manager) => {
      // Reset every authority setting, including session defaults left by
      // an earlier pool borrower. SET LOCAL user_id alone is insufficient.
      await this.applyActor(manager, actor);
      return work(manager);
    });
  }

  /**
   * Runs `work` in a transaction that carries a **named system context** instead
   * of an actor. Policies written for this pattern allow SELECT only; any write
   * in this unit of work still fails closed (no INSERT/UPDATE/DELETE policy
   * matches an empty `app.user_id`).
   *
   * Every caller must be a background/reporting path that the product itself
   * initiates. Request handlers must use `withActor()`.
   */
  async withService<T>(
    service: RlsServiceContext,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (!RLS_SERVICE_CONTEXTS.includes(service)) {
      // Fail closed on an unknown name: the policies compare against the same
      // allow-list, so this is a programming error, not a request failure.
      throw new ServiceUnavailableException(
        'RLS_SERVICE_CONTEXT_INVALID: unknown system context',
      );
    }
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        `SELECT set_config('${RLS_SERVICE_SETTING}', $1, true),
                set_config('${RLS_ACTOR_SETTING}', '', true),
                set_config('${RLS_ACTOR_ROLE_SETTING}', '', true),
                set_config('${RLS_PERMISSIONS_SETTING}', '', true)`,
        [service],
      );
      return work(manager);
    });
  }

  /**
   * Runs a raw SQL statement inside the correct security context.
   *
   * `mode.actor` (or the request-scoped actor) → actor-bound transaction.
   * `mode.service`                            → named system context (SELECT only).
   *
   * This exists so a service that touches an RLS-protected table through raw SQL
   * does not have to hand-roll a transaction; forgetting would silently return
   * zero rows under a non-owner role.
   */
  async query<T = unknown>(
    sql: string,
    params: unknown[] = [],
    mode: { actor?: string; service?: RlsServiceContext } = {},
  ): Promise<T> {
    if (mode.service) {
      return this.withService(mode.service, (manager) =>
        manager.query<T>(sql, params),
      );
    }
    return this.withActor(
      (manager) => manager.query<T>(sql, params),
      mode.actor,
    );
  }

  /**
   * Whether PostgreSQL will actually enforce row security for the credentials
   * this process connected with. Table owners, superusers and BYPASSRLS roles
   * do not, and an endpoint that reports "no rows" must be able to say so
   * explicitly instead of presenting a filtered result as the truth.
   */
  async enforcementStatus(): Promise<'enforced' | 'bypassed'> {
    const [row] = await this.dataSource.query<
      Array<{ privileged: boolean | null; owns: boolean | null }>
    >(
      `SELECT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS privileged,
              (SELECT bool_or(pg_has_role(current_user, c.relowner, 'USAGE'))
                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'measurement' AND c.relname IN ('records','record_components')) AS owns`,
    );
    return row?.privileged === true || row?.owns === true
      ? 'bypassed'
      : 'enforced';
  }

  private assertActor(actorUserId: string | undefined): string {
    if (!actorUserId || actorUserId.trim().length === 0) {
      // Fail closed: without an actor, RLS policies match nothing, so any
      // result would be a silent empty dataset rather than a real answer.
      this.logger.warn(
        'RLS_CONTEXT_MISSING: patient-scoped query attempted without an authenticated actor',
      );
      throw new ServiceUnavailableException(
        'RLS_CONTEXT_MISSING: patient-scoped data requires an authenticated actor context',
      );
    }
    if (!UUID_PATTERN.test(actorUserId)) {
      // A malformed actor would make the policy's ::uuid cast raise at the
      // database, but rejecting it here keeps the failure deterministic and
      // keeps the raw value out of SQL.
      this.logger.warn('RLS_CONTEXT_INVALID: actor is not a UUID');
      throw new ServiceUnavailableException(
        'RLS_CONTEXT_INVALID: actor context is not a valid identifier',
      );
    }
    return actorUserId;
  }
}
