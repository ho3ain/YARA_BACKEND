import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request/execution-scoped actor context (RLS-CTX-01).
 *
 * Why this exists
 * ---------------
 * PostgreSQL row-level security needs `app.user_id` to be set on the *exact*
 * physical connection that runs the protected statement, inside the same
 * transaction. The previous implementation issued
 * `SELECT set_config('app.user_id', $1, true)` from an Express middleware,
 * i.e. in autocommit mode on a connection borrowed from the pool. `true` makes
 * the setting transaction-local, so it evaporated at the end of that implicit
 * single-statement transaction: every later query ran with no actor and RLS
 * failed closed for legitimate reads as well (0 rows for the owner of the
 * data). See docs/security/care-circle-rls-assessment.md (RLS-CTX-01).
 *
 * Actor identity, therefore, has to travel with the execution — not with the
 * connection. AsyncLocalStorage carries the authenticated actor across the
 * async call chain of one request (or one explicitly-scoped background unit of
 * work), while `RlsContextService.withActor()` binds it to the transaction that
 * actually executes the protected queries.
 *
 * This store only ever carries the *actor user id* resolved from the verified
 * JWT (`req.user.user_id`) or from an explicit server-side caller. It is never
 * populated from client-supplied headers, body fields or query parameters.
 */
export interface RequestActorStore {
  /** Authenticated account (JWT `sub`) performing the work. */
  readonly actorUserId: string;
  /** `http` for a request-scoped actor, `explicit` for a deliberate server caller. */
  readonly origin: 'http' | 'explicit';
}

const storage = new AsyncLocalStorage<RequestActorStore>();

/** Runs `fn` (and everything it awaits) with the given actor in scope. */
export function runWithRequestActor<T>(
  store: RequestActorStore,
  fn: () => T,
): T {
  return storage.run(store, fn);
}

/** The actor currently in scope, or `undefined` when nothing was bound. */
export function currentRequestActor(): RequestActorStore | undefined {
  return storage.getStore();
}
